/* AceArt: every machine type draws a thumb and a hero that parse, never share ids, hold no words, and show the right lamp. */
'use strict';
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { test, run, assert } = require('./lib/harness');
const FILE = path.join(__dirname, '..', 'app', 'shared', 'ace-art.js');
const src = fs.readFileSync(FILE, 'utf8');
const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
dom.window.eval(src);
const A = dom.window.AceArt, doc = dom.window.document;
const KEYS = 'motor cc_pump frame_pump vert_pump dd_fan belt_fan gear comp nh3 conveyor chiller vfd panel gen tower boiler dust hvac hoist lift dock tank valve other'.split(' ');
const KINDS = ['done', 'machines', 'jobs', 'parts'];
const xml = s => { const d = new dom.window.DOMParser().parseFromString(s, 'image/svg+xml'); assert.equal(d.querySelector('parsererror'), null, 'well formed: ' + s.slice(0, 120)); return d.documentElement; };
const all = () => [...KEYS.flatMap(k => [['thumb ' + k, A.thumb(k, { level: 2 })], ['hero ' + k, A.hero(k, { level: 3 })]]), ['scene', A.scene()], ...KINDS.map(k => ['empty ' + k, A.empty(k)])];
const strip = s => s.replace(/aa[0-9a-z]+-/g, '#-');
const sheet = () => doc.querySelectorAll('[data-aa="shared"]');

test('types lists every machine key', () => assert.deepEqual([...A.types].sort(), KEYS.slice().sort()));
test('all drawings are well formed SVG with only finite numbers', () => all().forEach(([n, s]) => {
  const e = xml(s); assert.equal(e.tagName, 'svg', n); assert.equal(e.getAttribute('aria-hidden'), 'true', n);
  assert.ok(!/NaN|undefined|null|Infinity|\[object/.test(s), n + ' has a bad value');
}));
test('view boxes match the contract', () => {
  assert.equal(xml(A.thumb('motor', {})).getAttribute('viewBox'), '0 0 96 96');
  assert.equal(xml(A.hero('motor', {})).getAttribute('viewBox'), '0 0 520 300');
  assert.equal(xml(A.scene()).getAttribute('viewBox'), '0 0 720 300');
  assert.equal(xml(A.thumb('motor', { size: 40 })).getAttribute('width'), '40');
  assert.equal(xml(A.thumb('motor')).getAttribute('width'), '56');
});
test('ids are unique across drawings on one page, and every url(#id) points at one', () => {
  const host = doc.createElement('div'); host.innerHTML = all().concat(all(), KEYS.map(k => ['full ' + k, A.thumb(k, { size: 200 })])).map(x => x[1]).join(''); assert.equal(sheet().length, 1, 'one shared set of gradients'); host.append(sheet()[0].cloneNode(true)); const ids = [...host.querySelectorAll('[id]')].map(e => e.id), set = new Set(ids);
  assert.equal(ids.length, set.size);
  (host.innerHTML.match(/url\((?:&quot;)?#([^)&]+)/g) || []).forEach(u => assert.ok(set.has(u.replace(/^.*#/, '')), u));
});
test('no words in the art', () => all().forEach(([n, s]) => assert.ok(!/<text|<title|<image|<foreignObject|href=/.test(s), n)));
test('lamp color follows the level; no level means no lamp', () => {
  for (let i = 0; i < 6; i++) { assert.ok(A.thumb('motor', { level: i }).includes(`var(--lv${i},`)); assert.ok(A.hero('motor', { level: i }).includes(`var(--lv${i},`)); }
  [undefined, null].forEach(v => { assert.ok(!A.thumb('gear', { level: v }).includes('--lv')); assert.ok(!A.hero('gear', { level: v }).includes('--lv')); });
  assert.ok(A.thumb('motor', { level: 99 }).includes('--lv5'));
});
test('small pictures are the light version; pictures that leave the page carry their own gradients', ctx => {
  const nodes = s => { const h = doc.createElement('div'); h.innerHTML = s; return h.querySelectorAll('svg *').length; }; let a = 0, b = 0;
  KEYS.forEach(k => { const lite = A.thumb(k, { level: 2, size: 56 }), full = A.thumb(k, { level: 2, size: 200 }); a += nodes(lite); b += nodes(full); assert.ok(nodes(lite) < nodes(full), k); assert.ok(!lite.includes('<defs'), k); assert.ok(!full.includes('#aa0-'), k + ' stands alone'); assert.equal(lite, A.thumb(k, { level: 2, size: 56 })); });
  ctx.note(`average nodes: ${(a / KEYS.length).toFixed(0)} small, ${(b / KEYS.length).toFixed(0)} full`); assert.ok(a < b * .6);
  doc.body.textContent = ''; A.thumb('motor', { size: 56 }); assert.equal(sheet().length, 1, 'comes back if a screen wiped it');
});
test('unknown type draws other; unknown empty kind still draws', () => {
  ['nope', undefined, 'constructor', ''].forEach(t => { assert.equal(strip(A.thumb(t, {})), strip(A.thumb('other', {}))); assert.equal(strip(A.hero(t, {})), strip(A.hero('other', {}))); });
  xml(A.empty('nope')); xml(A.empty('constructor'));
});
test('every type looks different', () => assert.equal(new Set(KEYS.map(k => strip(A.thumb(k, {})))).size, KEYS.length));
test('motion: only transforms, only when motion is allowed, and spin:false is still', () => {
  const s = A.hero('motor', { level: 1 }), css = s.match(/<style>(.*?)<\/style>/)[1];
  assert.ok(css.indexOf('prefers-reduced-motion:no-preference') < css.indexOf('animation:'));
  css.match(/@keyframes [\s\S]*?(?=@|$)/g).forEach(k => (k.match(/[{;]([a-z-]+):/g) || []).forEach(p => assert.ok(/transform|animation-timing-function/.test(p), p)));
  KEYS.forEach(k => assert.ok(!/class="aa-[rkb]"|<style/.test(A.hero(k, { spin: false })), k));
  'motor cc_pump frame_pump dd_fan belt_fan gear comp nh3 conveyor vfd gen tower hvac tank'.split(' ').forEach(k => assert.ok(/class="aa-[rkb]"/.test(A.hero(k, {})), k + ' turns'));
});
test('light enough for long lists on a phone', ctx => {
  assert.ok(Buffer.byteLength(src) < 110 * 1024);
  const t = Math.max(...KEYS.map(k => A.thumb(k, { level: 1 }).length)), h = Math.max(...KEYS.map(k => A.hero(k, { level: 1 }).length));
  ctx.note(`file ${(src.length / 1024).toFixed(0)} KB, biggest thumb ${(t / 1024).toFixed(1)} KB, biggest hero ${(h / 1024).toFixed(1)} KB, scene ${(A.scene().length / 1024).toFixed(1)} KB`);
  assert.ok(t < 24 * 1024); assert.ok(h < 90 * 1024);
});
run();
