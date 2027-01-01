/* Build 3.3: running speed found from the recording, and the early bearing check beside the grade.
 *   NODE_PATH=... node tests/bearing.test.js
 * Every signal and machine here is made up (SAMPLE); no customer data. The real recordings it was tuned on stay off the repo.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const V = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));
global.AceVib = V;
const B = require(path.join(__dirname, '..', 'app', 'shared', 'bearing.js'));
const SS = require(path.join(__dirname, '..', 'app', 'shared', 'sample-signal.js'));
const signals = require('./lib/bearing-signals.js')();
const by = n => signals.find(s => s.name === n);

test('made-up signals: only the bearing pattern is called a bearing; healthy, unbalance, misalignment, electrical, looseness, noise and belt are not', () => {
  const got = signals.map(s => { const sp = V.findSpeed(s.x, s.sr, { nameplateHz: s.rpm / 60 }); return [s.name, V.bearingCheck(s.x, s.sr, s.fsG, sp.hz).found]; });
  assert.deepEqual(got.filter(g => g[1]).map(g => g[0]), ['outer race on VFD'], 'found on: ' + JSON.stringify(got));
});
test('the outer race is named at its own rate (136 Hz, about 3.1 times running speed), not one of its multiples', () => {
  const s = by('outer race on VFD'), sp = V.findSpeed(s.x, s.sr, { nameplateHz: s.rpm / 60 }), b = V.bearingCheck(s.x, s.sr, s.fsG, sp.hz);
  assert.ok(Math.abs(b.top - 136.4) < 0.5 && Math.abs(b.order - 3.11) < 0.05, JSON.stringify(b));
  assert.match(B.say({ v: 1, found: true, top: b.top, order: b.order }), /^Possible bearing problem \(early check\): repeating impacts about every 7\.3 ms \(136 Hz, 3\.1 times running speed\)/);
});
test('running speed: a line at the nameplate agrees; a clear line elsewhere on a drive is found (nameplate kept); none is unclear, not guessed', () => {
  assert.equal(V.findSpeed(by('healthy motor').x, 48000, { nameplateHz: 1780 / 60 }).how, 'agrees');
  const f = V.findSpeed(by('outer race on VFD').x, 48000, { nameplateHz: 3579 / 60 });
  assert.equal(f.how, 'found'); assert.ok(Math.abs(f.hz - 43.85) < 0.1, String(f.hz));
  assert.equal(V.findSpeed(by('noisy broadband 4 g').x, 48000, { nameplateHz: 1780 / 60 }).how, 'unclear');
  const r = V.analyzeAuto(by('outer race on VFD').x, 48000, { rpm: 3579, fsG: 58.1 });
  assert.equal(r.rpmSource, 'found'); assert.equal(r.nameplateRpm, 3579); assert.ok(Math.abs(r.oneXHz - 43.85) < 0.2, String(r.oneXHz));
  const u = V.analyzeAuto(by('noisy broadband 4 g').x, 48000, { rpm: 1780, fsG: 58.1 });
  assert.equal(u.rpmSource, 'unclear'); assert.equal(u.oneXHz, null);
});
test('the 2x rule: a speed that agrees with the nameplate grades 2x as before; a found or unclear speed never raises the grade', () => {
  const mis = by('misalignment 2x'), a = V.analyzeAuto(mis.x, 48000, { rpm: 1780, fsG: 58.1 });
  assert.equal(a.rpmSource, 'record'); assert.ok(a.twoXoverOneX > 3, 'misalignment on the nameplate: 2x counts, ' + a.twoXoverOneX);
  // the same machine with a wrong nameplate (a 2-pole number on a 4-pole motor): its own speed is found, 2x is kept but not graded
  const w = V.analyzeAuto(mis.x, 48000, { rpm: 3570, fsG: 58.1 });
  assert.equal(w.twoXoverOneX, null, 'not graded on a found speed'); assert.ok(w.rpmSource === 'found' || w.rpmSource === 'unclear', w.rpmSource);
  const t = V.analyzeAuto(mis.x, 48000, { rpm: 3570, typedRpm: 1776, fsG: 58.1 });
  assert.equal(t.rpmSource, 'typed'); assert.ok(t.twoXoverOneX > 3, 'a typed speed wins and grades 2x: ' + t.twoXoverOneX);
});
test('belt drives: fan-side spots use the fan\'s own speed, not the motor nameplate; a typed fan speed wins', () => {
  const m = { type: 'belt_fan', rpm: 1780, fanRpm: null };
  assert.equal(V.shaftOf(m, { name: 'Fan-side bearing' }), 'driven'); assert.equal(V.shaftOf(m, { name: 'Pulley-side bearing' }), 'driven');
  assert.equal(V.shaftOf(m, { name: 'Motor DE' }), 'motor'); assert.equal(V.shaftOf({ type: 'dd_fan' }, { name: 'Fan end' }), 'motor');
  // Build 3.4: a typed speed carries the time it was typed and counts only for readings that same day (the audit's stale-speed
  // fault), so these typed speeds get a time; an undated one is covered in tests/bearing-input.test.js.
  assert.equal(V.typedRpmOf(Object.assign({}, m, { fanRpm: 2290, fanRpmT: Date.now() }), { name: 'Fan-side bearing' }), 2290);
  assert.equal(V.typedRpmOf(Object.assign({}, m, { runRpm: 1771, runRpmT: Date.now() }), { name: 'Motor DE' }), 1771);
  const sr = 48000, n = sr * 10, x = new Float64Array(n); for (let i = 0; i < n; i++) { const t = i / sr; x[i] = (0.1 * 2 * Math.PI * 38.2 / 386.09 * Math.SQRT2 * Math.sin(2 * Math.PI * 38.2 * t) + 0.002 * Math.sin(i * 1.3)) / 58.1; }
  const r = V.analyzeAuto(x, sr, { rpm: 1780, fsG: 58.1, shaft: 'driven' });
  assert.equal(r.rpmSource, 'found'); assert.ok(Math.abs(r.oneXHz - 38.2) < 0.1, String(r.oneXHz));
});
test('the sample plant\'s gearbox signal (made-up outer race, level in range) is found', () => {
  const sig = SS.make({ kind: 'bearing', rpm: 1760, hp: 20, type: 'gear', level: 0.055, sr: 48000, seconds: 10, seed: 'm09g', race: 'outer', knock: 0, AceVib: V });
  const x = sig.chs[1], sp = V.findSpeed(x, 48000, { nameplateHz: 1760 / 60 }), b = V.bearingCheck(x, 48000, 58.1, sp.hz);
  assert.ok(b.found && Math.abs(b.order - 3.07) < 0.1, JSON.stringify(b));
  assert.ok(V.analyzeAuto(x, 48000, { rpm: 1760, fsG: 58.1 }).overall < 0.07, 'still in range');
});
test('old readings get the check from their own recording, once; the recording is only read; a missing one is not tried again', async () => {
  const s = signals.find(q => q.name === 'outer race on VFD'), wav = V.toWav(s.x, 48000, { mode: 'sensor', fsG: 58.1 });
  const store = { 'vibrec:m1:de:1': wav }, before = Buffer.from(wav).toString('base64');
  const m = { id: 'm1', name: 'SAMPLE mixing fan', type: 'dd_fan', hp: 100, rpm: 3579, spots: [{ id: 'de', name: 'Motor DE', hist: [{ t: 1, level: 1, mode: 'sensor', val: 0.04, wav: 'vibrec:m1:de:1' }] }, { id: 'ode', name: 'Motor ODE', hist: [] }],
    log: [{ t: 1, tool: 'vib', level: 1, text: 'Motor DE: smooth.', data: { spot: 'de', spotName: 'Motor DE', value: 0.04, unit: 'in/s', mode: 'sensor', fsG: 58.1, wav: 'vibrec:m1:de:1' } },
      { t: 2, tool: 'vib', level: 1, text: 'Motor ODE: smooth.', data: { spot: 'ode', spotName: 'Motor ODE', value: 0.03, unit: 'in/s', mode: 'sensor', fsG: 58.1, wav: 'vibrec:m1:ode:2' } },
      { t: 3, tool: 'vib', level: 2, text: 'Mic.', data: { spot: 'de', mode: 'mic', value: 3, unit: 'dB', wav: 'vibrec:m1:de:3' } }] };
  const sites = [{ id: 's', machines: [m] }];
  assert.equal(B.todo(sites).length, 2, 'two sensor readings with recordings; the phone mic one is left alone');
  let saved = 0; const n = await B.enrich(sites, k => Promise.resolve(store[k] || null), null, () => saved++);
  assert.equal(n, 1); assert.equal(saved, 1);
  const d = m.log[0].data; assert.ok(d.bearing.found && d.bearing.from === 'recording' && d.speed.how === 'found' && d.nameplateRpm === 3579, JSON.stringify(d));
  assert.strictEqual(m.log[1].data.bearing, null, 'no recording on this phone: checked, nothing said'); assert.equal(m.log[2].data.bearing, undefined);
  assert.equal(m.log[0].level, 1, 'the grade is unchanged'); assert.equal(Buffer.from(store['vibrec:m1:de:1']).toString('base64'), before, 'the recording is unchanged');
  assert.equal(B.todo(sites).length, 0, 'done once');
  assert.deepEqual(B.flags(m).map(f => f.spotName), ['Motor DE']);
});

test('wording: "the vibration level doesn\'t show it yet" only on GOOD or OKAY; no "below running speed"; one family across two spots is named once', () => {
  const b = { v: 1, found: true, f0: 34.12, top: 136.41, order: 3.11, prom: 83.9 };
  assert.match(B.say(b, 1), /doesn't show it yet/); assert.match(B.say(b, 2), /doesn't show it yet/);
  assert.ok(!/doesn't show it yet/.test(B.say(b, 3)) && !/doesn't show it yet/.test(B.say(b, 5)), 'WATCH IT and worse: the level does show something');
  assert.ok(!/below running speed/.test(B.say({ found: true, top: 34.1, order: 0.78 }, 1)));
  const m = { spots: [{ id: 'de', name: 'Motor DE' }, { id: 'ode', name: 'Motor ODE' }], log: [
    { t: 1, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', mode: 'sensor', bearing: b } },
    { t: 2, tool: 'vib', level: 1, data: { spot: 'ode', spotName: 'Motor ODE', mode: 'sensor', bearing: { v: 1, found: true, f0: 17.03, top: 34.12, order: 0.78, prom: 44.4 } } }] };
  const L = B.machineSay(m);
  assert.deepEqual(L.map(x => x.spotName), ['Motor DE', 'Motor ODE']);
  assert.match(L[0].text, /likely source/); assert.match(L[1].text, /^The same impact pattern as Motor DE, weaker here/);
  assert.ok(!B.sameFamily({ top: 136.4, f0: 136.4 }, { top: 107.2, f0: 107.2 }), 'two different rates are two families');
});

run();
