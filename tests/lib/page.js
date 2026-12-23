/* Load Ace Reliability pages in jsdom with their scripts running, the way a phone would, but offline.
 *
 *   const { Session, pageExists, SITE, BASE } = require('./lib/page');
 *   const s = new Session();
 *   const p = await s.open('app/vibration/?m=abc');     // path relative to the site root
 *   p.text();  p.$('h1');  p.window.AceStore ...
 *   p.assertClean('vibration page');                   // throws if any console error / uncaught exception
 *   const q = await s.open('app/');                     // localStorage + IndexedDB carry over from p
 *   s.close();
 *
 * - Pages are served from https://example.test/ace-vib-check/ (the GitHub Pages path), mapped to the site folder
 *   by a custom ResourceLoader, so relative script and stylesheet paths load the real local files.
 * - Nothing external loads (CDN scripts return nothing, like a phone with no signal). External URLs are listed in p.external.
 * - Errors: console.error, uncaught exceptions, failed local loads and unhandled promise rejections go in p.errors.
 *   jsdom "Not implemented" notices and CSS parse notices go in p.warnings (they are jsdom gaps, not page bugs).
 * - Stubs for what jsdom lacks: matchMedia, AudioContext, getUserMedia (denied), IndexedDB (in memory, shared per session),
 *   canvas 2D (no-op), navigator.share/clipboard/serviceWorker/geolocation/wakeLock/permissions, fetch (local files only),
 *   URL.createObjectURL, ResizeObserver, IntersectionObserver, scrollIntoView, scrollTo, animate, dialog.showModal,
 *   media play/pause, print/alert/confirm/prompt (recorded in p.calls), structuredClone, TextEncoder, Blob.text.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { createFakeIndexedDB } = require('./fake-idb');

const SITE = path.resolve(__dirname, '..', '..');
const ORIGIN = 'https://example.test';
const BASE_PATH = '/ace-vib-check/';
const BASE = ORIGIN + BASE_PATH;

/** Map a URL on the test origin to a local file in the site folder (null when it's not ours). */
function urlToFile(u) {
  let url;
  try { url = new URL(u, BASE); } catch (e) { return null; }
  if (url.origin !== ORIGIN || !url.pathname.startsWith(BASE_PATH)) return null;
  const rel = decodeURIComponent(url.pathname.slice(BASE_PATH.length));
  let f = path.join(SITE, rel);
  if (!f.startsWith(SITE)) return null;
  if (rel === '' || rel.endsWith('/') || (fs.existsSync(f) && fs.statSync(f).isDirectory())) f = path.join(f, 'index.html');
  return f;
}
/** True if a page path like 'app/vibration/' or 'app/vibration/?m=1' has a file behind it. */
function pageExists(rel) { const f = urlToFile(BASE + rel); return !!f && fs.existsSync(f); }

