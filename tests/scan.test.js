/* Tests for the site scan (app/sitemap/scan.js, scan.html and the hook in 3d.html): reading PLY files (binary and ascii, colour or
 * not, Y-up or Z-up), thinning to the point budget with even coverage, which way is up, units, lining up with two machines, tie and
 * untie, storage on the phone only (readings and recordings untouched, the site file and site link leave the scan out), and a 20 MB
 * file. Every scan here is MADE UP at test time by tests/lib/fake-scan.js; no real scan or customer data.
 * The screens themselves (file input, taps, the 3D view) are checked in a real browser: tests/browser/scan-import.js.
 * Run: NODE_PATH=path/to/node_modules node tests/scan.test.js
 */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const { createFakeIndexedDB } = require('./lib/fake-idb');
const K = require('../app/sitemap/scan.js');
const F = require('./lib/fake-scan.js');
const C = require('../app/sitemap/core.js');
const storeFactory = require('../app/shared/store.js');

const KEY = 'ace-reliability-v1', DAY = 864e5, NOW = Date.now();
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''}: expected ${b}, got ${a} (eps ${eps})`);
const ang = a => { a = a % (2 * Math.PI); return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };
const OBJ = [{ name: 'Fan A', kind: 'cyl', x: 8, z: -6, r: 1, h: 2.2 }, { name: 'Motor B', kind: 'box', x: -10, z: 7, h: 1.1 }, { name: 'Pump C', kind: 'box', x: 4, z: 9, h: 0.9 }, { name: 'Blower D', kind: 'box', x: -6, z: -9, h: 1.3 }];
const SCENE = F.scene({ objects: OBJ, seed: 5 });
const THETA = 0.6, TX = 10, TZ = -4, LIFT = -1.3;   // map = R(THETA) scan + (TX, TZ); the phone's floor sits 1.3 m below its start
const SCAN = F.toScan(SCENE, { theta: THETA, tx: TX, tz: TZ, lift: LIFT });
const meters = (pos, a) => { let lo = Infinity, hi = -Infinity; for (let i = a; i < pos.length; i += 3) { if (pos[i] < lo) lo = pos[i]; if (pos[i] > hi) hi = pos[i]; } return [lo, hi]; };
const localMeta = (pos, unitKey) => ({ unit: K.UNITS[unitKey || 'm'], unitKey: unitKey || 'm', axes: K.detectUp(pos, K.UNITS[unitKey || 'm']) });

// ---------------------------------------------------------------- reading
test('binary PLY with colour: every point read, colour kept, faces after the points ignored', async () => {
  const buf = F.toPLY(SCAN, { format: 'binary_little_endian', color: true, faces: 50 });
  const r = await K.read(buf, { budget: 1e6 });
  assert.equal(r.total, SCAN.pos.length / 3); assert.equal(r.kept, r.total, 'under the budget: nothing thinned');
  assert.ok(r.hasColor && r.col && r.col.length === r.kept * 3); assert.equal(r.format, 'binary_little_endian');
  near(r.pos[0], SCAN.pos[0], 1e-5, 'first x'); near(r.pos[5], SCAN.pos[5], 1e-5, 'second z');
  assert.deepEqual([...r.col.subarray(0, 3)], [...SCAN.col.subarray(0, 3)], 'first colour');
  assert.deepEqual(r.warnings, []);
});

test('ascii PLY without colour, and with float and 16-bit colour, normals, doubles, an element before the points', async () => {
  let r = await K.read(F.toPLY(SCAN, { format: 'ascii', color: false }), { budget: 1e6 });
  assert.equal(r.total, SCAN.pos.length / 3); assert.equal(r.hasColor, false); assert.equal(r.col, null);
  near(r.pos[3], SCAN.pos[3], 1e-3, 'ascii x (4 decimals)');
  r = await K.read(F.toPLY(SCAN, { format: 'ascii', color: true, colorType: 'float', normals: true, before: true }), { budget: 1e6 });
  assert.ok(r.hasColor && r.hasNormals); assert.equal(r.total, SCAN.pos.length / 3, 'the element before the points is skipped');
  assert.ok(Math.abs(r.col[0] - SCAN.col[0]) <= 1, 'float colour 0..1 to a byte');
  r = await K.read(F.toPLY(SCAN, { format: 'binary_big_endian', color: true, colorType: 'ushort', double: true, normals: true, before: true }), { budget: 1e6 });
  assert.equal(r.total, SCAN.pos.length / 3); near(r.pos[4], SCAN.pos[4], 1e-5, 'big endian double y');
  assert.ok(Math.abs(r.col[2] - SCAN.col[2]) <= 1, '16-bit colour to a byte');
});

test('files that are not PLY get a plain message; E57 gets its own; broken PLY files say what is wrong', async () => {
  const msg = async (buf, name) => { try { await K.read(buf, { name }); return 'read'; } catch (e) { assert.ok(e.plain, 'a plain message: ' + e.message); return e.message; } };
  assert.match(await msg(Buffer.from('hello, this is a text file'), 'notes.txt'), /isn't a PLY scan.*export the scan as PLY/);
  assert.equal(await msg(Buffer.concat([Buffer.from('ASTM-E57'), Buffer.alloc(40)]), 'site.e57'), "E57 isn't read yet; export PLY from SiteScape, or convert to PLY on a computer.");
  assert.match(await msg(Buffer.from('some bytes'), 'scan.E57'), /E57 isn't read yet/, 'by name too');
  assert.match(await msg(Buffer.concat([Buffer.from('LASF'), Buffer.alloc(40)]), 'site.las'), /LAS isn't read yet/);
  assert.match(await msg(Buffer.alloc(0), 'x.ply'), /empty/);
  assert.match(await msg(Buffer.from('ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\n'), 'cut.ply'), /header never ends/);
  assert.match(await msg(Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\nproperty float a\nend_header\n1\n'), 'nox.ply'), /no x, y and z/);
  assert.match(await msg(Buffer.from('ply\nformat ascii 1.0\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n3 0 1 2\n'), 'mesh.ply'), /no points/);
  // a binary file cut short: what is there is read, with a warning
  const full = F.toPLY(SCAN, { format: 'binary_little_endian', color: true }), cut = full.subarray(0, full.length - 15 * 1000 - 7);
  const r = await K.read(cut, { budget: 1e6 });
  assert.equal(r.total, SCAN.pos.length / 3 - 1001); assert.match(r.warnings[0], /ends early/);
});

test('reads in slices: a 50 MB file would never be in memory whole (progress comes in steps)', async () => {
  const big = F.bigPLY(9 * 1048576), steps = [];
  const r = await K.read(big.buf, { onProgress: p => steps.push(p.bytes) });
  assert.ok(steps.length >= 3, `progress in ${steps.length} slices`); assert.equal(steps[steps.length - 1], big.buf.length);
  assert.ok(steps.every((b, i) => !i || b > steps[i - 1]), 'each slice further on');
  assert.equal(r.total, big.points);
});

// ---------------------------------------------------------------- which way is up, units
test('Y-up and Z-up files: the up axis and the floor are found, and both give the same local points', async () => {
  const y = await K.read(F.toPLY(SCAN, { up: 'y' }), { budget: 1e6 }), z = await K.read(F.toPLY(SCAN, { up: 'z' }), { budget: 1e6 });
  const my = localMeta(y.pos), mz = localMeta(z.pos);
  assert.equal(my.axes.up, 'y'); assert.equal(my.axes.sign, 1); near(my.axes.floor, LIFT, 0.03, 'Y-up floor');
  assert.equal(mz.axes.up, 'z'); assert.equal(mz.axes.sign, 1); near(mz.axes.floor, LIFT, 0.03, 'Z-up floor');
  assert.ok(my.axes.score.y > 0.5 && my.axes.score.z < 0.1, 'a dominant flat band on the up axis only: ' + JSON.stringify(my.axes.score));
  const ly = K.toLocal(y.pos, my), lz = K.toLocal(z.pos, mz);
  for (const i of [0, 1234, 40001, ly.length / 3 - 1]) for (let a = 0; a < 3; a++) near(lz[i * 3 + a], ly[i * 3 + a], 1e-4, `point ${i} axis ${a}`);
  near(meters(ly, 1)[0], 0, 0.06, 'floor at 0 in the local frame');
  const top = OBJ[0].h; near(meters(ly, 1)[1], top, 0.06, 'the tallest machine top');
});

test('a scan upside down is turned the right way up; Flip up and the other axis are one tap each', async () => {
  // upside down Y-up: turned 180 degrees about x, so (x, -y, -z)
  const flipped = { pos: SCAN.pos.map((v, i) => (i % 3 ? -v : v)), col: SCAN.col };
  const r = await K.read(F.toPLY(flipped), { budget: 1e6 }), m = localMeta(r.pos);
  assert.equal(m.axes.up, 'y'); assert.equal(m.axes.sign, -1, 'most points sit above the floor, so it is turned over');
  const l = K.toLocal(r.pos, m); near(meters(l, 1)[0], 0, 0.06, 'floor at 0');
  K.flipUp(m, r.pos); assert.equal(m.axes.sign, 1); const l2 = K.toLocal(r.pos, m);
  near(meters(l2, 1)[1], 0, 0.06, 'flipped the wrong way: the floor stays at 0'); near(meters(l2, 1)[0], -OBJ[0].h, 0.08, 'and the machines hang below it');
  K.flipUp(m, r.pos); assert.equal(m.axes.sign, -1, 'flip back');
  K.swapUp(m, r.pos); assert.equal(m.axes.up, 'z'); K.swapUp(m, r.pos); assert.equal(m.axes.up, 'y');
});

test('units: a scan in millimetres (over 2 km read as metres) and a tiny one are asked about; a plant is not', async () => {
  const mm = await K.read(F.toPLY(F.toScan(SCENE, { scale: 1000 })), { budget: 50000 });
  const u = K.unitCheck(mm.pos); assert.equal(u.ask, 'big'); assert.ok(u.ext > 30000);
  const m = localMeta(mm.pos, 'mm'); assert.equal(m.axes.up, 'y'); const l = K.toLocal(mm.pos, m);
  near(meters(l, 1)[1], OBJ[0].h, 0.08, 'millimetres to metres: tallest top');
  assert.equal(K.unitCheck((await K.read(F.toPLY(F.toScan(SCENE, { scale: 0.01 })), { budget: 50000 })).pos).ask, 'small');
  assert.equal(K.unitCheck((await K.read(F.toPLY(SCAN), { budget: 50000 })).pos).ask, '');
});

// ---------------------------------------------------------------- thinning
test('thinning: never past the budget, at least half of it used, colour kept with each point', async () => {
  const buf = F.toPLY(F.scene({ floor: { n: 200000 }, objects: OBJ, seed: 9 }), { color: true });
  for (const budget of [5000, 30000, 100000]) {
    const r = await K.read(buf, { budget });
    assert.ok(r.kept <= budget && r.kept >= budget * 0.5, `budget ${budget}: kept ${r.kept}`);
    assert.ok(r.voxel > 0, 'a voxel size was set'); assert.equal(r.col.length, r.kept * 3);
  }
  const small = await K.read(F.toPLY(SCAN), {}); assert.equal(small.kept, small.total, 'a small scan keeps every point');
  assert.equal(K.BUDGET, 300000, 'default budget about 300,000 points');
});

test('thinning keeps coverage even: a part scanned ten times more densely ends up about as dense as the rest', async () => {
  // left half of a 20 x 20 m floor: 20,000 points; right half: 20,000 plus 180,000 more
  const sc = F.scene({ floor: { x0: -10, x1: 10, z0: -10, z1: 10, n: 40000 }, patch: { x0: 0, x1: 10, z0: -10, z1: 10, n: 180000 }, noise: 0, seed: 3 });
  let rawL = 0, rawR = 0; for (let i = 0; i < sc.pos.length; i += 3) (sc.pos[i] < 0 ? rawL++ : rawR++);
  const r = await K.read(F.toPLY(sc), { budget: 12000 });
  let L = 0, R = 0; for (let i = 0; i < r.pos.length; i += 3) (r.pos[i] < 0 ? L++ : R++);
  const before = rawR / rawL, after = R / L;
  assert.ok(before > 8, `the file is ${before.toFixed(1)} times denser on the right`);
  assert.ok(after < 1.35 && after > 0.75, `after thinning: right/left = ${after.toFixed(2)} (${L} left, ${R} right)`);
});

// ---------------------------------------------------------------- lining up
const localTop = (o, meta) => { const p = K.localPoint(o.scanTop[0], o.scanTop[1], o.scanTop[2], meta); return p; };
test('two machines recover the turn and shift of the scan; the residual is small; a third agrees', async () => {
  const r = await K.read(F.toPLY(SCAN, { up: 'z' }), { budget: 1e6 }), meta = localMeta(r.pos);
  // the taps: the scanned point nearest each machine's top (what a finger gets), in the file's own coordinates converted to local
  const loc = K.toLocal(r.pos, meta);
  const tapNear = o => { const want = K.localPoint(...F.fileXYZ(o.scanTop[0], o.scanTop[1], o.scanTop[2], 'z'), meta); let b = -1, bd = Infinity;
    for (let i = 0; i < loc.length / 3; i++) { const d = Math.hypot(loc[i * 3] - want[0], loc[i * 3 + 1] - want[1], loc[i * 3 + 2] - want[2]); if (d < bd) { bd = d; b = i; } } return [loc[b * 3], loc[b * 3 + 2]]; };
  const pairs = SCAN.objects.slice(0, 2).map((o, i) => ({ id: 'm' + i, s: tapNear(o), m: [o.x, o.z] }));
  const fit = K.solve(pairs, false);
  near(ang(fit.theta - THETA), 0, 0.02, 'turn'); near(fit.tx, TX, 0.3, 'shift x'); near(fit.tz, TZ, 0.3, 'shift z'); assert.equal(fit.s, 1);
  assert.ok(fit.rms < 0.1, `two machines agree within ${fit.rms.toFixed(3)} m`); near(fit.scale, 1, 0.02, 'measured size');
  const three = K.solve(pairs.concat([{ id: 'm2', s: tapNear(SCAN.objects[2]), m: [SCAN.objects[2].x, SCAN.objects[2].z] }]), false);
  assert.equal(three.n, 3); assert.ok(three.rms < 0.15, 'three machines: ' + three.rms.toFixed(3)); assert.ok(three.worst && three.errs.m2 != null);
  const q = K.mapXZ(three, ...tapNear(SCAN.objects[3])); near(q[0], SCAN.objects[3].x, 0.3, 'a fourth machine lands on its map spot x'); near(q[1], SCAN.objects[3].z, 0.3, 'z');
  // the matrix the 3D view draws with does the same
  const M = K.matrix(three), p = tapNear(SCAN.objects[3]); near(M[0] * p[0] + M[8] * p[1] + M[12], q[0], 1e-4, 'matrix x'); near(M[2] * p[0] + M[10] * p[1] + M[14], q[1], 1e-4, 'matrix z');
  assert.equal(K.solve(pairs.slice(0, 1)), null, 'one machine is not enough');
  assert.equal(K.solve([pairs[0], Object.assign({}, pairs[0], { id: 'x' })]), null, 'two taps on the same spot');
});

test('a scan whose size differs from the map: reported at size 1, fitted when asked (feet read as metres)', () => {
  const pts = [[0, 0], [30, 0], [0, 20], [12, 7]].map(p => [p[0] / 0.3048, p[1] / 0.3048]);   // a scan in feet, read as metres
  const map = [[5, 5], [35, 5], [5, 25], [17, 12]];
  const pairs = pts.map((p, i) => ({ id: 'm' + i, s: p, m: map[i] }));
  const fixed = K.solve(pairs, false); near(fixed.scale, 0.3048, 0.001, 'size measured'); assert.equal(fixed.s, 1); assert.ok(fixed.rms > 5, 'big residual at size 1');
  const fitted = K.solve(pairs, true); near(fitted.s, 0.3048, 0.001, 'size fitted'); assert.ok(fitted.rms < 1e-6); near(fitted.tx, 5, 1e-6); near(fitted.theta, 0, 1e-9);
});

// A made-up aerial site whose pins sit at the scene's machine spots (3D view x,z), two of the four pinned.
const GEO = { lat: 37.5, lon: -121.0 };
function aerialPlant(pinned) {
  const ms = OBJ.map((o, i) => { const m = { id: 'k' + i, name: o.name, type: 'motor', created: NOW - 30 * DAY, spots: [{ id: 'de', name: 'Motor DE' }],
    log: [{ t: NOW - 2 * DAY, tool: 'vib', level: 2, text: 'Motor DE: steady.', data: { spot: 'de', value: 0.05, unit: 'in/s', mode: 'sensor' } }] };
    if (i < pinned) { const ll = C.xzToLatLon(GEO, o.x, o.z); m.map = { lat: ll.lat, lon: ll.lon }; } return m; });
  return { v: 1, current: { site: 'sScan' }, settings: { mail: 'service@example.test' }, sites: [{ id: 'sScan', name: 'SAMPLE Scan Plant', map: { kind: 'aerial', lat: GEO.lat, lon: GEO.lon, zoom: 18 }, machines: ms }] };
}
function nodeStore(data, idb) {
  const mem = new Map(), ls = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  if (data) ls.setItem(KEY, JSON.stringify(data));
  const S = storeFactory({ localStorage: ls, indexedDB: idb || createFakeIndexedDB(new Map()) }); S.load(); S._ls = ls; return S;
}

test('tie, untie and redo: the fit comes from tied machines with pins; with fewer than two pins the scan is the map', async () => {
  const S = nodeStore(aerialPlant(4)), site = S.currentSite(), mp = K.mapPositions(site, S, C);
  assert.equal(K.pinnedCount(mp), 4); near(mp.get('k1').x, OBJ[1].x, 0.01, 'pin to 3D view x'); near(mp.get('k1').z, OBJ[1].z, 0.01, 'pin z');
  const r = await K.read(F.toPLY(SCAN), { budget: 1e6 }), meta = K.newMeta(r, 'made-up.ply', 'm', K.detectUp(r.pos, 1)), loc = K.toLocal(r.pos, meta);
  assert.equal(meta.name, 'made-up'); assert.equal(meta.kept, r.kept);
  const raw = o => [o.scanTop[0], o.scanTop[1], o.scanTop[2]];   // Y-up file: the file's own coordinates
  assert.equal(K.fitOf(meta, loc, mp), null, 'no ties: not lined up');
  K.tie(meta, 'k0', raw(SCAN.objects[0])); assert.equal(K.fitOf(meta, loc, mp), null, 'one tie: still waiting');
  K.tie(meta, 'k1', raw(SCAN.objects[1])); let fit = K.fitOf(meta, loc, mp);
  assert.ok(fit && fit.n === 2 && !fit.free); near(ang(fit.theta - THETA), 0, 1e-3, 'turn'); assert.ok(fit.rms < 0.01);
  assert.match(K.status(meta, fit, site, mp), /Lined up with 2 machines, off by under 5 cm\. 2 machines tied\./);
  assert.equal(K.offText(Object.assign({}, fit, { fitScale: true })), 'a third machine with a pin checks it', 'two machines with the size fitted always agree');
  K.tie(meta, 'k1', raw(SCAN.objects[2])); fit = K.fitOf(meta, loc, mp); assert.ok(fit.rms > 1, 'tied to the wrong machine: the residual shows it');
  K.tie(meta, 'k1', raw(SCAN.objects[1])); fit = K.fitOf(meta, loc, mp); assert.ok(fit.rms < 0.01, 'tied again at the right spot: the tie moves');
  K.untie(meta, 'k1'); assert.equal(K.fitOf(meta, loc, mp), null, 'untie: back to waiting');
  K.tie(meta, 'k1', raw(SCAN.objects[1])); K.tie(meta, 'gone', [0, 0, 0]);
  assert.deepEqual(Object.keys(K.liveTies(meta, site)).sort(), ['k0', 'k1'], 'a tie for a machine no longer on the site is left out');
  K.resetTies(meta); assert.deepEqual(meta.ties, {}); assert.equal(K.fitOf(meta, loc, mp), null, 'start again');
  // one pin on the whole site: the scan is the map, centred, and tied machines stand at their scan spots
  const S1 = nodeStore(aerialPlant(1)), mp1 = K.mapPositions(S1.currentSite(), S1, C), free = K.fitOf(meta, loc, mp1);
  assert.ok(free.free && free.s === 1 && free.theta === 0); assert.match(K.status(meta, free, S1.currentSite(), mp1), /scan is the map/);
});

test('picking: a tap over a machine in the view finds the scanned point on top of it, not the floor behind', async () => {
  const r = await K.read(F.toPLY(SCAN), { budget: 1e6 }), meta = localMeta(r.pos), loc = K.toLocal(r.pos, meta), o = SCAN.objects[0];
  const top = K.localPoint(o.scanTop[0], o.scanTop[1], o.scanTop[2], meta);
  const eye = [top[0] + 20, top[1] + 25, top[2] + 20], VP = K.M4.mul(K.M4.persp(0.9, 390 / 844, 0.1, 500), K.M4.look(eye, top));
  const q = K.project(VP, 390, 844, top[0], top[1], top[2]); assert.ok(q && Math.abs(q.x - 195) < 1 && Math.abs(q.y - 422) < 1, 'machine top at the centre');
  const i = K.pick(loc, VP, 390, 844, q.x, q.y, 14); assert.ok(i >= 0);
  near(loc[i * 3 + 1], top[1], 0.25, 'picked point height is the machine top'); assert.ok(Math.hypot(loc[i * 3] - top[0], loc[i * 3 + 2] - top[2]) < 1.2, 'on the machine');
  assert.equal(K.pick(loc, VP, 390, 844, 2, 2, 10), -1, 'nothing under an empty corner');
});

// ---------------------------------------------------------------- storage
test('storage: the scan lives in the phone\'s file store per site; removing it leaves readings, recordings and pictures alone', async () => {
  const S = nodeStore(aerialPlant(4));
  await S.blobs.put('vib:k0:de:1', 'a made-up recording'); await S.blobs.put('photo:r1:k0:1', 'a made-up photo'); await S.blobs.put('map:other', 'x');
  const before = S._ls.getItem(KEY);
  const r = await K.read(F.toPLY(SCAN), { budget: 20000 }), meta = K.newMeta(r, 'scan.ply', 'm', K.detectUp(r.pos, 1));
  K.tie(meta, 'k0', [1, 2, 3]); await K.save(S, 'sScan', r, meta);
  assert.deepEqual((await S.blobs.keys()).sort(), ['map:other', 'photo:r1:k0:1', 'scan:sScan', 'scan:sScan:meta', 'vib:k0:de:1']);
  const m2 = await K.loadMeta(S, 'sScan'), p2 = await K.loadPoints(S, 'sScan');
  assert.equal(m2.kept, r.kept); assert.deepEqual(m2.ties.k0.p, [1, 2, 3]); assert.equal(p2.pos.length, r.kept * 3); assert.ok(p2.col instanceof Uint8Array);
  assert.equal(await K.loadMeta(S, 'nope'), null, 'another site has none');
  assert.equal(S._ls.getItem(KEY), before, 'the site record is untouched: the scan is not in it');
  await K.remove(S, 'sScan');
  assert.deepEqual((await S.blobs.keys()).sort(), ['map:other', 'photo:r1:k0:1', 'vib:k0:de:1'], 'only the scan\'s own two entries go');
  assert.equal(S._ls.getItem(KEY), before, 'readings untouched');
  assert.equal(await S.blobs.get('vib:k0:de:1'), 'a made-up recording');
});

// Pages: the site file, the site link and the backup leave the scan out; the 3D view shows the panel and removes the scan.
let sess = null;
test('site file, site link and backup leave the scan out', async () => {
  sess = new Session({ storage: { [KEY]: JSON.stringify(aerialPlant(4)) } });
  const p = await sess.open('app/settings/'); const w = p.window;
  const r = await K.read(F.toPLY(SCAN), { budget: 20000 }), meta = K.newMeta(r, 'made-up-plant.ply', 'm', K.detectUp(r.pos, 1));
  K.tie(meta, 'k0', SCAN.objects[0].scanTop); K.tie(meta, 'k1', SCAN.objects[1].scanTop);
  await K.save(w.AceStore, 'sScan', r, meta);
  const site = w.AceStore.site('sScan'), file = JSON.stringify(await w.AceSiteFile.build(site));
  assert.ok(!/scan:sScan|made-up-plant|"ties"/.test(file), 'no scan in the site file'); assert.ok(file.length < 20000, `site file stays small (${file.length} bytes)`);
  const link = w.AceSiteFile.link(site, ''); assert.ok(!/scan/i.test(JSON.stringify(link)), 'no scan in the site link');
  assert.ok(!w.AceSettings.blobKeys(w.AceStore.get()).some(k => /^scan:/.test(k)), 'the backup does not pick up the scan');
  assert.ok((await w.AceStore.blobs.keys()).includes('scan:sScan'), 'the scan is still on the phone');
  p.assertClean('settings page');
});

test('3D view: the scan lines up, tied machines stand at their scan spots, the panel shows one line and removes it', async () => {
  const before = sess.data();
  const p = await sess.open('app/sitemap/3d.html'); await p.settle(300); const w = p.window;
  assert.ok(w.AceScan3D, 'the 3D view has the scan hook');
  const s = w.AceScan3D.state(); assert.ok(s.scan && s.lined && s.tied === 2 && !s.points, 'lined up from two machines (no WebGL in jsdom, so no points drawn): ' + JSON.stringify(s));
  w.AceScan3D.panel(); await p.settle(20);
  const line = p.$('#scLine').textContent, body = p.$('#pBody').textContent;
  assert.match(line, /^made-up-plant · [\d,]+ points · \w{3} \d+, \d{4}$/);
  assert.match(body, /Lined up with 2 machines, off by under 5 cm/); assert.match(body, /The scan stays on this phone; send the PLY file itself to move it\./);
  assert.equal(p.$('#scGo').getAttribute('href'), 'scan.html');
  await p.click(p.$('#scRemove')); await p.settle(20);
  assert.match(p.$('#scRemove').textContent, /Tap again/); assert.ok((await w.AceStore.blobs.keys()).includes('scan:sScan'), 'first tap only asks');
  await p.click(p.$('#scRemove')); await p.settle(50);
  assert.ok(!(await w.AceStore.blobs.keys()).some(k => /^scan:/.test(k)), 'removed');
  assert.ok(!w.AceScan3D.state().scan);
  assert.deepEqual(sess.data().sites, before.sites, 'machines, pins and readings untouched');
  p.assertClean('3D view');
  // and with no scan the panel offers to bring one in
  w.AceScan3D.panel(); await p.settle(10); assert.match(p.$('#pBody').textContent, /Bring in a scan/);
});

test('scan page loads clean with no WebGL (jsdom) and says it can\'t draw the scan here', async () => {
  const p = await sess.open('app/sitemap/scan.html'); await p.settle(200);
  assert.ok(!p.$('#intro').hidden); assert.ok(p.$('#iPick').disabled); assert.match(p.$('#iErr').textContent, /can't draw the scan in 3D/);
  p.assertClean('scan page'); sess.close();
});

// ---------------------------------------------------------------- a big file
test('a 20 MB generated file parses without errors in reasonable time and fits the budget', async () => {
  const big = F.bigPLY(20 * 1048576, { up: 'z' }), t0 = Date.now();
  const r = await K.read(big.buf);
  const ms = Date.now() - t0;
  assert.ok(big.buf.length > 19 * 1048576, `${(big.buf.length / 1048576).toFixed(1)} MB`);
  assert.equal(r.total, big.points); assert.ok(r.kept <= K.BUDGET && r.kept > K.BUDGET * 0.5, `kept ${r.kept} of ${r.total}`);
  assert.deepEqual(r.warnings, []); assert.ok(ms < 20000, `read in ${ms} ms`);
  const ax = K.detectUp(r.pos, 1); assert.equal(ax.up, 'z'); near(ax.floor, 0, 0.05, 'floor');
  console.log(`         note: 20 MB, ${r.total} points read, ${r.kept} kept, ${ms} ms, voxel ${r.voxel.toFixed(3)} m`);
}, { timeout: 60000 });

run();
