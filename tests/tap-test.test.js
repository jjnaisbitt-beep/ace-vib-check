/* The quick tap test (Build 3.5): one channel from an input named like the sensor ("USB Audio Device") or with no name can't be told
 * from a USB headset or sound card by the data. Before its first reading is graded, the tech taps the sensor; no tap (room noise, a
 * hum, a skip) keeps the reading but leaves it ungraded ('tap'); a tap passes, is remembered for that input on this device, and the
 * reading is graded as before. Two-channel sensor input, the sample plant and the preview's made-up sensor never see the step.
 * Covers the PM route (app/route) and the Vibration tab (app/vibration), plus the detector on its own.
 * Run: NODE_PATH=path/to/node_modules node tests/tap-test.test.js
 * Signals are made up (AceVibLive.sampleSignal, seeded noise, a decaying 2.5 kHz knock for the tap). No customer data.
 */
'use strict';
const fs = require('fs'), path = require('path'), util = require('util');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { test, run, assert } = require('./lib/harness');
const { createFakeIndexedDB } = require('./lib/fake-idb');
const { startWalk, stepFind } = require('./lib/route-steps');

const SITE = path.resolve(__dirname, '..');
const BASE = 'https://ace.test/ace-vib-check/';
const T = require(path.join(SITE, 'app/shared/tap-test.js'));
const { AceVibLive } = require(path.join(SITE, 'app/shared/vib-live.js'));
const TAP_WORDS = "Couldn't confirm the sensor (the tap didn't come through), so this reading isn't graded. Check the plug and try the tap again.";
const SKIP_WORDS = "Couldn't confirm the sensor (the tap check was skipped), so this reading isn't graded. Check the plug and try the tap again.";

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
async function waitFor(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 15000)) { if (await fn()) return; await sleep(5); } throw new Error('timed out waiting for ' + (what || 'condition')); }

// ---------- signals (the probe's, plus a tap) ----------
const SR = 16000;
function noise(sr, secs, amp, seed) { let s = seed || 7; const n = Math.round(sr * secs), x = new Float32Array(n); let lp = 0;
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; const w = (s / 0x7fffffff) * 2 - 1; lp = 0.9 * lp + 0.1 * w;
    x[i] = amp * (w * 0.5 + lp * 2 + 0.3 * Math.sin(2 * Math.PI * 120 * i / sr)); } return x; }
const room = secs => noise(SR, secs, 0.02, 3);
function hum(secs) { const x = noise(SR, secs, 0.005, 5); for (let i = 0; i < x.length; i++) x[i] += 0.05 * Math.sin(2 * Math.PI * 29.6 * i / SR) + 0.02 * Math.sin(2 * Math.PI * 59.2 * i / SR); return x; }
// One channel of the made-up sensor (channel A), as a tablet that passes only one channel would send it.
const sensor1 = (secs, k) => { const s = AceVibLive.sampleSignal({ sr: SR, seconds: secs, rpm: 1780 }); return Float32Array.from(s.chs[0], v => v * (k || 1)); };
const sensor2 = secs => { const s = AceVibLive.sampleSignal({ sr: SR, seconds: secs, rpm: 1780 }); return { sr: SR, x: s.chs[0], x2: s.chs[1] }; };
// A finger tap on the sensor: a short knock that rings the mount at 2.5 kHz and dies away in a few ms (peak 0.05 of full scale,
// about 6 g on channel A).
function tap(x, at, amp) { const i0 = Math.round(at * SR); for (let i = 0; i < Math.round(0.03 * SR) && i0 + i < x.length; i++) { const t = i / SR; x[i0 + i] += (amp || 0.05) * Math.exp(-t / 0.002) * Math.sin(2 * Math.PI * 2500 * t); } return x; }
const hitsIn = x => { const d = T.detector(SR); for (let o = 0; o < x.length; o += 4096) d.push(x.subarray(o, o + 4096)); return d.hits; };

