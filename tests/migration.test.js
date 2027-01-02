/* Old data in the new app, and back again.
 * 1. Data saved by the live version (tests/lib/store-live.js, an untouched copy) opens in the new app with nothing lost.
 * 2. After new work (a PM, jobs, parts) the live store.js can still load it, change it and save it, and nothing is lost: a rollback is safe.
 * 3. The first Vibration Check data (key ace-vib-check-v1) still comes in.
 * 4. Backups: round trip with the new records, merge from an old file, deletes stay deleted.
 * Usage: NODE_PATH=path/to/node_modules node tests/migration.test.js */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session, SITE } = require('./lib/page');
const KEY = 'ace-reliability-v1', DAY = 864e5;
const clone = o => JSON.parse(JSON.stringify(o));

// ---------- the live store on its own, with a plain localStorage ----------
function liveStore(storage) {
  const map = new Map(Object.entries(storage || {}));
  const G = { localStorage: { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }, console };
  const S = require('./lib/store-live.js')(G);
  return { S, dump: () => Object.fromEntries(map), data: () => JSON.parse(map.get(KEY)) };
}
// Everything in `was` must still be in `now`, value for value. Extra fields are fine. Lists of records match by id, history by time and tool.
function missing(was, now, at) {
  at = at || 'data'; const out = [];
  if (Array.isArray(was)) {
    if (!Array.isArray(now)) return [`${at}: list is gone`];
    was.forEach((x, i) => {
      let y = now[i];
      if (x && typeof x === 'object' && x.id != null) y = now.find(z => z && z.id === x.id);
      else if (x && typeof x === 'object' && x.t != null && x.tool) y = now.find(z => z && z.t === x.t && z.tool === x.tool && z.text === x.text);
      out.push(...(y === undefined ? [`${at}[${x && x.id != null ? x.id : i}] is gone`] : missing(x, y, `${at}[${x && x.id != null ? x.id : i}]`)));
    });
  } else if (was && typeof was === 'object') {
    if (!now || typeof now !== 'object') return [`${at}: object is gone`];
    Object.keys(was).forEach(k => { if (k !== 'savedAt' && k !== 'saw') out.push(...missing(was[k], now[k], at + '.' + k)); });
  } else if (was !== now && !(was === undefined)) out.push(`${at}: ${JSON.stringify(was)} became ${JSON.stringify(now)}`);
  return out;
}

// ---------- a phone used for months on the live version ----------
function livePhone() {
  const L = liveStore(), S = L.S, now = Date.now();
  const root = { AceVib: require('../app/route/vib.js') }; new Function('self', fs.readFileSync(path.join(SITE, 'app/demo/demo.js'), 'utf8')).call(root, root);   // no demo-work.js here: the shape the live version made
  const plant = root.AceDemo.buildSite(now); plant.id = 'plant-a'; plant.name = 'North plant'; plant.customer = 'Valley Foods'; delete plant.demo;
  plant.map.blob = 'map:plant-a'; plant.routes[plant.routes.length - 1].items[0].photos = ['photo:run9:m1:1']; plant.routes[plant.routes.length - 1].items[0].captions = { 'photo:run9:m1:1': 'Fan end' };
  S.addSite(plant);
  const yard = S.addSite({ name: 'Yard', address: '1 Test Way', notes: 'Gate by the scale' });
  const pump = S.addMachine(yard.id, { name: 'Well pump', tag: 'W-1', type: 'vert_pump', hp: 75, rpm: 1780, notes: 'Oil every spring' });
  S.log(pump.id, { t: now - 3 * DAY, tool: 'vib', level: 4, text: 'Motor top: Strong 1x.', data: { spot: 'main', value: 0.14, unit: 'in/s', mode: 'sensor' } });
  S.log(pump.id, { t: now - 2 * DAY, tool: 'hub', text: 'Oil on the floor', data: { photo: 'note:' + pump.id + ':n1' } });
  S.updateMachine(pump.id, { spots: [{ id: 'main', name: 'Motor top', photoKey: 'spot:' + pump.id + ':main', base: null, last: { t: now - 3 * DAY, level: 4, mode: 'sensor', val: 0.14 }, hist: [{ t: now - 30 * DAY, level: 2, mode: 'sensor', val: 0.05 }, { t: now - 3 * DAY, level: 4, mode: 'sensor', val: 0.14 }] }] });
  const old = S.addMachine(yard.id, { name: 'Old blower', type: 'belt_fan' }); S.log(old.id, { t: now - DAY, tool: 'hub', fixed: true, text: 'Marked fixed: new belts.' });
  S.setSettings({ who: 'Sam', company: 'Valley Foods', phone: '555-0100', mail: 'ace@example.com' });
  S.get().vib = { mode: 'mic', fsG: 58.1, probe: true }; S.get().lastBackup = now - 9 * DAY; S.get().somethingNew = { keep: 'me' };
  S.setCurrentSite('plant-a');
  return { L, pump: pump.id, yard: yard.id, storage: Object.assign(L.dump(), { 'ace-report-notes-v1': JSON.stringify({ 'site:plant-a': 'Shutdown in March.' }) }) };
}

