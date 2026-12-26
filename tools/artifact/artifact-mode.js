/* Ace Reliability: artifact mode. Loaded first on every page of the claude.ai artifact build only (tools/build-artifact.mjs);
 * the normal site never loads it. It makes the app work inside the artifact viewer's sandboxed frame:
 *  - window.ACE_ARTIFACT = true (pages may read it).
 *  - Storage: if localStorage or IndexedDB throws (a sandbox without same-origin), an in-memory stand-in takes its place,
 *    silently. Its contents ride along in window.name, so they survive moving between the app's pages in the same frame.
 *  - No service worker.
 *  - Sample plant: the first time the store loads, the made-up Valley Foods plant (app/demo/demo.js) is added and opened.
 *  - Microphone: when getUserMedia is refused or missing, a small card says "The mic isn't available here" and offers
 *    "Play a sample reading": the vibration check's own sample (#sampleBtn), or, on the route, a made-up sensor signal fed
 *    through the normal recording path. On the sample plant either one is that machine's own reading (shared/sample-signal.js),
 *    so it grades the way the machine's history does. After the first yes, START plays the sample straight away.
 *  - Downloads go through the viewer's downloads capability when it is there, else a normal download, else a short note.
 *  - Print: when the viewer ignores window.print, a soft note.
 *  - Links: folder links (route/) open route/index.html; links outside the app get a short note.
 *  - A small SAMPLE tag in the header.
 *  - Where storage is only in memory (the viewer blocks it), a slim always-visible line under the header: "Preview: nothing is kept
 *    after you close or reload." (window.name keeps data across a reload of the frame itself, not a reload of the whole page.)
 */
