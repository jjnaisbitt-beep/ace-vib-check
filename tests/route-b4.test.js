/* PM route, build 4 fix round (Dec 28, b3-tester list).
 *   1 B8: strong slow movement under 10 Hz is not graded on the route, as on the Vibration page (same signals, both pages);
 *     a recording the route kept reads the same when picked again with More > Use a WAV file (fix 1); both channels cut off
 *     give one number on both pages (fix 2).
 *   2 S13: a CALL ACE taken on the route reaches its spot on the Vibration tab (spot dot, trend).
 *   3 B10: storage full: the red NOT SAVED box is not covered by a toast, and the header doesn't count that machine as done.
 *   4 S2: on the sample plant the made-up SAMPLE reading is never saved into a walk as a real reading.
 *   5 S5: an input that isn't the sensor stops within about 1 s; no in/s number beside "not graded".
 *   6 One job per tab: Site map's line and "Find a machine" list carry no counts or grades; empty Route and Site map
 *     show "Open a route file" / "Open a map file" once.
 * Run: NODE_PATH=path/to/node_modules node tests/route-b4.test.js
 * Signals are made up, no customer data.
 */
'use strict';
const fs = require('fs'), path = require('path'), util = require('util');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { test, run, assert } = require('./lib/harness');
const { createFakeIndexedDB } = require('./lib/fake-idb');
const { stepFind, startWalk } = require('./lib/route-steps');

const SITE = path.resolve(__dirname, '..');
const BASE = 'https://ace.test/ace-vib-check/';
const AceVib = require(path.join(SITE, 'app/route/vib.js'));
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

const SPOTS = [{ id: 'a', name: 'SAMPLE Motor DE', hist: [] }, { id: 'b', name: 'SAMPLE Motor NDE', hist: [] }, { id: 'c', name: 'SAMPLE Pump DE', hist: [] }];
const SEED = () => ({ v: 1, sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [
  { id: 'm1', name: 'SAMPLE Furnace fan', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'A' }, spots: JSON.parse(JSON.stringify(SPOTS)) },
  { id: 'm2', name: 'SAMPLE Cooling pump', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'B' } }] }],
  current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech', company: '', phone: '' } });

