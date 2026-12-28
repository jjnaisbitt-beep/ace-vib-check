/* PM route, wave 2 (showcase): the walk kept simple on a phone.
 *   1 A number check keeps numbers only: "abc" in Temperature is not saved, says "Numbers only" and never marks the machine GOOD.
 *   2 A gloved double tap on Save (the bar's big button) saves once and does not start the next spot's recording.
 *   3 Messages come one at a time (a new one replaces the last).
 *   4 A refused microphone: the slot says what to do in the sentence says what to do word for word, Record stays ready.
 *   5 The claude.ai copy's sample hand-off (AceArtifact.sampleHook): nothing scary is said, the spot stays ready to record.
 *   6 Route home: each machine shows its condition today; the up arrows show only after Change the order.
 * Run: NODE_PATH=path/to/node_modules node tests/route-w2.test.js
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
      Object.defineProperty(w.navigator, 'storage', { configurable: true, value: {
        persist: async () => { calls.persist++; return true; }, estimate: async () => (opts.full ? { usage: 90, quota: 100 } : { usage: 10, quota: 100 }) } });
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: async () => { calls.wake++; return { release: async () => {}, addEventListener() {} }; } } });
      if (opts.noMic) return;
      if (opts.gumErr) { Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { throw opts.gumErr(w); } } }); w.AudioContext = class { constructor() { this.sampleRate = 48000; } close() { return Promise.resolve(); } }; if (opts.before) opts.before(w); return; }
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { const track = state.track = { label: opts.label || 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }) };
        return { getAudioTracks: () => [track], getTracks: () => [{ stop() {} }] }; } } });
      class FakeAC {
        constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node, 0), 0); }, disconnect() {} }; }
        feed(node, o) { const x = this.sig.x, x2 = this.sig.x2; if (!node.onaudioprocess || o >= x.length) return;
          const c = Float32Array.from(x.subarray(o, o + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(o, o + node.size)) : null;
          state.chunks++; node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } });
          // state.cutAt: the plug pulled at that chunk (no more sound; state.endTrack: the input ends too). state.freezeAt: the page
          // busy for state.freezeMs at that chunk (nothing runs), then the sound that waited comes in.
          if (state.cutAt && state.chunks >= state.cutAt) { if (state.endTrack && state.track && state.track.onended) state.track.onended(); return; }
          if (state.freezeAt && state.chunks === state.freezeAt) { const t = Date.now(); while (Date.now() - t < state.freezeMs) { /* busy */ } }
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

const pt = (P, mId, spotId) => ((P.itemOf(mId) || {}).points || []).find(x => x.spotId === spotId);

const step = P => (P.w.document.querySelector('.rt-machine') || { dataset: {} }).dataset.step;

test('W1: "abc" in a number check is not a reading and never marks the machine GOOD', async () => {
  const P = await load(); await P.start(); await sleep(20);
  P.click('.rt-rail [data-step="checks"]'); await sleep(20);
  const box = [...P.w.document.querySelectorAll('[data-rd]')].find(e => e.dataset.rd === 'Temperature');
  assert.ok(box, 'Temperature box on the checks step');
  box.focus(); box.value = 'abc'; box.dispatchEvent(new P.w.Event('input', { bubbles: true })); box.dispatchEvent(new P.w.Event('change', { bubbles: true })); await sleep(20);
  const it = P.itemOf('m1') || { readings: {} };
  assert.ok(!(it.readings || {}).Temperature, 'not saved'); assert.ok(!it.status, 'machine still to do');
  assert.match(P.w.document.querySelector('[data-last="Temperature"]').textContent, /Numbers only/);
  box.value = '98'; box.dispatchEvent(new P.w.Event('input', { bubbles: true })); box.dispatchEvent(new P.w.Event('change', { bubbles: true })); await sleep(20);
  assert.equal(P.itemOf('m1').readings.Temperature, '98', 'a number is kept');
  P.w.close();
});

