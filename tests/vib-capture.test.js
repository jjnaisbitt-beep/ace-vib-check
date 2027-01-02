/* Capture and live view on the vibration check page and the PM route:
 * every reading keeps its recording (WAV with the 'acev' details) in the file store, referenced from the spot history and the log;
 * a failed save keeps the reading and says so; the live view draws while it records and shows no level before the end;
 * sample mode (?sample=1) never writes history; deleting a spot or machine takes its recordings along.
 * Run: NODE_PATH=path/to/node_modules node tests/vib-capture.test.js
 * Signals are made up (AceVibLive.sampleSignal and a clipped sine), no customer data.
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
const LEVEL_WORDS = /\b(GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE)\b/;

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

// A canvas 2D stand-in that records every call, with what the page showed at that moment.
function fakeCanvas(w, log) {
  w.HTMLCanvasElement.prototype.getContext = function () {
    const cv = this, state = {};
    return new Proxy(state, {
      get(t, k) {
        if (k in t) return t[k];
        if (k === 'measureText') return s => ({ width: String(s).length * 6 });
        if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
        if (k === 'createImageData') return (W, H) => ({ data: new Uint8ClampedArray(Math.max(1, W * H * 4)) });
        const lm = !!(cv.closest && cv.closest('.lm'));   // the live moment's canvases (round 4: the route records through it)
        if (!/acevl/.test(cv.className || '') && !lm) return () => {};   // result charts: drawn, not recorded (keeps the test quick)
        if (!/^(fillText|stroke)$/.test(k)) return () => {};
        return (...a) => {
          const live = w.document.getElementById('live'), sheetLive = w.document.querySelector('[data-live]');
          log.push({ cls: cv.className || (lm ? 'lm' : ''), op: String(k), text: k === 'fillText' ? String(a[0]) : '',
            liveText: (live && !live.hidden ? live.textContent : '') + (sheetLive && !sheetLive.hidden ? sheetLive.textContent : '') + ((w.document.querySelector('.lm:not(.graded)') || {}).textContent || ''),
            resHidden: w.document.getElementById('res') ? w.document.getElementById('res').hidden : true });
        };
      },
      set(t, k, v) { t[k] = v; return true; }
    });
  };
  w.HTMLCanvasElement.prototype.toBlob = function (cb) { setTimeout(() => cb(null), 0); };
}

async function load(query, opts) {
  opts = opts || {};
  const errors = [], calls = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push('jsdom: ' + (e && e.message)));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  vc.on('warn', () => {}); vc.on('log', () => {});
  const state = { next: null };
  const file = opts.route ? 'app/route/index.html' : 'app/vibration/index.html';
  const html = fs.readFileSync(path.join(SITE, file), 'utf8');
  const dom = new JSDOM(html, { url: BASE + (opts.route ? 'app/route/' : 'app/vibration/') + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};
      w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
      if (opts.route) Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      fakeCanvas(w, calls);
      if (opts.idb !== false) w.indexedDB = createFakeIndexedDB(new Map(), { onError: e => errors.push('idb: ' + e.message) });
      if (opts.estimate) Object.defineProperty(w.navigator, 'storage', { configurable: true, value: { estimate: async () => opts.estimate } });
      if (opts.store) w.localStorage.setItem('ace-reliability-v1', JSON.stringify(opts.store));
      // Build 3.5: this input passed the quick tap test before (tests/tap-test.test.js covers the test), so one channel is graded as before.
      w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ [(opts.label || 'Digiducer 333D06 USB') + '|1']: 1 }));
      if (opts.dark) w.matchMedia = q => ({ matches: /dark/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      if (opts.noMic) Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: undefined });
      else Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({
        getAudioTracks: () => [{ label: opts.label || 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }) }],
        getTracks: () => [{ stop() {} }] }) } });
      // Chunks arrive a few ms apart, as from a real sensor, so the page can draw between them.
      class FakeAC {
        constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node, 0), 0); }, disconnect() {} }; }
        feed(node, o) { const x = this.sig.x, x2 = this.sig.x2; if (!node.onaudioprocess || o >= x.length) return;
          const c = Float32Array.from(x.subarray(o, o + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(o, o + node.size)) : null;
          node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } });
          setTimeout(() => this.feed(node, o + node.size), opts.gap == null ? 8 : opts.gap); }
      }
      w.AudioContext = FakeAC;
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(30);
  const w = dom.window, $ = id => w.document.getElementById(id);
  return { dom, w, $, errors, state, calls };
}
const store = p => JSON.parse(p.w.localStorage.getItem('ace-reliability-v1'));
const machineNamed = (p, name) => store(p).sites.flatMap(s => s.machines).find(m => m.name === name);
async function addMachine(p, name, rpm) {
  p.$('addBtn').click(); p.$('aName').value = name; p.$('aType').value = 'motor'; p.$('aRpm').value = rpm ? String(rpm) : '';
  p.$('addForm').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
  await waitFor(() => !p.$('check').hidden, 3000, 'check screen');
  p.w.document.querySelector('#mode [data-m="sensor"]').click();
}
// a 10.5 second two-channel sensor signal (the page drops the first half second)
const sensorSig = (sr, rpm) => { const s = AceVibLive.sampleSignal({ sr: sr || 16000, seconds: 10.5, rpm: rpm || 1780 }); return { sr: s.sr, x: s.chs[0], x2: s.chs[1] }; };
async function reading(p, sig) {
  p.state.next = sig; p.$('res').hidden = true; p.$('goBtn').click();
  await waitFor(() => !p.$('res').hidden, 20000, 'result screen');
}
const keysOf = p => p.w.AceStore.blobs.keys().then(k => (k || []).filter(x => /^vibrec:/.test(x) && !/:all$/.test(x)));
// Build 4 (S5): input that isn't the sensor (two channels out of the 1.99 ratio, or one channel named like a microphone) stops at about
// half a second the first time, saving nothing. START again runs to the end and keeps it, ungraded, for Ace.
async function stopsFirst(p, sig, kind) {
  const keys0 = await keysOf(p), st0 = p.w.localStorage.getItem('ace-reliability-v1');
  p.state.next = sig; p.$('res').hidden = true; p.$('goBtn').click();
  await waitFor(() => p.$('noMic').dataset.kind === kind, 20000, kind + ' stop');
  assert.ok(p.$('res').hidden, 'no result'); assert.match(p.$('noMic').textContent, /Nothing was saved/);
  await sleep(50); assert.deepEqual(await keysOf(p), keys0, 'no recording kept'); assert.equal(p.w.localStorage.getItem('ace-reliability-v1'), st0, 'nothing saved');
}
const readBlob = (w, b) => new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsArrayBuffer(b); });

let A;
test('live view draws while it records, with seconds left and a signal check, and no level until the end', async () => {
  A = await load('');
  await addMachine(A, 'Supply fan motor', 1780);
  A.state.next = sensorSig(); A.$('res').hidden = true; A.$('goBtn').click();
  await waitFor(() => A.$('live') && !A.$('live').hidden && /s left/.test(A.$('live').textContent), 5000, 'live panel with seconds left');
  const mid = A.$('live').textContent;
  assert.ok(A.$('how').hidden, 'the how-to steps make room for the live view');
  // Showcase: the running number may show while it records (live data); a level word or a grade colour may not, until the end.
  assert.ok(!LEVEL_WORDS.test(mid), 'no level word while recording: ' + mid);
  assert.ok(![...A.$('live').querySelectorAll('*')].some(el => /var\(--lv[1-5]/.test(el.getAttribute('style') || '')), 'no grade colour while recording');
  await waitFor(() => /Signal good/.test(A.$('live').textContent), 5000, 'signal check says good');
  const sig = A.$('live').querySelector('.acevl-sig');
  assert.ok(sig && sig === A.$('live').querySelector('.acevl').firstElementChild, 'the signal check is the first line of the live panel');
  assert.equal((A.$('live').textContent.match(/s left/g) || []).length, 1, 'the seconds left show once');
  assert.ok(A.$('check').classList.contains('busy') && A.$('goBtn').disabled, 'START is out of the way while it records (the countdown is in the panel)');
  assert.ok(!/per line/.test(A.$('live').textContent) && /0 to 450 Hz/.test(A.$('live').textContent), 'spectrum caption: no "per line", 0 to about 15x running speed: ' + A.$('live').textContent);
  await waitFor(() => !A.$('res').hidden, 20000, 'result screen');
  const live = A.calls.filter(c => /acevl/.test(c.cls));
  assert.ok(live.filter(c => c.cls === 'acevl-wv' && c.op === 'stroke').length >= 2, 'the waveform was drawn more than once while recording');
  assert.ok(live.filter(c => c.cls === 'acevl-sp' && c.op === 'stroke').length >= 2, 'the spectrum was drawn more than once while recording');
  assert.ok(live.every(c => c.resHidden), 'every live draw happened before the result showed');
  assert.ok(live.every(c => !LEVEL_WORDS.test(c.text) && !LEVEL_WORDS.test(c.liveText)), 'no level word drawn or shown during recording');
  assert.ok(live.some(c => /in\/s$/.test(c.text)) && live.some(c => / g$/.test(c.text)) && live.some(c => /Hz$/.test(c.text)), 'spectrum in in/s per line, waveform in g, axis in Hz');
  assert.ok(A.$('live').hidden && !A.$('live').children.length && !A.$('how').hidden, 'the live view is gone once the reading is done');
  assert.ok(LEVEL_WORDS.test(A.$('rWord').textContent), 'the level shows only on the result: ' + A.$('rWord').textContent);
  assert.deepEqual(A.errors, []);
});

test('the recording is saved as a WAV with its details, and the spot history and log point at it', async () => {
  let keys = [];
  await waitFor(async () => (keys = await keysOf(A)).length === 1, 5000, 'recording in the file store');
  const m = machineNamed(A, 'Supply fan motor'), sp = m.spots[0], h = sp.hist[sp.hist.length - 1], e = m.log.filter(x => x.tool === 'vib').pop();
  assert.equal(keys[0], `vibrec:${m.id}:${sp.id}:${h.t}`);
  await waitFor(() => { const mm = machineNamed(A, 'Supply fan motor'); return mm.spots[0].hist.slice(-1)[0].wav === keys[0]; }, 3000, 'hist point refers to the recording');
  const m2 = machineNamed(A, 'Supply fan motor'), e2 = m2.log.filter(x => x.tool === 'vib').pop();
  assert.equal(e2.data.wav, keys[0], 'log entry data.wav');
  // Build 3.1.1: when two channels came in, every channel is kept beside it, and the reading keeps the app and browser details
  { const all = await A.w.AceStore.blobs.keys(), two = (A.w.AceStore.blobs && true);
    await waitFor(() => { const mm = machineNamed(A, 'Supply fan motor'), hh = mm.spots[0].hist.slice(-1)[0]; return hh.env && (hh.raw || hh.rawWarn || !all.includes(keys[0] + ':all')); }, 3000, 'env and raw noted');
    const mm = machineNamed(A, 'Supply fan motor'), hh = mm.spots[0].hist.slice(-1)[0], ee = mm.log.filter(x => x.tool === 'vib').pop();
    assert.ok(hh.env && /^Build 3\.\d/.test(hh.env.app) && ee.data.env && ee.data.env.app === hh.env.app, 'app version on the history point and the log line');
    if ((await A.w.AceStore.blobs.keys()).includes(keys[0] + ':all')) assert.ok(hh.raw === keys[0] + ':all' && ee.data.raw === hh.raw, 'all-channels file referenced'); void two; }
  assert.equal(e2.data.sr, 16000); assert.equal(e2.data.fsG, 58.1); assert.equal(e2.data.scale, 'B'); assert.equal(e2.data.rpm, 1780); assert.equal(e2.data.rpmSource, 'record');
  const blob = await A.w.AceStore.blobs.get(keys[0]), ab = await readBlob(A.w, blob), meta = AceVib.readMeta(ab), wav = AceVib.parseWav(ab);
  assert.deepEqual(Object.keys(meta).sort(), ['app', 'env', 'fsG', 'input', 'kind', 'machine', 'machineId', 'mode', 'overall', 'rpm', 'rpmSource', 'scale', 'siteId', 'spot', 'spotId', 'sr', 't', 'units', 'v'].sort());
  assert.ok(meta.env && /^Build 3\.\d/.test(meta.env.app) && typeof meta.env.ua === 'string', 'app version and browser kept with the recording (Build 3.1.1)');
  assert.equal(meta.app, 'ace-reliability'); assert.equal(meta.v, 2); assert.equal(meta.kind, 'vib-check'); assert.equal(meta.machineId, m.id); assert.equal(meta.spotId, sp.id);
  assert.equal(meta.mode, 'sensor'); assert.equal(meta.fsG, 58.1); assert.equal(meta.scale, 'B'); assert.equal(meta.t, h.t); assert.equal(meta.overall, h.val); assert.equal(meta.siteId, A.w.AceStore.currentSite().id);
  assert.equal(wav.sr, 16000); assert.equal(wav.x.length, 160000, '10 seconds, the channel used');
  // the saved samples give back the same reading
  const again = AceVib.analyze(wav.x, wav.sr, { rpm: 1780, fsG: meta.fsG });
  assert.ok(Math.abs(again.overall - h.val) <= 0.001, 'same overall from the saved WAV: ' + again.overall + ' vs ' + h.val);
  assert.ok(A.$('rRec').hidden, 'no warning when the recording saved');
  assert.ok(e && e.data, 'log entry exists');
});

test('deleting a spot removes its recordings and the log stops pointing at them; deleting the machine removes the rest', async () => {
  // second spot with its own reading
  A.$('againBtn').click(); await waitFor(() => !A.$('check').hidden, 3000, 'check screen');
  A.$('spotAdd').click(); A.$('spotName').value = 'Fan bearing'; A.$('spotForm').dispatchEvent(new A.w.Event('submit', { cancelable: true }));
  await reading(A, sensorSig());
  await waitFor(async () => (await keysOf(A)).length === 2, 5000, 'two recordings');
  const m = machineNamed(A, 'Supply fan motor'), first = m.spots[0];
  // edit: delete the first spot
  A.$('doneBtn').click(); A.w.document.querySelector('#list .m').click(); await waitFor(() => !A.$('check').hidden, 3000, 'check');
  A.$('editBtn').click(); A.w.document.querySelector('#eSpots [data-x="0"]').click();
  await waitFor(() => A.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]'), 3000, 'confirm');
  assert.match(A.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet').textContent, /1 recording from this spot is not downloaded yet and will be deleted too/, 'S2: the confirm says what is not downloaded yet');
  A.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]').click(); await sleep(30);
  A.$('editForm').dispatchEvent(new A.w.Event('submit', { cancelable: true }));
  await waitFor(async () => (await keysOf(A)).length === 1, 5000, 'first spot recording removed');
  const left = await keysOf(A), m2 = machineNamed(A, 'Supply fan motor');
  assert.ok(!left.some(k => k.startsWith(`vibrec:${m.id}:${first.id}:`)) && left[0].startsWith(`vibrec:${m.id}:${m2.spots[0].id}:`), 'only the kept spot\'s recording is left: ' + left);
  assert.ok(m2.log.filter(e => e.tool === 'vib' && e.data && e.data.spot === first.id).every(e => !e.data.wav), 'log entries of the deleted spot no longer point at a recording');
  // delete the machine
  A.$('delMachine').click(); await waitFor(() => A.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]'), 3000, 'confirm');
  A.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]').click();
  await waitFor(async () => (await keysOf(A)).length === 0, 5000, 'machine recordings removed');
  assert.deepEqual(A.errors, []);
});

test('no file store: the reading is kept and the page says the recording was not saved', async () => {
  const P = await load('', { idb: false });
  await addMachine(P, 'Cooling pump', 3550);
  await reading(P, sensorSig(16000, 3550));
  await waitFor(() => !P.$('rRec').hidden, 3000, 'not-saved line');
  assert.match(P.$('rRec').textContent, /recording wasn't saved/);
  const m = machineNamed(P, 'Cooling pump'), h = m.spots[0].hist.slice(-1)[0], e = m.log.filter(x => x.tool === 'vib').pop();
  assert.ok(h && h.val > 0 && !h.wav, 'history point kept, with no recording');
  assert.ok(e && !e.data.wav && e.data.sr === 16000 && e.data.fsG === 58.1, 'log entry kept with its details, no recording');
  assert.ok(LEVEL_WORDS.test(P.$('rWord').textContent));
  assert.deepEqual(P.errors, []);
});

test('storage over 80% full: one line on the result screen', async () => {
  const P = await load('', { estimate: { usage: 900, quota: 1000 } });
  await addMachine(P, 'Air compressor', 1780);
  await reading(P, sensorSig());
  await waitFor(() => !P.$('rRec').hidden, 3000, 'storage line');
  assert.match(P.$('rRec').textContent, /over 80% full/);
  assert.ok(!/wasn't saved/.test(P.$('rRec').textContent), 'the recording itself was saved');
});

test('B10: the phone is out of space for Ace data: the result never says "Saved on this phone"; it says NOT SAVED and Send leads', async () => {
  const P = await load('');
  await addMachine(P, 'Sample full phone motor', 1780);
  const real = P.w.Storage.prototype.setItem;
  P.w.Storage.prototype.setItem = function () { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; throw e; };
  try {
    await reading(P, sensorSig());
    assert.ok(P.$('rKeep').hidden, 'no "Saved on this phone" line');
    // Build 4 (B10): said once, on the answer card (below); the grey line under the buttons no longer repeats it.
    assert.match(P.$('rTop').querySelector('.rs-alarm').textContent, /^NOT SAVED/);
    await sleep(100); assert.match(P.$('rTop').querySelector('.rs-alarm').textContent, /^NOT SAVED/, 'still said once the recording step is done');
    assert.doesNotMatch(P.$('rRec').hidden ? '' : P.$('rRec').textContent, /NOT SAVED/, 'not repeated under the buttons');
    assert.equal(P.$('sendBtn').className, 'big', 'Send to Ace leads');
    assert.equal(P.$('rTop').querySelector('.rs-go').textContent, 'Send to Ace', 'the answer card leads with Send to Ace, at any level');
    // Build 4 (B10): NOT SAVED is on the answer card itself, white on red and said at once, not small grey text under the buttons.
    const al = P.$('rTop').querySelector('.rs-alarm');
    assert.ok(al, 'NOT SAVED on the answer card'); assert.match(al.textContent, /^NOT SAVED/); assert.equal(al.getAttribute('role'), 'alert');
    assert.ok(P.$('rTop').querySelector('.rs-head').contains(al), 'at the top of the card, above the level');
    const css = require('fs').readFileSync(require('path').join(__dirname, '../app/shared/ace-result.css'), 'utf8');
    assert.match(css, /\.rs-alarm \{[^}]*background: #961522;[^}]*color: #fff;[^}]*font-weight: 800/, 'white on dark red, bold');
  } finally { P.w.Storage.prototype.setItem = real; }
  // space again: the next reading is saved and says so
  P.$('againBtn').click(); await waitFor(() => !P.$('check').hidden, 3000, 'check');
  await reading(P, sensorSig());
  assert.ok(!P.$('rKeep').hidden, 'saved again'); assert.doesNotMatch(P.$('rRec').textContent, /NOT SAVED/);
  assert.ok(!P.$('rTop').querySelector('.rs-alarm'), 'no NOT SAVED once it saves');
});

test('sample mode: labelled SAMPLE, runs the live view and analysis, and never writes history, log or recordings', async () => {
  const plain = await load('');
  await addMachine(plain, 'Motor A');
  assert.ok(plain.$('sampleBtn').hidden, 'no sample button when the microphone works and ?sample=1 is not set');
  const P = await load('?sample=1');
  P.w.__aceSampleSpeed = 40;
  await addMachine(P, 'Demo motor', null);
  const before = JSON.stringify(machineNamed(P, 'Demo motor'));
  assert.ok(!P.$('sampleBtn').hidden && /Try a sample reading/.test(P.$('sampleBtn').textContent), 'sample button shows with ?sample=1');
  P.$('sampleBtn').click();
  await waitFor(() => /SAMPLE: made-up reading/.test(P.$('live').textContent) && /s left/.test(P.$('live').textContent), 5000, 'live view labelled SAMPLE');
  assert.ok(!LEVEL_WORDS.test(P.$('live').textContent));
  await waitFor(() => !P.$('res').hidden, 30000, 'sample result');
  assert.match(P.$('rWhere').textContent, /^SAMPLE · Demo motor/);   // round 4: the short SAMPLE mark on the result; rFrom below still says it in full
  assert.match(P.$('rFrom').textContent, /Nothing was saved\./); assert.ok(!P.$('rFrom').hidden);
  assert.ok(LEVEL_WORDS.test(P.$('rWord').textContent) && /in\/s/.test(P.$('rNum').textContent), 'sample gets a normal result screen');
  assert.ok(P.calls.some(c => c.cls === 'acevl-sp' && c.op === 'stroke'), 'live spectrum drawn for the sample');
  await sleep(100);
  assert.equal(JSON.stringify(machineNamed(P, 'Demo motor')), before, 'machine record unchanged: no history, last or log');
  assert.deepEqual(await keysOf(P), [], 'no recording saved');
  assert.ok(P.$('sendBtn').hidden && P.$('againBtn').hidden, 'nothing to send');
  assert.equal(P.w.AceStore.get().vib.mode, 'sensor');
  assert.deepEqual(P.errors, []);
  // no microphone at all: the sample button shows too
  const Q = await load('', { noMic: true });
  await addMachine(Q, 'Motor B');
  assert.ok(!Q.$('sampleBtn').hidden, 'sample button shows when this browser cannot listen');
});

test('signal check words: good, too strong, very weak', async () => {
  assert.equal(AceVibLive.check(0.2, -30, 'sensor').text, 'Signal good');
  assert.equal(AceVibLive.check(0.99, -10, 'sensor').text, 'Too strong: the signal is being cut off');
  assert.equal(AceVibLive.check(0.0001, -90, 'sensor').text, 'Very weak: check the sensor is plugged in and on the machine');
  assert.match(AceVibLive.check(0.0001, -90, 'mic').text, /^Very quiet/);
  assert.ok(AceVibLive.isPhoneMic('iPhone Microphone') && !AceVibLive.isPhoneMic('Digiducer 333D06 USB') && !AceVibLive.isPhoneMic(''), 'phone mic told from the sensor by the track label');
  assert.deepEqual([AceVibLive.viewTop(1780), AceVibLive.viewTop(3600), AceVibLive.viewTop(null), AceVibLive.viewTop(300)], [450, 900, 500, 200], 'live spectrum range: about 15x running speed, 500 Hz unknown');
  // a clipped signal on the page shows the clipping line while recording
  const P = await load('');
  await addMachine(P, 'Loud motor', 1780);
  const sr = 16000, n = Math.round(10.5 * sr), x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.max(-1, Math.min(1, 1.6 * Math.sin(2 * Math.PI * 29.7 * i / sr)));
  P.state.next = { sr, x }; P.$('goBtn').click();
  await waitFor(() => /Too strong: the signal is being cut off/.test(P.$('live').textContent), 5000, 'cut-off line');
  await waitFor(() => !P.$('res').hidden, 20000, 'result');
});

test('phone mic: the live spectrum is in dB, and still no level until the end', async () => {
  const P = await load('');
  await addMachine(P, 'Mic motor', 1780); P.w.document.querySelector('#mode [data-m="mic"]').click();
  const sr = 16000, n = Math.round(10.5 * sr), x = new Float64Array(n); let seed = 5;
  for (let i = 0; i < n; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; x[i] = 0.02 * (seed / 4294967296 - 0.5) + 0.01 * Math.sin(2 * Math.PI * 120 * i / sr); }
  P.state.next = { sr, x }; P.$('goBtn').click();
  await waitFor(() => /Listening/.test(P.$('live').textContent) && /in dB/.test(P.$('live').textContent), 5000, 'mic live view');
  await waitFor(() => !P.$('res').hidden, 20000, 'result');
  const live = P.calls.filter(c => /acevl/.test(c.cls));
  assert.ok(live.some(c => c.text === 'dB, relative'), 'spectrum drawn in dB');
  assert.ok(live.every(c => !LEVEL_WORDS.test(c.text) && !LEVEL_WORDS.test(c.liveText)));
  let keys = []; await waitFor(async () => (keys = await keysOf(P)).length === 1, 5000, 'mic recording saved');
  const meta = AceVib.readMeta(await readBlob(P.w, await P.w.AceStore.blobs.get(keys[0])));
  assert.ok(meta.mode === 'mic' && meta.fsG === null && meta.overall === null && meta.sr === sr, 'mic recording: fsG null, no overall: ' + JSON.stringify(meta));
});

test('the screen is locked while it records: a spot tap, Back or a mode change cannot move the reading', async () => {
  const P = await load('', { gap: 30 });
  await addMachine(P, 'Lock test motor', 1780);
  P.$('spotAdd').click(); P.$('spotName').value = 'Fan bearing'; P.$('spotForm').dispatchEvent(new P.w.Event('submit', { cancelable: true }));
  P.w.document.querySelector('#spots [data-i="0"]').click();
  P.state.next = sensorSig(); P.$('res').hidden = true; P.$('goBtn').click();
  await waitFor(() => !P.$('live').hidden && /s left/.test(P.$('live').textContent), 5000, 'recording');
  const cs = P.w.getComputedStyle;
  assert.ok(P.$('check').classList.contains('busy'), 'check screen locked');
  ['spots', 'mode'].forEach(id => assert.equal(cs(P.$(id)).display, 'none', id + ' hidden while recording'));
  assert.equal(cs(P.w.document.querySelector('#check .links')).display, 'none', 'Back and Edit hidden while recording');
  // taps that still reach the handlers do nothing
  P.w.document.querySelector('#spots [data-i="1"]').click(); P.w.document.querySelector('#mode [data-m="mic"]').click(); P.$('checkBack').click(); P.$('editBtn').click();
  assert.ok(!P.$('check').hidden && P.$('goBtn').disabled && !P.$('live').hidden, 'still recording on the check screen');
  assert.equal(P.w.AceStore.get().vib.mode, 'sensor', 'mode unchanged');
  await waitFor(() => !P.$('res').hidden, 20000, 'result');
  assert.match(P.$('rWhere').textContent, /Lock test motor · Motor$/, 'the reading went to the spot it started on: ' + P.$('rWhere').textContent);
  const m = machineNamed(P, 'Lock test motor');
  assert.ok(m.spots[0].last && !m.spots[1].last, 'saved under the first spot only');
  assert.ok(!P.$('check').classList.contains('busy'), 'unlocked after the reading');
  assert.deepEqual(P.errors, []);
});

test('Stop in the live panel ends the reading, saves nothing and goes back to ready', async () => {
  const P = await load('', { gap: 30 });
  await addMachine(P, 'Stop test motor', 1780);
  const before = JSON.stringify(machineNamed(P, 'Stop test motor'));
  P.state.next = sensorSig(); P.$('res').hidden = true; P.$('goBtn').click();
  await waitFor(() => P.$('live').querySelector('.acevl-stop') && /s left/.test(P.$('live').textContent), 5000, 'Stop button');
  const stops = P.w.document.querySelectorAll('#check button.acevl-stop');
  assert.equal(stops.length, 1, 'one Stop button'); assert.equal(stops[0].textContent, 'Stop');
  stops[0].click();
  await waitFor(() => P.$('live').hidden && !P.$('goBtn').disabled, 3000, 'ready again');
  assert.equal(P.$('goBtn').textContent, 'START'); assert.ok(!P.$('check').classList.contains('busy') && !P.$('check').hidden && P.$('res').hidden, 'ready screen, no result');
  assert.ok(P.$('noMic').hidden, 'no error shown for a stop');
  await sleep(600);
  assert.ok(P.$('res').hidden, 'no result pops up later');
  assert.equal(JSON.stringify(machineNamed(P, 'Stop test motor')), before, 'nothing saved: no history, last or log');
  assert.deepEqual(await keysOf(P), [], 'no recording saved');
  // and it can record again
  await reading(P, sensorSig());
  assert.ok(LEVEL_WORDS.test(P.$('rWord').textContent));
  assert.deepEqual(P.errors, []);
});

test("sensor mode: the phone's own microphone is called out during the recording, after the channel check, not from its name alone", async () => {
  // one channel and a phone label: the phone's own microphone answered
  const P = await load('', { gap: 30, label: 'iPhone Microphone' });
  await addMachine(P, 'Wrong input motor', 1780);
  const s1 = sensorSig(); P.state.next = { sr: s1.sr, x: s1.x }; P.$('goBtn').click();
  await waitFor(() => /s left/.test(P.$('live').textContent), 5000, 'recording');
  // Build 4 (S5): called out after the channel check (about half a second), and the reading stops there, nothing saved
  await waitFor(() => P.$('noMic').dataset.kind === 'sensor-phone-mic', 5000, 'phone mic called out');
  assert.match(P.$('noMic').textContent, /own microphone/); assert.ok(P.$('res').hidden);
  // two channels in the sensor's 1.99 ratio are the sensor, whatever the input's name says (some phones name a USB input oddly)
  const Q = await load('', { gap: 30, label: 'iPhone Microphone' });
  await addMachine(Q, 'Odd name motor', 1780);
  Q.state.next = sensorSig(); Q.$('goBtn').click();
  await waitFor(() => /s left/.test(Q.$('live').textContent), 5000, 'recording');
  await sleep(1200);
  assert.doesNotMatch(Q.$('live').querySelector('.acevl-sig').textContent, /phone's own microphone/, 'no phone mic banner for the sensor\'s two channels');
  await waitFor(() => !Q.$('res').hidden, 20000, 'result');
  assert.notEqual(Q.$('rWord').textContent, 'NOT GRADED', 'graded as the sensor');
});

// The PM route walk shows one step at a time since round 4 (Record 10 s in the walk bar, the live view on the spot's step).
// These keep their checks and go through the walk as a tech would (tests/lib/route-steps.js).
const routeStep = (R, sel) => stepFind(R.w, sel);
const routeClick = (R, sel) => { const e = routeStep(R, sel); if (!e) throw new Error('nothing matches ' + sel); e.dispatchEvent(new R.w.MouseEvent('click', { bubbles: true })); };
const routeItem = R => ((JSON.parse(R.w.localStorage.getItem('ace-reliability-v1')).sites[0].routes || [{ items: [] }])[0].items || [])[0];
test('PM route: Record 10 seconds shows the live view while recording, then the reading', async () => {
  const seed = { v: 1, sites: [{ id: 's1', name: 'Test Plant', machines: [{ id: 'm1', name: 'Supply fan motor', type: 'motor', hp: 15, rpm: 1780, log: [], route: { crit: 'A' } }] }],
    current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech', company: '', phone: '' } };
  const R = await load('', { route: true, store: seed });
  startWalk(R.w);
  assert.ok(!R.w.document.querySelector('.rt-step.is-rec'), 'no live view before recording');
  R.state.next = sensorSig(); routeClick(R, '.rt-bar [data-act="rec10"]');
  await waitFor(() => R.w.document.querySelector('.rt-step.is-rec [data-live]'), 5000, 'route live view');
  assert.ok(!LEVEL_WORDS.test(R.w.document.querySelector('.rt-step.is-rec [data-live]').textContent));
  await waitFor(() => { const it = routeItem(R); return it && it.vib; }, 20000, 'route reading');
  const live = R.calls.filter(c => /acevl|^lm/.test(c.cls || ''));
  assert.ok(live.some(c => c.op === 'stroke'), 'route live view drew while recording');
  assert.ok(live.every(c => !LEVEL_WORDS.test(c.text || '') && !LEVEL_WORDS.test(c.liveText || '')), 'no level word during the route recording');
  const it = routeItem(R);
  await waitFor(() => routeItem(R).vib.wav, 3000, 'route recording saved');
  assert.ok(!routeItem(R).vib.recWarn, 'route recording saved');
  assert.deepEqual(R.errors.filter(e => !/Not implemented/.test(e)), []);
});

test('PM route: Stop saves nothing and Record is ready again', async () => {
  const seed = { v: 1, sites: [{ id: 's1', name: 'Test Plant', machines: [{ id: 'm1', name: 'Supply fan motor', type: 'motor', hp: 15, rpm: 1780, log: [] }] }], current: { site: 's1' }, settings: { who: 'Tech' } };
  const R = await load('', { route: true, store: seed, gap: 30 });
  startWalk(R.w);
  R.state.next = sensorSig(); routeClick(R, '.rt-bar [data-act="rec10"]');
  await waitFor(() => R.w.document.querySelector('.rt-bar [data-act="rec-stop"]'), 5000, 'route Stop');
  routeClick(R, '.rt-bar [data-act="rec-stop"]');
  await waitFor(() => !R.w.document.querySelector('.rt-step.is-rec') && routeStep(R, '.rt-bar [data-act="rec10"]'), 3000, 'Record back');
  assert.match((R.w.document.querySelector('[data-recmsg]') || {}).textContent || '', /Nothing was saved/);
  await sleep(500);
  const it = routeItem(R);
  assert.ok(!it || !it.vib, 'no reading saved');
});

test('PM route: no file store keeps the reading and says the recording was not saved', async () => {
  const seed = { v: 1, sites: [{ id: 's1', name: 'Test Plant', machines: [{ id: 'm1', name: 'Supply fan motor', type: 'motor', hp: 15, rpm: 1780, log: [] }] }], current: { site: 's1' }, settings: { who: 'Tech' } };
  const R = await load('', { route: true, store: seed, idb: false, gap: 0 });
  startWalk(R.w);
  R.state.next = sensorSig(); routeClick(R, '.rt-bar [data-act="rec10"]');
  await waitFor(() => { const it = routeItem(R); return it && it.vib; }, 20000, 'route reading');
  await waitFor(() => /recording wasn't saved/.test(R.w.document.body.textContent), 3000, 'not-saved line on the walk');
  const it = routeItem(R);
  assert.ok(it.vib && it.vib.overall > 0 && !it.vib.wav && /wasn't saved/.test(it.vib.recWarn || ''), 'reading kept without a recording');
});

// ---------- fixer F1: input details, spot direction and mounting, HP in the share link, stops that save nothing ----------
async function openEdit(p) { p.$('editBtn').click(); await waitFor(() => !p.$('edit').hidden, 2000, 'edit screen'); }
test('edit: HP and each spot\'s direction and mounting are saved (one row of chips each, optional); the steps name them', async () => {
  const p = await load('');
  p.$('addBtn').click(); p.$('aName').value = 'Sample big fan'; p.$('aType').value = 'motor'; p.$('aRpm').value = '1780'; p.$('aHp').value = '250';
  p.$('addForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await waitFor(() => !p.$('check').hidden, 3000, 'check screen');
  assert.equal(machineNamed(p, 'Sample big fan').hp, 250, 'HP from the Add form');
  assert.equal(p.w.AceVib.limitsFor(machineNamed(p, 'Sample big fan')).key, 'mid', '250 HP gets the 20 to 400 HP limits');
  await openEdit(p); assert.equal(p.$('eHp').value, '250');
  const chips = k => [...p.$('eSpots').querySelectorAll(`[data-o="0"][data-k="${k}"]`)].map(b => b.textContent);
  assert.deepEqual(chips('dir'), ['Horizontal', 'Vertical', 'Axial']); assert.deepEqual(chips('mount'), ['Magnet', 'Stud', 'Hand-held']);
  p.$('eSpots').querySelector('[data-o="0"][data-k="dir"][data-v="H"]').click();
  p.$('eSpots').querySelector('[data-o="0"][data-k="mount"][data-v="stud"]').click();
  p.$('eSpots').querySelector('[data-o="0"][data-k="mount"][data-v="magnet"]').click();   // a second pick replaces the first
  assert.equal(p.$('eSpots').querySelector('[data-o="0"][data-k="mount"][data-v="magnet"]').getAttribute('aria-pressed'), 'true');
  p.$('eHp').value = '300'; p.$('editForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await sleep(20);
  const m = machineNamed(p, 'Sample big fan'), sp = m.spots[0];
  assert.equal(m.hp, 300); assert.equal(sp.dir, 'H'); assert.equal(sp.mount, 'magnet'); assert.ok(m.spots.slice(1).every(x => !x.dir && !x.mount), 'other spots stay unset');
  assert.match(p.$('how').textContent, new RegExp('Put the sensor on the bearing housing at ' + sp.name + ', horizontal, on its magnet\\.'));
  // tapping a picked chip again clears it; clearing HP removes it
  await openEdit(p); p.$('eSpots').querySelector('[data-o="0"][data-k="dir"][data-v="H"]').click(); p.$('eHp').value = '';
  p.$('editForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await sleep(20);
  assert.ok(!machineNamed(p, 'Sample big fan').spots[0].dir && !('hp' in machineNamed(p, 'Sample big fan')));
  assert.match(p.$('how').textContent, /, on its magnet\./);
  assert.deepEqual(p.errors, []);
});
test('every reading keeps its input details (label, channels, which used, voice processing, rate, clipping) and the spot\'s direction and mounting, in the log and the WAV', async () => {
  const p = await load('');
  await addMachine(p, 'Sample input motor', 1780);
  await openEdit(p); p.$('eSpots').querySelector('[data-o="0"][data-k="dir"][data-v="V"]').click(); p.$('eSpots').querySelector('[data-o="0"][data-k="mount"][data-v="hand"]').click();
  p.$('editForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await sleep(20);
  await reading(p, sensorSig());
  await waitFor(() => { const e = (machineNamed(p, 'Sample input motor').log || []).find(x => x.tool === 'vib'); return e && e.data.wav; }, 5000, 'recording saved');
  const e = machineNamed(p, 'Sample input motor').log.find(x => x.tool === 'vib');
  assert.deepEqual(e.data.input, { label: 'Digiducer 333D06 USB', channels: 2, used: 'B', ec: false, ns: false, agc: false, sr: 16000, clip: 0, match: e.data.input.match }); assert.ok(e.data.input.match > 0.99, 'Build 3.1.3: how alike the two channels are: ' + e.data.input.match);
  assert.equal(e.data.dir, 'V'); assert.equal(e.data.mount, 'hand');
  const meta = AceVib.readMeta(await readBlob(p.w, await p.w.AceStore.blobs.get(e.data.wav)));
  assert.deepEqual(meta.input, e.data.input); assert.equal(meta.dir, 'V'); assert.equal(meta.mount, 'hand');
});
test('share link carries each machine\'s HP and tag (and spot direction and mounting); an old link without them still imports', async () => {
  const p = await load('');
  p.$('addBtn').click(); p.$('aName').value = 'Sample 250 HP pump'; p.$('aType').value = 'motor'; p.$('aTag').value = 'P-250'; p.$('aHp').value = '250';
  p.$('addForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await waitFor(() => !p.$('check').hidden, 3000, 'check screen');
  await openEdit(p); p.$('eSpots').querySelector('[data-o="0"][data-k="dir"][data-v="A"]').click(); p.$('editForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await sleep(20);
  p.w.AceStore.updateSite(p.w.AceStore.currentSite().id, { name: 'Sample plant' });
  let shared = null; p.w.navigator.share = async d => { shared = d; };
  p.$('checkBack').click(); p.$('setBtn').click(); p.$('siteShare').click(); await waitFor(() => shared, 2000, 'share sheet');
  const hash = shared.url.slice(shared.url.indexOf('#'));
  const q = await load(hash), m = machineNamed(q, 'Sample 250 HP pump');
  assert.ok(m, 'machine imported'); assert.equal(m.hp, 250); assert.equal(m.tag, 'P-250'); assert.equal(m.spots[0].dir, 'A');
  assert.equal(q.w.AceVib.limitsFor(m).key, 'mid', 'the customer\'s phone grades it on the 20 to 400 HP limits');
  const b64 = j => Buffer.from(JSON.stringify(j)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const old = await load('#site=' + b64({ v: 1, id: 'oldsite', name: 'Old link', machines: [{ id: 'om', name: 'Old link motor', type: 'motor', rpm: 1780, spots: [{ id: 'main', name: 'Motor' }] }] }));
  const om = machineNamed(old, 'Old link motor'); assert.ok(om && !('hp' in om) && !om.tag, 'old link imports with no HP'); assert.equal(old.w.AceVib.limitsFor(om).key, 'small');
  assert.deepEqual(q.errors, []); assert.deepEqual(old.errors, []);
});
test('sensor mode, but the phone\'s own microphone answered (one channel, phone label): kept with its recording, not graded, condition unchanged', async () => {
  const p = await load('', { label: 'iPhone Microphone' });
  await addMachine(p, 'Sample mic motor', 1780);
  const s = sensorSig(); await stopsFirst(p, { sr: s.sr, x: s.x }, 'sensor-phone-mic'); await reading(p, { sr: s.sr, x: s.x });
  assert.equal(p.$('rWord').textContent, 'NO READING'); assert.match(p.$('rTop').textContent, /That was the phone mic\.[^]*Plug it in, then try again/, 'the answer says what to do'); assert.ok(/result L0/.test(p.$('rBox').className));
  assert.match(p.$('rHear').textContent, /phone's own microphone, not the sensor, so it isn't graded/); assert.match(p.$('rMic').textContent, /Plug the sensor in/);
  assert.ok(p.$('rMatch').textContent === '', 'no pattern match');
  await waitFor(async () => (await keysOf(p)).length === 1, 3000, 'recording kept');
  await sleep(30);
  const m = machineNamed(p, 'Sample mic motor'), e = m.log.filter(x => x.tool === 'vib').pop(), h = m.spots[0].hist.slice(-1)[0];
  assert.ok(!m.spots[0].last, 'the spot keeps no grade'); assert.ok(!e.level && e.data.ungraded === 'mic' && e.data.value == null && e.data.fsG === null && e.data.mode === 'mic', JSON.stringify(e));
  assert.ok(h.level === 0 && h.ungraded === 'mic' && h.val == null && h.wav === e.data.wav, JSON.stringify(h));
  assert.equal(p.w.AceStore.condition(p.w.AceStore.machine(m.id)).n, 0, 'condition untouched');
  const meta = AceVib.readMeta(await readBlob(p.w, await p.w.AceStore.blobs.get(e.data.wav)));
  assert.ok(meta && meta.ungraded === 'mic' && meta.fsG === null && meta.overall === null, JSON.stringify(meta));
  p.$('doneBtn').click(); assert.ok(!p.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet') && !p.$('home').hidden, 'Done asks nothing');
});
// Changed on purpose in round 4 (README "Dropped from build 2"): the first try is no longer regraded as a phone mic reading. It stays
// NO READING, kept with its recording, and the answer offers "Use the phone mic", which moves the switch for the next one.
test('no sensor plugged in, Sensor not picked by hand: NO READING, nothing graded, and the answer offers "Use the phone mic"', async () => {
  const p = await load('', { label: 'iPhone Microphone' });
  p.$('addBtn').click(); p.$('aName').value = 'Sample first try motor'; p.$('aType').value = 'motor'; p.$('aRpm').value = '1780';
  p.$('addForm').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
  await waitFor(() => !p.$('check').hidden, 3000, 'check screen');
  assert.equal(p.w.document.querySelector('#mode .on').dataset.m, 'sensor', 'starts on Sensor (the phone has not named its inputs yet)');
  const s = sensorSig(); await stopsFirst(p, { sr: s.sr, x: s.x }, 'sensor-phone-mic');
  assert.ok([...p.$('noMic').querySelectorAll('button')].some(b => /Use the phone mic/.test(b.textContent)), 'the stop offers the phone mic too');
  await reading(p, { sr: s.sr, x: s.x });
  assert.equal(p.$('rWord').textContent, 'NO READING');
  const m = machineNamed(p, 'Sample first try motor'); assert.ok(!m.spots[0].last, 'no grade saved');
  const alt = [...p.$('rTop').querySelectorAll('button')].find(b => /Use the phone mic/.test(b.textContent)); assert.ok(alt, 'offers the phone mic');
  alt.click(); await waitFor(() => !p.$('check').hidden, 3000, 'check screen');
  assert.equal(store(p).vib.mode, 'mic', 'the switch is on Phone mic for the next one');
});

test('C3: another tab switching to Phone mic during a sensor reading does not turn it into a phone mic grade', async () => {
  const p = await load('', { gap: 4 });
  await addMachine(p, 'Sample two tab motor', 1780);
  const s = sensorSig(); const sig = { sr: s.sr, x: s.x.map(v => v * 6), x2: s.x2.map(v => v * 6) };
  p.state.next = sig; p.$('res').hidden = true; p.$('goBtn').click();
  await waitFor(() => !p.$('live').hidden && /s left/.test(p.$('live').textContent), 5000, 'recording');
  // the other tab saves Phone mic: this tab's store hears it through the storage event
  const d = JSON.parse(p.w.localStorage.getItem('ace-reliability-v1')); d.vib.mode = 'mic'; const json = JSON.stringify(d);
  p.w.localStorage.setItem('ace-reliability-v1', json);
  p.w.dispatchEvent(new p.w.StorageEvent('storage', { key: 'ace-reliability-v1', newValue: json, storageArea: p.w.localStorage }));
  assert.equal(p.w.AceStore.get().vib.mode, 'mic', 'the other tab\'s switch arrived');
  await waitFor(() => !p.$('res').hidden, 20000, 'result screen');
  assert.match(p.$('rNum').textContent, /in\/s/, 'graded as the sensor reading it was: ' + p.$('rNum').textContent);
  assert.ok(Number(p.$('rBox').className.match(/L(\d)/)[1]) >= 3, 'the sensor grade stands: ' + p.$('rWord').textContent);
  const m = machineNamed(p, 'Sample two tab motor'); assert.equal(m.spots[0].last.mode, 'sensor'); assert.ok(!m.spots[0].base, 'not saved as a phone mic normal');
});
const WORDS_OF = n => [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'][n];
test('two channels that are not the sensor\'s two scales: kept ungraded with a plain warning; the spot\'s grade stays', async () => {
  const p = await load('');
  await addMachine(p, 'Sample loose plug motor', 1780);
  const s = sensorSig(); await reading(p, { sr: s.sr, x: s.x, x2: s.x2 });
  const before = p.$('rWord').textContent; assert.match(before, LEVEL_WORDS);
  p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check');
  await stopsFirst(p, { sr: s.sr, x: s.x, x2: Float64Array.from(s.x2, v => v * 1.3) }, 'sensor-mismatch');
  await reading(p, { sr: s.sr, x: s.x, x2: Float64Array.from(s.x2, v => v * 1.3) });
  assert.equal(p.$('rWord').textContent, 'NO READING'); assert.match(p.$('rHear').textContent, /don't match the sensor's two scales/);
  assert.match(p.$('rMic').textContent, /plugged in all the way/); assert.doesNotMatch(p.$('rMic').textContent, /only one sensor channel/);
  const m = machineNamed(p, 'Sample loose plug motor'), e = m.log.filter(x => x.tool === 'vib').pop();
  assert.ok(!e.level && e.data.ungraded === 'mismatch' && e.data.overallUnconfirmed > 0 && e.data.value == null, JSON.stringify(e.data));
  assert.equal(WORDS_OF(p.w.AceStore.condition(p.w.AceStore.machine(m.id)).n), before, 'the earlier grade stands');
  assert.equal(m.spots[0].last.level, m.log.filter(x => x.tool === 'vib' && x.level).pop().level, 'the spot keeps its last grade');
});
test('no HP on the machine: the result says the strictest limits were used; Add HP opens the edit screen; with HP it is gone', async () => {
  const p = await load('');
  await addMachine(p, 'Sample no-HP motor', 1780);
  const s = sensorSig(), big = { sr: s.sr, x: s.x.map(v => v * 4), x2: s.x2.map(v => v * 4) };
  await reading(p, big);
  assert.notEqual(p.$('rWord').textContent, 'GOOD'); assert.ok(!p.$('rHp').hidden); assert.match(p.$('rHp').textContent, /No HP set, may read high · Add HP/);
  p.$('rHpBtn').click(); assert.ok(!p.$('edit').hidden, 'edit screen'); p.$('eHp').value = '50';
  p.$('editForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await waitFor(() => !p.$('check').hidden, 3000, 'check');
  await reading(p, big);
  assert.ok(p.$('rHp').hidden, 'HP set: no line');
});
test('WATCH IT and up: the safety line, then "What Ace will check" with nothing to act on', async () => {
  const p = await load('');
  await addMachine(p, 'Sample shaky motor', 1780);
  const s = sensorSig(); await reading(p, { sr: s.sr, x: s.x.map(v => v * 6), x2: s.x2.map(v => v * 6) });
  assert.ok(Number(p.$('rBox').className.match(/L(\d)/)[1]) >= 3, p.$('rWord').textContent);
  const why = p.$('rWhy').textContent;
  assert.match(why, /^Don't open guards or touch a running machine\. /);
  assert.doesNotMatch(why, /Recommendation|tighten|clean |have it|listen at/i, why);
  assert.ok(!/Recommendation/.test(p.w.document.documentElement.outerHTML), 'no Recommendation lines left on the page');
});
test('one channel: GOOD and OKAY keep their grade with the scale warning (JJ, Dec 29: "Keep GOOD"); from WATCH IT up it promises only what the app does', async () => {
  const p = await load('');
  await addMachine(p, 'Sample one-channel motor', 1780);
  const s = sensorSig(); await reading(p, { sr: s.sr, x: s.x.map(v => v * 0.3) });
  assert.match(p.$('rWord').textContent, /GOOD|OKAY/); assert.ok(!p.$('rMic').hidden && /can't confirm the sensor's scale, so it may read high/.test(p.$('rMic').textContent), p.$('rMic').textContent);
  assert.match(p.$('rDetail').textContent, /scale not confirmed \(one channel\)/);
  p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check');
  await reading(p, { sr: s.sr, x: s.x.map(v => v * 6) });
  assert.match(p.$('rMic').textContent, /can't confirm the sensor's scale.*The recording is kept, so Ace can correct the scale later\./); assert.doesNotMatch(p.$('rMic').textContent, /side-by-side/);
});
test('the screen stays on while recording (wake lock), the page asks once to keep its storage, and a hidden page says the screen went off', async () => {
  const p = await load('', { gap: 30 }); const got = { wake: 0, rel: 0, persist: 0 };
  Object.defineProperty(p.w.navigator, 'wakeLock', { configurable: true, value: { request: async () => { got.wake++; return { release: async () => { got.rel++; } }; } } });
  Object.defineProperty(p.w.navigator, 'storage', { configurable: true, value: { estimate: async () => ({ usage: 1, quota: 100 }), persisted: async () => false, persist: async () => { got.persist++; return true; } } });
  await addMachine(p, 'Sample awake motor', 1780);
  await reading(p, sensorSig());
  await waitFor(() => got.rel === 1, 3000, 'wake lock released'); assert.equal(got.wake, 1);
  await waitFor(() => got.persist === 1, 3000, 'storage kept');
  p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check');
  await reading(p, sensorSig()); await sleep(50); assert.equal(got.persist, 1, 'asked once');
  // the page goes hidden mid-recording and the input stops: "screen went off", not "plug the sensor back in"
  p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check');
  let opts = null; const orig = p.w.AceVibLive.create; p.w.AceVibLive.create = (h, o) => { opts = o; return orig(h, o); };
  p.state.next = sensorSig(); p.$('goBtn').click(); await waitFor(() => opts && !p.$('live').hidden, 3000, 'recording');
  Object.defineProperty(p.w.document, 'hidden', { configurable: true, get: () => true }); p.w.document.dispatchEvent(new p.w.Event('visibilitychange'));
  opts.onSilence(); await sleep(30);
  assert.equal(p.$('noMic').dataset.kind, 'screen-off');
  Object.defineProperty(p.w.document, 'hidden', { configurable: true, get: () => false });
});
test('bright screen for outdoors: offered in dark mode, kept, and switches the page to the light colours', async () => {
  const p = await load('', { dark: true });
  await addMachine(p, 'Sample sunny motor', 1780);
  assert.ok(!p.$('brightBtn').hidden); assert.equal(p.$('brightBtn').textContent, 'Bright screen for outdoors');
  p.$('brightBtn').click(); assert.ok(p.w.document.documentElement.classList.contains('bright')); assert.equal(p.w.AceStore.get().vib.bright, true); assert.equal(p.$('brightBtn').textContent, 'Dark screen');
  p.$('brightBtn').click(); assert.ok(!p.w.document.documentElement.classList.contains('bright'));
  const q = await load(''); assert.ok(q.$('brightBtn').hidden, 'light mode: not offered');
});
test('Done on a FIX SOON or CALL ACE reading nobody sent asks once "Not sent to Ace yet. Send now?"; Send now taps Send', async () => {
  const p = await load('');
  await addMachine(p, 'Sample unsent motor', 1780);
  const s = sensorSig(); await reading(p, { sr: s.sr, x: s.x.map(v => v * 4), x2: s.x2.map(v => v * 4) });
  assert.ok(Number(p.$('rBox').className.match(/L(\d)/)[1]) >= 4, p.$('rWord').textContent);
  p.$('doneBtn').click(); const sh = p.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet'); assert.ok(sh, 'asked'); assert.match(sh.textContent, /Not sent to Ace yet[^]*Send it to Ace now\?/);
  sh.querySelector('[data-yes]').click(); await sleep(30);
  assert.ok(!p.$('res').hidden, 'stays on the result to send'); assert.ok(!p.$('whoRow').hidden, 'Send asks for the name first');
  // round 4: the name is asked in a sheet over the result; closing it leaves the result as it was
  p.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-close]').click(); await sleep(30);
  p.$('doneBtn').click(); assert.ok(!p.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet'), 'asked once only'); assert.ok(!p.$('home').hidden);
  assert.match([...p.$('list').querySelectorAll('li')].find(li => /Sample unsent motor/.test(li.textContent)).textContent, /not sent to Ace/i);
});
test('no signal (the input sends silence): not graded, no question, nothing saved, START stays', async () => {
  const p = await load('');
  await addMachine(p, 'Sample silent motor', 1780);
  p.state.next = { sr: 16000, x: new Float64Array(16000 * 10.5), x2: new Float64Array(16000 * 10.5) }; p.$('goBtn').click();
  await waitFor(() => p.$('noMic').dataset.kind === 'sensor-unplugged', 20000, 'no signal message');
  assert.ok(p.$('res').hidden && !p.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet'), 'no result and no question');
  assert.equal(p.$('goBtn').textContent, 'START');
  const m = machineNamed(p, 'Sample silent motor'); assert.ok(!m.spots[0].last && !(m.log || []).length); assert.deepEqual(await keysOf(p), []);
});
test('the live view\'s onSilence (no chunk for a second) stops the capture at once and says "No signal"', async () => {
  const p = await load('', { gap: 150 });
  await addMachine(p, 'Sample unplugged motor', 1780);
  let opts = null; const orig = p.w.AceVibLive.create; p.w.AceVibLive.create = (h, o) => { opts = o; return orig(h, o); };
  p.state.next = sensorSig(); p.$('goBtn').click();
  await waitFor(() => opts && !p.$('live').hidden, 3000, 'recording');
  assert.equal(typeof opts.onSilence, 'function', 'the page hands the live view an onSilence');
  opts.onSilence(); await sleep(30);
  assert.ok(p.$('live').hidden && !p.$('goBtn').disabled, 'stopped right away');
  assert.equal(p.$('noMic').dataset.kind, 'sensor-unplugged'); assert.equal(p.$('goBtn').textContent, 'START');
  assert.ok(p.$('res').hidden && !machineNamed(p, 'Sample unplugged motor').spots[0].last, 'nothing saved');
});

test('S2: deleting a spot whose recordings were all downloaded asks plainly, with no not-downloaded line', async () => {
  const P = await load('');
  await addMachine(P, 'SAMPLE exported motor', 1780);
  await reading(P, sensorSig());
  let keys = []; await waitFor(async () => (keys = await keysOf(P)).length === 1, 5000, 'recording saved');
  P.w.localStorage.setItem('ace-vib-exported-v1', JSON.stringify({ [keys[0]]: Date.now() }));
  P.$('againBtn').click(); await waitFor(() => !P.$('check').hidden, 3000, 'check screen');
  P.$('spotAdd').click(); P.$('spotName').value = 'SAMPLE bearing'; P.$('spotForm').dispatchEvent(new P.w.Event('submit', { cancelable: true }));
  P.$('editBtn').click(); P.w.document.querySelector('#eSpots [data-x="0"]').click();
  await waitFor(() => P.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]'), 3000, 'confirm');
  const say = P.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet').textContent;
  assert.match(say, /Delete the spot/); assert.ok(!/not downloaded/.test(say), say);
  assert.deepEqual(P.errors, []);
});

test('S4: a strong 2x from a speed found in the reading (no RPM given) never raises the legacy level', () => {
  const sr = 8000, x = Float64Array.from({ length: 12 * sr }, (_, i) => 0.00005 * Math.sin(2 * Math.PI * 29.6 * i / sr) + 0.00032 * Math.sin(2 * Math.PI * 59.2 * i / sr) + 0.00001 * Math.sin(i * 1.7) * Math.cos(i * 0.31));
  const r = AceVib.analyzeAuto(x, sr, { fsG: 115.6 });
  assert.equal(r.rpmSource, 'reading'); assert.ok(r.twoXInferred > 3, 'the inferred 2x/1x is over 3: ' + r.twoXInferred);
  assert.equal(r.twoXoverOneX, null); assert.equal(r.level, 'OK', 'a guessed speed does not make it WATCH');
  assert.equal(AceVib.analyze(x, sr, { fsG: 115.6 }).level, 'OK', 'nor does the 1750 RPM default when no speed is given');
  const given = AceVib.analyzeAuto(x, sr, { fsG: 115.6, rpm: 1776 });
  assert.equal(given.rpmSource, 'record'); assert.ok(given.twoXoverOneX > 3); assert.equal(given.level, 'WATCH', 'with the speed given, a strong 2x still says WATCH');
});

run();