async function load(query, opts) {
  opts = opts || {};
  const errors = [], idb = opts.idb || new Map(), calls = { persist: 0, wake: 0 };
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push('jsdom: ' + (e && e.message)));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  vc.on('warn', () => {}); vc.on('log', () => {});
  const state = { next: null, chunks: 0 };
  const html = fs.readFileSync(path.join(SITE, 'app/route/index.html'), 'utf8');
  const dom = new JSDOM(html, { url: BASE + 'app/route/' + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};
      w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
      Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
      w.indexedDB = createFakeIndexedDB(idb, { onError: e => errors.push('idb: ' + e.message) });
      w.localStorage.setItem('ace-reliability-v1', typeof opts.store === 'string' ? opts.store : JSON.stringify(opts.store || SEED()));
      Object.defineProperty(w.navigator, 'storage', { configurable: true, value: {
        persist: async () => { calls.persist++; return true; }, estimate: async () => (opts.full ? { usage: 90, quota: 100 } : { usage: 10, quota: 100 }) } });
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: async () => { calls.wake++; return { release: async () => {}, addEventListener() {} }; } } });
      if (opts.noMic) return;
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({
        getAudioTracks: () => [{ label: opts.label || 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }) }],
        getTracks: () => [{ stop() {} }] }) } });
      class FakeAC {
        constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node, 0), 0); }, disconnect() {} }; }
        feed(node, o) { const x = this.sig.x, x2 = this.sig.x2; if (!node.onaudioprocess || o >= x.length) return;
          const c = Float32Array.from(x.subarray(o, o + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(o, o + node.size)) : null;
          state.chunks++; node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } });
          setTimeout(() => this.feed(node, o + node.size), 2); }
      }
      w.AudioContext = FakeAC;
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(30);
  const w = dom.window, q = s => stepFind(w, s), qa = s => [...w.document.querySelectorAll(s)];
  const click = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) throw new Error('no element ' + s); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
  const setVal = (s, v) => { const e = q(s); if (!e) throw new Error('no field ' + s); e.value = v; e.dispatchEvent(new w.Event('input', { bubbles: true })); e.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const data = () => JSON.parse(w.localStorage.getItem('ace-reliability-v1'));
  const runNow = () => (data().sites[0].routes || []).find(r => !r.finished) || (data().sites[0].routes || [])[0];
  const itemOf = id => ((runNow() || {}).items || []).find(i => i.machineId === id);
  const blobs = async () => { const k = await w.AceStore.blobs.keys(); return k.filter(x => /^vib:/.test(x)).sort(); };
  const start = () => startWalk(w);
  const picked = () => (q('.rt-spot[aria-pressed="true"]') || {}).dataset;
  const toast = () => { const t = [...w.document.querySelectorAll('.ace-toast')].pop(); return t ? t.textContent : ''; };
  // Record 10 s from the bar and wait until the reading on that spot is saved.
  async function record(sig, mId, spotId) {
    state.next = sig; click('.rt-bar [data-act="rec10"]'); await sleep(20);
    if (q('.ace-sheet [data-yes]') && /Replace/.test(q('.ace-sheet h2').textContent)) click('.ace-sheet [data-yes]');
    const t0 = Date.now();
    await waitFor(() => { const it = itemOf(mId), p = it && (it.points || []).find(x => x.spotId === spotId); return p && p.vib && p.vib.t >= t0 - 50; }, 20000, 'reading on ' + spotId);
    await sleep(60);
    return (itemOf(mId).points || []).find(x => x.spotId === spotId);
  }
  return { dom, w, q, qa, click, setVal, data, runNow, itemOf, blobs, start, errors, state, picked, toast, record, calls };
}
// a 10.5 second two-channel sensor signal; k scales it (1: about 0.085 in/s; 4: CALL ACE)
const sig = (k, seconds) => { const s = AceVibLive.sampleSignal({ sr: 16000, seconds: seconds || 10.5, rpm: 1780 }); const f = k || 1; return { sr: s.sr, x: s.chs[0].map(v => v * f), x2: s.chs[1].map(v => v * f) }; };
const lv5 = v => AceVib.level5(v.overall, v.twoXoverOneX, AceVib.limitsFor({ hp: 15 }));

// a stopped machine: only a little noise on both channels (B = 1.99 x A), no running-speed peak
const quiet = () => { const n = 168000, a = new Float64Array(n), b = new Float64Array(n); let s = 5;
  for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; a[i] = 2e-6 * (s / 4294967296 - 0.5); b[i] = 1.99 * a[i]; } return { sr: 16000, x: a, x2: b }; };
const typeIn = (P, sel, v, final) => { const e = P.q(sel); e.focus(); e.value = v; e.dispatchEvent(new P.w.Event('input', { bubbles: true })); if (final) e.dispatchEvent(new P.w.Event('change', { bubbles: true })); return e; };
const routeLog = P => (P.data().sites[0].machines.find(m => m.id === 'm1').log || []).filter(e => e.tool === 'route');
const pt = (P, mId, spotId) => ((P.itemOf(mId) || {}).points || []).find(x => x.spotId === spotId);


