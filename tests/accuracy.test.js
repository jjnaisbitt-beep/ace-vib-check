/* Accuracy of the vibration analysis: synthetic signals whose right answer is known, through every piece that shows a number or words.
 *   NODE_PATH=/tmp/cv/node_modules node tests/accuracy.test.js
 * Pieces: AceVib (app/route/vib.js: analyze, analyzeAuto, pickChannel, maybeStopped), the vibration check page (finding, pattern match,
 * level, history, log), AceVibCharts (report spectrum), AceVibLive (live spectrum), AceVibData (spectrum.csv, reading.json), the report's
 * "What to check" line. Every signal is made up (SAMPLE); no customer data.
 *
 * Tests named "[APP PROBLEM n] ..." are expected to FAIL until the app is fixed: each one shows a case where the app computes or says
 * something other than the right answer for its signal. The rest must pass.
 */
'use strict';
const fs = require('fs'), path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { test, run, assert } = require('./lib/harness');

const SITE = path.resolve(__dirname, '..');
const V = require(path.join(SITE, 'app/route/vib.js'));
const C = require(path.join(SITE, 'app/shared/vib-charts.js'));
const D = require(path.join(SITE, 'app/shared/vib-data.js'));
const G_IN = 386.09, FA = 115.6, FB = 58.1;

