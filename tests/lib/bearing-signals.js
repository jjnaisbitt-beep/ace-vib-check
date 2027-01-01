// Made-up vibration signals for the early bearing check (Build 3.3): healthy, unbalance, misalignment, electrical 120 Hz, looseness,
// broadband noise, an outer race on a drive, a weak outer race and belt slap. All made up; no customer data.
// made-up signals: healthy, unbalanced, electrical (120 Hz), noisy broadband, belt, bearing outer race. returns {name, x, sr, fsG, rpm}
const sr = 48000, n = sr * 10, FS = 58.1;
function rnd(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) / 4294967296) - 0.5; }; }
const vel = (ips, f, t, ph) => ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * t + (ph || 0));
function make(name, f1, parts, opts) {
  opts = opts || {}; const r = rnd(opts.seed || 3), x = new Float64Array(n);
  // a resonance excited by impacts at rate fi (with slight jitter), ring at 3.2 kHz
  let next = opts.fi ? 0.01 : Infinity, ring = 0, ringT = -1;
  for (let i = 0; i < n; i++) { const t = i / sr; let v = 0;
    parts.forEach(([ips, f, ph]) => { v += vel(ips, f, t, ph); });
    if (opts.fi && t >= next) { ringT = t; ring = opts.ig * (1 + 0.3 * r()); next += (1 / opts.fi) * (1 + 0.004 * r()); }
    if (ringT >= 0) v += ring * Math.exp(-(t - ringT) * 900) * Math.sin(2 * Math.PI * 3200 * (t - ringT));
    v += (opts.noise || 0.01) * r() * 2;   // broadband (g)
    x[i] = v / FS; }
  return { name, x, sr, fsG: FS, rpm: opts.rpm || null, f1 };
}
module.exports = () => [
  make('healthy motor', 29.6, [[0.03, 29.6], [0.008, 59.2]], { rpm: 1780 }),
  make('unbalance', 29.6, [[0.25, 29.6], [0.02, 59.2]], { rpm: 1780, seed: 5 }),
  make('misalignment 2x', 29.6, [[0.05, 29.6], [0.16, 59.2], [0.03, 88.8]], { rpm: 1780, seed: 6 }),
  make('electrical 120 Hz', 29.6, [[0.04, 29.6], [0.12, 120]], { rpm: 1780, seed: 7, fi: 120, ig: 1.5 }),
  make('looseness 1x family', 29.6, [[0.08, 29.6], [0.05, 59.2], [0.04, 88.8], [0.03, 118.4], [0.02, 148]], { rpm: 1780, seed: 8, fi: 29.6, ig: 2 }),
  make('noisy broadband 4 g', 29.6, [[0.03, 29.6]], { rpm: 1780, seed: 9, noise: 7 }),
  make('outer race on VFD', 43.85, [[0.03, 43.85]], { rpm: 3579, seed: 10, fi: 136.4, ig: 3, noise: 1 }),
  make('weak outer race', 29.6, [[0.04, 29.6]], { rpm: 1780, seed: 11, fi: 107.2, ig: 0.6, noise: 1.2 }),
  make('belt slap 0.4x', 29.6, [[0.04, 29.6], [0.03, 11.9], [0.015, 23.8]], { rpm: 1780, seed: 12, fi: 11.9, ig: 0.8, noise: 0.5 }),
];
