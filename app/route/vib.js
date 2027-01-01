// Vibration reading from a Digiducer (or any USB accelerometer) WAV recording.
// Runs in the phone's browser and in Node (for testing), so both give the same numbers.
//   AceVib.parseWav(arrayBuffer) -> { sr, x: Float64Array (first channel, -1..1) } | null if not plain WAV
//   AceVib.analyze(x, sr, { rpm, fsG, exact }) -> { seconds, overall, peakHz, oneXHz, twoXoverOneX, level, v1x, v2x, v120 }
//     peakHz: the biggest velocity line (as the spectrum chart shows); twoXoverOneX: 2x over 1x in velocity;
//     v1x, v2x, v120: those lines in in/s rms at their true height (read between the fine lines of the whole recording;
//     the fine lines tell 2x from 120 Hz apart). rpm is the nameplate speed (1x is searched from just under it to synchronous),
//     or with exact: true a speed measured in the reading (searched a few lines either side).
//   AceVib.pickChannel([ch0, ch1?]) -> { x, fsG, scale:'A'|'B'|null, chs, why } : works out which Digiducer channel is which
//     why (scale null only): 'one' one channel came in, 'copies' two copies of one, 'mismatch' two channels not in the 1.99 ratio
//   AceVib.limitsFor(machine) / AceVib.level5(overall, twoX, limits) -> 1 GOOD .. 5 CALL ACE on limits that follow machine size
//   AceVib.toWav(x, sr) -> ArrayBuffer (24-bit mono PCM), so a reading's recording can be kept
//   AceVib.analyzeAuto(x, sr, { rpm, fsG }) -> analyze(), but with no RPM it finds running speed in the reading
//     (rpmSource 'record' | 'reading' | 'none'; with 'none', 1x and 2x are left out rather than guessed; with 'reading',
//     2x over 1x is given as twoXInferred and twoXoverOneX is null, so a guessed speed never raises a grade).
//     A strong 2x or 3x is not taken for running speed: a clear line at exactly half or a third of it, at least 30% of it, is.
//     It also compares the level in 1 second blocks: steady false when the loudest block is over twice the quietest (machine started, stopped or changed);
//     when the machine was off only at the start or end, the overall is taken from the running part (used: [from, to] seconds).
//   AceVib.maybeStopped(x, sr, result) -> true when a reading looks like a machine that isn't running
// Method: fine lines from a Hann-window FFT of the whole recording (peaks, 1x, 2x, 120 Hz), acceleration -> velocity per line;
// overall velocity = in/s rms from 10 to 1000 Hz, averaged over half-second Hann segments (Welch). fsG = sensor full scale in g
// (Digiducer 333D06: channel A about 115.6 g, channel B about 58.1 g).
// Datasheet DS-0269 (333D05/333D06): channel A ±100 g pk, sensitivity 0.8647 % FSV/g (115.6 g full scale);
// channel B ±50 g pk, 1.7205 % FSV/g (58.1 g). Both channels carry the same signal, B at about 1.99 times A.
// Draft levels from the older ISO 10816-1 Class I (small motors), now replaced by ISO 20816-1: OK < 0.07, WATCH 0.07 to 0.18, ALERT > 0.18 in/s rms.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceVib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LIMITS = { warn: 0.07, alert: 0.18 };
  const MAX_N = 1 << 21;
  const FS = { A: 115.6, B: 58.1 }, RATIO = FS.A / FS.B;   // channel B reads about 1.99 times channel A
  // Size classes, in/s rms 10-1000 Hz, zone boundaries A/B, B/C, C/D.
  // Up to 20 HP (15 kW): ISO 10816-1 Class I, 0.71 / 1.8 / 4.5 mm/s (the check's original numbers).
  // Over 20 to 400 HP (15 to 300 kW): ISO 10816-3 Group 2, rigid support, 1.4 / 2.8 / 4.5 mm/s.
  // Over 400 HP (300 kW): ISO 10816-3 Group 1, rigid support, 2.3 / 4.5 / 7.1 mm/s.
  // ISO 10816-3 is now ISO 20816-3:2022. Flexible supports have higher limits and are not used here yet.
  const MM = 25.4;
  const CLASSES = {
    small: { name: 'Up to 20 HP (ISO 10816-1 Class I)', ab: 0.03, bc: 0.07, cd: 0.18 },
    mid: { name: '20 to 400 HP, rigid (ISO 10816-3 Group 2)', ab: 1.4 / MM, bc: 2.8 / MM, cd: 4.5 / MM },
    big: { name: 'Over 400 HP, rigid (ISO 10816-3 Group 1)', ab: 2.3 / MM, bc: 4.5 / MM, cd: 7.1 / MM }
  };   // about 2 minutes at 16 kHz; longer recordings use the first part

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
    const bps = fmt.bits / 8, frame = bps * fmt.ch, n = Math.floor(data.len / frame), x = new Float64Array(n), x2 = fmt.ch > 1 ? new Float64Array(n) : null;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < (x2 ? 2 : 1); c++) {
        const p = data.off + i * frame + c * bps, d = c ? x2 : x;
        if (fmt.code === 3) d[i] = bps === 8 ? v.getFloat64(p, true) : v.getFloat32(p, true);
        else if (bps === 2) d[i] = v.getInt16(p, true) / 32768;
        else if (bps === 3) { const b = v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16); d[i] = b / 8388608; }
        else if (bps === 4) d[i] = v.getInt32(p, true) / 2147483648;
        else if (bps === 1) d[i] = (v.getUint8(p) - 128) / 128;
        else return null;
      }
    }
    return { sr: fmt.sr, x, chs: x2 ? [x, x2] : [x] };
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

  // Hann window over the whole span, zero-padded to a power of two: fine lines for peaks, 1x, 2x and 120 Hz.
  function fineSpec(x0, sr) {
    const N = Math.min(x0.length, MAX_N);
    let mean = 0; for (let i = 0; i < N; i++) mean += x0[i]; mean /= N;
    let P = 1; while (P < N) P <<= 1;
    const re = new Float64Array(P), im = new Float64Array(P);
    let sw = 0;
    for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)); sw += w; re[i] = (x0[i] - mean) * w; }
    const xw = re.slice(0, N);   // the windowed samples, kept to read a line's true height between bins
    fft(re, im);
    const half = P >> 1, A = new Float64Array(half + 1);
    for (let k = 0; k <= half; k++) A[k] = Math.hypot(re[k], im[k]) * 2 / sw;   // peak amplitude, full-scale units
    return { N, P, df: sr / P, res: sr / N, half, A, xw, sw, sr };
  }
  // The windowed transform at any frequency (peak amplitude, full-scale units).
  function ampAt(F, f) {
    const th = 2 * Math.PI * f / F.sr, c = Math.cos(th), s = Math.sin(th), x = F.xw;
    let cr = 1, ci = 0, sr0 = 0, si0 = 0;
    for (let i = 0; i < x.length; i++) {
      sr0 += x[i] * cr; si0 -= x[i] * ci;
      const t = cr * c - ci * s; ci = cr * s + ci * c; cr = t;
      if ((i & 4095) === 4095) { const m = Math.hypot(cr, ci); cr /= m; ci /= m; }
    }
    return Math.hypot(sr0, si0) * 2 / F.sw;
  }
  // A line's true frequency and height: a parabola through the log heights of three lines gives the offset, then the
  // transform is read right there. A tone halfway between two lines otherwise reads up to 15% low.
  function refine(F, k) {
    if (!(k > 0)) return null;
    if (k >= F.half) return { f: k * F.df, a: F.A[k] };
    const l = Math.log(Math.max(F.A[k - 1], 1e-300)), m = Math.log(Math.max(F.A[k], 1e-300)), r = Math.log(Math.max(F.A[k + 1], 1e-300)), q = l - 2 * m + r;
    const d = q < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / q)) : 0, f = (k + d) * F.df;
    return { f, a: Math.max(F.A[k], ampAt(F, f)) };
  }
  const peakIn = (F, lo, hi) => { let b = -1; for (let k = Math.max(1, Math.ceil(lo / F.df)); k <= Math.min(F.half, Math.floor(hi / F.df)); k++) if (b < 0 || F.A[k] > F.A[b]) b = k; return b; };
  // Hann window's spectrum, normalised to 1 at its centre (u in lines of the window's own length).
  const hannW = u => { const a = Math.abs(u); if (a < 1e-9) return 1; if (Math.abs(a - 1) < 1e-9) return 0.5; return Math.sin(Math.PI * a) / (Math.PI * a * (1 - a * a)); };
  // Induction motors on 60 Hz (or 50 Hz) run a little under their synchronous speed.
  const SYNC = [60, 30, 20, 15, 12, 10, 50, 25, 50 / 3, 12.5];

  // Overall velocity, 10 to 1000 Hz, in/s rms: Welch's method. The span is cut into Hann segments of about half a second that overlap
  // by half, and their power is averaged, so every part of the reading counts about the same (one window over the whole
  // reading counts the middle about 2.7 times the ends, and a slow beat or a change in level read wrong).
  // A short segment blurs the band edges (a tone at 10.3 Hz spills below 10 Hz), so the edges are put back as sharp as the fine
  // lines have them: the fine lines say how much of the power the blurred edges keep, and the average is scaled by that.
  // For a steady signal this gives the same number as the fine lines; away from the edges the scale is 1.
  function welchOverall(x0, N, sr, G, F) {
    const L0 = Math.round(sr / 2), K = Math.max(1, Math.floor(2 * N / L0) - 1);
    const L = K === 1 ? N : 2 * Math.floor(N / (K + 1)), hop = K === 1 ? 0 : L >> 1;
    let Pw = 1; while (Pw < L) Pw <<= 1;
    const re = new Float64Array(Pw), im = new Float64Array(Pw), w = new Float64Array(L), dfw = sr / Pw;
    let sw = 0; for (let i = 0; i < L; i++) { w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (L - 1)); sw += w[i]; }
    const kw0 = Math.max(1, Math.ceil(10 / dfw)), kw1 = Math.min(Pw >> 1, Math.floor(1000 / dfw));
    let pw = 0;
    for (let s = 0, j = 0; j < K; j++, s += hop) {
      let mean = 0; for (let i = 0; i < L; i++) mean += x0[s + i]; mean /= L;
      re.fill(0); im.fill(0); for (let i = 0; i < L; i++) re[i] = (x0[s + i] - mean) * w[i];
      fft(re, im);
      for (let k = kw0; k <= kw1; k++) { const v = Math.hypot(re[k], im[k]) * 2 / sw * G / (2 * Math.PI * k * dfw); pw += v * v / 2; }
    }
    pw = pw / K * (L / Pw) / 1.5;
    // How much of a tone at f the segment average keeps in the band (velocity lines, as summed above).
    const span = 8 * sr / L, keeps = f => {
      let s = 0; for (let k = Math.max(kw0, Math.ceil((f - span) / dfw)); k <= Math.min(kw1, Math.floor((f + span) / dfw)); k++) { const g = hannW((k * dfw - f) * L / sr) * f / (k * dfw); s += g * g; }
      return s * (L / Pw) / 1.5;
    };
    const vp = k => { const v = F.A[k] * G / (2 * Math.PI * k * F.df); return v * v / 2; };
    let hard = 0, soft = 0;
    for (let k = Math.max(1, Math.floor((10 - span) / F.df)); k <= Math.min(F.half, Math.ceil((1000 + span) / F.df)); k++) {
      const f = k * F.df, p = vp(k); if (!(p > 0)) continue;
      if (f >= 10 - 1e-9 && k <= Math.floor(1000 / F.df)) hard += p;
      soft += p * keeps(f);
    }
    return Math.sqrt(pw * (soft > 0 ? hard / soft : 1));
  }

  function analyze(x0, sr, opts) {
    opts = opts || {};
    const rpm = Number(opts.rpm) > 0 ? Number(opts.rpm) : 1750, fsG = Number(opts.fsG) > 0 ? Number(opts.fsG) : 115.6;
    const N = Math.min(x0.length, MAX_N);
    if (N < sr) throw new Error('Recording is shorter than 1 second. Record at least 10 seconds.');
    const F = opts.fine && opts.fine.N === N && opts.fine.sr === sr ? opts.fine : fineSpec(x0, sr), df = F.df, A = F.A, half = F.half;
    const G = fsG * 386.09;   // g -> in/s^2
    let bestK = -1;
    const k0 = Math.ceil(10 / df), k1 = Math.min(half, Math.floor(1000 / df));
    for (let k = Math.max(1, k0); k <= k1; k++) if (bestK < 0 || A[k] / k > A[bestK] / bestK) bestK = k;   // biggest in velocity, as the spectrum shows it
    const overall = welchOverall(x0, N, sr, G, F);
    // 1x: the biggest line where running speed can be. A nameplate speed is the full-load speed: an induction motor runs from a
    // little under it (overload) up to its synchronous speed (it speeds up as the load drops), so the search runs from 98% of it to
    // just over synchronous. A synchronous speed typed in (1800 for a 1750 motor) is searched from 95%. A speed that is no motor's
    // (a VFD, a fan behind belts) is searched from 95% to 101%. A neighbour's line a few Hz away is then not taken for 1x.
    // A speed found in the reading (exact) is searched only a few lines either side.
    const f0 = rpm / 60, nb = Math.max(0.3, 3 * df);
    let lo, hi;
    if (opts.exact) { lo = f0 - nb; hi = f0 + nb; }
    else {
      const sy = SYNC.filter(s => f0 >= 0.94 * s && f0 <= s * 1.002).sort((a, b) => a - b)[0];
      if (sy) { lo = (Math.abs(f0 - sy) <= 0.002 * sy ? 0.95 : 0.98) * f0; hi = sy + 0.1; } else { lo = 0.95 * f0; hi = 1.01 * f0; }
      if (hi - lo < 2 * nb) { lo = Math.min(lo, f0 - nb); hi = Math.max(hi, f0 + nb); }
    }
    const k1x = peakIn(F, lo, hi), p1 = refine(F, k1x);
    // 2x sits at exactly twice the 1x found, so a narrow window keeps a 120 Hz electrical line next to it out.
    const p2 = p1 ? refine(F, peakIn(F, 2 * p1.f - nb, 2 * p1.f + nb)) : null, p120 = refine(F, peakIn(F, 120 - nb, 120 + nb));
    const velOf = p => (p ? p.a * G / (2 * Math.PI * p.f) : 0);   // in/s peak of one line, at its true height
    const ratio = p1 && p2 ? velOf(p2) / Math.max(velOf(p1), 1e-15) : null;   // velocity, as the spectrum shows it
    let level = overall > LIMITS.alert ? 'ALERT' : overall >= LIMITS.warn ? 'WATCH' : 'OK';
    // strong 2x: looseness, soft foot or misalignment. Only from a speed that was given: a found or guessed speed (opts.inferred) never raises it.
    if (level === 'OK' && ratio != null && ratio > 3 && !opts.inferred && Number(opts.rpm) > 0) level = 'WATCH';
    const r1 = v => Math.round(v * 10) / 10;
    const r4 = v => Math.round(v * 10000) / 10000;
    return { seconds: r1(N / sr), sr, overall: Math.round(overall * 1000) / 1000, peakHz: r1(bestK * df),
      oneXHz: p1 ? r1(p1.f) : null, twoXoverOneX: ratio == null ? null : r1(ratio), level, rpm, fsG,
      v1x: r4(velOf(p1) / Math.SQRT2), v2x: r4(velOf(p2) / Math.SQRT2), v120: r4(velOf(p120) / Math.SQRT2) };
  }

  // Plain-words reading of the pattern, for the tech and the report.
  function hint(r) {
    if (!r) return '';
    if (r.twoXoverOneX != null && r.twoXoverOneX > 3) return 'Strong 2x running speed: check base bolts, soft foot and alignment.';
    if (r.oneXHz && Math.abs(r.peakHz - r.oneXHz) < 1) return 'Largest peak at running speed: check balance and coupling.';
    if (r.level === 'OK') return 'Nothing stands out.';
    return 'Largest peak at ' + r.peakHz + ' Hz: compare with the next reading.';
  }

  // Size class from the machine record's HP. No HP: the small-machine limits, the strictest.
  function limitsFor(m) {
    const hp = Number(m && m.hp);
    const k = !(hp > 20) ? 'small' : hp <= 400 ? 'mid' : 'big', c = CLASSES[k];
    const cut = [c.ab, c.bc, Math.sqrt(c.bc * c.cd), c.cd].map(v => Math.round(v * 1000) / 1000);
    return { key: k, name: c.name, cuts: k === 'small' ? [0.03, 0.07, 0.11, 0.18] : cut };
  }
  // 1 GOOD under A/B, 2 OKAY under B/C, 3 WATCH IT in the lower half of zone C, 4 FIX SOON to C/D, 5 CALL ACE past it.
  // A strong 2x (over 3 times the 1x) is at least WATCH IT.
  function level5(overall, twoX, lim) {
    const v = Number(overall); if (!isFinite(v) || v < 0 || overall === '' || overall == null) return 0;
    const c = (lim && lim.cuts) || [0.03, 0.07, 0.11, 0.18];
    let l = v < c[0] ? 1 : v < c[1] ? 2 : v < c[2] ? 3 : v <= c[3] ? 4 : 5;
    if (twoX != null && Number(twoX) > 3) l = Math.max(l, 3);
    return l;
  }
  // The Digiducer sends the same signal on two channels, B about 1.99 times A. With both channels, tell them apart by size
  // and use B (finer steps) unless it hit the top, then A. One channel, or two copies of one: the scale can't be told.
  function pickChannel(chs) {
    const rms = x => { let m = 0; for (let i = 0; i < x.length; i++) m += x[i]; m /= x.length || 1; let s = 0; for (let i = 0; i < x.length; i++) s += (x[i] - m) * (x[i] - m); return Math.sqrt(s / (x.length || 1)); };
    const peak = x => { let p = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; } return p; };
    const out = { x: chs[0], fsG: null, scale: null, chs: chs.length, why: 'one' };
    if (chs.length < 2) return out;
    const r0 = rms(chs[0]), r1 = rms(chs[1]);
    if (!(r0 > 0 && r1 > 0)) { if (r1 > 0) out.x = chs[1]; return out; }   // one channel silent: use the one with signal
    const q = r1 / r0, near = (a, b) => Math.abs(a / b - 1) < 0.12;
    let a = -1, b = -1;
    if (near(q, RATIO)) { a = 0; b = 1; } else if (near(q, 1 / RATIO)) { a = 1; b = 0; }
    else {
      // B cut off at the top no longer reads 1.99 times A. When exactly one channel hits the top, the other one is A:
      // confirmed by the ratio on the samples the cut one still holds whole.
      const p0 = peak(chs[0]) >= 0.98, p1 = peak(chs[1]) >= 0.98;
      if (p0 !== p1) {
        const u = chs[p0 ? 1 : 0], c = chs[p0 ? 0 : 1]; let cu = 0, uu = 0;
        for (let i = 0; i < u.length && i < c.length; i++) if (Math.abs(c[i]) < 0.9) { cu += c[i] * u[i]; uu += u[i] * u[i]; }
        if (uu > 0 && near(cu / uu, RATIO)) return { x: u, fsG: FS.A, scale: 'A', chs: 2 };
        return { x: u, fsG: null, scale: null, chs: 2, why: 'mismatch' };
      }
      return Object.assign(out, { why: near(q, 1) ? 'copies' : 'mismatch' });
    }
    const useB = peak(chs[b]) < 0.98;
    // How alike the two channels are (correlation, 1 = the same signal). The Digiducer's two are one signal at two sizes (about
    // 0.99 and up); two microphones a few cm apart hear different sound, so a size ratio near 1.99 alone can pass by chance.
    // Kept with the reading for the analyst (Build 3.1.3); it does not change the grade yet.
    const corr = (u, w) => { const n = Math.min(u.length, w.length); let mu = 0, mw = 0; for (let i = 0; i < n; i++) { mu += u[i]; mw += w[i]; } mu /= n || 1; mw /= n || 1;
      let uw = 0, uu = 0, ww = 0; for (let i = 0; i < n; i++) { const du = u[i] - mu, dw = w[i] - mw; uw += du * dw; uu += du * du; ww += dw * dw; } return uu > 0 && ww > 0 ? uw / Math.sqrt(uu * ww) : null; };
    const c = corr(chs[a], chs[b]);
    return { x: chs[useB ? b : a], fsG: useB ? FS.B : FS.A, scale: useB ? 'B' : 'A', chs: 2, match: c == null ? null : Math.round(c * 1000) / 1000 };
  }
  // meta (optional): a JSON object kept in an 'acev' chunk after the samples; ordinary audio tools skip it.
  function toWav(x, sr, meta) {
    // RIFF chunks start on an even byte: an odd-length data chunk gets one pad byte, so the 'acev' chunk after it can be found.
    const n = x.length, pad = (n * 3) & 1, mj = meta ? new TextEncoder().encode(JSON.stringify(meta)) : null, ml = mj ? mj.length + (mj.length & 1) : 0;
    const buf = new ArrayBuffer(44 + n * 3 + pad + (mj ? 8 + ml : 0)), v = new DataView(buf);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 3 + pad + (mj ? 8 + ml : 0), true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 3, true); v.setUint16(32, 3, true); v.setUint16(34, 24, true);
    str(36, 'data'); v.setUint32(40, n * 3, true);
    for (let i = 0, o = 44; i < n; i++, o += 3) {
      const s = Math.max(-8388608, Math.min(8388607, Math.round(x[i] * 8388608)));
      v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255);
    }
    if (mj) { const o = 44 + n * 3 + pad; str(o, 'acev'); v.setUint32(o + 4, mj.length, true); new Uint8Array(buf, o + 8, mj.length).set(mj); }
    return buf;
  }
  // The 'acev' JSON chunk of a WAV this page wrote, or null.
  function readMeta(buf) {
    const v = new DataView(buf), tag = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (buf.byteLength < 12 || tag(0) !== 'RIFF') return null;
    for (let o = 12; o + 8 <= buf.byteLength;) {
      const id = tag(o), size = v.getUint32(o + 4, true);
      if (id === 'acev') { try { return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, o + 8, Math.min(size, buf.byteLength - o - 8)))); } catch (e) { return null; } }
      o += 8 + size + (size & 1);
    }
    return null;
  }

  // Low-frequency velocity lines (5 to 125 Hz): the biggest one and how far it stands above the floor there.
  function lowLines(x0, sr) {
    let N = 1; while (N * 2 <= Math.min(x0.length, 1 << 18)) N *= 2;
    const re = new Float64Array(N), im = new Float64Array(N); let mean = 0;
    for (let i = 0; i < N; i++) mean += x0[i]; mean /= N;
    for (let i = 0; i < N; i++) re[i] = (x0[i] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
    fft(re, im);
    const df = sr / N, k1 = Math.min(N >> 1, Math.floor(130 / df)), a = new Float64Array(k1 + 1);
    for (let k = 1; k <= k1; k++) a[k] = Math.hypot(re[k], im[k]) / (k * df);
    // A line counts by how far it stands above its own neighbours (4 Hz either side), so the 1/f rise of noise doesn't look like one.
    const w = Math.max(3, Math.round(4 / df)), near = Math.max(1, Math.round(0.6 / df));
    const promAt = k => { const nb = []; for (let j = Math.max(1, k - w); j <= Math.min(k1, k + w); j++) if (Math.abs(j - k) > near) nb.push(a[j]);
      nb.sort((p, q) => p - q); return a[k] / (nb[nb.length >> 1] || 1e-30); };
    let best = -1, bestV = 0, prom = 0;
    for (let k = Math.ceil(10 / df); k <= Math.min(k1 - w, Math.floor(125 / df)); k++) {
      if (a[k] < a[k - 1] || a[k] < a[k + 1]) continue;
      const pr = promAt(k);
      if (pr >= 6 && a[k] > bestV) { bestV = a[k]; best = k; prom = pr; }
      else if (best < 0 && pr > prom) prom = pr;
    }
    // How far the line at f stands above its neighbours (the best of the lines next to f).
    const promNear = f => { const k = Math.round(f / df); let p = 0; for (let j = Math.max(1, k - 1); j <= Math.min(k1 - 1, k + 1); j++) p = Math.max(p, promAt(j)); return p; };
    return { peakHz: best > 0 ? best * df : null, prominence: prom, amp: bestV, df, promNear };
  }
  // Induction motors on 60 Hz run a little under 1200, 1800 or 3600 RPM (up to about 5% slip).
  const SLIP = [[19, 20], [28.5, 30], [57, 60]], inSlip = f => SLIP.some(([a, b]) => f >= a && f <= b);
  // The biggest true peak (higher than the lines either side) within tol Hz of f on the fine lines, or -1. A line at the
  // edge of the search that is only the slope of a bigger peak outside it is not a peak.
  const localPeak = (F, f, tol) => { let b = -1; for (let k = Math.max(2, Math.ceil((f - tol) / F.df)); k <= Math.min(F.half - 1, Math.floor((f + tol) / F.df)); k++)
    if (F.A[k] >= F.A[k - 1] && F.A[k] >= F.A[k + 1] && (b < 0 || F.A[k] > F.A[b])) b = k; return b; };
  // Running speed from the reading. The biggest line may be 2x (misalignment on a 4-pole motor) or 3x (a 6-pole motor). A line
  // at exactly half or a third of it (within one fine line of the whole recording, both read at their true frequency), also in a
  // slip window, standing clear of its neighbours and at least 30% of the biggest line, is running speed. A small line right there
  // could be either, so the speed is left unknown. A line that is near but not exactly there (another machine's speed) is ignored.
  function speedFrom(x, sr, F) {
    const L = lowLines(x, sr);
    if (!(L.peakHz && L.prominence >= 6 && inSlip(L.peakHz))) return 0;
    F = F || fineSpec(x, sr);
    const top = refine(F, peakIn(F, L.peakHz - 1.5 * L.df, L.peakHz + 1.5 * L.df)); if (!top) return 0;
    const f = top.f, vel = p => p.a / p.f;
    for (const d of [2, 3]) {
      if (!inSlip(f / d)) continue;
      const s = refine(F, localPeak(F, f / d, 2 * F.res));
      if (!s || Math.abs(s.f - f / d) > F.res) continue;
      const pr = L.promNear(s.f);
      if (pr >= 6 && vel(s) >= 0.3 * vel(top)) return Math.round(s.f * 10) / 10;
      if (pr >= 4) return 0;
    }
    return Math.round(f * 10) / 10;
  }
  // Running speed (Build 3.3): a speed typed for this shaft (tach or strobe, o.typedRpm) wins. Otherwise the recording is read for
  // its own running speed: a line at the nameplate speed agrees with it (graded as before); a clear line elsewhere (a drive, or a
  // wrong nameplate) is used and called found; nothing clear is called unclear and no speed is guessed. A 2x over 1x is part of
  // the grade only with a typed speed or one that agrees with the nameplate; otherwise it is kept as twoXInferred.
  // o.shaft 'driven': the spot is on the driven side of a belt (fan bearings), so the motor's nameplate is not its speed.
  function autoCore(x, sr, o) {
    if (Number(o.typedRpm) > 0) return Object.assign(analyze(x, sr, { fsG: o.fsG, rpm: Number(o.typedRpm), exact: true }), { rpmSource: 'typed', speed: { hz: Math.round(Number(o.typedRpm) / 60 * 100) / 100, how: 'typed' } });
    const np = Number(o.rpm) > 0 && o.shaft !== 'driven' ? Number(o.rpm) : 0;
    if (np && x.length >= sr) {
      const s = findSpeed(x, sr, { nameplateHz: np / 60 });
      if (s.how === 'agrees') return Object.assign(analyze(x, sr, o), { rpmSource: 'record', speed: s });
      const F = fineSpec(x, sr);
      if (s.how === 'found') {
        const r = analyze(x, sr, { fsG: o.fsG, rpm: s.hz * 60, exact: true, fine: F, inferred: true });
        return Object.assign(r, { twoXInferred: r.twoXoverOneX, twoXoverOneX: null, rpmSource: 'found', nameplateRpm: np, speed: s });
      }
      const r = analyze(x, sr, { fsG: o.fsG, rpm: 1750, fine: F, inferred: true });
      return Object.assign(r, { rpm: null, oneXHz: null, twoXoverOneX: null, v1x: null, v2x: null, rpmSource: 'unclear', nameplateRpm: np, speed: s });
    }
    if (Number(o.rpm) > 0 && o.shaft !== 'driven') return Object.assign(analyze(x, sr, o), { rpmSource: 'record' });
    if (o.shaft === 'driven' && x.length >= sr) {
      const s = findSpeed(x, sr, {}), F = fineSpec(x, sr);
      if (s.hz) { const r = analyze(x, sr, { fsG: o.fsG, rpm: s.hz * 60, exact: true, fine: F, inferred: true });
        return Object.assign(r, { twoXInferred: r.twoXoverOneX, twoXoverOneX: null, rpmSource: 'found', speed: s }); }
      const r = analyze(x, sr, { fsG: o.fsG, rpm: 1750, fine: F, inferred: true });
      return Object.assign(r, { rpm: null, oneXHz: null, twoXoverOneX: null, v1x: null, v2x: null, rpmSource: 'unclear', speed: s });
    }
    const F = x.length >= sr ? fineSpec(x, sr) : null, f = F ? speedFrom(x, sr, F) : 0;
    if (f) {
      // A 2x over 1x from a speed found in the reading is kept as twoXInferred, not twoXoverOneX, so it never raises a grade.
      const r = analyze(x, sr, { fsG: o.fsG, rpm: f * 60, exact: true, fine: F, inferred: true });
      return Object.assign(r, { twoXInferred: r.twoXoverOneX, twoXoverOneX: null, rpmSource: 'reading' });
    }
    const r = analyze(x, sr, { fsG: o.fsG, rpm: 1750, fine: F, inferred: true });
    return Object.assign(r, { rpm: null, oneXHz: null, twoXoverOneX: null, v1x: null, v2x: null, rpmSource: 'none' });
  }
  // Overall velocity (in/s rms, 10 to 1000 Hz) in each whole second of the recording.
  function blockLevels(x, sr, fsG) {
    const n = Math.floor(sr), nb = Math.floor(Math.min(x.length, MAX_N) / n); if (nb < 3) return null;
    let P = 1; while (P < n) P <<= 1;
    const re = new Float64Array(P), im = new Float64Array(P), w = new Float64Array(n), G = fsG * 386.09, df = sr / P, out = [];
    let sw = 0; for (let i = 0; i < n; i++) { w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); sw += w[i]; }
    const k0 = Math.max(1, Math.ceil(10 / df)), k1 = Math.min(P >> 1, Math.floor(1000 / df));
    for (let b = 0; b < nb; b++) {
      let mean = 0; for (let i = 0; i < n; i++) mean += x[b * n + i]; mean /= n;
      re.fill(0); im.fill(0); for (let i = 0; i < n; i++) re[i] = (x[b * n + i] - mean) * w[i];
      fft(re, im); let pw = 0;
      for (let k = k0; k <= k1; k++) { const v = Math.hypot(re[k], im[k]) * 2 / sw * G / (2 * Math.PI * k * df); pw += v * v / 2; }
      out.push(Math.sqrt(pw * (n / P) / 1.5));
    }
    return out;
  }
  // ---------- dropped audio ----------
  // A stalled input (a busy phone, a loose plug) hands over buffers of exact zeros, or holds the last sample, for a while. Real
  // vibration never repeats one 24-bit (or 16-bit) value for 2 ms, so a run of identical samples that long is a gap, not a reading.
  // Runs at full scale are clipping, not gaps (the page warns about clipping on its own).
  // -> { gaps: [[from, to)] sample ranges, missing: fraction of the recording in gaps, inner: interior gap samples, edge: at the start or end }
  function dropouts(x, sr) {
    const n = x.length, minRun = Math.max(32, Math.round(0.002 * sr)), gaps = [];
    let i = 0;
    while (i < n) {
      let j = i + 1; const v = x[i];
      while (j < n && x[j] === v) j++;
      if (j - i >= minRun && Math.abs(v) < 0.98) gaps.push([i, j]);
      i = j;
    }
    let miss = 0, inner = 0; gaps.forEach(([a, b]) => { miss += b - a; if (a > 0 && b < n) inner += b - a; });
    return { gaps, missing: n ? miss / n : 0, inner: n ? inner / n : 0, edge: gaps.some(([a, b]) => a === 0 || b === n) };
  }
  // The stretches between gaps, each trimmed by 5 ms either side (a filter rings after a step), longest first: [[from, to)].
  function cleanParts(x, sr, d) {
    const pad = Math.round(0.005 * sr), out = []; let at = 0;
    (d || dropouts(x, sr)).gaps.concat([[x.length, x.length]]).forEach(([a, b]) => {
      const s = at === 0 ? 0 : at + pad, e = a === x.length ? a : a - pad;
      if (e - s > 0) out.push([s, e]); at = b;
    });
    return out.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
  }
  // Knock score: kurtosis of the signal above 1 kHz in quarter-second blocks, the median of them (so one bump doesn't count);
  // about 3 for a smooth machine, higher with sharp impacts (worn bearings, loose parts). Gaps are left out: each clean stretch
  // is filtered on its own and only whole blocks of clean samples count, so a dropout's edges never read as impacts.
  // -> { score, blocks, missing, incomplete }. incomplete: under 1 s of clean blocks, or over 30% of the recording missing:
  // the score then says nothing (3), and the reading should not be diagnosed from it.
  function knock(x, sr) {
    const d = dropouts(x, sr), fc = Math.min(1000, sr / 4), w0 = 2 * Math.PI * fc / sr, c = Math.cos(w0), a = Math.sin(w0) / Math.SQRT2;
    const b0 = (1 + c) / 2, b1 = -(1 + c), a0 = 1 + a, a1 = -2 * c, a2 = 1 - a, n = Math.round(sr / 4), ks = [];
    const parts = d.gaps.length ? cleanParts(x, sr, d).sort((p, q) => p[0] - q[0]) : [[0, x.length]];
    parts.forEach(([s0, e0]) => {
      const y = new Float64Array(e0 - s0); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = s0; i < e0; i++) { const v = (b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i - s0] = v; }
      // a part that starts after a gap: the filter's own start-up is left out too
      const skip = s0 > 0 ? Math.min(y.length, Math.round(0.005 * sr)) : 0;
      for (let s = skip; s + n <= y.length; s += n) {
        let m = 0; for (let i = s; i < s + n; i++) m += y[i]; m /= n;
        let m2 = 0, m4 = 0; for (let i = s; i < s + n; i++) { const dd = y[i] - m, d2 = dd * dd; m2 += d2; m4 += d2 * d2; } m2 /= n; m4 /= n;
        ks.push(m2 > 0 ? m4 / (m2 * m2) : 3);
      }
    });
    ks.sort((p, q) => p - q);
    const incomplete = d.gaps.length > 0 && (ks.length < 4 || d.missing > 0.3) && d.missing < 0.95;
    return { score: !incomplete && ks.length ? ks[ks.length >> 1] : 3, blocks: ks.length, missing: d.missing, incomplete };
  }
  const impactScore = (x, sr) => knock(x, sr).score;

  // Gaps inside the recording (not at its start or end, which the steadiness check below already handles): the reading is
  // taken from the longest clean stretch (used: [from, to] seconds), and dropout says how much was missing (under 1% missing: the
  // whole recording, the gap only noted). Under 3 s clean, or over
  // 30% missing: incomplete true, and the reading is not graded or diagnosed (the page shows "incomplete, record again").
  // A recording with no gaps inside is read exactly as before.
  function analyzeAuto(x, sr, o) {
    o = o || {};
    const d = sr >= 1000 ? dropouts(x, sr) : null;
    if (d && d.inner > 0 && d.missing < 0.95) {
      // Under 1% missing (a buffer or two lost): the whole recording is read, the gap only noted.
      if (d.missing <= 0.01) return Object.assign(analyzeAutoClean(x, sr, o), { dropout: { missing: Math.round(d.missing * 1000) / 1000, gaps: d.gaps.length, seconds: Math.round(d.missing * x.length / sr * 100) / 100 } });
      const [a, b] = cleanParts(x, sr, d)[0] || [0, x.length], clean = b - a, cut = x.subarray ? x.subarray(a, b) : x.slice(a, b);
      const incomplete = clean < 3 * sr || d.missing > 0.3;
      const r = analyzeAutoClean(clean >= sr ? cut : x, sr, o);   // under 1 s clean: numbers from the whole recording, only so the fields exist
      if (clean >= sr) r.used = r.used ? [Math.round((a / sr + r.used[0]) * 10) / 10, Math.round((a / sr + r.used[1]) * 10) / 10] : [Math.round(a / sr * 10) / 10, Math.round(b / sr * 10) / 10];
      r.dropout = { missing: Math.round(d.missing * 1000) / 1000, gaps: d.gaps.length, seconds: Math.round(d.missing * x.length / sr * 100) / 100 };
      if (incomplete) r.incomplete = true;
      return r;
    }
    return analyzeAutoClean(x, sr, o);
  }
  function analyzeAutoClean(x, sr, o) {
    const fsG = Number(o.fsG) > 0 ? Number(o.fsG) : 115.6, lv = sr >= 1000 ? blockLevels(x, sr, fsG) : null;
    let st = null;
    if (lv) {
      const mx = Math.max(...lv), mn = Math.min(...lv);
      if (mx >= 0.01 && mx > 2 * mn) {
        st = { steady: false, blocks: lv.map(v => Math.round(v * 1000) / 1000) };
        // Off only at the start or the end (machine started or stopped part way): read the running part, if 3 s or more.
        let i0 = lv.findIndex(v => v >= 0.75 * mx), i1 = lv.length - 1; while (lv[i1] < 0.75 * mx) i1--;
        if (i1 - i0 >= 2 && lv.slice(i0, i1 + 1).every(v => v >= 0.5 * mx) && (i0 > 0 || i1 < lv.length - 1)) {
          const n = Math.floor(sr), a = i0 * n, b = i1 === lv.length - 1 ? x.length : (i1 + 1) * n;
          st.used = [i0, Math.round(b / sr * 10) / 10]; x = x.subarray ? x.subarray(a, b) : x.slice(a, b);
        }
      }
    }
    const r = autoCore(x, sr, o);
    return st ? Object.assign(r, st) : Object.assign(r, { steady: true });
  }
  // A stopped machine reads very low with no running-speed line, or almost nothing at all (a neighbour's line can come
  // through the floor). Such a reading is not graded GOOD: the page asks first.
  function maybeStopped(x, sr, r) {
    if (!r || !(r.overall < 0.03)) return false;
    if (r.overall < 0.01) return true;
    return lowLines(x, sr).prominence < 6;
  }

  // Velocity rms from 2 to 10 Hz (in/s), below the band the grade covers, and its biggest line (the vibration check's slowBand).
  function slowBand(x, sr, fsG) {
    let N = 1; while (N * 2 <= Math.min(x.length, 1 << 18)) N *= 2; if (N < 4 * sr) return null;
    const re = new Float64Array(N), im = new Float64Array(N); let m = 0; for (let i = 0; i < N; i++) m += x[i]; m /= N;
    for (let i = 0; i < N; i++) re[i] = (x[i] - m) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
    fft(re, im); const df = sr / N, G = (Number(fsG) || 115.6) * 386.09; let p = 0, best = 0, bf = 0;
    for (let k = Math.ceil(2 / df); k <= Math.floor(10 / df); k++) { const v = Math.hypot(re[k], im[k]) * 4 / N * G / (2 * Math.PI * k * df); p += v * v / 2; if (v > best) { best = v; bf = k * df; } }
    return { v: Math.round(Math.sqrt(p / 1.5) * 1000) / 1000, f: Math.round(bf * 10) / 10 };
  }

  // One channel can't tell its scale. A full scale found for this phone in a side-by-side check is kept here; without one the reading is unconfirmed.
  // ---------- Build 3.3: running speed from the recording, and an early bearing check ----------
  // Velocity lines 5 to 125 Hz that stand clear of their neighbours (4 Hz either side): [f, velocity, prominence], strongest first.
  function lowPeaks(x0, sr) {
    let N = 1; while (N * 2 <= Math.min(x0.length, 1 << 18)) N *= 2;
    const re = new Float64Array(N), im = new Float64Array(N); let mean = 0;
    for (let i = 0; i < N; i++) mean += x0[i]; mean /= N;
    for (let i = 0; i < N; i++) re[i] = (x0[i] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
    fft(re, im);
    const df = sr / N, k1 = Math.min(N >> 1, Math.floor(130 / df)), a = new Float64Array(k1 + 1);
    for (let k = 1; k <= k1; k++) a[k] = Math.hypot(re[k], im[k]) / (k * df);
    const w = Math.max(3, Math.round(4 / df)), near = Math.max(1, Math.round(0.6 / df));
    const promAt = k => { const nb = []; for (let j = Math.max(1, k - w); j <= Math.min(k1, k + w); j++) if (Math.abs(j - k) > near) nb.push(a[j]); nb.sort((p, q) => p - q); return a[k] / (nb[nb.length >> 1] || 1e-30); };
    const out = []; let tot = 0;
    for (let k = Math.ceil(5 / df); k <= Math.min(k1 - w, Math.floor(125 / df)); k++) { tot += a[k] * a[k]; if (a[k] < a[k - 1] || a[k] < a[k + 1]) continue; const p = promAt(k); if (p >= 4) out.push([k * df, a[k], p]); }
    out.sort((p, q) => q[1] - p[1]);
    return { peaks: out, df, promNear: f => { const k = Math.round(f / df); let p = 0; for (let j = Math.max(1, k - 1); j <= Math.min(k1 - w, k + 1); j++) p = Math.max(p, promAt(j)); return p; } };
  }
  const isLine = f => Math.abs(f - 60) < 0.15 || Math.abs(f - 120) < 0.3;   // the 60 Hz supply and twice it (a 2-pole motor runs just under 60)
  // Running speed from the recording itself. o.nameplateHz: the nameplate speed of the shaft this spot is on (null when unknown,
  // as on the fan side of a belt drive). Returns { hz, how }: how 'agrees' (a line at the nameplate speed, within slip),
  // 'found' (a clear line elsewhere: a drive or a wrong nameplate), or 'unclear' (hz null: no line stands out, so no guess).
  function findSpeed(x, sr, o) {
    o = o || {};
    if (!(x && x.length >= sr)) return { hz: null, how: 'unclear', why: 'short' };
    const L = lowPeaks(x, sr), P = L.peaks.filter(p => !isLine(p[0]) && p[2] >= 6);
    if (!P.length) return { hz: null, how: 'unclear', why: 'no line' };
    const F = fineSpec(x, sr), exact = f => { const t = refine(F, localPeak(F, f, 2 * L.df)); return t ? Math.round(t.f * 100) / 100 : Math.round(f * 100) / 100; };
    const top = P[0], N = Number(o.nameplateHz) > 0 ? Number(o.nameplateHz) : null;
    // A line at half or a third of the candidate that is clearly there means the candidate may be 2x or 3x: no guess.
    const sub = f => [2, 3].some(d => { const g = L.peaks.find(p => Math.abs(p[0] - f / d) < 1.5 * L.df); return g && g[2] >= 6 && g[1] >= 0.3 * top[1] && f / d >= 5; });
    if (N) {
      const inNp = P.filter(p => p[0] >= 0.35 * N && p[0] <= 1.02 * N);
      const agree = inNp.find(p => p[0] >= 0.93 * N);   // the nameplate confirms a clear line in its slip window, however small
      if (agree && !sub(agree[0])) return { hz: exact(agree[0]), how: 'agrees', nameplateHz: N };
      if (agree) return { hz: null, how: 'unclear', nameplateHz: N, why: 'a line at half of it: the nameplate may be wrong' };
      const c = inNp[0];
      if (c && c[2] >= 8 && c[1] >= 0.5 * top[1] && !sub(c[0])) return { hz: exact(c[0]), how: 'found', nameplateHz: N };
      return { hz: null, how: 'unclear', nameplateHz: N, why: c ? 'weak' : 'none near nameplate' };
    }
    if (top[2] >= 10 && !sub(top[0]) && (P.length < 2 || top[1] >= 2 * P[1][1] || L.promNear(2 * top[0]) >= 4)) return { hz: exact(top[0]), how: 'found' };
    return { hz: null, how: 'unclear', why: 'no clear line' };
  }
  // Envelope spectrum of the 2 to 8 kHz band (as the sample rate allows), 0 to 900 Hz, plus the band's rms acceleration (g).
  function envelopeSpec(x, sr, fsG) {
    const N = Math.min(x.length, MAX_N); let P = 1; while (P < N) P <<= 1;
    const re = new Float64Array(P), im = new Float64Array(P); let mean = 0; for (let i = 0; i < N; i++) mean += x[i]; mean /= N;
    for (let i = 0; i < N; i++) re[i] = x[i] - mean;
    fft(re, im);
    const df = sr / P, half = P >> 1, hi = Math.min(8000, sr * 0.45), lo = Math.min(2000, hi - 1000);
    if (lo < 500) return null;
    let pw = 0; for (let k = Math.ceil(1000 / df); k <= Math.min(half - 1, Math.floor(hi / df)); k++) pw += re[k] * re[k] + im[k] * im[k];
    const g = Math.sqrt(2 * pw / (N * P)) * fsG, edge = 0.1 * (hi - lo);
    for (let k = 0; k < P; k++) { const f = k * df; let m = 0; if (k <= half && f >= lo && f <= hi) m = f < lo + edge ? 0.5 - 0.5 * Math.cos(Math.PI * (f - lo) / edge) : f > hi - edge ? 0.5 - 0.5 * Math.cos(Math.PI * (hi - f) / edge) : 1;
      const r0 = re[k], i0 = im[k]; re[k] = 2 * m * r0; im[k] = -2 * m * i0; }
    fft(re, im);   // conjugated input: a forward transform gives the inverse (the analytic signal, conjugated)
    const D = Math.max(1, Math.floor(sr / 2000)), M = Math.floor(N / D), e = new Float64Array(M);
    for (let j = 0; j < M; j++) { let s = 0; for (let i = j * D; i < (j + 1) * D; i++) s += Math.hypot(re[i], im[i]); e[j] = s / D / P * fsG; }
    let Q = 1; while (Q < M) Q <<= 1; const er = new Float64Array(Q), ei = new Float64Array(Q); let em = 0; for (let j = 0; j < M; j++) em += e[j]; em /= M;
    let sw = 0; for (let j = 0; j < M; j++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * j / (M - 1)); sw += w; er[j] = (e[j] - em) * w; }
    fft(er, ei); const edf = sr / D / Q, K = Math.floor(Math.min(900, 0.45 * sr / D) / edf), A = new Float64Array(K + 1);
    for (let k = 1; k <= K; k++) A[k] = Math.hypot(er[k], ei[k]) * 2 / sw;
    return { A, df: edf, g, lo, hi };
  }
  // Early bearing check (not part of the grade). A bearing with a damaged race or ball hits it at an even rate that is not a
  // whole multiple of running speed: the envelope spectrum then shows a family of evenly spaced lines. oneXHz: running speed
  // (found or typed; null when unknown, then the biggest low velocity line stands in for it, so a 1x family is never called a
  // bearing). Returns { found, f0, lines, top, order, g, why }. found needs 4 or more members of one family standing out (all that fit
  // below 900 Hz, at least 3, for a high one), one of them 20 or more times its neighbours: tuned on one site's recordings, so it is an early check.
  function bearingCheck(x, sr, fsG, oneXHz) {
    const S = sr >= 8000 && x && x.length >= 2 * sr ? envelopeSpec(x, sr, fsG) : null;
    if (!S) return { found: false, why: 'short' };
    const { A, df } = S, K = A.length - 1, w = Math.round(5 / df), near = Math.max(2, Math.round(0.6 / df));
    const prom = k => { const nb = []; for (let j = Math.max(1, k - w); j <= Math.min(K, k + w); j++) if (Math.abs(j - k) > near) nb.push(A[j]); nb.sort((p, q) => p - q); return A[k] / (nb[nb.length >> 1] || 1e-30); };
    const pkNear = (f, tol) => { let b = -1; for (let k = Math.max(2, Math.floor((f - tol) / df)); k <= Math.min(K - 1, Math.ceil((f + tol) / df)); k++) if (A[k] >= A[k - 1] && A[k] >= A[k + 1] && (b < 0 || A[k] > A[b])) b = k; return b; };
    let ref = Number(oneXHz) > 0 ? Number(oneXHz) : null;
    if (!ref) { const L = lowPeaks(x, sr), p = L.peaks.find(q => !isLine(q[0]) && q[2] >= 6); ref = p ? p[0] : null; }
    const sync = f => ref && [f / ref, ref / f].some(r => r >= 0.97 && Math.abs(r - Math.round(r)) < 0.03 * Math.max(1, Math.round(r) / 2));
    // Lines tied to the 60 Hz supply (120 Hz and its multiples or parts) are electrical, not a bearing.
    const lineRel = f => isLine(f) || [120, 60].some(Lf => { const r = Lf / f, q = f / Lf; return (f >= 15 && Math.abs(r - Math.round(r)) < 0.01 && Math.round(r) <= 8) || (q >= 1 && Math.abs(q - Math.round(q)) < 0.006 * Math.round(q)); });
    let best = null;
    for (let k = Math.ceil(5 / df); k <= Math.floor(260 / df); k++) {
      if (!(A[k] >= A[k - 1] && A[k] >= A[k + 1])) continue;
      const p0 = prom(k); if (p0 < 8) continue;
      const f0 = k * df; if (sync(f0) || lineRel(f0)) continue;
      const lines = [];
      for (let h = 1; h <= 10 && h * f0 < 0.98 * K * df; h++) { const j = pkNear(h * f0, Math.max(0.25, 0.004 * h * f0)); const p = j > 0 ? prom(j) : 0; if (p >= 4) lines.push({ h, f: Math.round(j * df * 100) / 100, p: Math.round(p * 10) / 10 }); }
      const c = { f0: Math.round(f0 * 100) / 100, lines, top: lines.reduce((a, b) => (b.p > a.p ? b : a), lines[0]) };
      if (!best || lines.length > best.lines.length || (lines.length === best.lines.length && c.top.p > best.top.p)) best = c;
    }
    const g = Math.round(S.g * 100) / 100;
    if (!best) return { found: false, g, ref };
    const can = Math.min(5, Math.floor(0.98 * K * df / best.f0));   // a family of high lines has room for fewer members below the top
    const found = can >= 3 && best.lines.length >= (can >= 5 ? 4 : can) && best.top.p >= 20;
    // The line to name: the lowest member nearly as clear as the clearest (a race's own rate, not one of its multiples).
    const main = best.lines.filter(l => l.p >= 0.6 * best.top.p).sort((a, b) => a.f - b.f)[0] || best.top;
    return { found, f0: best.f0, lines: best.lines, top: main.f, topP: best.top.p, order: ref ? Math.round(main.f / ref * 100) / 100 : null, refHz: ref, g };
  }
  // Which shaft a spot is on: 'driven' for the fan or pulley side of a belt-driven machine (its bearings turn at the fan's speed,
  // not the motor's), otherwise 'motor'. A spot can say so itself (spot.shaft).
  function shaftOf(m, spot) {
    if (spot && (spot.shaft === 'driven' || spot.shaft === 'motor')) return spot.shaft;
    const belt = /belt/i.test(String((m && m.type) || '')), nm = String((spot && spot.name) || '');
    return belt && /fan|pulley|blower|driven|jack ?shaft/i.test(nm) && !/motor/i.test(nm) ? 'driven' : 'motor';
  }
  // The speed typed for that shaft (tach or strobe), if any: the motor's measured speed, or the fan's on a belt drive.
  const typedRpmOf = (m, spot) => { const v = Number(m && (shaftOf(m, spot) === 'driven' ? m.fanRpm : m.runRpm)); return v > 0 ? v : null; };
  function phoneScale() { try { const v = Number(localStorage.getItem('ace-vib-one-channel-fs')); return v > 0 ? v : null; } catch (e) { return null; } }

  return { parseWav, analyze, hint, LIMITS, FS, limitsFor, level5, pickChannel, toWav, readMeta, analyzeAuto, maybeStopped, fft, dropouts, knock, impactScore, slowBand, phoneScale, findSpeed, bearingCheck, envelopeSpec, shaftOf, typedRpmOf };
});
