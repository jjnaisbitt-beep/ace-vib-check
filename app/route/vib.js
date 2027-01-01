// Vibration reading from a Digiducer (or any USB accelerometer) WAV recording.
// Runs in the phone's browser and in Node (for testing), so both give the same numbers.
//   AceVib.parseWav(arrayBuffer) -> { sr, x: Float64Array (first channel, -1..1) } | null if not plain WAV
//   AceVib.analyze(x, sr, { rpm, fsG, exact }) -> { seconds, overall, peakHz, oneXHz, twoXoverOneX, level, v1x, v2x, v120, vHalf }
//     peakHz: the biggest velocity line (as the spectrum chart shows); twoXoverOneX: 2x over 1x in velocity;
//     v1x, v2x, v120: those lines in in/s rms at their true height (read between the fine lines of the whole recording;
//     the fine lines tell 2x from 120 Hz apart). rpm is the nameplate speed (1x is searched from just under it to synchronous),
//     or with exact: true a speed measured in the reading (searched a few lines either side).
//   AceVib.pickChannel([ch0, ch1?]) -> { x, fsG, scale:'A'|'B'|null, chs, why } : works out which Digiducer channel is which
//     why (scale null only): 'one' one channel came in, 'copies' two copies of one, 'mismatch' two channels not in the 1.99 ratio
//   AceVib.limitsFor(machine) / AceVib.level5(overall, twoX, limits) -> 1 GOOD .. 5 CALL ACE on limits that follow machine size
//   AceVib.toWav(x, sr) -> ArrayBuffer (24-bit mono PCM), so a reading's recording can be kept
//   AceVib.analyzeAuto(x, sr, { rpm, fsG }) -> analyze(), but with no RPM it finds running speed in the reading
//     (rpmSource 'record' | 'reading' | 'found' | 'unclear' | 'none'; with 'none' or 'unclear', 1x and 2x are left out rather than guessed; with
//     'reading' or 'found', 2x over 1x is given as twoXInferred and twoXoverOneX is null, so a guessed speed never raises a grade).
//     With no slip-window line, a harmonic comb (combSpeed) may find it: rpmSource 'found', speed { hz, how:'found', by:'comb', n }.
//   AceVib.cantTell(r, m, spot) -> one plain sentence on why the app can't say more about a reading, or '' (cantTellWhy: the codes).
//     A strong 2x or 3x is not taken for running speed: a clear line at exactly half or a third of it, at least 30% of it, is.
//     It also compares the level in 1 second blocks: steady false when the loudest block is over twice the quietest (machine started, stopped or changed);
//     when the machine was off only at the start or end, the overall is taken from the running part (used: [from, to] seconds).
//     o.typedRpm: a tach or strobe speed for this shaft, used only when typed the same day (typedRpmOf(m, spot, t)); o.typedOld: one
//     from another day or with no date ({ rpm, t }), not used: the result keeps it as typedOld and typedOldSay(r) gives the note.
//   AceVib.maybeStopped(x, sr, result) -> true when a reading looks like a machine that isn't running
//   AceVib.bearingCheck(x, sr, fsG, oneXHz, o) -> the early bearing check; found false with why 'short' (under 5 s), 'clip' or 'dropout'
//     when the recording can't carry it; o.belt (beltInfo(m, spot), belt drives) tells a belt family from a bearing (out.belt, why 'belt').
//   AceVib.patternSure({ code, pct, next, speed, dir, type }) -> { sure 'likely' | 'possible', why, settle }; sureSay(s) -> its words.
// Method: fine lines from a Hann-window FFT of the whole recording (peaks, 1x, 2x, 120 Hz), acceleration -> velocity per line;
// overall velocity = in/s rms from 10 to 1000 Hz, averaged over half-second Hann segments (Welch). fsG = sensor full scale in g
// (Digiducer 333D06: channel A about 115.6 g, channel B about 58.1 g).
// Datasheet DS-0269 (333D05/333D06): channel A ±100 g pk, sensitivity 0.8647 % FSV/g (115.6 g full scale);
// channel B ±50 g pk, 1.7205 % FSV/g (58.1 g). Both channels carry the same signal, B at about 1.99 times A.
// Draft levels on the zone edges of ISO 10816-1 Class I (small motors), as carried into ISO 20816-1: OK < 0.07, WATCH 0.07 to 0.18, ALERT > 0.18 in/s rms.
// ISO 20816-1:2026 (published 2026-10-28, replacing 20816-1:2016) has not been checked against these limits yet.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceVib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LIMITS = { warn: 0.07, alert: 0.18 };
  const MAX_N = 1 << 21;
  const FS = { A: 115.6, B: 58.1 }, RATIO = FS.A / FS.B;   // channel B reads about 1.99 times channel A
  // Size classes, in/s rms 10-1000 Hz, zone boundaries A/B, B/C, C/D. The limits follow the zone edges of ISO 10816-1 and
  // ISO 10816-3, as carried into ISO 20816-1 and ISO 20816-3:
  // Up to 20 HP (15 kW): ISO 10816-1 Class I, 0.71 / 1.8 / 4.5 mm/s (the check's original numbers).
  // Over 20 to 400 HP (15 to 300 kW): ISO 10816-3 Group 2, rigid support, 1.4 / 2.8 / 4.5 mm/s.
  // Over 400 HP (300 kW): ISO 10816-3 Group 1, rigid support, 2.3 / 4.5 / 7.1 mm/s.
  // ISO 20816-1:2026 and ISO 20816-3:2026 were published 2026-10-28 (replacing 20816-1:2016 and 20816-3:2022); the 2026 editions
  // have not been checked against these limits yet, so no number here comes from them. Flexible supports have higher limits and
  // are not used here yet.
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
    // Half orders (0.5x, 1.5x, 2.5x, 3.5x), read on the fine lines at exactly those multiples of the 1x found: together with many whole
    // multiples they are the sign of rotating looseness or a rub (Taylor; Mitchell; Berry's chart). Only lines inside the 10 to 1000 Hz
    // band count, so their share of the overall can be read. in/s rms, all of them together. Wording only, never the grade.
    const vHalf = p1 ? Math.sqrt([0.5, 1.5, 2.5, 3.5].reduce((s, h) => { const f = h * p1.f; if (f < 10 || f > 1000) return s; const p = refine(F, peakIn(F, f - nb, f + nb)), v = velOf(p) / Math.SQRT2; return s + v * v; }, 0)) : null;
    const ratio = p1 && p2 ? velOf(p2) / Math.max(velOf(p1), 1e-15) : null;   // velocity, as the spectrum shows it
    let level = overall > LIMITS.alert ? 'ALERT' : overall >= LIMITS.warn ? 'WATCH' : 'OK';
    // strong 2x: looseness, soft foot or misalignment. Only from a speed that was given: a found or guessed speed (opts.inferred) never raises it.
    if (level === 'OK' && ratio != null && ratio > 3 && !opts.inferred && Number(opts.rpm) > 0) level = 'WATCH';
    const r1 = v => Math.round(v * 10) / 10;
    const r4 = v => Math.round(v * 10000) / 10000;
    return { seconds: r1(N / sr), sr, overall: Math.round(overall * 1000) / 1000, peakHz: r1(bestK * df),
      oneXHz: p1 ? r1(p1.f) : null, twoXoverOneX: ratio == null ? null : r1(ratio), level, rpm, fsG,
      v1x: r4(velOf(p1) / Math.SQRT2), v2x: r4(velOf(p2) / Math.SQRT2), v120: r4(velOf(p120) / Math.SQRT2), vHalf: vHalf == null ? null : r4(vHalf) };
  }

  // Plain-words reading of the pattern, for the tech and the report.
  function hint(r) {
    if (!r) return '';
    // Cut off, dropped out, too short or the phone mic: the pattern can't be read, so no cause is named (cantTell says why).
    const no = cantTellWhy(r).filter(k => k === 'clip' || k === 'dropout' || k === 'short' || k === 'mic');
    if (no.length) return "Can't read the pattern from this reading: " + CANT_SAY[no[0]] + '.';
    if (r.twoXoverOneX != null && r.twoXoverOneX > 3) return 'Strong 2x running speed: check base bolts, soft foot and alignment.';
    // Measured along the shaft (axial, r.dir 'A'), a strong 1x points to misalignment or a bent shaft more than to imbalance.
    if (r.oneXHz && Math.abs(r.peakHz - r.oneXHz) < 1) return r.dir === 'A' ? 'Largest peak at running speed, along the shaft, which points to misalignment or a bent shaft more than imbalance: check alignment and coupling.' : 'Largest peak at running speed: check balance and coupling.';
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
  // A strong 2x (over 3 times the 1x) is at least WATCH IT, but only once the overall level has left GOOD (at or above the
  // A/B edge, c[0]). Below that edge the machine is in the zone ISO 10816/20816 gives newly commissioned machines, so a
  // strong 2x there is a note in the wording, not a grade (owner's choice, Jan 1 2027: "Change it").
  function level5(overall, twoX, lim) {
    const v = Number(overall); if (!isFinite(v) || v < 0 || overall === '' || overall == null) return 0;
    const c = (lim && lim.cuts) || [0.03, 0.07, 0.11, 0.18];
    let l = v < c[0] ? 1 : v < c[1] ? 2 : v < c[2] ? 3 : v <= c[3] ? 4 : 5;
    if (twoX != null && Number(twoX) > 3 && v >= c[0]) l = Math.max(l, 3);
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
      // The line that agreed is the running speed: 1x is read right there (exact), so a line from 93 to 98% of the nameplate is not
      // passed over for a noise line in the nameplate's own slip window. 2x over 1x still counts in the grade, as before.
      if (s.how === 'agrees') return Object.assign(analyze(x, sr, { fsG: o.fsG, rpm: s.hz * 60, exact: true }), { rpm: np, rpmSource: 'record', speed: s });
      const F = fineSpec(x, sr);
      if (s.how === 'found') {
        const r = analyze(x, sr, { fsG: o.fsG, rpm: s.hz * 60, exact: true, fine: F, inferred: true });
        return Object.assign(r, { twoXInferred: r.twoXoverOneX, twoXoverOneX: null, rpmSource: 'found', nameplateRpm: np, speed: s });
      }
      // Nothing clear near the nameplate: a harmonic comb from 60 to 140% of it (a drive running slow or fast) is used, never graded.
      const sy = syncOf(np / 60), c = combSpeed(x, sr, { sup: sy && sy.sup, lo: 0.6 * np / 60, hi: 1.4 * np / 60, fine: F });
      if (c.hz) return combRead(x, sr, o, F, c, { nameplateRpm: np });
      const r = analyze(x, sr, { fsG: o.fsG, rpm: 1750, fine: F, inferred: true });
      return Object.assign(r, { rpm: null, oneXHz: null, twoXoverOneX: null, v1x: null, v2x: null, vHalf: null, rpmSource: 'unclear', nameplateRpm: np, speed: s });
    }
    if (Number(o.rpm) > 0 && o.shaft !== 'driven') return Object.assign(analyze(x, sr, o), { rpmSource: 'record' });
    if (o.shaft === 'driven' && x.length >= sr) {
      const s = findSpeed(x, sr, {}), F = fineSpec(x, sr);
      if (s.hz) { const r = analyze(x, sr, { fsG: o.fsG, rpm: s.hz * 60, exact: true, fine: F, inferred: true });
        return Object.assign(r, { twoXInferred: r.twoXoverOneX, twoXoverOneX: null, rpmSource: 'found', speed: s }); }
      const c = combSpeed(x, sr, { fine: F });
      if (c.hz) return combRead(x, sr, o, F, c);
      const r = analyze(x, sr, { fsG: o.fsG, rpm: 1750, fine: F, inferred: true });
      return Object.assign(r, { rpm: null, oneXHz: null, twoXoverOneX: null, v1x: null, v2x: null, vHalf: null, rpmSource: 'unclear', speed: s });
    }
    const F = x.length >= sr ? fineSpec(x, sr) : null, f = F ? speedFrom(x, sr, F) : 0;
    if (f) {
      // A 2x over 1x from a speed found in the reading is kept as twoXInferred, not twoXoverOneX, so it never raises a grade.
      const r = analyze(x, sr, { fsG: o.fsG, rpm: f * 60, exact: true, fine: F, inferred: true });
      return Object.assign(r, { twoXInferred: r.twoXoverOneX, twoXoverOneX: null, rpmSource: 'reading' });
    }
    // No slip-window line: a harmonic comb (a drive or a belt-driven shaft at another speed). When f and 2f fit about equally, unclear
    // says so; with no comb at all the reading stays 'none', as before.
    const c = F ? combSpeed(x, sr, { fine: F }) : null;
    if (c && c.hz) return combRead(x, sr, o, F, c);
    const r = analyze(x, sr, { fsG: o.fsG, rpm: 1750, fine: F, inferred: true });
    if (c && c.why === 'either') return Object.assign(r, { rpm: null, oneXHz: null, twoXoverOneX: null, v1x: null, v2x: null, vHalf: null, rpmSource: 'unclear', speed: { hz: null, how: 'unclear', by: 'comb', why: 'either' } });
    return Object.assign(r, { rpm: null, oneXHz: null, twoXoverOneX: null, v1x: null, v2x: null, vHalf: null, rpmSource: 'none' });
  }
  // A reading at a speed found from its harmonic comb: called found (speed.by 'comb'), 2x over 1x kept as twoXInferred, never graded.
  function combRead(x, sr, o, F, c, add) {
    const r = analyze(x, sr, { fsG: o.fsG, rpm: Math.round(c.hz * 600) / 10, exact: true, fine: F, inferred: true });
    return Object.assign(r, { twoXInferred: r.twoXoverOneX, twoXoverOneX: null, rpmSource: 'found', speed: { hz: c.hz, how: 'found', by: 'comb', n: c.n } }, add || {});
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
    if (o.typedOld && !(Number(o.typedRpm) > 0)) return Object.assign(analyzeAutoD(x, sr, o), { typedOld: { rpm: Number(o.typedOld.rpm), t: Number(o.typedOld.t) > 0 ? Number(o.typedOld.t) : null } });
    return analyzeAutoD(x, sr, o);
  }
  function analyzeAutoD(x, sr, o) {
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
  // The synchronous speed a nameplate speed points to (Hz) and its supply: 60 Hz motors run under 3600, 1800, 1200, 900, 720 or 600 RPM,
  // 50 Hz motors under 3000, 1500, 1000 or 750 RPM; a nameplate (full-load) speed is within 10% under it. null for any other speed.
  const SYNC_OF = [[60, [60, 30, 20, 15, 12, 10]], [50, [50, 25, 50 / 3, 12.5]]];
  function syncOf(N) {
    let b = null;
    SYNC_OF.forEach(([sup, list]) => list.forEach(s => { if (N <= s * 1.002 && N >= 0.9 * s && (!b || s < b.s)) b = { s, sup }; }));
    return b;
  }
  // How far a line on the fine lines stands above its neighbours (4 Hz either side, the line itself left out).
  const fineProm = (F, k) => { const w = Math.round(4 / F.df), near = Math.max(2, Math.round(0.6 / F.df)), nb = [];
    for (let j = Math.max(1, k - w); j <= Math.min(F.half, k + w); j++) if (Math.abs(j - k) > near) nb.push(F.A[j]);
    nb.sort((p, q) => p - q); return F.A[k] / (nb[nb.length >> 1] || 1e-30); };
  function findSpeed(x, sr, o) {
    o = o || {};
    if (!(x && x.length >= sr)) return { hz: null, how: 'unclear', why: 'short' };
    const N = Number(o.nameplateHz) > 0 ? Number(o.nameplateHz) : null, sy = N ? syncOf(N) : null;
    // A 50 Hz nameplate: its own supply lines (50 and 100 Hz) are not running speed either.
    const supLine = f => isLine(f) || (!!sy && sy.sup === 50 && (Math.abs(f - 50) < 0.15 || Math.abs(f - 100) < 0.3));
    const L = lowPeaks(x, sr), P = L.peaks.filter(p => !supLine(p[0]) && p[2] >= 6);
    let F = null; const fine = () => F || (F = fineSpec(x, sr));
    // A 2-pole nameplate (3450 to 3600 RPM, or 2900 to 3000 on 50 Hz): at light load the motor runs within 0.15 Hz of the supply, where
    // the supply line is. A line there is running speed when, read on the fine lines, it sits at least 0.03 Hz under the supply (the grid
    // holds its frequency closer than that) and its 2x or 3x lines up with it, apart from the supply's own harmonic.
    if (sy && sy.s === sy.sup && N >= 0.93 * sy.s) {
      L.peaks.filter(p => Math.abs(p[0] - sy.sup) < 0.15 && p[2] >= 6).forEach(p => {
        const Fs = fine(), t = refine(Fs, localPeak(Fs, p[0], 2 * L.df)); if (!t) return;
        const fc = t.f; if (!(sy.sup - fc >= 0.03 && fc >= 0.93 * N)) return;
        const lines = [2, 3].some(h => { const k = localPeak(Fs, h * fc, 2 * Fs.res), u = refine(Fs, k);
          return u && Math.abs(u.f - h * fc) <= Math.max(0.6 * Fs.res, 0.02) && Math.abs(u.f - h * sy.sup) >= Fs.res && fineProm(Fs, k) >= 6; });
        if (lines) P.push([fc, p[1], p[2], fc]);
      });
      P.sort((p, q) => q[1] - p[1]);
    }
    if (!P.length) return { hz: null, how: 'unclear', why: 'no line' };
    const exact = f => { const Fs = fine(), t = refine(Fs, localPeak(Fs, f, 2 * L.df)); return t ? Math.round(t.f * 100) / 100 : Math.round(f * 100) / 100; };
    const top = P[0], hz = p => (p[3] ? Math.round(p[3] * 100) / 100 : exact(p[0]));   // a line rescued next to the supply keeps its fine reading
    // A line at half or a third of the candidate that is clearly there means the candidate may be 2x or 3x: no guess.
    const sub = f => [2, 3].some(d => { const g = L.peaks.find(p => Math.abs(p[0] - f / d) < 1.5 * L.df); return g && g[2] >= 6 && g[1] >= 0.3 * top[1] && f / d >= 5; });
    if (N) {
      // The nameplate's slip window reaches up to its synchronous speed (a light load runs close to it).
      const hi = Math.max(1.02 * N, sy ? sy.s * 1.002 : 0), inNp = P.filter(p => p[0] >= 0.35 * N && p[0] <= hi);
      const agree = inNp.find(p => p[0] >= 0.93 * N);   // the nameplate confirms a clear line in its slip window, however small
      if (agree && !sub(agree[0])) return { hz: hz(agree), how: 'agrees', nameplateHz: N };
      if (agree) return { hz: null, how: 'unclear', nameplateHz: N, why: 'a line at half of it: the nameplate may be wrong' };
      const c = inNp[0];
      if (c && c[2] >= 8 && c[1] >= 0.5 * top[1] && !sub(c[0])) return { hz: hz(c), how: 'found', nameplateHz: N };
      return { hz: null, how: 'unclear', nameplateHz: N, why: c ? 'weak' : 'none near nameplate' };
    }
    if (top[2] >= 10 && !sub(top[0]) && (P.length < 2 || top[1] >= 2 * P[1][1] || L.promNear(2 * top[0]) >= 4)) return { hz: exact(top[0]), how: 'found' };
    return { hz: null, how: 'unclear', why: 'no clear line' };
  }
  // ---------- Build 3.4: running speed from a harmonic comb ----------
  // With no nameplate and no typed speed, speedFrom reads only a top line inside a 60 Hz motor's slip window, so a drive (VFD) or a
  // belt-driven shaft at another speed read as unknown. A turning shaft's own vibration repeats once a turn, so its lines sit at exact
  // whole multiples of its speed (1x, 2x, 3x, 4x: a harmonic comb; Randall, Vibration-based Condition Monitoring, 2011, ch. 2 and 3).
  // A line f from 5 to 120 Hz is taken as running speed only when at least two of 2f, 3f and 4f stand clear of their neighbours
  // (6 times, 4 Hz either side) at exactly those multiples, read on the fine lines of the whole recording. Lines tied to the supply
  // (60 and 120 Hz and their multiples; 50 and 100 with a 50 Hz nameplate) count neither as f nor as its multiples, so an electrical
  // hum is never a speed. The comb must carry the strongest low line (5 to 125 Hz). Of the combs that do, the lowest that carries about
  // as much of the strongest lines as the best wins. When f and a whole multiple of it (2f to 8f) carry them about equally, or a clear line sits at exactly
  // half or a third of f, the speed could be either, so none is guessed (why 'either').
  // Such a speed (speed.by 'comb') never counts toward the grade: 2x over 1x from it is kept as twoXInferred, as for any found speed,
  // and the bearing check does not use it (speedUsed, bearingRef).
  // o: { sup: 60 | 50, lo, hi: the Hz range f must lie in, fine } -> { hz, how:'found', by:'comb', n } | { hz:null, how:'unclear', by:'comb', why }
  function combSpeed(x, sr, o) {
    o = o || {};
    if (!(x && x.length >= 2 * sr)) return { hz: null, how: 'unclear', by: 'comb', why: 'short' };
    const sup = o.sup === 50 ? 50 : 60, lo = Math.max(5, Number(o.lo) || 0), hi = Math.min(120, Number(o.hi) > 0 ? Number(o.hi) : 120);
    const supRel = f => [60, sup].some(Lf => { const m = Math.round(f / Lf); return m >= 1 && Math.abs(f - m * Lf) < 0.15 + 0.05 * m; });
    const L = lowPeaks(x, sr), low = L.peaks.filter(p => p[2] >= 6 && !supRel(p[0]));
    if (!low.length) return { hz: null, how: 'unclear', by: 'comb', why: 'no comb' };
    const F = o.fine && o.fine.sr === sr ? o.fine : fineSpec(x, sr);
    const at = (f, tol) => { const k = localPeak(F, f, tol); const u = refine(F, k); return u && fineProm(F, k) >= 6 ? u : null; };
    // On the comb of f: within the low lines' own precision of a whole multiple (up to 10x).
    const onComb = (f, g) => { const h = Math.round(g / f); return h >= 1 && h <= 10 && Math.abs(g - h * f) <= 1.5 * L.df + 0.002 * h * f; };
    const S = low.slice(0, 6), tot = S.reduce((s, p) => s + p[1] * p[1], 0);
    const carried = f => S.reduce((s, p) => s + (onComb(f, p[0]) ? p[1] * p[1] : 0), 0) / (tot || 1);
    const C = [];
    low.filter(p => p[0] >= lo - 0.5 && p[0] <= hi + 0.5).forEach(p => {
      const b = at(p[0], 2 * L.df); if (!b || b.f < lo || b.f > hi || supRel(b.f)) return;
      const f = b.f; let n = 0, sum = f, wt = 1;
      [2, 3, 4].forEach(h => {
        if (supRel(h * f)) return;   // on a supply line: says nothing either way
        const u = at(h * f, Math.max(2 * F.res, 0.003 * h * f));
        if (u && Math.abs(u.f - h * f) <= Math.max(0.6 * F.res, 0.02) + 0.001 * h * f) { n++; sum += u.f; wt += h; }   // f from all the lines: the sum of their frequencies over the sum of their orders
      });
      if (n >= 2 && onComb(f, S[0][0]) && !C.some(c => Math.abs(c.f - f) < 2 * L.df)) C.push({ f: sum / wt, n, e: carried(f), v: b.a / b.f });
    });
    if (!C.length) return { hz: null, how: 'unclear', by: 'comb', why: 'no comb' };
    const best = Math.max(...C.map(c => c.e)), pick = C.filter(c => c.e >= 0.9 * best).sort((a, b) => a.f - b.f)[0];
    // A whole multiple of f (2 to 8 times: a motor behind a belt whose ratio is near a whole number) carrying the strongest lines about
    // as well: either could be running speed.
    const twin = C.find(c => { const d = Math.round(c.f / pick.f); return c !== pick && d >= 2 && d <= 8 && Math.abs(c.f - d * pick.f) <= 2 * L.df + 0.002 * d * pick.f && c.e >= 0.8 * pick.e; });
    const under = [2, 3].some(d => pick.f / d >= 5 && !supRel(pick.f / d) && L.peaks.some(p => Math.abs(p[0] - pick.f / d) < 1.5 * L.df && p[2] >= 4));
    if (twin || under) return { hz: null, how: 'unclear', by: 'comb', why: 'either', hzs: [Math.round(pick.f * 100) / 100, Math.round((twin ? twin.f : pick.f / 2) * 100) / 100] };
    return { hz: Math.round(pick.f * 100) / 100, how: 'found', by: 'comb', n: pick.n };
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
  // o (optional, Build 3.4): { f:{ bpfo, bpfi, bsf, ftf }, q, id, r } the bearing on this spot and the reading (its speed), see knownRates.
  // Build 3.4, readings that can't carry the check (weak spots): under 5 s of recording (the app asks for 10; a short envelope spectrum
  // misses families, so "nothing found" would read as clean when it can't tell), cut off at the top (the cutting makes its own sharp,
  // evenly spaced edges), or dropped out inside (the gaps' edges are steps, and a phone that stalls on a steady beat makes them evenly
  // spaced). A recording with gaps is read on its longest clean stretch when that is 5 s or more. -> { found:false, why:'short' | 'clip'
  // | 'dropout' } when it can't be checked.
  const BRG_MIN_S = 5;
  function bearingCheck(x, sr, fsG, oneXHz, o) {
    if (!(sr >= 8000 && x && x.length >= BRG_MIN_S * sr)) return { found: false, why: 'short' };
    let cut = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) >= 0.985) cut++;
    if (cut / x.length > 0.0005) return { found: false, why: 'clip' };
    const d = dropouts(x, sr);
    if (d.inner > 0) {
      const [a, b] = cleanParts(x, sr, d)[0] || [0, 0];
      if (b - a < BRG_MIN_S * sr || d.missing > 0.3) return { found: false, why: 'dropout' };
      x = x.subarray ? x.subarray(a, b) : x.slice(a, b);
    }
    const S = envelopeSpec(x, sr, fsG);
    if (!S) return { found: false, why: 'short' };
    const { A, df } = S, K = A.length - 1, w = Math.round(5 / df), near = Math.max(2, Math.round(0.6 / df));
    const prom = k => { const nb = []; for (let j = Math.max(1, k - w); j <= Math.min(K, k + w); j++) if (Math.abs(j - k) > near) nb.push(A[j]); nb.sort((p, q) => p - q); return A[k] / (nb[nb.length >> 1] || 1e-30); };
    const pkNear = (f, tol) => { let b = -1; for (let k = Math.max(2, Math.floor((f - tol) / df)); k <= Math.min(K - 1, Math.ceil((f + tol) / df)); k++) if (A[k] >= A[k - 1] && A[k] >= A[k + 1] && (b < 0 || A[k] > A[b])) b = k; return b; };
    let ref = Number(oneXHz) > 0 ? Number(oneXHz) : null, refErr = 0.05;   // a speed given to 0.1 Hz
    if (!ref) { const L = lowPeaks(x, sr), p = L.peaks.find(q => !isLine(q[0]) && q[2] >= 6); ref = p ? p[0] : null; refErr = L.df; }
    const sync = f => ref && [f / ref, ref / f].some(r => r >= 0.97 && Math.abs(r - Math.round(r)) < 0.03 * Math.max(1, Math.round(r) / 2));
    // Near a whole multiple of running speed is not on it: an inner race can sit at 4.96 times (a 6309). Such a family is kept only when
    // its own rate is off the multiple by more than the speed and the lines can be read (off the comb), and at least two of its higher
    // members drift off the running speed comb too, by more than that precision (the spacing of a bearing, not of 1x harmonics).
    const offComb = (f, slack) => { const m = Math.max(1, Math.round(f / ref)); return Math.abs(f - m * ref) > 2 * df + m * refErr + (slack || 0); };
    const bearingSpacing = (f0, lines) => f0 > ref && offComb(f0) && lines.filter(l => l.h >= 2 && offComb(l.f, 0.25)).length >= 2;
    // Lines tied to the 60 Hz supply (120 Hz and its multiples or parts) are electrical, not a bearing.
    const lineRel = f => isLine(f) || [120, 60].some(Lf => { const r = Lf / f, q = f / Lf; return (f >= 15 && Math.abs(r - Math.round(r)) < 0.01 && Math.round(r) <= 8) || (q >= 1 && Math.abs(q - Math.round(q)) < 0.006 * Math.round(q)); });
    let best = null; const fams = [];
    for (let k = Math.ceil(5 / df); k <= Math.floor(260 / df); k++) {
      if (!(A[k] >= A[k - 1] && A[k] >= A[k + 1])) continue;
      const p0 = prom(k); if (p0 < 8) continue;
      const f0 = k * df; if (lineRel(f0)) continue;
      const lines = [];
      for (let h = 1; h <= 10 && h * f0 < 0.98 * K * df; h++) { const j = pkNear(h * f0, Math.max(0.25, 0.004 * h * f0)); const p = j > 0 ? prom(j) : 0; if (p >= 4) lines.push({ h, f: Math.round(j * df * 100) / 100, p: Math.round(p * 10) / 10 }); }
      if (sync(f0) && !bearingSpacing(f0, lines)) continue;
      const c = { f0: Math.round(f0 * 100) / 100, lines, top: lines.reduce((a, b) => (b.p > a.p ? b : a), lines[0]) };
      if (lines.length) fams.push(c);
      if (!best || lines.length > best.lines.length || (lines.length === best.lines.length && c.top.p > best.top.p)) best = c;
    }
    const g = Math.round(S.g * 100) / 100;
    // The verdict on one family: found needs room for 3 members below the top and 4 of them (all that fit, for a high one), the
    // clearest 20 or more times its neighbours.
    const judge = c => {
      const can = Math.min(5, Math.floor(0.98 * K * df / c.f0));   // a family of high lines has room for fewer members below the top
      const found = can >= 3 && c.lines.length >= (can >= 5 ? 4 : can) && c.top.p >= 20;
      // The line to name: the lowest member nearly as clear as the clearest (a race's own rate, not one of its multiples).
      const main = c.lines.filter(l => l.p >= 0.6 * c.top.p).sort((a, b) => a.f - b.f)[0] || c.top;
      return { found, f0: c.f0, lines: c.lines, top: main.f, topP: c.top.p, order: ref ? Math.round(main.f / ref * 100) / 100 : null, refHz: ref, g };
    };
    let out = best ? judge(best) : { found: false, g, ref };
    // Build 3.4: a bearing number on the spot (o.f, its fault rates per 1x). The blind result above stays as it is; the known rates are
    // checked on top of it, only with a running speed that was typed, agrees with the nameplate or was found (never an unclear one).
    // The cage rate needs the low velocity lines too (a belt or another shaft turning at that rate), read only when it is checked.
    let LP = null; const velProm = f => (LP || (LP = lowPeaks(x, sr))).promNear(f);
    // Build 3.4, belt drives: the belt family is told from a bearing first (beltRead), so the bearing's own rates are checked on what
    // is left; a rate that still lands on the belt's family afterwards is the belt too.
    if (o && o.belt) out = beltRead(out, fams, o.belt, Number(oneXHz) > 0 ? Number(oneXHz) : null, df, velProm, lineRel, x, sr, judge);
    if (o && o.f) knownRates(out, S, prom, pkNear, lineRel, o, velProm);
    if (out.belt && out.belt.found && out.found && out.belt.fam(out.f0)) { out.found = false; out.why = 'belt'; out.belt.was = true; delete out.rate; delete out.rateX; }
    if (out.belt) delete out.belt.fam;
    return out;
  }
  // ---------- Build 3.4: belt flapping or a worn belt, told apart from a bearing by physics (belt drives only) ----------
  // A V-belt goes round once every L / v seconds (L its length, v its speed = pi x sheave pitch diameter x sheave speed), so the belt
  // frequency fb = pi D1 N1 / L. The belt is longer than the way round either sheave, so fb is below the running speed of BOTH shafts
  // (sub-synchronous). A worn, cracked or flapping belt, or a bad splice, hits once per belt turn (or per pass over each sheave): a
  // family of lines at fb and its multiples, 2x fb often the highest. Those lines show in the ordinary (velocity) spectrum at low
  // frequency, not only in the impacts, and their level often wanders as the belt flaps. A rolling bearing's fault rates (BPFO 3 to 5x,
  // BPFI 5 to 8x, BSF 1.5 to 3x) are above running speed; only the cage (0.35 to 0.45x) sits below it, and a cage rarely shows a clear
  // velocity comb. Sources: Technical Associates of Charlotte (J. Berry), Illustrated Vibration Diagnostic Chart (belt drive problems:
  // belt frequencies below both shafts' speeds, 2x belt frequency often dominant, a strobe light to confirm); J. S. Mitchell,
  // Introduction to Machinery Analysis and Monitoring; J. I. Taylor, The Vibration Analysis Handbook (belt drives); Gates Corporation,
  // Belt Drive Preventive Maintenance and Safety Manual (belt wear, tension and sheave alignment checks). No text is copied from them.
  // Rule: on a belt drive (o.belt from beltInfo: { otherHz }), the family with the most members whose base f0 is under 0.97 times this
  // shaft's speed (and the other shaft's, when known) is a belt family when at least 3 of its lines stand out in the impacts (the
  // clearest 12 or more times its neighbours) AND at least 2 of fb, 2fb, 3fb, 4fb stand 4 or more times over their neighbours in the
  // low velocity lines (fb or 2fb 6 or more times: clear), none of them on either shaft's running speed comb or the supply's lines.
  // Noise alone passes 4 times its neighbours about once in 60,000 lines, so two members together are not chance. A bearing find
  // whose lines sit on that comb is then not a bearing: found false, why 'belt'. Needs this shaft's speed (typed, agrees or found);
  // without it the belt can't be told (belt.tell false). -> out.belt = { found, f0, x (f0 over this shaft's speed), n, vel, wander }.
  // When the blind check's family was the belt's, the next family off the belt's comb (its base not on a whole multiple of fb) gets the
  // same verdict (judge), so a bearing under a belt pattern is still found.
  function beltRead(out, fams, belt, ref, df, velProm, lineRel, x, sr, judge) {
    if (!ref) { out.belt = { found: false, tell: false, why: 'speed' }; return out; }
    const other = Number(belt.otherHz) > 0 ? Number(belt.otherHz) : null, lim = 0.97 * Math.min(ref, other || Infinity);
    const onShaft = f => [ref, other].some(s => { if (!s) return false; const m = Math.round(f / s); return m >= 1 && Math.abs(f - m * s) <= 0.02 * m * s + 2 * df; });
    const cand = fams.filter(c => c.f0 >= 4 && c.f0 < lim && !onShaft(c.f0)).sort((a, b) => b.lines.length - a.lines.length || b.top.p - a.top.p)[0];
    if (!cand) { out.belt = { found: false }; return out; }
    // The envelope often picks 2 fb as the family's spacing (2 fb is often the strongest): the belt's own rate may be half of it.
    const velOf = f => { const vp = h => (h * f <= 125 && !onShaft(h * f) && !lineRel(h * f) ? velProm(h * f) : 0);
      return { f, vel: [1, 2, 3, 4].filter(h => vp(h) >= 4), clear: vp(1) >= 6 || vp(2) >= 6 }; };
    const V2 = [velOf(cand.f0), cand.f0 / 2 >= 4 ? velOf(cand.f0 / 2) : null].filter(Boolean).sort((p, q) => (q.clear - p.clear) || q.vel.length - p.vel.length)[0];
    const fb = Math.round(V2.f * 100) / 100, vel = V2.vel;
    const found = cand.lines.length >= 3 && cand.top.p >= 12 && vel.length >= 2 && V2.clear;
    const b = { found, f0: fb, x: Math.round(fb / ref * 100) / 100, n: cand.lines.length, vel: vel.length, both: !!other };
    if (found) { const w = beltWander(x, sr, vel.includes(2) ? 2 * fb : fb); if (w != null) b.wander = w; }
    out.belt = b;
    if (!found) return out;
    // On the belt's comb: a whole multiple of fb, within 0.2% and the envelope's precision (fb is read from the recording itself, so its
    // multiples are exact). A family with its own spacing (a race at 3.58x that sits 0.7 Hz from 9 fb) is off it.
    const onBelt = f => { const m = Math.round(f / fb); return m >= 1 && Math.abs(f - m * fb) <= Math.max(0.25, 0.002 * m * fb) + df; };
    // A family is the belt's when its base and its second line (when it has one) both sit on that comb: a bearing's base can land near
    // a multiple of fb by chance, but then its second line lands twice as far off.
    const beltFam = c => onBelt(c.f0) && (!(c.lines || []).some(l => l.h === 2) || onBelt(c.lines.find(l => l.h === 2).f));
    Object.defineProperty(b, 'fam', { value: f0 => beltFam(fams.find(c => Math.abs(c.f0 - f0) < 1e-6) || { f0, lines: [] }), enumerable: false, configurable: true });
    // The blind check's family was the belt's (found or not: a belt comb has many members, so it is picked over a bearing's family):
    // the next family off the belt's comb gets the same verdict.
    if (out.f0 && beltFam(out)) {
      const next = fams.filter(c => !beltFam(c)).sort((p, q) => q.lines.length - p.lines.length || q.top.p - p.top.p)[0], j = next && judge ? judge(next) : null;
      if (j && j.found) return Object.assign(j, { belt: b });
      if (out.found) { out.found = false; out.why = 'belt'; b.was = true; }
    }
    return out;
  }
  // How much a low line's level wanders in 2 s blocks ((highest - lowest) / mean, single-frequency Hann transform per block), or null.
  function beltWander(x, sr, f) {
    const n = 2 * sr, nb = Math.floor(Math.min(x.length, MAX_N) / n); if (nb < 3) return null;
    const a = [];
    for (let b = 0; b < nb; b++) {
      let re = 0, im = 0, sw = 0;
      for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)), v = x[b * n + i] * w, th = 2 * Math.PI * f * i / sr; re += v * Math.cos(th); im -= v * Math.sin(th); sw += w; }
      a.push(Math.hypot(re, im) / sw);
    }
    const mean = a.reduce((s, v) => s + v, 0) / a.length; if (!(mean > 0)) return null;
    return Math.round((Math.max(...a) - Math.min(...a)) / mean * 100) / 100;
  }
  // The belt drive a spot sits on, for the bearing check's belt rule: null when the machine is not belt driven (type belt_*), else
  // { otherHz }: the other shaft's speed (Hz) when known (from a fan-side spot the motor's typed or nameplate speed; from a motor-side
  // spot a typed fan speed), or null. Only used to keep a belt family below both shafts, so an old typed speed still serves.
  function beltInfo(m, spot) {
    if (!/^belt/i.test(String((m && m.type) || ''))) return null;
    const drv = shaftOf(m, spot) === 'driven';
    const other = drv ? (Number(m.runRpm) > 0 ? Number(m.runRpm) : Number(m.rpm) > 0 ? Number(m.rpm) : 0) : (Number(m.fanRpm) > 0 ? Number(m.fanRpm) : 0);
    return { otherHz: other > 0 ? Math.round(other / 60 * 100) / 100 : null };
  }
  // The speed a reading's analysis used, for the bearing's known rates: { hz, how, err } (err: how far off it can be, Hz), or hz null.
  // r: the reading (speed, rpmSource, oneXHz) or { speed:{ hz, how } }.
  function speedUsed(r) {
    const sp = r && r.speed && typeof r.speed === 'object' ? r.speed : null;
    // A speed found only from its harmonic comb (by 'comb') is not used for the bearing's rates: it is left unclear, as before it.
    if (sp && sp.by === 'comb') return { hz: null, how: 'unclear' };
    if (sp && Number(sp.hz) > 0 && ['typed', 'agrees', 'found'].includes(sp.how)) return { hz: Number(sp.hz), how: sp.how, err: sp.how === 'typed' ? Math.max(0.02, 0.002 * sp.hz) : 0.03 };
    // A speed read from the reading with no nameplate (rpmSource 'reading', to 0.1 Hz).
    if (r && !sp && (r.rpmSource === 'reading' || r.rpmSource === 'record') && Number(r.oneXHz) > 0) return { hz: Number(r.oneXHz), how: r.rpmSource, err: 0.06 };
    return { hz: null, how: (sp && sp.how) || (r && r.rpmSource) || 'unclear' };
  }
  // The bearing's own fault rates in the envelope spectrum. o: { f:{ bpfo, bpfi, bsf, ftf }, q (how precise the numbers are, per 1x),
  // id (the bearing number), r (the reading: its speed) }. Each rate is looked for at exactly rate x speed, allowing 1.5% for the slip
  // every rolling bearing has (Randall and Antoni 2011 give 1 to 2%) plus the speed's own precision; then 2 to 4 of its harmonics at
  // multiples of the line found. A rate too close to a whole multiple of running speed to tell apart from the running speed comb is
  // said so, not called. A line family that is a multiple of some lower family (belt slap, another machine) is not this bearing.
  // Adds to b: brg (the number), need 'speed' (no usable speed), rates { bpfo:{ x, hz, tell, n, p, found, sb }, bpfi, bsf, ftf }, and when one is
  // found: rate ('bpfo' | 'bpfi' | 'bsf' | 'ftf'), rateX and (when the blind check found nothing) the found line as top, f0, lines, topP, order, found true.
  // A blind find that sits on one of the rates is named after it (rate set); one that sits on none keeps offRate true.
  // The cage (FTF, 0.35 to 0.45 times running speed) is its own family too, with stricter rules, because it sits between the lines a
  // shaft makes by itself: it is checked only when its rate is clearly off 0.5x (rub, oil whirl) and its lines are counted only off
  // the half-order comb (0.5x, 1x, 1.5x...). A clear velocity line at the cage rate means a belt or another shaft turns at that rate,
  // so a cage family can't be told from it: rates.ftf says so (tell false, why 'shaft'; 'half' when too near 0.5x). velProm(f): how
  // far a low velocity line at f Hz stands above its neighbours.
  function knownRates(b, S, prom, pkNear, lineRel, o, velProm) {
    const f = o.f, sp = speedUsed(o.r || {}), A = S.A, df = S.df, K = A.length - 1, fmax = 0.98 * K * df;
    b.brg = String(o.id || '').trim() || 'typed';
    if (!sp.hz) { b.need = 'speed'; return b; }
    const hz = sp.hz, q = (Number(o.q) > 0 ? Number(o.q) : 0.0005) * hz, rates = {};
    const combDist = x => Math.abs(x - Math.round(x)) * hz;                          // Hz from the nearest running speed harmonic
    const combSlack = x => 2 * df + Math.max(1, Math.round(x)) * sp.err + 0.25;      // closer than this can't be told from it
    const onComb = fHz => { const m = Math.max(1, Math.round(fHz / hz)); return Math.abs(fHz - m * hz) <= 2 * df + m * sp.err; };
    const rnd = (v, d) => Math.round(v * d) / d;
    // A damaged ball hits both races once per spin turn: its lines are often at twice the spin (2x BSF) and its multiples, with or without
    // the spin itself, so both families are tried ('bsf2' is kept only inside; the better one stands for bsf).
    [['bpfo', f.bpfo], ['bpfi', f.bpfi], ['bsf', f.bsf], ['bsf2', 2 * f.bsf], ['ftf', f.ftf]].forEach(([k, X]) => {
      X = Number(X); if (!(X > 0)) return;
      const fr = X * hz, r = rates[k] = { x: rnd(X, 100), hz: rnd(fr, 10) };
      if (fr > 0.9 * fmax) { r.tell = false; r.why = 'high'; return; }
      // The cage keeps off the half-order comb (0.5x and every multiple of it), the others off the running speed comb.
      const cage = k === 'ftf', cD = cage ? v => Math.abs(2 * v - Math.round(2 * v)) * hz / 2 : combDist;
      const cS = cage ? v => 2 * df + Math.max(1, Math.round(2 * v)) * sp.err / 2 + 0.25 : combSlack;
      const oC = cage ? fHz => { const m = Math.max(1, Math.round(2 * fHz / hz)); return Math.abs(fHz - m * hz / 2) <= 2 * df + m * sp.err / 2; } : onComb;
      // Harmonic h's window: slip and the speed's precision grow with h; never reaching half way to a running speed harmonic.
      const raw = h => h * (0.015 * fr + X * sp.err + q) + 2 * df;
      const win = h => { const d = cD(h * X), m = Math.round((cage ? 2 : 1) * h * X), w = raw(h);
        return m >= 1 && d <= cS(h * X) ? 0 : m >= 1 ? Math.min(w, 0.5 * d) : w; };
      if (!win(1)) { r.tell = false; r.why = cage ? 'half' : 'comb'; return; }
      if (cage) {
        // Clearly off 0.5x: its whole window (slip and the speed's precision) and the comb's own slack fit between them.
        if (Math.abs(X - 0.5) * hz <= raw(1) + cS(X)) { r.tell = false; r.why = 'half'; return; }
        if (velProm && [-0.015, 0, 0.015].some(s => velProm(fr * (1 + s)) >= 6)) { r.tell = false; r.why = 'shaft'; return; }
      }
      r.tell = true;
      // First pass: the clearest line among the first three members, in its window; the rate as measured is that line over h.
      let bh = 0, bj = -1, bp = 0;
      for (let h = 1; h <= 3 && h * fr < fmax; h++) { const w = win(h); if (!w) continue; const j = pkNear(h * fr, w), p = j > 0 && !lineRel(j * df) ? prom(j) : 0; if (p > bp) { bp = p; bj = j; bh = h; } }
      if (bj < 0 || bp < 6) { r.n = 0; r.p = rnd(bp, 10); r.found = false; return; }
      const fe = bj * df / bh, lines = [];
      let can = 0;
      for (let h = 1; h <= 5 && h * fe < fmax; h++) {
        const w = win(h); if (!w || lineRel(h * fe)) continue; if (h <= 4) can++;   // on the supply's lines: can't be told, not counted
        const j = pkNear(h * fe, Math.min(w, Math.max(0.25, 0.004 * h * fe) + df)), p = j > 0 ? prom(j) : 0;
        if (p >= 4 && !oC(j * df) && !lineRel(j * df)) lines.push({ h, f: rnd(j * df, 100), p: rnd(p, 10) });
      }
      const L4 = lines.filter(l => l.h <= 4), topL = lines.reduce((a, c) => (!a || c.p > a.p ? c : a), null);
      const lead = lines.find(l => l.h === 1) || (k === 'bsf' ? lines.find(l => l.h === 2) : null);   // lines tied to the 60 Hz supply are left out above
      // A multiple of a lower family that stands on its own (its first three lines clear): that family, not this bearing.
      let sub = false;
      for (let m = 2; m <= 12 && fe / m >= 5 && !sub; m++) {
        const fs = fe / m; if (onComb(fs) || Math.abs(fs - Number(f.ftf) * hz) < 0.02 * fs + df) continue;
        const pj = h => { const j = pkNear(h * fs, Math.max(0.15, 0.004 * h * fs) + df); return j > 0 ? prom(j) : 0; };
        sub = pj(1) >= 8 && pj(2) >= 4 && pj(3) >= 4;
      }
      r.n = L4.length; r.p = topL ? topL.p : 0;
      r.found = can >= 2 && L4.length >= Math.min(3, can) && !!topL && topL.p >= 12 && !!lead && lead.p >= 6 && !sub;
      if (sub) r.sub = true;
      r.lines = lines;
      // The outer race rate is a whole number of cage turns (BPFO = z x FTF, z the rolling element count), so every cage family has a
      // member on BPFO. An even train of cage impacts has that member about as clear as its neighbours; when it stands out well over
      // both (twice) and over the cage line, the lines can be the outer race's impacts turning with the cage as well as a cage
      // problem: can't tell (why 'bpfo'), not called.
      if (cage && r.found && Number(f.bpfo) > 0) {
        const z = Math.round(Number(f.bpfo) / X), pAt = h => { const fh = h * fe; if (!(fh < fmax)) return 0; const j = pkNear(fh, Math.max(0.25, 0.004 * fh) + h * df); return j > 0 ? prom(j) : 0; };
        const pz = z >= 3 ? pAt(z) : 0;
        if (pz >= 12 && pz > lead.p && pz >= 2 * Math.max(pAt(z - 1), pAt(z + 1))) { r.found = false; r.tell = false; r.why = 'bpfo'; }
      }
      // Sidebands: an inner race at running speed either side (the damage turns through the load zone once a turn); a rolling element
      // at the cage rate either side of twice its spin (it enters the load zone once per turn of the cage).
      const sbAt = (c, s) => [c - s, c + s].filter(v => v > 1 && v < fmax).reduce((n, v) => { const j = pkNear(v, 0.25 + 2 * df + sp.err); return n + (j > 0 && prom(j) >= 3 ? 1 : 0); }, 0);
      if (r.found && k === 'bpfi') r.sb = lines.filter(l => l.h <= 2).reduce((n, l) => n + sbAt(l.f, hz), 0);
      if (r.found && k === 'bsf' && Number(f.ftf) > 0) { const l2 = lines.find(l => l.h === 2) || lead; r.sb = sbAt(l2.f, Number(f.ftf) * hz); }
      if (r.found && k === 'bsf2' && Number(f.ftf) > 0) r.sb = sbAt(lead.f, Number(f.ftf) * hz);
    });
    // The rolling element: the better of its two families, in units of the spin (x stays BSF; twice it is said as 2x BSF).
    const s2 = rates.bsf2; delete rates.bsf2;
    if (s2 && s2.tell && s2.found && !(rates.bsf && rates.bsf.found && rates.bsf.p >= s2.p)) {
      rates.bsf = Object.assign({}, s2, { x: rates.bsf ? rates.bsf.x : Math.round(Number(f.bsf) * 100) / 100, hz: rates.bsf ? rates.bsf.hz : s2.hz / 2, two: true, lines: s2.lines.map(l => Object.assign({}, l, { h: 2 * l.h })) });
    }
    b.rates = rates;
    // Which rate a line family sits on: its main line within the window of a rate's first (or, for the rolling element, second) member.
    const near = (k, fHz) => { const X = Number(f[k]); return [1, k === 'bsf' ? 2 : 0].some(h => h && Math.abs(fHz - h * X * hz) <= h * (0.015 * X * hz + X * sp.err + q) + 2 * df); };
    const onRate = fHz => ['bpfo', 'bpfi', 'bsf', 'ftf'].find(k => { const r = rates[k]; return !!(r && r.tell) && near(k, fHz); });
    const hit = ['bpfo', 'bpfi', 'bsf', 'ftf'].filter(k => rates[k] && rates[k].found).sort((x, y) => rates[y].p - rates[x].p)[0];
    if (b.found) {
      const k = onRate(b.top) || onRate(b.f0);
      if (k) { b.rate = k; b.rateX = rates[k].x; return b; }
      // A blind find at the cage rate that can't be told from a belt or shaft line there: not named, and not called off the rates.
      if (!hit && rates.ftf && !rates.ftf.tell && (near('ftf', b.top) || near('ftf', b.f0))) return b;
      if (!hit) { b.offRate = true; return b; }
      b.blindTop = b.top;   // a blind family off the rates, and the bearing's own rate found too: the bearing's own rate is named
    }
    if (hit) {
      const r = rates[hit], lead = hit === 'bsf' ? r.lines.filter(l => l.h <= 2).sort((x, y) => y.p - x.p)[0] : r.lines.find(l => l.h === 1);
      Object.assign(b, { found: true, rate: hit, rateX: r.x, f0: lead.f / (lead.h === 2 && hit === 'bsf' ? 2 : 1), lines: r.lines, top: lead.f, topP: r.p, order: Math.round(lead.f / hz * 100) / 100, refHz: hz });
      b.f0 = Math.round(b.f0 * 100) / 100;
    }
    return b;
  }
  // What a reading keeps of its bearing check (the same fields as Build 3.3, plus the bearing's own rates when a number was set).
  function bearingKeep(b) {
    if (!b) return null;
    const k = { v: 1, found: !!b.found, ...(b.f0 ? { f0: b.f0, top: b.top, n: (b.lines || []).length, prom: b.topP } : {}), ...(b.order ? { order: b.order } : {}), g: b.g };
    // A belt family on a belt drive (Build 3.4): kept so the words can say belt, not bearing.
    if (b.belt && b.belt.found) k.belt = Object.assign({ found: true, f0: b.belt.f0, x: b.belt.x, n: b.belt.n, vel: b.belt.vel, both: !!b.belt.both }, b.belt.wander != null ? { wander: b.belt.wander } : {}, b.belt.was ? { was: true } : {});
    if (b.brg) {
      k.brg = b.brg;
      if (b.need) k.need = b.need;
      if (b.rate) { k.rate = b.rate; k.rateX = b.rateX; const r = b.rates && b.rates[b.rate]; if (r && r.sb) k.sb = r.sb; }
      if (b.offRate) k.offRate = true;
      if (b.rates) k.rates = Object.fromEntries(Object.entries(b.rates).map(([n, r]) => [n, Object.assign({ x: r.x, hz: r.hz, tell: !!r.tell }, r.tell ? { n: r.n || 0, p: r.p || 0, found: !!r.found } : { why: r.why })]));
    }
    return k;
  }
  // Which shaft a spot is on: 'driven' for the fan or pulley side of a belt-driven machine (its bearings turn at the fan's speed,
  // not the motor's), otherwise 'motor'. A spot can say so itself (spot.shaft).
  function shaftOf(m, spot) {
    if (spot && (spot.shaft === 'driven' || spot.shaft === 'motor')) return spot.shaft;
    const belt = /belt/i.test(String((m && m.type) || '')), nm = String((spot && spot.name) || '');
    return belt && /fan|pulley|blower|driven|jack ?shaft/i.test(nm) && !/motor/i.test(nm) ? 'driven' : 'motor';
  }
  // The speed typed for that shaft (tach or strobe), if any: the motor's measured speed, or the fan's on a belt drive.
  // A typed speed is a tach or strobe reading of one day: it is trusted only for readings taken the same local day it was typed
  // (m.runRpmT / m.fanRpmT, ms). One with no date (typed before Build 3.4) or from another day is not used for a new reading; the
  // recording is read for its own speed instead, and the reading says so (typedOld). Readings already saved keep what they say.
  const sameDay = (a, b) => { const x = new Date(Number(a)), y = new Date(Number(b)); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
  function typedSpeedOf(m, spot, t) {
    const drv = shaftOf(m, spot) === 'driven', v = Number(m && (drv ? m.fanRpm : m.runRpm)), at = Number(m && (drv ? m.fanRpmT : m.runRpmT));
    if (!(v > 0)) return null;
    return { rpm: v, t: at > 0 ? at : null, fresh: at > 0 && sameDay(at, t == null ? Date.now() : t) };
  }
  // The speed typed for that shaft, if it was typed the same day as the reading (t, ms; now when left out), else null.
  const typedRpmOf = (m, spot, t) => { const s = typedSpeedOf(m, spot, t); return s && s.fresh ? s.rpm : null; };
  // A typed speed that was not used because of its date: { rpm, t } (t null when it has none), for the note beside the reading.
  const typedOldOf = (m, spot, t) => { const s = typedSpeedOf(m, spot, t); return s && !s.fresh ? { rpm: s.rpm, t: s.t } : null; };
  // The one-line note for a reading whose typed speed was too old to use (r.typedOld), or ''.
  function typedOldSay(r) {
    const o = r && r.typedOld; if (!o || !(Number(o.rpm) > 0)) return '';
    const when = Number(o.t) > 0 ? 'is from ' + new Date(Number(o.t)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'has no date';
    const sp = r.speed || {}, got = (r.rpmSource === 'found' || r.rpmSource === 'record' || r.rpmSource === 'reading') && r.oneXHz;
    return 'Typed speed ' + when + (got ? '; used the speed found in the recording.' : sp.how === 'unclear' || r.rpmSource === 'unclear' ? "; the recording didn't show a clear speed, so none was used." : '; not used for this reading.');
  }
  // The running speed to hand the bearing check (Hz): the reading's 1x, except one found only from its harmonic comb, which the
  // bearing check does not use (it finds its own reference, as with no speed). r: the reading.
  const bearingRef = r => (r && r.speed && typeof r.speed === 'object' && r.speed.by === 'comb' ? null : (r && r.oneXHz) || null);
  // Why the app can't say more about a reading, in plain words (wording only: nothing here changes a grade or a check).
  // r: the reading (route point's vib, the check page's result, or a saved log line's data); m: the machine; spot: the spot.
  // -> codes, in this order: 'mic' phone mic, 'clip' cut off, 'dropout' sound dropped out, 'short' too short, 'range' under 600 RPM,
  // 'speed' running speed unclear, 'hand' held by hand (bearing check skipped), 'gear' / 'pump' no tooth or vane count on the machine.
  const PUMPS = { cc_pump: 1, frame_pump: 1, vert_pump: 1 };
  function cantTellWhy(r, m, spot) {
    if (!r || typeof r !== 'object' || r.notRunning || r.ungraded === 'notRunning') return [];
    const out = [], secs = Number(r.seconds), ty = String((m && m.type) || '');
    if (r.mode === 'mic' || r.ungraded === 'mic' || r.ungraded === 'copies') { out.push('mic'); if (secs > 0 && secs < 5) out.push('short'); return out; }
    if (r.ungraded === 'clip' || r.strong || (r.input && typeof r.input === 'object' && Number(r.input.clip) > 0.0005)) out.push('clip');
    // Under 5 s read because the rest dropped out (the reading keeps only its longest clean stretch): said as a dropout, not a short recording.
    if (r.incomplete || r.ungraded === 'incomplete' || (secs > 0 && secs < 5 && r.dropout && Number(r.dropout.missing) > 0)) out.push('dropout');
    else if (secs > 0 && secs < 5) out.push('short');
    const sp = r.speed && typeof r.speed === 'object' ? r.speed : null, hz = sp && Number(sp.hz) > 0 ? Number(sp.hz) : /^(typed|found|reading)$/.test(String(r.rpmSource || '')) && Number(r.oneXHz) > 0 ? Number(r.oneXHz) : 0;
    if (r.ungraded === 'range' || (hz > 0 && hz < 10)) out.push('range');
    else if (r.rpmSource === 'unclear' || r.rpmSource === 'none' || (sp && sp.how === 'unclear')) out.push('speed');
    if ((r.bearing && typeof r.bearing === 'object' && r.bearing.skip === 'hand') || /^hand/.test(String(r.mount || '')) || (spot && /^hand/.test(String(spot.mount || '')))) out.push('hand');
    const has = k => Number(m && m[k]) > 0 || Number(spot && spot[k]) > 0;
    if (ty === 'gear' && !has('teeth')) out.push('gear');
    if (PUMPS[ty] && !has('vanes')) out.push('pump');
    return out;
  }
  const CANT_SAY = { mic: 'the phone mic hears sound, not vibration', clip: 'the signal was cut off at the top', dropout: 'the sound dropped out part of the time',
    short: 'the recording is too short (record 10 seconds)', range: 'the machine turns under 600 RPM, below this check\'s range',
    speed: 'the running speed wasn\'t clear, so the pattern can\'t be read', hand: 'the sensor was held by hand, so the bearing check was skipped',
    gear: 'no gear tooth count on the machine, so gear mesh isn\'t checked', pump: 'no impeller vane count on the machine, so vane pass isn\'t checked' };
  // One short sentence, or '' when nothing applies.
  function cantTell(r, m, spot) {
    const w = cantTellWhy(r, m, spot); if (!w.length) return '';
    return "Can't tell more from this reading: " + w.map(k => CANT_SAY[k]).join('; ') + '.';
  }
  // ---------- Build 3.4: how sure a pattern is, and what would settle it (wording only) ----------
  // The classic single-sensor rules (ISO 18436-2 body of knowledge, fault analysis topics; J. I. Taylor, The Vibration Analysis
  // Handbook; J. S. Mitchell, Introduction to Machinery Analysis and Monitoring; Technical Associates of Charlotte, Illustrated Vibration
  // Diagnostic Chart; Mobius Institute's public articles on unbalance, misalignment and looseness; EASA's motor vibration guidance):
  //   unbalance: 1x dominant in the radial directions, little 2x or harmonics, little along the shaft; on an overhung rotor (a fan or
  //     impeller on the shaft end) 1x along the shaft is high too, so axial 1x alone doesn't say misalignment there.
  //   misalignment: 2x high against 1x (radial), and 1x or 2x high along the shaft (axial); the sure sign is phase about 180 degrees
  //     across the coupling, which one single-axis sensor with no tach can't measure.
  //   looseness: many whole multiples of 1x (3x to 10x) and half orders (0.5x, 1.5x, 2.5x); a big change of level across a joint shows
  //     where; a 2x rise on its own is also what a loose or uneven base (soft foot) gives, so 2x radial alone can't tell the two apart.
  // This app never claims phase. patternSure gives:
  //   { sure: 'likely' | 'possible', why: '' | plain reason it is only possible, settle: plain words on what would settle it }.
  // o: { code, pct (0-95, the pattern's fit), next: { code, pct } (the next best pattern of another kind) | null, speed ('typed' | 'record' |
  //   'found' | 'reading' | 'comb'), dir ('H' | 'V' | 'A' | ''), type (machine type), driven (fan side of a belt) }.
  // 'likely' needs a fit of 70 or more, 20 or more ahead of the next, and a speed typed or from the nameplate; a fit that needs a
  // second direction to tell it apart (2x radial: base or alignment) stays 'possible' and says so.
  const OVERHUNG = { dd_fan: 1, cc_pump: 1 };
  const SETTLE = {
    unbalance: "Take a reading along the shaft (axial) at the same bearing: out of balance shows little there, shafts out of line or a bent shaft show a lot. A phase check across the coupling also tells them apart, but this app can't measure phase.",
    unbalanceOverhung: "On an overhung fan or pump wheel, out of balance shows along the shaft too, so an axial reading can't rule it out. A phase check (this app can't measure phase) or a balance check by Ace settles it.",
    unbalanceBelt: "Look at the sheave for wobble and the fan wheel for buildup; a reading at the other end of the same shaft helps. A phase check (this app can't measure phase) or a balance check by Ace settles it.",
    misalignment: "Take readings along the shaft (axial) on both sides of the coupling: shafts out of line show high 1x or 2x there. An alignment check with a laser tool settles it. Phase across the coupling also confirms it, but this app can't measure phase.",
    misalignmentBelt: "Check the sheaves with a straightedge or a laser sheave tool, and the motor base bolts: a loose base gives the same 2x.",
    base: "Check each foot for soft foot and the base bolts (Ace loosens one bolt at a time with a dial indicator on the foot).",
    looseness: "Take readings down the stack at this spot: bearing cap, housing, foot, base and floor. A big drop between two of them shows the loose joint.",
    electrical: "An electrical 120 Hz line drops away the moment power is cut, while the mechanical lines coast down. Ace can watch a coast-down safely.",
    resonance: "A bump test with the machine stopped, or a reading at another speed, shows whether the base or frame rings at this frequency (Ace).",
    impacts: "Add the bearing number for this spot, and take the next reading with the sensor on a magnet on the bearing housing, so the early bearing check can look for its own fault rates.",
    belt: 'Look at the belts with a strobe light, and check belt wear, tension and sheave alignment.'
  };
  const SURE_NAME = { unbalance: 'out of balance', misalignment: 'shafts out of line', base: 'a loose or uneven base', looseness: 'loose or worn parts', electrical: 'an electrical cause', resonance: 'resonance', impacts: 'impacts', belt: 'the belts' };
  function patternSure(o) {
    o = o || {}; const code = o.code, ty = String(o.type || ''), pct = Number(o.pct) || 0, nx = o.next && Number(o.next.pct) > 0 ? o.next : null;
    let settle = SETTLE[code] || '';
    if (code === 'unbalance') settle = /^belt/.test(ty) ? SETTLE.unbalanceBelt : OVERHUNG[ty] ? SETTLE.unbalanceOverhung : SETTLE.unbalance;
    if (code === 'misalignment' && /^belt/.test(ty)) settle = SETTLE.misalignmentBelt;
    const why = [];
    if (/^(found|reading|comb)$/.test(String(o.speed || ''))) why.push("the running speed came from the recording, not a tach or the nameplate");
    if (nx && pct - Number(nx.pct) < 20) why.push(`${SURE_NAME[nx.code] || 'another cause'} fits almost as well`);
    // 2x in a radial reading: a loose or uneven base gives it as well as shafts out of line.
    if (code === 'misalignment' && o.dir !== 'A') why.push('a strong 2x across the shaft can also be a loose or uneven base');
    if (code === 'base') why.push('a strong 2x can also be a bent shaft');
    if (pct < 70) why.push('the pattern is only part of the shaking');
    return { sure: why.length ? 'possible' : 'likely', why: why.join('; '), settle };
  }
  // One or two sentences for the screen and the email: how sure, then what would settle it. '' when there is no pattern.
  function sureSay(s) {
    if (!s || !s.sure) return '';
    return (s.sure === 'likely' ? 'The pattern is clear.' : `Not sure: ${s.why}.`) + (s.settle ? ' To settle it: ' + s.settle : '');
  }
  function phoneScale() { try { const v = Number(localStorage.getItem('ace-vib-one-channel-fs')); return v > 0 ? v : null; } catch (e) { return null; } }

  return { parseWav, analyze, hint, LIMITS, FS, limitsFor, level5, pickChannel, toWav, readMeta, analyzeAuto, maybeStopped, fft, dropouts, knock, impactScore, slowBand, phoneScale, findSpeed, bearingCheck, bearingKeep, speedUsed, envelopeSpec, shaftOf, typedRpmOf, typedSpeedOf, typedOldOf, typedOldSay, sameDay, combSpeed, bearingRef, cantTellWhy, cantTell, beltInfo, patternSure, sureSay };
});
