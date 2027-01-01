/* MADE-UP site scans for the tests: a floor, a few boxes (motors, pumps) and cylinders (fans) at known spots, with a little noise,
 * written as PLY files the way a LiDAR app would (binary or ascii, Y-up or Z-up, with or without colour). Nothing here comes from a
 * real scan or a real site; every file is generated at test time and never saved in the repo.
 *
 *   const F = require('./lib/fake-scan');
 *   const sc = F.scene({ objects: [{ name: 'Fan A', kind: 'cyl', x: 5, z: 3, r: 1, h: 2 }], seed: 1 });   // metres, y up, floor at 0
 *   const moved = F.toScan(sc, { theta: 0.6, tx: 10, tz: -4, lift: -1.3 });   // into the scan's own frame (map = R(theta) scan + t)
 *   const buf = F.toPLY(moved, { format: 'binary_little_endian', up: 'z', color: true });
 *   F.bigPLY(20 * 1048576)                                                   // about 20 MB of binary PLY
 */
'use strict';

function rng(seed) { let s = (seed >>> 0) || 0x9e3779b9; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function gauss(r) { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }

// opts: { floor: { x0, x1, z0, z1, n }, objects: [{ name, kind: 'box'|'cyl', x, z, w, d, h, r, n, color:[r,g,b] }], noise (m), seed,
//         patch: { x0, x1, z0, z1, n } extra floor points (a denser area), walls: true }
function scene(opts) {
  opts = opts || {}; const r = rng(opts.seed || 7), noise = opts.noise == null ? 0.01 : opts.noise;
  const P = [], C = [], objects = [];
  const push = (x, y, z, c) => { P.push(x + gauss(r) * noise, y + gauss(r) * noise, z + gauss(r) * noise); C.push(c[0], c[1], c[2]); };
  const fl = Object.assign({ x0: -20, x1: 20, z0: -15, z1: 15, n: 40000 }, opts.floor || {});
  for (let i = 0; i < fl.n; i++) push(fl.x0 + r() * (fl.x1 - fl.x0), 0, fl.z0 + r() * (fl.z1 - fl.z0), [120 + (r() * 20 | 0), 118, 112]);
  if (opts.patch) { const p = opts.patch; for (let i = 0; i < p.n; i++) push(p.x0 + r() * (p.x1 - p.x0), 0, p.z0 + r() * (p.z1 - p.z0), [140, 138, 130]); }
  if (opts.walls) { const h = 4, n = Math.round(fl.n / 4);
    for (let i = 0; i < n; i++) { const t = r(), y = r() * h; push(fl.x0 + t * (fl.x1 - fl.x0), y, fl.z0, [200, 200, 196]); push(fl.x0, y, fl.z0 + t * (fl.z1 - fl.z0), [200, 200, 196]); } }
  (opts.objects || []).forEach((o, k) => {
    const n = o.n || 4000, col = o.color || [[40, 90, 200], [200, 60, 50], [60, 160, 80], [220, 170, 40]][k % 4];
    if (o.kind === 'cyl') {
      const R = o.r || 1, h = o.h || 2, side = 2 * Math.PI * R * h, top = Math.PI * R * R, ns = Math.round(n * side / (side + top));
      for (let i = 0; i < ns; i++) { const a = r() * 2 * Math.PI; push(o.x + Math.cos(a) * R, r() * h, o.z + Math.sin(a) * R, col); }
      for (let i = ns; i < n; i++) { const a = r() * 2 * Math.PI, q = R * Math.sqrt(r()); push(o.x + Math.cos(a) * q, h, o.z + Math.sin(a) * q, col); }
      objects.push({ name: o.name, kind: 'cyl', x: o.x, z: o.z, h, r: R, top: [o.x, h, o.z] });
    } else {
      const w = o.w || 1.4, d = o.d || 0.9, h = o.h || 0.9, faces = [[w * d, 'top'], [w * h, 'zf'], [w * h, 'zb'], [d * h, 'xf'], [d * h, 'xb']], area = faces.reduce((s, f) => s + f[0], 0);
      faces.forEach(([a, f]) => { const m = Math.round(n * a / area);
        for (let i = 0; i < m; i++) { const u = r() - 0.5, v = r();
          if (f === 'top') push(o.x + u * w, h, o.z + (r() - 0.5) * d, col);
          else if (f === 'zf' || f === 'zb') push(o.x + u * w, v * h, o.z + (f === 'zf' ? d : -d) / 2, col);
          else push(o.x + (f === 'xf' ? w : -w) / 2, v * h, o.z + u * d, col); } });
      objects.push({ name: o.name, kind: 'box', x: o.x, z: o.z, w, d, h, top: [o.x, h, o.z] });
    }
  });
  return { pos: Float32Array.from(P), col: Uint8Array.from(C), objects };
}

// The scene (map frame) into a scan's own frame: map = R(theta) * scan + (tx, tz), so scan = R(-theta) * (map - t). lift moves the
// floor (a phone's scan starts where the phone was, so its floor sits below zero). scale: file units per metre (1000 for millimetres).
function toScan(sc, o) {
  o = Object.assign({ theta: 0, tx: 0, tz: 0, lift: 0, scale: 1 }, o || {}); const c = Math.cos(o.theta), s = Math.sin(o.theta), n = sc.pos.length / 3, pos = new Float32Array(n * 3);
  const f = (x, y, z) => { const dx = x - o.tx, dz = z - o.tz; return [(c * dx + s * dz) * o.scale, (y + o.lift) * o.scale, (-s * dx + c * dz) * o.scale]; };
  for (let i = 0; i < n; i++) { const p = f(sc.pos[i * 3], sc.pos[i * 3 + 1], sc.pos[i * 3 + 2]); pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2]; }
  return { pos, col: sc.col, objects: sc.objects.map(ob => Object.assign({}, ob, { scanTop: f(ob.top[0], ob.top[1], ob.top[2]) })), o };
}