test('W2: a double tap on Save saves once and starts no recording', async () => {
  const P = await load(); await P.start(); await sleep(20);
  await P.record(sig(1), 'm1', 'a');
  await waitFor(() => step(P) === 'meter' && P.q('.rt-res:not(.busy)'), 8000, 'meter step');
  assert.ok(!P.w.document.querySelector('.rt-keys'), 'the answer first: the keypad does not open by itself');
  P.click('[data-act="meter-open"]');
  ['0', '.', '0', '8'].forEach(k => P.click(`[data-kp="${k}"]`));
  const save = P.w.document.querySelector('.rt-bar [data-act="meter-save"]');
  save.dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 1 })); await sleep(5);
  const rec = P.w.document.querySelector('.rt-bar [data-act="rec10"]');
  assert.ok(rec, 'the bar now offers Record for the next spot');
  rec.dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 2 })); await sleep(30);
  assert.ok(!P.w.document.querySelector('.rt-step.is-rec') && !P.w.AceRoute.st.rec, 'the second tap of the double tap started nothing');
  assert.equal(Number(pt(P, 'm1', 'a').meter.val), 0.08, 'the meter value was saved once, on its own spot');
  P.w.close();
});

// B5: a slow double tap (the second tap 0.75 s after Save) on what has become "Record <next spot>" starts nothing; a tap after 0.9 s
// records. The page's clock is stepped by hand, so the test doesn't depend on how fast this computer is.
test('B5: Save, then a second tap 0.75 s later on Record for the next spot, starts no recording', async () => {
  const P = await load(); await P.start(); await sleep(20);
  await P.record(sig(1), 'm1', 'a');
  await waitFor(() => step(P) === 'meter' && P.q('.rt-res:not(.busy)'), 8000, 'meter step');
  P.click('[data-act="meter-open"]'); ['0', '.', '0', '8'].forEach(k => P.click(`[data-kp="${k}"]`));
  const real = P.w.Date.now, t0 = real(); let at = t0; P.w.Date.now = () => at;
  P.w.document.querySelector('.rt-bar [data-act="meter-save"]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 1 }));
  await sleep(30); at = t0 + 750;
  const tap = () => P.w.document.querySelector('.rt-bar [data-act="rec10"]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 1 }));
  assert.ok(!P.w.AceRoute.st.rec, 'nothing recording before the tap'); P.state.next = sig(1); tap(); await sleep(40);
  assert.ok(!P.w.AceRoute.st.rec, 'the slow second tap started nothing');
  at = t0 + 1700; tap(); P.w.Date.now = real; await sleep(40);
  assert.ok(P.w.AceRoute.st.rec, 'a deliberate tap records');
  await waitFor(() => { const p = pt(P, 'm1', 'b'); return p && p.vib; }, 20000, 'reading on b'); await sleep(100);
  P.w.close();
});

test('W3: one message at a time', async () => {
  const P = await load(); await P.start(); await sleep(20);
  P.w.AceRoute.toast('SAMPLE first message'); P.w.AceRoute.toast('SAMPLE second message');
  const msgs = [...P.w.document.querySelectorAll('.ace-toast')].map(t => t.textContent);
  assert.deepEqual(msgs, ['SAMPLE second message'], 'the new one replaced the last');
  P.w.close();
});

test('W4: refused microphone: the sentence says what to do, Record stays ready', async () => {
  const P = await load(null, { gumErr: w => new w.DOMException('denied', 'NotAllowedError') }); await P.start(); await sleep(20);
  P.click('.rt-bar [data-act="rec10"]'); await waitFor(() => P.q('[data-recmsg]') && /Microphone access is off/.test(P.q('[data-recmsg]').textContent), 4000, 'mic message');
  assert.ok(P.q('[data-recmsg]').classList.contains('rt-warn'), 'said as a warning');
  assert.ok(!P.q('.rt-bar [data-act="rec10"]').disabled && P.q('.rt-machine [data-act="vib"]'), 'Record and the WAV file stay a tap away');
  P.w.close();
});

test('W5: the claude.ai sample hand-off says nothing scary', async () => {
  const P = await load(null, { gumErr: w => new w.DOMException('Sample reading instead', 'AbortError'), before: w => { w.AceArtifact = { mic: 'off', sampleHook() {} }; } });
  await P.start(); await sleep(20);
  P.click('.rt-bar [data-act="rec10"]'); await sleep(80);
  assert.equal(step(P), 'spot'); assert.ok(!P.w.AceRoute.st.rec, 'not recording');
  assert.ok(!/Stopped|Nothing was saved/.test(P.q('.rt-machine').textContent + P.toast()), 'no "Stopped" message');
  assert.ok(P.q('.rt-bar [data-act="rec10"]') && !P.q('.rt-bar [data-act="rec10"]').disabled, 'ready to record');
  P.w.close();
});

// W6, rewritten for build 3 (one job per tab): Route = where do I go next. The walk order is a plain numbered list, name and place;
// no grade words or trends (those are on Home and the machine page). Up arrows only after Change the order.
test('W6: route home is a plain numbered walk order with no grades; up arrows only after Change the order', async () => {
  const seed = SEED(); const T = Date.now() - 864e5;
  seed.sites[0].machines[1].log = [{ t: T, tool: 'vib', status: 'ALERT', text: 'SAMPLE reading', data: { summary: true, bySpot: [{ id: '', level: 5 }] } }];
  const P = await load(null, { store: seed }); await sleep(20);
  assert.ok(!P.w.document.querySelector('[data-act="up"]'), 'no arrows at first');
  const rows = [...P.w.document.querySelectorAll('.rt-order .rt-orow')];
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(r => r.querySelector('.n').textContent), ['1', '2'], 'numbered');
  assert.match(rows[1].textContent, /SAMPLE Cooling pump/);
  const shown = ['.rt-hero', '.rt-order'].map(q => P.w.document.querySelector(q).textContent).join(' ');
  assert.doesNotMatch(shown, /GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE|Stops the line|Last walk said|worse/i, 'no grade, trend or history words in the walk order');
  P.click('[data-act="sorting"]'); await sleep(20);
  assert.ok(P.w.document.querySelector('[data-act="up"]'), 'arrows after Reorder');
  P.click('[data-act="up"]'); await sleep(20);
  assert.match(P.w.document.querySelector('.rt-order .rt-orow b').textContent, /Cooling pump/, 'moved up');
  P.click('[data-act="sorting"]'); await sleep(20);
  assert.ok(!P.w.document.querySelector('[data-act="up"]'), 'Done hides them again');
  P.w.close();
});
// Build 3: during a walk the list says done or to do, and the machine's criticality shows on its own steps, not in the list.
test('Route list during a walk: numbered, Done or To do, You are here; "Stops the line" on the machine\'s step', async () => {
  const P = await load(); await P.start(); await sleep(20);
  assert.match(P.w.document.querySelector('.rt-where').textContent, /Stops the line if it fails/, 'criticality A on the step');
  P.click('.rt-rail [data-step="status"]'); P.click('[data-act="status"][data-s="OK"]'); await sleep(20);
  P.click('.rt-bar [data-act="next"]'); await sleep(20);
  P.click('.rt-top [data-act="list"]'); await sleep(30);
  const sh = [...P.w.document.querySelectorAll('.ace-sheet')].filter(x => !x.closest('.mo-ghost')).pop();
  const rows = [...sh.querySelectorAll('.rt-orow')];
  assert.match(rows[0].textContent, /SAMPLE Furnace fan[^]*Done/); assert.match(rows[1].textContent, /You are here/);
  assert.doesNotMatch(sh.textContent, /GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE|Stops the line/, 'no grades or criticality in the list');
  P.w.close();
});

test('W7 (S2): a sensor named "Default" is graded when its two channels confirm it, and not when they are the same', async () => {
  const P = await load(null, { label: 'Default' }); await P.start(); await sleep(20);
  const a = await P.record(sig(1), 'm1', 'a');
  assert.ok(!a.vib.ungraded && !a.vib.micWarn && a.vib.level5 > 0, 'graded: the ratio settles it, not the name');
  P.w.close();
  const Q = await load(null, { label: 'Default' }); await Q.start(); await sleep(20);
  const two = () => { const s = sig(1); s.x2 = s.x.slice(); return s; };
  // b4 (S5): an input the reading would call "not the sensor" stops about a second in, nothing saved; Record anyway keeps it, not graded
  Q.state.next = two(); Q.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => /isn't the sensor[^]*Nothing was saved/.test((Q.w.document.querySelector('[data-recmsg]') || {}).textContent || ''), 15000, 'not the sensor said');
  assert.ok(!(pt(Q, 'm1', 'a') || {}).vib, 'nothing saved');
  Q.state.next = two(); Q.click('[data-act="rec-anyway"]');
  await waitFor(() => (pt(Q, 'm1', 'a') || {}).vib, 20000, 'kept'); await sleep(40);
  assert.equal(pt(Q, 'm1', 'a').vib.ungraded, 'mic', 'two equal channels: kept, not graded');
  Q.w.close();
});

test('W8 (B6): a tap on another spot during the answer never deletes the reading', async () => {
  const P = await load(); await P.start(); await sleep(20);
  P.state.next = sig(4); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.w.AceRoute.st.rec && P.w.AceRoute.st.rec.done, 20000, 'the 10 seconds are in');
  P.w.document.querySelector('.rt-spot[data-spot="b"]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => (pt(P, 'm1', 'a') || {}).vib, 8000, 'reading kept'); await sleep(40);
  assert.equal(pt(P, 'm1', 'a').vib.level5, 5); assert.equal(P.w.AceRoute.st.spot, 'b', 'the walk stays where it was tapped');
  P.w.close();
});

// M5: the sensor pulled part way (the input ends, or the sound simply stops): stops at once, says so, saves nothing, never graded.
for (const end of [true, false]) {
  test('M5: sensor unplugged part way on the route' + (end ? ' (the input ends)' : ' (no more sound)') + ': not graded, nothing saved, says so', async () => {
    const P = await load(); await P.start(); await sleep(20);
    Object.assign(P.state, { cutAt: 15, endTrack: end });
    P.state.next = sig(4); P.click('.rt-bar [data-act="rec10"]');
    await waitFor(() => /No signal: plug the sensor back in/.test((P.w.document.querySelector('.rt-machine') || {}).textContent || ''), 8000, 'No signal said');
    await sleep(300);
    const p = pt(P, 'm1', 'a'); assert.ok(!p || !p.vib, 'nothing saved'); assert.ok(!(P.itemOf('m1') || {}).status, 'status untouched');
    assert.equal(P.w.AceRoute.st.rec, null, 'recording ended');
    P.w.close();
  });
}
// N1: the page frozen for 2 s mid-recording (the phone busy): the sound that waited arrives and the reading is graded and kept.
test('N1: a long freeze mid-recording on the route still grades and keeps the reading', async () => {
  const P = await load(); await P.start(); await sleep(20);
  Object.assign(P.state, { freezeAt: 12, freezeMs: 2200 });
  const p = await P.record(sig(1), 'm1', 'a');
  assert.ok(p.vib.level5 >= 1 && !p.vib.ungraded, 'graded: ' + p.vib.ungraded);
  assert.doesNotMatch(P.w.document.body.textContent, /No signal|stopped sending sound/);
  P.w.close();
});

// C6: Finish route tapped twice (180 ms apart): the question stays up, the route stays open. Its Finish works once it has been up a moment.
test('C6: a double tap on "Finish route" never answers "Finish with n not done?"', async () => {
  const P = await load(); await P.start(); await sleep(20);
  P.click('.rt-top [data-act="review"]'); await sleep(30);
  const fin = P.w.document.querySelector('.rt-bar [data-act="finish"]'); assert.ok(fin, 'Finish route on Review');
  fin.dispatchEvent(new P.w.MouseEvent('click', { bubbles: true, detail: 1 })); await sleep(180);   // a real tap (detail 1)
  const yes = P.w.document.querySelector('.ace-sheet [data-yes]'); assert.ok(yes && /Finish/.test(yes.textContent), 'question up');
  yes.click(); await sleep(30);   // the second tap of the double tap lands on the red Finish
  assert.ok(P.w.document.querySelector('.ace-sheet [data-yes]'), 'question still up'); assert.ok(!P.runNow().finished, 'route still open');
  await sleep(500); P.w.document.querySelector('.ace-sheet [data-yes]').click(); await sleep(50);
  assert.ok(P.runNow().finished, 'a deliberate tap finishes it');
  P.w.close();
});

// B10: this phone's storage is full: the reading shows a red NOT SAVED and its spot gets no tick (it would be gone after a reload).
// Once a save goes through again, the reading is kept and the tick comes back.
test('B10: storage full on the route: red NOT SAVED, no tick on the spot; ticked once a save works again', async () => {
  const P = await load(); await P.start(); await sleep(20);
  const S = P.w.Storage.prototype, real = S.setItem;
  S.setItem = function () { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
  const t0 = Date.now(); P.state.next = sig(1); P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => P.w.document.querySelector('[data-notsaved]'), 20000, 'NOT SAVED');
  assert.match(P.w.document.querySelector('[data-notsaved]').textContent, /NOT SAVED\. This phone is full/);
  const pill = () => P.w.document.querySelector('.rt-rail .rt-spot[data-spot="a"]');
  assert.ok(pill() && !pill().classList.contains('done'), 'no tick');
  assert.ok(!(pt(P, 'm1', 'a') || {}).vib, 'nothing in storage');
  S.setItem = real; P.w.AceStore.save(); P.w.AceRoute.render(); await sleep(30);
  assert.ok(pt(P, 'm1', 'a').vib.t >= t0 - 50, 'kept once a save works');
  P.w.close();
});

// S10+B7: a GOOD machine with two spots, walked with gloves: 5 taps or fewer, and the keypad never opens by itself.
test('S10+B7: a two-spot GOOD machine in 5 taps, no keypad by itself', async () => {
  const st = SEED(); st.sites[0].machines[0].spots = JSON.parse(JSON.stringify(SPOTS)).slice(0, 2);
  const P = await load('', { store: st }); await P.start(); await sleep(20);
  let taps = 0; const tap = async sel => { taps++; P.w.document.querySelector(sel).dispatchEvent(new P.w.MouseEvent('click', { bubbles: true })); await sleep(30); };
  P.state.next = sig(0.3); await tap('.rt-bar [data-act="rec10"]');
  await waitFor(() => { const p = pt(P, 'm1', 'a'); return p && p.vib && step(P) === 'meter' && P.q('.rt-res:not(.busy)'); }, 20000, 'reading on a');
  assert.ok(!P.w.document.querySelector('.rt-keys'), 'no keypad by itself');
  await tap('.rt-bar [data-act="meter-save"]');
  P.state.next = sig(0.3); await tap('.rt-bar [data-act="rec10"]');
  await waitFor(() => { const p = pt(P, 'm1', 'b'); return p && p.vib && step(P) === 'meter' && P.q('.rt-res:not(.busy)'); }, 20000, 'reading on b');
  assert.ok(!P.w.document.querySelector('.rt-keys'), 'no keypad by itself');
  await tap('.rt-bar [data-act="meter-save"]');
  assert.equal(step(P), 'status', 'straight to Status: the readings set it'); assert.equal(P.itemOf('m1').status, 'OK');
  await tap('.rt-bar [data-act="next"]');
  assert.equal(P.w.AceRoute.st.mId, 'm2', 'on the next machine');
  assert.ok(taps <= 5, taps + ' taps');
  P.w.close();
});

// Round 4's open question: a FIX SOON reading said WATCH IT on the status step. The readings now say their own five words there.
test('A FIX SOON reading says FIX SOON on the status step, not WATCH IT', async () => {
  const st = SEED(); st.sites[0].machines[0].spots = JSON.parse(JSON.stringify(SPOTS)).slice(0, 1);
  const P = await load('', { store: st }); await P.start(); await sleep(20);
  const p = await P.record(sig(1.6), 'm1', 'a');
  assert.equal(lv5(p.vib), 4, 'the reading is FIX SOON');
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  const say = P.w.document.querySelector('[data-say]');
  assert.match(say.textContent, /Readings say\s*FIX SOON/); assert.ok(say.classList.contains('s4'));
  P.w.close();
});

run();
