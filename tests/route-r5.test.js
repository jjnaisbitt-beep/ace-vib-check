/* PM route, round 5: a tech walks ~7 machines / ~20 spots with gloves and types a Betavib reading beside each spot. Fewest taps,
 * nothing lost, nothing on the wrong spot.
 *   R1 after a recording the walk stays on that spot ("Meter at <spot>") until the meter is typed, Record is tapped again or
 *      another spot is tapped; R2 typing in the meter box while a reading saves never splits the value; R3 a new HP grades the
 *      readings again (machine sheet, import, another page); R4 the history line's data follows the readings; R5 a phone-mic
 *      reading is not "recorded"; R6 direction and mounting per spot; R7 RPM typed while recording; R8 five-word counts on
 *      Review; R9 double-tap guard and spots left; R10 no "Next" after a stopped machine; R11 it.meter is the worst spot's own;
 *      R12 an old machine-level reading stays its own point; R13 importing over a route cleans up the old copy.
 * Run: NODE_PATH=path/to/node_modules node tests/route-r5.test.js
 * Signals are made up (AceVibLive.sampleSignal and noise), no customer data.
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
  const blobs = async () => { const k = await w.AceStore.blobs.keys(); return k.filter(x => /^vib:/.test(x) && !/:all$/.test(x)).sort(); };
  const start = () => startWalk(w);
  const picked = () => (q('.rt-spot[aria-pressed="true"]') || {}).dataset;
  const toast = () => { const t = [...w.document.querySelectorAll('.ace-toast')].pop(); return t ? t.textContent : ''; };
  // Record 10 s from the bar and wait until the reading on that spot is saved.
  async function record(sig, mId, spotId) {
    state.next = sig; click('.rt-bar [data-act="rec10"]'); await sleep(20);
    // A machine with no HP is asked for it before its first reading (Motor HP?). These tests set HP later on purpose: Skip, as before.
    if (q('.ace-sheet [data-skip]') && /Motor HP/.test(q('.ace-sheet h2').textContent)) { click('.ace-sheet [data-skip]'); await sleep(20); }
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

// ---------- R1 ----------
test('R1: sensor first, then the meter: the walk stays on the spot until its meter is typed, then moves on', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(1), 'm1', 'a');
  assert.equal(P.picked().spot, 'a', 'stays on A');
  assert.match(P.q('label[for="rtMeter"]').textContent, /Meter at SAMPLE Motor DE/);
  assert.doesNotMatch(P.toast(), /Next:/);
  assert.match(P.q('.rt-bar [data-act="meter-save"]').textContent, /Next: SAMPLE Motor NDE/, 'Save now names the next spot');
  P.setVal('#rtMeter', '0.081'); await sleep(20);
  assert.equal(pt(P, 'm1', 'a').meter.val, 0.081, 'the meter value is on A, the spot it was typed for');
  assert.ok(!pt(P, 'm1', 'b'), 'nothing on B');
  P.click('.rt-bar [data-act="meter-save"]'); await sleep(20);   // round 4: the answer first; Save moves on
  assert.equal(P.picked().spot, 'b', 'then moved on to B');
  assert.match(P.q('label[for="rtMeter"]').textContent, /Meter at SAMPLE Motor NDE/);
  // Betavib first, then the sensor still moves on at once
  P.setVal('#rtMeter', '0.090');
  await P.record(sig(1), 'm1', 'b');
  assert.equal(P.picked().spot, 'c'); assert.match(P.toast(), /Next: SAMPLE Pump DE/);
  assert.equal(pt(P, 'm1', 'b').meter.val, 0.09);
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('R1: no meter value: Record 10 s again moves on and records the next spot; a chip tap moves to that spot', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(1), 'm1', 'a');
  assert.equal(P.picked().spot, 'a');
  const b = await P.record(sig(1), 'm1', 'b');   // no Replace question: it went to B
  assert.ok(b && b.vib, 'recorded on B');
  assert.ok(pt(P, 'm1', 'a').vib && !pt(P, 'm1', 'a').meter, 'A keeps its reading, no meter');
  assert.equal(P.picked().spot, 'b', 'and waits on B for its meter');
  P.click('.rt-spot[data-spot="a"]');
  assert.equal(P.picked().spot, 'a', 'a chip tap picks that spot');
  P.setVal('#rtMeter', '0.07'); await sleep(20);
  assert.equal(pt(P, 'm1', 'a').meter.val, 0.07);
  assert.equal(P.picked().spot, 'a', 'a meter typed on a spot picked by hand does not move the walk');
  P.w.close();
});

test('R1: a reading removed right after it was taken: Record 10 s records that spot again, not the next', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(1), 'm1', 'a');
  P.click('.rt-vib [data-act="vib-del"]'); await sleep(10); P.click('.ace-sheet [data-yes]'); await sleep(50);
  assert.equal(P.picked().spot, 'a');
  assert.match(P.q('.rt-bar [data-act="rec10"]').getAttribute('aria-label'), /SAMPLE Motor DE/);
  const a = await P.record(sig(1), 'm1', 'a');
  assert.ok(a.vib && !pt(P, 'm1', 'b'), 'recorded on A again');
  P.w.close();
});

test('R1: a reload while waiting for the meter comes back to the same spot', async () => {
  const idb = new Map();
  const P = await load('', { idb });
  P.start();
  await P.record(sig(1), 'm1', 'a');
  await sleep(500);   // the run's spot is saved
  const store = P.w.localStorage.getItem('ace-reliability-v1'); P.w.close();
  const Q = await load('', { idb, store });
  assert.equal(Q.picked().spot, 'a', 'back on A');
  assert.match(Q.q('label[for="rtMeter"]').textContent, /Meter at SAMPLE Motor DE/);
  Q.setVal('#rtMeter', '0.05'); await sleep(20); Q.click('.rt-bar [data-act="meter-save"]'); await sleep(20);
  assert.equal(pt(Q, 'm1', 'a').meter.val, 0.05); assert.equal(Q.picked().spot, 'b');
  Q.w.close();
});

// ---------- R2 ----------
test('R2: typing in the meter box while a reading saves: the box is not redrawn, half-typed values wait, the value lands on one spot', async () => {
  const P = await load('');
  P.start();
  // hold the recording's save until the tech has started typing
  let release; const gate = new Promise(r => { release = r; });
  const put0 = P.w.AceStore.blobs.put.bind(P.w.AceStore.blobs);
  P.w.AceStore.blobs.put = async (k, v) => { if (/^vib:/.test(k)) await gate; return put0(k, v); };
  P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.q('.rt-res.busy'), 20000, 'recorded; the reading is being worked out and saved');
  const box = typeIn(P, '#rtMeter', '0.');
  assert.ok(!pt(P, 'm1', 'a'), '"0." is not saved');
  release();
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib; }, 20000, 'reading saved'); await sleep(50);
  assert.equal(P.q('#rtMeter'), box, 'the box being typed in was not redrawn');
  assert.equal(P.w.document.activeElement, box, 'and kept its focus');
  assert.match(P.q('label[for="rtMeter"]').textContent, /Meter at SAMPLE Motor DE/);
  assert.match(P.q('.rt-vib').textContent, /SAMPLE Motor DE: sensor/, 'the reading shows around the box');
  assert.match(P.q('.rt-spot[data-spot="a"]').textContent, /✓/);
  assert.ok(!pt(P, 'm1', 'a').meter, 'still nothing saved from "0."');
  box.value = '0.055'; box.dispatchEvent(new P.w.Event('input', { bubbles: true })); await sleep(450);   // saved a moment after typing
  assert.equal(pt(P, 'm1', 'a').meter.val, 0.055, 'a complete value is saved to A while typing');
  box.dispatchEvent(new P.w.Event('change', { bubbles: true })); box.blur(); await sleep(30);
  const pts = P.itemOf('m1').points;
  assert.deepEqual(pts.map(p => [p.spotId, p.meter && p.meter.val]), [['a', 0.055]], 'one value, on A only');
  assert.equal(P.picked().spot, 'b', 'redrawn and moved on once the box was left');
  assert.equal(P.q('#rtMeter').value, '');
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('R2: a box typed for one spot saves to that spot even if the picked spot changed meanwhile', async () => {
  const P = await load('');
  P.start();
  P.setVal('#rtMeter', '0.04');                 // A's Betavib first
  await P.record(sig(1), 'm1', 'a');            // moves on to B
  assert.equal(P.picked().spot, 'b');
  const box = P.q('#rtMeter'); assert.equal(box.closest('.rt-meter').dataset.spot, 'b');
  P.w.AceRoute.st.spot = 'c';                   // picked changes under the box (as a background redraw would)
  typeIn(P, '#rtMeter', '0.06', true);
  assert.equal(pt(P, 'm1', 'b').meter.val, 0.06); assert.ok(!pt(P, 'm1', 'c'));
  assert.equal(pt(P, 'm1', 'a').meter.val, 0.04);
  P.w.close();
});

// ---------- R3 ----------
test('R3: HP added in Edit machine after the readings grades them again (points, it.vib, status, history line, limits kept with each reading)', async () => {
  const seed = SEED(); delete seed.sites[0].machines[0].hp;
  const P = await load('', { store: seed });
  P.start();
  const a = await P.record(sig(1), 'm1', 'a');
  const small = AceVib.level5(a.vib.overall, a.vib.twoXoverOneX, AceVib.limitsFor({}));
  const mid = AceVib.level5(a.vib.overall, a.vib.twoXoverOneX, AceVib.limitsFor({ hp: 150 }));
  assert.ok(small > mid, 'the sample reads higher on the small-machine limits: ' + small + ' vs ' + mid);
  assert.equal(a.vib.level5, small); assert.equal(a.vib.limits, 'small');
  assert.equal(P.itemOf('m1').status, small >= 3 ? 'WATCH' : 'OK');
  assert.ok(P.q('.rt-vib [data-act="edit-machine"]'), 'Add HP shown on the reading (the walk stayed on it)');
  P.click('.rt-vib [data-act="edit-machine"]'); await sleep(20);
  P.q('#mfHp').value = '150'; P.q('.ace-sheet form').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(40);
  const it = P.itemOf('m1'), pa = it.points.find(p => p.spotId === 'a');
  assert.equal(pa.vib.level5, mid, 'stored grade follows the new HP'); assert.equal(pa.vib.limits, 'mid'); assert.equal(pa.vib.hp, 150);
  assert.equal(it.vib.level5, mid, 'it.vib too');
  assert.equal(it.status, mid >= 3 ? 'WATCH' : 'OK', 'the status the readings set follows');
  const e = routeLog(P)[0];
  assert.equal(e.data.points[0].level5, mid, 'history line data regraded'); assert.equal(e.status, it.status);
  assert.match(P.q('.rt-spot[data-spot="a"]').textContent, new RegExp(['', 'GOOD', 'OKAY', 'WATCH IT'][mid]));
  P.w.close();
});

test('R3: a tapped status stays after a regrade; HP changed on another page regrades when the route opens', async () => {
  const seed = SEED(); delete seed.sites[0].machines[0].hp;
  const idb = new Map();
  const P = await load('', { store: seed, idb });
  P.start();
  await P.record(sig(4), 'm1', 'a');
  P.click('[data-act="status"][data-s="WATCH"]');
  await sleep(450);
  const d = P.data(); P.w.close();
  d.sites[0].machines[0].hp = 500;   // set on the vibration check, say
  const Q = await load('', { store: d, idb });
  const it = Q.itemOf('m1'), pa = it.points.find(p => p.spotId === 'a');
  const want = AceVib.level5(pa.vib.overall, pa.vib.twoXoverOneX, AceVib.limitsFor({ hp: 500 }));
  assert.equal(pa.vib.limits, 'big'); assert.equal(pa.vib.level5, want);
  assert.equal(it.status, 'WATCH', 'the tech\'s call stays');
  assert.equal(routeLog(Q)[0].data.points[0].level5, want);
  Q.w.close();
});

// ---------- R13 (and R3 after import) ----------
test('R13 + R3: importing a route over the same route cleans up the old copy and grades on this phone\'s machines', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(1), 'm1', 'a');
  P.click('.rt-spot[data-spot="b"]'); await P.record(sig(1), 'm1', 'b');
  P.click('[data-act="status"][data-s="OK"]');
  const R = P.w.AceRoute, S = P.w.AceStore, s = S.currentSite();
  R.finishRun(R.activeRun(s) || P.runNow());
  const run = S.currentSite().routes[0], bundle = await R.bundleRun(S.currentSite(), run);
  const keys0 = await P.blobs();
  assert.equal(keys0.length, 2);
  // both recordings went out in a data download; then a photo-less copy of the route comes back with a different HP on this phone
  P.w.localStorage.setItem('ace-vib-exported-v1', JSON.stringify(Object.fromEntries(keys0.map(k => [k, 1]))));
  bundle.run.items[0].points[1].vib.t += 5;   // a changed reading in the file: B's recording gets a new key
  S.machine('m1').hp = 150; S.save();
  const pr = R.importObject(JSON.parse(JSON.stringify(bundle)));
  await waitFor(() => P.q('.ace-sheet [data-yes]'), 5000, 'replace question'); P.click('.ace-sheet [data-yes]');
  const r2 = await pr;
  assert.ok(r2);
  const keys = await P.blobs();
  assert.equal(keys.length, 2, 'old B recording removed, no leftovers: ' + keys.join(' '));
  assert.ok(keys.includes(keys0[0]), 'A\'s key reused by the new copy');
  assert.deepEqual(JSON.parse(P.w.localStorage.getItem('ace-vib-exported-v1') || '{}'), {}, 'nothing the import wrote or removed counts as exported');
  assert.equal(routeLog(P).length, 1, 'one history line for the route');
  const it = P.data().sites[0].routes.find(r => r.id === run.id).items.find(i => i.machineId === 'm1');
  it.points.forEach(p => assert.equal(p.vib.limits, 'mid', 'graded on this phone\'s HP'));
  P.w.close();
});

// ---------- R4 ----------
test('R4: the history line\'s sensor data follows the readings after it exists', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="OK"]');
  assert.ok(!routeLog(P)[0].data.vib, 'tapped first: no sensor data yet');
  await P.record(sig(1), 'm1', 'a');
  let e = routeLog(P)[0];
  assert.equal(e.data.vib, true); assert.deepEqual(e.data.points.map(p => p.spotId), ['a']);
  assert.equal(e.data.points[0].level5, pt(P, 'm1', 'a').vib.level5);
  P.click('.rt-vib [data-act="vib-del"]'); await sleep(10); P.click('.ace-sheet [data-yes]'); await sleep(50);
  e = routeLog(P)[0];
  assert.ok(!e.data.vib && !e.data.points, 'removed reading: no sensor data'); assert.equal(e.data.runId, P.runNow().id);
  P.w.close();
});

// ---------- R5 ----------
test('R5: a phone-mic reading is not recorded: no check mark, stays picked, says so; recording again needs no Replace question', async () => {
  const P = await load('');
  P.start();
  const s = sig(1); s.x2 = s.x.slice();   // two identical channels: a phone mic
  await P.record(s, 'm1', 'a');
  assert.equal(P.picked().spot, 'a', 'stays on A');
  const chip = P.q('.rt-spot[data-spot="a"]');
  assert.doesNotMatch(chip.textContent, /✓/); assert.match(chip.textContent, /not graded, record again/);
  assert.match(P.q('#rtSpH').textContent, /0 of 3 recorded/);
  // said on the spot's own step (no toast over it): not graded, phone mic, record again
  assert.equal(P.q('.rt-machine').dataset.step, 'spot'); assert.match(P.q('.rt-vib .rt-warn').textContent, /phone's own microphone.*record again/); assert.match(P.q('.rt-bar [data-act="rec10"]').textContent, /again/);
  P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]'); await sleep(20);
  assert.ok(!/Replace/.test((P.q('.ace-sheet h2') || {}).textContent || ''), 'no Replace question for a phone-mic reading');
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib && !p.vib.ungraded; }, 20000, 'sensor reading on A');
  await sleep(50);
  assert.match(P.q('.rt-spot[data-spot="a"]').textContent, /✓/);
  P.w.close();
});

// ---------- R6 ----------
test('R6: direction and mounting come from each spot, and a tap is remembered for that spot', async () => {
  const seed = SEED(); Object.assign(seed.sites[0].machines[0].spots[0], { dir: 'V', mount: 'hand' }); seed.sites[0].machines[0].spots[1].dir = 'A';
  seed.sites[0].machines[0].route.vibDir = 'H';
  const P = await load('', { store: seed });
  P.start();
  const a = await P.record(sig(1), 'm1', 'a');
  assert.equal(a.vib.dir, 'V'); assert.equal(a.vib.mount, 'hand-held');
  const b = await P.record(sig(1), 'm1', 'b');
  assert.equal(b.vib.dir, 'A'); assert.ok(!b.vib.mount);
  // spot C: tap H and Magnet in the sheet, for C only
  P.click('.rt-spot[data-spot="c"]'); P.click('[data-act="vib"]'); await sleep(10);
  assert.equal(P.q('.ace-sheet [data-dir="H"]').getAttribute('aria-pressed'), 'false', 'the machine-wide H is not C\'s');
  P.click('.ace-sheet [data-dir="H"]'); P.click('.ace-sheet [data-mount="magnet"]');
  P.state.next = sig(1); P.click('.ace-sheet [data-rec]');
  await waitFor(() => { const p = pt(P, 'm1', 'c'); return p && p.vib; }, 20000, 'C'); await sleep(50);
  assert.equal(pt(P, 'm1', 'c').vib.dir, 'H'); assert.equal(pt(P, 'm1', 'c').vib.mount, 'magnet');
  const sp = P.data().sites[0].machines[0].spots;
  assert.deepEqual(sp.map(x => [x.dir || '', x.mount || '']), [['V', 'hand'], ['A', ''], ['H', 'magnet']], 'kept on each spot, in the vibration check\'s words');
  P.w.close();
});

// ---------- R7 ----------
test('R7: an RPM typed in the recording sheet while it records is used and kept on the machine', async () => {
  const seed = SEED(); delete seed.sites[0].machines[1].rpm;
  const P = await load('', { store: seed });
  P.start(); P.click('.rt-bar [data-act="next"]');
  P.state.next = sig(1); P.click('[data-act="vib"]'); P.click('.ace-sheet [data-rec]');   // the recording sheet (Use a WAV file) has the RPM box
  const box = P.q('#vbRpm'); box.value = '1780';
  await waitFor(() => { const p = pt(P, 'm2', 'main'); return p && p.vib; }, 20000, 'reading'); await sleep(50);
  assert.equal(pt(P, 'm2', 'main').vib.rpm, 1780); assert.equal(pt(P, 'm2', 'main').vib.rpmSource, 'record');
  assert.equal(P.data().sites[0].machines[1].rpm, 1780, 'kept on the machine');
  P.w.close();
});

// ---------- R8 ----------
test('R8: Review shows the report\'s five words: a WATCH IT graded FIX SOON counts as FIX SOON', async () => {
  const P = await load('');
  P.start();
  const a = await P.record(sig(1.5), 'm1', 'a');
  assert.equal(lv5(a.vib), 4, 'sample reads FIX SOON');
  assert.equal(P.itemOf('m1').status, 'WATCH');
  P.click('.rt-bar [data-act="next"]'); P.click('[data-act="status"][data-s="OK"]');
  P.click('.rt-top [data-act="review"]');
  const c = [...P.w.document.querySelectorAll('.counts div')].map(d => d.textContent.replace(/\s+/g, ' ').trim());
  assert.deepEqual(c, ['0CALL ACE', '1FIX SOON', '0WATCH IT', '0OKAY', '1GOOD', '0Not checked']);
  P.w.close();
});

// ---------- R9 ----------
test('R9: a double tap on Next moves one machine; leaving with spots left says so; Review lists the missing spots', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(1), 'm1', 'a');
  P.q('.rt-bar [data-act="next"]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 1 }));
  assert.equal(P.q('.rt-machine').dataset.mid, 'm2');
  assert.match(P.toast(), /SAMPLE Furnace fan: 1 of 3 spots recorded\./);
  P.q('.rt-bar [data-act="review"]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 2 }));
  assert.ok(P.q('.rt-machine'), 'the second tap of a double tap did not open Review');
  P.click('.rt-bar [data-act="prev"]');
  P.q('.rt-bar [data-act="next"]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 2 }));
  assert.equal(P.q('.rt-machine').dataset.mid, 'm1', 'double tap second click ignored');
  P.click('.rt-top [data-act="review"]');
  assert.match(P.q('[data-spots-left]').textContent, /Spots not recorded: SAMPLE Furnace fan \(SAMPLE Motor NDE, SAMPLE Pump DE\)/);
  P.w.close();
});

// ---------- R10 ----------
test('R10: after "It\'s stopped" the toast says nothing about a next spot', async () => {
  const P = await load('');
  P.start();
  P.state.next = quiet(); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.q('.ace-sheet [data-no]') && /stopped/i.test(P.q('.ace-sheet h2').textContent), 20000, 'stopped question');
  P.click('.ace-sheet [data-no]');
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib; }, 20000, 'reading'); await sleep(50);
  assert.equal(P.itemOf('m1').status, 'NC');
  assert.match(P.toast(), /Marked Not checked: not running/); assert.doesNotMatch(P.toast(), /Next|Record 10 s for/);
  P.w.close();
});

// ---------- R11 ----------
test('R11: it.meter is the worst spot\'s own meter, never another spot\'s', async () => {
  const P = await load('');
  const m = P.w.AceStore.machine('m1'), vib = o => Object.assign({ peakHz: 29.7, twoXoverOneX: 0.2, t: 1 }, o);
  const it = { machineId: 'm1', readings: {}, points: [{ spotId: 'a', spot: 'A', vib: vib({ overall: 0.05 }), meter: { val: 0.06, unit: 'in/s' } }, { spotId: 'b', spot: 'B', vib: vib({ overall: 0.2 }) }] };
  P.w.AceRoute.mirror(it, m);
  assert.equal(it.vib.spotId, 'b'); assert.ok(!it.meter, 'B has no meter, so neither has it.meter');
  it.points[1].meter = { val: 0.21, unit: 'in/s' }; P.w.AceRoute.mirror(it, m);
  assert.equal(it.meter.val, 0.21);
  const only = { machineId: 'm1', readings: {}, points: [{ spotId: 'a', spot: 'A', meter: { val: 0.06, unit: 'in/s' } }] };
  P.w.AceRoute.mirror(only, m); assert.equal(only.meter.val, 0.06, 'meter-only: that spot\'s meter');
  P.w.close();
});

// ---------- R12 ----------
test('R12: on an old route, recording a spot keeps the old machine-level reading as its own point', async () => {
  const st = SEED(), t0 = Date.now() - 3600e3;
  st.sites[0].routes = [{ id: 'oldrun', name: 'Old open route', started: t0, finished: null, by: '', summary: '', checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' }], at: 'm1',
    items: [{ machineId: 'm1', status: 'WATCH', picked: true, ncReason: '', notes: '', action: '', readings: {}, photos: [], t: t0,
      vib: { overall: 0.09, peakHz: 29.7, twoXoverOneX: 0.2, rpm: 1780, rpmSource: 'record', fsG: 58.1, scale: 'B', seconds: 10, sr: 16000, t: t0, wav: 'vib:oldrun:m1' }, meter: { val: 0.1, unit: 'in/s', tool: 'Betavib LT', point: 'DE' } }] }];
  const P = await load('', { store: st });
  assert.equal(P.picked().spot, 'a');
  await P.record(sig(1), 'm1', 'a');
  const it = P.itemOf('m1');
  assert.deepEqual(it.points.map(p => p.spotId), ['route', 'a']);
  const old = it.points[0];
  assert.equal(old.spot, 'Machine (older reading)'); assert.equal(old.vib.overall, 0.09); assert.equal(old.vib.wav, 'vib:oldrun:m1'); assert.equal(old.meter.val, 0.1);
  assert.ok(!it.points[1].meter, 'the old meter value did not move to spot A');
  P.w.close();
});

run();