// Y-up points (x, y, z) as a file would hold them: Y-up as is; Z-up as (x, -z, y) (right-handed, z up).
const fileXYZ = (x, y, z, up) => (up === 'z' ? [x, -z, y] : [x, y, z]);

// opts: { format: 'binary_little_endian'|'binary_big_endian'|'ascii', up: 'y'|'z', color, colorType: 'uchar'|'float'|'ushort',
//         normals, double, faces (n triangles after the points), comment, before (an extra element before the vertices) }
function toPLY(sc, opts) {
  opts = Object.assign({ format: 'binary_little_endian', up: 'y', color: true, colorType: 'uchar' }, opts || {});
  const n = sc.pos.length / 3, fl = opts.double ? 'double' : 'float', fsz = opts.double ? 8 : 4;
  const csz = { uchar: 1, float: 4, ushort: 2 }[opts.colorType], color = opts.color && !!sc.col;
  const head = ['ply', 'format ' + opts.format + ' 1.0', 'comment MADE-UP test scan (tests/lib/fake-scan.js)'];
  if (opts.comment) head.push('comment ' + opts.comment);
  if (opts.before) head.push('element camera 1', 'property float px', 'property float py');
  head.push('element vertex ' + n, `property ${fl} x`, `property ${fl} y`, `property ${fl} z`);
  if (opts.normals) head.push('property float nx', 'property float ny', 'property float nz');
  if (color) head.push(`property ${opts.colorType} red`, `property ${opts.colorType} green`, `property ${opts.colorType} blue`);
  const nf = opts.faces || 0; if (nf) head.push('element face ' + nf, 'property list uchar int vertex_indices');
  head.push('end_header');
  const hdr = Buffer.from(head.join('\n') + '\n', 'latin1');
  const cv = v => (opts.colorType === 'float' ? v / 255 : opts.colorType === 'ushort' ? v * 257 : v);
  if (opts.format === 'ascii') {
    const lines = []; if (opts.before) lines.push('0.5 0.25');
    for (let i = 0; i < n; i++) {
      const p = fileXYZ(sc.pos[i * 3], sc.pos[i * 3 + 1], sc.pos[i * 3 + 2], opts.up), t = p.map(v => v.toFixed(4));
      if (opts.normals) t.push('0', '1', '0');
      if (color) for (let k = 0; k < 3; k++) t.push(opts.colorType === 'float' ? cv(sc.col[i * 3 + k]).toFixed(4) : String(cv(sc.col[i * 3 + k])));
      lines.push(t.join(' '));
    }
    for (let i = 0; i < nf; i++) lines.push(`3 ${i % n} ${(i + 1) % n} ${(i + 2) % n}`);
    return Buffer.concat([hdr, Buffer.from(lines.join('\n') + '\n', 'latin1')]);
  }
  const le = opts.format === 'binary_little_endian', stride = 3 * fsz + (opts.normals ? 12 : 0) + (color ? 3 * csz : 0);
  const body = Buffer.alloc((opts.before ? 8 : 0) + n * stride + nf * 13), dv = new DataView(body.buffer, body.byteOffset, body.length);
  let o = 0; if (opts.before) { dv.setFloat32(0, 0.5, le); dv.setFloat32(4, 0.25, le); o = 8; }
  for (let i = 0; i < n; i++) {
    const p = fileXYZ(sc.pos[i * 3], sc.pos[i * 3 + 1], sc.pos[i * 3 + 2], opts.up);
    for (const v of p) { if (opts.double) dv.setFloat64(o, v, le); else dv.setFloat32(o, v, le); o += fsz; }
    if (opts.normals) { dv.setFloat32(o, 0, le); dv.setFloat32(o + 4, 1, le); dv.setFloat32(o + 8, 0, le); o += 12; }
    if (color) for (let k = 0; k < 3; k++) { const v = cv(sc.col[i * 3 + k]); if (csz === 1) dv.setUint8(o, v); else if (csz === 2) dv.setUint16(o, v, le); else dv.setFloat32(o, v, le); o += csz; }
  }
  for (let i = 0; i < nf; i++) { dv.setUint8(o, 3); dv.setInt32(o + 1, i % n, le); dv.setInt32(o + 5, (i + 1) % n, le); dv.setInt32(o + 9, (i + 2) % n, le); o += 13; }
  return Buffer.concat([hdr, body]);
}

// About `bytes` of binary PLY (float x,y,z plus uchar colour: 15 bytes a point): a 60 by 40 m floor with walls and a row of machines.
function bigPLY(bytes, opts) {
  opts = opts || {}; const n = Math.floor(bytes / 15), objs = [];
  for (let i = 0; i < 8; i++) objs.push({ name: 'Made-up machine ' + (i + 1), kind: i % 3 ? 'box' : 'cyl', x: -24 + i * 7, z: (i % 2 ? 6 : -6), n: Math.floor(n * 0.03) });
  const objN = objs.reduce((s, o) => s + o.n, 0), floorN = Math.floor((n - objN) / 1.5);
  const sc = scene({ floor: { x0: -30, x1: 30, z0: -20, z1: 20, n: floorN }, walls: true, objects: objs, seed: opts.seed || 11 });
  return { buf: toPLY(sc, { format: 'binary_little_endian', up: opts.up || 'y', color: true }), points: sc.pos.length / 3, scene: sc };
}

module.exports = { rng, scene, toScan, toPLY, bigPLY, fileXYZ };