class SiteLoader extends ResourceLoader {
  constructor(page) { super(); this.page = page; }
  fetch(url, options) {
    const f = urlToFile(url);
    if (!f) { this.page.external.push(url); return null; }
    this.page.requests.push(url);
    const p = fs.promises.readFile(f).catch(e => {
      this.page.errors.push(`Missing file for ${url.replace(BASE, '')} (${e.code || e.message})`);
      throw e;
    });
    p.abort = () => {};
    return p;
  }
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.stl': 'model/stl', '.txt': 'text/plain' };

let activePage = null;
const orphanErrors = [];
process.on('unhandledRejection', r => {
  const msg = 'Unhandled promise rejection: ' + first(r);
  (activePage ? activePage.errors : orphanErrors).push(msg);
});

function first(x) {
  if (x == null) return String(x);
  if (x.stack) return String(x.stack).split('\n')[0];
  if (x.message) return (x.name ? x.name + ': ' : '') + x.message;
  if (typeof x === 'object') { try { return JSON.stringify(x).slice(0, 300); } catch (e) { return Object.prototype.toString.call(x); } }
  return String(x);
}
const fmt = args => args.map(a => (a && (a.stack || a.message)) ? first(a) : (typeof a === 'object' ? first(a) : String(a))).join(' ');

class Page {
  constructor(session, rel) {
    this.session = session; this.rel = rel; this.url = BASE + rel; this.file = urlToFile(this.url);
    this.errors = []; this.warnings = []; this.logs = []; this.external = []; this.requests = []; this.calls = [];
    this.window = null; this.document = null; this.closed = false;
  }
  $(sel) { return this.document.querySelector(sel); }
  $$(sel) { return [...this.document.querySelectorAll(sel)]; }
  /** Body text with whitespace collapsed. */
  text() {
    if (!this.document.body) return '';
    const b = this.document.body.cloneNode(true);
    b.querySelectorAll('script,style,template,noscript').forEach(e => e.remove());
    return b.textContent.replace(/\s+/g, ' ').trim();
  }
  /** Let timers, promises and fake IndexedDB callbacks run. */
  settle(ms) { return new Promise(r => setTimeout(r, ms == null ? 60 : ms)); }
  /** Click an element (by selector or element) and let the page react. */
  async click(target, ms) {
    const el = typeof target === 'string' ? this.$(target) : target;
    if (!el) throw new Error('click: nothing matches ' + target);
    el.dispatchEvent(new this.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await this.settle(ms);
    return el;
  }
  /** Throw if the page logged any console error or uncaught exception. */
  assertClean(label) {
    if (this.errors.length) {
      const list = this.errors.slice(0, 8).map(e => '  - ' + e).join('\n');
      throw new Error(`${label || this.rel}: ${this.errors.length} console error(s) or exception(s):\n${list}`);
    }
  }
  close() {
    if (this.closed) return;
    this.session._capture(this);
    this.closed = true;
    if (activePage === this) activePage = null;
    try { this.window.close(); } catch (e) {}
  }
}

class Session {
  /** opts.settle: ms to wait after load (default 150). opts.storage: initial localStorage as an object. */
  constructor(opts) {
    this.opts = Object.assign({ settle: 150 }, opts || {});
    this.storage = new Map(Object.entries(this.opts.storage || {}));
    this.idb = new Map();
    this.current = null;
  }
  /** Open a page by path relative to the site root, e.g. 'app/' or 'app/machine/?id=x'. */
  async open(rel, opts) {
    const p = new Page(this, rel);
    if (!p.file || !fs.existsSync(p.file)) throw new Error(`No page at ${rel} (looked for ${p.file && path.relative(SITE, p.file)})`);
    return this._load(p, fs.readFileSync(p.file, 'utf8'), opts);
  }
  /** Open your own HTML as if it lived at rel (scripts with relative src load real site files). */
  async openHtml(rel, html, opts) { return this._load(new Page(this, rel), html, opts); }
  /** localStorage as a plain object (current page included). */
  dump() { if (this.current && !this.current.closed) this._capture(this.current); return Object.fromEntries(this.storage); }
  /** Parsed ace-reliability-v1 tree as stored right now. */
  data(key) { const v = this.dump()[key || 'ace-reliability-v1']; return v ? JSON.parse(v) : null; }
  close() { if (this.current) this.current.close(); this.current = null; }

  _capture(p) {
    if (!p || p.closed || !p.window) return;
    try {
      const ls = p.window.localStorage; this.storage.clear();
      for (let i = 0; i < ls.length; i++) { const k = ls.key(i); this.storage.set(k, ls.getItem(k)); }
    } catch (e) {}
  }

