/* Build 3.4 weak spots in the analysis: belt slap told from a bearing by physics, machines at 600 to 900 RPM, short, cut-off and
 * dropped-out recordings, and how sure the pattern words are (unbalance, misalignment, looseness) with what would settle it.
 *   NODE_PATH=... node tests/weak-spots.test.js
 * Every signal here is made up from published physics (parameters below each builder); no customer data. Made-up signals show the
 * rules do what they say; they do not prove accuracy on real machines.
 */
'use strict';
// A page closed at the end of a test can still have one timer on its way; it finds no document. On a busy computer that ended the whole file.
process.on('uncaughtException', e => { if (/reading 'getElementById'/.test(e && e.message) && /\/ace-vib-check\/app\/vibration\//.test(e.stack)) return; console.error(e); process.exit(1); });
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const V = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));
global.AceVib = V;
const B = require(path.join(__dirname, '..', 'app', 'shared', 'bearing.js'));

const SR = 48000, FS = 58.1;
function rnd(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) / 4294967296) - 0.5; }; }
// A velocity line (in/s rms at f Hz) as acceleration in g.
const vel = (ips, f, t, ph) => ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * t + (ph || 0));
// parts: [[in/s rms, Hz, (am: amplitude wobble 0..1 at 0.3 Hz)]]; impacts: [{ f: rate Hz, g: size in g, ring: Hz }] each ringing a
// structural resonance (a decaying sine, 900/s) with 0.4% jitter in timing and 30% in size, as a race defect or a belt crack hits;
// noise: broadband g. Channel B scale (58.1 g full scale).
function make(parts, o) {
  o = o || {}; const n = Math.round(SR * (o.seconds || 10)), x = new Float64Array(n), r = rnd(o.seed || 3);
  const imp = (o.impacts || []).map(q => ({ ...q, next: 0.01, t0: -1, a: 0 }));
  for (let i = 0; i < n; i++) {
    const t = i / SR; let v = 0;
    parts.forEach(([ips, f, am]) => { v += vel(ips * (1 + (am || 0) * Math.sin(2 * Math.PI * 0.3 * t)), f, t, f); });
    imp.forEach(q => { if (t >= q.next) { q.t0 = t; q.a = q.g * (1 + 0.3 * r()); q.next += (1 / q.f) * (1 + 0.004 * r()); }
      if (q.t0 >= 0) v += q.a * Math.exp(-(t - q.t0) * 900) * Math.sin(2 * Math.PI * (q.ring || 3200) * (t - q.t0)); });
    v += (o.noise == null ? 0.5 : o.noise) * r() * 2;
    x[i] = v / FS;
  }
  return x;
}
// ---------- belt drive, made up: motor 1780 RPM nameplate (29.6 Hz), 5 in motor sheave, 7 in fan sheave (fan 21.1 Hz), 39.2 in belt ----------
// Belt frequency fb = pi x D x N / L = pi x 5 x 29.6 / 39.2 = 11.86 Hz (0.40x motor, 0.56x fan): below both shafts, as every belt is.
// A cracked or flapping belt: impacts once a belt turn, lines at fb, 2 fb and 3 fb in the velocity spectrum (2 fb the highest, as
// the diagnostic charts say it often is). An outer race on the same motor: BPFO 3.58x = 106 Hz (a 6205-size bearing's order).
const MOTOR = 29.6, FAN = 29.6 * 5 / 7, FB = Math.PI * 5 * MOTOR / 39.2;
const beltSlap = (g, o) => make([[0.05, MOTOR], [0.02, FB], [0.03, 2 * FB, o && o.am], [0.012, 3 * FB]], Object.assign({ impacts: [{ f: FB, g }], seed: 12 }, o || {}));
const speedOf = (x, np) => V.findSpeed(x, SR, { nameplateHz: np / 60 }).hz;
const BELT_FAN = { type: 'belt_fan', rpm: 1780 }, MOTOR_SPOT = { name: 'Motor DE' };

