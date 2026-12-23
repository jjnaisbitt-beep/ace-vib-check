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
const ORIG_PAGE = path.resolve(SITE, '../sources/repo-original/index.html');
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
      w.scrollTo = () => {}; w.scrollBy = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => null;
      if (!w.TextEncoder) w.TextEncoder = require('util').TextEncoder;
      if (!w.TextDecoder) w.TextDecoder = require('util').TextDecoder;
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
          while (node.onaudioprocess && o < x.length) { const c = Float32Array.from(x.subarray(o, o + node.size)); o += node.size; node.onaudioprocess({ inputBuffer: { getChannelData: () => c } }); } }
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
  return { word: t('rWord'), num: t('rNum'), hear: t('rHear'), why: t('rWhy'), ref: t('rRef'), match: t('rMatch'), say: t('rSay'), detail: t('rDetail'), warn: p.$('rMic').hidden ? '' : t('rMic') };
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
  assert.deepEqual(b, a, 'new page result differs from the original');
  assert.equal(b.word, 'FIX SOON');
  const v = parseFloat(b.num); assert.ok(v >= 0.11 && v <= 0.18, 'overall ' + b.num);
  assert.match(b.hear, /at 2x running speed/);
  assert.match(b.ref, /^Source: /);
  assert.match(b.match, /Pattern match/);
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
  N.$('doneBtn').click(); N.w.document.querySelector('#list .m').click(); setMode(N, 'sensor');
  await check(N, sensorSignal());
  N.$('sendBtn').click(); await sleep(20);
  assert.ok(!N.$('sendHelp').hidden);
  assert.match(N.$('sendHelp').innerHTML, /mailto:j\.naisbitt%40aceelectricmotor\.com\?subject=Vibration%20check/);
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
  N.$('sDone').click(); N.$('ovrBtn').click();
  assert.ok(!N.$('ovr').hidden);
  const names = [...N.w.document.querySelectorAll('#oRows .orow b')].map(b => b.textContent.trim());
  assert.equal(names[0], 'Conveyor drive');
  assert.equal(names.length, 5);
  assert.match(N.$('oCount').textContent, /1 CALL ACE/);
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
  assert.deepEqual(items.map(b => b.querySelector('b').textContent), ['Cooling tower fan', 'Old supply pump']);
  assert.ok(items[0].querySelector('.dot.L2') && items[1].querySelector('.dot.L3'), 'old levels kept');
  assert.equal(M.w.AceStore.get().vib.fsG, 58.1);
  assert.equal(M.w.AceStore.settings().who, 'Tech A');
  assert.equal(M.w.AceStore.currentSite().name, 'Demo Plant North');
  assert.ok(M.w.localStorage.getItem('ace-vib-check-v1'), 'old key left alone');
  items[0].click();
  assert.equal(M.$('cName').textContent, 'Cooling tower fan');
  assert.deepEqual([...M.w.document.querySelectorAll('#spots [data-i]')].map(b => b.textContent.trim()), ['Motor', 'Fan bearing']);
});