  async _load(p, html, opts) {
    opts = Object.assign({}, this.opts, opts || {});
    if (this.current && !this.current.closed) this.current.close();
    this.current = p; activePage = p;
    const vc = new VirtualConsole();
    vc.on('error', (...a) => p.errors.push('console.error: ' + fmt(a)));
    vc.on('warn', (...a) => p.warnings.push('console.warn: ' + fmt(a)));
    vc.on('log', (...a) => p.logs.push(fmt(a)));
    vc.on('info', (...a) => p.logs.push(fmt(a)));
    vc.on('jsdomError', e => {
      const msg = e && e.message || String(e);
      if (/^Not implemented/i.test(msg) || /Could not parse CSS/i.test(msg)) { p.warnings.push(msg.split('\n')[0]); return; }
      if (/Could not load (script|link)/i.test(msg) && p.errors.some(x => x.startsWith('Missing file'))) return;
      const d = e && e.detail; const where = d && d.stack ? ' | ' + String(d.stack).split('\n').slice(0, 2).join(' ').replace(/\s+/g, ' ') : '';
      p.errors.push(msg.split('\n')[0] + where);
    });
    const session = this;
    const dom = new JSDOM(html, {
      url: p.url, runScripts: 'dangerously', resources: new SiteLoader(p), pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(window) {
        for (const [k, v] of session.storage) window.localStorage.setItem(k, v);
        installStubs(window, p, session);
        if (opts.beforeParse) opts.beforeParse(window);
      }
    });
    p.window = dom.window; p.document = dom.window.document; p.dom = dom;
    if (p.document.readyState !== 'complete') {
      await new Promise(res => {
        const to = setTimeout(() => { p.errors.push('Page did not finish loading within 10 s'); res(); }, 10000);
        p.window.addEventListener('load', () => { clearTimeout(to); res(); });
      });
    }
    await p.settle(opts.settle);
    return p;
  }
}

function installStubs(w, p, session) {
  const def = (obj, k, v) => { try { Object.defineProperty(obj, k, { value: v, configurable: true, writable: true }); } catch (e) {} };
  const noop = () => {};
  const resolved = v => w.Promise.resolve(v);

  if (!w.structuredClone) def(w, 'structuredClone', v => structuredClone(v));
  if (!w.TextEncoder) { def(w, 'TextEncoder', TextEncoder); def(w, 'TextDecoder', TextDecoder); }
  if (w.Blob && !w.Blob.prototype.text) {
    const read = (b, as) => new w.Promise((res, rej) => { const r = new w.FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r[as](b); });
    w.Blob.prototype.text = function () { return read(this, 'readAsText'); };
    w.Blob.prototype.arrayBuffer = function () { return read(this, 'readAsArrayBuffer'); };
  }

  def(w, 'matchMedia', q => ({ matches: false, media: String(q), onchange: null, addListener: noop, removeListener: noop,
    addEventListener: noop, removeEventListener: noop, dispatchEvent: () => false }));

  // Web Audio: every node connects to anything and has the params pages usually touch.
  const param = v => ({ value: v, setValueAtTime: noop, linearRampToValueAtTime: noop, exponentialRampToValueAtTime: noop, setTargetAtTime: noop, cancelScheduledValues: noop });
  const node = extra => Object.assign({ connect: noop, disconnect: noop, addEventListener: noop, removeEventListener: noop,
    gain: param(1), frequency: param(1000), Q: param(1), detune: param(0), channelCount: 1 }, extra || {});
  class AudioContext {
    constructor() { this.sampleRate = 48000; this.state = 'suspended'; this.currentTime = 0; this.destination = node(); this.onstatechange = null; p.calls.push('AudioContext'); }
    createAnalyser() { return node({ fftSize: 2048, frequencyBinCount: 1024, smoothingTimeConstant: 0.8, minDecibels: -100, maxDecibels: -30,
      getFloatTimeDomainData: a => a.fill(0), getByteTimeDomainData: a => a.fill(128), getFloatFrequencyData: a => a.fill(-120), getByteFrequencyData: a => a.fill(0) }); }
    createMediaStreamSource() { return node(); } createGain() { return node(); } createBiquadFilter() { return node({ type: 'lowpass' }); }
    createOscillator() { return node({ type: 'sine', start: noop, stop: noop }); } createDynamicsCompressor() { return node(); }
    createScriptProcessor() { return node({ onaudioprocess: null }); } createConstantSource() { return node({ offset: param(1), start: noop, stop: noop }); }
    createBuffer(ch, len, rate) { const d = Array.from({ length: ch }, () => new Float32Array(len)); return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: i => d[i] }; }
    createBufferSource() { return node({ buffer: null, start: noop, stop: noop, loop: false }); }
    decodeAudioData() { return w.Promise.reject(new w.Error('decodeAudioData is not available in tests')); }
    get audioWorklet() { return { addModule: () => w.Promise.reject(new w.Error('AudioWorklet is not available in tests')) }; }
    resume() { this.state = 'running'; return resolved(); } suspend() { this.state = 'suspended'; return resolved(); } close() { this.state = 'closed'; return resolved(); }
    addEventListener() {} removeEventListener() {}
  }
  def(w, 'AudioContext', AudioContext); def(w, 'webkitAudioContext', AudioContext);
  def(w, 'OfflineAudioContext', AudioContext);
  def(w, 'AudioWorkletNode', class { constructor() { Object.assign(this, node({ port: { postMessage: noop, onmessage: null } })); } });