(function () {
  'use strict';
  if (window.ACE_ARTIFACT_LOADED) return;
  window.ACE_ARTIFACT_LOADED = true;
  window.ACE_ARTIFACT = true;
  const me = document.currentScript;
  const ROOT = new URL('../', me && me.src ? me.src : location.href).href;   // this file is shared/artifact-mode.js
  const framed = (() => { try { return window.top !== window.self; } catch (e) { return true; } })();
  const A = window.AceArtifact = { root: ROOT, framed, storage: 'real', idb: 'real', mic: 'untried' };

  // ---------- small UI: a toast that works before and after the app shell ----------
  function note(msg, ms) {
    try { if (window.AceUI && AceUI.toast) return AceUI.toast(msg, ms); } catch (e) { /* fall through */ }
    const t = document.createElement('div');
    t.textContent = msg; t.setAttribute('role', 'status');
    t.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(84px + env(safe-area-inset-bottom));z-index:300;max-width:min(92vw,520px);' +
      'padding:12px 16px;border-radius:12px;background:#17181A;color:#fff;font:600 .95rem/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35)';
    (document.body || document.documentElement).append(t);
    setTimeout(() => t.remove(), ms || 4500);
    return t;
  }
  A.note = note;

  // ---------- window.name carries the stand-in storage between pages of this frame ----------
  const TAG = '\u0001ACE-ART1\u0001', SEP = '\u0001ACE-IDB\u0001';
  let base = '', lsJson = '{}', idbJson = '{}';
  (function readName() {
    let n = ''; try { n = String(window.name || ''); } catch (e) { n = ''; }
    const i = n.indexOf(TAG);
    if (i < 0) { base = n; return; }
    base = n.slice(0, i);
    const rest = n.slice(i + TAG.length), j = rest.indexOf(SEP);
    lsJson = j < 0 ? rest : rest.slice(0, j); idbJson = j < 0 ? '{}' : rest.slice(j + SEP.length);
  })();
  let nameUsed = false;
  function flushName() { nameUsed = true; try { window.name = base + TAG + lsJson + SEP + idbJson; } catch (e) { /* too big or refused: this page keeps it in memory */ } }

  // ---------- localStorage ----------
  function storageWorks(k) { try { const s = window[k]; if (!s) return false; const t = '__ace_t'; s.setItem(t, t); s.removeItem(t); return true; } catch (e) { return false; } }
  function memStorage(seed, onChange) {
    const d = Object.create(null); Object.keys(seed || {}).forEach(k => { d[k] = String(seed[k]); });
    const api = {
      getItem: k => (Object.prototype.hasOwnProperty.call(d, String(k)) ? d[String(k)] : null),
      setItem: (k, v) => { d[String(k)] = String(v); onChange(d); },
      removeItem: k => { delete d[String(k)]; onChange(d); },
      clear: () => { Object.keys(d).forEach(k => delete d[k]); onChange(d); },
      key: i => Object.keys(d)[i] == null ? null : Object.keys(d)[i]
    };
    Object.defineProperty(api, 'length', { get: () => Object.keys(d).length });
    return api;
  }
  if (!storageWorks('localStorage')) {
    let seed = {}; try { seed = JSON.parse(lsJson) || {}; } catch (e) { seed = {}; }
    const ls = memStorage(seed, d => { try { lsJson = JSON.stringify(d); } catch (e) {} flushName(); });
    try { Object.defineProperty(window, 'localStorage', { value: ls, configurable: true, enumerable: true }); A.storage = 'memory'; } catch (e) { A.storage = 'none'; }
  }
  if (!storageWorks('sessionStorage')) {
    try { Object.defineProperty(window, 'sessionStorage', { value: memStorage({}, () => {}), configurable: true, enumerable: true }); } catch (e) {}
  }

  // ---------- IndexedDB: the real one where it opens, else an in-memory one with the same calls the app uses ----------
  const realIDB = (() => { try { return window.indexedDB || null; } catch (e) { return null; } })();
  const memDBs = Object.create(null);   // name -> { version, stores: { name: Map } }
  const later = f => setTimeout(f, 0);
  // values are encoded for window.name: Blob, ArrayBuffer and typed arrays as base64
  const b64of = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const u8of = b => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  async function enc(v, depth) {
    if (depth > 30) return null;
    if (v == null || typeof v !== 'object') return v;
    if (typeof Blob !== 'undefined' && v instanceof Blob) return { $b: b64of(new Uint8Array(await v.arrayBuffer())), t: v.type || '' };
    if (v instanceof ArrayBuffer) return { $a: b64of(new Uint8Array(v)) };
    if (ArrayBuffer.isView(v)) return { $v: v.constructor.name, d: b64of(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
    if (v instanceof Date) return { $d: v.getTime() };
    if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await enc(x, depth + 1)); return o; }
    const o = {}; for (const k of Object.keys(v)) o[k] = await enc(v[k], depth + 1); return { $o: o };
  }
  function dec(v) {
    if (v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(dec);
    if ('$b' in v) return new Blob([u8of(v.$b)], { type: v.t || '' });
    if ('$a' in v) return u8of(v.$a).buffer;
    if ('$v' in v) { const u = u8of(v.d), C = window[v.$v]; return C && C.BYTES_PER_ELEMENT ? new C(u.buffer) : u; }
    if ('$d' in v) return new Date(v.$d);
    if ('$o' in v) { const o = {}; Object.keys(v.$o).forEach(k => { o[k] = dec(v.$o[k]); }); return o; }
    return v;
  }
  const NAME_CAP = 12e6;   // characters of stored files carried between pages; past this, new files stay on their page only
  let saved = {}; try { saved = JSON.parse(idbJson) || {}; } catch (e) { saved = {}; }
  Object.keys(saved).forEach(db => {
    const s = saved[db]; if (!s || typeof s !== 'object') return;
    const d = memDBs[db] = { version: s.v || 1, stores: Object.create(null) };
    Object.keys(s.s || {}).forEach(st => { const m = d.stores[st] = new Map(); Object.keys(s.s[st] || {}).forEach(k => { try { m.set(k, dec(s.s[st][k])); } catch (e) {} }); });
  });
  let persistQ = Promise.resolve();
  function persist(dbName, d, changed) {   // changed: Map key -> value|undefined (deleted)
    persistQ = persistQ.then(async () => {
      const s = saved[dbName] || (saved[dbName] = { v: d.version, s: {} }); s.v = d.version;
      for (const [st, keys] of changed) {
        const out = s.s[st] || (s.s[st] = {});
        for (const [k, v] of keys) {
          if (typeof k !== 'string') continue;
          if (v === undefined) { delete out[k]; continue; }
          try { out[k] = await enc(v, 0); } catch (e) { delete out[k]; }
        }
      }
      let j = JSON.stringify(saved);
      if (j.length > NAME_CAP) { for (const [st, keys] of changed) for (const [k] of keys) if (s.s[st]) delete s.s[st][k]; j = JSON.stringify(saved); }
      idbJson = j; flushName();
    }).catch(() => {});
  }
  const clone = v => { try { return typeof structuredClone === 'function' ? structuredClone(v) : v; } catch (e) { return v; } };
  function domErr(name, msg) { try { return new DOMException(msg, name); } catch (e) { const er = new Error(msg); er.name = name; return er; } }
  function memTx(dbName, d, names, mode) {
    const list = [].concat(names), stage = new Map();   // store -> Map(key -> value|undefined)
    let pending = 0, done = false, aborted = false, check = null;
    const tx = { mode: mode || 'readonly', error: null, oncomplete: null, onerror: null, onabort: null, db: null,
      objectStore(n) {
        if (!list.includes(n) || !d.stores[n]) throw domErr('NotFoundError', 'No such store');
        const live = d.stores[n], st = stage.get(n) || new Map(); stage.set(n, st);
        const has = k => st.has(k) ? st.get(k) !== undefined : live.has(k);
        const val = k => st.has(k) ? st.get(k) : live.get(k);
        const req = fn => { const r = { result: undefined, error: null, onsuccess: null, onerror: null, transaction: tx, readyState: 'pending' }; pending++;
          Promise.resolve().then(() => { if (aborted) return; try { r.result = fn(); r.readyState = 'done'; if (r.onsuccess) r.onsuccess({ target: r, type: 'success' }); }
            catch (e) { r.error = e; r.readyState = 'done'; if (r.onerror) r.onerror({ target: r, type: 'error', preventDefault() {} }); tx.abort(e); }
            finally { pending--; settle(); } });
          return r; };
        const ro = () => { if (tx.mode === 'readonly') throw domErr('ReadOnlyError', 'Read only'); };
        return { name: n,
          get: k => req(() => clone(val(k))),
          getAll: () => req(() => { const ks = new Set([...live.keys(), ...st.keys()]); return [...ks].filter(has).sort().map(k => clone(val(k))); }),
          getAllKeys: () => req(() => { const ks = new Set([...live.keys(), ...st.keys()]); return [...ks].filter(has).sort(); }),
          count: () => req(() => { const ks = new Set([...live.keys(), ...st.keys()]); return [...ks].filter(has).length; }),
          put: (v, k) => { ro(); return req(() => { st.set(k, clone(v)); return k; }); },
          add: (v, k) => { ro(); return req(() => { if (has(k)) throw domErr('ConstraintError', 'Key exists'); st.set(k, clone(v)); return k; }); },
          delete: k => { ro(); return req(() => { st.set(k, undefined); }); },
          clear: () => { ro(); return req(() => { [...live.keys(), ...st.keys()].forEach(k => st.set(k, undefined)); }); } };
      },
      abort(e) { if (done) return; done = aborted = true; tx.error = e || null; later(() => { if (tx.onabort) tx.onabort({ target: tx, type: 'abort' }); }); }
    };
    function settle() { if (done || pending) return; clearTimeout(check); check = setTimeout(() => {
      if (done || pending) return; done = true;
      let any = false; for (const [n, st] of stage) for (const [k, v] of st) { any = true; if (v === undefined) d.stores[n].delete(k); else d.stores[n].set(k, v); }
      if (any) persist(dbName, d, stage);
      if (tx.oncomplete) tx.oncomplete({ target: tx, type: 'complete' }); }, 0); }
    later(settle);   // a transaction with no requests completes too
    return tx;
  }
  function memDb(name, d) {
    return { name, get version() { return d.version; }, onversionchange: null, onclose: null,
      get objectStoreNames() { const n = Object.keys(d.stores); return Object.assign(n.slice(), { contains: x => n.includes(x), item: i => n[i] || null }); },
      createObjectStore(n) { if (!d.stores[n]) d.stores[n] = new Map(); return { name: n }; },
      deleteObjectStore(n) { delete d.stores[n]; },
      transaction(names, mode) { const t = memTx(name, d, names, mode); t.db = this; return t; },
      close() {} };
  }
  function memOpen(req, name, version) {
    later(() => {
      let d = memDBs[name]; const old = d ? d.version : 0, v = version || old || 1;
      if (!d) d = memDBs[name] = { version: 0, stores: Object.create(null) };
      const db = memDb(name, d); req.result = db; req.readyState = 'done';
      if (v > old) { d.version = v; if (req.onupgradeneeded) try { req.onupgradeneeded({ target: req, type: 'upgradeneeded', oldVersion: old, newVersion: v }); } catch (e) { setTimeout(() => { throw e; }); } }
      if (req.onsuccess) req.onsuccess({ target: req, type: 'success' });
    });
  }
  let idbMemory = false;
  const fakeReq = () => ({ result: undefined, error: null, readyState: 'pending', onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, transaction: null });
  const factory = {
    open(name, version) {
      const req = fakeReq();
      if (idbMemory || !realIDB) { idbMemory = true; A.idb = 'memory'; later(keepNote); memOpen(req, name, version); return req; }
      let r; try { r = version ? realIDB.open(name, version) : realIDB.open(name); }
      catch (e) { idbMemory = true; A.idb = 'memory'; later(keepNote); memOpen(req, name, version); return req; }
      r.onupgradeneeded = e => { req.result = r.result; req.transaction = r.transaction; if (req.onupgradeneeded) req.onupgradeneeded(Object.assign({}, { target: req, type: 'upgradeneeded', oldVersion: e.oldVersion, newVersion: e.newVersion })); };
      r.onsuccess = e => { req.result = r.result; req.readyState = 'done'; if (req.onsuccess) req.onsuccess({ target: req, type: 'success' }); };
      r.onblocked = e => { if (req.onblocked) req.onblocked(e); };
      r.onerror = e => { if (e && e.preventDefault) e.preventDefault(); idbMemory = true; A.idb = 'memory'; later(keepNote); memOpen(req, name, version); };
      return req;
    },
    deleteDatabase(name) {
      const req = fakeReq();
      const mem = () => later(() => { delete memDBs[name]; if (saved[name]) { delete saved[name]; idbJson = JSON.stringify(saved); flushName(); } req.readyState = 'done'; if (req.onsuccess) req.onsuccess({ target: req, type: 'success' }); });
      if (idbMemory || !realIDB) { mem(); return req; }
      let r; try { r = realIDB.deleteDatabase(name); } catch (e) { mem(); return req; }
      r.onsuccess = e => { mem(); }; r.onerror = e => { if (e && e.preventDefault) e.preventDefault(); mem(); }; r.onblocked = e => { if (req.onblocked) req.onblocked(e); };
      return req;
    },
    cmp: (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  };
  try { Object.defineProperty(window, 'indexedDB', { value: factory, configurable: true, enumerable: true }); } catch (e) { /* the app's own try/catch takes over */ }

  // ---------- no service worker in the viewer ----------
  const swStub = { controller: null, ready: new Promise(() => {}), register: () => Promise.reject(domErr('NotSupportedError', 'No service worker in this preview')),
    getRegistration: () => Promise.resolve(undefined), getRegistrations: () => Promise.resolve([]), addEventListener() {}, removeEventListener() {}, startMessages() {} };
  try { Object.defineProperty(navigator, 'serviceWorker', { value: swStub, configurable: true, enumerable: true }); } catch (e) {}

  // ---------- links: folders open their index.html; pages outside the app say so ----------
  function fix(u) {
    let x; try { x = new URL(u, location.href); } catch (e) { return u; }
    if (!/^https?:$/.test(x.protocol) || x.origin !== location.origin || !x.href.startsWith(ROOT)) return x.href;
    if (x.pathname.endsWith('/')) x.pathname += 'index.html';
    return x.href;
  }
  const inApp = u => { try { const x = new URL(u, location.href); return x.origin !== location.origin || !/^https?:$/.test(x.protocol) || x.href.startsWith(ROOT); } catch (e) { return true; } };
  A.fix = fix;
  window.__aceNav = u => location.assign(fix(u));
  window.addEventListener('click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || a.hasAttribute('download')) return;
    const raw = a.getAttribute('href') || '';
    if (!raw || raw.startsWith('#') || /^(mailto|tel|sms|javascript|blob|data):/i.test(raw)) return;
    if (!inApp(a.href)) { e.preventDefault(); note("That page isn't part of this preview."); return; }
    const f = fix(a.href); if (f !== a.href) a.href = f;
  }, true);
  // AceUI (from shell.js) builds machine and tool links; give them the same treatment.
  let ui;
  try {
    Object.defineProperty(window, 'AceUI', { configurable: true, enumerable: true, get: () => ui,
      set(v) { ui = v; if (v && typeof v === 'object') ['machineUrl', 'toolUrl'].forEach(k => { const f = v[k]; if (typeof f === 'function' && !f.__ace) { const w = function () { return fix(f.apply(this, arguments)); }; w.__ace = true; v[k] = w; } }); } });
  } catch (e) {}

  // ---------- sample plant on first open ----------
  const SEEDED = 'ace-artifact-seeded-v1';
  function seed(S) {
    try {
      const ls = window.localStorage;
      if (ls.getItem(SEEDED)) return;
      const D = window.AceDemo; if (!D || !S) return;
      D.load().catch(() => {});   // the site record is added at once; the plant drawing is stored after
      const empty = S.sites().find(s => s.id === 'main' && !s.name && !(s.machines || []).length);
      if (empty && S.sites().length > 1 && typeof S.removeSite === 'function') S.removeSite('main');
      if (S.site(D.SITE_ID)) S.setCurrentSite(D.SITE_ID);
      ls.setItem(SEEDED, String(Date.now()));
    } catch (e) { if (window.console) console.warn('Sample plant not loaded', e); }
  }
  let store;
  try {
    Object.defineProperty(window, 'AceStore', { configurable: true, enumerable: true, get: () => store,
      set(v) { store = v; if (v && typeof v.sites === 'function') seed(v); } });
  } catch (e) {}

  // ---------- downloads ----------
  const blobs = new Map();   // object URL -> Blob, so a download can be handed over even after the page lets go of the URL
  try {
    const cu = URL.createObjectURL, ru = URL.revokeObjectURL;
    URL.createObjectURL = function (o) { const u = cu.call(URL, o); try { if (typeof Blob !== 'undefined' && o instanceof Blob) blobs.set(u, o); } catch (e) {} return u; };
    URL.revokeObjectURL = function (u) { setTimeout(() => blobs.delete(u), 60000); return ru.call(URL, u); };
  } catch (e) {}
  let dlP = null;
  function downloadsCap() {
    if (dlP) return dlP;
    dlP = new Promise(res => {
      let n = 0;
      const look = () => {
        const c = window.claude;
        if (c && typeof c.use === 'function') { Promise.resolve().then(() => c.use('downloads')).then(d => res(d || null), () => res(null)); return; }
        if (++n > 100) return res(null);   // about 10 s: not in the viewer
        setTimeout(look, 100);
      };
      setTimeout(look, 0);
    });
    return dlP;
  }
  downloadsCap();
  const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(undefined), ms))]);
  function blobOf(href) {
    if (blobs.has(href)) return blobs.get(href);
    const m = /^data:([^,;]*)((?:;[^,;]*)*?)(;base64)?,(.*)$/s.exec(href || '');
    if (!m) return null;
    try { return new Blob([m[3] ? u8of(m[4]) : decodeURIComponent(m[4])], { type: m[1] || 'application/octet-stream' }); } catch (e) { return null; }
  }
  const NO_SAVE = "Saving files isn't available in this view. Open the app in a browser to save it.";
  async function saveFile(blob, name, a) {
    let dl = await within(downloadsCap(), 2500);
    if (dl) {
      try { await dl.save({ filename: name, data: blob }); return 'saved'; }
      catch (e) {
        const c = e && e.code;
        if (c === 'declined' || c === 'rate_limited') return 'declined';
        if (c === 'rejected_extension' || c === 'extension_not_enabled') { note("This kind of file can't be saved in this view."); return 'refused'; }
        if (c === 'too_large') { note('That file is too big to save here. Open the app in a browser to save it.'); return 'refused'; }
        if (c === 'host_unavailable') { note(NO_SAVE); return 'refused'; }
        // anything else: try a plain download below
      }
    }
    try { const b = document.createElement('a'); b.href = a.href; b.download = name; b.setAttribute('data-ace-native', ''); b.style.display = 'none'; document.body.append(b); b.click(); b.remove(); } catch (e) {}
    // Inside a frame a plain download may be dropped without a word: say so, unless the page already did.
    if (framed) setTimeout(() => { const said = [...document.querySelectorAll('.ace-toast, [role=status]')].some(el => el.offsetParent !== null && /nothing (saved|downloaded)|safari|open .* in a browser|viewer/i.test(el.textContent || '')); if (!said) note('Nothing saved? ' + NO_SAVE, 6000); }, 400);
    return 'native';
  }
  window.addEventListener('click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a || a.hasAttribute('data-ace-native')) return;
    const blob = blobOf(a.href); if (!blob) return;
    e.preventDefault();
    saveFile(blob, a.getAttribute('download') || 'download', a);
  }, true);
  A.save = (blob, name) => saveFile(blob, name, { href: URL.createObjectURL(blob) });

  // ---------- print ----------
  try {
    const pr = window.print;
    if (typeof pr === 'function') {
      let opened = false; window.addEventListener('beforeprint', () => { opened = true; });
      window.print = function () {
        opened = false; const t0 = Date.now();
        try { pr.call(window); } catch (e) { /* refused */ }
        // A print dialog fires beforeprint (and blocks while open). The viewer ignores the call: nothing fires.
        setTimeout(() => { if (!opened && Date.now() - t0 < 1500) note('Printing is off in this view. Open the app in a browser to print.', 6000); }, 400);
      };
    }
  } catch (e) {}

  // ---------- microphone: a sample reading when the mic can't be used here ----------
  const md = navigator.mediaDevices || (() => { try { const o = {}; Object.defineProperty(navigator, 'mediaDevices', { value: o, configurable: true }); return o; } catch (e) { return null; } })();
  // The real call, looked up when it is made: the viewer may patch getUserMedia on the object or its prototype, before or after this file.
  const own = md && Object.getOwnPropertyDescriptor(md, 'getUserMedia');
  let inner = own && typeof own.value === 'function' ? own.value : null;
  const protoGum = () => { const p = md && Object.getPrototypeOf(md); return p && typeof p.getUserMedia === 'function' ? p.getUserMedia : null; };
  const realGum = (inner || protoGum()) ? c => (inner || protoGum()).call(md, c) : null;
  const FALLBACK = ['NotAllowedError', 'NotFoundError', 'SecurityError', 'NotReadableError', 'TypeError', 'NotSupportedError'];
  let micDown = false;
  const MSG = "The mic isn't available here. Here's a sample reading.";
  function offer() {
    return new Promise(res => {
      const old = document.getElementById('aceArtMic'); if (old) old.remove();
      const w = document.createElement('div'); w.id = 'aceArtMic';
      w.innerHTML = '<div class="aceart-card" role="dialog" aria-modal="false" aria-labelledby="aceArtMicT"><p id="aceArtMicT"></p>' +
        '<button class="btn btn-primary btn-lg btn-block" type="button" data-go>Play a sample reading</button>' +
        '<button class="btn btn-ghost btn-block" type="button" data-no>Not now</button></div>';
      w.querySelector('p').textContent = MSG;
      const fin = v => { w.remove(); res(v); };
      w.querySelector('[data-go]').onclick = () => fin(true);
      w.querySelector('[data-no]').onclick = () => fin(false);
      document.body.append(w);
      setTimeout(() => { try { w.querySelector('[data-go]').focus(); } catch (e) {} }, 30);
    });
  }
  function abortErr() { return domErr('AbortError', 'Sample reading instead'); }

  // ---------- the sample machine's own reading ----------
  // Which machine and spot a sample is for: the vibration check's open machine (its name and the lit spot chip), or the PM route's
  // machine on the walk card (AceRoute.st). A.sampleFor() asks AceSampleSignal (shared/sample-signal.js) for that spot's own made-up
  // reading, which fits the sample plant's history (a CALL ACE machine reads CALL ACE). Off the sample plant it gives null.
  function context() {
    const S = window.AceStore; if (!S || typeof S.currentSite !== 'function') return null;
    let site = null; try { site = S.currentSite(); } catch (e) { return null; }
    const R = window.AceRoute;
    if (R && R.st && R.st.mId) {
      const m = S.machine ? S.machine(R.st.mId) : null; if (!m) return null;
      const f = S.find ? S.find(m.id) : null, sp = (m.spots || []).find(x => x.id === R.st.spot) || null;
      return { m, sp, site: (f && f.site) || site };
    }
    const chk = document.getElementById('check'), nm = document.getElementById('cName');
    if (!chk || chk.hidden || !nm) return null;
    let list = ((site && site.machines) || []).filter(m => (m.name || 'Machine') === nm.textContent);
    if (list.length !== 1) { const q = new URLSearchParams(location.search).get('m'), f = q && S.find ? S.find(q) : null; if (f && f.machine) list = [f.machine]; }
    const m = list[0]; if (!m) return null;
    const on = document.querySelector('#spots .chip.on[data-i]'), sp = on ? (m.spots || [])[+on.getAttribute('data-i')] || null : null;
    return { m, sp, site };
  }
  A.context = context;
  A.sampleFor = function (o) {
    o = o || {};
    const G = window.AceSampleSignal, c = context();
    if (!G || typeof G.forMachine !== 'function' || !c) return null;
    try { return G.forMachine(c.m, c.sp, { site: c.site, mode: 'sensor', sr: o.sr, seconds: o.seconds }); } catch (e) { if (window.console) console.warn('Sample reading', e); return null; }
  };
  // The vibration check's own sample button asks AceVibLive.sampleSignal({ rpm, sr, seconds }) for a made-up reading. On the sample
  // plant, answer with that machine's own reading instead (same shape: { sr, chs:[A, B] }); anywhere else, the page's usual one.
  function wrapLive(v) {
    if (!v || typeof v !== 'object' || typeof v.sampleSignal !== 'function' || v.sampleSignal.__ace) return;
    const orig = v.sampleSignal;
    const w = function (o) { const sig = A.sampleFor(o); return sig && sig.chs && sig.chs.length ? sig : orig.apply(this, arguments); };
    w.__ace = true; v.sampleSignal = w;
  }
  let live;
  try { Object.defineProperty(window, 'AceVibLive', { configurable: true, enumerable: true, get: () => live, set(v) { live = v; wrapLive(v); } }); } catch (e) {}

  // A two-channel Digiducer-like signal played as a live input, for the PM route (it records through getUserMedia): the route
  // machine's own sample reading where there is one, else a made-up healthy one. The track is named "Sample sensor (made up)" and
  // carries aceSample: true, so a page can tell it apart.
  async function sampleStream() {
    const AC = window.AudioContext || window.webkitAudioContext;
    // The phone's own rate, the same one the page's recording context runs at: a stream passed between two contexts at different
    // rates can arrive short (Chromium), and the recording then waits for samples that never come.
    const ctx = new AC();
    try { await ctx.resume(); } catch (e) {}
    const sr = ctx.sampleRate, secs = 14;   // the route skips half a second and keeps 10: room to spare while it starts
    let chs, sig = A.sampleFor({ sr, seconds: secs });
    if (sig && sig.chs && sig.chs.length) {
      chs = sig.chs.map((c, i) => { const l = sig.lead && sig.lead[i]; if (!l) return c; const o = new Float32Array(l.length + c.length); o.set(l); o.set(c, l.length); return o; });
    } else if (window.AceVibLive && AceVibLive.sampleSignal) chs = AceVibLive.sampleSignal({ rpm: 1780, sr, seconds: secs }).chs;
    else { const n = sr * secs, a = new Float32Array(n), b = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i / sr; a[i] = 0.0012 * Math.sin(2 * Math.PI * 29.67 * t) + 0.0004 * Math.sin(2 * Math.PI * 59.3 * t) + 0.0002 * (Math.random() - 0.5); b[i] = a[i] * 1.99; } chs = [a, b]; }
    const n = chs[0].length, buf = ctx.createBuffer(2, n, sr);
    buf.getChannelData(0).set(Float32Array.from(chs[0])); buf.getChannelData(1).set(Float32Array.from(chs[1] || chs[0]));
    // Looped from the end of the set-down: a slow phone that takes longer to collect its 10 seconds never runs out of signal.
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.loopStart = Math.min(0.5, (n / sr) / 4); src.loopEnd = n / sr;
    const dest = ctx.createMediaStreamDestination(); dest.channelCount = 2; dest.channelCountMode = 'explicit'; dest.channelInterpretation = 'discrete';
    src.connect(dest); src.start();
    const stream = dest.stream, tr = stream.getAudioTracks()[0];
    if (tr) {
      try { Object.defineProperty(tr, 'label', { value: 'Sample sensor (made up)', configurable: true }); } catch (e) {}
      try { tr.aceSample = true; } catch (e) {}
      const stop = tr.stop.bind(tr); tr.stop = () => { stop(); try { src.stop(); } catch (e) {} try { ctx.close(); } catch (e) {} };
    }
    return stream;
  }
  // A.sampleHook(): what plays a sample on this page. The vibration check has its own sample reading (labelled SAMPLE, saved nowhere),
  // started by its sample button; the wrapper above makes it the machine's own reading. A page may set A.sampleHook itself.
  function pageSample() {
    if (typeof A.sampleHook === 'function') return A.sampleHook;
    const b = document.getElementById('sampleBtn');
    if (!b) return null;
    return () => { let n = 0; const go = () => { const c = document.getElementById('check'); if (!b.disabled && !(c && c.classList.contains('busy'))) { b.click(); return; } if (++n < 50) setTimeout(go, 60); }; setTimeout(go, 60); };
  }
  // The first time, a card says the mic isn't available and offers the sample. Once they said yes, every START plays the sample
  // straight away, with a short note.
  // The yes is kept for this visit: sessionStorage, or where the viewer blocks storage, the in-memory localStorage that rides along
  // in window.name between pages of the frame.
  const YES = 'ace-artifact-sample-yes';
  const visit = () => { try { return A.storage === 'memory' ? window.localStorage : window.sessionStorage; } catch (e) { return null; } };
  let noSample = false;   // the last refusal was on a machine with no sample reading (a machine someone added, on the route)
  let sampleYes = false; try { sampleYes = !!visit().getItem(YES); } catch (e) {}
  async function fallback(err) {
    A.mic = 'off';
    // The PM route keeps what it records. A made-up reading may only land on the sample plant, never on a machine someone added.
    const hook0 = pageSample();
    noSample = !hook0 && !!window.AceRoute && !A.sampleFor({ seconds: 1 });
    if (noSample) { note("The mic isn't available here, so this machine can't be recorded. The sample plant's machines play a sample reading.", 6000); throw err; }
    if (!sampleYes) { const yes = await offer(); if (!yes) throw err; sampleYes = true; try { visit().setItem(YES, '1'); } catch (e) {} }
    else note('Sample reading. The mic isn\u2019t available here.', 2600);
    const hook = pageSample();
    if (hook) { setTimeout(hook, 0); throw abortErr(); }
    return sampleStream();
  }
  if (md) {
    const wrapper = function (c) {
      if (micDown || !realGum) { micDown = true; return fallback(domErr('NotAllowedError', 'Microphone unavailable')); }
      return realGum(c).then(s => { A.mic = 'on'; return s; }, e => { if (!e || !FALLBACK.includes(e.name)) throw e; micDown = true; return fallback(e); });
    };
    try { Object.defineProperty(md, 'getUserMedia', { configurable: true, enumerable: true, get: () => wrapper, set: f => { if (typeof f === 'function' && f !== wrapper) inner = f; } }); }
    catch (e) { try { md.getUserMedia = wrapper; } catch (er) {} }
  }
  // Keeping the screen on: where the frame doesn't allow it, don't ask (the browser logs a policy error each time).
  try { const fp = document.permissionsPolicy || document.featurePolicy; if (fp && fp.allowsFeature && !fp.allowsFeature('screen-wake-lock') && 'wakeLock' in navigator) Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true }); } catch (e) {}
  // The pages' own words after a refused mic point at browser settings; here the next tap offers the sample again.
  const OFF_RE = /^(Microphone access is off for this page|No sensor or microphone was found|No sensor was found)/;
  function soften(el) {
    if (!micDown || !el || el.nodeType !== 1 || el.id === 'aceArtMic') return;
    const t = el.textContent || '';
    if (t.length < 240 && OFF_RE.test(t.trim()) && !el.children.length) el.textContent = noSample ? "The mic isn't available here." : "The mic isn't available here. Tap again for a sample reading.";
  }
  function watch() {
    new MutationObserver(ms => { if (!micDown) return; for (const m of ms) { if (m.type === 'characterData') soften(m.target.parentElement); else { soften(m.target); m.addedNodes.forEach(n => { if (n.nodeType === 3) soften(n.parentElement); else if (n.nodeType === 1) { soften(n); n.querySelectorAll && n.querySelectorAll('p,div,span').forEach(soften); } }); } } })
      .observe(document.body, { subtree: true, childList: true, characterData: true });
  }

  // ---------- look: the mic card and a small SAMPLE tag ----------
  const css = document.createElement('style');
  css.textContent = '#aceArtMic{position:fixed;inset:auto 0 0 0;z-index:400;display:flex;justify-content:center;padding:0 12px calc(12px + env(safe-area-inset-bottom));pointer-events:none}' +
    '#aceArtMic .aceart-card{pointer-events:auto;width:100%;max-width:520px;background:var(--surface,#1B1C1E);color:var(--ink,#F2F2F3);border:1px solid var(--line,#333);border-radius:20px;padding:16px;box-shadow:0 -6px 30px rgba(0,0,0,.35);display:grid;gap:8px;animation:aceArtUp .22s ease-out}' +
    '#aceArtMic p{margin:0 0 4px;font-weight:700;font-size:1.02rem;line-height:1.35;text-align:center}' +
    '@keyframes aceArtUp{from{transform:translateY(24px);opacity:0}to{transform:none;opacity:1}}@media (prefers-reduced-motion:reduce){#aceArtMic .aceart-card{animation:none}}' +
    '.aceart-tag{position:absolute;z-index:2;left:max(9px,env(safe-area-inset-left));bottom:-9px;pointer-events:none;font:800 10px/1 var(--font,system-ui,sans-serif);letter-spacing:.05em;padding:3px 5px;border-radius:5px;background:var(--ace-red,#BF1E2E);color:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3)}' +
    '.aceart-tag-float{position:fixed;top:calc(6px + env(safe-area-inset-top));left:auto;right:8px;bottom:auto;z-index:60}' +
    // Where the viewer keeps nothing (storage only in memory), one slim line along the header's bottom edge says so, always in sight.
    // The header grows by the line's height (--header-h), so every page's layout makes room for it.
    'html.aceart-mem{--keep-h:19px;--header-h:calc(32px + 1.5rem + var(--keep-h))}' +
    'html.aceart-mem .ace-header{padding-bottom:var(--keep-h)}' +
    '.aceart-keep{position:absolute;left:0;right:0;bottom:0;height:var(--keep-h,19px);display:flex;align-items:center;justify-content:center;gap:6px;padding:0 8px;pointer-events:none;' +
    'font:600 11.5px/1 var(--font,system-ui,sans-serif);color:var(--muted,#A6A8AD);white-space:nowrap;overflow:hidden;border-top:1px solid color-mix(in srgb,var(--line,#333) 60%,transparent)}' +
    '.aceart-keep b{flex:none;font:800 9.5px/1 var(--font,system-ui,sans-serif);letter-spacing:.05em;padding:2px 4px;border-radius:4px;background:var(--ace-red,#BF1E2E);color:#fff}' +
    '.aceart-keep span{overflow:hidden;text-overflow:ellipsis}' +
    '.aceart-keep-float{position:fixed;top:auto;bottom:calc(var(--nav-h,64px) + env(safe-area-inset-bottom) + 4px);z-index:60;border:0;background:none}' +
    'html.aceart-mem .ace-header>.aceart-tag{display:none}' +
    '.ace-header:has(.site-chip:not(.icon-only) .tag:not([hidden])) .aceart-keep b{display:none}' +   // the site button already says SAMPLE
    '@media print{.aceart-keep{display:none!important}}';
  (document.head || document.documentElement).append(css);
  function tag() {   // a small red tag under the Ace logo once the shell has drawn the header (takes no room from the title); top right on a page without one
    const h = document.querySelector('.ace-header');
    let t = document.querySelector('.aceart-tag');
    if (h && h.querySelector('.site-chip .tag:not([hidden])')) { if (t) t.remove(); return; }   // the site button already says SAMPLE
    if (t && (!h || t.parentNode === h)) return;
    if (!t) { t = document.createElement('span'); t.className = 'aceart-tag'; t.textContent = 'SAMPLE'; t.setAttribute('aria-label', 'Sample: made-up plant and readings'); }
    if (h) { t.classList.remove('aceart-tag-float'); h.append(t); } else { t.classList.add('aceart-tag-float'); document.body.append(t); }
  }
  // "Nothing is kept" note: only when the data lives in memory (the viewer blocks storage). Real storage keeps everything: no note.
  const KEEP = 'Preview: nothing is kept after you close or reload.';
  function keepNote() {
    if (A.storage === 'real' && A.idb !== 'memory') return;
    if (!document.body) return;   // ready() and load call again
    document.documentElement.classList.add('aceart-mem');
    const h = document.querySelector('.ace-header');
    let k = document.querySelector('.aceart-keep');
    if (k && (!h || k.parentNode === h)) return;
    if (!k) { k = document.createElement('div'); k.className = 'aceart-keep'; k.setAttribute('role', 'note'); k.innerHTML = '<b>SAMPLE</b><span></span>'; k.querySelector('span').textContent = KEEP; }
    if (h) { k.classList.remove('aceart-keep-float'); h.append(k); } else { k.classList.add('aceart-keep-float'); document.body.append(k); }
  }
  A.keepNote = keepNote;
  function ready() { watch(); setTimeout(tag, 0); setTimeout(keepNote, 0); }
  window.addEventListener('load', keepNote);
  window.addEventListener('load', tag);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
  window.addEventListener('pagehide', () => { if (nameUsed) flushName(); });
})();