// ---------- other pages on the same phone: the report and the vibration check ----------
async function openPage(file, query, store, extra) {
  const errors = [], vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (/Could not parse CSS|Could not load img|Not implemented/.test(e.message)) return; errors.push('jsdom: ' + e.message); });
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' '))); vc.on('warn', () => {}); vc.on('log', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8'), { url: BASE + file.replace(/index\.html$/, '') + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};
      w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
      w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
      w.indexedDB = createFakeIndexedDB(new Map(), {});
      w.localStorage.setItem('ace-reliability-v1', JSON.stringify(store));
      if (extra) extra(w);
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(40);
  const w = dom.window;
  return { w, d: w.document, $: id => w.document.getElementById(id), errors, data: () => JSON.parse(w.localStorage.getItem('ace-reliability-v1')) };
}
const txt = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const FINE = /No issues found|was fine|running normally\. No action|No action is needed|No action needed/i;
// Finish the open route from Review (the Finish question, if any, answered yes).
async function finish(P) {
  P.click('.rt-top [data-act="review"]'); await sleep(30);
  P.click('[data-act="finish"]'); await sleep(40);
  if (P.q('.ace-sheet [data-yes]')) { P.click('.ace-sheet [data-yes]'); await sleep(60); }
}

const VD = require(path.join(SITE, 'app/shared/vib-data.js'));
const pick = (P, sel, v) => { const e = P.q(sel); e.value = v; e.dispatchEvent(new P.w.Event('change', { bubbles: true })); };
const sheetH = P => txt(P.q('.ace-sheet h2'));
const closeSheet = P => { const b = P.q('.ace-sheet [data-close]'); if (b) P.click(b); };


// a stopped machine picking up a neighbour through the floor: a clean 29.6 Hz line at about 0.015 in/s rms (GOOD), both channels
const ambient = (seed, ips) => { const sr = 16000, n = 168000, a = new Float64Array(n), b = new Float64Array(n), f = 29.6, ag = (ips || 0.015) * Math.SQRT2 * 2 * Math.PI * f / 386.09; let s = seed || 7;
  for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; a[i] = ag * Math.sin(2 * Math.PI * f * i / sr) / 115.6 + 2e-6 * (s / 4294967296 - 0.5); b[i] = 1.99 * a[i]; } return { sr, x: a, x2: b }; };

// ---------- tests ----------