const phone = livePhone(), before = phone.L.data();
const fan = before.sites.find(s => s.id === 'plant-a').machines[0].id;
const files = new Map([['map:plant-a', 'M'], ['photo:run9:m1:1', 'P'], ['note:' + phone.pump + ':n1', 'N'], ['spot:' + phone.pump + ':main', 'data:image/png;base64,AAAA']]);
const s = new Session({ storage: phone.storage });
const PAGES = ['app/work/', 'app/work/#machines', 'app/work/#machine-' + phone.pump, 'app/work/#board', 'app/work/#work', 'app/work/#pms', 'app/machine/?id=' + phone.pump, 'app/route/', 'app/vibration/', 'app/sitemap/', 'app/cost/?m=' + fan, 'app/report/', 'app/settings/'];
let used = null, pmId, jobId, partId;

test('data from the live version opens on every page with nothing lost', async () => {
  let p = await s.open('app/work/');
  for (const [k, v] of files) await p.window.AceStore.blobs.put(k, v);
  for (const rel of PAGES) { p = await s.open(rel); p.window.AceStore.save(); p.assertClean(rel); assert.deepEqual(missing(before, s.data()), [], rel); }
  for (const [k, v] of files) assert.equal(await p.window.AceStore.blobs.get(k), v, 'picture ' + k);
  assert.equal(s.dump()['ace-report-notes-v1'], phone.storage['ace-report-notes-v1']);
  assert.equal(p.window.AceStore.currentSite().id, 'plant-a');
});

test('the new app works on it: PM made and closed, finding made a job and closed, part used, name added', async () => {
  const p = await s.open('app/work/'), C = p.window.AceCMMS, S = p.window.AceStore;
  const pm = C.addPm({ machineId: phone.pump, title: 'Weekly look and listen', every: { n: 1, unit: 'week' }, steps: ['Listen', { text: 'Bearing temperature', kind: 'reading', unit: '°F', warn: 160, alert: 180 }] }); pmId = pm.id;
  const w = C.startPm(pm.id); C.setStep(w.id, w.steps[0].id, { ok: true }); C.setStep(w.id, w.steps[1].id, { value: '141' }); C.closeJob(w.id, { by: 'Sam', minutes: 8 });
  const part = C.addPart({ name: 'Bearing 6311', qty: 2, min: 1 , siteId: phone.yard }); partId = part.id;
  assert.equal(S.condition(S.machine(phone.pump)).n, 4);
  const j = C.jobFromFinding(phone.pump); jobId = j.id;
  C.updateJob(j.id, { photos: ['photo:job:1'] }); await S.blobs.put('photo:job:1', 'data:image/png;base64,BBBB');
  C.closeJob(j.id, { fix: 'New bearings', by: 'Luis', parts: [{ partId: part.id, name: part.name, qty: 1 }] });
  assert.equal(S.condition(S.machine(phone.pump)).n, 0, 'the repair cleared the old finding');
  C.addJob({ machineId: fan, title: 'Guard loose', down: true }); C.addPerson(phone.yard, 'Luis');
  S.addMachine(phone.yard, { name: 'Dock 4', type: 'dock' });
  p.assertClean('new work'); used = s.data();
  assert.deepEqual(missing(before, used), []);
});