// ---------- the detector ----------
test('detector: room noise, a steady hum, silence and a running machine are not taps', () => {
  assert.equal(hitsIn(room(8)).length, 0, 'room noise');
  assert.equal(hitsIn(noise(SR, 8, 0.2, 3)).length, 0, 'loud room noise');
  assert.equal(hitsIn(hum(8)).length, 0, '29.6 Hz hum');
  assert.equal(hitsIn(new Float32Array(SR * 8)).length, 0, 'all zero');
  assert.equal(hitsIn(sensor1(8)).length, 0, 'sensor on a running machine (OKAY)');
  assert.equal(hitsIn(sensor1(8, 4)).length, 0, 'sensor on a rough machine (CALL ACE)');
});
test('detector: a finger tap on the sensor is found, even a light one on a rough machine; a mic hearing the same tap in a room is not', () => {
  const a = hitsIn(tap(sensor1(8), 3)); assert.equal(a.length, 1); assert.ok(a[0].db >= 30, JSON.stringify(a));
  assert.equal(hitsIn(tap(sensor1(8, 4), 3)).length, 1, 'rough machine');
  assert.equal(hitsIn(tap(sensor1(8), 3, 0.01)).length, 1, 'light tap');
  assert.equal(hitsIn(tap(room(8), 3)).length, 0, 'room noise with the same knock (a mic a little way off)');
  // A sound that gets loud and stays loud (someone talks, a grinder starts) is not a tap.
  const step = sensor1(8); for (let i = 3 * SR; i < step.length; i++) step[i] += 0.05 * Math.sin(2 * Math.PI * 1800 * i / SR);
  assert.equal(hitsIn(step).length, 0, 'a level that steps up and stays');
});
test('remembered per input name and channel count; a new name asks again', () => {
  const store = new Map(); global.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const g = globalThis; g.localStorage = global.localStorage;
  try {
    assert.equal(T.known('USB Audio Device', 1), false);
    T.remember('USB Audio Device', 1);
    assert.equal(T.known('USB Audio Device', 1), true); assert.equal(T.known('USB Audio Device', 2), false); assert.equal(T.known('USB PnP Sound Device', 1), false);
    assert.ok(JSON.parse(store.get('ace-input-tap-v1'))['USB Audio Device|1'] > 0);
  } finally { delete global.localStorage; }
});

// ---------- pages ----------
async function load(page, query, opts) {
  opts = opts || {};
  const errors = [], idb = new Map(), state = { next: null, taps: 0 };
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push('jsdom: ' + (e && e.message)));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  vc.on('warn', () => {}); vc.on('log', () => {});
  const file = page === 'route' ? 'app/route/index.html' : 'app/vibration/index.html';
  const dom = new JSDOM(fs.readFileSync(path.join(SITE, file), 'utf8'), { url: BASE + (page === 'route' ? 'app/route/' : 'app/vibration/') + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};
      w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
      Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'measureText' ? s => ({ width: String(s).length * 6 }) : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
      w.indexedDB = createFakeIndexedDB(idb, { onError: e => errors.push('idb: ' + e.message) });
      if (opts.store) w.localStorage.setItem('ace-reliability-v1', JSON.stringify(opts.store));
      Object.entries(opts.ls || {}).forEach(([k, v]) => w.localStorage.setItem(k, v));
      Object.defineProperty(w.navigator, 'storage', { configurable: true, value: { persist: async () => true, estimate: async () => ({ usage: 10, quota: 100 }) } });
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: async () => ({ release: async () => {}, addEventListener() {} }) } });
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: {
        enumerateDevices: async () => [],
        getUserMedia: async () => ({
          getAudioTracks: () => [{ label: state.label != null ? state.label : 'USB Audio Device', aceSample: !!state.aceSample, getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }) }],
          getTracks: () => [{ stop() {} }] }) } });
      class FakeAC {
        constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node, 0), 0); }, disconnect() {} }; }
        feed(node, o) { const x = this.sig.x, x2 = this.sig.x2; if (!node.onaudioprocess || o >= x.length) return;
          const c = Float32Array.from(x.subarray(o, o + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(o, o + node.size)) : null;
          node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } });
          setTimeout(() => this.feed(node, o + node.size), opts.gap == null ? 3 : opts.gap); }
      }
      w.AudioContext = FakeAC;
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(30);
  const w = dom.window, d = w.document, q = s => d.querySelector(s);
  const click = s => { const e = typeof s === 'string' ? stepFind(w, s) : s; if (!e) throw new Error('no element ' + s); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
  const data = () => JSON.parse(w.localStorage.getItem('ace-reliability-v1'));
  const tapKeys = () => Object.keys(JSON.parse(w.localStorage.getItem('ace-input-tap-v1') || '{}'));
  // Watch for the tap step while a reading records (the fake sensor runs fast, so it can come and go between two looks).
  const seen = { ask: 0, fail: 0, pass: 0, words: '' };
  const obs = new w.MutationObserver(() => { const el = q('.tap-test'); if (el && el.dataset.state && !el.dataset.counted) { el.dataset.counted = '1'; seen.ask++; seen.words = el.textContent.replace(/\s+/g, ' ').trim(); }
    if (el && el.dataset.state === 'fail' && !el.dataset.failed) { el.dataset.failed = '1'; seen.fail++; } if (el && el.dataset.state === 'pass' && !el.dataset.passed) { el.dataset.passed = '1'; seen.pass++; } });
  obs.observe(d.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state'] });
  return { dom, w, d, q, click, data, tapKeys, errors, state, seen };
}

// PM route: the same made-up plant as the probe.
const SPOTS = [{ id: 'a', name: 'SAMPLE Motor DE', hist: [] }];
const ROUTE_STORE = () => ({ v: 1, sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [
  { id: 'm1', name: 'SAMPLE Furnace fan', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'A' }, spots: JSON.parse(JSON.stringify(SPOTS)) },
  { id: 'm2', name: 'SAMPLE Cooling pump', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'B' } }] }],
  current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech', company: '', phone: '' } });