// ---------- 1: B8 and accuracy fixes 1 and 2, through both real pages (tests/lib/known-signal-route.js) ----------
const L = require('./lib/known-signal-route');
const hf = (gPk, f) => ({ f, v: gPk * L.G_IN / (2 * Math.PI * f) / Math.SQRT2 });
const both = async (parts, o) => { const chs = L.channels(L.signal({ parts, noiseG: 0.003 }), { input: 'AB' }); return [await L.runVibration(L.ROOT, chs, o), await L.runRoute(L.ROOT, chs, o)]; };
test('1 B8: a 7 Hz shake of 0.20 in/s (1780 RPM): NO READING (slow) on both pages, never GOOD', async () => {
  const [a, b] = await both([{ f: 7, v: 0.20 }, { f: 1780 / 60, v: 0.02 }], { rpm: 1780 });
  assert.equal(a.ungraded, 'slow', 'Vibration page: ' + a.word); assert.equal(b.ungraded, 'slow', 'route: ' + b.word);
  assert.match(b.warn, /Strong slow movement below 10 Hz/);
}, { timeout: 90000 });
// Build 3.4 (input audit G): a machine whose speed is under 600 RPM is now 'range' (below this check's range, needs 2 to 1000 Hz)
// before the slow-movement rule looks at it, and the Vibration page no longer asks whether the bare 5 Hz line is running. This test
// encoded 'slow' and the running question; it now checks the same thing the new way: not graded, never GOOD, on both pages.
test('1 B8: a 300 RPM machine shaking 0.30 in/s: NO READING (below this check\'s range) on both pages, never GOOD', async () => {
  const [a, b] = await both([{ f: 5, v: 0.30 }, { f: 120, v: 0.02 }], { rpm: 300 });
  assert.equal(a.ungraded, 'range', 'Vibration page: ' + a.word); assert.equal(b.ungraded, 'range', 'route: ' + b.word);
  // the bare 5 Hz line with nothing else: no question first, and never GOOD
  const [c, d] = await both([{ f: 5, v: 0.30 }], { rpm: 300 });
  assert.ok(!/^(GOOD|OKAY)$/.test(c.word) && !/^(GOOD|OKAY)$/.test(d.word), c.word + ' / ' + d.word); assert.equal(c.ungraded, 'range'); assert.equal(d.ungraded, 'range');
}, { timeout: 120000 });
test('1 B8: the line moves where the Vibration page moves it: 9.8 Hz not graded, 10.2 Hz graded the same on both', async () => {
  for (const [f, slow] of [[9.8, true], [10.2, false]]) {
    const [a, b] = await both([{ f, v: 0.15 }, { f: 120, v: 0.02 }], { rpm: Math.round(f * 60) });
    assert.equal(!!a.ungraded, slow, f + ' Hz Vibration page ' + a.word); assert.equal(!!b.ungraded, slow, f + ' Hz route ' + b.word);
    if (!slow) { assert.equal(a.word, b.word); assert.ok(Math.abs(a.overall - b.overall) < 0.003); }
  }
}, { timeout: 120000 });
test('1 fix 1: a recording reopened with the route\'s WAV file button reads the level it was taken at (route\'s own, and the Vibration page\'s)', async () => {
  const g = L.signal({ parts: [{ f: 29.5, v: 0.1 }], noiseG: 0.003 }), o = { rpm: 1770 };
  const live = await L.runVibration(L.ROOT, L.channels(g, { input: 'AB' }), o), rt = await L.runRoute(L.ROOT, L.channels(g, { input: 'AB' }), o);
  assert.ok(Math.abs(rt.overall - 0.1) < 0.003, 'taken: ' + rt.overall);
  for (const [k, wav] of [['route', rt.wav], ['vibration', live.wav]]) { const r = await L.importRoute(L.ROOT, wav, o); assert.ok(Math.abs(r.overall - 0.1) < 0.003, k + ' recording reopened on the route reads ' + r.overall); assert.equal(r.word, rt.word); }
}, { timeout: 90000 });
test('1 fix 2: both channels cut off: the same number and grade on both pages', async () => {
  const [a, b] = await both([{ f: 29.5, v: 0.1 }, hf(170, 900)], { rpm: 1770 });
  assert.equal(a.word, 'CALL ACE'); assert.equal(b.word, 'CALL ACE');
  assert.ok(Math.abs(a.overall - b.overall) <= 0.02 * Math.max(a.overall, b.overall), a.overall + ' vs ' + b.overall);
}, { timeout: 90000 });

// ---------- 2: S13 ----------
// A spot with a GOOD sensor history on the Vibration page, then a CALL ACE on the route at that spot.
const S13_SEED = () => { const d = SEED(), m = d.sites[0].machines[0], day = 86400000, t0 = Date.now() - 3 * day;
  m.spots[0].hist = [0, 1, 2].map(k => ({ t: t0 + k * day, level: 1, mode: 'sensor', val: 0.027 })); m.spots[0].last = Object.assign({}, m.spots[0].hist[2]);
  m.log = m.spots[0].hist.map(h => ({ t: h.t, tool: 'vib', level: 1, text: 'SAMPLE Motor DE: GOOD', data: { spot: 'a', spotName: 'SAMPLE Motor DE', mode: 'sensor', value: 0.027, unit: 'in/s' } }));
  return d; };
test('2 S13: a route CALL ACE shows on its spot in the Vibration tab (dot and trend), not a green dot and "Steady" [passes once builds/b4-route-s13.patch is in CHECK\'s files]', async () => {
  const P = await load('', { store: S13_SEED() });
  P.start();
  const p = await P.record(sig(4), 'm1', 'a');
  assert.equal(p.vib.level5, 5, 'CALL ACE on the route');
  const d = P.data(); P.w.close();
  const V = await openPage('app/vibration/index.html', '?m=m1', d, w => { w.URL.createObjectURL = () => 'blob:fake'; });
  await waitFor(() => V.$('check') && !V.$('check').hidden, 5000, 'check screen');
  const chip = V.d.querySelector('#spots .chip[data-i="0"] .dot');
  assert.ok(chip && chip.classList.contains('L5'), 'spot dot is CALL ACE, not GOOD: ' + (chip && chip.className));
  const head = txt(V.$('cNow'));
  assert.doesNotMatch(head, /Steady/, 'the trend is not Steady after a jump from 0.027 to CALL ACE: ' + head);
  const S = V.w.AceStore, m = S.machine('m1');
  assert.equal(S.spotLast(m, 'a').level, 5, 'spotLast is the route reading');
  V.w.close();
});

