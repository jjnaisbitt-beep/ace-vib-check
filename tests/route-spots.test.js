/* PM route, round 4: one sensor reading and one meter reading per spot, as the owner walks ~7 machines and ~20 spots with a
 * Betavib LT beside each spot (F1); a reading that isn't the sensor is kept, not graded (F2); a typed Vibration value is never
 * lost to a recording (F3); Not checked after recording stops the grade (F6); a removed recording leaves the exported list (F7);
 * deleting a route says what isn't downloaded yet (F8); screen on, storage, bright screen (F10, F11, F13, C12); HP note (C2);
 * the "part where it ran" line only when part was used (A5); old routes (it.vib only) still load, show and re-record.
 * Run: NODE_PATH=path/to/node_modules node tests/route-spots.test.js
 * Signals are made up (AceVibLive.sampleSignal), no customer data.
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
      // Build 3.5: this phone's sensor input passed the quick tap test before (tests/tap-test.test.js covers the test itself), so its
      // one-channel readings are graded as before.
      w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ [(opts.label != null ? opts.label : 'Digiducer 333D06 USB') + '|1']: 1 }));
      Object.defineProperty(w.navigator, 'storage', { configurable: true, value: {
        persist: async () => { calls.persist++; return true; }, estimate: async () => (opts.full ? { usage: 90, quota: 100 } : { usage: 10, quota: 100 }) } });
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: async () => { calls.wake++; return { release: async () => {}, addEventListener() {} }; } } });
      if (opts.noMic) return;
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({
        getAudioTracks: () => [{ label: opts.label || 'Digiducer 333D06 USB', aceSample: !!opts.aceSample, getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }) }],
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
    if (q('.ace-sheet [data-yes]') && /Replace/.test(q('.ace-sheet h2').textContent)) click('.ace-sheet [data-yes]');
    const t0 = Date.now();
    await waitFor(() => { const it = itemOf(mId), p = it && (it.points || []).find(x => x.spotId === spotId); return p && p.vib && p.vib.t >= t0 - 50; }, 20000, 'reading on ' + spotId);
    await sleep(60);
    return (itemOf(mId).points || []).find(x => x.spotId === spotId);
  }
  return { dom, w, q, qa, click, setVal, data, runNow, itemOf, blobs, start, errors, state, picked, toast, record, calls };
}
// a 10.5 second two-channel sensor signal; k scales it (1: about 0.085 in/s OKAY; 4: CALL ACE)
const sig = (k, seconds) => { const s = AceVibLive.sampleSignal({ sr: 16000, seconds: seconds || 10.5, rpm: 1780 }); const f = k || 1; return { sr: s.sr, x: s.chs[0].map(v => v * f), x2: s.chs[1].map(v => v * f) }; };
const lv5 = v => AceVib.level5(v.overall, v.twoXoverOneX, AceVib.limitsFor({ hp: 15 }));

// ---------- F1 ----------
test('F1: spots are big chips; Record 10 s and the meter box apply to the picked spot; Betavib first moves on at once, sensor first waits for the meter (R1)', async () => {
  const P = await load('');
  P.start();
  const chips = P.qa('.rt-spot');
  assert.equal(chips.length, 3, 'three spot chips');
  assert.deepEqual(chips.map(c => c.querySelector('b').textContent), ['SAMPLE Motor DE', 'SAMPLE Motor NDE', 'SAMPLE Pump DE']);
  assert.equal(P.picked().spot, 'a', 'the first spot is picked');
  assert.match(P.q('label[for="rtMeter"]').textContent, /Meter at SAMPLE Motor DE/);
  assert.match(P.q('.rt-bar [data-act="rec10"]').getAttribute('aria-label'), /SAMPLE Motor DE/);
  // spot A: Betavib first, then the sensor
  P.setVal('#rtMeter', '0.081');
  const a = await P.record(sig(1), 'm1', 'a');
  assert.equal(a.spot, 'SAMPLE Motor DE');
  assert.deepEqual(a.meter, { val: 0.081, unit: 'in/s', tool: 'Betavib LT', point: 'SAMPLE Motor DE' }, 'meter kept with spot A');
  assert.equal(a.vib.level5, lv5(a.vib), 'five-word grade stored on the reading (F5)');
  assert.equal(P.picked().spot, 'b', 'moved on to spot B by itself');
  assert.match(P.toast(), /Next: SAMPLE Motor NDE/);
  assert.equal(P.q('#rtMeter').value, '', 'the meter box is now spot B\'s, empty');
  // spot B: a CALL ACE reading, then its Betavib: the walk stays on B until the meter is typed (R1)
  const b = await P.record(sig(4), 'm1', 'b');
  assert.equal(lv5(b.vib), 5, 'spot B reads CALL ACE');
  assert.equal(P.picked().spot, 'b', 'stays on B after the reading');
  assert.match(P.q('label[for="rtMeter"]').textContent, /Meter at SAMPLE Motor NDE/, 'the meter box is B\'s');
  // the walk shows B's result and meter box itself (no toast): Save names the next spot
  assert.equal(P.q('.rt-machine').dataset.step, 'meter'); assert.match(P.q('.rt-bar [data-act="meter-save"]').textContent, /Next: SAMPLE Pump DE/);
  P.setVal('#rtMeter', '0.300'); await sleep(20);
  P.click('.rt-bar [data-act="meter-save"]'); await sleep(20);   // round 4: the answer first; Save (Next: the next spot) moves on
  assert.equal(P.picked().spot, 'c', 'moved on to spot C once the meter was saved');
  assert.equal(P.q('#rtMeter').value, '', 'C\'s meter box is empty');
  let it = P.itemOf('m1');
  assert.deepEqual(it.points.map(p => p.spotId), ['a', 'b'], 'a point per spot, nothing overwritten');
  assert.equal(it.points.find(p => p.spotId === 'b').meter.val, 0.3, 'typed after the reading, the meter value went to B');
  // a value typed in C's box and cleared again leaves nothing on C
  P.setVal('#rtMeter', '0.2'); P.setVal('#rtMeter', '');
  assert.deepEqual(P.itemOf('m1').points.map(p => p.spotId), ['a', 'b'], 'a spot with nothing left on it is dropped');
  it = P.itemOf('m1');
  const pa = it.points.find(p => p.spotId === 'a'), pb = it.points.find(p => p.spotId === 'b');
  assert.ok(pa.vib.wav !== pb.vib.wav && /^vib:\w+:m1:a:\d+$/.test(pa.vib.wav) && /^vib:\w+:m1:b:\d+$/.test(pb.vib.wav), 'each spot has its own recording key: ' + pa.vib.wav + ' ' + pb.vib.wav);
  assert.deepEqual(await P.blobs(), [pa.vib.wav, pb.vib.wav].sort(), 'both recordings kept');
  // it.vib / it.meter / readings.Vibration mirror the worst graded spot, for older readers
  assert.equal(it.vib.spotId, 'b'); assert.equal(it.vib.wav, pb.vib.wav); assert.equal(it.vib.overall, pb.vib.overall);
  assert.equal(it.meter.val, 0.3); assert.equal(it.readings.Vibration, pb.vib.overall.toFixed(3));
  assert.equal(it.status, 'ALERT', 'the readings set CALL ACE (nothing tapped)');
  assert.equal(P.w.AceRoute.entryLevel(it), 5);
  // chips say what each spot has
  assert.match(P.q('.rt-spot[data-spot="a"]').textContent, /✓ SAMPLE Motor DE/); assert.match(P.q('.rt-spot[data-spot="a"]').textContent, /meter 0\.081/);
  assert.match(P.q('.rt-spot[data-spot="c"]').textContent, /to do/);
  // replacing a spot's reading asks first, naming the spot; Cancel keeps it
  P.click('.rt-spot[data-spot="a"]'); P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]'); await sleep(20);
  assert.match(P.q('.ace-sheet h2').textContent, /^Replace the reading at SAMPLE Motor DE taken at .+\?$/);
  P.click('.ace-sheet [data-no]'); await sleep(30);
  assert.deepEqual(P.itemOf('m1').points.find(p => p.spotId === 'a'), pa, 'Cancel: spot A untouched');
  // the log and the mail name each spot
  const log = P.data().sites[0].machines[0].log.find(e => e.tool === 'route');
  assert.match(log.text, /SAMPLE Motor DE: vibration 0\.\d{3} in\/s \((OKAY|WATCH IT)\), meter 0\.081 in\/s/); assert.match(log.text, /SAMPLE Motor NDE: vibration .* \(CALL ACE\), meter 0\.3 in\/s/);
  // one-spot machine: no chips, works as before
  P.click('.rt-bar [data-act="next"]');
  assert.ok(!P.q('.rt-spots'), 'no chips on a one-spot machine');
  assert.match(P.q('label[for="rtMeter"]').textContent, /^Meter reading \(in\/s\)/);
  P.setVal('#rtMeter', '0.07');
  const m = await P.record(sig(1), 'm2', 'main');
  assert.equal(m.spot, 'Machine'); assert.ok(/^vib:\w+:m2:main:\d+$/.test(m.vib.wav));
  const it2 = P.itemOf('m2');
  assert.deepEqual(it2.meter, { val: 0.07, unit: 'in/s', tool: 'Betavib LT', point: '' }); assert.equal(it2.vib.wav, m.vib.wav);
  assert.match(P.q('.rt-vib').textContent.replace(/\s+/g, ' '), new RegExp(m.vib.overall.toFixed(3) + ' in/s rms .*Vibration grade (OKAY|WATCH IT)'), 'the result step shows the reading (no toast needed)');
  // spreadsheet: one row per spot on the spot machine, one row on the other
  P.click('.rt-bar [data-act="review"]'); P.click('[data-act="finish"]'); await sleep(20); if (P.q('.ace-sheet [data-yes]')) { P.click('.ace-sheet [data-yes]'); await sleep(20); }
  let csv = null; P.w.__aceRouteSaveFile = async bl => { csv = await new Promise(r => { const fr = new P.w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(bl); }); };
  P.click('[data-act="csv"]'); await sleep(10); P.click('.ace-sheet [data-yes]'); await waitFor(() => csv, 3000, 'csv');
  const cells = line => { const out = []; let cur = '', qt = false; for (let i = 0; i < line.length; i++) { const ch = line[i];
    if (qt) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') qt = false; else cur += ch; } else if (ch === '"') qt = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; }
    out.push(cur); return out; };
  const rows = csv.replace(/^\ufeff/, '').split('\r\n').map(cells), h = rows[0], col = n => h.indexOf(n);
  assert.ok(col('Spot') > 0);
  const fan = rows.filter(r => r[0] === 'SAMPLE Furnace fan');
  assert.deepEqual(fan.map(r => r[col('Spot')]), ['SAMPLE Motor DE', 'SAMPLE Motor NDE'], 'a row per spot recorded');
  assert.deepEqual(fan.map(r => r[col('Meter reading (in/s)')]), ['0.081', '0.3']);
  assert.equal(Number(fan[1][col('Sensor overall (in/s rms)')]), pb.vib.overall);
  assert.equal(rows.filter(r => r[0] === 'SAMPLE Cooling pump').length, 1);
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('F1: a protected route file carries every spot\'s recording and brings them back under this phone\'s own keys', async () => {
  const P = await load('');
  P.start(); await P.record(sig(1), 'm1', 'a'); await P.record(sig(3), 'm1', 'b');
  const r = P.runNow(), bun = await P.w.AceRoute.bundleRun(P.w.AceStore.currentSite(), r);
  const keys = r.items[0].points.map(p => p.vib.wav);
  assert.deepEqual(Object.keys(bun.recordings).sort(), keys.slice().sort(), 'both spot recordings in the file');
  P.w.close();
  const Q = await load('', { store: { v: 1, sites: [], current: {}, settings: {} } });
  const run2 = await Q.w.AceRoute.importObject(JSON.parse(JSON.stringify(bun)), async () => null);
  const it = run2.items.find(i => i.machineId === 'm1');
  assert.deepEqual(JSON.parse(JSON.stringify(it.points.map(p => p.vib.wav))), keys, 'same keys (run, machine, spot, time) on this phone: ' + JSON.stringify(it.points.map(p => p.vib.wav)));
  assert.equal(it.vib.wav, it.points.find(p => p.spotId === it.vib.spotId).vib.wav, 'the copy in it.vib points at the same recording');
  assert.deepEqual(await Q.blobs(), keys.slice().sort());
  Q.w.close();
});

test('F1: an old route (it.vib only) loads, shows and re-records without losing the old reading until the new one is saved', async () => {
  const st = SEED(), t0 = Date.now() - 3600e3;
  st.sites[0].routes = [{ id: 'oldrun', name: 'Old open route', started: t0, finished: null, by: '', summary: '', checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' }], at: 'm2',
    items: [{ machineId: 'm2', status: 'OK', picked: true, ncReason: '', notes: '', action: '', readings: { Vibration: '0.050' }, photos: [], t: t0,
      vib: { overall: 0.05, peakHz: 29.7, oneXHz: 29.7, twoXoverOneX: 0.3, rpm: 1780, rpmSource: 'record', fsG: 58.1, scale: 'B', seconds: 10, sr: 16000, t: t0, wav: 'vib:oldrun:m2', live: true, file: 'Live, 10 s' },
      meter: { val: 0.06, unit: 'in/s', tool: 'Betavib LT', point: 'DE' } },
    { machineId: 'm1', status: 'WATCH', picked: true, ncReason: '', notes: '', action: '', readings: {}, photos: [], t: t0,
      vib: { overall: 0.09, peakHz: 29.7, twoXoverOneX: 0.2, rpm: 1780, rpmSource: 'record', fsG: 58.1, scale: 'B', seconds: 10, sr: 16000, t: t0, wav: 'vib:oldrun:m1' } }] }];
  const idb = new Map();
  const P = await load('', { store: st, idb });
  await P.w.AceStore.blobs.put('vib:oldrun:m2', new P.w.Blob([new Uint8Array(100)])); await P.w.AceStore.blobs.put('vib:oldrun:m1', new P.w.Blob([new Uint8Array(100)]));
  assert.equal(P.q('.rt-machine').dataset.mid, 'm2', 'reopens on the machine you were at');
  assert.match(P.q('.rt-vib').textContent, /0\.050/); assert.match(P.q('.rt-vib').textContent, /OKAY/);
  assert.equal(P.q('#rtMeter').value, '0.06', 'its meter reading shows');
  assert.ok(!P.itemOf('m2').points, 'just looking changes nothing');
  // the spot machine shows the old machine-level reading as its own chip, never as a spot's (R12)
  P.click('.rt-top [data-act="list"]'); P.click('.ace-sheet [data-go="m1"]');
  assert.match(P.q('.rt-spot[data-spot="route"]').textContent, /✓ Machine \(older reading\).*0\.090/); assert.equal(P.picked().spot, 'a', 'first spot without a reading is picked');
  assert.match(P.q('.rt-spot[data-spot="a"]').textContent, /to do/);
  assert.ok(!P.itemOf('m1').points);
  // back to m2: record again asks first, the new reading gets its own key, the old recording goes only after the save
  P.click('.rt-top [data-act="list"]'); P.click('.ace-sheet [data-go="m2"]');
  P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]'); await sleep(20);
  assert.match(P.q('.ace-sheet h2').textContent, /^Replace the reading taken at /);
  P.click('.ace-sheet [data-yes]');
  await waitFor(() => (P.itemOf('m2').points || []).some(p => p.vib && p.vib.wav !== 'vib:oldrun:m2'), 20000, 'new reading'); await sleep(60);
  const it = P.itemOf('m2');
  assert.equal(it.points.length, 1); assert.deepEqual(it.points[0].meter, { val: 0.06, unit: 'in/s', tool: 'Betavib LT', point: 'DE' }, 'the old meter value kept');
  assert.ok(/^vib:oldrun:m2:main:\d+$/.test(it.vib.wav));
  assert.deepEqual(await P.blobs(), ['vib:oldrun:m1', 'vib:oldrun:m2', it.vib.wav].sort(), 'old recording kept as an earlier reading (Build 3.1.1)'); assert.equal(it.points[0].earlier[0].wav, 'vib:oldrun:m2');
  P.w.close();
});

// ---------- F2 ----------
for (const [what, mk, why] of [['two channels not in the sensor\'s ratio', s => Object.assign(s, { x2: s.x.map(v => v * 1.3) }), /don't match/],
  ['two identical channels', s => Object.assign(s, { x2: s.x.slice() }), /phone's own microphone/]]) {
  test(`F2: ${what} is kept, not graded, with a plain warning; the status is left alone`, async () => {
    const P = await load('');
    P.start(); P.click('.rt-bar [data-act="next"]');
    const p = await P.record(mk(sig(4)), 'm2', 'main');
    const it = P.itemOf('m2');
    assert.ok(p.vib.ungraded === 'mic' || p.vib.ungraded === 'mismatch', 'ungraded: ' + p.vib.ungraded);
    assert.equal(p.vib.level5, 0); assert.ok(p.vib.wav, 'recording kept');
    assert.equal(it.status, '', 'status untouched');
    assert.ok(!it.readings.Vibration, 'no graded reading');
    assert.equal(P.w.AceRoute.entryLevel(Object.assign({}, it, { status: 'OK' })), 1, 'never raises the level');
    assert.match(P.q('.rt-vib').textContent, /not graded/); assert.match(P.q('.rt-vib .rt-warn').textContent, why);
    assert.ok(!P.q('.rt-vib .lv'), 'no grade shown');
    assert.doesNotMatch(P.q('.rt-vib').textContent, /passed only one sensor channel/, 'not worded as one channel (A9)');
    assert.equal(P.q('.rt-machine').dataset.step, 'spot', 'the walk stays on the spot to record again'); assert.match(P.q('.rt-bar [data-act="rec10"]').textContent, /again/);
    P.w.close();
  });
}
test('F2: one channel from the sensor is still graded (scale not confirmed), and a phone microphone is not', async () => {
  const P = await load('');
  P.start(); P.click('.rt-bar [data-act="next"]');
  const s1 = sig(1); delete s1.x2;
  const p = await P.record(s1, 'm2', 'main');
  assert.ok(!p.vib.ungraded && p.vib.level5 >= 1, 'graded'); assert.match(P.q('.rt-vib').textContent, /only one sensor channel/);
  P.w.close();
  // A real phone microphone (one channel, or two identical ones) is never graded as the sensor, whatever it hears (S2 keeps this).
  for (const mk of [x => { delete x.x2; return x; }, x => Object.assign(x, { x2: x.x.slice() })]) {
    const Q = await load('', { label: 'Android built-in microphone' });
    Q.start(); Q.click('.rt-bar [data-act="next"]'); Q.click('[data-act="status"][data-s="OK"]');
    // round 4: the live view stops it at once and says why; nothing is saved
    Q.state.next = mk(sig(4)); Q.click('.rt-bar [data-act="rec10"]');
    await waitFor(() => /phone's own microphone[^]*Nothing was saved/.test((Q.w.document.querySelector('[data-recmsg]') || {}).textContent || ''), 15000, 'phone mic said');
    assert.ok(!((Q.itemOf('m2') || {}).points || []).some(p => p.vib), 'nothing saved'); assert.equal(Q.itemOf('m2').status, 'OK');
    // "Record anyway": kept, never graded as the sensor, the status left alone
    Q.state.next = mk(sig(4)); Q.click('[data-act="rec-anyway"]');
    await waitFor(() => { const p = ((Q.itemOf('m2') || {}).points || []).find(x => x.spotId === 'main'); return p && p.vib; }, 20000, 'reading kept'); await sleep(60);
    const q = Q.itemOf('m2').points.find(x => x.spotId === 'main');
    assert.equal(q.vib.ungraded, 'mic'); assert.equal(Q.itemOf('m2').status, 'OK');
    assert.match(Q.q('.rt-vib .rt-warn').textContent, /phone's own microphone/);
    Q.w.close();
  }
});
// S2: two channels in the sensor's 1.99 ratio are the sensor, whatever the input calls itself ("Default"): graded, as on the Vibration tab.
test('S2: a true two-channel sensor named "Default" is graded on the route', async () => {
  const P = await load('', { label: 'Default' });
  P.start(); P.click('.rt-bar [data-act="next"]');
  const p = await P.record(sig(4), 'm2', 'main');
  assert.ok(!p.vib.ungraded && p.vib.level5 >= 1, 'graded: ' + p.vib.ungraded);
  assert.doesNotMatch(P.q('.rt-step').textContent, /phone's own microphone/);
  P.w.close();
});
// Too loud: cut off at the top, so not graded (never GOOD), "Too loud to read ... check again", the recording kept, the spot still to do.
// C1: cut off at the top while it reads GOOD or OKAY (a high-pitched sound saturates the sensor, little of it is vibration): never
// GOOD. Kept, not graded, says so, the status is left alone and the walk stays on the spot.
const tone = (hz, amp, k) => { const s = sig(k == null ? 0.3 : k); const f = i => Math.max(-1, Math.min(1, s.x[i] + amp * Math.sin(2 * Math.PI * hz * i / s.sr)));
  return Object.assign(s, { x: s.x.map((v, i) => f(i)) }); };
test('C1: a cut-off recording that would read GOOD is kept, not graded, and says too strong', async () => {
  const P = await load('');
  P.start(); P.click('.rt-bar [data-act="next"]');
  const s = tone(4000, 1.05); delete s.x2;   // one channel, as when a phone passes only one
  const p = await P.record(s, 'm2', 'main');
  assert.equal(p.vib.ungraded, 'clip'); assert.ok(!(p.vib.level5 >= 1), 'no grade: ' + p.vib.level5); assert.ok(p.vib.wav, 'recording kept');
  assert.ok(!P.itemOf('m2').status, 'status untouched');
  assert.match(P.q('.rt-vib .rt-warn').textContent, /too strong and got cut off/);
  assert.equal(P.q('.rt-machine').dataset.step, 'spot', 'the walk stays on the spot to record again');
  P.w.close();
});
// C4: both channels cut off. They no longer keep the sensor's ratio, but that is the machine, not the plug: never "check the plug".
// Under GOOD/OKAY it is not graded (too strong); at WATCH IT and up it is graded on the smaller channel, as the least it can be.
test('C4: both channels cut off is never called a plug fault; a hard-shaking machine is graded with "the true level is higher"', async () => {
  const P = await load('');
  P.start(); P.click('.rt-bar [data-act="next"]');
  const s = tone(4000, 1.05); s.x2 = s.x.map(v => Math.max(-1, Math.min(1, v * 1.99)));
  const p = await P.record(s, 'm2', 'main');
  assert.equal(p.vib.ungraded, 'clip', 'too strong, not mismatch'); assert.doesNotMatch(P.q('.rt-vib').textContent, /don't match|plug/i);
  P.w.close();
  const Q = await load('');
  Q.start(); Q.click('.rt-bar [data-act="next"]');
  const b = sig(1500); b.x = b.x.map(v => Math.max(-1, Math.min(1, v))); b.x2 = b.x2.map(v => Math.max(-1, Math.min(1, v)));
  const q = await Q.record(b, 'm2', 'main');
  assert.ok(!q.vib.ungraded && q.vib.level5 >= 3, 'graded, WATCH IT or worse: ' + q.vib.ungraded + ' ' + q.vib.level5);
  assert.match(Q.q('.rt-vib').textContent, /cut off at the top[^]*true level is higher than this number/);
  Q.w.close();
});
// G6: almost silent and not a clean pair: a stopped machine, not a plug fault. "Is it running?"; stopped marks it Not checked
// (not running); running keeps it ungraded ("Almost no signal"), never GOOD.
test('G6: a near-silent pair asks "Is the machine running?"; never GOOD, never "channels don\'t match"', async () => {
  const noise = () => { const n = 168000, a = new Float64Array(n), b = new Float64Array(n); let s1 = 7, s2 = 99;
    for (let i = 0; i < n; i++) { s1 = (s1 * 1664525 + 1013904223) >>> 0; s2 = (s2 * 22695477 + 1) >>> 0; a[i] = 3e-6 * (s1 / 4294967296 - 0.5); b[i] = 3e-6 * (s2 / 4294967296 - 0.5); } return { sr: 16000, x: a, x2: b }; };
  for (const yes of [false, true]) {
    const P = await load('');
    P.start(); P.click('.rt-bar [data-act="next"]');
    P.state.next = noise(); P.click('.rt-bar [data-act="rec10"]');
    await waitFor(() => P.w.document.querySelector('.ace-sheet [data-yes]') && /Machine stopped/.test(P.w.document.querySelector('.ace-sheet h2').textContent), 20000, 'stopped question');
    P.click(yes ? '.ace-sheet [data-yes]' : '.ace-sheet [data-no]');
    await waitFor(() => { const it = P.itemOf('m2'), p = it && (it.points || []).find(x => x.spotId === 'main'); return p && p.vib; }, 8000, 'reading kept');
    const p = P.itemOf('m2').points.find(x => x.spotId === 'main');
    assert.ok(!(p.vib.level5 >= 1), 'not graded'); assert.notEqual(p.vib.ungraded, 'mismatch');
    if (yes) { assert.equal(p.vib.ungraded, 'quiet'); assert.match(P.q('.rt-vib').textContent, /Almost no signal/); }
    else assert.equal(p.vib.ungraded, 'notRunning');
    assert.doesNotMatch(P.w.document.body.textContent, /don't match as they should/);
    P.w.close();
  }
});

// S16: in range is not always "nothing": sharp repeating hits, or a jump to twice the last reading, are said under the grade.
test('S16: a calm grade with sharp repeating hits, or a rise from the spot usual, never says "Nothing stands out"', async () => {
  const P = await load('');
  P.start(); P.click('.rt-bar [data-act="next"]');
  const h = sig(0.3); [h.x, h.x2].forEach((x, c) => { for (let i = 0; i < x.length; i += 539) for (let j = 0; j < 6 && i + j < x.length; j++) x[i + j] += (c ? 0.0398 : 0.02) * (j % 2 ? -1 : 1); });
  const p = await P.record(h, 'm2', 'main');
  assert.ok(p.vib.level5 >= 1 && p.vib.level5 <= 2, 'calm: ' + p.vib.level5); assert.ok(p.vib.impact >= 6, 'knock ' + p.vib.impact);
  assert.match(P.q('.rt-vib').textContent, /sharp, repeating hits\. Send it to Ace/); assert.doesNotMatch(P.q('.rt-vib').textContent, /Nothing stands out/);
  P.w.close();
  // the last two vibration checks at the same spot read 0.013 (Build 3.4: the one trend rule needs at least 2 earlier readings)
  const st = SEED(); st.sites[0].machines[1].log.push({ t: Date.now() - 14 * 864e5, tool: 'vib', level: 1, text: 'SAMPLE check', data: { spot: 'main', mode: 'sensor', overall: 0.013, unit: 'in/s' } },
    { t: Date.now() - 7 * 864e5, tool: 'vib', level: 1, text: 'SAMPLE check', data: { spot: 'main', mode: 'sensor', overall: 0.013, unit: 'in/s' } });
  const Q = await load('', { store: st });
  Q.start(); Q.click('.rt-bar [data-act="next"]');
  const q = await Q.record(sig(0.4), 'm2', 'main');
  assert.ok(q.vib.level5 <= 2, 'still calm');
  // The one trend rule's words, the same as the vibration check's (was "gone up to N times the last reading").
  assert.match(Q.q('.rt-vib').textContent, /Still in range\. Up \d+% from this spot's usual \(about 0\.013 in\/s\)\. Check it again soon/);
  assert.match(Q.q('.rt-vib [data-usual="up"]').textContent, /^Up \d+% from this spot's usual \(about 0\.013 in\/s\)\.$/, 'and in Details');
  Q.w.close();
});

// ---------- F3 ----------
test('F3: the typed Vibration box is hidden when the phone records with the sensor; a value typed earlier moves to the meter reading', async () => {
  const P = await load('');
  P.start();
  assert.ok(!P.q('[data-rd="Vibration"]'), 'no typed Vibration box: the Betavib goes in Meter reading');
  assert.ok(P.q('#rtMeter'));
  P.w.close();
  // a route started without the sensor, with a typed value, then the sensor is used
  const st = SEED(); st.sites[0].routes = [{ id: 'r3', name: 'Typed', started: Date.now(), finished: null, by: '', summary: '', at: 'm2',
    checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' }],
    items: [{ machineId: 'm2', status: '', ncReason: '', notes: '', action: '', readings: { Vibration: '0.085' }, photos: [], t: null }] }];
  const Q = await load('', { store: st });
  assert.equal(Q.q('[data-rd="Vibration"]').value, '0.085', 'a value already typed still shows');
  Q.state.next = sig(1); Q.click('.rt-bar [data-act="rec10"]'); await sleep(20);
  assert.ok(!Q.q('.ace-sheet') && Q.q('.rt-step.is-rec'), 'no Replace question: nothing is replaced');
  await waitFor(() => Q.itemOf('m2').vib, 20000, 'reading'); await sleep(60);
  const it = Q.itemOf('m2');
  assert.deepEqual(it.points[0].meter, { val: 0.085, unit: 'in/s', tool: 'Betavib LT', point: '' }, 'typed value is now the meter reading');
  assert.equal(it.readings.Vibration, it.vib.overall.toFixed(3));
  assert.match(Q.toast(), /0\.085 in\/s you typed is now the meter reading/);
  assert.equal(Q.q('#rtMeter').value, '0.085');
  Q.w.close();
  // meter already filled: the typed value goes to the notes
  st.sites[0].routes[0].items[0].meter = { val: 0.09, unit: 'in/s', tool: 'Betavib LT', point: 'DE' };
  const R = await load('', { store: st });
  await R.record(sig(1), 'm2', 'main');
  const it3 = R.itemOf('m2');
  assert.equal(it3.points[0].meter.val, 0.09); assert.match(it3.notes, /Typed vibration: 0\.085 in\/s\./);
  R.w.close();
});

// ---------- F6 ----------
test('F6: Not checked (Not running, confirmed) after recording keeps the reading, not graded; checked again grades it again', async () => {
  const P = await load('');
  P.start(); P.click('.rt-bar [data-act="next"]');
  const p = await P.record(sig(4), 'm2', 'main');
  assert.equal(P.itemOf('m2').status, 'ALERT');
  P.click('[data-act="status"][data-s="NC"]'); await sleep(20);
  // round 7: only "Not running" and a yes to one question mark the readings as taken while stopped (tests/route-r7.test.js)
  assert.equal(P.q('.ace-sheet h2').textContent, 'Taken while stopped?');
  P.click('.ace-sheet [data-yes]'); await sleep(20);
  let it = P.itemOf('m2');
  assert.ok(it.points[0].vib.notRunning && it.vib.notRunning && it.points[0].vib.level5 === 0, 'marked not running, grade 0');
  assert.ok(!it.readings.Vibration); assert.equal(P.w.AceRoute.entryLevel(it), 0);
  assert.equal(it.points[0].vib.wav, p.vib.wav, 'recording kept');
  assert.match(P.q('.rt-vib').textContent, /not graded/);
  P.click('[data-act="status"][data-s="WATCH"]'); await sleep(20);
  it = P.itemOf('m2');
  assert.ok(!it.points[0].vib.notRunning && it.points[0].vib.level5 === 5 && it.readings.Vibration, 'graded again');
  assert.equal(P.w.AceRoute.entryLevel(it), 3, 'the tapped WATCH IT is the history level (F4)');
  P.w.close();
});

// ---------- F7 ----------
test('F7: removing a recording takes its key off the exported list, and the next recording has a new key', async () => {
  const P = await load('');
  P.start(); P.click('.rt-bar [data-act="next"]');
  const p = await P.record(sig(1), 'm2', 'main');
  P.w.localStorage.setItem('ace-vib-exported-v1', JSON.stringify({ [p.vib.wav]: Date.now(), 'vibrec:x:y:1': 5 }));
  P.click('[data-act="vib-del"]'); await sleep(10); P.click('.ace-sheet [data-yes]'); await sleep(60);
  assert.ok(!P.itemOf('m2').vib && !(P.itemOf('m2').points || []).some(x => x.vib), 'reading removed');
  assert.deepEqual(await P.blobs(), [], 'recording removed');
  assert.deepEqual(Object.keys(JSON.parse(P.w.localStorage.getItem('ace-vib-exported-v1'))), ['vibrec:x:y:1'], 'its key left the exported list, the others stay');
  const q = await P.record(sig(1), 'm2', 'main');
  assert.notEqual(q.vib.wav, p.vib.wav, 'a new key');
  assert.ok(!JSON.parse(P.w.localStorage.getItem('ace-vib-exported-v1'))[q.vib.wav], 'not counted as exported');
  P.w.close();
});

// ---------- F8 ----------
test('F8: deleting a route says how many recordings are not downloaded yet and offers the download first', async () => {
  const P = await load('');
  P.start(); await P.record(sig(1), 'm1', 'a'); await P.record(sig(1), 'm1', 'b');
  const keys = await P.blobs();
  P.w.localStorage.setItem('ace-vib-exported-v1', JSON.stringify({ [keys[0]]: Date.now() }));
  P.click('.rt-top [data-act="review"]'); P.click('[data-act="home"]'); P.click('[data-act="delete-run"]'); await sleep(10);
  const sh = P.q('.ace-sheet');
  assert.match(sh.textContent, /1 recording on this route is not in a data download yet/);
  assert.equal(P.q('.ace-sheet [data-dl]').getAttribute('href'), '../settings/#vdH'); assert.match(P.q('.ace-sheet [data-dl]').textContent, /Download the data first/);
  P.click('.ace-sheet [data-no]'); await sleep(20);
  assert.equal(P.data().sites[0].routes.length, 1, 'Cancel keeps it');
  P.click('[data-act="delete-run"]'); await sleep(10); P.click('.ace-sheet [data-yes]'); await waitFor(async () => !(await P.blobs()).length, 3000, 'recordings removed').catch(() => {});
  assert.equal(P.data().sites[0].routes.length, 0); assert.deepEqual(await P.blobs(), []);
  assert.deepEqual(JSON.parse(P.w.localStorage.getItem('ace-vib-exported-v1')), {}, 'exported list cleaned');
  P.w.close();
});

// ---------- small ones ----------
test('A5 and C2: "graded on the part where it ran" only when part was used; HP missing says so on the result', async () => {
  const st = SEED(); delete st.sites[0].machines[1].hp;
  const P = await load('', { store: st });
  P.start(); P.click('.rt-bar [data-act="next"]');
  const run = P.runNow(), s = sig(1), sr = s.sr;
  // loud and quiet seconds in turn: not steady, nothing trimmed
  const alt = a => a.map((v, i) => v * (Math.floor(i / sr) % 2 ? 0.3 : 1));
  await P.w.AceRoute.addSamples({ runId: run.id, mId: 'm2', spotId: 'main', rpm: 1780 }, sr, [alt(s.x), alt(s.x2)], { live: true, label: 'Digiducer 333D06 USB', settings: {} });
  let v = P.itemOf('m2').points[0].vib;
  assert.equal(v.steady, false); assert.ok(!v.used);
  assert.doesNotMatch(v.steadyWarn, /part where it ran/); assert.match(v.steadyWarn, /may be off/);
  assert.match(P.q('.rt-vib').textContent, /Size \(HP\) not set, so this may read high\. Add HP\./);
  assert.ok(P.q('.rt-vib [data-act="edit-machine"][data-id="m2"]'), 'Add HP opens the machine');
  // off for the first 3 seconds: graded on the running part
  const late = a => a.map((x, i) => (i < 3 * sr ? 0 : x));
  await P.w.AceRoute.addSamples({ runId: run.id, mId: 'm2', spotId: 'main', rpm: 1780 }, sr, [late(s.x), late(s.x2)], { live: true, label: 'Digiducer 333D06 USB', settings: {} });
  v = P.itemOf('m2').points[0].vib;
  assert.ok(v.used); assert.match(v.steadyWarn, /part where it ran/);
  P.w.close();
});

test('F10, F11, C12, F13: screen kept on while walking, storage warning, storage kept, bright screen', async () => {
  const P = await load('', { full: true });
  P.start(); await sleep(30);
  assert.ok(P.calls.wake >= 1, 'wake lock asked on the walk');
  assert.ok(!P.q('[data-full]').hidden && /over 80% full/.test(P.q('[data-full]').textContent), 'storage banner on the walk card');
  assert.match(P.toast(), /over 80% full/);
  await P.record(sig(1), 'm1', 'a');
  assert.equal(P.calls.persist, 1, 'persistent storage asked at the first save');
  await P.record(sig(1), 'm1', 'b');
  assert.equal(P.calls.persist, 1, 'only once');
  assert.ok(!P.q('[data-full]').hidden, 'still shown after a recording');
  // screen went off mid-recording: says so, not "plug the sensor back in"
  P.click('.rt-spot[data-spot="c"]');
  P.state.next = sig(1, 3); P.click('.rt-bar [data-act="rec10"]'); await sleep(200);
  Object.defineProperty(P.w.document, 'hidden', { configurable: true, get: () => true }); P.w.document.dispatchEvent(new P.w.Event('visibilitychange'));
  await waitFor(() => /screen went off/.test((P.q('[data-recmsg]') || {}).textContent || '') || /screen went off/.test(P.toast()), 6000, 'screen message');
  Object.defineProperty(P.w.document, 'hidden', { configurable: true, get: () => false });
  P.w.AceUI.close();
  // bright screen
  P.click('.rt-top [data-act="review"]'); P.click('[data-act="home"]');
  const cb = P.q('#rtBright'); assert.ok(cb && /Bright screen for outdoors/.test(cb.parentElement.textContent));
  cb.checked = true; cb.dispatchEvent(new P.w.Event('change', { bubbles: true }));
  assert.ok(P.w.document.documentElement.classList.contains('rt-bright')); assert.equal(P.w.localStorage.getItem('ace-route-bright'), '1');
  const css = fs.readFileSync(path.join(SITE, 'app/route/index.html'), 'utf8');
  assert.match(css, /html\.rt-bright \{ color-scheme: light; --bg: #F3F3F4; --surface: #FFFFFF;/);
  P.w.close();
});

// ---------- build 2, MUST-FIX B: the preview's made-up sensor is never saved as real ----------
test('Sample sensor (artifact preview, track.aceSample): the reading is kept as vib.sample and marked on the walk, review, mail and WAV', async () => {
  const P = await load('', { aceSample: true, label: 'Sample sensor (made up)' });
  P.start();
  const a = await P.record(sig(4), 'm1', 'a');
  assert.equal(a.vib.sample, true, 'vib.sample kept on the route point');
  assert.match(P.q('.rt-spot[data-spot="a"] small').textContent.trim(), /^SAMPLE /, 'the spot chip says SAMPLE');
  assert.match(P.toast() + P.q('.rt-vib').textContent, /Sample reading/i, 'the walk says sample reading');
  assert.ok(P.q('.rt-vib .rt-sample'), 'the reading tile has the SAMPLE tag');
  const b = await P.w.AceStore.blobs.get(a.vib.wav), ab = await new Promise(r => { const fr = new P.w.FileReader(); fr.onload = () => r(fr.result); fr.readAsArrayBuffer(b); }), meta = AceVib.readMeta(ab) || {};
  assert.equal(meta.sample, true, 'the WAV notes say sample');
  const run = P.runNow(), s = P.data().sites[0], m = s.machines.find(x => x.id === 'm1'), it = P.itemOf('m1');
  const body = P.w.AceRoute.mailBody(s, run, [{ m, it, ov: null }]);
  assert.match(body, /SAMPLE readings? \(made up|SAMPLE, made-up data/, 'Send to Ace says sample up top');
  assert.match(body, /\[SAMPLE reading, made up\]/, 'and on the machine line');
  P.click('.rt-top [data-act="review"]');
  assert.ok(P.q('[data-sample-note]'), 'review says the route has made-up readings');
  P.click('[data-act="finish"]'); await sleep(20); if (P.q('.ace-sheet [data-yes]')) { P.click('.ace-sheet [data-yes]'); await sleep(20); }
  let csv = null, name = ''; P.w.__aceRouteSaveFile = async (bl, n) => { name = n || ''; csv = await new Promise(r => { const fr = new P.w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(bl); }); };
  P.click('[data-act="csv"]'); await sleep(10); if (P.q('.ace-sheet [data-yes]')) P.click('.ace-sheet [data-yes]'); await waitFor(() => csv, 3000, 'csv');
  assert.match(csv.split('\r\n')[0], /SAMPLE reading \(made up\)/, 'the readings CSV has a SAMPLE column');
  assert.match(csv, /SAMPLE, made up/, 'and the made-up row says so');
  P.w.close();
  // a real sensor: no sample flag anywhere
  const R = await load('');
  R.start();
  const r = await R.record(sig(1), 'm1', 'a');
  assert.ok(!r.vib.sample, 'a real reading is not a sample');
  assert.doesNotMatch(R.q('.rt-spot[data-spot="a"] small').textContent, /SAMPLE/);
  R.w.close();
});


// ---------- Build 3.1.1: every channel, every repeat, what made it ----------
test('3.1.1: 20 spots walked with repeats keep every recording, every channel and the app and browser details; the data ZIP carries them all', async () => {
  const zlib = require('zlib');
  const unzip = buf => { const b = Buffer.from(buf), out = new Map(); const e = b.length - 22, n = b.readUInt16LE(e + 10); let o = b.readUInt32LE(e + 16);
    for (let i = 0; i < n; i++) { const method = b.readUInt16LE(o + 10), cs = b.readUInt32LE(o + 20), nl = b.readUInt16LE(o + 28), el = b.readUInt16LE(o + 30), cl = b.readUInt16LE(o + 32), lo = b.readUInt32LE(o + 42), name = b.slice(o + 46, o + 46 + nl).toString('utf8');
      const lnl = b.readUInt16LE(lo + 26), lel = b.readUInt16LE(lo + 28), raw = b.slice(lo + 30 + lnl + lel, lo + 30 + lnl + lel + cs); out.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw); o += 46 + nl + el + cl; }
    return out; };
  // 7 machines, 20 spots (made-up plant), old saved data shape
  const store = SEED(); const ms = []; let n = 0;
  for (let i = 1; i <= 7; i++) { const k = i === 7 ? 2 : 3, spots = []; for (let j = 0; j < k; j++) { spots.push({ id: 'p' + (++n), name: 'SAMPLE point ' + n, hist: [] }); }
    ms.push({ id: 'x' + i, name: 'SAMPLE machine ' + i, type: 'motor', hp: 25, rpm: 1780, log: [], route: { crit: 'B' }, spots }); }
  store.sites[0].machines = ms;
  const before = JSON.stringify(store);
  const P = await load('', { store });
  assert.ok(P.data().sites[0].machines.length === 7, 'old saved data opens unchanged'); assert.equal(JSON.stringify(P.data().sites[0].machines.map(m => m.spots.map(x => x.id))), JSON.stringify(JSON.parse(before).sites[0].machines.map(m => m.spots.map(x => x.id))));
  P.start();
  const repeat = new Set(['p2', 'p9', 'p20']); let recs = 0;
  for (const m of ms) {
    P.click('.rt-top [data-act="list"]'); P.click('.ace-sheet [data-go="' + m.id + '"]'); await sleep(10);
    for (const sp of m.spots) {
      for (let r = 0; r < (repeat.has(sp.id) ? 2 : 1); r++) { P.click('.rt-spot[data-spot="' + sp.id + '"]'); await sleep(5); await P.record(sig(1 + r), m.id, sp.id); recs++; }
    }
  }
  assert.equal(recs, 23);
  const run = P.runNow(), pts = run.items.flatMap(it => it.points || []);
  assert.equal(pts.filter(p => p.vib).length, 20, 'one current reading per spot');
  const again = pts.filter(p => Array.isArray(p.earlier) && p.earlier.length);
  assert.deepEqual(again.map(p => p.spotId).sort(), ['p2', 'p20', 'p9'], 'the repeated spots keep their earlier reading');
  again.forEach(p => { assert.ok(p.earlier[0].wav && p.earlier[0].wav !== p.vib.wav && p.earlier[0].t < p.vib.t && p.earlier[0].overall > 0, 'earlier keeps its own time, numbers and recording'); assert.ok(p.vib.overall > p.earlier[0].overall, 'the route shows the newest'); });
  pts.forEach(p => { assert.ok(p.vib.raw === p.vib.wav + ':all', 'all-channels file kept: ' + p.spotId); assert.ok(p.vib.env && /^Build 3\.\d/.test(p.vib.env.app) && p.vib.env.input && p.vib.env.input.channelCount === 2, 'app, browser and input settings kept'); });
  const all = (await P.w.AceStore.blobs.keys()).filter(k => /^vib:/.test(k));
  assert.equal(all.length, 46, '23 recordings plus 23 all-channels files');
  // the all-channels file: two channels, 24-bit, as received
  const rb = await P.w.AceStore.blobs.get(pts[0].vib.raw), ab = Buffer.from(await new Promise(res => { const fr = new P.w.FileReader(); fr.onload = () => res(fr.result); fr.readAsArrayBuffer(rb); }));
  assert.equal(ab.readUInt16LE(22), 2, 'two channels'); assert.equal(ab.readUInt16LE(34), 24, '24-bit');
  // the data ZIP
  const D = P.w.AceVibData, list = D.collect(P.data().sites);
  assert.equal(list.length, 23, 'every recording is a reading in the data file');
  const z = await D.build(list, k => P.w.AceStore.blobs.get(k), { Blob: null });
  const f = unzip(Buffer.concat(z.parts.map(x => Buffer.from(x.buffer ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : x))));
  const dirs = [...f.keys()].filter(k => k.endsWith('/reading.json')).map(k => k.slice(0, -'reading.json'.length));
  assert.equal(dirs.length, 23, 'a folder per recording');
  assert.ok(dirs.every(d => f.has(d + 'recording.wav') && f.has(d + 'recording_all_channels.wav')), 'each folder has the graded channel and every channel');
  const js = dirs.map(d => JSON.parse(f.get(d + 'reading.json').toString()));
  assert.equal(js.filter(j => j.earlier_recording).length, 3, 'three earlier recordings marked');
  assert.ok(js.every(j => j.made_with && /^Build 3\.\d/.test(j.made_with.app) && j.made_with.input && j.made_with.ua != null), 'made_with in every reading.json');
  assert.ok(js.every(j => /every channel the phone passed/.test(j.recording_all_channels)), 'reading.json says what the all-channels file is');
  assert.match(f.get('README.txt').toString(), /recording_all_channels\.wav/); assert.match(f.get('README.txt').toString(), /earlier_recording/);
  assert.equal(z.keys.length, 46, 'all 46 files noted as exported');
  // deleting the route removes all of them, earlier and all-channels files included
  const live = P.w.AceStore.currentSite().routes.find(r => r.id === run.id);
  await P.w.AceRoute.deleteRun(live); await sleep(50);
  assert.deepEqual((await P.w.AceStore.blobs.keys()).filter(k => /^vib:/.test(k)), [], 'deleting the route removes every file');
  P.w.close();
}, { timeout: 400000 });

run();
