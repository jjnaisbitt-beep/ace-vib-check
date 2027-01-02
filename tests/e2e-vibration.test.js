/* End to end: a vibration reading travels from the vibration check page and the PM route to the report charts and the data ZIP,
 * all on one phone (one localStorage, one file store shared by every page, as in a browser).
 * Also: old data on every vibration page, failure paths (storage full, missing or broken recordings, phone mic), the live view
 * (no level before the end, a denied mic, a sensor that stops sending), sample mode, and one known signal giving the same
 * overall everywhere. The ZIP is opened with Python (zipfile CRC test, the wave module and a plain chunk reader for the WAV, csv for the CSVs; no packages needed).
 *   NODE_PATH=/tmp/cv/node_modules node tests/e2e-vibration.test.js
 * Every reading is a made-up signal (SAMPLE), no customer data.
 */
'use strict';
const fs = require('fs'), path = require('path'), util = require('util'), os = require('os');
const { execFileSync } = require('child_process');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const idl = require('jsdom/lib/jsdom/living/generated/utils');
const { test, run, assert } = require('./lib/harness');
const { stepFind, startWalk } = require('./lib/route-steps');
const { createFakeIndexedDB } = require('./lib/fake-idb');
const { Session } = require('./lib/page');

const SITE = path.resolve(__dirname, '..');
const BASE = 'https://example.test/ace-vib-check/';
const KEY = 'ace-reliability-v1', DAY = 864e5;
const AceVib = require(path.join(SITE, 'app/route/vib.js'));
const LEVEL_WORDS = /\b(GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE)\b/;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 15000)) { if (await fn()) return; await sleep(10); } throw new Error('timed out waiting for ' + (what || 'condition')); }
const LONG = { timeout: 180000 };

// ---------- one phone: a page.js Session holds the shared localStorage and file store ----------
class Loader extends ResourceLoader {
  fetch(url) {
    if (url.startsWith(BASE)) {
      const f = path.join(SITE, decodeURIComponent(new URL(url).pathname.slice('/ace-vib-check/'.length)));
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return Promise.resolve(fs.readFileSync(f));
    }
    return Promise.resolve(Buffer.from(''));
  }
}
// A browser's file store hands each page its own copy of a Blob (structured clone). The fake store keeps values by reference,
// so give every page that opens its own Blob objects, made in its own window.
function reRealm(dbs, w) {
  for (const rec of dbs.values()) for (const st of rec.stores.values()) for (const [k, v] of st.data) {
    const impl = v && typeof v === 'object' ? idl.implForWrapper(v) : null;
    if (impl && Buffer.isBuffer(impl._buffer)) st.data.set(k, new w.Blob([impl._buffer], { type: impl.type || '' }));
  }
}
const phone = () => new Session();

// The sensor: a fake AudioContext whose stream feeds the signal in chunks, a few ms apart, as from a real Digiducer.
function sensorStubs(w, state, o) {
  w.scrollTo = () => {}; w.scrollBy = () => {}; w.Element.prototype.scrollIntoView = function () {};
  w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
  Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
  Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => {
    state.asked++;
    if (o.deny) { const e = new w.Error('Permission denied (test)'); e.name = 'NotAllowedError'; throw e; }
    return { getAudioTracks: () => [{ label: 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }) }],
      getTracks: () => [{ stop() { state.stopped++; } }] };
  } } });
  class FakeAC {
    constructor() { this.sig = state.next; this.sampleRate = this.sig ? this.sig.sr : 48000; this.destination = {}; state.contexts++; }
    resume() { return Promise.resolve(); } close() { state.closed++; return Promise.resolve(); }
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
    createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
    createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node, 0), 0); }, disconnect() {} }; }
    feed(node, off) {
      const x = this.sig.x, x2 = this.sig.x2, end = this.sig.stopAt != null ? Math.min(this.sig.stopAt, x.length) : x.length;
      if (!node.onaudioprocess || off >= end) return;   // a sensor that stops just sends nothing more
      const c = Float32Array.from(x.subarray(off, off + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(off, off + node.size)) : null;
      node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => (i && c2 ? c2 : c) } });
      setTimeout(() => this.feed(node, off + node.size), o.gap == null ? 1 : o.gap);
    }
  }
  w.AudioContext = FakeAC; w.webkitAudioContext = FakeAC;
  // The pages' long guard timers run 20 times faster here, so a stalled sensor is noticed in about a second.
  if (o.fastGuards) { const st = w.setTimeout.bind(w); w.setTimeout = (f, ms, ...a) => st(f, ms >= 12000 ? ms / 20 : ms, ...a); }
}

// Open a page on the phone. Sensor pages get the fake sensor and a recording canvas; the report keeps the real node-canvas.
async function open(ph, rel, o) {
  o = o || {};
  if (ph.current && !ph.current.closed) ph.current.close();
  const errors = [], state = { next: null, asked: 0, stopped: 0, contexts: 0, closed: 0, draws: [] };
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { const m = (e && e.message) || ''; if (!/^Not implemented|Could not parse CSS|Could not load img/.test(m)) errors.push('jsdom: ' + m.split('\n')[0]); });
  vc.on('error', (...a) => errors.push('console.error: ' + a.map(x => (x && x.message) || String(x)).join(' ')));
  vc.on('warn', () => {}); vc.on('log', () => {});
  const file = path.join(SITE, new URL(BASE + rel).pathname.slice('/ace-vib-check/'.length), 'index.html');
  const dom = new JSDOM(fs.readFileSync(file, 'utf8'), { url: BASE + rel, runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      for (const [k, v] of ph.storage) w.localStorage.setItem(k, v);
      w.indexedDB = createFakeIndexedDB(ph.idb, { onError: e => errors.push('idb: ' + e.message) });
      reRealm(ph.idb, w);
      w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      if (o.sensor) {
        sensorStubs(w, state, o);
        // live canvases: record what they draw, with what the page showed then; other canvases are drawn but not recorded
        w.HTMLCanvasElement.prototype.getContext = function () {
          const cv = this;
          return new Proxy({}, { get(t, k) {
            if (k in t) return t[k];
            if (k === 'measureText') return s => ({ width: String(s).length * 6 });
            if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
            if (k === 'createImageData' || k === 'getImageData') return (W, H) => ({ data: new Uint8ClampedArray(Math.max(1, (W || 1) * (H || 1) * 4)) });
            if (!/acevl/.test(cv.className || '') || !/^(fillText|stroke)$/.test(k)) return () => {};
            return (...a) => {
              const live = w.document.getElementById('live'), sheet = w.document.querySelector('[data-live]'), res = w.document.getElementById('res');
              state.draws.push({ op: String(k), text: k === 'fillText' ? String(a[0]) : '',
                shown: (live && !live.hidden ? live.textContent : '') + (sheet && !sheet.hidden ? sheet.textContent : ''), resHidden: res ? res.hidden : true,
                word: res && w.document.getElementById('rWord') ? w.document.getElementById('rWord').textContent : '' });
            };
          }, set(t, k, v) { t[k] = v; return true; } });
        };
        w.HTMLCanvasElement.prototype.toBlob = function (cb) { setTimeout(() => cb(null), 0); };
      }
      if (o.beforeParse) o.beforeParse(w);
    } });
  await new Promise(res => { if (dom.window.document.readyState === 'complete') res(); else dom.window.addEventListener('load', res); });
  await sleep(40);
  const w = dom.window;
  const p = { dom, w, d: w.document, $: id => w.document.getElementById(id), q: s => w.document.querySelector(s), errors, state, closed: false, rel,
    text: () => { const b = w.document.body.cloneNode(true); b.querySelectorAll('script,style,template,noscript').forEach(e => e.remove()); return b.textContent.replace(/\s+/g, ' ').trim(); },
    close() { if (p.closed) return; p.closed = true; ph.storage.clear(); for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); ph.storage.set(k, w.localStorage.getItem(k)); } try { w.close(); } catch (e) {} },
    clean(label) { assert.deepEqual(errors, [], (label || rel) + ': console errors') } };
  ph.current = p;
  return p;
}
const data = ph => { if (ph.current && !ph.current.closed) { const w = ph.current.w; return JSON.parse(w.localStorage.getItem(KEY)); } return JSON.parse(ph.storage.get(KEY)); };
const click = (p, sel) => { const el = typeof sel === 'string' ? p.q(sel) : sel; if (!el) throw new Error('nothing matches ' + sel); el.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true, cancelable: true })); };
const submit = (p, el) => el.dispatchEvent(new p.w.Event('submit', { bubbles: true, cancelable: true }));
const blobKeys = async ph => { const rec = ph.idb.get('ace-reliability-files'); return rec ? [...rec.stores.get('files').data.keys()] : []; };
const blobBytes = ph => k => { const v = ph.idb.get('ace-reliability-files').stores.get('files').data.get(k); const i = v && idl.implForWrapper(v); return i ? i._buffer : null; };