// ---------- 3: B10 ----------
test('3 B10: storage full: the red NOT SAVED box shows with no toast over it, and the header does not count the machine as done', async () => {
  const P = await load(''); P.start(); await sleep(20);
  const Sp = P.w.Storage.prototype, real = Sp.setItem;
  Sp.setItem = function () { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
  P.state.next = sig(4); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.w.document.querySelector('[data-notsaved]'), 20000, 'NOT SAVED');
  await sleep(400);
  const box = P.w.document.querySelector('[data-notsaved]');
  assert.match(box.textContent, /NOT SAVED\. This phone is full/);
  assert.ok(box.classList.contains('warn') && box.getAttribute('role') === 'alert', 'red alert box');
  // No toast over it: the route adds none, and the store's own "out of space" toast is taken down once the box shows.
  const toasts = [...P.w.document.querySelectorAll('.ace-toast')].map(t => t.textContent);
  assert.deepEqual(toasts, [], 'no toast over the box');
  assert.ok(box.hasAttribute('data-toast-clear'), 'a later toast moves clear of the box');
  assert.equal(txt(P.q('[data-done]')), '0', 'header: 0 done');
  assert.equal(P.w.document.querySelectorAll('.rt-segs i.did').length, 0, 'no done segment');
  // once a save goes through, the reading is kept and the machine counts
  Sp.setItem = real; P.w.AceStore.save(); P.w.AceRoute.render(); await sleep(40);
  assert.equal(P.q('[data-notsaved]'), null, 'the box goes once it is saved');
  // Build 3.7.1: with spots of its own still to record the machine is not counted done (the Review lists it under Still to do); with none left it is.
  const S = P.w.AceStore, own = S.machine('m1').spots; assert.ok(own.length > 1, 'the test machine has more than one spot');
  assert.equal(txt(P.q('[data-done]')), '0', 'a spot is still to record');
  const rec = S.currentSite().routes[0].items[0].points.find(x => x && x.vib).id; S.updateMachine('m1', { spots: own.filter(x => x.id === rec) }); P.w.AceRoute.render(); await sleep(40);
  assert.equal(txt(P.q('[data-done]')), '1', 'counted once saved with no spot left');
  P.w.close();
});

