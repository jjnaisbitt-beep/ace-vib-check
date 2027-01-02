/* Vibration check port: the new page (app/vibration/) against the original page (sources/repo-original/index.html).
 * Run: NODE_PATH=path/to/node_modules node tests/vibration.test.js
 * Both pages get the same synthetic signals through a mocked microphone (getUserMedia + AudioContext), so the whole
 * path runs: capture, analysis, level, insight, pattern match, recommendation and Source line.
 * jsdom has no canvas and no scrolling, so getContext returns null and scrollTo is a no-op (the pages handle a null context).
 */
'use strict';
const fs = require('fs'), path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { test, run, assert } = require('./lib/harness');

const SITE = path.resolve(__dirname, '..');
const NEW_PAGE = path.join(SITE, 'app/vibration/index.html');
const ORIG_PAGE = path.join(__dirname, 'lib/vibration-original.html');   // the first Vibration Check page, kept to compare against
if (!fs.existsSync(ORIG_PAGE)) { console.log('# vibration.test.js: SKIPPED, the original page is not here (these regression tests run in the build workspace)'); console.log('# 0 passed, 0 failed, 1 skipped'); process.exit(0); }
const BASE = 'https://ace.test/ace-vib-check/';
const NEW_URL = BASE + 'app/vibration/';
const ORIG_URL = BASE + 'index.html';

class Loader extends ResourceLoader {
  fetch(url) {
    if (url.startsWith(BASE)) {
      const f = path.join(SITE, decodeURIComponent(new URL(url).pathname.slice('/ace-vib-check/'.length)));
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return Promise.resolve(fs.readFileSync(f));
    }
    return Promise.resolve(Buffer.from(''));
  }
}

// ---------- synthetic signals (deterministic) ----------
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r) { let u = 0, v = 0; while (u === 0) u = r(); v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const SEC = 10.5;   // the page throws away the first half second
// Burnout-oven-fan-like Digiducer signal: 1730 RPM motor, 2x running speed dominant (about 5.6 times 1x), a little 3x and noise.
function sensorSignal() {
  const sr = 16000, n = Math.round(SEC * sr), x = new Float64Array(n), r = rng(7), f1 = 1730 / 60;
  for (let i = 0; i < n; i++) { const t = i / sr;
    x[i] = 0.001411 * Math.sin(2 * Math.PI * 2 * f1 * t) + 0.000254 * Math.sin(2 * Math.PI * f1 * t + 0.7) + 0.000183 * Math.sin(2 * Math.PI * 3 * f1 * t + 1.3) + 0.00006 * gauss(r); }
  return { sr, x };
}
// Smooth machine sound for the phone mic: broadband noise plus a motor hum.
function micSignal(seed, gain) {
  const sr = 48000, n = Math.round(SEC * sr), x = new Float64Array(n), r = rng(seed);
  for (let i = 0; i < n; i++) { const t = i / sr; x[i] = gain * (0.02 * gauss(r) + 0.01 * Math.sin(2 * Math.PI * 120 * t)); }
  return { sr, x };
}
// Sharp repeating knocks (like a failing bearing) over quiet noise.
function knockSignal() {
  const sr = 48000, n = Math.round(SEC * sr), x = new Float64Array(n), r = rng(99), every = Math.round(0.093 * sr);
  for (let i = 0; i < n; i++) x[i] = 0.004 * gauss(r);
  for (let s = 0; s < n; s += every) for (let k = 0; k < 120 && s + k < n; k++) x[s + k] += 0.45 * Math.exp(-k / 18) * Math.sin(2 * Math.PI * 3100 * k / sr);
  return { sr, x };
}

// ---------- page loader with mocked microphone ----------
async function load(file, url, opts) {
  opts = opts || {};
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push('jsdom: ' + (e && e.message)));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  vc.on('warn', () => {}); vc.on('log', () => {});
  const state = { next: null };
  const html = fs.readFileSync(file, 'utf8');
  const dom = new JSDOM(html, { url, runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};   // jsdom has no scrolling
      w.HTMLCanvasElement.prototype.getContext = () => null;
      if (!w.TextEncoder) w.TextEncoder = require('util').TextEncoder;
      if (!w.TextDecoder) w.TextDecoder = require('util').TextDecoder;
      // Build 3.5: this phone's sensor input passed the quick tap test before (tests/tap-test.test.js covers the test itself), so its
      // one-channel readings are graded as before.
      w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ 'Digiducer 333D06 USB|1': 1 }));
      (opts.storage ? Object.entries(opts.storage) : []).forEach(([k, v]) => w.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)));
      if (opts.deny) Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { const e = new Error('Permission denied'); e.name = opts.deny; throw e; } } });
      else Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({
        getAudioTracks: () => [{ label: 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }) }],
        getTracks: () => [{ stop() {} }] }) } });
      class FakeAC {
        constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node), 0); }, disconnect() {} }; }
        feed(node) { const x = this.sig.x; let o = 0;
          while (node.onaudioprocess && o < x.length) { const c = Float32Array.from(x.subarray(o, o + node.size)); o += node.size; const c2 = this.sig.x2 ? Float32Array.from(this.sig.x2.subarray(o - node.size, o)) : null; node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } }); } }
      }
      w.AudioContext = FakeAC;
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(20);
  const w = dom.window, $ = id => w.document.getElementById(id);
  return { dom, w, $, errors, state };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 15000)) { if (fn()) return; await sleep(10); } throw new Error('timed out waiting for ' + (what || 'condition')); }

