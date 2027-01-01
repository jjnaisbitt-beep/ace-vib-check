/* Build 3.4: a bearing number per spot. The table (app/shared/bearings.js), the known-rate check in AceVib.bearingCheck and its words.
 *   NODE_PATH=... node tests/bearings.test.js
 * Every signal and machine here is made up (SAMPLE); no customer data.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const V = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));
global.AceVib = V;
const T = require(path.join(__dirname, '..', 'app', 'shared', 'bearings.js'));
global.AceBearings = T;
const B = require(path.join(__dirname, '..', 'app', 'shared', 'bearing.js'));

const SR = 48000;
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }
const vel = (ips, f, t) => ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * t);
// Impacts at rate fi ringing a 3.2 kHz resonance, on running speed lines; mod swells the hits at fm (1x for an inner race, the cage
// for a ball). The result is in full-scale units of channel B (58.1 g).
function impacts(parts, fi, o) {
  o = o || {}; const n = SR * 10, x = new Float64Array(n), r = rnd(o.seed || 21);
  let next = 0.01, ring = 0, ringT = -1;
  for (let i = 0; i < n; i++) { const t = i / SR; let v = 0; parts.forEach(([a, f]) => { v += vel(a, f, t); });
    if (fi && t >= next) { ringT = t; ring = (o.ig || 2) * (1 + 0.3 * r()) * (1 + (o.mod || 0) * Math.cos(2 * Math.PI * (o.fm || 30) * t)); next += (1 / fi) * (1 + 0.004 * r()); }
    if (ringT >= 0) v += ring * Math.exp(-(t - ringT) * 900) * Math.sin(2 * Math.PI * 3200 * (t - ringT));
    v += (o.noise || 0.8) * r() * 2; x[i] = v / 58.1; }
  return x;
}
// The check as a page runs it: the speed from the recording (nameplate a touch over running speed), then the bearing's own rates.
function check(x, rpm, spot, speed) {
  const sp = speed || V.findSpeed(x, SR, { nameplateHz: rpm / 60 }), fac = spot ? T.factorsOf(spot) : null;
  return { sp, b: V.bearingCheck(x, SR, 58.1, sp.hz, fac ? { f: fac.f, q: fac.q, id: fac.id, r: { speed: sp } } : undefined) };
}

test('table: every deep groove row fits the formulas (whole ball count, FTF = BPFO / z, spin from the same d/D); rows carry a source', () => {
  T.ROWS.forEach(r => {
    const z = r.f.bpfo + r.f.bpfi; assert.ok(Math.abs(z - Math.round(z)) < 0.002, r.id + ' ball count ' + z);
    assert.ok(Math.abs(r.f.ftf - r.f.bpfo / Math.round(z)) < 0.0015, r.id + ' ftf');
    if (r.kind === 'deep groove ball') { const q = 1 - 2 * r.f.bpfo / Math.round(z), bsf = (1 - q * q) / (2 * q); assert.ok(Math.abs(bsf - r.f.bsf) / bsf < 0.005, r.id + ' bsf ' + bsf); }
    assert.equal(r.src, 'NTN-SNR data sheet');
  });
  assert.ok(T.ROWS.length >= 20, 'rows: ' + T.ROWS.length);
});
test('ISO wording in vib.js: limits follow the 10816 zone edges as carried into 20816; the 2026 editions not checked; numbers unchanged', () => {
  const src = require('fs').readFileSync(path.join(__dirname, '..', 'app', 'route', 'vib.js'), 'utf8');
  assert.ok(!/is now ISO 20816-3:2022/.test(src), 'no older edition named as current');
  assert.match(src, /follow the zone edges of ISO 10816-1 and\s*\/\/\s*ISO 10816-3, as carried into ISO 20816-1 and ISO 20816-3/);
  assert.match(src, /ISO 20816-1:2026 and ISO 20816-3:2026 were published 2026-10-28 \(replacing 20816-1:2016 and 20816-3:2022\); the 2026 editions\s*\/\/\s*have not been checked against these limits yet/);
  const L = k => V.limitsFor({ hp: k });
  assert.deepEqual([V.LIMITS.warn, V.LIMITS.alert], [0.07, 0.18]);
  assert.deepEqual([10, 50, 1000].map(h => L(h).cuts), [[0.03, 0.07, 0.11, 0.18], [0.055, 0.11, 0.14, 0.177], [0.091, 0.177, 0.223, 0.28]], 'the same cut points as before the wording change');
  assert.deepEqual([50, 1000].map(h => L(h).name), ['20 to 400 HP, rigid (ISO 10816-3 Group 2)', 'Over 400 HP, rigid (ISO 10816-3 Group 1)']);
  const vib = require('fs').readFileSync(path.join(__dirname, '..', 'app', 'vibration', 'index.html'), 'utf8');
  assert.ok(vib.includes(src.trim().slice(0, 4000)), 'the vibration page carries the same copy');
});
test('table vs hand calculation for three rows (the formulas from ball count and d/D cos a)', () => {
  // Hand: z balls, q = d/D cos a taken from the row's BPFO; BPFO = z/2 (1 - q), BPFI = z/2 (1 + q), FTF = (1 - q)/2, BSF = (1 - q^2)/(2q).
  [['6205', 9, 1 - 2 * 3.584 / 9], ['6309', 8, 1 - 2 * 3.037 / 8], ['6211', 10, 1 - 2 * 4.078 / 10]].forEach(([id, z, q]) => {
    const r = T.find(id), g = T.fromGeometry(z, q, 1, 0);
    assert.ok(Math.abs(r.f.bpfo - z / 2 * (1 - q)) < 1e-3 && Math.abs(r.f.bpfi - z / 2 * (1 + q)) < 2e-3, id);
    assert.ok(Math.abs(r.f.ftf - (1 - q) / 2) < 1e-3 && Math.abs(r.f.bsf - (1 - q * q) / (2 * q)) < 3e-3, id + ' ' + r.f.bsf + ' vs ' + (1 - q * q) / (2 * q));
    ['bpfo', 'bpfi', 'bsf', 'ftf'].forEach(k => assert.ok(Math.abs(g[k] - r.f[k]) < 3e-3, id + ' fromGeometry ' + k));
  });
  // a made-up geometry with a contact angle: 12 balls, d 10, D 50, 15 degrees
  const g = T.fromGeometry(12, 10, 50, 15), c = 0.2 * Math.cos(Math.PI / 12);
  assert.ok(Math.abs(g.bpfo - 6 * (1 - c)) < 1e-4 && Math.abs(g.bpfi - 6 * (1 + c)) < 1e-4 && Math.abs(g.bsf - 2.5 * (1 - c * c)) < 1e-4 && Math.abs(g.ftf - (1 - c) / 2) < 1e-4);
});
test('bearing numbers as typed: suffixes and makers are read past; unknown ones are null; typed multipliers win and bad ones are refused', () => {
  assert.equal(T.find('6309-2Z/C3').id, '6309'); assert.equal(T.find('SKF 6205 2RS').id, '6205'); assert.equal(T.find('22217 EAKW33').id, '22217');
  assert.equal(T.find('6207'), null); assert.equal(T.find('NU 210'), null); assert.equal(T.find(''), null); assert.equal(T.find('16309'), null);
  assert.deepEqual(T.search('631', 3).map(r => r.id), ['6310', '6311', '6312']);
  const typed = { bearing: 'NU 210 ECP', bearingF: { bpfo: '6.2', bpfi: 8.8, bsf: 2.6, ftf: 0.41 } }, f = T.factorsOf(typed);
  assert.equal(f.src, 'typed'); assert.equal(f.f.bpfo, 6.2); assert.equal(f.id, 'NU 210 ECP');
  assert.equal(T.factorsOf({ bearing: '6205', bearingF: { bpfo: 3.6, bpfi: 5.4, bsf: 2.3, ftf: 0.4 } }).src, 'typed', 'numbers typed over a listed bearing win');
  assert.equal(T.factorsOf({ bearing: '6205', bearingF: T.find('6205').f }).src, 'table');
  assert.equal(T.factorsOf({ bearing: 'NU 210', bearingF: { bpfo: 60, bpfi: 8.8, bsf: 2.6, ftf: 0.41 } }), null, 'a typo is not used');
  assert.equal(T.factorsOf({ bearing: 'X', bearingF: { bpfo: 3, bpfi: 2, bsf: 2, ftf: 0.4 } }), null, 'BPFI under BPFO: not a bearing');
  assert.equal(T.factorsOf({ name: 'Motor DE' }), null); assert.equal(T.factorsOf(null), null);
});

const f9 = T.find('6309').f;
test('outer race (BPFO), inner race (BPFI, 4.96x, near 5) and ball (2x BSF with cage sidebands) found at their own rates at several speeds', () => {
  [29.6, 43.85, 14.9].forEach(hz => {
    const np = hz * 60 * 1.003, typed = { hz, how: 'typed' };
    const o = check(impacts([[0.04, hz]], f9.bpfo * hz, { ig: 1 }), np, { bearing: '6309' }, typed).b;
    assert.ok(o.found && o.rate === 'bpfo' && Math.abs(o.order - 3.04) < 0.03, hz + ' bpfo ' + JSON.stringify([o.found, o.rate, o.order]));
    const i = check(impacts([[0.04, hz], [0.01, 2 * hz]], f9.bpfi * hz, { mod: 0.7, fm: hz }), np, { bearing: '6309' }, typed).b;
    assert.ok(i.found && i.rate === 'bpfi' && Math.abs(i.order - 4.96) < 0.03, hz + ' bpfi ' + JSON.stringify([i.found, i.rate, i.order]));
    assert.ok(i.rates.bpfi.sb >= 2, 'inner race: sidebands at running speed, ' + i.rates.bpfi.sb);
    const s = check(impacts([[0.04, hz]], 2 * f9.bsf * hz, { mod: 0.6, fm: f9.ftf * hz }), np, { bearing: '6309' }, typed).b;
    assert.ok(s.found && s.rate === 'bsf' && s.rateX === 1.96, hz + ' bsf ' + JSON.stringify([s.found, s.rate, s.rateX, s.order]));
    assert.ok(s.rates.bsf.sb >= 1, 'ball: sidebands at the cage rate');
  });
  // the speed found in the recording (agrees with the nameplate) serves as well as a typed one
  const r = check(impacts([[0.04, 29.6], [0.01, 59.2]], f9.bpfi * 29.6, { mod: 0.7, fm: 29.6 }), 1785, { bearing: '6309' });
  assert.equal(r.sp.how, 'agrees'); assert.equal(r.b.rate, 'bpfi');
});
test('a weak inner race at 4.95x that the blind search misses is found once the bearing number is given (6310)', () => {
  const hz = 29.6, f = T.find('6310').f, x = impacts([[0.04, hz], [0.01, 2 * hz]], f.bpfi * hz, { mod: 0.5, fm: hz, ig: 0.5, noise: 1.2, seed: 7 });
  const blind = check(x, 1785).b, known = check(x, 1785, { bearing: '6310' }).b;
  assert.ok(!blind.found, 'blind: ' + JSON.stringify([blind.found, blind.top, blind.topP]));
  assert.ok(known.found && known.rate === 'bpfi', 'known: ' + JSON.stringify([known.found, known.rate, known.rates && known.rates.bpfi]));
  assert.match(B.say(V.bearingKeep(known), 1), /^Possible bearing problem \(early check\): inner race pattern at the bearing's inner race rate \(BPFI 4\.95x, bearing 6310\): repeating impacts about every 6\.8 ms \(147 Hz\)\./);
});
test('the made-up healthy, unbalance, misaligned, electrical, looseness, noise and belt slap signals: nothing found with any bearing in the table', () => {
  const sig = require('./lib/bearing-signals.js')().filter(q => !/outer race/.test(q.name));
  sig.forEach(q => {
    const sp = V.findSpeed(q.x, q.sr, { nameplateHz: q.rpm / 60 });
    T.ROWS.forEach(row => { const b = V.bearingCheck(q.x, q.sr, q.fsG, sp.hz, { f: row.f, q: row.q, id: row.id, r: { speed: sp } });
      assert.ok(!b.found, q.name + ' with ' + row.id + ': ' + JSON.stringify([b.rate, b.top, b.rates]));
      assert.ok(!(b.rates && b.rates.ftf && b.rates.ftf.found), q.name + ' cage with ' + row.id); });
  });
});
test('cage (FTF): an even train of hits at the cage rate is found as its own family at several speeds and named in the words', () => {
  [29.6, 43.85, 14.9].forEach(hz => ['6309', '6205', '22217'].forEach(id => {
    const f = T.find(id).f, r = check(impacts([[0.04, hz]], f.ftf * hz), hz * 60 * 1.003, { bearing: id });
    assert.ok(r.b.found && r.b.rate === 'ftf' && r.b.rates.ftf.tell && r.b.rates.ftf.found, hz + ' ' + id + ' ' + JSON.stringify([r.b.found, r.b.rate, r.b.rates.ftf]));
    assert.ok(Math.abs(r.b.order - f.ftf) < 0.01, 'order ' + r.b.order);
    assert.ok(r.b.rates.ftf.lines.every(l => Math.abs(l.f / hz * 2 - Math.round(l.f / hz * 2)) * hz / 2 > 0.1), 'no counted line on the half-order comb');
  }));
  const k = V.bearingKeep(check(impacts([[0.04, 29.6]], f9.ftf * 29.6), 1785, { bearing: '6309' }).b);
  assert.equal(k.rate, 'ftf'); assert.equal(k.rateX, 0.38); assert.equal(k.rates.ftf.found, true);
  assert.match(B.say(k, 1), /^Possible bearing problem \(early check\): cage pattern at the bearing's cage rate \(FTF 0\.38x, bearing 6309\): repeating impacts about every 89 ms \(11 Hz\)\. The vibration level doesn't show it yet\. Have Ace check this bearing\.$/);
});
test('cage can\'t tell: too near 0.5x, a belt or shaft line at the cage rate, or lines that peak on BPFO; hits at 0.5x or 1x are never a cage', () => {
  const typed = { bpfo: 4.9, bpfi: 5.1, bsf: 2.2, ftf: 0.49 }, sp = { hz: 29.6, how: 'typed' };
  const h = V.bearingCheck(impacts([[0.04, 29.6]], 0.49 * 29.6), SR, 58.1, 29.6, { f: typed, id: 'typed', r: { speed: sp } });
  assert.equal(h.rates.ftf.tell, false); assert.equal(h.rates.ftf.why, 'half'); assert.notEqual(h.rate, 'ftf');
  const belt = require('./lib/bearing-signals.js')().find(q => q.name === 'belt slap 0.4x'), bs = V.findSpeed(belt.x, SR, { nameplateHz: belt.rpm / 60 });
  const bb = V.bearingCheck(belt.x, SR, 58.1, bs.hz, { f: T.find('6205').f, id: '6205', r: { speed: bs } });
  assert.equal(bb.rates.ftf.tell, false); assert.equal(bb.rates.ftf.why, 'shaft', 'a velocity line at 0.40x: a belt, not told from a cage'); assert.ok(!bb.found);
  [0.5, 1].forEach(m => { const x = impacts([[0.04, 29.6], [0.01, 59.2]], m * 29.6);
    T.ROWS.forEach(row => { const b = V.bearingCheck(x, SR, 58.1, 29.6, { f: row.f, q: row.q, id: row.id, r: { speed: sp } });
      assert.ok(b.rate !== 'ftf' && !b.rates.ftf.found, m + 'x with ' + row.id + ': ' + JSON.stringify(b.rates.ftf)); }); });
  // hits at 3.08x with a 0.385x train riding on them (8 x 0.385): the BPFO member stands out over its neighbours, so the cage is not called
  const o = impacts([[0.04, 29.6]], 0.385 * 29.6, { mod: 0 }), x = o.map((v, i) => v + 0.6 * Math.exp(-((i / SR) % (1 / (3.08 * 29.6))) * 900) * Math.sin(2 * Math.PI * 3200 * ((i / SR) % (1 / (3.08 * 29.6)))) / 58.1);
  const c = V.bearingCheck(x, SR, 58.1, 29.6, { f: T.find('6308').f, id: '6308', r: { speed: sp } });
  assert.notEqual(c.rate, 'ftf', JSON.stringify([c.rate, c.rates.ftf])); assert.equal(c.rates.ftf.why, 'bpfo');
  assert.equal(V.bearingCheck(o, SR, 58.1, 29.6, { f: T.find('6308').f, id: '6308', r: { speed: sp } }).rate, 'ftf', 'the same cage train alone is a cage');
  assert.deepEqual(V.bearingKeep(c).rates.ftf, { x: 0.39, hz: 11.4, tell: false, why: 'bpfo' }, 'kept as can\'t tell');
});
test('impacts at exactly 5 times running speed (a 5-vane pass) are not called the 6309 inner race (4.96x): too near to tell, or not found', () => {
  const b = check(impacts([[0.04, 29.6], [0.01, 59.2]], 5 * 29.6, { mod: 0 }), 1785, { bearing: '6309' }).b;
  assert.ok(!b.found, JSON.stringify([b.found, b.rate, b.rates]));
});
test('no bearing number: the blind search is exactly as before; a blind find on a known rate is named after it, one on none says so', () => {
  const x = impacts([[0.04, 29.6]], f9.bpfo * 29.6, { ig: 1 }), sp = V.findSpeed(x, SR, { nameplateHz: 1785 / 60 });
  const a = V.bearingCheck(x, SR, 58.1, sp.hz), k = V.bearingKeep(a);
  assert.equal(a.brg, undefined); assert.equal(a.rates, undefined);
  assert.deepEqual(Object.keys(k), ['v', 'found', 'f0', 'top', 'n', 'prom', 'order', 'g'], 'saved as in Build 3.3');
  const b = V.bearingCheck(x, SR, 58.1, sp.hz, { f: f9, id: '6309', r: { speed: sp } });
  ['found', 'f0', 'top', 'topP', 'order', 'g'].forEach(f => assert.deepEqual(b[f], a[f], f));
  assert.equal(b.rate, 'bpfo');
  const vfd = require('./lib/bearing-signals.js')().find(q => q.name === 'outer race on VFD'), s2 = V.findSpeed(vfd.x, SR, { nameplateHz: vfd.rpm / 60 });
  const off = V.bearingCheck(vfd.x, SR, 58.1, s2.hz, { f: T.find('6205').f, id: '6205', r: { speed: s2 } });
  assert.ok(off.found && off.offRate && !off.rate, JSON.stringify([off.found, off.offRate, off.rate]));
  assert.match(B.say(V.bearingKeep(off), 1), /It is not at the fault rates of bearing 6205/);
});
test('an unclear running speed: the bearing\'s rates are not checked and the words say it needs running speed', () => {
  const x = impacts([[0.04, 29.6]], f9.bpfo * 29.6, { ig: 1 });
  const b = V.bearingCheck(x, SR, 58.1, null, { f: f9, id: '6309', r: { speed: { hz: null, how: 'unclear' }, rpmSource: 'unclear' } });
  assert.equal(b.need, 'speed'); assert.equal(b.rates, undefined); assert.equal(b.rate, undefined);
  const k = V.bearingKeep(b); assert.equal(k.need, 'speed'); assert.equal(k.brg, '6309');
  if (!k.found) assert.match(B.say(k, 1), /^Bearing 6309 is set for this spot, but its fault rates need the running speed/);
  else assert.match(B.say(k, 1), /The rates of bearing 6309 need the running speed/);
  assert.equal(V.speedUsed({ rpmSource: 'unclear', speed: { hz: null, how: 'unclear' } }).hz, null);
  assert.equal(V.speedUsed({ rpmSource: 'typed', speed: { hz: 29.6, how: 'typed' } }).how, 'typed');
  assert.equal(V.speedUsed({ rpmSource: 'reading', oneXHz: 29.6 }).how, 'reading');
});
test('the grade never changes: analyzeAuto and level5 know nothing of the bearing; the words keep the early-check label', () => {
  const x = impacts([[0.04, 29.6], [0.01, 59.2]], f9.bpfi * 29.6, { mod: 0.7, fm: 29.6 }), r = V.analyzeAuto(x, SR, { rpm: 1785, fsG: 58.1 });
  const lim = V.limitsFor({ hp: 50 }), before = V.level5(r.overall, r.twoXoverOneX, lim);
  const b = V.bearingKeep(V.bearingCheck(x, SR, 58.1, r.oneXHz, { f: f9, id: '6309', r }));
  assert.ok(b.found && b.rate === 'bpfi', JSON.stringify(b));
  assert.equal(V.level5(r.overall, r.twoXoverOneX, lim), before);
  assert.match(B.say(b, before), /\(early check\)/); assert.match(B.say(b, before), /Have Ace check this bearing\.$/);
});
test('old data loads unchanged: spots and readings without a bearing number read as before; enrich uses a spot\'s bearing when it has one', async () => {
  const old = { id: 'de', name: 'Motor DE', hist: [] }, copy = JSON.parse(JSON.stringify(old));
  assert.equal(T.factorsOf(old), null); assert.deepEqual(old, copy, 'nothing written to the spot');
  const b33 = { v: 1, found: true, f0: 34.12, top: 136.41, n: 10, prom: 83.9, order: 3.11, g: 6.15 };
  assert.match(B.say(b33, 1), /^Possible bearing problem \(early check\): repeating impacts about every 7\.3 ms \(136 Hz, 3\.1 times running speed\), the pattern a damaged bearing makes\. The vibration level doesn't show it yet\. Have Ace check this bearing\.$/);
  // a pre-3.3 reading checked from its own recording on a spot with a bearing number
  const x = impacts([[0.04, 29.6], [0.01, 59.2]], f9.bpfi * 29.6, { mod: 0.7, fm: 29.6 }), wav = V.toWav(x, SR, { mode: 'sensor', fsG: 58.1 });
  const m = { id: 'm1', name: 'SAMPLE pump', type: 'motor', hp: 50, rpm: 1785, spots: [{ id: 'de', name: 'Motor DE', bearing: '6309', bearingF: T.find('6309').f }],
    log: [{ t: 1, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', value: 0.04, unit: 'in/s', mode: 'sensor', fsG: 58.1, wav: 'k1' } }] };
  const n = await B.enrich([{ id: 's', machines: [m] }], () => Promise.resolve(wav), null, () => {});
  assert.equal(n, 1); const d = m.log[0].data.bearing;
  assert.ok(d.found && d.rate === 'bpfi' && d.brg === '6309' && d.from === 'recording', JSON.stringify(d));
  assert.equal(m.log[0].level, 1, 'grade unchanged');
});
test('the Bearing number field: picking a listed bearing saves its number and rates; Other takes four numbers; clearing removes both', () => {
  // A tiny stand-in for the page: only what wire() touches.
  const mk = () => { const L = {}; return { value: '', dataset: {}, addEventListener: (ev, f) => { L[ev] = f; }, fire: ev => L[ev] && L[ev]() }; };
  const inp = mk(), say = { textContent: '' }, nums = ['bpfo', 'bpfi', 'bsf', 'ftf'].map(k => Object.assign(mk(), { dataset: { abrgK: k } }));
  const box = { querySelector: s => (s === '[data-abrg-in]' ? inp : s === '[data-abrg-say]' ? say : null), querySelectorAll: () => nums };
  const root = { querySelector: () => box }, spot = { id: 'de', name: 'Motor DE' }; let saved = 0;
  T.wire(root, 'r', spot, () => saved++);
  inp.value = '6309-2Z/C3'; inp.fire('change');
  assert.equal(spot.bearing, '6309-2Z/C3'); assert.deepEqual(spot.bearingF, T.find('6309').f); assert.match(say.textContent, /^6309 deep groove ball, NTN-SNR data/);
  inp.value = 'NU 210'; inp.fire('change'); assert.equal(spot.bearingF, undefined); assert.match(say.textContent, /^Not in the list/);
  [6.2, 8.8, 2.6, 0.41].forEach((v, i) => { nums[i].value = String(v); }); nums[3].fire('change');
  assert.deepEqual(spot.bearingF, { bpfo: 6.2, bpfi: 8.8, bsf: 2.6, ftf: 0.41 }); assert.match(say.textContent, /^Using the typed numbers/);
  nums[0].value = '62'; nums[0].fire('change'); assert.equal(spot.bearingF, undefined); assert.match(say.textContent, /don't look like a bearing's/);
  nums.forEach(n => { n.value = ''; }); inp.value = ''; inp.fire('change');
  assert.ok(!('bearing' in spot) && !('bearingF' in spot), JSON.stringify(spot)); assert.ok(saved >= 5);
  assert.match(T.editorHtml('e0', { bearing: '<b>' }), /value="&lt;b&gt;"/, 'escaped');
});

run();
