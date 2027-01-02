/* FIXTURE: app/shared/store.js exactly as it was live before the main app (Dec 2026). tests/migration.test.js saves data with it and rolls back to it. Do not edit. */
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
  function setCurrentSite(id) { if (site(id)) { get().current.site = id; save(); } return currentSite(); }
  function addSite(f) {
    const d = get();
    const s = Object.assign({ id: uid(), name: 'New site', machines: [] }, f || {});
    if (!Array.isArray(s.machines)) s.machines = [];
    const empty = d.sites.length === 1 && d.sites[0].id === 'main' && !d.sites[0].machines.length && !d.sites[0].name;
    if (empty) d.sites = [];
    d.sites.push(s); d.current.site = s.id; save(); return s;
  }
  function updateSite(id, patch) { const s = site(id); if (s) { Object.assign(s, patch); save(); } return s; }
  function removeSite(id) {
    const d = get(); d.sites = d.sites.filter(s => s.id !== id);
    if (!d.sites.length) d.sites.push({ id: 'main', name: '', machines: [] });
    if (d.current.site === id) d.current.site = d.sites[0].id; save();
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
  function updateMachine(id, patch) { const m = machine(id); if (m) { Object.assign(m, patch); save(); } return m; }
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
    if (e.level == null && e.status && ROUTE_TO_LEVEL[e.status]) e.level = ROUTE_TO_LEVEL[e.status];
    m.log.push(e); if (m.log.length > 300) m.log.splice(0, m.log.length - 300);
    if (!opts || opts.save !== false) save();
    return e;
  }
  // Worst of each tool's latest leveled reading. Readings older than maxAgeDays (default 365) are ignored.
  function condition(m, maxAgeDays) {
    // A log entry with fixed:true ("Mark as fixed") resets the condition: readings before it no longer count.
    let fixedAt = 0; (m && m.log || []).forEach(e => { if (e && e.fixed && e.t > fixedAt) fixedAt = e.t; });
    const cutoff = Math.max(Date.now() - (maxAgeDays || 365) * 864e5, fixedAt), latest = {};
    (m && m.log || []).forEach(e => { if (e.level && e.t >= cutoff && (!latest[e.tool] || e.t >= latest[e.tool].t)) latest[e.tool] = e; });
    let worst = null;
    Object.values(latest).forEach(e => { if (!worst || e.level > worst.level || (e.level === worst.level && e.t > worst.t)) worst = e; });
    if (!worst) return { n: 0, key: 'none', label: 'NOT CHECKED', color: '#808080', t: null, tool: null, text: '' };
    return Object.assign({}, LEVELS[worst.level], { t: worst.t, tool: worst.tool, text: worst.text || '' });
  }
  const lastChecked = m => (m && m.log && m.log.length) ? Math.max.apply(null, m.log.map(e => e.t || 0)) : null;
  // Machines that need someone, worst first.
  function attention(siteId) {
    const list = (siteId ? (site(siteId) || { machines: [] }).machines.map(m => ({ machine: m, site: site(siteId) })) : allMachines())
      .map(x => Object.assign(x, { cond: condition(x.machine) }));
    return list.sort((a, b) => b.cond.n - a.cond.n || (b.cond.t || 0) - (a.cond.t || 0));
  }

  // ---- settings ----
  const settings = () => get().settings;
  function setSettings(patch) { Object.assign(get().settings, patch); save(); return get().settings; }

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
    const IDB = G && G.indexedDB; let dbp = null;
    function db() {
      if (!IDB) return Promise.reject(new Error('No IndexedDB'));
      return dbp || (dbp = new Promise((res, rej) => { const r = IDB.open('ace-reliability-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); }; r.onerror = () => rej(r.error); }));
    }
    const tx = (mode, fn) => db().then(d => new Promise((res, rej) => { const t = d.transaction('files', mode), st = t.objectStore('files'), r = fn(st); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }));
    return { put: (k, v) => tx('readwrite', st => st.put(v, k)), get: k => tx('readonly', st => st.get(k)), del: k => tx('readwrite', st => st.delete(k)) };
  })();

  // ---- small helpers shared by pages ----
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function ago(t) {
    if (!t) return 'never'; const s = (Date.now() - t) / 1000;
    if (s < 90) return 'just now'; if (s < 5400) return Math.round(s / 60) + ' min ago'; if (s < 129600) return Math.round(s / 3600) + ' h ago';
    const dd = Math.round(s / 86400); return dd < 45 ? dd + ' days ago' : new Date(t).toLocaleDateString();
  }

  const api = { KEY, LEVELS, TOOL_NAMES, ROUTE_TO_LEVEL, uid, load, get, save, on,
    sites, site, currentSite, setCurrentSite, addSite, updateSite, removeSite, siteLabel,
    find, machine, allMachines, addMachine, updateMachine, removeMachine, moveMachine,
    log, condition, lastChecked, attention, settings, setSettings, exportJSON, importJSON, blobs, esc, ago, saveError: null };
  return api;
});