// ---------- 4: S2 ----------
// The sample plant as the app saves it (app/demo/demo.js), made in a bare window.
async function samplePlant() {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/app/demo/', runScripts: 'dangerously' }), w = dom.window, rd = f => fs.readFileSync(path.join(SITE, f), 'utf8');
  w.TextEncoder = util.TextEncoder; w.eval(rd('app/shared/store.js'));
  const keep = new Map(); w.AceStore.blobs = { put: (k, v) => { keep.set(k, v); return Promise.resolve(); }, get: k => Promise.resolve(keep.get(k)), del: k => { keep.delete(k); return Promise.resolve(); }, keys: () => Promise.resolve([...keep.keys()]) };
  w.eval(rd('app/route/vib.js')); w.eval(rd('app/demo/demo.js')); w.AceStore.load(); await w.AceDemo.load();
  const out = w.localStorage.getItem('ace-reliability-v1'); w.close(); return out;
}
test('4 S2: on the sample plant the made-up reading the route plays is kept marked SAMPLE on the tile, the status, the toast and Review', async () => {
  const P = await load('', { store: await samplePlant() });
  assert.ok(P.w.AceStore.currentSite().demo, 'the sample plant is open');
  P.start(); await sleep(40);
  const mId = P.w.AceRoute.st.mId, t0 = Date.now(); assert.ok(mId, 'on a machine');
  P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => { const it = P.itemOf(mId); return it && (it.points || []).some(p => p.vib && p.vib.t >= t0); }, 30000, 'sample reading');
  await sleep(80);
  const it = P.itemOf(mId), p = it.points.find(x => x.vib && x.vib.t >= t0);
  assert.equal(p.vib.sample, true, 'kept as a sample');
  assert.match(p.vib.file || '', /^SAMPLE/);
  assert.ok(P.q('.rt-vib .rt-sample, .rt-res .rt-sample'), 'the reading tile says SAMPLE');
  assert.match(P.toast(), /SAMPLE reading \(made up, not measured\)/, 'the toast says SAMPLE: ' + P.toast());
  // Build 3.5: the route opens on Boiler feed pump 2, the marketing page's pump, which plays its CALL ACE (0.214, mostly 2x).
  assert.equal(P.w.AceStore.machine(mId).name, 'Boiler feed pump 2', 'the route opens on the marketing page\'s pump');
  assert.equal(it.status, 'ALERT', 'the sample machine plays a CALL ACE (0.214)'); assert.ok(it.autoSet && !it.picked);
  P.click('.rt-rail [data-step="status"]'); await sleep(30); assert.ok(P.q('[data-say] [data-sample]'), 'the status set by it says SAMPLE');
  P.click('.rt-top [data-act="review"]'); await sleep(40);
  assert.ok(P.q('[data-sample-note]'), 'Review says some readings are made up');
  assert.match(txt(P.w.document.querySelector('main')), /SAMPLE reading, made up/, 'its Review row says SAMPLE');
  P.w.close();
}, { timeout: 60000 });

// ---------- 5: S5 ----------
// A one-channel input named like a laptop's own microphone, hearing an ordinary hum (the tester's "2.139 in/s rms").
const micHum = () => { const sr = 16000, n = 168000, x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = 0.05 * Math.sin(2 * Math.PI * 120 * i / sr) + 0.01 * Math.sin(2 * Math.PI * 333 * i / sr); return { sr, x }; };
test('5 S5: an input that is not the sensor stops about a second in, says so, saves nothing; Record anyway shows NO READING with no in/s number', async () => {
  const P = await load('', { label: 'MacBook Pro Microphone' }); P.start(); await sleep(20);
  P.state.chunks = 0; P.state.next = micHum(); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => /Nothing was saved/.test((P.w.document.querySelector('[data-recmsg]') || {}).textContent || ''), 15000, 'stopped');
  const secs = P.state.chunks * 4096 / 16000;
  assert.ok(secs < 2.2, 'stopped after ' + secs.toFixed(2) + ' s of sound (0.5 s lead + about 1 s)');
  assert.match(P.q('[data-recmsg]').textContent, /isn't the sensor/);
  assert.ok(P.q('[data-act="rec-anyway"]'), 'Record anyway offered');
  assert.ok(!(pt(P, 'm1', 'a') || {}).vib, 'nothing saved');
  P.state.next = micHum(); P.click('[data-act="rec-anyway"]');
  await waitFor(() => (pt(P, 'm1', 'a') || {}).vib, 20000, 'kept'); await sleep(60);
  const v = pt(P, 'm1', 'a').vib; assert.equal(v.ungraded, 'mic');
  const tile = P.q('.rt-vib .rt-res'); assert.ok(tile, 'tile');
  assert.match(txt(tile), /NO READING/); assert.doesNotMatch(txt(tile), /in\/s/, 'no in/s number beside it: ' + txt(tile));
  assert.match(txt(P.q('.rt-vib .rt-warn')), /microphone|not the sensor/i);
  P.w.close();
});
test('5 S5: the sensor itself (named "Default", its two channels in ratio) is not stopped', async () => {
  const P = await load('', { label: 'Default' }); P.start(); await sleep(20);
  const p = await P.record(sig(1), 'm1', 'a');
  assert.ok(!p.vib.ungraded && p.vib.level5 > 0, 'graded');
  P.w.close();
});
test('5 B8: a slow-movement reading on the route tile says NO READING with no in/s number', async () => {
  const P = await load(''); P.start(); await sleep(20);
  const sr = 16000, n = 168000, a = new Float64Array(n), b = new Float64Array(n), G = 386.09, amp = (v, f) => v * Math.SQRT2 * 2 * Math.PI * f / G;
  for (let i = 0; i < n; i++) { const t = i / sr, g = amp(0.20, 7) * Math.sin(2 * Math.PI * 7 * t) + amp(0.02, 29.67) * Math.sin(2 * Math.PI * 29.67 * t); a[i] = g / 115.6; b[i] = g / 58.1; }
  const p = await P.record({ sr, x: a, x2: b }, 'm1', 'a');
  assert.equal(p.vib.ungraded, 'slow');
  const tile = P.q('.rt-vib .rt-res'); assert.match(txt(tile), /NO READING/); assert.doesNotMatch(txt(tile), /in\/s|GOOD/);
  P.w.close();
});

