/* PM route, round 8.
 *   1 A machine the tech said is stopped (reason Not running, or "It's stopped" earlier on the run) never ends up GOOD from a reading
 *     that picked up its neighbours: a GOOD or OKAY reading asks "It's stopped / It's running", It's stopped the big button; It's
 *     stopped, or closing the question, keeps that reading ungraded. WATCH IT or worse still asks "Machine running now?".
 *   2/3 Reports: a Not checked machine read after its status was set keeps its reason; a FIX SOON or worse reading on a Not checked
 *     machine is printed in the condition and machine reports with "Not checked: <reason>" beside it.
 *   4 A status question never opens while the meter box has focus: the value stays on its own spot, the question opens once the
 *     box is left.
 *   5 "Taken while stopped?" makes "Taken while stopped" the big button when the readings grade GOOD or OKAY.
 * Run: NODE_PATH=path/to/node_modules node tests/route-r8.test.js
 * Signals are made up (AceVibLive.sampleSignal, a weak tone and noise), no customer data.
 */
'use strict';
const fs = require('fs'), path = require('path'), util = require('util');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { test, run, assert } = require('./lib/harness');
const { createFakeIndexedDB } = require('./lib/fake-idb');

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
  const w = dom.window, q = s => w.document.querySelector(s), qa = s => [...w.document.querySelectorAll(s)];
  const click = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) throw new Error('no element ' + s); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
  const setVal = (s, v) => { const e = q(s); if (!e) throw new Error('no field ' + s); e.value = v; e.dispatchEvent(new w.Event('input', { bubbles: true })); e.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const data = () => JSON.parse(w.localStorage.getItem('ace-reliability-v1'));
  const runNow = () => (data().sites[0].routes || []).find(r => !r.finished) || (data().sites[0].routes || [])[0];
  const itemOf = id => ((runNow() || {}).items || []).find(i => i.machineId === id);
  const blobs = async () => { const k = await w.AceStore.blobs.keys(); return k.filter(x => /^vib:/.test(x)).sort(); };
  const start = () => { click('[data-act="start"]'); q('.ace-sheet form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); };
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
const isBig = el => !!el && el.classList.contains('btn-primary');
// Spot a stopped ("It's stopped" answered), then a neighbour's vibration recorded at spot b: returns the page with the question up.
async function stoppedThenAmbient() {
  const P = await load('');
  P.start();
  P.state.next = quiet(); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => sheetH(P) === 'Machine stopped?', 20000, 'stopped question');
  P.click('.ace-sheet [data-no]');
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib && p.vib.notRunning; }, 20000, 'a saved');
  await sleep(60);
  assert.equal(P.itemOf('m1').status, 'NC'); assert.equal(P.itemOf('m1').ncReason, 'Not running'); assert.equal(P.itemOf('m1').saidStopped, true);
  P.click('.rt-spot[data-spot="b"]'); await sleep(20);
  const b = await P.record(ambient(6), 'm1', 'b');
  assert.equal(b.vib.level5, 1, 'graded GOOD when saved');
  await waitFor(() => P.q('.ace-sheet'), 3000, 'the question');
  return P;
}

// ---------- 1 ----------
test('1: said stopped, then a GOOD reading from the neighbours: "It\'s stopped" is the big button and keeps it ungraded; nothing reads GOOD', async () => {
  const P = await stoppedThenAmbient();
  assert.equal(sheetH(P), 'Machine stopped?');
  assert.match(txt(P.q('.ace-sheet .sheet-body p')), /is marked Not checked \(not running\) and you said it was stopped\. This reading at SAMPLE Motor NDE picked up a little vibration \(0\.01\d in\/s, GOOD\)/);
  assert.ok(isBig(P.q('.ace-sheet [data-no]')), "It's stopped is the big button"); assert.equal(txt(P.q('.ace-sheet [data-no]')), "It's stopped");
  assert.ok(!isBig(P.q('.ace-sheet [data-yes]'))); assert.equal(txt(P.q('.ace-sheet [data-yes]')), "It's running");
  P.click('.ace-sheet [data-no]'); await sleep(40);
  const v = pt(P, 'm1', 'b').vib, it = P.itemOf('m1');
  assert.equal(v.notRunning, true); assert.equal(v.ungraded, 'notRunning'); assert.equal(v.level5, 0); assert.ok(v.overall > 0, 'numbers kept');
  assert.equal(it.status, 'NC'); assert.equal(it.ncReason, 'Not running');
  assert.doesNotMatch(txt(P.q('[data-tag]')), /GOOD/);
  const d = P.data(), runId = d.sites[0].routes[0].id;
  assert.deepEqual(VD.collect(d.sites, { runId }).filter(r => r.machineId === 'm1').map(r => r.level), ['Not graded (not running)', 'Not graded (not running)'], 'no graded GOOD row in the ZIP');
  assert.equal(routeLog(P)[0].level, undefined, 'no level in the history');
  assert.deepEqual(P.errors, []);
  P.w.close();
  const C = await openPage('app/report/index.html', '?site=s1', d);
  assert.equal(C.w.AceStore.condition(C.w.AceStore.machine('m1')).n, 0);
  assert.doesNotMatch(txt(C.d.querySelector('#condTable tr[data-id="m1"]')), /GOOD/);
  C.w.close();
});

