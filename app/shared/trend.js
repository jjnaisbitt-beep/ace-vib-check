/* Ace Reliability: ONE trend rule, shared by the vibration check, the PM route and the report (Build 3.4).
 * A reading is compared with its own spot's usual level, never with a fixed number: the trend is wording and a flag for the report,
 * never a grade. Grades, alarm limits, the band and the sensor scale are not touched here.
 *
 * Vibration (in/s rms, sensor readings only):
 *   usual  = the median of up to the last 5 earlier graded sensor readings at the same spot (same direction when both recorded;
 *            phone mic, not running and other ungraded readings are skipped). Fewer than 2 earlier readings: "Not enough history yet".
 *   up     = the rise from usual is at least 25% of the machine's zone B/C boundary (AceVib.limitsFor(m).cuts[1]) AND the reading
 *            is at least 30% above usual: "Up N% from this spot's usual (about X in/s)".
 *   lower  = the same two tests the other way (a drop of 25% of B/C and at least 30% under usual): "Lower than usual".
 *   else   "About the same as usual".
 *   Why: ISO 20816-3 (and ISO 10816-3 before it) treats a change in broadband vibration as significant when it is large next to
 *   the zone B/C boundary (commonly taken as about 25% of it), even while the level is still in zone A or B, and says to judge it
 *   against the machine's own steady baseline. The 30% rule keeps a tiny machine from flagging on small numbers (both must hold),
 *   and the median of the last few readings keeps one odd reading from becoming the "usual". The standard's text and tables are
 *   not copied here.
 * Temperature (°F, per machine and per place it was taken: Motor DE, Bearing...): usual = median of up to the last 5 earlier
 *   readings at that place (at least 2). At least 20 °F above usual: "Up N °F from usual at Motor DE". A note, never a grade; the
 *   temperature limits the tech set stay as they are.
 * Amps (highest phase, clamp-on quick check): usual = median of up to the last 5 earlier highest-phase readings (at least 2).
 *   At least 15% above usual: "Highest phase up N% from usual (about X A)". A note, never a grade. No electrical tests.
 *
 *   AceTrend.median(list)
 *   AceTrend.vib(reading, earlier, bc)          reading { val, t, dir }, earlier [{ val, t, mode, dir, ungraded }], bc: B/C in in/s
 *                                               -> { state:'up'|'same'|'down'|'few'|'none', pct, base, n, words, flag }
 *   AceTrend.vibAt(m, spotId, reading, opts)    the same, with the earlier readings from AceStore.spotHistory and bc from AceVib
 *   AceTrend.temp(value, earlier, where)        earlier: numbers or [{ v, t }] -> { state, rise, base, n, words }
 *   AceTrend.tempsAt(site, m, where, opts)      earlier temperatures at that place on earlier walks, oldest first [{ v, t, runId }]
 *   AceTrend.amps(max, earlier)                 -> { state, pct, base, n, words }
 *   AceTrend.ampsAt(site, m, opts)              earlier highest-phase amps on earlier walks, oldest first [{ v, t, runId }]
 * state 'none': nothing to compare (no reading, or a reading that isn't a graded sensor reading). words is '' then.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceTrend = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const G = typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : {};
  const RULE = { keep: 5, min: 2, limitShare: 0.25, baseRise: 0.30, tempRiseF: 20, ampsRise: 0.15,
    source: 'ISO 20816-3 change criterion (a change of about 25% of the zone B/C boundary is significant), against the spot\'s own median baseline' };
  const WORDS = { few: 'Not enough history yet', same: 'About the same as usual', down: 'Lower than usual' };
  const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
  const num = v => (v === '' || v == null || typeof v === 'boolean' ? null : isFinite(Number(v)) ? Number(v) : null);
  function median(list) {
    const a = (Array.isArray(list) ? list : []).map(num).filter(v => v != null).sort((x, y) => x - y);
    if (!a.length) return null;
    const h = a.length >> 1; return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
  }
  const DIRS = ['H', 'V', 'A'];
  const dirOf = d => (DIRS.includes(d) ? d : '');
  // The earlier readings that count: graded sensor readings with a number, before the reading (not the same one seen twice, 1 s),
  // in the same direction when both say one. Newest last.
  function vibEarlier(reading, earlier) {
    const t = num(reading && reading.t), dir = dirOf(reading && reading.dir);
    return (Array.isArray(earlier) ? earlier : []).filter(p => isObj(p) && p.mode !== 'mic' && !p.ungraded && !p.notRunning && num(p.val) > 0
      && (t == null || num(p.t) == null || num(p.t) < t - 1000) && !(dir && dirOf(p.dir) && dirOf(p.dir) !== dir))
      .sort((a, b) => (num(a.t) || 0) - (num(b.t) || 0));
  }
  const f3 = v => Number(v).toFixed(3);
  function vib(reading, earlier, bc) {
    const v = num(reading && reading.val), B = num(bc);
    if (!(v >= 0) || (reading && (reading.mode === 'mic' || reading.ungraded))) return { state: 'none', pct: null, base: null, n: 0, words: '', flag: false };
    const E = vibEarlier(reading, earlier).slice(-RULE.keep), n = E.length;
    if (n < RULE.min) return { state: 'few', pct: null, base: null, n, words: WORDS.few, flag: false };
    const base = median(E.map(p => p.val)), d = v - base, big = B > 0 ? Math.abs(d) >= RULE.limitShare * B - 1e-9 : false;
    const pct = base > 0 ? Math.round((v / base - 1) * 100) : null;
    if (big && d > 0 && v >= base * (1 + RULE.baseRise) - 1e-9) return { state: 'up', pct, base, n, words: 'Up ' + pct + '% from this spot\'s usual (about ' + f3(base) + ' in/s)', flag: true };
    if (big && d < 0 && v <= base * (1 - RULE.baseRise) + 1e-9) return { state: 'down', pct, base, n, words: WORDS.down, flag: false };
    return { state: 'same', pct, base, n, words: WORDS.same, flag: false };
  }
  // With the machine's own history and limits. opts.earlier: readings to use instead of AceStore.spotHistory (a sample's made-up
  // past, a page's own copy); opts.bc: the B/C boundary to use instead of AceVib.limitsFor(m).cuts[1].
  function vibAt(m, spotId, reading, opts) {
    opts = opts || {};
    let earlier = opts.earlier;
    if (!Array.isArray(earlier)) {
      const S = opts.store || G.AceStore;
      try { earlier = S && S.spotHistory && m ? S.spotHistory(m, spotId, { mode: 'sensor', before: num(reading && reading.t) != null ? num(reading.t) : Infinity }) : []; } catch (e) { earlier = []; }
    }
    let bc = num(opts.bc);
    if (bc == null) { const V = opts.vib || G.AceVib; try { bc = V && V.limitsFor ? num(V.limitsFor(m || {}).cuts[1]) : null; } catch (e) { bc = null; } }
    return vib(reading, earlier, bc);
  }

  // ---------- temperature and amps: notes, never grades ----------
  const vals = earlier => (Array.isArray(earlier) ? earlier : []).map(p => (isObj(p) ? p.v : p)).map(num).filter(v => v != null);
  function temp(value, earlier, where) {
    const v = num(value), E = vals(earlier).slice(-RULE.keep), n = E.length;
    if (v == null) return { state: 'none', rise: null, base: null, n, words: '' };
    if (n < RULE.min) return { state: 'few', rise: null, base: null, n, words: '' };
    const base = median(E), rise = Math.round(v - base);
    if (v - base >= RULE.tempRiseF - 1e-9) return { state: 'up', rise, base, n, words: 'Up ' + rise + ' °F from usual' + (where ? ' at ' + where : '') };
    return { state: 'same', rise, base, n, words: '' };
  }
  const r1 = v => String(Math.round(v * 10) / 10);
  function amps(max, earlier) {
    const v = num(max), E = vals(earlier).filter(x => x > 0).slice(-RULE.keep), n = E.length;
    if (!(v > 0)) return { state: 'none', pct: null, base: null, n, words: '' };
    if (n < RULE.min) return { state: 'few', pct: null, base: null, n, words: '' };
    const base = median(E), pct = Math.round((v / base - 1) * 100);
    if (v >= base * (1 + RULE.ampsRise) - 1e-9) return { state: 'up', pct, base, n, words: 'Highest phase up ' + pct + '% from usual (about ' + r1(base) + ' A)' };
    return { state: 'same', pct, base, n, words: '' };
  }
  // ---------- earlier walks of the machine (site.routes[].items[]) ----------
  const WHERE = ['Motor DE', 'Motor NDE', 'Bearing', 'Housing', 'Other'];
  const runT = r => num(r.started) || num(r.finished) || 0;
  const runsBefore = (site, opts) => {
    const o = opts || {}, skip = o.run || null, t0 = num(o.before) != null ? num(o.before) : skip && runT(skip) ? runT(skip) : Infinity;
    // A walk is kept flat in site.routes, or (older files) under a route's runs.
    const all = (isObj(site) && Array.isArray(site.routes) ? site.routes : []).filter(isObj).flatMap(r => (Array.isArray(r.items) ? [r] : Array.isArray(r.runs) ? r.runs.filter(isObj) : []));
    return all.filter(r => Array.isArray(r.items) && r !== skip && !(skip && skip.id != null && r.id === skip.id))
      .map(r => ({ r, t: runT(r) })).filter(x => x.t > 0 && x.t < t0).sort((a, b) => a.t - b.t);
  };
  const tempNum = v => { if (v === '' || v == null) return null; const t = String(v).trim().replace(',', '.'); if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(t)) return null; const n = Number(t); return n > -100 && n < 3000 ? n : null; };
  // One temperature per earlier walk at that place: the thermal picture's hottest spot there, else the Temperature check taken
  // there (in °F). opts: { run: the walk being looked at (left out, with every later walk), before: a time instead }.
  function tempsAt(site, m, where, opts) {
    const w = WHERE.includes(where) ? where : '', id = isObj(m) ? m.id : m, out = [];
    if (!w || id == null) return out;
    runsBefore(site, opts).forEach(({ r, t }) => {
      const it = r.items.find(i => isObj(i) && i.machineId === id); if (!it) return;
      const th = isObj(it.thermal) ? it.thermal : null, c = (Array.isArray(r.checks) ? r.checks : []).find(x => isObj(x) && x.label === 'Temperature'), inF = !c || !c.unit || /F/i.test(c.unit);
      let v = th && tempNum(th.hot) != null && th.where === w ? tempNum(th.hot) : null;
      if (v == null && inF && it.tempWhere === w && isObj(it.readings)) v = tempNum(it.readings.Temperature);
      if (v != null) out.push({ v, t, runId: r.id != null ? r.id : '' });
    });
    return out;
  }
  const ampNum = v => { if (v === '' || v == null) return null; const n = Number(String(v).replace(',', '.')); return isFinite(n) && n > 0 && n < 100000 ? n : null; };
  const maxPhase = a => { const x = isObj(a) ? ['l1', 'l2', 'l3'].map(k => ampNum(a[k])).filter(v => v != null) : []; return x.length ? Math.max(...x) : null; };
  function ampsAt(site, m, opts) {
    const id = isObj(m) ? m.id : m, out = [];
    if (id == null) return out;
    runsBefore(site, opts).forEach(({ r, t }) => {
      const it = r.items.find(i => isObj(i) && i.machineId === id), v = it ? maxPhase(it.amps) : null;
      if (v != null) out.push({ v, t, runId: r.id != null ? r.id : '' });
    });
    return out;
  }
  return { RULE, WORDS, median, vib, vibAt, vibEarlier, temp, tempsAt, amps, ampsAt, maxPhase };
});
