/* The vibration recordings in a file of their own, and back (Settings, Backup). Build 3.7.
 * A backup holds every record and picture as one piece of text. Recordings are far bigger, so they go in a second file: a plain ZIP (nothing
 * squeezed) with each recording exactly as it is stored and a list.json that says which reading each one belongs to. Scans of the site go along.
 *   AceRecBackup.count(store)               { n, bytes }: what the file would hold
 *   AceRecBackup.build(store, onStep)       { blob, name, n, bytes }
 *   AceRecBackup.is(file)                   true for a ZIP
 *   AceRecBackup.restore(file, store, onStep)  { n, had, bad, orphans }: written, already here, damaged, with no reading on this phone
 * One recording is in memory at a time, both ways. Every one is checked (CRC-32) before it is written, and one already on the phone is never replaced.
 * The records themselves are not touched. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceRecBackup = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SCHEMA = 'ace-reliability-recordings/1', REC = /^(vib|vibrec|voice|scan):[\w:.-]{1,200}$/, isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const isBlob = v => !!v && typeof v === 'object' && typeof v.size === 'number' && typeof v.slice === 'function' && typeof v.type === 'string';
  const bytesOf = b => b.arrayBuffer ? b.arrayBuffer().then(a => new Uint8Array(a)) : new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.onerror = () => rej(r.error); r.readAsArrayBuffer(b); });
  const utf = s => { const u = unescape(encodeURIComponent(s)), a = new Uint8Array(u.length); for (let i = 0; i < u.length; i++) a[i] = u.charCodeAt(i); return a; };
  const text = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return decodeURIComponent(escape(s)); };
  // Made-up recordings of the sample plant come back with the sample plant itself.
  const sample = k => /^(vib|vibrec|voice|scan):demo-/.test(k);
  // A scan is kept as number lists, not as a file: how each list goes out as bytes and comes back.
  const LISTS = { Float32Array, Float64Array, Uint8Array, Uint8ClampedArray, Uint16Array, Int16Array, Uint32Array, Int32Array };
  const kindOf = a => Object.keys(LISTS).find(k => Object.prototype.toString.call(a) === '[object ' + k + ']');
  function scanOut(v) {
    const rest = {}, lists = [], parts = []; Object.keys(v).forEach(k => { const t = kindOf(v[k]); if (!t) { rest[k] = v[k]; return; } const a = new Uint8Array(v[k].buffer, v[k].byteOffset, v[k].byteLength).slice(); lists.push([k, t, a.length]); parts.push(a); });
    return { rest, lists, parts };
  }
  const scanIn = (e, b) => { const o = Object.assign({}, e.rest); let at = 0; (e.lists || []).forEach(([k, t, n]) => { if (LISTS[t]) o[k] = new LISTS[t](b.slice(at, at + n).buffer); at += n; }); return o; };
  async function keys(S) { return (await S.blobs.keys()).filter(k => typeof k === 'string' && REC.test(k) && !sample(k)).sort(); }

  async function count(S) {
    let n = 0, bytes = 0; for (const k of await keys(S)) { const v = await S.blobs.get(k); if (isBlob(v)) { n++; bytes += v.size; } else if (isObj(v)) { n++; bytes += Object.values(v).reduce((a, x) => a + (x && x.byteLength || 0), 0); } } return { n, bytes };
  }
  // ---------- out ----------
  const head = (name, crc, size) => { const nm = utf(name), b = new Uint8Array(30 + nm.length), v = new DataView(b.buffer); v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(12, 0x21, true); v.setUint32(14, crc, true); v.setUint32(18, size, true); v.setUint32(22, size, true); v.setUint16(26, nm.length, true); b.set(nm, 30); return b; };
  const entry = (name, crc, size, off) => { const nm = utf(name), b = new Uint8Array(46 + nm.length), v = new DataView(b.buffer); v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x0800, true); v.setUint16(14, 0x21, true); v.setUint32(16, crc, true); v.setUint32(20, size, true); v.setUint32(24, size, true); v.setUint16(28, nm.length, true); v.setUint32(42, off, true); b.set(nm, 46); return b; };
  async function build(S, onStep) {
    const ks = await keys(S), parts = [], dir = [], list = []; let off = 0;
    const add = (name, crc, size, data) => { if (off + size > 0xF0000000) throw new Error('The recordings are over 4 GB. Download the data one site at a time instead.'); const h = head(name, crc, size); dir.push(entry(name, crc, size, off)); parts.push(h, ...data); off += h.length + size; };
    for (let i = 0; i < ks.length; i++) {
      if (onStep) onStep(i + 1, ks.length); const k = ks[i], v = await S.blobs.get(k); if (!v) continue; const wav = isBlob(v), name = `recordings/${String(list.length + 1).padStart(5, '0')}.${wav && /wav/.test(v.type) ? 'wav' : 'bin'}`;
      if (wav) { const b = await bytesOf(v), crc = crc32(b); add(name, crc, b.length, [v]); list.push({ key: k, file: name, type: v.type, size: b.length, crc }); }      // the stored file itself goes in, not a copy of it
      else if (isObj(v)) { const o = scanOut(v), b = new Uint8Array(o.parts.reduce((a, x) => a + x.length, 0)); let at = 0; o.parts.forEach(x => { b.set(x, at); at += x.length; }); const crc = crc32(b); add(name, crc, b.length, [b]); list.push({ key: k, file: name, scan: true, rest: o.rest, lists: o.lists, size: b.length, crc }); }
    }
    const l = utf(JSON.stringify({ schema: SCHEMA, made: new Date().toISOString(), files: list })); add('list.json', crc32(l), l.length, [l]);
    const size = dir.reduce((a, d) => a + d.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer); v.setUint32(0, 0x06054b50, true); v.setUint16(8, dir.length, true); v.setUint16(10, dir.length, true); v.setUint32(12, size, true); v.setUint32(16, off, true);
    const d = new Date(), p = n => String(n).padStart(2, '0'); return { blob: new Blob([...parts, ...dir, end], { type: 'application/zip' }), name: `ace-reliability-recordings-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.zip`, n: list.length, bytes: off };
  }
  // ---------- in ----------
  async function is(file) { try { const b = await bytesOf(file.slice(0, 4)); return b[0] === 0x50 && b[1] === 0x4B; } catch (e) { return false; } }
  const NOT = 'That file isn\'t an Ace Reliability recordings file.';
  async function contents(file) {
    const tail = await bytesOf(file.slice(Math.max(0, file.size - 22))), v = new DataView(tail.buffer, tail.byteOffset); if (tail.length < 22 || v.getUint32(0, true) !== 0x06054b50) throw new Error(NOT + ' It may not have downloaded all the way.');
    const size = v.getUint32(12, true), at = v.getUint32(16, true), d = await bytesOf(file.slice(at, at + size)), dv = new DataView(d.buffer, d.byteOffset), m = new Map();
    for (let o = 0; o + 46 <= d.length && dv.getUint32(o, true) === 0x02014b50;) { const n = dv.getUint16(o + 28, true); m.set(text(d.subarray(o + 46, o + 46 + n)), { off: dv.getUint32(o + 42, true) + 30 + n, size: dv.getUint32(o + 24, true), plain: dv.getUint16(o + 10, true) === 0 }); o += 46 + n + dv.getUint16(o + 30, true) + dv.getUint16(o + 32, true); }
    return m;
  }
  async function restore(file, S, onStep) {
    const m = await contents(file), take = async n => { const e = m.get(n); return e && e.plain ? bytesOf(file.slice(e.off, e.off + e.size)) : null; };
    let l = null; try { l = JSON.parse(text(await take('list.json'))); } catch (e) { l = null; } if (!isObj(l) || l.schema !== SCHEMA || !Array.isArray(l.files)) throw new Error(NOT);
    const files = l.files.filter(f => isObj(f) && typeof f.key === 'string' && REC.test(f.key)), out = { n: 0, had: 0, bad: 0, orphans: 0 }, have = new Set(await S.blobs.keys()), known = JSON.stringify(S.sites());
    for (let i = 0; i < files.length; i++) {
      if (onStep) onStep(i + 1, files.length); const f = files[i]; if (have.has(f.key)) { out.had++; continue; }
      const b = await take(f.file); if (!b || b.length !== f.size || crc32(b) !== f.crc) { out.bad++; continue; }
      await S.blobs.put(f.key, f.scan ? scanIn(f, b) : new Blob([b], { type: /^[\w.+-]+\/[\w.+-]+$/.test(f.type || '') ? f.type : 'audio/wav' })); out.n++; if (!f.scan && !known.includes(JSON.stringify(f.key))) out.orphans++;
    }
    return out;
  }
  return { SCHEMA, count, build, is, restore, crc32 };
});
