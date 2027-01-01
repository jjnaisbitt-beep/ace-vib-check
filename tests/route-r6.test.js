/* PM route, round 6.
 *   1 a status tapped before a reading never hides a worse reading: the route asks once ("Readings point to CALL ACE. Change status
 *     to CALL ACE?", yes is the big button); No keeps the tech's call, and Review, the mail to Ace, the route report and the condition
 *     report still list the machine with "Tech marked GOOD; readings say CALL ACE". A status tapped after the reading is not questioned.
 *   2 HP set on the vibration check grades the route's readings again at once (app/shared/route-grade.js); the report grades stale
 *     readings before it shows them.
 *   3 an HP or type change never re-dates a run or its history line.
 *   4 Edit machine / Add HP on the walk card's header; the walk comes back on its spot, never on a recorded one that would ask to Replace.
 * Run: NODE_PATH=path/to/node_modules node tests/route-r6.test.js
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

// ---------- 1 ----------
test('1: GOOD tapped before a CALL ACE reading: asked once, yes is the big button and lets the readings set the status', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="OK"]');
  const a = await P.record(sig(4), 'm1', 'a');
  assert.equal(lv5(a.vib), 5, 'sample reads CALL ACE');
  await waitFor(() => P.q('.ace-sheet [data-yes]'), 3000, 'the question');
  assert.equal(txt(P.q('.ace-sheet h2')), 'Readings point to CALL ACE');
  assert.match(txt(P.q('.ace-sheet .sheet-body p')), /you marked it GOOD before this reading\. Change status to CALL ACE\?/);
  const yes = P.q('.ace-sheet [data-yes]'), no = P.q('.ace-sheet [data-no]');
  assert.equal(txt(yes), 'Change to CALL ACE'); assert.equal(txt(no), 'Keep GOOD');
  assert.ok(yes.classList.contains('btn-primary') && yes.classList.contains('btn-lg'), 'yes is the default, bigger button');
  assert.ok(!no.classList.contains('btn-primary') && !no.classList.contains('btn-lg'));
  P.click(yes); await sleep(30);
  const it = P.itemOf('m1');
  assert.equal(it.status, 'ALERT'); assert.ok(!it.picked, 'the readings set it again'); assert.equal(it.autoSet, true);
  assert.equal(routeLog(P)[0].level, 5); assert.equal(routeLog(P)[0].status, 'ALERT');
  assert.equal(P.q('[data-act="status"][data-s="ALERT"]').getAttribute('aria-pressed'), 'true');
  P.w.close();
});

test('1: No keeps the tech\'s GOOD, is not asked again; Review, the mail to Ace, the route report and the condition report still flag it', async () => {
  const P = await load('');
  P.start();
  P.click('[data-act="status"][data-s="OK"]');
  await P.record(sig(4), 'm1', 'a');
  await waitFor(() => P.q('.ace-sheet [data-no]'), 3000, 'the question');
  P.click('.ace-sheet [data-no]'); await sleep(20);
  let it = P.itemOf('m1');
  assert.equal(it.status, 'OK'); assert.equal(it.picked, true); assert.equal(it.kept, 'ALERT');
  P.click('.rt-spot[data-spot="b"]');
  await P.record(sig(4), 'm1', 'b');
  await sleep(60);
  assert.equal(P.q('.ace-sheet'), null, 'asked once: a second CALL ACE spot asks nothing');
  assert.equal(P.itemOf('m1').status, 'OK');
  // Review before finishing: the readings are named beside the tech's status
  P.click('.rt-top [data-act="review"]'); await sleep(30);
  assert.match(txt(P.q('[data-over]')), /SAMPLE Furnace fan \(you marked GOOD; readings: CALL ACE at SAMPLE Motor DE, SAMPLE Motor NDE\)/);
  P.click('[data-act="finish"]'); await sleep(40); if (P.q('.ace-sheet [data-yes]')) { P.click('.ace-sheet [data-yes]'); await sleep(60); }
  assert.ok(P.q('#rtAceH'), 'Send this to Ace is offered');
  const mail = decodeURIComponent(P.q('[data-ace-mail]').getAttribute('href'));
  assert.match(mail, /SAMPLE Furnace fan: GOOD \(marked by the tech\)\. Readings: CALL ACE at SAMPLE Motor DE, SAMPLE Motor NDE\./);
  assert.ok(P.q('[data-ace-call]'), 'CALL ACE readings: the call button too');
  assert.match(txt(P.q('#routeMain')), /Readings: CALL ACE at SAMPLE Motor DE, SAMPLE Motor NDE/);
  const d = P.data(), runId = d.sites[0].routes[0].id;
  assert.equal(P.w.AceStore.condition(P.w.AceStore.machine('m1')).n, 1, 'the stored condition keeps the tech\'s call');
  assert.equal(P.w.AceStore.condition(P.w.AceStore.machine('m1')).over.n, 5, '... and says what the readings say');
  P.w.close();

  // the route report
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, d);
  const row = [...R.d.querySelectorAll('#runTable tbody tr')].find(tr => /SAMPLE Furnace fan/.test(txt(tr)));
  assert.match(txt(row.querySelector('.finding')), /^Tech marked GOOD\. Readings: CALL ACE at SAMPLE Motor DE, SAMPLE Motor NDE\./);
  assert.match(txt(R.d.querySelector('#report .rp-sec')), /Needs attention: SAMPLE Furnace fan \(Tech marked GOOD; readings say CALL ACE\)/);
  assert.doesNotMatch(txt(R.d.getElementById('report')), FINE, 'never "fine" or "no action"');
  assert.ok(R.d.querySelector('#actTable tr[data-over]'), 'on the page-1 action list');
  assert.match(txt(R.d.querySelector('#actTable tr[data-over]')), /Tech marked GOOD; readings say CALL ACE/);
  const card = [...R.d.querySelectorAll('#detailSec .rp-m')].find(c => /SAMPLE Furnace fan/.test(txt(c.querySelector('h3'))));
  assert.ok(card, 'a findings card'); assert.match(txt(card), /Tech's status ?GOOD; readings say CALL ACE at SAMPLE Motor DE, SAMPLE Motor NDE/);
  assert.deepEqual(R.errors, []);
  R.w.close();
  // the condition report
  const C = await openPage('app/report/index.html', '?site=s1', d);
  const cr = C.d.querySelector('#condTable tr[data-id="m1"]');
  assert.equal(cr.dataset.level, '1', 'the tech\'s GOOD is the condition');
  assert.match(txt(cr.querySelector('.finding')), /Tech marked GOOD\. Readings: CALL ACE at SAMPLE Motor DE, SAMPLE Motor NDE\./);
  assert.match(txt(C.d.querySelector('#report .rp-sec')), /Needs attention: SAMPLE Furnace fan \(Tech marked GOOD; readings say CALL ACE\)/);
  assert.doesNotMatch(txt(C.d.getElementById('report')), FINE);
  assert.ok([...C.d.querySelectorAll('#detailSec .rp-m h3')].some(h => txt(h) === 'SAMPLE Furnace fan'), 'in Machines that need attention');
  assert.deepEqual(C.errors, []);
  C.w.close();
  // the machine's own report
  const M = await openPage('app/report/index.html', '?m=m1', d);
  assert.match(txt(M.d.getElementById('report')), /Tech marked GOOD; readings say CALL ACE \(CALL ACE at SAMPLE Motor DE, SAMPLE Motor NDE\)/);
  assert.doesNotMatch(txt(M.d.getElementById('report')), FINE);
  M.w.close();
});

test('1: a status tapped after the reading is the tech\'s call: no question (the reports still name the readings)', async () => {
  const P = await load('');
  P.start();
  await P.record(sig(4), 'm1', 'a');
  assert.equal(P.itemOf('m1').status, 'ALERT', 'set from the reading');
  P.click('[data-act="status"][data-s="OK"]'); await sleep(40);
  assert.equal(P.q('.ace-sheet'), null);
  assert.equal(P.itemOf('m1').status, 'OK'); assert.equal(P.itemOf('m1').picked, true);
  // a calm reading on another spot afterwards asks nothing either (it points to no worse status than the one already declined... or none)
  P.click('.rt-spot[data-spot="b"]');
  await P.record(sig(0.3), 'm1', 'b');
  await sleep(40);
  assert.ok(!P.q('.ace-sheet') || /Readings point to CALL ACE/.test(txt(P.q('.ace-sheet h2'))), 'only the CALL ACE question can show');
  P.w.close();
});

// ---------- 3 ----------
test('3: an HP change grades old runs again without changing when they happened (it.t and the history line\'s t)', async () => {
  const seed = SEED(), m = seed.sites[0].machines[1]; delete m.hp;   // m2: no spots, no HP
  const D = 864e5, june = Date.now() - 190 * D, dec = Date.now() - 7 * D;
  const vib = (ov, lv, t) => ({ overall: ov, level5: lv, limits: 'small', hp: null, t, peakHz: 29.6, oneXHz: 29.6, twoXoverOneX: 0.3, fsG: 115.6, sr: 16000, scale: 'B' });
  const chk = { id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: String(AceVib.LIMITS.warn), alert: String(AceVib.LIMITS.alert), dir: 'high' };
  const mk = (id, t, ov, lv, st) => ({ id, name: id, started: t, finished: t + 3600e3, checks: [chk], items: [{ machineId: 'm2', status: st, autoSet: true, t: t + 60e3, readings: { Vibration: ov.toFixed(3) }, photos: [], notes: '',
    points: [{ spotId: 'main', spot: 'Machine', vib: vib(ov, lv, t + 60e3) }], vib: Object.assign(vib(ov, lv, t + 60e3), { spotId: 'main', spot: 'Machine' }) }] });
  seed.sites[0].routes = [mk('june', june, 0.10, 3, 'WATCH'), mk('dec', dec, 0.06, 2, 'OK')];
  m.log = [{ t: june + 60e3, tool: 'route', status: 'WATCH', level: 3, text: 'June', data: { runId: 'june', vib: true } }, { t: dec + 60e3, tool: 'route', status: 'OK', level: 2, text: 'Dec', data: { runId: 'dec', vib: true } }];
  const P = await load('', { store: seed });
  P.click('[data-act="edit-machine"][data-id="m2"]'); await sleep(30);
  P.q('#mfHp').value = '100'; P.q('.ace-sheet form').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(80);
  const d = P.data(), r = d.sites[0].routes, log = d.sites[0].machines[1].log.filter(e => e.tool === 'route');
  const jun = r.find(x => x.id === 'june').items[0];
  assert.equal(jun.points[0].vib.limits, 'mid', 'graded again on the new HP');
  assert.equal(jun.status, 'OK', 'the status the readings set follows the new grade');
  assert.equal(jun.t, june + 60e3, 'June stays June'); assert.equal(r.find(x => x.id === 'dec').items[0].t, dec + 60e3);
  assert.deepEqual(log.map(e => e.t), [june + 60e3, dec + 60e3], 'history lines keep their times');
  assert.equal(log[0].status, 'OK');
  P.w.close();
});

// ---------- 2 ----------
test('2: HP set on the vibration check grades the route\'s readings again at once (grade, limits, status, history line; times kept)', async () => {
  const seed = SEED(); delete seed.sites[0].machines[0].hp;
  const P = await load('', { store: seed });
  P.start();
  const a = await P.record(sig(1), 'm1', 'a');
  const small = AceVib.level5(a.vib.overall, a.vib.twoXoverOneX, AceVib.limitsFor({})), mid = AceVib.level5(a.vib.overall, a.vib.twoXoverOneX, AceVib.limitsFor({ hp: 150 }));
  assert.ok(small > mid);
  await sleep(450);
  const d0 = P.data(), t0 = d0.sites[0].routes[0].items[0].t, lt0 = routeLog(P)[0].t;
  P.w.close();
  const V = await openPage('app/vibration/index.html', '?m=m1', d0);
  await waitFor(() => !V.$('check').hidden, 3000, 'check screen');
  V.$('editBtn').click(); await waitFor(() => !V.$('edit').hidden, 2000, 'edit screen');
  V.$('eHp').value = '150'; V.$('editForm').dispatchEvent(new V.w.Event('submit', { cancelable: true })); await sleep(40);
  const d = V.data(), it = d.sites[0].routes[0].items[0], pa = it.points.find(p => p.spotId === 'a'), e = d.sites[0].machines[0].log.filter(x => x.tool === 'route')[0];
  assert.equal(d.sites[0].machines[0].hp, 150);
  assert.equal(pa.vib.level5, mid, 'stored grade follows the HP set on the vibration check'); assert.equal(pa.vib.limits, 'mid'); assert.equal(pa.vib.hp, 150);
  assert.equal(it.vib.level5, mid, 'it.vib too');
  assert.equal(it.status, mid >= 3 ? 'WATCH' : 'OK');
  assert.equal(e.data.points[0].level5, mid, 'history line data');
  assert.equal(it.t, t0, 'when it was read stays'); assert.equal(e.t, lt0);
  V.w.close();
});

test('2: the report grades readings left on old limits before it shows them (HP changed where nothing graded them)', async () => {
  const seed = SEED(); delete seed.sites[0].machines[0].hp;
  const P = await load('', { store: seed });
  P.start();
  const a = await P.record(sig(1), 'm1', 'a');
  await finish(P);
  const d = P.data(), runId = d.sites[0].routes[0].id; P.w.close();
  const mid = AceVib.level5(a.vib.overall, a.vib.twoXoverOneX, AceVib.limitsFor({ hp: 150 }));
  d.sites[0].machines[0].hp = 150;   // set somewhere that doesn't grade route readings
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, d);
  const pa = R.data().sites[0].routes[0].items[0].points.find(p => p.spotId === 'a');
  assert.equal(pa.vib.limits, 'mid'); assert.equal(pa.vib.level5, mid, 'stored grade brought up to date');
  const row = [...R.d.querySelectorAll('#runTable tbody tr')].find(tr => /SAMPLE Furnace fan/.test(txt(tr)));
  assert.match(txt(row), new RegExp('SAMPLE Motor DE ' + a.vib.overall.toFixed(3) + ' in/s ' + ['', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'][mid]));
  R.w.close();
  // the settings page has the same helper for the data ZIP
  const S2 = await openPage('app/settings/index.html', '', d);
  assert.equal(typeof S2.w.AceRouteGrade.freshen, 'function');
  assert.equal(S2.w.AceRouteGrade.freshen(), 1, 'one item graded again');
  assert.equal(S2.data().sites[0].routes[0].items[0].points.find(p => p.spotId === 'a').vib.limits, 'mid');
  S2.w.close();
});

// ---------- 4 ----------
test('4: Add HP on the walk card header mid-walk; the walk comes back on its spot, and Record never asks to Replace', async () => {
  const seed = SEED(); delete seed.sites[0].machines[0].hp;
  const P = await load('', { store: seed });
  P.start();
  const hb = P.q('.rt-machine .rt-mrow [data-act="edit-machine"]');
  assert.ok(hb, 'on the header before any reading'); assert.equal(txt(hb), 'Add HP');
  await P.record(sig(1), 'm1', 'a');
  assert.equal(P.picked().spot, 'a'); assert.match(P.q('.rt-bar [data-act="meter-save"]').textContent, /Next: SAMPLE Motor NDE/);
  P.click('.rt-machine .rt-mrow [data-act="edit-machine"]'); await sleep(20);
  P.q('#mfHp').value = '150'; P.q('.ace-sheet form').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(40);
  assert.equal(P.picked().spot, 'a', 'back on A, still waiting for its meter');
  assert.match(P.q('label[for="rtMeter"]').textContent, /Meter at SAMPLE Motor DE/);
  assert.ok(!P.w.document.querySelector('.rt-vib [data-act="edit-machine"]') && P.data().sites[0].machines[0].hp === 150, 'HP set: no Add HP left on the reading');
  P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]'); await sleep(20);
  assert.ok(!(P.q('.ace-sheet h2') && /Replace/.test(P.q('.ace-sheet h2').textContent)), 'no Replace question');
  await waitFor(() => { const p = pt(P, 'm1', 'b'); return p && p.vib; }, 20000, 'reading on B');
  await sleep(60);
  // the older Add HP on a recorded spot's card: afterwards the walk is not left on that recorded spot
  P.click('.rt-spot[data-spot="a"]');
  P.click('.rt-machine .rt-mrow [data-act="edit-machine"]'); await sleep(20);
  P.q('#mfHp').value = '200'; P.q('.ace-sheet form').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(40);
  assert.equal(P.picked().spot, 'c', 'the next spot with no reading');
  P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]'); await sleep(20);
  assert.ok(!(P.q('.ace-sheet h2') && /Replace/.test(P.q('.ace-sheet h2').textContent)), 'no Replace question');
  await waitFor(() => { const p = pt(P, 'm1', 'c'); return p && p.vib; }, 20000, 'reading on C');
  P.w.close();
});

run();
