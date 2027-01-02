/* Known-signal helpers, copied from validation-prep/tests/lib.js (Dec 28) for the app's own tests; only the paths and exports differ.
 * Validation helpers. Nothing here is loaded by the app.
 *
 * Runs a made-up signal of KNOWN velocity through the app's real pages (Vibration page and PM route) in jsdom, in either
 * version of the app, and reads back what the page stored. Only the sensor, the operating system and the browser's audio
 * input are simulated; every line that turns samples into a number and a grade is the app's own.
 *
 *   signal({ parts:[{f, v}], noiseG, ... })      -> acceleration in g, Float64Array. v = in/s RMS (the known answer)
 *   channels(g, { sr, fsA, fsB, input })         -> what reaches the browser, [ch0] or [ch0, ch1]
 *     input: 'AB' both | 'BA' both, swapped | 'A' only A | 'B' only B | 'mix' (A+B)/2 in one channel | 'copy' A twice
 *            'gain2' A only, doubled by an input gain
 *   runVibration(site, chs, o) / runRoute(site, chs, o)    -> { overall, level, word, fsG, scale, ungraded, warn, wav }
 *   importVibration / openSent / importRoute (site, wavArrayBuffer, o)   the three ways to feed a file back in
 */
'use strict';
const fs = require('fs'), path = require('path'), util = require('util');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const HERE = path.resolve(__dirname, '..', '..'), ROOT = path.resolve(process.env.SITE || HERE);   // SITE=path runs another copy of the app
const { createFakeIndexedDB } = require(path.join(HERE, 'tests/lib/fake-idb'));
const { stepFind, startWalk } = require(path.join(HERE, 'tests/lib/route-steps'));
const BASE = 'https://ace.test/ace-vib-check/';
const G_IN = 386.0886, FS_A = 100 / 0.8647, FS_B = 100 / 1.7205;   // datasheet DS-0269, unrounded: 115.65 g and 58.12 g
const WORD = ['not graded', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];

function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r) { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
// The angle is computed fresh for every sample (no running sum), so this generator shares no code or rounding with the app's tests.
function signal(o) {
  const sr = o.sr || 48000, n = Math.round(sr * (o.sec || 10)), x = new Float64Array(n), r = rng(o.seed || 7);
  for (let i = 0; i < n; i++) { let g = 0; const t = i / sr;
    for (const p of o.parts || []) g += p.v * Math.SQRT2 * 2 * Math.PI * p.f / G_IN * Math.cos(2 * Math.PI * ((p.f * t) % 1) + (p.ph || 0.3));
    if (o.noiseG) g += o.noiseG * gauss(r);
    x[i] = g; }
  return x;
}
const clip = v => v > 1 ? 1 : v < -1 ? -1 : v;
function quant(x, bits) { const q = Math.pow(2, bits - 1); return x.map(v => Math.max(-1, Math.min((q - 1) / q, Math.round(v * q) / q))); }
function channels(g, o) {
  o = o || {}; const a = g.map(v => clip(v / (o.fsA || FS_A))), b = g.map(v => clip(v / (o.fsB || FS_B))), bits = o.bits || 24;
  const k = { AB: () => [a, b], BA: () => [b, a], A: () => [a], B: () => [b], mix: () => [a.map((v, i) => (v + b[i]) / 2)], copy: () => [a, a.slice()], gain2: () => [a.map(v => clip(2 * v))] }[o.input || 'AB'];
  return k().map(x => quant(x, bits));
}

function loaderFor(site) {
  return new (class extends ResourceLoader { fetch(url) {
    if (url.startsWith(BASE)) { const f = path.join(site, decodeURIComponent(new URL(url).pathname.slice('/ace-vib-check/'.length))); if (fs.existsSync(f) && fs.statSync(f).isFile()) return Promise.resolve(fs.readFileSync(f)); }
    return Promise.resolve(Buffer.from('')); } })();
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 30000)) { const v = await fn(); if (v) return v; await sleep(8); } throw new Error('timed out waiting for ' + what); }

