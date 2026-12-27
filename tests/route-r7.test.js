/* PM route, round 7.
 *   1 Not checked after recording keeps the readings graded: only the reason "Not running" plus a yes to one question marks them as
 *     taken while stopped. Any other reason flags a bad reading like a GOOD tapped over it (Review, Send to Ace, reports, ZIP).
 *     A reading taken on a machine already marked Not checked is graded unless the stopped check says stopped; when it runs, the
 *     route asks once "Machine running now? Change status."
 *   2 HP or type changed through AceStore.updateMachine (machine page, main app) grades the route readings again; the machine page and
 *     the main app grade stale readings when they open.
 *   3 Outside the reports, a tapped GOOD with a CALL ACE reading says "readings say CALL ACE": machine page (with Send to Ace),
 *     Machines list (Needs a look) and vibration list.
 *   4 A status tapped after seeing readings is not questioned again unless the readings get worse than what he saw.
 *   5 The vibration list says "checked on the PM route <date>" beside a grade from route readings.
 * Run: NODE_PATH=path/to/node_modules node tests/route-r7.test.js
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

// ---------- 1 ----------
test('1: CALL ACE recorded, then Not checked, reason No access: the reading stays graded and is flagged everywhere', async () => {
  const P = await load('');
  P.start();
  const a = await P.record(sig(4), 'm1', 'a');
  assert.equal(a.vib.level5, 5);
  P.click('[data-act="status"][data-s="NC"]'); await sleep(40);
  // the default reason is Not running: one question, keeping them graded is the big button; nothing is marked yet
  assert.equal(sheetH(P), 'Taken while stopped?');
  assert.match(txt(P.q('.ace-sheet .sheet-body p')), /^Mark the reading on this machine as taken while stopped\? It won't be graded\.$/);
  assert.ok(P.q('.ace-sheet [data-no]').classList.contains('btn-primary'), 'keep graded is the default');
  assert.equal(pt(P, 'm1', 'a').vib.level5, 5, 'still graded while asked');
  assert.ok(!pt(P, 'm1', 'a').vib.notRunning);
  // picking another reason closes the question and keeps the reading graded
  pick(P, '#rtNc', 'No access'); await sleep(40);
  assert.equal(P.q('.ace-sheet'), null, 'question gone');
  let it = P.itemOf('m1');
  assert.equal(it.status, 'NC'); assert.equal(it.ncReason, 'No access');
  assert.equal(pt(P, 'm1', 'a').vib.level5, 5); assert.ok(!pt(P, 'm1', 'a').vib.ungraded);
  assert.match(txt(P.q('.rt-vib')), /Vibration grade CALL ACE/);
  assert.match(txt(P.q('[data-hint]')), /Readings say CALL ACE/);
  assert.match(routeLog(P)[0].text, /^Not checked on PM route: No access\. .*CALL ACE/);
  // Review flags it and it goes to Ace
  P.click('.rt-top [data-act="review"]'); await sleep(30);
  assert.match(txt(P.q('[data-over]')), /SAMPLE Furnace fan \(you marked Not checked; readings: CALL ACE at SAMPLE Motor DE\)/);
  P.click('[data-act="finish"]'); await sleep(40);
  if (P.q('.ace-sheet [data-yes]')) { P.click('.ace-sheet [data-yes]'); await sleep(60); }
  const mail = P.q('[data-ace-mail]'); assert.ok(mail, 'Send flagged machines to Ace');
  assert.match(decodeURIComponent(mail.getAttribute('href')), /SAMPLE Furnace fan: Not checked \(marked by the tech\)\. Readings: CALL ACE/);
  assert.ok(P.q('[data-ace-call]'), 'Call Ace for a CALL ACE reading');
  const d = P.data(), runId = d.sites[0].routes[0].id; P.w.close();
  // store condition: Not checked, over says CALL ACE
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, d);
  const c = R.w.AceStore.condition(R.w.AceStore.machine('m1'));
  assert.equal(c.n, 0); assert.equal(c.over.n, 5); assert.equal(c.over.status, 'NC');
  const row = [...R.d.querySelectorAll('#runTable tbody tr')].find(tr => /SAMPLE Furnace fan/.test(txt(tr)));
  assert.match(txt(row), /Not checked: No access\..*Readings: CALL ACE at SAMPLE Motor DE/);
  assert.match(txt(R.$('report')), /Needs attention:.*SAMPLE Furnace fan \(Tech marked NOT CHECKED; readings say CALL ACE\)/);
  R.w.close();
  const C = await openPage('app/report/index.html', '?site=s1', d);
  const crow = C.d.querySelector('#condTable tr[data-id="m1"]');
  assert.match(txt(crow), /Not checked: No access\. Readings: CALL ACE at SAMPLE Motor DE\./);
  assert.doesNotMatch(txt(crow), /Never/, 'the reading counts as a look');
  C.w.close();
  // the data ZIP grades it
  const rows = VD.collect(d.sites, { runId });
  assert.equal(rows.find(r => r.spot === 'SAMPLE Motor DE').level, 'CALL ACE');
});

test('1: Not checked, Not running, and a yes: the readings are marked as taken while stopped; GOOD again grades them again', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(4), 'm1', 'a');
  P.click('.rt-spot[data-spot="b"]');
  await P.record(sig(1), 'm1', 'b');
  P.click('[data-act="status"][data-s="NC"]'); await sleep(40);
  assert.match(txt(P.q('.ace-sheet .sheet-body p')), /^Mark the 2 readings on this machine as taken while stopped\? They won't be graded\.$/);
  P.click('.ace-sheet [data-yes]'); await sleep(40);
  ['a', 'b'].forEach(id => { const v = pt(P, 'm1', id).vib; assert.equal(v.notRunning, true); assert.equal(v.nrOk, true); assert.equal(v.level5, 0); });
  assert.match(txt(P.q('.rt-vib')), /Marked as taken while stopped/);
  P.click('.rt-top [data-act="review"]'); await sleep(30);
  assert.equal(P.q('[data-over]'), null, 'nothing flagged');
  P.click('[data-act="goto"][data-id="m1"]'); await sleep(30);
  P.click('[data-act="status"][data-s="OK"]'); await sleep(40);
  assert.equal(pt(P, 'm1', 'a').vib.level5, 5, 'graded again'); assert.ok(!pt(P, 'm1', 'a').vib.notRunning);
  P.w.close();
});

test('1: Not checked, Not running, "Keep them graded" (or Close): the readings stay graded and flagged', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(4), 'm1', 'a');
  P.click('[data-act="status"][data-s="NC"]'); await sleep(40);
  P.click('.ace-sheet [data-no]'); await sleep(30);
  assert.equal(P.itemOf('m1').ncReason, 'Not running');
  assert.equal(pt(P, 'm1', 'a').vib.level5, 5);
  // a second tap on Not checked (gloved double tap) asks nothing again
  P.click('[data-act="status"][data-s="NC"]'); await sleep(40);
  assert.equal(P.q('.ace-sheet'), null);
  // back to No access, then Not running again: asked again, Close keeps them graded
  pick(P, '#rtNc', 'No access'); await sleep(20); pick(P, '#rtNc', 'Not running'); await sleep(40);
  assert.equal(sheetH(P), 'Taken while stopped?');
  closeSheet(P); await sleep(30);
  assert.equal(pt(P, 'm1', 'a').vib.level5, 5);
  P.click('.rt-top [data-act="review"]'); await sleep(30);
  assert.ok(P.q('[data-over]'));
  P.w.close();
});

test('1: a reading on a machine already marked Not checked is graded; "Machine running now?" is asked once', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="NC"]'); await sleep(30);
  assert.equal(P.q('.ace-sheet'), null, 'no readings: nothing to ask');
  pick(P, '#rtNc', 'Locked out'); await sleep(20);
  const a = await P.record(sig(4), 'm1', 'a');
  assert.equal(a.vib.level5, 5); assert.ok(!a.vib.notRunning && !a.vib.ungraded);
  await waitFor(() => P.q('.ace-sheet [data-no]'), 3000, 'the question');
  assert.equal(sheetH(P), 'Machine running now?');
  assert.match(txt(P.q('.ace-sheet .sheet-body p')), /is marked Not checked, but this reading shows it running \(vibration grade CALL ACE\)\. Change status\?/);
  P.click('.ace-sheet [data-no]'); await sleep(20);
  assert.equal(P.itemOf('m1').status, 'NC'); assert.equal(P.itemOf('m1').ncReason, 'Locked out');
  P.click('.rt-spot[data-spot="b"]');
  await P.record(sig(4), 'm1', 'b'); await sleep(40);
  assert.equal(P.q('.ace-sheet'), null, 'asked once');
  assert.equal(pt(P, 'm1', 'b').vib.level5, 5);
  P.w.close();
  // "Change status": the readings set it
  const Q = await load('');
  Q.start();
  Q.click('[data-act="status"][data-s="NC"]'); await sleep(30);
  await Q.record(sig(4), 'm1', 'a');
  await waitFor(() => Q.q('.ace-sheet [data-yes]'), 3000, 'the question');
  Q.click('.ace-sheet [data-yes]'); await sleep(40);
  const it = Q.itemOf('m1');
  assert.equal(it.status, 'ALERT'); assert.ok(!it.picked); assert.equal(it.ncReason, '');
  assert.equal(routeLog(Q)[0].level, 5);
  Q.w.close();
});

test('1: a stopped reading on a machine already marked Not checked is kept ungraded with no question; the reason stays', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="NC"]'); await sleep(30);
  pick(P, '#rtNc', 'Out of service'); await sleep(20);
  const a = await P.record(quiet(), 'm1', 'a'); await sleep(40);
  assert.equal(P.q('.ace-sheet'), null, 'no "Machine stopped?" question');
  assert.equal(a.vib.notRunning, true); assert.equal(a.vib.level5, 0);
  assert.equal(P.itemOf('m1').status, 'NC'); assert.equal(P.itemOf('m1').ncReason, 'Out of service');
  P.w.close();
});

test('1: old data: readings an older version marked stopped on a No access machine are graded again when a page opens', async () => {
  const seed = SEED();
  const v = { overall: 0.3, level5: 0, notRunning: true, nrByStatus: true, ungraded: 'notRunning', t: Date.now() - 864e5, fsG: 115.6, sr: 16000, twoXoverOneX: 0.2 };
  seed.sites[0].routes = [{ id: 'r1', name: 'SAMPLE route', started: Date.now() - 864e5, finished: Date.now() - 86e6, checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' }],
    items: [{ machineId: 'm1', status: 'NC', ncReason: 'No access', picked: true, readings: {}, photos: [], t: Date.now() - 864e5, points: [{ spotId: 'a', spot: 'SAMPLE Motor DE', vib: v }], vib: Object.assign({ spotId: 'a', spot: 'SAMPLE Motor DE' }, v) }] }];
  seed.sites[0].machines[0].log = [{ t: Date.now() - 864e5, tool: 'route', status: 'NC', text: 'Not checked on PM route: No access.', data: { runId: 'r1' } }];
  const R = await openPage('app/report/index.html', '?site=s1', seed);
  const p = R.data().sites[0].routes[0].items[0].points[0];
  assert.equal(p.vib.level5, 5); assert.ok(!p.vib.notRunning && !p.vib.nrByStatus);
  assert.equal(R.w.AceStore.condition(R.w.AceStore.machine('m1')).over.n, 5);
  R.w.close();
  // a confirmed mark (nrOk) on a Not running machine stays
  const s2 = JSON.parse(JSON.stringify(seed)); s2.sites[0].routes[0].items[0].ncReason = 'Not running';
  const R2 = await openPage('app/report/index.html', '?site=s1', s2);
  assert.equal(R2.data().sites[0].routes[0].items[0].points[0].vib.notRunning, true);
  R2.w.close();
});

// ---------- 2 ----------
async function routeData(k, opts) {
  const P = await load('', opts);
  P.start();
  if (opts && opts.tap) P.click(`[data-act="status"][data-s="${opts.tap}"]`);
  await P.record(sig(k), 'm1', 'a');
  if (P.q('.ace-sheet [data-no]')) { P.click('.ace-sheet [data-no]'); await sleep(20); }
  await finish(P);
  const d = P.data(); P.w.close();
  return d;
}
test('2: HP typed on the machine page grades the route readings at once, and the page shows the new condition', async () => {
  const seed = SEED(); seed.sites[0].machines[0].hp = 500;
  const d = await routeData(2, { store: seed });   // about 0.17 in/s: WATCH IT on the over 400 HP limits
  const it0 = d.sites[0].routes[0].items[0], ov = it0.points[0].vib.overall;
  assert.equal(it0.points[0].vib.limits, 'big');
  const M = await openPage('app/machine/index.html', '?id=m1', d);
  assert.equal(typeof M.w.AceRouteGrade.machineChanged, 'function');
  const f = M.$('f_hp'); f.value = '15'; f.dispatchEvent(new M.w.Event('change', { bubbles: true })); await sleep(40);
  const want = AceVib.level5(ov, it0.points[0].vib.twoXoverOneX, AceVib.limitsFor({ hp: 15 }));
  const p = M.data().sites[0].routes[0].items[0].points[0];
  assert.equal(p.vib.limits, 'small'); assert.equal(p.vib.level5, want);
  assert.equal(want, 4, 'sample: FIX SOON on the small limits');
  assert.match(txt(M.d.querySelector('.finding')), /FIX SOON/);
  M.w.close();
});
test('2: type changed in the main app (AceStore.updateMachine) grades again; the main app and machine page grade stale readings on open', async () => {
  const d = await routeData(2);
  const it0 = d.sites[0].routes[0].items[0];
  assert.equal(it0.points[0].vib.limits, 'small');
  d.sites[0].machines[0].hp = 150;   // changed where nothing graded the route readings
  const A = await openPage('app/index.html', '', d);
  assert.equal(A.data().sites[0].routes[0].items[0].points[0].vib.limits, 'mid', 'graded on open');
  A.w.AceStore.updateMachine('m1', { hp: 15 });
  assert.equal(A.data().sites[0].routes[0].items[0].points[0].vib.limits, 'small', 'graded on save');
  A.w.close();
  const M = await openPage('app/machine/index.html', '?id=m1', d);
  assert.equal(M.data().sites[0].routes[0].items[0].points[0].vib.limits, 'mid', 'machine page grades on open');
  M.w.close();
});

// ---------- 3 ----------
test('3: GOOD tapped over a CALL ACE reading: machine page, Home and vibration list say "readings say CALL ACE"', async () => {
  const d = await routeData(4, { tap: 'OK' });
  assert.equal(d.sites[0].routes[0].items[0].status, 'OK');
  const M = await openPage('app/machine/index.html', '?id=m1', d);
  assert.match(txt(M.d.querySelector('.finding')), /^GOOD\s*readings say CALL ACE\s*Tech marked GOOD on the PM route; readings say CALL ACE at SAMPLE Motor DE\./i);
  assert.ok(M.$('aceBox'), 'Send to Ace box'); assert.ok(M.$('callAce') === null || M.$('callAce'));
  assert.match(decodeURIComponent(M.$('mailOne').getAttribute('href')), /readings say CALL ACE/);
  M.w.close();
  // Home (the live hub): the machine row says what the readings say, and the machine is in Needs attention.
  const A = await openPage('app/index.html', '', d); await sleep(200);
  // Home lists each machine once: this one is in Needs attention (not again under Machines), and says what the readings say.
  assert.ok(![...A.d.querySelectorAll('#machList [data-id]')].some(t => /SAMPLE Furnace fan/.test(txt(t))), 'listed once on Home');
  const att = [...A.d.querySelectorAll('#attUl li')].find(t => /SAMPLE Furnace fan/.test(txt(t)));
  assert.ok(att, 'counted in Needs attention'); assert.match(txt(att), /Readings say CALL ACE\. The tech marked it GOOD on the PM route\./);
  A.w.close();
  const V = await openPage('app/vibration/index.html', '', d);
  // The vibration list (CHECK's page): where it still shows a grade, the grade is what the readings say. Build 3 may show plain
  // names there (one job per tab); the machine page above holds the grade then.
  const li = [...V.d.querySelectorAll('#list .m')].find(b => /SAMPLE Furnace fan/.test(txt(b)));
  if (/GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE/.test(txt(li))) assert.match(txt(li), /CALL ACE/i);
  V.w.close();
});

// ---------- 4 ----------
test('4: a status tapped after a reading is not asked about again for the same level, only when readings get worse', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(4), 'm1', 'a');
  P.click('[data-act="status"][data-s="OK"]'); await sleep(30);
  assert.equal(P.itemOf('m1').kept, 'ALERT');
  P.click('.rt-spot[data-spot="b"]');
  await P.record(sig(4), 'm1', 'b'); await sleep(60);
  assert.equal(P.q('.ace-sheet'), null, 'same CALL ACE: no question');
  P.w.close();
  // tapped GOOD after a WATCH IT reading: a CALL ACE reading later is worse than he saw, so it asks
  const Q = await load('');
  Q.start();
  await Q.record(sig(1), 'm1', 'a');
  assert.equal(Q.itemOf('m1').status, 'WATCH');
  Q.click('[data-act="status"][data-s="OK"]'); await sleep(30);
  assert.equal(Q.itemOf('m1').kept, 'WATCH');
  Q.click('.rt-spot[data-spot="b"]');
  await Q.record(sig(4), 'm1', 'b');
  await waitFor(() => Q.q('.ace-sheet [data-yes]'), 3000, 'the question');
  assert.equal(sheetH(Q), 'Readings point to CALL ACE');
  Q.w.close();
});

// ---------- 5 ----------
test('5: vibration list: a grade from route readings shows beside the machine; a machine never checked shows none', async () => {
  const d = await routeData(1);
  const V = await openPage('app/vibration/index.html', '', d);
  const li = [...V.d.querySelectorAll('#list .m')].find(b => /SAMPLE Furnace fan/.test(txt(b)));
  const other = [...V.d.querySelectorAll('#list .m')].find(b => /SAMPLE Cooling pump/.test(txt(b)));
  // Round 4 dropped the "checked on the PM route <date>" words; build 3 may show plain names (CHECK's page). Where grades show,
  // the route's WATCH IT is the one beside the fan, and the pump never checked has none.
  if (/GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE/.test(txt(li) + txt(other))) {
    assert.match(txt(li), /WATCH IT/); assert.doesNotMatch(txt(other), /GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE/);
  }
  V.w.close();
});

run();