async function addMachine(p, name, type, rpm) {
  p.$('addBtn').click(); p.$('aName').value = name; p.$('aType').value = type; p.$('aRpm').value = rpm ? String(rpm) : '';
  p.$('addForm').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
  await waitFor(() => !p.$('check').hidden, 3000, 'check screen');
}
function setMode(p, m) { p.w.document.querySelector(`#mode [data-m="${m}"]`).click(); }
async function check(p, sig) {
  p.state.next = sig; p.$('res').hidden = true;
  p.$('goBtn').click();
  await waitFor(() => !p.$('res').hidden, 20000, 'result screen');
  const t = id => p.$(id).textContent.trim();
  // Two sentences were reworded on purpose since the first page (who confirms a call, and the ISO number). The numbers, words and causes must still match.
  // Changed on purpose since the first page: 2x over 1x is now a velocity ratio (as the spectrum shows), and from WATCH IT up the
  // recommendation starts with a safety line. Those are checked in their own tests; the comparison takes them out.
  const ratioFree = v => v.replace(/[\d.]+ times the 1x level/, 'N times the 1x level').replace(/2x is [\d.]+ times 1x/, '2x is N times 1x');
  // Changed on purpose in round 4: from WATCH IT up the last sentence says what Ace will check (no instructions to act on), OKAY says
  // "Nothing to do.", and the details note a one-channel scale. Checked in their own tests; the comparison takes them out.
  const nextFree = v => v.replace(/ (Recommendation|What Ace will check): .*$/, ' [next step]');
  // Changed on purpose in the showcase (critics S8): no percent match. The first sentence names the likely cause in plain words
  // ("Looks most like: Bearing wear, or something loose."), so the comparison takes that sentence out on both pages.
  const patFree = v => v.replace(/^(?:(?:Strong|Possible) match for .*?\(\d+%\)|Looks most like: [^.]*)\. /, '');
  const out = Object.defineProperty({ word: t('rWord'), num: t('rNum'), hear: patFree(ratioFree(t('rHear'))), why: nextFree(t('rWhy').replace(/^Don't open guards or touch a running machine\. (?:Ace will review this\. )?/, '')), detail: ratioFree(t('rDetail')).replace(' · scale not confirmed (one channel)', ''), ref: t('rRef').replace(/^(ISO 10816-1 vibration zones for small machines|Small machine zones in the older ISO 10816-1, now replaced by ISO 20816-1)\./, 'ISO zones.'), say: t('rSay').replace('Nothing to do yet.', 'Nothing to do.'), warn: p.$('rMic').hidden ? '' : t('rMic') }, 'rawWhy', { value: t('rWhy'), enumerable: false });
  return Object.defineProperty(Object.defineProperty(out, 'match', { value: t('rMatch') }), 'rawHear', { value: t('rHear') });
}
const store = p => JSON.parse(p.w.localStorage.getItem('ace-reliability-v1'));

// ---------- tests ----------
let O, N;   // original page, new page

test('both pages load; new page has no console errors and uses the shell', async () => {
  assert.ok(fs.existsSync(ORIG_PAGE), 'original page missing');
  O = await load(ORIG_PAGE, ORIG_URL);
  N = await load(NEW_PAGE, NEW_URL);
  assert.deepEqual(N.errors, [], 'console errors on load');
  assert.ok(N.w.AceStore && N.w.AceUI, 'shared store and shell loaded');
  assert.ok(N.w.document.querySelector('.ace-header') && N.w.document.querySelector('.ace-nav a[aria-current="page"]'), 'shell header and nav');
  assert.equal(N.w.document.querySelector('.ace-nav a[aria-current="page"]').textContent.trim(), 'Vibration');
  assert.equal(N.w.__aceHandlesSite, true);
  assert.equal(N.$('goBtn').textContent, 'START');
});

let sensorNew;
test('sensor: 2x-dominant fan motor gives the same result on both pages (FIX SOON about 0.13 in/s)', async ctx => {
  const sig = sensorSignal();
  for (const p of [O, N]) { await addMachine(p, 'Burnout oven fan', 'motor', 1730); setMode(p, 'sensor'); }
  const a = await check(O, sig), b = await check(N, sig);
  // One channel only in this test: the new page adds one line saying the sensor's scale can't be confirmed; everything else matches.
  assert.match(b.warn, /only one sensor channel/i); assert.equal(a.warn, '');
  assert.deepEqual(Object.assign({}, b, { warn: '' }), a, 'new page result differs from the original');
  assert.equal(b.word, 'FIX SOON');
  const v = parseFloat(b.num); assert.ok(v >= 0.11 && v <= 0.18, 'overall ' + b.num);
  assert.match(b.hear, /at 2x running speed/);
  assert.match(b.ref, /^Source: /);
  assert.match(b.rawHear, /^Looks most like: /); assert.ok(!/match for|\d\s*%/.test(b.rawHear.split('. ')[0] + b.match), 'no percent match'); assert.match(b.match, /A pattern, not a diagnosis/);
  sensorNew = b; ctx.note(`${b.word} ${b.num}; ${b.detail}`); ctx.note(b.hear);
});

test('sensor reading is kept on the spot and logged in AceStore', async () => {
  const d = store(N), m = d.sites.flatMap(s => s.machines).find(x => x.name === 'Burnout oven fan');
  assert.ok(m, 'machine saved in AceStore');
  assert.equal(m.spots[0].last.level, 4); assert.equal(m.spots[0].last.mode, 'sensor');
  assert.equal(m.spots[0].hist.length, 1);
  assert.equal(m.log.length, 1);
  const e = m.log[0];
  assert.equal(e.tool, 'vib'); assert.equal(e.level, 4);
  assert.equal(e.data.unit, 'in/s'); assert.equal(e.data.mode, 'sensor'); assert.equal(e.data.spot, 'main');
  assert.equal(e.data.value.toFixed(3), sensorNew.num.split(' ')[0]);
  assert.ok(e.text.length > 10 && !/\.\s/.test(e.text.replace(/\.$/, '')), 'one sentence: ' + e.text);
  assert.equal(N.w.AceStore.condition(m).label, 'FIX SOON');
});

test('sensor, both channels: the page finds channel B by itself and gives the same in/s, with no scale warning', async () => {
  const sig = sensorSignal(), x2 = Float64Array.from(sig.x, v => v * (115.6 / 58.1));
  N.$('againBtn') && N.$('againBtn').click();
  const b = await check(N, Object.assign({}, sig, { x2 }));
  assert.equal(b.word, sensorNew.word); assert.ok(Math.abs(parseFloat(b.num) - parseFloat(sensorNew.num)) <= 0.001, b.num + ' vs ' + sensorNew.num);
  assert.ok(!/only one sensor channel/i.test(b.warn), 'no scale warning: ' + b.warn);
});

test('phone mic: first smooth check saves a normal; about 6.9 dB louder gives the same FIX SOON on both pages', async ctx => {
  for (const p of [O, N]) { await addMachine(p, 'Hot water pump 1', 'cc_pump', 3500); setMode(p, 'mic'); }
  const a1 = await check(O, micSignal(11, 1)), b1 = await check(N, micSignal(11, 1));
  assert.deepEqual(b1, a1, 'first mic check differs');
  assert.ok(['GOOD', 'OKAY'].includes(b1.word), 'first check ' + b1.word);
  assert.equal(b1.ref, '', 'calm result shows no Source line');
  assert.equal(b1.match, '', 'calm result shows no pattern match');
  for (const p of [O, N]) p.$('againBtn').click();
  const loud = micSignal(11, Math.pow(10, 6.9 / 20));   // the same sound, 6.9 dB louder
  const a2 = await check(O, loud), b2 = await check(N, loud);
  assert.deepEqual(b2, a2, 'louder mic check differs');
  assert.equal(b2.word, 'FIX SOON');
  const dbm = b2.detail.match(/([+-]?\d+(\.\d+)?) dB vs normal/); assert.ok(dbm, b2.detail);
  assert.ok(Math.abs(parseFloat(dbm[1]) - 6.9) <= 0.4, 'change ' + dbm[1]);
  assert.match(b2.hear, /dB louder than this spot's normal/);
  ctx.note(`${b2.word}; ${dbm[1]} dB vs normal; ${b2.hear}`);
  const m = store(N).sites.flatMap(s => s.machines).find(x => x.name === 'Hot water pump 1');
  assert.equal(m.log.length, 2); assert.equal(m.log[1].data.unit, 'dB'); assert.equal(m.log[1].level, 4);
  assert.ok(m.spots[0].base && m.spots[0].base.bands.length === 8, 'normal saved on the first spot');
});

test('phone mic: synthetic knocks give CALL ACE on both pages, with causes and a source', async ctx => {
  for (const p of [O, N]) { await addMachine(p, 'Conveyor drive', 'gear', 1750); setMode(p, 'mic'); }
  const a = await check(O, knockSignal()), b = await check(N, knockSignal());
  assert.deepEqual(b, a, 'knock check differs');
  assert.equal(b.word, 'CALL ACE');
  assert.match(b.hear, /sharp, repeating impacts/);
  assert.match(b.ref, /^Source: .*bearing/i);
  ctx.note(`${b.word}; ${b.detail.split('·')[1].trim()}`);
});

test('multi-spot machine runs as a mini route and logs one whole-machine entry', async () => {
  await addMachine(N, 'Exhaust fan', 'belt_fan', 1780); setMode(N, 'sensor');
  assert.equal(N.w.document.querySelectorAll('#spots [data-i]').length, 2);
  await check(N, sensorSignal());
  assert.match(N.$('nextBtn').textContent, /Next spot: Fan bearing/);
  N.$('nextBtn').click(); await waitFor(() => !N.$('check').hidden, 2000);
  await check(N, sensorSignal());
  assert.equal(N.$('nextBtn').textContent, 'See the whole machine');
  N.$('nextBtn').click(); assert.ok(!N.$('sum').hidden, 'summary screen');
  const m = store(N).sites.flatMap(s => s.machines).find(x => x.name === 'Exhaust fan');
  assert.equal(m.log.length, 3); assert.equal(m.log[2].data.summary, true); assert.equal(m.log[2].data.spots, 2);
  assert.match(m.log[0].text, /^Motor: /);
  // whole-machine summary at FIX SOON: big Send all to Ace, Call Ace under it
  assert.equal(N.$('sWord').textContent, 'FIX SOON');
  assert.equal(N.$('sSend').className, 'big'); assert.equal(N.$('sSend').textContent, 'Send all to Ace');
  assert.ok(!N.$('sCall').hidden); assert.equal(N.$('sCall').getAttribute('href'), 'tel:+12094646428');
  assert.equal(N.$('sDone').className, 'plain');
  // mid-round results keep Next spot as the big button
});

test('Send to Ace falls back to an email link to the address in settings', async () => {
  // Done on a FIX SOON summary that nobody sent asks once; Cancel goes home, and the list says it wasn't sent
  N.$('sDone').click(); await waitFor(() => N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-no]'), 3000, 'not sent question');
  assert.match(N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet').textContent, /Not sent to Ace yet[^]*FIX SOON\. Send it to Ace now\?/);
  N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-no]').click(); await waitFor(() => !N.$('home').hidden, 3000, 'home');
  assert.match([...N.$('list').querySelectorAll('li')].find(li => /Exhaust fan/.test(li.textContent)).textContent, /not sent to Ace/i);
  N.w.document.querySelector('#list .m').click(); setMode(N, 'sensor');
  await check(N, sensorSignal());
  // no name yet: the first tap asks for it once, in a sheet
  N.$('sendBtn').click(); await sleep(20);
  assert.ok(N.$('sendHelp').hidden, 'nothing sent before the name is asked'); assert.ok(!N.$('whoRow').hidden); assert.equal(N.w.document.activeElement, N.$('rWho'));
  assert.match(N.$('sendNote').textContent, /send it to j\.naisbitt@aceelectricmotor\.com \(the address is copied/);
  N.$('rWho').value = 'Sample Tech'; N.$('sendBtn').click(); await sleep(20);
  assert.equal(N.w.AceStore.settings().who, 'Sample Tech', 'the name is kept for next time');
  assert.ok(!N.$('sendHelp').hidden);
  assert.match(N.$('sendHelp').innerHTML, /mailto:j\.naisbitt%40aceelectricmotor\.com\?subject=Vibration%20check/);
  const sent = N.w.AceStore.currentSite().machines.find(x => x.name === N.$('rWhere').textContent.split(' · ')[0]);
  assert.ok(!sent.log.filter(e => e.tool === 'vib').pop().data.unsent, 'sent: the history line drops its unsent mark');
  N.$('doneBtn').click(); assert.ok(!N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet'), 'sent: Done asks nothing'); assert.ok(!N.$('home').hidden);
});

test('owner rule: a GOOD sensor reading stays calm even when it hears ticks (no causes, no source)', async ctx => {
  await addMachine(N, 'Quiet motor', 'motor', 1750); setMode(N, 'sensor');
  const k = knockSignal(), x = new Float64Array(k.x.length / 3);
  for (let i = 0; i < x.length; i++) x[i] = 0.0002 * Math.sin(2 * Math.PI * 1750 / 60 * i / 16000) + k.x[i * 3] * 0.02;   // small 1x vibration plus ticks, at 16 kHz
  const b = await check(N, { sr: 16000, x });
  assert.ok(['GOOD', 'OKAY'].includes(b.word), b.word + ' ' + b.num);
  assert.doesNotMatch(b.why, /bearing|loose|fail/i); assert.equal(b.match, '');
  assert.equal(b.ref, '', 'no standards reference on a calm result');
  ctx.note(`${b.word} ${b.num}; ${b.why}`);
});

test('Ace can open a sent recording: same screen, nothing saved or logged', async () => {
  const before = JSON.stringify(store(N));
  const s = sensorSignal(), n = s.x.length, meta = Buffer.from(JSON.stringify({ app: 'ace-vib-check', v: 1, t: Date.now(), who: 'Tech B', machine: 'Burnout oven fan', type: 'motor', rpm: 1730, spot: 'Motor', mode: 'sensor', fsG: 115.6 }));
  const mlen = 8 + meta.length + (meta.length & 1), buf = Buffer.alloc(44 + n * 2 + mlen);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2 + mlen, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(s.sr, 24); buf.writeUInt32LE(s.sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s.x[i] * 32768))), 44 + i * 2);
  buf.write('acev', 44 + n * 2); buf.writeUInt32LE(meta.length, 48 + n * 2); meta.copy(buf, 52 + n * 2);
  const f = new N.w.File([buf], 'reading.wav', { type: 'audio/wav' });
  if (typeof f.arrayBuffer !== 'function') f.arrayBuffer = async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  N.$('setBtn').click(); N.$('res').hidden = true;
  Object.defineProperty(N.$('openPick'), 'files', { configurable: true, value: [f] });
  N.$('openPick').dispatchEvent(new N.w.Event('change'));
  await waitFor(() => !N.$('res').hidden, 20000, 'review result');
  assert.equal(N.$('rWord').textContent, 'FIX SOON');
  assert.match(N.$('rFrom').textContent, /Sent by Tech B/);
  assert.ok(N.$('sendBtn').hidden);
  assert.equal(JSON.stringify(store(N)), before, 'store unchanged by a review');
  N.$('doneBtn').click();
});

test('site overview lists machines worst first', async () => {
  // Build 3: the overview button is off the Vibration list (Home has the counts); the screen itself still works.
  N.$('sDone').click(); assert.ok(N.$('ovrBtn').hidden); N.$('ovrBtn').click();
  assert.ok(!N.$('ovr').hidden);
  const names = [...N.w.document.querySelectorAll('#oRows .orow b')].map(b => b.textContent.trim());
  assert.equal(names[0], 'Conveyor drive');
  assert.equal(names.length, 5);
  assert.match(N.$('oCount').textContent, /1 CALL ACE/);
});

test('a stopped machine is not graded GOOD: the page asks, and saves nothing unless it is running', async () => {
  const sr = 16000, n = Math.round(SEC * sr), x = new Float64Array(n), r = rng(3);
  for (let i = 0; i < n; i++) x[i] = 0.00005 * gauss(r);
  await addMachine(N, 'Standby pump', 'cc_pump', 1780); setMode(N, 'sensor');
  const sheetText = () => (N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet') || {}).textContent || '';
  // G6 (build 4): "Is the machine running?" comes first, before anything about the sensor or its plug.
  const ask = async () => { N.state.next = { sr, x }; N.$('res').hidden = true; N.$('goBtn').click();
    await waitFor(() => /Is the machine running/.test(sheetText()), 15000, 'running question');
    assert.doesNotMatch(sheetText(), /sensor|plug/i, 'the first question is only about the machine'); };
  await ask();
  const sh = N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet');
  assert.ok(sh.querySelector('[data-no]').classList.contains('btn-primary') && !sh.querySelector('[data-on]').classList.contains('btn-primary'), '"It\'s running" is not the primary button');
  assert.equal(sh.querySelector('[data-no]').textContent, "It's stopped"); assert.equal(sh.querySelector('[data-on]').textContent, "It's running");
  assert.match(sh.textContent, /Almost no vibration came in\. Is the machine running\?/);
  assert.match(sh.textContent, /Reading: (0\.\d{3}|under 0\.001) in\/s/, 'the reading value, in small text');
  N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-no]').click(); await sleep(50);
  assert.equal(N.$('noMic').dataset.kind, 'machine-off');
  let m = store(N).sites.flatMap(s2 => s2.machines).find(q => q.name === 'Standby pump');
  assert.ok(!m.spots[0].last && !(m.log || []).length, 'nothing saved for a stopped machine');
  // Running, but the sensor is not on the spot: saves nothing either
  N.$('goBtn').disabled = false; N.$('goBtn').textContent = 'START';
  await ask(); N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-on]').click();
  await waitFor(() => /Is the sensor stuck on the spot/.test(sheetText()), 15000, 'sensor question');
  N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-off]').click(); await sleep(50);
  assert.equal(N.$('noMic').dataset.kind, 'signal-weak');
  m = store(N).sites.flatMap(s2 => s2.machines).find(q => q.name === 'Standby pump');
  assert.ok(!m.spots[0].last && !(m.log || []).length, 'nothing saved when the sensor was off');
  N.$('goBtn').disabled = false; N.$('goBtn').textContent = 'START';
  await ask(); N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-on]').click();
  await waitFor(() => /Is the sensor stuck on the spot/.test(sheetText()), 15000, 'sensor question');
  N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]').click();
  await waitFor(() => !N.$('res').hidden, 15000, 'result screen');
  assert.equal(N.$('rWord').textContent.trim(), 'GOOD');
});

