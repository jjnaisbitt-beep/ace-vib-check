/* Ace Reliability shared data store.
 * One record per customer site and per machine, used by every tool (route, vibration, site map, cost).
 * Records live in localStorage under KEY. Big files (site map images, photos) live in IndexedDB via AceStore.blobs.
 * Each tool keeps its own extra fields on the machine (m.spots for vibration, m.route, m.cost, m.map) and
 * must leave fields it doesn't know alone. History from every tool goes in m.log through AceStore.log().
 *
 * Shape:
 *  { v:1, sites:[ { id, name, customer, address, lat, lon, notes, map:{...}, machines:[ Machine ] } ],
 *    current:{ site }, settings:{ mail, who, company, phone } }
 *  Machine: { id, name, tag, type, hp, rpm, volts, hoursPerDay, daysPerWeek, location, notes,
 *             spots:[...], route:{...}, cost:{...}, map:{...}, log:[ {t, tool, level, status, text, data} ] }
 *  Maintenance records (shared/cmms.js) live on the site: pms[], wos[], parts[], people[], woSeq, gone{recordId:t}. Every one has
 *  id, created and updated, so two copies can be merged record by record (newest wins). gone{} remembers deletes.
 *  In memory every record has its full shape. In localStorage a finished job is kept short (packJob); jobs finished more than 120 days ago move to
 *  IndexedDB, one bundle per site and month ("arch:<site>:<month>"), and leave day counts behind in site.arch (see "old jobs" below and cmms.js).
 *  data.gone{siteKey:t} remembers deleted sites, site.gone{id:t} deleted machines and records.
 *  level is the shared 1-5 scale: 1 GOOD, 2 OKAY, 3 WATCH IT, 4 FIX SOON, 5 CALL ACE.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.AceStore = factory(root);
})(typeof self !== 'undefined' ? self : this, function (G) {
  'use strict';
  const KEY = 'ace-reliability-v1';
  const OLD_VIB_KEY = 'ace-vib-check-v1';
  const LS = (G && G.localStorage) || null;
  const LEVELS = [null,
    { n: 1, key: 'good', label: 'GOOD', color: '#2E7D32' },
    { n: 2, key: 'okay', label: 'OKAY', color: '#7CB342' },
    { n: 3, key: 'watch', label: 'WATCH IT', color: '#E8A100' },
    { n: 4, key: 'fix', label: 'FIX SOON', color: '#E65100' },
    { n: 5, key: 'call', label: 'CALL ACE', color: '#BF1E2E' }];
  const ROUTE_TO_LEVEL = { OK: 1, WATCH: 3, ALERT: 5 };
  const TOOL_NAMES = { vib: 'Vibration check', route: 'PM route', cost: 'Running cost', map: 'Site map', hub: 'Machines', work: 'Work' };
  const listeners = [];
  // Where records are kept. The default is this browser. A hosted version passes its own backend to AceStore.useBackend():
  //   { name, shared:bool, read()->object|null (sync, last known copy), write(object), watch(fn) } and nothing else in the app changes.
  /* Several tabs share one text, and a browser may show a tab the others' writes a moment late. So every write notes, in data.saw{tab: time}, which writes of
   * each tab it already contains. seen: the text this tab last read or wrote. common: the last one it read. mine: its own last few. See catchUp(). */
  let seen = null, seenAt = 0, common = null, mine = [], lastOwn = 0; const TAB = Math.random().toString(36).slice(2, 8);
  const local = { name: 'this device', shared: false,
    read: () => { const t = raw(), d = parse(t); if (d) { seen = common = t; seenAt = d.savedAt || 0; } return d; },
    write: d => { if (!LS) return; const at = d.savedAt || Date.now(); d.saw = Object.fromEntries(Object.entries(Object.assign({}, isObj(d.saw) ? d.saw : {}, { [TAB]: at })).sort((a, b) => b[1] - a[1]).slice(0, 8)); const t = JSON.stringify(pack(d)).replace(/[\u0100-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')); LS.setItem(KEY, t); seen = t; seenAt = lastOwn = at; mine = mine.concat({ at, t }).slice(-3); } };   // plain letters only: some browsers count every letter double as soon as one fancy one is in the text
  let backend = local;
  const RECORDS = ['pms', 'wos', 'parts'];
  let D = null;

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  /* The version of the saved format, kept in data.v. New fields don't change it: every build leaves fields it doesn't know alone.
   * When a field changes meaning or type, or goes away: raise FORMAT and add FORMAT_STEPS[old version] = d => { change d in place }.
   * Data from a later build keeps its own number. tests/upgrade.test.js checks both on every push. */
  const FORMAT = 1, FORMAT_STEPS = {};
  function stepUp(d) { let v = Number.isInteger(d.v) && d.v > 0 ? d.v : 1; while (v < FORMAT) { if (FORMAT_STEPS[v]) FORMAT_STEPS[v](d); v++; } d.v = v; return d; }
  const blank = () => ({ v: FORMAT, sites: [], current: { site: null }, settings: { mail: 'j.naisbitt@aceelectricmotor.com', who: '', company: '', phone: '' } });

  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  // Deep copy that drops keys able to change prototypes (__proto__, constructor, prototype).
  function clean(x, depth) {
    if (depth > 40) return null;
    if (Array.isArray(x)) return x.map(v => clean(v, depth + 1));
    if (isObj(x)) { const o = {}; for (const k of Object.keys(x)) { if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue; o[k] = clean(x[k], depth + 1); } return o; }
    return typeof x === 'number' && !Number.isFinite(x) ? null : x;
  }
  function read(k) { try { return LS ? JSON.parse(LS.getItem(k)) : null; } catch (e) { return null; } }
  const raw = () => { try { return LS ? LS.getItem(KEY) : null; } catch (e) { return null; } };
  const parse = t => { try { return t ? unpack(JSON.parse(t)) : null; } catch (e) { return null; } };

  // ---------- finished jobs, kept short on disk ----------
  const eq = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length !== b.length ? false : Array.isArray(a) && !a.length && Array.isArray(b)) || (a != null && b != null && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k), num = v => typeof v === 'number' && Number.isFinite(v);
  // What a finished job has when nobody filled anything in. Fields equal to this, or to the PM the job came from, are left out.
  const PLAIN = { kind: 'pm', status: 'done', prio: 2, down: false, by: '', who: '', due: '', minutes: null, doneBy: '', fix: '', tags: [], parts: [], photos: [], notes: [], from: null, ace: null, waitFor: '', machineId: null, machineName: '', title: '',
    lockout: false, qualified: false, certified: false, care: '', every: null };
  const FROM_PM = ['machineId', 'title', 'lockout', 'qualified', 'certified', 'care', 'every'], ANSWER = new Set(['ok', 'value', 'level', 'note', 'skipped', 'photo', 'photos']);
  function plainFor(p, name) { const d = Object.assign({}, PLAIN); if (p) FROM_PM.forEach(k => { if (p[k] != null) d[k] = p[k]; }); d.machineName = name(d.machineId); return d; }
  const question = st => { const o = {}; Object.keys(st).forEach(k => { if (!ANSWER.has(k)) o[k] = st[k]; }); return o; };
  function packStep(st) {
    const a = {}; let n = 0; Object.keys(st).forEach(k => { if (ANSWER.has(k)) { a[k] = st[k]; n++; } });
    if (!n) return 0; if (n === 1) { if (a.ok === true) return 1; if (a.ok === false) return 2; if (a.skipped === true) return 3; }
    return n === 3 && a.ok === true && a.level === 1 && (num(a.value) || typeof a.value === 'string') ? [a.value] : a;
  }
  const sameQuestion = (x, y) => { if (!isObj(x) || !isObj(y)) return false; let n = 0; for (const k in x) if (!ANSWER.has(k)) { if (x[k] !== y[k]) return false; n++; } for (const k in y) if (!ANSWER.has(k)) n--; return n === 0; };
  const openStep = a => a === 1 ? { ok: true } : a === 2 ? { ok: false } : a === 3 ? { skipped: true } : Array.isArray(a) ? { value: a[0], level: 1, ok: true } : isObj(a) ? a : {};
  function packJob(w, p, name, plain) {
    if (w.status !== 'done' || !num(w.done) || !num(w.created) || !num(w.updated) || w.z) return w;
    const o = { id: w.id, z: 1, t: [w.done, w.done - w.created, num(w.started) ? w.done - w.started : null, w.updated - w.done] }, d = plain || plainFor(p, name), none = [], mn = w.machineId !== d.machineId ? name(w.machineId) : d.machineName;
    for (const k in d) if (w[k] === undefined) none.push(k);
    Object.keys(w).forEach(k => {
      if (k === 'id' || k === 'done' || k === 'created' || k === 'updated' || w[k] === undefined) return;
      if (k === 'started' && (w.started === null || num(w.started))) return;
      if (k === 'steps') { if (!Array.isArray(w.steps)) o.steps = w.steps; else if (w.steps.length) { if (p && Array.isArray(p.steps) && p.steps.length === w.steps.length && w.steps.every((x, i) => sameQuestion(x, p.steps[i]))) o.s = w.steps.map(packStep); else o.steps = w.steps; } return; }
      if (k === 'machineName' ? w[k] === mn : has(d, k) && eq(w[k], d[k])) return;
      o[k] = w[k];
    });
    if (!has(w, 'started')) none.push('started'); if (!Array.isArray(w.steps)) { if (w.steps === undefined) none.push('steps'); }
    if (none.length) o.x = none; return o;
  }
  function openJob(o, p, name) {
    if (!o || !o.z || !Array.isArray(o.t)) return o;
    const d = plainFor(p, name), w = { id: o.id }, [done, c, s, u] = o.t; if (has(o, 'machineId')) d.machineName = name(o.machineId);
    Object.keys(d).forEach(k => { w[k] = d[k] !== null && typeof d[k] === 'object' ? clean(d[k], 0) : d[k]; });
    Object.assign(w, { done, created: done - c, started: s == null ? null : done - s, updated: done + u, steps: [] });
    Object.keys(o).forEach(k => { if (k !== 'z' && k !== 't' && k !== 's' && k !== 'x') w[k] = o[k]; });
    if (Array.isArray(o.s)) w.steps = o.s.map((a, i) => Object.assign(question((p && Array.isArray(p.steps) && p.steps[i]) || { id: 's' + i, text: '', kind: 'check' }), openStep(a)));
    (o.x || []).forEach(k => { delete w[k]; }); return w;
  }
  // What a finished job writes on its line in the machine's history. Left out on disk while the job is there to tell it again.
  function doneData(w) {
    const readings = {}; (w.steps || []).forEach(s => { if (s.kind === 'reading' && s.value !== '' && s.value != null) readings[s.text] = { value: s.value, unit: s.unit || '', level: s.level || null }; });
    const o = { wo: w.id, no: w.no, event: 'done', kind: w.kind, by: w.doneBy, minutes: w.minutes, tags: w.tags, parts: (w.parts || []).map(u => ({ partId: u.partId || null, name: u.name, qty: u.qty })), readings, due: w.due || '' }; if (w.pmId) o.pm = w.pmId; return o;
  }
  // Is this history line still what the job would write? The same as eq(x, doneData(w)), without building it.
  function sameDone(x, w) {
    let n = 0; for (const k in x) n++;
    if (n !== (w.pmId ? 11 : 10) || x.no !== w.no || x.kind !== w.kind || x.by !== w.doneBy || x.minutes !== w.minutes || x.due !== (w.due || '') || (w.pmId && x.pm !== w.pmId) || !x.readings || !Array.isArray(x.parts)) return false;
    return !w.parts.length && !x.parts.length && !w.steps.some(s => s.kind === 'reading') && !Object.keys(x.readings).length ? eq(x.tags, w.tags) : eq(x, doneData(w));
  }
  function names(s) { const by = new Map((s.machines || []).map(m => [m.id, m.name])); return id => by.get(id) || ''; }
  function pack(d) {
    const out = Object.assign({ v: d.v, savedAt: d.savedAt }, d);
    out.sites = (d.sites || []).map(s => {
      if (!Array.isArray(s.wos) || !s.wos.some(w => w.status === 'done')) return s;
      const pm = new Map((s.pms || []).map(p => [p.id, p])), name = names(s), done = new Map(); s.wos.forEach(w => { if (w.status === 'done') done.set(w.id, w); });
      const plain = new Map(), plainOf = id => { let d = plain.get(id); if (!d) plain.set(id, d = plainFor(pm.get(id), name)); return d; };
      return Object.assign({}, s, { wos: s.wos.map(w => packJob(w, pm.get(w.pmId), name, plainOf(w.pmId))), machines: (s.machines || []).map(m => {
        if (!Array.isArray(m.log)) return m; let ch = false;
        const log = m.log.map(e => { const x = e && e.data, w = x && x.event === 'done' && !x.declined && done.get(x.wo); if (!w || !sameDone(x, w)) return e; ch = true; return Object.assign({}, e, { data: { wo: x.wo, z: 1 } }); });
        return ch ? Object.assign({}, m, { log }) : m; }) });
    });
    return out;
  }
  function unpack(d) {
    if (!isObj(d) || !Array.isArray(d.sites)) return d;
    d.sites.forEach(s => {
      if (!isObj(s) || !Array.isArray(s.wos)) return; const ms = (Array.isArray(s.machines) ? s.machines : []).filter(isObj), pm = new Map((Array.isArray(s.pms) ? s.pms : []).filter(isObj).map(p => [p.id, p])), name = names({ machines: ms }), by = new Map();
      s.wos = s.wos.map(w => { const o = isObj(w) && w.z ? openJob(w, pm.get(w.pmId), name) : w; if (isObj(o)) by.set(o.id, o); return o; });
      ms.forEach(m => (Array.isArray(m.log) ? m.log : []).forEach(e => { if (e && e.data && e.data.z) { const w = by.get(e.data.wo); e.data = w ? doneData(w) : { wo: e.data.wo, event: 'done' }; } }));
    });
    return d;
  }

  // ---------- making any copy safe to use, whatever it came from ----------
  const STATUSES = ['new', 'open', 'wait', 'done'], KINDS = ['fix', 'pm', 'project'], UNITS = ['day', 'week', 'month', 'year'], STEPS = ['check', 'reading', 'photo'];
  const word = (r, ks) => ks.forEach(k => { if (typeof r[k] !== 'string') r[k] = typeof r[k] === 'number' ? String(r[k]) : ''; });
  const maybe = (r, ks) => ks.forEach(k => { if (r[k] != null && typeof r[k] !== 'string') { if (typeof r[k] === 'number') r[k] = String(r[k]); else delete r[k]; } });
  const time = (r, ks) => ks.forEach(k => { if (r[k] != null && !(num(r[k]) && r[k] >= 0)) { const n = Number(r[k]); if (typeof r[k] === 'string' && n > 0) r[k] = n; else delete r[k]; } });
  const listOf = (r, k, ok) => { if (!Array.isArray(r[k])) r[k] = []; else if (!r[k].every(ok)) r[k] = r[k].filter(ok); };
  const isStr = x => typeof x === 'string';
  function tidySteps(r) { listOf(r, 'steps', isObj); r.steps.forEach(x => { if (!isStr(x.id) || !x.id) x.id = uid(); word(x, ['text']); if (!STEPS.includes(x.kind)) x.kind = 'check'; maybe(x, ['note', 'unit']); if (x.value != null && typeof x.value === 'object') delete x.value; if (x.level != null && !(x.level >= 1 && x.level <= 5)) x.level = null; }); }
  function tidyPm(p) {
    word(p, ['title', 'who', 'next', 'machineId']); if (!p.title.trim()) p.title = 'PM check'; maybe(p, ['care', 'tpl', 'since']); if (p.src != null && !isStr(p.src) && !Array.isArray(p.src)) p.src = '';
    const e = isObj(p.every) ? p.every : (p.every = {}); if (!(Number(e.n) >= 1)) e.n = 1; else if (!Number.isInteger(e.n)) e.n = Math.round(Number(e.n)); if (!UNITS.includes(e.unit)) e.unit = 'month';
    if (p.next && !/^\d{4}-\d{2}-\d{2}$/.test(p.next)) p.next = ''; time(p, ['last', 'created', 'updated']); if (p.minutes != null && !num(p.minutes)) p.minutes = Number(p.minutes) || null; tidySteps(p);
  }
  function tidyJob(w) {
    word(w, ['title', 'who', 'by', 'doneBy', 'due', 'fix', 'machineName']); if (!w.title.trim()) w.title = 'Job'; maybe(w, ['waitFor', 'care', 'why', 'machineId', 'pmId']); if (w.due && !/^\d{4}-\d{2}-\d{2}$/.test(w.due)) w.due = '';
    if (![1, 2, 3].includes(w.prio)) w.prio = [1, 2, 3].includes(Number(w.prio)) ? Number(w.prio) : 2; if (!STATUSES.includes(w.status)) w.status = 'open'; if (!KINDS.includes(w.kind)) w.kind = 'fix';
    time(w, ['created', 'updated', 'started', 'done', 'reopened']); if (w.no != null && !num(w.no)) w.no = Number(w.no) || 0; if (w.status === 'done' && !w.done) w.done = w.updated || w.created || Date.now(); if (!w.created) w.created = w.done || w.updated || Date.now();
    if (w.minutes != null && !num(w.minutes)) w.minutes = Number(w.minutes) || null; if (w.down !== true && w.down !== false) w.down = !!w.down;
    tidySteps(w); ['tags', 'photos'].forEach(k => listOf(w, k, isStr)); listOf(w, 'notes', isObj); w.notes.forEach(n => { word(n, ['text', 'who']); time(n, ['t']); }); listOf(w, 'parts', isObj); w.parts.forEach(p => word(p, ['name']));
    if (w.from != null) { if (!isObj(w.from)) w.from = null; else { maybe(w.from, ['tool', 'text', 'wo']); time(w.from, ['t']); if (w.from.level != null && !num(w.from.level)) delete w.from.level; } } if (w.ace != null && !isObj(w.ace)) w.ace = null;
    if (w.declined && !w.why && isStr(w.declined)) w.why = w.declined;
  }
  function tidyPart(p) { word(p, ['name', 'no', 'maker', 'bin', 'note']); if (!p.name.trim()) p.name = 'Part'; ['qty', 'min'].forEach(k => { if (p[k] != null && !num(p[k])) p[k] = p[k] === '' || !Number.isFinite(Number(p[k])) ? null : Number(p[k]); }); listOf(p, 'machineIds', isStr); time(p, ['created', 'updated']); }
  function tidyMachine(m) {
    if (!isStr(m.name) || !m.name) m.name = num(m.name) ? String(m.name) : 'Machine'; if (!isStr(m.type) || !/^[\w -]{1,40}$/.test(m.type)) m.type = 'motor'; maybe(m, ['tag', 'area', 'location', 'notes', 'crit', 'spare', 'parentId']); time(m, ['created', 'updated']);
    if (m.spots != null && !Array.isArray(m.spots)) delete m.spots; else if (m.spots) m.spots = m.spots.filter(isObj); ['route', 'cost', 'map'].forEach(k => { if (m[k] != null && !isObj(m[k])) delete m[k]; });
    m.log.forEach(e => { if (e.text != null && !isStr(e.text)) e.text = num(e.text) ? String(e.text) : ''; if (e.tool != null && !(isStr(e.tool) && /^\w{1,20}$/.test(e.tool))) e.tool = 'hub'; if (e.level != null && !(Number.isInteger(e.level) && e.level >= 1 && e.level <= 5)) delete e.level; if (e.data != null && !isObj(e.data)) delete e.data; if (e.t != null && !num(e.t)) e.t = Number(e.t) || 0; });
  }

  function normalize(d) {
    d = stepUp(Object.assign(blank(), isObj(d) ? Object.assign({ v: 1 }, d) : {}));
    d.settings = Object.assign(blank().settings, isObj(d.settings) ? d.settings : {}); maybe(d.settings, ['mail', 'who', 'company', 'phone', 'lang']); if (d.gone != null && !isObj(d.gone)) d.gone = {};
    d.current = d.current || { site: null };
    if (!d.current || typeof d.current !== 'object') d.current = { site: null };
    if (!Array.isArray(d.sites)) d.sites = [];
    d.sites = d.sites.filter(isObj);
    d.sites.forEach(s => {
      if (!s.id || typeof s.id !== 'string') s.id = uid();
      if (!Array.isArray(s.machines)) s.machines = [];
      RECORDS.forEach(k => { if (s[k] != null) s[k] = (Array.isArray(s[k]) ? s[k] : []).filter(x => isObj(x) && typeof x.id === 'string'); });
      if (s.people != null) s.people = (Array.isArray(s.people) ? s.people : []).filter(x => typeof x === 'string');
      if (s.gone != null && !isObj(s.gone)) s.gone = {}; if (s.arch != null && !isObj(s.arch)) delete s.arch; maybe(s, ['name', 'customer', 'address', 'notes']); if (s.name == null) s.name = ''; if (s.routes != null && !Array.isArray(s.routes)) delete s.routes; if (s.woSeq != null && !num(s.woSeq)) s.woSeq = Number(s.woSeq) || 0;
      (s.pms || []).forEach(tidyPm); (s.wos || []).forEach(tidyJob); (s.parts || []).forEach(tidyPart);
      s.machines = s.machines.filter(isObj);
      s.machines.forEach(m => { if (!m.id || typeof m.id !== 'string') m.id = uid(); if (!Array.isArray(m.log)) m.log = []; m.log = m.log.filter(isObj); tidyMachine(m); });
    });
    if (!d.sites.length) d.sites.push({ id: 'main', name: '', machines: [] });
    if (!d.sites.find(s => s.id === d.current.site)) d.current.site = d.sites[0].id;
    return d;
  }

  // One-time copy of the old Vibration Check data (key ace-vib-check-v1). The old key is left in place.
  function migrateVib(d) {
    const o = read(OLD_VIB_KEY);
    if (!o || d.migratedVib) return d;
    let sites = Array.isArray(o.sites) && o.sites.length ? o.sites : [{ id: 'main', name: '', machines: o.machines || [] }];
    sites.forEach(os => {
      let s = d.sites.find(x => x.id === os.id);
      if (!s) {
        // Fill the empty default site instead of adding a second one.
        const empty = d.sites.length === 1 && d.sites[0].id === 'main' && !d.sites[0].machines.length && !d.sites[0].name;
        if (empty) d.sites = [];
        s = { id: os.id || uid(), name: os.name || '', machines: [] }; d.sites.push(s);
      }
      (os.machines || []).forEach(om => {
        if (s.machines.find(x => x.id === om.id)) return;
        const m = JSON.parse(JSON.stringify(om));
        if (!m.spots) m.spots = [{ id: 'main', name: 'Motor', last: m.last || null, base: null }];
        delete m.last; m.log = Array.isArray(m.log) ? m.log : [];
        // Each spot's last reading goes into the shared history too, so Home, the machine page and the report show it.
        if (!m.log.length) {
          const lvOf = v => typeof v === 'number' ? Math.max(0, Math.min(5, Math.round(v))) : ({ OK: 1, BASE: 1, WATCH: 3, ALERT: 5 })[v] || 0;
          const done = m.spots.filter(x => x && x.last && x.last.t && lvOf(x.last.level));
          done.forEach(x => m.log.push({ t: x.last.t, tool: 'vib', level: lvOf(x.last.level), text: (m.spots.length > 1 ? x.name + ': ' : '') + 'Last vibration check.',
            data: Object.assign({ spot: x.id, spotName: x.name, mode: x.last.mode || 'sensor', migrated: true }, typeof x.last.val === 'number' ? { value: x.last.val, unit: 'in/s' } : {}) }));
          m.log.sort((a, b) => a.t - b.t);
          if (done.length > 1) {
            const worst = Math.max.apply(null, done.map(x => lvOf(x.last.level)));
            m.log.push({ t: m.log[m.log.length - 1].t, tool: 'vib', level: worst, text: 'Last vibration check, whole machine.', data: { summary: true, spots: done.length, migrated: true } });
          }
        }
        s.machines.push(m);
      });
    });
    if (o.mail) d.settings.mail = o.mail;
    if (o.who) d.settings.who = o.who;
    d.vib = Object.assign({}, d.vib || {}, { mode: o.mode || 'sensor', fsG: o.fsG || 115.6 });
    if (o.site && d.sites.find(s => s.id === o.site)) d.current.site = o.site;
    d.migratedVib = true;
    return d;
  }

  function load() {
    D = backend.read();
    const fresh = !D, was = !!(D && D.migratedVib);
    D = normalize(migrateVib(normalize(D)));
    if (fresh || (D.migratedVib && !was)) save();
    return D;
  }
  function get() { return D || load(); }
  const tell = (f, how) => { try { f(D, how); } catch (e) { if (G && G.console && G.console.error) G.console.error('Ace store: a screen could not take the change', e); } };
  const shout = how => listeners.slice().forEach(f => tell(f, how));
  const event = (name, detail) => { try { if (G && G.dispatchEvent && G.CustomEvent) G.dispatchEvent(new G.CustomEvent(name, { detail })); } catch (e) {} };
  function save() {
    if (!D) return;
    if (backend === local) catchUp(true);
    D.savedAt = Math.max(Date.now(), seenAt + 1); const was = api.saveError;
    try { backend.write(D); api.saveError = null; if (was) event('ace:save-ok'); room(); }
    catch (e) {
      api.saveError = e;
      if (!was) {      // said once, when it starts; saveError stays set until a save lands
        if (G && G.console) console.warn('Ace store: could not save', e);
        event('ace:save-failed', e);
        // The maintenance screens show a band with a way out; every other page says it in a pop-up, as it always has.
        if (G && G.AceUI && G.AceUI.toast && !G.AceUI.showsSaveErrors) G.AceUI.toast('This phone is out of space for Ace data. Save a backup in Settings, then delete old routes or photos.', 8000);
      }
      if (api.makeRoom) api.makeRoom();
    }
    shout('local');
  }
  /* Another tab saved since we last looked. When its copy already contains everything saved here, and nothing waits to be saved, it is simply taken.
   * Otherwise both are joined record by record, in place, because screens hold on to the records they show.
   * waiting: there is a change here that is not saved yet. Says 'took', 'joined' (ours has more than what is stored) or false (nothing new). */
  function catchUp(waiting) {
    const t = raw(); if (!t || t === seen || !D) return false; const theirs = parse(t); if (!isObj(theirs) || !Array.isArray(theirs.sites)) return false;
    const k = isObj(theirs.saw) ? theirs.saw[TAB] || 0 : Infinity, whole = k >= lastOwn, was = seen; let more = false;
    if (whole && !waiting && !api.saveError) D = normalize(theirs);
    else {
      const base = parse(whole ? was : (mine.find(x => x.at === k) || { t: common }).t) || {}, told = Object.assign({}, D.saw); Object.keys(theirs.saw || {}).forEach(x => { told[x] = Math.max(told[x] || 0, theirs.saw[x]); });
      delete base.saw; delete theirs.saw; delete D.saw; merge3(base, D, theirs); D = normalize(D);
      D.sites.forEach(s => { const g = s.gone || {}; RECORDS.forEach(r => { if (s[r]) s[r] = s[r].filter(x => !(g[x.id] >= (x.updated || 0))); }); s.machines = s.machines.filter(m => !(g[m.id] >= born(m))); numbers(s); joinPms(s); dropStale(s); });
      more = body(D) !== body(theirs); D.saw = told;
    }
    seen = common = t; seenAt = Math.max(seenAt, theirs.savedAt || 0); return more ? 'joined' : 'took';
  }
  const body = d => JSON.stringify(Object.assign({}, d, { savedAt: 0, saw: 0 }));
  // Something came in from another tab: take it, tell the pages, and put the joined copy back when the other tab was missing something of ours.
  function hear() { const how = catchUp(false); if (!how) return false; if (how === 'joined') save(); shout('remote'); return true; }
  const same3 = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const idOf = x => isObj(x) ? (isStr(x.id) ? x.id : isStr(x.machineId) && x.wo == null && !x.t ? x.machineId : null) : null, keyed = l => l.every(x => idOf(x) != null) && new Set(l.map(idOf)).size === l.length;
  // Three-way: a side that didn't change gives way to the side that did. Both changed the same field: the newer record (updated) wins, else ours.
  function merge3(b, o, t) {
    const theirs = Number(t.updated) > (Number(o.updated) || 0);
    new Set(Object.keys(o).concat(Object.keys(t))).forEach(k => {
      const B = isObj(b) ? b[k] : undefined, O = o[k], T = t[k]; if (same3(O, T) || same3(B, T)) return;
      const lists = Array.isArray(O) && Array.isArray(T);
      if (same3(B, O) && !(isObj(O) && isObj(T)) && !(lists && keyed(O) && keyed(T))) { if (T === undefined) delete o[k]; else o[k] = T; return; }
      if (k === 'gone' && isObj(O) && isObj(T)) { Object.keys(T).forEach(x => { if (T[x] > (O[x] || 0)) O[x] = T[x]; }); return; }
      if (k === 'arch' && isObj(O) && isObj(T)) { Object.keys(T).forEach(x => { if (!O[x] || T[x].n > O[x].n) O[x] = T[x]; }); return; }
      if (isObj(O) && isObj(T)) return merge3(isObj(B) ? B : {}, O, T);
      if (lists) { o[k] = lists3(Array.isArray(B) ? B : [], O, T, k); return; }
      if (k === 'woSeq' || k === 'updated') { o[k] = Math.max(Number(O) || 0, Number(T) || 0); return; }
      if (theirs && T !== undefined) o[k] = T;
    });
    return o;
  }
  function lists3(b, o, t, name) {
    if (keyed(o) && keyed(t) && keyed(b)) {
      const B = new Map(b.map(x => [idOf(x), x])), T = new Map(t.map(x => [idOf(x), x])), O = new Set(o.map(idOf)), out = [];
      o.forEach(x => { const y = T.get(idOf(x)), z = B.get(idOf(x)); if (y) out.push(merge3(z || {}, x, y)); else if (!z) out.push(x); });     // in the base but not there any more: deleted in the other tab
      t.forEach(y => { if (!O.has(idOf(y)) && !B.has(idOf(y))) out.push(y); }); return out;
    }
    const key = x => JSON.stringify(x), B = new Set(b.map(key)), T = new Set(t.map(key)), O = new Set(o.map(key));
    const out = o.filter(x => T.has(key(x)) || !B.has(key(x))).concat(t.filter(x => !O.has(key(x)) && !B.has(key(x))));
    return name === 'log' || name === 'notes' ? out.sort((x, y) => (x.t || 0) - (y.t || 0)) : out;
  }
  function on(fn) { listeners.push(fn); }
  if (G && G.addEventListener) {
    G.addEventListener('storage', e => { if (e.key !== KEY && e.key !== null) return; if (backend !== local) return;
      if (!raw() || !D) { D = normalize(local.read()); shout('remote'); } else hear(); });
    // Coming back to a page the browser kept frozen: it slept through what other tabs did.
    const wake = () => { if (backend === local && D) hear(); };
    G.addEventListener('pageshow', e => { if (e && e.persisted) wake(); });
    if (G.document && G.document.addEventListener) G.document.addEventListener('visibilitychange', () => { if (!G.document.hidden) wake(); });
  }

  // ---------- how full is it ----------
  const LIMIT = 5200000; let high = false;                        // letters a browser gives one site; most take 5.24 million
  // { used, limit, pct } in letters, for everything this site keeps outside IndexedDB.
  function usage() {
    let used = 0; try { for (let i = 0; LS && i < LS.length; i++) { const k = LS.key(i); if (k == null) continue; used += k.length + (k === KEY && seen ? seen.length : (LS.getItem(k) || '').length); } } catch (e) {}
    if (!used && seen) used = KEY.length + seen.length; const limit = api.saveError ? Math.max(1, Math.min(LIMIT, used)) : LIMIT;
    return { used, limit, pct: api.saveError ? 100 : Math.min(100, Math.round(1000 * used / limit) / 10) };
  }
  function room() { if (!seen || seen.length < LIMIT * .5) { high = false; return; } const u = usage(); if (u.pct >= 70 && !high) { high = true; event('ace:storage-high', u); } else if (u.pct < 65) high = false; }

  // Take a newer copy that came from somewhere else (a shared backend) and tell the pages. It is checked like any other file.
  function receive(d) { D = normalize(clean(d, 0)); shout('remote'); }
  function useBackend(b) {
    backend = b || local; api.backend = backend; D = null; load();
    if (backend.watch) backend.watch(receive);
    shout('remote');
    return D;
  }

  // ---- sites ----
  const sites = () => get().sites;
  const site = id => get().sites.find(s => s.id === id) || null;
  const currentSite = () => site(get().current.site) || get().sites[0];
  // Going to a real site ends a showing of the sample plant (below).
  function setCurrentSite(id) { const s = site(id); if (s) { const c = get().current; c.site = id; if (!s.demo) { delete c.showing; delete c.back; } save(); } return currentSite(); }
  // ---- showing the sample plant to someone ----
  // While showing, the switcher and Home list only the sample plant, so a customer never sees the tech's own sites; backSite() is the
  // site the tech was on. Nothing in any site changes: only current.showing and current.back are kept (older saves have neither).
  function startShowing(backId) {
    const c = get().current, b = site(backId);
    if (!currentSite().demo) return false;
    c.showing = true; if (b && !b.demo) c.back = b.id; save(); return true;
  }
  const showing = () => !!get().current.showing && !!currentSite().demo;
  const shownSites = () => showing() ? get().sites.filter(s => s.demo) : get().sites;
  // The tech's own site to go back to: the one they were on, else the first real site (null when there is none).
  const backSite = () => { const b = site(get().current.back); return b && !b.demo ? b : get().sites.find(s => !s.demo) || null; };
  function endShowing() {
    const c = get().current, b = backSite(); delete c.showing; delete c.back;
    if (b) c.site = b.id; save(); return currentSite();
  }
  // ---- the PM route at a site ----
  // A site walked as a route: two or more machines on the route, at least one with spots. null otherwise.
  // { run: the open run or null, walk: machines on it, done: those with a status in the open run } (Home's count, the route page's own).
  function routeState(s) {
    s = s || currentSite(); if (!s || !Array.isArray(s.machines)) return null;
    const run = (Array.isArray(s.routes) ? s.routes : []).find(r => r && !r.finished && Array.isArray(r.items)) || null;
    const walk = s.machines.filter(m => m && (!(m.route && m.route.skip) || (run && run.items.some(i => i && i.machineId === m.id))));
    if (walk.length < 2 || !walk.some(m => Array.isArray(m.spots) && m.spots.length)) return null;
    const done = run ? walk.filter(m => (run.items.find(i => i && i.machineId === m.id) || {}).status).length : 0;
    return { run, walk: walk.length, done };
  }
  function addSite(f) {
    const d = get();
    const s = Object.assign({ id: uid(), name: 'New site', machines: [] }, f || {});
    if (!Array.isArray(s.machines)) s.machines = [];
    const empty = d.sites.length === 1 && d.sites[0].id === 'main' && !d.sites[0].machines.length && !d.sites[0].name;
    if (empty) d.sites = []; if (d.gone) delete d.gone[siteKey(s)];
    d.sites.push(s); d.current.site = s.id; if (!s.demo) { delete d.current.showing; delete d.current.back; } save(); return s;
  }
  const siteKey = s => s.id === 'main' ? 'main|' + norm(s.name) : s.id;       // every fresh device starts with a site called main, so that id says little
  function updateSite(id, patch) { const s = site(id); if (s) { Object.assign(s, patch); s.updated = Math.max(Date.now(), (s.updated || 0) + 1); save(); } return s; }
  // The sample plant never takes a person's own machines with it: whatever has no demo:true moves to "My machines" first (made if
  // there is none), each with its own history, spots and recordings (kept by machine), and the route runs it was walked on.
  // Returns the site they went to, or null. (app/demo/demo.js does the same for its own Remove; this covers Delete anywhere else.)
  function keepOwn(s) {
    const own = s && s.demo && Array.isArray(s.machines) ? s.machines.filter(m => m && !m.demo) : []; if (!own.length) return null;
    let to = get().sites.find(x => x !== s && !x.demo && !x.name); if (!to) get().sites.push(to = { id: site('main') ? uid() : 'main', name: '', machines: [] });
    const ids = new Set(own.map(m => m.id));
    const runs = (Array.isArray(s.routes) ? s.routes : []).filter(r => r && !r.demo && Array.isArray(r.items) && r.items.some(i => i && ids.has(i.machineId)))
      .map(r => Object.assign({}, r, { items: r.items.filter(i => i && ids.has(i.machineId)) }));
    if (runs.length) to.routes = (Array.isArray(to.routes) ? to.routes : []).concat(runs.filter(r => !(to.routes || []).some(x => x && x.id === r.id)));
    ['pms', 'wos'].forEach(k => { const mine = (Array.isArray(s[k]) ? s[k] : []).filter(r => r && !r.demo && ids.has(r.machineId)); if (mine.length) { s[k] = s[k].filter(r => !mine.includes(r)); to[k] = (Array.isArray(to[k]) ? to[k] : []).concat(mine); } });   // their maintenance records go along
    own.forEach(m => { delete m.map; s.machines.splice(s.machines.indexOf(m), 1); to.machines.push(m); });   // its place on the sample drawing means nothing elsewhere
    return to;
  }
  // What to say in front of anything that leaves the phone. '' for real machines. A person's own machine in the sample plant is never called made up.
  function sampleNote(s, machines) {
    if (!s || !s.demo) return ''; const list = machines || s.machines || [], own = list.filter(m => m && !m.demo).map(m => m.name || 'Machine');
    if (!own.length) return 'SAMPLE, made-up data. '; if (own.length === list.length) return '';
    return own.join(', ') + (own.length > 1 ? ' are' : ' is') + ' real. The rest is SAMPLE, made-up data. ';
  }
  function removeSite(id) {
    const kept = keepOwn(site(id)), was = site(id);
    const d = get(), x = site(id); if (x && !isBlank(x)) { d.gone = d.gone || {}; d.gone[siteKey(x)] = Math.max(Date.now(), siteAt(x)); if (x.arch) Object.keys(x.arch).forEach(k => blobs.del(archKey(id, k)).catch(() => {})); } d.sites = d.sites.filter(s => s.id !== id);
    if (!d.sites.length) d.sites.push({ id: 'main', name: '', machines: [] });
    // The sample plant removed while it was being shown: back to the tech's own site.
    const back = d.current.showing && was && was.demo && d.current.site === id ? site(d.current.back) : null;
    if (d.current.site === id) d.current.site = back ? back.id : kept ? kept.id : d.sites[0].id;
    if (!currentSite().demo) { delete d.current.showing; delete d.current.back; }
    save();
  }
  const siteLabel = s => (s && s.name) || 'My machines';

  // ---- machines ----
  function find(id) {
    for (const s of get().sites) { const m = s.machines.find(x => x.id === id); if (m) return { machine: m, site: s }; }
    return { machine: null, site: null };
  }
  const machine = id => find(id).machine;
  const allMachines = () => get().sites.flatMap(s => s.machines.map(m => ({ machine: m, site: s })));
  function addMachine(siteId, f) {
    const s = site(siteId) || currentSite();
    const m = Object.assign({ id: uid(), name: 'Machine', type: 'motor', log: [], created: Date.now() }, f || {});
    if (!Array.isArray(m.log)) m.log = [];
    s.machines.push(m); save(); return m;
  }
  // A new HP or type changes the limits a machine's PM route readings are graded on: they are graded again here, before the save,
  // whichever page changed it (app/shared/route-grade.js). A page without that helper or AceVib loaded grades them when it opens
  // (AceRouteGrade.freshen), so no page shows a grade from old limits.
  const sizeOf = m => String(m && m.hp != null ? m.hp : '') + '|' + String((m && m.type) || '');
  function updateMachine(id, patch) {
    const m = machine(id); if (!m) return m;
    const was = sizeOf(m); Object.assign(m, patch); m.updated = Date.now();
    if (sizeOf(m) !== was) { try { const RG = G && G.AceRouteGrade; if (RG && G.AceVib) RG.machineChanged(m); } catch (e) { /* graded when a page opens */ } }
    save(); return m;
  }
  function removeMachine(id) { for (const s of get().sites) { const i = s.machines.findIndex(x => x.id === id); if (i >= 0) {
    s.gone = s.gone || {}; s.gone[id] = Math.max(Date.now(), s.machines[i].updated || 0); s.machines.splice(i, 1);
    // its PM schedules go with it; finished and open jobs stay in the history under the machine's name
    if (Array.isArray(s.pms)) { s.pms.filter(p => p.machineId === id).forEach(p => { s.gone[p.id] = Date.now(); }); s.pms = s.pms.filter(p => p.machineId !== id); }
    (s.machines).forEach(x => { if (x.parentId === id) delete x.parentId; });
    save(); return true; } } return false; }
  function moveMachine(id, toSiteId) {
    const { machine: m, site: from } = find(id), to = site(toSiteId);
    if (!m || !to || from === to) return m; from.machines.splice(from.machines.indexOf(m), 1); to.machines.push(m); delete m.parentId; m.updated = Math.max(Date.now(), (m.updated || 0) + 1); if (to.gone) delete to.gone[id];
    ['pms', 'wos'].forEach(k => { const mv = (from[k] || []).filter(x => x.machineId === id); if (mv.length) { from[k] = from[k].filter(x => x.machineId !== id); to[k] = (to[k] || []).concat(mv); } });
    from.machines.forEach(x => { if (x.parentId === id) delete x.parentId; });
    save(); return m;
  }

  // ---- history and condition ----
  // entry: { tool:'vib'|'route'|'cost'|'map'|'hub', level:1-5 (optional), status:'OK'|'WATCH'|'ALERT'|'NC' (route), text, data, fixed:true (optional) }
  function log(id, entry, opts) {
    const m = machine(id); if (!m) return null;
    const e = Object.assign({ t: Date.now() }, entry);
    // Entries made in the same moment keep their order: a new one is never older than the last thing logged just now.
    if (!entry || entry.t == null || Math.abs(entry.t - Date.now()) < 50) { const p = m.log[m.log.length - 1]; if (p && p.t >= e.t && p.t - e.t < 1000) e.t = p.t + 1; }
    if (e.level == null && e.status && ROUTE_TO_LEVEL[e.status]) e.level = ROUTE_TO_LEVEL[e.status];
    m.log.push(e); trimLog(m);
    if (!opts || opts.save !== false) save();
    return e;
  }
  const LOG_MAX = 300, clearLine = e => e.tool === 'work' && e.data && e.data.event === 'done' && e.data.kind === 'pm' && !(e.level > 1) && !e.fixed;     // a PM that found nothing
  // Readings that speak about the same thing: one per tool, and one per PM, so a good grease round doesn't wipe out what the vibration round found.
  const lineOf = e => e.tool + (e.tool === 'work' && e.data && e.data.pm ? '|' + e.data.pm : '') + (e.tool === 'vib' && e.data && !e.data.summary && e.data.spot ? '|' + e.data.spot : '') + (e.tool === 'vib' && e.data && e.data.mode === 'mic' ? '|mic' : '');
  // A route walk's sensor readings are also the latest reading at their spots until something newer is taken there.
  const keysOf = e => [lineOf(e)].concat(e.tool === 'route' && e.data && Array.isArray(e.data.points) ? e.data.points.filter(p => p && p.level5 > 0).map(p => 'vib|' + (p.spotId || 'main')) : []);
  /* Keep a machine's history to 300 lines. "Nothing found" goes first, then the small talk, then old good readings, then trouble that was fixed since.
   * The latest reading of each kind, every repair, and trouble nobody has fixed always stay, even past 300. */
  function trimLog(m) {
    let over = m.log.length - LOG_MAX; if (over <= 0) return; let fixedAt = 0; const last = new Map();
    m.log.forEach(e => { if (e.fixed && e.t > fixedAt) fixedAt = e.t; if (e.level) keysOf(e).forEach(k => { const o = last.get(k); if (!o || e.t >= o.t) last.set(k, e); }); });
    const keep = new Set(last.values()), repair = e => e.fixed || (e.tool === 'work' && e.data && e.data.event === 'done' && e.data.kind !== 'pm'), ok = e => !keep.has(e) && !repair(e), old = Date.now() - 400 * 864e5;
    const drop = new Set(), pass = f => { for (const e of m.log) { if (over <= 0) return; if (!drop.has(e) && ok(e) && f(e)) { drop.add(e); over--; } } };
    pass(e => clearLine(e) || (e.tool === 'route' && !(e.level > 1) && e.status !== 'WATCH' && e.status !== 'ALERT'));
    pass(e => !(e.level > 2) && !(e.data && (e.data.photo || e.data.note)) && !(e.data && e.data.skipped && e.t > old)); pass(e => !(e.level > 2) && !(e.data && e.data.skipped && e.t > old)); pass(e => e.level > 2 && e.t < fixedAt);
    if (m.log.length - drop.size > 2 * LOG_MAX) { over = m.log.length - drop.size - 2 * LOG_MAX; pass(() => true); }          // the same trouble written down hundreds of times: the latest says it
    if (drop.size) m.log = m.log.filter(e => !drop.has(e));
  }
  // Worst of the latest leveled reading of each tool (and of each PM), and for vibration of each spot.
  // Readings older than maxAgeDays (default 365) are ignored.
  // Vibration, one line per spot ('vib|<spotId>'): the vibration check's readings (data.spot; none means the first spot, 'main')
  // and the PM route's sensor readings (route entry data.points [{ spotId, level5 }], or the run's own item points). The newest
  // reading at a spot stands, whichever tool took it, so re-checking one spot GOOD doesn't clear a CALL ACE on another.
  // A whole-machine summary repeats its spots' own lines and doesn't count, unless it lists them (bySpot).
  // Spots deleted from the machine no longer count (readings with no spot always count, as the first spot).
  // The PM route is split in two:
  //  - its sensor readings are spot lines like any other (above), never worse than the walk's own level (a GOOD the tech tapped
  //    is the level; the sensor grade stays in the text). An older route reading with no spot (data.vib or data.overall
  //    without points) speaks for the whole machine, as before: it replaces older spot readings, and any newer one replaces it;
  //  - the status the tech tapped (guard missing, oil leak, ...) is the 'route' line. A newer vibration check doesn't touch it;
  //    the next route walk does. A status the route's readings set (autoSet) counts only for its non-vibration readings.
  //    Route entries with no sensor mark and no run to look at (saved before the mark existed) work as before: a newer vibration
  //    check stands over them.
  // Other tools (PMs, cost, map, notes) keep their own lines as before.
  const filled = x => x !== undefined && x !== null && x !== '';
  // ---- a dead sensor input saved by an older version (Build 3.4.1) ----
  // Before Build 3.3 an input that sent nothing (sensor unplugged or loose, the wrong input) could be saved as 0.000 in/s and graded
  // GOOD (level 1). A sensor reading of exactly 0 is no reading: it gives no level and never sets a status, a count, a trend, a report
  // grade, an export's grade or a map colour. It shows as NO READING (NO_SIGNAL_SAY), and the machine's previous real reading stands,
  // the same way any reading saved without a grade is skipped. Display only: the stored entry keeps its level 1 and its 0 as saved.
  // x: a history line ({ tool:'vib', level, data }), a spot point (spot.hist[i] / spot.last: { mode, val, level }), a route reading
  // (point.vib / it.vib: { overall, level5 }) or a route line's point (data.points[i]). Only the sensor's own readings: a phone mic
  // reading, a value typed from a meter (the route's meter box or Vibration box) and anything not in in/s are never dead.
  const NO_SIGNAL_SAY = "No signal came in (0.000 in/s), so this reading isn't graded. Record it again.";
  function deadSensor(x) {
    if (!isObj(x)) return false;
    const line = typeof x.tool === 'string';
    if (line && x.tool !== 'vib') return false;
    const d = line ? x.data : x; if (!isObj(d)) return false;
    if (d.mode === 'mic' || d.ungraded === 'mic' || d.ungraded === 'meter' || (d.mode != null && d.mode !== 'sensor')) return false;
    if (d.unit != null ? d.unit !== 'in/s' : line && d.mode == null) return false;   // a history line says it is the sensor's
    const v = filled(d.overall) ? d.overall : filled(d.value) ? d.value : d.val;
    return (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number(v) === 0;
  }
  // A history line's level as shown: 0 for a dead sensor reading, else its own level (1-5), else 0.
  const levelOf = e => (isObj(e) && e.level >= 1 && e.level <= 5 && !deadSensor(e) ? e.level : 0);
  const gradedVib = v => !!v && typeof v === 'object' && !v.notRunning && !v.ungraded && filled(v.overall) && isFinite(Number(v.overall)) && !deadSensor(v);
  function routeItem(m, d, at) {
    if (!m || m.id == null || !d || d.runId == null) return null;
    try { const s = at.site === undefined ? (at.site = find(m.id).site || null) : at.site, run = s && Array.isArray(s.routes) && s.routes.find(r => r && r.id === d.runId);
      const it = run && Array.isArray(run.items) && run.items.find(i => i && i.machineId === m.id);
      return it ? { run, it } : null; } catch (err) { return null; }
  }
  // Level from the route's own non-vibration readings (the same cut points as the route page's autoStatus).
  function lookedLevel(run, it) {
    let worst = 0; const r = (it && it.readings) || {};
    (run.checks || []).forEach(c => { if (!c || c.label === 'Vibration' || !filled(r[c.label])) return; const x = r[c.label]; let s = 1;
      if (c.type === 'pass') { if (x !== 'pass' && x !== 'fail') return; if (x === 'fail') s = 3; }
      else if (c.type === 'number') { if (String(x).trim() === '' || !isFinite(Number(x))) return;   // typed "abc" is not a reading
        const n = Number(x), hi = c.dir !== 'low';
        if (filled(c.alert) && (hi ? n >= +c.alert : n <= +c.alert)) s = 5; else if (filled(c.warn) && (hi ? n >= +c.warn : n <= +c.warn)) s = 3; }
      if (s > worst) worst = s; });
    return worst;
  }
  function condition(m, maxAgeDays) {
    // A log entry with fixed:true ("Mark as fixed") resets the condition: readings before it no longer count.
    const L = (m && Array.isArray(m.log)) ? m.log : [];
    let fixedAt = 0; L.forEach(e => { if (e && e.fixed && e.t > fixedAt) fixedAt = e.t; });
    const cutoff = Math.max(Date.now() - (maxAgeDays || 365) * 864e5, fixedAt), latest = {};
    const ids = m && Array.isArray(m.spots) && m.spots.length ? new Set(m.spots.filter(Boolean).map(x => x.id)) : null;
    const spotOk = id => id == null || id === '' || !ids || ids.has(id);
    const put = (k, e) => { if (!latest[k] || e.t >= latest[k].t) latest[k] = e; };
    const putSpot = (id, e, mic) => { if (spotOk(id) && e.t >= cutoff) put('vib|' + (filled(id) ? id : 'main') + (mic ? '|mic' : ''), e); };
    let route = null; const at = {};   // at.site: the machine's site, looked up once
    L.forEach(e => {
      if (!e || !(e.t >= cutoff)) return;
      const d = e.data && typeof e.data === 'object' ? e.data : null;
      if (e.tool === 'vib' && d && d.summary) {
        if (Array.isArray(d.bySpot)) d.bySpot.forEach(x => { if (x && x.level > 0) putSpot(x.id, { t: e.t, level: x.level, tool: 'vib', text: e.text }, d.mode === 'mic' || x.mode === 'mic'); });
        return;
      }
      if (e.tool === 'route') {
        // every walk's spot readings count per spot; only the latest walk with a level gives the status
        const ri = routeItem(m, d, at), pts = ri && Array.isArray(ri.it.points) && ri.it.points.length
          ? ri.it.points.filter(p => p && gradedVib(p.vib) && p.vib.level5 > 0).map(p => ({ spotId: p.spotId, spot: p.spot, level5: p.vib.level5, t: p.vib.t }))
          : (d && Array.isArray(d.points) ? d.points.filter(p => !deadSensor(p)) : []);
        // A spot reading never says worse than the walk's own history level: when the tech tapped a status, that call is the level
        // (the sensor grade stays in the text as data); otherwise the level already takes the worst sensor grade.
        // raw: the sensor's own grade, kept beside the capped level so a report can say "Tech marked GOOD; readings say CALL ACE".
        pts.forEach(p => { const raw = p && p.level5 > 0 ? p.level5 : 0, lv = Math.min(raw, e.level || 0); if (lv > 0) putSpot(p.spotId, Object.assign({ t: p.t > 0 ? p.t : e.t, level: lv, tool: 'route', text: e.text, status: e.status }, raw > lv ? { raw, spot: p.spot } : {}));
          // Marked Not checked (no access, locked out...) but read while it ran: the walk gives no level, and a FIX SOON or CALL ACE
          // reading is still the spot's latest word. It holds level 0 and says what the readings say (over, below).
          else if (e.status === 'NC' && raw >= 4) putSpot(p.spotId, { t: p.t > 0 ? p.t : e.t, level: 0, tool: 'route', text: e.text, status: 'NC', raw, spot: p.spot }); });
        if (e.level && (!route || e.t >= route.e.t)) route = { e, d, ri };   // a Not checked walk (no level) leaves the last status standing, as before
        return;
      }
      if (!e.level || deadSensor(e)) return;   // a dead sensor reading (0.000) gives no level: the one before it stands
      if (e.tool === 'vib') putSpot(d && d.spot, e, !!(d && d.mode === 'mic')); else put(lineOf(e), e);
    });
    if (route) {
      const { e, d, ri } = route, it = ri && ri.it;
      const pointsKnown = (it && Array.isArray(it.points) && it.points.some(p => p && gradedVib(p.vib))) || (d && Array.isArray(d.points) && d.points.length > 0);
      const wholeSensor = !pointsKnown && ((d && (d.vib || filled(d.overall))) || (it && gradedVib(it.vib)));
      // an older whole-machine reading of exactly 0 (dead input): the walk is still marked as read, but its reading gives no level
      const wholeDead = wholeSensor && (it && isObj(it.vib) ? deadSensor(it.vib) : !!d && deadSensor({ overall: d.overall }));
      const marked = pointsKnown || wholeSensor;
      const vibT = () => Math.max(0, ...Object.keys(latest).filter(k => k.startsWith('vib|')).map(k => latest[k].t));
      // the status line
      let lv = 0;
      if (e.level && e.status !== 'NC') {
        if (!marked) lv = e.level;                                       // no sensor reading on it: its level is all it says, as before
        else if (it && it.autoSet && !it.picked) lv = lookedLevel(ri.run, it);
        else lv = ROUTE_TO_LEVEL[e.status] || 0;
        if (!marked && !ri && vibT() > e.t) lv = 0;                   // saved before the sensor mark: a newer vibration check stands over it
      }
      // an older reading with no spot speaks for the whole machine
      if (wholeSensor && !wholeDead && e.level) {
        const wl = Math.min((it && it.vib && it.vib.level5 > 0) ? it.vib.level5 : e.level, e.level);
        const raw = it && it.vib && it.vib.level5 > 0 ? it.vib.level5 : 0;
        if (vibT() <= e.t) { Object.keys(latest).forEach(k => { if (k.startsWith('vib|') && latest[k].t < e.t) delete latest[k]; }); latest['vib|*'] = Object.assign({ t: e.t, level: wl, tool: 'route', text: e.text, status: e.status }, raw > wl ? { raw } : {}); }
      }
      if (lv) latest.route = Object.assign({}, e, { level: lv });
    }
    // The phone mic hears relative sound, not graded vibration: its reading has a line of its own at the spot ('vib|<spot>|mic'),
    // so a mic GOOD never lowers what the sensor (check or route) said there; a worse mic reading still raises it. A newer
    // sensor reading at the spot (or a newer whole-machine route reading) stands over an older mic reading.
    Object.keys(latest).forEach(k => { if (!k.endsWith('|mic')) return; const g = latest[k.slice(0, -4)] || latest['vib|*'];
      if (g && g.t >= latest[k].t) delete latest[k]; });
    let worst = null;
    // A PM that found nothing clears what that same PM found before, but it is not a reading: on its own it never makes a machine GOOD.
    Object.values(latest).forEach(e => { if (!(e.level > 0) || (e.tool === 'work' && e.level < 3)) return; if (!worst || e.level > worst.level || (e.level === worst.level && e.t > worst.t)) worst = e; });
    const none = { n: 0, key: 'none', label: 'NOT CHECKED', color: '#808080', t: null, tool: null, text: '' };
    // A tapped route status held a spot's FIX SOON or CALL ACE sensor reading down. The level stays the tech's call; over says what the
    // readings say, so a report never calls the machine fine: { n, label, status, t, spots:[{ name, n }] } (worst first).
    const order = k => { const i = m && Array.isArray(m.spots) ? m.spots.findIndex(x => x && 'vib|' + x.id === k) : -1; return i < 0 ? 1e6 : i; };
    const top = worst ? worst.level : 0;
    const held = Object.keys(latest).filter(k => { const e = latest[k]; return e.raw >= 4 && e.raw > e.level && e.raw > top; })
      .sort((a, b) => latest[b].raw - latest[a].raw || order(a) - order(b)).map(k => latest[k]);
    const over = held.length ? { n: held[0].raw, label: LEVELS[held[0].raw].label, status: held[0].status, t: held[0].t, spots: held.map(e => ({ name: e.spot ? String(e.spot) : '', n: e.raw })) } : null;
    if (!worst) return Object.assign({}, none, over ? { over } : {});
    return Object.assign({}, LEVELS[worst.level], { t: worst.t, tool: worst.tool, text: worst.text || '' }, over ? { over } : {});
  }
  // ---- one spot's readings, from every tool ----
  // spotHistory(m, spotId, { mode, before, all, site }) -> [{ t, mode:'sensor'|'mic', val, level, source:'check'|'route', runId?, ungraded?, dir? }], oldest first.
  // dir ('H' | 'V' | 'A') only when the reading kept the sensor direction it was taken in.
  // The vibration check's own points (spot.hist, or spot.last on older records), its history lines for the spot (m.log tool 'vib' with
  // data.spot; none means the first spot, 'main'), and the PM route's readings at the spot (site.routes[].items[].points[], or an older
  // whole-machine it.vib on a one-spot machine). Nothing is copied or stored: exports and condition() see each reading once, as before.
  // One reading seen twice (a check's history point and its log line, within 2 s, same mode) is listed once. val: in/s rms for a
  // graded sensor reading, else null. Ungraded readings (phone mic on a sensor check, not running, mismatched channels, a dead input
  // saved at exactly 0.000 by an older version: ungraded 'noSignal') are left out
  // unless all is true. mode keeps one mode; before keeps readings older than that time.
  // spotLast(m, spotId, opts): the newest of those. lastComparable(m, spotId, mode, before): the newest graded reading at that spot in
  // that mode before that time: the one a new reading is compared with ("down 57% from 0.051"), and the trend's point before "now".
  function spotHistory(m, spotId, opts) {
    opts = opts || {}; if (!m) return [];
    const sid = filled(spotId) ? String(spotId) : 'main', spots = Array.isArray(m.spots) ? m.spots.filter(isObj) : [], sp = spots.find(x => String(x.id) === sid) || null;
    const out = [], num = v => (filled(v) && isFinite(Number(v)) ? Number(v) : null), lvl = v => (typeof v === 'number' ? Math.max(0, Math.min(5, Math.round(v))) : ({ OK: 1, BASE: 1, WATCH: 3, ALERT: 5 })[v] || 0);
    const add = p => { if (!(p.t > 0)) return; const q0 = out.find(q => q.mode === p.mode && Math.abs(q.t - p.t) < 2000); if (q0) { if (p.dir && !q0.dir) q0.dir = p.dir; if (p.unsure && !q0.unsure) q0.unsure = true; return; } out.push(p); };
    const dirOf = d => (d === 'H' || d === 'V' || d === 'A' ? { dir: d } : {});   // the sensor direction, when the reading kept one (AceTrend compares like with like)
    // unsure: a sensor reading whose scale this device couldn't confirm (one channel came in): graded as it came, it may read high.
    const unsureOf = (x, mode) => (mode === 'sensor' && x && x.scale === 'none' ? { unsure: true } : {});
    if (sp) (Array.isArray(sp.hist) ? sp.hist : sp.last ? [sp.last] : []).filter(isObj).forEach(h => {
      const mode = h.mode === 'mic' ? 'mic' : 'sensor', ung = h.ungraded || (h.notRunning ? 'notRunning' : '') || (mode === 'sensor' && deadSensor(h) ? 'noSignal' : '');
      add(Object.assign({ t: Number(h.t) || 0, mode, val: mode === 'sensor' && !ung ? num(h.val) : null, level: ung ? 0 : lvl(h.level), source: 'check' }, ung ? { ungraded: ung } : {}, dirOf(h.dir)));
    });
    (Array.isArray(m.log) ? m.log : []).forEach(e => {
      if (!isObj(e) || e.tool !== 'vib' || !isObj(e.data) || e.data.summary) return; const d = e.data;
      if ((filled(d.spot) ? String(d.spot) : 'main') !== sid) return;
      const mode = d.mode === 'mic' ? 'mic' : 'sensor', ung = d.ungraded || (deadSensor(e) ? 'noSignal' : '');
      add(Object.assign({ t: Number(e.t) || 0, mode, val: mode === 'sensor' && !ung && (d.unit == null || d.unit === 'in/s') ? num(filled(d.overall) ? d.overall : d.value) : null, level: ung ? 0 : lvl(e.level), source: 'check' }, ung ? { ungraded: ung } : {}, dirOf(d.dir), unsureOf(d, mode)));
    });
    const site = opts.site || find(m.id).site, one = spots.length <= 1;
    (site && Array.isArray(site.routes) ? site.routes : []).filter(isObj).forEach(run => (Array.isArray(run.items) ? run.items : []).forEach(it => {
      if (!isObj(it) || it.machineId !== m.id) return;
      const pts = Array.isArray(it.points) && it.points.length ? it.points.filter(isObj) : (one && isObj(it.vib) ? [{ spotId: spots[0] ? spots[0].id : 'main', vib: it.vib }] : []);
      pts.forEach(p => {
        const v = p.vib; if (!isObj(v) || String(filled(p.spotId) ? p.spotId : 'main') !== sid) return;
        const mode = v.mode === 'mic' || v.ungraded === 'mic' ? 'mic' : 'sensor', ung = v.ungraded || (v.notRunning ? 'notRunning' : '') || (mode === 'sensor' && deadSensor(v) ? 'noSignal' : '') || (gradedVib(v) ? '' : 'none');
        add(Object.assign({ t: Number(v.t) || Number(it.t) || Number(run.started) || 0, mode, val: ung ? null : num(v.overall), level: ung ? 0 : lvl(Number(v.level5) || 0), source: 'route', runId: run.id || '' }, ung ? { ungraded: ung } : {}, dirOf(v.dir), unsureOf(v, mode)));
      });
    }));
    return out.filter(p => (opts.all || !p.ungraded) && (!opts.mode || p.mode === opts.mode) && (opts.before == null || p.t < opts.before)).sort((a, b) => a.t - b.t);
  }
  const spotLast = (m, spotId, opts) => { const h = spotHistory(m, spotId, opts); return h.length ? h[h.length - 1] : null; };
  // Spots whose newest sensor reading is a dead input saved at 0.000 (deadSensor), newest first: [{ t, spotId, spotName, source }].
  // For the words beside a machine's level ("No signal came in ... Record it again."); it never sets a level. Readings before a
  // "Mark as fixed" don't count, as in condition().
  function noSignal(m, opts) {
    if (!m) return [];
    let fixedAt = 0; (Array.isArray(m.log) ? m.log : []).forEach(e => { if (isObj(e) && e.fixed && e.t > fixedAt) fixedAt = e.t; });
    const spots = Array.isArray(m.spots) ? m.spots.filter(isObj) : [], ids = spots.length ? spots.map(x => String(x.id)) : ['main'];
    return ids.map(id => { const h = spotHistory(m, id, Object.assign({}, opts || {}, { all: true, mode: 'sensor' })).filter(p => p.t > fixedAt), p = h[h.length - 1];
      if (!p || p.ungraded !== 'noSignal') return null; const sp = spots.find(x => String(x.id) === id);
      return { t: p.t, spotId: id, spotName: sp ? String(sp.name || '') : '', source: p.source }; }).filter(Boolean).sort((a, b) => b.t - a.t);
  }
  // The unchecked-device warning (Dec 29: "Keep GOOD", with a warning): true when the newest graded sensor reading at any of the
  // machine's spots came from a device whose sensor scale isn't confirmed (scale 'none'). Words only: it never changes a grade.
  const SCALE_SAY = 'Sensor scale not confirmed on this device, so this may read high.';
  function scaleUnsure(m, opts) {
    if (!m) return false;
    const ids = Array.isArray(m.spots) && m.spots.filter(isObj).length ? m.spots.filter(isObj).map(x => x.id) : ['main'];
    return ids.some(id => { const h = spotHistory(m, id, Object.assign({}, opts || {}, { mode: 'sensor' })).filter(p => p.val != null && p.level > 0); const p = h[h.length - 1]; return !!(p && p.unsure); });
  }

  // ---- who uses this app: a preference on this device only (never in the records, a backup or an export) ----
  // 'ace' (an Ace technician: everything, as before) or 'customer' (the route leaves out "Your take"; the report opens on the customer copy).
  const MODE_KEY = 'ace-app-mode-v1';
  const appMode = () => { try { return LS && LS.getItem(MODE_KEY) === 'customer' ? 'customer' : 'ace'; } catch (e) { return 'ace'; } };
  function setAppMode(v) { try { if (LS) LS.setItem(MODE_KEY, v === 'customer' ? 'customer' : 'ace'); } catch (e) { /* private mode: stays as it was */ } return appMode(); }
  function lastComparable(m, spotId, mode, before) {
    const md = mode === 'mic' ? 'mic' : 'sensor', h = spotHistory(m, spotId, { mode: md, before: before == null ? Infinity : before }).filter(p => md === 'mic' || p.val != null);
    return h.length ? h[h.length - 1] : null;
  }
  // When the machine was last really checked: a reading or a walk with a level, a vibration reading (graded or not), a PM done,
  // or a Not checked walk that still took sensor readings. A note, a photo, a cost, a map pin, "Mark as fixed" or a Not checked
  // walk with no reading is not a check. null when never.
  const isCheck = e => { if (!isObj(e) || !(e.t > 0)) return false; const d = isObj(e.data) ? e.data : {};
    if (e.level > 0) return true;
    if (e.tool === 'vib') return !e.fixed && !d.summary;
    if (e.tool === 'work') return d.event === 'done' && d.kind === 'pm';   // a repair is not a check
    if (e.tool === 'route') return e.status !== 'NC' ? !!e.status : !!(d.vib || filled(d.overall) || (Array.isArray(d.points) && d.points.length));
    return false; };
  const lastChecked = m => { const t = (m && Array.isArray(m.log) ? m.log : []).filter(isCheck).map(e => e.t); return t.length ? Math.max.apply(null, t) : null; };
  // Machines that need someone, worst first.
  function attention(siteId) {
    const list = (siteId ? (site(siteId) || { machines: [] }).machines.map(m => ({ machine: m, site: site(siteId) })) : allMachines())
      .map(x => Object.assign(x, { cond: condition(x.machine) }));
    return list.sort((a, b) => b.cond.n - a.cond.n || (b.cond.t || 0) - (a.cond.t || 0));
  }

  // ---- settings ----
  const settings = () => get().settings;
  function setSettings(patch) { Object.assign(get().settings, patch); save(); return get().settings; }

  // ---- map pins from another device (backup merge, site file) ----
  // A machine's pin (m.map: lat/lon on the aerial photo, x/y on a site picture, each with the time it was placed: at, pat).
  // Fills a pin this device lacks; moves one only when the other device placed it later. Returns { map, added, moved }.
  function mergePin(cur, inc) {
    const c = isObj(cur) ? cur : {}, nx = Object.assign({}, c); let added = 0, moved = 0;
    if (!isObj(inc)) return { map: cur, added, moved };
    const n = v => typeof v === 'number' && Number.isFinite(v);
    const ll = p => n(p.lat) && n(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
    const xy = p => n(p.x) && n(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
    if (ll(inc)) {
      if (!ll(c)) { nx.lat = inc.lat; nx.lon = inc.lon; if (n(inc.at)) nx.at = inc.at; else delete nx.at; added = 1; }
      else if ((inc.lat !== c.lat || inc.lon !== c.lon) && (n(inc.at) ? inc.at : 0) > (n(c.at) ? c.at : 0)) { nx.lat = inc.lat; nx.lon = inc.lon; nx.at = inc.at; moved = 1; }
    }
    if (xy(inc)) {
      if (!xy(c)) { nx.x = inc.x; nx.y = inc.y; if (n(inc.pat)) nx.pat = inc.pat; else delete nx.pat; added = 1; }
      else if ((inc.x !== c.x || inc.y !== c.y) && (n(inc.pat) ? inc.pat : 0) > (n(c.pat) ? c.pat : 0)) { nx.x = inc.x; nx.y = inc.y; nx.pat = inc.pat; moved = 1; }
    }
    Object.keys(inc).forEach(k => { if (!/^(lat|lon|x|y|at|pat)$/.test(k) && nx[k] == null && inc[k] != null) nx[k] = inc[k]; });
    if (moved) added = 0;
    return { map: nx, added, moved };
  }
  // ---- old jobs: one bundle per site and month in IndexedDB ----
  const norm = x => String(x || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const isBlank = s => !s.name && !s.machines.length && !RECORDS.some(k => (s[k] || []).length);
  const top = l => l.reduce((a, x) => Math.max(a, Number(x) || 0), 0);
  const siteAt = s => top([s.updated, s.created].concat(...[s.machines].concat(RECORDS.map(k => s[k] || [])).map(l => l.map(x => Math.max(x.updated || 0, x.created || 0)))));
  const archKey = (siteId, month) => 'arch:' + siteId + ':' + month, MONTH = /^\d{4}-\d{2}$/;
  const monthOf = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  let queue = Promise.resolve();
  const settled = () => queue;                              // resolves when old jobs from an import or a clean-up are written
  const inLine = f => { const p = queue.then(f); queue = p.catch(e => { if (G && G.console) console.warn('Ace store: old jobs', e); }); return p; };
  const newer = (a, b) => !a || (b.updated || 0) > (a.updated || 0) ? b : a;
  // Bundles are kept as text. A job in a bundle has its full shape, plus lines[]: what it wrote in the machine's history.
  const arch = {
    ok: () => backend === local && blobs.ok, key: archKey, month: monthOf, inLine,
    read: (siteId, month) => blobs.get(archKey(siteId, month)).then(t => { const l = typeof t === 'string' ? JSON.parse(t) : []; return Array.isArray(l) ? l : []; }),
    // Joins jobs into a month (the newest copy of each wins) and gives back everything in it. Only what is safely written is returned.
    add: (siteId, month, jobs) => blobs.change(archKey(siteId, month), t => { const by = new Map(); (typeof t === 'string' ? JSON.parse(t) : []).concat(jobs).forEach(w => by.set(w.id, newer(by.get(w.id), w))); return JSON.stringify([...by.values()].sort((a, b) => a.done - b.done)); }).then(() => arch.read(siteId, month)),
    take: (siteId, month, id) => { let got = null; return blobs.change(archKey(siteId, month), t => { const l = typeof t === 'string' ? JSON.parse(t) : []; got = l.find(w => w.id === id) || null; return JSON.stringify(l.filter(w => w.id !== id)); }).then(() => got); },
    // Writes what a month adds up to on the site, so charts and numbers don't need the bundle.
    count(s, month, jobs) { const t = api.tally ? api.tally(jobs) : { n: jobs.length, stale: 1 }, o = s.arch && s.arch[month]; s.arch = s.arch || {}; if (!jobs.length && !(o && o.x)) { delete s.arch[month]; return; } s.arch[month] = o && o.x && o.n > t.n ? o : t; }
  };

  // ---- backup ----
  // How long work has been on this device only: { due, last, days, changes }. The sample plant doesn't count. Said on Home, in Settings and in Maintenance after 14 days.
  const BACKUP_DAYS = 14;
  function backupDue() {
    const last = Number(get().lastBackup) || 0; let first = 0, changes = 0; const see = t => { t = Number(t) || 0; if (t > last + 1000) { changes++; if (!first || t < first) first = t; } };
    get().sites.forEach(s => { if (s.demo) return; s.machines.forEach(m => { see(m.created); m.log.forEach(e => see(e.t)); }); RECORDS.forEach(k => (s[k] || []).forEach(x => see(x.created))); });
    const days = first ? Math.floor((Date.now() - first) / 864e5) : 0; return { due: changes > 0 && days >= BACKUP_DAYS, last, days, changes };
  }
  // exportJSON: everything but jobs moved to the archive; made at once. exportFull: everything, archive too (a Promise). A backup file is exportFull's.
  function exportJSON() { return { schema: 'ace-reliability/1', exported: new Date().toISOString(), data: get() }; }
  async function exportFull() {
    await queue; const out = exportJSON(), a = {}; if (!arch.ok()) return out;
    for (const s of get().sites) for (const month of Object.keys(s.arch || {}).sort()) { const l = await arch.read(s.id, month); if (l.length) (a[s.id] = a[s.id] || {})[month] = l; }
    if (Object.keys(a).length) out.archive = a; return out;
  }
  // A phone with a fast clock must not win every merge: nothing in a file can be from later than now.
  const SLACK = 60000;                       // two honest clocks are never quite equal
  function noFuture(sites, now) {
    const cap = (r, ks) => ks.forEach(k => { if (r[k] > now + SLACK) r[k] = now; });
    sites.forEach(s => { cap(s, ['updated', 'created']); Object.keys(s.gone || {}).forEach(k => { s.gone[k] = Number(s.gone[k]) || 0; }); cap(s.gone || {}, Object.keys(s.gone || {}));
      s.machines.forEach(m => { cap(m, ['updated', 'created']); m.log.forEach(e => cap(e, ['t'])); }); (s.wos || []).forEach(w => jobPast(w, now)); (s.pms || []).concat(s.parts || []).forEach(x => cap(x, ['updated', 'created', 'last'])); });
  }
  const jobPast = (w, now) => { ['updated', 'created', 'started', 'done', 'reopened'].forEach(k => { if (w[k] > now + SLACK) w[k] = now; }); w.notes.forEach(n => { if (n.t > now + SLACK) n.t = now; }); };
  const answered = s => s.ok === true || s.ok === false || (s.value != null && s.value !== '') || !!s.skipped;
  const touched = w => (w.steps || []).some(answered) || w.notes.length > 0 || w.photos.length > 0;
  // Fill the blanks in `into` with what the other copy has: answers, notes, photos. True when something was added.
  function fillIn(into, from) {
    let ch = false; const seen = new Set(into.notes.map(n => n.t + '|' + n.text));
    from.notes.forEach(n => { if (!seen.has(n.t + '|' + n.text)) { into.notes.push(n); ch = true; } }); if (ch) into.notes.sort((a, b) => (a.t || 0) - (b.t || 0));
    from.photos.forEach(k => { if (!into.photos.includes(k)) { into.photos.push(k); ch = true; } });
    from.steps.forEach(x => { const o = answered(x) && into.steps.find(y => y.id === x.id); if (o && !answered(o)) { ANSWER.forEach(k => { if (x[k] != null) o[k] = x[k]; }); ch = true; } });
    if (!into.who && from.who) { into.who = from.who; ch = true; } return ch;
  }
  // Two copies of one job. Done beats open, unless it was opened again after that; otherwise the newest wins. Notes and answers of both stay.
  function mergeJob(a, b) {
    let w = (b.updated || 0) > (a.updated || 0) ? b : a; if ((a.status === 'done') !== (b.status === 'done')) { const d = a.status === 'done' ? a : b, o = d === a ? b : a; w = o.reopened > d.done ? o : d; }
    const x = w === a ? b : a, before = Math.max(w.updated || 0, w === a ? 0 : a.updated || 0); if (w.status === 'done' ? fillIn(Object.assign(w), Object.assign({}, x, { who: '', steps: [] })) : fillIn(w, x)) w.updated = before + 1; else if (w !== a) w.updated = before; return w;
  }
  // Two jobs with one number (made on two phones): the later one gets the next free number, the same way on every device.
  function numbers(s) {
    const l = (s.wos || []).slice().sort((a, b) => (a.created || 0) - (b.created || 0) || (a.id < b.id ? -1 : 1)), used = new Set(); let max = Math.max(Number(s.woSeq) || 0, top(l.map(w => w.no)));
    l.forEach(w => { if (w.no > 0 && !used.has(w.no)) { used.add(w.no); return; } const was = w.no; w.no = ++max; used.add(w.no); w.updated = (w.updated || 0) + 1;
      s.machines.forEach(m => m.log.forEach(e => { if (!e.data || e.data.wo !== w.id) return; if (e.data.no != null) e.data.no = w.no; if (e.data.event === 'opened' && isStr(e.text)) e.text = e.text.replace('Job ' + was + ':', 'Job ' + w.no + ':'); })); });
    if (l.length) s.woSeq = max;
  }
  // One open job per PM: the first one stays and takes over the others' answers, notes and photos.
  function joinPms(s, keepId, strict) {
    const by = new Map(), drop = new Set(); (s.wos || []).forEach(w => { if (w.pmId && w.status !== 'done') { if (!by.has(w.pmId)) by.set(w.pmId, []); by.get(w.pmId).push(w); } });
    by.forEach((l, pmId) => {
      l.sort((a, b) => (b.id === keepId) - (a.id === keepId) || (a.created || 0) - (b.created || 0) || (a.id < b.id ? -1 : 1));
      l.slice(1).forEach(x => { if (fillIn(l[0], x)) l[0].updated = Math.max(l[0].updated || 0, x.updated || 0) + 1; drop.add(x); });
      // the other phone already did this round: an untouched copy of the same one is not work left to do
      if (strict && !touched(l[0]) && s.wos.some(w => w.pmId === pmId && w.status === 'done' && !w.declined && w.done >= (l[0].created || 0) && (w.due || '') >= (l[0].due || ''))) drop.add(l[0]);
    });
    if (drop.size) { s.gone = s.gone || {}; drop.forEach(w => { s.gone[w.id] = Math.max(Date.now(), w.updated || 0); }); s.wos = s.wos.filter(w => !drop.has(w)); }
  }
  // A job that is open has no "finished" line in the history, and one that is done has one.
  function dropStale(s) {
    const by = new Map((s.wos || []).map(w => [w.id, w])); if (!by.size) return;
    s.machines.forEach(m => { const seen = new Map(), bad = new Set(); m.log.forEach(e => { const x = e.data, w = x && x.wo && by.get(x.wo); if (!w || (x.event !== 'done' && x.event !== 'opened')) return; if (x.event === 'done' && w.status !== 'done') return bad.add(e);
      const k = x.event + '|' + x.wo, o = seen.get(k); if (!o) return seen.set(k, e); const keep = x.event === 'done' && Math.abs(e.t - w.done) < Math.abs(o.t - w.done) ? e : o; bad.add(keep === e ? o : e); seen.set(k, keep); });
      if (bad.size) m.log = m.log.filter(e => !bad.has(e)); });
  }
  const lineKey = e => e.t + '|' + e.tool + '|' + (e.data && e.data.wo ? e.data.wo + '|' + e.data.event : e.text || '');
  const born = r => Math.max(r.updated || 0, r.created || 0);
  function mergeSite(d, s, is, left, back) {
    const newSite = (is.updated || 0) > (s.updated || 0), SKIP = new Set(['id', 'machines', 'gone', 'people', 'aceAsks', 'woSeq', 'routes', 'arch', 'updated'].concat(RECORDS));
    Object.keys(is).forEach(k => { if (!SKIP.has(k) && is[k] != null && is[k] !== '' && (s[k] == null || s[k] === '' || newSite)) s[k] = is[k]; }); if (newSite) s.updated = is.updated;
    const mineGone = Object.assign({}, s.gone || {}); s.gone = Object.assign({}, mineGone); Object.keys(isObj(is.gone) ? is.gone : {}).forEach(k => { if (is.gone[k] > (s.gone[k] || 0)) s.gone[k] = is.gone[k]; });
    const holder = (k, id) => d.sites.find(x => (x[k] || []).some(r => r.id === id)), lift = r => { if (back && s.gone[r.id]) { delete s.gone[r.id]; r.updated = Date.now(); } };
    // machines first, so PMs of a deleted machine are not brought in on their own
    is.machines.forEach(im => {
      const h = holder('machines', im.id); if (!h) { lift(im); if (s.gone[im.id] >= born(im)) { if (mineGone[im.id]) left.machines++; return; } delete s.gone[im.id]; s.machines.push(im); return; }
      const m = h.machines.find(x => x.id === im.id), later = (im.updated || 0) > (m.updated || 0), pin = m.map;          // edited later on the other device
      Object.keys(im).forEach(k => { if (k !== 'log' && (m[k] == null || (later && im[k] != null))) m[k] = im[k]; });
      if (isObj(im.map)) m.map = mergePin(pin, im.map).map;   // pins: a pin this phone lacks comes in, a later one moves it (Build 3.5)
      const seen = new Set(m.log.map(lineKey)); im.log.forEach(e => { if (!seen.has(lineKey(e))) m.log.push(e); }); m.log.sort((a, b) => a.t - b.t);
      if (h !== s && later) { h.machines = h.machines.filter(x => x !== m); s.machines.push(m); }
    });
    s.machines = s.machines.filter(m => !(s.gone[m.id] >= Math.max(born(m), top(m.log.map(e => e.t)))));
    const lost = [];
    RECORDS.forEach(k => {
      const theirs = is[k] || []; if (!theirs.length && !s[k]) return; if (!s[k]) s[k] = [];
      theirs.forEach(x => {
        const h = holder(k, x.id); if (!h) { lift(x); const orphan = k === 'pms' && x.machineId && s.gone[x.machineId] && !s.machines.some(m => m.id === x.machineId); if (orphan || s.gone[x.id] >= (x.updated || 0)) { if (orphan || mineGone[x.id]) left[k]++; return; } s[k].push(x); return; }
        const o = h[k].find(y => y.id === x.id), w = k === 'wos' ? mergeJob(o, x) : (x.updated || 0) > (o.updated || 0) ? x : o; if (k === 'pms') lost.push([w, w === o ? x : o]);
        if (w !== o) h[k][h[k].indexOf(o)] = w; if (h !== s && w === x) { h[k] = h[k].filter(y => y !== w); s[k].push(w); }
      });
      s[k] = s[k].filter(x => !(s.gone[x.id] >= (x.updated || 0)));
    });
    // A PM done here and only renamed there keeps the round that was done.
    lost.forEach(([w, o]) => { if ((o.last || 0) > (w.last || 0) && s.wos && s.wos.some(j => j.pmId === w.id && j.status === 'done' && j.done === o.last)) { w.last = o.last; w.next = o.next; w.updated = Math.max(w.updated || 0, o.updated || 0) + 1; } });
    if (Array.isArray(is.people)) s.people = [...new Set((s.people || []).concat(is.people))];
    if (Array.isArray(is.aceAsks)) { const l = Array.isArray(s.aceAsks) ? s.aceAsks : [], seen = new Set(l.map(a => JSON.stringify([a && a.t, a && a.kind]))); s.aceAsks = l.concat(is.aceAsks.filter(a => isObj(a) && !seen.has(JSON.stringify([a.t, a.kind])))); }
    if (is.woSeq > (s.woSeq || 0)) s.woSeq = is.woSeq;
    if (Array.isArray(is.routes)) { s.routes = Array.isArray(s.routes) ? s.routes : []; is.routes.forEach(r => { if (isObj(r) && !s.routes.find(x => x.id === r.id)) s.routes.push(r); }); }
    Object.keys(is.arch || {}).forEach(k => { s.arch = s.arch || {}; if (!s.arch[k]) s.arch[k] = Object.assign({}, is.arch[k], { x: 1 }); });      // counts of jobs that are not in this file
    if (!Object.keys(s.gone).length) delete s.gone;
  }
  /* Which plant here is this one? The same id is not proof: every fresh device calls its first plant "main". Shared machines are.
   * Two plants with different names and no machine in common are never put together. */
  function homeFor(d, is) {
    const ids = new Set(is.machines.map(m => m.id)), shares = d.sites.find(s => s.machines.some(m => ids.has(m.id))), s = d.sites.find(x => x.id === is.id); if (shares) return shares; if (!s) return null;
    if (norm(s.name) && norm(s.name) === norm(is.name)) return s;
    if (!norm(s.name) || !norm(is.name)) return !s.machines.length || !is.machines.length ? s : null;      // one was never named: only together when nothing can get mixed
    return is.id !== 'main' && (!s.machines.length || !is.machines.length) ? s : null;        // renamed, and nothing that could get mixed
  }
  const move = (o, a, b) => { if (isObj(o) && has(o, a) && !has(o, b)) { o[b] = o[a]; delete o[a]; } };
  /* Bring in a backup. mode 'replace' swaps everything; anything else adds to what is here:
   * the newest copy of a record wins, a delete beats an older edit, and two different plants stay two plants.
   * opts.bringBack: also take back things in the file that were deleted here. S.lastImport says what happened:
   *   { left:{ sites, machines, pms, wos, parts, total }, moved:{ fileSiteId: siteIdHere } }.  Old jobs in obj.archive are written after; see settled(). */
  function importJSON(obj, mode, opts) {
    const file = obj && obj.schema === 'ace-reliability/1' ? obj.data : obj;
    if (!isObj(file) || !Array.isArray(file.sites)) throw new Error('This file is not an Ace Reliability backup.');
    const back = !!(opts && opts.bringBack), now = Date.now(), left = { sites: 0, machines: 0, pms: 0, wos: 0, parts: 0, total: 0 }, moved = {};
    let inc = unpack(clean(file, 0));
    inc.sites = inc.sites.filter(isObj).slice(0, 500);
    inc.sites.forEach(s => { s.machines = (Array.isArray(s.machines) ? s.machines : []).filter(isObj).slice(0, 5000); s.machines.forEach(m => { m.log = (Array.isArray(m.log) ? m.log : []).filter(e => isObj(e) && Number.isFinite(e.t)); }); });
    inc = normalize(inc); noFuture(inc.sites, now); const old = oldJobs(obj && obj.archive, now);
    inc.sites.forEach(s => { s.machines.forEach(trimLog); if (s.arch) Object.keys(s.arch).forEach(k => { if (!MONTH.test(k) || !isObj(s.arch[k])) delete s.arch[k]; else s.arch[k].x = 1; }); });
    const was = get();
    if (mode === 'replace') {
      const names = new Map(was.sites.map(s => [s.id, siteKey(s)])); D = inc; api.lastImport = { left, moved }; if (old && !arch.ok()) inlineJobs(D, old); save();
      if (arch.ok() && !api.saveError) inLine(() => swapBundles(names, old)); return D;
    }
    const d = clean(was, 0);   // work on a copy; swap in only when the merge succeeded
    inc.sites.forEach(is => {
      if (isBlank(is)) return; const key = siteKey(is);
      if (d.gone && d.gone[key] && !d.sites.some(x => x.id === is.id && !isBlank(x))) { if (!back && d.gone[key] >= siteAt(is)) { left.sites++; left.machines += is.machines.length; return; } delete d.gone[key]; }
      let s = homeFor(d, is); const from = is.id;
      if (!s || isBlank(s)) {
        d.sites = d.sites.filter(x => !(isBlank(x) && (x === s || (x.id === 'main' && d.sites.length === 1))));
        if (d.sites.some(x => x.id === is.id)) { is.id = 'p-' + (is.machines[0] ? is.machines[0].id : norm(is.name).replace(/[^a-z0-9]+/g, '-').slice(0, 40) || uid()); if (is.map && is.map.blob === 'map:' + from) is.map.blob = 'map:' + is.id; move(obj && obj.files, 'map:' + from, 'map:' + is.id); move(obj && obj.notes, 'site:' + from, 'site:' + is.id); }
        s = d.sites.find(x => x.id === is.id); if (s) mergeSite(d, s, is, left, back); else { s = is; d.sites.push(s); }
      } else mergeSite(d, s, is, left, back);
      moved[from] = s.id; s.machines.forEach(m => { if (m.log.length > LOG_MAX) trimLog(m); });
    });
    d.sites.forEach(s => { numbers(s); joinPms(s, null, true); dropStale(s); });
    const empty = was.sites.every(isBlank);          // bringing a backup back on a new device: take the name, the language and the rest along too
    if (isObj(inc.settings)) Object.keys(inc.settings).forEach(k => { if (k !== 'mail' && (d.settings[k] == null || (empty && d.settings[k] === ''))) d.settings[k] = inc.settings[k]; });
    if (empty) { Object.keys(inc).forEach(k => { if (d[k] == null && k !== 'savedAt' && k !== 'gone' && k !== 'trial') d[k] = inc[k]; }); if (moved[inc.current.site]) d.current = { site: moved[inc.current.site] }; }
    if (d.gone && !Object.keys(d.gone).length) delete d.gone;
    const nd = normalize(d); D = nd; left.total = left.machines + left.pms + left.wos + left.parts + left.sites; api.lastImport = { left, moved };
    if (old) { const k0 = Object.keys(old), m0 = Object.keys(moved); if (k0.length === 1 && m0.length === 1 && !moved[k0[0]]) moved[k0[0]] = moved[m0[0]];
      Object.keys(old).forEach(k => { const to = moved[k]; if (to === k) return; if (to) old[to] = old[k]; delete old[k]; }); if (!arch.ok()) inlineJobs(D, old); }
    save(); if (old && arch.ok()) inLine(() => writeOld(old)); if (api.makeRoom && !api.saveError) api.makeRoom(true); return D;
  }
  // The archive part of a file, checked like the rest: { siteId: { 'YYYY-MM': [job] } } or null.
  function oldJobs(a, now) {
    if (!isObj(a)) return null; const out = {}; a = clean(a, 0);
    Object.keys(a).forEach(id => { if (!isObj(a[id])) return; Object.keys(a[id]).forEach(m => { if (!MONTH.test(m) || !Array.isArray(a[id][m])) return;
      const l = a[id][m].filter(w => isObj(w) && isStr(w.id) && w.status === 'done').slice(0, 20000); l.forEach(w => { tidyJob(w); jobPast(w, now); w.lines = (Array.isArray(w.lines) ? w.lines : []).filter(e => isObj(e) && num(e.t)); }); if (l.length) (out[id] = out[id] || {})[m] = l; }); });
    return Object.keys(out).length ? out : null;
  }
  function inlineJobs(d, old) {        // no place for bundles here: old jobs go back among the others
    Object.keys(old).forEach(id => { const s = d.sites.find(x => x.id === id); if (!s) return; s.wos = s.wos || []; const seen = new Set(s.wos.map(w => w.id)), ms = new Map(s.machines.map(m => [m.id, m]));
      Object.keys(old[id]).forEach(k => { old[id][k].forEach(w => { if (seen.has(w.id) || (s.gone && s.gone[w.id] >= (w.updated || 0))) return; const o = Object.assign({}, w); delete o.lines; s.wos.push(o); const m = ms.get(w.machineId); if (m) { w.lines.forEach(e => m.log.push(e)); m.log.sort((a, b) => a.t - b.t); } }); if (s.arch) delete s.arch[k]; }); });
  }
  async function writeOld(old) {
    for (const id of Object.keys(old)) for (const month of Object.keys(old[id])) {
      let s = site(id); if (!s) continue; const live = new Set((s.wos || []).map(w => w.id)), l = old[id][month].filter(w => !live.has(w.id) && !(s.gone && s.gone[w.id] >= (w.updated || 0))); if (!l.length) continue;
      let all; try { all = await arch.add(id, month, l); } catch (e) { inlineJobs(get(), { [id]: { [month]: l } }); continue; }
      s = site(id); if (s) { if (s.arch && s.arch[month]) delete s.arch[month].x; arch.count(s, month, all); }
    }
    save();
  }
  async function swapBundles(names, old) {        // after "replace": bundles of plants that are no longer here go, the file's come in
    const keys = (await blobs.keys()).filter(k => isStr(k) && k.startsWith('arch:')), kept = new Set();
    for (const s of get().sites) for (const m of Object.keys(s.arch || {})) { const k = archKey(s.id, m); if (names.get(s.id) === siteKey(s) && !(old && old[s.id]) && keys.includes(k)) { kept.add(k); delete s.arch[m].x; } }
    for (const k of keys) if (!kept.has(k)) await blobs.del(k);
    if (old) await writeOld(old);
  }

  // ---- IndexedDB for big files ----
  const blobs = (function () {
    const IDB = (() => { try { return G && G.indexedDB; } catch (e) { return null; } })(); let dbp = null;
    function db() {
      if (!IDB) return Promise.reject(new Error('No IndexedDB'));
      return dbp || (dbp = new Promise((res, rej) => { const r = IDB.open('ace-reliability-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); }; r.onerror = () => { dbp = null; rej(r.error); }; }));
    }
    // A write is sealed at once (commit), not a turn later: a page that closes right after a reading still keeps the recording.
    const tx = (mode, fn) => db().then(d => new Promise((res, rej) => { const t = d.transaction('files', mode), st = t.objectStore('files'), r = fn(st); if (mode === 'readwrite' && t.commit) try { t.commit(); } catch (e) { /* it seals itself */ } t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('stopped')); }));
    // Read, change and write one entry in one go, so two tabs can't undo each other.
    const change = (k, fn) => db().then(d => new Promise((res, rej) => { const t = d.transaction('files', 'readwrite'), st = t.objectStore('files'), r = st.get(k); let out, err = null; r.onsuccess = () => { try { out = fn(r.result); if (out != null) st.put(out, k); } catch (e) { err = e; try { t.abort(); } catch (x) {} } }; t.oncomplete = () => err ? rej(err) : res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(err || t.error || new Error('stopped')); }));
    return { put: (k, v) => tx('readwrite', st => st.put(v, k)), get: k => tx('readonly', st => st.get(k)), del: k => tx('readwrite', st => st.delete(k)), keys: () => tx('readonly', st => st.getAllKeys()), change, open: () => db().then(() => true, () => false), ok: !!IDB };
  })();

  // ---- small helpers shared by pages ----
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function ago(t) {
    if (!t) return 'never'; const s = (Date.now() - t) / 1000;
    if (s < 90) return 'just now'; if (s < 5400) return Math.round(s / 60) + ' min ago';
    const a = new Date(t), b = new Date(); a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0); const dd = Math.round((b - a) / 864e5);     // days on the calendar, like the rest of the app
    if (dd < 1 || s < 21600) return Math.round(s / 3600) + ' h ago'; if (dd === 1) return '1 day ago';
    return dd < 45 ? dd + ' days ago' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  // ---- what made a reading (Build 3.1.1): the app version, the browser and the input's own settings as the browser reported them ----
  const APP_VERSION = 'Build 3.7.1, Jan 2, 2027';
  function envInfo(settings) {
    const o = { app: APP_VERSION, t: Date.now() };
    try {
      const n = typeof navigator !== 'undefined' ? navigator : {};
      o.ua = String(n.userAgent || '').slice(0, 400);
      if (n.platform) o.platform = String(n.platform).slice(0, 60);
      if (n.language) o.lang = String(n.language).slice(0, 20);
      const u = n.userAgentData; if (u && typeof u === 'object') o.uaData = { mobile: !!u.mobile, platform: String(u.platform || '').slice(0, 40), brands: (u.brands || []).map(b => String(b.brand) + ' ' + String(b.version)).slice(0, 6) };
      if (typeof screen !== 'undefined' && screen) o.screen = [screen.width, screen.height, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1];
    } catch (e) { /* not offered here */ }
    if (settings && typeof settings === 'object') {   // MediaTrackSettings: every plain value the browser gave
      const st = {}; for (const k in settings) { const v = settings[k]; if (v == null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') st[k] = typeof v === 'string' ? v.slice(0, 200) : v; }
      o.input = st;
    }
    return o;
  }
  // Every channel as it came in, as one 24-bit PCM WAV with the channels side by side (interleaved), plus the same 'acev' JSON chunk
  // the one-channel recordings carry. Kept beside the one-channel recording the app grades from, which it leaves as it is.
  function wavAll(chs, sr, meta) {
    const k = chs.length, n = Math.min(...chs.map(c => c.length)), bytes = n * 3 * k, pad = bytes & 1;
    const mj = meta ? new TextEncoder().encode(JSON.stringify(meta)) : null, ml = mj ? mj.length + (mj.length & 1) : 0;
    const buf = new ArrayBuffer(44 + bytes + pad + (mj ? 8 + ml : 0)), v = new DataView(buf);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + bytes + pad + (mj ? 8 + ml : 0), true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, k, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 3 * k, true); v.setUint16(32, 3 * k, true); v.setUint16(34, 24, true);
    str(36, 'data'); v.setUint32(40, bytes, true);
    for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < k; c++, o += 3) {
      const s = Math.max(-8388608, Math.min(8388607, Math.round(chs[c][i] * 8388608)));
      v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255);
    }
    if (mj) { const o = 44 + bytes + pad; str(o, 'acev'); v.setUint32(o + 4, mj.length, true); new Uint8Array(buf, o + 8, mj.length).set(mj); }
    return buf;
  }

  const api = { KEY, FORMAT, FORMAT_STEPS, LEVELS, TOOL_NAMES, ROUTE_TO_LEVEL, uid, load, get, save, on,
    sites, site, currentSite, setCurrentSite, addSite, updateSite, removeSite, siteLabel, sampleNote, startShowing, showing, shownSites, backSite, endShowing, routeState,
    find, machine, allMachines, addMachine, updateMachine, removeMachine, moveMachine,
    log, condition, lastChecked, deadSensor, levelOf, NO_SIGNAL_SAY, noSignal, spotHistory, spotLast, scaleUnsure, SCALE_SAY, appMode, setAppMode, MODE_KEY, lastComparable, attention, settings, setSettings, backupDue, exportJSON, exportFull, importJSON, mergePin, lastImport: null, settled, usage, blobs, arch, doneData, clearLine, lineOf, trimLog, joinPms, tidyJob, esc, ago,
    APP_VERSION, envInfo, wavAll, saveError: null, useBackend, receive, backend: local };
  return api;
});