  const nav = w.navigator;
  const denied = name => () => { p.calls.push(name); const e = new w.Error('Permission denied (test stub)'); e.name = 'NotAllowedError'; return w.Promise.reject(e); };
  def(nav, 'mediaDevices', { getUserMedia: denied('getUserMedia'), enumerateDevices: () => resolved([]), getSupportedConstraints: () => ({}), addEventListener: noop, removeEventListener: noop, ondevicechange: null });
  def(nav, 'share', d => { p.calls.push('share'); return resolved(); });
  def(nav, 'canShare', () => true);
  def(nav, 'clipboard', { writeText: t => { p.calls.push('clipboard'); return resolved(); }, readText: () => resolved(''), write: () => resolved() });
  const reg = { scope: BASE + 'app/', update: () => resolved(), unregister: () => resolved(true), addEventListener: noop, installing: null, waiting: null, active: null };
  def(nav, 'serviceWorker', { register: (u) => { p.calls.push('serviceWorker.register ' + String(u).replace(BASE, '')); return resolved(reg); },
    ready: new w.Promise(noop), controller: null, getRegistrations: () => resolved([]), getRegistration: () => resolved(undefined), addEventListener: noop, removeEventListener: noop });
  def(nav, 'geolocation', { getCurrentPosition: (ok, err) => { p.calls.push('geolocation'); setTimeout(() => err && err({ code: 1, message: 'User denied Geolocation (test stub)', PERMISSION_DENIED: 1 }), 0); },
    watchPosition: (ok, err) => { p.calls.push('geolocation'); return 1; }, clearWatch: noop });
  def(nav, 'vibrate', () => true);
  def(nav, 'wakeLock', { request: denied('wakeLock') });
  def(nav, 'permissions', { query: () => resolved({ state: 'prompt', onchange: null, addEventListener: noop }) });
  def(nav, 'storage', { persist: () => resolved(false), persisted: () => resolved(false), estimate: () => resolved({ usage: 0, quota: 5e8 }) });
  def(nav, 'onLine', true);

  def(w, 'indexedDB', createFakeIndexedDB(session.idb, { onError: e => p.errors.push('Uncaught in IndexedDB callback: ' + first(e)) }));
  def(w, 'IDBKeyRange', { only: v => ({ only: v }), bound: (a, b) => ({ lower: a, upper: b }), lowerBound: a => ({ lower: a }), upperBound: b => ({ upper: b }) });