async function routePage(opts) { const P = await load('route', '', Object.assign({ store: ROUTE_STORE() }, opts)); startWalk(P.w); P.click('.rt-bar [data-act="next"]'); await sleep(20); return P; }
const itemOf = (P, id) => { const rs = P.data().sites[0].routes || []; const r = rs.find(x => !x.finished) || rs[0]; return ((r || {}).items || []).find(i => i.machineId === id); };
// Record from the bar on SAMPLE Cooling pump (one spot, 'main') and wait for its reading. onTap(P) answers the tap step if it shows.
async function routeReading(P, sig, onTap) {
  const t0 = Date.now(); P.state.next = sig; P.click('.rt-bar [data-act="rec10"]'); await sleep(10);
  if (P.q('.ace-sheet [data-yes]') && /Replace/.test(P.q('.ace-sheet h2').textContent)) P.click('.ace-sheet [data-yes]');
  let answered = false;
  await waitFor(() => { if (onTap && !answered && P.q('.tap-test')) { answered = onTap(P) !== false; }
    const it = itemOf(P, 'm2'), p = it && (it.points || []).find(x => x.spotId === 'main'); return p && p.vib && p.vib.t >= t0 - 50; }, 30000, 'the reading');
  await sleep(60);
  return itemOf(P, 'm2').points.find(x => x.spotId === 'main').vib;
}
const skipNow = P => { const b = P.q('[data-tap-skip]'); if (!b || b.hidden) return false; P.click(b); return true; };
const skipOnFail = P => { const el = P.q('.tap-test'); if (!el || el.dataset.state !== 'fail') return false; P.click('[data-tap-skip]'); return true; };
const mono = x => ({ sr: SR, x });

test('route: one channel from "USB Audio Device", room noise, no tap: asked once, then kept but NOT graded (tap), never a grade', async () => {
  const P = await routePage();
  const v = await routeReading(P, mono(room(30)), skipOnFail);
  assert.equal(P.seen.ask, 1, 'the tap step showed'); assert.equal(P.seen.fail, 1, "said the tap didn't come through");
  assert.match(P.seen.words, /Tap the sensor twice with your finger/);
  assert.equal(v.ungraded, 'tap'); assert.equal(v.level5 == null || v.level5 === 0, true, 'no grade: ' + v.level5); assert.equal(v.level, null);
  assert.equal(v.micWarn, TAP_WORDS);
  assert.ok(v.wav, 'the recording is kept');
  assert.deepEqual(P.tapKeys(), [], 'a fail is not remembered');
  assert.ok(!P.q('.tap-test'), 'the step is gone');
  assert.deepEqual(P.errors, []);
  P.w.close();
}, { timeout: 120000 });

