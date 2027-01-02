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
  const TOOL_NAMES = { vib: 'Vibration check', route: 'PM route', cost: 'Running cost', map: 'Site map', hub: 'Machines' };
  const listeners = [];
  let D = null, warned = false;

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const blank = () => ({ v: 1, sites: [], current: { site: null }, settings: { mail: 'j.naisbitt@aceelectricmotor.com', who: '', company: '', phone: '' } });

  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  // Deep copy that drops keys able to change prototypes (__proto__, constructor, prototype).
  function clean(x, depth) {
    if (depth > 40) return null;
    if (Array.isArray(x)) return x.map(v => clean(v, depth + 1));
    if (isObj(x)) { const o = {}; for (const k of Object.keys(x)) { if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue; o[k] = clean(x[k], depth + 1); } return o; }
    return typeof x === 'number' && !Number.isFinite(x) ? null : x;
  }
  function read(k) { try { return LS ? JSON.parse(LS.getItem(k)) : null; } catch (e) { return null; } }

  function normalize(d) {
    d = Object.assign(blank(), d || {});
    d.settings = Object.assign(blank().settings, d.settings || {});
    d.current = d.current || { site: null };
    if (!d.current || typeof d.current !== 'object') d.current = { site: null };
    if (!Array.isArray(d.sites)) d.sites = [];
    d.sites = d.sites.filter(isObj);
    d.sites.forEach(s => {
      if (!s.id || typeof s.id !== 'string') s.id = uid();
      if (!Array.isArray(s.machines)) s.machines = [];
      s.machines = s.machines.filter(isObj);
      s.machines.forEach(m => { if (!m.id || typeof m.id !== 'string') m.id = uid(); if (!Array.isArray(m.log)) m.log = []; m.log = m.log.filter(isObj); if (!m.type) m.type = 'motor'; });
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
    D = read(KEY);
    const fresh = !D, was = !!(D && D.migratedVib);
    D = normalize(migrateVib(normalize(D)));
    if (fresh || (D.migratedVib && !was)) save();
    return D;
  }
  function get() { return D || load(); }
  function save() {
    if (!D) return;
    D.savedAt = Date.now();
    try { LS && LS.setItem(KEY, JSON.stringify(D)); api.saveError = null; }
    catch (e) {
      api.saveError = e;
      if (G && G.console) console.warn('Ace store: could not save', e);
      if (!warned && G && G.AceUI && G.AceUI.toast) { warned = true; G.AceUI.toast('This phone is out of space for Ace data. Save a backup in Settings, then delete old routes or photos.', 8000); }
      try { if (G && G.dispatchEvent && G.CustomEvent) G.dispatchEvent(new G.CustomEvent('ace:save-failed', { detail: e })); } catch (er) {}
    }
    listeners.forEach(f => { try { f(D, 'local'); } catch (e) {} });
  }
  function on(fn) { listeners.push(fn); }
  if (G && G.addEventListener) G.addEventListener('storage', e => { if (e.key === KEY) { D = normalize(read(KEY)); listeners.forEach(f => { try { f(D, 'remote'); } catch (er) {} }); } });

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
    if (empty) d.sites = [];
    d.sites.push(s); d.current.site = s.id; if (!s.demo) { delete d.current.showing; delete d.current.back; } save(); return s;
  }
  function updateSite(id, patch) { const s = site(id); if (s) { Object.assign(s, patch); save(); } return s; }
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
    const d = get(); d.sites = d.sites.filter(s => s.id !== id);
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
  function removeMachine(id) { for (const s of get().sites) { const i = s.machines.findIndex(x => x.id === id); if (i >= 0) { s.machines.splice(i, 1); save(); return true; } } return false; }
  function moveMachine(id, toSiteId) {
    const { machine: m, site: from } = find(id), to = site(toSiteId);
    if (!m || !to || from === to) return m; from.machines.splice(from.machines.indexOf(m), 1); to.machines.push(m); save(); return m;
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
    Object.values(latest).forEach(e => { if (!(e.level > 0)) return; if (!worst || e.level > worst.level || (e.level === worst.level && e.t > worst.t)) worst = e; });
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
    if (e.tool === 'work') return d.event === 'done';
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

  // ---- backup ----
  function exportJSON() { return { schema: 'ace-reliability/1', exported: new Date().toISOString(), data: get() }; }
  function importJSON(obj, mode) {
    const raw = obj && obj.schema === 'ace-reliability/1' ? obj.data : obj;
    if (!isObj(raw) || !Array.isArray(raw.sites)) throw new Error('This file is not an Ace Reliability backup.');
    const inc = clean(raw, 0);
    inc.sites = inc.sites.filter(isObj).slice(0, 500);
    inc.sites.forEach(s => { s.machines = (Array.isArray(s.machines) ? s.machines : []).filter(isObj).slice(0, 5000);
      s.machines.forEach(m => { m.log = (Array.isArray(m.log) ? m.log : []).filter(e => isObj(e) && Number.isFinite(e.t)).slice(-300);
        m.log.forEach(e => { if (!(Number.isInteger(e.level) && e.level >= 1 && e.level <= 5)) delete e.level; }); }); });
    if (mode === 'replace') { const nd = normalize(inc); D = nd; save(); return D; }
    const d = clean(get(), 0);   // work on a copy; swap in only when the merge succeeded
    inc.sites.forEach(is => {
      let s = d.sites.find(x => x.id === is.id);
      if (!s) { const empty = d.sites.length === 1 && d.sites[0].id === 'main' && !d.sites[0].machines.length && !d.sites[0].name; if (empty) d.sites = []; d.sites.push(is); return; }
      Object.keys(is).forEach(k => { if (k !== 'machines' && s[k] == null) s[k] = is[k]; });   // keep map, routes, etc. the phone doesn't have
      if (Array.isArray(is.routes)) { s.routes = Array.isArray(s.routes) ? s.routes : []; is.routes.forEach(r => { if (isObj(r) && !s.routes.find(x => x.id === r.id)) s.routes.push(r); }); }
      is.machines.forEach(im => {
        const m = s.machines.find(x => x.id === im.id);
        if (!m) { s.machines.push(im); return; }
        Object.keys(im).forEach(k => { if (k !== 'log' && m[k] == null) m[k] = im[k]; });
        if (isObj(im.map)) m.map = mergePin(m.map, im.map).map;   // pins: a pin this phone lacks comes in, a later one moves it
        if (!Array.isArray(m.log)) m.log = [];
        const seen = new Set(m.log.map(e => e.t + '|' + e.tool));
        im.log.forEach(e => { if (!seen.has(e.t + '|' + e.tool)) m.log.push(e); });
        m.log.sort((a, b) => a.t - b.t);
      });
    });
    if (isObj(inc.settings)) Object.keys(inc.settings).forEach(k => { if (k !== 'mail' && d.settings[k] == null) d.settings[k] = inc.settings[k]; });
    const nd = normalize(d); D = nd; save(); return D;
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
    if (s < 90) return 'just now'; if (s < 5400) return Math.round(s / 60) + ' min ago'; if (s < 129600) return Math.round(s / 3600) + ' h ago';
    const dd = Math.round(s / 86400); return dd < 45 ? dd + ' days ago' : new Date(t).toLocaleDateString();
  }

  // ---- what made a reading (Build 3.1.1): the app version, the browser and the input's own settings as the browser reported them ----
  const APP_VERSION = 'Build 3.4.1, Jan 1, 2027';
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

  const api = { KEY, LEVELS, TOOL_NAMES, ROUTE_TO_LEVEL, uid, load, get, save, on,
    sites, site, currentSite, setCurrentSite, addSite, updateSite, removeSite, siteLabel, sampleNote, startShowing, showing, shownSites, backSite, endShowing, routeState,
    find, machine, allMachines, addMachine, updateMachine, removeMachine, moveMachine,
    log, condition, lastChecked, deadSensor, levelOf, NO_SIGNAL_SAY, noSignal, spotHistory, spotLast, scaleUnsure, SCALE_SAY, appMode, setAppMode, MODE_KEY, lastComparable, attention, settings, setSettings, exportJSON, importJSON, mergePin, blobs, esc, ago, APP_VERSION, envInfo, wavAll, saveError: null };
  return api;
});
