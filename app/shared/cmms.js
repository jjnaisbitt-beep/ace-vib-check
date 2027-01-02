/* Ace Reliability maintenance engine: PM schedules, jobs (work orders), machine history, parts and the numbers a manager reads.
 * No screens in here, so the same rules run in the app, in tests and later on a server. Needs store.js (AceStore) first.
 * Global: AceCMMS. Records live on the site next to machines (see store.js). Dates that people pick are local 'YYYY-MM-DD'
 * strings; moments are epoch ms. Every record has id, created, updated.
 *
 * PM   { id, machineId, title, every:{n, unit:'day'|'week'|'month'|'year'}, next:'YYYY-MM-DD', last:ms|null, minutes, who,
 *        steps:[Step], lockout:bool, qualified:bool, tpl, src, paused:bool }
 * Step { id, text, kind:'check'|'reading'|'photo', unit, warn, alert, dir:'high'|'low', ok:true|false|null, value, note, skipped }
 * Job  { id, no, kind:'fix'|'pm'|'project', title, machineId, machineName, status:'new'|'open'|'wait'|'done', prio:1|2|3, down:bool,
 *        by, who, due, created, started, done, doneBy, minutes, fix, tags:[], parts:[{partId,name,qty}], steps:[Step],
 *        photos:[blobKey], notes:[{t,who,text}], from:{tool,t,level,text}, pmId, waitFor, ace:{kind,t,urgency,note}, lockout, qualified, certified,
 *        care (what to read before starting), declined:true + why ("Not needed"), every (the PM's schedule when it was done) }
 * A PM has care and certified too; a step can have danger:true (a problem there is urgent).
 * jobs() are the working list: everything open and what was finished in the last 120 days. job(), jobsFor() and history() go back 13 months.
 * Everything, however old: archive(), historyAll(), findJob(), all Promises.
 * Part { id, name, no, maker, bin, qty:number|null, min:number|null, machineIds:[], note }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.AceCMMS = factory(root.AceStore);
})(typeof self !== 'undefined' ? self : this, function (S) {
  'use strict';
  const DAY = 864e5;
  const PRIO = { 1: { n: 1, label: 'Now', hint: 'Down or unsafe' }, 2: { n: 2, label: 'Soon', hint: 'This week' }, 3: { n: 3, label: 'When you can', hint: 'No rush' } };
  const STATUS = { new: 'New request', open: 'To do', wait: 'Waiting', done: 'Done' };
  const uid = () => S.uid();
  const touch = r => { r.updated = Math.max(Date.now(), (r.updated || 0) + 1); return r; };
  const fire = (name, detail) => { try { if (typeof window !== 'undefined' && window.CustomEvent) window.dispatchEvent(new window.CustomEvent('ace:' + name, { detail })); } catch (e) {} };

  // ---------- dates ----------
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => { d = d == null ? new Date() : d instanceof Date ? d : new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const today = () => ymd();
  const isYmd = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const toDate = s => { if (!isYmd(s)) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const diffDays = (a, b) => Math.round((toDate(a) - toDate(b)) / DAY);       // a minus b, in calendar days
  function addEvery(s, every, times) {
    const n = Math.max(1, Math.round(Number(every && every.n) || 1)) * (times == null ? 1 : times), u = every && every.unit, d = toDate(s) || new Date();
    if (u === 'day') d.setDate(d.getDate() + n);
    else if (u === 'week') d.setDate(d.getDate() + 7 * n);
    else { const day = d.getDate(), months = u === 'year' ? 12 * n : n; d.setDate(1); d.setMonth(d.getMonth() + months); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
    return ymd(d);
  }
  // Where a PM lands next. A daily check set to weekdays skips the weekend instead of showing up late on Monday.
  const nextDate = (from, p) => { let d = addEvery(from, p.every); if (p.weekdays && p.every.unit === 'day') while ([0, 6].includes(toDate(d).getDay())) d = addEvery(d, { n: 1, unit: 'day' }); return d; };
  const loc = () => (typeof window !== 'undefined' && window.AceLocale ? window.AceLocale() : undefined);   // the crew's language for dates, when the app is there
  const everyDays = e => ({ day: 1, week: 7, month: 30.4, year: 365 }[e && e.unit] || 30.4) * Math.max(1, Number(e && e.n) || 1);
  const everyLabel = e => { const n = Math.max(1, Number(e && e.n) || 1), u = (e && e.unit) || 'month'; if (u === 'month' && n === 3) return 'Every 3 months'; if (n === 1) return { day: 'Every day', week: 'Every week', month: 'Every month', year: 'Every year' }[u]; return `Every ${n} ${u}s`; };
  // How late counts as late: a weekly check gets 1 day of grace, a yearly one 2 weeks. Used for the on-time number only.
  const graceDays = e => Math.max(0, Math.min(14, Math.floor(everyDays(e) * 0.15)));
  function dueLabel(s) {
    if (!isYmd(s)) return ''; const n = diffDays(s, today());
    if (n === 0) return 'Today'; if (n === 1) return 'Tomorrow'; if (n === -1) return '1 day late'; if (n < 0) return -n + ' days late';
    if (n < 7) return toDate(s).toLocaleDateString(loc(), { weekday: 'long' });
    return toDate(s).toLocaleDateString(loc(), Object.assign({ month: 'short', day: 'numeric' }, toDate(s).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}));
  }

  // ---------- records ----------
  const siteOf = id => (id && S.site(id)) || S.currentSite();
  const list = (site, k) => { if (!Array.isArray(site[k])) site[k] = []; return site[k]; };
  function where(k, id) { for (const s of S.sites()) { const r = (s[k] || []).find(x => x.id === id); if (r) return { rec: r, site: s }; } return { rec: null, site: null }; }
  function drop(k, id) { const { rec, site } = where(k, id); if (!rec) return false; site[k] = site[k].filter(x => x.id !== id); site.gone = site.gone || {}; site.gone[id] = Math.max(Date.now(), rec.updated || 0); S.save(); return true; }
  const me = () => String(S.settings().who || '').trim();
  const people = siteId => { const s = siteOf(siteId), set = new Set([me()].concat(s.people || []).filter(Boolean)); return [...set]; };
  function addPerson(siteId, name) { const s = siteOf(siteId); name = String(name || '').trim().slice(0, 60); if (name && !people(s.id).includes(name)) { s.people = (s.people || []).concat(name); S.save(); } return name; }
  function mkStep(x) {
    if (typeof x === 'string') x = { text: x };
    const st = { id: x.id || uid(), text: String(x.text || '').slice(0, 300), kind: ['check', 'reading', 'photo'].includes(x.kind) ? x.kind : 'check' };
    if (st.kind === 'reading') { st.unit = x.unit || ''; ['warn', 'alert'].forEach(k => { const v = Number(x[k]); if (x[k] !== '' && x[k] != null && isFinite(v)) st[k] = v; }); st.dir = x.dir === 'low' ? 'low' : 'high'; }
    if (x.danger) st.danger = true;
    return st;
  }

  const careOf = f => String((f && f.care) || '').trim().slice(0, 1200);   // the template's safety and how-to note, shown as "Before you start"

  // ---------- PM schedules ----------
  const pms = siteId => list(siteOf(siteId), 'pms');
  const pm = id => where('pms', id).rec;
  const pmsFor = machineId => { const { site } = S.find(machineId); return site ? (site.pms || []).filter(p => p.machineId === machineId) : []; };
  function addPm(f, opts) {
    const { machine, site } = S.find(f.machineId); if (!machine) return null;
    const p = touch({ id: f.id || uid(), machineId: machine.id, title: String(f.title || 'PM check').slice(0, 120),
      every: { n: Math.max(1, Math.round(Number(f.every && f.every.n) || 1)), unit: ['day', 'week', 'month', 'year'].includes(f.every && f.every.unit) ? f.every.unit : 'month' },
      next: isYmd(f.next) ? f.next : today(), last: f.last || null, minutes: Number(f.minutes) || null, who: f.who || '', steps: (f.steps || []).map(mkStep),
      lockout: !!f.lockout, qualified: !!f.qualified, certified: !!f.certified, care: careOf(f), weekdays: !!f.weekdays, tpl: f.tpl || '', src: f.src || '', paused: !!f.paused, created: Date.now() });
    list(site, 'pms').push(p); if (!opts || opts.save !== false) S.save(); return p;
  }
  function updatePm(id, patch) { const p = pm(id); if (!p) return null; if (p.paused && patch.paused === false) patch = Object.assign({ since: today() }, patch);   // rounds that fell while it was paused were not missed
    if (patch.steps) patch = Object.assign({}, patch, { steps: patch.steps.map(mkStep) }); Object.assign(p, patch); touch(p); S.save(); return p; }
  const removePm = id => drop('pms', id);
  const openJobForPm = pmId => { const { site } = where('pms', pmId); return site ? (site.wos || []).find(w => w.pmId === pmId && w.status !== 'done') || null : null; };
  // The job a tech works on when a PM comes due. Made on first touch, so looking at a PM never leaves a half-open job behind.
  function startPm(pmId) {
    const open = openJobForPm(pmId); if (open) return open;
    const { rec: p, site } = where('pms', pmId); if (!p) return null;
    return addJob({ siteId: site.id, kind: 'pm', title: p.title, machineId: p.machineId, prio: 2, who: p.who, due: p.next, pmId: p.id, status: 'open', started: Date.now(),
      steps: p.steps.map(s => Object.assign({}, s)), lockout: p.lockout, qualified: p.qualified, certified: p.certified, care: p.care || '' });
  }
  /* Push this one out to the next date, and say so in the machine's history. It counts as due and not done, unless the machine wasn't running
   * (opts.excused, or a reason that says so). */
  const NOT_RUNNING = /not running|not in use|shut ?down|no está (en marcha|funcionando|trabajando)|parada|fuera de servicio/i;
  function skipPm(pmId, why, opts) {
    const p = pm(pmId); if (!p) return null; const was = p.next, from = diffDays(p.next, today()) < 0 ? today() : p.next, excused = opts && opts.excused != null ? !!opts.excused : NOT_RUNNING.test(why || '');
    p.next = nextDate(from, p); touch(p);
    S.log(p.machineId, { tool: 'work', text: `Skipped: ${p.title} (due ${was}).${why ? ' ' + why : ''}`, data: Object.assign({ pm: p.id, skipped: true, due: was, by: me(), every: Object.assign({}, p.every) }, p.weekdays ? { weekdays: true } : {}, excused ? { excused: true } : {}, sinceOf(p) > was ? { since: sinceOf(p) } : {}) }); return p;
  }

  // ---------- jobs ----------
  const jobs = siteId => list(siteOf(siteId), 'wos');
  // job(), siteOfJob(), jobsFor() and history() also know the archived jobs of the last 13 months, once loadOld() has read them (it runs by itself).
  // Those are finished and stay in the archive until something changes them (own).
  const job = id => where('wos', id).rec || (oldOne(id) || {}).job || null;
  const siteOfJob = id => where('wos', id).site || (oldOne(id) || {}).site || null;
  const jobsFor = machineId => { const { site } = S.find(machineId); return site ? (site.wos || []).concat(oldIn(site).filter(w => w.machineId === machineId).map(bare)).filter(w => w.machineId === machineId).sort((a, b) => (b.done || b.created) - (a.done || a.created)) : []; };
  function addJob(f) {
    const mm = f.machineId ? S.find(f.machineId) : {}, site = mm.site || siteOf(f.siteId);
    const all = list(site, 'wos'), no = Math.max(Number(site.woSeq) || 0, 0, ...all.map(w => Number(w.no) || 0)) + 1; site.woSeq = no;
    const w = touch({ id: f.id || uid(), no, kind: f.kind || 'fix', title: String(f.title || 'Job').trim().slice(0, 140), machineId: mm.machine ? mm.machine.id : null, machineName: mm.machine ? mm.machine.name : (f.machineName || ''),
      status: STATUS[f.status] ? f.status : 'open', prio: PRIO[f.prio] ? Number(f.prio) : 2, down: !!f.down, by: f.by == null ? me() : f.by, who: f.who || '', due: isYmd(f.due) ? f.due : '',
      created: f.created || Date.now(), started: f.started || null, done: null, doneBy: '', minutes: null, fix: '', tags: f.tags || [], parts: [], steps: (f.steps || []).map(mkStep), photos: f.photos || [], notes: [],
      from: f.from || null, pmId: f.pmId || null, lockout: !!f.lockout, qualified: !!f.qualified, certified: !!f.certified, care: careOf(f), ace: f.ace || null });
    if (f.note) w.notes.push({ t: Date.now(), who: w.by, text: String(f.note).slice(0, 2000) });
    all.push(w);
    if (w.machineId && w.kind !== 'pm') S.log(w.machineId, { tool: 'work', text: `Job ${w.no}: ${w.title}`, data: { wo: w.id, event: 'opened', by: w.by, down: w.down } }, { save: false });
    S.save(); fire('job', w); return w;
  }
  function updateJob(id, patch) { const w = own(id); if (!w) return null; Object.assign(w, patch); touch(w); S.save(); fire('job', w); return w; }
  function removeJob(id) { const w = own(id), m = w && w.machineId && S.machine(w.machineId); if (m) m.log = m.log.filter(e => !(e.data && e.data.wo === id && e.data.event === 'opened')); return drop('wos', id); }
  function addNote(id, text) { const w = own(id); text = String(text || '').trim(); if (!w || !text) return null; const n = { t: Date.now(), who: me(), text: text.slice(0, 2000) }; w.notes.push(n); touch(w); S.save(); return n; }
  function setStep(jobId, stepId, patch) {
    const w = own(jobId), s = w && fillStep(w, stepId, patch); if (!s) return null; S.save(); return s;
  }
  function fillStep(w, stepId, patch) {
    const s = (w.steps || []).find(x => x.id === stepId); if (!s) return null; Object.assign(s, patch);
    if ('value' in patch) { const lv = readingLevel(s); s.level = lv; if (lv) s.ok = lv < 3; else delete s.ok; }
    if (!w.started) w.started = Date.now(); touch(w); return s;
  }
  // 1 fine, 3 past the first limit, 4 past the second. No limits: any number is fine.
  function readingLevel(s) {
    const v = typeof s.value === 'number' ? s.value : parseFloat(String(s.value == null ? '' : s.value).replace(/,/g, '')); if (!isFinite(v)) return null;
    const past = lim => lim != null && (s.dir === 'low' ? v <= lim : v >= lim); return past(s.alert) ? 4 : past(s.warn) ? 3 : 1;
  }
  const stepAnswered = s => s.kind === 'reading' ? (s.value !== '' && s.value != null) || !!s.skipped : s.ok === true || s.ok === false || !!s.skipped;
  const badSteps = w => (w.steps || []).filter(s => s.ok === false);
  const waitJob = (id, waitFor) => updateJob(id, { status: 'wait', waitFor: waitFor || '' });

  /* Close a job. r: { ok: true (fixed / all good) | false (still needs work), fix, tags, minutes, parts:[{partId,name,qty}], by, at, clears }
   * clears: true when a repair that did not start from a finding also took care of the machine's current finding
   * - writes one line to the machine's history; a repair that came from a finding resets the machine's condition until the next reading
   * - rolls the PM to its next date, counted from the day it was done, so work never piles up
   * - takes used parts off the shelf count
   * - ok:false on a repair keeps it open. On a PM it closes the PM and opens a follow-up job for what was found.
   * Returns { job, followUp, next } */
  function closeJob(id, r) {
    r = r || {}; const { rec: w, site } = where('wos', id); if (!w || w.status === 'done') return null;
    if (w.kind !== 'pm' && r.ok === false) { if (r.fix) addNote(id, r.fix); updateJob(id, { status: 'open' }); return { job: w, followUp: null, next: null }; }
    const bad = badSteps(w), at = r.at || Date.now(), p = w.pmId ? pm(w.pmId) : null, used = Array.isArray(r.parts) ? r.parts : w.parts || [];
    Object.assign(w, { status: 'done', done: at, doneBy: String(r.by != null ? r.by : me()).trim().slice(0, 60), fix: String(r.fix || w.fix || '').slice(0, 2000), tags: r.tags || w.tags || [], waitFor: '',
      parts: used.map(u => { const o = Object.assign({}, u); delete o.took; return o; }), minutes: Number(r.minutes) > 0 ? Math.round(Number(r.minutes)) : w.minutes });
    // what the schedule was, so the on-time number stays right after the PM is changed or deleted
    if (w.kind === 'pm' && p) { w.every = Object.assign({}, p.every); if (p.weekdays) w.weekdays = true; if (w.due && sinceOf(p) > w.due) w.since = sinceOf(p); }
    touch(w);
    // off the shelf: remember how many were really taken, so opening the job again puts back exactly that
    (w.parts || []).forEach(u => { const x = u.partId && (site.parts || []).find(y => y.id === u.partId); if (x && x.qty != null) { u.took = Math.min(x.qty, Number(u.qty) || 1); x.qty -= u.took; touch(x); } });
    let next = null, followUp = null;
    if (p) { w.pmLast = p.last || null; w.pmNext = p.next; p.last = at; p.next = next = nextDate(ymd(at), p); touch(p); }
    if (w.machineId) {
      const e = { t: at, tool: 'work', data: S.doneData(w) };
      if (w.kind === 'pm') {
        const n = (w.steps || []).filter(stepAnswered).length;
        e.level = bad.length || r.ok === false ? Math.max(3, ...bad.map(s => s.level || 3)) : n ? 1 : undefined; if (e.level == null) delete e.level;
        e.text = bad.length ? `${w.title}: found ${bad.map(s => s.text + (s.kind === 'reading' ? ' ' + s.value + (s.unit ? ' ' + s.unit : '') : '') + (s.note ? ' (' + s.note + ')' : '')).join('; ')}` : `${w.title}: done, nothing found.${w.fix ? ' ' + w.fix : ''}`;
      } else { if (w.kind === 'fix' && (w.from || r.clears)) e.fixed = true; e.text = `Fixed: ${w.title}.${w.fix ? ' ' + w.fix : ''}`; }
      S.log(w.machineId, e, { save: false });
    }
    S.save();
    // What was found becomes a job, named in the tech's own words. Closing the same check twice keeps one follow-up, not two.
    const was = w.kind === 'pm' ? (site.wos || []).find(x => x.status !== 'done' && x.from && x.from.wo === w.id) || null : null;
    if (w.kind === 'pm' && (bad.length || r.ok === false) && r.followUp !== false) {
      const say = b => b.note ? String(b.note).trim() : 'Problem: ' + b.text + (b.kind === 'reading' && b.value != null ? ' ' + b.value + (b.unit ? ' ' + b.unit : '') : '');
      const list = bad.slice().sort((a, b) => (b.danger ? 9 : b.level || 0) - (a.danger ? 9 : a.level || 0)), title = !list.length ? 'Follow up: ' + w.title : list.length === 1 ? say(list[0]) : `${say(list[0]).slice(0, 110)} and ${list.length - 1} more`;
      const f = { title: title.slice(0, 140), prio: list.some(b => b.danger || b.level >= 4) ? 1 : 2, from: { tool: 'work', t: at, level: list.length ? Math.max(3, ...list.map(b => b.level || (b.danger ? 4 : 3))) : 3, text: list.map(b => b.text + (b.note ? ': ' + b.note : b.value != null ? ': ' + b.value + ' ' + (b.unit || '') : '')).join('; ') || r.fix || '', wo: w.id } };
      if (was) { const fresh = !worked(was); Object.assign(was, { from: f.from, prio: Math.min(was.prio, f.prio) }, fresh ? { title: f.title } : {}); touch(was); S.save(); followUp = was; }
      else followUp = addJob(Object.assign({ siteId: site.id, machineId: w.machineId, care: list.some(b => b.danger) ? w.care : '' }, f));
    } else if (was && !worked(was)) removeJob(was.id);     // the second look found nothing, and nobody had started on it
    fire('closed', w); return { job: w, followUp, next };
  }
  const worked = w => !!(w.started || w.who || w.ace || w.status === 'wait' || (w.notes || []).length || (w.photos || []).length);   // did a person do anything with it yet?
  // Undo a close: the shelf, the schedule and the machine's history go back to exactly what they were.
  function reopenJob(id) {
    own(id); const { rec: w, site } = where('wos', id); if (!w || w.status !== 'done') return null;
    (w.parts || []).forEach(u => { const n = u.took != null ? u.took : w.declined ? 0 : Number(u.qty) || 1; delete u.took; const p = u.partId && (site.parts || []).find(x => x.id === u.partId); if (p && p.qty != null && n) { p.qty += n; touch(p); } });
    const m = w.machineId && S.machine(w.machineId); if (m) m.log = m.log.filter(e => !(e.data && e.data.wo === w.id && e.data.event === 'done'));
    if (w.pmId) { const p = pm(w.pmId); if (p && p.last === w.done) { p.next = w.pmNext || w.due || today(); p.last = w.pmLast || null; touch(p); } }
    ['every', 'weekdays', 'since', 'pmLast', 'pmNext', 'declined', 'why'].forEach(k => delete w[k]);
    Object.assign(w, { status: 'open', done: null, doneBy: '', reopened: Date.now() }); touch(w);
    if (S.joinPms) S.joinPms(site, w.id);     // somebody may have started the same PM again since
    S.save(); fire('job', w); return w;
  }
  // A request nobody will work on. It stays on record with the reason, and never counts as a repair.
  function declineJob(id, why) {
    const w = job(id); if (!w || w.status === 'done') return null; const by = me(), t = Date.now(); why = String(why || '').trim().slice(0, 500);
    if (w.kind === 'pm' && w.pmId && pm(w.pmId)) { skipPm(w.pmId, why); }
    Object.assign(w, { status: 'done', declined: true, why, done: t, doneBy: by, waitFor: '' }); touch(w);
    if (w.machineId) S.log(w.machineId, { t, tool: 'work', text: `Not needed: ${w.title}.${why ? ' ' + why + (/[.!?]$/.test(why) ? '' : '.') : ''}`, data: { wo: w.id, no: w.no, event: 'done', kind: w.kind, declined: true, by } }, { save: false });
    S.save(); fire('job', w); return w;
  }
  // Typed text: shows at once, saved a moment later in one go. stepId: the patch is for that step of the job.
  const held = new Map(); let heldT = 0;
  function put(key, patch) { const [jobId, stepId] = key.split('|'), w = job(jobId); if (!w || w.status === 'done') return null; if (!stepId) { Object.assign(w, patch); touch(w); return w; } return fillStep(w, stepId, patch); }
  function touchLater(jobId, patch, stepId) {
    const key = jobId + (stepId ? '|' + stepId : ''), r = put(key, patch); if (!r) return null; held.set(key, Object.assign(held.get(key) || {}, patch));
    clearTimeout(heldT); heldT = setTimeout(flush, 400); if (heldT && heldT.unref) heldT.unref(); return r;
  }
  function flush() { clearTimeout(heldT); heldT = 0; if (!held.size) return false; held.clear(); S.save(); return true; }
  S.on((d, how) => { if (how !== 'remote') { held.clear(); clearTimeout(heldT); } else held.forEach((patch, key) => put(key, patch)); });   // a change from another tab must not eat half a sentence
  if (typeof window !== 'undefined' && window.addEventListener) {
    ['pagehide', 'blur', 'hashchange'].forEach(n => window.addEventListener(n, flush)); if (typeof document !== 'undefined') { document.addEventListener('visibilitychange', flush); document.addEventListener('focusout', flush); }
  }

  // ---------- what needs doing ----------
  /* One list for the person on the floor: due PMs and open jobs, in the order to do them.
   * Item: { key, kind:'pm'|'job', id (pm id or job id), title, machine, site, due, late (days, >0 is late), prio, down, job, pm, status } */
  function todo(siteId, opts) {
    opts = opts || {}; const site = siteOf(siteId), t = today(), horizon = opts.days == null ? 0 : opts.days, out = [], byM = id => site.machines.find(m => m.id === id) || null;
    (site.wos || []).forEach(w => { if (w.status === 'done') return; const late = w.due ? -diffDays(w.due, t) : 0;
      out.push({ key: 'job-' + w.id, kind: w.kind === 'pm' ? 'pm' : 'job', id: w.id, title: w.title, machine: byM(w.machineId), machineName: w.machineName, site, due: w.due, late, prio: w.prio, down: w.down, status: w.status, who: w.who, job: w, pm: w.pmId ? pm(w.pmId) : null }); });
    (site.pms || []).forEach(p => { if (p.paused || !isYmd(p.next)) return; const d = diffDays(p.next, t); if (d > horizon || openJobForPm(p.id)) return; const m = byM(p.machineId); if (!m) return;
      out.push({ key: 'pm-' + p.id, kind: 'pm', id: p.id, title: p.title, machine: m, machineName: m.name, site, due: p.next, late: -d, prio: 2, down: false, status: 'open', who: p.who, job: null, pm: p }); });
    const rank = x => (x.status === 'wait' ? 1000 : 0) + (x.down ? -500 : 0) + (x.prio === 1 ? -300 : x.prio === 3 ? 60 : 0) - Math.max(-60, Math.min(200, x.late || 0)) - (critOf(x.machine) === 'A' ? 25 : 0);
    let r = out.sort((a, b) => rank(a) - rank(b) || String(a.title).localeCompare(String(b.title)));
    if (opts.who) r = r.filter(x => !x.who || x.who === opts.who);
    return r;
  }
  const critOf = m => (m && (m.crit || (m.route && m.route.crit))) || '';
  /* Machines a tool flagged (WATCH IT or worse) that nobody is on yet. Only a job that came from a finding (job.from), or was marked as being
   * about it (linkFinding), takes one off this list. x.job: another open job on that machine, which may or may not be about the same thing. */
  /* The one thing on a machine that needs someone: S.condition() as it is, plus what sits beside a good grade. early: the early bearing check found a
   * pattern (shared/bearing.js), or the tech tapped GOOD while the readings say FIX SOON or worse. The grade itself (n) never changes. */
  const fixedAt = m => (m.log || []).reduce((t, e) => (e && e.fixed && e.t > t ? e.t : t), 0);
  function lookAt(m) {
    const c = S.condition(m); if (c.n >= 3) return c;
    if (c.over) return Object.assign({}, c, { early: 'over', t: c.over.t, tool: 'route', text: 'Readings say ' + c.over.label + ', and it was marked ' + (c.over.status === 'NC' ? 'not checked' : 'GOOD') + ' on the PM route.' });
    const B = typeof window !== 'undefined' && window.AceBearing, f = B ? B.flags(m).filter(x => x.t > fixedAt(m)) : []; if (!f.length) return c;
    const say = B.machineSay(m)[0]; return Object.assign({}, c, { early: 'bearing', t: Math.max(...f.map(x => x.t)), tool: 'vib', text: (say ? say.spotName + ': ' + say.text : 'Early bearing check found a pattern.') });
  }
  const needsLook = c => !!c && (c.n >= 3 || !!c.early);
  const covers = w => w.status !== 'done' && w.kind !== 'pm' && !!w.from;
  function findings(siteId) {
    const site = siteOf(siteId), by = new Map(); (site.wos || []).forEach(w => { if (w.machineId && w.status !== 'done' && w.kind !== 'pm') { if (!by.has(w.machineId)) by.set(w.machineId, []); by.get(w.machineId).push(w); } });
    return S.attention(site.id).map(x => Object.assign(x, { cond: lookAt(x.machine) })).filter(x => needsLook(x.cond) && !(by.get(x.machine.id) || []).some(covers)).map(x => { x.job = (by.get(x.machine.id) || []).sort((a, b) => (b.down - a.down) || (a.prio - b.prio) || (b.created - a.created))[0] || null; return x; });
  }
  const fromCond = c => Object.assign({ tool: c.tool, t: c.t, level: c.n, text: c.text }, c.early ? { early: c.early } : {});
  function linkFinding(jobId) {
    const w = job(jobId), m = w && w.machineId && S.machine(w.machineId), c = m && lookAt(m); if (!c || w.status === 'done' || !needsLook(c)) return null;
    return updateJob(jobId, { from: fromCond(c), prio: c.n >= 5 ? 1 : w.prio });
  }
  // Down is a fact about the open jobs, not a reading. Takes a machine or its id.
  function downJob(m) { const { site, machine } = S.find(m && typeof m === 'object' ? m.id : m); return machine ? (site.wos || []).find(w => w.down && w.status !== 'done' && w.machineId === machine.id) || null : null; }
  const isDown = m => !!downJob(m);
  // The lamp to show: like S.condition(), but a machine that is down is never green.
  function lamp(m) { if (typeof m === 'string') m = S.machine(m); const w = m && downJob(m); return w ? { n: 5, key: 'down', label: 'DOWN', color: '#BF1E2E', t: w.created, tool: 'work', text: w.title, job: w.id } : S.condition(m); }
  function jobFromFinding(machineId, f) {
    const m = S.machine(machineId); if (!m) return null; const c = lookAt(m);
    return addJob(Object.assign({ machineId, title: 'Check ' + m.name, prio: c.n >= 5 ? 1 : 2, from: fromCond(c) }, f || {}));
  }

  // ---------- numbers ----------
  const inDays = (t, days) => t && Date.now() - t <= days * DAY;
  const sinceOf = p => [p.since || '', p.created ? ymd(p.created) : ''].sort()[1];     // rounds before this day can't have been missed: the PM wasn't there yet, or was paused
  const spec = w => { const p = w.every ? w : w.pmId ? pm(w.pmId) : null; return p && p.every ? { every: p.every, weekdays: !!p.weekdays } : null; };
  // The due dates from `due` up to and including `end` (at least the first one).
  function rounds(due, end, sp) {
    const out = [due]; if (!sp || !(diffDays(end, due) > 0)) return out; const step = sp.weekdays && sp.every.unit === 'day';
    for (let k = 1; k < 1500; k++) { const d = step ? nextDate(out[k - 1], sp) : addEvery(due, sp.every, k); if (diffDays(d, end) > 0) break; out.push(d); }
    return out;
  }
  /* One closed or skipped PM as [day it was settled, 'ok'|'late'|'missed'|'skipped'] lines. Each due date is settled once: the last one by the person who did
   * it, the ones before it when the next came due and nobody had been there. */
  function settled(x) {   // x: { due, day, spec, since, skip, excused }
    const l = rounds(x.due, x.day, x.spec), last = l[l.length - 1], out = [];
    for (let i = 0; i < l.length - 1; i++) if (!(x.since > l[i])) out.push([l[i + 1], 'missed']);
    if (x.skip) { if (!x.excused) out.push([x.day, 'skipped']); } else out.push([x.day, diffDays(x.day, last) > graceDays(x.spec && x.spec.every) ? 'late' : 'ok']);
    return out;
  }
  const isPmDone = w => w.kind === 'pm' && w.status === 'done' && !w.declined && !!w.done && isYmd(w.due);
  const wasLate = w => isYmd(w.due) && diffDays(ymd(w.done), w.due) > graceDays((spec(w) || {}).every);
  function skips(site) { const out = []; (site.machines || []).forEach(m => (m.log || []).forEach(e => { const d = e.data; if (d && d.skipped && d.pm && isYmd(d.due)) out.push({ t: e.t, due: d.due, day: ymd(e.t), skip: true, excused: !!d.excused, since: d.since, spec: spec({ every: d.every, weekdays: d.weekdays, pmId: d.pm }) }); })); return out; }
  /* PM on time, by due dates: every date a PM came due counts once, on the day it was settled. { due, ok, late, missed, skipped, pct }
   *   ok done inside its grace   late done past it, or still not done and past it   missed the next one came due first   skipped someone pushed it out
   * Any window: the `days` days up to endMs, seen as things stood then. The same sum for now, before and a trend. */
  function onTime(siteId, days, endMs) {
    const site = siteOf(siteId), end = endMs || Date.now(), last = ymd(end), r = { due: 0, ok: 0, late: 0, missed: 0, skipped: 0, pct: null }, first = addEvery(last, { n: 1, unit: 'day' }, -(days || 30));
    const add = l => l.forEach(([d, k]) => { if (d > first && d <= last) r[k]++; });
    const open = (due, sp, since) => { if (due > last || since > last) return; const l = rounds(due, last, sp); add(l.slice(0, -1).map((d, i) => [l[i + 1], 'missed', d]).filter(x => !(since > x[2]))); if (diffDays(last, l[l.length - 1]) > graceDays(sp && sp.every)) r.late++; };
    const fact = x => { if (x.t > end) { if (x.since0 !== '' && x.since0 > last) return; open(x.due, x.spec, x.since); } else if (x.day > first) add(settled(x)); };
    (site.wos || []).forEach(w => { if (isPmDone(w)) fact({ t: w.done, day: ymd(w.done), due: w.due, spec: spec(w), since: w.since, since0: bornOf(w) }); });
    skips(site).forEach(x => fact(Object.assign(x, { since0: '' })));
    (site.pms || []).forEach(p => { if (!p.paused && isYmd(p.next) && !(p.last > end)) open(p.next, p, sinceOf(p)); });
    oldDays(site, first, last, d => ['ok', 'late', 'missed'].forEach((k, i) => { r[k] += d[i] || 0; }));
    r.due = r.ok + r.late + r.missed + r.skipped; r.pct = r.due ? Math.round(100 * r.ok / r.due) : null; return r;
  }
  const bornOf = w => { const p = w.pmId && pm(w.pmId); return p && p.created ? ymd(p.created) : ''; };
  const compare = (siteId, days) => { days = days || 30; return { now: onTime(siteId, days), before: onTime(siteId, days, Date.now() - days * DAY) }; };
  // Day counts of jobs moved to the archive: f(day) for every day after `first` up to `last`.
  function oldDays(site, first, last, f) {
    const a = site.arch; if (!a) return; const lo = first.slice(0, 7), hi = addEvery(last.slice(0, 7) + '-01', { n: 1, unit: 'year' }).slice(0, 7);   // a round can be settled long before the month its job was closed in
    Object.keys(a).forEach(m => { if (m < lo || m > hi || !a[m].d) return; Object.keys(a[m].d).forEach(k => { const d = k.slice(0, 4) + '-' + k.slice(4, 6) + '-' + k.slice(6); if (d > first && d <= last) f(a[m].d[k]); }); });
  }
  // Same machine, two or more repairs inside the window. n counts repairs somebody took on; done and open split it; requests nobody took yet stay out.
  function repeats(siteId, days) {
    const by = {}; jobs(siteId).forEach(w => { if (w.kind === 'fix' && !w.declined && w.status !== 'new' && w.machineId && inDays(w.created, days || 90)) (by[w.machineId] = by[w.machineId] || []).push(w); });
    return Object.keys(by).filter(k => by[k].length > 1 && S.machine(k)).map(k => { const open = by[k].filter(w => w.status !== 'done').length; return { machine: S.machine(k), jobs: by[k], n: by[k].length, done: by[k].length - open, open }; }).sort((a, b) => b.n - a.n);
  }
  /* Share of the finished work that was planned: PMs, projects, and repairs that a check caught while the machine still ran.
   * { pct, by:'minutes'|'jobs', plan, other, n }  by minutes when at least 4 of 5 jobs have them, else by count. */
  function planned(siteId, days, endMs) {
    const site = siteOf(siteId), end = endMs || Date.now(), last = ymd(end), first = addEvery(last, { n: 1, unit: 'day' }, -(days || 30)), t = [0, 0, 0, 0, 0, 0];
    (site.wos || []).forEach(w => { if (w.status !== 'done' || w.declined || w.done > end) return; const d = ymd(w.done); if (d > first) tally(w, t); });
    oldDays(site, first, last, d => { for (let i = 0; i < 6; i++) t[i] += d[i + 6] || 0; });
    const n = t[0] + t[1], timed = t[4] + t[5], byMin = n > 0 && timed >= .8 * n && t[2] + t[3] > 0, a = byMin ? t[2] : t[0], b = byMin ? t[3] : t[1];
    return { pct: n ? Math.round(100 * a / (a + b)) : null, by: byMin ? 'minutes' : 'jobs', plan: a, other: b, n };
  }
  const wasPlanned = w => w.kind === 'pm' || w.kind === 'project' || (!!w.from && !w.down);
  function tally(w, t) { const i = wasPlanned(w) ? 0 : 1, min = Number(w.minutes) || 0; t[i]++; t[2 + i] += min; if (min) t[4 + i]++; }     // [planned jobs, other jobs, planned min, other min, planned with minutes, other with minutes]
  function stats(siteId, days) {
    days = days || 30; const all = jobs(siteId), open = all.filter(w => w.status !== 'done'), t = today(), first = addEvery(t, { n: 1, unit: 'day' }, -days), doneIn = all.filter(w => w.status === 'done' && !w.declined && ymd(w.done) > first);
    const pmDone = doneIn.filter(w => w.kind === 'pm').length, fixDone = doneIn.filter(w => w.kind !== 'pm').length, td = todo(siteId), pl = planned(siteId, days);
    const closed = doneIn.filter(w => w.kind === 'fix').map(w => (w.done - w.created) / DAY);
    return { onTime: onTime(siteId, days), overdue: td.filter(x => x.late > 0 && x.status !== 'wait').length, open: open.length, requests: open.filter(w => w.status === 'new').length, waiting: open.filter(w => w.status === 'wait').length,
      down: open.filter(w => w.down).length, dueToday: td.filter(x => x.due === t).length, pmDone, fixDone, planned: pl.pct, plannedBy: pl.by, declined: all.filter(w => w.declined && inDays(w.done, days)).length,
      caught: doneIn.filter(w => w.kind === 'fix' && w.from && !w.down).length, daysToFix: closed.length ? Math.round(10 * closed.reduce((a, b) => a + b, 0) / closed.length) / 10 : null, repeats: repeats(siteId).length, minutesPerWeek: load(siteId) };
  }
  const perWeek = p => 7 / everyDays(p.every) * (p.weekdays && p.every && p.every.unit === 'day' ? 5 / 7 : 1);     // a weekday check is 5 a week, not 7
  const load = siteId => Math.round((siteOf(siteId).pms || []).filter(p => !p.paused).reduce((a, p) => a + (Number(p.minutes) || 10) * perWeek(p), 0));   // PM minutes a week this schedule asks for
  // Jobs finished per week, oldest first: [{ start:'YYYY-MM-DD', pm, fix, late }]
  function weeks(siteId, n) {
    n = n || 8; const site = siteOf(siteId), d = toDate(today()); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); const out = [];
    for (let i = n - 1; i >= 0; i--) { const a = new Date(d); a.setDate(a.getDate() - 7 * i); const b = new Date(a); b.setDate(b.getDate() + 7); const r = { start: ymd(a), pm: 0, fix: 0, late: 0 };
      (site.wos || []).forEach(w => { if (w.status === 'done' && !w.declined && w.done >= +a && w.done < +b) { if (w.kind === 'pm') { r.pm++; if (wasLate(w)) r.late++; } else r.fix++; } });
      const z = new Date(a); z.setDate(z.getDate() - 1); oldDays(site, ymd(z), addEvery(r.start, { n: 1, unit: 'day' }, 6), x => { r.pm += x[3] || 0; r.fix += x[4] || 0; r.late += x[5] || 0; }); out.push(r); }
    return out;
  }
  // PMs that fall on each of the next n days (repeating ones shown each time): [{ date, items:[{pm, machine}] }]; anything late is on day 0.
  function calendar(siteId, n) {
    const site = siteOf(siteId), t = today(), days = []; for (let i = 0; i < (n || 28); i++) days.push({ date: addEvery(t, { n: 1, unit: 'day' }, i), items: [] });
    (site.pms || []).forEach(p => { if (p.paused || !isYmd(p.next)) return; const machine = site.machines.find(m => m.id === p.machineId); if (!machine) return; let d = p.next, k = 0; if (diffDays(d, t) < 0) d = t; const from = d, step = p.weekdays && p.every.unit === 'day';
      while (k++ < 400) { const i = diffDays(d, t); if (i >= days.length) break; if (days[i]) days[i].items.push({ pm: p, machine }); d = step ? nextDate(d, p) : addEvery(from, p.every, k); } });
    return days;
  }
  /* Where the plant is exposed, worst first. Plain reasons, no hidden score shown to people.
   * [{ machine, score, cond, reasons:[text] }] */
  function risk(siteId) {
    const site = siteOf(siteId), rep = new Map(repeats(site.id).filter(r => r.done > 1).map(r => [r.machine.id, r.done])), t = today();
    return site.machines.map(m => {
      const c = S.condition(m), crit = critOf(m), reasons = []; let n = 0;
      const op = (site.wos || []).filter(w => w.machineId === m.id && w.status !== 'done'), ps = (site.pms || []).filter(p => p.machineId === m.id && !p.paused);
      if (op.some(w => w.down)) { n += 60; reasons.push('Down now'); }
      const now = op.filter(w => w.prio === 1 && !w.down).sort((a, b) => a.created - b.created)[0]; if (now) { n += 50; reasons.push(now.status === 'new' ? 'Reported urgent' : 'Urgent job open'); }
      if (c.n >= 3) { n += { 3: 18, 4: 34, 5: 46 }[c.n]; reasons.push(c.label); } else { const e = lookAt(m).early; if (e) { n += e === 'over' ? 30 : 14; reasons.push(e === 'over' ? 'Readings say worse than it was marked' : 'Early bearing check'); } }
      const late = ps.filter(p => isYmd(p.next) && diffDays(t, p.next) > graceDays(p.every)); if (late.length) { n += 8 + 4 * Math.min(3, late.length); reasons.push(late.length + (late.length === 1 ? ' PM overdue' : ' PMs overdue')); }
      if (rep.get(m.id)) { n += 12 + 4 * rep.get(m.id); reasons.push(rep.get(m.id) + ' repairs in 90 days'); }
      if (n && crit === 'A') { n *= 1.5; reasons.push('Critical machine'); }
      if (n && ((m.route && m.route.spare === 'no') || m.spare === 'no')) { n *= 1.2; reasons.push('No spare'); }
      if (!ps.length && crit === 'A') { n += 10; reasons.push('No PM set up'); }
      return { machine: m, score: Math.round(n), cond: c, reasons, urgent: now || null, down: op.some(w => w.down) };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  }

  // ---------- old jobs ----------
  /* Jobs finished more than KEEP days ago move out of the working copy into monthly bundles on this device (IndexedDB), with their "nothing found" lines.
   * What stays: the line of every repair and every finding, and counts per day in site.arch[month] = { n, d:{ 'YYYYMMDD':[...] } }, so on-time, the weekly
   * chart and planned share read the same before and after. A day: [ok, late, missed, PMs, repairs, PMs late, then tally()'s six]. */
  const KEEP = 120;
  S.tally = list => {
    const d = {}, at = day => { const k = day.replace(/-/g, ''); return d[k] || (d[k] = new Array(12).fill(0)); };
    list.forEach(w => { if (w.declined || !w.done) return; if (isPmDone(w)) settled({ due: w.due, day: ymd(w.done), spec: spec(w), since: w.since }).forEach(([day, k]) => { at(day)[{ ok: 0, late: 1, missed: 2 }[k]]++; });
      const x = at(ymd(w.done)), t = [0, 0, 0, 0, 0, 0]; if (w.kind === 'pm') { x[3]++; if (wasLate(w)) x[5]++; } else x[4]++; tally(w, t); t.forEach((v, i) => { x[6 + i] += v; }); });
    Object.keys(d).forEach(k => { while (d[k].length && !d[k][d[k].length - 1]) d[k].pop(); }); return { n: list.length, d };
  };
  const plainLine = e => S.clearLine(e) || (e.tool === 'work' && e.data && e.data.event === 'opened');
  // Move old finished jobs out. Each month is written and read back before anything is taken off the working copy, so a stop halfway loses nothing.
  function tidyUp(keepDays) {
    const A = S.arch; if (!A || !A.ok()) return Promise.resolve(0); const before = Date.now() - (keepDays == null ? KEEP : keepDays) * DAY;
    if (!S.sites().some(s => (s.wos || []).some(w => w.status === 'done' && w.done < before) || stale(s))) return Promise.resolve(0);
    return A.inLine(async () => {
      let n = 0;
      for (const { id } of S.sites().slice()) {
        let site = S.site(id); if (!site) continue; const months = {};
        (site.wos || []).forEach(w => { if (w.status === 'done' && w.done < before) (months[A.month(w.done)] = months[A.month(w.done)] || []).push(w); });
        for (const month of Object.keys(months)) {
          const keep = latestLines(site), took = new Map(), list = months[month].map(w => {
            const m = w.machineId && site.machines.find(x => x.id === w.machineId), lines = m ? m.log.filter(e => e.data && e.data.wo === w.id && plainLine(e) && !keep.has(e)) : [], o = JSON.parse(JSON.stringify(w)); if (lines.length) o.lines = JSON.parse(JSON.stringify(lines));
            if (o.kind === 'pm' && !o.every) { const p = spec(w); if (p) { o.every = Object.assign({}, p.every); if (p.weekdays) o.weekdays = true; } } took.set(w.id, { updated: w.updated, lines: new Set(lines) }); return o; });
          let all; try { all = await A.add(id, month, list); } catch (e) { continue; }
          const safe = new Map(all.map(w => [w.id, w])); site = S.site(id); if (!site) break; const gone = new Set();
          site.wos = (site.wos || []).filter(w => { const t = took.get(w.id), b = safe.get(w.id); if (!t || !b || w.status !== 'done' || w.updated !== t.updated || b.updated !== w.updated) return true; gone.add(w.id); n++; return false; });
          if (gone.size) site.machines.forEach(m => { if (m.log.some(e => e.data && gone.has(e.data.wo))) m.log = m.log.filter(e => !(e.data && gone.has(e.data.wo) && took.get(e.data.wo).lines.has(e))); });
          learn(id, all); A.count(site, month, all.filter(w => gone.has(w.id) || !(site.wos || []).some(x => x.id === w.id)));
        }
        if (site && stale(site)) for (const month of Object.keys(site.arch)) if (site.arch[month].stale) { const all = await A.read(id, month); if (S.site(id)) A.count(S.site(id), month, all); n++; }
      }
      if (n) S.save(); return n;
    });
  }
  // What has been read from the archive, per site: id -> job (with its lines). A copy that is also in the working list, or deleted since, doesn't count.
  const RECENT = 400, known = new Map();
  function oldIn(site) { const k = site && known.get(site.id); if (!k || !k.size || !(S.arch && S.arch.ok())) return []; const here = new Set((site.wos || []).map(w => w.id)), g = site.gone || {}; return [...k.values()].filter(w => !here.has(w.id) && !(g[w.id] >= (w.updated || 0))); }
  function oldOne(id) { for (const site of S.sites()) { const k = known.get(site.id), w = k && k.get(id); if (w && S.arch.ok() && !((site.gone || {})[id] >= (w.updated || 0))) return { job: bare(w), site, raw: w }; } return null; }
  const learn = (siteId, l) => { if (!known.has(siteId)) known.set(siteId, new Map()); const k = known.get(siteId), from = Date.now() - RECENT * DAY; l.forEach(w => { if (w.done > from) k.set(w.id, w); }); };
  // Read the archived jobs of the last 13 months into memory (a Promise with how many). Fires 'ace:history' when there were any, so a page can draw again.
  async function loadOld() {
    const A = S.arch; let n = 0; if (!A || !A.ok()) return 0; await S.settled();
    for (const s of S.sites().slice()) for (const month of Object.keys(s.arch || {})) if (month >= A.month(Date.now() - RECENT * DAY)) { try { const l = await A.read(s.id, month); learn(s.id, l); n += l.length; } catch (e) {} }
    if (n) fire('history', { n }); return n;
  }
  // The record itself, ready to be changed. An archived job comes back among the others first.
  function own(id) {
    const w = where('wos', id).rec; if (w) return w; const o = oldOne(id); if (!o) return null; const { site, raw } = o, back = o.job, m = back.machineId && S.machine(back.machineId), month = S.arch.month(back.done);
    list(site, 'wos').push(back); if (m && raw.lines) m.log = m.log.concat(raw.lines).sort((a, b) => a.t - b.t); known.get(site.id).delete(id);
    const a = site.arch && site.arch[month]; if (a) { const rest = oldIn(site).filter(x => S.arch.month(x.done) === month); if (rest.length === a.n - 1) S.arch.count(site, month, rest); }
    S.arch.inLine(async () => { if (S.saveError) return; await S.arch.take(site.id, month, id); const s = S.site(site.id); if (s) { S.arch.count(s, month, (await S.arch.read(s.id, month)).filter(x => !(s.wos || []).some(y => y.id === x.id))); S.save(); } }).catch(() => {});
    return back;
  }
  const stale = s => Object.keys(s.arch || {}).some(k => s.arch[k].stale);
  function latestLines(site) { const keep = new Set(); site.machines.forEach(m => { const by = new Map(); m.log.forEach(e => { if (e.level) { const k = S.lineOf(e), o = by.get(k); if (!o || e.t >= o.t) by.set(k, e); } }); by.forEach(e => keep.add(e)); }); return keep; }
  const bare = w => { const o = Object.assign({}, w); delete o.lines; return o; };
  async function oldList(siteId, o) {
    const site = siteOf(siteId), A = S.arch, out = []; if (!A || !A.ok()) return out; await S.settled();
    for (const month of Object.keys(site.arch || {}).sort().reverse()) { if (o && ((o.from && month < A.month(o.from)) || (o.to && month > A.month(o.to)))) continue; let l = []; try { l = await A.read(site.id, month); } catch (e) {}
      const here = new Set((site.wos || []).map(w => w.id)); l.forEach(w => { if (!here.has(w.id) && !(o && ((o.machineId && w.machineId !== o.machineId) || (o.from && w.done < o.from) || (o.to && w.done > o.to)))) out.push(w); }); }
    return out.sort((a, b) => b.done - a.done);
  }
  // Finished jobs that are in the archive, newest first (a Promise). o: { machineId, from:ms, to:ms }. Each has the full shape of a job; it is a copy, not the record.
  const archive = (siteId, o) => oldList(siteId, o).then(l => l.map(bare));
  const archivedCount = siteId => Object.values(siteOf(siteId).arch || {}).reduce((a, x) => a + (x.n || 0), 0);
  // Like history(), with the lines that moved to the archive (a Promise).
  async function historyAll(machineId) { const { site } = S.find(machineId); if (!site) return []; const l = await oldList(site.id, { machineId }); const m = S.machine(machineId); return (m.log || []).concat(l.flatMap(w => w.lines || [])).map(line).sort((a, b) => b.t - a.t); }
  // One job wherever it is: { job, archived } (a Promise). Null when it is nowhere.
  async function findJob(id) { const w = where('wos', id).rec; if (w) return { job: w, archived: false }; for (const s of S.sites()) { const o = (await oldList(s.id)).find(x => x.id === id); if (o) return { job: bare(o), archived: true, site: s }; } return null; }
  // Take a job out of the archive and back among the others (a Promise with the job). Changing a job from the last 13 months does this by itself.
  async function bringBack(id) { const f = await findJob(id); if (!f) return null; if (!f.archived) return f.job; const l = await S.arch.read(f.site.id, S.arch.month(f.job.done)); known.set(f.site.id, known.get(f.site.id) || new Map()); l.filter(w => w.id === id).forEach(w => known.get(f.site.id).set(id, w)); const w = own(id); S.save(); await S.settled(); return w; }
  // The store calls this when space runs out, and after a backup was added.
  let making = false, lastTry = 0;
  S.makeRoom = soft => { if (making || (!soft && Date.now() - lastTry < 60000)) return; if (!soft) lastTry = Date.now(); making = true; tidyUp(soft ? KEEP : 14).then(() => { making = false; }, () => { making = false; }); };
  if (typeof window !== 'undefined' && window.document) setTimeout(() => { try { if (S.sites().some(s => s.arch)) loadOld().catch(() => {}); } catch (e) {} }, 0);
  if (typeof window !== 'undefined' && window.document) setTimeout(() => { try { tidyUp().catch(() => {}); } catch (e) {} }, 4000);

  // ---------- history: one timeline per machine, newest first ----------
  function history(machineId) {
    const m = S.machine(machineId); if (!m) return [];
    const { site } = S.find(machineId); return (m.log || []).concat(oldIn(site).filter(w => w.machineId === machineId).flatMap(w => w.lines || [])).map(line).sort((a, b) => b.t - a.t);
  }
  const line = e => ({ t: e.t, tool: e.tool, level: e.level || null, text: e.text || '', fixed: !!e.fixed, by: (e.data && e.data.by) || '', wo: (e.data && e.data.wo) || null, event: (e.data && e.data.event) || '', data: e.data || {} });

  // ---------- parts ----------
  const parts = siteId => list(siteOf(siteId), 'parts');
  const part = id => where('parts', id).rec;
  const partsFor = machineId => { const { site } = S.find(machineId); return site ? (site.parts || []).filter(p => (p.machineIds || []).includes(machineId)) : []; };
  const cnt = v => v === '' || v == null || !isFinite(Number(v)) ? null : Math.max(0, Number(v));
  function addPart(f) { const site = siteOf(f.siteId), p = touch({ id: f.id || uid(), name: String(f.name || 'Part').slice(0, 120), no: f.no || '', maker: f.maker || '', bin: f.bin || '', qty: cnt(f.qty), min: cnt(f.min), machineIds: f.machineIds || [], note: f.note || '', created: Date.now() }); list(site, 'parts').push(p); S.save(); return p; }
  function updatePart(id, patch) { const p = part(id); if (!p) return null; patch = Object.assign({}, patch); ['qty', 'min'].forEach(k => { if (k in patch) patch[k] = cnt(patch[k]); }); Object.assign(p, patch); touch(p); S.save(); return p; }
  const removePart = id => drop('parts', id);
  const lowParts = siteId => parts(siteId).filter(p => p.qty != null && p.min != null && p.qty <= p.min);

  // ---------- areas ----------
  const areaOf = m => String((m && (m.area || m.location)) || '').trim();
  function areas(siteId) { const by = new Map(); siteOf(siteId).machines.forEach(m => { const a = areaOf(m) || ''; if (!by.has(a)) by.set(a, []); by.get(a).push(m); }); return [...by.entries()].map(([name, machines]) => ({ name, machines })).sort((a, b) => (!a.name) - (!b.name) || a.name.localeCompare(b.name, undefined, { numeric: true })); }
  const childrenOf = id => { const { site } = S.find(id); return site ? site.machines.filter(m => m.parentId === id) : []; };

  return { DAY, PRIO, STATUS, ymd, today, isYmd, toDate, diffDays, addEvery, everyDays, everyLabel, graceDays, dueLabel, me, people, addPerson, mkStep,
    pms, pm, pmsFor, addPm, updatePm, removePm, startPm, skipPm, openJobForPm, jobs, job, siteOfJob, jobsFor, addJob, updateJob, removeJob, addNote, setStep, touchLater, flush, declineJob, readingLevel, stepAnswered, badSteps, waitJob, closeJob, reopenJob,
    todo, findings, lookAt, needsLook, linkFinding, jobFromFinding, isDown, downJob, lamp, critOf, onTime, compare, planned, settled, repeats, stats, load, weeks, calendar, risk, history, historyAll, archive, archivedCount, findJob, bringBack, loadOld, tidyUp, parts, part, partsFor, addPart, updatePart, removePart, lowParts, areaOf, areas, childrenOf };
});