test('route: Skip on the tap step keeps the reading, not graded, with its own words; the step asks again next time', async () => {
  const P = await routePage({ gap: 12 });
  const v = await routeReading(P, mono(hum(30)), skipNow);
  assert.equal(v.ungraded, 'tap'); assert.equal(v.micWarn, SKIP_WORDS);
  const v2 = await routeReading(P, mono(hum(30)), skipNow);
  assert.equal(P.seen.ask, 2, 'asked again: nothing passed'); assert.equal(v2.ungraded, 'tap');
  P.w.close();
}, { timeout: 120000 });

test('route: with a tap on the sensor it passes, is remembered for that input, and the reading is graded as before (scale warning kept); the next reading does not ask', async () => {
  const P = await routePage();
  const v = await routeReading(P, mono(tap(sensor1(20), 3.0)));
  assert.equal(P.seen.ask, 1); assert.equal(P.seen.pass, 1); assert.equal(P.seen.fail, 0);
  assert.ok(!v.ungraded, 'graded: ' + v.ungraded); assert.ok(v.level5 >= 1, 'a grade: ' + v.level5);
  assert.match(v.scaleWarn || '', /Sensor scale not confirmed on this device/);
  assert.deepEqual(P.tapKeys(), ['USB Audio Device|1']);
  // The tap is not in the reading: it reads the same as the same machine with no tap at all.
  const P0 = await routePage({ ls: { 'ace-input-tap-v1': JSON.stringify({ 'USB Audio Device|1': 1 }) } });
  const v0 = await routeReading(P0, mono(sensor1(20)));
  assert.equal(P0.seen.ask, 0, 'a remembered input is not asked');
  assert.ok(Math.abs(v.overall - v0.overall) / v0.overall < 0.15, v.overall + ' vs ' + v0.overall);
  P0.w.close();
  const v2 = await routeReading(P, mono(sensor1(12)));
  assert.equal(P.seen.ask, 1, 'not asked again'); assert.ok(!v2.ungraded && v2.level5 >= 1, JSON.stringify([v2.ungraded, v2.level5]));
  P.w.close();
}, { timeout: 120000 });

test('route: "I tapped it" with no tap heard says it didn\'t come through; "Try again" asks again; a tap then passes', async () => {
  const P = await routePage({ gap: 12 });
  const x = sensor1(30); tap(x, 5, 0.05);   // the tap comes only after the tech pressed I tapped it (too soon) and then Try again
  let step = 0;
  const v = await routeReading(P, mono(x), Q => {
    const el = Q.q('.tap-test'); if (!el) return false;
    if (step === 0 && el.dataset.state === 'ask') { Q.click('[data-tap-go]'); step = 1; }
    else if (step === 1 && el.dataset.state === 'fail') { Q.click('[data-tap-go]'); step = 2; }
    return step === 2;
  });
  assert.equal(step, 2, 'pressed I tapped it, then Try again');
  assert.equal(P.seen.fail, 1); assert.equal(P.seen.pass, 1);
  assert.ok(!v.ungraded && v.level5 >= 1, JSON.stringify([v.ungraded, v.level5])); assert.deepEqual(P.tapKeys(), ['USB Audio Device|1']);
  P.w.close();
}, { timeout: 120000 });

test('route: an input with no name is treated the same (asked; no tap, not graded; a tap passes and is remembered as "|1")', async () => {
  const P = await routePage(); P.state.label = '';
  const v = await routeReading(P, mono(room(30)), skipOnFail);
  assert.equal(v.ungraded, 'tap');
  const v2 = await routeReading(P, mono(tap(sensor1(20), 3.0)));
  assert.ok(!v2.ungraded && v2.level5 >= 1, JSON.stringify([v2.ungraded, v2.level5])); assert.deepEqual(P.tapKeys(), ['|1']);
  P.w.close();
}, { timeout: 120000 });

test('route: a new input name asks again even after another passed', async () => {
  const P = await routePage({ ls: { 'ace-input-tap-v1': JSON.stringify({ 'USB Audio Device|1': 1 }) } }); P.state.label = 'USB PnP Sound Device';
  const v = await routeReading(P, mono(room(30)), skipOnFail);
  assert.equal(P.seen.ask, 1); assert.equal(v.ungraded, 'tap');
  P.w.close();
}, { timeout: 120000 });

