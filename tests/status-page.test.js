/* Site status page (Build 3.5, app/status/): JJ, Jan 1 2027: "I'm going to start using this on my tablet again too so maybe even design a
 * custom widget with the site status."
 *   1 Counts per grade, one sentence on what matters most and one red button for it (the worst machine's page)
 *   2 The machines that need someone (Home's rule), worst first, with when each was last checked
 *   3 The plant as blocks: by area (the part of the location before the comma) when machines have areas, else one group; every block
 *     says its level in capitals with its shape, never color alone
 *   4 Refresh: a fresh read of saved data when the page comes back, on another tab's save, and every minute (60 s)
 *   5 Keep screen on only where the Screen Wake Lock API is there; reads only local data (no network calls)
 *   6 Home has a one-tap Site status button in its steel panel
 * Run: NODE_PATH=path/to/node_modules node tests/status-page.test.js
 * Machines are SAMPLE ones at the made-up Valley Foods plant, no customer data.
 */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const { openPage, txt, sleep, SITE } = require('./lib/route-page');

const DAY = 864e5, NOW = Date.now();
const read = (t, level, text) => ({ t, tool: 'vib', level, text });
const STORE = (o) => ({ v: 1, sites: [{ id: 's1', name: 'Valley Foods (SAMPLE)', machines: [
  { id: 'm1', name: 'SAMPLE Evaporator fan', type: 'dd_fan', location: o && o.noArea ? '' : 'Cold storage, north wall', log: [read(NOW - 2 * DAY, 5, 'Shaking 8 times harder than last month. Stop it.')] },
  { id: 'm2', name: 'SAMPLE Boiler pump', type: 'frame_pump', location: o && o.noArea ? '' : 'Boiler house', log: [read(NOW - 30 * DAY, 1, 'Fine.'), read(NOW - 10 * DAY, 3, 'The pump shakes 3 times harder. Check the coupling.')] },
  { id: 'm3', name: 'SAMPLE Boiler fan', type: 'dd_fan', location: o && o.noArea ? '' : 'Boiler house', log: [read(NOW - 5 * DAY, 1, 'Smooth.')] },
  { id: 'm4', name: 'SAMPLE Conveyor', type: 'gear', location: o && o.noArea ? '' : 'Packaging line', log: [] },
  { id: 'm5', name: 'SAMPLE Chiller pump', type: 'cc_pump', location: o && o.noArea ? '' : 'Engine room', log: [read(NOW - 3 * DAY, 2, 'Okay.')] }] }],
  current: { site: 's1' }, settings: { mail: '', who: 'Tech', company: '', phone: '' } });
const open = (o) => openPage('app/status/index.html', '', STORE(o));
const count = (d, n) => txt(d.querySelector(`.ss-counts .ss-l${n} > b`));

test('1: counts per grade, one sentence, one red button to the worst machine', async () => {
  const R = await open(), d = R.d;
  assert.ok(R.w.AceStatus && R.w.AceArt, 'status.js and the drawings load');
  assert.deepEqual([5, 4, 3, 2, 1, 0].map(n => count(d, n)), ['1', '0', '1', '1', '1', '1'], 'CALL ACE, FIX SOON, WATCH IT, OKAY, GOOD, Not checked');
  assert.deepEqual([...d.querySelectorAll('.ss-counts .mc-word')].map(txt), ['CALL ACE', 'FIX SOON', 'WATCH IT', 'OKAY', 'GOOD', 'Not checked'], 'level words in capitals, each with its shape');
  assert.ok([...d.querySelectorAll('.ss-counts .mc-word')].every(w => w.querySelector('svg')), 'every count has its shape');
  assert.equal(txt(d.getElementById('ssSay')), 'SAMPLE Evaporator fan is at CALL ACE, and 1 more machine needs a look.');
  const go = d.getElementById('ssGo');
  assert.equal(txt(go), 'Open SAMPLE Evaporator fan'); assert.match(go.getAttribute('href'), /machine\/\?id=m1$/);
  assert.equal(d.querySelectorAll('main .btn-primary').length, 1, 'one red button on the page');
  assert.match(txt(d.querySelector('.ss-where')), /Valley Foods.*5 machines.*Updated/);
  assert.equal(d.querySelector('.ace-header .title .t-full').textContent, 'Site status');
  assert.deepEqual(R.errors, []); R.w.close();
});