async function open(site, page, o) {
  const errors = [], vc = new VirtualConsole(), st = { chs: null, sr: 48000 };
  vc.on('jsdomError', e => errors.push(String(e && e.message))); vc.on('error', (...a) => errors.push(a.join(' ')));
  const hp = o.hp === undefined ? 5 : o.hp;
  const seed = { v: 1, sites: [{ id: 's1', name: 'Test site', machines: [{ id: 'm1', name: 'Machine 1', type: 'motor', hp, rpm: o.rpm || '', log: [], spots: [{ id: 'sp1', name: 'Motor', hist: [] }] }] }], current: { site: 's1' }, settings: { who: 'Tester' }, vib: Object.assign({ mode: 'sensor', fsG: 115.6 }, o.vib) };
  const dom = new JSDOM(fs.readFileSync(path.join(site, 'app', page, 'index.html'), 'utf8'), { url: BASE + 'app/' + page + '/' + (page === 'vibration' ? '?m=m1' : ''), runScripts: 'dangerously', resources: loaderFor(site), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = () => {}; w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
      w.navigator.canShare = () => true; w.navigator.share = async d => { st.shared = d; };
      Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => k in t ? t[k] : k === 'measureText' ? s => ({ width: String(s).length * 6 }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : k === 'createImageData' ? (W, H) => ({ data: new Uint8ClampedArray(Math.max(1, W * H * 4)) }) : () => {}, set: (t, k, v) => { t[k] = v; return true; } });
      w.HTMLCanvasElement.prototype.toBlob = cb => setTimeout(() => cb(null), 0);
      w.indexedDB = createFakeIndexedDB(new Map(), { onError: () => {} });
      w.localStorage.setItem('ace-reliability-v1', JSON.stringify(seed));
      if (o.monoKey) w.localStorage.setItem('ace-vib-one-channel-fs', String(o.monoKey));
      // Build 3.5: this input passed the quick tap test before (tests/tap-test.test.js covers the test), so one channel is graded as before.
      if (!o.noTap) w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ [(o.label || 'Digiducer 333D06 USB') + '|1']: 1 }));
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => [], getUserMedia: async c => { st.asked = c; return {
        getAudioTracks: () => [{ label: o.label || 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: st.chs.length }) }], getTracks: () => [{ stop() {} }] }; } } });
      // Web Audio's own channel rules for a node that asks for one channel of a two-channel input: (left + right) / 2.
      w.AudioContext = class { constructor() { this.sampleRate = st.sr; this.destination = {}; } resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size, nIn) { return { size, nIn, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { return { connect: node => setTimeout(() => feed(node, 0), 0), disconnect() {} }; } };
      const feed = (node, at) => { const c = st.chs, n = c[0].length; if (!node.onaudioprocess || at >= n) return;
        const cut = c.map(x => Float32Array.from(x.subarray(at, at + node.size))), out = node.nIn === 1 && cut.length > 1 ? [cut[0].map((v, i) => 0.5 * (v + cut[1][i]))] : cut;
        node.onaudioprocess({ inputBuffer: { numberOfChannels: out.length, getChannelData: i => out[i] || out[0] } });
        setTimeout(() => feed(node, at + node.size), 0); };
    } });
  await new Promise(r => dom.window.document.readyState === 'complete' ? r() : dom.window.addEventListener('load', r));
  await sleep(30);
  // Both pages stop a recording by the clock after 2 s cut off or silent, in the one live view they share. Sound is fed here faster than
  // it plays, so whether that stop comes first depends on the computer. o.noLiveStop leaves it out, as Record anyway does.
  if (o.noLiveStop && dom.window.AceLiveMoment) { const M = dom.window.AceLiveMoment, c = M.create; M.create = (h, q) => c.call(M, h, Object.assign({}, q, { onBad: null })); }
  const w = dom.window; return { w, st, errors, $: id => w.document.getElementById(id), store: () => JSON.parse(w.localStorage.getItem('ace-reliability-v1')), close: () => {} }   /* closing a page with work still queued throws; scripts exit at the end instead */;
}
// The page throws away the first half second, so put that much in front.
const lead = (chs, sr) => { const n = Math.round(sr / 2); return chs.map(x => { const y = new Float64Array(x.length + n); y.set(x.subarray(0, n), 0); y.set(x, n); return y; }); };
const readBlob = (w, b) => new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(Uint8Array.from(new Uint8Array(fr.result)).buffer); fr.readAsArrayBuffer(b); });
const shown = p => (p.$('rMic') && !p.$('rMic').hidden ? p.$('rMic').textContent : '');