// ---------- known signals ----------
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function gauss(r) { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
// parts: [{ f Hz, v in/s rms, ph }]. noiseG: broadband acceleration, g rms. fmod(t): speed factor (drift). env(t): on/off (machine starting).
// Returns samples as a fraction of full scale for fsG (acceleration in g = sample x fsG).
function make(o) {
  const sr = o.sr || 48000, n = Math.round(sr * (o.sec || 10)), x = new Float64Array(n), r = rng(o.seed || 1), parts = o.parts || [], ph = parts.map(p => p.ph || 0);
  for (let i = 0; i < n; i++) {
    const t = i / sr; let g = 0;
    for (let j = 0; j < parts.length; j++) { const f = o.fmod ? parts[j].f * o.fmod(t) : parts[j].f; ph[j] += 2 * Math.PI * f / sr; g += parts[j].v * Math.SQRT2 * 2 * Math.PI * f / G_IN * Math.sin(ph[j]); }
    if (o.env) g *= o.env(t);
    if (o.noiseG) g += o.noiseG * gauss(r);
    x[i] = g / (o.fsG || FA);
  }
  return x;
}
const both = o => ({ sr: o.sr || 48000, x: make({ ...o, fsG: FA }), x2: make({ ...o, fsG: FB }) });   // Digiducer: A then B
function impacts(sr, sec, rate, fres, gPk, tau, noiseG) {   // repeating impulses ringing a resonance (bearing-like), in g
  const n = Math.round(sr * sec), g = new Float64Array(n), r = rng(3), every = Math.round(sr / rate);
  for (let i = 0; i < n; i++) g[i] = noiseG * gauss(r);
  for (let s = 0; s < n; s += every) for (let k = 0; k < Math.round(sr * tau * 6) && s + k < n; k++) g[s + k] += gPk * Math.exp(-k / (sr * tau)) * Math.sin(2 * Math.PI * fres * k / sr);
  return g;
}
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${what}: ${a} vs ${b} (allowed ${Math.round(tol * 100)}%)`);
const velPeak = vs => { let b = 1; for (let k = 1; k <= vs.n; k++) if (vs.v[k] > vs.v[b]) b = k; return { f: b * vs.df, v: vs.v[b] }; };
const csvRows = chunks => Buffer.concat(chunks.map(c => Buffer.from(c))).toString().trim().split('\n').slice(1).map(l => l.split(',').map(Number));

// ---------- 1. amplitude: AceVib.analyze overall, every rate and length ----------
test('overall matches pure tones 0.01 to 1.0 in/s at 10.5, 29.6, 59.2, 120, 500, 990 Hz; 8, 16, 44.1, 48 kHz; 3, 10, 30 s', () => {
  for (const sr of [8000, 16000, 44100, 48000]) for (const sec of [3, 10, 30]) for (const f of [10.5, 29.6, 59.2, 120, 500, 990]) for (const v of sec === 10 ? [0.01, 0.1, 1.0] : [0.1]) {
    const r = V.analyze(make({ sr, sec, parts: [{ f, v }] }), sr, { fsG: FA, rpm: 1776 });
    near(r.overall, v, 0.02, `${f} Hz ${v} in/s at ${sr} Hz, ${sec} s`);
    assert.equal(r.seconds, sec);
  }
});
test('band edges: 10 and 1000 Hz are hard edges; a line sitting exactly on an edge reads 50 to 95% (varies with rate and length)', ctx => {
  const seen = [];
  for (const sr of [8000, 44100, 48000]) for (const sec of [3, 10, 30]) for (const f of [10, 1000]) {
    const o = V.analyze(make({ sr, sec, parts: [{ f, v: 0.1 }] }), sr, { fsG: FA }).overall; seen.push(o);
    assert.ok(o >= 0.05 && o <= 0.095, `${f} Hz at ${sr} Hz ${sec} s reads ${o}`);
  }
  for (const f of [9, 1012]) assert.ok(V.analyze(make({ sr: 48000, sec: 10, parts: [{ f, v: 0.1 }] }), 48000, { fsG: FA }).overall < 0.01, f + ' Hz is outside the band');
  ctx.note('on-edge lines read ' + Math.min(...seen).toFixed(3) + ' to ' + Math.max(...seen).toFixed(3) + ' of 0.100 (hard edge, no filter roll-off)');
});

// ---------- the same tone through the charts, the live view and the export ----------
test('report spectrum (AceVibCharts.velSpectrum, flat top): the line reads its in/s rms within 4% and frequency within one line', () => {
  for (const sr of [8000, 44100, 48000]) for (const sec of [3, 10]) for (const f of [29.6, 59.2, 120, 500, 990]) {
    const vs = C.velSpectrum(make({ sr, sec, parts: [{ f, v: 0.1 }] }), sr, FA, { fmax: 1000 }), pk = velPeak(vs);
    near(pk.v, 0.1, 0.04, `chart ${f} Hz ${sr}/${sec}`); assert.ok(Math.abs(pk.f - f) <= vs.df, `chart peak at ${pk.f} for ${f}`);
  }
});
test('export spectrum.csv overall equals AceVib.analyze within 1%', () => {
  for (const sr of [8000, 44100, 48000]) for (const sec of [3, 10]) {
    const x = make({ sr, sec, parts: [{ f: 29.6, v: 0.12 }, { f: 59.2, v: 0.05 }, { f: 420, v: 0.03 }], noiseG: 0.003 });
    near(D.spectrumCsv(x, sr, FA, 'sensor', 'fine').overall, V.analyze(x, sr, { fsG: FA }).overall, 0.01, `csv overall ${sr}/${sec}`);
  }
});
test('export line heights: flat-top peaks in reading.json read a single tone within 5%; spectrum.csv (Hann) says its lines can read low', () => {
  // Design choice: spectrum.csv keeps Hann lines (the README's overall formula uses them) and states they can read up to 15% low
  // between lines; reading.json carries amplitude-correct flat-top peaks for line heights.
  const bad = [];
  for (const sr of [8000, 44100, 48000]) for (const f of [29.6, 59.2, 120, 500, 990]) {
    const x = make({ sr, sec: 10, parts: [{ f, v: 0.1 }] }), pk = D.flatTopPeaks ? D.flatTopPeaks(x, sr, FA, {}) : null;
    const top = pk && pk.peaks && pk.peaks[0];
    const v = top && (top.velocity_in_s_rms != null ? top.velocity_in_s_rms : top.vel != null ? top.vel : top.v);
    if (!(Math.abs(v - 0.1) <= 0.005)) bad.push(`${f} Hz @${sr}: ${v}`);
  }
  assert.deepEqual(bad, [], 'flat-top peaks off by more than 5%');
  const first = new TextDecoder().decode(D.spectrumCsv(make({ sr: 8000, sec: 10, parts: [{ f: 59.2, v: 0.1 }] }), 8000, FA, 'sensor', 'fine').chunks[0]);
  assert.match(first, /can read up to 15% low/);
});
// The live panel draws its scale as "scale <1.1 x biggest line> in/s"; read it from a recording canvas.
function liveTopLine(x, sr, x2, opts) {
  const dom = new JSDOM('<div id=h></div>', { runScripts: 'outside-only', pretendToBeVisual: true }), w = dom.window, texts = [];
  w.HTMLCanvasElement.prototype.getContext = function () { const cls = this.className; return new Proxy({}, { get: (t, k) => k === 'fillText' ? s => texts.push([cls, s]) : (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } }); };
  w.eval(fs.readFileSync(path.join(SITE, 'app/shared/vib-live.js'), 'utf8'));
  const lv = w.AceVibLive.create(w.document.getElementById('h'), Object.assign({ mode: 'sensor', seconds: 10, fsG: FA, sr }, opts || {}));
  const real = Date.now, realW = w.Date.now; let t0 = 0; Date.now = w.Date.now = () => (t0 += 300);   // a draw on every chunk
  try { for (let o = 0; o < x.length; o += 4096) lv.push(Float32Array.from(x.subarray(o, o + 4096)), x2 ? Float32Array.from(x2.subarray(o, o + 4096)) : undefined); } finally { Date.now = real; w.Date.now = realW; }
  const tops = texts.filter(t => t[0] === 'acevl-sp' && / in\/s$/.test(t[1])).map(t => parseFloat(t[1].replace(/^scale /, '')));
  return { line: tops[tops.length - 1] / 1.1, sig: w.document.querySelector('.acevl-sig').textContent };
}
test('live spectrum (AceVibLive): the line reads within 15% (Hann, short FFT), both channel orders pick B', () => {
  for (const sr of [8000, 48000]) for (const f of [29.6, 59.2, 120, 500]) near(liveTopLine(make({ sr, sec: 3, parts: [{ f, v: 0.1 }] }), sr).line, 0.1, 0.15, `live ${f} Hz @${sr}`);
  const o = { sec: 3, parts: [{ f: 29.6, v: 0.1 }] }, a = make({ ...o, fsG: FA }), b = make({ ...o, fsG: FB });
  near(liveTopLine(a, 48000, b).line, 0.1, 0.15, 'live A,B'); near(liveTopLine(b, 48000, a).line, 0.1, 0.15, 'live B,A');
});

// ---------- 2. channels ----------
test('pickChannel: A,B and B,A use B at 58.1 g; A alone, two copies, a mono blend and a wrong ratio say the scale is not confirmed', () => {
  const o = { sec: 10, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }, A = make({ ...o, fsG: FA }), B = make({ ...o, fsG: FB });
  for (const chs of [[A, B], [B, A]]) { const p = V.pickChannel(chs); assert.equal(p.scale, 'B'); assert.equal(p.fsG, FB); near(V.analyze(p.x, 48000, { fsG: p.fsG }).overall, 0.15, 0.01, 'B'); }
  for (const chs of [[A], [A, A], [A, Float64Array.from(B, v => v * 1.3)], [Float64Array.from(A, (v, i) => (v + B[i]) / 2)]]) assert.equal(V.pickChannel(chs).scale, null);
});
test('pickChannel: B clipping lightly falls back to A, either order', () => {
  const o = { sec: 10, parts: [{ f: 29.6, v: 0.15 }, { f: 900, v: 3.2 }], noiseG: 0.003 }, A = make({ ...o, fsG: FA }), B = Float64Array.from(make({ ...o, fsG: FB }), v => Math.max(-1, Math.min(1, v)));
  for (const chs of [[A, B], [B, A]]) { const p = V.pickChannel(chs); assert.equal(p.scale, 'A'); near(V.analyze(p.x, 48000, { fsG: p.fsG }).overall, 3.2, 0.01, 'A fallback'); }
});
test('[APP PROBLEM 6] pickChannel: B clipping hard (ratio no longer 1.99) with B on the first channel should still fall back to A, not read clipped B at A\'s scale', () => {
  const o = { sec: 10, parts: [{ f: 29.6, v: 0.15 }, { f: 900, v: 4 }], noiseG: 0.003 }, A = make({ ...o, fsG: FA }), B = Float64Array.from(make({ ...o, fsG: FB }), v => Math.max(-1, Math.min(1, v)));
  const p = V.pickChannel([B, A]), ov = V.analyze(p.x, 48000, { fsG: p.fsG || FA }).overall;
  near(ov, 4.0, 0.05, 'overall with B clipped, B first (app: ' + ov + ', scale ' + p.scale + ')');
});

// ---------- 3/4. recording edge cases ----------
test('the same signal gives the same overall at 8, 16, 44.1 and 48 kHz and 3, 10, 30 s (within 2%)', () => {
  const ref = 0.1399;
  for (const sr of [8000, 16000, 44100, 48000]) for (const sec of [3, 10, 30]) {
    const ov = V.analyzeAuto(make({ sr, sec, parts: [{ f: 29.6, v: 0.12 }, { f: 59.2, v: 0.06 }, { f: 300, v: 0.04 }] }), sr, { fsG: FA }).overall;
    near(ov, Math.sqrt(0.12 ** 2 + 0.06 ** 2 + 0.04 ** 2), 0.02, `${sr}/${sec}`);
  }
  assert.ok(ref > 0);
});
test('maybeStopped: noise only is flagged as maybe stopped; a running machine is not', () => {
  const x = make({ sec: 10, noiseG: 0.0005 }); assert.equal(V.maybeStopped(x, 48000, V.analyzeAuto(x, 48000, { fsG: FA })), true);
  const y = make({ sec: 10, parts: [{ f: 29.6, v: 0.02 }], noiseG: 0.0005 }); assert.equal(V.maybeStopped(y, 48000, V.analyzeAuto(y, 48000, { fsG: FA })), false);
});
test('[APP PROBLEM 3] maybeStopped: a stopped machine with a neighbour\'s 29.5 Hz line through the floor (0.004 in/s) should still be asked about, not graded GOOD at "running speed"', () => {
  const x = make({ sec: 10, parts: [{ f: 29.5, v: 0.004 }], noiseG: 0.0005 }), r = V.analyzeAuto(x, 48000, { fsG: FA });
  assert.equal(V.maybeStopped(x, 48000, r), true, `maybeStopped false; rpmSource ${r.rpmSource}, 1x ${r.oneXHz} Hz, overall ${r.overall}`);
});
test('[APP PROBLEM 4] a machine that starts 5 s into the 10 s reads 30% low with no warning (0.106 for a 0.150 machine)', () => {
  const sr = 48000, x = make({ sr, sec: 10, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003, env: t => (t < 5 ? 0 : 1) });
  const ov = V.analyzeAuto(x, sr, { fsG: FA, rpm: 1776 }).overall;
  near(ov, 0.15, 0.1, 'overall of a reading that started part way (no check in the app spots the change)');
});
test('clipping and very quiet signals: overall still computed; the page warns (see page tests)', () => {
  const q = make({ sec: 10, parts: [{ f: 29.6, v: 0.002 }], noiseG: 0.0002 }); near(V.analyze(q, 48000, { fsG: FA }).overall, 0.002, 0.15, 'quiet');
});

// ---------- 5. blank RPM ----------
test('blank RPM: running speed found for 2-, 4- and 6-pole motors with slip; VFD at 45 and 62 Hz and a big 120 Hz line give "unknown"', () => {
  const N = 0.003;
  for (const f of [59.3, 58.6, 29.6, 29.1, 19.7, 19.4]) { const r = V.analyzeAuto(make({ sec: 10, parts: [{ f, v: 0.1 }], noiseG: N }), 48000, { fsG: FA });
    assert.equal(r.rpmSource, 'reading', f + ' Hz'); assert.ok(Math.abs(r.oneXHz - f) < 0.2, `1x ${r.oneXHz} for ${f}`); }
  for (const parts of [[{ f: 45, v: 0.1 }], [{ f: 62, v: 0.1 }], [{ f: 29.6, v: 0.04 }, { f: 120, v: 0.15 }]]) {
    const r = V.analyzeAuto(make({ sec: 10, parts, noiseG: N }), 48000, { fsG: FA });
    assert.equal(r.rpmSource, 'none', JSON.stringify(parts)); assert.equal(r.oneXHz, null); assert.equal(r.twoXoverOneX, null);
  }
});
test('[APP PROBLEM 1] blank RPM, 4-pole motor with misalignment (2x at 59.2 Hz bigger than 1x at 29.6) is not taken as a 2-pole running at 59.2 Hz', () => {
  const r = V.analyzeAuto(make({ sec: 10, parts: [{ f: 29.6, v: 0.06 }, { f: 59.2, v: 0.15 }], noiseG: 0.003 }), 48000, { fsG: FA });
  assert.ok(r.rpmSource === 'none' || Math.abs(r.oneXHz - 29.6) < 0.3, `running speed taken as ${r.oneXHz} Hz (${r.rpmSource})`);
  const s = V.analyzeAuto(make({ sec: 10, parts: [{ f: 19.7, v: 0.06 }, { f: 59.1, v: 0.15 }], noiseG: 0.003 }), 48000, { fsG: FA });
  assert.ok(s.rpmSource === 'none' || Math.abs(s.oneXHz - 19.7) < 0.3, `6-pole with strong 3x: running speed taken as ${s.oneXHz} Hz`);
});

// ---------- 6. pattern numbers ----------
test('[APP PROBLEM 2] "2x is N times 1x" should compare velocity (as the spectrum shows), not acceleration: 2x at half the 1x reads 0.5, not 1.0', () => {
  for (const k of [0.5, 1.0, 1.5]) {
    const r = V.analyze(make({ sec: 10, parts: [{ f: 29.6, v: 0.1 }, { f: 59.2, v: 0.1 * k }] }), 48000, { fsG: FA, rpm: 1776 });
    near(r.twoXoverOneX, k, 0.1, `2x/1x for velocity ratio ${k}`);
  }
});
test('[APP PROBLEM 5] "biggest peak" (peakHz: page detail, route, report, reading.json) should be the biggest velocity line, as the spectrum chart shows', () => {
  const x = make({ sec: 10, parts: [{ f: 29.6, v: 0.10 }, { f: 500, v: 0.04 }] }), r = V.analyze(x, 48000, { fsG: FA, rpm: 1776 });
  const chart = velPeak(C.velSpectrum(x, 48000, FA, { fmax: 1000 })), csv = D.spectrumCsv(x, 48000, FA, 'sensor', 'fine');
  assert.ok(Math.abs(chart.f - 29.6) < 1 && Math.abs(csv.peakHz - 29.6) < 1, 'chart and csv agree on 29.6 Hz');
  assert.ok(Math.abs(r.peakHz - 29.6) < 1, `AceVib.analyze peakHz ${r.peakHz} Hz (acceleration peak) vs 29.6 Hz on the chart`);
});
test('2% speed drift during the 10 s: running speed, overall and 1x still found', () => {
  const x = make({ sec: 10, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003, fmod: t => 0.99 + 0.002 * t });
  const a = V.analyzeAuto(x, 48000, { fsG: FA }); assert.equal(a.rpmSource, 'reading'); assert.ok(Math.abs(a.oneXHz - 29.6) < 0.5); near(a.overall, 0.15, 0.02, 'drift overall');
});

// ---------- fixes (F1): the numbers behind the words ----------
test('analyze: 2x of a 2-pole motor and the 120 Hz electrical line are told apart on the fine lines (v2x, v120)', () => {
  const r = V.analyze(make({ sec: 10, parts: [{ f: 59.17, v: 0.04 }, { f: 120, v: 0.15 }], noiseG: 0.003 }), 48000, { fsG: FA, rpm: 3550 });
  near(r.v120, 0.15, 0.1, 'v120'); near(r.v1x, 0.04, 0.1, 'v1x'); assert.ok(r.v2x < 0.01, 'no 2x line: ' + r.v2x); assert.ok(r.twoXoverOneX < 0.5, 'ratio ' + r.twoXoverOneX);
  const m = V.analyze(make({ sec: 10, parts: [{ f: 59.17, v: 0.04 }, { f: 118.34, v: 0.15 }], noiseG: 0.003 }), 48000, { fsG: FA, rpm: 3550 });
  near(m.v2x, 0.15, 0.1, 'v2x'); assert.ok(m.v120 < 0.01, 'no 120 Hz line: ' + m.v120); near(m.twoXoverOneX, 3.75, 0.1, 'velocity ratio');
});
test('analyzeAuto: started or stopped part way reads the running part and says so (steady false, used); a dip in the middle is flagged but not trimmed', () => {
  const run = env => V.analyzeAuto(make({ sec: 10, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003, env }), 48000, { fsG: FA, rpm: 1776 });
  const st = run(null); assert.equal(st.steady, true); assert.ok(!st.used);
  const a = run(t => (t < 5 ? 0 : 1)); assert.equal(a.steady, false); assert.deepEqual(a.used, [5, 10]); near(a.overall, 0.15, 0.03, 'started at 5 s'); assert.equal(a.seconds, 5);
  const b = run(t => (t < 6 ? 1 : 0)); assert.equal(b.steady, false); assert.deepEqual(b.used, [0, 6]); near(b.overall, 0.15, 0.03, 'stopped at 6 s');
  const c = run(t => (t >= 4 && t < 6 ? 0 : 1)); assert.equal(c.steady, false); assert.ok(!c.used, 'not trimmed'); assert.ok(c.overall > 0.08 && c.overall < 0.14, 'whole recording, Hann weighted: ' + c.overall);
  assert.equal(c.blocks.length, 10);
});
test('pickChannel says why the scale is not confirmed: one channel, two copies, two that do not match; a silent first channel uses the second', () => {
  const o = { sec: 3, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }, A = make({ ...o, fsG: FA }), B = make({ ...o, fsG: FB });
  assert.equal(V.pickChannel([A]).why, 'one'); assert.equal(V.pickChannel([A, A]).why, 'copies');
  assert.equal(V.pickChannel([A, Float64Array.from(B, v => v * 1.3)]).why, 'mismatch');
  const z = V.pickChannel([new Float64Array(A.length), A]); assert.equal(z.x, A); assert.equal(z.why, 'one');
  assert.equal(V.pickChannel([A, B]).why, undefined);
});
test('maybeStopped: under 0.01 in/s is asked about even with a clean running-speed line', () => {
  const x = make({ sec: 10, parts: [{ f: 29.6, v: 0.008 }], noiseG: 0.0003 }), r = V.analyzeAuto(x, 48000, { fsG: FA });
  assert.equal(r.rpmSource, 'reading'); assert.equal(V.maybeStopped(x, 48000, r), true);
});

// ---------- round 4 (A1, A2, A7, A8): known answers ----------
// True rms of the velocity a set of tones gives over the very samples recorded (a beat that is cut part way has its own true rms).
function trueRms(o) { const sr = o.sr || 48000, n = Math.round(sr * (o.sec || 10)), ph = o.parts.map(p => p.ph || 0); let s = 0;
  for (let i = 0; i < n; i++) { let v = 0; for (let j = 0; j < o.parts.length; j++) { ph[j] += 2 * Math.PI * o.parts[j].f / sr; v += o.parts[j].v * Math.SQRT2 * Math.cos(ph[j]); } s += v * v; }
  return Math.sqrt(s / n); }
test('A2: steady tones 10.3 to 999 Hz still read within 2% at 8, 16, 44.1 and 48 kHz (10 s; 3 s from 10.5 Hz)', () => {
  for (const sr of [8000, 16000, 44100, 48000]) for (const sec of [3, 10]) for (const f of [10.3, 10.5, 12, 29.6, 59.2, 120, 500, 990, 999]) {
    if (sec === 3 && f < 10.5) continue;   // a 3 s window can't keep a tone 0.3 Hz from the 10 Hz edge whole (it never could)
    near(V.analyze(make({ sr, sec, parts: [{ f, v: 0.1 }] }), sr, { fsG: FA }).overall, 0.1, 0.02, `${f} Hz at ${sr} Hz, ${sec} s`);
  }
});
test('A2: a slow beat reads its true rms within 3% (one window over the whole reading read 0.082 to 0.121 for these)', ctx => {
  const seen = [];
  for (const [f1, f2] of [[29.5, 29.7], [29.6, 29.75], [59.0, 59.3], [29.6, 30.1]]) for (const ph of [0, 1, 2, 3, 4, 5]) {
    const o = { sec: 10, parts: [{ f: f1, v: 0.0735 }, { f: f2, v: 0.0735, ph }] }, t = trueRms(o), ov = V.analyze(make(o), 48000, { fsG: FA }).overall;
    near(ov, t, 0.03, `beat ${f1} and ${f2} Hz, phase ${ph}: true ${t.toFixed(4)}`); seen.push(ov / t);
  }
  ctx.note('read / true: ' + Math.min(...seen).toFixed(3) + ' to ' + Math.max(...seen).toFixed(3));
});
test('A2: a level that steps up part way reads the rms of the whole span; steady, blocks and used work as before', () => {
  const env = t => (t < 3 ? 0.6 : 1), o = { sec: 10, parts: [{ f: 29.6, v: 0.15 }] }, x = make({ ...o, env });
  const truth = 0.15 * Math.sqrt((3 * 0.36 + 7) / 10), r = V.analyzeAuto(x, 48000, { fsG: FA, rpm: 1776 });
  near(r.overall, truth, 0.02, 'level stepped up at 3 s'); assert.equal(r.steady, true, 'under twice: steady as before'); assert.ok(!r.used, 'nothing trimmed');
  const off = V.analyzeAuto(make({ ...o, env: t => (t < 5 ? 0 : 1), noiseG: 0.003 }), 48000, { fsG: FA, rpm: 1776 });
  assert.equal(off.steady, false); assert.deepEqual(off.used, [5, 10]); near(off.overall, 0.15, 0.02, 'started at 5 s: the running part'); assert.equal(off.blocks.length, 10);
});
test('A1: blank RPM, 2-pole motor (59.5 Hz) with a small half-speed line or a neighbour 29.6 Hz line at 12 to 20% is not read as 29.7 Hz and keeps its grade', ctx => {
  const notes = [];
  for (const sr of [8000, 16000, 44100, 48000]) for (const k of [0.12, 0.2]) for (const sub of [29.75, 29.6]) {
    const x = make({ sr, sec: 10, parts: [{ f: 59.5, v: 0.08 }, { f: sub, v: 0.08 * k }], noiseG: 0.003 }), r = V.analyzeAuto(x, sr, { fsG: FA });
    assert.ok(r.rpmSource === 'none' || Math.abs(r.oneXHz - 59.5) < 0.2, `${sr} Hz, ${sub} Hz line at ${k}: running speed taken as ${r.oneXHz} Hz`);
    const steady = V.level5(r.overall, null, V.limitsFor({ hp: 50 }));
    assert.equal(V.level5(r.overall, r.twoXoverOneX, V.limitsFor({ hp: 50 })), steady, 'grade raised by a 2x from a guessed speed');
    notes.push(`${sub}@${k}:${r.rpmSource === 'none' ? '?' : r.oneXHz}`);
  }
  ctx.note('found: ' + [...new Set(notes)].join(' '));
});
test('A1: a 2x over 1x from a speed found in the reading is kept (twoXInferred) but never raises the grade', () => {
  const x = make({ sec: 10, parts: [{ f: 29.6, v: 0.025 }, { f: 59.2, v: 0.08 }], noiseG: 0.002 }), lim = V.limitsFor({ hp: 50 }), r = V.analyzeAuto(x, 48000, { fsG: FA });
  assert.equal(r.rpmSource, 'reading'); assert.ok(Math.abs(r.oneXHz - 29.6) < 0.2, '1x ' + r.oneXHz); assert.equal(r.twoXoverOneX, null); near(r.twoXInferred, 3.2, 0.05, 'twoXInferred');
  assert.equal(V.level5(r.overall, r.twoXoverOneX, lim), 2, 'OKAY on its level; the guessed 2x does not raise it');
  const g = V.analyzeAuto(x, 48000, { fsG: FA, rpm: 1776 });
  assert.equal(g.rpmSource, 'record'); near(g.twoXoverOneX, 3.2, 0.05, 'nameplate speed: 2x/1x graded as before'); assert.equal(V.level5(g.overall, g.twoXoverOneX, lim), 3);
});
test('A7: 1x and 2x read their true height wherever they fall between lines (a single Hann line read up to 13% low)', () => {
  let worst = 0;
  for (const sr of [8000, 16000, 44100, 48000]) for (const sec of [3, 10]) for (let off = 0; off < 1; off += 0.125) {
    let P = 1; while (P < sr * sec) P <<= 1; const df = sr / P, f1 = Math.round(29.5 / df) * df + off * df;
    const r = V.analyze(make({ sr, sec, parts: [{ f: f1, v: 0.1 }, { f: 2 * f1, v: 0.05 }] }), sr, { fsG: FA, rpm: f1 * 60 });
    worst = Math.max(worst, Math.abs(r.v1x / 0.1 - 1), Math.abs(r.v2x / 0.05 - 1));
    near(r.twoXoverOneX, 0.5, 0.03, `2x/1x at ${sr} Hz, ${sec} s, ${off} line off`);
  }
  assert.ok(worst < 0.01, 'v1x/v2x off by ' + (worst * 100).toFixed(1) + '%');
});
test('A8: with the nameplate RPM, a bigger neighbour line a few Hz away is not taken for 1x', () => {
  for (const [rpm, f1, fn] of [[1776, 29.6, 27.9], [1750, 29.7, 28.0], [3550, 59.4, 57.6], [1180, 19.8, 18.5], [1776, 29.6, 31.0], [1800, 29.4, 27.6]]) {
    const r = V.analyze(make({ sec: 10, parts: [{ f: f1, v: 0.05 }, { f: fn, v: 0.12 }, { f: 2 * f1, v: 0.04 }] }), 48000, { fsG: FA, rpm });
    assert.ok(Math.abs(r.oneXHz - f1) < 0.15, `${rpm} RPM: 1x ${r.oneXHz} Hz, should be ${f1} (neighbour at ${fn})`); near(r.v1x, 0.05, 0.02, 'v1x'); near(r.twoXoverOneX, 0.8, 0.05, '2x/1x');
  }
});

// ---------- one signal everywhere: page result = history = log = route = WAV = export = report caption ----------
test('one signal through AceVib, the WAV kept, the export and the level: all agree within rounding', async () => {
  const sig = both({ sec: 10, parts: [{ f: 29.6, v: 0.09 }, { f: 59.2, v: 0.04 }, { f: 250, v: 0.02 }], noiseG: 0.003 });
  const pk = V.pickChannel([sig.x, sig.x2]), r = V.analyzeAuto(pk.x, sig.sr, { fsG: pk.fsG, rpm: 1776 });   // what the page and the route both run
  near(r.overall, Math.sqrt(0.09 ** 2 + 0.04 ** 2 + 0.02 ** 2), 0.02, 'overall');
  const wav = V.toWav(pk.x, sig.sr, { app: 'ace-reliability', v: 2, kind: 'route', mode: 'sensor', sr: sig.sr, fsG: pk.fsG, scale: pk.scale, rpm: 1776, rpmSource: 'record', overall: r.overall });
  const back = V.parseWav(wav); near(V.analyze(back.x, back.sr, { fsG: pk.fsG }).overall, r.overall, 0.002, 'WAV round trip');
  const csv = D.spectrumCsv(back.x, back.sr, pk.fsG, 'sensor', 'fine'); near(csv.overall, r.overall, 0.01, 'spectrum.csv');
  const site = { id: 's', name: 'Sample site', machines: [{ id: 'm', name: 'Sample motor', hp: 10, rpm: 1776 }],
    routes: [{ id: 'r1', name: 'Sample route', items: [{ machineId: 'm', t: Date.now(), vib: Object.assign({ wav: 'vib:r1:m' }, r) }] }] };
  const rd = D.collect([site]); assert.equal(rd.length, 1); assert.equal(rd[0].levelNum, V.level5(r.overall, r.twoXoverOneX, V.limitsFor({ hp: 10 })));
  const out = await D.build(rd, async () => wav, { compress: false });
  const all = Buffer.concat(out.parts.map(p => Buffer.from(p))), files = {};
  for (let o = 0; all.readUInt32LE(o) === 0x04034b50;) { const cs = all.readUInt32LE(o + 18), nl = all.readUInt16LE(o + 26), xl = all.readUInt16LE(o + 28), name = all.slice(o + 30, o + 30 + nl).toString(); files[name.split('/').pop()] = all.slice(o + 30 + nl + xl, o + 30 + nl + xl + cs); o += 30 + nl + xl + cs; }
  const j = JSON.parse(files['reading.json'].toString());
  const rows = csvRows([files['spectrum.csv']]); near(Math.sqrt(rows.filter(q => q[0] >= 10 && q[0] <= 1000).reduce((a, q) => a + q[1] * q[1], 0) / 1.5), r.overall, 0.01, 'sum of spectrum.csv lines');
  assert.equal(j.overall_in_s_rms, r.overall); near(j.overall_from_recording_in_s_rms, r.overall, 0.01, 'reading.json from the recording');
  assert.equal(j.sensor_scale, 'B'); assert.equal(j.scale_confirmed, true);
});

// ---------- the vibration check page, end to end ----------
const BASE = 'https://ace.test/x/';
class Loader extends ResourceLoader { fetch(url) { if (url.startsWith(BASE)) { const f = path.join(SITE, decodeURIComponent(new URL(url).pathname.slice(3))); if (fs.existsSync(f) && fs.statSync(f).isFile()) return Promise.resolve(fs.readFileSync(f)); } return Promise.resolve(Buffer.from('')); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 30000)) { if (fn()) return; await sleep(10); } throw new Error('timed out: ' + what); }
async function loadPage() {
  const vc = new VirtualConsole(), errors = [], state = { next: null }; vc.on('jsdomError', e => errors.push(String(e && e.message))); vc.on('error', (...a) => errors.push(a.join(' ')));
  const dom = new JSDOM(fs.readFileSync(path.join(SITE, 'app/vibration/index.html'), 'utf8'), { url: BASE + 'app/vibration/', runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.scrollTo = () => {}; w.scrollBy = () => {}; w.HTMLCanvasElement.prototype.getContext = () => null;
      if (!w.TextEncoder) w.TextEncoder = require('util').TextEncoder; if (!w.TextDecoder) w.TextDecoder = require('util').TextDecoder;
      // Build 3.5: this input passed the quick tap test before (tests/tap-test.test.js covers the test), so one channel is graded as before.
      w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ 'Digiducer 333D06 USB|1': 1 }));
      Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getAudioTracks: () => [{ label: 'Digiducer 333D06 USB', getSettings: () => ({}) }], getTracks: () => [{ stop() {} }] }) } });
      class FakeAC { constructor() { this.sig = state.next; this.sampleRate = this.sig.sr; this.destination = {}; }
        resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
        createMediaStreamSource() { const ac = this; return { connect(node) { setTimeout(() => ac.feed(node), 0); }, disconnect() {} }; }
        feed(node) { const { x, x2 } = this.sig; for (let o = 0; node.onaudioprocess && o < x.length; o += node.size) { const c = Float32Array.from(x.subarray(o, o + node.size)), c2 = x2 ? Float32Array.from(x2.subarray(o, o + node.size)) : null;
          node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => (i && c2 ? c2 : c) } }); } } }
      w.AudioContext = FakeAC;
    } });
  await new Promise(res => dom.window.document.readyState === 'complete' ? res() : dom.window.addEventListener('load', res)); await sleep(20);
  return { w: dom.window, $: id => dom.window.document.getElementById(id), errors, state };
}
async function addMachine(p, name, rpm, type) {
  p.$('addBtn').click(); p.$('aName').value = name; p.$('aType').value = type || 'motor'; p.$('aRpm').value = rpm ? String(rpm) : '';
  p.$('addForm').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await waitFor(() => !p.$('check').hidden, 3000, 'check screen');
}
const storeOf = p => JSON.parse(p.w.localStorage.getItem('ace-reliability-v1') || '{}');
// One 10 s reading (signals are 10.5 s: the page drops the first half second). running: the answer if "Machine stopped?" is asked.
async function check(p, sig, running) {
  p.state.next = sig;
  if (!p.$('res').hidden) { p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check again'); }
  p.$('res').hidden = true; p.$('goBtn').click();
  await waitFor(() => !p.$('res').hidden || !!p.w.document.querySelector('.ace-scrim:not(.mo-ghost) [data-yes], .ace-scrim:not(.mo-ghost) [data-on]'), 30000, 'result or stopped question');
  let asked = false;
  // Build 4 (G6): "Is the machine running?" first ([data-no] It's stopped, [data-on] It's running), then "Is the sensor on?" ([data-yes]).
  // round 4: a closing sheet stays a moment as a ghost, so only the open one counts
  if (p.$('res').hidden) { asked = true; const q = s => p.w.document.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet ' + s);
    if (!running) { q('[data-no]').click(); return { asked, saved: false }; }
    q('[data-on]').click(); q('[data-yes]').click();
    await waitFor(() => !p.$('res').hidden, 30000, 'result'); }
  const t = id => p.$(id).textContent.trim();
  const st = storeOf(p), m = st.sites.flatMap(s => s.machines).find(x => x.name === p.$('rWhere').textContent.split(' · ').slice(-2)[0]);
  const log = (m.log || []).filter(e => e.tool === 'vib' && !(e.data && e.data.summary)).pop(), sp = m.spots[0], hist = (sp.hist || []).slice(-1)[0];
  return { asked, word: t('rWord'), num: t('rNum'), hear: t('rHear'), why: t('rWhy'), detail: t('rDetail'), warn: p.$('rMic').hidden ? '' : t('rMic'),
    match: JSON.parse(p.$('rMatch').dataset.match || '[]').map(({ name, pct }) => ({ name, pct })), log, hist, m };
}
const WORDS = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
let PG = null; const page = async () => PG || (PG = await loadPage());
const T = { timeout: 120000 };

test('page: unbalance, misalignment and looseness with RPM known give the right finding, match, level, history and log', async () => {
  const p = await page(); await addMachine(p, 'Sample motor 1776', 1776); const f1 = 29.6, N = 0.003;
  const cases = [
    ['unbalance', [{ f: f1, v: 0.15 }], /running speed/, /imbalance/i, 'Imbalance'],
    ['misalignment', [{ f: f1, v: 0.07 }, { f: 2 * f1, v: 0.13 }], /2x running speed/, /misalignment/i, 'Misalignment or soft foot'],
    ['looseness', Array.from({ length: 10 }, (_, i) => ({ f: (i + 1) * f1, v: 0.09 / Math.sqrt(i + 1), ph: i })), /many multiples/, /looseness/i, 'Mechanical looseness']];
  for (const [name, parts, hear, why, top] of cases) {
    const r = await check(p, both({ sec: 10.5, parts, noiseG: N })), truth = Math.sqrt(parts.reduce((a, q) => a + q.v * q.v, 0));
    near(parseFloat(r.num), truth, 0.03, name + ' overall on screen');
    assert.match(r.hear, hear, name + ': ' + r.hear); assert.match(r.why, why, name + ': ' + r.why); assert.equal(r.match[0].name, top, name);
    assert.equal(r.log.data.value, parseFloat(r.num)); assert.equal(r.hist.val, parseFloat(r.num)); assert.equal(WORDS[r.log.level], r.word);
    assert.equal(r.log.level, V.level5(r.log.data.value, r.log.data.twoX, V.limitsFor(r.m)), name + ': saved level = route/export level');
  }
}, T);
test('page: bearing impacts give the knock finding', async () => {
  const p = await page(), sr = 48000, g = impacts(sr, 10.5, 107, 3000, 3, 0.0004, 0.02), base = make({ sr, sec: 10.5, parts: [{ f: 29.6, v: 0.03 }], fsG: 1 });
  for (let i = 0; i < g.length; i++) g[i] += base[i];
  const r = await check(p, { sr, x: Float64Array.from(g, v => v / FA), x2: Float64Array.from(g, v => v / FB) });
  assert.match(r.hear, /sharp, repeating impacts/); assert.ok(r.log.data.knock >= 6);
}, T);
test('page: channels A,B and B,A agree; one channel warns the scale is not confirmed; sample rates 8, 16, 44.1 kHz agree', async () => {
  const p = await page(), o = { sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }, A = make({ ...o, fsG: FA }), B = make({ ...o, fsG: FB });
  for (const [x, x2] of [[A, B], [B, A]]) { const r = await check(p, { sr: 48000, x, x2 }); assert.equal(r.num, '0.150 in/s'); assert.equal(r.log.data.scale, 'B'); assert.equal(r.warn, ''); }
  const one = await check(p, { sr: 48000, x: A }); assert.equal(one.num, '0.150 in/s'); assert.match(one.warn, /can't confirm the sensor's scale/);
  for (const sr of [8000, 16000, 44100]) { const r = await check(p, both({ ...o, sr })); assert.equal(r.num, '0.150 in/s', 'sr ' + sr); }
}, T);
test('[APP PROBLEM 7] page: two channels that are not in the 1.99 ratio are told "this phone passed only one sensor channel"', async () => {
  const p = await page(), o = { sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }, sig = { sr: 48000, x: make({ ...o, fsG: FA }), x2: Float64Array.from(make({ ...o, fsG: FB }), v => v * 1.3) };
  // Build 4 (S5): the first try stops at about half a second, "This doesn't look like the sensor"; START again keeps it ungraded
  p.state.next = sig; if (!p.$('res').hidden) { p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check again'); }
  p.$('res').hidden = true; p.$('goBtn').click(); await waitFor(() => p.$('noMic').dataset.kind === 'sensor-mismatch', 30000, 'not the sensor');
  assert.doesNotMatch(p.$('noMic').textContent, /passed only one sensor channel/);
  const r = await check(p, sig);
  assert.equal(r.word, 'NO READING'); assert.doesNotMatch(r.warn, /passed only one sensor channel/, 'two different channels came in: ' + r.warn);
}, T);
test('page (scale not confirmed, by design): a phone passing only channel B, or a mono mix, reads 1.99x or 1.5x high', async ctx => {
  const p = await page(), o = { sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }, A = make({ ...o, fsG: FA }), B = make({ ...o, fsG: FB });
  const b = await check(p, { sr: 48000, x: B }), mix = await check(p, { sr: 48000, x: Float64Array.from(A, (v, i) => (v + B[i]) / 2) });
  assert.match(b.warn, /can't confirm/); assert.match(mix.warn, /can't confirm/);
  ctx.note(`true 0.150 in/s (FIX SOON on small limits): B only reads ${b.num} ${b.word}, mono mix reads ${mix.num} ${mix.word}`);
}, T);
test('page: a stopped machine (noise only) is asked about, and "It\'s stopped" saves nothing', async () => {
  const p = await page(), r = await check(p, both({ sec: 10.5, noiseG: 0.0005 }), false); assert.equal(r.asked, true); assert.equal(r.saved, false);
}, T);
test('[APP PROBLEM 3] page: a stopped machine with a neighbour\'s 29.5 Hz line is graded GOOD "at running speed, which is normal" without asking', async () => {
  const p = await page(), r = await check(p, both({ sec: 10.5, parts: [{ f: 29.5, v: 0.004 }], noiseG: 0.0005 }), false);
  assert.equal(r.asked, true, `not asked; shown ${r.word} ${r.num}: ${r.hear}`);
}, T);
test('page, blank RPM: never names 1x, 2x, misalignment or imbalance when running speed is unknown (VFD 45 and 62 Hz)', async () => {
  const p = await page(); await addMachine(p, 'Sample motor, no RPM', '');
  for (const f of [45, 62]) { const r = await check(p, both({ sec: 10.5, parts: [{ f, v: 0.15 }], noiseG: 0.003 }));
    assert.match(r.detail, /running speed unknown/); assert.doesNotMatch(r.hear + r.why + r.match.map(m => m.name).join(' '), /\b[12]x\b|misalign|imbalance|running speed \(/i, f + ' Hz: ' + r.hear); }
}, T);
test('[APP PROBLEM 9] page, blank RPM: a single clean line at an unknown speed is called "spread out" and a 90% match for base or frame resonance', async () => {
  const p = await page(), r = await check(p, both({ sec: 10.5, parts: [{ f: 45, v: 0.15 }], noiseG: 0.003 }));
  assert.doesNotMatch(r.hear, /spread out/, r.hear);
  assert.ok(!r.match.length || r.match[0].pct < 50, 'pattern match with running speed unknown: ' + JSON.stringify(r.match));
}, T);
test('page: one main line below running speed is named with its frequency, never "spread out"; shaking with no main line is', async () => {
  const p = await page(); await addMachine(p, 'Sample motor 1780 peak', 1780);
  // Build 3.4 (input audit A): the words use the speed the analysis used. A lone 12.5 Hz line on a 1780 nameplate is now found as the
  // running speed (a drive, or a wrong nameplate), so it is no longer called "below running speed". The line below running speed is
  // checked here with a small 1x line that agrees with the nameplate, so the analysis runs at 29.6 Hz as this test meant.
  const lone = await check(p, both({ sec: 10.5, parts: [{ f: 12.5, v: 0.15 }], noiseG: 0.003 }));
  assert.doesNotMatch(lone.hear, /below running speed|spread out/, 'the found speed is the running speed: ' + lone.hear);
  const one = await check(p, both({ sec: 10.5, parts: [{ f: 12.5, v: 0.15 }, { f: 29.6, v: 0.02 }], noiseG: 0.003 }));
  assert.match(one.hear, /\d+% of the shaking is at 12\.5 Hz, below running speed \(0\.4x running speed\)\./, one.hear);
  assert.doesNotMatch(one.hear, /spread out|no one main/, one.hear);
  assert.match(one.log.text, /of the shaking is at 12\.5 Hz, below running speed/, 'the history line (read by the report) says the same: ' + one.log.text);
  const many = await check(p, both({ sec: 10.5, parts: [13, 43, 77, 101, 163].map(f => ({ f, v: 0.07 })), noiseG: 0.003 }));
  assert.match(many.hear, /The shaking is spread out, with no one main frequency; the biggest peak is at [\d.]+ Hz \([\d.]+x running speed\)\./, many.hear);
}, T);
test('[APP PROBLEM 1] page, blank RPM: 4-pole misalignment (2x > 1x) is reported as imbalance at "running speed (59.2 Hz)"', async () => {
  const p = await page(), r = await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.06 }, { f: 59.2, v: 0.15 }], noiseG: 0.003 }));
  assert.doesNotMatch(r.hear + ' ' + r.why, /imbalance/i, r.hear);
}, T);
test('[APP PROBLEM 10] page: 2-pole motor (3550 RPM) with a 120 Hz electrical line is told "2x running speed ... misalignment" (and "0.2 times the 1x level")', async () => {
  const p = await page(); await addMachine(p, 'Sample motor 3550', 3550);
  const r = await check(p, both({ sec: 10.5, parts: [{ f: 59.17, v: 0.04 }, { f: 120, v: 0.15 }], noiseG: 0.003 }));
  assert.doesNotMatch(r.hear + ' ' + r.why, /2x running speed|misalignment/i, r.hear);
}, T);
test('[APP PROBLEM 4] page: a machine that starts 5 s into the reading gets a lower grade with no warning', async () => {
  const p = await page(); await addMachine(p, 'Sample motor start', 1776);
  const steady = await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }));
  const start = await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003, env: t => (t < 5.5 ? 0 : 1) }));
  assert.ok(start.word === steady.word || /chang|start|stop/i.test(start.warn), `steady ${steady.num} ${steady.word}; started part way ${start.num} ${start.word}, warning: "${start.warn}"`);
}, T);

test('page: a machine that starts part way is graded on the running part and warns "The level changed ... check again"; the log keeps it', async () => {
  const p = await page(); await addMachine(p, 'Sample motor start 2', 1776);
  const r = await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003, env: t => (t < 5.5 ? 0 : 1) }));
  assert.equal(r.word, 'FIX SOON'); assert.match(r.warn, /The level changed during the reading.*steady part \(5 s\) was used.*Check again/);
  assert.equal(r.log.data.steady, false); assert.deepEqual(r.log.data.used, [5, 10]);
}, T);
test('page: 2-pole motor with a real 2x (misalignment) is still called 2x when it sits next to 120 Hz', async () => {
  const p = await page(); await addMachine(p, 'Sample motor 3550 b', 3550);
  const r = await check(p, both({ sec: 10.5, parts: [{ f: 59.17, v: 0.04 }, { f: 118.34, v: 0.15 }], noiseG: 0.003 }));
  assert.match(r.hear, /2x running speed/); assert.doesNotMatch(r.hear, /120 Hz buzz/);
}, T);
test('page: FIX SOON and CALL ACE lead with the safety line; GOOD and OKAY do not', async () => {
  const p = await page(); await addMachine(p, 'Sample motor safety', 1776);
  const bad = await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }));
  assert.equal(bad.word, 'FIX SOON'); assert.match(bad.why, /^Don't open guards or touch a running machine\. /);
  const ok = await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.02 }], noiseG: 0.003 }));
  assert.equal(ok.word, 'GOOD'); assert.doesNotMatch(ok.why, /guards/);
}, T);
test('page, phone mic: "Make this sound the new normal" is offered only at GOOD or OKAY', async () => {
  const p = await page(); await addMachine(p, 'Sample mic knock', 1776);
  p.w.document.querySelector('#mode [data-m="mic"]').click();
  try {
  const sr = 48000, g = impacts(sr, 10.5, 107, 3000, 3, 0.0004, 0.02);
  p.state.next = { sr, x: Float64Array.from(g, v => v / 8) }; p.$('goBtn').click(); await waitFor(() => !p.$('res').hidden, 30000, 'mic result');
  assert.ok(Number(p.$('rBox').className.match(/L(\d)/)[1]) >= 3, p.$('rWord').textContent); assert.ok(p.$('baseBtn').hidden, 'no new normal from a bad sound');
  p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check');
  // the first smooth sound becomes the normal by itself; the next smooth one offers the button
  for (const seed of [5, 6]) { const r = rng(seed); if (p.$('check').hidden) { p.$('againBtn').click(); await waitFor(() => !p.$('check').hidden, 3000, 'check'); }
    p.state.next = { sr, x: Float64Array.from({ length: sr * 10.5 }, () => 0.01 * gauss(r)) }; p.$('goBtn').click(); await waitFor(() => !p.$('res').hidden, 30000, 'mic result ' + seed); }
  assert.ok(Number(p.$('rBox').className.match(/L(\d)/)[1]) <= 2, p.$('rWord').textContent); assert.ok(!p.$('baseBtn').hidden, 'a smooth sound can be the new normal');
  } finally { if (!p.$('res').hidden) p.$('doneBtn').click(); p.w.AceStore.get().vib.mode = 'sensor'; }
}, T);

// ---------- the report's "What to check" follows the same signal ----------
test('report: "What to check" for the misalignment reading names alignment; for unbalance names balance', async () => {
  const p = await page(); await addMachine(p, 'Sample fan A', 1776);
  await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.07 }, { f: 59.2, v: 0.13 }], noiseG: 0.003 }));
  await addMachine(p, 'Sample fan B', 1776);
  await check(p, both({ sec: 10.5, parts: [{ f: 29.6, v: 0.15 }], noiseG: 0.003 }));
  const data = p.w.localStorage.getItem('ace-reliability-v1'), vc = new VirtualConsole();
  const dom = new JSDOM(fs.readFileSync(path.join(SITE, 'app/report/index.html'), 'utf8'), { url: BASE + 'app/report/index.html', runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) { w.localStorage.setItem('ace-reliability-v1', data); w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {}; w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; } });
  await new Promise(r => dom.window.addEventListener('load', r)); await sleep(100);
  const cards = [...dom.window.document.querySelectorAll('.rp-m')].map(c => c.textContent.replace(/\s+/g, ' '));
  const a = cards.find(c => /Sample fan A/.test(c)), b = cards.find(c => /Sample fan B/.test(c));
  assert.ok(a && b, 'both machines have a findings card');
  assert.match(a, /What (?:to|Ace will) check.*alignment/i); assert.match(b, /What (?:to|Ace will) check.*balance/i);
  for (const c of [a, b]) assert.match(c, /0\.1[45]\d in\/s/);
}, T);

run();
