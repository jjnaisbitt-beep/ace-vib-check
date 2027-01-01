// Vibration charts for printed reports: waveform, spectrum and time-frequency (spectrogram).
// Plain script, no dependencies. In the browser it sets window.AceVibCharts; in Node it is module.exports (for tests).
//   AceVibCharts.waveform(g, W, H, x, sr, fsG, opts)   acceleration in g over time (sensor), relative level (phone mic, fsG null)
//   AceVibCharts.spectrum(g, W, H, x, sr, fsG, opts)   sensor: velocity in in/s rms, 0 to viewTop(rpm) Hz (opts.fmax to override), 1x and 2x marked when opts.rpm is known
//                                                      phone mic: dB (relative to full scale) over the mic's band, log frequency
//   AceVibCharts.timeFreq(g, W, H, x, sr, fsG, opts)   spectrogram: sensor 0 to viewTop(rpm) Hz (velocity, dB); phone mic over its band
//   AceVibCharts.viewTop(rpm, sr) -> Hz               the sensor charts' range: about 15x running speed (200 to 1000 Hz), 500 Hz when the speed is unknown.
//                                                      A linear 0-1000 Hz axis squeezes 1x and 2x of an 1800 RPM motor into the left 5%. The overall stays 10-1000 Hz.
//   AceVibCharts.render(x, sr, opts) -> { wave, spec, tf } PNG data URLs (opts: fsG, rpm, W, H, scale, mk(w, h) -> canvas,
//                                                      only: ['spec'] to draw just some of them, e.g. the report card's one small spectrum)
//   AceVibCharts.velSpectrum / micSpectrum / stft      the numbers behind the charts. Worked out once per recording and kept with it (as long
//                                                      as the samples themselves are), so the small pictures, the big charts and the report share them
//   await AceVibCharts.prepare(x, sr, fsG, { only, live })   works those numbers out ahead in small steps, so the page never freezes; live() false stops it
// g is a canvas 2D context already scaled so that W x H are the chart's logical pixels; opts.scale is that scale (for the spectrogram image).
// Samples are a fraction of full scale: acceleration in g = sample x fsG (contract). Velocity uses 1 g = 386.09 in/s^2.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceVibCharts = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CH = { text: '#ffffff', dim: '#bdbdbd', grid: '#555555', red: '#ff2d4f', panel: '#16161b' };
  const SIZE = { W: 300, H: 200 };
  const G_IN = 386.09, MAX_N = 1 << 21, F_LO = 10, SENSOR_TOP = 1000;
  const FONT = '14px Arial, Helvetica, sans-serif', TITLE = 'bold 15px Arial, Helvetica, sans-serif';
  const PAD = { L: 48, R: 10, T: 26, B: 38 };
  // Sensor chart range: about 15 times running speed, rounded up to 50 Hz, kept between 200 Hz (120 Hz electrical stays in view) and 1000 Hz.
  function viewTop(rpm, sr) {
    const f1 = Number(rpm) > 0 ? Number(rpm) / 60 : 0, top = f1 ? Math.min(SENSOR_TOP, Math.max(200, Math.ceil(15 * f1 / 50) * 50)) : 500;
    return Number(sr) > 0 ? Math.min(top, sr / 2) : top;
  }

  // ---------- numbers ----------
  // In-place radix-2 FFT on re/im arrays of length 2^k (as in AceVib). The butterflies and their twiddles (a running product, stage by stage) are
  // the plain textbook ones, number for number; only the order they are worked in is quicker: short stages in blocks that fit the
  // processor's cache, two stages in one pass, and each stage's twiddles kept for the next call.
  // real true: im is all zeros coming in, so it needs no sorting and the first two stages are a few additions.
  const TW = {}, BLOCK = 1 << 12;
  function twid(len) {
    if (TW[len]) return TW[len];
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1, c = new Float64Array(half), s = new Float64Array(half);
    let cr = 1, ci = 0;
    for (let k = 0; k < half; k++) { c[k] = cr; s[k] = ci; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; }
    return (TW[len] = { c, s });
  }
  function stage1(re, im, from, to, len) {
    const { c, s } = twid(len), half = len >> 1;
    for (let i = from; i < to; i += len) for (let k = 0, a = i, b = i + half; k < half; k++, a++, b++) {
      const cr = c[k], ci = s[k], x = re[b], y = im[b], tr = x * cr - y * ci, ti = x * ci + y * cr, p = re[a], q = im[a];
      re[b] = p - tr; im[b] = q - ti; re[a] = p + tr; im[a] = q + ti;
    }
  }
  function stage2(re, im, from, to, len) {   // the stages len and 2 x len together
    const A = twid(len), B = twid(len << 1), c1 = A.c, s1 = A.s, c2 = B.c, s2 = B.s, h = len >> 1, L = len << 1;
    for (let i = from; i < to; i += L) for (let k = 0, a = i, b = i + h, c = i + len, d = c + h; k < h; k++, a++, b++, c++, d++) {
      const wr = c1[k], wi = s1[k];
      let x = re[b], y = im[b], tr = x * wr - y * wi, ti = x * wi + y * wr, p = re[a], q = im[a];
      const ar = p + tr, ai = q + ti, br = p - tr, bi = q - ti;
      x = re[d]; y = im[d]; tr = x * wr - y * wi; ti = x * wi + y * wr; p = re[c]; q = im[c];
      const er = p + tr, ei = q + ti, fr = p - tr, fi = q - ti;
      let vr = c2[k], vi = s2[k]; tr = er * vr - ei * vi; ti = er * vi + ei * vr;
      re[c] = ar - tr; im[c] = ai - ti; re[a] = ar + tr; im[a] = ai + ti;
      vr = c2[k + h]; vi = s2[k + h]; tr = fr * vr - fi * vi; ti = fr * vi + fi * vr;
      re[d] = br - tr; im[d] = bi - ti; re[b] = br + tr; im[b] = bi + ti;
    }
  }
  function first4(re, im, from, to) {   // the stages 2 and 4, with nothing in im yet
    const B = twid(4), vr = B.c[1], vi = B.s[1];
    for (let i = from; i < to; i += 4) {
      const a = re[i], b = re[i + 1], c = re[i + 2], d = re[i + 3], ar = a + b, br = a - b, er = c + d, fr = c - d, tr = fr * vr, ti = fr * vi;
      re[i] = ar + er; re[i + 2] = ar - er; re[i + 1] = br + tr; im[i + 1] = ti; re[i + 3] = br - tr; im[i + 3] = -ti;
    }
  }
  function stages(re, im, from, to, len, top) { for (; len * 2 <= top; len <<= 2) stage2(re, im, from, to, len); if (len <= top) stage1(re, im, from, to, len); }
  function fft(re, im, real) {
    const n = re.length, m = Math.min(n, BLOCK), quick = real === true && n >= 4;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; if (!quick) { t = im[i]; im[i] = im[j]; im[j] = t; } }
    }
    for (let i = 0; i < n; i += m) { if (quick) first4(re, im, i, i + m); stages(re, im, i, i + m, quick ? 8 : 2, m); }
    stages(re, im, 0, n, m << 1, n);
  }
  const pow2floor = n => { let p = 1; while (p * 2 <= n) p *= 2; return p; };
  // Windows are kept for the next call. fillWin works on in steps: from i on, up to so many samples; true when the window is whole.
  const WINS = {}, FLAT = [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368];
  function fillWin(q, m) {
    const { w, n } = q, a = FLAT; let { s, i } = q; const to = Math.min(n, i + (m || n));
    if (q.flat) for (; i < to; i++) { const z = 2 * Math.PI * i / (n - 1); w[i] = a[0] - a[1] * Math.cos(z) + a[2] * Math.cos(2 * z) - a[3] * Math.cos(3 * z) + a[4] * Math.cos(4 * z); s += w[i]; }
    else for (; i < to; i++) { w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); s += w[i]; }
    q.s = s; q.i = i; return i >= n;
  }
  const winOf = (n, flat) => WINS[(flat ? 'f' : 'h') + n] || (WINS[(flat ? 'f' : 'h') + n] = { w: new Float64Array(n), s: 0, i: 0, n, flat });
  const hann = n => { const q = winOf(n, false); if (q.i < n) fillWin(q); return q; };
  // Flat-top window for the spectrum: a line reads its true height wherever the frequency falls between lines.
  const flattop = n => { const q = winOf(n, true); if (q.i < n) fillWin(q); return q; };
  const len = x => Math.min(x.length, MAX_N);
  const isMic = fsG => !(Number(fsG) > 0);

  // What was worked out for a recording is kept with its samples and goes when they go.
  const KEPT = typeof WeakMap === 'function' ? new WeakMap() : null;
  function keptFor(x) { let m = KEPT && KEPT.get(x); if (!m) { m = {}; if (KEPT) KEPT.set(x, m); } return m; }
  // Averaged (Welch, 50% overlap) power per line, |X|^2. One segment per step, so it can run between frames.
  function welchJob(x, nf, flat) {
    const N = len(x), re = new Float64Array(nf), im = new Float64Array(nf), P = new Float64Array(nf / 2 + 1); let segs = 0, st = 0;
    return { step() {
      if (st + nf > N) { for (let k = 0; k <= nf / 2; k++) P[k] /= Math.max(1, segs); this.out = { P, sw: this.s }; return true; }
      const { w, s } = flat ? flattop(nf) : hann(nf); this.s = s;
      let mean = 0; for (let i = 0; i < nf; i++) mean += x[st + i]; mean /= nf;
      for (let i = 0; i < nf; i++) { re[i] = (x[st + i] - mean) * w[i]; im[i] = 0; }
      fft(re, im, true);
      for (let k = 0; k <= nf / 2; k++) P[k] += re[k] * re[k] + im[k] * im[k];
      segs++; st += nf >> 1; return false;
    }, s: 0, out: null };
  }
  const run = j => { while (!j.step()); return j.out; };
  function job(x, key, make) { const m = keptFor(x); return m[key] || (m[key] = make()); }
  const jobOut = j => j.out || run(j);
  const welchKey = (nf, flat, n) => 'w' + (flat ? 'f' : 'h') + nf + '|' + n;
  const welch = (x, nf, flat) => { const j = job(x, welchKey(nf, flat, x.length), () => welchJob(x, nf, flat)), o = jobOut(j); if (!o.sw) o.sw = (flat ? flattop(nf) : hann(nf)).s; return o; };
  // Flat-top length: lines about 0.2 Hz apart (2^17 to 2^18 points at 16 to 48 kHz), so a 2x at 119 Hz stays apart from a 120 Hz line.
  // Never longer than the recording, never over 2^18.
  const flatN = (n, sr) => { let nf = 256; while (nf * 2 <= Math.min(n, 1 << 18) && sr / nf > 0.2) nf *= 2; return nf; };
  // A report draws the same recording twice (its machine's card and the appendix), read from the file store afresh each time: the same samples
  // (two running sums over every bit of them agree) share one spectrum. Only the lines a chart can show are kept.
  const SHARED = new Map();
  function shared(x, sr, nf) {
    if (!(x instanceof Float64Array)) return welch(x, nf, true);
    const b = new Uint32Array(x.buffer, x.byteOffset, x.length * 2); let p = 2166136261, q = 5381;
    for (let i = 0; i < b.length; i++) { p = Math.imul(p ^ b[i], 16777619); q = (Math.imul(q, 33) + b[i]) | 0; }
    const key = [x.length, sr, nf, p, q].join('|'); let r = SHARED.get(key);
    if (!r) { const w = welch(x, nf, true); r = { P: w.P.slice(0, Math.min(nf / 2, Math.ceil(SENSOR_TOP * nf / sr) + 1) + 1), sw: w.sw }; if (SHARED.size > 80) SHARED.clear(); SHARED.set(key, r); }
    return r;
  }
  // Sensor spectrum (flat-top window): velocity in in/s rms per line, from F_LO (10 Hz) to fmax. Lines below 10 Hz are 0 (same band as the overall).
  function velSpectrum(x, sr, fsG, o) {
    o = o || {};
    const fmax = Math.min(o.fmax || SENSOR_TOP, sr / 2), nf = flatN(len(x), sr);
    const { P, sw } = o.share ? shared(x, sr, nf) : welch(x, nf, true), df = sr / nf, n = Math.min(nf / 2, Math.floor(fmax / df)), v = new Float64Array(n + 1), G = (Number(fsG) > 0 ? Number(fsG) : 115.6) * G_IN;
    for (let k = 1; k <= n; k++) { const f = k * df; if (f < F_LO) continue; v[k] = Math.sqrt(P[k]) * 2 / sw / Math.SQRT2 * G / (2 * Math.PI * f); }
    return { df, v, fmax, n };
  }
  // Phone mic spectrum: dB relative to full scale, 20 Hz to the top of the mic's band.
  function micSpectrum(x, sr) {
    const nf = Math.max(256, pow2floor(Math.min(len(x), 1 << 14))), { P, sw } = welch(x, nf, false), df = sr / nf, fTop = Math.min(sr / 2, 20000), n = Math.min(nf / 2, Math.floor(fTop / df));
    const db = new Float64Array(n + 1); for (let k = 0; k <= n; k++) db[k] = 10 * Math.log10(P[k] * 4 / (sw * sw) / 2 + 1e-20);
    return { df, db, fLo: 20, fTop, n };
  }
  // Short-time spectra. Sensor: velocity amplitude in dB, 0 to 1000 Hz, about 3 Hz steps. Mic: power in dB over its band.
  // The whole band is worked out once; a narrower view takes the lower part of the same columns.
  function stftJob(x, sr, mic, ln, hop, all) {
    const N = len(x), df = sr / ln, re = new Float64Array(ln), im = new Float64Array(ln), cols = []; let st = 0;
    return { step() {
      if (st + ln > N) { this.out = cols; return true; }
      const { w } = hann(ln);
      let mean = 0; for (let i = 0; i < ln; i++) mean += x[st + i]; mean /= ln;
      for (let i = 0; i < ln; i++) { re[i] = (x[st + i] - mean) * w[i]; im[i] = 0; }
      fft(re, im, true);
      const c = new Float32Array(all + 1);
      for (let k = 1; k <= all; k++) { const p = re[k] * re[k] + im[k] * im[k], f = k * df; c[k] = mic ? 10 * Math.log10(p + 1e-20) : (f < F_LO ? -400 : 10 * Math.log10(p / (f * f) + 1e-30)); }
      cols.push(c); st += hop; return false;
    }, out: null };
  }
  function stftPlan(x, sr, fsG, fmax) {
    const N = len(x), mic = isMic(fsG);
    let ln = Math.min(pow2floor(sr * (mic ? 0.1 : 0.35)), pow2floor(Math.max(256, N / 4)));
    ln = Math.max(256, Math.min(ln, pow2floor(N)));
    const top = mic ? 20000 : SENSOR_TOP, fTop = mic ? Math.min(sr / 2, 20000) : Math.min(fmax > 0 ? fmax : SENSOR_TOP, sr / 2), df = sr / ln, rowsTo = f => Math.min(ln >> 1, Math.floor(f / df));
    const hop = Math.max(ln >> 3, Math.floor((N - ln) / 240)), all = Math.max(rowsTo(fTop), rowsTo(Math.min(top, sr / 2)));
    return { ln, hop, df, all, fTop, rows: rowsTo(fTop), mic, sec: N / sr, job: job(x, ['s', mic, sr, ln, hop, all, x.length].join('|'), () => stftJob(x, sr, mic, ln, hop, all)) };
  }
  function stft(x, sr, fsG, fmax) {
    const q = stftPlan(x, sr, fsG, fmax), all = jobOut(q.job), cols = q.rows === q.all ? all.slice() : all.map(c => c.subarray(0, q.rows + 1));
    return { cols, df: q.df, rows: q.rows, fTop: q.fTop, fLo: q.mic ? 20 : 0, sec: q.sec, mic: q.mic };
  }
  // Ahead of the drawing, in steps of about 6 ms, each in a turn of its own.
  const turn = () => new Promise(ok => { const s = typeof scheduler === 'object' && scheduler; if (s && s.postTask) s.postTask(() => ok(), { priority: 'background' }); else setTimeout(ok, 0); });
  async function prepare(x, sr, fsG, o) {
    o = o || {}; const mic = isMic(fsG), only = o.only || ['spec', 'tf'], clock = typeof performance === 'object' ? performance : Date;
    const jobs = [], wins = [];
    if (only.includes('spec')) { const nf = mic ? Math.max(256, pow2floor(Math.min(len(x), 1 << 14))) : flatN(len(x), sr); wins.push(winOf(nf, !mic)); jobs.push(job(x, welchKey(nf, !mic, x.length), () => welchJob(x, nf, !mic))); }
    if (only.includes('tf')) { const q = stftPlan(x, sr, fsG, SENSOR_TOP); wins.push(winOf(q.ln, false)); jobs.push(q.job); }
    const steps = wins.map(q => () => q.i >= q.n || fillWin(q, 8192)).concat(jobs.map(j => () => !!j.out || j.step()));
    for (const step of steps) for (let done = false; !done;) {
      await turn(); if (o.live && !o.live()) return false;
      const t = clock.now(); do done = step(); while (!done && clock.now() - t < 6);
    }
    return true;
  }
  // Colour map, dark to red to white.
  function colorMap(t) {
    t = Math.max(0, Math.min(1, t));
    const A = [14, 14, 20], B = [255, 45, 79], C = [255, 255, 255];
    const mix = (p, q, u) => [0, 1, 2].map(i => Math.round(p[i] + (q[i] - p[i]) * u));
    return t < 0.62 ? mix(A, B, t / 0.62) : mix(B, C, (t - 0.62) / 0.38);
  }

  // ---------- drawing helpers ----------
  const niceCeil = v => { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(q => m <= q + 1e-9) * p; };
  const niceStep = (max, n) => { const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p; return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p; };
  const tick = v => { if (Math.abs(v) < 1e-12) return '0'; const a = Math.abs(v); return a >= 1000 ? (v / 1000) + 'k' : String(Number(v.toPrecision(3))); };
  function frame(g, W, H, title, xTitle) {
    g.save();
    g.fillStyle = CH.panel; g.fillRect(0, 0, W, H);
    g.fillStyle = CH.text; g.font = TITLE; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(title, 6, 17);
    g.font = FONT; g.textAlign = 'center'; g.fillText(xTitle, PAD.L + (W - PAD.L - PAD.R) / 2, H - 4);
    g.restore();
    return { x0: PAD.L, y0: PAD.T, pw: W - PAD.L - PAD.R, ph: H - PAD.T - PAD.B };
  }
  function grid(g, p, xs, ys) {   // xs, ys: [{ at: px, label }]
    g.save(); g.strokeStyle = CH.grid; g.lineWidth = 1; g.font = FONT; g.fillStyle = CH.text;
    g.textAlign = 'center'; g.textBaseline = 'top';
    xs.forEach(t => { g.beginPath(); g.moveTo(t.at + .5, p.y0); g.lineTo(t.at + .5, p.y0 + p.ph); g.stroke(); if (t.label != null) g.fillText(t.label, Math.min(Math.max(t.at, p.x0 + 6), p.x0 + p.pw - 6), p.y0 + p.ph + 4); });
    g.textAlign = 'right'; g.textBaseline = 'middle';
    ys.forEach(t => { g.beginPath(); g.moveTo(p.x0, t.at + .5); g.lineTo(p.x0 + p.pw, t.at + .5); g.stroke(); if (t.label != null) g.fillText(t.label, p.x0 - 5, Math.min(Math.max(t.at, p.y0 + 6), p.y0 + p.ph - 4)); });
    g.strokeStyle = CH.dim; g.strokeRect(p.x0 + .5, p.y0 + .5, p.pw - 1, p.ph - 1);
    g.restore();
  }
  function linTicks(min, max, n, toPx, fmt) { const st = niceStep(max - min, n), out = []; for (let v = Math.ceil(min / st - 1e-9) * st; v <= max + 1e-9; v += st) out.push({ at: toPx(v), label: (fmt || tick)(Math.abs(v) < st * 1e-6 ? 0 : v) }); return out; }
  const logTicks = (lo, hi, toPx) => [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].filter(f => f >= lo && f <= hi).map(f => ({ at: toPx(f), label: tick(f) }));
  // Fewer value labels on a short chart, so they never sit on each other (about one per 30 px).
  const yTicks = p => Math.max(2, Math.min(4, Math.floor(p.ph / 30)));
  function dashed(g, on) { if (g.setLineDash) g.setLineDash(on ? [4, 4] : []); }

  // ---------- charts ----------
  // Waveform: a short stretch from the middle of the recording (about five turns of the shaft when RPM is known, else 0.2 s).
  function waveform(g, W, H, x, sr, fsG, o) {
    o = o || {};
    const mic = isMic(fsG), N = len(x), rpm = Number(o.rpm) > 0 ? Number(o.rpm) : 0;
    const span = Math.min(N / sr, o.span || (rpm ? Math.min(0.5, Math.max(0.1, 5 * 60 / rpm)) : 0.2)), n = Math.max(2, Math.floor(span * sr)), s0 = Math.max(0, Math.floor((N - n) / 2));
    const k = mic ? 1 : Number(fsG);
    let mean = 0; for (let i = 0; i < n; i++) mean += x[s0 + i]; mean /= n;
    let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs((x[s0 + i] - mean) * k));
    const top = niceCeil(peak * 1.05 || (mic ? 1 : 0.1)), ms = span < 1;
    const p = frame(g, W, H, mic ? 'Waveform (relative)' : 'Waveform (g)', ms ? 'Time (ms)' : 'Time (s)');
    const X = t => p.x0 + p.pw * t / span, Y = v => p.y0 + p.ph / 2 - v / top * p.ph / 2;
    grid(g, p, linTicks(0, span * (ms ? 1000 : 1), 4, v => X(v / (ms ? 1000 : 1))), (p.ph < 110 ? [-top, 0, top] : [-top, -top / 2, 0, top / 2, top]).map(v => ({ at: Y(v), label: tick(v) })));
    g.save(); g.beginPath(); g.rect(p.x0, p.y0, p.pw, p.ph); g.clip();
    g.strokeStyle = CH.red; g.lineWidth = 1.2; g.beginPath();
    const cols = Math.round(p.pw * (o.scale || 1));
    if (n > cols * 2) {   // min and max per pixel column, so no peak is lost
      for (let c = 0; c < cols; c++) {
        let lo = Infinity, hi = -Infinity;
        for (let i = Math.floor(c * n / cols); i < Math.floor((c + 1) * n / cols); i++) { const v = (x[s0 + i] - mean) * k; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi < lo) continue;
        const px = p.x0 + (c + .5) * p.pw / cols; g.moveTo(px, Y(hi)); g.lineTo(px, Y(lo) + .5);
        if (c + 1 < cols) { const nx = p.x0 + (c + 1.5) * p.pw / cols; g.lineTo(nx, Y(lo)); }
      }
    } else for (let i = 0; i < n; i++) { const px = X(i / sr), py = Y((x[s0 + i] - mean) * k); i ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.stroke(); g.restore();
    return { span, peak, top };
  }

  function peaksOf(vals, df, n, minK, count, sepK, floor) {
    const idx = [];
    for (let k = Math.max(minK, 1); k < n; k++) if (vals[k] > floor && vals[k] >= vals[k - 1] && vals[k] > vals[k + 1]) idx.push(k);
    idx.sort((a, b) => vals[b] - vals[a]);
    const out = []; for (const k of idx) { if (out.length >= count) break; if (out.every(q => Math.abs(q - k) > sepK)) out.push(k); }
    // Frequency read between lines from the shape of the top (parabola through three lines).
    return out.map(k => { const a = vals[k - 1], b = vals[k], c = vals[k + 1], den = a - 2 * b + c, d = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0; return [(k + d) * df, b]; });
  }
  function spectrum(g, W, H, x, sr, fsG, o) {
    o = o || {};
    if (isMic(fsG)) return micSpec(g, W, H, x, sr, o);
    const rpm = Number(o.rpm) > 0 ? Number(o.rpm) : 0, sp = o.spec || velSpectrum(x, sr, fsG, { fmax: o.fmax || viewTop(rpm, sr), share: o.share });
    let vmax = 0; for (let k = 1; k <= sp.n; k++) vmax = Math.max(vmax, sp.v[k]);
    const top = Math.max(niceCeil(vmax * 1.2), 0.002), fM = sp.fmax;
    const p = frame(g, W, H, 'Spectrum (in/s rms)', 'Frequency (Hz)');
    const X = f => p.x0 + p.pw * f / fM, Y = v => p.y0 + p.ph * (1 - v / top);
    grid(g, p, linTicks(0, fM, 4, X), linTicks(0, top, yTicks(p), Y));
    g.save(); g.beginPath(); g.rect(p.x0, p.y0, p.pw, p.ph); g.clip();
    const pk = peaksOf(sp.v, sp.df, sp.n, Math.ceil(F_LO / sp.df), 3, Math.round(fM * 0.06 / sp.df), top * 0.12);
    // 1x and 2x running speed: dashed lines. A labelled peak on the line says which it is; otherwise the line gets its own small label.
    const orders = rpm ? [1, 2].map(m => ({ m, f: m * rpm / 60 })).filter(o => o.f < fM) : [];
    const ordOf = f => { const o = orders.find(q => Math.abs(q.f - f) <= Math.max(1.5, 0.02 * q.f)); return o ? o.m : 0; };
    // A peak on 1x or 2x is labelled with the running-speed value (rpm / 60 x order), not the nearest line, so 29.7 Hz never prints as 29.5.
    const labelOf = f => { const o = ordOf(f), fl = o ? o * rpm / 60 : f; return (fl < 100 ? Math.round(fl * 10) / 10 : Math.round(fl)) + ' Hz' + (o ? ' (' + o + 'x)' : ''); };
    const used = [];   // label boxes [x, baseline y, width], so no two labels sit on each other
    if (orders.length) {
      g.strokeStyle = CH.dim; dashed(g, true); g.font = FONT; g.fillStyle = CH.dim; g.textAlign = 'left'; g.textBaseline = 'top';
      orders.forEach(o => { g.beginPath(); g.moveTo(X(o.f) + .5, p.y0); g.lineTo(X(o.f) + .5, p.y0 + p.ph); g.stroke();
        if (!pk.some(q => ordOf(q[0]) === o.m)) { const tx = X(o.f) + 3, ty = p.y0 + p.ph - 18; g.fillText(o.m + 'x', tx, ty); used.push([tx, ty + 16, g.measureText(o.m + 'x').width]); } });
      dashed(g, false);
    }
    // One vertical line per pixel column at the biggest line in it, so narrow peaks keep their height.
    const cols = Math.round(p.pw * (o.scale || 1)); g.strokeStyle = CH.red; g.lineWidth = 1.4; g.beginPath();
    let prev = null;
    for (let c = 0; c < cols; c++) {
      const k0 = Math.max(1, Math.floor(c * sp.n / cols)), k1 = Math.max(k0 + 1, Math.floor((c + 1) * sp.n / cols));
      let m = 0; for (let k = k0; k < k1 && k <= sp.n; k++) m = Math.max(m, sp.v[k]);
      const px = p.x0 + (c + .5) * p.pw / cols, py = Y(m);
      prev == null ? g.moveTo(px, py) : g.lineTo(px, py); prev = py;
    }
    g.stroke();
    g.fillStyle = CH.text; g.font = FONT; g.textAlign = 'left'; g.textBaseline = 'bottom';
    pk.forEach(([f, v]) => {
      const label = labelOf(f), tw = g.measureText(label).width;
      const tx = Math.min(Math.max(X(f) + 4, p.x0 + 3), p.x0 + p.pw - tw - 3);
      let ty = Math.max(p.y0 + 17, Y(v) - 2);
      while (used.some(u => tx < u[0] + u[2] + 4 && u[0] < tx + tw + 4 && Math.abs(u[1] - ty) < 16) && ty < p.y0 + p.ph - 4) ty += 16;
      used.push([tx, ty, tw]); g.fillText(label, tx, ty); });
    g.restore();
    return { top, fTop: fM, peaks: pk.map(([f, v]) => ({ f, v, order: ordOf(f), label: labelOf(f) })), rpm, units: 'in/s rms' };
  }
  function micSpec(g, W, H, x, sr, o) {
    const sp = micSpectrum(x, sr), lo = sp.fLo, hi = sp.fTop;
    let mx = -Infinity; for (let k = Math.ceil(lo / sp.df); k <= sp.n; k++) mx = Math.max(mx, sp.db[k]);
    const top = Math.ceil((isFinite(mx) ? mx : 0) / 10) * 10, bot = top - 70;
    const p = frame(g, W, H, 'Spectrum (dB, relative)', 'Frequency (Hz)');
    const X = f => p.x0 + p.pw * Math.log(Math.max(f, lo) / lo) / Math.log(hi / lo), Y = v => p.y0 + p.ph * (1 - (Math.max(v, bot) - bot) / (top - bot));
    grid(g, p, logTicks(lo, hi, X).filter((t, i, a) => i === 0 || t.at - a[i - 1].at > 26), linTicks(bot, top, 4, Y));
    g.save(); g.beginPath(); g.rect(p.x0, p.y0, p.pw, p.ph); g.clip();
    const cols = Math.round(p.pw * (o.scale || 1)); g.strokeStyle = CH.red; g.lineWidth = 1.4; g.beginPath();
    for (let c = 0; c < cols; c++) {
      const fa = lo * (hi / lo) ** (c / cols), fb = lo * (hi / lo) ** ((c + 1) / cols);
      const k0 = Math.max(1, Math.floor(fa / sp.df)), k1 = Math.max(k0, Math.min(sp.n, Math.floor(fb / sp.df)));
      let m = -Infinity; for (let k = k0; k <= k1; k++) m = Math.max(m, sp.db[k]);
      const px = p.x0 + (c + .5) * p.pw / cols, py = Y(m);
      c ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.stroke(); g.restore();
    return { top, bot, units: 'dB' };
  }

  function timeFreq(g, W, H, x, sr, fsG, o) {
    o = o || {};
    const S = o.stft || stft(x, sr, fsG, o.fmax || viewTop(o.rpm, sr)), mic = S.mic, sc = o.scale || 1;
    const p = frame(g, W, H, 'Time-frequency', 'Time (s)');
    if (!S.cols.length) { grid(g, p, [], []); return { cols: 0 }; }
    const lo = mic ? S.fLo : 0, hi = S.fTop;
    const fAt = u => mic ? lo * (hi / lo) ** u : hi * u;   // u: 0 bottom .. 1 top
    const yOf = f => p.y0 + p.ph * (1 - (mic ? Math.log(f / lo) / Math.log(hi / lo) : f / hi));
    let mx = -Infinity; S.cols.forEach(c => { for (let k = 1; k <= S.rows; k++) if (c[k] > mx) mx = c[k]; });
    const range = mic ? 60 : 50, floor = mx - range;
    const x0 = Math.round(p.x0 * sc), y0 = Math.round(p.y0 * sc), iw = Math.max(1, Math.round(p.pw * sc)), ih = Math.max(1, Math.round(p.ph * sc));
    const img = g.createImageData(iw, ih), d = img.data, krow = new Int32Array(ih);
    for (let py = 0; py < ih; py++) krow[py] = Math.min(S.rows, Math.max(1, Math.round(fAt(1 - (py + .5) / ih) / S.df)));
    // One recording column often covers several pixel columns, and several pixel rows one line: each colour is worked out once.
    const px32 = new Uint32Array(d.buffer, d.byteOffset, iw * ih), strip = new Uint32Array(ih), one = new Uint8Array(4), one32 = new Uint32Array(one.buffer); let was = null; one[3] = 255;
    for (let px = 0; px < iw; px++) {
      const c = S.cols[Math.min(S.cols.length - 1, Math.floor(px * S.cols.length / iw))];
      if (c !== was) { was = c; let k = -1; for (let py = 0; py < ih; py++) { if (krow[py] !== k) { k = krow[py]; const rgb = colorMap((c[k] - floor) / range); one[0] = rgb[0]; one[1] = rgb[1]; one[2] = rgb[2]; } strip[py] = one32[0]; } }
      for (let py = 0, q = px; py < ih; py++, q += iw) px32[q] = strip[py];
    }
    g.putImageData(img, x0, y0);
    const yt = mic ? logTicks(Math.max(lo, 50), hi, yOf).filter(t => t.at > p.y0 + 4) : linTicks(0, hi, 4, yOf);
    grid(g, p, linTicks(0, S.sec, 4, t => p.x0 + p.pw * t / S.sec), yt);
    g.save(); g.font = FONT; g.fillStyle = CH.text; g.textAlign = 'right'; g.textBaseline = 'alphabetic'; g.fillText('Hz', W - PAD.R, 17); g.restore();
    return { cols: S.cols.length, rows: S.rows, df: S.df, fTop: hi, mic };
  }

  // Draw all three to PNG data URLs. mk(w, h) makes a canvas (default: document.createElement).
  function render(x, sr, o) {
    o = o || {};
    const W = o.W || SIZE.W, H = o.H || SIZE.H, sc = o.scale || 2, fsG = isMic(o.fsG) ? null : Number(o.fsG);
    const mk = o.mk || ((w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; });
    const out = {}, info = {};
    const only = Array.isArray(o.only) && o.only.length ? o.only : null;
    [['wave', waveform], ['spec', spectrum], ['tf', timeFreq]].filter(([name]) => !only || only.includes(name)).forEach(([name, fn]) => {
      const c = mk(Math.round(W * sc), Math.round(H * sc)), g = c.getContext('2d', { willReadFrequently: true });   // read back below: drawn in memory at once
      if (!g) throw new Error('No canvas');
      g.setTransform(sc, 0, 0, sc, 0, 0);
      info[name] = fn(g, W, H, x, sr, fsG, { rpm: o.rpm, scale: sc, fmax: o.fmax, share: true });
      out[name] = c.toDataURL('image/png');
      if (!o.mk) { try { c.width = 0; c.height = 0; } catch (e) { /* frees the canvas memory now, not whenever the browser gets to it */ } }
    });
    out.info = info;
    return out;
  }

  return { CH, SIZE, viewTop, flatN, fft, velSpectrum, micSpectrum, stft, prepare, colorMap, waveform, spectrum, timeFreq, render };
});
