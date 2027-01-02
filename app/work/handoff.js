/* Moving work between two devices with no server. The job travels inside the link itself (or a file, for a whole plant).
 *   AceHandoff.sendJob(jobId)     sheet with Share, Text, Email, Copy, and a code to scan. Photos stay behind.
 *   AceHandoff.sendBack(jobId)    the same, with the result. Opening it on the first device closes the job there.
 *   AceHandoff.sendReport({ machine:{id,tag,name}, title, down, by })   a problem from someone without the plant's records
 *   AceHandoff.sendPlant(siteId)  everything about one plant as a file; AceHandoff.openFile(file) takes one in
 *   AceHandoff.cameIn(jobId)      true when this job arrived by link (so the closed sheet can offer sendBack)
 *   AceHandoff.backup()           -> Promise<true when a file was saved>. One tap: every plant on this device, with photos unless they are huge
 *   AceHandoff.backupDue()        -> { due, last, days, changes }: due once 14 days of new work exist only on this device
 *   #in                           paste a link or open a plant file       #in-<payload>   shows what arrived, then asks
 * Everything that comes in is untrusted: shape() builds a new object field by field, with size limits; nothing is copied through. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, App = window.App, esc = S.esc, { T, ic } = App;
  const MAX_LINK = 24000, MAX_TEXT = 200000, MAX_FILE = 40e6;
  const fail = code => Object.assign(new Error(code), { code });

  // ---------- bytes ----------
  const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 4096) s += String.fromCharCode.apply(null, u8.subarray(i, i + 4096)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  function fromB64(s) { try { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; } catch (e) { throw fail('cut'); } }
  async function deflate(u8) {
    try { const w = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw')); return new Uint8Array(await new Response(w).arrayBuffer()); } catch (e) { return null; }
  }
  // Raw inflate (RFC 1951). Written out because older iPhones can't unpack, and so the output size can be capped while unpacking.
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  function inflate(src, max) {
    let pos = 0, buf = 0, cnt = 0; const out = [];
    const bits = n => { while (cnt < n) { if (pos >= src.length) throw fail('cut'); buf |= src[pos++] << cnt; cnt += 8; } const v = buf & ((1 << n) - 1); buf >>>= n; cnt -= n; return v; };
    const tree = lens => { const count = new Array(16).fill(0), sym = [], offs = [0, 0]; lens.forEach(l => count[l]++); count[0] = 0; for (let i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i]; lens.forEach((l, i) => { if (l) sym[offs[l]++] = i; }); return { count, sym }; };
    const read = h => { let code = 0, first = 0, idx = 0; for (let l = 1; l < 16; l++) { code |= bits(1); const c = h.count[l]; if (code - c < first) return h.sym[idx + code - first]; idx += c; first = (first + c) << 1; code <<= 1; } throw fail('cut'); };
    for (let last = 0; !last;) {
      last = bits(1); const type = bits(2); let lt, dt;
      if (type === 0) { buf = cnt = 0; if (pos + 4 > src.length) throw fail('cut'); const n = src[pos] | src[pos + 1] << 8; pos += 4; if (pos + n > src.length) throw fail('cut'); if (out.length + n > max) throw fail('big'); for (let i = 0; i < n; i++) out.push(src[pos++]); continue; }
      if (type === 3) throw fail('cut');
      if (type === 1) { lt = tree(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)); dt = tree(new Array(30).fill(5)); }
      else {
        const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Array(19).fill(0), ord = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]; for (let i = 0; i < nc; i++) cl[ord[i]] = bits(3);
        const ct = tree(cl), lens = []; while (lens.length < nl + nd) { const s = read(ct); if (s < 16) lens.push(s); else { const v = s === 16 ? lens[lens.length - 1] : 0, n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); if (v == null) throw fail('cut'); for (let i = 0; i < n; i++) lens.push(v); } }
        lt = tree(lens.slice(0, nl)); dt = tree(lens.slice(nl, nl + nd));
      }
      for (;;) {
        const s = read(lt); if (s === 256) break; if (s < 256) { out.push(s); if (out.length > max) throw fail('big'); continue; }
        if (!(s < 286)) throw fail('cut'); const len = LB[s - 257] + bits(LX[s - 257]), d = read(dt); if (!(d < 30)) throw fail('cut');
        const dist = DB[d] + bits(d < 4 ? 0 : (d >> 1) - 1); if (dist > out.length) throw fail('cut'); if (out.length + len > max) throw fail('big');
        for (let i = 0; i < len; i++) out.push(out[out.length - dist]);
      }
    }
    return Uint8Array.from(out);
  }

  // A payload: one letter for how it is packed, the data, then a closing 0. The 0 shows a cut-off link, and no texting app drops it as punctuation.
  async function encode(obj) {
    const plain = new TextEncoder().encode(JSON.stringify(obj)), z = await deflate(plain);
    return z && z.length < plain.length ? 'z' + toB64(z) + '0' : 'p' + toB64(plain) + '0';
  }
  function decode(str) {
    if (typeof str !== 'string' || str.length > MAX_LINK) throw fail('big');
    const m = /^([pz])([\w-]+)0$/.exec(str); if (!m) throw fail('cut');
    let u = fromB64(m[2]); if (m[1] === 'z') u = inflate(u, MAX_TEXT);
    let raw; try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(u)); } catch (e) { throw fail('cut'); }
    return shape(raw);
  }

  // ---------- checking what came in ----------
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x), arr = (x, n) => (Array.isArray(x) ? x : []).slice(0, n);
  const str = (v, n) => (typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : '').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, n);
  const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : null);
  const id = v => (typeof v === 'string' && /^[\w.:-]{1,80}$/.test(v) && !(v in {}) ? v : '');   // never "__proto__", "constructor", ...
  const ms = v => (typeof v === 'number' && isFinite(v) && v > 9e11 ? Math.min(Math.round(v), Date.now()) : null);   // a time in the future counts as now
  const one = (v, list, d) => (list.includes(v) ? v : d), put = (o, k, v) => { if (v !== '' && v != null && v !== false) o[k] = v; };
  const FACTS = ['name', 'tag', 'type', 'area', 'location', 'crit', 'hp', 'rpm', 'volts', 'maker', 'model', 'serial', 'frame'], TOOLS = Object.keys(S.TOOL_NAMES);
  function facts(x) {
    const o = { id: id(x.id) }; FACTS.forEach(k => { const v = x[k]; if (typeof v === 'number') put(o, k, num(v, 0, 1e7)); else put(o, k, str(v, k === 'name' ? 80 : 60)); });
    if (o.type && !/^\w{1,30}$/.test(o.type)) delete o.type; return o.name || o.tag ? o : null;
  }
  function stepIn(x) {
    if (!isObj(x) || !str(x.text, 300)) return null;
    const s = C.mkStep({ id: id(x.id) || S.uid(), text: str(x.text, 300), kind: x.kind, unit: str(x.unit, 16), warn: num(x.warn, -1e9, 1e9), alert: num(x.alert, -1e9, 1e9), dir: x.dir });
    if (typeof x.ok === 'boolean') s.ok = x.ok; if (typeof x.value === 'number' || typeof x.value === 'string') put(s, 'value', typeof x.value === 'number' ? num(x.value, -1e12, 1e12) : str(x.value, 40));
    put(s, 'note', str(x.note, 500)); if (x.skipped === true) s.skipped = true; if (x.danger === true) s.danger = true;
    if (s.kind === 'reading' && s.value != null) { const lv = C.readingLevel(s); if (lv) { s.level = lv; s.ok = lv < 3; } }
    return s;
  }
  function jobIn(x) {
    if (!isObj(x) || !id(x.id) || typeof x.title !== 'string' || !str(x.title, 140)) throw fail('bad');
    const created = ms(x.created) || Date.now(), updated = ms(x.updated) || created, status = one(x.status, Object.keys(C.STATUS), 'open'), f = isObj(x.from) ? x.from : null;
    return { id: id(x.id), no: Math.round(num(x.no, 1, 999999) || 0), kind: one(x.kind, ['fix', 'pm', 'project'], 'fix'), title: str(x.title, 140), status, prio: one(x.prio, [1, 2, 3], 2), down: x.down === true, by: str(x.by, 60), who: str(x.who, 60), due: C.isYmd(x.due) ? x.due : '',
      created, updated, started: ms(x.started), done: status === 'done' ? ms(x.done) || updated : null, doneBy: str(x.doneBy, 60), minutes: num(x.minutes, 1, 100000), fix: str(x.fix, 2000), tags: arr(x.tags, 12).map(t => str(t, 40)).filter(Boolean),
      parts: arr(x.parts, 20).filter(isObj).map(p => ({ partId: id(p.partId) || null, name: str(p.name, 120), qty: num(p.qty, 0, 9999) || 1 })), steps: arr(x.steps, 60).map(stepIn).filter(Boolean),
      notes: arr(x.notes, 20).filter(isObj).map(n => ({ t: ms(n.t) || updated, who: str(n.who, 60), text: str(n.text, 2000) })).filter(n => n.text),
      from: f ? { tool: one(f.tool, TOOLS, 'work'), t: ms(f.t), level: num(f.level, 1, 5) ? Math.round(f.level) : null, text: str(f.text, 500), wo: id(f.wo) || null } : null,
      pmId: id(x.pmId) || null, waitFor: str(x.waitFor, 60), lockout: x.lockout === true, qualified: x.qualified === true, certified: x.certified === true, care: str(x.care, 1200), declined: x.declined === true, why: str(x.why, 500) };
  }
  function shape(raw) {
    if (!isObj(raw) || raw.v !== 1) throw fail('bad'); const s = isObj(raw.s) ? raw.s : {};
    return { kind: one(raw.k, ['job', 'back', 'report'], 'job'), from: str(raw.f, 60), t: ms(raw.t), site: { id: id(s.id), name: str(s.name, 80) }, machine: isObj(raw.m) ? facts(raw.m) : null, job: jobIn(raw.j), clears: raw.c === 1,
      log: arr(raw.l, 3).filter(isObj).map(e => { const o = { t: ms(e.t), tool: one(e.tool, TOOLS, 'work'), text: str(e.text, 300) }; if (Number.isInteger(e.level) && e.level > 0 && e.level < 6) o.level = e.level; if (e.fixed === true) o.fixed = true; return o; }).filter(e => e.t && e.text) };
  }

  // ---------- packing a job ----------
  function pack(w, kind, lean) {
    const site = C.siteOfJob(w.id) || S.currentSite(), m = w.machineId && S.machine(w.machineId), j = {}, cut = (s, n) => { s = String(s || ''); return s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…'; };
    ['id', 'no', 'kind', 'title', 'status', 'prio', 'down', 'by', 'who', 'due', 'created', 'updated', 'started', 'done', 'doneBy', 'minutes', 'pmId', 'waitFor', 'lockout', 'qualified', 'certified', 'declined', 'why'].forEach(k => put(j, k, w[k])); put(j, 'care', cut(w.care, lean ? 400 : 1200));
    put(j, 'fix', cut(w.fix, 1000)); if ((w.tags || []).length) j.tags = w.tags; if ((w.parts || []).length) j.parts = w.parts.map(p => { const o = {}; ['partId', 'name', 'qty'].forEach(k => put(o, k, p[k])); return o; });
    if ((w.steps || []).length) j.steps = w.steps.map(s => { const o = {}; ['id', 'text', 'kind', 'unit', 'warn', 'alert', 'value', 'note', 'skipped'].forEach(k => put(o, k, s[k])); if (s.dir === 'low') o.dir = 'low'; if (typeof s.ok === 'boolean') o.ok = s.ok; if (s.danger) o.danger = true; if (o.kind === 'check') delete o.kind; return o; });
    if (w.from) { j.from = {}; ['tool', 't', 'level', 'wo'].forEach(k => put(j.from, k, w.from[k])); put(j.from, 'text', cut(w.from.text, 300)); }
    if (!lean && (w.notes || []).length) j.notes = w.notes.slice(-6).map(n => ({ t: n.t, who: n.who, text: cut(n.text, 400) }));
    const p = { v: 1, k: kind, t: Date.now(), s: { id: site.id, name: site.name || '' }, j }; put(p, 'f', C.me());
    if (m) { p.m = { id: m.id }; FACTS.forEach(k => put(p.m, k, m[k])); put(p.m, 'area', m.area); } else if (w.machineName) p.m = { name: w.machineName };
    if (m && !lean) { const l = (m.log || []).filter(e => e.text && !(e.data && (e.data.wo === w.id || e.data.event === 'opened'))).sort((a, b) => b.t - a.t).slice(0, 3).reverse(); if (l.length) p.l = l.map(e => { const o = {}; ['t', 'tool', 'level', 'fixed'].forEach(k => put(o, k, e[k])); o.text = cut(e.text, 160); return o; }); }
    if (kind === 'back' && m && (m.log || []).some(e => e.fixed && e.data && e.data.wo === w.id)) p.c = 1;   // this repair also took care of the machine's finding
    return p;
  }
  const linkFor = async p => UI.WORK + '#in-' + await encode(p);

  // ---------- where does it belong here? ----------
  const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const isBlank = s => s.id === 'main' && !s.name && !s.machines.length;
  /* Every fresh device starts with a site called 'main', so that id alone doesn't prove two plants are the same one. */
  function matchSite(sid, name, machineIds) {
    const all = S.sites(), ids = new Set(machineIds), byM = all.find(s => s.machines.some(m => ids.has(m.id))); if (byM) return byM;
    const s = sid && S.site(sid); if (s && !isBlank(s) && (sid !== 'main' || norm(s.name) === norm(name))) return s;
    return (norm(name) && all.find(x => norm(x.name) === norm(name))) || null;
  }
  function matchMachine(site, m) {
    if (!m) return null; const byId = m.id && S.machine(m.id); if (byId) return byId; if (!site) return null;
    const tag = norm(m.tag), byTag = tag ? site.machines.filter(x => norm(x.tag) === tag) : []; if (byTag.length === 1) return byTag[0];
    const byName = norm(m.name) ? site.machines.filter(x => norm(x.name) === norm(m.name) && (!tag || !norm(x.tag))) : []; return byName.length === 1 ? byName[0] : null;
  }
  function plan(p) {
    const j = p.job; let mine = C.job(j.id), site = mine ? C.siteOfJob(j.id) : matchSite(p.site.id, p.site.name, p.machine && p.machine.id ? [p.machine.id] : []);
    if (!site && p.kind === 'report') site = S.currentSite();
    let m = mine && mine.machineId ? S.machine(mine.machineId) : matchMachine(site, p.machine); if (m) site = S.find(m.id).site;
    // The same work under another number: a PM both people opened, or the follow-up both devices made from one closed PM.
    if (!mine && site) mine = (site.wos || []).find(w => w.status !== 'done' && ((j.pmId && w.pmId === j.pmId) || (j.from && j.from.wo && w.from && w.from.wo === j.from.wo && w.title === j.title))) || null;
    const removed = !mine && !!site && !!(site.gone || {})[j.id];
    const state = !mine ? 'new' : mine.status === 'done' ? 'done' : j.status === 'done' ? 'close' : j.updated > (mine.updated || 0) ? 'update' : 'have';
    return { p, site, machine: m, job: mine, state, removed };
  }

  // ---------- adding it ----------
  const mergeNotes = (a, b) => { const seen = new Set(a.map(n => n.t + '|' + n.text)); return a.concat(b.filter(n => !seen.has(n.t + '|' + n.text))).sort((x, y) => x.t - y.t); };
  function mergeSteps(w, inc, newer) {
    if (!(w.steps || []).length) { w.steps = inc; return; }
    inc.forEach(s => { const o = w.steps.find(x => x.id === s.id) || w.steps.find(x => x.text === s.text); if (o && C.stepAnswered(s) && (newer || !C.stepAnswered(o))) ['ok', 'value', 'note', 'skipped', 'level'].forEach(k => { if (s[k] == null) delete o[k]; else o[k] = s[k]; }); });
  }
  // Who did it: the name on the job, else the person who sent it. Never the person whose device this is.
  function closeWith(w, j, clears, from) {
    const pm = w.pmId && C.pm(w.pmId), keep = pm && pm.last > j.done ? { next: pm.next, last: pm.last } : null;   // that PM was done again since: don't turn its date back
    const r = j.declined && C.declineJob ? (C.declineJob(w.id, j.why), null) : C.closeJob(w.id, { ok: true, fix: j.fix, tags: j.tags, parts: j.parts, minutes: j.minutes, by: j.doneBy || from || '', at: Math.max(j.done, w.created || 0), clears });
    const by = j.doneBy || from || ''; if (w.doneBy !== by) { w.doneBy = by; const m = w.machineId && S.machine(w.machineId); ((m && m.log) || []).forEach(e => { if (e.data && e.data.wo === w.id && e.data.event === 'done') e.data.by = by; }); S.save(); }
    if (keep) C.updatePm(pm.id, keep); return r;
  }
  function apply(p) {
    const before = JSON.stringify(S.get());
    try {
      const x = plan(p), j = p.job; let { site, machine: m, job: w } = x, res = null;
      if (x.state === 'done' || x.state === 'have') return { state: x.state, job: w, site };
      if (!site) { const old = p.site.id && S.site(p.site.id); site = S.addSite({ id: p.site.id && (!old || isBlank(old)) ? p.site.id : S.uid(), name: p.site.name, machines: [] }); }
      if (!m && p.machine) m = S.addMachine(site.id, Object.assign({ type: 'motor' }, p.machine, { id: p.machine.id || S.uid(), name: p.machine.name || p.machine.tag }));
      if (m && p.log.length) { const seen = new Set(m.log.map(e => e.t + '|' + e.tool)); p.log.forEach(e => { if (!seen.has(e.t + '|' + e.tool)) m.log.push(Object.assign({}, e)); }); m.log.sort((a, b) => a.t - b.t); }
      if (!w) {
        const all = C.jobs(site.id), max = Math.max(Number(site.woSeq) || 0, 0, ...all.map(o => Number(o.no) || 0)), no = j.no && !all.some(o => o.no === j.no) ? j.no : max + 1;
        w = Object.assign({}, j, { no, machineId: m ? m.id : null, machineName: m ? m.name : (p.machine && p.machine.name) || '', photos: [], ace: null, status: j.status === 'done' ? 'open' : j.status, done: null, doneBy: '' }); delete w.declined; delete w.why;
        if (p.kind !== 'back') w.via = { from: p.from, t: Date.now() };
        if (x.removed) { w.updated = Date.now(); delete site.gone[w.id]; }
        site.woSeq = Math.max(max, no); all.push(w);
        if (m && w.kind !== 'pm') { S.log(m.id, { t: w.created, tool: 'work', text: `Job ${w.no}: ${w.title}`, data: { wo: w.id, event: 'opened', by: w.by, down: w.down } }, { save: false }); m.log.sort((a, b) => a.t - b.t); }
      } else {
        const newer = j.updated > (w.updated || 0); mergeSteps(w, j.steps, newer); w.notes = mergeNotes(w.notes || [], j.notes);
        if (x.state === 'update') { ['title', 'prio', 'down', 'who', 'due', 'started', 'fix', 'tags', 'parts', 'minutes', 'waitFor', 'lockout', 'qualified', 'certified', 'care'].forEach(k => { w[k] = j[k]; }); if (j.status !== 'new') w.status = j.status; w.updated = j.updated; }
      }
      if (j.status === 'done') res = closeWith(w, j, p.clears, p.from);
      S.saveError = null; S.setCurrentSite(site.id); if (S.saveError) throw S.saveError;
      try { window.dispatchEvent(new CustomEvent('ace:job', { detail: w })); } catch (e) {}
      return { state: x.state, job: C.job(w.id), site: S.site(site.id), closed: j.status === 'done', followUp: res && res.followUp };
    } catch (e) { S.receive(JSON.parse(before)); S.save(); throw fail('save'); }
  }

  // ---------- the send sheet ----------
  App.css('handoff', `
    .ho-sum { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 16px; background: var(--surface-2); margin-bottom: 14px; } .ho-sum > span:first-child:not(.grow) { width: 56px; flex: none; }
    .ho-sum b { display: block; font-size: 1.1rem; line-height: 1.25; overflow-wrap: anywhere; } .ho-sum small { color: var(--muted); }
    .ho-ways { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 10px; margin-top: 10px; } .ho-ways .btn { flex-direction: column; gap: 4px; min-height: 72px; padding: 8px 4px; border-radius: 16px; font-size: .95rem; }
    .ho-note { display: flex; gap: 8px; margin: 14px 0 0; color: var(--ink-2); font-size: .92rem; } .ho-note .ic { width: 20px; height: 20px; margin-top: 1px; }
    .ho-qr { text-align: center; margin-top: 12px; } .ho-qr svg { width: min(100%, 330px); height: auto; border-radius: 12px; } .ho-qr p { margin: 6px 0 0; color: var(--muted); }
    .view-in .steel h1 { margin: 6px 0 4px; font-size: 1.8rem; font-weight: 800; letter-spacing: -.02em; line-height: 1.1; overflow-wrap: anywhere; } .view-in .steel p { margin: 0; color: var(--steel-muted); overflow-wrap: anywhere; } .view-in .steel .ho-from { color: #fff; font-weight: 700; }
    .view-in h1:focus, .view-tag h1:focus { outline: none; }
    .view-in .ho-hero { display: flex; gap: 14px; align-items: center; } .view-in .ho-hero > span { flex: none; width: 92px; } .view-in .ho-hero > span svg { width: 100%; height: auto; } .view-in .ho-hero > span:empty { display: none; }
    .view-in .ho-facts { list-style: none; margin: 14px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; } .view-in .ho-facts li { padding: 5px 12px; border-radius: 999px; background: rgba(255,255,255,.12); color: #fff; font-weight: 700; font-size: .88rem; } .view-in .ho-facts .bad { background: var(--ace-red); }
    .view-in .ho-text { white-space: pre-line; overflow-wrap: anywhere; } .view-in .ho-log { margin: 0; padding: 0; list-style: none; } .view-in .ho-log li { padding: 10px 0; overflow-wrap: anywhere; } .view-in .ho-log li + li { border-top: 1px solid var(--line); } .view-in .ho-log small { display: block; color: var(--muted); }
    .view-in .ho-ask { margin: 4px 2px 4px; font-size: 1.3rem; } .view-in .ho-goes { margin: 0 2px 14px; color: var(--ink-2); } .view-in .card h2 { font-size: 1.05rem; }`);
  const thumbOf = m => { try { return window.AceArt.thumb((m && m.type) || 'other', { size: 56 }); } catch (e) { return ''; } };
  const mLabel = m => (m ? [m.name, m.tag].filter(Boolean).join(' ') : '');
  const what = p => [T(p.j.title), p.m && mLabel(p.m)].filter(Boolean).join(', ');
  function words(p) {   // the message that carries the link: { subject, text }
    const v = { no: p.j.no || '', what: what(p), who: p.f || '' };
    const subject = p.k === 'report' ? T('Problem: {what}', v) : p.k === 'back' && p.j.status === 'done' ? T('Job {no} is done: {what}', v) : T('Job {no}: {what}', v);
    return { subject, text: subject + '\n' + (p.f ? T('From {who}. Tap to open it in Ace Reliability:', v) : T('Tap to open it in Ace Reliability:')) };
  }
  const coarse = () => { try { return !window.matchMedia || matchMedia('(pointer: coarse)').matches; } catch (e) { return true; } };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
    const a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; (document.querySelector('.ace-sheet') || document.body).append(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} a.remove(); return ok;
  }
  async function sendSheet(heading, p, lean) {
    const link = await linkFor(p), w = words(p), full = w.text + '\n' + link, enc = encodeURIComponent, shared = !!navigator.share, priv = !!window.ACE_PRIVATE;
    const sum = `<div class="ho-sum"><span>${thumbOf(p.m)}</span><span class="grow"><b>${esc(T(p.j.title))}</b><small>${esc(mLabel(p.m) || T('No machine'))}</small></span></div>`;
    if (priv) return UI.sheet(heading, sum + `<p class="notice">${esc(T('This is a private preview, so a link made here will not open for anyone else. Sending works on the real site.'))}</p>`);
    const sh = UI.sheet(heading, `${sum}
      ${shared ? `<button class="btn btn-primary btn-block big" type="button" data-share>${ic('share')}${esc(T('Share it'))}</button>` : ''}
      <div class="ho-ways">${coarse() ? `<a class="btn" data-sms href="sms:?&body=${enc(full)}">${ic('<path d="M4 5h16v11H10l-5 4v-4H4z"/>')}${esc(T('Text'))}</a>` : ''}
        <a class="btn" data-mail href="mailto:?subject=${enc(w.subject)}&body=${enc(full)}">${ic('<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>')}${esc(T('Email'))}</a>
        <button class="btn" type="button" data-copy>${ic('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>')}${esc(T('Copy link'))}</button>
        <button class="btn" type="button" data-qr hidden>${ic('qr')}${esc(T('QR code'))}</button></div>
      <div class="ho-qr" hidden></div>
      <p class="ho-note">${ic('lock')}<span>${esc((lean.photos ? T('Photos stay on this device.') + ' ' : '') + T('The job is inside the link, so anyone you send it to can read it.'))}</span></p>`);
    const on = (k, f) => { const b = sh.querySelector(`[data-${k}]`); if (b) b.onclick = f; };
    on('share', () => navigator.share({ title: w.subject, text: w.text, url: link }).catch(e => { if (e && e.name !== 'AbortError') UI.toast(T('Could not open sharing. Copy the link instead.')); }));
    on('copy', async () => UI.toast(await copy(link) ? T('Link copied') : T('Could not copy. Use text or email.')));
    // A second phone in the same room can scan it. The code carries the job without its history, to stay easy to read.
    try { const svg = window.AceQR.svg(await linkFor(lean.p), { size: 330 }), b = sh.querySelector('[data-qr]'), box = sh.querySelector('.ho-qr'); b.hidden = false; b.onclick = () => { box.innerHTML = svg + `<p>${esc(T('Point the other phone\'s camera here.'))}</p>`; box.hidden = !box.hidden; if (!box.hidden && box.scrollIntoView) box.scrollIntoView({ block: 'end' }); }; } catch (e) { /* too much for a code */ }
    return sh;
  }
  // The other person should see who it came from. Asked once, then remembered like everywhere else in the app.
  async function named() { if (!C.me() && App.who) await App.who(); return true; }
  async function send(jobId, kind) {
    const w = C.job(jobId); if (!w) { UI.toast(T('That job is not on this device.')); return null; }
    const heading = kind === 'back' ? T('Send job {no} back', { no: w.no }) : T('Send job {no}', { no: w.no }); if (!await named(heading)) return null;
    let p = pack(w, kind); if (JSON.stringify(p).length > 12000) p = pack(w, kind, true);
    return sendSheet(heading, p, { p: pack(w, kind, true), photos: (w.photos || []).length > 0 || (w.steps || []).some(s => s.photo) });
  }
  function sendReport(r) {
    const now = Date.now(), m = r.machine || {}, p = { v: 1, k: 'report', t: now, j: { id: S.uid(), title: str(r.title, 140) || T('Problem'), status: 'new', prio: r.down ? 1 : 2, created: now, updated: now } };
    put(p, 'f', str(r.by, 60)); put(p.j, 'by', p.f); if (r.down) p.j.down = true; if (r.note) p.j.notes = [{ t: now, who: p.f || '', text: str(r.note, 1000) }];
    p.m = {}; ['id', 'tag', 'name'].forEach(k => put(p.m, k, m[k])); return sendSheet(T('Send this problem'), p, { p });
  }

  // ---------- a whole plant ----------
  const some = (n, one, many) => (n === 1 ? T(one) : T(many, { n: n.toLocaleString(window.AceLocale()) }));
  const counts = s => [some(s.machines.length, '1 machine', '{n} machines'), some((s.pms || []).length, '1 PM', '{n} PMs'), some((s.wos || []).length, '1 job', '{n} jobs')].join(', ');
  function plantFile(siteId) {
    const s = JSON.parse(JSON.stringify(S.site(siteId) || S.currentSite())), all = S.exportJSON(); (s.wos || []).forEach(w => delete w.via);
    return { site: s, obj: { schema: all.schema, exported: all.exported, data: { v: 1, sites: [s], current: { site: s.id } } }, name: (S.siteLabel(s).normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'plant') + '-' + C.today() };
  }
  function saveFile(name, text) { const a = document.createElement('a'), u = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }

  // ---------- one-tap backup: the same file Settings makes, so Settings can restore it ----------
  const PIC = /^(map|photo|note|spot):[\w:.-]{1,200}$/, DAY = 864e5;
  async function pictures(limit) {
    const keys = new Set(), walk = (x, d) => { if (typeof x === 'string') { if (PIC.test(x)) keys.add(x); } else if (x && typeof x === 'object' && d < 10) Object.keys(x).forEach(k => walk(x[k], d + 1)); }; S.sites().forEach(s => { keys.add('map:' + s.id); walk(s, 0); });
    const files = {}; let size = 0, left = 0;
    for (const k of keys) {
      let b = null; try { b = await S.blobs.get(k); if (b instanceof Blob) b = await new Promise((y, n) => { const r = new FileReader(); r.onload = () => y(String(r.result)); r.onerror = () => n(r.error); r.readAsDataURL(b); }); } catch (e) { b = null; }
      if (typeof b !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(b)) continue; if (size + b.length > limit) { left++; continue; } files[k] = b; size += b.length;
    }
    return { files, left };
  }
  async function backup() {
    try {
      const obj = await (S.exportFull ? S.exportFull() : S.exportJSON()), pic = await pictures(60e6), n = Object.keys(pic.files).length, name = 'ace-reliability-backup-' + C.today() + '.json'; if (n) obj.files = pic.files;
      try { const notes = JSON.parse(localStorage.getItem('ace-report-notes-v1')); if (isObj(notes) && Object.keys(notes).length) obj.notes = notes; } catch (e) {}
      saveFile(name, JSON.stringify(obj)); S.get().lastBackup = Date.now(); S.save();
      UI.toast(pic.left ? T('Saved to your downloads. {n} photos were too big to fit; Settings can add them.', { n: pic.left }) : T('Look for {file} in your downloads', { file: name })); return true;
    } catch (e) { console.warn('backup', e); UI.toast(T('Could not save the file. Try again from Settings.')); return false; }
  }
  function backupDue() {
    const last = Number(S.get().lastBackup) || 0; let first = 0, changes = 0; const see = t => { t = Number(t) || 0; if (t > last + 1000) { changes++; if (!first || t < first) first = t; } };
    S.sites().forEach(s => { if (s.demo) return; s.machines.forEach(m => { see(m.created); (m.log || []).forEach(e => see(e.t)); }); ['pms', 'wos', 'parts'].forEach(k => (s[k] || []).forEach(x => see(x.created))); });
    const days = first ? Math.floor((Date.now() - first) / DAY) : 0; return { due: changes > 0 && days >= 14, last, days, changes };
  }
  async function sendPlant(siteId) {
    const f = plantFile(siteId); try { const all = S.exportFull && await S.exportFull(), old = all && all.archive && all.archive[f.site.id]; if (old) f.obj.archive = { [f.site.id]: old }; } catch (e) { console.warn('old jobs', e); }   // jobs from months ago live apart
    const text = JSON.stringify(f.obj); let share = null;   // .txt because Android only shares a few kinds of file
    try { share = new File([text], f.name + '.txt', { type: 'text/plain' }); if (!(navigator.canShare && navigator.canShare({ files: [share] }))) share = null; } catch (e) { share = null; }
    const sh = UI.sheet(T('Send {plant}', { plant: S.siteLabel(f.site) }), `<p>${esc(T('Everything about this plant in one file: {counts}, with all their history.', { counts: counts(f.site) }))}</p>
      ${share ? `<button class="btn btn-primary btn-block big" type="button" data-share>${ic('share')}${esc(T('Send the file'))}</button>` : ''}
      <button class="btn btn-block ${share ? '' : 'btn-primary big'}" style="margin-top:10px" type="button" data-save>${ic('<path d="M12 4v11M8 11.5l4 3.5 4-3.5M5 20h14"/>')}${esc(T('Save the file'))}</button>
      <p class="ho-note">${ic('phone')}<span>${esc(T('On the other device: open Ace, tap More, then Open a link or file. Both devices can add to it; send the file again to catch up. Photos and the site map picture stay on this device.'))}</span></p>`);
    const b = sh.querySelector('[data-share]'); if (b) b.onclick = () => navigator.share({ files: [share], title: S.siteLabel(f.site) }).catch(e => { if (e && e.name !== 'AbortError') UI.toast(T('Could not open sharing. Save the file instead.')); });
    sh.querySelector('[data-save]').onclick = () => { saveFile(f.name + '.json', text); UI.toast(T('Look for {file} in your downloads', { file: f.name + '.json' })); };
    return f;
  }
  // Fix the types the screens count on. Fields it doesn't know are left alone: another tool may own them.
  function tidy(s) {
    const objs = (o, k) => { o[k] = (Array.isArray(o[k]) ? o[k] : []).filter(isObj); }, strs = (o, ks) => ks.forEach(k => { if (o[k] != null && typeof o[k] !== 'string') o[k] = str(o[k], 2000); }), past = (o, ks) => ks.forEach(k => { if (o[k] != null) o[k] = ms(o[k]); });
    const withId = l => l.filter(x => id(x.id)), steps = o => { objs(o, 'steps'); o.steps = o.steps.map(x => Object.assign(x, { id: id(x.id) || S.uid(), text: str(x.text, 300), kind: one(x.kind, ['check', 'reading', 'photo'], 'check') })); o.steps.forEach(x => { strs(x, ['note', 'unit']); if (isObj(x.value) || Array.isArray(x.value)) delete x.value; }); };
    s.id = id(s.id) || S.uid(); strs(s, ['name', 'customer', 'address', 'notes']); ['machines', 'pms', 'wos', 'parts'].forEach(k => objs(s, k)); if (!isObj(s.gone)) s.gone = {}; Object.keys(s.gone).forEach(k => { const t = ms(s.gone[k]); if (t && id(k)) s.gone[k] = t; else delete s.gone[k]; });
    s.woSeq = num(s.woSeq, 0, 999999) || 0; s.people = arr(s.people, 200).map(x => str(x, 60)).filter(Boolean);
    s.machines = withId(s.machines); s.machines.forEach(m => { strs(m, ['tag', 'type', 'area', 'location', 'notes', 'crit']); m.name = str(m.name, 120) || T('Machine'); m.type = /^\w{1,30}$/.test(m.type || '') ? m.type : 'motor'; objs(m, 'log'); m.log.forEach(e => { past(e, ['t']); strs(e, ['text', 'tool']); if (!isObj(e.data)) delete e.data; }); m.log = m.log.filter(e => e.t); });
    s.pms = withId(s.pms); s.pms.forEach(p => { p.title = str(p.title, 120) || 'PM'; p.every = isObj(p.every) ? { n: num(p.every.n, 1, 1000) || 1, unit: one(p.every.unit, ['day', 'week', 'month', 'year'], 'month') } : { n: 1, unit: 'month' }; if (!C.isYmd(p.next)) p.next = C.today(); strs(p, ['who', 'src', 'tpl', 'machineId']); past(p, ['last', 'updated', 'created']); steps(p); });
    s.wos = withId(s.wos); s.wos.forEach(w => { w.title = str(w.title, 140) || T('Job'); w.status = one(w.status, Object.keys(C.STATUS), 'open'); w.prio = one(w.prio, [1, 2, 3], 2); w.no = num(w.no, 0, 999999) || 0; strs(w, ['by', 'who', 'doneBy', 'fix', 'waitFor', 'machineName', 'machineId', 'pmId']); if (!C.isYmd(w.due)) w.due = ''; past(w, ['created', 'updated', 'started', 'done']); w.created = w.created || Date.now(); if (w.status === 'done' && !w.done) w.done = w.updated || w.created;
      steps(w); objs(w, 'notes'); w.notes.forEach(n => { strs(n, ['who', 'text']); past(n, ['t']); }); objs(w, 'parts'); w.parts.forEach(p => strs(p, ['name', 'partId'])); ['tags', 'photos'].forEach(k => { w[k] = arr(w[k], 60).filter(x => typeof x === 'string'); }); if (!isObj(w.from)) w.from = null; else strs(w.from, ['text', 'tool']); if (w.ace != null && !isObj(w.ace)) w.ace = null; });
    s.parts = withId(s.parts); s.parts.forEach(p => { p.name = str(p.name, 120) || T('Part'); strs(p, ['no', 'maker', 'bin', 'note']); ['qty', 'min'].forEach(k => { p[k] = num(p[k], 0, 1e7); }); p.machineIds = arr(p.machineIds, 5000).filter(x => typeof x === 'string'); past(p, ['updated', 'created']); });
    return s;
  }
  // Text of a plant file -> { site (ready to merge, lined up with what is here), mine (the site it joins, or null) }
  function readPlant(text) {
    if (typeof text !== 'string' || text.length > MAX_FILE) throw fail('big'); let raw; try { raw = JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v)); } catch (e) { throw fail('file'); }
    const d = isObj(raw) && raw.schema === 'ace-reliability/1' ? raw.data : null; if (!isObj(d) || !Array.isArray(d.sites)) throw fail('file');
    const sites = d.sites.filter(isObj), cur = isObj(d.current) && sites.find(s => s.id === d.current.site); let s = cur || sites[0]; if (!s) throw fail('file'); let old = isObj(raw.archive) && isObj(raw.archive[s.id]) ? raw.archive[s.id] : null; s = tidy(s);
    const mine = matchSite(s.id, s.name, s.machines.map(m => m.id));
    if (mine) {   // same machine entered by hand on both devices: line up the ids, everywhere the file uses them
      let t = JSON.stringify(s); s.machines.forEach(m => { const o = mine.machines.some(x => x.id === m.id) ? null : matchMachine(mine, { tag: m.tag, name: m.name }); if (o && !s.machines.some(x => x.id === o.id)) { const swap = x => x.split(JSON.stringify(m.id)).join(JSON.stringify(o.id)); t = swap(t); if (old) old = JSON.parse(swap(JSON.stringify(old))); } }); s = JSON.parse(t); s.id = mine.id;
    } else if (S.site(s.id) && !isBlank(S.site(s.id))) s.id = 'p-' + ((s.machines[0] && s.machines[0].id) || S.uid());
    return { site: s, mine, old };
  }
  function addPlant(x) { S.saveError = null; const label = x.site.name; S.importJSON({ schema: 'ace-reliability/1', data: { v: 1, sites: [x.site] }, archive: x.old ? { [x.site.id]: x.old } : undefined }, 'merge'); const got = S.site(x.site.id); if (got && !got.name && label) got.name = label; S.setCurrentSite(x.site.id); if (S.saveError) throw fail('save'); return S.site(x.site.id); }
  async function openFile(file) {
    let x; try { if (!file || file.size > MAX_FILE) throw fail('big'); x = readPlant(await new Response(file).text()); } catch (e) { UI.toast(why(e)); return null; }
    const sh = UI.sheet(S.siteLabel(x.site), `<p>${esc(T('This file has {counts}.', { counts: counts(x.site) }))}</p><p>${esc(x.mine ? T('You already have this plant. The newest copy of each job, PM and part is kept, so nothing you did here is lost.') : T('It will be added to this device. Anything already here stays.'))}</p>
      <button class="btn btn-primary btn-block big" type="button" data-add>${esc(T('Add it to this device'))}</button>`);
    sh.querySelector('[data-add]').onclick = () => { try { addPlant(x); } catch (e) { return UI.toast(why(e)); } UI.close(); UI.toast(T('Added')); leaveTo('#today'); };
    return x;
  }
  function pickFile() { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,.txt,application/json,text/plain'; i.hidden = true; document.body.append(i); i.onchange = () => { const f = i.files && i.files[0]; i.remove(); if (f) openFile(f); }; i.addEventListener('cancel', () => i.remove()); i.click(); }

  // ---------- opening what someone sent ----------
  const why = e => ({ cut: T('This link is not complete. It may have been cut off on the way. Ask them to send it again.'), big: T('This is too big to open here.'), file: T('This is not a plant file from Ace Reliability.'), save: T('Could not save it on this device. Free up some space and try again.') }[e && e.code] || T('This link does not hold a job. Ask them to send it again.'));
  const leaveTo = h => location.replace(h);   // takes the long link out of the address bar and the history, and still tells the app
  const inBrowser = () => !(navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches));
  const isPhoneApple = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const linkIn = t => { const m = /#in-([\w-]+)/.exec(String(t || '').slice(0, 200000)); return m ? m[1] : null; };

  // file: someone came here to bring a backup back, so the file button is the main one and stands first
  function openPage(el, trouble, file) {
    if (file) {
      el.innerHTML = App.head(T('Bring in a backup'), T('Pick the backup file you saved. Every machine, PM and job in it comes back.')) + `<button class="btn btn-primary btn-block big" type="button" data-file>${ic('sheet')}${esc(T('Choose the file'))}</button>`;
      el.querySelector('[data-file]').onclick = pickFile; return;
    }
    el.innerHTML = App.head(T('Open a link or file'), T('Someone sent you a job or a whole plant. Bring it in here.')) + `${trouble ? `<p class="notice warn" role="alert">${esc(trouble)}</p><br>` : ''}
      <form class="card"><label for="hoPaste">${esc(T('Paste the link or the whole message'))}</label><textarea id="hoPaste" rows="3" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea><p class="hint" role="alert" id="hoMsg"></p><button class="btn btn-primary btn-block big" type="submit">${esc(T('Open the link'))}</button></form>
      <div class="card"><h2>${esc(T('A plant file'))}</h2><p>${esc(T('The file your lead saved or sent, with every machine and its history.'))}</p><button class="btn btn-block" type="button" data-file>${ic('sheet')}${esc(T('Choose the file'))}</button></div>`;
    el.querySelector('form').onsubmit = e => { e.preventDefault(); const l = linkIn(el.querySelector('textarea').value); if (!l) { el.querySelector('#hoMsg').textContent = T('There is no Ace link in that. Copy the whole message and paste it again.'); return; } App.go('in', l); };
    el.querySelector('[data-file]').onclick = pickFile;
  }

  function arrived(el, p, raw) {
    const x = plan(p), j = p.job, done = j.status === 'done', m = x.machine || p.machine, who = p.from, v = { no: j.no || (x.job && x.job.no) || '', who, by: j.doneBy || who };
    const top = p.kind === 'report' ? (who ? T('{who} reported a problem', v) : T('Someone reported a problem')) : done ? (v.by ? T('{by} finished job {no}', v) : T('Job {no} is finished', v)) : who ? T('Job {no} from {who}', v) : T('Job {no}', v);
    const facts = [j.down && !done ? [T('Machine is down'), 'bad'] : j.prio === 1 && !done ? [T('Now'), 'bad'] : null, j.due && !done ? [T('Due: {day}', { day: T(C.dueLabel(j.due)) })] : null, j.minutes ? [App.minText(j.minutes)] : null, j.steps.length ? [T('{n} steps', { n: j.steps.length })] : null].filter(Boolean);
    const ask = { new: x.removed ? T('You removed this job. Add it back?') : T('Add it here?'), update: T('Bring your copy up to date?'), close: T('Close it here too?'), have: T('This job is already on this device'), done: T('This job is already closed on this device') }[x.state];
    const act = { new: T('Add it to this device'), update: T('Update it'), close: T('Close it here') }[x.state], place = x.site ? S.siteLabel(x.site) : p.site.name || T('a new plant'), mName = mLabel(m);
    const goes = x.state === 'have' ? T('Your copy is the same or newer, so there is nothing to add.') : x.state === 'done' ? T('There is nothing left to do.') : x.state === 'close' ? T('It goes into the history of {machine}.', { machine: mName || place }) : x.state === 'update' ? T('Your notes and photos stay.')
      : !m ? T('It goes to {plant}.', { plant: place }) : x.machine ? T('It goes to {plant}, on {machine}.', { plant: place, machine: mName }) : T('{machine} is not on this device yet. It will be added to {plant} too.', { machine: mName, plant: place });
    const bad = j.steps.filter(s => s.ok === false), used = j.parts.map(q => (q.qty > 1 ? q.qty + ' × ' : '') + q.name).filter(Boolean);
    const card = (h, body) => `<div class="card"><h2>${esc(h)}</h2>${body}</div>`, say = s => `<p class="ho-text">${esc(s)}</p>`, list = l => `<ul class="ho-log">${l.join('')}</ul>`;
    el.innerHTML = `<div class="steel"><div class="ho-hero"><div class="grow"><p class="ho-from">${esc(top)}</p><h1>${esc(T(j.title))}</h1><p>${esc([mName, p.site.name].filter(Boolean).join(' · '))}</p></div><span>${thumbOf(m)}</span></div>${facts.length ? `<ul class="ho-facts">${facts.map(f => `<li class="${f[1] || ''}">${esc(f[0])}</li>`).join('')}</ul>` : ''}</div>
      <h2 class="ho-ask">${esc(ask)}</h2><p class="ho-goes">${esc(goes)}</p>
      ${done && (j.fix || used.length) ? card(T('What was done'), (j.fix ? say(T(j.fix)) : '') + (used.length ? say(T('Parts used: {parts}', { parts: used.join(', ') })) : '')) : ''}
      ${bad.length ? card(T('Needs a look'), list(bad.map(s => `<li><b>${esc(T(s.text))}</b><small>${esc([s.value != null ? s.value + ' ' + T(s.unit || '') : '', s.note].filter(Boolean).join(' · '))}</small></li>`))) : ''}
      ${j.from && j.from.text && !done ? card(T('Why'), say(T(j.from.text))) : ''}${j.notes.length ? card(T('Notes'), list(j.notes.map(n => `<li>${esc(n.text)}<small>${esc([n.who, T(S.ago(n.t))].filter(Boolean).join(' · '))}</small></li>`))) : ''}
      ${p.log.length && !done ? card(T('Last on this machine'), list(p.log.slice().reverse().map(e => `<li>${esc(T(e.text))}<small>${esc(T(S.ago(e.t)))}</small></li>`))) : ''}
      <div class="sticky-act stack">${act ? `<button class="btn btn-primary btn-block big" type="button" data-add>${ic('check')}${esc(act)}</button>` : `<a class="btn btn-primary btn-block big" href="${esc(App.link('job', x.job.id))}" data-open>${esc(T('Open the job'))}</a>`}</div>
      <button class="btn btn-ghost btn-block" type="button" data-no>${esc(T('Not now'))}</button>
      ${isPhoneApple() && inBrowser() ? `<div class="notice"><p>${esc(T('Is Ace on your home screen? That app keeps its own records. Copy this link, then in the app tap More and Open a link or file.'))}</p><button class="btn btn-block" type="button" data-copy>${esc(T('Copy the link'))}</button></div>` : ''}`;
    const on = (k, f) => { const b = el.querySelector(`[data-${k}]`); if (b) b.onclick = f; };
    on('add', () => { let r; try { r = apply(p); } catch (e) { return UI.toast(why(e), 6000); } UI.toast(r.followUp ? T('Closed. Job {no} was opened for what they found.', { no: r.followUp.no }) : r.closed ? T('Job {no} is closed', { no: r.job.no }) : x.state === 'update' ? T('Job {no} is up to date', { no: r.job.no }) : T('Job {no} is on this device', { no: r.job.no })); leaveTo(App.link('job', r.job.id)); });
    on('open', e => { e.preventDefault(); leaveTo(App.link('job', x.job.id)); }); on('no', () => leaveTo('#today'));
    on('copy', async () => UI.toast(await copy(UI.WORK + '#in-' + raw) ? T('Link copied') : T('Could not copy. Copy it from the message instead.')));
  }
  App.view('in', { tab: 'more', title: a => a === 'file' ? 'Bring in a backup' : 'Sent to you', render(el, arg) {
    if (!arg || arg === 'file') return openPage(el, '', arg === 'file'); let p; try { p = decode(arg); } catch (e) { return openPage(el, why(e)); } arrived(el, p, arg);
  } });

  window.AceHandoff = { sendJob: i => send(i, 'job'), sendBack: i => send(i, 'back'), sendReport, sendPlant, backup, backupDue, openFile, pickFile, cameIn: i => { const w = C.job(i); return !!(w && w.via); },
    canSend: () => !window.ACE_PRIVATE, inBrowser, isPhoneApple, _: { encode, decode, inflate, shape, pack, plan, apply, linkFor, linkIn, plantFile, readPlant, addPlant } };
})();
