/* Input audit fixes (Build 3.4), vib.js level: running speed, the early bearing check and the grade rules they feed.
 *   NODE_PATH=... node tests/bearing-input.test.js
 * Every signal here is made up (SAMPLE); no customer data. See ace-app-swarm/builds/input-audit.md for the audit.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const V = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));

const SR = 48000;
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }
const vel = (ips, f, t, ph) => ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * t + (ph || 0));
// parts: [[in/s rms, Hz, phase]], noise in g; the result is in full-scale units of channel B (58.1 g)
function sig(parts, o) {
  o = o || {}; const n = SR * (o.seconds || 10), x = new Float64Array(n), r = rnd(o.seed || 1);
  for (let i = 0; i < n; i++) { const t = i / SR; let v = 0; parts.forEach(([a, f, ph]) => { v += vel(a, f, t, ph); }); x[i] = (v + (o.noise || 0.02) * r()) / 58.1; }
  return x;
}

test('B: a speed that agrees with the nameplate at 0.95 of it is analysed at that speed (28.2 Hz on a 1780 RPM nameplate)', () => {
  const x = sig([[0.1, 28.2], [0.02, 56.4]]);
  const s = V.findSpeed(x, SR, { nameplateHz: 1780 / 60 });
  assert.equal(s.how, 'agrees'); assert.ok(Math.abs(s.hz - 28.2) < 0.05, String(s.hz));
  const a = V.analyzeAuto(x, SR, { rpm: 1780, fsG: 58.1 });
  assert.equal(a.rpmSource, 'record');
  assert.ok(Math.abs(a.oneXHz - 28.2) < 0.15, '1x is the line that agreed, not a noise line near the nameplate: ' + a.oneXHz);
  assert.ok(Math.abs(a.twoXoverOneX - 0.2) < 0.05, '2x over 1x from the real lines: ' + a.twoXoverOneX);
  assert.ok(Math.abs(a.v1x - 0.1) < 0.01, 'v1x ' + a.v1x);
});

test('F: a 2-pole motor at light load (59.92 Hz) on a 2-pole nameplate is running speed, not the 60 Hz supply line', () => {
  const x = sig([[0.08, 59.92], [0.02, 119.84], [0.012, 179.76], [0.004, 120]]);
  const s = V.findSpeed(x, SR, { nameplateHz: 3550 / 60 });
  assert.equal(s.how, 'agrees', JSON.stringify(s)); assert.ok(Math.abs(s.hz - 59.92) < 0.03, String(s.hz));
  const a = V.analyzeAuto(x, SR, { rpm: 3550, fsG: 58.1 });
  assert.equal(a.rpmSource, 'record'); assert.ok(Math.abs(a.oneXHz - 59.9) < 0.11, String(a.oneXHz));
});
test('F: a line at exactly 60 Hz (the supply, with its harmonics) is still not taken for running speed on a 2-pole nameplate', () => {
  const x = sig([[0.05, 60], [0.03, 120], [0.01, 180]]);
  const s = V.findSpeed(x, SR, { nameplateHz: 3550 / 60 });
  assert.notEqual(s.how, 'agrees', JSON.stringify(s)); assert.ok(!(Math.abs(s.hz - 60) < 0.2), JSON.stringify(s));
});
test('F: slip windows follow the nameplate: an 8-pole (900 RPM) and 50 Hz motors (1500, 3000 RPM) at light load agree', () => {
  const e = V.findSpeed(sig([[0.08, 14.95], [0.02, 29.9]]), SR, { nameplateHz: 870 / 60 });
  assert.equal(e.how, 'agrees', '8-pole, 870 RPM nameplate, running at 897 RPM: ' + JSON.stringify(e)); assert.ok(Math.abs(e.hz - 14.95) < 0.05);
  const f = V.findSpeed(sig([[0.08, 24.9], [0.02, 49.8]]), SR, { nameplateHz: 1450 / 60 });
  assert.equal(f.how, 'agrees', '50 Hz 4-pole, 1450 RPM nameplate, running at 1494 RPM: ' + JSON.stringify(f)); assert.ok(Math.abs(f.hz - 24.9) < 0.05);
  const t = V.findSpeed(sig([[0.08, 49.85], [0.02, 99.7]]), SR, { nameplateHz: 2900 / 60 });
  assert.equal(t.how, 'agrees', '50 Hz 2-pole, 2900 RPM nameplate, running at 2991 RPM: ' + JSON.stringify(t)); assert.ok(Math.abs(t.hz - 49.85) < 0.05);
  // a 60 Hz 4-pole nameplate keeps its own window: a line at 31 Hz (over synchronous) does not agree
  assert.notEqual(V.findSpeed(sig([[0.08, 31]]), SR, { nameplateHz: 1780 / 60 }).how, 'agrees');
});

// Impacts at rate fi ringing a 3.2 kHz resonance, on top of running speed lines; mod: how much the hits swell once per turn
// (an inner race carries the damage through the load zone once a revolution: 1x sidebands).
function impacts(parts, fi, o) {
  o = o || {}; const n = SR * 10, x = new Float64Array(n), r = rnd(o.seed || 21), f1 = o.f1 || 29.6;
  let next = 0.01, ring = 0, ringT = -1;
  for (let i = 0; i < n; i++) { const t = i / SR; let v = 0; parts.forEach(([a, f]) => { v += vel(a, f, t); });
    if (t >= next) { ringT = t; ring = (o.ig || 2) * (1 + 0.3 * r()) * (1 + (o.mod || 0) * Math.cos(2 * Math.PI * f1 * t)); next += (1 / fi) * (1 + 0.004 * r()); }
    if (ringT >= 0) v += ring * Math.exp(-(t - ringT) * 900) * Math.sin(2 * Math.PI * 3200 * (t - ringT));
    v += (o.noise || 0.8) * r() * 2; x[i] = v / 58.1; }
  return x;
}
test('H: an inner race at 4.96 times running speed (near 5, not on it) is found; the made-up healthy, misaligned and loose signals stay clean', () => {
  const x = impacts([[0.04, 29.6], [0.01, 59.2]], 4.96 * 29.6, { mod: 0.7 });
  const sp = V.findSpeed(x, SR, { nameplateHz: 1780 / 60 }), b = V.bearingCheck(x, SR, 58.1, sp.hz);
  assert.equal(sp.how, 'agrees');
  assert.ok(b.found, JSON.stringify(b)); assert.ok(Math.abs(b.order - 4.96) < 0.05 || Math.abs(b.top - 4.96 * 29.6) < 1, JSON.stringify(b));
  const signals = require('./lib/bearing-signals.js')();
  const got = signals.filter(q => { const s2 = V.findSpeed(q.x, q.sr, { nameplateHz: q.rpm / 60 }); return V.bearingCheck(q.x, q.sr, q.fsG, s2.hz).found; }).map(q => q.name);
  assert.deepEqual(got, ['outer race on VFD'], 'only the outer race, belt slap not flagged: ' + JSON.stringify(got));
});
test('H: impacts at exactly 5 times running speed (a 5-blade or 5-vane pass, a 1x family) are still not called a bearing', () => {
  const x = impacts([[0.04, 29.6], [0.01, 59.2]], 5 * 29.6, { mod: 0 });
  const sp = V.findSpeed(x, SR, { nameplateHz: 1780 / 60 }), b = V.bearingCheck(x, SR, 58.1, sp.hz);
  assert.ok(!b.found, JSON.stringify(b));
});

// The 2x rule with its floor (owner chose it Jan 1 2027): a 2x over 3 times the 1x is at least WATCH IT only at or above the A/B edge. The audit ranked an amplitude
// floor first; the owner said yes ("Change it"). The floor is the GOOD/OKAY edge (ISO zone A/B).
test('2x rule with its floor: 0.017 in/s on a 50 HP motor with 2x at 3.2 times 1x stays GOOD; above the A/B edge it is WATCH IT', () => {
  const lim = V.limitsFor({ hp: 50 });
  assert.equal(V.level5(0.017, 3.2, lim), 1); assert.equal(V.level5(0.017, 2.9, lim), 1);
  assert.equal(V.level5(lim.cuts[0], 3.2, lim), 3); assert.equal(V.level5(lim.cuts[0] * 0.99, 3.2, lim), 1); assert.equal(V.level5(lim.cuts[1], 3.2, lim), 3);
  const x = sig([[0.005, 29.6], [0.016, 59.2]], { noise: 0.002 });
  const a = V.analyzeAuto(x, SR, { rpm: 1780, fsG: 58.1 });
  assert.ok(a.overall < 0.02 && a.twoXoverOneX > 3, JSON.stringify([a.overall, a.twoXoverOneX]));
  assert.equal(V.level5(a.overall, a.twoXoverOneX, lim), 1, 'GOOD: the 2x rule no longer lifts a reading under the A/B edge (owner chose the floor, Jan 1 2027)');
});

test('E: a typed speed counts only for readings taken the same local day; older or undated ones fall back to the recording, with a note', () => {
  const day = new Date(2026, 11, 28, 9, 30).getTime(), later = new Date(2026, 11, 28, 17, 0).getTime(), next = new Date(2026, 11, 31, 10, 0).getTime();
  const m = { type: 'motor', rpm: 1780, runRpm: 1776, runRpmT: day }, spot = { name: 'Motor DE' };
  assert.equal(V.typedRpmOf(m, spot, later), 1776, 'same day');
  assert.equal(V.typedRpmOf(m, spot, next), null, 'three days later');
  assert.deepEqual(V.typedOldOf(m, spot, next), { rpm: 1776, t: day });
  assert.equal(V.typedRpmOf({ type: 'motor', runRpm: 1776 }, spot, later), null, 'no date: not trusted for a new reading');
  assert.deepEqual(V.typedOldOf({ type: 'motor', runRpm: 1776 }, spot, later), { rpm: 1776, t: null });
  const fan = { type: 'belt_fan', rpm: 1780, fanRpm: 2290, fanRpmT: day };
  assert.equal(V.typedRpmOf(fan, { name: 'Fan-side bearing' }, later), 2290); assert.equal(V.typedRpmOf(fan, { name: 'Fan-side bearing' }, next), null);
  // the audit's case: 1776 typed days ago, the drive now at 1700 RPM (28.33 Hz)
  const x = sig([[0.1, 28.33], [0.02, 56.67]]);
  const stale = V.analyzeAuto(x, SR, { rpm: 1780, fsG: 58.1, typedRpm: V.typedRpmOf(m, spot, next), typedOld: V.typedOldOf(m, spot, next) });
  assert.notEqual(stale.rpmSource, 'typed'); assert.ok(Math.abs(stale.oneXHz - 28.3) < 0.15, 'the speed in the recording, not the old typed one: ' + stale.oneXHz);
  assert.match(V.typedOldSay(stale), /^Typed speed is from Dec 28; used the speed found in the recording\.$/);
  const undated = V.analyzeAuto(x, SR, { rpm: 1780, fsG: 58.1, typedOld: { rpm: 1776 } });
  assert.match(V.typedOldSay(undated), /^Typed speed has no date; used the speed found in the recording\.$/);
  const today = V.analyzeAuto(x, SR, { rpm: 1780, fsG: 58.1, typedRpm: V.typedRpmOf(m, spot, later), typedOld: V.typedOldOf(m, spot, later) });
  assert.equal(today.rpmSource, 'typed'); assert.equal(V.typedOldSay(today), '');
});

test('D: the route\'s plain line for a 1x peak measured along the shaft points to misalignment or a bent shaft, not balance', () => {
  const r = { oneXHz: 29.6, peakHz: 29.6, level: 'WATCH', twoXoverOneX: 0.2 };
  assert.equal(V.hint(r), 'Largest peak at running speed: check balance and coupling.');
  assert.equal(V.hint(Object.assign({ dir: 'A' }, r)), 'Largest peak at running speed, along the shaft, which points to misalignment or a bent shaft more than imbalance: check alignment and coupling.');
  assert.equal(V.hint(Object.assign({ dir: 'H' }, r)), 'Largest peak at running speed: check balance and coupling.');
});
test('D: an older hand-held reading checked from its recording is skipped, not read; AceBearing says why', async () => {
  global.AceVib = V; const B = require(path.join(__dirname, '..', 'app', 'shared', 'bearing.js'));
  const s = require('./lib/bearing-signals.js')().find(q => q.name === 'outer race on VFD'), wav = V.toWav(s.x, 48000, { mode: 'sensor', fsG: 58.1 });
  const m = { id: 'm1', name: 'SAMPLE fan', type: 'dd_fan', hp: 100, rpm: 3579, spots: [{ id: 'de', name: 'Motor DE', mount: 'hand' }],
    log: [{ t: 1, tool: 'vib', level: 1, text: 'Motor DE: smooth.', data: { spot: 'de', spotName: 'Motor DE', value: 0.04, unit: 'in/s', mode: 'sensor', fsG: 58.1, mount: 'hand', wav: 'k1' } }] };
  await B.enrich([{ id: 's', machines: [m] }], () => Promise.resolve(wav));
  assert.equal(m.log[0].data.bearing.skip, 'hand'); assert.equal(m.log[0].data.bearing.found, false);
  assert.equal(B.say(m.log[0].data.bearing, 1), 'Bearing check skipped: hand-held readings lose the high frequencies it needs.');
  assert.deepEqual(B.flags(m), [], 'a skip is not a find');
});

run();
