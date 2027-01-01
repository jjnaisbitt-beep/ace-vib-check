/* Build 3.4: the optional Bearing number on a spot, on the pages: the route's spot sheet (More) and the vibration check's machine
 * editor save it on the spot; a route reading at that spot keeps the bearing's own check; old spots load and save unchanged.
 *   NODE_PATH=... node tests/bearings-page.test.js
 * Machines are SAMPLE ones at the made-up Valley Foods plant; readings are made up.
 */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { load, sig, openPage, sleep, SEED } = require('./lib/route-page');

const fire = (w, el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); el.dispatchEvent(new w.Event('change', { bubbles: true })); };

test('route: More on a spot shows the Bearing number; a listed bearing is saved on that spot and the next reading checks its rates', async () => {
  const P = await load('');
  P.start(); await sleep(30);
  P.click('.rt-bar [data-act="more"]'); await sleep(30);
  const inp = P.sheet('[data-abrg-in]'); assert.ok(inp, 'the field is on the spot sheet');
  assert.match(P.sheet('label[for="abrg-r"]').textContent, /Bearing number/);
  assert.equal(P.w.document.querySelectorAll('.ace-sheet datalist option').length, P.w.AceBearings.ROWS.length, 'the pick list');
  fire(P.w, inp, '6205-2RS/C3'); await sleep(20);
  assert.match(P.sheet('[data-abrg-say]').textContent, /^6205 deep groove ball, NTN-SNR data/);
  const sp = P.data().sites[0].machines[0].spots, picked = sp.find(x => x.bearing);
  assert.ok(picked, 'saved on a spot: ' + JSON.stringify(sp));
  assert.deepEqual(picked.bearingF, JSON.parse(JSON.stringify(P.w.AceBearings.find('6205').f)));
  assert.equal(sp.filter(x => x.bearing).length, 1, 'only that spot');
  P.sheet('[data-close]') ? P.sheet('[data-close]').click() : P.w.AceUI && P.w.AceUI.close && P.w.AceUI.close(); await sleep(30);
  const pt = await P.record(sig(1), 'm1', picked.id);
  const b = pt.vib.bearing;
  assert.ok(b && b.brg === '6205' && (b.need === 'speed' || (b.rates && b.rates.bpfo)), 'the reading kept the bearing check (named by its base number): ' + JSON.stringify(b));
  assert.equal(P.errors.length, 0, P.errors.join('\n'));
  P.w.close();
});

test('vibration check: the machine editor has a Bearing number per spot; saving keeps it; old spots are saved as they were', async () => {
  const seed = SEED(), before = JSON.parse(JSON.stringify(seed.sites[0].machines[0].spots));
  const V = await openPage('app/vibration/index.html', '?m=m1', seed), $ = id => V.d.getElementById(id);
  for (let i = 0; i < 100 && $('check').hidden; i++) await sleep(20);
  $('editBtn').click(); await sleep(40);
  const ins = V.d.querySelectorAll('#eSpots [data-abrg-in]'); assert.equal(ins.length, before.length, 'one field per spot');
  // save once with nothing typed: the spots are what they were
  $('editForm').dispatchEvent(new V.w.Event('submit', { cancelable: true })); await sleep(40);
  const keep = JSON.parse(V.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0].spots.map(x => ({ id: x.id, name: x.name, hist: x.hist }));
  assert.deepEqual(keep, before.map(x => ({ id: x.id, name: x.name, hist: x.hist })));
  assert.ok(!JSON.parse(V.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0].spots.some(x => 'bearing' in x || 'bearingF' in x));
  $('editBtn').click(); await sleep(40);
  const box = V.d.querySelector('#eSpots [data-abrg="e1"]');
  fire(V.w, box.querySelector('[data-abrg-in]'), 'NU 210 ECP');
  const nums = box.querySelectorAll('[data-abrg-k]'); [6.2, 8.8, 2.6, 0.41].forEach((v, i) => fire(V.w, nums[i], String(v)));
  // a chip tap re-draws the list: what was typed stays
  V.d.querySelector('#eSpots [data-o="0"][data-k="dir"][data-v="H"]').click(); await sleep(10);
  assert.equal(V.d.querySelector('#eSpots [data-abrg="e1"] [data-abrg-in]').value, 'NU 210 ECP');
  $('editForm').dispatchEvent(new V.w.Event('submit', { cancelable: true })); await sleep(40);
  const s = JSON.parse(V.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0].spots;
  assert.equal(s[1].bearing, 'NU 210 ECP'); assert.deepEqual(s[1].bearingF, { bpfo: 6.2, bpfi: 8.8, bsf: 2.6, ftf: 0.41 });
  assert.ok(!('bearing' in s[0]), 'the other spot has none'); assert.equal(s[0].dir, 'H');
  assert.equal(V.errors.length, 0, V.errors.join('\n'));
  V.w.close();
});

run();
