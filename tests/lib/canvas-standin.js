/* A stand-in for the optional "canvas" package, so the suite needs jsdom and nothing else.
 * It keeps sizes and the styles a page sets, and draws nothing: every picture it gives back is a real, blank PNG of the right size.
 * Loaded for every test file by run-all.js (node -r).
 * What a chart looks like is checked in a real browser (tests/browser), not here. */
'use strict';
const Module = require('module'), zlib = require('zlib');

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const t = Buffer.concat([Buffer.from(type, 'latin1'), data]), len = Buffer.alloc(4), sum = Buffer.alloc(4);
  len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(t)); return Buffer.concat([len, t, sum]);
}
const made = new Map();
function png(w, h) {
  const k = w + 'x' + h; if (made.has(k)) return made.get(k);
  const head = Buffer.alloc(13); head.writeUInt32BE(Math.max(1, w), 0); head.writeUInt32BE(Math.max(1, h), 4); head[8] = 8;      // 8-bit grey
  const b = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('tEXt', Buffer.from('Comment\0blank picture from tests/lib/canvas-standin.js')),
    chunk('IDAT', zlib.deflateSync(Buffer.alloc((Math.max(1, w) + 1) * Math.max(1, h)))), chunk('IEND', Buffer.alloc(0))]);
  made.set(k, b); return b;
}
const image = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const gives = {
  measureText: s => ({ width: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
  createImageData: (w, h) => typeof w === 'object' ? image(w.width, w.height) : image(w, h), getImageData: (x, y, w, h) => image(w, h),
  createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }), createPattern: () => ({}),
  getLineDash: () => [], isPointInPath: () => false
};
function context(canvas) {
  const own = { canvas };
  const style = /^(fillStyle|strokeStyle|font|textAlign|textBaseline|lineWidth|globalAlpha)$/;
  return new Proxy(own, { get: (t, k) => k in t ? t[k] : typeof k !== 'string' ? undefined : gives[k] || (style.test(k) ? '' : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
}
class Canvas {
  constructor(w, h) { this.width = w; this.height = h; }
  getContext(kind) { return kind === '2d' ? (this.g = this.g || context(this)) : null; }
  toBuffer(cb) { const b = png(this.width, this.height); if (typeof cb === 'function') { setImmediate(cb, null, b); return undefined; } return b; }
  toDataURL() { return 'data:image/png;base64,' + png(this.width, this.height).toString('base64'); }
}
class Image {
  constructor() { this.naturalWidth = this.naturalHeight = 0; }
  set src(v) { const b = Buffer.isBuffer(v) ? v : null; if (b && b.length > 24 && b.toString('latin1', 1, 4) === 'PNG') { this.naturalWidth = b.readUInt32BE(16); this.naturalHeight = b.readUInt32BE(20); } }
}
const standin = { createCanvas: (w, h) => new Canvas(w, h), Canvas, Image };

// Always used, even where the real package is installed: the same result on every computer. (The real one tries to decode
// the made-up photos some tests use, and failed hub.test.js "photo note" for that reason alone.)
const load = Module._load;
Module._load = function (name, ...rest) { return name === 'canvas' ? standin : load.call(this, name, ...rest); };
