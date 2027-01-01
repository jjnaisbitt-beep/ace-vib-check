/* PM route: the thermal picture quick check and the clamp meter's screenshot (pictures shared from the tool's own app, no live link).
 *   1 The math: the hottest spot's line, "Hotter than last time" only past 25 °F, a note and never a grade; which keys are pictures.
 *   2 On the walk: the Thermal picture row on Checks, under the Temperature; Add picture opens the picker; the picture is saved
 *     (a copy of at most 1600 px as JPEG, the file as shared kept when 2 MB or less), a thumbnail with Remove; the hottest spot and
 *     where are saved; Remove takes the picture and keeps the typed spot.
 *   3 "Hotter than last time (+N °F)" against the last walk at the same spot; the grade and the status never move for it.
 *   4 The meter screenshot beside the amps boxes; the report line and thumbnail; the spreadsheet and the data ZIP (files and columns).
 *   5 Old runs load unchanged; deleting a run deletes its pictures; the route file carries them under fresh keys.
 * Run: NODE_PATH=path/to/node_modules node tests/route-thermal.test.js
 * Machines are SAMPLE ones at the made-up Valley Foods plant; readings and pictures are made up.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { load, sig, txt, sheetRows, openPage, readZip, csvRows, sleep, SEED, SITE } = require('./lib/route-page');
const TK = require(path.join(SITE, 'app/shared/route-take.js'));
const VD = require(path.join(SITE, 'app/shared/vib-data.js'));
const AV = require(path.join(SITE, 'app/route/vib.js'));

const DAY = 864e5;
const JPEG = n => { const a = new Uint8Array(n); a[0] = 0xFF; a[1] = 0xD8; a[2] = 0xFF; a[3] = 0xE0; return a; };
const fire = (P, sel, v) => { const e = P.q(sel); if (!e) throw new Error('no field ' + sel); e.focus(); e.value = v; e.dispatchEvent(new P.w.Event('input', { bubbles: true })); e.dispatchEvent(new P.w.Event('change', { bubbles: true })); e.blur(); };
// An earlier, finished walk of the supply fan: 110 °F at Motor DE on its thermal check, 98 °F typed on the Temperature at the Bearing.
const seedPrev = () => {
  const d = SEED(); d.sites[0].machines[0].fla = 20;
  d.sites[0].routes = [{ id: 'r-old', name: 'PM route Dec 1', started: Date.now() - 30 * DAY, finished: Date.now() - 30 * DAY + 3600e3, by: 'Tech', summary: '',
    checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.3', alert: '0.45', dir: 'high' }, { id: 'c2', label: 'Temperature', unit: '°F', type: 'number', warn: '', alert: '', dir: 'high' }],
    items: [{ machineId: 'm1', status: 'OK', ncReason: '', notes: '', action: '', readings: { Vibration: '0.05', Temperature: '98' }, tempWhere: 'Bearing', photos: [], t: Date.now() - 30 * DAY,
      thermal: { hot: 110, where: 'Motor DE', t: Date.now() - 30 * DAY } }] }];
  return d;
};
// The phone's picker: the page's hidden input gets the file, as iPhone Safari hands it over after Photos or the camera.
async function pick(P, kind, file) {
  const inp = P.w.document.getElementById('rtPic'); assert.ok(inp, 'the picture picker is on the page');
  assert.equal(inp.getAttribute('accept'), 'image/*'); assert.ok(!inp.multiple, 'one picture at a time');
  let opened = 0; inp.click = () => { opened++; };
  P.click(`[data-act="pic-add"][data-kind="${kind}"]`); await sleep(10);
  assert.equal(opened, 1, 'Add opens the picker');
  Object.defineProperty(inp, 'files', { configurable: true, value: [file] });
  inp.dispatchEvent(new P.w.Event('change', { bubbles: true }));
  await sleep(80);
}
// A picture decoder for jsdom: createImageBitmap of the given size and a canvas that hands back a JPEG, noting what it was asked.
function fakeDecoder(P, w0, h0) {
  const seen = {};
  P.w.createImageBitmap = async () => ({ width: w0, height: h0, close() {} });
  P.w.HTMLCanvasElement.prototype.toBlob = function (cb, type, q) { seen.w = this.width; seen.h = this.height; seen.type = type; seen.q = q; setTimeout(() => cb(new P.w.Blob([JPEG(5000)], { type: 'image/jpeg' })), 0); };
  return seen;
}
const blob = (P, k) => P.w.AceStore.blobs.get(k);
const errs = P => P.errors.filter(e => !/Could not load img/.test(e));   // jsdom can't show the made-up blob: pictures
const keys = async P => (await P.w.AceStore.blobs.keys()).filter(k => /^photo:/.test(k));

test('1: the line, the 25 °F note (never a grade), and the picture keys', () => {
  assert.equal(TK.thermalLine({ hot: 142, where: 'Motor DE' }), '142 °F hottest at Motor DE.');
  assert.equal(TK.thermalLine({ hot: '142', where: 'Motor DE', prev: 110 }), '142 °F hottest at Motor DE. Hotter than last time (+32 °F).');
  assert.equal(TK.thermalLine({ hot: 135, where: 'Motor DE', prev: 110 }), '135 °F hottest at Motor DE.', 'exactly 25 °F is not over');
  assert.equal(TK.thermalRise({ hot: 135, prev: 110 }), 0); assert.equal(TK.thermalRise({ hot: 135.6, prev: 110 }), 26);
  assert.equal(TK.thermalRise({ hot: 90, prev: 140 }), 0, 'cooler says nothing');
  assert.equal(TK.hotterLine({ hot: 150, prev: 100 }), 'Hotter than last time (+50 °F)');
  assert.equal(TK.thermalLine({ pic: 'photo:r:m:thermal-1' }), 'Thermal picture, no temperature typed.');
  assert.equal(TK.thermalLine({ hot: 'warm' }), '', 'words are not a temperature');
  assert.equal(TK.thermalLine(null), '');
  assert.equal(TK.tempNum('98,5'), 98.5); assert.equal(TK.tempNum('-4'), -4); assert.equal(TK.tempNum('1e3'), null);
  assert.deepEqual(TK.picKeys({ thermal: { pic: 'photo:a:b:thermal-1', orig: 'photo:a:b:thermal-1-orig' }, meterPic: { pic: 'photo:a:b:meter-2' } }),
    ['photo:a:b:thermal-1', 'photo:a:b:thermal-1-orig', 'photo:a:b:meter-2']);
  assert.deepEqual(TK.picKeys({ thermal: { pic: 'vib:x' }, meterPic: { pic: '../x' } }), [], 'only picture keys, never a recording or a path');
  const rg = require(path.join(SITE, 'app/shared/route-grade.js'));
  assert.ok(!/thermal/i.test(String(rg && Object.keys(rg).join(' '))), 'nothing in the grading knows about it');
});

let walked = null, idbKeep = null;
test('2 and 3: Thermal picture on Checks: picture, downscale, thumbnail, hottest spot, where, the note, Remove', async () => {
  const P = await load('', { store: seedPrev() }); await P.start(); await sleep(30);
  const rail = [...P.w.document.querySelectorAll('.rt-rail .rt-pill')].map(b => b.dataset.step || 'spot');
  assert.deepEqual(rail, ['spot', 'spot', 'checks', 'amps', 'status'], 'no new step on the rail');
  const p = await P.record(sig(0.3), 'm1', 'a'); await P.record(sig(0.3), 'm1', 'b');
  const lv = p.vib.level5, st0 = P.itemOf('m1').status;
  P.click('.rt-rail [data-step="checks"]'); await sleep(30);
  const row = P.q('[data-thermal]'); assert.ok(row, 'the Thermal picture row is on Checks');
  const kids = [...P.q('.rt-step').children].map(e => e.className);
  assert.ok(kids.indexOf('rt-twhere') < kids.indexOf('rt-thermal'), 'under the Temperature and its chips: ' + kids.join(' | '));
  assert.equal(txt(row.querySelector('b')), 'Thermal picture'); assert.equal(txt(row.querySelector('small')), "From the camera's app");
  assert.equal(txt(row.querySelector('[data-act="pic-add"]')), 'Add picture');
  assert.ok(!P.q('[data-thot]'), 'the hottest spot box waits for a picture: one thing at a time');
  // a big picture from the camera's app: a 1600 px copy as JPEG, and the file as shared is not kept (over 2 MB)
  const seen = fakeDecoder(P, 4000, 3000);
  await pick(P, 'thermal', new P.w.File([JPEG(2.5 * 1048576)], 'FLIR0001.jpg', { type: 'image/jpeg' }));
  assert.deepEqual([seen.w, seen.h, seen.type], [1600, 1200, 'image/jpeg'], 'long side 1600 px, JPEG'); assert.ok(seen.q >= 0.75 && seen.q <= 0.85, 'quality about 0.8');
  let th = P.itemOf('m1').thermal;
  assert.match(th.pic, /^photo:[^:]+:m1:thermal-\d+$/); assert.ok(!th.orig, 'over 2 MB: only the copy');
  assert.equal((await blob(P, th.pic)).size, 5000, 'the copy is what is stored');
  // a thumbnail with Remove, and now the hottest spot and where
  assert.ok(P.q('[data-pic="thermal"] img[data-pkey]'), 'a thumbnail'); assert.equal(P.q('[data-pic="thermal"] img').getAttribute('src'), 'blob:fake');
  assert.ok(P.q('[data-act="pic-del"][data-kind="thermal"]'), 'Remove beside it');
  // b34 walk: with the picture open, ONE set of where chips says where for the temperature and the hottest spot (data-both), not two
  assert.deepEqual(P.qa('[data-act="twhere"][data-both]').map(txt), ['Motor DE', 'Motor NDE', 'Bearing', 'Housing', 'Other'], 'the same where chips as the temperature');
  assert.equal(P.qa('.rt-step .rt-wchips').length, 1, 'one set of where chips, not two'); assert.ok(!P.q('[data-act="thwhere"]'), 'no second Hottest at set');
  // Remove, then a small one: the file as shared is kept too (a radiometric JPG keeps its data)
  const first = th.pic;
  P.click('[data-act="pic-del"][data-kind="thermal"]'); await sleep(20);
  assert.equal(txt(P.sheet('h2')), 'Remove the thermal picture?');
  P.sheet('[data-yes]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true })); await sleep(80);
  assert.equal(await blob(P, first), undefined, 'the removed picture is gone from the phone');
  assert.ok(!P.itemOf('m1').thermal, 'nothing typed yet: nothing kept');
  assert.ok(!P.q('[data-thot]'), 'back to the one row');
  await pick(P, 'thermal', new P.w.File([JPEG(900 * 1024)], 'FLIR0002.jpg', { type: 'image/jpeg' }));
  th = P.itemOf('m1').thermal;
  assert.notEqual(th.pic, first); assert.equal(th.orig, th.pic + '-orig'); assert.equal((await blob(P, th.orig)).size, 900 * 1024, 'the original as shared');
  // the hottest spot and where; half-typed waits
  const hot = P.q('[data-thot]'); hot.focus(); hot.value = '-'; hot.dispatchEvent(new P.w.Event('input', { bubbles: true })); await sleep(10);
  assert.ok(P.itemOf('m1').thermal.hot == null, 'a half-typed number is not kept');
  fire(P, '[data-thot]', '142'); await sleep(20);
  assert.equal(P.itemOf('m1').thermal.hot, 142);
  assert.ok(!P.q('[data-thnote]'), 'no spot picked: nothing to compare with');
  P.click('[data-act="twhere"][data-v="Motor DE"]'); await sleep(20);
  th = P.itemOf('m1').thermal;
  assert.equal(th.where, 'Motor DE'); assert.equal(th.prev, 110, 'the last walk at Motor DE'); assert.ok(th.prevT > 0);
  assert.equal(txt(P.q('[data-thnote]')), 'Hotter than last time (+32 °F). A note for Ace to look at, not a grade.');
  assert.ok(!P.q('[data-thsay] .lv, [data-thsay] .rw-lv'), 'no level shape or word');
  // the Bearing: the last walk's Temperature check at the Bearing (98 °F) counts for that spot
  P.click('[data-act="twhere"][data-v="Bearing"]'); await sleep(20);
  assert.equal(P.itemOf('m1').thermal.prev, 98); assert.match(txt(P.q('[data-thnote]')), /\+44 °F/);
  P.click('[data-act="twhere"][data-v="Housing"]'); await sleep(20);
  assert.ok(P.itemOf('m1').thermal.prev == null && !P.q('[data-thnote]') && !P.q('[data-thlast]'), 'nothing typed at the Housing before: no note');
  P.click('[data-act="twhere"][data-v="Motor DE"]'); await sleep(20);
  fire(P, '[data-thot]', '130'); await sleep(20);
  assert.ok(!P.q('[data-thnote]'), '20 °F more: no note'); assert.match(txt(P.q('[data-thlast]')), /Last time here: 110 °F/);
  fire(P, '[data-thot]', '151.5'); await sleep(20);
  assert.match(txt(P.q('[data-thnote]')), /\+42 °F/);
  // never a grade: the status and the vibration grade stay
  const it = P.itemOf('m1'); assert.equal(it.status, st0); assert.equal(it.points[0].vib.level5, lv);
  const R0 = P.w.AceStore.currentSite().routes.find(r => !r.finished);
  assert.equal(P.w.AceRoute.autoStatus(R0, R0.items.find(i => i.machineId === 'm1')), 'OK', 'what the readings point to is unchanged');
  // the screen comes back the same after moving away
  P.click('.rt-rail [data-step="status"]'); await sleep(20); P.click('.rt-rail [data-step="checks"]'); await sleep(30);
  assert.equal(P.q('[data-thot]').value, '151.5'); assert.equal(P.q('[data-act="twhere"][aria-pressed="true"]').dataset.v, 'Motor DE'); assert.ok(P.q('[data-thnote]'));
  // Remove: the picture and its original go, the typed spot stays
  const gone = [P.itemOf('m1').thermal.pic, P.itemOf('m1').thermal.orig];
  P.click('[data-act="pic-del"][data-kind="thermal"]'); await sleep(20);
  assert.equal(txt(P.sheet('h2')), 'Remove the thermal picture?');
  P.sheet('[data-yes]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true })); await sleep(80);
  th = P.itemOf('m1').thermal;
  assert.ok(!th.pic && !th.orig, 'no picture'); assert.equal(th.hot, 151.5); assert.equal(th.where, 'Motor DE');
  for (const k of gone) assert.equal(await blob(P, k), undefined, 'removed from the phone: ' + k);
  assert.ok(P.q('[data-act="pic-add"][data-kind="thermal"]') && P.q('[data-thot]'), 'Add picture again, the box stays with its number');
  // a picture again, for the report and the exports
  fakeDecoder(P, 1200, 900);
  await pick(P, 'thermal', new P.w.File([JPEG(300 * 1024)], 'FLIR0003.jpg', { type: 'image/jpeg' }));
  assert.ok(P.itemOf('m1').thermal.pic && P.itemOf('m1').thermal.orig);
  // 4: the meter screenshot beside the amps
  P.click('.rt-rail [data-step="amps"]'); await sleep(30);
  const mp = P.q('[data-mpic]'); assert.ok(mp, 'a Meter screenshot row on the amps step');
  const kidsA = [...P.q('.rt-step').children].map(e => e.className.split(' ')[0] || e.tagName);
  assert.ok(kidsA.indexOf('rt-amps') < kidsA.indexOf('rt-mpic') && kidsA.indexOf('rt-mpic') < kidsA.indexOf('field'), 'next to the amps boxes, before grease: ' + kidsA.join(' | '));
  assert.ok(!P.q('.rt-step [data-thermal]'), 'the thermal row is on Checks only');
  for (const [k, v] of [['l1', '21'], ['l2', '22'], ['l3', '23']]) fire(P, `[data-amp="${k}"]`, v);
  await pick(P, 'meter', new P.w.File([JPEG(120 * 1024)], 'IMG_0042.PNG', { type: 'image/png' }));
  const mpic = P.itemOf('m1').meterPic;
  assert.match(mpic.pic, /^photo:[^:]+:m1:meter-\d+$/); assert.equal(mpic.type, 'image/png');
  assert.ok(P.q('[data-pic="meter"] img[data-pkey]') && P.q('[data-act="pic-del"][data-kind="meter"]'), 'thumbnail and Remove');
  // the spreadsheet
  const rows = await sheetRows(P), r = rows.find(x => x.Machine === 'SAMPLE Supply fan');
  assert.equal(r['Thermal hottest spot (°F)'], '151.5'); assert.equal(r['Thermal hottest at'], 'Motor DE'); assert.equal(r['Hotter than usual or last time (°F, a note)'], '42');   // Build 3.4: renamed; one earlier walk here, so still "last time" (AceTrend needs 2 for a usual)
  assert.match(r['Thermal picture'], /^Yes/); assert.match(r['Meter screenshot'], /^Yes/);
  assert.equal(rows.find(x => x.Machine === 'SAMPLE Chiller pump')['Thermal picture'], '', 'nothing on a machine without one');
  walked = P.data(); idbKeep = P.idb;
  assert.deepEqual(errs(P), []);
  P.w.close();
});

test('4: the report: a Thermal line for every machine, the thumbnail, and in Findings with the photos', async () => {
  const runId = walked.sites[0].routes.find(r => !r.finished).id;
  // The report page runs in its own window: the route window's Blobs are kept as pictures the way a restored backup keeps them (data URLs).
  for (const rec of idbKeep.values()) for (const st of rec.stores.values()) for (const [k, v] of st.data) if (/^photo:/.test(k) && v && typeof v.size === 'number') st.data.set(k, 'data:image/jpeg;base64,/9j/4AAQ');
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, walked, idbKeep);
  const body = txt(R.d.getElementById('runTable'));
  assert.match(body, /Thermal: 151\.5 °F hottest at Motor DE\. Hotter than last time \(\+42 °F\)\./);
  await sleep(60);
  const th = R.d.querySelector('#runTable .rp-tthumb img'); assert.ok(th, 'a thumbnail of the thermal picture in the results'); assert.match(th.alt, /Thermal picture, SAMPLE Supply fan/);
  assert.deepEqual(R.errors, []); R.w.close();
  // a flagged machine shows it in Findings, with the pictures among the photos
  const flag = JSON.parse(JSON.stringify(walked)), run0 = flag.sites[0].routes.find(r => !r.finished), it = run0.items.find(i => i.machineId === 'm1');
  it.status = 'WATCH'; it.picked = true; it.notes = 'Motor end warm to the touch.';
  const F = await openPage('app/report/index.html', `?site=s1&run=${runId}`, flag, idbKeep);
  await sleep(60);
  const dd = F.d.querySelector('#detailSec [data-thermal]'); assert.ok(dd, 'a Thermal line in Findings');
  assert.equal(txt(dd), "151.5 °F hottest at Motor DE. Hotter than last time (+42 °F). From the thermal camera's picture; a quick check, not a grade.");
  const caps = [...F.d.querySelectorAll('#detailSec .rp-photos figcaption')].map(txt);
  assert.ok(caps.some(c => /Thermal picture, 151\.5 °F hottest at Motor DE/.test(c)), 'the thermal picture with its caption: ' + caps.join(' | '));
  assert.ok(caps.some(c => /Clamp meter screenshot/.test(c)), 'the meter screenshot');
  assert.equal(F.d.querySelectorAll('#detailSec .rp-photos img').length, 2, 'both pictures load');
  assert.deepEqual(F.errors, []); F.w.close();
});

test('4: the data ZIP: the pictures as files, once per machine, and their columns', async () => {
  const runId = walked.sites[0].routes.find(r => !r.finished).id, it = walked.sites[0].routes.find(r => r.id === runId).items.find(i => i.machineId === 'm1');
  const store = new Map([[it.thermal.pic, JPEG(5000)], [it.thermal.orig, JPEG(300 * 1024)], [it.meterPic.pic, new Uint8Array([0x89, 0x50, 0x4E, 0x47, 1, 2, 3])]]);
  const list = VD.collect(walked.sites, { runId }), s0 = sig(0.3);
  list.forEach(r => { if (r.wav) store.set(r.wav, AV.toWav(s0.x, s0.sr, { fsG: 115.6, mode: 'sensor' })); });
  assert.equal(list.filter(r => r.machineId === 'm1').length, 2, 'two spots: two rows');
  const z = await VD.build(list, async k => store.get(k) || null, { compress: false }), f = readZip(z.parts);
  const names = [...f.keys()];
  const tp = names.filter(n => /\/Thermal_picture_\d{4}-\d\d-\d\d_\d{4}\.jpg$/.test(n)), tor = names.filter(n => /\/Thermal_picture_as_shared_.*\.jpg$/.test(n)), ms = names.filter(n => /\/Meter_screenshot_.*\.png$/.test(n));
  assert.equal(tp.length, 1, 'the thermal picture once: ' + names.join(', ')); assert.equal(tor.length, 1); assert.equal(ms.length, 1);
  assert.equal(f.get(tp[0]).length, 5000); assert.equal(f.get(tor[0]).length, 300 * 1024);
  const rows = csvRows(f.get('readings.csv')), r = rows.find(x => x.machine === 'SAMPLE Supply fan');
  assert.deepEqual([r.thermal_hottest_f, r.thermal_where, r.thermal_hotter_than_last_f, r.thermal_last_f], ['151.5', 'Motor DE', '42', '110']);
  assert.equal(r.thermal_picture, tp[0]); assert.equal(r.thermal_picture_original, tor[0]); assert.equal(r.meter_screenshot, ms[0]);
  assert.notEqual(r.level, '', 'the level is the readings\' own');
  const js = JSON.parse(f.get(names.find(n => /reading\.json$/.test(n))).toString());
  assert.equal(js.quick_checks.thermal.hottest_f, 151.5); assert.equal(js.quick_checks.thermal.picture, tp[0]); assert.equal(js.quick_checks.meter_screenshot, ms[0]);
  assert.match(js.quick_checks.thermal.note, /never changes the level/);
  assert.match(f.get('README.txt').toString(), /thermal_hotter_than_last_f/);
  // pictures no longer on the phone: said so, nothing breaks
  const z2 = await VD.build(list, async () => null, { compress: false }), r2 = csvRows(readZip(z2.parts).get('readings.csv')).find(x => x.machine === 'SAMPLE Supply fan');
  assert.equal(r2.thermal_picture, 'kept on the phone, not found');
});

test('5: old runs load unchanged; the route file carries the pictures under fresh keys; deleting a run deletes its pictures', async () => {
  const seed = seedPrev();
  const P = await load('', { store: seed });
  const before = JSON.stringify(P.data().sites[0].routes[0]);
  await P.start(); await sleep(30);
  P.click('.rt-rail [data-step="checks"]'); await sleep(30);
  assert.equal(JSON.stringify(P.data().sites[0].routes.find(r => r.id === 'r-old')), before, 'the old run is left as it was');
  fakeDecoder(P, 800, 600);
  await pick(P, 'thermal', new P.w.File([JPEG(200 * 1024)], 'FLIR0009.jpg', { type: 'image/jpeg' }));
  fire(P, '[data-thot]', '120'); await sleep(20);
  P.click('.rt-rail [data-step="amps"]'); await sleep(30);
  await pick(P, 'meter', new P.w.File([JPEG(50 * 1024)], 'meter.jpg', { type: 'image/jpeg' }));
  const live = P.w.AceStore.currentSite().routes.find(r => !r.finished), mine = TK.picKeys(live.items.find(i => i.machineId === 'm1'));
  assert.equal(mine.length, 4, 'picture and original, meter screenshot and its original (a PNG screenshot keeps its digits sharp)');
  assert.deepEqual((await keys(P)).sort(), mine.slice().sort());
  // the route file: the pictures go with it, and come back under this phone's own keys; a file's keys are never used as they are
  const b = await P.w.AceRoute.bundleRun(P.w.AceStore.currentSite(), live);
  assert.deepEqual(Object.keys(b.pics).sort(), mine.slice().sort());
  const bad = JSON.parse(JSON.stringify(b)); bad.run.id = 'r-copy'; bad.run.finished = Date.now();
  const bi = bad.run.items.find(i => i.machineId === 'm1');
  bad.pics = { [bi.thermal.pic]: b.pics[bi.thermal.pic], [bi.thermal.orig]: b.pics[bi.thermal.orig], 'photo:evil': b.pics[bi.meterPic.pic] };
  bi.meterPic.pic = 'photo:evil';   // a file that points somewhere else: not kept under that key
  const back = await P.w.AceRoute.importObject(bad); await sleep(30);
  const ci = back.items.find(i => i.machineId === 'm1');
  assert.match(ci.thermal.pic, /^photo:r-copy:m1:thermal-\d+$/); assert.equal(ci.thermal.orig, ci.thermal.pic + '-orig'); assert.equal(ci.thermal.hot, 120);
  assert.ok((await blob(P, ci.thermal.pic)).size > 0, 'stored again on this phone');
  assert.match(ci.meterPic.pic, /^photo:r-copy:m1:meter-\d+$/, 'fresh key, never the file\'s'); assert.equal(await blob(P, 'photo:evil'), undefined);
  // deleting the live run removes its pictures, and only its own
  await P.w.AceRoute.deleteRun(P.w.AceStore.currentSite().routes.find(r => r.id === live.id)); await sleep(50);
  const left = await keys(P);
  for (const k of mine) assert.ok(!left.includes(k), 'deleted with its run: ' + k);
  assert.ok(left.includes(ci.thermal.pic), 'the imported copy keeps its own');
  await P.w.AceRoute.deleteRun(P.w.AceStore.currentSite().routes.find(r => r.id === 'r-copy')); await sleep(50);
  assert.deepEqual(await keys(P), [], 'nothing left behind');
  // pictures are never among the recordings that can be cleared after a data export
  assert.ok(!mine.some(k => /^(vib|vibrec):/.test(k)));
  assert.deepEqual(errs(P), []);
  P.w.close();
  // the old run in the report and the ZIP: as before
  const R = await openPage('app/report/index.html', '?site=s1&run=r-old', seed);
  assert.match(txt(R.d.getElementById('runTable')), /Thermal: 110 °F hottest at Motor DE\./, 'an older thermal line reads as it was saved');
  assert.deepEqual(R.errors, []); R.w.close();
  const plain = SEED(); plain.sites[0].routes = [JSON.parse(JSON.stringify(seed.sites[0].routes[0]))]; delete plain.sites[0].routes[0].items[0].thermal;
  const R2 = await openPage('app/report/index.html', '?site=s1&run=r-old', plain);
  assert.ok(!/Thermal/.test(txt(R2.d.getElementById('runTable'))), 'a run with no thermal check shows none'); R2.w.close();
});

run();