// ---------- signals (made up) ----------
// A two-channel Digiducer signal: channel A is g / 115.6, channel B is 1.99 x channel A. ips in/s rms at f Hz, plus a little noise.
function sensorSig(o) {
  o = Object.assign({ sr: 48000, seconds: 10.5, ips: 0.30, f: 29.67, noise: 2e-6, seed: 7 }, o || {});
  const n = Math.round(o.seconds * o.sr), ag = o.ips * Math.SQRT2 * 2 * Math.PI * o.f / 386.09, a = new Float64Array(n), b = new Float64Array(n); let s = o.seed;
  for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; const v = (o.ips ? ag * Math.sin(2 * Math.PI * o.f * i / o.sr) : 0) / 115.6 + o.noise * (s / 4294967296 - 0.5); a[i] = v; b[i] = 1.99 * v; }
  return { sr: o.sr, x: a, x2: b, stopAt: o.stopAt };
}
const seedTree = () => ({ v: 1, migratedVib: true, current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech' }, vib: { mode: 'sensor', fsG: 115.6, probe: false },
  sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [
    { id: 'm1', name: 'SAMPLE Supply fan motor', type: 'motor', hp: 15, rpm: 1780, spots: [{ id: 'main', name: 'Motor drive end', last: null, base: null }], log: [] },
    { id: 'm2', name: 'SAMPLE Cooling pump', type: 'cc_pump', hp: 60, rpm: 3550, spots: [{ id: 'main', name: 'Pump end', last: null, base: null }], log: [] }] }] });

// One reading on the vibration check page, START to result.
async function vibReading(p, sig, mode) {
  if (mode) click(p, `#mode [data-m="${mode}"]`);
  p.state.next = sig; p.$('res').hidden = true; click(p, '#goBtn');
  await waitFor(() => !p.$('res').hidden, 30000, 'result screen');
}
// Round 4: the walk shows one step at a time; Record 10 s sits in the walk bar (tests/lib/route-steps.js finds it as a tech would).
const recBtn = p => stepFind(p.w, '.rt-bar [data-act="rec10"]');
async function routeReading(p, sig) {
  if (p.q('[data-act="start"]')) { startWalk(p.w); await sleep(30); }
  p.state.next = sig; click(p, recBtn(p) || '.rt-bar [data-act="rec10"]');
}
const runItem = (ph, mid) => { const s = data(ph).sites[0]; for (const r of s.routes || []) for (const it of r.items || []) if (it.machineId === mid && it.vib) return { run: r, it }; return null; };