test('2: needs someone: Home\'s rule, worst first, with when each was last checked', async () => {
  const R = await open(), d = R.d, rows = [...d.querySelectorAll('.ss-need .ss-row')];
  assert.equal(txt(d.getElementById('ssNeedH')), 'Needs someone 2');
  assert.deepEqual(rows.map(r => r.dataset.id), ['m1', 'm2'], 'CALL ACE, then WATCH IT; OKAY, GOOD and not checked are not listed');
  assert.match(txt(rows[0]), /CALL ACE/); assert.match(txt(rows[0]), /Shaking 8 times harder than last month\./); assert.doesNotMatch(txt(rows[0]), /Stop it/, 'first sentence only');
  assert.match(txt(rows[0].querySelector('.ss-last')), /^Last checked 2 days ago · \w{3} \d{1,2}$/);
  assert.match(txt(rows[1].querySelector('.ss-last')), /^Last checked 10 days ago/);
  assert.ok(rows.every(r => r.querySelector('.ss-pic svg.aa-thumb')), 'each row has the machine drawing with its lamp');
  const m = R.w.AceStatus.model(R.w.AceStore.currentSite());
  assert.equal(m.need.length, 2); assert.equal(m.top.machine.id, 'm1'); assert.equal(m.total, 5);
  R.w.close();
});

test('3: the plant as blocks, by area when machines have areas, else one group', async () => {
  let R = await open(), d = R.d;
  assert.equal(txt(d.getElementById('ssPlantH')), 'The plant by area');
  const areas = [...d.querySelectorAll('.ss-area')].map(a => [txt(a.querySelector('h3')), [...a.querySelectorAll('.ss-b')].map(b => b.dataset.id)]);
  assert.deepEqual(areas[0], ['Cold storage', ['m1']], 'the worst area first, the location cut at its comma');
  assert.deepEqual(areas.find(a => a[0] === 'Boiler house'), ['Boiler house', ['m3', 'm2']], 'both boiler house machines in one area, by name');
  assert.equal(d.querySelectorAll('.ss-b').length, 5, 'one block per machine');
  const b4 = d.querySelector('.ss-b[data-id="m4"]'); assert.ok(b4.classList.contains('ss-l0')); assert.match(txt(b4), /Not checked/);
  const b1 = d.querySelector('.ss-b[data-id="m1"]'); assert.ok(b1.classList.contains('ss-l5')); assert.match(txt(b1), /CALL ACE/); assert.ok(b1.querySelector('.mc-word svg'), 'shape, not color alone');
  assert.match(b1.getAttribute('href'), /machine\/\?id=m1$/);
  assert.equal(R.w.AceStatus.areaOf({ area: 'Yard', location: 'Boiler house, east' }), 'Yard', 'an area field wins');
  R.w.close();
  R = await open({ noArea: true }); d = R.d;
  assert.equal(txt(d.getElementById('ssPlantH')), 'The plant'); assert.equal(d.querySelectorAll('.ss-area h3').length, 0, 'no area headings');
  assert.equal(d.querySelectorAll('.ss-b').length, 5, 'still one block per machine');
  R.w.close();
});

