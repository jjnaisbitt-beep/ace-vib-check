/* PM route walk with a live sensor, as an Ace tech walks 10 to 12 machines beside a handheld meter:
 * a reading is never lost or filed under the wrong machine (close, Back or a tap outside mid-recording = Stop, nothing saved;
 * replacing a reading asks first and keeps the old one until the new one is saved; the sensor going quiet stops at once),
 * the tech's status holds, the meter reading stays apart from the sensor and is exported, the input details are kept,
 * the bar's Record records on the walk itself, and an open route reopens straight away after a reload.
 * Also AceVibLive's onSilence and signal().
 * Run: NODE_PATH=path/to/node_modules node tests/route-live.test.js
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

const SEED = () => ({ v: 1, sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [
  { id: 'm1', name: 'SAMPLE Supply fan motor', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'A' } },
  { id: 'm2', name: 'SAMPLE Cooling pump', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'B' } }] }],
  current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech', company: '', phone: '' } });

async function load(query, opts) {
  opts = opts || {};
  const errors = [], idb = new Map();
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
      w.indexedDB = createFakeIndexedDB(opts.idb || idb, { onError: e => errors.push('idb: ' + e.message) });
      w.localStorage.setItem('ace-reliability-v1', typeof opts.store === 'string' ? opts.store : JSON.stringify(opts.store || SEED()));
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({
        getAudioTracks: () => [{ label: 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }) }],
        getTracks: () => [{ stop() {} }] }) } });
      class FakeAC {
        constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node, 0), 0); }, disconnect() {} }; }
        feed(node, o) { const x = this.sig.x, x2 = this.sig.x2; if (!node.onaudioprocess || o >= x.length) return;   // a sensor that stops just sends nothing more
          const c = Float32Array.from(x.subarray(o, o + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(o, o + node.size)) : null;
          state.chunks++; node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } });
          setTimeout(() => this.feed(node, o + node.size), opts.gap == null ? 8 : opts.gap); }
      }
      w.AudioContext = FakeAC;
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(30);
  const w = dom.window, q = s => stepFind(w, s);
  const click = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) throw new Error('no element ' + s); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
  const setVal = (s, v) => { const e = q(s); if (!e) throw new Error('no field ' + s); e.value = v; e.dispatchEvent(new w.Event('input', { bubbles: true })); e.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const data = () => JSON.parse(w.localStorage.getItem('ace-reliability-v1'));
  const runNow = () => (data().sites[0].routes || []).find(r => !r.finished) || (data().sites[0].routes || [])[0];
  const itemOf = id => ((runNow() || {}).items || []).find(i => i.machineId === id);
  const blobs = async () => { const k = await w.AceStore.blobs.keys(); return k.filter(x => /^vib:/.test(x) && !/:all$/.test(x)).sort(); };
  const start = () => startWalk(w);
  return { dom, w, q, click, setVal, data, runNow, itemOf, blobs, start, errors, state };
}
// a 10.5 second two-channel sensor signal; k scales the vibration (1: about 0.085 in/s at 1x, OKAY; 4: CALL ACE)
const sig = (k, seconds) => { const s = AceVibLive.sampleSignal({ sr: 16000, seconds: seconds || 10.5, rpm: 1780 }); const f = k || 1; return { sr: s.sr, x: s.chs[0].map(v => v * f), x2: s.chs[1].map(v => v * f) }; };
// Recording with its live view up: the older panel in the step, or the live moment (round 4) that opens out of the Record button.
const live = P => { const h = P.q('[data-live]'), lm = P.w.document.querySelector('.lm-left'); return !!(h && !h.hidden && /s left/.test(h.textContent)) || !!(lm && /s left/.test(lm.textContent)); };

// ---------- AceVibLive ----------
test('AceVibLive: signal() reads the check, onSilence fires once after a second with no chunk, and the line says No signal', async () => {
  const dom = new JSDOM('<div id=h></div>', { runScripts: 'outside-only', pretendToBeVisual: true }), w = dom.window;
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  w.eval(fs.readFileSync(path.join(SITE, 'app/shared/vib-live.js'), 'utf8'));
  let quiet = 0;
  const lv = w.AceVibLive.create(w.document.getElementById('h'), { mode: 'sensor', seconds: 10, sr: 16000, rpm: 1780, onSilence: () => quiet++ });
  assert.equal(lv.signal(), 'none', 'nothing yet: none');
  const s = AceVibLive.sampleSignal({ sr: 16000, seconds: 1, rpm: 1780 });
  for (let o = 0; o < s.chs[0].length; o += 4096) lv.push(Float32Array.from(s.chs[0].subarray(o, o + 4096)), Float32Array.from(s.chs[1].subarray(o, o + 4096)));
  lv.draw();
  assert.equal(lv.signal(), 'ok'); assert.match(w.document.querySelector('.acevl-sig').textContent, /Signal good/);
  await sleep(600); assert.equal(quiet, 0, 'not before a second');
  await sleep(600);
  assert.equal(quiet, 1, 'onSilence once');
  assert.equal(lv.signal(), 'none');
  assert.equal(w.document.querySelector('.acevl-sig').textContent, 'No signal: is the sensor plugged in?');
  lv.draw(); assert.equal(w.document.querySelector('.acevl-sig').textContent, 'No signal: is the sensor plugged in?', 'a draw keeps No signal');
  await sleep(1200); assert.equal(quiet, 1, 'still once');
  // done recording (progress 1): no silence call after that
  let q2 = 0; const lv2 = w.AceVibLive.create(w.document.getElementById('h'), { mode: 'sensor', seconds: 10, sr: 16000, onSilence: () => q2++ });
  lv2.push(Float32Array.from(s.chs[0].subarray(0, 4096))); lv2.progress(1); await sleep(1200);
  assert.equal(q2, 0, 'a finished recording is not silence');
  // the old API still works with no onSilence
  const lv3 = w.AceVibLive.create(w.document.getElementById('h'), { mode: 'sensor', seconds: 10, sr: 16000 }); lv3.push(Float32Array.from(s.chs[0].subarray(0, 4096)));
  await sleep(1100); assert.equal(lv3.signal(), 'none'); lv.destroy(); lv2.destroy(); lv3.destroy();
  w.close();
});

// ---------- 1. close / Back / tap outside while recording ----------
// Recording runs on the walk itself: Stop, the phone's Back, or leaving the step (a tap on another step of the rail) stop it.
const said = P => ((P.w.document.querySelector('[data-recmsg]') || {}).textContent || '') + ' ' + ((P.w.document.querySelector('.ace-live') || {}).textContent || '');
for (const [how, act] of [['Stop', P => P.click('.rt-bar [data-act="rec-stop"]')], ['the phone\'s Back', P => P.w.history.back()], ['a tap on another step', P => P.click('.rt-rail [data-step="status"]')]]) {
  test(`route: ${how} while recording stops it and saves nothing, even after moving to the next machine`, async () => {
    const P = await load('', { gap: 30 });
    P.start(); P.state.next = sig(); P.click('.rt-bar [data-act="rec10"]');
    await waitFor(() => live(P), 5000, 'recording');
    const before = P.state.chunks;
    act(P); await sleep(150);
    assert.ok(!P.w.document.querySelector('.rt-step.is-rec'), 'the live view is gone');
    assert.match(said(P), /Stopped\. Nothing was saved\./);
    P.click('.rt-bar [data-act="next"]');
    await sleep(1800);
    assert.ok(P.state.chunks - before < 5, 'the sensor stopped being read');
    assert.ok(!P.itemOf('m1') || !P.itemOf('m1').vib, 'nothing on machine 1');
    assert.ok(!P.itemOf('m2') || !P.itemOf('m2').vib, 'nothing filed on machine 2');
    assert.deepEqual(await P.blobs(), [], 'no recording kept');
    assert.deepEqual(P.errors, []);
    P.w.close();
  });
}

// ---------- 5. sensor unplugged mid-way ----------
test('route: the sensor going quiet stops at once and says to plug it back in', async () => {
  const P = await load('', { gap: 8 });
  P.start(); P.state.next = sig(1, 3); P.click('.rt-bar [data-act="rec10"]');   // only 3 seconds of sound arrive
  const t0 = Date.now();
  await waitFor(() => /No signal: plug the sensor back in and record again/.test((P.q('[data-recmsg]') || {}).textContent || ''), 4000, 'no signal message');
  assert.ok(Date.now() - t0 < 3500, 'stopped within about a second of the sound stopping, not after the 18 s guard');
  assert.ok(P.q('[data-recmsg]').classList.contains('rt-warn'), 'said in a banner');
  assert.ok(P.q('.rt-bar [data-act="rec10"]') && !P.q('.rt-bar [data-act="rec10"]').disabled, 'Record is ready again');
  assert.ok(!P.itemOf('m1') || !P.itemOf('m1').vib, 'nothing saved');
  P.w.close();
});

// ---------- 7 + 2 + C. four taps, the tech's status holds, input details ----------
test('route: Record, then the checks (Temperature, Pass): the status set by the readings, no status tap', async () => {
  const P = await load('');
  P.start();
  // machine 1: Record 10 s in the bar starts at once (no second tap in the sheet)
  P.state.next = sig(0.5); P.click('.rt-bar [data-act="rec10"]');
  assert.ok(P.q('.rt-step.is-rec [data-live]') && P.q('.rt-where .nm').textContent === 'SAMPLE Supply fan motor', 'recording on the walk, on SAMPLE Supply fan motor');
  await waitFor(() => P.itemOf('m1') && P.itemOf('m1').vib, 20000, 'reading');
  await sleep(50);
  P.setVal('[data-rd="Temperature"]', '120');
  P.click('[data-act="pf"][data-v="pass"]');
  const it = P.itemOf('m1');
  assert.equal(it.readings['Visual check'], 'pass');
  assert.ok(P.q('[data-act="pf"][data-v="pass"]').getAttribute('aria-pressed') === 'true', 'Pass shows pressed');
  assert.equal(it.status, 'OK', 'GOOD from the readings, no status tap');
  assert.ok(it.autoSet && !it.picked);
  // input details for the analyst, in the reading and in the WAV
  const inp = it.vib.input;
  assert.deepEqual(Object.keys(inp).sort(), ['agc', 'channels', 'clip', 'ec', 'label', 'ns', 'sr', 'used']);
  assert.ok(inp.label === 'Digiducer 333D06 USB' && inp.channels === 2 && inp.used === 'B' && inp.ec === false && inp.ns === false && inp.agc === false && inp.sr === 16000 && inp.clip === 0, JSON.stringify(inp));
  const blob = await P.w.AceStore.blobs.get(it.vib.wav), ab = await new Promise(r => { const fr = new P.w.FileReader(); fr.onload = () => r(fr.result); fr.readAsArrayBuffer(blob); });
  assert.deepEqual(AceVib.readMeta(ab).input, inp, 'same details in the WAV');
  assert.ok(it.vib.t > 0 && /taken/.test(P.q('.rt-vib').textContent), 'the reading has its time');
  assert.ok(/Vibration grade/.test(P.q('.rt-vib').textContent), 'the reading names the vibration grade');
  P.click('.rt-rail [data-step="status"]');
  assert.ok(/Machine status/.test(P.q('.rt-machine').textContent) && !P.w.document.querySelector('.rt-vib'), 'and the machine status has its own step: named apart');
  // machine 2: the tech taps GOOD first; a CALL ACE reading never overrides it, and the walk says what the readings point to
  P.click('.rt-bar [data-act="next"]');
  P.click('[data-act="status"][data-s="OK"]');
  P.state.next = sig(4); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.itemOf('m2') && P.itemOf('m2').vib, 20000, 'reading 2');
  await sleep(50);
  const it2 = P.itemOf('m2');
  assert.equal(AceVib.level5(it2.vib.overall, it2.vib.twoXoverOneX, AceVib.limitsFor({ hp: 15 })), 5, 'the reading is CALL ACE (' + it2.vib.overall + ')');
  assert.ok(it2.status === 'OK' && it2.picked, 'the tech\'s GOOD holds');
  assert.ok(!P.q('[data-hint]').hidden && /The readings point to CALL ACE/.test(P.q('[data-hint]').textContent), 'hint: the readings point to CALL ACE');
  P.setVal('[data-rd="Temperature"]', '999');
  assert.equal(P.itemOf('m2').status, 'OK', 'typing a reading does not flip it either');
  assert.deepEqual(P.errors, []);
  P.w.close();
});

// ---------- 3. replace asks first, the old recording stays until the new one is saved ----------
test('route: recording again asks "Replace the reading taken at ...?" and keeps the old one until the new one is saved', async () => {
  const P = await load('');
  P.start(); P.state.next = sig();
  // direction and mounting, one tap each, remembered for the machine
  P.click('[data-act="vib"]'); P.click('.ace-sheet [data-dir="H"]'); P.click('.ace-sheet [data-mount="magnet"]'); P.click('.ace-sheet [data-rec]');
  await waitFor(() => P.itemOf('m1') && P.itemOf('m1').vib, 20000, 'first reading');
  await sleep(50);
  const first = P.itemOf('m1').vib;
  assert.ok(first.dir === 'H' && first.mount === 'magnet', 'direction and mounting stored with the reading');
  assert.deepEqual(await P.blobs(), [first.wav]);
  // Cancel keeps it
  P.click('.rt-bar [data-act="rec10"]'); await sleep(20);
  const t = new Date(first.t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  assert.equal(P.q('.ace-sheet h2').textContent, 'Replace the reading taken at ' + t + '?');
  P.click('.ace-sheet [data-no]'); await sleep(50);
  assert.ok(!P.q('.ace-sheet') && P.itemOf('m1').vib.wav === first.wav && P.state.next, 'Cancel: nothing recorded, old reading kept');
  // Replace, then close mid-way: the old reading and recording are still there
  P.click('.rt-bar [data-act="rec10"]'); await sleep(20); P.click('.ace-sheet [data-yes]'); await sleep(20);
  assert.ok(P.q('.rt-step.is-rec [data-live]'), 'recording again on the walk');
  // Replace and finish: the new reading is saved under its own key and only then the old recording goes
  await waitFor(() => P.itemOf('m1').vib.t !== first.t, 20000, 'second reading');
  await sleep(80);
  const second = P.itemOf('m1').vib;
  assert.ok(second.dir === 'H' && second.mount === 'magnet', 'remembered direction and mounting are used again');
  assert.ok(second.wav && second.wav !== first.wav && /^vib:[\w]+:m1:main:\d+$/.test(second.wav) && second.wav.endsWith(':' + second.t), 'the new recording has its own key, with the spot and the time: ' + second.wav);
  assert.deepEqual(await P.blobs(), [first.wav, second.wav].sort(), 'the old recording is kept beside the new one (Build 3.1.1)');
  { const pt = P.itemOf('m1').points[0]; assert.ok(Array.isArray(pt.earlier) && pt.earlier.length === 1 && pt.earlier[0].wav === first.wav && pt.earlier[0].t === first.t && pt.earlier[0].overall === first.overall, 'the earlier reading keeps its own time, numbers and recording'); assert.equal(pt.vib.wav, second.wav, 'the newest is the one the route shows'); }
  P.w.close();
});

test('route: a replacement stopped part way leaves the old reading and recording as they were', async () => {
  const P = await load('', { gap: 30 });
  P.start(); P.state.next = sig(); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.itemOf('m1') && P.itemOf('m1').vib, 20000, 'first reading'); await sleep(50);
  const first = P.itemOf('m1').vib;
  P.state.next = sig(4); P.click('.rt-bar [data-act="rec10"]'); await sleep(20); P.click('.ace-sheet [data-yes]');
  await waitFor(() => live(P), 5000, 'recording');
  P.click('.rt-bar [data-act="rec-stop"]'); await sleep(1600);
  assert.deepEqual(P.itemOf('m1').vib, first, 'old reading untouched');
  assert.deepEqual(await P.blobs(), [first.wav], 'old recording kept');
  P.w.close();
});

// ---------- 6. meter reading beside the sensor ----------
test('route: the meter reading is kept apart from the sensor, shown beside it and exported', async () => {
  const P = await load('');
  P.start();
  assert.equal(P.q('#rtMeterTool').value, 'Betavib LT', 'meter defaults to Betavib LT');
  P.setVal('#rtMeterPt', 'Motor DE, H');
  P.setVal('#rtMeter', '0.081');
  let it = P.itemOf('m1');
  assert.deepEqual(it.meter, { val: 0.081, unit: 'in/s', tool: 'Betavib LT', point: 'Motor DE, H' });
  P.state.next = sig(); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.itemOf('m1') && P.itemOf('m1').vib, 20000, 'reading'); await sleep(50);
  it = P.itemOf('m1');
  assert.deepEqual(it.meter, { val: 0.081, unit: 'in/s', tool: 'Betavib LT', point: 'Motor DE, H' }, 'the sensor reading left the meter reading alone');
  assert.ok(it.readings.Vibration === it.vib.overall.toFixed(3) && it.readings.Vibration !== '0.081', 'the sensor went to its own field');
  assert.equal(P.q('#rtMeter').value, '0.081');
  assert.match(P.q('.rt-vib [data-side]').textContent, /Meter \(Betavib LT, Motor DE, H\): 0\.081 in\/s/);
  // the next machine remembers the meter; the point is per machine
  P.click('.rt-bar [data-act="next"]');
  assert.ok(P.q('#rtMeterTool').value === 'Betavib LT' && P.q('#rtMeterPt').value === '', 'next machine: same meter, its own point');
  P.click('[data-act="status"][data-s="OK"]');
  P.click('.rt-bar [data-act="review"]'); P.click('[data-act="finish"]'); await sleep(30);
  let csv = null; P.w.__aceRouteSaveFile = async b => { csv = await new Promise(r => { const fr = new P.w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(b); }); };
  P.click('[data-act="csv"]'); await sleep(10); P.click('.ace-sheet [data-yes]'); await waitFor(() => csv, 3000, 'csv');
  const cells = line => { const out = []; let cur = '', qt = false; for (let i = 0; i < line.length; i++) { const ch = line[i];
    if (qt) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') qt = false; else cur += ch; } else if (ch === '"') qt = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; }
    out.push(cur); return out; };
  const rows = csv.replace(/^\ufeff/, '').split('\r\n').map(cells);
  const h = rows[0], r1 = rows.find(r => r[0] === 'SAMPLE Supply fan motor'), col = n => h.indexOf(n);
  ['Sensor overall (in/s rms)', 'Meter reading (in/s)', 'Meter', 'Meter point', 'Sensor channel used'].forEach(n => assert.ok(col(n) >= 0, 'column ' + n));
  assert.equal(Number(r1[col('Sensor overall (in/s rms)')]), it.vib.overall);
  assert.equal(r1[col('Meter reading (in/s)')], '0.081'); assert.equal(r1[col('Meter')], 'Betavib LT');
  assert.equal(r1[col('Meter point')], 'Motor DE, H'); assert.equal(r1[col('Sensor channel used')], 'B');
  P.w.close();
});

// ---------- 8. reopen after reload ----------
test('route: after a reload the open route reopens on the machine you were at', async () => {
  const P = await load('');
  P.start(); P.click('[data-act="status"][data-s="OK"]'); P.click('.rt-bar [data-act="next"]'); await sleep(500);
  const saved = P.w.localStorage.getItem('ace-reliability-v1'); P.w.close();
  const Q = await load('', { store: saved });
  assert.equal(Q.q('.rt-machine').dataset.mid, 'm2');
  assert.ok(Q.q('.rt-bar [data-act="rec10"]'), 'the walk bar with Record 10 s');
  Q.click('.rt-top [data-act="review"]'); Q.click('[data-act="home"]');
  assert.ok(/Resume route/.test(Q.q('#routeMain').textContent), 'route home is a tap away');
  Q.w.close();
});

run();