// ---------- the ZIP, opened in Python ----------
const PY = `
import sys, json, zipfile, io, wave, csv, math, cmath
z = zipfile.ZipFile(sys.argv[1])
out = {'bad': z.testzip(), 'names': z.namelist(), 'folders': {}}
def rows(name):
    r = list(csv.reader(io.StringIO(z.read(name).decode('utf-8-sig'))))
    return r[0], r[1:]
def riff(raw):   # the file read chunk by chunk, apart from Python's own wave module
    assert raw[:4] == b'RIFF' and raw[8:12] == b'WAVE' and int.from_bytes(raw[4:8], 'little') == len(raw) - 8
    at, got = 12, {}
    while at + 8 <= len(raw):
        n = int.from_bytes(raw[at + 4:at + 8], 'little'); got[raw[at:at + 4].decode('latin1')] = raw[at + 8:at + 8 + n]; at += 8 + n + n % 2
    sr, wide = int.from_bytes(got['fmt '][4:8], 'little'), int.from_bytes(got['fmt '][14:16], 'little') // 8
    d = got['data']; full = 2.0 ** (8 * wide - 1)
    return sr, [int.from_bytes(d[i:i + wide], 'little', signed=True) / full for i in range(0, len(d), wide)]
def fft(a):
    n = len(a)
    if n == 1: return a
    e, o = fft(a[0::2]), fft(a[1::2]); t = [cmath.exp(-2j * math.pi * k / n) * o[k] for k in range(n // 2)]
    return [e[k] + t[k] for k in range(n // 2)] + [e[k] - t[k] for k in range(n // 2)]
def overall(x, sr, fsg):   # in/s rms, 10 to 1000 Hz. Averaged down to about 4 kHz first: plenty for the slow shaking these tests use
    k = max(1, sr // 4000); m = sum(x) / len(x); a = [(sum(x[i:i + k]) / k - m) * fsg * 386.09 for i in range(0, len(x) - k + 1, k)]
    n, r = len(a), sr / k; win = [0.5 - 0.5 * math.cos(2 * math.pi * i / (n - 1)) for i in range(n)]; N = 1
    while N < n: N *= 2
    X = fft([a[i] * win[i] for i in range(n)] + [0.0] * (N - n)); ms = sum(w * w for w in win) / n; s = 0.0
    for j in range(1, N // 2):
        f = j * r / N
        if 10 <= f <= 1000: s += 2 * abs(X[j]) ** 2 / (n * N * ms) / (2 * math.pi * f) ** 2
    return math.sqrt(s)
head, rd = rows('readings.csv')
out['readings'] = [dict(zip(head, r)) for r in rd]
for folder in [r['folder'] for r in out['readings'] if r['folder']]:
    j = json.loads(z.read(folder + 'reading.json'))
    raw = z.read(folder + 'recording.wav')
    with wave.open(io.BytesIO(raw)) as w:
        info = {'channels': w.getnchannels(), 'width': w.getsampwidth(), 'sr': w.getframerate(), 'frames': w.getnframes()}
    sr, x = riff(raw)
    wc, wf = rows(folder + 'waveform.csv') if (folder + 'waveform.csv') in out['names'] else (None, [])
    sc, sp = rows(folder + 'spectrum.csv'); hz = sc.index('freq_hz')
    ov_sp = None
    if 'velocity_in_s_rms' in sc:
        v = sc.index('velocity_in_s_rms'); ov_sp = math.sqrt(sum(float(r[v]) ** 2 for r in sp if r[v] and 10 <= float(r[hz]) <= 1000) / 1.5)
    err = None
    if wc and 'accel_g' in wc and j.get('fsG'):
        g = wc.index('accel_g'); err = max(abs(float(r[g]) - v * j['fsG']) for r, v in zip(wf, x))
    top = max((r for r in sp if r[1]), key=lambda r: float(r[1]))
    out['folders'][folder] = {'json': j, 'wave': info, 'riff_sr': sr, 'riff_n': len(x), 'wf_cols': wc, 'wf_rows': len(wf), 'sp_cols': sc, 'sp_top_hz': float(top[hz]),
        'ov_wav': overall(x, sr, j['fsG']) if j.get('fsG') else None, 'ov_sp': ov_sp, 'wf_err': err}
print(json.dumps(out))
`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-e2e-'));
const PYDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-e2e-py-'));
fs.writeFileSync(path.join(PYDIR, 'readzip.py'), PY);
function pyZip(buf, name) {
  const f = path.join(TMP, name || 'data.zip'); fs.writeFileSync(f, buf);
  return JSON.parse(execFileSync('python3', ['-I', path.join(PYDIR, 'readzip.py'), f], { cwd: PYDIR, maxBuffer: 64 << 20 }).toString());
}
// Settings: Download the data, Save, and hand back the ZIP bytes.
async function exportZip(ph, which, opts) {
  const p = await open(ph, 'app/settings/', { beforeParse: w => {
    w.__saved = []; w.URL.createObjectURL = b => { w.__saved.push({ blob: b }); return 'blob:fake'; };
    w.HTMLAnchorElement.prototype.click = function () { if (this.download && w.__saved.length) w.__saved[w.__saved.length - 1].name = this.download; };
  } });
  if (opts && opts.waveform) { const b = p.q('#dataWave'); b.checked = true; b.dispatchEvent(new p.w.Event('change')); }
  click(p, '#dataBtn'); await sleep(50);
  if (which && p.q(which)) { click(p, which); await sleep(50); }
  await waitFor(() => p.q('#dSave') || /Could not build/.test(p.text()), 60000, 'data file ready');
  const say = p.q('#dSay') ? p.q('#dSay').textContent : '';
  if (!p.q('#dSave')) return { p, say, zip: null };
  click(p, '#dSave'); await sleep(20);
  const sv = p.w.__saved.pop(), buf = Buffer.from(idl.implForWrapper(sv.blob)._buffer);
  return { p, say, zip: buf, name: sv.name, hint: p.$('dataHint').textContent };
}
// Wait until the report has drawn its charts (a re-render, e.g. on a site switch, starts the drawing again).
async function report(ph, q) {
  const p = await open(ph, 'app/report/' + q);
  for (let i = 0; i < 50; i++) { await p.w.AceReportPage.charts(); await sleep(20); if (!p.d.querySelector('#report .rp-vc-wait') && p.$('chartStatus').hidden) break; }
  return p;
}
const figsOf = (p, root) => [...(root || p.d).querySelectorAll('figure.rp-vc')];
const cap = f => f.querySelector('figcaption').textContent.replace(/\s+/g, ' ').trim();

// =====================================================================================================================
// 1. The real chain: vibration check -> route -> report -> data ZIP, one phone
// =====================================================================================================================
const P1 = phone(); P1.storage.set(KEY, JSON.stringify(seedTree()));
const got = {};
test('vibration check: a stereo sensor reading (B = 1.99 x A) is graded, saved, and its recording kept', async () => {
  const p = await open(P1, 'app/vibration/?m=m1', { sensor: true });
  assert.ok(!p.$('check').hidden, 'opens on the machine');
  await vibReading(p, sensorSig(), 'sensor');
  got.pageNum = p.$('rNum').textContent; got.pageWord = p.$('rWord').textContent;
  assert.equal(got.pageNum, '0.300 in/s'); assert.equal(got.pageWord, 'CALL ACE', '15 HP: small-machine limits');
  let keys = []; await waitFor(async () => (keys = (await blobKeys(P1)).filter(k => k.startsWith('vibrec:m1:main:') && !k.endsWith(':all'))).length === 1, 5000, 'recording saved');
  await waitFor(() => { const m = data(P1).sites[0].machines[0]; return m.spots[0].hist.slice(-1)[0].wav === keys[0]; }, 5000, 'history point refers to it');
  await waitFor(async () => (await blobKeys(P1)).includes(keys[0] + ':all') && data(P1).sites[0].machines[0].spots[0].hist.slice(-1)[0].raw === keys[0] + ':all', 5000, 'every channel kept beside it (Build 3.1.1)');
  const m = data(P1).sites[0].machines[0], h = m.spots[0].hist.slice(-1)[0], e = m.log.filter(x => x.tool === 'vib').pop();
  assert.equal(e.data.wav, keys[0]); assert.equal(e.data.scale, 'B', 'channel found automatically'); assert.equal(e.data.fsG, 58.1); assert.equal(e.data.sr, 48000);
  got.hist = h.val; got.key = keys[0];
  const ab = new Uint8Array(blobBytes(P1)(keys[0])).buffer, meta = AceVib.readMeta(ab), wav = AceVib.parseWav(ab);
  assert.equal(meta.overall, h.val); assert.equal(meta.kind, 'vib-check'); assert.equal(wav.x.length, 480000);
  assert.ok(p.$('rRec').hidden, 'no not-saved line');
  p.clean(); p.close();
}, LONG);

