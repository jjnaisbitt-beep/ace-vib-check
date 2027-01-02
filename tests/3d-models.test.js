/* Tests for the small machine models of the 3D view (app/sitemap/models.js): each app machine type maps to its own model builder,
 * anything else gets the generic skid, and every model is sound geometry the page can put in one GL buffer (16-bit indices).
 * How they look is checked in a real browser (screenshots), not here.
 * Run: NODE_PATH=path/to/node_modules node tests/3d-models.test.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const MD = require('../app/sitemap/models.js');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const OWN = ['motor', 'frame_pump', 'cc_pump', 'vert_pump', 'dd_fan', 'belt_fan'];

test('each app machine type maps to its own model builder', () => {
  OWN.forEach(t => { assert.equal(MD.keyOf(t), t, t); assert.equal(typeof MD.BUILDERS[t], 'function', t + ' builder'); });
  assert.equal(new Set(OWN.map(t => MD.BUILDERS[MD.keyOf(t)])).size, OWN.length, 'six different builders');
  const names = OWN.map(t => MD.build(t).name); assert.equal(new Set(names).size, OWN.length, 'six different names: ' + names.join(', '));
  assert.deepEqual(names, ['Motor', 'Frame-mounted pump', 'Close-coupled pump', 'Vertical pump', 'Direct-drive fan', 'Belt-drive blower']);
});

test('gearbox, compressor, other and unknown types get the generic skid', () => {
  ['gear', 'comp', 'nh3', 'other', '', undefined, null, 'skid', 'toString', '__proto__', 'constructor'].forEach(t => assert.equal(MD.keyOf(t), 'skid', String(t)));
  const s = MD.build('gear'); assert.equal(s.key, 'skid'); assert.equal(s.name, 'Other machine'); assert.equal(s.rotor, null, 'the skid has nothing that turns');
});

test('every model is sound geometry: triangles, unit normals, 16-bit indices, a housing part, standing on the ground', () => {
  MD.KEYS.forEach(k => { const m = MD.build(k);
    Object.entries(m.parts).concat([['all', m.all]]).forEach(([n, g]) => { const nv = g.P.length / 3;
      assert.equal(g.N.length, g.P.length, `${k}.${n} normals`); assert.equal(g.T.length / 2, nv, `${k}.${n} uv`); assert.equal(g.I.length % 3, 0, `${k}.${n} triangles`);
      assert.ok(nv < 65536, `${k}.${n} fits 16-bit indices (${nv})`); assert.ok(g.I.every(i => i >= 0 && i < nv), `${k}.${n} indices in range`);
      for (let i = 0; i < g.N.length; i += 3) { const l = Math.hypot(g.N[i], g.N[i + 1], g.N[i + 2]); if (Math.abs(l - 1) > 1e-3) assert.fail(`${k}.${n} normal ${i / 3} length ${l}`); }
      assert.ok(g.P.every(Number.isFinite), `${k}.${n} finite`); });
    assert.ok(m.parts.main.I.length > 0, k + ' has a housing in the status colour');
    assert.ok(m.all.I.length === Object.values(m.parts).reduce((s, g) => s + g.I.length, 0), k + ' shadow mesh holds every part');
    const ys = m.all.P.filter((v, i) => i % 3 === 1); assert.ok(Math.min(...ys) >= -1e-6 && Math.min(...ys) < 0.01, k + ' stands on y = 0');
    assert.ok(m.body.every(v => v > 0.3 && v < 2.6), `${k} real size (${m.body.join(' x ')} m)`);
    const xs = m.all.P.filter((v, i) => i % 3 === 0); assert.ok(Math.max(...xs) <= m.body[0] / 2 + 1e-6 && Math.min(...xs) >= -m.body[0] / 2 - 1e-6, k + ' within its body length');
  });
});

test('the models have the parts that make each machine what it is', () => {
  const m = k => MD.build(k);
  OWN.forEach(k => assert.ok(m(k).rotor && m(k).parts.rotor.I.length > 0, k + ' has turning parts (shaft, coupling or wheel)'));
  assert.equal(m('vert_pump').rotor.ax, 'y', 'a vertical pump turns about its upright shaft'); assert.equal(m('motor').rotor.ax, 'x');
  assert.ok(m('vert_pump').body[1] > m('vert_pump').body[0], 'vertical pump stands taller than it is long');
  ['frame_pump', 'cc_pump', 'dd_fan', 'belt_fan'].forEach(k => assert.ok(m(k).body[0] > m('motor').body[0], k + ' is longer than a motor alone'));
  assert.ok(m('frame_pump').body[0] > m('cc_pump').body[0], 'frame-mounted pump is longer than close-coupled');
  assert.ok(m('dd_fan').body[1] > m('frame_pump').body[1] && m('belt_fan').body[1] > m('frame_pump').body[1], 'fans stand taller than pumps (scroll and outlet)');
  assert.ok(m('belt_fan').extent[5] > 0.6, 'belt-drive blower has its motor beside the fan');
});

test('reading spots land on the machine: motor end at -x, driven end at +x, on top', () => {
  ['motor', 'frame_pump', 'cc_pump', 'dd_fan', 'skid'].forEach(k => { const m = MD.build(k), a = m.spot(-0.5), b = m.spot(0.5);
    assert.ok(a[0] < b[0], k + ' order along the shaft'); [a, b, m.spot(0)].forEach(p => assert.ok(p[1] > 0.05 && p[1] <= m.body[1] + 1e-6, `${k} spot height ${p[1]}`)); });
  const v = MD.build('vert_pump'); assert.ok(v.spot(-0.5)[1] > v.spot(-0.15)[1] && v.spot(-0.15)[1] > v.spot(0.3)[1], 'vertical pump: motor top, motor bottom, then the pump below');
  const bf = MD.build('belt_fan'); assert.ok(bf.spot(-0.3)[2] > 0.4 && Math.abs(bf.spot(0.3)[2]) < 0.1, 'belt-drive blower: motor spots on the motor beside the fan');
});

test('HP sizing is gentle and bounded', () => {
  assert.equal(MD.scaleOf(25), 1); assert.equal(MD.scaleOf(), 1); assert.equal(MD.scaleOf('x'), 1); assert.equal(MD.scaleOf(0), 1);
  assert.ok(MD.scaleOf(2) >= 0.8 && MD.scaleOf(2) < 1); assert.equal(MD.scaleOf(5000), 1.4); assert.ok(MD.scaleOf(250) > MD.scaleOf(100));
});

test('the 3D page draws the models (not one box per machine), once per type, and precaches them', () => {
  const html = read('app/sitemap/3d.html');
  assert.ok(/<script src="models\.js"><\/script>/.test(html), '3d.html loads models.js');
  assert.ok(/MD\.KEYS\.forEach\(k =>/.test(html) && /MESH\[k\] = \{ parts/.test(html), 'buffers built once per model type');
  assert.ok(!/a\.type === 'Fan' \? CYL : CUBE/.test(html), 'no more box or cylinder per machine');
  assert.ok(/Exaggerated illustration from the readings/.test(html), 'Reading motion keeps its illustration label');
  assert.ok(/"sitemap\/models\.js"/.test(read('app/sw.js')), 'sw.js precaches models.js');
});

run();
