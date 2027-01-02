/* AceArt (copied from the maintenance build, app/work/art.js on cmms-33, unchanged):  original drawings of plant machines, built from shared parts (no pictures, no brands, no words in the art).
 *   AceArt.types                       every machine key that has its own drawing; an unknown key draws 'other'
 *   AceArt.thumb(type, {level, size})  small square picture (96 x 96 grid) with a round status lamp, level 0 to 5; no level = no lamp.
 *                                      Under 128 px it is the list version: same look, about half the nodes, drawn once per type.
 *                                      List versions share one set of gradients that sits at the end of the page, so use 128 or more for
 *                                      a picture that leaves the page (print window, download).
 *   AceArt.hero(type, {level, spin})   big picture (520 x 300) for the dark steel band, with a lit beacon and slow turning parts
 *   AceArt.scene()                     720 x 300 plant line-up for the welcome screen
 *   AceArt.empty(kind)                 'done' | 'machines' | 'jobs' | 'parts'
 * How it works: light always comes from the top left. `hc` and `vc` draw lying and standing cylinders, `bx` a box, `ex` pushes any
 * outline back into depth and shades each side by its angle. Machines are lists of those parts. `c` is the drawing being made: it
 * holds the detail flag (c.d, true for big drawings) and the gradients, whose ids are unique for every call.
 * Motion is transform only, and only when the device allows motion. */
