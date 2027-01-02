/* Ace Reliability 3D view: "Reading motion" (window.AceMotion). Plain script, no DOM, works offline and in Node.
 * Spec: ace-app-swarm/builds/motion-spec.md (Jan 1, 2027). The 3D page (app/sitemap/3d.html) draws what this file works out.
 *
 * On the machine in view only, a small puck sits at each spot that has a reading. A puck moves only when the spot's newest graded
 * sensor reading says so, only along the direction the sensor was held (H, V or A, stored on the reading or the spot), slowed so one
 * shaft turn takes 1 second, and enlarged on a log scale of the level against the machine's limits. The block itself never moves.
 * It is an exaggerated illustration from the readings. It is never called, or made to look like, a video of the machine.
 *
 *   AceMotion.build(m, env)  -> { pucks:[puck], any, moving, rpm, hz, noHp, dist, ty, notes:[text], label:{ l1, l2 } }
 *        env: { S: AceStore, V: AceVib (limitsFor, shaftOf), B: AceBearing (say), site, body:[w, h, d], now, reduced }
 *        puck: { id, name, pos:[x, y, z] (metres from the block's base centre), dir:'H'|'V'|'A'|'', axis:[x, y, z] | null,
 *                kind: 'wave' (moves along axis) | 'pulse' (no direction: neutral pulse) | 'glow' (speed unclear, or most of it off
 *                running speed) | 'still' (GOOD) | 'grey' (no graded reading: mic, cut off, not running, not graded),
 *                level (the reading's own grade 1..5; 0 for grey), val (in/s), t, u (0..1), travel (m), half (static arrow half
 *                length, m), T (s), k (2x over 1x, 0 when not used), peak, phase (0..1), offScale, bearing:{ text } | null,
 *                stale (older than the machine's latest route walk), flag (the one short line to say for it, or ''),
 *                detail (the tap line), tag (short date for its name tag), r (puck radius, m) }
 *   AceMotion.disp(p, t)     -> -1..1: where a 'wave' puck is along its axis at time t (seconds)
 *   AceMotion.pulse(p, t)    -> 1.0..1.1: a 'pulse' puck's scale
 *   AceMotion.glow(p, t)     -> 0..1: a 'glow' puck's ring, once every 2 s
 *   AceMotion.tick(p, t)     -> 1.0 | 1.15: the bearing tick ring: 3 quick pulses (80 ms) every 2 s
 *   AceMotion.place(m, sp, body, i) -> { s, x, y, z }: where a spot sits on the block (see PLACES below)
 *   AceMotion.uOf(v, cuts)   -> the 0..1 size from a level and the machine's limits
 *   AceMotion.sphere(n)      -> { P, N, T, I }: a small sphere mesh for the pucks
 *   AceMotion.frameDist(body, aspect) -> metres: how close the orbit frames a machine whose pucks are shown
 *   AceMotion.WORDING        -> the label's fixed text
 *
 * PLACES. The machine is one block, its long side (x) along the shaft line, the motor at the -x end. A spot's name puts it there:
 *   "motor" in the name: the motor; fan, pulley, pump, gear, compressor, blower, impeller, mixer, screw, driven, jack: the driven end.
 *   NDE, ODE, outboard, opposite, rear, far, top: the outer bearing; DE, inboard, IB, coupling, drive end, bottom: the inner one.
 *   On a motor alone: motor DE at +x end, NDE at -x end, "Motor" in the middle. On a driven machine: motor NDE -0.5, motor -0.3,
 *   motor DE -0.15, driven inboard +0.15, driven +0.3, driven outboard +0.5 (times the block length). Any other name: the middle.
 *   Two spots at the same place are spread across the block's depth. Pucks sit on the top face.
 * DIRECTIONS. A along the shaft (x), H across it (z), V up (y). A vertical pump (vert_pump): A up, H and V the two radial directions.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceMotion = factory();
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const WORD = ['NOT CHECKED', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const isObj = o => !!o && typeof o === 'object';
  const filled = x => x !== undefined && x !== null && x !== '';
  const num = v => (filled(v) && isFinite(Number(v)) ? Number(v) : null);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const PHI = 0;            // the 2x line's phase against the 1x: not measured, so held fixed (the shape is the same every time)
  const K_CAP = 3;          // 2x over 1x is capped at 3 for the drawing
  const SPEEDS = { typed: 1, record: 1, found: 1, reading: 1 };   // rpmSource values with a running speed (1x) behind them
  const TWO_X_OK = { typed: 1, record: 1 };                         // 2x from a typed speed or one that agrees with the nameplate only
  const WORDING = {
    moving: 'Exaggerated illustration from the readings: slowed (1 shaft turn = 1 second; REAL) and enlarged. Each dot moves only in the one direction the sensor measured. Timing between dots is not measured. Not a motion amplification video.',
    still: 'Exaggerated illustration from the readings: arrows enlarged, shown still. Each arrow shows only the one direction the sensor measured. Timing between spots is not measured. Not a motion amplification video.',
    camera: 'To see how the whole machine really moves, Ace can film it with a motion amplification camera.',
    noHp: 'No HP on file: strictest limits used',
    noDir: 'Sensor direction not recorded',
    unclear: 'Running speed unclear',
    bearing: 'Early bearing check'
  };
  const UNGRADED = {
    mic: 'Phone mic: sound only, not a graded vibration reading',
    notRunning: 'Not running when read: not graded',
    clip: 'Cut off at the top: not graded',
    mismatch: 'Sensor channels did not match: not graded',
    slow: 'Slow movement under 10 Hz: not graded',
    range: "Under 600 RPM, below this check's range: not graded",
    tap: "Sensor not confirmed by the tap test: not graded",
    noSignal: 'No signal came in, 0.000 in/s: not graded',
    none: 'Reading not complete: not graded'
  };
  const reasonOf = u => UNGRADED[u] || UNGRADED.none;

  // A stable 0..1 number from a spot id (FNV-1a).
  function hash01(s) { let h = 2166136261; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
  const dateOf = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const shortDate = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  // ---- where a spot sits on the block ----
  const DRIVEN = /fan|pulley|pump|gear|compressor|blower|impeller|mixer|screw|driven|jack/;
  const OUTER = /\b(nde|ode|outboard|ob|opposite|opp|rear|far|top)\b|non[- ]?drive/;
  const INNER = /\b(de|inboard|ib|coupling|bottom)\b|drive end/;
  function placeS(m, name) {
    const n = ' ' + String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
    const motor = /\bmotor\b/.test(n), driven = !motor && DRIVEN.test(n), out = OUTER.test(n), inn = !out && INNER.test(n);
    const alone = String((m && m.type) || '') === 'motor';
    if (!motor && !driven) return alone && (out || inn) ? (out ? -0.5 : 0.5) : 0;
    if (alone) return out ? -0.5 : inn ? 0.5 : 0;
    if (motor) return out ? -0.5 : inn ? -0.15 : -0.3;
    return out ? 0.5 : inn ? 0.15 : 0.3;
  }
  function place(m, sp, body) { const s = placeS(m, sp && sp.name); return { s, x: s * body[0] * 0.9, y: body[1], z: 0 }; }
  function axisOf(m, dir) {
    const vert = String((m && m.type) || '') === 'vert_pump';
    if (dir === 'A') return vert ? [0, 1, 0] : [1, 0, 0];
    if (dir === 'H') return vert ? [1, 0, 0] : [0, 0, 1];
    if (dir === 'V') return vert ? [0, 0, 1] : [0, 1, 0];
    return null;
  }

  // ---- size from the level ----
  function uOf(v, cuts) {
    const c0 = Number(cuts && cuts[0]) || 0.03, c3 = Number(cuts && cuts[3]) || 0.18; v = Number(v);
    if (!(v > 0)) return 0;
    return clamp(Math.log10(v / c0) / Math.log10(2 * c3 / c0), 0, 1);
  }

  // ---- the reading behind a spot's newest history point (store.js spotHistory: the status's own picker) ----
  // The point says when and what grade; the record it came from says direction, running speed, 2x, lines and the bearing check.
  function rawOf(m, sp, p, site) {
    const out = {}; if (!p) return out;
    const sid = String(sp && sp.id != null ? sp.id : 'main'), near = t => Math.abs((Number(t) || 0) - p.t) < 2000;
    if (p.source === 'route') {
      const run = site && Array.isArray(site.routes) ? site.routes.find(r => isObj(r) && r.id === p.runId) : null;
      const it = run && Array.isArray(run.items) ? run.items.find(i => isObj(i) && i.machineId === m.id) : null;
      if (it) {
        const spots = Array.isArray(m.spots) ? m.spots.filter(isObj) : [];
        const pts = Array.isArray(it.points) && it.points.length ? it.points.filter(isObj) : (spots.length <= 1 && isObj(it.vib) ? [{ spotId: spots[0] ? spots[0].id : 'main', vib: it.vib }] : []);
        const pt = pts.find(q => String(filled(q.spotId) ? q.spotId : 'main') === sid && isObj(q.vib) && near(q.vib.t || it.t || run.started));
        if (pt) Object.assign(out, pt.vib);
        out._run = run;
      }
      const e = (Array.isArray(m.log) ? m.log : []).find(x => isObj(x) && x.tool === 'route' && isObj(x.data) && x.data.runId === p.runId);
      if (e) { out._techLevel = Number(e.level) || 0; out._techStatus = e.status; }
      return out;
    }
    const h = sp && (Array.isArray(sp.hist) ? sp.hist : sp.last ? [sp.last] : []).filter(isObj).find(x => near(x.t) && (x.mode === 'mic') === (p.mode === 'mic'));
    if (h) Object.assign(out, h);
    const e = (Array.isArray(m.log) ? m.log : []).find(x => isObj(x) && x.tool === 'vib' && isObj(x.data) && !x.data.summary && (filled(x.data.spot) ? String(x.data.spot) : 'main') === sid && near(x.t) && (x.data.mode === 'mic') === (p.mode === 'mic'));
    if (e) Object.assign(out, e.data);
    return out;
  }
  // The machine's latest route walk that covered it: { id, started } or null.
  function lastWalk(m, site) {
    let best = null;
    (site && Array.isArray(site.routes) ? site.routes : []).forEach(r => {
      if (!isObj(r) || !Array.isArray(r.items)) return;
      const it = r.items.find(i => isObj(i) && i.machineId === m.id && (i.status || (Array.isArray(i.points) && i.points.length) || isObj(i.vib)));
      const t = Number(r.started) || (it && Number(it.t)) || 0;
      if (it && t > 0 && (!best || t > best.started)) best = { id: r.id, started: t };
    });
    return best;
  }
  // Running speed (1x, Hz) a reading used, or null.
  function hzOf(r) {
    const sp = isObj(r.speed) ? r.speed : null;
    if (sp && num(sp.hz) > 0 && sp.how !== 'unclear') return num(sp.hz);
    if (num(r.oneXHz) > 0) return num(r.oneXHz);
    if (SPEEDS[r.rpmSource] && num(r.rpm) > 0) return num(r.rpm) / 60;
    return null;
  }
  function peakOf(k) { let mx = 0; for (let i = 0; i < 256; i++) { const a = i / 256 * 2 * Math.PI, v = Math.abs(Math.sin(a) + k * Math.sin(2 * a + PHI)); if (v > mx) mx = v; } return mx || 1; }
  const fmtV = v => (v >= 1 ? v.toFixed(2) : v.toFixed(3));
  const fmtHz = v => (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));

  function build(m, env) {
    env = env || {};
    const S = env.S, V = env.V, B = env.B, site = env.site || null, body = env.body || [1.4, 0.9, 0.9], now = env.now || Date.now();
    const minD = Math.min(body[0], body[1], body[2]);
    const lim = V && V.limitsFor ? V.limitsFor(m) : { cuts: [0.03, 0.07, 0.11, 0.18] }, cuts = lim.cuts;
    const spots = Array.isArray(m && m.spots) && m.spots.length ? m.spots.filter(x => isObj(x) && x.id != null) : [{ id: 'main', name: (m && m.name) || 'Machine' }];
    const walk = lastWalk(m, site), pucks = [];
    const hist = (sid, o) => { try { return S && S.spotHistory ? S.spotHistory(m, sid, Object.assign({ site: site || undefined }, o)) : []; } catch (e) { return []; } };
    // A typed (tach or strobe) speed for the shaft of spot sp, in Hz, only when typed the same day as t; else null.
    const typedHz = (sp, t) => { const v = V && V.typedRpmOf ? num(V.typedRpmOf(m, sp || null, t)) : null; return v > 0 ? v / 60 : null; };
    // The motor shaft's running speed near time t: the newest motor-side reading's own speed, else one typed that day, else the nameplate.
    function motorHzAt(t) {
      let best = null;
      spots.forEach(x => {
        if (V && V.shaftOf && V.shaftOf(m, x) === 'driven') return;
        const g = hist(x.id, { mode: 'sensor' }).filter(p => p.val != null).pop(); if (!g) return;
        const h = hzOf(rawOf(m, x, g, site)); if (h && (!best || g.t > best.t)) best = { hz: h, t: g.t };
      });
      if (best) return best.hz;
      return typedHz(null, t) || (num(m && m.rpm) > 0 ? num(m.rpm) / 60 : null);
    }
    spots.slice(0, 8).forEach(sp => {
      const graded = hist(sp.id, { mode: 'sensor' }).filter(p => p.val != null).pop() || null;
      const all = hist(sp.id, { all: true }), newest = all[all.length - 1] || null;
      if (!graded && !newest) return;                                          // no reading at all: no puck
      const pl = place(m, sp, body);
      const puck = { id: String(sp.id), name: String(sp.name || 'Spot'), pos: [pl.x, pl.y, pl.z], s: pl.s, dir: '', axis: null, kind: 'grey', level: 0, val: null, t: 0,
        u: 0, travel: 0, half: 0, T: 1, k: 0, peak: 1, phase: 0, offScale: false, bearing: null, stale: false, flag: '', detail: '', tag: '', r: 0.09 * minD, notes: [] };
      if (!graded) {
        const r = rawOf(m, sp, newest, site), why = newest.mode === 'mic' ? UNGRADED.mic : reasonOf(newest.ungraded || r.ungraded || (r.notRunning ? 'notRunning' : ''));
        Object.assign(puck, { kind: 'grey', t: newest.t, flag: why, tag: shortDate(newest.t), detail: `${puck.name}, ${why}, ${dateOf(newest.t)}` });
        pucks.push(puck); return;
      }
      const r = rawOf(m, sp, graded, site), level = Math.max(1, Math.min(5, Math.round(Number(graded.level)) || 1)), val = Number(graded.val);
      const dirRaw = r.dir || sp.dir || (!(Array.isArray(m.spots) && m.spots.length) && m.route && m.route.vibDir) || '';
      const dir = ['H', 'V', 'A'].includes(dirRaw) ? dirRaw : '';
      const u = uOf(val, cuts), travel = Math.min(0.25, 0.03 + 0.22 * u) * minD;
      const hz = hzOf(r), unclear = r.rpmSource === 'unclear' || r.rpmSource === 'none' || !hz;
      // Shaft: a belt drive's fan or pulley side turns at the fan's speed: its turn is drawn longer (motor turn = 1 s).
      // Speeds come from the readings themselves first (the running speed each one used); a typed speed counts only when it was typed
      // the same day as the reading (AceVib.typedRpmOf); the motor's nameplate last. An undated or old typed speed is never used.
      const driven = V && V.shaftOf ? V.shaftOf(m, sp) === 'driven' : false;
      let T = 1;
      if (driven) {
        const motorHz = motorHzAt(graded.t), fanHz = hz || typedHz(sp, graded.t);
        if (motorHz && fanHz) T = clamp(motorHz / fanHz, 0.5, 3);
      }
      const k2 = num(r.twoXoverOneX) != null ? num(r.twoXoverOneX) : num(r.twoX);
      const k = !unclear && k2 != null && k2 > 0 && (TWO_X_OK[r.rpmSource] || (r.rpmSource == null && !isObj(r.speed))) ? Math.min(K_CAP, k2) : 0;
      // Most of the vibration at running speed (1x and 2x together at least half of the overall)? Older readings that kept no 1x and
      // 2x lines go by the biggest peak: at 1x or 2x counts, anywhere else does not.
      const v1 = num(r.v1x), v2 = num(r.v2x), pk = num(r.peakHz);
      let atSpeed = true, offHz = null;
      if (!unclear) {
        if (v1 != null) { atSpeed = Math.sqrt(v1 * v1 + (v2 || 0) * (v2 || 0)) >= 0.5 * val; if (!atSpeed) offHz = pk; }
        else if (pk != null && pk > 0) { atSpeed = Math.abs(pk - hz) <= 0.05 * hz || Math.abs(pk - 2 * hz) <= 0.1 * hz; if (!atSpeed) offHz = pk; }
      }
      const notes = [];
      let kind;
      if (level <= 1) kind = 'still';
      else if (unclear) { kind = 'glow'; notes.push(WORDING.unclear); }
      else if (!atSpeed) { kind = 'glow'; notes.push(offHz ? `Most of this vibration is at ${fmtHz(offHz)} Hz, not running speed` : 'Most of this vibration is not at running speed'); }
      else if (!dir) kind = 'pulse';
      else kind = 'wave';
      if (!dir) notes.push(WORDING.noDir);
      const offScale = val > 2 * Number(cuts[3]);
      if (offScale && level > 1) notes.push('off the scale');
      if (isObj(r.bearing) && r.bearing.found) {
        const said = B && B.say ? B.say(r.bearing, level) : '', every = (said.match(/about every ([\d.]+ ms \([\d.]+ Hz)/) || [])[1];
        puck.bearing = { text: WORDING.bearing + (every ? ': impacts about every ' + every + ')' : ''), say: said };
      }
      // A newer reading at the spot that was not graded (stopped, mic, cut off) is said, not drawn.
      const nu = newest && newest.t > graded.t + 2000 && (newest.ungraded || newest.mode === 'mic') ? newest : null;
      const later = nu ? `Newer reading ${dateOf(nu.t)} not graded (${(nu.mode === 'mic' ? UNGRADED.mic : reasonOf(nu.ungraded)).replace(/: not graded$/, '')})` : '';
      const stale = !!(walk && graded.t < walk.started && !(graded.source === 'route' && graded.runId === walk.id));
      const tech = r._techLevel > 0 && level > r._techLevel ? `Tech marked ${WORD[r._techLevel]}; readings say ${WORD[level]}`
        : r._techStatus === 'NC' && level >= 4 ? `Tech marked Not checked; readings say ${WORD[level]}` : '';
      const flag = [puck.bearing ? puck.bearing.text : ''].concat(notes).filter(Boolean).join('; ');
      const detail = [`${puck.name}, ${dir || 'direction not recorded'}, ${fmtV(val)} in/s, ${WORD[level]}, ${dateOf(graded.t)}`, tech, stale ? 'older than the last route walk' : '']
        .concat(notes.filter(x => x !== WORDING.noDir)).concat(puck.bearing ? [puck.bearing.text] : []).concat([later]).filter(Boolean).join('. ');
      Object.assign(puck, { kind, level, val, t: graded.t, dir, axis: axisOf(m, dir), u, travel, half: (0.15 + 0.25 * u) * minD, T, k, peak: peakOf(k), offScale, stale, flag, detail,
        tag: shortDate(graded.t) + (stale ? ' · before last walk' : ''), notes, hz, driven });
      pucks.push(puck);
    });
    // Two spots in the same place are spread across the block's depth. Phases: from the spots' hash order, i x 2/(2n+1) of a turn,
    // so no two spots are ever in step or exactly opposed (the timing between spots is not measured).
    const byS = new Map(); pucks.forEach(p => { const k = p.s.toFixed(2); byS.set(k, (byS.get(k) || []).concat([p])); });
    byS.forEach(g => { if (g.length > 1) g.forEach((p, i) => { p.pos[2] = (i / (g.length - 1) - 0.5) * 0.6 * body[2]; }); });
    const n = pucks.length; pucks.slice().sort((a, b) => hash01(a.id) - hash01(b.id)).forEach((p, i) => { p.phase = (i * 2 / (2 * n + 1)) % 1; });
    // The real running speed for the label: the motor shaft's reading, else a speed typed the same day as the newest reading shown,
    // else the nameplate.
    const motorP = pucks.find(p => p.hz && !p.driven && p.kind !== 'grey') || null;
    const tNew = pucks.reduce((a, p) => Math.max(a, Number(p.t) || 0), 0) || now;
    const hz = motorP ? motorP.hz : typedHz(null, tNew) || (num(m && m.rpm) > 0 ? num(m.rpm) / 60 : null);
    const rpm = hz ? Math.round(hz * 60) : null;
    const noHp = !(Number(m && m.hp) > 0);
    const any = n > 0, moving = pucks.some(p => p.kind !== 'grey' && p.kind !== 'still') || pucks.some(p => p.bearing);
    const real = rpm ? `really ${Math.round(hz) > 1 ? '1/' + Math.round(hz) + ' s' : (1 / hz).toFixed(1) + ' s'} at ${rpm.toLocaleString('en-US')} rpm` : 'the real speed was not measured';
    const notes = (noHp && any ? [WORDING.noHp] : []).concat(pucks.filter(p => p.flag).map(p => p.name + ': ' + p.flag));
    return { pucks, any, moving, rpm, hz, noHp, notes, limits: lim, dist: frameDist(body, env.aspect || 390 / 844), ty: body[1] * 0.55,
      label: { l1: WORDING.moving.replace('REAL', real), still: WORDING.still, l2: WORDING.camera } };
  }

  // ---- over time (no allocation) ----
  function disp(p, t) { const a = 2 * Math.PI * (t / p.T + p.phase); return (Math.sin(a) + p.k * Math.sin(2 * a + PHI)) / p.peak; }
  function pulse(p, t) { return 1 + 0.1 * (0.5 - 0.5 * Math.cos(2 * Math.PI * (t / (p.T || 1) + p.phase))); }
  function glow(p, t) { const c = ((t + p.phase * 2) % 2 + 2) % 2; return Math.exp(-c / 0.35); }
  function tick(p, t) { const c = ((t + (p ? p.phase : 0) * 2) % 2 + 2) % 2; return (c < 0.08 || (c >= 0.16 && c < 0.24) || (c >= 0.32 && c < 0.4)) ? 1.15 : 1; }

  // How close to frame a machine whose pucks are shown: its long side about 60% of the narrower way across the screen.
  function frameDist(body, aspect) {
    const L = Math.max(body[0], body[2]), t = Math.tan(0.4), a = aspect > 0 ? aspect : 0.46, span = 2 * t * Math.min(1, a);
    return clamp(L / (0.6 * span), 4, 40);
  }
  function sphere(n) {
    n = n || 12; const P = [], N = [], T = [], I = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const th = j / n * Math.PI, ph = i / n * 2 * Math.PI, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
      P.push(x / 2, y / 2, z / 2); N.push(x, y, z); T.push(0, 0);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + n + 1; I.push(a, b, a + 1, a + 1, b, b + 1); }
    return { P, N, T, I };
  }
  return { build, disp, pulse, glow, tick, place, placeS, axisOf, uOf, rawOf, lastWalk, hzOf, frameDist, sphere, hash01, WORDING, UNGRADED, WORD };
});