// ---------- migration from the old page's storage ----------
const T0 = Date.now() - 20 * 864e5;
const OLD = { sites: [{ id: 'plant1', name: 'Demo Plant North', machines: [
    { id: 'm1', name: 'Cooling tower fan', type: 'belt_fan', rpm: 1780, spots: [
      { id: 'main', name: 'Motor', last: { t: T0, level: 2, mode: 'sensor', val: 0.05 }, base: null, hist: [{ t: T0, level: 2, mode: 'sensor', val: 0.05 }] },
      { id: 's1', name: 'Fan bearing', last: null, base: null }] },
    { id: 'm2', name: 'Old supply pump', last: { t: T0, level: 'WATCH' } }] }],
  site: 'plant1', mode: 'sensor', fsG: 58.1, mail: 'readings@example.com', who: 'Tech A' };
let M;
test('migration: old ace-vib-check-v1 machines and spots show up on the new page', async () => {
  M = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-vib-check-v1': OLD } });
  assert.deepEqual(M.errors, []);
  const items = [...M.w.document.querySelectorAll('#list .m')];
  // Build 3 (ONE-TEAM-PLAN): the Vibration list is plain names; the level shows once a machine is tapped, and on Home.
  assert.deepEqual(items.map(b => b.querySelector('b').textContent), ['Cooling tower fan', 'Old supply pump']);
  assert.ok(!items.some(b => /GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE/.test(b.textContent)), 'plain names, no grade chips');
  const old2 = M.w.AceStore.currentSite().machines.find(x => x.id === 'm2');
  assert.equal(M.w.AceStore.condition(old2).n, 3, 'old WATCH level kept');
  assert.equal(M.w.AceStore.get().vib.fsG, 58.1);
  assert.equal(M.w.AceStore.settings().who, 'Tech A');
  assert.equal(M.w.AceStore.currentSite().name, 'Demo Plant North');
  assert.ok(M.w.localStorage.getItem('ace-vib-check-v1'), 'old key left alone');
  items[0].click();
  assert.equal(M.$('cName').textContent, 'Cooling tower fan');
  assert.match(M.$('cNow').textContent, /OKAY/, 'old level kept, shown once the machine is tapped');
  assert.deepEqual([...M.w.document.querySelectorAll('#spots [data-i]')].map(b => b.textContent.trim()), ['Motor', 'Fan bearing']);
});

test('migration: a new check on a migrated machine is logged in AceStore and keeps the old history', async () => {
  const r = await check(M, sensorSignal());
  const m = store(M).sites[0].machines.find(x => x.id === 'm1');
  assert.equal(m.spots[0].hist.length, 2);
  // the old last reading was carried into the log by the migration; the new check comes after it
  assert.equal(m.log.length, 2); assert.ok(m.log[0].data.migrated, 'first entry is the migrated reading');
  const e = m.log[1]; assert.equal(e.tool, 'vib'); assert.equal(e.data.spot, 'main'); assert.ok(!e.data.migrated);
  // Build 3.1.3 (patch 4a, JJ's "Keep GOOD"): an old channel B choice no longer halves the number; one channel reads on the checked
  // scale for this phone, else full scale (115.6 g), and says the scale isn't confirmed
  assert.ok(parseFloat(r.num) > 0.1 && parseFloat(r.num) < 0.16, r.num);
  assert.match(M.$('rInfo').textContent, /2 readings since/);
});

test('?m=MACHINE_ID opens straight on that machine', async () => {
  const P = await load(NEW_PAGE, NEW_URL + '?m=m2', { storage: { 'ace-vib-check-v1': OLD } });
  assert.deepEqual(P.errors, []);
  assert.ok(!P.$('check').hidden, 'check screen shown');
  assert.equal(P.$('cName').textContent, 'Old supply pump');
  assert.match(P.$('histLink').href, /machine\/\?id=m2$/);
});

test('?m= on a machine in another site switches to that site', async () => {
  const two = JSON.parse(JSON.stringify(OLD)); two.sites.push({ id: 'plant2', name: 'Demo Plant South', machines: [{ id: 'm9', name: 'Chiller pump', type: 'frame_pump', spots: [{ id: 'main', name: 'Motor', last: null, base: null }] }] });
  const P = await load(NEW_PAGE, NEW_URL + '?m=m9', { storage: { 'ace-vib-check-v1': two } });
  assert.equal(P.$('cName').textContent, 'Chiller pump');
  assert.equal(P.w.AceStore.currentSite().id, 'plant2');
});