test('belt slap over the bearing threshold: the blind check calls it a bearing; on a belt drive the belt rule calls it the belt', () => {
  const x = beltSlap(1.6), hz = speedOf(x, 1780);
  assert.ok(Math.abs(hz - MOTOR) < 0.1, 'motor speed ' + hz);
  const blind = V.bearingCheck(x, SR, FS, hz);
  assert.ok(blind.found && Math.abs(blind.f0 - FB) < 0.2, 'without the belt rule the impacts read as a bearing: ' + JSON.stringify({ f: blind.found, f0: blind.f0, p: blind.topP }));
  const belt = V.beltInfo(BELT_FAN, MOTOR_SPOT);
  assert.deepEqual(belt, { otherHz: null }, 'a motor spot on a belt drive, no fan speed typed');
  const b = V.bearingCheck(x, SR, FS, hz, { belt });
  assert.equal(b.found, false); assert.equal(b.why, 'belt');
  assert.ok(b.belt.found && b.belt.was && Math.abs(b.belt.x - 0.4) < 0.02 && b.belt.vel >= 2, JSON.stringify(b.belt));
  const k = V.bearingKeep(b); assert.equal(k.found, false); assert.ok(k.belt && k.belt.found);
  const words = B.say(k, 2);
  assert.match(words, /^Belt flapping or worn belt pattern \(early check\): lines every 11\.[89] Hz \(0\.40 times this shaft's running speed\), below the speed of this shaft/);
  assert.match(words, /not a bearing/); assert.match(words, /strobe light/); assert.ok(!/bearing problem/i.test(words));
});

test('belt slap just under the bearing threshold (the 19.7 vs 20 case): the belt rule names it by physics, not by margin', () => {
  const x = beltSlap(0.75), hz = speedOf(x, 1780);
  const blind = V.bearingCheck(x, SR, FS, hz);
  assert.equal(blind.found, false, 'the blind check leaves it, by a small margin: ' + blind.topP);
  const b = V.bearingCheck(x, SR, FS, hz, { belt: V.beltInfo(BELT_FAN, MOTOR_SPOT) });
  assert.equal(b.found, false); assert.ok(b.belt.found, JSON.stringify(b.belt));
  // the fan side, with the motor's nameplate as the other shaft: below both shafts
  const f = V.beltInfo(BELT_FAN, { name: 'Fan-side bearing' });
  assert.ok(Math.abs(f.otherHz - 29.67) < 0.01, JSON.stringify(f));
});

test('the belt rule needs both: the family under both shafts AND the same comb in the velocity lines', () => {
  // impacts at 0.40x with no velocity lines there (a cage-like family, as a bearing's cage can make): not the belt
  const cage = make([[0.05, MOTOR]], { impacts: [{ f: FB, g: 1.6 }], seed: 21 }), hz = speedOf(cage, 1780);
  const c = V.bearingCheck(cage, SR, FS, hz, { belt: V.beltInfo(BELT_FAN, MOTOR_SPOT) });
  assert.ok(!c.belt.found && c.belt.vel < 2, JSON.stringify(c.belt));
  assert.equal(c.found, V.bearingCheck(cage, SR, FS, hz).found, 'the bearing result is left as the blind check had it');
  // the same belt lines, but a fan typed at 600 RPM (10 Hz): 11.9 Hz is above the fan, so it can't be a belt
  const x = beltSlap(1.6), b = V.bearingCheck(x, SR, FS, speedOf(x, 1780), { belt: V.beltInfo(Object.assign({ fanRpm: 600 }, BELT_FAN), MOTOR_SPOT) });
  assert.ok(!b.belt.found, 'over the other shaft\'s speed: ' + JSON.stringify(b.belt));
  // no running speed for this shaft: the belt can't be told
  assert.deepEqual(V.bearingCheck(x, SR, FS, null, { belt: { otherHz: null } }).belt, { found: false, tell: false, why: 'speed' });
  // not a belt drive: no belt rule at all
  assert.equal(V.beltInfo({ type: 'dd_fan', rpm: 1780 }, MOTOR_SPOT), null);
});

test('a real bearing pattern on a belt drive stays a bearing; with belt slap too, both are said', () => {
  const race = make([[0.05, MOTOR]], { impacts: [{ f: 3.58 * MOTOR, g: 3 }], seed: 31, noise: 1 }), hz = speedOf(race, 1780);
  const a = V.bearingCheck(race, SR, FS, hz, { belt: V.beltInfo(BELT_FAN, MOTOR_SPOT) });
  assert.ok(a.found && !a.belt.found && Math.abs(a.order - 3.58) < 0.05, JSON.stringify({ f: a.found, o: a.order, belt: a.belt }));
  const both = make([[0.05, MOTOR], [0.02, FB], [0.03, 2 * FB], [0.012, 3 * FB]], { impacts: [{ f: 3.58 * MOTOR, g: 3 }, { f: FB, g: 2, ring: 2600 }], seed: 32, noise: 0.7 });
  const b = V.bearingCheck(both, SR, FS, speedOf(both, 1780), { belt: V.beltInfo(BELT_FAN, MOTOR_SPOT) });
  assert.ok(b.found && Math.abs(b.order - 3.58) < 0.05, 'the race is still found: ' + JSON.stringify({ f0: b.f0, o: b.order }));
  assert.ok(b.belt.found, 'and the belt: ' + JSON.stringify(b.belt));
  assert.match(B.say(V.bearingKeep(b), 3), /^Possible bearing problem \(early check\).*The belts show their own pattern too \(lines every 11\.[89] Hz\): check them as well\.$/);
});

test('a flapping belt whose level wanders says so; a machine\'s belt finds come after its bearing finds, never in the bearing flags', () => {
  const x = beltSlap(1.6, { am: 0.6, seed: 13 }), b = V.bearingCheck(x, SR, FS, speedOf(x, 1780), { belt: V.beltInfo(BELT_FAN, MOTOR_SPOT) });
  assert.ok(b.belt.found && b.belt.wander >= 0.5, JSON.stringify(b.belt));
  assert.match(B.say(V.bearingKeep(b), 1), /Its level wanders, as a flapping belt's does\. The vibration level doesn't show it yet\./);
  const m = { type: 'belt_fan', spots: [{ id: 'de', name: 'Motor DE' }], log: [{ t: 1, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', mode: 'sensor', bearing: V.bearingKeep(b) } }] };
  assert.equal(B.flags(m).length, 0, 'not a bearing flag');
  const L = B.machineSay(m); assert.equal(L.length, 1); assert.ok(L[0].belt); assert.match(L[0].text, /^Belt flapping/);
});

// ---------- short, cut-off and dropped-out recordings: the bearing check can't tell, and says nothing ----------
// The made-up outer race on a drive (43.85 Hz shaft, impacts at 136.4 Hz ringing at 3.2 kHz), as in tests/lib/bearing-signals.js.
const race = o => make([[0.03, 43.85]], Object.assign({ impacts: [{ f: 136.4, g: 3 }], seed: 10, noise: 1 }, o || {}));
test('under 5 s the bearing check doesn\'t run (why short); from 5 s it does', () => {
  for (const s of [3, 4, 4.9]) { const b = V.bearingCheck(race({ seconds: s }), SR, FS, 43.85); assert.deepEqual(b, { found: false, why: 'short' }, s + ' s'); }
  for (const s of [5, 6]) assert.ok(V.bearingCheck(race({ seconds: s }), SR, FS, 43.85).found, s + ' s still found');
});
test('cut off at the top: the bearing check doesn\'t run (why clip)', () => {
  const x = race(); let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  const y = x.map(v => Math.max(-1, Math.min(1, v * 1.6 / pk)));   // 60% over full scale, held at the top
  assert.deepEqual(V.bearingCheck(y, SR, FS, 43.85), { found: false, why: 'clip' });
});
test('dropouts: evenly spaced stalls on a healthy machine are never a bearing; one gap leaves the longest clean stretch to read', () => {
  // A phone that stalls 6 ms every 75 ms (13.3 Hz): each gap's edges are steps, evenly spaced. Healthy 1780 RPM motor otherwise.
  const h = make([[0.05, MOTOR], [0.01, 2 * MOTOR]], { seed: 41, noise: 0.2 }), g = Float64Array.from(h);
  for (let s = Math.round(0.05 * SR); s < g.length; s += Math.round(0.075 * SR)) g.fill(0, s, s + Math.round(0.006 * SR));
  const d = V.bearingCheck(g, SR, FS, MOTOR);
  assert.deepEqual(d, { found: false, why: 'dropout' }, 'too little clean: can\'t tell');
  const y = race(); y.fill(0, Math.round(1.5 * SR), Math.round(1.7 * SR));   // one 0.2 s gap; 8.3 s clean after it
  assert.ok(V.bearingCheck(y, SR, FS, 43.85).found, 'read on the clean part');
  const z = race(); z.fill(0, Math.round(4.5 * SR), Math.round(5.5 * SR));   // a gap in the middle: 4.5 s clean either side
  assert.deepEqual(V.bearingCheck(z, SR, FS, 43.85), { found: false, why: 'dropout' });
});

// ---------- machines at 600 to 900 RPM: 1x at 10 to 15 Hz ----------
// 10-pole (720 RPM synchronous, 705 nameplate: 11.75 Hz) and 8-pole (900 synchronous, 870 nameplate: 14.5 Hz) motors on 60 Hz.
const tones = (parts, o) => make(parts, Object.assign({ noise: 0.02 }, o || {}));
test('600 to 900 RPM: 1x found at the nameplate, the overall right at the 10 Hz band edge, 2x over 1x right', () => {
  for (const [np, f1] of [[705, 11.75], [870, 14.5], [620, 10.3]]) {
    const r = V.analyzeAuto(tones([[0.1, f1], [0.03, 2 * f1]]), SR, { rpm: np, fsG: FS });
    assert.equal(r.rpmSource, 'record'); assert.ok(Math.abs(r.oneXHz - f1) < 0.1, np + ': 1x ' + r.oneXHz);
    assert.ok(Math.abs(r.overall - Math.hypot(0.1, 0.03)) < 0.003, np + ': overall ' + r.overall);
    assert.ok(Math.abs(r.v1x - 0.1) < 0.002 && Math.abs(r.twoXoverOneX - 0.3) < 0.05, JSON.stringify([r.v1x, r.twoXoverOneX]));
  }
  // lines under 10 Hz (a slow structure, flow) stay out of the overall, as the 10 to 1000 Hz band says
  const r = V.analyzeAuto(tones([[0.1, 11.75], [0.06, 7.5], [0.05, 8.6]]), SR, { rpm: 705, fsG: FS });
  assert.ok(Math.abs(r.overall - 0.1) < 0.004, 'overall ' + r.overall);
});

// ---------- half orders (looseness) and the route's short line ----------
test('half orders are read on the fine lines (vHalf): looseness lines at 1.5x and 2.5x, none on a clean machine', () => {
  const a = V.analyzeAuto(tones([[0.08, 29.6], [0.06, 44.4], [0.05, 74]]), SR, { rpm: 1780, fsG: FS });
  assert.ok(Math.abs(a.vHalf - Math.hypot(0.06, 0.05)) < 0.003, 'vHalf ' + a.vHalf);
  const b = V.analyzeAuto(tones([[0.08, 29.6], [0.02, 59.2]]), SR, { rpm: 1780, fsG: FS });
  assert.ok(b.vHalf < 0.002, 'clean: ' + b.vHalf);
  const u = V.analyzeAuto(tones([], { noise: 4 }), SR, { fsG: FS }); assert.ok(u.oneXHz == null && u.vHalf == null, 'no speed, no half orders: ' + JSON.stringify([u.rpmSource, u.vHalf]));
});
test('the route\'s pattern line says it can\'t read the pattern on a short, cut-off or dropped-out reading, and never names a cause', () => {
  const r = { mode: 'sensor', rpmSource: 'record', oneXHz: 29.6, peakHz: 29.6, twoXoverOneX: 4, level: 'WATCH', overall: 0.1 };
  assert.equal(V.hint(Object.assign({ seconds: 3 }, r)), "Can't read the pattern from this reading: the recording is too short (record 10 seconds).");
  assert.equal(V.hint(Object.assign({ seconds: 10, input: { clip: 0.01 } }, r)), "Can't read the pattern from this reading: the signal was cut off at the top.");
  assert.equal(V.hint(Object.assign({ seconds: 4, dropout: { missing: 0.2 } }, r)), "Can't read the pattern from this reading: the sound dropped out part of the time.");
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'record', seconds: 4, dropout: { missing: 0.2 } }, {}, {}), ['dropout'], 'said as a dropout, not a short recording');
  assert.equal(V.hint(Object.assign({ seconds: 10 }, r)), 'Strong 2x running speed: check base bolts, soft foot and alignment.', 'a whole reading: as before');
});

// ---------- how sure, and what settles it ----------
test('patternSure: clear only with a strong lead, a given speed and a pattern one reading can tell; it never claims phase', () => {
  const u = V.patternSure({ code: 'unbalance', pct: 90, next: null, speed: 'record', dir: 'H', type: 'motor' });
  assert.equal(u.sure, 'likely'); assert.match(u.settle, /along the shaft \(axial\)/); assert.match(u.settle, /this app can't measure phase/);
  assert.equal(V.sureSay(u).split('. ')[0], 'The pattern is clear');
  const f = V.patternSure({ code: 'unbalance', pct: 90, speed: 'comb', type: 'motor' });
  assert.equal(f.sure, 'possible'); assert.match(f.why, /running speed came from the recording/);
  const c = V.patternSure({ code: 'unbalance', pct: 70, next: { code: 'looseness', pct: 60 }, speed: 'typed', type: 'motor' });
  assert.equal(c.sure, 'possible'); assert.match(c.why, /loose or worn parts fits almost as well/);
  const m = V.patternSure({ code: 'misalignment', pct: 95, speed: 'record', dir: 'H', type: 'motor' });
  assert.equal(m.sure, 'possible', 'radial 2x: base or alignment'); assert.match(m.settle, /both sides of the coupling/);
  assert.equal(V.patternSure({ code: 'misalignment', pct: 95, speed: 'record', dir: 'A', type: 'motor' }).sure, 'likely', 'axial reading');
  assert.match(V.patternSure({ code: 'unbalance', pct: 90, speed: 'record', type: 'dd_fan' }).settle, /overhung/);
  assert.match(V.patternSure({ code: 'misalignment', pct: 90, speed: 'record', type: 'belt_fan' }).settle, /sheaves/);
  assert.match(V.patternSure({ code: 'looseness', pct: 80, speed: 'record' }).settle, /down the stack/);
  for (const code of ['unbalance', 'misalignment', 'base', 'looseness', 'electrical', 'resonance', 'impacts', 'belt'])
    assert.ok(!/phase (is|was|shows|reads) /i.test(V.sureSay(V.patternSure({ code, pct: 90, speed: 'record' }))), code + ': never claims a phase reading');
});

// ---------- the same rules on the check page and the PM route (jsdom, the page's own finish() and the route's fake sensor) ----------
const { openPage, load, txt, sleep, waitFor, SEED } = require('./lib/route-page');
// The Digiducer's two channels (A = g / 115.6, B = g / 58.1) from a channel-B signal.
const two = x => ({ sr: SR, x: x.map(v => v * FS / 115.6), chs: [x.map(v => v * FS / 115.6), x] });
const store = (m, spot) => ({ v: 1, migratedVib: true, current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech' }, vib: { mode: 'sensor', fsG: 115.6, probe: false },
  sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [Object.assign({ id: 'm1', name: 'SAMPLE machine', log: [], spots: [Object.assign({ id: 'de', name: 'Motor DE', last: null, base: null }, spot || {})] }, m)] }] });
async function check(m, x, spot) {
  const P = await openPage('app/vibration/index.html', '?m=m1', store(m, spot)), $ = id => P.d.getElementById(id);
  $('res').hidden = true; P.w.finish(two(x), 'Digiducer 333D06 USB', null, null, null, true, null);
  await waitFor(() => !$('res').hidden, 20000, 'the result'); await sleep(30);
  const mm = JSON.parse(P.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0], e = mm.log.filter(q => !q.data.summary).pop();
  const out = { hear: $('rHear').textContent, match: $('rMatch').textContent, top: $('rTop').textContent, entry: e, M: JSON.parse($('rMatch').dataset.match || '[]') };
  P.w.close(); return out;
}
const pcts = t => (t.match(/(\d+)% of the shaking/g) || []).map(s => Number(s.split('%')[0]));

test('check page, 705 RPM: the running speed share is read on the fine lines and never passes 100%, even with lines under 10 Hz', async () => {
  for (const extra of [[], [[0.06, 7.5], [0.05, 8.6]]]) {
    const r = await check({ type: 'motor', hp: 50, rpm: 705 }, tones([[0.12, 11.75], [0.02, 23.5]].concat(extra)));
    assert.ok(r.entry.level >= 3, 'graded WATCH IT or higher: ' + r.entry.level);
    const p = pcts(r.hear); assert.ok(p.length && p[0] >= 90 && p[0] <= 100, r.hear);
    assert.equal(r.entry.data.pattern, 'unbalance');
  }
}, { timeout: 120000 });

test('check page, a 4 s recording: graded the same as 10 s, but no pattern, no cause and no "looks like"', async () => {
  const parts = [[0.15, 29.6], [0.02, 59.2]], m = { type: 'motor', hp: 50, rpm: 1780 };
  const long = await check(m, tones(parts)), short = await check(m, tones(parts, { seconds: 4 }));
  assert.equal(short.entry.level, long.entry.level, 'the grade is the level alone');
  assert.match(short.hear, /^The recording is under 5 seconds, too short to read the pattern\. Record 10 seconds\./);
  assert.equal(short.M.length, 0); assert.equal(short.match, ''); assert.ok(!/Looks most like/.test(short.hear));
  assert.equal(short.entry.data.pattern, 'unclear');
  assert.match(long.hear, /^Looks most like: Out of balance\./); assert.match(long.match, /To settle it: Take a reading along the shaft \(axial\)/);
}, { timeout: 120000 });

test('check page: axial 1x on a direct-drive fan (overhung, no coupling) says the wheel out of balance or a bent shaft, not misalignment', async () => {
  const r = await check({ type: 'dd_fan', hp: 50, rpm: 1780 }, tones([[0.15, 29.6], [0.02, 59.2]]), { dir: 'A' });
  assert.match(r.hear, /along the shaft\. With the fan wheel on the motor shaft and no coupling, that points to the overhung wheel out of balance, or a bent shaft\./);
  assert.ok(!/misalign/i.test(r.hear)); assert.equal(r.entry.data.pattern, 'unbalance');
  assert.match(r.match, /overhung fan or pump wheel/); assert.match(r.match, /this app can't measure phase/);
}, { timeout: 60000 });

test('check page: half orders and many multiples read as looseness, with what would settle it; a 2x on its own is "not sure"', async () => {
  const L = await check({ type: 'motor', hp: 50, rpm: 1780 }, tones([[0.08, 29.6], [0.06, 44.4], [0.06, 74], [0.05, 103.6], [0.05, 88.8], [0.04, 118.4], [0.04, 148]]));
  assert.equal(L.entry.data.pattern, 'looseness'); assert.match(L.hear, /half orders/); assert.match(L.match, /down the stack/);
  const M = await check({ type: 'motor', hp: 50, rpm: 1780 }, tones([[0.04, 29.6], [0.15, 59.2]]));
  assert.equal(M.entry.data.pattern, 'misalignment'); assert.match(M.match, /^Not sure: a strong 2x across the shaft can also be a loose or uneven base\./);
}, { timeout: 120000 });

test('check page and PM route on a belt drive: belt slap says belt, never "bearing problem"', async () => {
  const x = beltSlap(1.6);
  const r = await check({ type: 'belt_fan', hp: 15, rpm: 1780 }, x);
  assert.ok(r.entry.data.bearing && !r.entry.data.bearing.found && r.entry.data.bearing.belt.found, JSON.stringify(r.entry.data.bearing));
  assert.match(r.top, /Belt flapping or worn belt pattern \(early check\)/); assert.ok(!/Possible bearing problem/.test(r.top));
  // the route (the route drops the first half second and keeps 10 s: half a second goes in front)
  const seed = SEED(); Object.assign(seed.sites[0].machines[0], { type: 'belt_fan', rpm: 1780, hp: 15 });
  const P = await load('', { store: seed }); P.start();
  const b = new Float64Array(x.length + 0.6 * SR); b.set(x.subarray(x.length - 0.6 * SR)); b.set(x, 0.6 * SR);
  const p = await P.record({ sr: SR, x: b.map(v => v * FS / 115.6), x2: b }, 'm1', 'a');
  assert.ok(p.vib.bearing && !p.vib.bearing.found && p.vib.bearing.belt && p.vib.bearing.belt.found, JSON.stringify(p.vib.bearing));
  assert.match(txt(P.q('[data-bear]')), /^Belt flapping or worn belt pattern \(early check\)/);
  P.w.close();
}, { timeout: 120000 });

run();
