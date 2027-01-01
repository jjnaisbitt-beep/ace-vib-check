/* Ace Reliability 3D view: the machine-by-machine orbit (window.AceOrbit). Plain script, no DOM, works offline and in Node.
 * The 3D page (app/sitemap/3d.html) frames one machine at a time, drifts gently around it, and flies to the next one.
 * This file holds what can be worked out without WebGL, so it can be tested:
 *   AceOrbit.order(site, S)       -> { ids:[machine ids in arrow order], start:index, by:'route'|'worst' }
 *                                    Route order when the site is walked as a route (AceStore.routeState) that was set up (a walk or a walk
 *                                    order saved), starting at the first machine
 *                                    not done yet in an open run; machines left off the route follow, worst first. Otherwise worst
 *                                    first (highest level), then by name.
 *   AceOrbit.hud(m, S, B)         -> { name, n, word, thing, say }: what the small card at the bottom shows for one machine.
 *                                    thing is the one line that matters: an early bearing check, the worst spot and its in/s, what the
 *                                    readings say over a tapped status, or "Not checked yet".
 *   AceOrbit.step(i, d, len)      -> the next index, wrapping around.
 *   AceOrbit.swipe(g)             -> 1 (next), -1 (previous) or 0 for a finished one-finger gesture { dx, dy, ms }.
 *   AceOrbit.ease(t)              -> eased 0..1 (cubic in and out).
 *   AceOrbit.flight(dist)         -> { ms, arc } for a flight of that many metres: 600 to 900 ms, a slight rise on the way.
 *   AceOrbit.drift(ph, ramp)      -> yaw offset (radians) of the slow back-and-forth drift: about 25 degrees end to end.
 *   AceOrbit.LIMITS               -> { yaw, pitchMin, pitchMax, zoomMin, zoomMax, pitch, dist, driftAmp, driftPeriod, idle }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceOrbit = factory();
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const WORD = ['NOT CHECKED', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const DEG = Math.PI / 180;
  // yaw: how far a finger may turn the view either side of where it arrived (radians). dist: metres from the machine on arrival.
  const LIMITS = { yaw: 70 * DEG, pitchMin: 0.2, pitchMax: 1.1, pitch: 0.56, dist: 40, zoomMin: 0.55, zoomMax: 2.1, driftAmp: 12.5 * DEG, driftPeriod: 15, idle: 3500 };
  const lv = c => { const n = Math.round(Number(c && c.n)); return n >= 0 && n <= 5 ? n : 0; };
  const nameOf = m => String((m && (m.name || m.tag)) || 'Machine');
  const byName = (a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: 'base' });
  const cond = (S, m) => { try { return (S && S.condition && S.condition(m)) || {}; } catch (e) { return {}; } };

  function order(site, S) {
    const ms = (site && Array.isArray(site.machines) ? site.machines : []).filter(m => m && m.id != null);
    const L = new Map(ms.map(m => [m, lv(cond(S, m))]));
    const worst = xs => xs.slice().sort((a, b) => L.get(b) - L.get(a) || byName(a, b));
    // A route exists when the site is walked as one (AceStore.routeState) and it was set up on the route page: a walk saved, or a walk order.
    let rs = null; try { rs = S && S.routeState ? S.routeState(site) : null; } catch (e) { rs = null; }
    const set = (Array.isArray(site.routes) && site.routes.length > 0) || ms.some(m => m.route && typeof m.route === 'object' && m.route.order != null);
    if (rs && set) {
      const run = rs.run, inRun = m => !!(run && Array.isArray(run.items) && run.items.some(i => i && i.machineId === m.id));
      const ro = m => (m.route && typeof m.route === 'object' ? m.route : {});
      // the route page's own walk order: machine.route.order, then the order they were added
      const walk = ms.map((m, i) => ({ m, i })).sort((a, b) => {
        const oa = ro(a.m).order, ob = ro(b.m).order; return (oa == null ? 1e9 + a.i : oa) - (ob == null ? 1e9 + b.i : ob);
      }).map(x => x.m).filter(m => !ro(m).skip || inRun(m));
      const rest = worst(ms.filter(m => !walk.includes(m)));
      const ids = walk.concat(rest).map(m => String(m.id));
      let start = 0;
      if (run && Array.isArray(run.items)) {
        const k = walk.findIndex(m => !(run.items.find(i => i && i.machineId === m.id) || {}).status);
        if (k > 0) start = k;
      }
      return { ids, start, by: 'route' };
    }
    return { ids: worst(ms).map(m => String(m.id)), start: 0, by: 'worst' };
  }

  const fmt = v => (v >= 1 ? v.toFixed(2) : v.toFixed(3));
  function ago(t, now) {
    if (!(t > 0)) return ''; const d = Math.floor(((now || Date.now()) - t) / 864e5);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? d + ' days ago' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  // The worst spot's latest graded sensor reading: highest level, then highest in/s.
  function worstSpot(m, S) {
    if (!S || !S.spotLast || !m || !Array.isArray(m.spots)) return null;
    let best = null;
    m.spots.forEach(sp => {
      if (!sp || sp.id == null) return; let l = null; try { l = S.spotLast(m, sp.id); } catch (e) { l = null; }
      if (!l || !(Number(l.val) > 0)) return; const level = Math.round(Number(l.level)) || 0, val = Number(l.val);
      if (!best || level > best.level || (level === best.level && val > best.val)) best = { name: String(sp.name || 'Motor'), level, val, t: l.t };
    });
    return best;
  }
  function hud(m, S, B, now) {
    const c = cond(S, m), n = lv(c), name = nameOf(m); let thing = '';
    let fl = []; try { fl = B && B.flags ? B.flags(m) || [] : []; } catch (e) { fl = []; }
    const ws = worstSpot(m, S);
    if (fl.length) {
      const spots = fl.map(f => f.spotName).filter((x, i, a) => x && a.indexOf(x) === i);
      thing = 'Early bearing check' + (spots.length ? ': ' + spots.join(', ') : '');
    } else if (c.over && c.over.label) thing = 'Readings say ' + c.over.label;
    else if (n && ws) thing = `${ws.name} ${fmt(ws.val)} in/s`;
    else if (n) thing = c.t ? 'Checked ' + ago(c.t, now) : '';
    else thing = 'Not checked yet';
    const word = WORD[n];
    return { name, n, word, thing, say: [name, word, thing].filter(Boolean).join(', ') };
  }

  const step = (i, d, len) => (len > 0 ? (((i + d) % len) + len) % len : 0);
  // A quick sideways flick moves to the next machine; anything slower or more up-and-down turns the view.
  function swipe(g) {
    if (!g) return 0; const dx = Number(g.dx) || 0, dy = Number(g.dy) || 0, ms = Number(g.ms) || 0;
    if (ms > 450 || Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.6) return 0;
    return dx < 0 ? 1 : -1;
  }
  const ease = t => { t = Math.max(0, Math.min(1, t)); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  const flight = d => { d = Math.max(0, Number(d) || 0); return { ms: Math.round(600 + Math.min(300, d * 2.5)), arc: Math.min(d * 0.28, 36) }; };
  const drift = (ph, ramp) => LIMITS.driftAmp * Math.sin(ph) * Math.max(0, Math.min(1, ramp == null ? 1 : ramp));
  return { order, hud, worstSpot, step, swipe, ease, flight, drift, LIMITS, WORD };
});