test('route: the two-channel sensor is never asked, whatever it is called; inputs named like the phone mic are refused as before', async () => {
  for (const label of ['Digiducer 333D06 USB', 'USB Audio Device', 'Default', '']) {
    const P = await routePage(); P.state.label = label;
    const v = await routeReading(P, sensor2(10.5));
    assert.equal(P.seen.ask, 0, label); assert.ok(!v.ungraded && v.level5 >= 1, label + ' ' + JSON.stringify([v.ungraded, v.level5])); assert.deepEqual(P.tapKeys(), []);
    P.w.close();
  }
}, { timeout: 120000 });

test("route: the preview's made-up sensor (one channel) is not asked", async () => {
  const P = await routePage(); P.state.aceSample = true;
  await routeReading(P, mono(sensor1(10.5)));
  assert.equal(P.seen.ask, 0); P.w.close();
}, { timeout: 120000 });

test('route: a sample plant machine plays its made-up reading and is not asked', async () => {
  const st = ROUTE_STORE(); st.sites[0].demo = true; st.sites[0].machines.forEach(m => { m.demo = true; });
  const P = await load('route', '', { store: st }); startWalk(P.w); P.click('.rt-bar [data-act="next"]'); await sleep(20);
  P.state.next = mono(room(30));   // what a real input would send: never opened
  const v = await routeReading(P, mono(room(30)));
  assert.equal(P.seen.ask, 0); assert.equal(v.sample, true); assert.ok(v.ungraded !== 'tap');
  P.w.close();
}, { timeout: 120000 });

test('route probe: every one-channel case through "USB Audio Device" or no name, with no tap, is kept ungraded (tap), never graded', async () => {
  const cases = [['room noise', () => room(30)], ['29.6 Hz hum', () => hum(30)], ['real sensor, one channel, no tap', () => sensor1(30)]];
  const out = [];
  for (const label of ['USB Audio Device', '']) for (const [name, mk] of cases) {
    const P = await routePage(); P.state.label = label;
    const v = await routeReading(P, mono(mk()), skipOnFail);
    out.push(`${label || '(none)'} | ${name} | ${v.ungraded || 'GRADED ' + v.level5}`);
    assert.equal(v.ungraded, 'tap', label + ' ' + name); assert.ok(!(v.level5 >= 1), 'no grade');
    P.w.close();
  }
  console.log('  ' + out.join('\n  '));
}, { timeout: 120000 });

// ---------- the Vibration tab ----------
const VIB_STORE = () => ({ v: 1, migratedVib: true, current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech' }, vib: { mode: 'sensor', fsG: 115.6, probe: false },
  sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [{ id: 'm1', name: 'SAMPLE machine', type: 'motor', hp: 15, rpm: 1780, log: [], spots: [{ id: 'de', name: 'Motor DE', last: null, base: null }] }] }] });
async function vibPage(opts) { const P = await load('vib', '?m=m1', Object.assign({ store: VIB_STORE() }, opts)); P.$ = id => P.d.getElementById(id); return P; }
async function vibReading(P, sig, onTap) {
  if (P.$('check').hidden) { P.$('againBtn').onclick(); await waitFor(() => !P.$('check').hidden, 3000, 'check screen'); }
  P.state.next = sig; P.$('res').hidden = true; P.$('goBtn').click();
  let answered = false;
  try { await waitFor(() => { if (onTap && !answered && P.q('.tap-test')) answered = onTap(P) !== false; return !P.$('res').hidden || P.$('noMic').dataset.kind; }, 25000, 'the result'); }
  catch (err) { if (process.env.DBG) console.log('DBG', P.errors, P.$('check').hidden, P.$('noMic').textContent, P.d.querySelector('.lm') && P.d.querySelector('.lm').textContent.slice(0, 200), P.q('.tap-test') && P.q('.tap-test').outerHTML.slice(0, 300)); throw err; }
  await sleep(40);
  const m = P.data().sites[0].machines[0], e = m.log.filter(x => !x.data.summary).pop();
  return { e, top: P.$('rTop').textContent.replace(/\s+/g, ' '), detail: P.$('rDetail').textContent, stop: P.$('noMic').dataset.kind || '' };
}