test('rollback: the live store.js loads it, works on it and saves it without losing old or new records', () => {
  const R = liveStore(Object.assign({}, s.dump()));
  assert.equal(R.S.allMachines().length, used.sites.reduce((a, x) => a + x.machines.length, 0));
  assert.equal(R.S.condition(R.S.machine(phone.pump)).n, 0, 'the live version reads the repair as fixed');
  R.S.log(phone.pump, { tool: 'vib', level: 1, text: 'Smooth.' }); R.S.addMachine(phone.yard, { name: 'Added after the rollback' }); R.S.attention(); R.S.setSettings({ who: 'Rosa' });
  const after = R.data(); used.settings.who = 'Rosa';
  assert.deepEqual(missing(used, after), []);
  // its own backup keeps the new records too, and restores them
  const file = clone(R.S.exportJSON()), R2 = liveStore(); R2.S.importJSON(file, 'replace');
  assert.deepEqual(missing(after, R2.data()), []);
  s.close(); s.storage.set(KEY, JSON.stringify(after));
});

test('and forward again: the new app picks up where it was', async () => {
  for (const rel of ['app/work/', 'app/work/#job-' + jobId, 'app/work/#pm-' + pmId, 'app/machine/?id=' + phone.pump, 'app/report/?m=' + phone.pump]) { const p = await s.open(rel); p.assertClean(rel); }
  const p = await s.open('app/work/'), C = p.window.AceCMMS;
  assert.equal(C.job(jobId).status, 'done'); assert.equal(C.pm(pmId).every.unit, 'week'); assert.equal(C.part(partId).qty, 1);
  assert.equal(C.addJob({ machineId: fan, title: 'Next one' }).no, 2, 'job numbers go on from where they were');
  used = s.data();
});

test('jobs from long ago move to the archive; the live version still opens and saves the rest, and coming back everything is there', async () => {
  let p = await s.open('app/work/'), C = p.window.AceCMMS, S = p.window.AceStore; const old = Date.now() - 200 * DAY, all = [];
  for (let i = 0; i < 12; i++) { const j = C.addJob({ siteId: 'plant-a', machineId: fan, title: 'Old repair ' + i, created: old + i * DAY }); C.closeJob(j.id, { at: old + i * DAY, fix: 'New belt', by: 'Luis', minutes: 30 }); all.push(clone(C.job(j.id))); }
  assert.equal(await C.tidyUp(), 12); assert.equal(C.jobs('plant-a').some(w => /^Old repair/.test(w.title)), false); const kept = s.data();
  const R = liveStore(Object.assign({}, s.dump())); R.S.log(fan, { tool: 'vib', level: 1, text: 'Smooth again.' }); R.S.addMachine('plant-a', { name: 'After' }); assert.deepEqual(missing(kept, R.data()), []); assert.ok(R.S.machine(fan).log.some(e => /^Fixed: Old repair 3/.test(e.text)), 'the live version still shows the repair');
  s.close(); s.storage.set(KEY, JSON.stringify(R.data())); p = await s.open('app/work/#machine-' + fan); p.assertClean('back again'); C = p.window.AceCMMS; const back = new Map((await C.archive('plant-a')).map(w => [w.id, clone(w)])); all.forEach(w => assert.deepEqual(back.get(w.id), w)); await p.settle(100); assert.equal(C.jobsFor(fan).filter(w => /^Old repair/.test(w.title)).length, 12, 'the machine page finds them too');
  used = s.data();
});