test('1: closing the "Machine stopped?" question also keeps the reading ungraded', async () => {
  const P = await stoppedThenAmbient();
  closeSheet(P); await sleep(40);
  assert.equal(P.q('.ace-sheet'), null);
  assert.equal(pt(P, 'm1', 'b').vib.notRunning, true); assert.equal(pt(P, 'm1', 'b').vib.level5, 0);
  assert.equal(P.itemOf('m1').status, 'NC');
  P.w.close();
});

test('1: "It\'s running" lets the readings set the status; the reading stays graded', async () => {
  const P = await stoppedThenAmbient();
  P.click('.ace-sheet [data-yes]'); await sleep(40);
  const it = P.itemOf('m1');
  assert.equal(it.status, 'OK'); assert.ok(!it.saidStopped); assert.equal(it.ncReason, '');
  assert.equal(pt(P, 'm1', 'b').vib.level5, 1);
  assert.equal(pt(P, 'm1', 'a').vib.notRunning, true, 'the reading he said was stopped stays ungraded');
  P.w.close();
});

test('1: Not checked tapped (reason Not running) and a GOOD reading: asked "It\'s stopped / It\'s running"; another reason asks "Machine running now?"', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="NC"]'); await sleep(30);
  assert.equal(P.itemOf('m1').ncReason, 'Not running');
  await P.record(ambient(3), 'm1', 'a');
  await waitFor(() => P.q('.ace-sheet'), 3000, 'the question');
  assert.equal(sheetH(P), 'Machine stopped?');
  assert.match(txt(P.q('.ace-sheet .sheet-body p')), /marked Not checked \(not running\)\. This reading at SAMPLE Motor DE/);
  assert.ok(isBig(P.q('.ace-sheet [data-no]')));
  P.click('.ace-sheet [data-no]'); await sleep(30);
  assert.equal(pt(P, 'm1', 'a').vib.level5, 0);
  // every GOOD reading on it is asked about (the tech can't have meant one stopped spot and one running spot)
  P.click('.rt-spot[data-spot="b"]'); await sleep(20);
  await P.record(ambient(4), 'm1', 'b');
  await waitFor(() => P.q('.ace-sheet'), 3000, 'asked again');
  assert.equal(sheetH(P), 'Machine stopped?');
  P.click('.ace-sheet [data-no]'); await sleep(30);
  P.w.close();
  // reason No access, never said stopped: a GOOD reading means it runs, so "Machine running now?" as before
  const Q = await load('');
  Q.start();
  Q.click('[data-act="status"][data-s="NC"]'); await sleep(30);
  pick(Q, '#rtNc', 'No access'); await sleep(20);
  await Q.record(ambient(3), 'm1', 'a');
  await waitFor(() => Q.q('.ace-sheet'), 3000, 'the question');
  assert.equal(sheetH(Q), 'Machine running now?');
  Q.w.close();
});

