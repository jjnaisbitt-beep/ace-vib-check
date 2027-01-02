/* Ace Reliability: made-up readings for the sample plant (window.AceSampleSignal). Plain script, no dependencies, works offline.
 *
 *   make({ kind, rpm, hp, level, sr, seconds, seed, twoX, knock, mode })  -> sig, the same shape the capture's listen() gives back
 *   forMachine(machine, spot, { site, mode, sr, seconds, take, visit })   -> sig that fits the sample plant's own story, or null off it
 *   ready(machine, spot, { site, mode })                                  makes that one ahead of START, a moment after the screen opens
 *   stream(sig, onChunk, { realtime, chunk, onProgress })                 -> { done: Promise<rec>, cancel() }, chunks at a sensor's pace
 *   listen(sig, tick, onChunk, ctl)                                       -> Promise<rec>, stands in for the page's own listen()
 *   sensorPlugged()                                                       -> Promise<bool>, true when an input named like the USB sensor is there
 *   kinds: healthy, unbalance (frosted fan), belt, misalign, bearing, loose, cavitation
 *
 * It only makes samples. The app's own code does the scaling, the numbers, the grade and the words, exactly as for a real reading.
 * Every sig and every rec carries sample:true: show the word SAMPLE wherever one is shown, and never save one to a real site.
 *
 * Sensor: two channels as the Digiducer sends them, A = g / 115.6 and B = g / 58.1. level = overall in in/s rms, 10 to 1000 Hz
 * (a whole number 1 to 5 means "somewhere inside that grade" for this HP). Phone mic (mode:'mic'): one channel, sound only,
 * rolled off under about 80 Hz as a phone is; level is then a grade 1 to 5.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.AceSampleSignal = factory(root);
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const FS_A = 115.6, FS_B = 58.1, G_IN = 386.09, TAU = 2 * Math.PI, LEAD_S = 0.5, DEC = 6;

  // ---------- seeded random ----------
  function hash(s) { let h = 2166136261; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  // Bell-curve numbers from a table of its quantiles: one shift-register step each, so a tablet makes half a million quickly.
  let BELL = null;
  function bell() {
    if (BELL) return BELL;
    const n = 4096, t = BELL = new Float32Array(n);
    for (let i = 0; i < n; i++) {   // Acklam's inverse normal, centre branch and tails
      const p = (i + 0.5) / n, tail = p < 0.02425 || p > 0.97575, q = tail ? Math.sqrt(-2 * Math.log(Math.min(p, 1 - p))) : p - 0.5, r = q * q;
      t[i] = tail ? (p < 0.5 ? 1 : -1) * (((((-0.007784894002430293 * q - 0.3223964580411365) * q - 2.400758277161838) * q - 2.549732539343734) * q + 4.374664141464968) * q + 2.938163982698783) /
          ((((0.007784695709041462 * q + 0.3224671290700398) * q + 2.445134137142996) * q + 3.754408661907416) * q + 1)
        : (((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r + 138.357751867269) * r - 30.66479806614716) * r + 2.506628277459239) * q /
          (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r + 66.80131188771972) * r - 13.28068155288572) * r + 1);
    }
    return t;
  }
  function Rng(seed) {
    let s = (hash(seed) || 1) | 0; const t = bell();
    const next = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s; };
    for (let i = 0; i < 8; i++) next();
    let forks = 0;   // a fresh start for every long run of noise: two runs from the same start would be the same noise, one sample apart
    return { fork: () => (hash(seed + '/' + ++forks) || 1) | 0, uni: () => (next() >>> 0) / 4294967296, norm: () => t[(next() >>> 7) & 4095] };
  }

  // ---------- building blocks (all in g for the sensor, in fractions of full scale for the mic) ----------
  // Velocity (in/s rms, 10 to 1000 Hz) that a one-sided acceleration spectrum psd(f), g^2/Hz, adds up to.
  function velOf(psd) { return Math.sqrt(across(10, 1000, f => { const k = G_IN / (TAU * f); return psd(f) * k * k; })); }
  // Area under fn(f) from lo to hi, in even steps of pitch.
  function across(lo, hi, fn) { const n = 240, a = Math.log(lo), d = (Math.log(hi) - a) / n; let s = 0; for (let i = 0; i < n; i++) { const f = Math.exp(a + (i + 0.5) * d); s += fn(f) * f * d; } return s; }
  // Band of noise (2-pole band pass, run twice when steep): coefficients, power gain and the response at f.
  function band(sr, fc, q, steep) {
    fc = Math.min(fc, sr * 0.45);
    const w = TAU * fc / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al, b = al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
    const H2 = f => { const c = Math.cos(TAU * f / sr), s = Math.sin(TAU * f / sr), c2 = 2 * c * c - 1, s2 = 2 * s * c;
      const nr = b - b * c2, ni = b * s2, dr = 1 + a1 * c + a2 * c2, di = -(a1 * s + a2 * s2); const h = (nr * nr + ni * ni) / (dr * dr + di * di); return steep ? h * h : h; };
    const p = across(1, sr / 2, H2) / (sr / 2);   // output power for white input of 1
    return { b, a1, a2, H2, p, steep };
  }
  function addNoise(out, rnd, B, rms, env) {
    const k = rms / Math.sqrt(B.p) * B.b, a1 = B.a1, a2 = B.a2, b2 = B.steep ? B.b : 0, n = out.length, t = bell(); let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0, s = rnd.fork();
    for (let i = 0; i < n; i++) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      const x = env ? t[(s >>> 7) & 4095] * env[(i / DEC) | 0] : t[(s >>> 7) & 4095], y = k * (x - x2) - a1 * y1 - a2 * y2; 
      if (b2) { const z = b2 * (y - y2) - a1 * z1 - a2 * z2; z2 = z1; z1 = z; out[i] += z; } else out[i] += y;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
    }
  }
  // What a hit sounds like in the metal: a couple of ringing modes that die away, with no steady push left over.
  function ring(sr, modes, sec) {
    const n = Math.round(sr * sec), h = new Float64Array(n); let sum = 0, w = 0;
    for (let i = 0; i < n; i++) { const t = i / sr; for (const [f, tau, a] of modes) h[i] += a * Math.exp(-t / tau) * Math.sin(TAU * f * t); }
    for (let i = 0; i < n; i++) { sum += h[i]; w += Math.exp(-i / n * 6); }
    let pk = 0; for (let i = 0; i < n; i++) { h[i] -= sum * Math.exp(-i / n * 6) / w; pk = Math.max(pk, Math.abs(h[i])); }
    for (let i = 0; i < n; i++) h[i] /= pk;
    return h;
  }
  const ringH2 = (h, sr, f) => { let c = 0, s = 0; for (let i = 0; i < h.length; i++) { c += h[i] * Math.cos(TAU * f * i / sr); s += h[i] * Math.sin(TAU * f * i / sr); } return (c * c + s * s) / (sr * sr); };
  function stamp(out, h, at, a) { const i0 = Math.round(at), n = Math.min(h.length, out.length - i0); if (i0 < 0) return; for (let i = 0; i < n; i++) out[i0 + i] += a * h[i]; }

  // ---------- the stories ----------
  // orders: [times running speed, relative velocity]. tones: [Hz, relative velocity]. Relative to each other; make() scales them.
  // floor: background roughness of a running machine in g rms. knock: how sharp the hits are (the app reads about 3 on a smooth machine).
  const SPEED = { healthy: 0.01, unbalance: 0.012, belt: 0.008, misalign: 0.01, bearing: 0.004, loose: 0.005, cavitation: 0.01 };   // how far running speed wanders
  const ABOUT = {
    healthy: 'A healthy machine: a clean line at running speed and a low, even floor.',
    unbalance: 'Frost on the fan blades: nearly all of the shaking is one big line at running speed.',
    belt: 'A belt drive out of line: strong 2x running speed at the motor, with the fan and belts turning slower underneath.',
    misalign: 'A pump out of line with its motor: the line at 2x running speed stands over the one at 1x.',
    bearing: 'Early bearing wear: tiny sharp hits that come and go once per turn and ring the housing. The overall is still modest.',
    loose: 'Something is loose: a long row of lines at every multiple of running speed, and half multiples between them.',
    cavitation: 'A pump starved of water: a rough, crackling roar with no clean line of its own.' };
  const KINDS = Object.keys(ABOUT);
  const LEVEL = { healthy: 0.024, unbalance: 0.224, belt: 0.142, misalign: 0.125, bearing: 0.084, loose: 0.15, cavitation: 0.13 };
  const CLASS = m => (/fan|tower|hvac|dust/.test(m) ? 'fan' : /pump/.test(m) ? 'pump' : m);

  // A loaded induction motor turns a little faster than its nameplate when it isn't at full load, never past synchronous.
  const SYNC = [3600, 1800, 1200, 900, 720, 600, 3000, 1500, 1000, 750];
  function realSpeed(rpm, rnd) { const s = SYNC.find(v => rpm < v && rpm >= 0.94 * v); return s ? rpm + (s - rpm) * (0.22 + 0.06 * rnd.uni()) : rpm; }   // about 75% load

  function recipe(kind, o, f1, rnd) {
    const j = v => v * (0.93 + 0.14 * rnd.uni()), r2 = d => (o.twoX > 0 ? o.twoX : d), T = [], fc = CLASS(o.type || '');
    if (kind === 'unbalance') return { orders: [[1, 1], [2, r2(0.09)], [3, j(0.03)], [4, j(0.012)]], tones: [[7 * f1, j(0.03)]], wob: 0.06 };
    if (kind === 'belt') {   // a slow fan behind a quarter-speed drive, the belts slower still: small lines far to the left of the motor's
      const fan = 0.25 * f1, blt = 0.1517 * f1, driven = o.spotRole === 'driven';
      return { orders: [[1, 1], [2, r2(driven ? 1.6 : 3.2)], [3, j(0.4)], [4, j(0.2)]], tones: [[fan, driven ? 0.7 : 0.3], [2 * fan * 1.003, driven ? 0.35 : 0.2], [2 * blt, j(0.22)], [3 * blt, j(0.35)], [4 * blt, j(0.3)]], wob: 0.05 };
    }
    if (kind === 'misalign') return { orders: [[1, 1], [2, r2(2.2)], [3, j(0.55)], [4, j(0.2)], [5, j(0.08)]], tones: [], wob: 0.02 };
    if (kind === 'loose') return { orders: [[0.5, j(0.3)], [1, 1], [1.5, j(0.3)], [2, Math.min(r2(0.72), 0.85)], [2.5, j(0.22)], [3, j(0.82)], [4, j(0.62)], [5, j(0.52)], [6, j(0.4)], [7, j(0.34)], [8, j(0.25)], [9, j(0.2)], [10, j(0.16)], [11, j(0.1)], [12, j(0.07)]].filter(x => x[0] * f1 > 10.5), tones: [], wob: 0.08 };
    if (kind === 'bearing') { const hit = (o.race === 'outer' ? 3.07 : 4.93) * f1;   // 8 balls: never a whole multiple of running speed
      return { orders: [[1, 1], [2, r2(0.55)], [3, j(0.24)]], tones: [[hit, 0.22], [hit - f1, 0.2], [hit + f1, 0.21], [2 * hit - f1, 0.09], [2 * hit + f1, 0.09]], wob: 0.03, hit }; }
    if (kind === 'cavitation') return { orders: [[1, 1], [2, 0.5]], tones: [[5 * f1, 0.8]], wob: 0.05 };   // small lines, under the roar
    if (fc === 'pump') T.push([6 * f1, j(0.09)]); else if (fc === 'fan') T.push([7 * f1, j(0.07)]);
    return { orders: [[1, 1], [2, r2(0.25)], [3, j(0.07)]], tones: T, wob: 0.03 };
  }

  // Running-speed lines and other slow content at sr/6, in g, over the lead-in and the reading.
  function slow(R, f1, sr, n, rnd, scale, spread) {
    const nd = Math.ceil(n / DEC) + 4, dt = DEC / sr, out = new Float64Array(nd), w1 = TAU * (0.23 + 0.1 * rnd.uni()), w2 = TAU * (0.61 + 0.2 * rnd.uni()), p1 = TAU * rnd.uni(), p2 = TAU * rnd.uni();
    const slowly = new Float32Array(nd), wander = new Float32Array(nd);   // load swings: a little louder and softer, a hair faster and slower
    for (let i = 0; i < nd; i++) { const t = i * dt, a = Math.sin(w1 * t + p1), b = Math.sin(w2 * t + p2); slowly[i] = 1 + R.wob * (0.7 * a + 0.5 * b); wander[i] = spread * 8 * (a + 0.4 * b); }
    const line = (f, v, order) => { if (!(v > 0)) return; const amp = v * scale * Math.SQRT2 * TAU * f / G_IN, ph = TAU * rnd.uni(), cw = Math.cos(TAU * f * dt), sw = Math.sin(TAU * f * dt); let c = Math.cos(ph), s = Math.sin(ph);
      for (let i = 0; i < nd; i++) { const e = order * wander[i]; out[i] += amp * slowly[i] * (s * (1 - 0.5 * e * e) + c * e); const t = c * cw - s * sw; s = s * cw + c * sw; c = t; } };
    R.orders.forEach(([k, v]) => line(k * f1, v, k)); R.tones.forEach(([f, v]) => line(f, v, f / f1));
    return out;
  }
  // Slow content up to the full rate (a smooth curve through four points), added to out.
  function lift(out, d) {
    const c = []; for (let k = 0; k < DEC; k++) { const t = k / DEC, t2 = t * t, t3 = t2 * t; c.push([-0.5 * t + t2 - 0.5 * t3, 1 - 2.5 * t2 + 1.5 * t3, 0.5 * t + 2 * t2 - 1.5 * t3, -0.5 * t2 + 0.5 * t3]); }
    for (let k = 0; k < DEC; k++) { const [a, b, e, g] = c[k]; for (let i = k, j = 1; i < out.length; i += DEC, j++) out[i] += a * d[j - 1] + b * d[j] + e * d[j + 1] + g * d[j + 2]; }
  }
  // Crackle: a rough envelope that jumps up in short bursts, average power 1.
  function crackle(n, sr, rnd, depth) {
    const nd = Math.ceil(n / DEC) + 4, e = new Float32Array(nd), a = Math.exp(-TAU * 45 * DEC / sr), b = Math.exp(-TAU * 1.5 * DEC / sr); let y = 0, z = 0, p = 0;
    const ga = Math.sqrt(1 - a * a), gb = Math.sqrt(1 - b * b);
    for (let i = 0; i < nd; i++) { y = a * y + ga * rnd.norm(); z = b * z + gb * rnd.norm(); e[i] = Math.exp(depth * y + 0.12 * z); p += e[i] * e[i]; }
    p = 1 / Math.sqrt(p / nd); for (let i = 0; i < nd; i++) e[i] *= p;
    return e;
  }
  // Hits at a bearing's own rate: a little uneven (rolling parts slip), stronger once per turn as the flaw passes the loaded side.
  function hits(rate, f1, sr, n, rnd, deep) {
    const at = [], am = []; let t = rnd.uni() / rate, m2 = 0;
    while (t * sr < n) { const z = Math.max(0, Math.cos(TAU * f1 * t)), a = (1 - deep + deep * z * Math.sqrt(z)) * (1 + 0.12 * rnd.norm()); at.push(t * sr); am.push(a); m2 += a * a; t += (1 + 0.012 * rnd.norm()) / rate; }
    return { at, am, m2: m2 / Math.max(1, at.length) };
  }
  // The page's own sharpness number: kurtosis over 1 kHz in quarter seconds, the middle one. A second of the hits alone is run through
  // the same high pass, so the noise to lay under them (as power over 1 kHz per hit power) follows for any wanted number.
  function hipass(sr) { const w = TAU * 1000 / sr, c = Math.cos(w), a = Math.sin(w) / Math.SQRT2, a0 = 1 + a; return { b0: (1 + c) / 2 / a0, b1: -(1 + c) / a0, a1: -2 * c / a0, a2: (1 - a) / a0 }; }
  const hi2 = f => { const q = Math.pow(f / 1000, 4); return q / (1 + q); };
  function sharpness(h, H, sr) {
    const n = Math.min(H.at.length > 800 ? sr : 3 * sr, Math.round(H.at[H.at.length - 1])), x = new Float64Array(n), F = hipass(sr); for (let i = 0; i < H.at.length && H.at[i] < n; i++) stamp(x, h, H.at[i], H.am[i]);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, p = 0; const q = Math.floor(sr / 4), ks = [];
    for (let s = 0; s + q <= n; s += q) { let m2 = 0, m4 = 0; for (let i = s; i < s + q; i++) { const v = x[i], y = F.b0 * (v + x2) + F.b1 * x1 - F.a1 * y1 - F.a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; const d = y * y; m2 += d; m4 += d * d; } ks.push(m4 * q / (m2 * m2)); p += m2 / q; }
    const pw = p / ks.length; ks.sort((a, b) => a - b); const k = ks[ks.length >> 1];
    return { p: pw, k, noiseFor: t => { const f = Math.min(0.97, Math.sqrt((t - 3) / Math.max(k - 3, 0.1))); return pw * (1 / f - 1); } };
  }
  const over1k = (B, sr) => across(100, sr / 2, f => B.H2(f) * hi2(f)) / (sr / 2) / B.p;   // share of a band's power over 1 kHz

  // ---------- sensor ----------
  function limitsOf(o) { const V = root.AceVib || o.AceVib; return V && V.limitsFor ? V.limitsFor({ hp: o.hp }).cuts : null; }
  function levelOf(o) {
    const v = Number(o.level); if (!(v > 0)) return LEVEL[o.kind];
    if (v !== Math.round(v) || v > 5) return v;
    const c = limitsOf(o); if (!c) return LEVEL[o.kind];
    return [0.8 * c[0], (c[0] + c[1]) / 2, (c[1] + c[2]) / 2, (c[2] + c[3]) / 2, 1.25 * c[3]][v - 1];
  }
  function makeSensor(o) {
    const { kind, sr, seconds } = o, rnd = Rng(o.seed), rpm = o.rpm, f1 = o.hz || realSpeed(rpm, rnd) / 60, L = levelOf(o);
    const lead = Math.round(LEAD_S * sr), n = lead + Math.round(seconds * sr), g = new Float64Array(n);
    const R = recipe(kind, o, f1, rnd), size = Math.min(1.6, 0.75 + (Number(o.hp) || 15) / 120);
    // Texture first (floor, hits, roar): what it adds to the overall is worked out, and the lines make up the rest of the level.
    const N = [];   // [band, g rms, envelope?]
    const rough = Math.min(1.3, 0.55 + 6 * L) * size;
    N.push([band(sr, 900, 0.35), 0.014 * rough * (kind === 'loose' ? 2 : 1), 0], [band(sr, 3600, 0.6), 0.02 * rough * (kind === 'loose' ? 2.2 : 1), 0]);
    let H = null, h = null, amp = 0, vHit = 0;
    if (kind === 'bearing') {
      h = ring(sr, [[2850, 0.0005, 1], [4700, 0.0003, 0.6]], 0.004); H = hits(R.hit, f1, sr, n, rnd, o.race === 'outer' ? 0.12 : 0.72);
      amp = 1.15 * Math.sqrt(L / 0.084) * size / Math.sqrt(H.m2) * 0.6;
      const room = amp * amp * sharpness(h, H, sr).noiseFor(o.knock || 11), s0 = over1k(N[0][0], sr); N[0][1] = Math.min(N[0][1], Math.sqrt(0.4 * room / s0)); N[1][1] = Math.sqrt((room - s0 * N[0][1] * N[0][1]) / over1k(N[1][0], sr));
      vHit = velOf(f => 2 * R.hit * H.m2 * amp * amp * ringH2(h, sr, f));
    }
    if (kind === 'cavitation') { N.push([band(sr, Math.max(400, Math.min(800, 13.5 * f1)), 1.5, true), 1, 1], [band(sr, 3400, 0.7, true), 0.32, 1]); }
    if (kind === 'loose') { h = ring(sr, [[1700, 0.0011, 1], [3300, 0.0006, 0.5]], 0.008); H = hits(f1, f1, sr, n, rnd, 0.1); amp = 0.5 * Math.sqrt(L / 0.15) * size; N[1][1] = Math.max(N[1][1], amp * Math.sqrt(sharpness(h, H, sr).noiseFor(o.knock || 4) / over1k(N[1][0], sr))); vHit = velOf(f => 2 * f1 * H.m2 * amp * amp * ringH2(h, sr, f)); }
    const v = N.map(([B]) => velOf(f => 2 / sr * B.H2(f) / B.p));   // in/s rms for 1 g rms of each band
    if (kind === 'cavitation') { const s = L * 0.995 / Math.hypot(v[2] * N[2][1], v[3] * N[3][1]); N[2][1] *= s; N[3][1] *= s; }
    let tex = Math.sqrt(N.reduce((s, x, i) => s + (x[1] * v[i]) ** 2, 0) + vHit * vHit);
    if (kind !== 'cavitation' && tex > 0.5 * L) { const s = 0.5 * L / tex; N.forEach(x => { x[1] *= s; }); amp *= s; tex *= s; }
    const all = R.orders.map(([k, a]) => [k * f1, a]).concat(R.tones), rss = Math.sqrt(all.reduce((s, [f, a]) => s + (f >= 10 ? a * a : 0), 0)), hum = (kind === 'cavitation' ? 0.02 : 0.05) * L;
    const scale = Math.sqrt(Math.max(kind === 'cavitation' ? 0 : 1e-12, kind === 'cavitation' ? 0.0028 * L * L : L * L - tex * tex - hum * hum)) / (rss * (1 + 0.18 * R.wob * R.wob));
    R.tones.push([120, hum / scale]);
    // Lines, floor and roar, then the hits.
    lift(g, slow(R, f1, sr, n, rnd, scale, SPEED[kind]));
    const env = kind === 'cavitation' ? crackle(n, sr, rnd, 0.36) : null;
    N.forEach(([B, a, e]) => addNoise(g, rnd, B, a, e ? env : null));
    if (H) for (let i = 0; i < H.at.length; i++) stamp(g, h, H.at[i], amp * H.am[i]);
    setDown(g, lead, sr, rnd);
    // The two channels, each with its own trace of converter noise.
    const a = new Float64Array(n), b = new Float64Array(n), eps = 0.0011 / 2147483648; let s = rnd.fork();
    for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; a[i] = (g[i] + eps * s) / FS_A; b[i] = (g[i] + eps * (s << 9)) / FS_B; }
    return { sr, chs: [a.subarray(lead), b.subarray(lead)], lead: [a.subarray(0, lead), b.subarray(0, lead)], f1, level: L };
  }
  // The first half second: the sensor in a hand, the magnet touching down, a small rock as it seats, then the machine comes through.
  // The capture throws this part away; only the live view sees it.
  function setDown(g, lead, sr, rnd) {
    let pk = 0; for (let i = lead; i < Math.min(g.length, lead + sr); i++) pk = Math.max(pk, Math.abs(g[i]));
    const h = ring(sr, [[620, 0.004, 0.7], [1900, 0.0022, 1], [3400, 0.0012, 0.5]], 0.03), hit = Math.min(12, Math.max(0.5, 3.2 * pk)), t0 = 0.14, t1 = 0.19 + 0.02 * rnd.uni(), t2 = 0.235;
    for (let i = 0; i < lead; i++) { const t = i / sr, u = Math.max(0, Math.min(1, (t - t0) / 0.2)), c = 0.04 + 0.96 * u * u * (3 - 2 * u); g[i] = g[i] * c + 0.0016 * rnd.norm() + (t < t0 ? 0.03 * Math.sin(TAU * 3.1 * t + 1) * (1 - t / t0) : 0); }
    const pre = g.subarray(0, lead); stamp(pre, h, t0 * sr, hit); stamp(pre, h, t1 * sr, -0.45 * hit); stamp(pre, h, t2 * sr, 0.18 * hit);
  }

  // ---------- phone mic ----------
  // A phone hears sound in the air, and little of it under about 50 Hz: running speed itself is mostly missing, as on a real phone.
  const OCT = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
  const micHears = f => { const r = f / 80, q = r * r; return q / Math.sqrt(1 + q * q); };
  // Lines [times running speed or Hz, relative loudness], even noise by octave (relative dB), knock rate.
  const MIC = {
    healthy: { lines: [['hz', 120, 1], ['hz', 240, 0.3], ['hz', 360, 0.2], ['x', 1, 0.8]], oct: [-10, -8, -12, -15, -19, -24, -29, -34] },
    unbalance: { lines: [['hz', 120, 0.8], ['x', 1, 3], ['x', 7, 0.35]], oct: [-4, -5, -8, -11, -15, -21, -27, -33], up: [63, 125] },
    belt: { lines: [['hz', 120, 0.8], ['x', 2, 0.9]], oct: [-6, -6, -4, -5, -13, -20, -27, -33], up: [250, 500] },
    misalign: { lines: [['hz', 120, 0.8], ['x', 2, 1.4], ['x', 4, 0.3]], oct: [-7, -6, -6, -9, -14, -21, -27, -33], up: [250, 500] },
    bearing: { lines: [['hz', 120, 0.7], ['hz', 240, 0.2]], oct: [-10, -9, -13, -16, -20, -27, -31, -36], up: [2000, 4000], rate: 4.93, ring: [[2900, 0.0011, 1], [4300, 0.0007, 0.5]] },
    loose: { lines: [['hz', 120, 0.7], ['x', 2, 0.6]], oct: [-8, -7, -10, -13, -18, -26, -31, -36], up: [500, 1000], rate: 1, ring: [[1350, 0.0045, 1], [2300, 0.003, 0.8]] },
    cavitation: { lines: [['hz', 120, 0.25], ['x', 5, 0.15]], oct: [-18, -17, -17, -16, -12, -7, -4, -7], up: [2000, 4000, 8000], rough: 1 } };
  const KNOCK = [0, 0, 0, 7.4, 10.4, 15], UP = [0, 0, 2.8, 5, 7, 10];   // aims for the middle of each step the app uses
  function makeMic(o) {
    const { kind, sr, seconds } = o, rnd = Rng(o.seed + ':mic'), f1 = o.hz || realSpeed(o.rpm, rnd) / 60, M = MIC[kind], lead = Math.round(LEAD_S * sr), n = lead + Math.round(seconds * sr), x = new Float64Array(n);
    const grade = Math.max(1, Math.min(5, Math.round(Number(o.level)) || (kind === 'healthy' ? 1 : kind === 'bearing' || kind === 'loose' ? 4 : 2)));
    const Bs = OCT.map(f => band(sr, Math.min(f, sr * 0.42), 0.95, true)), knocks = M.rate && grade >= 3;
    // Octave powers wanted. With this spot's normal at hand (like), its own octaves, plus the change that belongs to this kind.
    let want = M.oct.map(d => Math.pow(10, d / 10)), P0 = 1;
    if (o.like && Array.isArray(o.like.bands)) {
      let nf = 1; while (nf * 2 <= sr * 0.35) nf *= 2;   // the page's octave numbers are sums over its own spectrum: back to power
      const k = 0.375 * nf * nf / 2; want = o.like.bands.map(b => (b == null ? 0 : Math.pow(10, b / 10) / k)); P0 = 0;
      const up = grade > 1 && !knocks ? UP[grade] : 0; if (up) want = want.map((p, i) => p * Math.pow(10, ((M.up || []).includes(OCT[i]) ? up : up * 0.25) / 10));
    }
    const hum = P0 ? [] : [[1, 120, M.rough ? 0.3 : 0.75], [2, 240, M.rough ? 0.1 : 0.4]].map(([i, f, share]) => { const p = want[i] * share; want[i] -= p; return ['is', f, Math.sqrt(2 * p)]; });   // the motor's hum, inside the octaves it belongs to
    // Neighbouring bands leak into each other: settle the gains until each octave holds what it should.
    const inBand = OCT.map(f => Bs.map(B => { let s = 0; const m = 40, lo = f / Math.SQRT2, d = (Math.min(f * Math.SQRT2, sr / 2) - lo) / m; for (let i = 0; i < m; i++) s += B.H2(lo + (i + 0.5) * d) * d; return s / (sr / 2 * B.p); }));
    const gain = want.slice(); for (let r = 0; r < 40; r++) { const got = inBand.map(row => row.reduce((s, v, i) => s + v * gain[i], 0)); gain.forEach((v, i) => { if (v > 0) gain[i] = v * Math.pow(want[i] / (got[i] || 1e-30), 0.6); }); }
    const env = M.rough ? crackle(n, sr, rnd, 0.3) : null;
    Bs.forEach((B, i) => { if (gain[i] > 0) addNoise(x, rnd, B, Math.sqrt(gain[i]), env && i > 3 ? env : null); });
    M.lines.concat(hum).forEach(([u, k, a]) => { const f = u === 'x' ? k * f1 : k, w = TAU * f / sr, ph = TAU * rnd.uni(), g = u === 'is' ? a : P0 ? a * micHears(f) : 0; if (g < 1e-6) return;
      let c = Math.cos(ph) * g, s = Math.sin(ph) * g; const cw = Math.cos(w), sw = Math.sin(w); for (let i = 0; i < n; i++) { x[i] += s; const t = c * cw - s * sw; s = s * cw + c * sw; c = t; } });
    if (knocks) {   // knocks through the air, sized against the sound already there over 1 kHz
      const rate = M.rate * f1, cap = 0.075 / rate, h = ring(sr, M.ring.map(([f, tau, a]) => [f, Math.min(tau, cap), a]), Math.min(0.02, 6 * cap)), H = hits(rate, f1, sr, n, rnd, M.rate > 1 ? 0.6 : 0.15);
      const hi = Bs.reduce((s, B, i) => s + gain[i] * over1k(B, sr), 0), a = Math.sqrt(hi / sharpness(h, H, sr).noiseFor(o.knock || KNOCK[grade] * (kind === 'loose' ? 0.98 : 1))); for (let i = 0; i < H.at.length; i++) stamp(x, h, H.at[i], a * H.am[i]);
    }
    if (P0) { let p = 0; for (let i = lead; i < n; i++) p += x[i] * x[i]; const k = Math.pow(10, (o.loud || -37) / 20) / Math.sqrt(p / (n - lead)); for (let i = 0; i < n; i++) x[i] *= k; }
    for (let i = 0; i < lead; i++) { const u = Math.min(1, i / (0.3 * sr)); x[i] *= 0.15 + 0.85 * u * u; }   // the phone comes up to the spot
    return { sr, chs: [x.subarray(lead)], lead: [x.subarray(0, lead)], f1, level: grade };
  }

  function make(o) {
    o = Object.assign({}, o); o.kind = KINDS.includes(o.kind) ? o.kind : 'healthy'; o.sr = Number(o.sr) > 0 ? Number(o.sr) : 48000; o.seconds = Number(o.seconds) > 0 ? Number(o.seconds) : 10;
    o.rpm = Number(o.rpm) >= 300 && Number(o.rpm) <= 7200 ? Number(o.rpm) : 1780; o.mode = o.mode === 'mic' ? 'mic' : 'sensor';
    if (o.seed == null) o.seed = o.kind + ':' + o.rpm;
    const s = o.mode === 'mic' ? makeMic(o) : makeSensor(o);
    return Object.assign(s, { sample: true, mode: o.mode, kind: o.kind, about: ABOUT[o.kind], rpm: o.rpm, seconds: o.seconds, seed: o.seed, label: 'SAMPLE: made-up reading' });
  }

  // ---------- the sample plant ----------
  // By machine key, one kind per spot (07-sample-plant). Not listed: healthy, unless its own last reading says otherwise.
  // Conveyor drive 5 was never checked, so its first reading is a find: a good level, with a bearing starting to knock in the gearbox.
  // Mixer drive 2's gearbox (Build 3.3): a level still in range, with an outer race starting to knock; the early bearing check finds it.
  const STORY = { m01: ['unbalance'], m02: ['belt'], m03: ['misalign'], m09: ['healthy', 'bearing'], m10: ['healthy', 'bearing'] };
  const FRESH = { m08: [0.021, 0.026], m10: [0.024, 0.052] };
  // Which take reads exactly what the history says (0.084 here is 0.084 on Home, 0.214 on Boiler feed pump 2), to three places. demo.test.js checks both
  // story spots with the app's own analysis; change the take here if a new number ever misses.
  const SALT = { 'm01:main': 2 };
  const onSample = (m, site) => !!((m && m.demo === true) || (site && site.demo === true));
  // What the sample plant's history says for one spot on one visit (the last one, or visit 0 to 6 to replay an earlier month).
  function visitOf(m, sp, visit) {
    const L = (m.log || []).filter(e => e && e.tool === 'vib' && e.data && e.data.mode === 'sensor' && !e.fixed && (Array.isArray(e.data.bySpot) ? e.data.bySpot.some(b => b.id === sp.id) : e.data.spot === sp.id));
    const e = L[visit == null ? L.length - 1 : visit], d = e && e.data, b = d && (d.bySpot || []).find(x => x.id === sp.id) || d;
    if (!b) return { val: 0, r2: 0, hz: 0, knock: 0 };
    return { val: Number(b.val != null ? b.val : b.value) || 0, r2: Number(b.twoXoverOneX) || 0, hz: Number(b.oneXHz) || 0, knock: d.spot === sp.id ? Number(d.knock) || 0 : 0 };
  }
  // Keeps a value a few percent off a grade line, so the made-up reading lands on the side the story is on.
  function clear(v, cuts) { if (cuts) for (const c of cuts) { if (v >= c && v < c * 1.012) return c * 1.012; if (v < c && v > c * 0.988) return c * 0.988; } return v; }
  // The last reading made is kept: the same machine, spot and history give the same samples. ready() makes it while the person looks at
  // the START screen, so START answers at once.
  let lastKey = '', lastSig = null, readyT = 0;
  function kept(o) { const k = JSON.stringify([o, root.AceVib ? 1 : 0]); if (k !== lastKey) { lastSig = make(o); lastKey = k; } return Object.assign({}, lastSig); }
  function ready(m, spot, o) { clearTimeout(readyT); if (m && onSample(m, o && o.site)) readyT = setTimeout(() => { try { forMachine(m, spot, o); } catch (e) { /* START makes it then */ } }, 450); }
  function forMachine(m, spot, o) {
    o = o || {}; if (!m || !onSample(m, o.site)) return null;   // never on a real site
    const spots = Array.isArray(m.spots) ? m.spots : [], sp = spot && typeof spot === 'object' ? spot : spots.find(s => s.id === spot) || spots[0] || { id: 'main', name: 'Motor' };
    const i = Math.max(0, spots.indexOf(sp)), key = String(m.key || m.id || '').replace(/^demo-/, ''), cuts = limitsOf({ hp: m.hp }), mode = o.mode === 'mic' ? 'mic' : 'sensor';
    const was = visitOf(m, sp, o.visit), val = was.val, tell = STORY[key] || (Array.isArray(m.sampleKinds) ? m.sampleKinds : null), knocks = was.knock >= 4;
    let kind = o.kind || sp.sampleKind || (tell ? tell[Math.min(i, tell.length - 1)] : knocks ? 'bearing' : '');
    if (tell && !o.kind && val && val < 0.03) kind = 'healthy';   // an earlier month, before the trouble
    if (!KINDS.includes(kind)) kind = val < (cuts ? cuts[1] : 0.07) ? 'healthy' : m.type === 'belt_fan' ? 'belt' : was.r2 > 1.5 ? 'misalign' : CLASS(m.type) === 'fan' ? 'unbalance' : 'loose';
    const f = Number(m.rpm) / 60, base = { kind, rpm: m.rpm, hz: Math.abs(was.hz / f - 1) < 0.04 ? was.hz : 0, hp: m.hp, type: m.type, sr: o.sr, seconds: o.seconds, mode, seed: [key, sp.id, kind, o.visit == null ? '' : o.visit, o.take || SALT[key + ':' + sp.id] || 0].join(':'), spotRole: i > 0 ? 'driven' : 'motor' };
    const tag = { machineId: m.id, spotId: sp.id };
    if (mode === 'mic') return Object.assign(kept(Object.assign(base, { like: sp.base || null, level: o.level || (kind === 'healthy' ? 1 : kind === 'bearing' ? 3 : null) })), tag);
    const level = Number(o.level) > 0 ? o.level : val ? clear(val, cuts) : (FRESH[key] || [])[i] || 0.026;
    return Object.assign(kept(Object.assign(base, { level, twoX: was.r2, knock: knocks ? was.knock : 0, race: o.race || (knocks || (tell && kind === 'bearing') ? 'outer' : 'inner') })), tag);
  }

  // ---------- playing it ----------
  // onChunk(ch0, ch1 | null, sr) gets Float32Array pieces: first the half second of set-down (dropped from the reading, as the real
  // capture does), then the reading. realtime false runs flat out. The clock sets the pace, so a slow tablet never drifts behind.
  function stream(sig, onChunk, o) {
    o = o || {}; const real = o.realtime !== false, step = o.chunk || 1024, two = sig.chs.length > 1, nl = sig.lead ? sig.lead[0].length : 0, n = sig.chs[0].length, total = nl + n;
    let at = 0, timer = null, over = false, fail = null, t0 = 0;
    const now = () => (root.performance && root.performance.now ? root.performance.now() : Date.now());
    const cut = (c, a, b) => { const out = new Float32Array(b - a); if (a < nl) out.set(sig.lead[c].subarray(a, Math.min(b, nl))); if (b > nl) out.set(sig.chs[c].subarray(Math.max(0, a - nl), b - nl), Math.max(0, nl - a)); return out; };
    const done = new Promise((ok, no) => {
      fail = no;
      const run = () => {
        if (over) return;
        let due = real ? Math.floor((now() - t0) / 1000 * sig.sr) : total;
        if (real && due - at > sig.sr * 0.5) { t0 += (due - at - step) / sig.sr * 1000; due = at + step; }   // the page was held up: carry on from here, no rush of old samples
        due = Math.min(total, Math.max(due, at ? 0 : step));
        while (!over && at < total && (at + step <= due || (due === total && at < total))) {
          const b = Math.min(total, at + step), c0 = cut(0, at, b), c1 = two ? cut(1, at, b) : null; at = b;
          if (onChunk) { try { onChunk(c0, c1, sig.sr); } catch (e) { /* the live view never stops a reading */ } }
          if (o.onProgress) { try { o.onProgress(Math.max(0, at - nl) / n); } catch (e) { /* only for the live view */ } }
        }
        if (over) return;
        if (at >= total) { over = true; ok({ sr: sig.sr, x: sig.chs[0], chs: sig.chs, label: '', settings: {}, worklet: false, chIn: sig.chs.length, sample: true, kind: sig.kind }); return; }
        timer = setTimeout(run, real ? Math.max(4, (at + step) / sig.sr * 1000 - (now() - t0)) : 0);
      };
      timer = setTimeout(() => { t0 = now(); run(); }, 0);
    });
    return { done, cancel() { if (over) return; over = true; clearTimeout(timer); const e = new Error('Stopped'); e.name = 'AbortError'; fail(e); } };
  }
  // Same contract as the page's listen(seconds, tick, onChunk, ctl): ctl.cancel() stops it with an AbortError and keeps nothing.
  function listen(sig, tick, onChunk, ctl) {
    const s = stream(sig, onChunk, { onProgress: tick, realtime: !(ctl && ctl.fast) });
    if (ctl) { ctl.cancel = s.cancel; if (ctl.stopped) s.cancel(); }
    return s.done;
  }
  // Names are only given once the microphone has been allowed before; with no name this says false, and the sample plays.
  function sensorPlugged() {
    const md = typeof navigator !== 'undefined' && navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return Promise.resolve(false);
    return md.enumerateDevices().then(l => l.some(d => d.kind === 'audioinput' && /digiducer|333d|usb.*(audio|sensor|accel)/i.test(d.label || '')), () => false);
  }

  return { make, forMachine, ready, stream, listen, sensorPlugged, KINDS, ABOUT, STORY, onSample, sample: true };
});