// The quick tap test, when it comes up: skipped.
const skipTap = w => { const b = w.document.querySelector('[data-tap-skip]'); if (b && !b.hidden) b.click(); };
async function vibResult(p) {
  // Build 4 (S5): input that isn't the sensor stops at once ("doesn't look like the sensor", "own microphone"): stopped, nothing saved.
  await until(() => { skipTap(p.w); return p.$('res') && !p.$('res').hidden || /isn't saved|Almost no|No signal|doesn't look like the sensor|own microphone/.test(p.$('noMic') ? p.$('noMic').textContent : '') || p.w.document.querySelector('.askq'); }, 60000, 'vibration result');
  const s = p.store().sites[0].machines[0].spots[0], h = (s.hist || []).slice(-1)[0] || {}, d = p.$('rDetail') ? p.$('rDetail').textContent : '', num = p.$('rNum') ? p.$('rNum').textContent : '';
  const out = { overall: h.val == null ? (/in\/s/.test(num) ? parseFloat(num) : null) : h.val, level: h.level == null ? null : Number(h.level), ungraded: h.ungraded || '', scale: /scale not confirmed/.test(d) ? 'none' : 'ok', warn: shown(p), detail: d, asked: !!p.w.document.querySelector('.askq'), wav: null, meta: null };
  out.stopped = p.$('res').hidden && !out.asked ? (p.$('noMic') && p.$('noMic').dataset.kind) || 'stopped' : '';
  out.word = out.asked ? 'asks if running' : out.stopped ? 'stopped: ' + out.stopped : WORD[out.level || 0];
  return out;
}
async function runVibration(site, chs, o) {
  o = o || {}; const p = await open(site, 'vibration', o); p.st.sr = o.sr || 48000; p.st.chs = lead(chs, p.st.sr);
  await until(() => p.$('check') && !p.$('check').hidden, 5000, 'check screen'); p.$('goBtn').click();
  if (o.running) { await until(() => p.w.document.querySelector('.askq') || !p.$('res').hidden || (p.$('noMic') && p.$('noMic').dataset.kind), 60000, 'question'); const a = p.w.document.querySelector('.askq [data-on]'); if (a) { a.click(); const y = p.w.document.querySelector('.askq [data-yes]'); if (y) y.click(); await sleep(600); await until(() => !p.w.document.querySelector('.askq'), 5000, 'the question closing'); } }
  const r = await vibResult(p);
  try { await until(async () => (await p.w.AceStore.blobs.keys()).some(k => /^vibrec:/.test(k)), 1500, 'recording'); const k = (await p.w.AceStore.blobs.keys()).filter(x => /^vibrec:/.test(x)).pop();
    r.wav = await readBlob(p.w, await p.w.AceStore.blobs.get(k)); r.meta = p.w.AceVib.readMeta(r.wav); r.fsG = r.meta && r.meta.fsG; } catch (e) { /* the live version keeps no recording */ }
  if (o.send) { p.$('sendBtn').click(); await until(() => p.st.shared, 15000, 'share sheet'); const f = [...p.st.shared.files].find(x => /\.wav$/.test(x.name)); r.sent = await readBlob(p.w, f); }
  r.asked1 = p.st.asked && p.st.asked.audio.channelCount; p.close(); return r;
}
async function importVibration(site, wav, o) {
  const p = await open(site, 'vibration', o || {}); p.st.chs = [new Float64Array(4)]; await until(() => p.$('check') && !p.$('check').hidden, 5000, 'check screen');
  await p.$('pick').onchange({ target: { files: [{ name: 'a.wav', arrayBuffer: async () => new Uint8Array(wav).buffer }], value: '' } }); const r = await vibResult(p); p.close(); return r;
}
async function runRoute(site, chs, o) {
  o = o || {}; const p = await open(site, 'route', o); p.st.sr = o.sr || 48000; p.st.chs = lead(chs, p.st.sr); const R = p.w.AceRoute;
  let run; if (p.w.document.querySelector('[data-act="start"]')) startWalk(p.w);
  run = await until(() => R.activeRun(p.w.AceStore.currentSite()), 5000, 'route start');
  if (o.file) await R.addVibration({ runId: run.id, mId: 'm1', spotId: 'sp1', rpm: o.rpm || null, fsG: o.pFs }, { name: 'a.wav', arrayBuffer: async () => new Uint8Array(o.file).buffer, size: o.file.byteLength });
  else { let b = stepFind(p.w, '.rt-bar [data-act="rec10"]');
    if (!b) { p.w.document.querySelector('[data-act="vib"]').dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); b = await until(() => p.w.document.querySelector('.ace-sheet [data-rec]'), 3000, 'Record button'); }   // the live version
    b.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); }
  let bad = ''; const it = await until(() => { skipTap(p.w); const m = /(own microphone|isn't the sensor|Almost no signal|too strong)[^]*Nothing was saved/.exec(p.w.document.querySelector('main') ? p.w.document.querySelector('main').textContent : ''); if (m) { bad = { 'own microphone': 'phone', "isn't the sensor": 'other', 'Almost no signal': 'quiet', 'too strong': 'signal-strong' }[m[1]]; return { stopped: 1 }; }
    const a = p.w.document.querySelector('.ace-sheet [data-yes]'); if (a && /stopped\?/.test(a.closest('.ace-sheet').textContent)) { if (!o.running) return { asked: true }; a.click(); }
    const i = ((p.store().sites[0].routes || [])[0] || { items: [] }).items[0]; return i && (i.vib || (i.points || [])[0]) ? i : null; }, 60000, 'route reading');
  if (bad) { p.close(); return { stopped: bad, overall: null, level: null, ungraded: '', word: 'stopped: ' + bad }; }
  if (it.asked) { p.close(); return { asked: true, overall: null, level: null, ungraded: '', word: 'asks if running' }; }
  const v = it.vib, r = { overall: v.overall, level: v.level5 == null ? null : v.level5, ungraded: v.ungraded || '', fsG: v.fsG, scale: v.scale, warn: [v.scaleWarn, v.micWarn].filter(Boolean).join(' '), status: it.status, wav: null };
  r.word = v.ungraded ? WORD[0] : v.level5 == null ? v.level : WORD[v.level5];
  if (v.wav) { r.wav = await readBlob(p.w, await p.w.AceStore.blobs.get(v.wav)); r.meta = p.w.AceVib.readMeta(r.wav); } p.close(); return r;
}
const importRoute = (site, wav, o) => runRoute(site, [new Float64Array(4)], Object.assign({}, o, { file: wav }));
async function openSent(site, wav, o) {
  const p = await open(site, 'vibration', o || {}); p.st.chs = [new Float64Array(4)];
  await until(() => p.$('check') && !p.$('check').hidden, 5000, 'check screen'); const inp = p.$('openPick');
  await inp.onchange({ target: { files: [{ name: 'a.wav', arrayBuffer: async () => new Uint8Array(wav).buffer }], value: '' } });
  await until(() => !p.$('res').hidden, 20000, 'sent reading'); const t = p.$('rNum').textContent, r = { overall: /in\/s/.test(t) ? parseFloat(t) : null, word: p.$('rWord').textContent, detail: p.$('rDetail').textContent }; p.close(); return r;
}
module.exports = { ROOT, FS_A, FS_B, G_IN, WORD, rng, gauss, signal, channels, runVibration, runRoute, importVibration, importRoute, openSent, open, until, sleep, lead, readBlob, vibResult };
