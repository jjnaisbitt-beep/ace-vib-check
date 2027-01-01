// Helpers for the public data check (tools/eval-public/eval.js). Nothing here is loaded by the app.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

// ---------- resampling ----------
// Rational resampling by L/M (for example 200 kHz -> 48 kHz is 6/25, 42 kHz -> 48 kHz is 8/7), done as band-limited
// interpolation: each output sample at input time t = n M / L is a sum of input samples weighted by a windowed sinc.
//   cutoff  0.45 x the lower of the two sample rates (so 21.6 kHz for a 48 kHz output; 90% of its Nyquist)
//   window  Kaiser, beta 8.6 (about 85 dB stop band), 32 zero crossings of the sinc either side
// t takes only L fractional positions, so the L filter phases are computed once. This is the polyphase method in
// J. O. Smith, "Digital Audio Resampling Home Page" (ccrma.stanford.edu/~jos/resample), written out plainly.
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
function besselI0(x) { let s = 1, t = 1; for (let k = 1; k < 60; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; if (t < 1e-12 * s) break; } return s; }
function resample(x, fin, fout, opt) {
  fin = Math.round(fin); fout = Math.round(fout);
  if (fin === fout) return Float64Array.from(x);
  const g = gcd(fin, fout), L = fout / g, M = fin / g;
  const beta = (opt && opt.beta) || 8.6, Z = (opt && opt.zeros) || 32;
  const fc = 0.45 * Math.min(fin, fout) / (fin / 2);      // cutoff as a fraction of the input's Nyquist (<= 0.9)
  const half = Math.ceil(Z / fc);                           // taps either side, in input samples
  const i0b = besselI0(beta), taps = 2 * half;
  const H = [];
  for (let p = 0; p < L; p++) {
    const frac = p / L, h = new Float64Array(taps);
    for (let j = 0; j < taps; j++) {
      const u = frac + (half - 1 - j);                        // t - k, in input samples
      const a = u * fc, s = a === 0 ? 1 : Math.sin(Math.PI * a) / (Math.PI * a);
      const r = u / half, w = Math.abs(r) >= 1 ? 0 : besselI0(beta * Math.sqrt(1 - r * r)) / i0b;
      h[j] = fc * s * w;
    }
    H.push(h);
  }
  const nOut = Math.floor((x.length - 1) * L / M) + 1, y = new Float64Array(nOut);
  for (let n = 0; n < nOut; n++) {
    const num = n * M, base = Math.floor(num / L), p = num - base * L, h = H[p];
    let s = 0; const k0 = base - half + 1;
    for (let j = 0; j < taps; j++) { const k = k0 + j; if (k >= 0 && k < x.length) s += x[k] * h[j]; }
    y[n] = s;
  }
  return y;
}

// ---------- reading files ----------
// MAT v5 through scipy (mat2bin.py, run isolated with -I), cached in a scratch folder outside the data and the repo.
const HERE = __dirname;
function readMat(file, cacheRoot) {
  const st = fs.statSync(file);
  const key = crypto.createHash('sha1').update(file + ':' + st.size + ':' + st.mtimeMs).digest('hex').slice(0, 16);
  const dir = path.join(cacheRoot, key);
  if (!fs.existsSync(path.join(dir, 'meta.json'))) {
    fs.mkdirSync(dir, { recursive: true });
    let outp = '';
    try { outp = execFileSync('python3', ['-I', path.join(HERE, 'mat2bin.py'), file, dir], { encoding: 'utf8', maxBuffer: 1 << 20 }); }
    catch (e) { outp = String(e.stdout || ''); const j = safeJson(outp); throw new Error(j && j.error ? j.error : 'mat2bin failed: ' + String(e.message).slice(0, 200)); }
  }
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const get = name => {
    const v = meta.vars.find(q => q.name === name); if (!v) return null;
    const b = fs.readFileSync(path.join(dir, v.file));
    return Float64Array.from(new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4));
  };
  return { meta, get };
}
const safeJson = s => { try { return JSON.parse(String(s).trim().split('\n').pop()); } catch (e) { return null; } };
// CSV or plain text columns (comma, tab or spaces), an optional header row. cols: column index or header name.
function readCsv(file, opt) {
  const txt = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const split = l => l.trim().split(/[,\t; ]+/);
  let head = null, start = 0;
  if (txt.length && split(txt[0]).some(c => isNaN(Number(c)))) { head = split(txt[0]); start = 1; }
  const rows = txt.slice(start).map(split);
  const meta = { vars: (head || (rows[0] || []).map((_, i) => 'col' + i)).map((n, i) => ({ name: n, i, n: rows.length })), scalars: {} };
  const get = name => {
    const v = meta.vars.find(q => q.name === name || String(q.i) === String(name)); if (!v) return null;
    return Float64Array.from(rows, r => Number(r[v.i]));
  };
  return { meta, get };
}

