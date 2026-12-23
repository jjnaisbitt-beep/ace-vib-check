// Vibration reading from a Digiducer (or any USB accelerometer) WAV recording.
// Runs in the phone's browser and in Node (for testing), so both give the same numbers.
//   AceVib.parseWav(arrayBuffer) -> { sr, x: Float64Array (first channel, -1..1) } | null if not plain WAV
//   AceVib.analyze(x, sr, { rpm, fsG }) -> { seconds, overall, peakHz, oneXHz, twoXoverOneX, level }
// Method: Hann-window FFT of the whole recording, acceleration -> velocity per line,
// overall velocity = in/s rms from 10 to 1000 Hz. fsG = sensor full scale in g
// (Digiducer 333D06: channel A about 115.6 g, channel B about 58.1 g).
// Draft levels, ISO 10816-1 Class I (small motors): OK < 0.07, WATCH 0.07 to 0.18, ALERT > 0.18 in/s rms.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceVib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LIMITS = { warn: 0.07, alert: 0.18 };
  const MAX_N = 1 << 21;   // about 2 minutes at 16 kHz; longer recordings use the first part

  function parseWav(buf) {
    const v = new DataView(buf);
    const tag = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (buf.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
    let o = 12, fmt = null, data = null;
    while (o + 8 <= buf.byteLength) {
      const id = tag(o), size = v.getUint32(o + 4, true);
      if (id === 'fmt ') {
        fmt = { code: v.getUint16(o + 8, true), ch: v.getUint16(o + 10, true), sr: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) };
        if (fmt.code === 0xFFFE && size >= 40) fmt.code = v.getUint16(o + 32, true);   // extensible: real format in the sub-format
      }
      if (id === 'data') { data = { off: o + 8, len: Math.min(size, buf.byteLength - o - 8) }; break; }
      o += 8 + size + (size & 1);
    }
    if (!fmt || !data) return null;
    if (fmt.code !== 1 && fmt.code !== 3) return null;
    const bps = fmt.bits / 8, frame = bps * fmt.ch, n = Math.floor(data.len / frame), x = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = data.off + i * frame;
      if (fmt.code === 3) x[i] = bps === 8 ? v.getFloat64(p, true) : v.getFloat32(p, true);
      else if (bps === 2) x[i] = v.getInt16(p, true) / 32768;
      else if (bps === 3) { const b = v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16); x[i] = b / 8388608; }
      else if (bps === 4) x[i] = v.getInt32(p, true) / 2147483648;
      else if (bps === 1) x[i] = (v.getUint8(p) - 128) / 128;
      else return null;
    }
    return { sr: fmt.sr, x };
  }

  // In-place radix-2 FFT on re/im arrays of length 2^k.
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }

  function analyze(x0, sr, opts) {
    opts = opts || {};
    const rpm = Number(opts.rpm) > 0 ? Number(opts.rpm) : 1750, fsG = Number(opts.fsG) > 0 ? Number(opts.fsG) : 115.6;
    const N = Math.min(x0.length, MAX_N);
    if (N < sr) throw new Error('Recording is shorter than 1 second. Record at least 10 seconds.');
    let mean = 0; for (let i = 0; i < N; i++) mean += x0[i]; mean /= N;
    let P = 1; while (P < N) P <<= 1;
    const re = new Float64Array(P), im = new Float64Array(P);
    let sw = 0;
    for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)); sw += w; re[i] = (x0[i] - mean) * w; }
    fft(re, im);
    const df = sr / P, half = P >> 1, A = new Float64Array(half + 1);
    for (let k = 0; k <= half; k++) A[k] = Math.hypot(re[k], im[k]) * 2 / sw;   // peak amplitude, full-scale units
    const G = fsG * 386.09;   // g -> in/s^2
    // Overall velocity, 10-1000 Hz. Zero padding to P points adds lines, so scale the power by N/P.
    let pw = 0, bestK = -1;
    const k0 = Math.ceil(10 / df), k1 = Math.min(half, Math.floor(1000 / df));
    for (let k = Math.max(1, k0); k <= k1; k++) {
      const vel = A[k] * G / (2 * Math.PI * k * df); pw += vel * vel / 2;
      if (bestK < 0 || A[k] > A[bestK]) bestK = k;
    }
    const overall = Math.sqrt(pw * (N / P) / 1.5);   // 1.5 = Hann noise bandwidth
    const peakNear = (f, bw) => { let b = -1; for (let k = Math.max(1, Math.ceil((f - bw) / df)); k <= Math.min(half, Math.floor((f + bw) / df)); k++) if (b < 0 || A[k] > A[b]) b = k; return b; };
    const k1x = peakNear(rpm / 60, 2), k2x = peakNear(2 * k1x * df, 1.5);
    const ratio = k1x > 0 && k2x > 0 ? A[k2x] / Math.max(A[k1x], 1e-12) : null;
    let level = overall > LIMITS.alert ? 'ALERT' : overall >= LIMITS.warn ? 'WATCH' : 'OK';
    if (level === 'OK' && ratio != null && ratio > 3) level = 'WATCH';   // strong 2x: looseness, soft foot or misalignment
    const r1 = v => Math.round(v * 10) / 10;
    return { seconds: r1(N / sr), sr, overall: Math.round(overall * 1000) / 1000, peakHz: r1(bestK * df),
      oneXHz: k1x > 0 ? r1(k1x * df) : null, twoXoverOneX: ratio == null ? null : r1(ratio), level, rpm, fsG };
  }

  // Plain-words reading of the pattern, for the tech and the report.
  function hint(r) {
    if (!r) return '';
    if (r.twoXoverOneX != null && r.twoXoverOneX > 3) return 'Strong 2x running speed: check base bolts, soft foot and alignment.';
    if (r.oneXHz && Math.abs(r.peakHz - r.oneXHz) < 1) return 'Largest peak at running speed: check balance and coupling.';
    if (r.level === 'OK') return 'Nothing stands out.';
    return 'Largest peak at ' + r.peakHz + ' Hz: compare with the next reading.';
  }

  return { parseWav, analyze, hint, LIMITS };
});