test('PM route: the same signal, recorded on the walk, is kept with its recording', async () => {
  const p = await open(P1, 'app/route/?m=m1', { sensor: true });
  // ?m= with no open route asks first
  click(p, '[data-start-here]'); await sleep(30);
  await routeReading(p, sensorSig({ seed: 11 }));
  await waitFor(() => runItem(P1, 'm1'), 30000, 'route reading');
  const { run, it } = runItem(P1, 'm1');
  assert.equal(it.vib.overall, 0.3); assert.equal(it.vib.scale, 'B'); assert.ok(new RegExp('^vib:' + run.id + ':m1:main:\\d+$').test(it.vib.wav), 'route key vib:<run>:<machine>:<spot>:<t>: ' + it.vib.wav); assert.ok(!it.vib.recWarn);
  assert.ok((await blobKeys(P1)).includes(it.vib.wav));
  assert.match(p.text(), /0\.300/, 'walk shows the number');
  got.route = it.vib.overall; got.runId = run.id; got.routeKey = it.vib.wav;
  assert.deepEqual(p.errors.filter(x => !/Not implemented/.test(x)), []); p.close();
}, LONG);

test('report: waveform, spectrum and time-frequency charts for both readings, with the same overall in the caption', async () => {
  const p = await report(P1, '?m=m1');
  // The card shows one small spectrum per spot (its newest reading, here the route's at the same spot); the appendix (Data for every
  // reading) has the full row of three for each reading.
  const small = figsOf(p).filter(f => f.dataset.kind === 'spec'), figs = p.$('dataSec') ? figsOf(p, p.$('dataSec')) : [];
  assert.equal(small.length, 1, 'card: one small spectrum per spot: ' + small.map(cap).join(' | '));
  small.forEach(f => { assert.equal(f.querySelectorAll('img').length, 1); assert.match(cap(f), /0\.300 in\/s rms/); });
  assert.equal(figs.length, 2, 'appendix: spot reading and route reading: ' + figs.map(cap).join(' | '));
  figs.forEach(f => {
    const imgs = f.querySelectorAll('img');
    assert.equal(imgs.length, 3); assert.ok([...imgs].every(i => /^data:image\/png;base64,.{200,}/.test(i.getAttribute('src'))), 'real PNG charts');
    assert.match(cap(f), /0\.300 in\/s rms overall/); assert.match(cap(f), /48 kHz/); assert.ok(!/not confirmed/.test(cap(f)), cap(f));
    assert.equal(f.dataset.mode, 'sensor');
  });
  assert.ok(figs.some(f => /PM route/.test(cap(f))) && figs.some(f => /Motor drive end/.test(cap(f))));
  p.clean('machine report');
  const q = await report(P1, '?site=s1');
  const det = q.$('detailSec'); assert.ok(det && figsOf(q, det).length === 1, 'site report: one small spectrum for the one spot in the attention section');
  assert.ok(!/Loading the recording/.test(q.text()), 'placeholders left: ' + q.d.querySelectorAll('.rp-vc-wait').length + ' ' + q.$('chartStatus').textContent + ' ' + figsOf(q).map(cap).join(' | '));
  q.clean('site report');
  const r = await report(P1, `?site=s1&run=${got.runId}`);
  assert.ok(figsOf(r).length === 2 && /0\.300 in\/s rms/.test(cap(figsOf(r)[0])) && /0\.300 in\/s rms overall/.test(cap(figsOf(r, r.$('dataSec'))[0])), 'route run report charts: small spectrum in the card, full row in the appendix');
  r.clean('run report'); r.close();
}, LONG);

let Z1;
test('Settings, Download the data: the ZIP holds both readings and recordings; Python opens every file and the numbers agree', async () => {
  const { p, say, zip, name } = await exportZip(P1, null, { waveform: true });
  assert.match(say, /2 readings, 2 recordings/); assert.match(name, /^Ace_vibration_data_SAMPLE_Plant/);
  const z = Z1 = pyZip(zip, 'chain.zip');
  assert.equal(z.bad, null, 'zipfile CRC test');
  assert.equal(z.readings.length, 2);
  const folders = Object.entries(z.folders); assert.equal(folders.length, 2);
  for (const [dir, f] of folders) {
    ['recording.wav', 'waveform.csv', 'spectrum.csv', 'reading.json'].forEach(n => assert.ok(z.names.includes(dir + n), dir + n));
    assert.deepEqual(f.wave, { channels: 1, width: 3, sr: 48000, frames: 480000 }, 'wave module reads 24-bit mono');
    assert.equal(f.riff_sr, 48000); assert.equal(f.riff_n, 480000);
    assert.equal(f.json.overall_in_s_rms, 0.3, 'reading.json overall matches the page');
    assert.equal(f.json.fsG, 58.1); assert.equal(f.json.sensor_scale, 'B');
    assert.ok(Math.abs(f.ov_wav - 0.3) < 0.006, 'overall worked out from the WAV in Python: ' + f.ov_wav);
    assert.ok(Math.abs(f.ov_sp - 0.3) < 0.009, 'overall from spectrum.csv: ' + f.ov_sp);
    assert.ok(Math.abs(f.sp_top_hz - 29.67) < 0.3, 'spectrum peak at 1x: ' + f.sp_top_hz);
    assert.deepEqual(f.wf_cols, ['time_s', 'accel_g']); assert.equal(f.wf_rows, 480000); assert.ok(f.wf_err < 1e-5, 'waveform.csv is the WAV x fsG');
  }
  const r = z.readings.find(x => x.spot === 'Motor drive end' && x.source !== 'PM route'), rt = z.readings.find(x => x.source === 'PM route');
  assert.ok(r && rt); assert.equal(r.overall_10_1000hz_in_s_rms, '0.3'); assert.equal(r.level, 'CALL ACE'); assert.equal(rt.level, 'CALL ACE');
  p.clean('settings'); p.close();
}, LONG);

test('one signal, one overall: page, history, route, report caption and export agree', () => {
  assert.equal(got.pageNum, got.hist.toFixed(3) + ' in/s');
  assert.equal(got.route, got.hist);
  const exp = Object.values(Z1.folders).map(f => f.json.overall_in_s_rms);
  assert.ok(exp.every(v => v === got.hist), 'export: ' + exp);
  assert.ok(Math.abs(got.hist - 0.30) <= 0.003, 'the known 0.30 in/s rms at 29.67 Hz reads ' + got.hist);
});