// ---------- shaft speed from an encoder channel ----------
// Rising edges through the midpoint of the channel's range, with a little hysteresis, counted per window: speed = edges / ppr / seconds.
// Also the speed in each whole second of the window (min and max), because the Ottawa time-varying set ramps its speed.
function encoderSpeed(enc, fs, a, b, ppr) {
  let lo = Infinity, hi = -Infinity; for (let i = a; i < b; i++) { if (enc[i] < lo) lo = enc[i]; if (enc[i] > hi) hi = enc[i]; }
  const mid = (lo + hi) / 2, hy = 0.1 * (hi - lo), edges = [];
  let state = enc[a] > mid;
  for (let i = a + 1; i < b; i++) { if (!state && enc[i] > mid + hy) { state = true; edges.push(i); } else if (state && enc[i] < mid - hy) state = false; }
  if (edges.length < 2) return null;
  const mean = (edges.length - 1) / ppr / ((edges[edges.length - 1] - edges[0]) / fs);
  const per = [];
  for (let s = a; s + fs <= b; s += fs) { const n = edges.filter(e => e >= s && e < s + fs).length; per.push(n / ppr); }
  return { hz: mean, min: per.length ? Math.min(...per) : mean, max: per.length ? Math.max(...per) : mean };
}

// ---------- outcome of one check on one window ----------
const BEARING = { inner: 'bpfi', outer: 'bpfo', ball: 'bsf', cage: 'ftf', combined: '*' };
// Which of the bearing's rates a line family's order (per 1x) sits on, within 3% (slip and speed error), 2x BSF counted as BSF.
function orderMatch(order, f) {
  if (!(order > 0) || !f) return '';
  const c = [['bpfo', f.bpfo], ['bpfi', f.bpfi], ['bsf', f.bsf], ['bsf', 2 * f.bsf], ['ftf', f.ftf]];
  for (const [k, X] of c) for (const h of [1, 2, 3]) if (Math.abs(order - h * X) <= 0.03 * h * X) return h === 1 ? k : h + 'x' + k;
  return 'none';
}
// flag | miss | false-alarm | ok | cant (| flag-other / quiet-other for non-bearing faults)
function outcome(cls, b, known) {
  const kind = BEARING[cls] ? 'bearing' : cls === 'healthy' ? 'healthy' : 'other';
  let cant = !b || b.why === 'short';
  if (known && b && (b.need === 'speed' || (b.rates && !Object.values(b.rates).some(r => r.tell)))) cant = true;
  if (cant) return 'cant';
  if (kind === 'bearing') return b.found ? 'flag' : 'miss';
  if (kind === 'healthy') return b.found ? 'false-alarm' : 'ok';
  return b.found ? 'flag-other' : 'quiet-other';
}
function rateVerdict(cls, rate) {
  if (!rate) return '';
  const want = BEARING[cls]; if (!want) return 'named-on-non-bearing';
  if (want === '*') return 'right';
  return rate === want ? 'right' : 'wrong';
}

module.exports = { resample, readMat, readCsv, encoderSpeed, outcome, orderMatch, rateVerdict, BEARING };