test('4: refresh from local data: on return to the page, on another tab\'s save, and every minute', async () => {
  const R = await open(), w = R.w, d = R.d;
  assert.equal(w.AceStatus.refreshMs, 60000);
  const src = fs.readFileSync(path.join(SITE, 'app/status/status.js'), 'utf8');
  assert.match(src, /setInterval\(\(\) => \{ if \(!document\.hidden\) refresh\(\); \}, REFRESH\)/, 'a minute timer that reads the saved data again');
  // another screen saves a FIX SOON on the boiler fan (the page's memory does not know yet)
  const st = JSON.parse(w.localStorage.getItem('ace-reliability-v1'));
  st.sites[0].machines[2].log.push(read(Date.now() - 60000, 4, 'The fan end shakes more than twice as hard.'));
  w.localStorage.setItem('ace-reliability-v1', JSON.stringify(st));
  assert.equal(count(d, 4), '0', 'not yet');
  d.dispatchEvent(new w.Event('visibilitychange')); await sleep(20);
  assert.equal(count(d, 4), '1', 'drawn again from saved data'); assert.equal(count(d, 1), '0');
  assert.equal(txt(d.getElementById('ssNeedH')), 'Needs someone 3');
  assert.deepEqual([...d.querySelectorAll('.ss-need .ss-row')].map(r => r.dataset.id), ['m1', 'm3', 'm2'], 'FIX SOON goes above WATCH IT');
  // the time line says when it was drawn
  assert.match(txt(d.getElementById('ssClock')), /^Updated \d{1,2}:\d{2}/);
  // another tab's save (storage event) draws it again too
  st.sites[0].machines[3].log.push(read(Date.now() - 1000, 1, 'Smooth.'));
  w.localStorage.setItem('ace-reliability-v1', JSON.stringify(st));
  w.dispatchEvent(new w.StorageEvent('storage', { key: 'ace-reliability-v1' })); await sleep(20);
  assert.equal(count(d, 0), '0', 'the conveyor now has a reading'); assert.equal(count(d, 1), '1');
  assert.deepEqual(R.errors, []); w.close();
});

test('5: Keep screen on only with the Screen Wake Lock API; only local data is read', async () => {
  const R = await open(), w = R.w, d = R.d;
  assert.ok(!('wakeLock' in w.navigator) ? !d.getElementById('ssWake') : true, 'no button where the browser cannot keep the screen on');
  let asked = 0, released = 0;
  Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: async k => { asked++; assert.equal(k, 'screen'); return { release: async () => { released++; }, addEventListener() {} }; } } });
  w.AceStatus.render(d.getElementById('main'));
  const b = d.getElementById('ssWake'); assert.ok(b, 'button shows where the API is there'); assert.equal(b.getAttribute('aria-pressed'), 'false'); assert.equal(txt(b), 'Keep screen on');
  b.click(); await sleep(10);
  assert.equal(asked, 1); assert.equal(d.getElementById('ssWake').getAttribute('aria-pressed'), 'true'); assert.equal(txt(d.getElementById('ssWake')), 'Screen stays on');
  d.getElementById('ssWake').click(); await sleep(10);
  assert.equal(released, 1); assert.equal(d.getElementById('ssWake').getAttribute('aria-pressed'), 'false');
  const src = fs.readFileSync(path.join(SITE, 'app/status/status.js'), 'utf8') + fs.readFileSync(path.join(SITE, 'app/status/index.html'), 'utf8');
  assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|https?:\/\//, 'no network calls, no outside addresses');
  assert.match(src, /home-screen widget needs a native app/, 'the note on why this is a page, not a widget');
  const sw = fs.readFileSync(path.join(SITE, 'app/sw.js'), 'utf8');
  assert.match(sw, /'status\/index\.html'|"status\/index\.html"|status\/index\.html/, 'in the service worker list, so it opens offline');
  assert.match(sw, /status\/status\.js/); assert.match(sw, /shared\/ace-art\.js/);
  w.close();
});

test('6: Home: one tap to Site status from the steel panel; only one red button there', async () => {
  const R = await openPage('app/index.html', '', STORE()), d = R.d;
  const a = d.getElementById('statusLink');
  assert.ok(a && a.closest('.hm-hero.steel'), 'in the steel panel'); assert.equal(a.getAttribute('href'), 'status/'); assert.match(txt(a), /Site status/);
  assert.equal(d.querySelectorAll('.hm-hero .btn-primary').length, 1, 'one red button in the panel');
  assert.ok(d.querySelector('#attList .mc-tile.mc-art svg'), 'Needs attention rows have the machine drawings');
  assert.deepEqual(R.errors, []); R.w.close();
});

run();