// =====================================================================================================================
// 2. Old data: no wav fields, first vibration check (v1) records, old route runs, old backups
// =====================================================================================================================
function oldTree() {
  const T = Date.now() - 5 * DAY;
  return { v: 1, current: { site: 'old' }, settings: { mail: 'x@example.com', who: 'Sam' },
    sites: [{ id: 'old', name: 'SAMPLE Old Plant', machines: [
      { id: 'o1', name: 'Old fan', type: 'dd_fan', hp: 10, rpm: 1780, spots: [{ id: 'main', name: 'Motor', last: { t: T, level: 3, mode: 'sensor', val: 0.09 }, hist: [{ t: T - 30 * DAY, level: 2, mode: 'sensor', val: 0.05 }, { t: T, level: 3, mode: 'sensor', val: 0.09 }] }],
        log: [{ t: T, tool: 'vib', level: 3, text: 'Strong 1x.', data: { spot: 'main', value: 0.09, unit: 'in/s', mode: 'sensor' } }, { t: T - 30 * DAY, tool: 'vib', level: 2, text: 'Last vibration check.', data: { migrated: true } }] },
      { id: 'o2', name: 'Old pump', type: 'cc_pump', last: { t: T, level: 'WATCH', val: 0.09, mode: 'sensor' }, log: [] },
      { id: 'o3', name: 'Mic only', type: 'gear', spots: [{ id: 'main', name: 'Gearbox', last: { t: T, level: 2, mode: 'mic' } }], log: [{ t: T, tool: 'vib', level: 2, text: 'Normal.', data: { spot: 'main', value: -1, unit: 'dB', mode: 'mic' } }] }],
      routes: [{ id: 'r-old', name: 'Old route', started: T - DAY, finished: T - DAY + 3600e3, items: [
        { machineId: 'o1', status: 'WATCH', notes: 'Warm.', t: T - DAY, readings: { Vibration: '0.120' }, vib: { overall: 0.12, peakHz: 29.7, file: 'a.wav', live: true } },
        { machineId: 'o2', status: 'OK', t: T - DAY, readings: { Vibration: '0.02' } }] }] }] };
}
test('old saved data loads on every vibration page, report and settings without errors, and exports readings without recordings', async () => {
  const ph = phone(); ph.storage.set(KEY, JSON.stringify(oldTree()));
  ph.storage.set('ace-vib-check-v1', JSON.stringify({ machines: [{ id: 'v1', name: 'First tool pump', type: 'cc_pump', rpm: 3550, last: { t: Date.now() - DAY, level: 'WATCH', val: 0.09, mode: 'sensor' } }], mail: 'tech@example.com', who: 'Sam', mode: 'mic', fsG: 58.1 }));
  for (const rel of ['app/vibration/', 'app/vibration/?m=o1', 'app/vibration/?m=o2', 'app/route/', 'app/route/?run=r-old', 'app/report/', 'app/report/?m=o1', 'app/report/?site=old&run=r-old', 'app/settings/']) {
    const p = await open(ph, rel, { sensor: /vibration|route/.test(rel) });
    if (p.w.AceReportPage) await p.w.AceReportPage.charts();
    { const m = p.text().match(/.{0,60}\b(undefined|NaN)\b.{0,60}/); assert.ok(!m, rel + ' shows undefined or NaN: ' + (m && m[0])); }
    if (/report/.test(rel)) assert.equal(figsOf(p).length, 0, rel + ': no charts, no recordings');
    p.clean(rel);
  }
  // the first-tool machine came in, and an old machine's reading can be taken again, now with a recording
  const p = await open(ph, 'app/vibration/?m=o1', { sensor: true });
  await vibReading(p, sensorSig({ ips: 0.08 }), 'sensor');
  await waitFor(async () => (await blobKeys(ph)).some(k => k.startsWith('vibrec:o1:main:')), 5000, 'new recording on an old machine');
  await waitFor(() => data(ph).sites.find(s => s.id === 'old').machines.find(x => x.id === 'o1').spots[0].hist.slice(-1)[0].wav, 5000, 'history points at it');
  const m = data(ph).sites.find(s => s.id === 'old').machines.find(x => x.id === 'o1');
  assert.equal(m.spots[0].hist.length, 3, 'old history kept, new point added'); assert.ok(!m.spots[0].hist[0].wav && m.spots[0].hist[2].wav);
  p.clean(); p.close();
  const { say, zip, p: sp } = await exportZip(ph, '#dAll');
  const z = pyZip(zip, 'old.zip');
  assert.equal(z.bad, null); assert.match(say, /1 recording/);
  assert.ok(z.readings.length >= 5, 'every old reading listed: ' + z.readings.length);
  assert.ok(z.readings.some(r => r.machine === 'Old fan' && r.spot === 'Route' && r.overall_10_1000hz_in_s_rms === '0.12' && r.folder === ''), 'old route reading, no folder');
  assert.equal(Object.keys(z.folders).length, 1, 'only the new reading has a folder');
  sp.clean('settings export of old data'); sp.close();
}, LONG);

async function restoreFile(p, text, how) {
  const inp = p.$('importFile'), file = new p.w.File([text], 'b.json', { type: 'application/json' });
  Object.defineProperty(inp, 'files', { configurable: true, get: () => [file] }); inp.dispatchEvent(new p.w.Event('change')); await sleep(150);
  if (!p.$('rReplace')) how = 'merge';
  click(p, how === 'replace' ? '#rReplace' : '#rMerge'); await sleep(150);
  if (how === 'replace') { click(p, '.ace-scrim:not(.mo-ghost) .ace-sheet [data-yes]'); await sleep(150); }
}
test('restoring an old backup works, next to new readings with recordings, and every page still opens', async () => {
  const ph = phone(); ph.storage.set(KEY, P1.storage.get(KEY));
  for (const [k, v] of P1.idb) ph.idb.set(k, { version: v.version, stores: new Map([...v.stores].map(([n, st]) => [n, Object.assign({}, st, { data: new Map(st.data) })])) });
  const p = await open(ph, 'app/settings/');
  await restoreFile(p, JSON.stringify({ schema: 'ace-reliability/1', exported: new Date(Date.now() - 40 * DAY).toISOString(), data: oldTree() }), 'merge');
  assert.ok(p.w.AceStore.site('old') && p.w.AceStore.machine('o1'), 'old plant added');
  assert.ok(p.w.AceStore.machine('m1').spots[0].hist.some(h => h.wav), 'new readings keep their recordings');
  p.clean('restore old backup');
  const { say, zip, p: sp } = await exportZip(ph, '#dAll'); const z = pyZip(zip, 'merged.zip');
  assert.equal(z.bad, null); assert.match(say, /2 recordings/); assert.equal(Object.keys(z.folders).length, 2); sp.clean(); sp.close();
  for (const rel of ['app/report/?site=old', 'app/report/?site=s1', 'app/vibration/', 'app/route/']) { const q = await open(ph, rel, { sensor: !/report/.test(rel) }); if (q.w.AceReportPage) await q.w.AceReportPage.charts(); q.clean(rel); }
  // replace: the backup comes back whole; recordings it no longer points at are left alone, nothing breaks
  const r = await open(ph, 'app/settings/');
  await restoreFile(r, JSON.stringify(oldTree()), 'replace'); r.clean('replace');
  const rr = await report(ph, '?m=o1'); assert.equal(figsOf(rr).length, 0); rr.clean(); rr.close();
}, LONG);

