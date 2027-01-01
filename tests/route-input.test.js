/* Input audit fixes (Build 3.4) on the PM route: the speed a reading used, the early bearing check on the result card, mounting and
 * direction, slow machines. Route page in jsdom with a fake sensor (tests/lib/route-page.js).
 *   NODE_PATH=... node tests/route-input.test.js
 * Machines and signals are made up (SAMPLE); no customer data.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { load, sig, txt, sleep, waitFor, SEED } = require('./lib/route-page');
const V = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));

const pt = (P, mId, spotId) => ((P.itemOf(mId) || {}).points || []).find(x => x.spotId === spotId);
const DAY = 24 * 3600e3;

test('E: the recording sheet asks for the nameplate RPM and, apart, a tach or strobe speed today, which is used and kept dated', async () => {
  const P = await load('');
  P.start(); P.click('.rt-bar [data-act="next"]');   // the machine with no spots
  P.click('[data-act="vib"]');
  assert.equal(txt(P.q('label[for="vbRpm"]')), 'Nameplate RPM');
  assert.match(txt(P.q('label[for="vbTach"]')), /^Tach or strobe today \(RPM\)/);
  P.state.next = sig(1); P.click('.ace-sheet [data-rec]');
  const box = P.q('#vbTach'); box.value = '1776';
  await waitFor(() => { const p = pt(P, 'm2', 'main'); return p && p.vib; }, 20000, 'reading'); await sleep(50);
  const v = pt(P, 'm2', 'main').vib, m = P.data().sites[0].machines[1];
  assert.equal(v.rpmSource, 'typed'); assert.equal(v.rpm, 1776);
  assert.equal(m.runRpm, 1776); assert.ok(Math.abs(m.runRpmT - Date.now()) < 60e3, 'dated now: ' + m.runRpmT);
  assert.equal(m.rpm, 1780, 'the nameplate stays the nameplate');
  P.w.close();
});

test('E: a speed typed on an earlier day is not used for today\'s reading; the details say so', async () => {
  const seed = SEED(); Object.assign(seed.sites[0].machines[0], { runRpm: 1700, runRpmT: Date.now() - 3 * DAY });
  const P = await load('', { store: seed });
  P.start();
  const p = await P.record(sig(1), 'm1', 'a');
  assert.notEqual(p.vib.rpmSource, 'typed'); assert.ok(Math.abs(p.vib.oneXHz - 29.7) < 0.3, 'the recording\'s own speed: ' + p.vib.oneXHz);
  assert.equal(p.vib.typedOld.rpm, 1700);
  assert.match(txt(P.q('[data-typedold]')), /^Typed speed is from [A-Z][a-z]{2} \d+; used the speed found in the recording\.$/);
  P.w.close();
});

// A made-up outer race (tests/lib/bearing-signals.js), fed in as the Digiducer's two channels (B is the signal, A is B / 1.99).
// The route drops the first half second and keeps 10 s, so half a second goes in front.
const bearingSig = () => { const s = require('./lib/bearing-signals.js')().find(q => q.name === 'outer race on VFD'), b = new Float64Array(s.x.length + 0.6 * 48000);
  b.set(s.x.subarray(s.x.length - 0.6 * 48000)); b.set(s.x, 0.6 * 48000); return { sr: 48000, x: b.map(v => v * 58.1 / 115.6), x2: b }; };
// 15 HP: the noise under this made-up signal reads WATCH IT, so the slow-movement rule (GOOD and OKAY only) stays out of it.
const bearingSeed = mount => { const seed = SEED(); Object.assign(seed.sites[0].machines[0], { rpm: 3579, hp: 15 }); if (mount) seed.sites[0].machines[0].spots[0].mount = mount; return seed; };

test('C: the route result card shows the early bearing check beside the grade, labelled early; the grade is the level alone', async () => {
  const P = await load('', { store: bearingSeed() });
  P.start();
  const p = await P.record(bearingSig(), 'm1', 'a');
  assert.ok(p.vib.bearing && p.vib.bearing.found, JSON.stringify(p.vib.bearing));
  const card = P.q('[data-bear]');
  assert.ok(card, 'the bearing line is on the result card');
  assert.match(txt(card), /^Possible bearing problem \(early check\): repeating impacts about every 7\.3 ms \(136 Hz/);
  assert.equal(p.vib.level5, V.level5(p.vib.overall, p.vib.twoXoverOneX, V.limitsFor({ hp: 15 })), 'the grade is the level\'s own');
  assert.ok(P.q('.rt-res') && P.q('.rt-res').compareDocumentPosition(card) & 4, 'after the grade tile');
  P.w.close();
});

test('D: a hand-held spot skips the bearing check on the route, and the card says why; the grade is unchanged', async () => {
  const P = await load('', { store: bearingSeed('hand') });
  P.start();
  const p = await P.record(bearingSig(), 'm1', 'a');
  assert.deepEqual(p.vib.bearing, { v: 1, found: false, skip: 'hand' }); assert.equal(p.vib.mount, 'hand-held');
  assert.equal(txt(P.q('[data-bear]')), 'Bearing check skipped: hand-held readings lose the high frequencies it needs.');
  assert.equal(p.vib.level5, V.level5(p.vib.overall, p.vib.twoXoverOneX, V.limitsFor({ hp: 15 })));
  P.w.close();
});

test('G: on the route a machine under 600 RPM is saved, not graded, and says it is below this check\'s range; no running question', async () => {
  const seed = SEED(); seed.sites[0].machines[1].rpm = 300;
  const P = await load('', { store: seed });
  P.start(); P.click('.rt-bar [data-act="next"]');
  const sr = 16000, n = 10.6 * sr, a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = 0.3 * Math.SQRT2 * 2 * Math.PI * 5 / 386.09 * Math.sin(2 * Math.PI * 5 * i / sr) / 115.6 + 2e-6 * Math.sin(i * 1.7);
  P.state.next = { sr, x: a, x2: a.map(v => v * 1.99) }; P.click('.rt-bar [data-act="rec10"]');
  await waitFor(() => { const p = pt(P, 'm2', 'main'); return (p && p.vib) || P.w.document.querySelector('.ace-sheet'); }, 20000, 'a reading or a question'); await sleep(80);
  assert.ok(!/running/i.test(txt(P.w.document.querySelector('.ace-sheet'))), 'no running question: ' + txt(P.w.document.querySelector('.ace-sheet')));
  const v = pt(P, 'm2', 'main').vib;
  assert.equal(v.ungraded, 'range'); assert.ok(!v.level5, 'not graded: ' + v.level5);
  assert.match(txt(P.w.document.querySelector('.rt-step')), /Below this check's range \(needs 2–1000 Hz\); not graded\./);
  P.w.close();
});

run();