// ---------- 6: one job per tab ----------
const EMPTY = () => ({ v: 1, sites: [{ id: 's1', name: 'My machines', machines: [] }], current: { site: 's1' }, settings: {} });
const countBtn = (d, re) => [...d.querySelectorAll('button, a')].filter(b => !b.closest('.mo-ghost') && re.test(txt(b))).length;
test('6: empty app: Route shows "Open a route file" once, Site map shows "Open a map file" once', async () => {
  const P = await load('', { store: EMPTY() });
  assert.equal(countBtn(P.w.document, /^Open a route file$/), 1, 'route: ' + countBtn(P.w.document, /^Open a route file$/));
  assert.ok(P.q('[data-act="help"]'), 'How it works stays');
  P.w.close();
  const M = await openPage('app/sitemap/index.html', '', EMPTY());
  await sleep(60);
  assert.equal(countBtn(M.d, /^Open a map file/), 1, 'site map: ' + countBtn(M.d, /^Open a map file/));
  M.w.close();
  // a site with machines still offers both, once each
  const Q = await load('');
  assert.equal(countBtn(Q.w.document, /^Open a route file$/), 1);
  Q.w.close();
});
test('6: Site map: the line under the map has no machine count; "Find a machine" rows are names and places only, a tap opens the machine', async () => {
  const d = SEED(); d.sites[0].machines[0].location = 'SAMPLE Line 1'; d.sites[0].machines[0].spots[0].last = { t: Date.now() - 3600e3, level: 5, mode: 'sensor', val: 0.4 };
  const M = await openPage('app/sitemap/index.html', '', d);
  await sleep(60);
  assert.doesNotMatch(txt(M.d.querySelector('.sm-sum')), /\d/, 'no count: ' + txt(M.d.querySelector('.sm-sum')));
  const rows = [...M.d.querySelectorAll('.sm-list [data-m]')];
  assert.equal(rows.length, 2);
  rows.forEach(r => { assert.ok(!r.querySelector('.dot, .lv, svg.lvl, .sr-only'), 'no grade icon'); assert.doesNotMatch(txt(r), /GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE|NOT CHECKED/); });
  assert.match(txt(rows.find(r => r.dataset.m === 'm1')), /SAMPLE Furnace fan.*SAMPLE Line 1/);
  rows.find(r => r.dataset.m === 'm1').dispatchEvent(new M.w.MouseEvent('click', { bubbles: true })); await sleep(60);
  const sh = M.d.querySelector('.ace-sheet'); assert.ok(sh && /SAMPLE Furnace fan/.test(txt(sh)), 'the machine opens');
  M.w.close();
});

run();
