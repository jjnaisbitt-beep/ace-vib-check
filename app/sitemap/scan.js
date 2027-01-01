/* Ace Reliability, site scan (window.AceScan). Plain script, no libraries, works offline and in Node.
 * A 3D scan of the site from the SiteScape iPhone app (LiDAR), saved as a PLY point cloud, brought into the 3D view so a
 * technician sees the site as it is and ties each machine on his route to its spot in the scan.
 *
 *   AceScan.read(file, { budget, onProgress })  -> Promise<{ pos, col, total, kept, voxel, hasColor, hasNormals, format, warnings, ms }>
 *        Reads a PLY (ascii, binary little or big endian) from a File/Blob (iPhone Files app) or bytes, in 4 MB slices so a 50 MB
 *        file never sits in memory whole, and thins it on the way to about `budget` points (300,000) with a voxel grid, so dense
 *        and sparse parts keep the same spacing. pos: Float32Array x,y,z as in the file; col: Uint8Array r,g,b or null.
 *        Anything that isn't a PLY is turned away with a plain message (err.plain); E57 gets its own.
 *   AceScan.unitCheck(pos)                       -> { ext, ask: ''|'big'|'small' }: a scan more than 2 km or less than 0.5 m across
 *        is asked about (millimetres, or a file that isn't a site).
 *   AceScan.detectUp(pos, unit)                  -> { up:'y'|'z', sign:1|-1, floor, score }: the up axis is the one with a dominant
 *        flat band (the floor); most points sit above the floor. flipUp(meta, pos) turns it the other way up.
 *   AceScan.localPoint(x, y, z, meta) / toLocal(pos, meta): the file's points in the 3D view's own frame: metres, y up, floor at 0,
 *        right-handed (x east-ish, z south-ish until lined up).
 *   AceScan.solve(pairs, fitScale)               -> { theta, s, tx, tz, rms, worst, scale, n }: turn and shift (and size, if asked)
 *        that carry scan spots (local x,z) onto map spots (3D view x,z) from two or more machines, least squares.
 *   AceScan.fitOf(meta, pos, mapPos)             -> the fit for a site: from the tied machines that have pins; with fewer than two
 *        pinned machines on the whole site, the scan itself is the map (free: true). null while it still needs its two machines.
 *   AceScan.mapPositions(site, A, MC)            -> Map(machineId -> { x, z, placed, name }): where the 3D view stands each machine.
 *   Storage (AceStore.blobs, IndexedDB, this phone only): 'scan:<siteId>' holds the thinned points, 'scan:<siteId>:meta' the name,
 *        counts, axes, units and ties. Never in the site record, so the site file, site link and backups leave it out.
 *        save(A, siteId, pts, meta), loadMeta(A, siteId), loadPoints(A, siteId), remove(A, siteId), tie/untie/resetTies(meta, ...).
 *   AceScan.pointLayer(gl)                       -> draws the points (gl.POINTS, one static buffer) and tap marks.
 *   AceScan.hook3D(ctx)                          -> what the 3D view needs: the scan under the machines, tied machines at their scan
 *        spots, and the Site scan panel.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.AceScan = factory(root);
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function (G) {
  'use strict';
  const BUDGET = 300000, CHUNK = 4 << 20, HEADER_MAX = 65536;
  const NOTE = 'The scan stays on this phone; send the PLY file itself to move it.';
  const TYPES = { char: 'i8', int8: 'i8', uchar: 'u8', uint8: 'u8', short: 'i16', int16: 'i16', ushort: 'u16', uint16: 'u16',
    int: 'i32', int32: 'i32', uint: 'u32', uint32: 'u32', float: 'f32', float32: 'f32', double: 'f64', float64: 'f64' };
  const SIZE = { i8: 1, u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, f32: 4, f64: 8 };
  const fail = (msg, code) => { const e = new Error(msg); e.plain = true; e.code = code || 'bad'; return e; };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const num = (v, d) => { v = +v; return isFinite(v) ? v : d; };

  // ---------------------------------------------------------------- reading a file in slices
  function blobBytes(b) {
    if (typeof b.arrayBuffer === 'function') return b.arrayBuffer().then(a => new Uint8Array(a));
    return new Promise((res, rej) => { const r = new G.FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.onerror = () => rej(r.error); r.readAsArrayBuffer(b); });
  }
  function source(x, name) {
    if (x && ArrayBuffer.isView(x)) { const u8 = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); return { size: u8.length, name: name || '', read: (s, e) => Promise.resolve(u8.subarray(s, Math.min(e, u8.length))) }; }
    if (x instanceof ArrayBuffer) return source(new Uint8Array(x), name);
    if (x && typeof x.slice === 'function' && typeof x.size === 'number') return { size: x.size, name: name || x.name || '', read: (s, e) => blobBytes(x.slice(s, e)) };
    throw fail('No file to read.');
  }
  function latin1(u8) { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return s; }

  // What kind of file this is, from its first bytes (and its name when the bytes don't say).
  function sniff(head, name) {
    const t = latin1(head.subarray(0, 16)), n = String(name || '').toLowerCase();
    if (/^ply[ \t]*\r?\n/.test(t)) return 'ply';
    if (t.startsWith('ASTM-E57') || /\.e57$/.test(n)) return 'e57';
    if (t.startsWith('LASF') || /\.la[sz]$/.test(n)) return 'las';
    return 'other';
  }
  const WHY = {
    e57: 'E57 isn\'t read yet; export PLY from SiteScape, or convert to PLY on a computer.',
    las: 'LAS isn\'t read yet; export PLY from SiteScape, or convert to PLY on a computer.',
    other: 'That isn\'t a PLY scan. In SiteScape, export the scan as PLY and choose that file.'
  };

  // The PLY header: format, elements and their properties, where the data starts.
  function parseHeader(bytes) {
    const txt = latin1(bytes.subarray(0, Math.min(bytes.length, HEADER_MAX)));
    if (!/^ply[ \t]*\r?\n/.test(txt)) throw fail(WHY.other, 'notply');
    const end = /(?:^|\n)end_header[ \t]*(\r\n|\n|\r)/.exec(txt);
    if (!end) throw fail('The PLY header never ends; the file may be cut short.', 'header');
    const lines = txt.slice(0, end.index).split(/\r\n|\r|\n/), elements = [], comments = [];
    let format = '', cur = null;
    for (const raw of lines) {
      const t = raw.trim().split(/\s+/); if (!t[0]) continue;
      if (t[0] === 'format') format = t[1];
      else if (t[0] === 'comment' || t[0] === 'obj_info') comments.push(raw.trim().slice(t[0].length + 1).slice(0, 200));
      else if (t[0] === 'element') { cur = { name: t[1], count: parseInt(t[2], 10), props: [] }; if (!(cur.count >= 0)) throw fail('The PLY header has a bad count.', 'header'); elements.push(cur); }
      else if (t[0] === 'property') {
        if (!cur) throw fail('The PLY header lists a property before its element.', 'header');
        if (t[1] === 'list') { const ct = TYPES[t[2]], it = TYPES[t[3]]; if (!ct || !it) throw fail('The PLY header has a type this app doesn\'t know: ' + t[2] + '.', 'header'); cur.props.push({ name: t[4], list: true, ct, type: it }); }
        else { const ty = TYPES[t[1]]; if (!ty) throw fail('The PLY header has a type this app doesn\'t know: ' + t[1] + '.', 'header'); cur.props.push({ name: t[2], type: ty }); }
      }
    }
    if (!/^(ascii|binary_little_endian|binary_big_endian)$/.test(format)) throw fail('This PLY format isn\'t read: ' + (format || 'none given') + '.', 'header');
    return { format, elements, comments, dataStart: end.index + end[0].length };
  }

  // ---------------------------------------------------------------- thinning: a voxel grid that grows as points come in
  // Keeps the first point in each cube of side `vs`. While the file is small it keeps every point; once the budget fills, the cube
  // size starts and grows by a quarter at a time until the kept points drop to 70% of the budget, so coverage stays even and memory
  // stays bounded (the arrays never grow past the budget).
  function Thin(budget, withColor) {
    const cap = Math.max(1000, budget | 0); let hcap = 1; while (hcap < cap * 2) hcap <<= 1; const mask = hcap - 1;
    const P = new Float32Array(cap * 3), C = withColor ? new Uint8Array(cap * 3) : null, slot = new Int32Array(hcap), kx = new Int32Array(hcap * 3);
    let n = 0, vs = 0;
    const hash = (a, b, c) => (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    // index of the kept point in this cube, or -1 after marking where a new one goes (last probed slot in `free`)
    let free = 0;
    function find(a, b, c) { let h = hash(a, b, c); for (;;) { const v = slot[h]; if (v < 0) { free = h; return -1; } const q = h * 3; if (kx[q] === a && kx[q + 1] === b && kx[q + 2] === c) return v; h = (h + 1) & mask; } }
    function rebin(nvs) {
      vs = nvs; slot.fill(-1); let w = 0;
      for (let i = 0; i < n; i++) {
        const a = Math.floor(P[i * 3] / vs), b = Math.floor(P[i * 3 + 1] / vs), c = Math.floor(P[i * 3 + 2] / vs);
        if (find(a, b, c) >= 0) continue;
        slot[free] = w; kx[free * 3] = a; kx[free * 3 + 1] = b; kx[free * 3 + 2] = c;
        if (w !== i) { P[w * 3] = P[i * 3]; P[w * 3 + 1] = P[i * 3 + 1]; P[w * 3 + 2] = P[i * 3 + 2]; if (C) { C[w * 3] = C[i * 3]; C[w * 3 + 1] = C[i * 3 + 1]; C[w * 3 + 2] = C[i * 3 + 2]; } }
        w++;
      }
      n = w;
    }
    function shrink() {
      if (!vs) { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = 0; i < n * 3; i += 3) { const x = P[i], y = P[i + 1], z = P[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
        vs = Math.max(Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 4000, 1e-6) / 1.25; }
      do rebin(vs * 1.25); while (n > cap * 0.7);
    }
    return {
      add(x, y, z, r, g, b) {
        if (vs) {
          const a = Math.floor(x / vs), bb = Math.floor(y / vs), c = Math.floor(z / vs);
          if (find(a, bb, c) >= 0) return;
          slot[free] = n; kx[free * 3] = a; kx[free * 3 + 1] = bb; kx[free * 3 + 2] = c;
        }
        const o = n * 3; P[o] = x; P[o + 1] = y; P[o + 2] = z; if (C) { C[o] = r; C[o + 1] = g; C[o + 2] = b; }
        if (++n >= cap) shrink();
      },
      get n() { return n; }, get voxel() { return vs; },
      done() { return { pos: P.slice(0, n * 3), col: C ? C.slice(0, n * 3) : null, kept: n, voxel: vs }; }
    };
  }

  // ---------------------------------------------------------------- PLY reader
  const COLOR = { r: ['red', 'r', 'diffuse_red'], g: ['green', 'g', 'diffuse_green'], b: ['blue', 'b', 'diffuse_blue'] };
  function getter(t) {
    switch (t) {
      case 'f32': return (dv, o, le) => dv.getFloat32(o, le); case 'f64': return (dv, o, le) => dv.getFloat64(o, le);
      case 'u8': return (dv, o) => dv.getUint8(o); case 'i8': return (dv, o) => dv.getInt8(o);
      case 'u16': return (dv, o, le) => dv.getUint16(o, le); case 'i16': return (dv, o, le) => dv.getInt16(o, le);
      case 'u32': return (dv, o, le) => dv.getUint32(o, le); default: return (dv, o, le) => dv.getInt32(o, le);
    }
  }
  // A colour value to 0..255: bytes as they are, 16-bit shifted down, floats from 0..1 (or already 0..255).
  const toByte = (v, t) => { if (t === 'u8') return v; if (t === 'u16') return v >> 8; if (t === 'f32' || t === 'f64') { v = v <= 1 ? v * 255 : v; } return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); };

  async function read(input, opts) {
    opts = opts || {}; const t0 = Date.now(), budget = opts.budget || BUDGET, prog = opts.onProgress || null;
    const src = source(input, opts.name);
    if (!src.size) throw fail('That file is empty.', 'empty');
    const head = await src.read(0, Math.min(src.size, HEADER_MAX)), kind = sniff(head, src.name);
    if (kind !== 'ply') throw fail(WHY[kind], kind === 'other' ? 'notply' : kind);
    const h = parseHeader(head), vi = h.elements.findIndex(e => e.name === 'vertex');
    if (vi < 0) throw fail('This PLY has no points (no vertex element).', 'nopoints');
    const V = h.elements[vi], pi = n => V.props.findIndex(p => p.name === n && !p.list), pany = ns => { for (const n of ns) { const i = pi(n); if (i >= 0) return i; } return -1; };
    const ix = pi('x'), iy = pi('y'), iz = pi('z');
    if (ix < 0 || iy < 0 || iz < 0) throw fail('This PLY has no x, y and z for its points.', 'nopoints');
    const ir = pany(COLOR.r), ig = pany(COLOR.g), ib = pany(COLOR.b), hasColor = ir >= 0 && ig >= 0 && ib >= 0;
    const hasNormals = pi('nx') >= 0 && pi('ny') >= 0 && pi('nz') >= 0;
    if (!V.count) throw fail('This PLY has no points.', 'nopoints');
    const thin = Thin(budget, hasColor), warnings = [];
    let total = 0, bad = 0;
    const put = (x, y, z, r, g, b) => { if (!(isFinite(x) && isFinite(y) && isFinite(z))) { bad++; return; } total++; thin.add(x, y, z, r, g, b); };
    const report = (at) => { if (prog) prog({ bytes: at, size: src.size, points: total, kept: thin.n, of: V.count }); };

    if (h.format === 'ascii') {
      let skip = 0; for (let i = 0; i < vi; i++) skip += h.elements[i].count;
      const hasList = V.props.some(p => p.list), dec = new TextDecoder('utf-8');
      let pos = h.dataStart, rest = '', left = V.count;
      const tr = hasColor ? [V.props[ir].type, V.props[ig].type, V.props[ib].type] : null;
      while (left > 0 && pos < src.size) {
        const bytes = await src.read(pos, pos + CHUNK); pos += bytes.length; if (!bytes.length) break;
        const last = pos >= src.size, txt = rest + dec.decode(bytes, { stream: !last }), lines = txt.split('\n');
        rest = last ? '' : lines.pop();
        for (let k = 0; k < lines.length && left > 0; k++) {
          const L = lines[k].trim(); if (!L) continue;
          if (skip > 0) { skip--; continue; }
          let t = L.split(/\s+/), v = t;
          if (hasList) { v = []; let j = 0; for (const p of V.props) { if (p.list) { const c = +t[j]; j += 1 + (c > 0 ? c : 0); v.push(null); } else v.push(t[j++]); } }
          left--;
          put(+v[ix], +v[iy], +v[iz], hasColor ? toByte(+v[ir], tr[0]) : 0, hasColor ? toByte(+v[ig], tr[1]) : 0, hasColor ? toByte(+v[ib], tr[2]) : 0);
        }
        report(pos); await tick();
      }
      if (left > 0) warnings.push(`The file ends early: ${V.count - left} of ${V.count} points read.`);
    } else {
      if (V.props.some(p => p.list)) throw fail('This PLY keeps lists with each point; that isn\'t read yet. Export it again as a plain point cloud.', 'layout');
      let skipBytes = 0;
      for (let i = 0; i < vi; i++) { const e = h.elements[i]; if (e.props.some(p => p.list)) throw fail('This PLY has faces before its points; that isn\'t read yet. Export it again as a point cloud.', 'layout'); skipBytes += e.count * e.props.reduce((s, p) => s + SIZE[p.type], 0); }
      const off = [], le = h.format === 'binary_little_endian'; let stride = 0;
      V.props.forEach(p => { off.push(stride); stride += SIZE[p.type]; });
      const gx = getter(V.props[ix].type), gy = getter(V.props[iy].type), gz = getter(V.props[iz].type), ox = off[ix], oy = off[iy], oz = off[iz];
      const tr = hasColor ? V.props[ir].type : '', tg = hasColor ? V.props[ig].type : '', tb = hasColor ? V.props[ib].type : '';
      const gr = hasColor ? getter(tr) : null, gg = hasColor ? getter(tg) : null, gb = hasColor ? getter(tb) : null, or = off[ir], og = off[ig], ob = off[ib];
      const per = Math.max(1, Math.floor(CHUNK / stride));
      let pos = h.dataStart + skipBytes, left = V.count, got = 0;
      while (left > 0) {
        const k = Math.min(per, left), bytes = await src.read(pos, pos + k * stride), m = Math.floor(bytes.length / stride);
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        for (let i = 0, o = 0; i < m; i++, o += stride) {
          if (hasColor) put(gx(dv, o + ox, le), gy(dv, o + oy, le), gz(dv, o + oz, le), toByte(gr(dv, o + or, le), tr), toByte(gg(dv, o + og, le), tg), toByte(gb(dv, o + ob, le), tb));
          else put(gx(dv, o + ox, le), gy(dv, o + oy, le), gz(dv, o + oz, le), 0, 0, 0);
        }
        got += m; pos += k * stride; left -= k;
        report(Math.min(pos, src.size));
        if (m < k) { warnings.push(`The file ends early: ${got} of ${V.count} points read.`); break; }
        await tick();
      }
    }
    if (bad) warnings.push(`${bad} ${bad === 1 ? 'point was' : 'points were'} left out (not a number).`);
    if (!total) throw fail('No usable points in this PLY.', 'nopoints');
    const out = thin.done();
    return Object.assign(out, { total, hasColor, hasNormals, format: h.format, count: V.count, comments: h.comments, warnings, bytes: src.size, ms: Date.now() - t0 });
  }

  // ---------------------------------------------------------------- units and which way is up
  // Up to `max` points, evenly spread through the list (so a huge list costs little).
  function sampleIdx(n, max) { const k = Math.max(1, Math.ceil(n / max)), out = []; for (let i = 0; i < n; i += k) out.push(i); return out; }
  function quant(vals, q) { const a = Float64Array.from(vals).sort(); if (!a.length) return 0; return a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))]; }
  function extentOf(pos, unit) {
    unit = unit || 1; const n = pos.length / 3, idx = sampleIdx(n, 40000), r = [];
    for (let a = 0; a < 3; a++) { const v = idx.map(i => pos[i * 3 + a] * unit); r.push([quant(v, 0.005), quant(v, 0.995)]); }
    return { lo: r.map(x => x[0]), hi: r.map(x => x[1]), size: r.map(x => x[1] - x[0]) };
  }
  function unitCheck(pos) {
    const e = extentOf(pos), ext = Math.max(e.size[0], e.size[1], e.size[2]);
    return { ext, ask: ext > 2000 ? 'big' : ext < 0.5 ? 'small' : '' };
  }
  const UNITS = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 };
  const UNIT_NAME = { m: 'metres', cm: 'centimetres', mm: 'millimetres', ft: 'feet', in: 'inches' };

  // The densest band about 10 cm thick among the heights below their median: the floor (its mean height).
  function floorOf(h) {
    if (!h.length) return { at: 0, frac: 0 };
    const lo = quant(h, 0.002), med = quant(h, 0.5), hi = quant(h, 0.998), range = Math.max(hi - lo, 1e-6);
    const bin = Math.max(0.05, range / 4000), nb = Math.ceil(range / bin) + 1, cnt = new Float64Array(nb), sum = new Float64Array(nb);
    for (const v of h) { if (v < lo || v > hi) continue; const b = Math.floor((v - lo) / bin); cnt[b]++; sum[b] += v; }
    let best = -1, bc = 0; const top = Math.min(nb - 1, Math.floor((med - lo) / bin) + 1);
    for (let b = 0; b <= top; b++) { const c = cnt[b] + (b + 1 < nb ? cnt[b + 1] : 0); if (c > bc) { bc = c; best = b; } }
    if (best < 0) return { at: lo, frac: 0 };
    const c2 = cnt[best] + (best + 1 < nb ? cnt[best + 1] : 0), s2 = sum[best] + (best + 1 < nb ? sum[best + 1] : 0);
    return { at: c2 ? s2 / c2 : lo + best * bin, frac: bc / h.length };
  }
  // The densest flat band anywhere along one axis (how strongly that axis looks like "up").
  function bandOf(h) {
    const lo = quant(h, 0.002), hi = quant(h, 0.998), range = Math.max(hi - lo, 1e-6), bin = Math.max(0.05, range / 4000), nb = Math.ceil(range / bin) + 1, cnt = new Float64Array(nb), sum = new Float64Array(nb);
    for (const v of h) { if (v < lo || v > hi) continue; const b = Math.floor((v - lo) / bin); cnt[b]++; sum[b] += v; }
    let best = 0, bc = 0; for (let b = 0; b < nb; b++) { const c = cnt[b] + (b + 1 < nb ? cnt[b + 1] : 0); if (c > bc) { bc = c; best = b; } }
    const c2 = cnt[best] + (best + 1 < nb ? cnt[best + 1] : 0), s2 = sum[best] + (best + 1 < nb ? sum[best + 1] : 0);
    return { at: c2 ? s2 / c2 : lo, frac: bc / h.length, med: quant(h, 0.5) };
  }
  const heightsOf = (pos, up, sign, unit) => { const a = up === 'z' ? 2 : 1, idx = sampleIdx(pos.length / 3, 60000), out = new Float64Array(idx.length); idx.forEach((i, k) => { out[k] = sign * pos[i * 3 + a] * unit; }); return out; };
  function detectUp(pos, unit) {
    unit = unit || 1;
    const by = bandOf(heightsOf(pos, 'y', 1, unit)), bz = bandOf(heightsOf(pos, 'z', 1, unit));
    const up = bz.frac > by.frac * 1.15 ? 'z' : 'y', b = up === 'z' ? bz : by, sign = b.at <= b.med ? 1 : -1;
    return { up, sign, floor: floorOf(heightsOf(pos, up, sign, unit)).at, score: { y: +by.frac.toFixed(4), z: +bz.frac.toFixed(4) } };
  }
  // One tap: the other way up. The floor stays the same flat band (the densest one), now seen from its other side.
  function flipUp(meta, pos) { const a = meta.axes, sign = -a.sign; meta.axes = { up: a.up, sign, floor: bandOf(heightsOf(pos, a.up, sign, meta.unit || 1)).at, score: a.score, flipped: !a.flipped }; return meta.axes; }
  // Same turn, other axis (Y-up or Z-up), for a file detection got wrong both ways.
  function swapUp(meta, pos) { const up = meta.axes.up === 'z' ? 'y' : 'z'; meta.axes = { up, sign: 1, floor: floorOf(heightsOf(pos, up, 1, meta.unit || 1)).at, score: meta.axes.score }; return meta.axes; }

  // The file's point in the 3D view's frame: metres, y up, floor at 0, right-handed (turning, never mirroring).
  function localPoint(x, y, z, meta) {
    const u = meta.unit || 1, a = meta.axes || { up: 'y', sign: 1, floor: 0 }, f = a.floor || 0;
    if (a.up === 'z') return a.sign > 0 ? [x * u, z * u - f, -y * u] : [x * u, -z * u - f, y * u];
    return a.sign > 0 ? [x * u, y * u - f, z * u] : [x * u, -y * u - f, -z * u];
  }
  function toLocal(pos, meta) {
    const n = pos.length / 3, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const p = localPoint(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], meta); out[i * 3] = p[0]; out[i * 3 + 1] = p[1]; out[i * 3 + 2] = p[2]; }
    return out;
  }
  // Centre and half-size of the local points on the ground (x,z), and how tall.
  function localBounds(loc) {
    const e = extentOf(loc); return { cx: (e.lo[0] + e.hi[0]) / 2, cz: (e.lo[2] + e.hi[2]) / 2, rx: e.size[0] / 2, rz: e.size[2] / 2, r: Math.max(e.size[0], e.size[2]) / 2, top: e.hi[1], lo: e.lo, hi: e.hi };
  }
  // About how far apart the kept points are on the ground (for the size each point is drawn at).
  function spacing(meta, loc) { if (meta.voxel) return meta.voxel * (meta.unit || 1); const b = localBounds(loc), n = loc.length / 3; return Math.max(0.01, Math.sqrt(Math.max(1, 4 * b.rx * b.rz) / Math.max(1, n))); }

  // ---------------------------------------------------------------- lining up with the map
  // pairs: [{ id, s:[x,z] scan (local), m:[x,z] map (3D view) }]. Rigid turn + shift by least squares; with fitScale, a size too.
  function solve(pairs, fitScale) {
    const P = (pairs || []).filter(p => p && p.s && p.m && isFinite(p.s[0]) && isFinite(p.s[1]) && isFinite(p.m[0]) && isFinite(p.m[1]));
    if (P.length < 2) return null;
    let sx = 0, sz = 0, mx = 0, mz = 0; P.forEach(p => { sx += p.s[0]; sz += p.s[1]; mx += p.m[0]; mz += p.m[1]; });
    sx /= P.length; sz /= P.length; mx /= P.length; mz /= P.length;
    let a = 0, b = 0, ss = 0, mm = 0;
    P.forEach(p => { const dx = p.s[0] - sx, dz = p.s[1] - sz, ex = p.m[0] - mx, ez = p.m[1] - mz; a += dx * ex + dz * ez; b += dx * ez - dz * ex; ss += dx * dx + dz * dz; mm += ex * ex + ez * ez; });
    if (ss < 1e-6 || mm < 1e-6) return null;                                       // both taps on the same spot
    const theta = Math.atan2(b, a), scale = Math.hypot(a, b) / ss, s = fitScale ? scale : 1, c = Math.cos(theta), sn = Math.sin(theta);
    const tx = mx - s * (c * sx - sn * sz), tz = mz - s * (sn * sx + c * sz);
    const fit = { theta, s, tx, tz, n: P.length, scale, fitScale: !!fitScale };
    let e2 = 0, worst = null; fit.errs = {};
    P.forEach(p => { const q = mapXZ(fit, p.s[0], p.s[1]), e = Math.hypot(q[0] - p.m[0], q[1] - p.m[1]); e2 += e * e; fit.errs[p.id] = e; if (!worst || e > worst.err) worst = { id: p.id, err: e }; });
    fit.rms = Math.sqrt(e2 / P.length); fit.worst = worst;
    return fit;
  }
  function mapXZ(fit, x, z) { const c = Math.cos(fit.theta), sn = Math.sin(fit.theta), s = fit.s; return [s * (c * x - sn * z) + fit.tx, s * (sn * x + c * z) + fit.tz]; }
  // Column-major 4x4 for WebGL: scan (local) to the 3D view.
  function matrix(fit) { const c = Math.cos(fit.theta), sn = Math.sin(fit.theta), s = fit.s; return new Float32Array([s * c, 0, s * sn, 0, 0, s, 0, 0, -s * sn, 0, s * c, 0, fit.tx, 0, fit.tz, 1]); }

  // Where the 3D view stands each machine (the same rule as app/sitemap/3d.html): aerial pins in metres from the map's anchor,
  // picture pins on a 200 m wide copy of the picture (not to scale).
  function mapPositions(site, A, MC) {
    const out = new Map(), map = (site && site.map) || {}, kind = map.kind === 'aerial' ? 'aerial' : map.kind ? 'picture' : '';
    let j = null; try { j = MC.exportSiteMap(site, A); } catch (e) { j = null; }
    const asp = kind === 'picture' && map.w && map.h ? (+map.h / +map.w || 1) : 1;
    ((j && j.assets) || []).forEach(a => {
      let x = a.x, z = a.z, placed = !a.unplaced;
      if (kind === 'picture') { placed = !!a.pic; if (a.pic) { x = (a.pic.x - 0.5) * 200; z = (a.pic.y - 0.5) * 200 * asp; } }
      out.set(String(a.aceId), { x, z, placed, name: a.name });
    });
    out.kind = kind; return out;
  }
  const mapToScale = site => !!(site && site.map && site.map.kind === 'aerial');

  // The pairs for a site: each tied machine that has a pin. Machines deleted since are left out.
  function pairsOf(meta, mapPos) {
    const out = [], ties = (meta && meta.ties) || {};
    Object.keys(ties).forEach(id => { const t = ties[id], m = mapPos.get(String(id)); if (!t || !Array.isArray(t.p) || !m || !m.placed) return; const l = localPoint(t.p[0], t.p[1], t.p[2], meta); out.push({ id, s: [l[0], l[2]], m: [m.x, m.z] }); });
    return out;
  }
  const pinnedCount = mapPos => { let n = 0; mapPos.forEach(v => { if (v.placed) n++; }); return n; };
  // The fit for this site, or null while it waits for its two machines. With fewer than two pins on the whole site the scan is
  // the map: it is centred where the machines would stand and the tied machines stand at their scan spots.
  function fitOf(meta, loc, mapPos) {
    if (!meta) return null;
    if (pinnedCount(mapPos) < 2) { const b = localBounds(loc); return { theta: 0, s: 1, tx: -b.cx, tz: -b.cz, n: 0, rms: 0, free: true, scale: 1, errs: {} }; }
    return solve(pairsOf(meta, mapPos), !!meta.fitScale);
  }

  // ---------------------------------------------------------------- ties (pure; the caller saves the meta)
  function tie(meta, machineId, p) { meta.ties = isObj(meta.ties) ? meta.ties : {}; meta.ties[String(machineId)] = { p: [+p[0], +p[1], +p[2]], t: Date.now() }; return meta; }
  function untie(meta, machineId) { if (isObj(meta.ties)) delete meta.ties[String(machineId)]; return meta; }
  function resetTies(meta) { meta.ties = {}; return meta; }
  // Ties of machines that still exist on the site.
  function liveTies(meta, site) { const ids = new Set(((site && site.machines) || []).map(m => String(m.id))), out = {}; Object.keys((meta && meta.ties) || {}).forEach(k => { if (ids.has(k)) out[k] = meta.ties[k]; }); return out; }

  // ---------------------------------------------------------------- storage: this phone only
  const keyOf = id => 'scan:' + id, metaKey = id => 'scan:' + id + ':meta';
  function newMeta(res, name, unitKey, axes) {
    return { v: 1, name: String(name || 'Site scan').replace(/\.[a-z0-9]{2,4}$/i, '').slice(0, 80) || 'Site scan', date: Date.now(), total: res.total, kept: res.kept, voxel: res.voxel,
      hasColor: !!res.hasColor, format: res.format, bytes: res.bytes, unitKey: unitKey || 'm', unit: UNITS[unitKey || 'm'], axes, fitScale: false, ties: {}, show: true };
  }
  async function save(A, siteId, pts, meta) { await A.blobs.put(keyOf(siteId), { v: 1, pos: pts.pos, col: pts.col || null }); await A.blobs.put(metaKey(siteId), meta); return meta; }
  const saveMeta = (A, siteId, meta) => A.blobs.put(metaKey(siteId), meta);
  async function loadMeta(A, siteId) { try { const m = await A.blobs.get(metaKey(siteId)); return isObj(m) && m.v === 1 ? m : null; } catch (e) { return null; } }
  async function loadPoints(A, siteId) { try { const d = await A.blobs.get(keyOf(siteId)); return d && d.pos && d.pos.length ? { pos: d.pos instanceof Float32Array ? d.pos : new Float32Array(d.pos), col: d.col ? (d.col instanceof Uint8Array ? d.col : new Uint8Array(d.col)) : null } : null; } catch (e) { return null; } }
  // Only the scan's own two entries: readings, recordings and pictures stay.
  async function remove(A, siteId) { await A.blobs.del(keyOf(siteId)); await A.blobs.del(metaKey(siteId)); }

  // ---------------------------------------------------------------- drawing
  const M4 = {
    persp(f, a, n, fa) { const t = 1 / Math.tan(f / 2), q = 1 / (n - fa); return new Float32Array([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (fa + n) * q, -1, 0, 0, 2 * fa * n * q, 0]); },
    look(e, c) { const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], nr = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
      const z = nr(sub(e, c)), x = nr(cr([0, 1, 0], z)), y = cr(z, x);
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]), -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]), -(z[0] * e[0] + z[1] * e[1] + z[2] * e[2]), 1]); },
    mul(a, b) { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; },
    I: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  };
  // Grey by height when the scan has no colour, so walls and machines still read.
  function colours(loc, col) {
    const n = loc.length / 3, out = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      if (col) { out[i * 4] = col[i * 3]; out[i * 4 + 1] = col[i * 3 + 1]; out[i * 4 + 2] = col[i * 3 + 2]; }
      else { const k = Math.max(0, Math.min(1, loc[i * 3 + 1] / 5)), g = 95 + k * 120; out[i * 4] = g * 0.92; out[i * 4 + 1] = g * 0.97; out[i * 4 + 2] = g; }
      out[i * 4 + 3] = 255;
    }
    return out;
  }
  function pointLayer(gl) {
    const VS = 'attribute vec3 aP;attribute vec4 aC;uniform mat4 uVP;uniform mat4 uM;uniform vec3 uEye;uniform float uK;uniform float uMin;uniform float uMax;uniform float uFogD;varying vec4 vC;varying float vF;' +
      'void main(){vec4 w=uM*vec4(aP,1.0);gl_Position=uVP*w;float d=max(length(w.xyz-uEye),0.1);gl_PointSize=clamp(uK/d,uMin,uMax);vC=aC;vF=1.0-exp(-pow(d*uFogD,2.0));}';
    const FS = 'precision mediump float;uniform vec3 uFog;uniform vec4 uTint;uniform float uDim;varying vec4 vC;varying float vF;void main(){vec3 c=mix(vC.rgb,uTint.rgb,uTint.a)*uDim;gl_FragColor=vec4(mix(c,uFog,vF),1.0);}';
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.bindAttribLocation(prog, 0, 'aP'); gl.bindAttribLocation(prog, 1, 'aC'); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const U = {}; ['uVP', 'uM', 'uEye', 'uK', 'uMin', 'uMax', 'uFogD', 'uFog', 'uTint', 'uDim'].forEach(k => { U[k] = gl.getUniformLocation(prog, k); });
    const buf = gl.createBuffer(), mbuf = gl.createBuffer(); let count = 0;
    const L = {
      get count() { return count; },
      // One static buffer: x,y,z as floats and r,g,b,a as bytes, 16 bytes a point.
      upload(loc, col) {
        const n = loc.length / 3, ab = new ArrayBuffer(n * 16), f = new Float32Array(ab), u = new Uint8Array(ab), c = colours(loc, col);
        for (let i = 0; i < n; i++) { f[i * 4] = loc[i * 3]; f[i * 4 + 1] = loc[i * 3 + 1]; f[i * 4 + 2] = loc[i * 3 + 2]; u.set(c.subarray(i * 4, i * 4 + 4), i * 16 + 12); }
        gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, ab, gl.STATIC_DRAW); count = n;
      },
      // o: { M, eye, k (point size factor: spacing x focal length in pixels), max (pixels), fogD, fog:[r,g,b], dim }
      draw(VP, o) { if (!count) return false; return run(buf, count, VP, o, [0, 0, 0, 0]); },
      // Tap marks: a few bigger points in one colour each (pts: [[x,y,z,r,g,b], ...] in the same frame as the scan).
      marks(VP, o, pts, size) {
        if (!pts || !pts.length) return false; const ab = new ArrayBuffer(pts.length * 16), f = new Float32Array(ab), u = new Uint8Array(ab);
        pts.forEach((p, i) => { f[i * 4] = p[0]; f[i * 4 + 1] = p[1]; f[i * 4 + 2] = p[2]; u[i * 16 + 12] = p[3]; u[i * 16 + 13] = p[4]; u[i * 16 + 14] = p[5]; u[i * 16 + 15] = 255; });
        gl.bindBuffer(gl.ARRAY_BUFFER, mbuf); gl.bufferData(gl.ARRAY_BUFFER, ab, gl.DYNAMIC_DRAW);
        return run(mbuf, pts.length, VP, Object.assign({}, o, { k: 0, min: size, max: size, fogD: 0, dim: 1 }), [0, 0, 0, 0], true);
      },
      free() { try { gl.deleteBuffer(buf); gl.deleteBuffer(mbuf); gl.deleteProgram(prog); } catch (e) { /* context gone */ } count = 0; }
    };
    // Draws with its own program and hands the page's program back, so the page's own drawing carries on as before.
    function run(b, n, VP, o, tint, noDepth) {
      const prev = gl.getParameter(gl.CURRENT_PROGRAM), en1 = gl.getVertexAttrib(1, gl.VERTEX_ATTRIB_ARRAY_ENABLED), en0 = gl.getVertexAttrib(0, gl.VERTEX_ATTRIB_ARRAY_ENABLED);
      gl.useProgram(prog); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 16, 12);
      gl.uniformMatrix4fv(U.uVP, false, VP); gl.uniformMatrix4fv(U.uM, false, o.M || M4.I()); gl.uniform3fv(U.uEye, o.eye || [0, 0, 0]);
      gl.uniform1f(U.uK, o.k || 0); gl.uniform1f(U.uMin, o.min || 1); gl.uniform1f(U.uMax, o.max || 6); gl.uniform1f(U.uFogD, o.fogD || 0);
      gl.uniform3fv(U.uFog, o.fog || [0.118, 0.129, 0.137]); gl.uniform4fv(U.uTint, tint); gl.uniform1f(U.uDim, o.dim == null ? 1 : o.dim);
      if (noDepth) gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.POINTS, 0, n);
      if (noDepth) gl.enable(gl.DEPTH_TEST);
      if (!en0) gl.disableVertexAttribArray(0); if (!en1) gl.disableVertexAttribArray(1);
      gl.useProgram(prev); return true;
    }
    return L;
  }
  // The nearest kept point under a tap: of the points within `r` pixels, the closest to the eye, then the one nearest the finger
  // among those on that same surface (within half a metre behind it). loc: local points; VP: the view; W,H: CSS pixels.
  function pick(loc, VP, W, H, px, py, r, M) {
    r = r || 14; const m = M ? M4.mul(VP, M) : VP, n = loc.length / 3; let best = -1, bw = Infinity; const near = [];
    for (let i = 0; i < n; i++) {
      const x = loc[i * 3], y = loc[i * 3 + 1], z = loc[i * 3 + 2], w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w <= 0.05) continue;
      const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * W, sy = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * H;
      const d = Math.hypot(sx - px, sy - py); if (d > r) continue; near.push(i, w, d); if (w < bw) { bw = w; best = i; }
    }
    if (best < 0) return -1; let bd = Infinity;
    for (let k = 0; k < near.length; k += 3) if (near[k + 1] <= bw + 0.5 && near[k + 2] < bd) { bd = near[k + 2]; best = near[k]; }
    return best;
  }
  function project(VP, W, H, x, y, z) { const m = VP, w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w <= 0.05) return null; return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * W, y: (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * H, w }; }

  // ---------------------------------------------------------------- words
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmtN = n => Math.round(n).toLocaleString('en-US');
  const fmtM = m => (m < 0.095 ? Math.round(m * 100) + ' cm' : m < 10 ? m.toFixed(1) + ' m' : Math.round(m) + ' m');
  const fmtDate = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  // How well the tied machines agree, in the scan's own metres. Two machines with the size fitted always agree exactly, so that
  // says nothing: a third machine with a pin is the check.
  function offText(fit) {
    if (!fit || fit.free) return '';
    if (fit.n === 2 && fit.fitScale) return 'a third machine with a pin checks it';
    const m = fit.rms / (fit.s || 1); return m < 0.05 ? 'off by under 5 cm' : 'off by about ' + fmtM(m);
  }
  // One line for where the lining up stands.
  function status(meta, fit, site, mapPos) {
    const ties = liveTies(meta, site), n = Object.keys(ties).length, tied = n ? `${n} ${n === 1 ? 'machine' : 'machines'} tied.` : 'No machines tied yet.';
    if (fit && fit.free) return `No pins on the map yet, so the scan is the map. ${tied}`;
    if (!fit) return `Not lined up yet: tie two machines that have pins. ${tied}`;
    return `Lined up with ${fit.n} ${fit.n === 1 ? 'machine' : 'machines'}, ${offText(fit)}. ${tied}` + (mapPos && mapPos.kind === 'picture' ? ' The site drawing isn\'t to scale, so the scan is sized to fit it.' : '');
  }

  // ---------------------------------------------------------------- the 3D view's part (app/sitemap/3d.html)
  // ctx: { site, A, MC, gl: () => gl or null, assets: () => machines in the scene, open(mode, html, bind), close(), toast(msg),
  //        kick(), moved(), showBtn: element or null, href: link to the scan page }
  function hook3D(ctx) {
    let meta = null, fit = null, layer = null, M = null, kScale = 1, fogD = 0, shown = true, drawn = 0, orig = null, n = 0;
    const FOG = [0x1e / 255, 0x21 / 255, 0x23 / 255];
    const href = ctx.href || 'scan.html';
    function place() {
      const as = ctx.assets() || [], ties = liveTies(meta, ctx.site); orig = orig || new Map(as.map(a => [a, { x: a.x, z: a.z, unplaced: a.unplaced }]));
      if (!fit) return 0; let k = 0;
      as.forEach(a => { const t = ties[String(a.aceId)]; if (!t) return; const l = localPoint(t.p[0], t.p[1], t.p[2], meta), q = mapXZ(fit, l[0], l[2]); a.x = q[0]; a.z = q[1]; a.unplaced = false; a.scan = true; k++; });
      return k;
    }
    function unplace() { if (orig) orig.forEach((o, a) => { a.x = o.x; a.z = o.z; a.unplaced = o.unplaced; delete a.scan; }); orig = null; }
    function btn() { const b = ctx.showBtn; if (!b) return; b.hidden = !layer; b.setAttribute('aria-pressed', String(!!(layer && shown))); }
    const ready = (async () => {
      meta = await loadMeta(ctx.A, ctx.site.id); if (!meta) return btn();
      shown = meta.show !== false;
      const pts = await loadPoints(ctx.A, ctx.site.id); if (!pts) { meta = null; return btn(); }
      const loc = toLocal(pts.pos, meta), mp = mapPositions(ctx.site, ctx.A, ctx.MC); n = loc.length / 3;
      fit = fitOf(meta, loc, mp);
      if (fit) {
        place(); const gl = ctx.gl && ctx.gl();
        if (gl) { try { layer = pointLayer(gl); layer.upload(loc, pts.col); M = matrix(fit); kScale = 1.4 * spacing(meta, loc) * fit.s; const b = localBounds(loc); fogD = 1 / (Math.max(b.r * fit.s, 20) * 3.2); } catch (e) { layer = null; } }
      }
      btn(); if (ctx.moved) ctx.moved(); if (ctx.kick) ctx.kick();
    })().catch(() => { btn(); });
    const api = {
      ready,
      // In the 3D view's render, after the ground: the scan under the machines. focal: pixels per radian-ish (canvas height / (2 tan(fov/2))).
      draw(VP, eye, focal) {
        if (!layer || !shown) return false; drawn++;
        const dpr = (G && G.devicePixelRatio) || 1;
        return layer.draw(VP, { M, eye, k: kScale * focal, min: 1, max: 3 * Math.min(dpr, 2), fogD, fog: FOG, dim: 0.9 });
      },
      toggle() { if (!layer) return false; shown = !shown; if (meta) { meta.show = shown; saveMeta(ctx.A, ctx.site.id, meta).catch(() => {}); } btn(); if (ctx.kick) ctx.kick(); return shown; },
      shown: () => !!(layer && shown),
      state: () => ({ scan: !!meta, lined: !!fit, free: !!(fit && fit.free), points: layer ? layer.count : 0, kept: meta ? meta.kept : 0, shown: !!(layer && shown), drawn, tied: meta ? Object.keys(liveTies(meta, ctx.site)).length : 0, rms: fit ? fit.rms : null }),
      panel() {
        const mp = mapPositions(ctx.site, ctx.A, ctx.MC);
        const html = !meta
          ? `<h2>Site scan</h2><p class="mut">See the site as it is: scan it with SiteScape on an iPhone or iPad with LiDAR, export a PLY file, and bring it in here. Then tap each machine in the scan to tie it to your route.</p>
             <div class="row"><a class="btn pri" id="scGo" href="${esc(href)}">Bring in a scan</a></div><p class="mut small">${esc(NOTE)}</p>`
          : `<h2>Site scan</h2><p id="scLine"><b>${esc(meta.name)}</b> · ${fmtN(meta.kept)} points · ${esc(fmtDate(meta.date))}</p>
             <p class="mut small" id="scStat">${esc(status(meta, fit, ctx.site, mp))}</p>
             <div class="row"><a class="btn pri" id="scGo" href="${esc(href)}">Tie machines</a><button class="danger" id="scRemove">Remove scan</button></div>
             <p class="mut small">${esc(NOTE)} The site file and site link leave it out.</p>`;
        ctx.open('scan', html, () => {
          const r = G.document.getElementById('scRemove'); if (!r) return;
          r.onclick = async () => {
            if (!r.dataset.arm) { r.dataset.arm = '1'; r.textContent = 'Tap again to remove the scan'; setTimeout(() => { if (r.isConnected) { delete r.dataset.arm; r.textContent = 'Remove scan'; } }, 4000); return; }
            r.disabled = true;
            try { await remove(ctx.A, ctx.site.id); } catch (e) { r.disabled = false; return ctx.toast('The scan could not be removed here. Try again.'); }
            if (layer) layer.free(); layer = null; meta = null; fit = null; unplace(); btn();
            if (ctx.moved) ctx.moved(); ctx.close(); ctx.toast('Scan removed. Readings and recordings are untouched.'); if (ctx.kick) ctx.kick();
          };
        });
      }
    };
    return api;
  }

  return { BUDGET, NOTE, UNITS, UNIT_NAME, read, parseHeader, sniff, source, Thin, unitCheck, extentOf, detectUp, flipUp, swapUp, floorOf, localPoint, toLocal, localBounds, spacing,
    solve, mapXZ, matrix, mapPositions, mapToScale, pairsOf, pinnedCount, fitOf, tie, untie, resetTies, liveTies, keyOf, metaKey, newMeta, save, saveMeta, loadMeta, loadPoints, remove,
    M4, colours, pointLayer, pick, project, status, offText, fmtN, fmtM, fmtDate, esc, hook3D };
});
