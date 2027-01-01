/* Ace Reliability: a small table of common motor and fan bearings and their fault rates (window.AceBearings). Plain script, offline.
 *
 * A damaged bearing hits at a rate set by its own geometry, as a multiple of the speed of the shaft it sits on ("orders", per 1x):
 *   BPFO  ball pass frequency, outer race      BPFI  ball pass frequency, inner race
 *   BSF   ball (roller) spin frequency         FTF   fundamental train (cage) frequency
 * With the bearing number on a spot, the early bearing check (AceVib.bearingCheck) looks for the envelope lines at exactly these rates
 * instead of only searching blind. Nothing here changes a grade.
 *
 *   AceBearings.ROWS                 -> [{ id, kind, f:{ bpfo, bpfi, bsf, ftf }, q, src }] the table (below, with its sources)
 *   AceBearings.find(text)           -> the row for a typed bearing number ('6309-2Z/C3', 'SKF 6205 2RS', '22217 EAKW33'), or null
 *   AceBearings.search(text, n)      -> up to n rows whose number starts with (then contains) the typed digits, for the pick list
 *   AceBearings.fromGeometry(z, d, D, deg) -> { bpfo, bpfi, bsf, ftf } from rolling element count z, element diameter d, pitch
 *                                       diameter D (same unit) and contact angle in degrees (0 for deep groove and cylindrical)
 *   AceBearings.clean(f)             -> { bpfo, bpfi, bsf, ftf } with four sensible numbers (typed by the tech), or null
 *   AceBearings.factorsOf(spot)      -> { f, id, src:'typed'|'table', q } for a spot (spot.bearingF wins, else the table row for
 *                                       spot.bearing), or null when the spot has no usable bearing
 *   AceBearings.label(spot)          -> 'Bearing 6309' style text for the spot, or ''
 *   AceBearings.editorHtml(key, spot) / wire(root, key, spot, onSave) -> the optional Bearing number field of a spot editor
 *
 * FORMULAS (no slip; rolling elements roll on the races), with fr the shaft speed, z the number of rolling elements, d the element
 * diameter, D the pitch diameter and a the contact angle:
 *   FTF = fr/2 (1 - d/D cos a)   BPFO = z FTF = z/2 fr (1 - d/D cos a)   BPFI = z/2 fr (1 + d/D cos a)   BSF = D/(2d) fr (1 - (d/D cos a)^2)
 *   Source: S. J. Lacey, "An Overview of Bearing Vibration Analysis", Schaeffler UK technical paper, section 3,
 *     https://www.schaeffler.com/remotemedien/media/_shared_media/08_media_library/01_publications/schaeffler_2/technicalpaper_1/download_1/vibration_analysis_en_en.pdf
 *     (read 2027-01-01); the same formulas in NI's LabVIEW Sound and Vibration Toolkit help, "Calculate Characteristic Frequencies
 *     and Orders", https://www.ni.com/docs/en-US/bundle/labview-sound-and-vibration-toolkit/page/calculating-characteristic-frequencies-and-or.html
 *     (read 2027-01-01). Both note that real bearings slip a little, so measured rates differ slightly from these: R. B. Randall and
 *     J. Antoni, "Rolling element bearing diagnostics - A tutorial", Mechanical Systems and Signal Processing 25(2) (2011) 485-520,
 *     put that slip at about 1 to 2%, which the check allows for.
 *
 * SOURCES: every row is copied from the maker's own data sheet for that bearing: NTN-SNR (NTN Europe) "Technical data" sheets, which
 * print BPFO, BPFI, FTF and the rolling element's over-rolling frequency at 60 rpm (so per 1x). Only four numbers per bearing are kept.
 * NTN-SNR's "BSF" is the over-rolling frequency on the rolling element, which is twice the ball spin frequency (its own "BRF" line, where
 * printed, is the spin): bsf below is the spin, half of NTN-SNR's BSF, the same BSF as the formula above. Every deep groove row was
 * checked against the formulas: BPFO + BPFI is a whole number of balls, FTF = BPFO / z, and the spin follows from the same d/D within
 * 0.2%. Spherical roller rows include their contact angle (spin about 1% under the zero-angle figure, as expected).
 * The sheets were reached through RS Components' document server (docs.rs-online.com, the maker's PDF as published), read 2027-01-01:
 *   6203   https://docs.rs-online.com/f397/A700000012001860.pdf   (6203)
 *   6204   https://docs.rs-online.com/1915/A700000011999881.pdf   (6204ZZ)
 *   6205   https://docs.rs-online.com/d7f1/A700000011999936.pdf   (6205)
 *   6206   https://docs.rs-online.com/5868/A700000012000320.pdf   (6206ZZC3)
 *   6208   https://docs.rs-online.com/f50f/A700000012000734.pdf   (6208ZZ; printed to 0.1 only, so q 0.05)
 *   6209   https://docs.rs-online.com/077b/A700000012000846.pdf   (6209EEC3)
 *   6210   https://docs.rs-online.com/1ad8/A700000014912417.pdf   (6210.ZZ)
 *   6211   https://docs.rs-online.com/c918/A700000014993480.pdf   (6211.ZZ)
 *   6212   https://docs.rs-online.com/c1bc/A700000014894264.pdf   (6212.ZZ)
 *   6215   https://docs.rs-online.com/5761/A700000014912541.pdf   (6215ZZ)
 *   6219   https://docs.rs-online.com/9a63/A700000014903429.pdf   (6219ZZ)
 *   6305   https://docs.rs-online.com/8cdc/A700000014892560.pdf   (6305N)
 *   6306   https://docs.rs-online.com/382d/A700000014917021.pdf   (6306.ZZ)
 *   6307   https://docs.rs-online.com/bffa/A700000014916955.pdf   (6307.ZZ)
 *   6308   https://docs.rs-online.com/f171/A700000014928305.pdf   (6308.ZZ)
 *   6309   https://docs.rs-online.com/5e3d/A700000014903341.pdf   (6309FT150)
 *   6310   https://docs.rs-online.com/565c/A700000014903145.pdf   (6310.ZZC3)
 *   6311   https://docs.rs-online.com/ef09/A700000014917627.pdf   (6311)
 *   6312   https://docs.rs-online.com/f255/A700000014916953.pdf   (6312.ZZC3)
 *   6313   https://docs.rs-online.com/0a4a/A700000014928225.pdf   (6313.C3)
 *   6314   https://docs.rs-online.com/7360/A700000014927917.pdf   (6314.C3)
 *   6315   https://docs.rs-online.com/660c/A700000014903224.pdf   (6315ZZ)
 *   6316   https://docs.rs-online.com/e597/A700000014928421.pdf   (6316.C3)
 *   6319   https://docs.rs-online.com/bc31/A700000014927429.pdf   (6319C3)
 *   22213  https://docs.rs-online.com/9956/A700000013961034.pdf   (22213EAW33ZZC3)
 *   22217  https://docs.rs-online.com/8a18/A700000014911593.pdf   (22217EAKW33ZZ)
 * Left out: sizes whose maker sheet could not be found or printed no frequencies (6207, 6213, 6214, 6216-6218, 6220-6222, 6303, 6304,
 * 6317, 6318, 6320-6322, the NU cylindrical roller series and other 222xx sizes). A tech with one of those types the maker's numbers
 * (Other). Shields, seals, clearance and cage suffixes (ZZ, 2RS, C3, /5K) don't change these numbers for the same maker. Another maker's
 * bearing of the same number can have a different ball set, so its numbers can differ by a few percent: the pick says "NTN-SNR data".
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceBearings = factory();
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const NTN = 'NTN-SNR data sheet';
  // [number, kind, BPFO, BPFI, NTN-SNR's over-rolling on the element (2 x spin), FTF, printed precision]
  const RAW = [
    ['6203', 'dg', 3.069, 4.931, 4.066, 0.384], ['6204', 'dg', 2.595, 4.405, 3.611, 0.371], ['6205', 'dg', 3.584, 5.416, 4.71, 0.398],
    ['6206', 'dg', 3.578, 5.422, 4.677, 0.398], ['6208', 'dg', 3.6, 5.4, 4.8, 0.4, 0.05], ['6209', 'dg', 3.634, 5.366, 5.004, 0.404],
    ['6210', 'dg', 4.093, 5.907, 5.33, 0.409], ['6211', 'dg', 4.078, 5.922, 5.24, 0.408], ['6212', 'dg', 4.066, 5.934, 5.168, 0.407],
    ['6215', 'dg', 4.109, 5.891, 5.436, 0.411], ['6219', 'dg', 4.101, 5.899, 5.384, 0.41],
    ['6305', 'dg', 2.542, 4.458, 3.38, 0.363], ['6306', 'dg', 3.084, 4.916, 4.139, 0.386], ['6307', 'dg', 3.077, 4.923, 4.105, 0.385],
    ['6308', 'dg', 3.079, 4.921, 4.113, 0.385], ['6309', 'dg', 3.037, 4.963, 3.911, 0.38], ['6310', 'dg', 3.048, 4.953, 3.961, 0.381],
    ['6311', 'dg', 3.057, 4.943, 4.004, 0.382], ['6312', 'dg', 3.064, 4.936, 4.041, 0.383], ['6313', 'dg', 3.071, 4.929, 4.072, 0.384],
    ['6314', 'dg', 3.076, 4.924, 4.1, 0.385], ['6315', 'dg', 3.081, 4.919, 4.124, 0.385], ['6316', 'dg', 3.086, 4.914, 4.146, 0.386],
    ['6319', 'dg', 3.096, 4.904, 4.198, 0.387],
    ['22213', 'sr', 7.596, 10.404, 6.175, 0.422], ['22217', 'sr', 7.634, 10.366, 6.369, 0.424]
  ];
  const KIND = { dg: 'deep groove ball', sr: 'spherical roller' };
  const r4 = v => Math.round(v * 10000) / 10000;
  const ROWS = RAW.map(([id, kind, o, i, b2, c, q]) => ({ id, kind: KIND[kind], f: { bpfo: o, bpfi: i, bsf: r4(b2 / 2), ftf: c }, q: q || 0.0005, src: NTN }));

  function fromGeometry(z, d, D, deg) {
    z = Number(z); d = Number(d); D = Number(D); const a = (Number(deg) || 0) * Math.PI / 180;
    if (!(z >= 3 && d > 0 && D > d)) return null;
    const r = d / D * Math.cos(a);
    return { bpfo: r4(z / 2 * (1 - r)), bpfi: r4(z / 2 * (1 + r)), bsf: r4(D / (2 * d) * (1 - r * r)), ftf: r4(0.5 * (1 - r)) };
  }
  // Four typed numbers that look like a real bearing's: the cage turns at under half the shaft (0.3 to 0.5), the two race rates are
  // 1.5 to 30 times running speed with BPFI over BPFO, and the spin is 0.5 to 20 times. Anything else is a typo and is not used.
  function clean(f) {
    if (!f || typeof f !== 'object') return null;
    const o = Number(f.bpfo), i = Number(f.bpfi), b = Number(f.bsf), c = Number(f.ftf);
    if (!(o >= 1.5 && o <= 30 && i > o && i <= 35 && b >= 0.5 && b <= 20 && c >= 0.3 && c < 0.5)) return null;
    return { bpfo: r4(o), bpfi: r4(i), bsf: r4(b), ftf: r4(c) };
  }
  // The base number in what was typed: '6309-2Z/C3' -> '6309', 'SKF 6205 2RS' -> '6205', '22217 EAKW33' -> '22217'.
  const baseOf = t => { const m = String(t || '').toUpperCase().replace(/[\s.]/g, ' ').match(/(?:^|[^0-9])(2[23]\d{3}|6[23]\d{2})(?![0-9])/); return m ? m[1] : ''; };
  const find = t => { const b = baseOf(t); return b ? ROWS.find(r => r.id === b) || null : null; };
  function search(t, n) {
    const q = String(t || '').replace(/[^0-9]/g, ''); n = n || 8;
    if (!q) return ROWS.slice(0, n);
    const a = ROWS.filter(r => r.id.startsWith(q)), b = ROWS.filter(r => !r.id.startsWith(q) && r.id.includes(q));
    return a.concat(b).slice(0, n);
  }
  function factorsOf(spot) {
    if (!spot || typeof spot !== 'object') return null;
    const typed = clean(spot.bearingF), row = find(spot.bearing);
    if (typed && !(row && ['bpfo', 'bpfi', 'bsf', 'ftf'].every(k => Math.abs(row.f[k] - typed[k]) < 1e-3))) return { f: typed, id: String(spot.bearing || '').trim(), src: 'typed', q: 0.0005 };
    if (row) return { f: Object.assign({}, row.f), id: row.id, src: 'table', q: row.q };
    if (typed) return { f: typed, id: String(spot.bearing || '').trim(), src: 'typed', q: 0.0005 };
    return null;
  }
  const label = spot => { const t = spot && typeof spot.bearing === 'string' ? spot.bearing.trim() : ''; return t ? 'Bearing ' + t : ''; };

  // ---------- the optional "Bearing number" field for a spot editor (route spot sheet, vibration check's machine editor) ----------
  //   editorHtml(key, spot) -> the field's HTML; wire(root, key, spot, onSave) makes it live: every change is written to spot
  //   (spot.bearing, the text as typed; spot.bearingF { bpfo, bpfi, bsf, ftf } when known: the table row's, or the four typed numbers)
  //   and onSave() is called. Clearing the box and the numbers removes both. Old spots without them are left exactly as they are.
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const KEYS = [['bpfo', 'BPFO', 'outer race'], ['bpfi', 'BPFI', 'inner race'], ['bsf', 'BSF', 'ball spin'], ['ftf', 'FTF', 'cage']];
  const x2 = v => (Math.round(v * 100) / 100).toFixed(2);
  const same = (a, b) => !!(a && b) && KEYS.every(([k]) => Math.abs(Number(a[k]) - Number(b[k])) < 1e-3);
  function hintFor(spot, partial) {
    const fac = factorsOf(spot), t = spot && typeof spot.bearing === 'string' ? spot.bearing.trim() : '';
    if (partial) return "Those four numbers don't look like a bearing's yet (BPFO and BPFI between 1.5 and 30, FTF between 0.3 and 0.5), so they aren't used.";
    if (fac && fac.src === 'table') { const r = find(t); return `${r.id} ${r.kind}, NTN-SNR data: outer race ${x2(fac.f.bpfo)}x, inner race ${x2(fac.f.bpfi)}x, ball spin ${x2(fac.f.bsf)}x running speed. Another maker's ${r.id} can differ a little: for its exact numbers use Other.`; }
    if (fac) return `Using the typed numbers: outer race ${x2(fac.f.bpfo)}x, inner race ${x2(fac.f.bpfi)}x, ball spin ${x2(fac.f.bsf)}x running speed.`;
    if (t) return 'Not in the list. Type the bearing maker\'s four numbers under Other, or the bearing check stays a blind search.';
    return 'The number on the bearing (6309, 22217...). With it, the early bearing check looks at this bearing\'s own fault rates. Optional.';
  }
  function editorHtml(key, spot) {
    const k = esc(key), t = spot && typeof spot.bearing === 'string' ? spot.bearing : '', f = clean(spot && spot.bearingF), row = find(t), typed = f && !(row && same(row.f, f));
    return `<div class="abrg" data-abrg="${k}" style="margin-top:12px"><label class="label" for="abrg-${k}">Bearing number <small>optional</small></label>
      <input id="abrg-${k}" data-abrg-in list="abrg-list-${k}" value="${esc(t)}" placeholder="e.g. 6309" autocomplete="off" autocapitalize="characters" enterkeyhint="done" maxlength="40">
      <datalist id="abrg-list-${k}">${ROWS.map(r => `<option value="${r.id}">${r.kind}</option>`).join('')}</datalist>
      <p class="hint" data-abrg-say role="status">${esc(hintFor(spot))}</p>
      <details data-abrg-other${typed ? ' open' : ''}><summary>Other: type the numbers from the bearing maker</summary>
        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:8px">${KEYS.map(([n, a, w]) => `<label style="font-size:.8125rem">${a}<input data-abrg-k="${n}" inputmode="decimal" autocomplete="off" aria-label="${a}, ${w}, times running speed" value="${typed ? esc(f[n]) : ''}" style="width:100%"></label>`).join('')}</div>
        <p class="hint">Times running speed (per 1x), from the maker's data sheet or bearing frequency calculator.</p></details></div>`;
  }
  function wire(root, key, spot, onSave) {
    const box = root && root.querySelector ? root.querySelector(`[data-abrg="${String(key).replace(/["\\]/g, '')}"]`) : null; if (!box || !spot) return;
    const inp = box.querySelector('[data-abrg-in]'), say = box.querySelector('[data-abrg-say]'), nums = [...box.querySelectorAll('[data-abrg-k]')];
    const apply = () => {
      const t = inp.value.trim().slice(0, 40), vals = {}; nums.forEach(el => { vals[el.dataset.abrgK] = el.value.trim() === '' ? NaN : Number(el.value.replace(',', '.')); });
      const any = nums.some(el => el.value.trim() !== ''), cf = clean(vals), row = find(t);
      if (t) spot.bearing = t; else delete spot.bearing;
      if (cf) spot.bearingF = cf; else if (row) spot.bearingF = Object.assign({}, row.f); else delete spot.bearingF;
      if (say) say.textContent = hintFor(spot, any && !cf);
      if (onSave) try { onSave(spot); } catch (e) { /* the field keeps what was typed */ }
    };
    inp.addEventListener('change', apply); inp.addEventListener('input', () => { if (find(inp.value) || !inp.value.trim()) apply(); });
    nums.forEach(el => el.addEventListener('change', apply));
  }
  return { ROWS, find, search, fromGeometry, clean, factorsOf, label, baseOf, editorHtml, wire, hintFor };
});
