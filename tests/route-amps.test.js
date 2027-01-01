/* PM route: amps, grease and where the temperature was taken, as quick checks only (no electrical tests).
 *   1 The math: percent of nameplate FLA (highest phase) and the imbalance between phases (largest difference from the average over
 *     the average), with plain notes over 100% FLA and over 10% imbalance.
 *   2 On the walk: an Amps step on the rail (after Checks), the safety line, one to three readings, the notes shown as notes.
 *   3 Notes, not grades: the vibration grade and the machine's status never move for them.
 *   4 Grease (yes, shots, note) and the temperature's "where" chip are saved and shown in the report, the spreadsheet and the data ZIP.
 *   5 No nameplate FLA: says so, no percent, Add FLA opens the machine with the FLA box.
 *   6 The route setup turns the step off for new routes; old runs load unchanged.
 * Run: NODE_PATH=path/to/node_modules node tests/route-amps.test.js
 * Machines are SAMPLE ones at the made-up Valley Foods plant; readings are made up.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { load, sig, txt, sheetRows, openPage, readZip, csvRows, sleep, SEED, SITE } = require('./lib/route-page');
const TK = require(path.join(SITE, 'app/shared/route-take.js'));
const VD = require(path.join(SITE, 'app/shared/vib-data.js'));

const seedFla = fla => { const d = SEED(); if (fla != null) d.sites[0].machines[0].fla = fla; return d; };
const fire = (P, sel, v) => { const e = P.q(sel); if (!e) throw new Error('no field ' + sel); e.focus(); e.value = v; e.dispatchEvent(new P.w.Event('input', { bubbles: true })); e.dispatchEvent(new P.w.Event('change', { bubbles: true })); };
const amps = async (P, l1, l2, l3) => { for (const [k, v] of [['l1', l1], ['l2', l2], ['l3', l3]]) if (v != null) fire(P, `[data-amp="${k}"]`, v); P.q('[data-amp="l1"]').blur(); await sleep(30); };

test('1: percent of FLA and phase imbalance, with notes only past the plain lines', () => {
  const a = TK.amps({ l1: 10, l2: 11, l3: 12 }, 10);
  assert.equal(a.n, 3); assert.equal(a.avg, 11); assert.equal(a.pct, 120, 'highest phase over FLA');
  assert.ok(Math.abs(a.imb - 100 / 11) < 1e-9, 'max deviation 1 A over the 11 A average = 9.09%');
  assert.deepEqual(a.notes, ['Running above nameplate amps']);
  const b = TK.amps({ l1: '10', l2: '10', l3: '13' }, 20);
  assert.equal(b.pct, 65); assert.ok(Math.abs(b.imb - 2 / 11 * 100) < 1e-9, '13 is 2 over the 11 average: 18.2%'); assert.deepEqual(b.notes, ['Phase currents uneven']);
  const c = TK.amps({ l1: 8.2 }, 10); assert.equal(c.n, 1); assert.equal(c.imb, null, 'one phase: no imbalance'); assert.ok(Math.abs(c.pct - 82) < 1e-9); assert.deepEqual(c.notes, []);
  const d = TK.amps({ l1: 5, l2: 5.2, l3: 'abc' }); assert.equal(d.n, 2); assert.equal(d.pct, null, 'no FLA: no percent'); assert.ok(d.imb < 2);
  assert.equal(TK.amps({ l1: 10, l2: 10, l3: 10 }, 10).notes.length, 0, 'exactly 100% and even: nothing to note');
  assert.equal(TK.amps({}, 10).n, 0);
  assert.equal(TK.ampsLine({ l1: 10, l2: 11, l3: 12 }, 10), 'L1 10 A, L2 11 A, L3 12 A; 120% of FLA 10 A; imbalance 9.1%. Running above nameplate amps.');
  assert.equal(TK.greaseLine({ done: true, shots: 2, note: 'Purged old grease' }), 'Greased today, 2 shots. Purged old grease.');
  assert.equal(TK.greaseLine({ done: false }), 'Not greased today.'); assert.equal(TK.greaseLine(null), '');
  assert.equal(TK.whereOk('Motor DE'), 'Motor DE'); assert.equal(TK.whereOk('<b>x</b>'), '');
});

test('2 and 3: the Amps step on the walk; its notes never move the grade or the status', async () => {
  const P = await load('', { store: seedFla(20) }); await P.start(); await sleep(30);
  const rail = [...P.w.document.querySelectorAll('.rt-rail .rt-pill')].map(b => b.dataset.step || 'spot');
  assert.deepEqual(rail, ['spot', 'spot', 'checks', 'amps', 'status'], 'Amps sits after Checks, before Status');
  const p = await P.record(sig(0.3), 'm1', 'a'); await P.record(sig(0.3), 'm1', 'b');
  const lv = p.vib.level5, st0 = P.itemOf('m1').status;
  assert.equal(lv, 1); assert.equal(st0, 'OK');
  // the checks step leads to it
  P.click('.rt-rail [data-step="checks"]'); await sleep(30);
  assert.match(txt(P.q('.rt-bar [data-act="step"]')), /Next: amps/);
  P.click('.rt-bar [data-act="step"]'); await sleep(30);
  assert.equal(P.step(), 'amps');
  assert.equal(txt(P.q('.rt-safe')), "For qualified people only, working to your site's electrical safety rules. Clamp-on reading, no panel work beyond that.");
  assert.equal(P.qa('[data-amp]').length, 3);
  assert.match(txt(P.q('[data-ampsay]')), /Nameplate FLA 20 A\. One reading is fine; three is better\./);
  // one reading
  await amps(P, '14');
  assert.match(txt(P.q('[data-ampsay]')), /70% of nameplate FLA \(20 A\) · Three phases show the imbalance\./);
  // three, one high and uneven
  await amps(P, null, '18', '24');
  const it = P.itemOf('m1');
  assert.deepEqual([it.amps.l1, it.amps.l2, it.amps.l3, it.amps.fla], [14, 18, 24, 20], 'kept as numbers, with the nameplate FLA');
  const say = txt(P.q('[data-ampsay]'));
  assert.match(say, /120% of nameplate FLA \(20 A\) · Imbalance 28\.6%/);
  const notes = P.qa('[data-anote]').map(txt);
  assert.deepEqual(notes, ['Running above nameplate amps. A note for Ace to look at, not a grade.', 'Phase currents uneven. A note for Ace to look at, not a grade.']);
  assert.ok(!P.q('.rt-amps .lv, [data-ampsay] .rw-lv'), 'no level shape or word on the amps');
  assert.equal(it.status, st0, 'status unchanged'); assert.equal(it.points[0].vib.level5, lv, 'vibration grade unchanged');
  assert.equal(P.w.AceRoute.autoStatus(P.w.AceStore.currentSite().routes[0], P.w.AceStore.currentSite().routes[0].items[0]), 'OK', 'what the readings point to is unchanged');
  // a word in a box is not a reading
  fire(P, '[data-amp="l2"]', 'abc'); P.q('[data-amp="l2"]').blur(); await sleep(20);
  assert.ok(P.itemOf('m1').amps.l2 == null, 'letters are not kept');
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  assert.ok(!P.q('.rt-amiss'), 'Status stops asking once they are in');
  assert.deepEqual(P.errors, []);
  P.w.close();
});

let walked = null;
test('4: grease and the temperature\'s "where" are saved, and shown in the report, the spreadsheet and the data ZIP', async () => {
  const P = await load('', { store: seedFla(20) }); await P.start(); await sleep(30);
  await P.record(sig(0.3), 'm1', 'a');
  P.click('.rt-rail [data-step="checks"]'); await sleep(30);
  const chips = P.qa('[data-act="twhere"]').map(txt);
  assert.deepEqual(chips, ['Motor DE', 'Motor NDE', 'Bearing', 'Housing', 'Other']);
  const temp = P.qa('[data-rd]').find(e => e.dataset.rd === 'Temperature'); temp.focus(); temp.value = '128'; temp.dispatchEvent(new P.w.Event('change', { bubbles: true })); temp.blur(); await sleep(20);
  P.click('[data-act="twhere"][data-v="Motor DE"]'); await sleep(20);
  assert.equal(P.itemOf('m1').tempWhere, 'Motor DE'); assert.equal(P.itemOf('m1').readings.Temperature, '128', 'the temperature and its limits are as before');
  P.click('[data-act="twhere"][data-v="Motor DE"]'); await sleep(10); assert.ok(!P.itemOf('m1').tempWhere, 'a second tap clears it');
  P.click('[data-act="twhere"][data-v="Bearing"]'); await sleep(10); assert.equal(P.itemOf('m1').tempWhere, 'Bearing');
  P.click('.rt-bar [data-act="step"]'); await sleep(30);
  assert.ok(P.q('[data-grmore]').hidden, 'shots only after Yes');
  P.click('[data-act="grease"][data-v="yes"]'); await sleep(20);
  assert.ok(!P.q('[data-grmore]').hidden);
  fire(P, '[data-grease="shots"]', '3'); fire(P, '[data-grease="note"]', 'Purged old grease'); P.q('[data-grease="note"]').blur(); await sleep(20);
  assert.deepEqual(Object.assign({}, P.itemOf('m1').grease, { t: 0 }), { done: true, shots: 3, note: 'Purged old grease', t: 0 });
  await amps(P, '21', '22', '23');
  const rows = await sheetRows(P), r = rows.find(x => x.Machine === 'SAMPLE Supply fan');
  assert.equal(r['Temperature taken at'], 'Bearing'); assert.equal(r['Amps L3 (A)'], '23'); assert.equal(r['Nameplate FLA (A)'], '20'); assert.equal(r['Percent of FLA (highest phase)'], '115');
  assert.equal(r['Amps notes (not grades)'], 'Running above nameplate amps'); assert.equal(r['Greased today'], 'Yes'); assert.equal(r['Grease shots'], '3'); assert.equal(r['Grease note'], 'Purged old grease');
  // No, then: the shots go
  P.click('[data-act="grease"][data-v="no"]'); await sleep(20);
  assert.deepEqual(Object.assign({}, P.itemOf('m1').grease, { t: 0 }), { done: false, t: 0 });
  P.click('[data-act="grease"][data-v="yes"]'); await sleep(20); fire(P, '[data-grease="shots"]', '2'); P.q('[data-grease="shots"]').blur(); await sleep(20);
  walked = P.data();
  assert.deepEqual(P.errors, []);
  P.w.close();
  const runId = walked.sites[0].routes[0].id;
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, walked);
  const body = txt(R.d.getElementById('runTable'));
  assert.match(body, /Temperature 128 °F at Bearing/);
  assert.match(body, /Amps L1 21 A, L2 22 A, L3 23 A; 115% of FLA 20 A; imbalance 4\.5%\. Running above nameplate amps\./);
  assert.match(body, /Greased today, 2 shots\./);
  assert.deepEqual(R.errors, []); R.w.close();
  const list = VD.collect(walked.sites, { runId }), z = await VD.build(list, async () => null, { compress: false });
  const f = readZip(z.parts), rr = csvRows(f.get('readings.csv'))[0];
  assert.equal(rr.temperature_reading, '128 °F'); assert.equal(rr.temperature_where, 'Bearing');
  assert.deepEqual([rr.amps_l1_a, rr.amps_l2_a, rr.amps_l3_a, rr.amps_fla_a, rr.amps_pct_of_fla, rr.amps_imbalance_pct], ['21', '22', '23', '20', '115', '4.5']);
  assert.equal(rr.amps_notes, 'Running above nameplate amps'); assert.equal(rr.greased_today, 'yes'); assert.equal(rr.grease_shots, '2');
  assert.match(f.get('README.txt').toString(), /amps_imbalance_pct/);
  assert.notEqual(rr.level, '', 'the level is the readings\' own');
});

test('5: no nameplate FLA: says so, no percent; Add FLA opens the machine with the FLA box', async () => {
  const P = await load('', { store: seedFla(null) }); await P.start(); await sleep(30);
  P.click('.rt-rail [data-step="amps"]'); await sleep(30);
  assert.match(txt(P.q('[data-ampsay]')), /No nameplate FLA set\./);
  await amps(P, '12', '12.5', '11.8');
  assert.match(txt(P.q('[data-ampsay]')), /No nameplate FLA set, so no percent\. · Imbalance/);
  assert.equal(P.qa('[data-anote]').length, 0);
  P.click('[data-ampsay] [data-act="edit-machine"]'); await sleep(40);
  const box = P.sheet('#mfFla'); assert.ok(box, 'an FLA box on the machine form'); assert.ok(box.closest('details').open, 'shown open from the amps step');
  box.value = '14.2'; P.sheet('form').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(60);
  assert.equal(P.data().sites[0].machines[0].fla, 14.2);
  assert.equal(P.step(), 'amps', 'back on the amps step');
  assert.match(txt(P.q('[data-ampsay]')), /88% of nameplate FLA \(14\.2 A\)/);
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('6: the route setup turns the step off for new routes; old runs load unchanged', async () => {
  const seed = seedFla(20);
  seed.sites[0].routes = [{ id: 'r-old', name: 'PM route Nov 2', started: Date.now() - 9e8, finished: Date.now() - 8.9e8, by: 'Tech', summary: '',
    checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.3', alert: '0.45', dir: 'high' }, { id: 'c2', label: 'Temperature', unit: '°F', type: 'number', warn: '', alert: '', dir: 'high' }],
    items: [{ machineId: 'm2', status: 'OK', ncReason: '', notes: '', action: '', readings: { Vibration: '0.08', Temperature: '101' }, photos: [], t: Date.now() - 8.95e8 }] }];
  const P = await load('', { store: seed });
  const before = JSON.stringify(P.data().sites[0].routes[0]);
  const tog = P.q('#rtMotor'); assert.ok(tog && tog.checked, 'on by default');
  tog.checked = false; tog.dispatchEvent(new P.w.Event('change', { bubbles: true })); await sleep(20);
  assert.equal(P.data().sites[0].routeSetup.motorChecks, false);
  await P.start(); await sleep(30);
  assert.equal(P.runNow().motor, false); assert.ok(!P.q('.rt-rail [data-step="amps"]'), 'no Amps step on this route');
  assert.equal(JSON.stringify(P.data().sites[0].routes.find(r => r.id === 'r-old')), before, 'the old run is left as it was');
  P.w.close();
  const R = await openPage('app/report/index.html', '?site=s1&run=r-old', seed);
  const body = txt(R.d.getElementById('runTable'));
  assert.match(body, /Temperature 101 °F/); assert.ok(!/ at (Motor|Bearing)|Amps L1|Greased/.test(body), 'nothing new on an old run');
  assert.deepEqual(R.errors, []); R.w.close();
  const l = VD.collect(seed.sites, { runId: 'r-old' }); assert.ok(l.every(r => r.tech === null || !r.tech.amps));
});

run();