test('1: said stopped, then a WATCH IT or worse reading: "Machine running now?" with Change status as the big button', async () => {
  const P = await load('');
  P.start();
  P.state.next = quiet(); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => sheetH(P) === 'Machine stopped?', 20000, 'stopped question');
  P.click('.ace-sheet [data-no]');
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib && p.vib.notRunning; }, 20000, 'a saved'); await sleep(60);
  P.click('.rt-spot[data-spot="b"]'); await sleep(20);
  const b = await P.record(sig(4), 'm1', 'b');
  assert.equal(b.vib.level5, 5);
  await waitFor(() => P.q('.ace-sheet'), 3000, 'the question');
  assert.equal(sheetH(P), 'Machine running now?');
  assert.ok(isBig(P.q('.ace-sheet [data-yes]')), 'Change status is the big button');
  P.click('.ace-sheet [data-no]'); await sleep(30);
  assert.equal(pt(P, 'm1', 'b').vib.level5, 5, 'Keep Not checked keeps the bad reading graded (flagged)');
  P.w.close();
});

// ---------- 2, 3 ----------
const ncSeed = (reason, lv, extra) => {
  const seed = SEED(), T = Date.now() - 2 * 864e5;
  const v = Object.assign({ overall: lv >= 4 ? 0.6 : 0.02, level5: lv, t: T + 5 * 6e4, fsG: 115.6, sr: 16000, twoXoverOneX: 0.2, limits: 'small', hp: 15 }, extra || {});
  seed.sites[0].routes = [{ id: 'r1', name: 'SAMPLE route', started: T - 6e4, finished: T + 36e5, checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' }],
    items: [{ machineId: 'm1', status: 'NC', ncReason: reason, picked: true, readings: {}, photos: [], t: T, points: [{ spotId: 'a', spot: 'SAMPLE Motor DE', vib: v }], vib: Object.assign({ spotId: 'a', spot: 'SAMPLE Motor DE' }, v) }] }];
  seed.sites[0].machines[0].log = [{ t: T, tool: 'route', status: 'NC', text: 'Not checked on PM route: ' + reason + '.', data: { runId: 'r1' } }];
  return seed;
};
test('2: a Not checked machine read after its status was set keeps its reason in the condition report and the machine report', async () => {
  for (const [reason, lv] of [['No access', 1], ['Not running', 1], ['Locked out', 2]]) {
    const seed = ncSeed(reason, lv);
    const C = await openPage('app/report/index.html', '?site=s1', seed);
    const row = txt(C.d.querySelector('#condTable tr[data-id="m1"]'));
    assert.match(row, new RegExp('Not checked: ' + reason + '\\.'), reason + ': ' + row);
    assert.doesNotMatch(row, /No check in the last 12 months/);
    C.w.close();
    const M = await openPage('app/report/index.html', '?m=m1', seed);
    const sum = txt(M.$('report'));
    assert.doesNotMatch(sum, /no check in the last 12 months/i, reason);
    assert.match(sum, reason === 'Not running' ? /because it was not running when it was last walked on the PM route/ : new RegExp('because it was not checked when it was last walked on the PM route \\(' + reason.toLowerCase() + '\\)'));
    M.w.close();
  }
});

test('3: a CALL ACE reading on a Not checked machine is printed in the condition and machine reports with the reason beside it; GOOD is not', async () => {
  const seed = ncSeed('No access', 5);
  const C = await openPage('app/report/index.html', '?site=s1', seed);
  const rows = [...C.d.querySelectorAll('#report tr[data-route="1"][data-nc="1"]')];
  assert.ok(rows.length >= 1, 'the flagged reading is printed');
  assert.match(txt(rows[0]), /SAMPLE Motor DE, PM route.*Not checked: No access\..*0\.600 in\/s rms/);
  assert.match(txt(rows[0]), /CALL ACE/);
  assert.deepEqual(C.errors, []);
  C.w.close();
  const M = await openPage('app/report/index.html', '?m=m1', seed);
  const mrow = M.d.querySelector('#report tr[data-route="1"][data-nc="1"]');
  assert.ok(mrow, 'machine report prints it'); assert.match(txt(mrow), /Not checked: No access\./);
  M.w.close();
  // a calm reading on a Not checked machine stays out (it does not make a stopped or skipped machine look checked)
  const C2 = await openPage('app/report/index.html', '?site=s1', ncSeed('No access', 1));
  assert.equal(C2.d.querySelector('#report tr[data-route="1"]'), null);
  C2.w.close();
  // a stopped reading (not graded) stays out too
  const C3 = await openPage('app/report/index.html', '?site=s1', ncSeed('Not running', 0, { notRunning: true, ungraded: 'notRunning', nrOk: true, overall: 0.6 }));
  assert.equal(C3.d.querySelector('#report tr[data-route="1"]'), null);
  C3.w.close();
});

