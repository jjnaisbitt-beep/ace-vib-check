/* Ace Reliability 3D view: small low-poly machines (window.AceModels). Plain script, no DOM, works offline and in Node.
 * Each app machine type gets its own model, made here from boxes, cylinders and a spiral casing. Generic, original shapes (no maker's
 * product). The 3D page (app/sitemap/3d.html) turns each model into GL buffers once and draws every machine of that type with them.
 *
 *   AceModels.keyOf(type)  -> the model key for an app machine type: motor, frame_pump, cc_pump, vert_pump, dd_fan, belt_fan; any other
 *                            type (gear, comp, nh3, unknown) gets 'skid', a plain generic box on a skid.
 *   AceModels.build(key)   -> { key, name, body:[L, H, D], parts:{ main, steel, dark, rotor }: each { P, N, T, I }, all:{ P, N, T, I },
 *                              shadow:{ P, N, T, I } (a light stand-in for the cast shadow), rotor:{ o:[x, y, z], ax:'x'|'y' } | null, boxes:[[x0, y0, z0, x1, y1, z1]], vert, spot(s) -> [x, y, z] }
 *                            Metres, at about 25 HP. The base stands on y = 0, centred on x = z = 0. The shaft runs along x with the
 *                            motor at the -x end and the driven machine at +x (motion.js places its pucks the same way); a vertical
 *                            pump's shaft stands along y. main: the housing drawn in the status colour (motor frame, volute, scroll);
 *                            steel and dark: the rest; rotor: the parts that turn (shaft, coupling, impeller), turned about rotor.o.
 *   AceModels.scaleOf(hp)  -> a gentle size factor from HP (0.8 to 1.4; 1 with no HP)
 *   AceModels.BUILDERS, AceModels.NAMES, AceModels.KEYS
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceModels = factory();
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const PI = Math.PI;
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  // the axis and two directions across it (a = b x d, so windings come out the same way on every axis)
  const BASIS = { x: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], y: [[0, 1, 0], [0, 0, 1], [1, 0, 0]], z: [[0, 0, 1], [1, 0, 0], [0, 1, 0]] };

  function Model(key, name) {
    const part = () => ({ P: [], N: [], T: [], I: [] });
    return { key, name, parts: { main: part(), steel: part(), dark: part(), rotor: part() }, boxes: [], rotor: null, vert: false };
  }
  // One triangle, wound counter-clockwise as seen from the side its normals point to (the page culls back faces).
  function tri(g, a, b, c, na, nb, nc) {
    const n = add(add(na, nb), nc), f = dot(cross(sub(b, a), sub(c, a)), n) < 0;
    const v = f ? [a, c, b] : [a, b, c], vn = f ? [na, nc, nb] : [na, nb, nc], i0 = g.P.length / 3;
    for (let k = 0; k < 3; k++) { g.P.push(v[k][0], v[k][1], v[k][2]); g.N.push(vn[k][0], vn[k][1], vn[k][2]); g.T.push(0, 0); }
    g.I.push(i0, i0 + 1, i0 + 2);
  }
  const quad = (g, a, b, c, d, na, nb, nc, nd) => { tri(g, a, b, c, na, nb, nc); tri(g, a, c, d, na, nc, nd); };
  const poly = (g, pts, n) => { for (let i = 1; i < pts.length - 1; i++) tri(g, pts[0], pts[i], pts[i + 1], n, n, n); };
  function bound(M, pts, part) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    pts.forEach(p => { for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], p[k]); b[k + 3] = Math.max(b[k + 3], p[k]); } });
    const q = b.map(v => Math.round(v * 1e4) / 1e4); q.part = part; M.boxes.push(q);
  }
  // A box from its centre and three half-axis vectors.
  function obox(M, part, c, u, v, w) {
    const g = M.parts[part], P = (i, j, k) => add(add(add(c, mul(u, i)), mul(v, j)), mul(w, k)), pts = [];
    [[u, v, w], [v, w, u], [w, u, v]].forEach(([a, b, d]) => [1, -1].forEach(s => {
      const n = mul(nrm(a), s), q = (j, k) => add(add(add(c, mul(a, s)), mul(b, j)), mul(d, k));
      quad(g, q(-1, -1), q(1, -1), q(1, 1), q(-1, 1), n, n, n, n);
    }));
    [-1, 1].forEach(i => [-1, 1].forEach(j => [-1, 1].forEach(k => pts.push(P(i, j, k))))); bound(M, pts, part);
  }
  const box = (M, part, x0, y0, z0, x1, y1, z1) => obox(M, part, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [(x1 - x0) / 2, 0, 0], [0, (y1 - y0) / 2, 0], [0, 0, (z1 - z0) / 2]);
  // A cylinder (or cone, r0 to r1) along an axis, centred on c. o.cap0/o.cap1: close the ends; o.inner: also faces inside (an open tube).
  function cyl(M, part, ax, c, r0, r1, len, o) {
    o = o || {}; const g = M.parts[part], [a, b, d] = BASIS[ax], n = o.n || 16, h = len / 2, sl = (r0 - r1) / len;
    const ring = (s, r, t) => add(add(c, mul(a, s)), add(mul(b, Math.cos(t) * r), mul(d, Math.sin(t) * r)));
    for (let i = 0; i < n; i++) {
      const t0 = i / n * 2 * PI, t1 = (i + 1) / n * 2 * PI;
      const n0 = nrm(add(add(mul(b, Math.cos(t0)), mul(d, Math.sin(t0))), mul(a, sl))), n1 = nrm(add(add(mul(b, Math.cos(t1)), mul(d, Math.sin(t1))), mul(a, sl)));
      const p = [ring(-h, r0, t0), ring(-h, r0, t1), ring(h, r1, t1), ring(h, r1, t0)];
      quad(g, p[0], p[1], p[2], p[3], n0, n1, n1, n0);
      if (o.inner) { const m0 = mul(n0, -1), m1 = mul(n1, -1); quad(g, p[0], p[3], p[2], p[1], m0, m0, m1, m1); }
    }
    const cap = (s, r, sg) => { const pts = []; for (let i = 0; i < n; i++) pts.push(ring(s, r, i / n * 2 * PI)); poly(g, pts, mul(a, sg)); };
    if (o.cap0 !== false && !o.inner) cap(-h, r0, -1);
    if (o.cap1 !== false && !o.inner) cap(h, r1, 1);
    const R = Math.max(r0, r1), e = add(add(mul(a, h), mul(b, R)), mul(d, R)), e2 = sub(add(mul(a, h), mul(b, -R)), mul(d, R));
    bound(M, [add(c, e), sub(c, e), add(c, e2), sub(c, e2)], part);
  }
  // A spiral casing (pump volute, fan scroll) about an axis: its radius grows from r0 (at the cut-water, the -d side) to r1 once round,
  // w wide, rounded across. hole: an eye of that radius in the +a side (a fan's inlet).
  function spiral(M, part, ax, c, w, r0, r1, o) {
    o = o || {}; const g = M.parts[part], [a, b, d] = BASIS[ax], n = o.n || 28, k = 4, bul = o.bulge == null ? 0.22 : o.bulge, ts = -PI / 2;
    const rad = t => r0 + (r1 - r0) * (t - ts) / (2 * PI);
    const dirv = t => add(mul(b, Math.cos(t)), mul(d, Math.sin(t)));
    const pt = (t, j) => { const q = j / k * PI, s = -Math.cos(q) * w / 2, f = 1 - bul * (1 - Math.sin(q)); return add(add(c, mul(a, s)), mul(dirv(t), rad(t) * f)); };
    const nm = (t, j) => { const q = j / k * PI; return nrm(add(mul(dirv(t), Math.sin(q) + 0.15), mul(a, -Math.cos(q)))); };
    for (let i = 0; i < n; i++) { const t0 = ts + i / n * 2 * PI, t1 = ts + (i + 1) / n * 2 * PI;
      for (let j = 0; j < k; j++) quad(g, pt(t0, j), pt(t1, j), pt(t1, j + 1), pt(t0, j + 1), nm(t0, j), nm(t1, j), nm(t1, j + 1), nm(t0, j + 1));
      [[0, -1], [k, 1]].forEach(([j, sg]) => { const e = add(c, mul(a, sg * w / 2)), nn = mul(a, sg), hr = sg > 0 ? (o.hole || 0) : 0;
        if (hr > 0) { const h0 = add(e, mul(dirv(t0), hr)), h1 = add(e, mul(dirv(t1), hr)); quad(g, h0, h1, pt(t1, j), pt(t0, j), nn, nn, nn, nn); }
        else tri(g, e, pt(t0, j), pt(t1, j), nn, nn, nn); }); }
    // close the two ends of the spiral (the nozzle or outlet covers the wide end)
    [ts + 2 * PI].forEach(t => { const pts = [add(c, mul(a, w / 2))]; for (let j = k; j >= 0; j--) pts.push(pt(t, j)); pts.push(add(c, mul(a, -w / 2))); poly(g, pts, nrm(cross(a, dirv(t)))); });
    const pts = []; [1, -1].forEach(sa => [b, d].forEach(v => [1, -1].forEach(sv => pts.push(add(add(c, mul(a, sa * w / 2)), mul(v, sv * r1))))));
    bound(M, pts, part);
  }

  // An induction motor: finned frame, end bells, a fan cover at the back, terminal box, feet and a shaft stub.
  //   ax 'x' (lying, shaft to +x) or 'y' (standing, shaft down). c: the middle of the frame on the shaft line. Returns where the shaft ends.
  function motor(M, ax, c, Lf, R, o) {
    o = o || {}; const vert = ax === 'y', [a, b, d] = BASIS[ax], sg = vert ? -1 : 1, fr = o.part || 'main';
    const A = s => add(c, mul(a, s * sg));                     // along the shaft, + toward the shaft end
    cyl(M, fr, ax, c, R, R, Lf, { n: 20, cap0: false, cap1: false });
    // cooling fins, round the frame (not under it, not where the terminal box sits)
    const up = vert ? d : b, nf = 14;
    for (let i = 0; i < nf; i++) { const t = i / nf * 2 * PI, r = add(mul(b, Math.cos(t)), mul(d, Math.sin(t))), tg = add(mul(b, -Math.sin(t)), mul(d, Math.cos(t)));
      const upness = dot(r, up); if (!vert && (upness < -0.7 || upness > 0.93)) continue; if (vert && upness > 0.93) continue;
      obox(M, fr, add(c, mul(r, R + R * 0.06)), mul(a, Lf * 0.44), mul(r, R * 0.07), mul(tg, R * 0.035)); }
    const eb = R * 0.22;
    const cone = (s, rIn, rOut, len, part, n) => cyl(M, part || 'steel', ax, A(s), sg * s > 0 ? rIn : rOut, sg * s > 0 ? rOut : rIn, len, { n: n || 28 });
    cone(Lf / 2 + eb / 2, R * 0.96, R * 0.82, eb); cone(-Lf / 2 - eb / 2, R * 0.96, R * 0.82, eb);
    // the fan cover at the back (a rain cap on a standing motor), with a grille ring
    const fc = R * 0.62, fcx = -Lf / 2 - eb - fc / 2;
    cone(fcx, R * 0.98, R * 0.92, fc, 'dark');
    cyl(M, 'steel', ax, A(fcx - fc / 2 - 0.004), R * 0.55, R * 0.55, 0.02, { n: 24 });
    if (vert) cyl(M, 'dark', ax, A(fcx - fc / 2 - R * 0.12), R * 1.02, R * 0.2, R * 0.2, { n: 20 });
    // the terminal box, on top (on the side of a standing motor)
    const tb = add(A(Lf * 0.12), mul(up, R * 1.0));
    obox(M, fr, tb, mul(a, R * 0.32), mul(up, R * 0.24), mul(vert ? b : d, R * 0.3));
    obox(M, 'steel', add(tb, mul(up, R * 0.25)), mul(a, R * 0.34), mul(up, R * 0.03), mul(vert ? b : d, R * 0.32));
    // feet on a lying motor
    if (!vert) { const y0 = o.footY == null ? c[1] - R * 1.15 : o.footY;
      [-0.3, 0.3].forEach(s => { const x = c[0] + s * Lf;
        box(M, 'steel', x - R * 0.2, y0, c[2] - R * 0.78, x + R * 0.2, c[1] - R * 0.55, c[2] + R * 0.78);
        box(M, 'steel', x - R * 0.3, y0, c[2] - R * 0.95, x + R * 0.3, y0 + R * 0.08, c[2] + R * 0.95); }); }
    // a flange where a standing motor sits on its stool
    if (vert) cyl(M, 'steel', ax, A(Lf / 2 + eb + R * 0.05), R * 1.08, R * 1.08, R * 0.1, { n: 20 });
    const sh = o.shaft == null ? R * 0.55 : o.shaft, s0 = Lf / 2 + eb;
    if (sh > 0) cyl(M, 'rotor', ax, A(s0 + sh / 2), R * 0.17, R * 0.17, sh, { n: 14 });
    return A(s0 + sh);
  }
  const flange = (M, ax, c, r, t) => cyl(M, 'steel', ax, c, r, r, t || 0.035, { n: 24 });
  const setRotor = (M, o, ax) => { M.rotor = { o, ax }; };

  // ---------- the models ----------
  function motorM() {
    const M = Model('motor', 'Motor'), R = 0.26, hs = R * 1.2 + 0.02;
    box(M, 'dark', -0.5, 0, -0.34, 0.42, 0.02, 0.34);                  // a thin sole plate, so it sits on something
    motor(M, 'x', [-0.06, hs, 0], 0.62, R, { footY: 0.02, shaft: 0.2 });
    setRotor(M, [0, hs, 0], 'x'); M.span = [-0.42, 0.3]; return M;
  }
  function framePumpM() {
    const M = Model('frame_pump', 'Frame-mounted pump'), hs = 0.47, R = 0.23;
    box(M, 'steel', -1.12, 0, -0.38, 1.04, 0.1, 0.38);                // the baseplate, with a drip lip
    box(M, 'dark', -1.1, 0.1, -0.36, 1.02, 0.115, 0.36);
    const se = motor(M, 'x', [-0.62, hs, 0], 0.6, R, { footY: 0.115, shaft: 0.07 });
    // coupling (turns) under an arched guard
    cyl(M, 'rotor', 'x', [se[0] + 0.05, hs, 0], 0.085, 0.085, 0.1, { n: 18 });
    cyl(M, 'rotor', 'x', [se[0] + 0.15, hs, 0], 0.03, 0.03, 0.1, { n: 10 });
    const gx0 = se[0] - 0.08, gx1 = se[0] + 0.22;
    box(M, 'dark', gx0, 0.115, -0.15, gx1, hs, -0.13); box(M, 'dark', gx0, 0.115, 0.13, gx1, hs, 0.15);
    [-0.13, 0, 0.13].forEach(z => box(M, 'dark', gx0, hs + (z ? 0.08 : 0.13), z - 0.02, gx1, hs + (z ? 0.1 : 0.15), z + 0.02));
    [gx0, gx1 - 0.02].forEach(x => box(M, 'dark', x, hs - 0.02, -0.15, x + 0.02, hs + 0.15, 0.15));
    // bearing frame with its foot, then the adapter to the casing
    cyl(M, 'steel', 'x', [0.2, hs, 0], 0.12, 0.12, 0.4, { n: 20 });
    cyl(M, 'steel', 'x', [se[0] + 0.24, hs, 0], 0.07, 0.07, 0.06, { n: 14 });
    box(M, 'steel', 0.08, 0.115, -0.14, 0.3, hs - 0.08, 0.14);
    cyl(M, 'steel', 'x', [0.45, hs, 0], 0.13, 0.2, 0.1, { n: 20 });
    // the volute, with the suction at the end and the discharge on top
    const vx = 0.66, w = 0.28, r0 = 0.22, r1 = 0.38;
    spiral(M, 'main', 'x', [vx, hs, 0], w, r0, r1);
    box(M, 'steel', vx - 0.1, 0.115, -0.16, vx + 0.1, hs - r1 * 0.7, 0.16);
    cyl(M, 'main', 'x', [vx + w / 2 + 0.1, hs, 0], 0.12, 0.1, 0.2, { n: 20 });
    flange(M, 'x', [vx + w / 2 + 0.21, hs, 0], 0.17, 0.04);
    const dz = -r1 * 0.62, dh = r1 + 0.16;
    cyl(M, 'main', 'y', [vx, hs + dh / 2, dz * 0.5], 0.085, 0.08, dh, { n: 18 });
    flange(M, 'y', [vx, hs + dh + 0.02, dz * 0.5], 0.14, 0.04);
    setRotor(M, [0, hs, 0], 'x'); M.span = [-1.0, 0.95]; return M;
  }
  function ccPumpM() {
    const M = Model('cc_pump', 'Close-coupled pump'), hs = 0.36, R = 0.22;
    box(M, 'steel', -0.72, 0, -0.32, 0.62, 0.08, 0.32);
    const se = motor(M, 'x', [-0.32, hs, 0], 0.5, R, { footY: 0.08, shaft: 0 });
    // the C-face adapter: two side straps with the shaft showing between them, bolted straight to the casing
    const ax0 = se[0], ax1 = ax0 + 0.14;
    box(M, 'steel', ax0, hs - 0.19, -0.19, ax1, hs + 0.19, -0.15); box(M, 'steel', ax0, hs - 0.19, 0.15, ax1, hs + 0.19, 0.19);
    box(M, 'steel', ax0, hs + 0.15, -0.19, ax1, hs + 0.19, 0.19);
    cyl(M, 'rotor', 'x', [(ax0 + ax1) / 2, hs, 0], 0.045, 0.045, ax1 - ax0, { n: 12 });
    const vx = ax1 + 0.12, w = 0.22, r0 = 0.17, r1 = 0.29;
    spiral(M, 'main', 'x', [vx, hs, 0], w, r0, r1);
    box(M, 'steel', vx - 0.08, 0.08, -0.13, vx + 0.08, hs - r1 * 0.75, 0.13);
    cyl(M, 'main', 'x', [vx + w / 2 + 0.08, hs, 0], 0.1, 0.085, 0.16, { n: 18 });
    flange(M, 'x', [vx + w / 2 + 0.17, hs, 0], 0.145, 0.035);
    const dz = -r1 * 0.62, dh = r1 + 0.13;
    cyl(M, 'main', 'y', [vx, hs + dh / 2, dz * 0.5], 0.075, 0.07, dh, { n: 16 });
    flange(M, 'y', [vx, hs + dh + 0.018, dz * 0.5], 0.12, 0.035);
    setRotor(M, [0, hs, 0], 'x'); M.span = [-0.66, 0.66]; return M;
  }
  function vertPumpM() {
    const M = Model('vert_pump', 'Vertical pump'); M.vert = true;
    box(M, 'steel', -0.5, 0, -0.5, 0.5, 0.07, 0.5);                  // sole plate over the well or sump
    // discharge head with the side nozzle (to +x), then the motor stool with the coupling showing
    cyl(M, 'main', 'y', [0, 0.1, 0], 0.36, 0.36, 0.06, { n: 20 });
    cyl(M, 'main', 'y', [0, 0.4, 0], 0.3, 0.22, 0.56, { n: 20 });
    cyl(M, 'main', 'x', [0.34, 0.38, 0], 0.11, 0.11, 0.42, { n: 18 });
    flange(M, 'x', [0.57, 0.38, 0], 0.19, 0.045);
    cyl(M, 'steel', 'y', [0, 0.7, 0], 0.27, 0.27, 0.04, { n: 20 });
    for (let i = 0; i < 4; i++) { const t = (i + 0.5) / 4 * 2 * PI; box(M, 'steel', Math.cos(t) * 0.2 - 0.04, 0.72, Math.sin(t) * 0.2 - 0.04, Math.cos(t) * 0.2 + 0.04, 0.92, Math.sin(t) * 0.2 + 0.04); }
    cyl(M, 'rotor', 'y', [0, 0.81, 0], 0.08, 0.08, 0.11, { n: 16 });
    cyl(M, 'rotor', 'y', [0, 0.78, 0], 0.035, 0.035, 0.14, { n: 10 });
    const R = 0.28, Lf = 0.62, my = 0.92 + Lf / 2 + R * 0.22 + R * 0.1;
    motor(M, 'y', [0, my, 0], Lf, R, { shaft: 0 });
    setRotor(M, [0, 0, 0], 'y');
    // pucks: motor outboard on the cap, the motor down its side, the pump on the head
    M.spot = s => s <= -0.45 ? [0, M.extent[4], 0] : s < 0 ? [R * 1.08, s <= -0.25 ? my + Lf * 0.3 : my - Lf * 0.42, 0] : [0.27, s >= 0.45 ? 0.62 : 0.45, 0];
    return M;
  }
  // A fan scroll on its own legs, inlet (with the wheel showing) to +x and an up-blast outlet.
  function scroll(M, c, w, r0, r1) {
    spiral(M, 'main', 'x', c, w, r0, r1, { hole: r0 * 0.72, bulge: 0.08, n: 32 });
    const oz0 = c[2] - r1 - 0.0, oz1 = c[2] - r0 * 0.35, oy = c[1] + r1 * 1.12;
    box(M, 'main', c[0] - w / 2 * 0.95, c[1], oz0, c[0] + w / 2 * 0.95, oy, oz1);
    box(M, 'steel', c[0] - w / 2 - 0.03, oy, oz0 - 0.03, c[0] + w / 2 + 0.03, oy + 0.04, oz1 + 0.03);
    const ri = r0 * 0.72, ix = c[0] + w / 2;
    cyl(M, 'steel', 'x', [ix + 0.06, c[1], c[2]], ri, ri * 1.3, 0.12, { inner: true, n: 28 });
    // the wheel, seen through the inlet: back plate and blades (they turn)
    cyl(M, 'rotor', 'x', [ix - 0.2, c[1], c[2]], ri * 0.98, ri * 0.98, 0.02, { n: 24 });
    for (let i = 0; i < 10; i++) { const t = i / 10 * 2 * PI, r = [0, Math.cos(t), Math.sin(t)], tg = [0, -Math.sin(t), Math.cos(t)];
      obox(M, 'rotor', add([ix - 0.12, c[1], c[2]], mul(r, ri * 0.6)), [0.08, 0, 0], mul(nrm(add(r, mul(tg, 0.5))), ri * 0.32), mul(nrm(sub(tg, mul(r, 0.5))), 0.012)); }
    cyl(M, 'rotor', 'x', [ix - 0.1, c[1], c[2]], ri * 0.22, ri * 0.18, 0.12, { n: 14 });
    // legs
    [-1, 1].forEach(s => box(M, 'steel', c[0] - w / 2 + 0.02, 0.08, c[2] + s * r0 * 0.55 - 0.05, c[0] + w / 2 - 0.02, c[1] - r0, c[2] + s * r0 * 0.55 + 0.05));
  }
  function ddFanM() {
    const M = Model('dd_fan', 'Direct-drive fan'), r0 = 0.36, r1 = 0.6, w = 0.5, hs = r1 + 0.12, R = 0.22;
    box(M, 'steel', -1.08, 0, -0.55, 0.98, 0.08, 0.55);
    box(M, 'steel', -0.98, 0.08, -0.26, -0.3, hs - R * 1.15, 0.26);    // motor pedestal
    const se = motor(M, 'x', [-0.62, hs, 0], 0.5, R, { footY: hs - R * 1.15, shaft: 0.06 });
    const cx = 0.42;
    cyl(M, 'rotor', 'x', [se[0] + 0.04, hs, 0], 0.08, 0.08, 0.08, { n: 16 });
    cyl(M, 'rotor', 'x', [(se[0] + cx - w / 2) / 2 + 0.04, hs, 0], 0.035, 0.035, cx - w / 2 - se[0], { n: 10 });
    scroll(M, [cx, hs, 0], w, r0, r1);
    setRotor(M, [0, hs, 0], 'x'); M.span = [-0.95, 0.72]; return M;
  }
  function beltFanM() {
    const M = Model('belt_fan', 'Belt-drive blower'), r0 = 0.34, r1 = 0.56, w = 0.46, hs = r1 + 0.14, R = 0.2, cx = 0.5;
    box(M, 'steel', -1.0, 0, -0.5, 0.92, 0.08, 0.86);
    // the fan shaft in two bearings on a pedestal
    box(M, 'steel', -0.72, 0.08, -0.18, 0.1, hs - 0.16, 0.18);
    [-0.6, -0.02].forEach(x => { box(M, 'dark', x - 0.08, hs - 0.16, -0.15, x + 0.08, hs - 0.02, 0.15); cyl(M, 'dark', 'x', [x, hs, 0], 0.09, 0.09, 0.14, { n: 18 }); });
    cyl(M, 'rotor', 'x', [(-0.86 + cx - w / 2) / 2, hs, 0], 0.04, 0.04, cx - w / 2 + 0.86, { n: 10 });
    scroll(M, [cx, hs, 0], w, r0, r1);
    // the motor beside it, low, shaft to the drive end (-x) under the belt guard
    const mz = 0.6, my = R * 1.2 + 0.09;
    const L = 0.5; box(M, 'steel', -0.86, 0.08, mz - 0.24, -0.02, 0.1, mz + 0.24);
    const mc = [-0.42, my, mz]; const Mm = Model('x'); motor(Mm, 'x', [0, 0, 0], L, R, { footY: -my + 0.1, shaft: 0.22 });
    // mirror the motor so its shaft points to -x (x -> -x flips windings, so flip the normals' x and swap two corners)
    Object.keys(Mm.parts).forEach(k => { const s = Mm.parts[k], d = M.parts[k === 'rotor' ? 'steel' : k], i0 = d.P.length / 3;
      for (let i = 0; i < s.P.length; i += 3) { d.P.push(mc[0] - s.P[i], mc[1] + s.P[i + 1], mc[2] + s.P[i + 2]); d.N.push(-s.N[i], s.N[i + 1], s.N[i + 2]); d.T.push(0, 0); }
      for (let i = 0; i < s.I.length; i += 3) d.I.push(i0 + s.I[i], i0 + s.I[i + 2], i0 + s.I[i + 1]); });
    Mm.boxes.forEach(b => { const q = [mc[0] - b[3], mc[1] + b[1], mc[2] + b[2], mc[0] - b[0], mc[1] + b[4], mc[2] + b[5]]; q.part = b.part === 'rotor' ? 'steel' : b.part; M.boxes.push(q); });
    // pucks: the motor's on the motor; the fan's drive-end bearing by the guard, the fan on the scroll, the far bearing by the wheel
    M.spot = s => s < 0 ? [mc[0] + (s + 0.3) * L * 1.6, M.topAt(mc[0] + (s + 0.3) * L * 1.6, mz - 0.1, mz + 0.1), mz]
      : s < 0.2 ? [-0.6, hs + 0.1, 0] : s < 0.4 ? [cx, M.topAt(cx), 0] : [-0.02, hs + 0.1, 0];
    // the belt guard: a slab with rounded ends over both pulleys, in the plane across the shafts
    const gx = -0.9, p1 = [gx, hs, 0], p2 = [gx, my, mz], dv = sub(p2, p1), Ln = Math.hypot(dv[1], dv[2]), u = nrm(dv), wv = nrm(cross([1, 0, 0], u));
    obox(M, 'dark', mul(add(p1, p2), 0.5), [0.07, 0, 0], mul(u, Ln / 2), mul(wv, 0.15));
    cyl(M, 'dark', 'x', p1, 0.17, 0.17, 0.14, { n: 22 }); cyl(M, 'dark', 'x', p2, 0.13, 0.13, 0.14, { n: 20 });
    setRotor(M, [0, hs, 0], 'x'); return M;
  }
  function skidM() {
    const M = Model('skid', 'Other machine');
    box(M, 'steel', -0.7, 0, -0.45, 0.7, 0.1, 0.45);
    [-0.45, 0.45].forEach(z => box(M, 'dark', -0.72, 0, z - 0.04, 0.72, 0.13, z + 0.04));
    box(M, 'main', -0.55, 0.13, -0.34, 0.5, 0.72, 0.34);
    box(M, 'steel', -0.58, 0.72, -0.37, 0.53, 0.76, 0.37);
    box(M, 'steel', -0.3, 0.32, 0.34, 0.2, 0.52, 0.355);             // a blank panel
    M.span = [-0.5, 0.45]; return M;
  }
  const BUILDERS = { motor: motorM, frame_pump: framePumpM, cc_pump: ccPumpM, vert_pump: vertPumpM, dd_fan: ddFanM, belt_fan: beltFanM, skid: skidM };
  const KEYS = Object.keys(BUILDERS);
  const NAMES = { motor: 'Motor', frame_pump: 'Frame-mounted pump', cc_pump: 'Close-coupled pump', vert_pump: 'Vertical pump', dd_fan: 'Direct-drive fan', belt_fan: 'Belt-drive blower', skid: 'Other machine' };
  const keyOf = t => (Object.prototype.hasOwnProperty.call(BUILDERS, t) && t !== 'skid' ? t : 'skid');
  const scaleOf = hp => { hp = Number(hp); return hp > 0 ? Math.max(0.8, Math.min(1.4, Math.pow(hp / 25, 1 / 6))) : 1; };
  const cache = {};
  function build(key) {
    key = keyOf(key); if (cache[key]) return cache[key];
    const M = BUILDERS[key](); M.key = key; M.name = NAMES[key];
    const B = M.boxes.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.min(b[2], q[2]), Math.max(b[3], q[3]), Math.max(b[4], q[4]), Math.max(b[5], q[5])], [0, 0, 0, 0, 0, 0]);
    M.extent = B; M.body = [2 * Math.max(-B[0], B[3]), B[4], 2 * Math.max(-B[2], B[5])].map(v => Math.ceil(v * 100 - 1e-6) / 100);
    const all = { P: [], N: [], T: [], I: [] };
    Object.keys(M.parts).forEach(k => { const s = M.parts[k], i0 = all.P.length / 3; all.P.push(...s.P); all.N.push(...s.N); all.T.push(...s.T); s.I.forEach(i => all.I.push(i0 + i)); });
    M.all = all;
    // a light stand-in for the cast shadow: one box per part bigger than a fin or a bolt (its box, so a little generous)
    const sh = { P: [], N: [], T: [], I: [] }, S = { parts: { s: sh }, boxes: [] };
    M.boxes.forEach(b => { if (Math.min(b[3] - b[0], b[4] - b[1], b[5] - b[2]) > 0.03 && b[4] - b[1] > 0.05) box(S, 's', b[0], b[1], b[2], b[3], b[4], b[5]); });
    M.shadow = sh;
    // the highest part over a point along the shaft line, so a reading's puck sits on the machine, not in the air
    M.topAt = (x, z0, z1) => { z0 = z0 == null ? -0.08 : z0; z1 = z1 == null ? 0.08 : z1; let y = 0;
      M.boxes.forEach(b => { if (b.part !== 'rotor' && x >= b[0] - 1e-6 && x <= b[3] + 1e-6 && b[4] > y && b[2] < z1 && b[5] > z0) y = b[4]; }); return y || B[4]; };
    // where a reading's spot sits: s from -0.5 (motor outboard) to 0.5 (driven outboard), as motion.js places it, mapped onto the machine
    if (!M.spot) { const sp = M.span || [B[0] * 0.9, B[3] * 0.9]; M.spot = s => { const x = (sp[0] + sp[1]) / 2 + s * (sp[1] - sp[0]); return [x, M.topAt(x), 0]; }; }
    return (cache[key] = M);
  }
  return { build, keyOf, scaleOf, BUILDERS, NAMES, KEYS };
});