test('the live pages (not only the store) survive the new records', ctx => {
  const live = path.resolve(SITE, '../../jjnaisbitt-beep/ace-vib-check/app');
  if (!fs.existsSync(path.join(live, 'route/route.js')) || fs.existsSync(path.join(live, 'work'))) ctx.skip('the live copy is not next to this one');
  const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
  const errs = [], base = 'https://example.test/ace-vib-check/app/';
  class L extends ResourceLoader { fetch(u) { const f = path.join(live, new URL(u).pathname.replace('/ace-vib-check/app/', '')); return fs.existsSync(f) ? fs.promises.readFile(f) : Promise.resolve(Buffer.from('')); } }
  return (async () => {
    for (const rel of ['', 'machine/?id=' + phone.pump, 'route/', 'report/', 'vibration/', 'settings/', 'sitemap/']) {
      const vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/Not implemented|parse CSS/.test(e.message)) errs.push(rel + ' ' + e.message.split('\n')[0]); }); vc.on('error', e => errs.push(rel + ' ' + e));
      const dom = new JSDOM(fs.readFileSync(path.join(live, rel.replace(/\?.*/, ''), 'index.html'), 'utf8'), { url: base + rel, runScripts: 'dangerously', resources: new L(), pretendToBeVisual: true, virtualConsole: vc,
        beforeParse(w) { w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder; w.localStorage.setItem(KEY, JSON.stringify(used)); w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); w.HTMLCanvasElement.prototype.getContext = () => null; w.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} }; } });
      await new Promise(r => dom.window.addEventListener('load', r)); await new Promise(r => setTimeout(r, 80));
      if (dom.window.document.body.textContent.replace(/\s/g, '').length < 80) errs.push(rel + ' is blank');
      dom.window.AceStore.save(); const bad = missing(used, JSON.parse(dom.window.localStorage.getItem(KEY))); if (bad.length) errs.push(rel + ' lost ' + bad[0]);
      dom.window.close();
    }
    assert.deepEqual(errs, []);
  })();
});

test('first Vibration Check data (before there were sites) comes into the new app', async () => {
  const old = { machines: [{ id: 'v1', name: 'Boiler feed pump', type: 'cc_pump', rpm: 3550, last: { t: Date.now() - DAY, level: 'WATCH', val: 0.09, mode: 'sensor' } }], mail: 'tech@example.com', who: 'Sam', mode: 'mic', fsG: 58.1 };
  const s2 = new Session({ storage: { 'ace-vib-check-v1': JSON.stringify(old) } });
  try {
    const p = await s2.open('app/work/'); p.assertClean('main app, first data');
    const S = p.window.AceStore, m = S.machine('v1'); assert.ok(m); assert.equal(m.rpm, 3550); assert.equal(S.condition(m).n, 3); assert.equal(S.settings().who, 'Sam'); assert.equal(S.get().vib.fsG, 58.1);
    assert.equal(p.window.AceCMMS.findings().length, 1, 'its last reading shows as a finding to act on');
    assert.equal(s2.dump()['ace-vib-check-v1'], JSON.stringify(old), 'the old key is left alone');
  } finally { s2.close(); }
});

// ---------- backups ----------
let backup;
async function restore(p, text, how) {
  const inp = p.$('#importFile'), file = new p.window.File([text], 'b.json', { type: 'application/json' });
  Object.defineProperty(inp, 'files', { configurable: true, get: () => [file] }); inp.dispatchEvent(new p.window.Event('change')); await p.settle(150);
  const words = p.$('.ace-sheet').textContent;
  if (!p.$('#rReplace')) how = 'merge';   // an empty phone gets one button
  await p.click(how === 'replace' ? '#rReplace' : '#rMerge', 150); if (how === 'replace') await p.click('.ace-sheet [data-yes]', 150);
  return words;
}
test('backup from Settings holds PMs, jobs, parts, names and every picture, and restores on an empty phone', async () => {
  let p = await s.open('app/settings/');
  assert.match(p.$('#bkMeta').textContent, /1 PM, 16 jobs and 1 part/); assert.match(p.$('#bkMeta').textContent, /with 1 PM, 16 jobs and 1 part, kept on this phone only/);
  const keys = p.window.AceSettings.blobKeys(p.window.AceStore.get());
  for (const k of [...files.keys(), 'photo:job:1']) assert.ok(keys.includes(k), 'picture in the backup: ' + k);
  let blob; p.window.URL.createObjectURL = b => { blob = b; return 'blob:x'; }; p.$('#withPhotos').checked = true; await p.click('#exportBtn', 200);
  backup = await blob.text(); const j = JSON.parse(backup); assert.ok(j.files['photo:job:1']); assert.equal(j.notes['site:plant-a'], 'Shutdown in March.');
  used = s.data();
  const s2 = new Session();
  try {
    p = await s2.open('app/settings/'); const words = await restore(p, backup, 'replace'); assert.match(words, /1 PM, 16 jobs and 1 part/); p.assertClean('restore'); await p.window.AceStore.settled(); assert.equal((await p.window.AceCMMS.archive('plant-a')).length, 12, 'old jobs are in the backup too');
    const want = clone(used); delete want.lastBackup; delete want.saw; delete want.settings.mail;   // the address to send to is never taken from a file without asking
    assert.deepEqual(missing(want, s2.data()), []);
    assert.equal(p.window.AceCMMS.job(jobId).fix, 'New bearings'); assert.ok(p.window.AceStore.site(phone.yard).people.includes('Luis'));
    assert.ok(await p.window.AceStore.blobs.get('photo:job:1'), 'job photo is back');
  } finally { s2.close(); }
});