// ---------- 4 ----------
test('4: a meter value typed while a reading saves stays on its own spot; the status question waits until the box is left', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="OK"]'); await sleep(30);
  P.state.next = sig(4); const t0 = Date.now();
  P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => !P.q('.ace-sheet'), 20000, 'recording sheet closed');
  const box = typeIn(P, '#rtMeter', '0.4');
  assert.equal(box.closest('.rt-meter').dataset.spot, 'a');
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib && p.vib.t >= t0; }, 20000, 'saved');
  await sleep(150);
  assert.equal(P.q('.ace-sheet'), null, 'no question while typing');
  assert.equal(P.q('#rtMeter'), box, 'the box is not redrawn'); assert.equal(P.w.document.activeElement, box, 'focus stays');
  assert.equal(P.picked().spot, 'a', 'the walk waits on the spot being typed for');
  // the rest of the value goes to the same box and spot
  box.value = '0.44'; box.dispatchEvent(new P.w.Event('input', { bubbles: true })); await sleep(50);
  assert.equal(P.q('.ace-sheet'), null);
  box.blur(); await sleep(80);
  await waitFor(() => P.q('.ace-sheet'), 3000, 'question after leaving the box');
  assert.equal(sheetH(P), 'Readings point to CALL ACE');
  assert.equal(pt(P, 'm1', 'a').meter.val, 0.44, 'whole value on spot a');
  assert.ok(!(pt(P, 'm1', 'b') && pt(P, 'm1', 'b').meter), 'nothing on spot b');
  P.click('.ace-sheet [data-no]'); await sleep(60);
  assert.equal(P.picked().spot, 'b', 'then the walk moves on');
  assert.equal(P.q('#rtMeter').value, '', "spot b's box is empty");
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('4: the "Machine stopped?" question also waits for the meter box', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="NC"]'); await sleep(30);
  P.state.next = ambient(9); const t0 = Date.now();
  P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => !P.q('.ace-sheet'), 20000, 'recording sheet closed');
  const box = typeIn(P, '#rtMeter', '0.02');
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib && p.vib.t >= t0; }, 20000, 'saved');
  await sleep(150);
  assert.equal(P.q('.ace-sheet'), null);
  box.dispatchEvent(new P.w.Event('change', { bubbles: true })); box.blur();
  await waitFor(() => P.q('.ace-sheet'), 3000, 'question after leaving the box');
  assert.equal(sheetH(P), 'Machine stopped?');
  assert.equal(pt(P, 'm1', 'a').meter.val, 0.02);
  P.w.close();
});

// ---------- 5 ----------
test('5: "Taken while stopped?" with GOOD or OKAY readings and the reason Not running: "Taken while stopped" is the big button', async () => {
  const P = await load('');
  P.start();
  await P.record(ambient(2), 'm1', 'a');
  assert.equal(pt(P, 'm1', 'a').vib.level5, 1);
  P.click('[data-act="status"][data-s="NC"]'); await sleep(40);
  assert.equal(sheetH(P), 'Taken while stopped?');
  assert.ok(isBig(P.q('.ace-sheet [data-yes]')), 'taken while stopped is the big button'); assert.equal(txt(P.q('.ace-sheet [data-yes]')), 'Taken while stopped');
  assert.ok(!isBig(P.q('.ace-sheet [data-no]')));
  const btns = [...P.qa('.ace-sheet .sheet-body button')]; assert.ok(btns.indexOf(P.q('.ace-sheet [data-yes]')) < btns.indexOf(P.q('.ace-sheet [data-no]')), 'big button first');
  P.click('.ace-sheet [data-yes]'); await sleep(40);
  assert.equal(pt(P, 'm1', 'a').vib.notRunning, true);
  assert.equal(P.itemOf('m1').saidStopped, true);
  P.w.close();
  // WATCH IT or worse: keeping them graded stays the big button
  const Q = await load('');
  Q.start();
  await Q.record(sig(4), 'm1', 'a');
  Q.click('[data-act="status"][data-s="NC"]'); await sleep(40);
  assert.ok(isBig(Q.q('.ace-sheet [data-no]'))); assert.ok(!isBig(Q.q('.ace-sheet [data-yes]')));
  Q.w.close();
});

run();