(function () {
  'use strict';
  let seq = 0;
  const PI = Math.PI, cos = Math.cos, sin = Math.sin;
  // Material tones: highlight, light, base, dark, edge
  const M = {
    red: ['#f0868a', '#d63a47', '#BF1E2E', '#961522', '#560a12'],
    gray: ['#c9cacc', '#96979a', '#6d6e70', '#4d4d4f', '#2c2c2e'],
    dark: ['#97989b', '#68696c', '#4b4d50', '#353537', '#1d1d1f'],
    steel: ['#ffffff', '#f1f1ef', '#c9cbcd', '#8d8f92', '#55575a'],
    sheet: ['#ffffff', '#f1f1ef', '#d6d7d8', '#a9abad', '#6a6c6f'],
    brass: ['#f4e0b0', '#deC07c', '#c8a45a', '#927234', '#574218'],
    pit: ['#4a4a4c', '#333335', '#232325', '#161617', '#0c0c0d'],
    conc: ['#a9a5a1', '#87837f', '#6a6663', '#4c4947', '#2e2c2b']
  };
  const LV = ['#6B6D70', '#2E7D32', '#7CB342', '#E8A100', '#C64500', '#BF1E2E'];
  const f1 = v => typeof v === 'number' ? Math.round(v * 10) / 10 : v == null ? '' : v;
  const f3 = v => Math.round(v * 1000) / 1000;
  const D = (s, ...v) => s.reduce((a, t, i) => a + t + (i < v.length ? f1(v[i]) : ''), '');
  const at = (s, w, x) => (s ? ` stroke="${s}" stroke-width="${f1(w || 1)}"` : '') + (x ? ' ' + x : '');
  const P = (d, f, s, w, x) => `<path d="${d}" fill="${f || 'none'}"${at(s, w, x)}/>`;
  const R = (x, y, w, h, r, f, s, sw, a) => `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"${r ? ` rx="${f1(r)}"` : ''} fill="${f || 'none'}"${at(s, sw, a)}/>`;
  const E = (x, y, rx, ry, f, s, w, a) => `<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="${f || 'none'}"${at(s, w, a)}/>`;
  const G = (t, s, a) => `<g transform="${t}"${a ? ' ' + a : ''}>${s}</g>`;
  const RND = 'stroke-linecap="round" stroke-linejoin="round"';
  const op = v => `opacity="${v}"`;
  const hx = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16));
  const mix = (a, b, t) => { const p = hx(a), q = hx(b); return '#' + p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  // t from -1 (turned away from the light) to 1 (facing it)
  const tone = (m, t) => { const x = Math.max(0, Math.min(3.999, (1 - t) * 2)); return mix(m[x | 0], m[(x | 0) + 1], x % 1); };

  // List pictures (lite) all point at one hidden set of gradients instead of carrying their own
  const shared = new Map(); let sheet = null, sheetN = 0;
  const SHEET = 'aa0';
  function putSheet() {
    if (!sheet) { sheet = document.createElement('div'); sheet.setAttribute('aria-hidden', 'true'); sheet.dataset.aa = 'shared'; sheet.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'; }
    if (sheetN !== shared.size) { sheetN = shared.size; sheet.innerHTML = `<svg width="0" height="0" focusable="false"><defs>${[...shared.values()].join('')}</defs></svg>`; }
    if (!sheet.isConnected) document.body.append(sheet);
  }
  function ctx(det, spin, lite) {
    const id = lite ? SHEET : 'aa' + (++seq).toString(36), defs = lite ? shared : new Map();
    const mk = (key, make) => { if (!defs.has(key)) defs.set(key, make(`${id}-${key}`)); return `url(#${id}-${key})`; };
    const name = m => Object.keys(M).find(k => M[k] === m);
    const lin = (key, st, x2, y2, x) => mk(key, i => `<linearGradient id="${i}" x2="${x2}" y2="${y2}"${x || ''}>${st.map(s => `<stop offset="${s[0]}" stop-color="${s[1]}"${s[2] != null ? ` stop-opacity="${s[2]}"` : ''}/>`).join('')}</linearGradient>`);
    const cyl = m => det ? [[0, m[2]], [.07, m[1]], [.2, m[0]], [.34, m[1]], [.56, m[2]], [.8, m[3]], [.94, m[4]], [1, m[3]]] : [[0, m[1]], [.2, m[0]], [.42, m[2]], [.75, m[3]], [1, m[4]]];
    return {
      d: det, lite, spin, id, mk, lin,
      h: m => lin('h' + name(m), cyl(m), 0, 1), v: m => lin('v' + name(m), cyl(m), 1, 0),
      f: m => lin('f' + name(m), [[0, mix(m[1], m[0], .35)], [.45, mix(m[1], m[2], .6)], [1, mix(m[2], m[3], .7)]], .8, 1),
      s: m => lin('s' + name(m), [[0, m[2]], [.6, m[3]], [1, m[4]]], 1, 1),
      rad: (key, st, x) => mk(key, i => `<radialGradient id="${i}"${x || ''}>${st.map(s => `<stop offset="${s[0]}" style="stop-color:${s[1]}"${s[2] != null ? ` stop-opacity="${s[2]}"` : ''}/>`).join('')}</radialGradient>`),
      clip: (key, s) => mk(key, i => `<clipPath id="${i}">${s}</clipPath>`),
      o: m => det ? ['#0d0b0b', .7] : [m[4], 1.3],
      n: 0, defs: () => !lite && defs.size ? `<defs>${[...defs.values()].join('')}</defs>` : ''
    };
  }
  const say = (c, s, dur, rev) => c.spin ? `<g class="aa-r" style="animation-duration:${dur}s${rev ? ';animation-direction:reverse' : ''}">${s}</g>` : `<g>${s}</g>`;
  const CSS = '<style>@media (prefers-reduced-motion:no-preference){.aa-r{animation:aa-r 6s linear infinite}.aa-k{animation:aa-k 4s linear infinite}.aa-b{animation:aa-b 5s linear infinite}}@keyframes aa-r{to{transform:rotate(360deg)}}@keyframes aa-k{0%{transform:translateY(calc(var(--r)*-1));animation-timing-function:cubic-bezier(.37,0,.63,1)}50%{transform:translateY(var(--r))}50.1%,to{transform:translateY(900px)}}@keyframes aa-b{to{transform:translateX(var(--r))}}</style>';

  // ---------- shape points ----------
  const arc = (r, k, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [r * k * cos(a), r * sin(a)]; });
  const ring = (r, k, n) => arc(r, k || 1, 0, 2 * PI * (1 - 1 / (n || 40)), (n || 40) - 1);
  const rr = (w, h, q) => q ? [[w - q, q, -PI / 2], [w - q, h - q, 0], [q, h - q, PI / 2], [q, q, PI]].flatMap(([x, y, a]) => arc(q, 1, a, a + PI / 2, 4).map(p => [p[0] + x, p[1] + y])) : [[0, 0], [w, 0], [w, h], [0, h]];
  const mv = (pts, x, y) => pts.map(p => [p[0] + x, p[1] + y]);
  const poly = pts => 'M' + pts.map(p => f1(p[0]) + ',' + f1(p[1])).join('L') + 'Z';
  // Fan or blower scroll: grows from r0 to r1, blows straight up on the right hand side to height -H
  const scroll = (r0, r1, H, k, n = 60) => { const a0 = -PI * .36, q = []; for (let i = 0; i <= n; i++) { const t = i / n, a = a0 - t * (2 * PI - PI * .36), r = r0 + (r1 - r0) * t; q.push([r * cos(a) * k, r * sin(a)]); } return [[r1 * k, -H], ...q.reverse(), [r0 * cos(a0) * k, -H]].reverse(); };
  const gearPts = (r, n, h) => { const q = []; for (let i = 0; i < n; i++) [[-.33, -h], [-.16, h], [.16, h], [.33, -h]].forEach(([t, e]) => { const a = (i + t) * 2 * PI / n; q.push([(r + e) * cos(a), (r + e) * sin(a)]); }); return q; };

  // ---------- solids ----------
  function ex(c, pts, dx, dy, m, o) {
    o = o || {}; let area = 0; const n = pts.length, by = {};
    pts.forEach((p, i) => { const q = pts[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; });
    const w = area > 0 ? 1 : -1;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % n], ux = q[0] - p[0], uy = q[1] - p[1], L = Math.hypot(ux, uy); if (L < .01) return;
      const nx = uy / L * w, ny = -ux / L * w; if (nx * dx + ny * dy <= .01) return;
      const q8 = c.lite ? 5 : 24, t = Math.round((-nx * .5 - ny * .85) * q8) / q8 * .85, k = tone(m, t);
      by[k] = (by[k] || '') + D`M${p[0]},${p[1]}L${q[0]},${q[1]}L${q[0] + dx},${q[1] + dy}L${p[0] + dx},${p[1] + dy}Z`;
    });
    let s = ''; if (!c.d) s += P(poly(pts) + poly(mv(pts, dx, dy)), 'none', m[4], 2.4, RND);
    Object.keys(by).forEach(k => { s += P(by[k], k, k, .7, 'stroke-linejoin="round"'); });
    return s + (o.open ? '' : P(poly(pts), o.f || c.f(o.fm || m), o.s || c.o(m)[0], o.sw || c.o(m)[1]) + (c.d ? P(poly(pts), 'none', m[0], .8, op(.45)) : ''));
  }
  // Cylinder lying down; its right end faces us. x = left end, cy = center line. band = a strap round a longer cylinder
  function hc(c, x, cy, w, r, m, o) {
    o = o || {}; const q = o.r2 == null ? r : o.r2, k = o.k || .26, X = x + w, S = c.o(m);
    return P(D`M${x},${cy - r}L${X},${cy - q}A${q * k},${q} 0 0 ${o.band ? 0 : 1} ${X},${cy + q}L${x},${cy + r}A${r * k},${r} 0 0 1 ${x},${cy - r}Z`, o.f || c.h(m), S[0], S[1]) + (o.open || o.band ? '' : E(X, cy, q * k, q, c.f(o.fm || m), o.rim || m[1], c.d ? .8 : .6));
  }
  // Cylinder standing up; its top faces us. y = top
  function vc(c, cx, y, h, r, m, o) {
    o = o || {}; const q = o.r2 == null ? r : o.r2, k = o.k || .2, Y = y + h, S = c.o(m);
    return P(D`M${cx - r},${y}A${r},${r * k} 0 0 1 ${cx + r},${y}L${cx + q},${Y}A${q},${q * k} 0 0 1 ${cx - q},${Y}Z`, o.f || c.v(m), S[0], S[1]) + (o.open ? '' : E(cx, y, r, r * k, c.f(o.fm || m), o.rim || m[0], c.d ? .8 : .6));
  }
  const bx = (c, x, y, w, h, dx, dy, m, o) => ex(c, mv(rr(w, h, o && o.q), x, y), dx, dy, m, o);

  // Draw flat art onto the right side (u runs back, v runs down) or the top (u runs right, v runs back) of a box
  const side = (x, y, dx, dy, w, s) => G(`matrix(${f3(dx / w)} ${f3(dy / w)} 0 1 ${f1(x)} ${f1(y)})`, s);
  const lid = (x, y, dx, dy, w, s) => G(`matrix(1 0 ${f3(dx / w)} ${f3(dy / w)} ${f1(x)} ${f1(y)})`, s);

  // ---------- small parts ----------
  const bolt = (x, y, s, kx, ky) => E(x + s * .25, y + s * .35, s * (kx || 1), s * (ky || 1), '#000', '', 0, op(.4)) + E(x, y, s * (kx || 1), s * (ky || 1), '#8d8f92') + E(x - s * .22 * (kx || 1), y - s * .28 * (ky || 1), s * .5 * (kx || 1), s * .5 * (ky || 1), '#f1f1ef');
  const bolts = (cx, cy, r, n, s, kx, ky, a0) => Array.from({ length: n }, (_, i) => { const a = (a0 || 0) + i * 2 * PI / n; return bolt(cx + r * (kx || 1) * cos(a), cy + r * (ky || 1) * sin(a), s, Math.max(.55, kx || 1), Math.max(.55, ky || 1)); }).join('');
  const plate = (x, y, w, h) => R(x + 1, y + 1.2, w, h, 1.5, '#000', '', 0, op(.35)) + R(x, y, w, h, 1.5, '#d6d7d8', '#fff', .7) + P(D`M${x + w * .12},${y + h * .25}h${w * .42}M${x + w * .12},${y + h * .5}h${w * .76}M${x + w * .12},${y + h * .74}h${w * .3}m${w * .1},0h${w * .36}`, 'none', '#77797c', h * .09) + [[.05, .12], [.95, .12], [.05, .88], [.95, .88]].map(q => E(x + w * q[0], y + h * q[1], .8, .8, '#4b4d50')).join('');
  // Marks that roll over the near side of a lying shaft (keyway, coupling bolts)
  function roll(c, x, cy, w, r, n, dur, col, hh) {
    const cp = c.clip('k' + (++c.n), R(x - 1, cy - r, w + 2, 2 * r)); let s = '';
    for (let i = 0; i < n; i++) s += `<rect${c.spin ? ' class="aa-k"' : ''} x="${f1(x)}" y="${f1(cy - hh / 2)}" width="${f1(w)}" height="${f1(hh)}" rx="1" fill="${col}" style="--r:${f1(r)}px;transform:translateY(${f1(-r * cos(PI * (i + .5) / (n / 2 || 1)))}px);animation-duration:${dur}s;animation-delay:${f1(-dur * i / n)}s"/>`;
    return `<g clip-path="${cp}">${s}</g>`;
  }
  const eye = (c, x, y, r) => R(x - r * .7, y + r * .3, r * 1.4, r * 1.2, 1, '#77797c') + E(x, y - r * .35, r * .8, r, 'none', '#2c2c2e', r * .62) + E(x, y - r * .35, r * .8, r, 'none', '#c9cbcd', r * .34);
  // Pipe flanges: one facing right, one facing up
  const flH = (c, x, cy, w, r, m, o) => { o = o || {}; const k = o.k || .3, b = o.b || r * .56; return hc(c, x, cy, w, r, m, { k }) + (c.d ? bolts(x + w, cy, (r + b) / 2 + .5, o.n || 8, r * .085, k, 1, .4) : '') + E(x + w, cy, b * k, b, c.d ? c.rad('bore', [[0, '#050505'], [.7, '#171616'], [1, '#3a3838']]) : '#262325', M.steel[2], c.d ? 1.4 : 1); };
  const flV = (c, cx, y, h, r, m, o) => { o = o || {}; const k = o.k || .24, b = o.b || r * .56; return vc(c, cx, y, h, r, m, { k }) + (c.d ? bolts(cx, y, (r + b) / 2 + .5, o.n || 8, r * .085, 1, k, .4) : '') + E(cx, y, b, b * k, c.d ? c.rad('bore', [[0, '#050505'], [.7, '#171616'], [1, '#3a3838']]) : '#262325', M.steel[2], c.d ? 1.4 : 1); };

  // Lying motor with its shaft to the right. r = frame radius, L = length without the shaft, by = floor line of the feet
  function motor(c, x, cy, L, r, o) {
    o = o || {}; const m = o.m || M.red, cw = o.cw || M.gray, by = o.by || cy + r * 1.22, d = c.d; let s = '';
    const X = t => x + L * t, foot = (a, w) => P(D`M${X(a)},${by}V${by - r * .16}L${X(a + w * .16)},${cy + r * .55}H${X(a + w * .84)}L${X(a + w)},${by - r * .16}V${by}Z`, c.f(m), c.o(m)[0], c.o(m)[1]) + (d ? P(D`M${X(a)},${by - r * .15}H${X(a + w)}`, 'none', m[0], 1, op(.6)) + bolt(X(a + w * .5), by - r * .2, r * .055, 1.2, .8) : '');
    if (!o.nofeet) s += foot(.23, .2) + foot(.62, .2);
    if (o.eye !== 0 && d) s += eye(c, X(.5), cy - r * 1.1, r * .13);
    s += hc(c, X(0), cy, L * .05, r * .74, cw, { r2: r * .95, open: 1 }) + hc(c, X(.05), cy, L * .16, r * .96, cw, { open: 1 });
    if (d) s += P([.035, .075, .165].map(t => D`M${X(t)},${cy - r * .93}A${r * .25},${r * .93} 0 0 0 ${X(t)},${cy + r * .93}`).slice(1).join(''), 'none', cw[4], 1, op(.55)) + P([-.45, -.3, -.15, 0, .15, .3, .45].map(t => D`M${X(.088) - r * .25 * Math.sqrt(1 - t * t)},${cy + r * t}h${L * .05}`).join(''), 'none', cw[4], r * .05, 'stroke-linecap="round" opacity=".75"');
    s += hc(c, X(.2), cy, L * .64, r, m, { open: 1 });
    // cooling fins
    let dk = '', lt = ''; const N = d ? 9 : 3, x0 = X(.2) + 2, x1 = X(.83);
    for (let i = -N; i <= N; i++) { const a = i / (N + .6) * 1.45, y = cy + r * sin(a), q = r * .26 * cos(a); dk += D`M${x0 - q},${y}H${x1}`; lt += D`M${x0 - q},${y + (d ? r * .035 : 1.6)}H${x1}`; }
    s += P(dk, 'none', m[4], d ? r * .034 : 1.3, op(d ? .62 : .55)) + (d ? P(lt, 'none', m[0], r * .02, op(.42)) : '');
    if (o.box !== 0) { const bw = L * .25, bh = r * .74, a = X(.3), b = cy - r * .5;
      s += bx(c, a, b, bw, bh, r * .1, -r * .09, m, { q: d ? r * .07 : 1.5 }) + (d ? R(a + bw * .1, b + bh * .12, bw * .8, bh * .76, r * .05, 'none', m[4], 1, op(.5)) + [[.09, .11], [.91, .11], [.09, .89], [.91, .89]].map(q => bolt(a + bw * q[0], b + bh * q[1], r * .035)).join('') : ''); }
    if (d && o.tag !== 0) s += plate(X(.585), cy - r * .22, L * .15, r * .38);
    // drive end bracket, bearing cap, shaft
    s += hc(c, X(.83), cy, L * .05, r * 1.04, m) + (d ? bolts(X(.88), cy, r * .95, 8, r * .05, .26, 1, .2) : '') + hc(c, X(.88), cy, L * .085, r * .85, m, { r2: r * .56 });
    if (d) { let a1 = '', a2 = ''; [-2.45, -1.8, PI, 1.8, 2.45].forEach(a => { a1 += D`M${X(.88) + r * .22 * cos(a)},${cy + r * .85 * sin(a)}L${X(.965) + r * .14 * cos(a)},${cy + r * .56 * sin(a)}`; }); s += P(a1, 'none', m[4], r * .07, op(.45)) + G('translate(0 -1.6)', P(a1, 'none', m[0], r * .022, op(.6))); }
    s += hc(c, X(.965), cy, L * .03, r * .36, m) + (d ? bolts(X(.995), cy, r * .27, 4, r * .035, .28, 1, .8) : '');
    const sh = o.shaft == null ? r * .7 : o.shaft; if (sh) { s += hc(c, X(.995), cy, sh, r * .17, M.steel); if (d) s += roll(c, X(.995) + sh * .3, cy, sh * .62, r * .17, 1, o.dur || 4, '#3a3b3d', r * .1) + (o.end === 0 ? '' : G(D`translate(${X(.995) + sh} ${cy}) scale(.26 1)`, say(c, R(-r * .05, -r * .17, r * .1, r * .12, 1, '#3a3b3d') + E(0, 0, r * .04, r * .04, '#55575a'), o.dur || 4))); }
    return s;
  }
  // Standing motor, shaft down. y = top of the cap, H = height to the mounting flange
  function vmotor(c, cx, y, H, r, o) {
    o = o || {}; const m = o.m || M.red, cw = o.cw || M.gray, d = c.d, Y = t => y + H * t; let s = '';
    s += vc(c, cx, Y(.9), H * .1, r * 1.16, m) + (d ? bolts(cx, Y(.9), r * 1.08, 10, r * .05, 1, .2, .3) : '');
    s += vc(c, cx, Y(.2), H * .72, r, m, { open: 1 }); let dk = '', lt = ''; const N = d ? 9 : 3;
    for (let i = -N; i <= N; i++) { const a = i / (N + .6) * 1.45, x = cx + r * sin(a), q = r * .2 * cos(a); dk += D`M${x},${Y(.22)}V${Y(.9) + q}`; lt += D`M${x + (d ? r * .035 : 1.4)},${Y(.22)}V${Y(.9) + q}`; }
    s += P(dk, 'none', m[4], d ? r * .034 : 1.3, op(d ? .62 : .55)) + (d ? P(lt, 'none', m[0], r * .02, op(.42)) : '');
    const bw = r * .8, bh = H * .3; s += bx(c, cx - r * .5, Y(.4), bw, bh, r * .1, -r * .08, m, { q: d ? r * .07 : 1.5 }) + (d ? [[.1, .1], [.9, .1], [.1, .9], [.9, .9]].map(q => bolt(cx - r * .5 + bw * q[0], Y(.4) + bh * q[1], r * .04)).join('') + plate(cx + r * .42, Y(.5), r * .4, H * .14) : '');
    s += P(D`M${cx - r * 1.03},${Y(.24)}V${Y(.12)}C${cx - r * 1.03},${Y(.02)} ${cx - r * .62},${Y(0)} ${cx},${Y(0)}S${cx + r * 1.03},${Y(.02)} ${cx + r * 1.03},${Y(.12)}V${Y(.24)}A${r * 1.03},${r * .2} 0 0 1 ${cx - r * 1.03},${Y(.24)}Z`, c.v(cw), c.o(cw)[0], c.o(cw)[1]);
    if (d) s += P([.13, .17, .21].map(t => D`M${cx - r * .86},${Y(t) + r * .1}A${r * 1.03},${r * .2} 0 0 0 ${cx + r * .86},${Y(t) + r * .1}`).join(''), 'none', cw[4], r * .05, 'stroke-linecap="round" opacity=".75"') + E(cx - r * .25, Y(.055), r * .42, r * .07, '#fff', '', 0, op(.28)); else s += P(D`M${cx - r * .7},${Y(.17)}A${r},${r * .2} 0 0 0 ${cx + r * .7},${Y(.17)}`, 'none', cw[4], 1.2);
    return s;
  }
  // End suction pump casing on the same center line; nozzle up, suction to the right. x = back of casing
  function volute(c, x, cy, r, o) {
    o = o || {}; const m = o.m || M.red, d = c.d, top = o.top || cy - r * 1.6, w = r * .56, nx = x + w * .5; let s = '';
    s += P(D`M${nx - r * .3},${top}H${nx + r * .3}V${cy - r * 1.02}Q${nx + r * .34},${cy - r * .8} ${nx + r * .55},${cy - r * .6}H${nx - r * .5}Q${nx - r * .34},${cy - r * .8} ${nx - r * .3},${cy - r * 1.02}Z`, c.v(m), c.o(m)[0], c.o(m)[1]);
    s += hc(c, x, cy, w * .16, r * .84, m, { r2: r, open: 1, k: .3 }) + hc(c, x + w * .16, cy, w * .62, r, m, { k: .3 }) + hc(c, x + w * .78, cy, w * .34, r * .94, m, { r2: r * .62, k: .3 });
    if (d) s += P(D`M${x + w * .3},${cy - r}A${r * .3},${r} 0 0 1 ${x + w * .3},${cy + r}`, 'none', m[4], 1.2, op(.5)) + P(D`M${x + w * .3 + 1.6},${cy - r}A${r * .3},${r} 0 0 1 ${x + w * .3 + 1.6},${cy + r}`, 'none', m[0], .8, op(.4)) + plate(x + w * .12, cy - r * .2, r * .34, r * .26) + bolt(x + w * .74, cy + r * .84, r * .06);
    s += hc(c, x + w * 1.06, cy, r * .42, r * .42, m, { k: .3, open: 1 }) + flH(c, x + w * 1.06 + r * .4, cy, r * .13, r * .66, m, { b: r * .36 });
    s += flV(c, nx, top - r * .12, r * .13, r * .5, m, { b: r * .28 });
    return s;
  }
  // Fan wheel seen from the front, center 0,0
  const wheel = (r, n, m, hub) => { let a = '', b = ''; for (let i = 0; i < n; i++) { const t = i * 2 * PI / n, p = (q, e) => D`${q * r * cos(t + e)},${q * r * sin(t + e)}`; a += `M${p(.24, 0)}Q${p(.66, .1)} ${p(.98, .62)}L${p(.98, .74)}Q${p(.6, .34)} ${p(.24, .3)}Z`; b += `M${p(.24, 0)}Q${p(.66, .1)} ${p(.98, .62)}`; }
    return P(a, m[2], m[4], .7) + P(b, 'none', m[0], r * .025) + E(0, 0, r * (hub || .26), r * (hub || .26), m[3], m[1], r * .03) + E(0, 0, r * .1, r * .1, M.steel[2]) + R(-r * .025, -r * .14, r * .05, r * .08, 0, '#222') + [0, 1, 2, 3].map(i => E(r * .18 * cos(i * PI / 2 + .7), r * .18 * sin(i * PI / 2 + .7), r * .022, r * .022, M.steel[1])).join(''); };
  // Sheave with spokes and grooves, center 0,0
  const sheave = (r, n, m) => E(0, 0, r, r, m[3], m[4], 1) + E(0, 0, r * .93, r * .93, 'none', m[1], r * .035) + E(0, 0, r * .8, r * .8, '#1a1919') + P(Array.from({ length: n }, (_, i) => { const a = i * 2 * PI / n; return D`M0,0L${r * .84 * cos(a)},${r * .84 * sin(a)}`; }).join(''), 'none', m[2], r * .19) + P(Array.from({ length: n }, (_, i) => { const a = i * 2 * PI / n; return D`M${r * .2 * cos(a)},${r * .2 * sin(a)}L${r * .8 * cos(a)},${r * .8 * sin(a)}`; }).join(''), 'none', m[0], r * .04, op(.6)) + E(0, 0, r * .28, r * .28, m[2], m[0], r * .04) + E(0, 0, r * .13, r * .13, M.steel[1], '#333', .8) + R(-r * .035, -r * .19, r * .07, r * .09, 0, '#222');
  // Light that stays put while a wheel turns under it
  const sheen = (c, x, y, r) => c.d ? E(x, y, r, r, c.lin('sheen', [[0, '#fff', .3], [.45, '#fff', 0], [.55, '#000', 0], [1, '#000', .42]], .8, 1)) : '';
  const spin = (c, x, y, s, dur, o) => { o = o || {}; return G(D`translate(${x} ${y})` + (o.kx || o.ky ? ` scale(${o.kx || 1} ${o.ky || 1})` : ''), say(c, s, dur, o.rev)); };
  // Fabricated steel base
  const base = (c, x, y, w, h, m) => { m = m || M.dark; return bx(c, x, y, w, h, h * .5, -h * .4, m) + (c.d ? P(D`M${x},${y + h * .22}h${w}M${x},${y + h * .82}h${w}`, 'none', m[4], 1.4, op(.7)) + P(D`M${x},${y + h * .28}h${w}`, 'none', m[0], .7, op(.5)) + [.06, .5, .94].map(t => bolt(x + w * t, y + h * .52, h * .13)).join('') : ''); };
  // Round perforated coupling guard with a coupling turning behind the slots
  function guard(c, x, cy, w, r, m) {
    let s = hc(c, x, cy, w, r * .34, M.steel, { open: 1 }); m = m || M.brass; const lg = c.d ? 1.8 : 2.15;
    s += P(D`M${x},${cy + r * .4}V${cy + r * lg}H${x + w * .16}V${cy + r * .4}ZM${x + w * .84},${cy + r * .4}V${cy + r * lg}H${x + w}V${cy + r * .4}Z`, c.f(m), c.o(m)[0], c.o(m)[1]);
    s += hc(c, x, cy, w, r, m, { k: .2 });
    if (c.d) { const n = 4, g = w / (n + .6), hh = r * 1.1; let a = '', q = ''; for (let i = 0; i < n; i++) { const X = x + g * (i + .32); a += R(X, cy - hh / 2, g * .66, hh, g * .3, '#141313', m[4], .8); q += R(X + .6, cy - hh / 2 + .6, g * .66 - 1.2, hh - 1.2, g * .28); }
      s += a + `<g clip-path="${c.clip('g' + (++c.n), q)}">` + hc(c, x, cy, w * .96, r * .46, M.gray, { open: 1 }) + roll(c, x, cy, w, r * .46, 6, 5, M.steel[1], r * .1) + '</g>'; }
    else s += P([.22, .44, .66].map(t => D`M${x + w * t},${cy - r * .5}V${cy + r * .5}`).join(''), 'none', m[4], 2, 'stroke-linecap="round"');
    return s;
  }
  // Beacon lit in the color of the machine's condition
  function beacon(c, x, y, lv, k) {
    if (lv == null) return ''; k = k || 1; const col = `var(--lv${lv},${LV[lv]})`;
    return G(D`translate(${x} ${y}) scale(${k})`, E(0, -9, 52, 52, c.rad('glow', [[0, col, lv ? .75 : .25], [.35, col, lv ? .3 : .1], [1, col, 0]])) + R(-3, 0, 6, 9, 0, '#77797c') + R(-9.5, -3.5, 19, 6, 2, c.v(M.dark), '#97989b', .6) + P('M-7.5,-3.5V-12A7.5,7.5 0 0 1 7.5,-12V-3.5Z', col, '#fff', .7, 'stroke-opacity=".5"') + E(0, -9, 4, 5.5, '#fff', '', 0, op(lv ? .5 : .15)) + P('M-5,-5V-12A5,5 0 0 1 -1.5,-16.5', 'none', '#fff', 1.3, 'stroke-linecap="round" opacity=".8"'));
  }

  // ---------- machines ----------
  // T = small pictures on a 96 grid (floor at 82), H = big pictures on 520 x 300 (floor at 258), B = where the beacon sits
  const T = {}, H = {}, B = {}, FL = 258;
  const legs = (c, a, y, w, by, m) => a.map(x => bx(c, x, y, w, by - y, c.d ? 5 : 2, c.d ? -3 : -1, m || M.dark)).join('');

  T.motor = c => motor(c, 6, 47, 68, 27, { shaft: 17, by: 81 });
  H.motor = c => motor(c, 78, 142, 292, 88, { shaft: 74, by: FL });
  B.motor = [296, 46, 1.15];

  T.cc_pump = c => motor(c, 4, 53, 44, 18, { m: M.gray, cw: M.dark, shaft: 0, by: 81, box: 1 }) + volute(c, 46, 53, 23, { top: 20 });
  H.cc_pump = c => motor(c, 42, 158, 208, 64, { m: M.gray, cw: M.dark, shaft: 0, by: FL }) + hc(c, 243, 158, 14, 42, M.dark, { r2: 42 }) + hc(c, 246, 158, 34, 34, M.dark) + bx(c, 252, 142, 20, 32, 3, -3, M.pit) + roll(c, 252, 158, 20, 15, 2, 4, M.steel[1], 4)
    + P(D`M296,${FL}V246L304,214H336L346,246V${FL}Z`, c.f(M.red), '#0d0b0b', .7) + bolt(321, 251, 4) + volute(c, 278, 158, 80, { top: 46 });
  B.cc_pump = [202, 86, 1];

  T.frame_pump = c => base(c, 3, 74, 79, 8) + motor(c, 3, 50, 33, 14.5, { m: M.gray, cw: M.dark, shaft: 5, by: 73, box: 1 }) + guard(c, 38, 50, 14, 11) + P('M56,74L58,58H72L75,74Z', c.f(M.red), M.red[4], 1.2) + volute(c, 53, 50, 19, { top: 22 });
  H.frame_pump = c => base(c, 22, 236, 456, 22) + motor(c, 30, 160, 158, 52, { m: M.gray, cw: M.dark, shaft: 16, by: 232, dur: 5 }) + guard(c, 200, 160, 66, 40)
    + P('M280,232V222L288,186H316L322,222V232Z', c.f(M.red), '#0d0b0b', .7) + hc(c, 266, 160, 9, 24, M.steel) + hc(c, 272, 160, 52, 31, M.red) + P('M282,130V190M291,130V190', 'none', M.red[4], 1.4, op(.5)) + E(305, 164, 7, 7, '#2b1a08', M.steel[2], 2.4) + P('M299,166A6.2,6.2 0 0 0 311.4,166Z', M.brass[2]) + R(296, 122, 8, 9, 2, M.brass[2], M.brass[4], .7)
    + hc(c, 324, 160, 14, 20, M.steel) + roll(c, 324, 160, 14, 20, 3, 5, M.steel[4], 4) + P('M350,232V222L356,200H386L394,222V232Z', c.f(M.red), '#0d0b0b', .7) + volute(c, 336, 160, 66, { top: 66 });
  B.frame_pump = [142, 100, .95];

  T.vert_pump = c => vc(c, 40, 66, 18, 7.5, M.gray, { open: 1 }) + vc(c, 40, 82, 9, 10, M.dark, { r2: 7 }) + bx(c, 18, 62, 44, 6, 4, -3, M.dark) + hc(c, 48, 53, 17, 7, M.red, { open: 1 }) + flH(c, 65, 53, 5, 11, M.red) + vc(c, 40, 41, 21, 13, M.red, { r2: 16 }) + bx(c, 35, 45, 10, 9, 0, 0, M.pit) + vmotor(c, 40, 7, 35, 15);
  H.vert_pump = c => {
    const s = R(40, 206, 440, 16, 0, c.lin('slab', [[0, M.conc[1]], [.2, M.conc[2]], [1, M.conc[4]]], 0, 1)) + P('M40,206H480', 'none', M.conc[0], 1.5) + P('M70,215l5,3M120,212l4,2M170,217l6,-2M320,213l5,3M372,217l5,-2M430,212l5,3', 'none', M.conc[4], 1.6)
      + P('M196,222H324V300H196Z', c.lin('sump', [[0, '#0c0b0b'], [1, '#151313']], 0, 1)) + P('M196,222V300M324,222V300', 'none', M.conc[3], 3) + R(197, 268, 126, 32, 0, c.lin('wat', [[0, '#8d8f92', .75], [.15, '#55575a', .6], [1, '#2c2c2e', .3]], 0, 1)) + P('M197,268q8,-3 16,0t16,0t16,0t16,0t16,0t16,0t16,0t14,0', 'none', '#d6d7d8', 1.2, op(.8));
    return s + vc(c, 260, 220, 42, 15, M.gray, { open: 1 }) + vc(c, 260, 240, 5, 19, M.gray) + vc(c, 260, 258, 16, 17, M.dark, { r2: 25 }) + vc(c, 260, 274, 14, 25, M.dark, { r2: 16 }) + bx(c, 186, 194, 148, 12, 12, -9, M.dark) + [196, 324].map(x => bolt(x, 200, 3.4)).join('')
      + hc(c, 276, 164, 70, 22, M.red, { open: 1 }) + flH(c, 346, 164, 11, 36, M.red) + vc(c, 260, 116, 78, 40, M.red, { r2: 52 }) + P('M236,176V130Q236,124 242,124H270Q276,124 276,130V176Z', '#121111', M.red[4], 2) + `<g clip-path="${c.clip('win', R(237, 125, 38, 50))}">` + vc(c, 256, 100, 80, 6, M.steel, { open: 1 }) + vc(c, 256, 138, 18, 14, M.gray) + vc(c, 256, 160, 24, 11, M.brass) + '</g>' + P('M236,176V130Q236,124 242,124', 'none', M.red[0], 1.2, op(.6)) + plate(290, 134, 20, 13) + vmotor(c, 260, 18, 100, 44);
  };
  B.vert_pump = [205, 185, .85];

  // Direct drive fan, three quarter view: scroll faces right, motor on a pedestal behind it
  function ddfan(c, cx, cy, r, w, o) {
    const k = .62, m = o.m || M.gray, pts = mv(scroll(r * .8, r, r * 1.36, k, c.d ? 70 : 30), cx, cy), d = c.d; let s = ex(c, pts, -w, 0, m);
    if (d) s += P(poly(mv(scroll(r * .75, r * .94, r * 1.3, k), cx, cy)), 'none', m[4], 1, op(.5)) + bolts(cx, cy, r * .7, 12, 2.2, k, 1, .2);
    const q = r * .58; s += E(cx, cy, q * 1.12 * k, q * 1.12, c.f(M.red), M.red[4], 1) + E(cx, cy, q * k, q, '#131212', d ? M.red[4] : M.steel[3], 1.2);
    s += spin(c, cx, cy, wheel(q * .92, d ? 9 : 6, M.steel), 5, { kx: k });
    if (d) s += P([.4, .68, .95].map(t => D`M${cx - q * k * t},${cy}A${q * k * t},${q * t} 0 1 0 ${cx + q * k * t},${cy}A${q * k * t},${q * t} 0 1 0 ${cx - q * k * t},${cy}`).join('') + [0, 1, 2].map(i => { const a = i * PI / 3 + .5; return D`M${cx - q * k * cos(a)},${cy - q * sin(a)}L${cx + q * k * cos(a)},${cy + q * sin(a)}`; }).join(''), 'none', '#0d0b0b', .9, op(.55)) + P([.4, .68, .95].map(t => D`M${cx - q * k * t},${cy - .8}A${q * k * t},${q * t} 0 1 1 ${cx + q * k * t},${cy - .8}`).join(''), 'none', '#fff', .8, op(.5));
    return s;
  }
  T.dd_fan = c => bx(c, 4, 68, 38, 14, 4, -3, M.dark) + motor(c, 3, 49, 36, 15, { m: M.red, shaft: 6, by: 68 }) + P('M44,82L50,66H78L82,82Z', c.f(M.dark), M.dark[4], 1.2) + ddfan(c, 64, 45, 29, 17, {});
  H.dd_fan = c => bx(c, 62, 214, 150, 44, 12, -8, M.dark) + P('M74,258V226H200V258', 'none', M.dark[4], 1.2, op(.6)) + motor(c, 62, 156, 138, 48, { shaft: 34, by: 212, end: 0 }) + P(D`M236,${FL}L252,206H352L372,${FL}Z`, c.f(M.dark), '#0d0b0b', .8) + P(D`M252,206H352`, 'none', M.dark[0], 1, op(.5)) + bolt(256, 250, 3.4) + bolt(350, 250, 3.4) + ddfan(c, 318, 144, 96, 74, {})
    + P('M264,46H338M264,46V17M300,17V46', 'none', M.gray[4], 1, op(.55)) + bx(c, 332, 8, 52, 9, -80, 0, M.gray) + [262, 282, 302, 322, 342, 372].map(x => bolt(x, 12.5, 2)).join('') + P('M271,49.5A62,95 0 0 0 271,238.5', 'none', M.gray[4], 1.2, op(.5)) + P('M273,49.5A62,95 0 0 0 273,238.5', 'none', M.gray[0], .9, op(.5)) + plate(258, 188, 24, 16);
  B.dd_fan = [158, 101, .9];

  // Belt driven fan seen from the drive side
  function capsule(x1, y1, r1, x2, y2, r2) { const a = Math.atan2(y2 - y1, x2 - x1), b = Math.acos((r1 - r2) / Math.hypot(x2 - x1, y2 - y1)); return [...mv(arc(r1, 1, a + b, a - b + 2 * PI, 22), x1, y1), ...mv(arc(r2, 1, a - b, a + b, 14), x2, y2)]; }
  const belt = (x1, y1, r1, x2, y2, r2) => P(poly(capsule(x1, y1, r1, x2, y2, r2)), 'none', '#0b0a0a', 7) + P(poly(capsule(x1, y1, r1, x2, y2, r2)), 'none', '#5a5b5e', 1.2);
  T.belt_fan = c => P('M14,82L22,62H54L62,82Z', c.f(M.dark), M.dark[4], 1.2) + ex(c, mv(scroll(24, 31, 38, 1, 30), 36, 44), 9, -4, M.gray) + ex(c, capsule(36, 44, 18, 74, 65, 11), 3, -1.5, M.red) + P(poly(capsule(36, 44, 13, 74, 65, 6.5)), 'none', '#161515', 3.4) + G('translate(36 44)', E(0, 0, 13, 13, M.steel[2], '#161515', 1.4) + E(0, 0, 9, 9, '#3a3b3d') + P('M0,-10V10M-8.7,-5L8.7,5M-8.7,5L8.7,-5', 'none', M.steel[1], 3) + E(0, 0, 3.4, 3.4, M.steel[0])) + E(74, 65, 6.5, 6.5, M.steel[2], '#161515', 1.4) + E(74, 65, 2.2, 2.2, '#3a3b3d');
  H.belt_fan = c => P(D`M108,${FL}L134,196H272L298,${FL}Z`, c.f(M.dark), '#0d0b0b', .8) + P(D`M134,240H272M121,${FL - 4}L262,204M285,${FL - 4}L146,204`, 'none', M.dark[4], 2, op(.5)) + ex(c, mv(scroll(80, 100, 122, 1), 200, 156), 74, -24, M.gray) + P(poly(mv(scroll(74, 93, 115, 1), 200, 156)), 'none', M.gray[4], 1, op(.5)) + bolts(200, 156, 77, 16, 2.4, 1, 1, .1)
    + bx(c, 336, 236, 110, 12, 34, -14, M.dark) + P(D`M340,248V${FL}H352V248M430,248V${FL}H442V248`, M.dark[3], '#0d0b0b', .7)
    + ex(c, mv(ring(38, 1), 392, 196), 62, -22, M.gray) + P('M362,236L372,220H412L424,236Z', c.f(M.gray), '#0d0b0b', .7) + E(392, 196, 27, 27, 'none', M.gray[4], 1, op(.6)) + bolts(392, 196, 32, 4, 2.6, 1, 1, .8)
    + ex(c, capsule(200, 148, 66, 392, 196, 40), 10, -4, M.red, { sw: 1 }) + P(poly(capsule(200, 148, 59, 392, 196, 33)), '#1a1717', M.red[4], 2) + P(poly(capsule(200, 148, 59, 392, 196, 33)), 'none', M.red[0], .8, op(.5)) + [[200, 86], [150, 184], [304, 118], [298, 224], [424, 178]].map(p => bolt(p[0], p[1], 2.6)).join('')
    + [0].map(() => { const a = capsule(200, 148, 46, 392, 196, 20); return P(poly(a), 'none', '#000', 11) + P(poly(a), 'none', '#3c3d40', 8.5) + P(poly(a), 'none', '#0b0a0a', 1, '') + P(poly(capsule(200, 148, 49, 392, 196, 23)), 'none', '#97989b', .8, op(.7)); }).join('') + spin(c, 200, 148, sheave(44, 6, M.steel), 7) + sheen(c, 200, 148, 44) + spin(c, 392, 196, sheave(18, 4, M.steel), 2.9) + sheen(c, 392, 196, 18);
  B.belt_fan = [428, 137, .95];

  // Gearbox with the cover cut away so the gears show
  function gear(c, x, y, r, n, m, dur, rev) { const h = r * (c.d ? 2.1 : 3) / n; return spin(c, x, y, G(`rotate(${rev ? f1(180 / n) : 0})`, P(poly(gearPts(r, n, h)), m[2], m[4], c.d ? 1.1 : 1)) + E(0, 0, r * .78, r * .78, m[3], m[4], .8) + E(0, 0, r * .74, r * .74, m[2]) + (r > 40 || !c.d && r > 13 ? [0, 1, 2, 3, 4].map(i => E(r * .5 * cos(i * 1.257), r * .5 * sin(i * 1.257), r * .14, r * .14, '#1a1919', m[0], .7)).join('') : '') + E(0, 0, r * .3, r * .3, m[1], m[4], .8) + E(0, 0, r * .18, r * .18, M.steel[1], '#333', .8) + R(-r * .05, -r * .25, r * .1, r * .12, 0, '#222'), dur, rev ? { rev: 1 } : 0) + sheen(c, x, y, r - h); }
  const gbox = (w, h, a, b) => [[a, 0], [w * .55, 0], [w - b, h * .22], [w, h * .34], [w, h * .9], [w + b * .5, h * .9], [w + b * .5, h], [-b * .5, h], [-b * .5, h * .9], [0, h * .9], [0, a * .8]];
  T.gear = c => ex(c, mv(gbox(72, 62, 14, 10), 8, 20), 6, -4, M.red) + P(poly(mv(gbox(58, 41, 12, 8).filter((p, i) => i < 5 || i > 8), 14, 26)), '#1d1a1a', M.red[4], 1.2) + gear(c, 33, 48, 17, 14, M.steel) + gear(c, 59.5, 50, 9.6, 8, M.brass, 1, 1);
  H.gear = c => ex(c, mv(gbox(290, 200, 62, 46), 116, 58), 46, -22, M.red, { sw: 1 }) + bx(c, 210, 40, 46, 10, 22, -10, M.dark) + bolt(222, 45, 2.5) + bolt(246, 45, 2.5)
    + P(poly(mv(gbox(252, 164, 54, 40).filter((p, i) => i < 5 || i > 8), 135, 74)), '#171414', M.red[4], 3) + P(poly(mv(gbox(252, 164, 54, 40).filter((p, i) => i < 5 || i > 8), 135, 74)), 'none', M.red[0], .9, op(.55))
    + [[178, 66], [250, 66], [320, 82], [398, 132], [398, 190], [125, 116], [125, 180], [150, 82], [366, 100]].map(p => bolt(p[0], p[1], 3.4)).join('') + R(136, 206, 250, 13, 0, c.lin('oil', [[0, M.brass[1], .75], [1, M.brass[3], .5]], 0, 1)) + gear(c, 214, 150, 68, 34, M.steel, 12) + gear(c, 318.2, 150, 36, 18, M.brass, 12 * 18 / 34, 1) + P(D`M116,156H134M388,156H406`, 'none', M.red[4], 2.4)
    + [110, 404].map(x => bolt(x, 250, 4)).join('') + plate(146, 226, 40, 20) + E(360, 236, 9, 9, '#2b1a08', M.steel[2], 3) + P('M352.6,238A7.6,7.6 0 0 0 367.4,238Z', M.brass[2]);
  B.gear = [244, 27, 1];

  const hatch = (x, y, w, h, n, col, sw, a) => P(Array.from({ length: n }, (_, i) => D`M${x + w * (i + .5) / n},${y}v${h}`).join(''), 'none', col, sw, a);
  const slats = (x, y, w, h, n, m, d) => { let a = '', b = ''; for (let i = 0; i < n; i++) { const Y = y + h * (i + .5) / n; a += D`M${x},${Y}h${w}`; b += D`M${x},${Y + h / n * .34}h${w}`; } return P(a, 'none', d ? m[4] : m[3], h / n * .42) + P(b, 'none', m[0], h / n * .16, op(.8)); };
  const gauge = (x, y, r, a) => E(x, y, r, r, M.steel[1], M.steel[4], r * .24) + P(D`M${x - r * .5},${y + r * .4}A${r * .62},${r * .62} 0 1 1 ${x + r * .5},${y + r * .4}`, 'none', '#77797c', r * .14) + P(D`M${x},${y}l${r * .55 * cos(a)},${r * .55 * sin(a)}`, 'none', '#BF1E2E', r * .18, 'stroke-linecap="round"') + E(x, y, r * .13, r * .13, '#222');
  const pipe = (d, w, m) => P(d, 'none', m[4], w, RND) + P(d, 'none', m[2], w * .8, RND) + P(d, 'none', m[1], w * .34, RND) + P(d, 'none', m[0], w * .14, RND + ' opacity=".8"');
  const btn = (x, y, r, col) => E(x, y, r * 1.35, r * 1.35, '#2c2c2e') + E(x, y, r, r, col) + E(x - r * .3, y - r * .35, r * .4, r * .3, '#fff', '', 0, op(.7));
  const warn = (x, y, s) => P(D`M${x},${y - s}L${x + s},${y + s * .75}H${x - s}Z`, '#E8B23A', '#2c2c2e', s * .16, 'stroke-linejoin="round"') + P(D`M${x + s * .12},${y - s * .5}L${x - s * .28},${y + s * .16}H${x + s * .02}L${x - s * .1},${y + s * .58}L${x + s * .3},${y - s * .06}H${x + s * .02}Z`, '#1d1d1f');
  // Four blade axial fan, center 0,0
  const prop = (r, n, m) => P(Array.from({ length: n }, (_, i) => { const a = i * 2 * PI / n, p = (q, e) => D`${q * r * cos(a + e)},${q * r * sin(a + e)}`; return `M${p(.15, -.5)}L${p(.94, -.22)}Q${p(1, .08)} ${p(.92, .42)}L${p(.17, .7)}Z`; }).join(''), m[2], m[4], r * .02) + P(Array.from({ length: n }, (_, i) => { const a = i * 2 * PI / n; return D`M${r * .15 * cos(a - .5)},${r * .15 * sin(a - .5)}L${r * .94 * cos(a - .22)},${r * .94 * sin(a - .22)}`; }).join(''), 'none', m[0], r * .035) + E(0, 0, r * .22, r * .22, m[3], m[0], r * .03);
  const wire = (r, n, col, w) => P(Array.from({ length: n }, (_, i) => { const q = r * (i + 1) / n; return D`M${-q},0A${q},${q} 0 1 0 ${q},0A${q},${q} 0 1 0 ${-q},0`; }).join('') + D`M${-r},0H${r}M0,${-r}V${r}`, 'none', col, w);

  // Tank mounted piston compressor
  const cyl2 = (c, x, y, a, s) => G(D`translate(${x} ${y}) rotate(${a}) scale(${s})`, vc(c, 0, -62, 60, 19, M.dark, { open: 1 }) + P([-52, -44, -36, -28, -20].map(t => D`M-23,${t}A23,4.6 0 0 0 23,${t}`).join(''), 'none', M.dark[4], 5) + P([-53, -45, -37, -29, -21].map(t => D`M-23,${t}A23,4.6 0 0 0 23,${t}`).join(''), 'none', M.dark[1], 2.4) + vc(c, 0, -78, 18, 24, M.gray) + vc(c, 0, -92, 13, 9, M.dark));
  T.comp = c => [16, 62].map(x => P(D`M${x},82V70H${x + 12}V82Z`, M.dark[2], M.dark[4], 1.2)).join('') + P('M12,48A9,13.5 0 0 0 12,75Z', M.red[2], M.red[4], 1.3) + hc(c, 10, 61.5, 66, 13.5, M.red, { k: .5 }) + bx(c, 14, 44, 60, 4.5, 4, -2, M.dark) + cyl2(c, 30, 40, -22, .4) + cyl2(c, 32, 40, 22, .4) + E(31, 33, 13, 13, M.gray[2], M.gray[4], 1.3) + E(31, 33, 9, 9, '#1d1a1a') + P('M31,22V44M20,33H42', 'none', M.steel[2], 3.2) + E(31, 33, 3, 3, M.steel[0]) + bx(c, 55, 26, 17, 17, 9, -4, M.gray, { q: 7 }) + E(63.5, 34.5, 4, 4, M.steel[2], '#222', 1.2) + P('M31,20L63.5,30.5M31,46L63.5,38.5', 'none', '#141313', 2.6);
  H.comp = c => { let s = [96, 330].map(x => P(D`M${x},${FL}V224H${x + 40}V${FL}Z`, c.f(M.dark), '#0d0b0b', .8) + bolt(x + 20, 250, 3)).join('');
    s += P('M62,164C28,166 28,240 62,242Z', c.h(M.red), '#0d0b0b', .7) + hc(c, 60, 203, 356, 39, M.red, { open: 1 }) + P('M416,164C452,166 452,240 416,242Z', c.h(M.red), '#0d0b0b', .7) + P('M62,164A10,39 0 0 0 62,242M416,164A10,39 0 0 1 416,242', 'none', M.red[4], 1.6, op(.6)) + P('M64,164A10,39 0 0 0 64,242M418,164A10,39 0 0 1 418,242', 'none', M.red[0], .8, op(.5)) + plate(286, 186, 50, 26) + gauge(372, 190, 13, -2.2) + R(366, 203, 12, 6, 1, M.brass[2]);
    s += bx(c, 92, 150, 282, 13, 24, -12, M.dark) + pipe('M240,40C292,32 270,96 270,140V166', 9, M.brass) + cyl2(c, 170, 98, -31, 1) + cyl2(c, 182, 98, 31, 1) + bx(c, 142, 98, 70, 52, 20, -10, M.gray, { q: 10 });
    s += ex(c, mv(ring(28, 1), 330, 120), 40, -16, M.gray) + P('M304,150L312,138H348L356,150Z', c.f(M.gray), '#0d0b0b', .7) + bolts(330, 120, 22, 4, 2.2, 1, 1, .8);
    [0].forEach(() => { const a = capsule(176, 112, 39, 330, 120, 13); s += P(poly(a), 'none', '#0b0a0a', 9) + P(poly(a), 'none', '#47484b', 6) + P(poly(capsule(176, 112, 41.5, 330, 120, 15.5)), 'none', '#a9abad', .8, op(.7)); });
    s += spin(c, 176, 112, sheave(38, 5, M.gray), 6) + sheen(c, 176, 112, 38) + spin(c, 330, 120, sheave(12.5, 4, M.steel), 1.7);
    return s; };
  B.comp = [398, 156, .95];

  // Ammonia screw compressor package: oil separator below, motor and screw compressor on top of it, panel at the end
  T.nh3 = c => [12, 50].map(x => P(D`M${x},82L${x + 3},68H${x + 13}L${x + 16},82Z`, M.dark[2], M.dark[4], 1.2)).join('') + P('M12,48C1,50 1,74 12,76Z', c.h(M.sheet), M.sheet[4], 1.3) + hc(c, 11, 62, 54, 14, M.sheet, { open: 1 }) + P('M65,48C76,50 76,74 65,76Z', c.h(M.sheet), M.sheet[4], 1.3) + P('M20,48.6V75.4M56,48.6V75.4', 'none', M.sheet[3], 2) + E(37, 62, 6, 6, M.steel[0], M.sheet[4], 2) + P('M31.6,63.5H42.4A5.6,5.6 0 0 1 31.6,63.5Z', M.brass[2])
    + bx(c, 9, 44, 50, 4.5, 4, -2, M.dark) + motor(c, 6, 31.5, 25, 11, { m: M.red, cw: M.gray, shaft: 0, by: 44 }) + hc(c, 31, 31.5, 6, 6.4, M.brass) + hc(c, 37, 31.5, 4, 11.5, M.gray) + hc(c, 41, 31.5, 15, 10, M.gray, { open: 1 }) + P('M46,21.8V41.2M51,21.8V41.2', 'none', M.gray[4], 1.5) + pipe('M62,32V49', 6, M.sheet) + hc(c, 55, 31.5, 4.5, 11.5, M.gray)
    + pipe('M48,21V8H88', 6, M.sheet) + vc(c, 48, 18, 4, 7, M.gray) + hc(c, 64, 8, 3.5, 6.5, M.red, { k: .34 }) + bx(c, 69, 24, 15, 27, 5, -3, M.dark, { q: 1.5 }) + P('M75,51V80M80,51V66', 'none', M.dark[4], 3.4) + R(71.5, 27.5, 10, 7.5, 1, '#9fd08a') + E(74, 41, 1.9, 1.9, '#fff') + E(79.5, 41, 1.9, 1.9, M.red[1]);
  H.nh3 = c => { let s = base(c, 28, 242, 448, 16);
    s += [88, 316].map(x => P(D`M${x},242L${x + 8},206H${x + 46}L${x + 54},242Z`, c.f(M.dark), '#0d0b0b', .8) + bolt(x + 14, 236, 2.6) + bolt(x + 40, 236, 2.6)).join('');
    s += P('M70,150C34,152 34,230 70,232Z', c.h(M.sheet), '#0d0b0b', .7) + hc(c, 68, 191, 322, 41, M.sheet, { open: 1 }) + P('M390,150C426,152 426,230 390,232Z', c.h(M.sheet), '#0d0b0b', .7) + P('M70,150A10,41 0 0 0 70,232M178,150A10,41 0 0 1 178,232M390,150A10,41 0 0 1 390,232', 'none', M.sheet[4], 1.5, op(.6)) + P('M72,150A10,41 0 0 0 72,232M180,150A10,41 0 0 1 180,232M392,150A10,41 0 0 1 392,232', 'none', '#fff', .9, op(.6));
    s += [122, 154].map(x => E(x, 196, 13, 13, M.gray[3], '#0d0b0b', .8) + bolts(x, 196, 10.4, 6, 1.5) + E(x, 196, 7.6, 7.6, '#2b1a08', M.steel[2], 1.6) + P(D`M${x - 7},${x > 130 ? 192 : 197}H${x + 7}A7.4,7.4 0 0 1 ${x - 7},${x > 130 ? 192 : 197}Z`, M.brass[2]) + E(x - 2.4, 192.5, 2.4, 1.6, '#fff', '', 0, op(.55))).join('') + plate(194, 178, 50, 26) + gauge(300, 190, 12, -2) + gauge(328, 190, 12, -1.2) + R(296, 202, 8, 8, 1, M.brass[2]) + R(324, 202, 8, 8, 1, M.brass[2]);
    // motor, guard and compressor on their frame
    s += [92, 336].map(x => bx(c, x, 140, 26, 14, 4, -3, M.dark)).join('') + bx(c, 58, 130, 312, 11, 22, -11, M.dark) + motor(c, 58, 90, 132, 34, { m: M.red, cw: M.gray, shaft: 12, by: 130, end: 0, dur: 3 }) + guard(c, 200, 90, 34, 23);
    s += pipe('M352,78H374Q386,78 386,90V146', 15, M.sheet) + vc(c, 386, 143, 8, 14, M.gray);
    s += P('M248,130L254,112H330L336,130Z', c.f(M.gray), '#0d0b0b', .8) + hc(c, 238, 90, 9, 35, M.gray) + bolts(247, 90, 30, 8, 2, .26, 1, .3) + hc(c, 248, 90, 76, 32, M.gray, { open: 1 }) + [262, 278, 294, 310].map(x => hc(c, x, 90, 4, 34, M.gray, { band: 1 })).join('') + bx(c, 268, 76, 34, 24, 4, -3, M.gray, { q: 4 }) + bolt(273, 81, 1.8) + bolt(297, 81, 1.8) + bolt(273, 95, 1.8) + bolt(297, 95, 1.8) + hc(c, 326, 90, 10, 36, M.gray) + bolts(336, 90, 31, 10, 2.2, .26, 1, .1) + hc(c, 336, 90, 14, 20, M.gray, { r2: 16 });
    // suction line with its stop valve, and the oil line with its filter
    s += vc(c, 286, 50, 8, 19, M.gray) + bolts(286, 50, 15, 6, 1.6, 1, .2, .4) + pipe('M286,54V34Q286,20 300,20H478', 20, M.sheet) + hc(c, 474, 20, 9, 17, M.gray) + hc(c, 330, 20, 6, 17, M.gray) + hc(c, 338, 20, 24, 13, M.gray, { open: 1 }) + hc(c, 362, 20, 6, 17, M.gray) + P('M349,30V44', 'none', M.steel[2], 4) + hwheel(c, 349, 47, 17, .3);
    s += pipe('M206,232V238H262V152M262,152V141', 6, M.brass) + vc(c, 262, 152, 24, 8, M.red) + vc(c, 210, 134, 18, 5, M.brass) + pipe('M210,134V122H222', 4, M.brass);
    s += P('M424,196V242M458,196V242', 'none', '#0d0b0b', 8) + P('M424,196V242M458,196V242', 'none', M.dark[1], 5) + bx(c, 404, 72, 72, 126, 20, -11, M.dark, { q: 5 }) + R(413, 82, 54, 40, 3, '#0c120c', '#97989b', 1.3) + P('M419,112l8,-10l8,5l9,-14l8,9l10,-5', 'none', '#7CB342', 2.2, RND) + P('M419,117h40', 'none', '#77797c', 1) + [0, 1, 2].map(i => btn(422 + i * 18, 136, 4.8, ['#4ca350', '#d6d7d8', '#d6d7d8'][i])).join('') + E(440, 158, 11, 11, '#E8B23A', '#2c2c2e', 1.2) + btn(440, 157, 6.4, '#BF1E2E') + slats(414, 176, 52, 16, 4, M.dark, 1);
    return s; };
  B.nh3 = [450, 65, .85];

  // Belt conveyor
  const carton = (c, x, y, w, h) => bx(c, x, y - h, w, h, c.d ? 26 : 7, c.d ? -15 : -4, M.brass) + (c.d ? R(x + w * .42, y - h, w * .16, h * .42, 0, M.brass[3], '', 0, op(.55)) + P(D`M${x + w * .42},${y - h}h${w * .16}l26,-15h${-w * .16}Z`, M.brass[3], '', 0, op(.45)) + R(x + w * .1, y - h * .34, w * .24, h * .2, 1, '#f1f1ef', '', 0, op(.8)) : P(D`M${x + w * .5},${y - h}v${h * .45}`, 'none', M.brass[3], 2.4));
  T.conveyor = c => P('M16,60V82M16,82H26M70,60V82M70,82H60M16,72H70', 'none', M.dark[4], 5, RND) + P('M16,60V82M16,82H26M70,60V82M70,82H60M16,72H70', 'none', M.dark[1], 2.4, RND) + ex(c, [...mv(arc(8, 1, PI / 2, PI * 1.5, 10), 13, 52), ...mv(arc(8, 1, -PI / 2, PI / 2, 10), 79, 52)], 9, -6, M.dark) + R(16, 48, 60, 8, 2, M.red[2], M.red[4], 1.2) + E(13, 52, 4.4, 4.4, M.steel[1], '#1d1d1f', 1.2) + E(79, 52, 4.4, 4.4, M.steel[1], '#1d1d1f', 1.2) + carton(c, 20, 41, 19, 18) + carton(c, 49, 41, 17, 13);
  H.conveyor = c => { const y = 132, X0 = 56, X1 = 420, leg = x => bx(c, x + 58, 126, 11, 100, 3, -2, M.dark) + bx(c, x, 160, 12, 92, 4, -2, M.dark) + bx(c, x - 9, 251, 30, 7, 4, -2, M.dark);
    let s = [96, 366].map(leg).join('') + P('M108,232L166,198M376,232L434,198', 'none', M.dark[1], 4) + bx(c, 106, 214, 262, 8, 3, -2, M.dark);
    s += motor(c, 214, 197, 84, 24, { m: M.gray, cw: M.dark, shaft: 0, nofeet: 1, eye: 0, by: 232 }) + bx(c, 300, 168, 42, 50, 14, -8, M.red, { q: 6 }) + E(321, 194, 11, 11, M.red[3], M.red[1], 1.4) + bolts(321, 194, 15.5, 6, 2) ;
    s += ex(c, [...mv(arc(20, 1, PI / 2, PI * 1.5, 16), X0, y + 18), ...mv(arc(20, 1, -PI / 2, PI / 2, 16), X1, y + 18)], 66, -38, M.dark, { f: '#232325' });
    s += P(D`M${X0},${y - 2}H${X1}L${X1 + 66},${y - 40}H${X0 + 66}Z`, c.lin('belt', [[0, '#5a5b5e'], [.5, '#434447'], [1, '#2c2c2e']], 1, 0)) + P(D`M${X0},${y - 2}H${X1}`, 'none', '#97989b', 1, op(.7));
    const cp = c.clip('blt', P(D`M${X0 + 6},${y - 3}H${X1 - 2}L${X1 + 62},${y - 39}H${X0 + 68}Z`));
    const mask = c.mk('fade', i => `<linearGradient id="${i}g"><stop offset=".05" stop-color="#000"/><stop offset=".16" stop-color="#fff"/><stop offset=".86" stop-color="#fff"/><stop offset=".97" stop-color="#000"/></linearGradient><mask id="${i}" maskUnits="userSpaceOnUse" x="40" y="0" width="470" height="150"><rect x="40" width="470" height="150" fill="url(#${i}g)"/></mask>`);
    const mvg = q => c.spin ? `<g class="aa-b" style="--r:130px;animation-duration:9s">${q}</g>` : q;
    let cl = '', ct = ''; for (let i = -3; i < 9; i++) cl += D`M${X0 + 20 + i * 43.33},${y - 2}l66,-38`; [2, 1, 0, -1].forEach(i => { ct += carton(c, 84 + i * 130, y - 9, 58, 50); });
    s += `<g clip-path="${cp}">${mvg(P(cl, 'none', '#1d1d1f', 2.4) + G('translate(1.4 0)', P(cl, 'none', '#77797c', .9)))}</g>`;
    s += bx(c, X0 + 20, y + 6, X1 - X0 - 40, 22, 2, -1, M.red) + P(D`M${X0 + 24},${y + 11}H${X1 - 24}`, 'none', M.red[0], 1, op(.6)) + Array.from({ length: 7 }, (_, i) => bolt(X0 + 44 + i * 46, y + 17, 2.6)).join('');
    s += `<g mask="${mask}">${mvg(ct)}</g>`;
    [X0, X1].forEach(x => { s += spin(c, x, y + 18, E(0, 0, 15, 15, M.steel[2], '#111', 1) + P('M0,-13V13M-11.3,-6.5L11.3,6.5M-11.3,6.5L11.3,-6.5', 'none', M.steel[4], 3.4) + E(0, 0, 5.5, 5.5, M.steel[0], '#333', .8) + R(-1, -5, 2, 2.6, 0, '#222'), 4); });
    return R(471, 90, 6, 14, 0, '#77797c') + s + plate(200, y + 10, 30, 14); };
  B.conveyor = [474, 84, .9];

  // Water cooled chiller: two barrels, compressor on top, control box
  const barrel = (c, x, cy, w, r, m, wh) => hc(c, x, cy, w * .05, r * 1.1, wh, { open: 1 }) + hc(c, x + w * .05, cy, w * .86, r, m, { open: 1 }) + hc(c, x + w * .9, cy, w * .025, r * 1.12, wh) + (c.d ? bolts(x + w * .925, cy, r * 1.05, 14, 2.2, .26, 1, .1) : '') + hc(c, x + w * .925, cy, w * .075, r * .98, wh, { r2: r * .82 });
  T.chiller = c => [12, 62].map(x => R(x, 66, 9, 16, 0, M.dark[2], M.dark[4], 1.2)).join('') + barrel(c, 5, 64, 70, 13, M.gray, M.red) + flH(c, 76, 64, 5, 8, M.red) + barrel(c, 5, 39, 70, 11.5, M.steel, M.red) + flH(c, 76, 39, 5, 7, M.red) + bx(c, 28, 17, 26, 10, 0, 0, M.gray, { q: 2 }) + hc(c, 20, 18, 24, 9, M.gray, { k: .3 }) + hc(c, 44, 18, 9, 11, M.red, { k: .34 }) + bx(c, 24, 40, 19, 25, 3, -2, M.dark, { q: 1.5 }) + R(27, 44, 13, 8, 1, '#9fd08a') + E(30, 58, 1.8, 1.8, '#fff') + E(36, 58, 1.8, 1.8, M.red[1]);
  H.chiller = c => { let s = [88, 352].map(x => P(D`M${x},${FL}V90H${x + 26}V${FL}Z`, c.f(M.dark), '#0d0b0b', .7) + bolt(x + 13, 250, 3)).join('');
    s += pipe('M336,96V52H300', 24, M.gray) + barrel(c, 44, 206, 372, 41, M.gray, M.red) + flH(c, 416, 192, 14, 19, M.red) + barrel(c, 60, 118, 340, 35, M.steel, M.red) + flH(c, 400, 108, 14, 17, M.red) + P('M110,84V152M330,84V152', 'none', M.steel[4], 1.2, op(.4));
    s += P('M176,84L184,66H262L270,84Z', c.f(M.dark), '#0d0b0b', .7) + motor(c, 134, 48, 116, 30, { m: M.gray, cw: M.dark, shaft: 0, nofeet: 1, eye: 0, box: 0 }) + hc(c, 252, 48, 10, 32, M.red, { r2: 38, open: 1 }) + hc(c, 262, 48, 22, 38, M.red, { k: .3 }) + bolts(284, 48, 31, 10, 2.2, .3, 1, .2) + hc(c, 284, 48, 20, 17, M.gray) + hc(c, 302, 48, 8, 14, M.gray, { open: 1 });
    s += bx(c, 172, 118, 92, 112, 14, -9, M.dark, { q: 5 }) + R(182, 129, 72, 44, 3, '#0f1410', '#97989b', 1.2) + P('M188,160l10,-9l9,5l11,-16l10,10l9,-6l11,4', 'none', '#7CB342', 2, RND) + P('M188,166h58', 'none', '#77797c', 1) + [0, 1, 2].map(i => btn(192 + i * 18, 190, 4.6, ['#d6d7d8', '#d6d7d8', '#BF1E2E'][i])).join('') + slats(182, 204, 72, 18, 4, M.dark, 1);
    return s + plate(292, 196, 40, 22); };
  B.chiller = [74, 74, .85];

  // Variable speed drive on a back panel with its disconnect
  const wave = (x, y, w, h, col, sw) => P(D`M${x},${y}q${w / 8},${-h} ${w / 4},0t${w / 4},0t${w / 4},0t${w / 4},0`, 'none', col, sw, RND);
  T.vfd = c => P('M38,76V90M54,76V90', 'none', M.dark[4], 8) + P('M38,76V90M54,76V90', 'none', M.gray[1], 5) + bx(c, 20, 13, 50, 65, 9, -6, M.gray, { q: 3 }) + R(20.7, 20, 48.6, 5, 0, M.red[2]) + P('M28,15.5h34', 'none', M.gray[4], 2) + R(27, 29, 36, 21, 2.5, '#141a14', M.gray[4], 1.4) + wave(31, 39.5, 28, 13, '#9fd08a', 2.6) + [32, 45, 58].map((x, i) => E(x, 57, 3.6, 3.6, i === 2 ? M.red[2] : M.steel[1], '#2c2c2e', 1)).join('') + P('M28,66h34M28,71h34', 'none', M.gray[4], 2.2, 'stroke-linecap="round"');
  H.vfd = c => { let s = bx(c, 74, 30, 330, 190, 14, -9, M.sheet, { q: 4 }) + [[84, 40], [394, 40], [84, 210], [394, 210]].map(p => bolt(p[0], p[1], 3)).join('');
    s += [[128, 178], [236, 232], [268, 232], [300, 232]].map(p => vc(c, p[0], p[1], 300 - p[1], 7, M.gray, { open: 1 })).join('');
    s += hc(c, 156, 84, 44, 6, M.gray, { open: 1 }) + bx(c, 96, 62, 66, 112, 16, -9, M.gray, { q: 5 }) + warn(129, 146, 15) + E(129, 100, 21, 21, '#232325', M.gray[0], 1.2) + G('rotate(-38 129 100)', R(123, 78, 12, 44, 5, M.red[2], M.red[4], 1) + R(125, 80, 3, 40, 1.5, M.red[0], '', 0, op(.7)));
    s += bx(c, 192, 24, 150, 210, 40, -14, M.gray, { q: 6 }) + side(342, 24, 40, -14, 40, hatch(5, 14, 32, 182, 8, M.gray[4], 2.2)) + R(193, 48, 148, 12, 0, M.red[2]) + P('M193,48.6H341', 'none', M.red[0], 1.2, op(.7)) + slats(206, 30, 122, 13, 3, M.gray, 1);
    s += R(212, 70, 110, 78, 7, c.f(M.dark), M.gray[4], 1.2) + R(222, 79, 90, 40, 3, '#0c120c', '#97989b', 1.2) + wave(230, 98, 74, 24, '#8fcf6a', 2.6) + P('M230,112h20M256,112h12M274,112h28', 'none', '#6f8f62', 2.4) + [0, 1, 2, 3].map(i => btn(230 + i * 25, 134, 5.4, ['#d6d7d8', '#d6d7d8', '#7CB342', '#BF1E2E'][i])).join('');
    s += R(212, 158, 66, 66, 5, '#161515', M.gray[4], 1.4) + spin(c, 245, 191, prop(28, 5, M.dark), 4) + G('translate(245 191)', wire(29, 4, '#a9abad', 1.3)) + slats(288, 160, 40, 62, 9, M.gray, 1); return s; };
  B.vfd = [104, 19, .9];

  // Motor control line-up
  T.panel = c => bx(c, 14, 10, 56, 69, 9, -5, M.sheet) + R(16, 79, 52, 4, 0, M.dark[3]) + R(20, 16, 44, 57, 2, 'none', M.sheet[4], 1.6) + warn(33, 31, 8.5) + E(52, 27, 3.8, 3.8, '#58a55c', '#2c2c2e', 1.2) + E(52, 38, 3.8, 3.8, M.red[1], '#2c2c2e', 1.2) + R(25, 48, 33, 18, 2, M.sheet[3], M.sheet[4], 1.2) + G('rotate(-35 41 57)', R(37.5, 47, 7, 20, 3, M.red[2], M.red[4], 1.2)) + P('M20,23h-3M20,64h-3', 'none', M.sheet[4], 2.4);
  H.panel = c => { let s = bx(c, 64, 246, 372, 12, 34, -16, M.dark) + bx(c, 64, 34, 372, 212, 34, -16, M.sheet);
    const door = (x, y, w, h, k) => R(x + 1.5, y + 2, w, h, 2.5, '#000', '', 0, op(.3)) + R(x, y, w, h, 2.5, c.f(M.sheet), M.sheet[4], .8) + P(D`M${x + 1.5},${y + h - 2}V${y + 1.5}H${x + w - 2}`, 'none', '#fff', 1.2, op(.8)) + (k ? R(x + w * .1, y + h * .18, 26, h * .64, 3, M.sheet[3], M.sheet[4], .8) + G(D`rotate(${k === 2 ? 38 : -38} ${x + w * .1 + 13} ${y + h * .5})`, R(x + w * .1 + 8.5, y + h * .5 - 16, 9, 32, 4, c.v(M.red), M.red[4], .8)) + btn(x + w * .55, y + h * .36, 5, k === 2 ? '#5d5f61' : '#4ca350') + btn(x + w * .76, y + h * .36, 5, k === 2 ? '#d6323f' : '#5a1c22') + plate(x + w * .48, y + h * .6, w * .36, h * .2) : '');
    s += door(72, 42, 112, 58, 1) + door(72, 105, 112, 58, 1) + door(72, 168, 112, 70, 2);
    s += door(194, 42, 112, 196, 0) + R(208, 56, 84, 50, 4, '#0c120c', '#77797c', 1.6) + P('M216,96V84M226,96V74M236,96V79M246,96V68M256,96V77M266,96V72M276,96V82', 'none', '#7CB342', 6) + P('M214,68H286', 'none', '#E8A100', 1.2, 'stroke-dasharray="4 3"') + [0, 1, 2].map(i => gauge(222 + i * 28, 126, 11, [-2.1, -1.7, -1][i])).join('') + warn(250, 164, 16) + slats(210, 192, 80, 36, 7, M.sheet) + R(298, 120, 5, 30, 2, M.dark[2], '#fff', .6);
    s += door(316, 42, 112, 70, 1) + door(316, 117, 112, 58, 1) + door(316, 180, 112, 58, 1) + P('M189,34V246M311,34V246', 'none', M.sheet[4], 1.6);
    return s + side(436, 34, 34, -16, 34, slats(6, 20, 22, 40, 7, M.sheet, 1) + slats(6, 160, 22, 40, 7, M.sheet, 1)); };
  B.panel = [108, 23, .8];

  // Standby generator set: alternator, engine, radiator with fan
  T.gen = c => base(c, 4, 73, 84, 9) + hc(c, 6, 55, 24, 14, M.gray, { open: 1 }) + P('M12,46V64M18,46V64', 'none', M.gray[4], 1.6) + bx(c, 9, 25, 18, 14, 4, -3, M.dark) + R(12, 28, 12, 6, 1, '#9fd08a') + P('M44,32V14H56', 'none', M.dark[4], 7, RND) + P('M44,32V14H56', 'none', M.gray[1], 4, RND) + bx(c, 30, 42, 36, 30, 6, -4, M.red) + bx(c, 34, 34, 28, 8, 5, -3, M.dark) + P('M36,52H60M36,59H60M36,66H60', 'none', M.red[4], 1.8) + bx(c, 66, 30, 8, 44, 15, -7, M.dark) + side(74, 30, 15, -7, 34, E(17, 23, 14, 17, '#131212', M.steel[2], 2) + P('M17,9V37M4,23H30M8,12L26,34M26,12L8,34', 'none', M.steel[1], 2.6));
  H.gen = c => { let s = base(c, 26, 238, 420, 20) + P('M250,96V52Q250,42 260,42H300', 'none', M.dark[4], 17) + pipe('M250,100V52Q250,42 260,42H300', 14, M.gray) + hc(c, 296, 42, 78, 16, M.gray, { k: .3 }) + pipe('M374,42H402Q412,42 412,32V8', 11, M.gray);
    s += R(60, 222, 26, 16, 1, M.dark[2], '#0d0b0b', .7) + R(140, 222, 26, 16, 1, M.dark[2], '#0d0b0b', .7) + hc(c, 42, 176, 14, 40, M.gray, { r2: 50, open: 1 }) + hc(c, 56, 176, 120, 50, M.gray, { open: 1 }) + P([66, 74, 82].map(x => D`M${x - 9},${150}Q${x - 14},176 ${x - 9},202`).join(''), 'none', '#1d1d1f', 4, 'stroke-linecap="round"') + hc(c, 172, 176, 12, 55, M.gray) + bolts(184, 176, 50, 10, 2.4, .26, 1, .2) + plate(104, 160, 44, 26);
    s += bx(c, 70, 78, 84, 48, 18, -10, M.dark, { q: 4 }) + R(78, 86, 40, 26, 2, '#0c120c', '#97989b', 1) + P('M82,104h8M94,104v-10M102,104v-14M110,104v-7', 'none', '#7CB342', 4) + btn(130, 93, 4.2, '#4ca350') + btn(144, 93, 4.2, '#d6d7d8') + btn(137, 108, 5.4, '#BF1E2E');
    s += bx(c, 196, 210, 156, 26, 26, -12, M.dark, { q: 6 }) + bx(c, 190, 124, 168, 90, 34, -16, M.red, { q: 3 });
    [0, 1, 2].forEach(i => { const x = 196 + i * 54; s += bx(c, x, 102, 48, 22, 28, -14, M.dark, { q: 4 }) + bolt(x + 12, 112, 2.6) + bolt(x + 36, 112, 2.6) + P(D`M${x + 24},124C${x + 24},142 ${x + 2},138 ${x + 2},158`, 'none', M.brass[4], 4) + P(D`M${x + 24},124C${x + 24},142 ${x + 2},138 ${x + 2},158`, 'none', M.brass[1], 2.2); });
    s += [0, 1, 2].map(i => { const x = 198 + i * 54; return R(x, 162, 44, 42, 4, c.f(M.red), M.red[4], 1) + P(`M${x + 1.5},202V163.5H${x + 42}`, 'none', M.red[0], 1, op(.6)) + [[6, 6], [38, 6], [6, 36], [38, 36]].map(p => bolt(x + p[0], 162 + p[1], 1.9)).join(''); }).join('') + vc(c, 219, 196, 30, 10, M.steel) + vc(c, 245, 196, 30, 10, M.dark) + pipe('M352,140H392', 14, M.dark);
    s += bx(c, 384, 78, 26, 160, 78, -30, M.dark) + vc(c, 430, 52, 11, 8, M.brass) + side(410, 78, 78, -30, 100, R(4, 5, 92, 150, 3, '#151414', M.dark[1], 1.4) + hatch(8, 9, 84, 142, 22, '#3f3f41', 1.2) + E(50, 80, 46, 56, '#0e0d0d', M.red[2], 4) + G('translate(50 80) scale(.8 1)', say(c, prop(52, 6, M.steel), 4)) + G('translate(50 80) scale(.82 1)', wire(54, 5, '#c9cbcd', 1.1)));
    return s; };
  B.gen = [152, 63, .85];

  // Cooling tower
  T.tower = c => bx(c, 9, 74, 63, 8, 12, -6, M.dark) + bx(c, 13, 38, 55, 36, 12, -7, M.sheet) + slats(17, 41, 47, 30, 5, M.sheet, 1) + vc(c, 47, 17, 17, 23, M.gray, { r2: 26, k: .28 }) + E(47, 17, 20, 5.4, '#161515') + P('M29,17H65M37,13L57,21M57,13L37,21', 'none', M.steel[1], 2.6) + E(47, 17, 4, 2, M.red[2]) + pipe('M8,74V34H16', 5, M.red);
  H.tower = c => { let s = bx(c, 92, 230, 268, 28, 86, -38, M.dark) + P('M100,238H352', 'none', M.dark[0], 1, op(.4)) + bx(c, 104, 108, 244, 122, 80, -36, M.sheet);
    s += R(116, 118, 220, 104, 3, '#2a2a2c', M.sheet[4], 1.2) + slats(118, 120, 216, 100, 9, M.sheet, 1) + P('M189,118V222M262,118V222', 'none', M.sheet[2], 5) + P('M191.5,118V222M264.5,118V222', 'none', M.sheet[4], 1);
    s += side(348, 108, 80, -36, 80, R(12, 12, 40, 76, 2, M.sheet[3], M.sheet[4], 1.4) + E(44, 52, 3, 4, '#2c2c2e') + P('M62,-2V122M74,-2V122M62,12H74M62,28H74M62,44H74M62,60H74M62,76H74M62,92H74M62,108H74', 'none', M.dark[3], 2.4));
    s += vc(c, 268, 44, 44, 92, M.gray, { r2: 104, k: .24 }) + P('M172,72A98,23 0 0 0 364,72', 'none', M.gray[4], 1.6, op(.6)) + E(268, 44, 84, 19, c.lin('well', [[0, '#0c0b0b'], [1, '#2c2b2b']], 0, 1), M.gray[4], 1) + spin(c, 268, 46, prop(78, 6, M.steel), 5, { ky: .22 }) + vc(c, 268, 34, 11, 14, M.red, { k: .3 }) + P('M184,44H254M282,44H352', 'none', M.dark[1], 2.4) + P('M184,42.8H254M282,42.8H352', 'none', '#fff', .8, op(.5));
    s += vc(c, 62, 249, 9, 21, M.red) + pipe('M62,248V102Q62,90 74,90H156', 20, M.red) + vc(c, 158, 78, 14, 17, M.red, { k: .3 }) + R(43, 158, 38, 6, 2, c.v(M.red), M.red[4], .8) + R(43, 166, 38, 6, 2, c.v(M.red), M.red[4], .8);
    return s + plate(300, 236, 34, 16); };
  B.tower = [410, 74, .85];

  // Rooftop air unit
  T.hvac = c => bx(c, 8, 76, 66, 6, 14, -7, M.dark) + bx(c, 6, 41, 70, 35, 14, -9, M.sheet) + lid(6, 41, 14, -9, 24, E(23, 12, 13, 9, '#1a1919', M.sheet[4], 1.6) + P('M12,12H34M17,6L29,18M29,6L17,18', 'none', M.steel[1], 2.4) + E(56, 12, 13, 9, '#1a1919', M.sheet[4], 1.6) + P('M45,12H67M50,6L62,18M62,6L50,18', 'none', M.steel[1], 2.4)) + R(11, 47, 28, 24, 1.5, '#4b4d50', M.sheet[4], 1.2) + hatch(12, 48, 26, 22, 7, M.sheet[1], 1.4) + R(44, 47, 13, 24, 1, 'none', M.sheet[4], 1.4) + R(60, 47, 12, 24, 1, 'none', M.sheet[4], 1.4) + R(6.7, 42, 68.6, 3.2, 0, M.red[2]);
  H.hvac = c => { const x = 50, y = 116, w = 350, h = 122, dx = 92, dy = -50; let s = bx(c, x + 14, y + h, w - 24, 20, dx, dy, M.dark) + bx(c, x, y, w, h, dx, dy, M.sheet);
    const f = u => E(u, 44, 60, 38, c.f(M.gray), M.gray[4], 1.2) + E(u, 44, 53, 33, '#121111') + G(`translate(${u} 44) scale(1 .62)`, say(c, prop(50, 5, M.steel), 4)) + G(`translate(${u} 44) scale(1 .62)`, wire(53, 5, '#d6d7d8', 1.2));
    s += lid(x, y, dx, dy, 88, f(84) + f(222)) + R(x + .8, y + 1, w - 1.6, 9, 0, M.red[2]) + P(D`M${x + 1},${y + 1.6}H${x + w - 1}`, 'none', M.red[0], 1, op(.6));
    s += R(62, 136, 150, 92, 3, '#39393b', M.sheet[4], 1.4) + hatch(64, 138, 146, 88, 36, '#a9abad', 1.1) + P('M64,160H210M64,182H210M64,204H210', 'none', '#1d1d1f', 1.6) + P('M137,136V228', 'none', M.sheet[2], 5);
    const pan = (a, b) => R(a, 136, b, 92, 3, c.f(M.sheet), M.sheet[4], 1) + P(D`M${a + 1.5},${226}V137.5H${a + b - 2}`, 'none', '#fff', 1.1) + R(a + b - 14, 172, 6, 22, 3, M.dark[2], '#fff', .5);
    s += pan(222, 80) + pan(310, 80) + plate(232, 148, 34, 20) + warn(350, 158, 9) + side(x + w, y, dx, dy, 90, R(12, 24, 62, 56, 2, '#2a2a2c', M.sheet[4], 1.2) + slats(14, 26, 58, 52, 7, M.sheet, 1));
    return s; };
  B.hvac = [424, 80, .95];

  // Process tank with agitator, cut open so the mixer shows
  T.tank = c => [16, 52].map(x => R(x, 62, 6, 20, 0, M.dark[2], M.dark[4], 1.2)).join('') + P('M16,60L34,76H42L60,60Z', M.steel[3], M.steel[4], 1.3) + vc(c, 38, 32, 30, 25, M.steel, { open: 1 }) + P('M13,33C14,23 62,23 63,33A25,5 0 0 1 13,33Z', c.v(M.steel), M.steel[4], 1.3) + vmotor(c, 38, 4, 22, 9) + pipe('M38,78V84H58', 5, M.steel) + E(28, 47, 7, 8, M.steel[1], M.steel[4], 1.6) + E(28, 47, 1.6, 1.6, M.steel[4]) + R(51, 38, 4, 20, 2, '#2c2c2e') + R(52, 47, 2, 10, 1, M.red[1]);
  H.tank = c => { const x = 250, r = 92; let s = [-74, 62].map(o => bx(c, x + o, 190, 13, 66, 4, -2, M.dark) + bx(c, x + o - 5, 253, 24, 6, 4, -2, M.dark)).join('');
    s += pipe('M257,242V252H400', 15, M.steel) + P('M160,202L236,240H264L340,202Z', c.v(M.steel), '#0d0b0b', .8) + vc(c, x, 238, 8, 17, M.steel) + vc(c, x, 92, 112, r, M.steel, { open: 1, k: .16 }) + P(D`M${x - r},94C${x - r},58 ${x + r},58 ${x + r},94A${r},${r * .16} 0 0 1 ${x - r},94Z`, c.v(M.steel), '#0d0b0b', .8) + P(D`M${x - r},94A${r},${r * .16} 0 0 0 ${x + r},94M${x - r},200A${r},${r * .16} 0 0 0 ${x + r},200`, 'none', M.steel[4], 1.6, op(.55));
    const w = 'M176,122Q176,112 186,114Q236,122 262,121Q272,121 272,131V192Q272,202 262,202Q226,204 186,195Q176,193 176,185Z';
    s += P(w, '#191717', M.red[2], 5) + `<g clip-path="${c.clip('cut', P(w))}">` + R(170, 142, 110, 70, 0, c.lin('liq', [[0, M.brass[1]], [.12, M.brass[2]], [1, M.brass[4]]], 0, 1)) + E(224, 142, 60, 6, M.brass[0], '', 0, op(.75)) + vc(c, 224, 96, 78, 4.5, M.steel, { open: 1 }) + G('translate(224 174) scale(1 .3)', say(c, [0, 1, 2, 3].map(i => G(`rotate(${i * 90})`, P('M4,-9L38,-13V13L4,9Z', i % 2 ? M.steel[2] : M.steel[1], M.steel[4], 1.4))).join('') + E(0, 0, 10, 10, M.steel[3]), 4)) + P('M190,160q10,-4 20,0M234,188q10,-4 22,0', 'none', M.brass[0], 1.6, op(.6)) + '</g>' + P(w, 'none', M.red[0], 1, op(.6));
    s += R(300, 116, 9, 78, 4.5, '#1d1d1f', M.steel[4], 1.6) + R(302.5, 140, 4, 51, 2, M.brass[1]) + E(300, 82, 17, 6, M.steel[2], M.steel[4], 1.4) + E(300, 79, 17, 6, M.steel[1], M.steel[4], 1.2) + P('M292,79H308', 'none', M.red[2], 3.4, 'stroke-linecap="round"');
    s += pipe('M392,252V120Q392,108 380,108H336', 13, M.steel) + flH(c, 396, 252, 9, 15, M.red) + P('M356,238L378,266V238L356,266Z', c.f(M.red), '#0d0b0b', .8) + P('M367,252V232', 'none', M.steel[2], 4) + E(367, 231, 14, 4.4, 'none', M.red[1], 3.4);
    s += P('M388,150H396M388,190H396', 'none', M.dark[1], 3) + P('M226,72L232,60H268L274,72Z', c.v(M.gray), '#0d0b0b', .8) + vmotor(c, x, 4, 58, 25);
    return s + plate(204, 78, 28, 12); };
  B.tank = [182, 66, .85];

  // Fire tube boiler
  T.boiler = c => bx(c, 14, 72, 12, 10, 3, -2, M.dark) + bx(c, 50, 72, 12, 10, 3, -2, M.dark) + vc(c, 23, 8, 34, 7, M.gray) + hc(c, 8, 52, 60, 22, M.sheet, { open: 1 }) + P('M20,30.5A5.7,22 0 0 0 20,73.5M54,30.5A5.7,22 0 0 0 54,73.5', 'none', M.sheet[4], 1.6) + hc(c, 66, 52, 5, 23, M.red, { k: .34 }) + hc(c, 71, 54, 10, 10, M.gray, { k: .34 }) + E(37, 49, 7, 7, M.steel[0], M.steel[4], 2) + P('M37,49L41,45', 'none', '#BF1E2E', 2.2, RND) + vc(c, 44, 22, 9, 4, M.red);
  H.boiler = c => { let s = [104, 292].map(x => P(D`M${x},${FL}V238L${x - 4},206H${x + 58}L${x + 50},238V${FL}Z`, c.f(M.dark), '#0d0b0b', .8) + bolt(x + 25, 248, 3.4)).join('') + vc(c, 134, 6, 70, 22, M.gray) + vc(c, 134, 62, 10, 29, M.gray, { open: 1 });
    s += pipe('M262,70V36H350', 15, M.steel) + flH(c, 352, 36, 6, 13, M.steel) + vc(c, 262, 56, 14, 17, M.red) + vc(c, 208, 46, 22, 7, M.brass) + pipe('M208,48H190V30', 7, M.brass);
    s += hc(c, 62, 148, 316, 82, M.sheet, { open: 1 }) + [112, 198, 284].map(x => hc(c, x, 148, 7, 83.5, M.steel, { band: 1 })).join('') + hc(c, 366, 148, 16, 87, M.red) + bolts(382, 148, 78, 16, 3, .26, 1, .1) + hc(c, 382, 148, 9, 62, M.red, { r2: 56 });
    s += hc(c, 388, 156, 40, 30, M.gray) + G('translate(428 156) scale(.26 1)', E(0, 0, 25, 25, '#121111') + say(c, prop(24, 7, M.steel), 3) + wire(25, 3, '#a9abad', 1.6)) + bx(c, 396, 104, 30, 24, 10, -6, M.dark, { q: 3 }) + btn(411, 115, 4, '#7CB342') + E(389, 112, 4, 8, '#ffb347', M.steel[2], 2);
    s += bx(c, 212, 120, 66, 84, 12, -7, M.dark, { q: 4 }) + gauge(231, 141, 13, -1.9) + gauge(260, 141, 10, -2.5) + R(220, 162, 50, 18, 2, '#0c120c', '#97989b', 1) + P('M224,175h10M238,175h16', 'none', '#7CB342', 3) + btn(228, 192, 4, '#d6d7d8') + btn(244, 192, 4, '#d6d7d8') + btn(260, 192, 4, '#BF1E2E') + R(158, 104, 8, 66, 4, '#1d1d1f', M.brass[2], 2) + R(160, 136, 4, 32, 2, '#a9d4ee') + P('M162,96V104M162,170V180', 'none', M.brass[2], 4);
    return s + plate(82, 116, 30, 22); };
  B.boiler = [318, 58, 1];

  // Bag house dust collector
  T.dust = c => [16, 56].map(x => R(x, 46, 5, 36, 0, M.dark[1], M.dark[4], 1.2)).join('') + pipe('M4,34H18', 9, M.gray) + bx(c, 14, 22, 50, 28, 10, -6, M.sheet) + R(14.7, 22.7, 48.6, 4, 0, M.red[2]) + hatch(18, 30, 42, 16, 5, M.sheet[3], 3) + P('M14,50H64L46,70H33Z', c.f(M.sheet), M.sheet[4], 1.3) + vc(c, 39.5, 70, 13, 9, M.red) + bx(c, 28, 8, 18, 10, 8, -4, M.red, { q: 2 });
  H.dust = c => { let s = [150, 316].map(x => bx(c, x + 58, 110, 10, 128, 3, -2, M.dark) + bx(c, x, 130, 12, 122, 3, -2, M.dark) + bx(c, x - 7, 251, 26, 7, 3, -2, M.dark)).join('') + P('M160,236L206,196M318,236L272,196', 'none', M.dark[1], 4);
    s += hc(c, 6, 108, 150, 19, M.gray, { open: 1 }) + [40, 92].map(x => hc(c, x, 108, 5, 23, M.gray, { open: 1 }) + hc(c, x + 5, 108, 5, 23, M.gray, { open: 1 })).join('') + bx(c, 148, 58, 182, 102, 60, -30, M.sheet) + R(148.8, 58.8, 180.4, 10, 0, M.red[2]) + P('M149,59.4H329', 'none', M.red[0], 1, op(.6));
    const door = x => R(x, 78, 50, 72, 3, c.f(M.sheet), M.sheet[4], 1) + P(D`M${x + 1.4},148V79.5H${x + 48}`, 'none', '#fff', 1.1) + R(x + 38, 106, 5, 18, 2, M.dark[2]) + E(x + 18, 114, 9, 9, M.sheet[2], M.sheet[4], 1.2);
    s += door(158) + door(214) + door(270) + P('M148,160H330L262,220H216Z', c.lin('hop', [[0, M.sheet[0]], [.4, M.sheet[2]], [1, M.sheet[4]]], 1, 0), '#0d0b0b', .8) + P('M330,160L390,130L280,214L262,220Z', M.sheet[4], '#0d0b0b', .8) + P('M200,161L228,219M278,161L250,219', 'none', M.sheet[4], 1.4, op(.6));
    s += vc(c, 239, 218, 9, 25, M.dark) + vc(c, 239, 226, 32, 20, M.red) + P('M219,238A20,4 0 0 0 259,238M219,248A20,4 0 0 0 259,248', 'none', M.red[4], 1.6, op(.7));
    s += motor(c, 186, 26, 52, 15, { m: M.gray, cw: M.dark, shaft: 4, by: 46, eye: 0 }) + G('translate(178 -2.5) scale(.335)', ddfan(c, 252, 88, 76, 62, { m: M.red }));
    s += side(330, 58, 60, -30, 60, R(7, 16, 24, 50, 2, M.sheet[3], M.sheet[4], 1.2) + slats(9, 19, 20, 44, 7, M.sheet, 1) + P('M40,-6V214M54,-6V214' + Array.from({ length: 13 }, (_, i) => `M40,${6 + i * 16}H54`).join(''), 'none', M.dark[2], 2.4));
    return G('translate(26 30.9) scale(.88)', s); };
  B.dust = [340, 62, .9];

  // Chain hoist on its beam, lifting a motor
  const beam = (c, x, y, w, h, dx, dy) => bx(c, x, y + h * .78, w, h * .22, dx, dy, M.dark) + R(x, y + h * .2, w, h * .6, 0, c.d ? c.lin('web', [[0, M.dark[3]], [1, M.dark[2]]], 0, 1) : M.dark[2], M.dark[4], 1) + bx(c, x, y, w, h * .22, dx, dy, M.dark);
  const hook = (x, y, s, w) => P(D`M${x},${y}V${y + s * .5}C${x + s * .9},${y + s * .6} ${x + s * .8},${y + s * 1.8} ${x},${y + s * 1.8}C${x - s * .55},${y + s * 1.8} ${x - s * .8},${y + s * 1.45} ${x - s * .72},${y + s * 1.05}`, 'none', '#2c2c2e', w * 1.45, RND) + P(D`M${x},${y}V${y + s * .5}C${x + s * .9},${y + s * .6} ${x + s * .8},${y + s * 1.8} ${x},${y + s * 1.8}C${x - s * .55},${y + s * 1.8} ${x - s * .8},${y + s * 1.45} ${x - s * .72},${y + s * 1.05}`, 'none', M.steel[2], w, RND);
  T.hoist = c => beam(c, 4, 6, 76, 14, 6, -3) + R(30, 18, 6, 8, 0, M.dark[1], M.dark[4], 1) + R(50, 18, 6, 8, 0, M.dark[1], M.dark[4], 1) + hc(c, 14, 36, 14, 9, M.gray, { open: 1 }) + bx(c, 28, 25, 30, 22, 0, 0, M.red, { q: 4 }) + hc(c, 58, 36, 10, 8, M.gray) + P('M43,47V62', 'none', '#4b4d50', 4.4) + P('M43,47V62', 'none', M.steel[1], 2, 'stroke-dasharray="3 2"') + R(36, 58, 14, 8, 3, M.red[2], M.red[4], 1.2) + hook(43, 66, 9.5, 4);
  H.hoist = c => { let s = beam(c, 20, 14, 450, 34, 30, -13) + [[214, 1], [284, 1]].map(([x]) => bx(c, x, 40, 14, 20, 6, -3, M.gray) + spin(c, x + 7, 35, E(0, 0, 9.5, 9.5, M.gray[2], '#111', 1) + E(0, 0, 7, 7, M.steel[2], M.steel[4], .8) + bolts(0, 0, 4.6, 4, .9) + E(0, 0, 2, 2, '#333'), 8)).join('') + bx(c, 200, 54, 114, 10, 8, -4, M.dark);
    s += motor(c, 118, 88, 86, 25, { m: M.gray, cw: M.dark, shaft: 0, nofeet: 1, eye: 0, box: 0, tag: 0 }) + bx(c, 200, 61, 112, 54, 14, -7, M.red, { q: 9 }) + P('M208,72H304M208,104H304', 'none', M.red[4], 1.6, op(.5)) + plate(216, 78, 36, 20) + warn(284, 90, 10) + hc(c, 318, 86, 40, 21, M.gray) + bolts(358, 86, 17, 6, 2, .26);
    const ch = 'M240,115V146M272,115V146'; s += P(ch, 'none', '#141313', 7) + P(ch, 'none', M.steel[2], 4.4, 'stroke-dasharray="7 3"') + P(ch, 'none', '#4b4d50', 1.6, 'stroke-dasharray="4 6" stroke-dashoffset="-1.5"') + bx(c, 232, 142, 48, 20, 6, -3, M.red, { q: 6 }) + E(256, 152, 6, 6, M.steel[2], M.red[4], 1.4) + hook(256, 162, 8.6, 4.4) + G('translate(185 0)', motor(c, 0, 216, 142, 30, { m: M.gray, cw: M.dark, shaft: 24, by: 252, dur: 9 }).replace(/class="aa-[rk]"/g, ''));
    s += P('M336,107C352,130 392,104 396,150', 'none', '#0b0a0a', 5) + P('M336,107C352,130 392,104 396,150', 'none', '#77797c', 1.4) + bx(c, 384, 148, 24, 56, 5, -3, M.brass, { q: 6 }) + btn(396, 162, 5.4, '#4b4d50') + btn(396, 177, 5.4, '#4b4d50') + btn(396, 192, 5.4, '#BF1E2E'); return s; };
  B.hoist = [334, 58, .85];

  // Forklift
  const tyre = (c, x, y, r) => E(x + r * .16, y - r * .04, r, r, '#0c0b0b') + E(x, y, r, r, '#2a2a2c', '#6d6e70', r * .06) + E(x, y, r * .6, r * .6, M.sheet[2], '#111', r * .06) + E(x, y, r * .2, r * .2, M.dark[2]) + (c.d ? bolts(x, y, r * .4, 6, r * .055) : '');
  T.lift = c => P('M3,79H27V60', 'none', M.dark[4], 5, RND) + P('M3,78.5H26', 'none', M.steel[2], 2.4) + R(25, 12, 4, 66, 1, M.gray[1], M.gray[4], 1.2) + R(31, 12, 4, 66, 1, M.gray[1], M.gray[4], 1.2) + bx(c, 5, 58, 19, 18, 0, 0, M.brass) + P('M42,46L46,16H72L79,46', 'none', M.dark[4], 6, RND) + P('M42,46L46,16H72L79,46', 'none', M.gray[1], 3, RND) + P('M54,48V36H66L70,48Z', '#2a2a2c', '#111', 1) + P('M47,46L51,37', 'none', '#2a2a2c', 2.6, RND) + P('M37,74V52Q37,48 41,48H78Q89,48 89,60V74Z', c.f(M.red), M.red[4], 1.4) + P('M66,56H84', 'none', M.red[4], 1.8) + tyre(c, 47, 73, 10) + tyre(c, 76, 74.5, 8.5);
  H.lift = c => { let s = P('M40,250H150V176', 'none', '#0d0b0b', 9, RND) + P('M42,249H148V178', 'none', M.steel[3], 6, RND) + P('M42,247.5H148', 'none', M.steel[1], 1.6);
    s += bx(c, 48, 230, 84, 12, 20, -10, M.brass) + R(58, 236, 22, 8, 0, '#1b1919') + R(98, 236, 22, 8, 0, '#1b1919') + G('translate(43 0)', motor(c, 14, 196, 62, 25, { shaft: 10, by: 230, dur: 9 })) + bx(c, 170, 26, 8, 218, 14, -6, M.gray) + bx(c, 150, 26, 8, 218, 14, -6, M.gray) + [40, 110, 180].map(y => bx(c, 150, y, 28, 8, 4, -2, M.dark)).join('') + pipe('M167,60V230', 6, M.steel) + P('M162,60V200', 'none', '#111', 3, 'stroke-dasharray="4 2"');
    s += P('M226,150L246,42H352L384,152', 'none', '#0d0b0b', 13, RND) + P('M226,150L246,42H352L384,152', 'none', M.gray[2], 10, RND) + P('M226,150L246,42H352L384,152', 'none', M.gray[0], 2.4, RND) + bx(c, 240, 34, 118, 9, 26, -12, M.dark) + P('M262,33L286,22M290,33L314,22M318,33L342,22', 'none', M.dark[4], 2.4);
    s += P('M284,156V146Q284,138 292,138H330L336,96Q338,90 346,92L352,94Q356,96 355,102L346,156Z', '#2f2f32', '#0d0b0b', 1) + P('M290,142H332L338,98', 'none', '#77797c', 2, RND) + P('M248,150L262,120', 'none', '#77797c', 5, RND) + G('rotate(-64 264 116)', E(264, 116, 22, 7, 'none', '#2a2a2c', 5) + E(264, 115, 22, 7, 'none', '#97989b', 1.2));
    s += P('M196,236V176Q196,158 214,156H258Q268,156 270,166L276,190H300V156H396Q442,158 448,204V226Q448,236 438,236Z', c.f(M.red), '#0d0b0b', .8) + P('M197,176Q198,159 214,157.4H258M301,157.4H396Q440,160 446,202', 'none', M.red[0], 1.6, op(.7)) + P('M384,157V236M384,196H446', 'none', M.red[4], 2, op(.55)) + slats(400, 206, 36, 22, 4, M.red, 1) + plate(318, 172, 44, 20) + bx(c, 274, 188, 28, 8, 4, -2, M.dark);
    return s + E(188, 170, 9, 9, '#fff6d8', M.dark[2], 3) + tyre(c, 238, 226, 32) + tyre(c, 400, 231, 27) + P('M200,226A38,38 0 0 1 276,226', 'none', M.red[4], 3); };
  B.lift = [300, 20, .9];

  // Dock door with leveler
  T.dock = c => R(6, 8, 78, 60, 2, M.sheet[2], M.sheet[4], 1.3) + R(17, 16, 56, 52, 0, '#171616', '#2c2c2e', 1.4) + P('M23,66V34H67V66Z', '#4a4743') + P('M23,34L30,42H60L67,34M30,42V66M60,42V66', 'none', '#77716a', 1.6) + R(17, 16, 56, 25, 0, c.f(M.sheet), M.sheet[4], 1.3) + P('M17,24.5H73M17,33H73', 'none', M.sheet[4], 1.6) + R(26, 27, 12, 4.6, 1, '#2c2c2e') + R(17, 38.6, 56, 3.4, 0, M.red[2]) + P('M20,68L26,60H64L70,68Z', M.steel[2], M.steel[4], 1.3) + R(4, 68, 82, 15, 1, M.conc[1], M.conc[4], 1.2) + R(18, 68, 54, 5, 0, '#E8B23A', '#2c2c2e', 1) + P('M24,73l5,-5M35,73l5,-5M46,73l5,-5M57,73l5,-5', 'none', '#2c2c2e', 2.6) + R(9, 69, 7, 13, 1.5, '#1d1d1f', '#6d6e70', .8) + R(74, 69, 7, 13, 1.5, '#1d1d1f', '#6d6e70', .8);
  H.dock = c => { let s = R(40, 14, 440, 196, 3, c.lin('wall', [[0, '#8b8c8f'], [1, '#5c5d5f']], .4, 1), '#0d0b0b', .8) + hatch(44, 15, 432, 194, 24, '#4b4d50', 1.4, op(.6)) + R(124, 30, 264, 180, 4, '#1b1a1a', '#0b0a0a', 1.5) + P('M124,30H388', 'none', '#77797c', 1.4);
    s += R(142, 48, 228, 162, 0, '#0d0c0c') + P('M154,210V84H358V210Z', c.lin('trk', [[0, '#837b70'], [1, '#3c3833']], 0, 1)) + P('M154,84L190,104H322L358,84M190,104V192M322,104V192M154,210L190,192H322L358,210', 'none', '#2b2825', 1.6) + P('M190,104H322V192H190Z', '#6d665c', '#2b2825', 1.4) + carton(c, 206, 194, 44, 38) + carton(c, 254, 194, 38, 30) + carton(c, 210, 156, 36, 28);
    [0, 1].forEach(i => { s += bx(c, 142, 40 + i * 34, 228, 33, 0, 0, M.sheet) + P(D`M143,${41.4 + i * 34}H369`, 'none', '#fff', 1.4) + P(D`M150,${50 + i * 34}H362M150,${62 + i * 34}H362`, 'none', M.sheet[3], 1.4); }); s += R(176, 81, 52, 17, 3, '#20262b', M.sheet[4], 1.6) + P('M182,95l10,-11', 'none', '#fff', 2, op(.5)) + R(284, 81, 52, 17, 3, '#20262b', M.sheet[4], 1.6) + P('M290,95l10,-11', 'none', '#fff', 2, op(.5)) + R(142, 106, 228, 6, 0, M.red[2], M.red[4], .8) + P('M136,34V210M376,34V210', 'none', M.gray[4], 7) + P('M135,34V210M375,34V210', 'none', M.gray[0], 2);
    s += P('M150,218L172,194H340L362,218Z', c.f(M.steel), '#0d0b0b', .8) + P('M168,212H344M172,206H340M177,200H335', 'none', M.steel[4], 1.4, 'stroke-dasharray="6 5" opacity=".6"') + bx(c, 24, 218, 472, 46, 0, 0, M.conc) + P('M24,219H496', 'none', '#fff', 1.4, op(.35)) + `<g clip-path="${c.clip('hz', R(150, 218, 212, 12))}">` + R(150, 218, 212, 12, 0, '#E8B23A') + P(Array.from({ length: 14 }, (_, i) => D`M${146 + i * 17},232l12,-16`).join(''), 'none', '#1d1d1f', 7) + '</g>' + R(170, 236, 172, 22, 2, '#1b1919');
    s += [104, 374].map(x => bx(c, x, 222, 32, 38, 5, -3, M.pit, { q: 3 }) + P(D`M${x + 5},${230}H${x + 27}M${x + 5},${240}H${x + 27}M${x + 5},${250}H${x + 27}`, 'none', '#77797c', 1.4) + bolt(x + 16, 235, 2.4) + bolt(x + 16, 246, 2.4)).join('');
    s += bx(c, 78, 86, 26, 54, 6, -4, M.dark, { q: 4 }) + E(91, 100, 8, 8, '#4a1318', '#97989b', 1.4) + E(91, 124, 8, 8, '#58b45c', '#97989b', 1.4) + E(88.5, 121, 3, 2.4, '#fff', '', 0, op(.7)) + bx(c, 410, 96, 40, 60, 6, -4, M.gray, { q: 4 }) + btn(430, 112, 5, '#4ca350') + btn(430, 127, 5, '#d6d7d8') + btn(430, 142, 5, '#BF1E2E') + pipe('M430,92V14', 5, M.gray); return s; };
  B.dock = [91, 76, .85];

  // Hand wheel gate valve in a pipe run
  const hwheel = (c, x, y, r, k) => E(x, y + r * .05, r, r * k, 'none', M.red[4], r * .24) + P(Array.from({ length: 5 }, (_, i) => { const a = i * 1.257 + .5; return D`M${x},${y}L${x + r * cos(a)},${y + r * k * sin(a)}`; }).join(''), 'none', M.red[4], r * .15) + P(Array.from({ length: 5 }, (_, i) => { const a = i * 1.257 + .5; return D`M${x},${y - 1}L${x + r * cos(a)},${y - 1 + r * k * sin(a)}`; }).join(''), 'none', M.red[2], r * .09) + E(x, y, r, r * k, 'none', M.red[2], r * .17) + E(x, y - r * .03, r, r * k, 'none', M.red[0], r * .045) + E(x, y, r * .17, r * .17 * Math.max(k, .5), M.steel[2], M.steel[4], r * .05);
  T.valve = c => hc(c, 4, 60, 16, 10, M.steel, { open: 1 }) + hc(c, 18, 60, 5, 16, M.gray) + P('M42,14V44', 'none', M.steel[4], 5.4) + P('M42,14V44', 'none', M.steel[1], 2.8) + P('M32,44L36,28H48L52,44', 'none', M.gray[4], 5.4, RND) + P('M32,44L36,28H48L52,44', 'none', M.gray[1], 2.8, RND) + hc(c, 24, 60, 36, 12, M.gray, { open: 1 }) + P('M28,47H56V60Q56,79 42,79Q28,79 28,60Z', c.v(M.gray), M.gray[4], 1.3) + vc(c, 42, 43, 5, 18, M.gray) + hc(c, 60, 60, 5, 16, M.gray) + hc(c, 65, 60, 22, 10, M.steel) + hwheel(c, 42, 15, 21, .34);
  H.valve = c => { let s = [84, 404].map(x => P(D`M${x},${FL}V206H${x + 22}V${FL}Z`, c.f(M.dark), '#0d0b0b', .7) + bx(c, x - 10, 251, 42, 7, 4, -2, M.dark) + P(D`M${x - 10},206Q${x + 11},222 ${x + 32},206V212Q${x + 11},228 ${x - 10},212Z`, M.dark[1], '#0d0b0b', .7)).join('');
    s += hc(c, 14, 170, 156, 36, M.steel, { open: 1 }) + hc(c, 158, 170, 13, 60, M.gray) + hc(c, 173, 170, 13, 60, M.gray) + [-44, -15, 15, 44].map(y => bx(c, 150, 170 + y - 4, 10, 8, 0, 0, M.steel, { q: 2 })).join('') + hc(c, 186, 170, 150, 42, M.gray, { open: 1 });
    s += P('M250,40V96', 'none', '#0d0b0b', 13) + pipe('M250,24V100', 10, M.steel) + P(Array.from({ length: 11 }, (_, i) => D`M245,${36 + i * 5}l10,2.4`).join(''), 'none', M.steel[4], 1.2) + P('M206,112L226,62Q228,56 236,56H264Q272,56 274,62L294,112H276L258,72H242L224,112Z', c.v(M.gray), '#0d0b0b', .9) + vc(c, 250, 50, 14, 15, M.brass);
    s += P('M208,122H292V176Q292,234 250,234Q208,234 208,176Z', c.v(M.gray), '#0d0b0b', .8) + vc(c, 250, 124, 12, 54, M.gray, { k: .14 }) + vc(c, 250, 110, 12, 54, M.gray, { k: .14 }) + bolts(250, 110, 46, 10, 3.4, 1, .16, .3) + vc(c, 250, 92, 20, 17, M.gray, { r2: 24 }) + vc(c, 250, 90, 6, 22, M.brass) + R(226, 156, 48, 30, 3, 'none', M.gray[4], 2, op(.45)) + plate(232, 160, 36, 22);
    s += hc(c, 332, 170, 13, 60, M.gray) + bolts(345, 170, 50, 8, 3, .26, 1, .3) + hc(c, 347, 170, 13, 60, M.gray) + bolts(360, 170, 50, 8, 3.4, .26, 1, .3) + hc(c, 360, 170, 146, 36, M.steel, { open: 1 }) + P('M420,146l22,24l-22,24v-14h-34v-20h34Z', M.red[2], '', 0, op(.9)) + hwheel(c, 250, 26, 74, .22);
    return s; };
  B.valve = [468, 126, .95];

  // Any other machine: enclosed drive with a window, controls and a hand wheel
  T.other = c => bx(c, 6, 74, 68, 8, 12, -7, M.dark) + bx(c, 9, 26, 62, 48, 11, -7, M.gray, { q: 3 }) + R(9.7, 31, 60.6, 4, 0, M.red[2]) + E(31, 54, 16, 16, '#171515', M.gray[4], 1.4) + gear(c, 31, 54, 11.6, 10, M.steel) + R(52, 41, 14, 10, 1.5, '#9fd08a', M.gray[4], 1.3) + E(55.5, 58, 2.6, 2.6, M.steel[0], M.gray[4], 1) + E(62.5, 58, 2.6, 2.6, M.red[1], M.gray[4], 1) + P('M52,66H66', 'none', M.gray[4], 2.2) + bx(c, 24, 14, 22, 9, 6, -4, M.red, { q: 1.5 });
  H.other = c => { let s = bx(c, 70, 236, 320, 22, 70, -34, M.dark) + bx(c, 78, 72, 302, 164, 66, -34, M.gray, { q: 6 }) + bx(c, 116, 34, 92, 24, 36, -18, M.red, { q: 4 }) + R(79, 84, 300, 12, 0, M.red[2]) + P('M79,84.6H379', 'none', M.red[0], 1.1, op(.6)) + slats(126, 38, 72, 16, 3, M.red, 1);
    s += R(94, 108, 164, 116, 8, '#141212', M.gray[4], 2) + R(94, 108, 164, 116, 8, 'none', M.gray[0], .8, op(.5)) + gear(c, 146, 166, 42, 22, M.steel, 10) + gear(c, 212.5, 166, 23, 12, M.brass, 10 * 12 / 22, 1) + P('M100,214L160,112H196L130,220H100Z', '#fff', '', 0, op(.06)) + [[88, 102], [264, 102], [88, 230], [264, 230]].map(p => bolt(p[0], p[1], 2.6)).join('');
    s += R(276, 108, 90, 116, 5, c.f(M.dark), M.gray[4], 1.2) + R(285, 117, 72, 42, 3, '#0c120c', '#97989b', 1.2) + P('M291,150l9,-12l9,7l10,-16l10,13l9,-7l12,6', 'none', '#7CB342', 2.2, RND) + [0, 1, 2].map(i => btn(296 + i * 25, 176, 5.6, ['#4ca350', '#d6d7d8', '#E8A100'][i])).join('') + E(321, 203, 13, 13, '#E8B23A', '#2c2c2e', 1.2) + btn(321, 202, 7, '#BF1E2E') + side(380, 72, 66, -34, 66, R(12, 26, 42, 110, 3, 'none', M.gray[4], 2) + slats(16, 34, 34, 40, 6, M.gray, 1) + E(46, 100, 3, 5, M.steel[2]));
    return s; };
  B.other = [402, 48, 1];

  // ---------- output ----------
  const TYPES = ['motor', 'cc_pump', 'frame_pump', 'vert_pump', 'dd_fan', 'belt_fan', 'gear', 'comp', 'nh3', 'conveyor', 'chiller', 'vfd', 'panel', 'gen', 'tower', 'boiler', 'dust', 'hvac', 'hoist', 'lift', 'dock', 'tank', 'valve', 'other'];
  const pick = t => TYPES.includes(t) ? t : 'other';
  const lvl = v => v == null || v === '' || isNaN(v) ? null : Math.max(0, Math.min(5, Math.round(+v)));
  const svg = (cls, w, h, c, s, size) => `<svg class="aa ${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"${size ? ` width="${size}" height="${size}"` : ''}${size ? '' : ' style="display:block"'} aria-hidden="true" focusable="false">${c.d && c.spin ? CSS : ''}${c.defs()}${s}</svg>`;
  const lamp = lv => lv == null ? '' : E(81, 81, 13, 13, 'var(--surface,#fff)') + E(81, 81, 10, 10, `var(--lv${lv},${LV[lv]})`) + E(81, 81, 10, 10, 'none', '#000', 1, 'stroke-opacity=".22"') + E(78, 77.5, 3.6, 2.7, '#fff', '', 0, op(lv ? .7 : .4));
  /* The list version: leave out what is thinner than half a pixel at 56 px, and join neighbours that are painted alike into one path.
   * Only neighbours, so what lies on top stays on top. */
  function lean(s) {
    const out = []; let prev = '', d = '';
    const flush = () => { if (d) out.push(`<path d="${d}"${prev}/>`); d = prev = ''; };
    (s.match(/<[^>]+>/g) || []).forEach(t => {
      const num = k => { const m = t.match(new RegExp(' ' + k + '="([\\d.]+)"')); return m ? +m[1] : null; }, e = /^<ellipse/.test(t), w = num('stroke-width');
      if (e && Math.max(num('rx'), num('ry')) < 1.5) return;
      if (/fill="none"/.test(t) && w != null && w < 1) return;
      const p = /^<path d="([^"]+)"(.*)\/>$/.exec(t); if (!p) { flush(); return out.push(t); }
      const a = p[2].replace(/^(.*fill="(#[0-9a-f]{6})") stroke="\2" stroke-width="0\.7".*$/, '$1 stroke="$2"');   // the seam cover on the side of a solid
      if (a !== prev) { flush(); prev = a; } d += p[1];
    });
    flush(); return out.join('');
  }
  const liteLamp = lv => lv == null ? '' : `<circle cx="81" cy="81" r="11.5" fill="var(--lv${lv},${LV[lv]})" stroke="var(--surface,#fff)" stroke-width="3"/>` + E(78, 77.5, 3.6, 2.7, '#fff', '', 0, op(lv ? .7 : .4));
  const drawn = new Map();
  function thumb(type, o) {
    o = o || {}; const size = +o.size || 56, t = pick(type), lv = lvl(o.level);
    if (size >= 128 || !document.body) { const c = ctx(false, false); return svg('aa-thumb', 96, 96, c, T[t](c) + lamp(lv), size); }
    const c = ctx(false, false, true); if (!drawn.has(t)) drawn.set(t, lean(T[t](c)));
    putSheet(); return svg('aa-thumb', 96, 96, c, drawn.get(t) + liteLamp(lv), size);
  }
  // Light pool and shadow that seat a machine on the dark band
  const floor = (c, x, w) => E(260, 140, 250, 150, c.rad('back', [[0, '#fff', .12], [.6, '#fff', .035], [1, '#fff', 0]])) + E(x, FL + 3, w * .62, 22, c.rad('pool', [[0, '#fff', .2], [1, '#fff', 0]])) + E(x, FL + 2, w * .52, 9, c.rad('sh', [[0, '#000', .85], [.65, '#000', .6], [1, '#000', 0]]));
  function hero(type, o) { o = o || {}; const t = pick(type), c = ctx(true, o.spin !== false), s = H[t](c), b = B[t]; return svg('aa-hero', 520, 300, c, floor(c, 260, /vert_pump|vfd|dock/.test(t) ? .01 : 460) + s + beacon(c, b[0], b[1], lvl(o.level), b[2])); }
  // ---------- welcome scene ----------
  function scene() {
    const c = ctx(true, true), ST = '#201D1D';
    const put = (t, x, y, k, lv) => G(D`translate(${x} ${y - FL * k})` + ` scale(${k})`, E(260, FL + 1, 250, 13, c.rad('sh', [[0, '#000', .85], [.65, '#000', .6], [1, '#000', 0]])) + H[t](c) + beacon(c, B[t][0], B[t][1], lv, B[t][2] * 1.25));
    let s = R(0, 0, 720, 208, 0, c.lin('wall', [[0, '#1d1a1a'], [.55, '#2f2a29'], [1, '#3a3432']], 0, 1));
    // high windows, columns, roof steel, pipe run
    for (let i = 0; i < 6; i++) { const x = 30 + i * 116; s += R(x, 34, 82, 44, 0, c.lin('win', [[0, '#8f9aa0', .42], [1, '#c9a878', .2]], .4, 1)) + P(D`M${x + 20.5},34v44M${x + 41},34v44M${x + 61.5},34v44M${x},56h82`, 'none', '#1d1a1a', 2); }
    s += [8, 124, 240, 472, 588, 704].map(x => R(x, 0, 10, 208, 0, c.lin('col', [[0, '#4a4443'], [.4, '#352f2e'], [1, '#1b1818']], 1, 0))).join('') + P('M0,14H720M0,26H720', 'none', '#443e3c', 2.4) + P(Array.from({ length: 30 }, (_, i) => D`M${i * 24},26l12,-12l12,12`).join(''), 'none', '#38322f', 1.6);
    s += G('translate(0 92)', pipe('M0,0H720', 7, M.gray) + pipe('M0,11H720', 5, M.brass)) ;
    // floor with a painted walkway, in perspective
    s += R(0, 206, 720, 94, 0, c.lin('flr', [[0, '#2b2625'], [.4, '#3b3432'], [1, '#262120']], 0, 1)) + P('M0,206H720', 'none', '#14110f', 2) + P('M360,206L-60,300M360,206L150,300M360,206L570,300M360,206L780,300', 'none', '#1d1918', 1, op(.5)) + P('M0,291H720', 'none', M.brass[2], 4, op(.75)) + P('M0,289.4H720', 'none', M.brass[0], .8, op(.6));
    s += put('comp', -14, 216, .46) + put('panel', 118, 214, .5) + put('tank', 300, 214, .66, 1) + put('boiler', 510, 216, .46);
    s += R(0, 0, 720, 300, 0, ST, '', 0, op(.42));
    s += put('frame_pump', -8, 252, .54, 1) + put('dd_fan', 470, 254, .6, 3);
    // warm lamp over the star
    s += P('M340,42L212,290H524L380,42Z', c.lin('cone', [[0, '#ffdca6', .42], [.6, '#ffdca6', .1], [1, '#ffdca6', 0]], 0, 1)) + E(366, 282, 200, 22, c.rad('spot', [[0, '#ffdca6', .5], [1, '#ffdca6', 0]])) + P('M360,0V26', 'none', '#0d0b0b', 2.4) + P('M334,43Q338,26 353,25H367Q382,26 386,43Z', c.v(M.red), '#0d0b0b', .7) + E(360, 43, 26, 5, '#fff1d2') + E(360, 46, 60, 26, c.rad('bulb', [[0, '#ffe3b3', .7], [1, '#ffe3b3', 0]]));
    s += put('motor', 176, 282, .7, 1);
    s += R(0, 0, 70, 300, 0, c.lin('el', [[0, ST], [1, ST, 0]], 1, 0)) + R(650, 0, 70, 300, 0, c.lin('er', [[0, ST, 0], [1, ST]], 1, 0)) + R(0, 0, 720, 26, 0, c.lin('et', [[0, ST], [1, ST, 0]], 0, 1)) + R(0, 276, 720, 24, 0, c.lin('eb', [[0, ST, 0], [1, ST, .9]], 0, 1));
    return svg('aa-scene', 720, 300, c, s);
  }

  // ---------- friendly pictures for empty screens (240 x 160, light or dark card) ----------
  const wrench = (x, y, a, k) => { const w = 'M-6,-30C-15,-34 -17,-46 -10,-53L-9,-42L0,-38L9,-42L10,-53C17,-46 15,-34 6,-30L5,28C14,32 14,48 0,50C-14,48 -14,32 -5,28Z'; return G(D`translate(${x} ${y}) rotate(${a}) scale(${k})`, P(w + 'M0,34a5,5 0 1 0 .1,0Z', M.steel[2], M.steel[4], 2, 'fill-rule="evenodd" stroke-linejoin="round"') + P('M-3,-26L-2.4,26', 'none', '#fff', 2.4, 'stroke-linecap="round" opacity=".85"') + P('M2.6,-26L2.2,26', 'none', M.steel[3], 2, 'stroke-linecap="round" opacity=".7"')); };
  const bearing = (c, x, y, r) => ex(c, mv(ring(r, 1, 36), x, y), r * .34, -r * .18, M.steel) + E(x, y, r * .8, r * .8, '#3a3b3d', M.steel[4], .8) + Array.from({ length: 9 }, (_, i) => { const a = i * 2 * PI / 9, q = r * .665; return E(x + q * cos(a), y + q * sin(a), r * .145, r * .145, M.steel[1], M.steel[4], .6) + E(x + q * cos(a) - r * .04, y + q * sin(a) - r * .05, r * .05, r * .05, '#fff'); }).join('') + E(x, y, r * .54, r * .54, M.steel[2], M.steel[4], .9) + E(x, y, r * .38, r * .38, '#262325', M.steel[4], .9);
  const plus = (x, y, r) => E(x, y, r * 1.22, r * 1.22, 'var(--surface,#fff)') + E(x, y, r, r, '#BF1E2E') + P(D`M${x - r * .5},${y}h${r}M${x},${y - r * .5}v${r}`, 'none', '#fff', r * .24, 'stroke-linecap="round"');
  const good = (x, y, r) => E(x, y, r * 2.1, r * 2.1, `var(--lv1,${LV[1]})`, '', 0, op(.16)) + E(x, y, r * 1.2, r * 1.2, 'var(--surface,#fff)') + E(x, y, r, r, `var(--lv1,${LV[1]})`) + P(D`M${x - r * .45},${y + r * .05}l${r * .32},${r * .34}l${r * .6},${-r * .72}`, 'none', '#fff', r * .24, RND);
  const EMPTY = {
    done: c => R(158, 20, 62, 7, 3.5, c.h(M.gray), M.gray[4], .8) + [174, 204].map(x => P(D`M${x},25v7q0,5 5,4`, 'none', M.gray[3], 3.2, RND)).join('') + wrench(177, 84, 4, .92) + wrench(207, 75, -3, .7) + motor(c, 14, 92, 106, 33, { shaft: 24, by: 134 }) + good(118, 56, 13),
    machines: c => G('translate(4 0)', base(c, 6, 124, 112, 11) + motor(c, 10, 88, 48, 18, { m: M.gray, cw: M.dark, shaft: 0, by: 122 }) + volute(c, 57, 88, 25, { top: 48 })) + P('M150,134V120Q140,118 140,108V76Q140,66 150,66H206Q216,66 216,76V84H230V100H216V108Q216,118 206,120V134H190V120H166V134Z', 'none', '#8a8c90', 2.4, 'stroke-dasharray="6 5" stroke-linecap="round" stroke-linejoin="round"') + plus(178, 93, 14),
    jobs: c => G('rotate(-4 104 84)', R(62, 22, 88, 116, 9, c.f(M.brass), M.brass[4], 1.2) + R(70, 34, 72, 96, 3, '#fdfdfc', '#a9abad', .9) + R(88, 15, 36, 16, 5, c.v(M.gray), M.gray[4], 1) + E(106, 19, 3.4, 3.4, '#f1f1ef') + [0, 1, 2].map(i => R(78, 46 + i * 26, 15, 15, 3.5, i < 2 ? '#2E7D32' : '#fff', i < 2 ? '#1c5420' : '#858890', 1.4) + (i < 2 ? P(D`M${81.5},${54 + i * 26}l3,3.4l6,-7`, 'none', '#fff', 2.6, RND) : '') + P(D`M100,${50 + i * 26}h${[32, 26, 34][i]}M100,${57 + i * 26}h${[20, 30, 18][i]}`, 'none', '#b9bbbe', 3, 'stroke-linecap="round"')).join('')) + wrench(172, 88, 24, 1.05),
    parts: c => bx(c, 30, 84, 118, 48, 34, -18, M.red, { q: 3 }) + P('M36,84L64,69H176L146,84Z', '#241516', M.red[4], 1) + `<g clip-path="${c.clip('bin', R(0, 0, 240, 84))}">` + bearing(c, 74, 66, 24) + G('translate(118 66)', P(poly(gearPts(20, 12, 3.6)), M.brass[2], M.brass[4], 1) + E(0, 0, 12, 12, M.brass[1], M.brass[4], .8) + E(0, 0, 5, 5, '#262325', M.brass[4], .8)) + '</g>' + P('M30.6,84.6H147.4', 'none', M.red[0], 1.4) + R(62, 98, 54, 20, 3, '#f1f1ef', M.red[4], 1) + P('M69,105h26M69,111h38', 'none', '#a9abad', 2.6, 'stroke-linecap="round"') + G('translate(196 104)', E(3, -2, 27, 27, 'none', '#111', 7) + E(0, 0, 27, 27, 'none', '#3f3f41', 7) + E(0, 0, 29, 29, 'none', '#8a8c90', 1.2) + E(0, 0, 24.4, 24.4, 'none', '#1d1d1f', 1.2))
  };
  function empty(kind) { const c = ctx(true, false), k = EMPTY[kind] ? kind : 'machines'; return svg('aa-empty', 240, 160, c, E(120, 136, 112, 9, c.rad('es', [[0, '#000', .34], [1, '#000', 0]])) + EMPTY[k](c)); }

  window.AceArt = { types: TYPES.slice(), thumb, hero, scene, empty };
})();
