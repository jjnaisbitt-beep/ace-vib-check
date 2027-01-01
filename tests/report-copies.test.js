/* Report copies (Build 3.4 live): "Aces copy has everything. But if there are notes for the customer that can be its own section."
 *   1 A PM route report opens on the Ace copy: the tech's own take, its line against the readings, the voice note, and the notes for
 *     the customer as their own section.
 *   2 The Customer copy leaves out the take, the disagreement line and any voice-note mention, and shows "Notes for you" only when
 *     the tech wrote notes for the customer. The choice is kept for the session; the data on the phone is not touched.
 *   3 A phone set to Customer (Settings, Who uses this app) opens on the Customer copy; the switch stays.
 *   4 The switch shows on PM route reports only.
 *   5 The unchecked-device warning: a graded reading whose sensor scale isn't confirmed keeps its grade and says it may read high.
 * Run: NODE_PATH=path/to/node_modules node tests/report-copies.test.js
 * Machines are SAMPLE ones at the made-up Valley Foods plant; no customer data.
 */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { txt, openPage, SEED } = require('./lib/route-page');

const NOW = Date.now(), MIN = 60000;
const SAY = 'Sensor scale not confirmed on this device, so this may read high.';
const vib = (overall, level5, extra) => Object.assign({ t: NOW - 50 * MIN, overall, level5, mode: 'sensor', scale: 'A', seconds: 10 }, extra || {});
// A finished walk: the fan reads CALL ACE while the tech's take says it sounds normal (with a voice note); the pump is GOOD,
// read on a device whose scale isn't confirmed, with a note for the customer.
function store(o) {
  o = o || {};
  const d = SEED();
  // the history lines the walk writes (AceRouteGrade), so Home, the machine page and the other reports know the condition
  d.sites[0].machines[0].log = [{ t: NOW - 50 * MIN, tool: 'route', status: 'ALERT', level: 5, text: 'CALL ACE on PM route.', data: { runId: 'r1' } }];
  d.sites[0].machines[1].log = [{ t: NOW - 40 * MIN, tool: 'route', status: 'OK', level: 1, text: 'GOOD on PM route.', data: { runId: 'r1' } }];
  d.sites[0].routes = [{ id: 'r1', name: 'SAMPLE monthly walk', started: NOW - 60 * MIN, finished: NOW - 20 * MIN, by: 'Tech', checks: [],
    items: [
      { machineId: 'm1', status: 'ALERT', autoSet: true, notes: 'Loud at the fan end.', action: '', readings: {}, photos: [], t: NOW - 50 * MIN,
        points: [{ spotId: 'a', spot: 'SAMPLE Motor DE', vib: vib(0.5, 5) }],
        take: { tag: 'normal', text: 'Bearing a bit warm', voice: 'take:r1:m1:1', voiceType: 'audio/mp4', voiceSecs: 6, t: NOW - 52 * MIN } },
      Object.assign({ machineId: 'm2', status: 'OK', autoSet: true, notes: '', action: '', readings: {}, photos: [], t: NOW - 40 * MIN,
        points: [{ spotId: 'main', spot: 'Machine', vib: vib(0.03, 1, o.sure ? {} : { scale: 'none', input: { channels: 1, used: 'mono' } }) }] },
      o.noNote ? {} : { custNote: 'Belt guard is missing a bolt. Please replace it before the next run.' })
    ] }];
  return d;
}
const open = (d, extra) => openPage('app/report/index.html', '?site=s1&run=r1', d, null, extra);
const rep = R => txt(R.d.getElementById('report'));

