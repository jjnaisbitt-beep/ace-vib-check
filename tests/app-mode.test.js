/* Who uses this app (Settings): "Ace employees should have a different version of it for our own actual routes. The customers
 * route can be the same things if that's what they want."
 *   1 The mode is a preference on this device only (ace-app-mode-v1): Ace technician by default, and changing it never touches the data.
 *   2 Settings shows it as two buttons and one quiet line.
 *   3 Customer mode: the route has no "Your take" row, sheet or line against the readings; everything else is the same.
 *   4 The Status step's note box has one more optional box, For the customer: kept with the machine, in the spreadsheet.
 *   5 The unchecked-device warning: one channel on the route keeps its grade and says it may read high; Home and the machine page say so too.
 * Run: NODE_PATH=path/to/node_modules node tests/app-mode.test.js
 * Signals are made up (AceVibLive.sampleSignal); machines are SAMPLE ones at the made-up Valley Foods plant, no customer data.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { load, sig, txt, sheetRows, openPage, sleep, SEED, SITE } = require('./lib/route-page');

const MODE = 'ace-app-mode-v1', SAY = 'Sensor scale not confirmed on this device, so this may read high.';
function fakeLS(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i] || null, get length() { return m.size; }, _m: m };
}

test('1: the mode is a device preference: Ace technician by default, and changing it never touches the data', () => {
  const ls = fakeLS({ 'ace-reliability-v1': JSON.stringify(SEED()) }), S = require(path.join(SITE, 'app/shared/store.js'))({ localStorage: ls });
  S.load();
  const before = ls.getItem('ace-reliability-v1');
  assert.equal(S.appMode(), 'ace', 'an existing install stays Ace technician');
  assert.equal(S.setAppMode('customer'), 'customer'); assert.equal(ls.getItem(MODE), 'customer');
  assert.equal(S.setAppMode('anything'), 'ace', 'anything else is Ace technician');
  assert.equal(ls.getItem('ace-reliability-v1'), before, 'the records are not touched');
  assert.ok(!/app-mode|appMode/.test(S.exportJSON ? JSON.stringify(S.get()) : ''), 'not in the records, so not in a backup');
  const fresh = require(path.join(SITE, 'app/shared/store.js'))({ localStorage: fakeLS() });
  assert.equal(fresh.appMode(), 'ace', 'a brand-new install is Ace technician too');
});

test('2: Settings shows who uses this app, and a tap changes only the preference', async () => {
  const d = SEED(), R = await openPage('app/settings/index.html', '', d);
  const before = R.w.localStorage.getItem('ace-reliability-v1');
  assert.equal(R.d.querySelector('[data-mode="ace"]').getAttribute('aria-pressed'), 'true');
  assert.match(txt(R.d.getElementById('modeSay')), /^Set up for an Ace technician/);
  R.d.querySelector('[data-mode="customer"]').dispatchEvent(new R.w.MouseEvent('click', { bubbles: true }));
  assert.equal(R.w.localStorage.getItem(MODE), 'customer');
  assert.equal(R.d.querySelector('[data-mode="customer"]').getAttribute('aria-pressed'), 'true');
  assert.match(txt(R.d.getElementById('modeSay')), /^Set up for a customer/);
  assert.equal(R.w.localStorage.getItem('ace-reliability-v1'), before, 'saved data untouched');
  R.d.querySelector('[data-mode="ace"]').dispatchEvent(new R.w.MouseEvent('click', { bubbles: true }));
  assert.equal(R.w.localStorage.getItem(MODE), 'ace');
  assert.deepEqual(R.errors, []);
  R.w.close();
});

test('3: Customer mode: no "Your take" on the route; the walk is otherwise the same', async () => {
  const P = await load('', { ls: { [MODE]: 'customer' } }); await P.start(); await sleep(30);
  assert.ok(!P.q('.rt-step [data-take]'), 'no take row on the first step');
  await P.record(sig(0.3), 'm1', 'a'); await P.record(sig(0.3), 'm1', 'b');
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  assert.ok(P.q('.rt-status'), 'the status buttons are there');
  assert.ok(!P.q('[data-step="status"] [data-take]') && !P.q('[data-take]'), 'no take row on Status');
  assert.ok(!P.q('[data-disagree]'));
  assert.ok(!('take' in P.itemOf('m1')), 'nothing stored for a take');
  assert.deepEqual(P.errors, []);
  P.w.close();
  // Ace technician (the default): the row is there, as before
  const Q = await load(); await Q.start(); await sleep(30);
  assert.ok(Q.q('.rt-step [data-take]'), 'Ace mode keeps the take');
  Q.w.close();
});

test('4: For the customer: one more optional box in the note box, kept with the machine and in the spreadsheet', async () => {
  const P = await load(); await P.start(); await sleep(30);
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  P.click('[data-act="note"]'); await sleep(20);
  const box = P.w.document.getElementById('rtCust');
  assert.ok(box, 'the For the customer box'); assert.match(txt(box.closest('.field')), /For the customer/);
  assert.ok(P.w.document.getElementById('rtNotes'), 'the field note stays as it was');
  box.value = 'Please keep the guard closed.'; box.dispatchEvent(new P.w.Event('input', { bubbles: true })); box.dispatchEvent(new P.w.Event('change', { bubbles: true }));
  await sleep(500);
  assert.equal(P.itemOf('m1').custNote, 'Please keep the guard closed.');
  const r = (await sheetRows(P)).find(x => x.Machine === 'SAMPLE Supply fan');
  assert.equal(r['Note for the customer'], 'Please keep the guard closed.');
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('5: one channel on the route keeps its grade and says it may read high; Home and the machine page say so too', async () => {
  const P = await load(); P.start(); P.click('.rt-bar [data-act="next"]');
  const s1 = sig(0.3); delete s1.x2;   // one channel, as some tablets pass
  const p = await P.record(s1, 'm2', 'main');
  assert.ok(!p.vib.ungraded && p.vib.level5 >= 1 && p.vib.level5 <= 2, 'graded GOOD or OKAY: ' + p.vib.level5);
  assert.equal(p.vib.scale, 'none');
  const w = P.q('.rt-vib [data-scalewarn]');
  assert.ok(w, 'the warning shows on the route result'); assert.ok(txt(w).startsWith(SAY), txt(w));
  assert.match(txt(w), /only one sensor channel/);
  const d = P.data();
  P.w.close();
  const lv = p.vib.level5;
  // Home and the machine page
  const H = await openPage('app/index.html', '', d);
  const row = [...H.d.querySelectorAll('#machList li, #machList a')].find(e => /SAMPLE Chiller pump/.test(e.textContent));
  assert.ok(row && row.textContent.includes(SAY), 'Home row: ' + (row ? txt(row) : 'none'));
  H.w.close();
  const M = await openPage('app/machine/index.html', '?id=m2', d);
  assert.equal(txt(M.d.getElementById('scaleSay')), SAY, 'machine page');
  assert.match(txt(M.d.getElementById('head')), lv === 1 ? /GOOD/ : /OKAY/, 'the grade is unchanged');
  assert.deepEqual(M.errors, []);
  M.w.close();
});

run();
