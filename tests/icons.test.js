/* app/shared/icons.js: every drawing is a well-formed SVG of the asked size, unknown names never draw a blank,
 * level() and machine() cover the app's levels and machine types, labels make role="img". */
'use strict';
const path = require('path');
const { JSDOM } = require('jsdom');
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? '  ok   ' : '  FAIL ') + n); };
const I = require(path.join(__dirname, '..', 'app', 'shared', 'icons.js'));
const doc = new JSDOM('<!doctype html><body></body>').window.document;
const parse = s => { const d = doc.createElement('div'); d.innerHTML = s; return d.firstElementChild; };

const bad = [];
I.names.forEach(n => [24, 48].forEach(sz => {
  const s = I.svg(n, { size: sz }), el = parse(s);
  if (!el || el.tagName.toLowerCase() !== 'svg' || el.getAttribute('width') !== String(sz) || el.getAttribute('aria-hidden') !== 'true' || !el.children.length || /undefined|NaN/.test(s)) bad.push(n + '@' + sz);
}));
ok(!bad.length, 'all ' + I.names.length + ' names draw a whole SVG at 24 and 48 px' + (bad.length ? ': ' + bad.join(', ') : ''));
ok(/ic-machine/.test(I.svg('no-such-thing')), 'an unknown name draws the generic machine');
ok(['motor', 'cc_pump', 'frame_pump', 'vert_pump', 'dd_fan', 'belt_fan', 'gear', 'comp', 'nh3'].every(t => I.has(t) && /viewBox="0 0 48 48"/.test(I.machine(t))) && I.has('other'), 'machine() knows every app type key and uses the finer drawing at 40 px');
ok([0, 1, 2, 3, 4, 5].every(n => new RegExp('ic-lv' + n + '"').test(I.level(n)) && /width="16"/.test(I.level(n))), 'level(0..5) draws the five shapes and the empty ring at 16 px');
ok(/ic-lv0"/.test(I.level(9)) && /ic-lv0"/.test(I.level(null)), 'a level out of range draws the empty ring');
const lab = parse(I.level(5, { label: 'CALL ACE <b>' }));
ok(lab.getAttribute('role') === 'img' && lab.getAttribute('aria-label') === 'CALL ACE <b>' && !lab.hasAttribute('aria-hidden'), 'a label makes role="img" with that name, escaped');
ok(/ic-home-on/.test(I.tab('home', true)) && /ic-home"/.test(I.tab('home', false)), 'tab() fills the active tab');
const a = I.svg('vibration-on'), b = I.svg('vibration-on'), id = s => (s.match(/mask id="([^"]+)"/) || [])[1];
ok(id(a) && id(a) !== id(b), 'masked drawings get their own ids on one page');
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