test('#site= share link from the old page sets up that site (and the link is cleared)', async () => {
  const j = { v: 1, id: 'shared1', name: 'Demo Plant East', mail: 'east@example.com', machines: [{ id: 'q1', name: 'Air compressor 1', type: 'comp', rpm: 1780, spots: [{ id: 'main', name: 'Motor' }, { id: 's1', name: 'Compressor' }] }] };
  const enc = Buffer.from(JSON.stringify(j)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const P = await load(NEW_PAGE, NEW_URL + '#site=' + enc);
  assert.deepEqual(P.errors, []);
  assert.equal(P.w.AceStore.currentSite().id, 'shared1');
  assert.equal(P.w.AceStore.sites().length, 1, 'empty default site replaced');
  assert.deepEqual([...P.w.document.querySelectorAll('#list .m b')].map(b => b.textContent), ['Air compressor 1']);
  assert.notEqual(P.w.AceStore.settings().mail, 'east@example.com', 'the link does not change the mail address on its own');
  await waitFor(() => P.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]'), 2000, 'mail question');
  assert.match(P.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet').textContent, /east@example\.com/);
  P.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]').click(); await sleep(10);
  assert.equal(P.w.AceStore.settings().mail, 'east@example.com', 'the address is used after a yes');
  assert.equal(P.w.location.hash, '');
  // a link made on the new page round-trips
  P.$('setBtn').click();
  assert.match(P.$('siteShareName').textContent, /Demo Plant East/);
});

test('#site= link never renames a site or machine already on this phone', async () => {
  const j = { v: 1, id: 'plant1', name: 'Renamed', machines: [{ id: 'm1', name: 'Renamed fan', spots: [{ id: 'x9', name: 'Extra spot' }] }, null, { id: 'n1', name: 'New pump', type: 'cc_pump' }] };
  const enc = Buffer.from(JSON.stringify(j)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const P = await load(NEW_PAGE, NEW_URL + '#site=' + enc, { storage: { 'ace-vib-check-v1': OLD } });
  assert.deepEqual(P.errors, []);
  const st = P.w.AceStore.site('plant1');
  assert.equal(st.name, 'Demo Plant North'); assert.equal(st.machines.find(m => m.id === 'm1').name, 'Cooling tower fan');
  assert.ok(st.machines.find(m => m.id === 'm1').spots.some(x => x.id === 'x9'), 'new spots are added');
  assert.equal(st.machines.find(m => m.id === 'n1').type, 'cc_pump', 'new machines are added');
});

test('spot photos move out of the main record into the file store, and still show', async () => {
  const { Session } = require('./lib/page');
  const pic = 'data:image/jpeg;base64,' + 'QUJD'.repeat(500);
  const old = JSON.parse(JSON.stringify(OLD)); old.sites[0].machines[0].spots[0].photo = pic;
  const ses = new Session({ storage: { 'ace-vib-check-v1': JSON.stringify(old) } });
  try {
    const P = await ses.open('app/vibration/?m=m1'), $ = id => P.document.getElementById(id);
    assert.ok(!$('spotFig').hidden && $('spotImg').getAttribute('src') === pic, 'photo shows on the check screen');
    P.window.AceStore.save();
    const raw = P.window.localStorage.getItem('ace-reliability-v1');
    assert.ok(!/data:image\//.test(raw), 'no picture inside the localStorage record');
    assert.equal(JSON.parse(raw).sites[0].machines[0].spots[0].photoKey, 'spot:m1:main');
    assert.equal(await P.window.AceStore.blobs.get('spot:m1:main'), pic, 'picture kept in the file store');
    const Q = await ses.open('app/vibration/?m=m1'); await Q.settle(50);
    assert.equal(Q.document.getElementById('spotImg').getAttribute('src'), pic, 'photo shows again after a reload');
  } finally { ses.close(); }
});

test('switching site in the shell redraws the list without a reload', async () => {
  const two = JSON.parse(JSON.stringify(OLD)); two.sites.push({ id: 'plant2', name: 'Demo Plant South', machines: [{ id: 'm9', name: 'Chiller pump', type: 'frame_pump', spots: [{ id: 'main', name: 'Motor', last: null, base: null }] }] });
  const P = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-vib-check-v1': two } });
  P.w.AceStore.setCurrentSite('plant2');
  const ev = new P.w.CustomEvent('ace:site', { detail: P.w.AceStore.currentSite(), cancelable: true });
  P.w.dispatchEvent(ev);
  assert.deepEqual([...P.w.document.querySelectorAll('#list .m b')].map(b => b.textContent), ['Chiller pump']);
});

test('owner rule: a smooth sensor reading shows no Source line and no causes', async () => {
  await addMachine(N, 'Smooth motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, x = new Float64Array(Math.round(SEC * sr)); for (let i = 0; i < x.length; i++) x[i] = 0.00008 * Math.sin(2 * Math.PI * 1750 / 60 * i / sr);
  const b = await check(N, { sr, x });
  assert.ok(['GOOD', 'OKAY'].includes(b.word), b.word);
  assert.equal(b.ref, ''); assert.equal(b.match, '');
  assert.doesNotMatch(b.hear + b.why, /ISO|EASA|imbalance|misalign|bearing|loose/i);
});

test('microphone blocked: a clear message above START, START stays START, and a small link to open a saved recording', async () => {
  const P = await load(NEW_PAGE, NEW_URL, { deny: 'NotAllowedError' });
  await addMachine(P, 'Blocked mic motor', 'motor', 1750);
  P.$('goBtn').click(); await waitFor(() => !P.$('noMic').hidden, 3000, 'blocked message');
  assert.equal(P.$('noMic').dataset.kind, 'mic-blocked');
  assert.equal(P.$('goBtn').textContent, 'START'); assert.ok(!P.$('goBtn').disabled);
  assert.match(P.$('how').textContent, /Tap START/);
  assert.ok(P.$('noMic').compareDocumentPosition(P.$('goBtn')) & 4, 'the explanation is above the button');
  // One way forward besides START (polish 05-states): the sample reading here; a saved recording opens from the "..." menu
  // (and from the small link where no sample is offered).
  assert.ok(!P.$('sampleBtn').hidden && P.$('pickLink').hidden, 'one small link under START: the sample reading');
  let picked = 0; P.$('pick').click = () => { picked++; }; P.$('morePick').click(); assert.equal(picked, 1, '"Check a saved recording" in the ... menu opens the file chooser');
  P.$('goBtn').click(); await sleep(50); assert.equal(picked, 1, 'START tries the microphone again, not the file chooser');
  assert.equal(P.$('goBtn').textContent, 'START');
});

test('?m= for a machine that is not on this phone says so and shows the list', async () => {
  const P = await load(NEW_PAGE, NEW_URL + '?m=nope', { storage: { 'ace-vib-check-v1': OLD } });
  assert.ok(!P.$('home').hidden);
  assert.match(P.w.document.body.querySelector('.ace-toast, [role="status"]').textContent, /not on this phone/);
});

test('sample plant: spots, levels and history show, and a new check adds to them', async () => {
  const bare = new JSDOM('<!doctype html><body></body>', { url: BASE + 'app/demo/', runScripts: 'dangerously' });
  bare.window.eval(fs.readFileSync(path.join(SITE, 'app/shared/store.js'), 'utf8'));
  bare.window.eval(fs.readFileSync(path.join(SITE, 'app/route/vib.js'), 'utf8')); bare.window.eval(fs.readFileSync(path.join(SITE, 'app/demo/demo.js'), 'utf8'));
  const site = JSON.parse(JSON.stringify(bare.window.AceDemo.buildSite()));
  const P = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-reliability-v1': { v: 1, sites: [site], current: { site: site.id }, settings: {} } } });
  assert.deepEqual(P.errors, []);
  const rows = [...P.w.document.querySelectorAll('#list .m')].map(b => b.textContent);
  assert.equal(rows.length, 12);
  // Build 3 (ONE-TEAM-PLAN): plain names grouped by area; grades and "not checked" are on Home and on each machine once tapped.
  assert.ok(!rows.some(r => /GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE|not checked|no vibration check/i.test(r)), 'no grades in the list');
  const heads = [...P.w.document.querySelectorAll('#list h2')].map(h => h.textContent);
  assert.ok(heads.includes('Boiler house') && heads.includes('Packaging line'), heads.join(' | '));
  const sec = [...P.w.document.querySelectorAll('#list section')].find(x => /Boiler house/.test(x.textContent));
  assert.deepEqual([...sec.querySelectorAll('.m b')].map(b => b.textContent), ['Boiler feed pump 2', 'Boiler forced draft fan']);
  // Build 3.5: Evaporator fan 4 (ice on the blades) is WATCH IT; Boiler feed pump 2 is the sample plant's one CALL ACE.
  [...P.w.document.querySelectorAll('#list .m')].find(b => /Evaporator fan 4/.test(b.textContent)).click();
  assert.match(P.$('cNow').textContent, /WATCH IT/, 'the grade shows once the machine is tapped');
  P.$('checkBack').click(); await sleep(20);
  assert.match(P.w.document.querySelector('#list [data-last]').textContent, /Last used[^]*Evaporator fan 4/, 'the last machine used is at the top');
  assert.ok(P.$('ovrBtn').hidden, 'site counts are on Home, not here');
  P.$('ovrBtn').click(); assert.match(P.$('oCount').textContent, /1 CALL ACE/); assert.match(P.$('oCount').textContent, /2 not checked/);
  const Q = await load(NEW_PAGE, NEW_URL + '?m=demo-m02', { storage: { 'ace-reliability-v1': { v: 1, sites: [site], current: { site: site.id }, settings: {} } } });
  assert.deepEqual([...Q.w.document.querySelectorAll('#spots [data-i]')].map(b => b.textContent.trim()), ['Motor', 'Fan bearing']);
  assert.ok(Q.w.document.querySelector('#spots [data-i="0"] .dot.L4'), 'motor spot shows FIX SOON');
  setMode(Q, 'sensor');
  const m0 = store(Q).sites[0].machines.find(x => x.id === 'demo-m02'), h0 = m0.spots[0].hist.length, l0 = (m0.log || []).filter(e => e.tool === 'vib').length;   // the sample plant's own history, as this page holds it
  const r = await check(Q, sensorSignal());
  assert.match(Q.$('rInfo').textContent, /\d+ readings since/);
  const m = store(Q).sites[0].machines.find(x => x.id === 'demo-m02');
  // Build 2 on purpose: on the sample plant with no sensor plugged in, START plays that machine's own made-up reading (AceSampleSignal),
  // shown like any other, marked SAMPLE and saved nowhere, so the history it is compared with stays as it was.
  assert.match(Q.$('rWhere').textContent, /^SAMPLE · /); assert.ok(r.word, 'a full answer');
  assert.equal(m.spots[0].hist.length, h0, 'nothing added to the history'); assert.equal(m.log.filter(e => e.tool === 'vib').length, l0, 'nothing logged');
});

test('relative links point at the shared probe folder and references', async () => {
  const hrefs = [...N.w.document.querySelectorAll('a')].map(a => a.getAttribute('href'));
  assert.ok(hrefs.includes('../../probe/')); assert.ok(hrefs.includes('../../REFERENCES.md'));
  assert.ok(fs.existsSync(path.join(SITE, 'app/vibration/index.html')));
});

// ---------- third round: the Ace ask follows the level; one place for sites, name and email; tag on Add ----------
const scaled = (sig, k) => ({ sr: sig.sr, x: sig.x.map(v => v * k) });
// The buttons on the answer card (shared/ace-result.js): the white Call button, the main one and the quieter one.
const shown = p => { const x = c => { const e = p.$('rTop').querySelector(c); return e ? e.textContent.trim() : ''; }; return { call: x('.rs-call'), go: x('.rs-go'), alt: x('.rs-alt') }; };
test('GOOD or OKAY: Done leads and sharing is a plain "Share this reading"; no Call Ace', async () => {
  await addMachine(N, 'Calm motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, x = new Float64Array(Math.round(10.5 * sr)); for (let i = 0; i < x.length; i++) x[i] = 0.0002 * Math.sin(2 * Math.PI * 1750 / 60 * i / sr);
  const b = await check(N, { sr, x });
  assert.ok(['GOOD', 'OKAY'].includes(b.word), b.word);
  assert.equal(N.$('doneBtn').className, 'big'); assert.equal(N.$('sendBtn').className, 'plain');
  assert.equal(N.$('sendBtn').textContent, 'Share this reading');
  assert.deepEqual(shown(N), { call: '', go: 'Done', alt: '' }, 'Done leads on the answer');
  assert.ok(N.$('callBtn').hidden);
  assert.equal(N.$('sendBtn').parentNode, N.$('actRow'), 'GOOD and OKAY: sharing stays below the explanation');
  assert.ok(N.$('rAct').hidden, 'nothing under the result band');
});
test('WATCH IT: big Send to Ace, Done plain, no Call Ace', async () => {
  N.$('doneBtn').click(); await addMachine(N, 'Watch motor', 'motor', 1730); setMode(N, 'sensor');
  const b = await check(N, scaled(sensorSignal(), 0.75));
  assert.equal(b.word, 'WATCH IT', b.num);
  assert.match(b.rawWhy, /^Don't open guards or touch a running machine\. /, 'WATCH IT and up: safety first');
  assert.equal(N.$('sendBtn').className, 'big'); assert.equal(N.$('sendBtn').textContent, 'Send to Ace');
  assert.equal(N.$('doneBtn').className, 'plain'); assert.ok(N.$('callBtn').hidden);
  assert.equal(N.$('sendBtn').parentNode, N.$('rAct'), 'WATCH IT: Send to Ace sits on the answer');
  assert.deepEqual(shown(N), { call: '', go: 'Send to Ace', alt: 'Done' });
  assert.doesNotMatch(N.$('rMatch').textContent, /\d+\s*%/, 'the pattern is named in words, with no percent (critics S8)');
});
test('FIX SOON and CALL ACE: big Send to Ace plus Call Ace (tel:+12094646428)', async () => {
  N.$('doneBtn').click(); await addMachine(N, 'Bad motor', 'motor', 1730); setMode(N, 'sensor');
  let b = await check(N, sensorSignal());
  assert.equal(b.word, 'FIX SOON');
  assert.equal(N.$('sendBtn').className, 'big'); assert.ok(!N.$('callBtn').hidden);
  assert.equal(N.$('callBtn').getAttribute('href'), 'tel:+12094646428'); assert.match(N.$('callBtn').textContent, /Call Ace \(209\) 464-6428/);
  N.$('againBtn').click();
  b = await check(N, scaled(sensorSignal(), 2));
  // CALL ACE: Call Ace first, as a white button inside the red card; then Send to Ace. Never two red buttons.
  assert.equal(b.word, 'CALL ACE'); assert.ok(!N.$('callBtn').hidden);
  assert.match(shown(N).call, /Call Ace \(209\) 464-6428/); assert.equal(shown(N).go, 'Send to Ace'); assert.equal(shown(N).alt, 'Done');
  assert.ok(N.$('rTop').querySelector('.rs-field .rs-call'), 'Call Ace sits in the CALL ACE card');
  assert.match(N.$('sendNote').textContent, /machine's name, your name and its past readings/);
  assert.doesNotMatch(N.$('rMatch').textContent, /\d+\s*%/, 'no percent match (critics S8)');
  // back to FIX SOON: no Call button on the card, a plain one below
  N.$('againBtn').click(); b = await check(N, sensorSignal());
  assert.equal(b.word, 'FIX SOON'); assert.equal(shown(N).call, ''); assert.equal(N.$('callBtn').parentNode, N.$('actRow'));
  // Far above this spot's usual: the one trend rule's words (Build 3.4, app/shared/trend.js; was "N times higher than" the last reading).
  N.$('againBtn').click();
  b = await check(N, scaled(sensorSignal(), 6));
  assert.match(b.hear, /Up \d+% from this spot's usual \(about 0\.\d{3} in\/s\)\./, b.hear); assert.doesNotMatch(b.hear, /times higher/);
  assert.match(N.$('rInfo').textContent, /readings since .*First 0\.\d{3}, now \d+\.\d{3} in\/s rms/);
});
test('vibration settings: "Your name", no sites list or email box, links to Settings and Home Sites, share link kept', async () => {
  N.$('doneBtn').click(); N.$('setBtn').click();
  const set = N.$('set');
  assert.match(set.querySelector('label[for], label').textContent + [...set.querySelectorAll('label')].map(l => l.textContent).join('|'), /Your name/);
  assert.ok(![...set.querySelectorAll('label')].some(l => /or site/.test(l.textContent)), 'old "Your name or site" label gone');
  assert.equal(N.$('sMail'), null); assert.equal(N.$('siteList'), null); assert.equal(N.$('siteNew'), null);
  assert.ok(set.querySelector('a[href="../settings/"]') && set.querySelector('a[href="../#sites"]'));
  assert.match(N.$('sMailShow').textContent, /@/);
  assert.ok(N.$('siteShare') && N.$('siteShareName').textContent.length > 0);
  N.$('sWho').value = 'Pat Tech'; N.$('setForm').dispatchEvent(new N.w.Event('submit', { cancelable: true }));
  assert.equal(N.w.AceStore.settings().who, 'Pat Tech');
});
test('Add a machine has a Tag field; the tag is saved on the shared machine and must be unique at the site', async () => {
  N.$('addBtn').click(); N.$('aName').value = 'Tagged pump'; N.$('aTag').value = 'P-77'; N.$('aType').value = 'cc_pump';
  N.$('addForm').dispatchEvent(new N.w.Event('submit', { cancelable: true }));
  await waitFor(() => !N.$('check').hidden, 3000, 'check screen');
  const m = N.w.AceStore.currentSite().machines.find(x => x.name === 'Tagged pump');
  assert.equal(m.tag, 'P-77');
  N.$('checkBack').click(); N.$('addBtn').click(); N.$('aName').value = 'Second'; N.$('aTag').value = 'p-77';
  N.$('addForm').dispatchEvent(new N.w.Event('submit', { cancelable: true })); await sleep(20);
  assert.ok(!N.$('add').hidden, 'a duplicate tag keeps the form open');
  assert.ok(!N.w.AceStore.currentSite().machines.some(x => x.name === 'Second'));
  N.$('addCancel').click();
});
test('dark mode text uses the -ink tokens; no faded text on level colors', async () => {
  const src = fs.readFileSync(NEW_PAGE, 'utf8');
  assert.match(src, /\.link\{[^}]*color:var\(--accent-ink\)/);   // the Sensor / Phone mic switch is now the quiet ace.css .seg2 in the How sheet
  assert.match(src, /\.danger\{color:var\(--alert-ink\)/); assert.match(src, /\.plain\{[^}]*border:1px solid var\(--control-line\)/);
  assert.doesNotMatch(src, /\.result \.(where|num)\{[^}]*opacity/);
  assert.deepEqual(N.errors, [], 'no console errors through the new tests');
});

test('See data: sensor charts match the report (g, in/s, time-frequency) over 0 to about 15x running speed, with a full-range chip', async () => {
  await addMachine(N, 'Low end test motor', 'motor', 1776); setMode(N, 'sensor');
  await check(N, sensorSignal());
  const ch = N.$('charts'); ch.open = true; ch.dispatchEvent(new N.w.Event('toggle'));
  const low = N.w.document.querySelector('#zoomChips [data-z="low"]'), full = N.w.document.querySelector('#zoomChips [data-z="full"]');
  assert.ok(low && full, 'range chips are there');
  assert.equal(low.textContent, '0 to 450 Hz'); assert.equal(low.getAttribute('aria-pressed'), 'true', 'sensor charts start at 0 to about 15x running speed');
  assert.ok(low.compareDocumentPosition(full) & 4, 'close-up chip first');
  assert.doesNotMatch(N.$('charts').textContent, /pitch/i, 'sensor mode says frequency and vibration, not pitch');
  assert.ok(ch.classList.contains('sensor'));
  assert.match(N.$('cWaveCap').textContent, /Waveform in g: about five turns of the shaft \(\d+ ms\)/);
  assert.match(N.$('cSpecCap').textContent, /in\/s rms at each frequency, 0 to 450 Hz\. Dashed lines: 1x and 2x of the running speed \(found in the recording\)\. The overall number covers 10 to 1000 Hz\./);
  assert.match(N.$('cSgCap').textContent, /0 to 450 Hz: brighter means stronger vibration/);
  full.click();
  assert.equal(full.getAttribute('aria-pressed'), 'true'); assert.match(full.textContent, /0 to 1000 Hz/);
  assert.match(N.$('cSpecCap').textContent, /0 to 1000 Hz\./); assert.doesNotMatch(N.$('cSpecCap').textContent, /overall number/);
  // the picture sent to Ace (reportPng) uses the same charts: each one is drawn for the screen and again for the picture
  const drawn = []; const C = N.w.AceVibCharts, keep = { waveform: C.waveform, spectrum: C.spectrum, timeFreq: C.timeFreq };
  Object.keys(keep).forEach(k => { C[k] = (...a) => { drawn.push(k + ':' + a[6].fmax + ':' + a[6].scale); return keep[k](...a); }; });
  // a do-nothing 2D context, so the drawing calls run here whether or not node-canvas is installed
  const CP = N.w.HTMLCanvasElement.prototype, gc = CP.getContext, tb = CP.toBlob;
  CP.getContext = function () { return new Proxy({}, { get: (t, k) => k in t ? t[k] : k === 'measureText' ? s => ({ width: String(s).length * 6 }) : k === 'createImageData' ? (W, H) => ({ data: new Uint8ClampedArray(Math.max(4, W * H * 4)) }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}, set: (t, k, v) => { t[k] = v; return true; } }); };
  CP.toBlob = function (cb) { setTimeout(() => cb(null), 0); };
  N.$('againBtn').click();
  try { await check(N, sensorSignal()); await waitFor(() => drawn.length >= 6, 5000, 'picture charts').catch(e => { throw new Error(e.message + ': ' + drawn); }); } finally { Object.assign(C, keep); CP.getContext = gc; CP.toBlob = tb; }
  ['waveform', 'spectrum', 'timeFreq'].forEach(k => assert.ok(drawn.includes(k + ':450:2'), k + ' drawn for the picture at 0 to 450 Hz: ' + drawn));
  assert.deepEqual(N.errors, [], 'no console errors');
});

test('See data: the dashed 1x and 2x lines sit at the speed the analysis used (found, typed), never the nameplate over it', async () => {
  // The nameplate says 1776 RPM; the motor runs at 1730 (the recording shows it). Then a tach speed typed today (1731) is used as typed.
  await addMachine(N, 'Speed line motor', 'motor', 1776); setMode(N, 'sensor');
  const C = N.w.AceVibCharts, keep = C.spectrum, got = []; C.spectrum = (...a) => { got.push(a[6].rpm); return keep(...a); };
  // a do-nothing 2D context, so the drawing calls run here whether or not node-canvas is installed
  const CP = N.w.HTMLCanvasElement.prototype, gc = CP.getContext;
  CP.getContext = function () { return new Proxy({}, { get: (t, k) => k in t ? t[k] : k === 'measureText' ? s => ({ width: String(s).length * 6 }) : k === 'createImageData' ? (W, H) => ({ data: new Uint8ClampedArray(Math.max(4, W * H * 4)) }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}, set: (t, k, v) => { t[k] = v; return true; } }); };
  try {
    await check(N, sensorSignal());
    const ch = N.$('charts'); ch.open = true; ch.dispatchEvent(new N.w.Event('toggle')); await sleep(20);
    assert.ok(got.length && got.every(v => Math.abs(v - 1730) < 6), 'lines at the found 1730 RPM, not the 1776 nameplate: ' + got);
    assert.match(N.$('cSpecCap').textContent, /Dashed lines: 1x and 2x of the running speed \(found in the recording\)\./);
    // typed on the machine's form today (the tach reading), as a tech would
    N.$('editBtn').click(); await sleep(20); N.$('eRun').value = '1731'; N.$('eRun').dispatchEvent(new N.w.Event('input'));
    N.$('editForm').dispatchEvent(new N.w.Event('submit', { cancelable: true })); await waitFor(() => !N.$('check').hidden, 3000, 'check screen');
    const mm = N.w.AceStore.currentSite().machines.find(x => x.name === 'Speed line motor');
    assert.equal(mm.runRpm, 1731, 'typed speed saved'); assert.ok(Math.abs(mm.runRpmT - Date.now()) < 60e3, 'dated today');
    got.length = 0; await check(N, sensorSignal());
    const rs = N.w.AceStore.currentSite().machines.find(x => x.name === 'Speed line motor').log.filter(e => e.tool === 'vib').pop();
    assert.equal(rs && rs.data.rpmSource, 'typed', 'the reading used the typed speed: ' + JSON.stringify(rs && rs.data).slice(0, 300));
    ch.open = true; ch.dispatchEvent(new N.w.Event('toggle')); await sleep(20);
    // the lines sit on the 1x line the analysis read at the typed speed (to 0.1 Hz), labelled typed
    assert.ok(got.length && got.every(v => Math.abs(v - Math.round(rs.data.oneXHz * 600) / 10) < 0.01 && Math.abs(v - 1731) < 6), 'lines at the 1x the analysis used: ' + got);
    assert.match(N.$('cSpecCap').textContent, /Dashed lines: 1x and 2x of the running speed \(typed\)\./);
  } finally { C.spectrum = keep; CP.getContext = gc; }
  const src = fs.readFileSync(NEW_PAGE, 'utf8'), tail = src.slice(src.indexOf('const specCap'));
  assert.doesNotMatch(tail.slice(0, tail.indexOf('function drawCharts')), /cur\.rpm \?/, 'no caption from the nameplate alone for a sensor reading');
  assert.deepEqual(N.errors, [], 'no console errors');
});

test('See data, phone mic: charts stay in dB, with the low end chip', async () => {
  await addMachine(N, 'Mic chart motor', 'motor', 1776); setMode(N, 'mic');
  await check(N, micSignal(5, 1));
  const ch = N.$('charts'); ch.open = true; ch.dispatchEvent(new N.w.Event('toggle'));
  const low = N.w.document.querySelector('#zoomChips [data-z="low"]'), full = N.w.document.querySelector('#zoomChips [data-z="full"]');
  assert.equal(full.textContent, 'All pitches'); assert.equal(full.getAttribute('aria-pressed'), 'true'); assert.ok(!ch.classList.contains('sensor'));
  assert.match(N.$('cSpecCap').textContent, /\(dB\)/);
  low.click();
  assert.match(N.$('cSpecCap').textContent, /Low end, 0 to 500 Hz, in 0\.\d+ Hz steps/);
  assert.match(N.$('cSgCap').textContent, /Low end over time, 0 to 500 Hz, in [0-9.]+ Hz steps/);
  full.click();
  assert.match(N.$('cSgCap').textContent, /Below 400 Hz the map uses finer steps/);
  setMode(N, 'sensor');
  assert.deepEqual(N.errors, [], 'no console errors');
});

test('S3: a #site= link opened on a page that is already open adds the site and says so; a broken one says it plainly', async () => {
  const P = await load(NEW_PAGE, NEW_URL);
  const j = { v: 1, id: 'shared5', name: 'SAMPLE Plant West', machines: [{ id: 'w1', name: 'SAMPLE blower', type: 'motor', spots: [{ id: 'main', name: 'Motor' }, { id: 's1', name: 'Fan' }] }, { id: 'w2', name: 'SAMPLE pump', type: 'motor' }] };
  const enc = Buffer.from(JSON.stringify(j)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  P.w.location.hash = '#site=' + enc;
  await waitFor(() => P.w.AceStore.site('shared5'), 3000, 'site added on hashchange');
  assert.equal(P.w.AceStore.currentSite().id, 'shared5');
  await waitFor(() => [...P.w.document.querySelectorAll('.ace-toast')].some(t => /Added SAMPLE Plant West: 2 machines, 3 spots/.test(t.textContent)), 2000, 'added toast');
  assert.deepEqual([...P.w.document.querySelectorAll('#list .m b')].map(b => b.textContent).sort(), ['SAMPLE blower', 'SAMPLE pump']);
  assert.equal(P.w.location.hash, '');
  P.w.location.hash = '#site=notalink';
  await waitFor(() => [...P.w.document.querySelectorAll('.ace-toast')].some(t => /That site link couldn't be read/.test(t.textContent)), 3000, 'error toast');
  assert.deepEqual(P.errors, []);
});

test('a cut-off signal is never GOOD or OKAY, and a silent phone mic saves nothing', async () => {
  await addMachine(N, 'Clipped motor', 'motor', 1750); setMode(N, 'sensor');
  // short hard ticks at full scale: almost no movement at 10 to 1000 Hz, so the number alone would say GOOD
  const sr = 48000, x = new Float64Array(Math.round(SEC * sr)); for (let i = 0; i < x.length; i++) x[i] = 0.0001 * Math.sin(2 * Math.PI * 1750 / 60 * i / sr);
  for (let s = 0; s + 60 < x.length; s += 4800) for (let k = 0; k < 60; k++) x[s + k] = Math.max(-1, Math.min(1, 3 * Math.sin(2 * Math.PI * 12000 * k / sr + 0.75 * Math.PI)));
  const b = await check(N, { sr, x }); assert.equal(b.word, 'NO READING'); assert.match(N.$('rTop').textContent, /too strong and got cut off/);
  const m = store(N).sites.flatMap(q => q.machines).find(q => q.name === 'Clipped motor');
  assert.ok(!m.spots[0].last, "the spot's grade stays"); assert.equal(m.log[0].data.ungraded, 'clip'); assert.ok(!m.log[0].level);
  await addMachine(N, 'Silent mic motor', 'motor', 1750); setMode(N, 'mic');
  N.state.next = { sr, x: new Float64Array(x.length) }; N.$('res').hidden = true; N.$('goBtn').click();
  await waitFor(() => N.$('noMic').dataset.kind === 'mic-no-sound', 15000, 'no sound message');
  const q = store(N).sites.flatMap(z => z.machines).find(z => z.name === 'Silent mic motor');
  assert.ok(!q.spots[0].last && !q.spots[0].base && !(q.log || []).length, 'nothing saved, and silence is not the normal');
  setMode(N, 'sensor');
}, { timeout: 60000 });

// ---------- build 3: every wrong answer from FINDINGS ends in an honest one ----------
const clamp1 = v => Math.max(-1, Math.min(1, v));
const ampOf = (v, f, fsG) => v * Math.SQRT2 * 2 * Math.PI * f / 386.09 / (fsG || 115.6);   // in/s rms of a sine at f Hz -> share of full scale
const tone = (parts, sr, extra) => { const n = Math.round(SEC * sr), x = new Float64Array(n), r = rng(11);
  for (let i = 0; i < n; i++) { const t = i / sr; let v = 0.00002 * gauss(r); parts.forEach(([a, f]) => { v += a * Math.sin(2 * Math.PI * f * t); }); x[i] = extra ? extra(v) : v; } return x; };
const machineOf = (p, name) => store(p).sites.flatMap(q => q.machines).find(q => q.name === name);

test('C1: a phone mic recording that is too loud (cut off) is NO READING at 2x and at 6x, and never becomes the normal', async () => {
  for (const k of [2, 6]) {
    await addMachine(N, 'Loud mic motor ' + k, 'motor', 1750); setMode(N, 'mic');
    const sr = 48000, x = tone([[k, 120]], sr, v => clamp1(v + 0.02 * Math.sin(v * 977)));
    const b = await check(N, { sr, x });
    assert.equal(b.word, 'NO READING', k + 'x full scale: ' + b.word);
    assert.match(N.$('rTop').textContent, /too loud and got cut off/i);
    assert.doesNotMatch(N.$('rTop').textContent, /Nothing to do|bearing/i);
    const m = machineOf(N, 'Loud mic motor ' + k);
    assert.ok(!m.spots[0].base && !m.spots[0].last, 'not saved as the normal, no grade'); assert.equal(m.log[0].data.ungraded, 'clip');
  }
  setMode(N, 'sensor');
}, { timeout: 60000 });

test('S17: a phone mic that hears almost nothing (-90 dB, not just digital silence) saves nothing', async () => {
  await addMachine(N, 'Covered mic motor', 'motor', 1750); setMode(N, 'mic');
  const sr = 48000, r = rng(5), x = new Float64Array(Math.round(SEC * sr)); for (let i = 0; i < x.length; i++) x[i] = 0.00003 * gauss(r);
  N.state.next = { sr, x }; N.$('res').hidden = true; N.$('goBtn').click();
  await waitFor(() => N.$('noMic').dataset.kind === 'mic-no-sound', 15000, 'no sound message');
  const m = machineOf(N, 'Covered mic motor'); assert.ok(!m.spots[0].last && !m.spots[0].base && !(m.log || []).length, 'nothing saved');
  setMode(N, 'sensor');
}, { timeout: 30000 });

test('C2: a normal phone mic sound on a spot the sensor called CALL ACE says to go by the sensor, and is not saved as normal', async () => {
  await addMachine(N, 'Sensor said motor', 'motor', 1750); setMode(N, 'sensor');
  const a = await check(N, scaled(sensorSignal(), 3)); assert.equal(a.word, 'CALL ACE', a.word + ' ' + a.num);
  N.$('againBtn').click(); await waitFor(() => !N.$('check').hidden, 3000, 'check'); setMode(N, 'mic');
  const b = await check(N, micSignal(21, 1));
  // Build 4 (C2): never a green GOOD card. Neutral (no level, no ladder), "Go by the sensor" first, nothing says "Nothing to do".
  assert.equal(b.word, 'NOT GRADED');
  assert.match(b.say, /sensor said CALL ACE on .+\. Go by the sensor\./); assert.doesNotMatch(b.say, /Nothing to do|saved as this spot's normal/);
  const card = N.$('rTop'); assert.equal(card.querySelector('.rs-field').dataset.lv, '0', 'neutral card, not a level colour');
  assert.ok(!card.querySelector('.rs-rung'), 'no level ladder'); assert.doesNotMatch(card.querySelector('.rs-word').textContent, /GOOD|OKAY/);
  assert.match(card.querySelector('.rs-line').textContent, /^Go by the sensor\. It said CALL ACE on /);
  assert.doesNotMatch(card.textContent + N.$('rInfo').textContent, /Nothing to do/);
  const m = machineOf(N, 'Sensor said motor');
  assert.ok(!m.spots[0].base, 'not the normal'); assert.equal(m.spots[0].last.mode, 'sensor'); assert.equal(m.spots[0].last.level, 5, 'the spot keeps the sensor grade');
  assert.ok(m.spots[0].lastMic && [1, 2].includes(m.spots[0].lastMic.level), 'the mic reading itself is still kept, as its own');
  assert.equal(N.w.AceStore.condition(N.w.AceStore.machine(m.id)).n, 5, 'the machine stays CALL ACE');
  setMode(N, 'sensor');
}, { timeout: 60000 });

test('C4: the hardest shaking (both sensor channels cut off) is graded on the coarse channel with a cut-off note, not "Check the plug"', async () => {
  await addMachine(N, 'Hardest shaking motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, x = tone([[1.6, 29.2]], sr, clamp1), x2 = tone([[1.6 * 115.6 / 58.1, 29.2]], sr, clamp1);
  const b = await check(N, { sr, x, x2 });
  assert.equal(b.word, 'CALL ACE', b.word + ' ' + b.num);
  assert.doesNotMatch(N.$('rTop').textContent + b.warn, /plug|channels don't match/i);
  assert.match(N.$('rTop').textContent + ' ' + b.warn, /every channel got cut off at the top, so the real level is even higher/);   // the first note is on the answer card
  // Build 4: the cutting makes "hits" and lines that aren't the machine's, so no pattern, cause or knock number is read from it.
  const all = [N.$('rTop'), N.$('rInfo'), N.$('rHear'), N.$('rMatch'), N.$('rWhy')].map(e => e.textContent).join(' ');
  assert.doesNotMatch(all, /bearing|times higher|Looks most like|sharp|impacts|knock|loose|misalign|imbalance/i);
  assert.match(N.$('rHear').textContent, /cut off at the top, so the pattern can't be read/);
  const m = machineOf(N, 'Hardest shaking motor'); assert.doesNotMatch(m.log.slice(-1)[0].text, /bearing|knock|impact/i);
}, { timeout: 30000 });

test('G6: near silence on two channels that are not a clean pair asks about the machine, not "Check the plug"', async () => {
  await addMachine(N, 'Quiet pair motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, n = Math.round(SEC * sr), r1 = rng(31), r2 = rng(32), x = new Float64Array(n), x2 = new Float64Array(n);
  for (let i = 0; i < n; i++) { x[i] = 0.00003 * gauss(r1); x2[i] = 0.00003 * gauss(r2); }
  N.state.next = { sr, x, x2 }; N.$('res').hidden = true; N.$('goBtn').click();
  const sheetText = () => (N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet') || {}).textContent || '';
  await waitFor(() => /Is the machine running/.test(sheetText()), 15000, 'running question');
  assert.doesNotMatch(sheetText(), /plug|cable/i); assert.ok(N.$('noMic').hidden, 'no plug message before the question');
  N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-on]').click();
  await waitFor(() => /Is the sensor stuck on the spot/.test(sheetText()), 15000, 'sensor question');
  N.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet [data-off]').click(); await sleep(50);
  assert.equal(N.$('noMic').dataset.kind, 'signal-weak'); assert.ok(N.$('res').hidden, 'no result');
  const m = machineOf(N, 'Quiet pair motor'); assert.ok(!m.spots[0].last && !(m.log || []).length, 'nothing saved');
  N.$('goBtn').disabled = false;
}, { timeout: 30000 });

// The page's clock, moved on as a real walk would: two readings at one spot less than 2 s apart count as one (store.js spotHistory),
// and a real reading takes 10 s, so tests that take readings one after another wait at least that long (simulated).
function later(p, ms) { if (!p.now0) { p.now0 = p.w.Date.now.bind(p.w.Date); p.off = 0; } p.off += ms; const off = p.off; p.w.Date.now = () => p.now0() + off; }
// Build 3.4: the one trend rule (app/shared/trend.js) replaces "twice the last reading": a reading is up when it is at least 25% of the
// machine's B/C limit (0.07 in/s here, no HP) AND 30% over the spot's usual (median of up to the last 5 earlier readings, at least 2).
test('S16: still in range but up from this spot\'s usual says to check it again soon, not "Nothing to do"', async () => {
  await addMachine(N, 'Rising motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, f = 1750 / 60, again = async () => { N.$('againBtn').click(); await waitFor(() => !N.$('check').hidden, 3000, 'check'); };
  later(N, 12000); const a = await check(N, { sr, x: tone([[ampOf(0.02, f), f]], sr) }); assert.equal(a.word, 'GOOD', a.num);
  await again(); later(N, 12000); const a2 = await check(N, { sr, x: tone([[ampOf(0.05, f), f]], sr) }); assert.equal(a2.word, 'OKAY', a2.num);
  assert.doesNotMatch(a2.say, /Still in range/, 'one earlier reading is not enough history yet: ' + a2.say);
  await again(); later(N, 12000); const a3 = await check(N, { sr, x: tone([[ampOf(0.02, f), f]], sr) }); assert.equal(a3.word, 'GOOD', a3.num);
  await again(); later(N, 12000); const b = await check(N, { sr, x: tone([[ampOf(0.05, f), f]], sr) }); assert.equal(b.word, 'OKAY', b.num);
  assert.match(b.say, /^Still in range\. Up \d+% from this spot's usual \(about 0\.0\d\d in\/s\)\. Check it again soon\.$/, b.say); assert.doesNotMatch(N.$('rTop').textContent, /Nothing to do/);
  await again(); later(N, 12000); const c = await check(N, { sr, x: tone([[ampOf(0.022, f), f]], sr) }); assert.equal(c.say, 'Nothing to do. Check again next time.', 'about the same as usual: calm');
}, { timeout: 90000 });

// Build 3.4: GOOD to GOOD can still be up from usual when the rise is big enough for both tests (0.010 to 0.029 on the 0.07 B/C limit).
test('S16 (build 4): "Same as last time" never sits under "up from usual" (same level word, a big rise)', async () => {
  await addMachine(N, 'Rising GOOD motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, f = 1750 / 60, again = async () => { N.$('againBtn').click(); await waitFor(() => !N.$('check').hidden, 3000, 'check'); };
  later(N, 12000); const a = await check(N, { sr, x: tone([[ampOf(0.01, f), f]], sr) }); assert.equal(a.word, 'GOOD', a.num);
  await again(); later(N, 12000); const a2 = await check(N, { sr, x: tone([[ampOf(0.01, f), f]], sr) }); assert.equal(a2.word, 'GOOD', a2.num);
  await again(); later(N, 12000); const b = await check(N, { sr, x: tone([[ampOf(0.029, f), f]], sr) }); assert.equal(b.word, 'GOOD', b.num);
  assert.match(N.$('rTop').textContent, /from this spot's usual/); assert.doesNotMatch(N.$('rTop').textContent, /Same as/);
  await again(); later(N, 12000); const c = await check(N, { sr, x: tone([[ampOf(0.011, f), f]], sr) }); assert.equal(c.word, 'GOOD', c.num);
  assert.match(N.$('rTop').textContent, /Same as (last time|earlier today)/, 'a reading back at its usual still says so');
}, { timeout: 90000 });

test('B8: a slow fan shaking 0.20 in/s at 7 Hz is not GOOD or OKAY: NO READING, kept, and it says why', async () => {
  await addMachine(N, 'Slow fan', 'belt_fan', 1750); setMode(N, 'sensor');
  const sr = 16000, f = 1750 / 60;
  const b = await check(N, { sr, x: tone([[ampOf(0.20, 7), 7], [ampOf(0.031, f), f]], sr) });
  assert.equal(b.word, 'NO READING', b.word + ' ' + b.num);
  assert.match(b.hear, /Strong slow movement below 10 Hz \(0\.\d{3} in\/s at 7(\.\d)? Hz\)/);
  assert.match(N.$('rTop').textContent, /slow movement/i);
  const m = machineOf(N, 'Slow fan'); assert.ok(!m.spots[0].last, 'no grade'); assert.equal(m.log[0].data.ungraded, 'slow');
  // the same machine without the slow line grades as before
  N.$('againBtn').click(); await waitFor(() => !N.$('check').hidden, 3000, 'check');
  const c = await check(N, { sr, x: tone([[ampOf(0.031, f), f]], sr) }); assert.ok(['GOOD', 'OKAY'].includes(c.word), c.word);
}, { timeout: 60000 });

// ---------- build 4 ----------
const sheetOf = p => p.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet');
// The live view the phone uses (AceLiveMoment) needs a real canvas; here the plain one stands in. This makes it say what the live
// moment says after 2 s of next to nothing: onBad('quiet').
function quietLive(p) { const orig = p.w.AceVibLive.create; p.w.AceVibLive.create = (host, o) => { const lv = orig(host, o), push = lv.push; let said = false;
  lv.push = (a, b) => { push.call(lv, a, b); if (!said && o.onBad) { said = true; o.onBad('quiet'); } }; return lv; }; return () => { p.w.AceVibLive.create = orig; }; }
test('G6 (build 4): near silence while it records asks "Is the machine running?" at once, before any plug message, with no Record anyway', async () => {
  await addMachine(N, 'Quiet live motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, n = Math.round(SEC * sr), r1 = rng(41), x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = 0.00003 * gauss(r1);
  const undo = quietLive(N);
  try {
    N.state.next = { sr, x }; N.$('res').hidden = true; N.$('goBtn').click();
    await waitFor(() => /Is the machine running/.test((sheetOf(N) || {}).textContent || ''), 15000, 'running question');
    assert.doesNotMatch(sheetOf(N).textContent, /plug|cable|sensor/i); assert.ok(N.$('noMic').hidden, 'no plug message under the question');
    sheetOf(N).querySelector('[data-no]').click(); await sleep(50);
    assert.equal(N.$('noMic').dataset.kind, 'machine-off'); assert.match(N.$('noMic').textContent, /nothing was saved/i);
    // "It's running": only then the sensor and its plug, with Record anyway
    N.$('goBtn').disabled = false; N.state.next = { sr, x }; N.$('goBtn').click();
    await waitFor(() => /Is the machine running/.test((sheetOf(N) || {}).textContent || ''), 15000, 'running question');
    sheetOf(N).querySelector('[data-on]').click(); await sleep(50);
    assert.equal(N.$('noMic').dataset.kind, 'signal-weak'); assert.match(N.$('noMic').textContent, /plug/); assert.match(N.$('noMic').textContent, /Record anyway/);
    const m = machineOf(N, 'Quiet live motor'); assert.ok(!m.spots[0].last && !(m.log || []).length, 'nothing saved');
  } finally { undo(); N.$('goBtn').disabled = false; }
}, { timeout: 30000 });

test('C3 side effect (build 4): another tab switching to Phone mic mid-reading keeps its choice; this reading is still graded as a sensor reading', async () => {
  await addMachine(N, 'Two tab motor', 'motor', 1750); setMode(N, 'sensor');
  const orig = N.w.AceVibLive.create; let switched = false;
  N.w.AceVibLive.create = (host, o) => { const lv = orig(host, o), push = lv.push; lv.push = (a, b) => { push.call(lv, a, b);
    if (!switched) { switched = true; const d = JSON.parse(N.w.localStorage.getItem('ace-reliability-v1')); d.vib = Object.assign({}, d.vib, { mode: 'mic' }); N.w.localStorage.setItem('ace-reliability-v1', JSON.stringify(d));
      N.w.dispatchEvent(new N.w.StorageEvent('storage', { key: 'ace-reliability-v1' })); } }; return lv; };
  try {
    later(N, 12000); const b = await check(N, scaled(sensorSignal(), 3));
    assert.ok(switched, 'the other tab switched part way'); assert.equal(b.word, 'CALL ACE'); assert.match(b.num, /in\/s/);
    assert.equal(machineOf(N, 'Two tab motor').spots[0].last.mode, 'sensor', 'saved as a sensor reading');
    assert.equal(store(N).vib.mode, 'mic', "the other tab's Phone mic choice is kept");
    N.$('againBtn').click(); await waitFor(() => !N.$('check').hidden, 3000, 'check');
    assert.equal(N.w.document.querySelector('#mode .on').dataset.m, 'mic', 'the next check opens in the mode now chosen');
  } finally { N.w.AceVibLive.create = orig; setMode(N, 'sensor'); }
}, { timeout: 30000 });

test('S5 (build 4): two channels that are not the sensor stop at once, whatever the name; START again records and keeps it ungraded', async () => {
  const P = await load(NEW_PAGE, NEW_URL);
  await addMachine(P, 'Odd pair motor', 'motor', 1750); setMode(P, 'sensor');
  const sig = sensorSignal(), x2 = Float64Array.from(sig.x, v => v * 1.3);   // two channels, not in the sensor's 1.99 ratio
  let pushed = 0; const orig = P.w.AceVibLive.create; P.w.AceVibLive.create = (h, o) => { const lv = orig(h, o), push = lv.push; lv.push = (a, b) => { pushed += a.length; push.call(lv, a, b); }; return lv; };
  P.state.next = Object.assign({}, sig, { x2 }); P.$('res').hidden = true; P.$('goBtn').click();
  await waitFor(() => P.$('noMic').dataset.kind === 'sensor-mismatch', 15000, 'not the sensor');
  assert.ok(pushed < 1.2 * sig.sr, `stopped within about a second (${(pushed / sig.sr).toFixed(2)} s)`);
  assert.match(P.$('noMic').textContent, /doesn't look like the sensor/); assert.match(P.$('noMic').textContent, /Record anyway/);
  assert.ok(P.$('res').hidden); let m = machineOf(P, 'Odd pair motor'); assert.ok(!m.spots[0].last && !(m.log || []).length, 'nothing saved');
  // START again runs to the end: kept for Ace, not graded
  P.$('goBtn').disabled = false; const b = await check(P, Object.assign({}, sig, { x2 }));
  assert.equal(b.word, 'NO READING'); m = machineOf(P, 'Odd pair motor'); assert.ok(!m.spots[0].last, 'no grade'); assert.equal(m.log[0].data.ungraded, 'mismatch');
  assert.deepEqual(P.errors, []);
}, { timeout: 30000 });

test('S5 (build 4): one channel from an input named like a microphone stops at once; one channel from the sensor is still graded', async () => {
  const P = await load(NEW_PAGE, NEW_URL), md = P.w.navigator.mediaDevices, gum = md.getUserMedia;
  md.getUserMedia = async c => { const st = await gum(c), t = st.getAudioTracks()[0]; return { getAudioTracks: () => [Object.assign({}, t, { label: 'MacBook Pro Microphone' })], getTracks: st.getTracks }; };
  await addMachine(P, 'Laptop mic motor', 'motor', 1750); setMode(P, 'sensor');
  P.state.next = sensorSignal(); P.$('res').hidden = true; P.$('goBtn').click();
  await waitFor(() => P.$('noMic').dataset.kind === 'sensor-phone-mic', 15000, 'own microphone');
  assert.ok(P.$('res').hidden); const m = machineOf(P, 'Laptop mic motor'); assert.ok(!m.spots[0].last && !(m.log || []).length, 'nothing saved');
  // the same one channel named like the sensor: graded, with the scale note (as before)
  md.getUserMedia = gum; P.$('goBtn').disabled = false;
  await addMachine(P, 'One channel sensor motor', 'motor', 1730); setMode(P, 'sensor');
  const b = await check(P, sensorSignal()); assert.equal(b.word, 'FIX SOON'); assert.match(b.warn, /only one sensor channel/i);
  assert.deepEqual(P.errors, []);
}, { timeout: 30000 });

test('live moment (build 4): sensor mode never says "Signal good" when the scale is not confirmed', () => {
  const src = fs.readFileSync(path.join(SITE, 'app/shared/lm-live-moment.js'), 'utf8');
  assert.match(src, /if \(k === 'ok' && !mic && scale === 'unconfirmed'\) k = two \? 'odd' : 'one';/);
  assert.match(src, /one: \['wait', 'One channel only\. Scale not confirmed\.'\], odd: \['bad', "This doesn't look like the sensor\."\]/);
});

test('S3 (build 4): on a short phone in Phone mic mode, START gets smaller and the mic line one short line (measured in Chromium: tests/browser/start-on-screen.js)', async () => {
  const html = fs.readFileSync(NEW_PAGE, 'utf8');
  assert.match(html, /@media \(max-height:700px\)\{#check\.mic\{--go-size:clamp\(150px,min\(50vw,23vh\),200px\)\}/);
  assert.match(html, /#check\.mic \.micline \.long\{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset\(50%\)/, 'the full sentence is still read out');
  setMode(N, 'mic'); assert.ok(N.$('check').classList.contains('mic')); assert.match(N.$('micSay').querySelector('.long').textContent, /hears sound, not vibration/);
  setMode(N, 'sensor'); assert.ok(!N.$('check').classList.contains('mic'));
});

// ---------- walking the site: the route one tap away, and Motor HP before the first reading ----------
test('route line: a site whose machines have spots offers Start the route (Resume while one is open); one machine alone gets none', async () => {
  const sp = () => [{ id: 'main', name: 'Motor', last: null, base: null }];
  const data = { v: 1, current: { site: 's1' }, settings: { mail: 'a@example.test', who: 'Tech', company: '', phone: '' }, sites: [
    { id: 's1', name: 'SAMPLE Plant', machines: [{ id: 'a', name: 'SAMPLE North collector', type: 'belt_fan', hp: 75, log: [], spots: sp() }, { id: 'b', name: 'SAMPLE South collector', type: 'belt_fan', hp: 75, log: [], spots: sp() }] },
    { id: 's2', name: 'SAMPLE Shop', machines: [{ id: 'c', name: 'SAMPLE Shop motor', type: 'motor', hp: 5, log: [], spots: sp() }] }] };
  let P = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-reliability-v1': data } });
  assert.ok(!P.$('routeLine').hidden); assert.match(P.$('routeLine').textContent, /Walking the site\?\s*Start the route/); assert.equal(P.$('routeLine').getAttribute('href'), '../route/?go=1');
  data.sites[0].routes = [{ id: 'r1', name: 'PM route', started: Date.now() - 6e5, finished: null, items: [{ machineId: 'a', status: 'OK' }] }];
  P.dom.window.close(); P = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-reliability-v1': data } });
  assert.match(P.$('routeLine').textContent, /Route open, 1 of 2 done\.\s*Resume route/);
  data.current.site = 's2'; P.dom.window.close(); P = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-reliability-v1': data } });
  assert.ok(P.$('routeLine').hidden, 'one machine: no route line');
  assert.deepEqual(P.errors, []);
  P.dom.window.close();
});

test('Motor HP: asked as a machine with none opens (Save keeps it through the store and grades its readings again), once a visit; Skip keeps the strictest limits; not for a machine just added', async () => {
  const t0 = Date.now() - 2 * 864e5;
  const old = (id, name, val, level) => ({ id, name, type: 'belt_fan', log: [{ t: t0, tool: 'vib', level, text: 'Vibration check.', data: { mode: 'sensor', spot: 'main', spotName: 'Motor', value: val, overall: val, unit: 'in/s' } }],
    spots: [{ id: 'main', name: 'Motor', hist: [{ t: t0, level, mode: 'sensor', val }], last: { t: t0, level, mode: 'sensor', val }, base: null }] });
  const data = { v: 1, current: { site: 's1' }, settings: { mail: 'a@example.test', who: 'Tech', company: '', phone: '' }, sites: [{ id: 's1', name: 'SAMPLE Plant',
    machines: [old('a', 'SAMPLE North collector', 0.05, 2), old('c', 'SAMPLE Fines fan', 0.06, 2), Object.assign(old('b', 'SAMPLE South collector', 0.06, 2), { hp: 75 })] }] };
  const P = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-reliability-v1': data } });
  const row = name => [...P.w.document.querySelectorAll('#list .m')].find(b => b.textContent.includes(name));
  const sheetNow = () => [...P.w.document.querySelectorAll('.ace-sheet')].filter(x => !x.closest('.mo-ghost')).pop() || null;
  const openRow = async name => { if (!P.$('home').hidden || P.$('check').hidden) { P.w.document.querySelectorAll('.ace-sheet').length && P.w.AceUI.close(); } row(name).click(); await waitFor(() => !P.$('check').hidden, 3000, 'check screen'); await sleep(30); };
  const back = async () => { P.w.AceUI.close(); P.$('checkBack').click(); await waitFor(() => !P.$('home').hidden, 3000, 'list'); };
  await openRow('SAMPLE North collector');
  assert.ok(sheetNow(), 'a sheet opens'); assert.equal(sheetNow().querySelector('h2').textContent, 'Motor HP?'); assert.match(sheetNow().textContent, /It sets the limits/); assert.ok(sheetNow().querySelector('[data-skip]'));
  sheetNow().querySelector('#aceHp').value = '75'; sheetNow().querySelector('form').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(20);
  let m = store(P).sites[0].machines.find(x => x.id === 'a');
  assert.equal(m.hp, 75); assert.ok(!sheetNow(), 'sheet closed');
  assert.equal(m.log[0].level, 1, 'graded again: 0.05 in/s was OKAY on the strictest limits, GOOD on the 20 to 400 HP ones');
  assert.equal(m.log[0].data.limits, 'mid'); assert.equal(m.log[0].data.value, 0.05, 'the reading itself is as it was'); assert.equal(m.log[0].t, t0);
  await back(); await openRow('SAMPLE North collector');
  assert.ok(!sheetNow(), 'HP saved: not asked again');
  // Skip: nothing saved, graded as before; asked once a visit
  await back(); await openRow('SAMPLE Fines fan');
  assert.equal(sheetNow() && sheetNow().querySelector('h2').textContent, 'Motor HP?');
  sheetNow().querySelector('[data-skip]').click(); await sleep(20);
  m = store(P).sites[0].machines.find(x => x.id === 'c');
  assert.ok(m.hp == null && m.log[0].level === 2, 'Skip changes nothing');
  await back(); await openRow('SAMPLE Fines fan');
  assert.ok(!sheetNow(), 'asked once a visit');
  // HP saved already, and a machine just added with the form: no question
  await back(); await openRow('SAMPLE South collector'); assert.ok(!sheetNow(), 'HP on file: no question');
  await back(); await addMachine(P, 'SAMPLE Mixing fan', 'dd_fan', 1780); await sleep(30);
  assert.ok(!sheetNow(), 'a machine just added with the form (its HP box was there) is not asked again');
  assert.deepEqual(P.errors, []);
  P.dom.window.close();
});

run({ title: 'vibration.test.js' });