// =====================================================================================================================
// 3. Failure paths
// =====================================================================================================================
test('storage full: the file store throws on put, the reading is kept and the page says the recording was not saved', async () => {
  const ph = phone(); ph.storage.set(KEY, JSON.stringify(seedTree()));
  const p = await open(ph, 'app/vibration/?m=m1', { sensor: true });
  p.w.AceStore.blobs.put = () => Promise.reject(Object.assign(new p.w.Error('The quota has been exceeded.'), { name: 'QuotaExceededError' }));
  await vibReading(p, sensorSig(), 'sensor');
  await waitFor(() => !p.$('rRec').hidden, 3000, 'not-saved line');
  assert.match(p.$('rRec').textContent, /recording wasn't saved/);
  const m = data(ph).sites[0].machines[0], h = m.spots[0].hist.slice(-1)[0], e = m.log.filter(x => x.tool === 'vib').pop();
  assert.equal(h.val, 0.3); assert.ok(!h.wav && !e.data.wav, 'no recording referenced'); assert.equal(p.$('rWord').textContent, 'CALL ACE');
  assert.deepEqual(await blobKeys(ph), []);
  p.close();
  // route: same
  const r = await open(ph, 'app/route/?m=m1', { sensor: true, beforeParse: w => { let real; Object.defineProperty(w, 'AceStore', { configurable: true, get: () => real, set: v => { real = v; v.blobs.put = () => Promise.reject(new w.Error('QuotaExceededError')); } }); } });
  click(r, '[data-start-here]'); await sleep(30); await routeReading(r, sensorSig());
  await waitFor(() => runItem(ph, 'm1'), 30000, 'route reading');
  const { it } = runItem(ph, 'm1'); assert.ok(it.vib.overall === 0.3 && !it.vib.wav && /wasn't saved/.test(it.vib.recWarn));
  await waitFor(() => /recording wasn't saved/.test(r.text()), 3000, 'route says so');
  r.close();
  // the report and the export are fine with readings that have no recording
  const q = await report(ph, '?m=m1'); assert.equal(figsOf(q).length, 0); q.clean(); q.close();
  const { zip, say, p: sp } = await exportZip(ph); const z = pyZip(zip, 'full.zip');
  assert.equal(z.bad, null); assert.match(say, /2 readings, no recordings/); assert.equal(Object.keys(z.folders).length, 0); sp.clean(); sp.close();
}, LONG);

test('a corrupt recording and a missing one: report and export leave them out cleanly', async () => {
  const ph = phone(); ph.storage.set(KEY, P1.storage.get(KEY));
  for (const [k, v] of P1.idb) ph.idb.set(k, { version: v.version, stores: new Map([...v.stores].map(([n, st]) => [n, Object.assign({}, st, { data: new Map(st.data) })])) });
  const files = ph.idb.get('ace-reliability-files').stores.get('files').data;
  files.set(got.key, Buffer.from('RIFF....WAVEjunk'));          // broken (and not even a Blob)
  files.delete(got.routeKey);                                    // gone
  const q = await report(ph, '?m=m1');
  assert.equal(figsOf(q).filter(f => !f.dataset.none).length, 0); assert.ok(figsOf(q).filter(f => f.dataset.none).every(f => /No chart: the recording for this reading (was not found|could not be read)/.test(f.textContent)), 'Build 3.1.3: a missing or broken recording says so'); assert.ok(!/Loading the recording/.test(q.text())); q.clean('report with broken recordings'); q.close();
  const { zip, say, p } = await exportZip(ph); const z = pyZip(zip, 'broken.zip');
  assert.equal(z.bad, null); assert.match(say, /2 readings, no recordings/); assert.match(say, /2 recordings were not found/);
  assert.equal(z.readings.length, 2); assert.ok(z.readings.every(r => r.folder === '')); p.clean(); p.close();
}, LONG);

test('phone mic reading (fsG null) goes through the report and the export as sound, not vibration', async () => {
  const ph = phone(); ph.storage.set(KEY, JSON.stringify(seedTree()));
  const p = await open(ph, 'app/vibration/?m=m2', { sensor: true });
  const sr = 48000, n = Math.round(10.5 * sr), x = new Float64Array(n); let s = 3;
  for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; x[i] = 0.02 * (s / 4294967296 - 0.5) + 0.05 * Math.sin(2 * Math.PI * 120 * i / sr); }
  await vibReading(p, { sr, x }, 'mic');
  assert.equal(p.$('rNum').textContent, 'Phone mic');
  await waitFor(() => (data(ph).sites[0].machines[1].spots[0].hist || []).slice(-1)[0].wav, 5000, 'mic recording saved and referenced');
  p.clean(); p.close();
  const q = await report(ph, '?m=m2'); const f = figsOf(q);
  assert.equal(f.length, 1, 'mic charts in the report: recsFor ' + JSON.stringify(q.w.AceReportPage.recsFor(q.w.AceStore.machine('m2'), q.w.AceStore.site('s1'))) + ' log ' + JSON.stringify(data(ph).sites[0].machines[1].log) + ' :: ' + q.text().slice(0, 1500)); assert.equal(f[0].dataset.mode, 'mic'); assert.match(cap(f[0]), /Phone mic \(sound, not vibration\)/); assert.ok(!/in\/s/.test(cap(f[0])));
  q.clean(); q.close();
  const { zip, p: sp } = await exportZip(ph, null, { waveform: true }); const z = pyZip(zip, 'mic.zip'), [dir, fo] = Object.entries(z.folders)[0];
  assert.equal(z.bad, null); assert.equal(fo.json.mode, 'mic'); assert.equal(fo.json.fsG, null); assert.equal(fo.json.overall_in_s_rms, null);
  assert.deepEqual(fo.wf_cols, ['time_s', 'sample']); assert.deepEqual(fo.sp_cols, ['freq_hz', 'level_db', 'note']); assert.equal(fo.ov_wav, null);
  assert.ok(!z.names.includes(dir + 'spectrum_full.csv'));
  sp.clean(); sp.close();
}, LONG);

// =====================================================================================================================
// 4. Live view
// =====================================================================================================================
test('live view: draws while recording, never a level word or colour grade before the result', async () => {
  const ph = phone(); ph.storage.set(KEY, JSON.stringify(seedTree()));
  const p = await open(ph, 'app/vibration/?m=m1', { sensor: true, gap: 4 });
  click(p, '#mode [data-m="sensor"]'); p.state.next = sensorSig(); p.$('res').hidden = true; click(p, '#goBtn');
  await waitFor(() => !p.$('live').hidden && /s left/.test(p.$('live').textContent), 5000, 'live panel');
  assert.ok(!/\bL[1-5]\b/.test(p.$('live').innerHTML) && !p.$('live').querySelector('.result, .dot'), 'no colour grade classes in the live panel');
  await waitFor(() => !p.$('res').hidden, 30000, 'result');
  const live = p.state.draws;
  assert.ok(live.filter(d => d.op === 'stroke').length >= 4, 'drawn several times');
  assert.ok(live.every(d => d.resHidden && !LEVEL_WORDS.test(d.text) && !LEVEL_WORDS.test(d.shown)), 'nothing graded while it records');
  assert.ok(p.$('live').hidden && !p.$('live').children.length);
  p.clean(); p.close();
}, LONG);

test('live view: microphone denied stops cleanly, nothing saved, START stays START with the reason', async () => {
  const ph = phone(); ph.storage.set(KEY, JSON.stringify(seedTree()));
  const p = await open(ph, 'app/vibration/?m=m1', { sensor: true, deny: true });
  click(p, '#goBtn'); await sleep(100);
  assert.ok(p.$('live').hidden && !p.$('live').children.length, 'live view gone'); assert.ok(!p.$('how').hidden);
  assert.equal(p.$('goBtn').textContent, 'START'); assert.ok(!p.$('goBtn').disabled); assert.equal(p.$('noMic').dataset.kind, 'mic-blocked');
  assert.ok(p.$('res').hidden); assert.ok(!data(ph).sites[0].machines[0].spots[0].hist, 'no history'); assert.deepEqual(await blobKeys(ph), []);
  p.clean(); p.close();
  const r = await open(ph, 'app/route/?m=m1', { sensor: true, deny: true });
  click(r, '[data-start-here]'); await sleep(30); await routeReading(r, sensorSig()); await sleep(100);
  const lv = r.q('[data-live]'); assert.ok(!lv || lv.hidden, 'route live view gone'); assert.match(r.text(), /Microphone access is off/);
  assert.ok(recBtn(r) && !recBtn(r).disabled, 'Record 10 s is ready again');
  r.close();
}, LONG);

test('live view: the sensor stops sending mid-way, the route stops at once (no sound for a second) and says so', async () => {
  const ph = phone(); ph.storage.set(KEY, JSON.stringify(seedTree()));
  const r = await open(ph, 'app/route/?m=m1', { sensor: true });   // real guard timers: the silence check alone must catch it
  click(r, '[data-start-here]'); await sleep(30); await routeReading(r, sensorSig({ stopAt: 48000 * 4 }));
  await waitFor(() => /No signal: plug the sensor back in and record again/.test(r.text()), 5000, 'stalled message');
  const lv = r.q('[data-live]'); assert.ok(!lv || lv.hidden, 'live view gone'); assert.ok(recBtn(r) && !recBtn(r).disabled, 'can record again');
  assert.ok(!runItem(ph, 'm1'), 'no reading saved'); assert.ok(r.state.stopped >= 1 && r.state.closed >= 1, 'mic track stopped and audio closed');
  r.close();
}, LONG);

test('live view: the sensor stops sending mid-way on the vibration check page, it ends and says so (no hang)', async () => {
  const ph = phone(); ph.storage.set(KEY, JSON.stringify(seedTree()));
  const p = await open(ph, 'app/vibration/?m=m1', { sensor: true, fastGuards: true });
  click(p, '#mode [data-m="sensor"]'); p.state.next = sensorSig({ stopAt: 48000 * 4 }); click(p, '#goBtn');
  await waitFor(() => !p.$('live').hidden, 3000, 'recording started');
  await waitFor(() => p.$('live').hidden && !p.$('goBtn').disabled, 6000, 'page gives up on a stalled sensor');
  assert.equal(p.$('noMic').dataset.kind, 'sensor-unplugged'); assert.equal(p.$('goBtn').textContent, 'START');
  assert.ok(p.state.stopped >= 1 && p.state.closed >= 1, 'mic track stopped and audio closed');
  assert.ok(p.$('res').hidden && !data(ph).sites[0].machines[0].spots[0].hist, 'nothing saved');
  p.clean(); p.close();
}, LONG);

test('sample mode never writes history, logs or recordings, on a phone that already has data', async () => {
  const ph = phone(); ph.storage.set(KEY, P1.storage.get(KEY));
  const before = P1.storage.get(KEY), keysBefore = (await blobKeys(P1)).length;
  for (const [k, v] of P1.idb) ph.idb.set(k, { version: v.version, stores: new Map([...v.stores].map(([n, st]) => [n, Object.assign({}, st, { data: new Map(st.data) })])) });
  const p = await open(ph, 'app/vibration/?m=m1&sample=1', { sensor: true });
  p.w.__aceSampleSpeed = 50; click(p, '#sampleBtn');
  await waitFor(() => !p.$('res').hidden, 30000, 'sample result');
  assert.match(p.$('rFrom').textContent, /Nothing was saved/);
  await sleep(200);
  const a = JSON.parse(before), b = data(ph); assert.deepEqual(b.sites[0].machines, a.sites[0].machines, 'machines unchanged'); assert.deepEqual(b.sites[0].routes, a.sites[0].routes);
  assert.equal((await blobKeys(ph)).length, keysBefore, 'no recording added');
  p.clean(); p.close();
}, LONG);

// =====================================================================================================================
// 4b. The printed grade always matches the reading: graded on the machine's own size limits when saved, and printed as saved
// =====================================================================================================================
test('grades follow the reading and the machine size, and the report prints exactly those grades', async () => {
  const ph = phone(), WORDS = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const mk = (id, hp) => ({ id, name: 'SAMPLE ' + hp + ' HP motor', type: 'motor', hp, rpm: 1780, spots: [{ id: 'main', name: 'Drive end', last: null, base: null }], log: [] });
  const tree = seedTree(); tree.sites[0].machines = [mk('a15', 15), mk('b100', 100), mk('c600', 600)]; ph.storage.set(KEY, JSON.stringify(tree));
  const plan = [['a15', 0.20, 5], ['b100', 0.15, 4], ['c600', 0.20, 3]];   // small: CALL ACE past 0.18; 20-400 HP: FIX SOON 0.14-0.177; over 400 HP: WATCH IT 0.177-0.223
  for (const [id, ips] of plan) { const p = await open(ph, 'app/vibration/?m=' + id, { sensor: true }); await vibReading(p, sensorSig({ ips, seed: 3 }), 'sensor'); p.clean(id); p.close(); }
  const ms = data(ph).sites[0].machines;
  for (const [id, , want] of plan) {
    const m = ms.find(x => x.id === id), l = m.spots[0].last, e = m.log.filter(x => x.tool === 'vib').pop();
    const graded = AceVib.level5(l.val, e.data.twoX, AceVib.limitsFor(m));
    assert.equal(l.level, graded, id + ': saved grade = grade of the saved reading on this size of machine');
    assert.equal(e.level, graded, id + ': log grade = the same'); assert.equal(graded, want, id + ': expected ' + WORDS[want] + ' at ' + l.val);
  }
  const r = await report(ph, '?site=s1');
  for (const [id] of plan) {
    const m = ms.find(x => x.id === id), card = [...r.d.querySelectorAll('.rp-m')].find(c => c.querySelector('h3').textContent.trim() === m.name);
    const row = card && card.querySelector('.rp-table tbody tr'), printed = row && row.querySelector('.rb').textContent.trim(), val = row && parseFloat(row.cells[2].textContent);
    assert.ok(card && row, id + ': printed in the report');
    assert.equal(val, +m.spots[0].last.val.toFixed(3), id + ': printed reading');
    assert.equal(printed, WORDS[AceVib.level5(val, null, AceVib.limitsFor(m))], id + ': printed grade matches the printed reading (' + printed + ' at ' + val + ')');
    assert.equal(card.querySelector('.hd .rb').textContent.trim(), printed, id + ': the card badge agrees');
  }
  r.clean('report'); r.close();

  // The PM route walked spot by spot (it.points, the shape the route keeps): each spot's reading carries the grade stored with it
  // (vib.level5), worked out from its recording on this size of machine. The report prints exactly that grade on every spot row,
  // in the site report and in the run report; a reading saved without a grade (phone mic) is never printed with one.
  const rt = data(ph), T = Date.now() - 2 * DAY, items = [], stored = {};
  const routeSig = [['a15', [['de', 'Drive end', 0.05], ['nde', 'Non-drive end', 0.12]]], ['b100', [['de', 'Drive end', 0.15], ['nde', 'Non-drive end', 0.06]]], ['c600', [['de', 'Drive end', 0.25], ['nde', 'Non-drive end', 0.02]]]];
  for (const [id, spots] of routeSig) {
    const m = rt.sites[0].machines.find(x => x.id === id), pts = spots.map(([sid, name, ips], j) => {
      const sig = sensorSig({ ips, seed: 11 + j }), r = AceVib.analyzeAuto(sig.x2, sig.sr, { rpm: m.rpm, fsG: 58.1 });
      const vib = Object.assign({ t: T + j * 60e3, sr: sig.sr, fsG: 58.1, scale: 'B', rpmSource: 'record' }, r, { level5: AceVib.level5(r.overall, r.twoXoverOneX, AceVib.limitsFor(m)) });
      stored[id + ':' + sid] = vib; return { spotId: sid, spot: name, vib, meter: { val: +(ips * 1.05).toFixed(2), unit: 'in/s', tool: 'SAMPLE meter' } };
    });
    pts.push({ spotId: 'mic', spot: 'Phone check', vib: { t: T + 200e3, overall: 0.4, mode: 'sensor', ungraded: 'mic', level5: 0, scale: 'none', input: { channels: 1, used: 'mono' } }, meter: null });
    const w = pts.filter(q => q.vib.level5 > 0).sort((a, b) => b.vib.level5 - a.vib.level5)[0];
    items.push({ machineId: id, status: w.vib.level5 >= 5 ? 'ALERT' : w.vib.level5 >= 3 ? 'WATCH' : 'OK', t: T + 300e3, points: pts, vib: Object.assign({}, w.vib), meter: w.meter, readings: { Vibration: w.vib.overall.toFixed(3) } });
  }
  rt.sites[0].routes = [{ id: 'pts-run', name: 'SAMPLE spot route', started: T, finished: T + 3600e3, items }];
  ph.storage.set(KEY, JSON.stringify(rt));
  const r2 = await report(ph, '?site=s1');
  for (const [id, spots] of routeSig) {
    const m = rt.sites[0].machines.find(x => x.id === id), card = [...r2.d.querySelectorAll('.rp-m')].find(c => c.querySelector('h3').textContent.trim() === m.name);
    for (const [sid] of spots) {
      const row = card && card.querySelector(`tr[data-route][data-spot="${sid}"]`), v = stored[id + ':' + sid];
      assert.ok(row, id + ' ' + sid + ': route spot row printed');
      const printed = row.querySelector('.rb').textContent.trim(), val = parseFloat(row.cells[2].textContent);
      assert.equal(val, +v.overall.toFixed(3), id + ' ' + sid + ': printed reading');
      assert.equal(printed, WORDS[v.level5], id + ' ' + sid + ': printed grade is the stored grade (' + printed + ')');
      assert.equal(printed, WORDS[AceVib.level5(val, v.twoXoverOneX, AceVib.limitsFor(m))], id + ' ' + sid + ': and matches the reading on this size of machine');
    }
    assert.ok(!card.querySelector('tr[data-spot="mic"]'), id + ': the phone mic reading (not graded) gets no graded row');
  }
  r2.clean('report'); r2.close();
  const r3 = await report(ph, '?site=s1&run=pts-run');
  for (const [id, spots] of routeSig) {
    const m = rt.sites[0].machines.find(x => x.id === id), row = [...r3.d.querySelectorAll('#runTable tbody tr')].find(x => x.cells[0].textContent.includes(m.name));
    const it = items.find(x => x.machineId === id), worst = Math.max(...it.points.map(q => q.vib.level5));
    const want = it.status === 'ALERT' ? 5 : it.status === 'WATCH' ? (worst === 4 ? 4 : 3) : (worst === 2 ? 2 : 1);
    assert.equal(row.querySelector('.rb').textContent.trim(), WORDS[want], id + ': run result keeps the tech\'s band and shows where the reading sits in it');
    const card = [...r3.d.querySelectorAll('#detailSec .rp-m')].find(c => c.querySelector('h3').textContent.trim() === m.name);
    if (!card) { assert.ok(want < 3, id + ': only flagged machines get a card'); continue; }
    for (const [sid] of spots) {
      const tr = card.querySelector(`.rp-pts tr[data-spot="${sid}"]`), v = stored[id + ':' + sid];
      assert.equal(tr.querySelector('.rb').textContent.trim(), WORDS[v.level5], id + ' ' + sid + ': run report prints the stored grade');
      assert.equal(parseFloat(tr.cells[2].textContent), +v.overall.toFixed(3));
    }
    const mic = card.querySelector('.rp-pts tr[data-spot="mic"]');
    assert.ok(mic && !mic.querySelector('.rb') && /Not graded: phone mic/.test(mic.textContent), id + ': phone mic spot printed as not graded');
  }
  r3.clean('report'); r3.close();
}, LONG);

// =====================================================================================================================
// 5. WAV details that other tools rely on
// =====================================================================================================================
test('a recording with an odd number of samples keeps its details chunk (RIFF chunks are padded to even)', async () => {
  const x = new Float64Array(8001).map((_, i) => 0.1 * Math.sin(i / 5)), b = AceVib.toWav(x, 8000, { app: 'ace-reliability', v: 2, odd: true });
  assert.deepEqual(AceVib.readMeta(b), { app: 'ace-reliability', v: 2, odd: true }, 'readMeta finds the acev chunk after an odd-length data chunk');
  assert.equal(AceVib.parseWav(b).x.length, 8001);
  assert.equal(new DataView(b).getUint32(4, true), b.byteLength - 8, 'RIFF size is the file size less 8');
  const f = path.join(TMP, 'odd.wav'); fs.writeFileSync(f, Buffer.from(b));
  const out = execFileSync('python3', ['-I', '-c', 'import sys,wave\nb=open(sys.argv[1],"rb").read();w=wave.open(sys.argv[1]);n=int.from_bytes(b[40:44],"little");print(w.getframerate(),n//w.getsampwidth(),w.getnframes())', f], { cwd: PYDIR }).toString().trim();
  assert.equal(out, '8000 8001 8001');
});

run();