test('adding a backup: newest copy of a record wins, deleted ones stay deleted, twice changes nothing', async () => {
  const p = await s.open('app/settings/'), C = p.window.AceCMMS, S = p.window.AceStore;
  const gone = C.addPm({ machineId: fan, title: 'Not needed', every: { n: 1, unit: 'month' } }), kept = C.jobs('plant-a')[0];
  const file = JSON.stringify(S.exportJSON());
  C.removePm(gone.id); C.updateJob(kept.id, { title: 'Guard loose on the fan side' });
  await restore(p, file, 'merge');
  assert.equal(C.pm(gone.id), null, 'the delete holds'); assert.equal(C.job(kept.id).title, 'Guard loose on the fan side');
  const once = JSON.stringify(S.sites().map(x => [x.pms, x.wos, x.parts, x.people, x.machines.map(m => m.log.length)]));
  await restore(p, file, 'merge');
  assert.equal(JSON.stringify(S.sites().map(x => [x.pms, x.wos, x.parts, x.people, x.machines.map(m => m.log.length)])), once);
  p.assertClean('merge');
});

test('adding a backup file made by the live version keeps the new records and brings the old readings', async () => {
  const R = liveStore({ [KEY]: JSON.stringify(before) }); R.S.log(phone.pump, { t: Date.now() - 40 * DAY, tool: 'route', status: 'OK', text: 'From the other phone' }); R.S.addMachine(phone.yard, { id: 'other', name: 'Only on the other phone' });
  const file = JSON.stringify(R.S.exportJSON()), p = await s.open('app/settings/'), was = s.data();
  await restore(p, file, 'merge'); p.assertClean('old backup');
  assert.deepEqual(missing(was, s.data()), []);
  assert.ok(p.window.AceStore.machine('other')); assert.ok(p.window.AceStore.machine(phone.pump).log.some(e => e.text === 'From the other phone'));
  assert.equal(p.window.AceStore.settings().who, 'Rosa');
});

test('a damaged backup with half-made jobs and PMs opens on every page', async () => {
  const s2 = new Session();
  try {
    let p = await s2.open('app/settings/');
    await restore(p, JSON.stringify({ schema: 'ace-reliability/1', data: { sites: [{ id: 'x', name: 'X', machines: [{ id: 'xm', name: 'Pump', log: [] }], people: [3, 'Al'], gone: 5, parts: [{ id: 'p1', machineIds: 'no' }, 4],
      pms: [null, { id: 'a' }, { id: 'b', machineId: 'xm', title: 'Look', next: 'soon', steps: 'x' }], wos: [7, { id: 'j', machineId: 'xm', status: 'open', steps: {}, photos: 'p', notes: [null, 'x'] }, { id: 'k', machineId: 'xm', kind: 'pm', status: 'done', done: Date.now(), tags: 1 }] }] } }), 'replace');
    for (const rel of ['app/work/', 'app/work/#work', 'app/work/#board', 'app/work/#pms', 'app/work/#parts', 'app/work/#machine-xm', 'app/work/#job-j', 'app/work/#pm-b', 'app/machine/?id=xm', 'app/report/', 'app/settings/']) { p = await s2.open(rel); p.assertClean(rel); }
  } finally { s2.close(); }
});

run({ title: 'migration.test.js: old data in, new data out' });