test('migration: a new check on a migrated machine is logged in AceStore and keeps the old history', async () => {
  const r = await check(M, sensorSignal());
  const m = store(M).sites[0].machines.find(x => x.id === 'm1');
  assert.equal(m.spots[0].hist.length, 2);
  // the old last reading was carried into the log by the migration; the new check comes after it
  assert.equal(m.log.length, 2); assert.ok(m.log[0].data.migrated, 'first entry is the migrated reading');
  const e = m.log[1]; assert.equal(e.tool, 'vib'); assert.equal(e.data.spot, 'main'); assert.ok(!e.data.migrated);
  // fsG 58.1 (channel B) halves the number compared with channel A
  assert.ok(parseFloat(r.num) < 0.08, r.num);
  assert.match(M.$('rTrend').textContent, /2 checks since/);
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
  await waitFor(() => P.w.document.querySelector('.ace-sheet [data-yes]'), 2000, 'mail question');
  assert.match(P.w.document.querySelector('.ace-sheet').textContent, /east@example\.com/);
  P.w.document.querySelector('.ace-sheet [data-yes]').click(); await sleep(10);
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

test('microphone blocked: a clear message, PICK instead of START, and a way to try again', async () => {
  const P = await load(NEW_PAGE, NEW_URL, { deny: 'NotAllowedError' });
  await addMachine(P, 'Blocked mic motor', 'motor', 1750);
  P.$('goBtn').click(); await waitFor(() => !P.$('noMic').hidden, 3000, 'blocked message');
  assert.match(P.$('noMic').textContent, /Microphone access is off/);
  assert.equal(P.$('goBtn').textContent, 'PICK');
  P.$('micRetry').click();
  assert.equal(P.$('goBtn').textContent, 'START'); assert.ok(P.$('noMic').hidden);
});

test('?m= for a machine that is not on this phone says so and shows the list', async () => {
  const P = await load(NEW_PAGE, NEW_URL + '?m=nope', { storage: { 'ace-vib-check-v1': OLD } });
  assert.ok(!P.$('home').hidden);
  assert.match(P.w.document.body.querySelector('.ace-toast, [role="status"]').textContent, /not on this phone/);
});

test('sample plant: spots, levels and history show, and a new check adds to them', async () => {
  const bare = new JSDOM('<!doctype html><body></body>', { url: BASE + 'app/demo/', runScripts: 'dangerously' });
  bare.window.eval(fs.readFileSync(path.join(SITE, 'app/shared/store.js'), 'utf8'));
  bare.window.eval(fs.readFileSync(path.join(SITE, 'app/demo/demo.js'), 'utf8'));
  const site = JSON.parse(JSON.stringify(bare.window.AceDemo.buildSite()));
  const P = await load(NEW_PAGE, NEW_URL, { storage: { 'ace-reliability-v1': { v: 1, sites: [site], current: { site: site.id }, settings: {} } } });
  assert.deepEqual(P.errors, []);
  const rows = [...P.w.document.querySelectorAll('#list .m')].map(b => b.textContent);
  assert.equal(rows.length, 12);
  assert.match(rows[0], /Evaporator fan 4.*CALL ACE/); assert.match(rows[1], /Cooling tower fan.*FIX SOON/); assert.match(rows[2], /Boiler feed pump 2.*WATCH IT/);
  assert.match(rows.find(r => /Conveyor drive 5/.test(r)), /not checked yet/);
  P.$('ovrBtn').click(); assert.match(P.$('oCount').textContent, /1 CALL ACE/); assert.match(P.$('oCount').textContent, /2 not checked/);
  const Q = await load(NEW_PAGE, NEW_URL + '?m=demo-m02', { storage: { 'ace-reliability-v1': { v: 1, sites: [site], current: { site: site.id }, settings: {} } } });
  assert.deepEqual([...Q.w.document.querySelectorAll('#spots [data-i]')].map(b => b.textContent.trim()), ['Motor', 'Fan bearing']);
  assert.ok(Q.w.document.querySelector('#spots [data-i="0"] .dot.L4'), 'motor spot shows FIX SOON');
  setMode(Q, 'sensor');
  const r = await check(Q, sensorSignal());
  assert.match(Q.$('rTrend').textContent, /8 checks since/);
  const m = store(Q).sites[0].machines.find(x => x.id === 'demo-m02');
  assert.equal(m.spots[0].hist.length, 8); assert.equal(m.log.filter(e => e.tool === 'vib').length, 8);
  assert.ok(r.word && m.spots[0].last.val === parseFloat(r.num));
});

test('relative links point at the shared probe folder and references', async () => {
  const hrefs = [...N.w.document.querySelectorAll('a')].map(a => a.getAttribute('href'));
  assert.ok(hrefs.includes('../../probe/')); assert.ok(hrefs.includes('../../REFERENCES.md'));
  assert.ok(fs.existsSync(path.join(SITE, 'app/vibration/index.html')));
});

// ---------- third round: the Ace ask follows the level; one place for sites, name and email; tag on Add ----------
const scaled = (sig, k) => ({ sr: sig.sr, x: sig.x.map(v => v * k) });
test('GOOD or OKAY: Done leads and sharing is a plain "Share this reading"; no Call Ace', async () => {
  await addMachine(N, 'Calm motor', 'motor', 1750); setMode(N, 'sensor');
  const sr = 16000, x = new Float64Array(Math.round(10.5 * sr)); for (let i = 0; i < x.length; i++) x[i] = 0.0002 * Math.sin(2 * Math.PI * 1750 / 60 * i / sr);
  const b = await check(N, { sr, x });
  assert.ok(['GOOD', 'OKAY'].includes(b.word), b.word);
  assert.equal(N.$('doneBtn').className, 'big'); assert.equal(N.$('sendBtn').className, 'plain');
  assert.equal(N.$('sendBtn').textContent, 'Share this reading');
  assert.ok(N.$('doneBtn').compareDocumentPosition(N.$('sendBtn')) & 4, 'Done comes before Share');
  assert.ok(N.$('callBtn').hidden);
});
test('WATCH IT: big Send to Ace, Done plain, no Call Ace', async () => {
  N.$('doneBtn').click(); await addMachine(N, 'Watch motor', 'motor', 1730); setMode(N, 'sensor');
  const b = await check(N, scaled(sensorSignal(), 0.5));
  assert.equal(b.word, 'WATCH IT', b.num);
  assert.equal(N.$('sendBtn').className, 'big'); assert.equal(N.$('sendBtn').textContent, 'Send to Ace');
  assert.equal(N.$('doneBtn').className, 'plain'); assert.ok(N.$('callBtn').hidden);
  assert.ok(N.$('sendBtn').compareDocumentPosition(N.$('doneBtn')) & 4, 'Send comes before Done');
});
test('FIX SOON and CALL ACE: big Send to Ace plus Call Ace (tel:+12094646428)', async () => {
  N.$('doneBtn').click(); await addMachine(N, 'Bad motor', 'motor', 1730); setMode(N, 'sensor');
  let b = await check(N, sensorSignal());
  assert.equal(b.word, 'FIX SOON');
  assert.equal(N.$('sendBtn').className, 'big'); assert.ok(!N.$('callBtn').hidden);
  assert.equal(N.$('callBtn').getAttribute('href'), 'tel:+12094646428'); assert.match(N.$('callBtn').textContent, /Call Ace \(209\) 464-6428/);
  N.$('againBtn').click();
  b = await check(N, scaled(sensorSignal(), 2));
  assert.equal(b.word, 'CALL ACE'); assert.ok(!N.$('callBtn').hidden); assert.equal(N.$('sendBtn').className, 'big');
  assert.match(N.$('sendNote').textContent, /machine's name, your name and its past readings/);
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
  assert.match(src, /\.link\{[^}]*color:var\(--accent-ink\)/); assert.match(src, /\.seg button\{[^}]*color:var\(--accent-ink\)/);
  assert.match(src, /\.danger\{color:var\(--alert-ink\)/); assert.match(src, /\.plain\{[^}]*border:1px solid var\(--control-line\)/);
  assert.doesNotMatch(src, /\.result \.(where|num)\{[^}]*opacity/);
  assert.deepEqual(N.errors, [], 'no console errors through the new tests');
});

test('See data: Low end chip redraws both charts in fine steps, with no errors', async () => {
  await addMachine(N, 'Low end test motor', 'motor', 1776); setMode(N, 'sensor');
  await check(N, sensorSignal());
  const ch = N.$('charts'); ch.open = true; ch.dispatchEvent(new N.w.Event('toggle'));
  const low = N.w.document.querySelector('#zoomChips [data-z="low"]'), full = N.w.document.querySelector('#zoomChips [data-z="full"]');
  assert.ok(low && full, 'range chips are there');
  low.click();
  assert.equal(low.getAttribute('aria-pressed'), 'true');
  assert.match(N.$('cSpecCap').textContent, /Low end, 0 to 500 Hz, in 0\.\d+ Hz steps/);
  assert.match(N.$('cSgCap').textContent, /Low end over time, 0 to 500 Hz, in [0-9.]+ Hz steps/);
  full.click();
  assert.equal(full.getAttribute('aria-pressed'), 'true');
  assert.match(N.$('cSgCap').textContent, /Below 400 Hz the map uses finer steps/);
  assert.deepEqual(N.errors, [], 'no console errors');
});

run({ title: 'vibration.test.js' });