test('1: the Ace copy has everything, and the notes for the customer as their own section', async () => {
  const R = await open(store());
  const pick = R.d.getElementById('copyPick');
  assert.ok(pick && !pick.hidden, 'the copy switch shows on a PM route report');
  assert.equal(R.d.querySelector('[data-copy="ace"]').getAttribute('aria-pressed'), 'true', 'Ace copy by default');
  const body = rep(R);
  assert.match(body, /Technician's take: Sounds normal\. Bearing a bit warm\. Voice note too\./);
  assert.match(body, /The technician's take says “Sounds normal”; the readings say CALL ACE\./);
  const cs = R.d.getElementById('custSec');
  assert.ok(cs, 'the notes for the customer section');
  assert.match(txt(cs.querySelector('h2')), /Notes for the customer/);
  assert.match(txt(cs), /SAMPLE Chiller pump: Belt guard is missing a bolt\./);
  assert.ok(R.d.querySelector('[data-acecopy]'), 'the Ace copy says it includes the tech\'s own take');
  assert.deepEqual(R.errors, []);
  R.w.close();
});

test('2: the Customer copy leaves out the take, the disagreement line and voice notes; "Notes for you" shows', async () => {
  const d = store(), before = JSON.stringify(d);
  const R = await open(d);
  R.d.querySelector('[data-copy="customer"]').dispatchEvent(new R.w.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  assert.equal(R.d.querySelector('[data-copy="customer"]').getAttribute('aria-pressed'), 'true');
  assert.equal(R.w.sessionStorage.getItem('ace-report-copy-v1'), 'customer', 'kept for the session');
  const body = rep(R);
  assert.doesNotMatch(body, /technician's take/i, 'no take, no disagreement line');
  assert.doesNotMatch(body, /voice note/i, 'no voice-note mention');
  assert.doesNotMatch(body, /Bearing a bit warm/, 'the typed take is left out');
  assert.ok(!R.d.querySelector('[data-acecopy]'));
  assert.match(body, /Loud at the fan end/, 'the field note stays (it was on the report before)');
  assert.match(body, /CALL ACE/, 'the grade is the same on both copies');
  const cs = R.d.getElementById('custSec');
  assert.ok(cs); assert.equal(txt(cs.querySelector('h2')).replace(/^\d+\.?\s*/, ''), 'Notes for you');
  assert.match(txt(cs), /Belt guard is missing a bolt/);
  assert.equal(R.w.localStorage.getItem('ace-reliability-v1'), before, 'the data on the phone is not touched');
  R.w.close();
  // a page opened later in the same session stays on the customer copy; back to Ace with one tap
  const Q = await open(d, { ss: { 'ace-report-copy-v1': 'customer' } });
  assert.equal(Q.d.querySelector('[data-copy="customer"]').getAttribute('aria-pressed'), 'true');
  assert.doesNotMatch(rep(Q), /technician's take/i);
  Q.d.querySelector('[data-copy="ace"]').dispatchEvent(new Q.w.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  assert.match(rep(Q), /Technician's take: Sounds normal/);
  assert.deepEqual(Q.errors, []);
  Q.w.close();
});

test('2b: no notes for the customer, no section, on either copy', async () => {
  const d = store({ noNote: true });
  const R = await open(d);
  assert.ok(!R.d.getElementById('custSec'), 'Ace copy: none');
  R.w.close();
  const Q = await open(d, { ss: { 'ace-report-copy-v1': 'customer' } });
  assert.ok(!Q.d.getElementById('custSec'), 'Customer copy: none');
  assert.doesNotMatch(rep(Q), /Notes for you/);
  Q.w.close();
});

test('3: a phone set to Customer opens on the Customer copy, and the switch stays', async () => {
  const R = await open(store(), { ls: { 'ace-app-mode-v1': 'customer' } });
  assert.ok(!R.d.getElementById('copyPick').hidden, 'the switch stays');
  assert.equal(R.d.querySelector('[data-copy="customer"]').getAttribute('aria-pressed'), 'true');
  assert.doesNotMatch(rep(R), /technician's take/i);
  R.d.querySelector('[data-copy="ace"]').dispatchEvent(new R.w.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  assert.match(rep(R), /Technician's take/, 'Ace copy on a tap');
  R.w.close();
});

test('4: the switch shows on PM route reports only', async () => {
  for (const q of ['?m=m1', '?site=s1']) {
    const R = await openPage('app/report/index.html', q, store());
    assert.ok(R.d.getElementById('copyPick').hidden, 'hidden on ' + q);
    assert.deepEqual(R.errors, []);
    R.w.close();
  }
});

test('5: an unconfirmed-scale GOOD reading keeps GOOD and says it may read high (route, machine and site reports)', async () => {
  const R = await open(store());
  const row = [...R.d.querySelectorAll('#runTable tbody tr')].find(tr => /SAMPLE Chiller pump/.test(tr.textContent));
  assert.equal(row.dataset.level, '1', 'still GOOD'); assert.ok(txt(row).includes(SAY), 'the warning line in its row');
  const fan = [...R.d.querySelectorAll('#runTable tbody tr')].find(tr => /SAMPLE Supply fan/.test(tr.textContent));
  assert.ok(!txt(fan).includes(SAY), 'not on a confirmed reading');
  R.w.close();
  const M = await openPage('app/report/index.html', '?m=m2', store());
  assert.ok(txt(M.d.getElementById('report')).includes(SAY), 'machine report summary');
  M.w.close();
  const S = await openPage('app/report/index.html', '?site=s1', store());
  const srow = [...S.d.querySelectorAll('#report tr')].find(tr => /SAMPLE Chiller pump/.test(tr.textContent) && tr.querySelector('[data-scale]'));
  assert.ok(srow, 'site report row');
  S.w.close();
  const C = await open(store({ sure: true }));
  assert.ok(!rep(C).includes(SAY), 'a confirmed scale says nothing');
  C.w.close();
});

run();