test('Vibration tab: one channel from "USB Audio Device", no tap: kept, not graded (tap), plain words on the result', async () => {
  const P = await vibPage();
  const r = await vibReading(P, mono(room(30)), skipOnFail);
  assert.equal(P.seen.ask, 1); assert.equal(r.e.data.ungraded, 'tap'); assert.equal(r.e.level, undefined, 'no grade');
  assert.match(r.top, /Couldn't confirm the sensor\./); assert.match(r.top, /The tap didn't come through, so this reading isn't graded\. Check the plug and try the tap again\./);
  assert.match(r.detail, /not graded \(couldn't confirm the sensor: the tap didn't come through\)/);
  assert.ok(!/\b(GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE)\b/.test(r.top), r.top);
  assert.deepEqual(P.tapKeys(), []);
  assert.deepEqual(P.errors, []);
  P.w.close();
}, { timeout: 120000 });

test('Vibration tab: with a tap it passes, is remembered, and is graded; the next reading does not ask; no name works the same', async () => {
  for (const label of ['USB Audio Device', '']) {
    const P = await vibPage(); P.state.label = label;
    const r = await vibReading(P, mono(tap(sensor1(20), 3.0)));
    assert.equal(P.seen.ask, 1, label); assert.equal(P.seen.pass, 1, label);
    assert.ok(!r.e.data.ungraded && r.e.level >= 1, label + ' ' + JSON.stringify([r.e.data.ungraded, r.e.level]));
    assert.deepEqual(P.tapKeys(), [label + '|1']);
    const r2 = await vibReading(P, mono(sensor1(12)));
    assert.equal(P.seen.ask, 1, 'not asked again'); assert.ok(!r2.e.data.ungraded && r2.e.level >= 1);
    P.w.close();
  }
}, { timeout: 120000 });

test('Vibration tab: the two-channel sensor is never asked; the sample reading is never asked', async () => {
  const P = await vibPage();
  const r = await vibReading(P, sensor2(10.5));
  assert.equal(P.seen.ask, 0); assert.ok(!r.e.data.ungraded && r.e.level >= 1, JSON.stringify([r.e.data.ungraded, r.e.level]));
  P.w.close();
  const Q = await vibPage(); Q.state.next = mono(room(30));   // what a real one-channel input would send: never opened
  Q.w.__aceSampleSpeed = 40; Q.$('res').hidden = true; Q.$('sampleBtn').onclick();
  await waitFor(() => !Q.$('res').hidden, 25000, 'the sample result');
  assert.equal(Q.seen.ask, 0); assert.match(Q.$('rDetail').textContent + Q.$('rTop').textContent, /SAMPLE|made-up/i);
  Q.w.close();
}, { timeout: 120000 });

test('Vibration tab: phone mic mode is never asked', async () => {
  const st = VIB_STORE(); st.vib.mode = 'mic';
  const P = await vibPage({ store: st }); P.state.label = 'USB Audio Device';
  await vibReading(P, mono(noise(SR, 11, 0.05, 4)));
  assert.equal(P.seen.ask, 0); P.w.close();
}, { timeout: 120000 });

test('old readings still load: a saved route with ungraded codes and a Vibration log line with tap open without errors', async () => {
  const st = ROUTE_STORE(); st.sites[0].routes = [{ id: 'r1', name: 'Walk', started: Date.now() - 3600e3, items: [{ machineId: 'm2', points: [{ spotId: 'main', vib: { t: Date.now() - 3500e3, overall: 0.2, ungraded: 'tap', micWarn: TAP_WORDS, live: true } }] }, { machineId: 'm1', points: [{ spotId: 'a', vib: { t: Date.now() - 3400e3, overall: 0.08, ungraded: 'mic' } }] }] }];
  const P = await load('route', '', { store: st }); await sleep(50);
  assert.deepEqual(P.errors, []); P.w.close();
  const vs = VIB_STORE(); vs.sites[0].machines[0].log = [{ t: Date.now() - 3600e3, tool: 'vib', text: 'x', data: { mode: 'sensor', value: 0.2, unit: 'in/s', ungraded: 'tap' } }];
  const V = await load('vib', '?m=m1', { store: vs }); await sleep(50);
  assert.deepEqual(V.errors, []); V.w.close();
}, { timeout: 120000 });

run();
