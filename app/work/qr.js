// Tiny QR code maker (byte mode, error correction M, versions 1–20: links up to ~660 characters).
// No outside library. AceQR.svg(text, { size }) -> SVG markup string (black on white, 4-module quiet zone).
// Follows ISO/IEC 18004; verified by decoding with OpenCV in tests/qr-check.py.
(function (root) {
  'use strict';
  // [blocks, total codewords, data codewords] per group, error correction level M
  const RS_M = [null,
    [1, 26, 16], [1, 44, 28], [1, 70, 44], [2, 50, 32], [2, 67, 43], [4, 43, 27], [4, 49, 31], [2, 60, 38, 2, 61, 39],
    [3, 58, 36, 2, 59, 37], [4, 69, 43, 1, 70, 44], [1, 80, 50, 4, 81, 51], [6, 58, 36, 2, 59, 37], [8, 59, 37, 1, 60, 38],
    [4, 64, 40, 5, 65, 41], [5, 65, 41, 5, 66, 42], [7, 73, 45, 3, 74, 46], [10, 74, 46, 1, 75, 47], [9, 69, 43, 4, 70, 44],
    [3, 70, 44, 11, 71, 45], [3, 67, 41, 13, 68, 42]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
    [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82],
    [6, 30, 58, 86], [6, 34, 62, 90]];

  // ---- Galois field GF(256), primitive polynomial 0x11D ----
  const EXP = new Array(512), LOG = new Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const gmul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;
  function rsGenerator(n) { let g = [1]; for (let i = 0; i < n; i++) { const ng = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= gmul(g[j], EXP[i]); } g = ng; } return g; }
  function rsRemainder(data, n) { const gen = rsGenerator(n), r = data.concat(new Array(n).fill(0));
    for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) for (let j = 0; j < gen.length; j++) r[i + j] ^= gmul(gen[j], f); }
    return r.slice(data.length); }

  const blocksOf = v => { const t = RS_M[v], out = []; for (let i = 0; i < t.length; i += 3) for (let k = 0; k < t[i]; k++) out.push({ total: t[i + 1], data: t[i + 2] }); return out; };
  const dataCapacity = v => blocksOf(v).reduce((s, b) => s + b.data, 0);
  const bch = (value, poly, bits) => { const deg = p => 31 - Math.clz32(p); let v = value << (deg(poly)); while (deg(v) >= deg(poly)) v ^= poly << (deg(v) - deg(poly)); return (value << bits) | v; };

  function encode(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let version = 0;
    for (let v = 1; v <= 20; v++) { const cc = v < 10 ? 8 : 16; if (4 + cc + bytes.length * 8 <= dataCapacity(v) * 8) { version = v; break; } }
    if (!version) throw new Error('Text too long for a QR code here');
    // bit stream: mode 0100 (byte), length, data, terminator, pad
    const bits = [], put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(bytes.length, version < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    const cap = dataCapacity(version) * 8;
    for (let i = 0; i < 4 && bits.length < cap; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let p = 0; data.length < cap / 8; p++) data.push(p % 2 ? 0x11 : 0xEC);
    // split into blocks, add error correction, interleave
    const blocks = blocksOf(version), dBlocks = [], eBlocks = []; let off = 0;
    blocks.forEach(b => { const d = data.slice(off, off + b.data); off += b.data; dBlocks.push(d); eBlocks.push(rsRemainder(d, b.total - b.data)); });
    const out = [];
    for (let i = 0; i < Math.max(...dBlocks.map(d => d.length)); i++) dBlocks.forEach(d => { if (i < d.length) out.push(d[i]); });
    for (let i = 0; i < eBlocks[0].length; i++) eBlocks.forEach(e => out.push(e[i]));
    return { version, codewords: out };
  }

  const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];

  function build(version, codewords, mask) {
    const n = version * 4 + 17, m = Array.from({ length: n }, () => new Array(n).fill(null));
    const finder = (row, col) => { for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      if (row + r < 0 || row + r >= n || col + c < 0 || col + c >= n) continue;
      m[row + r][col + c] = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6)) || (r >= 2 && r <= 4 && c >= 2 && c <= 4); } };
    finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
    const pos = ALIGN[version];
    for (const row of pos) for (const col of pos) { if (m[row][col] !== null) continue;
      for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) m[row + r][col + c] = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0); }
    for (let i = 8; i < n - 8; i++) { if (m[i][6] === null) m[i][6] = i % 2 === 0; if (m[6][i] === null) m[6][i] = i % 2 === 0; }
    // format info (level M = 00) + dark module
    const fmt = bch((0 << 3) | mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) { const b = ((fmt >> i) & 1) === 1;
      if (i < 6) m[i][8] = b; else if (i < 8) m[i + 1][8] = b; else m[n - 15 + i][8] = b;
      if (i < 8) m[8][n - i - 1] = b; else if (i < 9) m[8][15 - i] = b; else m[8][14 - i] = b; }
    m[n - 8][8] = true;
    if (version >= 7) { const vb = bch(version, 0x1F25, 12);
      for (let i = 0; i < 18; i++) { const b = ((vb >> i) & 1) === 1; m[Math.floor(i / 3)][i % 3 + n - 11] = b; m[i % 3 + n - 11][Math.floor(i / 3)] = b; } }
    // data, zig-zag from bottom right
    let inc = -1, row = n - 1, bit = 7, byte = 0; const fn = MASKS[mask];
    for (let col = n - 1; col > 0; col -= 2) { if (col === 6) col--;
      for (;;) { for (let c = 0; c < 2; c++) if (m[row][col - c] === null) {
          let dark = byte < codewords.length ? ((codewords[byte] >>> bit) & 1) === 1 : false;
          if (fn(row, col - c)) dark = !dark; m[row][col - c] = dark;
          if (--bit < 0) { byte++; bit = 7; } }
        row += inc; if (row < 0 || row >= n) { row -= inc; inc = -inc; break; } } }
    return m;
  }
  function penalty(m) {   // standard penalty rules 1–4
    const n = m.length; let p = 0, dark = 0;
    for (let r = 0; r < n; r++) for (const line of [m[r], m.map(x => x[r])]) {
      let run = 1; for (let i = 1; i <= n; i++) { if (i < n && line[i] === line[i - 1]) run++; else { if (run >= 5) p += 3 + run - 5; run = 1; } }
      const s = line.map(x => x ? 1 : 0).join('');
      for (const pat of ['10111010000', '00001011101']) { let k = s.indexOf(pat); while (k >= 0) { p += 40; k = s.indexOf(pat, k + 1); } } }
    for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const v = m[r][c]; if (v === m[r + 1][c] && v === m[r][c + 1] && v === m[r + 1][c + 1]) p += 3; }
    m.forEach(row => row.forEach(v => { if (v) dark++; }));
    p += Math.floor(Math.abs(dark * 100 / (n * n) - 50) / 5) * 10;
    return p;
  }
  function matrix(text) {
    const { version, codewords } = encode(text);
    let best = null, bestP = Infinity;
    for (let mask = 0; mask < 8; mask++) { const m = build(version, codewords, mask), p = penalty(m); if (p < bestP) { bestP = p; best = m; } }
    return best;
  }
  function svg(text, opts) {
    const m = matrix(text), n = m.length, q = 4, size = (opts && opts.size) || 240;
    let d = ''; m.forEach((row, r) => row.forEach((v, c) => { if (v) d += `M${c + q} ${r + q}h1v1h-1z`; }));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * q} ${n + 2 * q}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  const api = { matrix, svg };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.AceQR = api;
})(typeof self !== 'undefined' ? self : this);