  // Canvas: a 2D context that accepts every call and remembers assigned properties.
  const ctx2d = canvas => {
    const state = { canvas, fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic',
      globalAlpha: 1, globalCompositeOperation: 'source-over', lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)',
      shadowOffsetX: 0, shadowOffsetY: 0, imageSmoothingEnabled: true, direction: 'ltr', filter: 'none', lineDashOffset: 0, letterSpacing: '0px',
      measureText: s => ({ width: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(s).length * 6, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 }),
      getImageData: (x, y, wd, ht) => ({ width: wd, height: ht, data: new Uint8ClampedArray(Math.max(0, wd * ht * 4)) }),
      createImageData: (wd, ht) => (typeof wd === 'object' ? { width: wd.width, height: wd.height, data: new Uint8ClampedArray(wd.width * wd.height * 4) } : { width: wd, height: ht, data: new Uint8ClampedArray(wd * ht * 4) }),
      createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }), createConicGradient: () => ({ addColorStop: noop }), createPattern: () => ({ setTransform: noop }),
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse() { return this; } }), isPointInPath: () => false, isPointInStroke: () => false, getLineDash: () => [],
      getContextAttributes: () => ({ alpha: true }) };
    return new Proxy(state, { get: (t, k) => (k in t ? t[k] : (typeof k === 'string' ? noop : undefined)), set: (t, k, v) => { t[k] = v; return true; } });
  };
  const CP = w.HTMLCanvasElement.prototype;
  CP.getContext = function (type) { if (type === '2d') return this.__ctx || (this.__ctx = ctx2d(this)); return null; };
  CP.toDataURL = () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  CP.toBlob = function (cb, type) { setTimeout(() => cb(new w.Blob(['x'], { type: type || 'image/png' })), 0); };
  if (!w.Path2D) def(w, 'Path2D', class { constructor() {} addPath() {} moveTo() {} lineTo() {} arc() {} rect() {} closePath() {} bezierCurveTo() {} quadraticCurveTo() {} ellipse() {} roundRect() {} });
  if (!w.DOMMatrix) def(w, 'DOMMatrix', class { constructor() { Object.assign(this, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }); } inverse() { return this; } multiply() { return this; } translate() { return this; } scale() { return this; } transformPoint(pt) { return pt; } });
  if (!w.createImageBitmap) def(w, 'createImageBitmap', () => resolved({ width: 1, height: 1, close: noop }));

  let blobN = 0;
  def(w.URL, 'createObjectURL', () => 'blob:' + ORIGIN + '/test-' + (++blobN));
  def(w.URL, 'revokeObjectURL', noop);

  class Obs { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
  if (!w.ResizeObserver) def(w, 'ResizeObserver', Obs);
  if (!w.IntersectionObserver) def(w, 'IntersectionObserver', Obs);
  if (!w.PointerEvent) def(w, 'PointerEvent', w.MouseEvent);
  def(w, 'scrollTo', noop); def(w, 'scroll', noop); def(w, 'scrollBy', noop);
  w.Element.prototype.scrollIntoView = noop;
  w.Element.prototype.scrollTo = noop;
  if (!w.Element.prototype.animate) w.Element.prototype.animate = () => ({ finished: resolved(), cancel: noop, finish: noop, play: noop, pause: noop, onfinish: null, addEventListener: noop });
  if (!w.Element.prototype.setPointerCapture) { w.Element.prototype.setPointerCapture = noop; w.Element.prototype.releasePointerCapture = noop; w.Element.prototype.hasPointerCapture = () => false; }
  const DP = w.HTMLDialogElement && w.HTMLDialogElement.prototype;
  if (DP && !DP.showModal) {
    DP.show = function () { this.setAttribute('open', ''); };
    DP.showModal = function () { this.setAttribute('open', ''); };
    DP.close = function (v) { if (v !== undefined) this.returnValue = v; this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
  }
  const MP = w.HTMLMediaElement.prototype;
  MP.play = function () { return resolved(); }; MP.pause = noop; MP.load = noop;
  def(w, 'print', () => p.calls.push('print'));
  def(w, 'alert', m => p.calls.push('alert: ' + m));
  def(w, 'confirm', m => { p.calls.push('confirm: ' + m); return false; });
  def(w, 'prompt', m => { p.calls.push('prompt: ' + m); return null; });
  def(w, 'open', u => { p.calls.push('open: ' + u); return null; });
  if (!w.requestIdleCallback) { def(w, 'requestIdleCallback', cb => w.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 10 }), 1)); def(w, 'cancelIdleCallback', id => w.clearTimeout(id)); }
  def(w, 'DeviceMotionEvent', class extends w.Event { static requestPermission() { return resolved('denied'); } });
  def(w, 'DeviceOrientationEvent', class extends w.Event { static requestPermission() { return resolved('denied'); } });
  def(w, 'Notification', class { static requestPermission() { return resolved('denied'); } static get permission() { return 'denied'; } });

  // fetch: local site files only; anything else fails like an offline phone.
  def(w, 'fetch', (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url, w.location.href).href;
    const f = urlToFile(u);
    p.calls.push('fetch ' + u.replace(BASE, ''));
    if (!f) { p.external.push(u); return w.Promise.reject(new w.TypeError('Failed to fetch (tests run offline): ' + u)); }
    return new w.Promise(res => {
      fs.readFile(f, (err, buf) => {
        const body = err ? 'Not found' : buf;
        const r = new Response(body, { status: err ? 404 : 200, headers: { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' } });
        res(r);
      });
    });
  });
}

module.exports = { Session, Page, pageExists, urlToFile, SITE, ORIGIN, BASE, BASE_PATH, orphanErrors };
