/* Shared by the route tests for the tech's own words and the quick motor checks (route-words.test.js, route-amps.test.js):
 * the route page in jsdom with a fake sensor, a fake phone mic list and a fake recorder, the report page, and small ZIP/CSV readers.
 * Machines are SAMPLE ones at the made-up Valley Foods plant; no customer data.
 */
'use strict';
const fs = require('fs'), path = require('path'), util = require('util'), zlib = require('zlib');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { assert } = require('./harness');
const { createFakeIndexedDB } = require('./fake-idb');
const { stepFind, startWalk } = require('./route-steps');
const SITE = path.resolve(__dirname, '..', '..');
const BASE = 'https://ace.test/ace-vib-check/';
const { AceVibLive } = require(path.join(SITE, 'app/shared/vib-live.js'));
class Loader extends ResourceLoader {
  fetch(url) {
    if (url.startsWith(BASE)) {
      const f = path.join(SITE, decodeURIComponent(new URL(url).pathname.slice('/ace-vib-check/'.length)));
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return Promise.resolve(fs.readFileSync(f));
    }
    return Promise.resolve(Buffer.from(''));
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 15000)) { if (await fn()) return; await sleep(10); } throw new Error('timed out waiting for ' + (what || 'condition')); }

const SPOTS = [{ id: 'a', name: 'SAMPLE Motor DE', hist: [] }, { id: 'b', name: 'SAMPLE Motor NDE', hist: [] }];
const SEED = () => ({ v: 1, sites: [{ id: 's1', name: 'Valley Foods (SAMPLE)', machines: [
  { id: 'm1', name: 'SAMPLE Supply fan', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'A' }, spots: JSON.parse(JSON.stringify(SPOTS)) },
  { id: 'm2', name: 'SAMPLE Chiller pump', type: 'cc_pump', hp: 15, rpm: 1780, log: [], route: { crit: 'B' } }] }],
  current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech', company: '', phone: '' } });
const SENSOR = { kind: 'audioinput', deviceId: 'usb1', label: 'Digiducer 333D06 USB' }, PHONE = { kind: 'audioinput', deviceId: 'phone1', label: 'iPhone Microphone' };

async function load(query, opts) {
  opts = opts || {};
  const errors = [], idb = opts.idb || new Map(), gum = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push('jsdom: ' + (e && e.message)));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  vc.on('warn', () => {}); vc.on('log', () => {});
  const state = { next: null, chunks: 0, devices: opts.devices || [SENSOR, PHONE] };
  const html = fs.readFileSync(path.join(SITE, 'app/route/index.html'), 'utf8');
  const dom = new JSDOM(html, { url: BASE + 'app/route/' + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};
      w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
      w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
      w.indexedDB = createFakeIndexedDB(idb, { onError: e => errors.push('idb: ' + e.message) });
      w.localStorage.setItem('ace-reliability-v1', JSON.stringify(opts.store || SEED()));
      // Build 3.5: this input passed the quick tap test before (tests/tap-test.test.js covers the test), so one channel is graded as before.
      w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ 'Digiducer 333D06 USB|1': 1 }));
      Object.entries(opts.ls || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));   // preferences (e.g. ace-app-mode-v1)
      Object.defineProperty(w.navigator, 'storage', { configurable: true, value: { persist: async () => true, estimate: async () => ({ usage: 10, quota: 100 }) } });
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: async () => ({ release: async () => {}, addEventListener() {} }) } });
      // getUserMedia: a voice note asks with echo cancellation on (the sensor reading asks with it off). The voice gets the input its
      // deviceId names, or what the phone routes to by itself (opts.voiceDefault, the plugged-in sensor unless said).
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: {
        enumerateDevices: async () => state.devices.map(d => Object.assign({}, d, { label: state.noLabels ? '' : d.label })),
        getUserMedia: async c => {
          gum.push(JSON.parse(JSON.stringify(c))); state.noLabels = false;   // listening allowed: the names show from now on
          const voice = c && c.audio && c.audio.echoCancellation === true, id = voice && c.audio.deviceId && c.audio.deviceId.exact;
          const label = voice ? (id ? (state.devices.find(d => d.deviceId === id) || {}).label || '' : (opts.voiceDefault || SENSOR.label)) : 'Digiducer 333D06 USB';
          const track = state.track = { label, stop() {}, getSettings: () => ({ echoCancellation: voice, noiseSuppression: voice, autoGainControl: false, channelCount: voice ? 1 : 2 }) };
          return { getAudioTracks: () => [track], getTracks: () => [track] };
        } } });
      class FakeAC {
        constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { if (node && node.size) setTimeout(() => ac.feed(node, 0), 0); }, disconnect() {} }; }
        feed(node, o) { if (!this.sig) return; const x = this.sig.x, x2 = this.sig.x2; if (!node.onaudioprocess || o >= x.length) return;
          const c = Float32Array.from(x.subarray(o, o + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(o, o + node.size)) : null;
          state.chunks++; node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } });
          setTimeout(() => this.feed(node, o + node.size), 2); }
      }
      w.AudioContext = FakeAC;
      // No real microphone: a recorder that hands back a small made-up file.
      class FakeRec {
        constructor(stream, o) { this.stream = stream; this.mimeType = (o && o.mimeType) || 'audio/mp4'; this.state = 'inactive'; }
        static isTypeSupported(t) { return t === 'audio/mp4'; }
        start() { this.state = 'recording'; }
        stop() { if (this.state === 'inactive') return; this.state = 'inactive'; setTimeout(() => { if (this.ondataavailable) this.ondataavailable({ data: new w.Blob([new Uint8Array(2400).fill(7)], { type: this.mimeType }) }); if (this.onstop) this.onstop(); }, 5); }
      }
      if (!opts.noRecorder) w.MediaRecorder = FakeRec;
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(30);
  const w = dom.window, q = s => stepFind(w, s), qa = s => [...w.document.querySelectorAll(s)].filter(e => !e.closest('.mo-ghost'));
  const click = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) throw new Error('no element ' + s); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
  const sheet = s => qa('.ace-sheet ' + s)[0];
  const data = () => JSON.parse(w.localStorage.getItem('ace-reliability-v1'));
  const runNow = () => (data().sites[0].routes || []).find(r => !r.finished) || (data().sites[0].routes || [])[0];
  const itemOf = id => ((runNow() || {}).items || []).find(i => i.machineId === id);
  const step = () => (w.document.querySelector('.rt-machine') || { dataset: {} }).dataset.step;
  async function record(sig, mId, spotId) {
    state.next = sig; click('.rt-bar [data-act="rec10"]'); await sleep(20);
    const t0 = Date.now();
    await waitFor(() => { const it = itemOf(mId), p = it && (it.points || []).find(x => x.spotId === spotId); return p && p.vib && p.vib.t >= t0 - 50; }, 20000, 'reading on ' + spotId);
    await waitFor(() => step() === 'meter' && w.document.querySelector('.rt-res:not(.busy)'), 8000, 'the answer');
    return (itemOf(mId).points || []).find(x => x.spotId === spotId);
  }
  return { dom, w, q, qa, click, sheet, data, runNow, itemOf, step, errors, state, gum, record, start: () => startWalk(w), idb };
}
// a 10.5 second two-channel sensor signal; k scales it (0.3: about 0.026 in/s, GOOD; 1: about 0.088, WATCH IT at 15 HP; 4: CALL ACE)
const sig = (k, seconds) => { const s = AceVibLive.sampleSignal({ sr: 16000, seconds: seconds || 10.5, rpm: 1780 }); const f = k || 1; return { sr: s.sr, x: s.chs[0].map(v => v * f), x2: s.chs[1].map(v => v * f) }; };
const txt = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
async function typeTake(P, tag, text) {
  P.click('[data-take] [data-act="take"]'); await sleep(30);
  assert.equal(txt(P.q('.ace-sheet h2')), 'Your take');
  if (tag) P.sheet(`[data-tk-tag="${tag}"]`).dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
  if (text != null) { const box = P.sheet('#rtTakeText'); box.value = text; box.dispatchEvent(new P.w.Event('input', { bubbles: true })); }
  P.sheet('[data-tk-save]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => !P.sheet('[data-tk-save]'), 4000, 'the sheet to close');
  await sleep(30);
}
// The route's spreadsheet (Review > Export a spreadsheet), caught by the page's save hook.
async function sheetRows(P) {
  let got = null; P.w.__aceRouteSaveFile = async blob => { got = blob; };
  await P.w.AceRoute.exportCsv(P.w.AceStore.currentSite().routes.find(r => !r.finished));
  const t = await new Promise(res => { const fr = new P.w.FileReader(); fr.onload = () => res(fr.result); fr.readAsText(got); });
  return csvRows(Buffer.from(t));
}
// extra: { ls: { key: value }, ss: { key: value } } set in localStorage and sessionStorage before the page runs.
async function openPage(file, query, store, idb, extra) {
  const errors = [], vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (/Could not parse CSS|Could not load img|Not implemented/.test(e.message)) return; errors.push('jsdom: ' + e.message); });
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' '))); vc.on('warn', () => {}); vc.on('log', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8'), { url: BASE + file.replace(/index\.html$/, '') + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};
      w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder; w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
      w.indexedDB = createFakeIndexedDB(idb || new Map(), {});
      w.localStorage.setItem('ace-reliability-v1', JSON.stringify(store));
      w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ 'Digiducer 333D06 USB|1': 1 }));   // Build 3.5: tap-confirmed before
      Object.entries((extra && extra.ls) || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
      Object.entries((extra && extra.ss) || {}).forEach(([k, v]) => w.sessionStorage.setItem(k, v));
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(60);
  return { w: dom.window, d: dom.window.document, errors };
}
function readZip(parts) {
  const buf = Buffer.concat(parts.map(p => Buffer.from(p.buffer ? p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) : p)));
  const e = buf.length - 22, n = buf.readUInt16LE(e + 10), files = new Map(); let o = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(o + 10), csize = buf.readUInt32LE(o + 20), nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), lo = buf.readUInt32LE(o + 42), name = buf.slice(o + 46, o + 46 + nl).toString('utf8');
    const lnl = buf.readUInt16LE(lo + 26), lel = buf.readUInt16LE(lo + 28), raw = buf.slice(lo + 30 + lnl + lel, lo + 30 + lnl + lel + csize);
    files.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw); o += 46 + nl + el + cl;
  }
  return files;
}
function csvRows(b) {
  const t = b.toString('utf8').replace(/^\ufeff/, ''), rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift(); return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}


module.exports = { load, sig, txt, typeTake, sheetRows, openPage, readZip, csvRows, sleep, waitFor, SEED, SENSOR, PHONE, SITE };
