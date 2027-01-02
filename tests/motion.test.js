/* Tests for Reading motion in the 3D view (app/sitemap/motion.js, spec ace-app-swarm/builds/motion-spec.md): what each spot's puck
 * does for each kind of reading, the size and timing, where spots sit on the block, the label's words, and the page wiring.
 * Made-up data and the made-up sample plant only. The drawing itself (pucks moving, label on screen, reduced motion, frame rates) is
 * checked in a real browser: tests/browser/motion-3d.js.
 * Run: NODE_PATH=path/to/node_modules node tests/motion.test.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const M = require('../app/sitemap/motion.js');
const V = require('../app/route/vib.js');
const B = require('../app/shared/bearing.js');
const storeFactory = require('../app/shared/store.js');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const DAY = 864e5, NOW = Date.now(), KEY = 'ace-reliability-v1';
const BODY = [1.4, 0.9, 0.9];

function nodeStore(data) {
  const mem = new Map(), ls = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  ls.setItem(KEY, JSON.stringify(data));
  const S = storeFactory({ localStorage: ls }); S.load(); return S;
}
// One made-up machine at a made-up site; returns the built motion and the store.
function one(machine, siteExtra) {
  const site = Object.assign({ id: 's1', name: 'Made-up plant', machines: [machine] }, siteExtra || {});
  const S = nodeStore({ v: 1, current: { site: 's1' }, settings: {}, sites: [site] }), s = S.currentSite(), m = s.machines[0];
  return { o: M.build(m, { S, V, B, site: s, body: BODY, now: NOW }), S, m, s };
}
const vib = (t, spot, val, level, data) => ({ t, tool: 'vib', level, text: 'check', data: Object.assign({ spot, mode: 'sensor', overall: val, value: val, unit: 'in/s' }, data || {}) });
const mach = (log, extra) => Object.assign({ id: 'm1', name: 'Made-up pump', type: 'cc_pump', hp: 30, rpm: 1780, log, spots: [{ id: 'a', name: 'Motor DE', dir: 'H' }, { id: 'b', name: 'Pump IB', dir: 'V' }] }, extra || {});
// A FIX SOON on 30 HP (mid limits: 0.055 / 0.110 / 0.140 / 0.177): 0.15 in/s, speed typed, most of it at 1x and 2x.
const typed = (extra) => Object.assign({ rpmSource: 'typed', speed: { hz: 29.6, how: 'typed' }, rpm: 1776, twoX: 2.5, v1x: 0.05, v2x: 0.11, peakHz: 59.2 }, extra || {});
const pk = (o, id) => o.pucks.find(p => p.id === id);

test('GOOD does not move: a still puck, size zero', () => {
  const { o } = one(mach([vib(NOW - DAY, 'a', 0.03, 1, typed({ twoX: 0.5, v1x: 0.025, v2x: 0.01 }))]));
  const p = pk(o, 'a'); assert.equal(p.kind, 'still'); assert.equal(p.u, 0); assert.equal(p.level, 1);
  assert.equal(o.moving, false, 'nothing moves on a GOOD-only machine');
  assert.equal(pk(o, 'b'), undefined, 'a spot with no reading gets no puck');
});

test('typed speed with 2x: moves along its direction, 1 s a turn, 2x in the shape, peak normalised to 1, 2x capped at 3', () => {
  const { o } = one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed())]));
  const p = pk(o, 'a'); assert.equal(p.kind, 'wave'); assert.equal(p.dir, 'H'); assert.deepEqual(p.axis, [0, 0, 1]); assert.equal(p.T, 1); assert.equal(p.k, 2.5);
  let hi = 0; for (let t = 0; t < 1; t += 0.001) hi = Math.max(hi, Math.abs(M.disp(p, t)));
  assert.ok(hi <= 1.0001 && hi > 0.98, 'peak normalised to 1: ' + hi);
  assert.ok(Math.abs(M.disp(p, 0.3) - M.disp(p, 1.3)) < 1e-9, 'repeats every shaft turn (1 s)');
  const big = one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed({ twoX: 7 }))])).o; assert.equal(pk(big, 'a').k, 3, '2x capped at 3');
  // agrees with the nameplate (record) counts too
  assert.equal(pk(one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed({ rpmSource: 'record', speed: { hz: 29.6, how: 'agrees' } }))])).o, 'a').k, 2.5);
  assert.match(o.label.l1, /really 1\/30 s at 1,776 rpm/, 'real rpm in the label');
});

test('speed found in the recording: 1x only, never 2x from an inferred speed', () => {
  const { o } = one(mach([vib(NOW - DAY, 'a', 0.15, 4, { rpmSource: 'found', speed: { hz: 29.4, how: 'found' }, twoXInferred: 2.8, v1x: 0.12, v2x: 0.03, peakHz: 29.4 })]));
  const p = pk(o, 'a'); assert.equal(p.kind, 'wave'); assert.equal(p.k, 0, 'twoXInferred is never used');
  assert.ok(Math.abs(M.disp(p, 0.25 - p.phase) - 1) < 1e-9, 'a plain sine, one turn a second');
});

test('most of the energy off running speed: glow, and it says where', () => {
  const { o } = one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed({ v1x: 0.03, v2x: 0.02, peakHz: 148.8 }))]));
  const p = pk(o, 'a'); assert.equal(p.kind, 'glow'); assert.match(p.flag, /Most of this vibration is at 149 Hz, not running speed/);
  assert.ok(o.notes.some(n => /Made-up|Motor DE: Most of this vibration is at 149 Hz/.test(n)));
  // older readings with no 1x and 2x lines go by the biggest peak
  assert.equal(pk(one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed({ v1x: undefined, v2x: undefined, peakHz: 59.3 }))])).o, 'a').kind, 'wave', 'peak at 2x: at running speed');
  assert.equal(pk(one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed({ v1x: undefined, v2x: undefined, peakHz: 120 }))])).o, 'a').kind, 'glow', 'peak at 120 Hz: not');
  const g = []; for (let t = 0; t < 2; t += 0.05) g.push(M.glow(p, t)); assert.ok(Math.max(...g) > 0.8 && Math.min(...g) < 0.1, 'one glow every 2 s');
});

test('running speed unclear: glow and "Running speed unclear"; no 2x', () => {
  const a = one(mach([vib(NOW - DAY, 'a', 0.15, 4, { rpmSource: 'unclear', speed: { hz: null, how: 'unclear' }, v1x: null, v2x: null, peakHz: 44 })])).o;
  assert.equal(pk(a, 'a').kind, 'glow'); assert.match(pk(a, 'a').flag, /Running speed unclear/); assert.equal(pk(a, 'a').k, 0);
  const b = one(mach([vib(NOW - DAY, 'a', 0.15, 4, { rpmSource: 'none', twoX: 3 })])).o;
  assert.equal(pk(b, 'a').kind, 'glow', 'no 1x at all is unclear too'); assert.equal(pk(b, 'a').k, 0);
});

test('no direction stored: neutral pulse (1.0 to 1.1) and "Sensor direction not recorded"; the name is never used to guess one', () => {
  const m = mach([vib(NOW - DAY, 'c', 0.15, 4, typed())]); m.spots.push({ id: 'c', name: 'Motor DE horizontal' });
  const { o } = one(m), p = pk(o, 'c');
  assert.equal(p.kind, 'pulse'); assert.equal(p.dir, ''); assert.equal(p.axis, null); assert.match(p.flag, /Sensor direction not recorded/);
  let lo = 9, hi = 0; for (let t = 0; t < 2; t += 0.01) { const s = M.pulse(p, t); lo = Math.min(lo, s); hi = Math.max(hi, s); }
  assert.ok(lo >= 1 - 1e-9 && hi <= 1.1 + 1e-9 && hi > 1.09, `pulse ${lo.toFixed(3)} to ${hi.toFixed(3)}`);
  // direction on the reading itself wins over the spot's
  assert.equal(pk(one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed({ dir: 'A' }))])).o, 'a').dir, 'A');
});

test('early bearing check: a white tick ring, 3 quick pulses every 2 s, never grows with level, rate in words', () => {
  const bearing = { v: 1, found: true, f0: 45.6, top: 136.8, n: 5, prom: 9, order: 4.62, g: 0.2 };
  const lo = one(mach([vib(NOW - DAY, 'a', 0.03, 1, typed({ bearing, twoX: 0.4, v1x: 0.02, v2x: 0.01 }))])).o, p = pk(lo, 'a');
  assert.equal(p.kind, 'still', 'GOOD still does not move'); assert.ok(p.bearing, 'but the tick shows');
  assert.match(p.bearing.text, /^Early bearing check: impacts about every 7\.3 ms \(137 Hz\)$/);
  assert.equal(lo.moving, true, 'the tick counts as motion: the label shows');
  const hi = pk(one(mach([vib(NOW - DAY, 'a', 0.2, 5, typed({ bearing }))])).o, 'a');
  const ticks = q => { const out = []; for (let t = 0; t < 2; t += 0.005) out.push(M.tick(q, t)); return out; };
  assert.deepEqual(ticks(p), ticks(Object.assign({}, hi, { phase: p.phase })), 'same tick at GOOD and CALL ACE');
  const tk = ticks(Object.assign({}, p, { phase: 0 })); let rises = 0; for (let i = 1; i < tk.length; i++) if (tk[i] > tk[i - 1]) rises++;
  assert.equal(rises + (tk[0] > 1 ? 1 : 0), 3, '3 pulses in 2 s'); assert.equal(Math.max(...tk), 1.15); assert.equal(Math.min(...tk), 1);
  assert.equal(tk.filter(x => x > 1).length * 0.005 <= 0.25, true, 'each about 80 ms');
  assert.equal(pk(one(mach([vib(NOW - DAY, 'a', 0.03, 1, typed({ bearing: { v: 1, found: false, g: 0.1 } }))])).o, 'a').bearing, null, 'nothing found: no tick');
});

test('mic, cut off, not running and ungraded readings: a grey puck and the reason, never motion or a tick', () => {
  const bearing = { v: 1, found: true, f0: 45.6, top: 136.8, n: 5, prom: 9 };
  const cases = [
    [vib(NOW - DAY, 'a', null, 2, { mode: 'mic', unit: 'dB', value: 1.2, overall: undefined }), /Phone mic/],
    [vib(NOW - DAY, 'a', 0.3, 0, { ungraded: 'clip', bearing }), /Cut off at the top/],
    [vib(NOW - DAY, 'a', 0.3, 0, { ungraded: 'mismatch' }), /channels did not match/],
    [vib(NOW - DAY, 'a', 0.3, 0, { ungraded: 'slow' }), /Slow movement/]];
  cases.forEach(([e, re]) => { const p = pk(one(mach([e])).o, 'a'); assert.equal(p.kind, 'grey', re.source); assert.match(p.flag, re); assert.equal(p.bearing, null); assert.equal(p.level, 0); });
  // the PM route: a reading kept from a stopped machine
  const run = { id: 'r1', started: NOW - 2 * DAY, items: [{ machineId: 'm1', status: 'NC', ncReason: 'Not running', t: NOW - 2 * DAY, points: [{ spotId: 'a', spot: 'Motor DE', vib: { t: NOW - 2 * DAY + 60e3, overall: 0.01, notRunning: true, ungraded: 'notRunning', level5: 0 } }] }] };
  const r = one(mach([{ t: NOW - 2 * DAY, tool: 'route', status: 'NC', text: 'stopped', data: { runId: 'r1' } }]), { routes: [run] }).o;
  assert.equal(pk(r, 'a').kind, 'grey'); assert.match(pk(r, 'a').flag, /Not running when read/);
  assert.equal(r.moving, false);
  // a graded reading stays the spot's word; a newer stopped one is said in the tap line only
  const both = one(mach([vib(NOW - 3 * DAY, 'a', 0.15, 4, typed()), vib(NOW - DAY, 'a', 0.01, 0, { ungraded: 'notRunning' })])).o;
  assert.equal(pk(both, 'a').kind, 'wave'); assert.match(pk(both, 'a').detail, /Newer reading .* not graded \(Not running when read\)/);
});

test('size: log scale of the level against the machine limits, 3% to 25% of the block, capped past twice the top limit', () => {
  const c = [0.055, 0.11, 0.14, 0.177];
  assert.equal(M.uOf(0.055, c), 0); assert.equal(M.uOf(0.02, c), 0); assert.ok(Math.abs(M.uOf(2 * 0.177, c) - 1) < 1e-9); assert.equal(M.uOf(5, c), 1);
  assert.ok(M.uOf(0.11, c) < M.uOf(0.14, c) && M.uOf(0.14, c) < M.uOf(0.177, c), 'grows with the level');
  const minD = Math.min(...BODY);
  const p1 = pk(one(mach([vib(NOW - DAY, 'a', 0.06, 2, typed())])).o, 'a'), p2 = pk(one(mach([vib(NOW - DAY, 'a', 2, 5, typed())])).o, 'a');
  assert.ok(p1.travel >= 0.03 * minD && p1.travel < 0.09 * minD, 'small level, small travel: ' + (p1.travel / minD));
  assert.ok(Math.abs(p2.travel - 0.25 * minD) < 1e-9, 'capped at 25%'); assert.ok(p2.offScale); assert.match(p2.flag, /off the scale/);
  assert.ok(p2.half > p1.half, 'the still arrow is longer for a higher level too');
  // the machine's own limits: the same reading on a 500 HP machine is smaller
  const bigHp = pk(one(mach([vib(NOW - DAY, 'a', 0.15, 3, typed())], { hp: 500 })).o, 'a'), midHp = pk(one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed())])).o, 'a');
  assert.ok(bigHp.u < midHp.u, 'limits follow machine size');
});

test('no HP on file: the strictest limits and it says so', () => {
  const o = one(mach([vib(NOW - DAY, 'a', 0.15, 5, typed())], { hp: '' })).o;
  assert.ok(o.noHp); assert.equal(o.notes[0], 'No HP on file: strictest limits used');
  assert.equal(o.limits.key, 'small');
  assert.equal(one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed())])).o.notes.includes('No HP on file: strictest limits used'), false);
});

test('tap line: spot, direction, in/s, level and date; tech marked lower; older than the last route walk', () => {
  const t0 = new Date(2026, 11, 31, 9).getTime();
  const o = one(mach([vib(t0, 'a', 0.142, 4, typed())])).o;
  assert.equal(pk(o, 'a').detail.split('. ')[0], 'Motor DE, H, 0.142 in/s, FIX SOON, Dec 31, 2026');
  // a walk where the tech tapped GOOD over a FIX SOON reading
  const run = { id: 'r2', started: NOW - DAY, items: [{ machineId: 'm1', status: 'OK', picked: true, t: NOW - DAY, points: [{ spotId: 'b', spot: 'Pump IB', vib: Object.assign(typed(), { t: NOW - DAY + 6e4, overall: 0.15, level5: 4 }) }] }] };
  const r = one(mach([vib(NOW - 20 * DAY, 'a', 0.15, 4, typed()), { t: NOW - DAY, tool: 'route', level: 1, status: 'OK', text: 'fine', data: { runId: 'r2' } }]), { routes: [run] }).o;
  assert.match(pk(r, 'b').detail, /Tech marked GOOD; readings say FIX SOON/);
  assert.equal(pk(r, 'b').stale, false, 'a reading from the latest walk is not old');
  assert.equal(pk(r, 'a').stale, true, 'a check from before the latest walk is marked'); assert.match(pk(r, 'a').detail, /older than the last route walk/);
  assert.match(pk(r, 'a').tag, /before last walk/);
});

test('timing: a belt drive fan side turns slower (motor turn = 1 s), clamped 0.5 to 3 s; spots never in step or opposed', () => {
  const m = mach([vib(NOW - DAY, 'a', 0.15, 4, typed()), vib(NOW - DAY, 'b', 0.15, 4, typed({ speed: { hz: 14.8, how: 'typed' }, rpm: 888 }))], { type: 'belt_fan', fanRpm: 888, runRpm: 1776 });
  m.spots = [{ id: 'a', name: 'Motor', dir: 'H' }, { id: 'b', name: 'Fan bearing', dir: 'H' }];
  const o = one(m).o; assert.equal(pk(o, 'a').T, 1); assert.ok(Math.abs(pk(o, 'b').T - 2) < 1e-9, 'fan at half the motor speed: 2 s a turn');
  m.fanRpm = 300; assert.ok(Math.abs(pk(one(m).o, 'b').T - 2) < 1e-9, 'an undated typed fan speed never overrides the reading\'s own speed');
  m.log[1] = vib(NOW - DAY, 'b', 0.15, 4, typed({ speed: { hz: 4.9, how: 'found' }, rpmSource: 'found', rpm: 294 }));
  assert.equal(pk(one(m).o, 'b').T, 3, 'the fan reading\'s own slow speed: clamped at 3 s');
  for (let n = 2; n <= 8; n++) {
    const mm = mach([]); mm.spots = []; for (let i = 0; i < n; i++) { mm.spots.push({ id: 'x' + i, name: 'Spot ' + i, dir: 'H' }); mm.log.push(vib(NOW - DAY, 'x' + i, 0.15, 4, typed())); }
    const ph = one(mm).o.pucks.map(p => p.phase);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const d = ((ph[i] - ph[j]) % 1 + 1) % 1; assert.ok(d > 0.01 && Math.abs(d - 0.5) > 0.01 && d < 0.99, `${n} spots: phases ${ph[i]} and ${ph[j]}`); }
  }
});

test('speeds: the reading\'s own first; a typed speed only from the same day as the reading; never an undated one', () => {
  // The fan-side reading kept no speed of its own (speed unclear): only a fan speed typed the same day as the reading counts.
  const noSpeed = { rpmSource: 'unclear', speed: { hz: null, how: 'unclear' }, rpm: null, twoX: null, v1x: null, v2x: null, peakHz: 20 };
  const base = extra => { const m = mach([vib(NOW - DAY, 'a', 0.15, 4, typed()), vib(NOW - DAY, 'b', 0.15, 4, noSpeed)], Object.assign({ type: 'belt_fan' }, extra)); m.spots = [{ id: 'a', name: 'Motor', dir: 'H' }, { id: 'b', name: 'Fan bearing', dir: 'H' }]; return m; };
  assert.equal(pk(one(base({ fanRpm: 592 })).o, 'b').T, 1, 'undated typed fan speed (before Build 3.4): not used, drawn at 1 s');
  assert.equal(pk(one(base({ fanRpm: 592, fanRpmT: NOW - 40 * DAY })).o, 'b').T, 1, 'typed on another day: not used');
  assert.ok(Math.abs(pk(one(base({ fanRpm: 592, fanRpmT: NOW - DAY + 60e3 })).o, 'b').T - 3) < 1e-9, 'typed the same day: used (1776 / 592 = 3 s)');
  // The label: the motor-side reading's own speed; with none, a motor speed typed that day; else the nameplate, never an undated typed one.
  const grey = () => ({ rpmSource: 'none', speed: null, rpm: null, twoX: null, v1x: null, v2x: null, peakHz: null });
  const lab = extra => one(mach([vib(NOW - DAY, 'b', 0.15, 4, grey())], extra)).o.label.l1;
  assert.match(lab({ runRpm: 1700 }), /at 1,780 rpm/, 'undated typed motor speed: the nameplate');
  assert.match(lab({ runRpm: 1700, runRpmT: NOW - DAY + 60e3 }), /at 1,700 rpm/, 'typed the same day as the reading: used');
  assert.match(lab({ runRpm: 1700, runRpmT: NOW - 9 * DAY }), /at 1,780 rpm/, 'typed on another day: the nameplate');
  assert.match(one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed())], { runRpm: 1700, runRpmT: NOW - DAY })).o.label.l1, /at 1,776 rpm/, 'a reading\'s own speed comes first');
  const src = read('app/sitemap/motion.js');
  assert.ok(!/m\.runRpm|m\.fanRpm/.test(src), 'motion.js never reads the typed speed directly (only through AceVib.typedRpmOf)');
});

test('where spots sit on the block, and which way A, H and V point', () => {
  const at = (type, name) => M.placeS({ type }, name);
  assert.equal(at('cc_pump', 'Motor NDE'), -0.5); assert.equal(at('cc_pump', 'Motor DE'), -0.15); assert.equal(at('cc_pump', 'Motor'), -0.3);
  assert.equal(at('cc_pump', 'Pump IB'), 0.15); assert.equal(at('cc_pump', 'Pump outboard'), 0.5); assert.equal(at('belt_fan', 'Fan-side'), 0.3); assert.equal(at('belt_fan', 'Pulley-side'), 0.3);
  assert.equal(at('gear', 'Gearbox'), 0.3); assert.equal(at('motor', 'Motor DE'), 0.5); assert.equal(at('motor', 'Motor ODE'), -0.5); assert.equal(at('motor', 'Motor'), 0);
  assert.equal(at('cc_pump', 'Point 7'), 0, 'unknown names go to the middle');
  const p = M.place({ type: 'cc_pump' }, { name: 'Bearing 3' }, BODY); assert.deepEqual([p.x, p.y, p.z], [0, BODY[1], 0], 'centre top');
  assert.deepEqual(M.axisOf({ type: 'cc_pump' }, 'A'), [1, 0, 0]); assert.deepEqual(M.axisOf({ type: 'cc_pump' }, 'V'), [0, 1, 0]); assert.deepEqual(M.axisOf({ type: 'cc_pump' }, 'H'), [0, 0, 1]);
  assert.deepEqual(M.axisOf({ type: 'vert_pump' }, 'A'), [0, 1, 0], 'vertical pump: A is up');
  assert.notDeepEqual(M.axisOf({ type: 'vert_pump' }, 'H'), M.axisOf({ type: 'vert_pump' }, 'V'));
});

test('label: the spec wording; the feature is never called motion amplification', () => {
  const o = one(mach([vib(NOW - DAY, 'a', 0.15, 4, typed())])).o;
  assert.equal(o.label.l1, 'Exaggerated illustration from the readings: slowed (1 shaft turn = 1 second; really 1/30 s at 1,776 rpm) and enlarged. Each dot moves only in the one direction the sensor measured. Timing between dots is not measured. Not a motion amplification video.');
  assert.equal(o.label.l2, 'To see how the whole machine really moves, Ace can film it with a motion amplification camera.');
  const html = read('app/sitemap/3d.html'), js = read('app/sitemap/motion.js');
  const bad = (html + js).split('\n').filter(l => /motion amplification/i.test(l) && !/Not a motion amplification video|motion amplification camera|never called/i.test(l));
  assert.deepEqual(bad, [], 'no other mention of motion amplification');
  assert.ok(/Reading motion/.test(html) && /id="vMotion"/.test(html), 'called Reading motion, with its toggle');
});

test('page wiring: only the machine in view, still with reduced motion or the toggle off, 30 s idle, 45 ms frames, no per-frame matrices', () => {
  const html = read('app/sitemap/3d.html');
  assert.match(html, /const mStill = now => reduce \|\| !motionOn \|\| motionSlow \|\| mIdle\(now\)/);
  assert.match(html, /const mIdle = now => now - Math\.max\(motionT0, lastTouch\) > 30000/);
  assert.match(html, /mSlow \/ mN > \.045/);
  assert.match(html, /const mShown = \(\) => !!\(MO && MO\.any && gl && mode === 'orbit' && !edit && MOA && MOA === focusA\(\)\)/);
  assert.match(html, /function drawMotion\(now\)\{ if\(!mShown\(\) \|\| fly/, 'nothing during a fly-over');
  const draw = html.slice(html.indexOf('function drawMotion'), html.indexOf('function updMotionDom'));
  assert.ok(!/new Float32Array|model\(|mul\(|\[\s*[\d.]+\s*,/.test(draw), 'drawMotion writes into matrices made once');
  assert.match(html, /<script src="motion\.js"><\/script>/); assert.match(html, /<script src="\.\.\/route\/vib\.js"><\/script>/);
  const sw = read('app/sw.js'); assert.ok(sw.includes("'sitemap/motion.js'") || sw.includes('"sitemap/motion.js"') || sw.includes('sitemap/motion.js'), 'motion.js is precached for offline');
});

test('sample plant: direction motion, a machine with no direction, the off-speed compressor end, all made up', () => {
  const { JSDOM } = require('jsdom');
  const bare = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/app/demo/', runScripts: 'dangerously' });
  bare.window.eval(read('app/shared/store.js')); bare.window.eval(read('app/route/vib.js')); bare.window.eval(read('app/demo/demo.js'));
  const site = JSON.parse(JSON.stringify(bare.window.AceDemo.buildSite())); bare.window.close();
  assert.ok(site.demo && /made-up/i.test(site.customer));
  const S = nodeStore({ v: 1, sites: [site], current: { site: site.id }, settings: {} }), s = S.currentSite();
  const by = n => M.build(s.machines.find(m => m.name === n), { S, V, B, site: s, body: BODY, now: NOW });
  const ct = by('Cooling tower fan'); assert.equal(pk(ct, 'main').kind, 'wave'); assert.equal(pk(ct, 'main').dir, 'V'); assert.ok(pk(ct, 'main').k > 3 - 1e-9, 'strong 2x story');
  assert.equal(pk(ct, 's1').T, 3, 'fan shaft about 445 rpm: drawn at the 3 s cap');
  const ac = by('Plant air compressor 2'); assert.ok(ac.pucks.every(p => p.dir === ''), 'no direction set anywhere'); assert.ok(ac.notes.some(n => /Sensor direction not recorded/.test(n)));
  assert.equal(pk(by('Ammonia compressor 1'), 's1').kind, 'glow');
  assert.equal(pk(by('Bottle washer motor'), 'main').kind, 'grey', 'mic only');
  assert.equal(by('Conveyor drive 5').any, false, 'never checked: no pucks');
  assert.equal(pk(by('Mixer drive 2'), 'main').kind, 'pulse');
});

run();
