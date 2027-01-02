/* Every build that was ever live, opened in this one, and back again. Runs on every push.
 * For each old build, with that build's own store.js, maintenance and sample-plant code from the repository's history:
 *   1. it saves a phone's worth of data (sites, machines, spots, readings, a route walk, jobs where it had them) and its recordings and pictures;
 *   2. every page of this build opens it: nothing lost, every file byte for byte the same;
 *   3. this build adds a reading and a machine, and the old build opens that, works on it and saves it with nothing lost (going back is safe);
 *   4. this build opens it again with everything still there.
 * Then the data format itself: see "The saved format" below.
 *   node -r ./tests/lib/canvas-standin.js tests/upgrade.test.js        (--write after a planned format change)  */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { Blob } = require('buffer');
const { test, run, assert } = require('./lib/harness');
const { Session, SITE } = require('./lib/page');
const { BUILDS, read } = require('./lib/old-builds');
const { missing, shape } = require('./lib/same');
const KEY = 'ace-reliability-v1', DAY = 864e5, LAST = BUILDS[BUILDS.length - 1];
const clone = o => JSON.parse(JSON.stringify(o)), sha = b => crypto.createHash('sha256').update(Buffer.from(b)).digest('hex');

// A build's store on its own, with a plain localStorage.
function storeOf(src, storage) {
  const map = new Map(Object.entries(storage || {})), m = { exports: {} };
  const G = { localStorage: { get length() { return map.size; }, key: i => [...map.keys()][i], getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }, console };
  new Function('module', 'exports', src)(m, m.exports);
  return { S: m.exports(G), dump: () => Object.fromEntries(map), data: () => JSON.parse(map.get(KEY)) };
}
const wav = seed => { const b = crypto.createHash('sha512').update(seed).digest(); return new Uint8Array(Buffer.concat(Array.from({ length: 40 }, () => b))); };

// A phone used for a while on that build.
function oldPhone(commit) {
  const src = read(commit, 'app/shared/store.js'), L = storeOf(src), S = L.S, now = Date.now(), root = { AceVib: require('../app/route/vib.js') };
  for (const f of ['app/demo/demo.js', 'app/demo/demo-work.js']) { const s = read(commit, f); if (s) new Function('self', s).call(root, root); }
  const plant = root.AceDemo.buildSite(now); plant.id = 'plant-a'; plant.name = 'North plant'; plant.customer = 'Sample Foods'; delete plant.demo; S.addSite(plant);
  const yard = S.addSite({ name: 'Yard', address: '1 Test Way', notes: 'Gate by the scale' });
  const pump = S.addMachine(yard.id, { name: 'Well pump', tag: 'W-1', type: 'vert_pump', hp: 75, rpm: 1780, notes: 'Oil every spring' });
  const t = now - 3 * DAY, k = `vibrec:${pump.id}:main:${t}`, pic = `spot:${pump.id}:main`, photo = `photo:r-old:${pump.id}:1`, rk = `vib:r-old:${pump.id}`;
  S.log(pump.id, { t, tool: 'vib', level: 4, text: 'Motor top: Strong 1x.', data: { spot: 'main', value: 0.14, unit: 'in/s', mode: 'sensor', fsG: 58.1, scale: 'B', sr: 48000, wav: k, raw: k + ':all', peakHz: 29.7 } });
  S.updateMachine(pump.id, { spots: [{ id: 'main', name: 'Motor top', photoKey: pic, base: null, last: { t, level: 4, mode: 'sensor', val: 0.14 }, hist: [{ t: t - 30 * DAY, level: 2, mode: 'sensor', val: 0.05 }, { t, level: 4, mode: 'sensor', val: 0.14, wav: k }] }] });
  S.updateSite(yard.id, { map: { kind: 'aerial', lat: 37.95, lon: -121.29, zoom: 18 }, routes: [{ id: 'r-old', name: 'Monthly', started: t, finished: t + 36e5, checks: [], items: [
    { machineId: pump.id, status: 'ALERT', t, notes: 'Shaking.', photos: [photo], captions: { [photo]: 'Base bolt' }, readings: { Vibration: '0.140' }, vib: { overall: 0.14, peakHz: 29.7, fsG: 58.1, scale: 'B', sr: 48000, wav: rk } }] }] });
  S.setSettings({ who: 'Sam', company: 'Sample Foods', phone: '555-0100', mail: 'ace@example.com' });
  S.get().vib = { mode: 'sensor', fsG: 58.1 }; S.get().lastBackup = now - 9 * DAY; S.get().fromALaterBuild = { keep: 'me' }; S.setCurrentSite('plant-a'); S.save();
  const files = new Map([[k, wav('a')], [k + ':all', wav('b')], [rk, wav('c')], [pic, wav('d')], [photo, wav('e')]]);
  return { src, L, yard: yard.id, pump: pump.id, files };
}
const PAGES = p => ['app/', 'app/vibration/', 'app/vibration/?m=' + p.pump, 'app/route/', 'app/machine/?id=' + p.pump, 'app/report/?m=' + p.pump, 'app/report/?site=' + p.yard + '&run=r-old', 'app/sitemap/', 'app/status/', 'app/cost/', 'app/work/', 'app/request/', 'app/settings/'];

const formats = {};
BUILDS.forEach(b => {
  let ph, s, before, after;
  const filesSame = async (S, w) => { for (const [k, v] of ph.files) { const g = await S.blobs.get(k); assert.ok(g, k + ' is gone'); const buf = g.arrayBuffer ? await g.arrayBuffer() : await new Promise((res, rej) => { const r = new w.FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsArrayBuffer(g); }); assert.equal(sha(new Uint8Array(buf)), sha(v), k + ' changed'); } };
  test(`${b.name}: its data opens on every page of this build, nothing lost, every recording and picture the same`, async () => {
    ph = oldPhone(b.commit); before = ph.L.data(); formats[b.name] = clone(before); delete before.current;   // opening a machine's page goes to its site, by design
     s = new Session({ storage: ph.L.dump(), settle: 60 });
    let p = await s.open('app/settings/'); for (const [k, v] of ph.files) await p.window.AceStore.blobs.put(k, new p.window.Blob([v], { type: /^vib/.test(k) ? 'audio/wav' : 'image/jpeg' }));
    for (const rel of PAGES(ph)) { p = await s.open(rel); p.window.AceStore.save(); p.assertClean(rel); assert.deepEqual(missing(before, unpacked(s.dump())), [], rel); }
    await filesSame(p.window.AceStore, p.window);
  }, { timeout: 120000 });
  test(`${b.name}: back to it after new work here, and forward again, nothing lost`, async () => {
    let p = await s.open('app/vibration/'); const S = p.window.AceStore, t = Date.now();
    const m = S.addMachine(ph.yard, { name: 'New fan', type: 'dd_fan', hp: 20, rpm: 1750 }); S.log(m.id, { t, tool: 'vib', level: 1, text: 'Smooth.', data: { spot: 'main', value: 0.02, unit: 'in/s', mode: 'sensor' } });
    if (p.window.AceCMMS) p.window.AceCMMS.addJob({ machineId: m.id, title: 'Guard loose' });
    after = s.data(); delete after.current; const R = storeOf(ph.src, s.dump()); assert.equal(R.S.allMachines().length, S.allMachines().length, 'the old build sees every machine');
    R.S.log(ph.pump, { tool: 'vib', level: 1, text: 'Smooth after the repair.' }); R.S.addMachine(ph.yard, { name: 'Added after going back' }); R.S.attention(); R.S.save();
    const back = R.data(), kept = unpacked({ [KEY]: JSON.stringify(back) }); delete kept.current; assert.deepEqual(missing(after, back), [], 'the old build dropped something');
    s.close(); s.storage.set(KEY, JSON.stringify(back));
    for (const rel of ['app/', 'app/machine/?id=' + ph.pump, 'app/work/']) { p = await s.open(rel); p.window.AceStore.save(); p.assertClean(rel); assert.deepEqual(missing(kept, unpacked(s.dump())), [], rel); }
    await filesSame(p.window.AceStore, p.window); s.close();
  }, { timeout: 60000 });
});

// ---------- The saved format ----------
/* tests/fixtures/data-format.json lists every field this build saves, with its type, and the format's version (AceStore.FORMAT).
 *   A new field: fine, older builds leave fields they don't know alone. Run this file with --write, so the change shows in the commit.
 *   A field that changes type or goes away: raise AceStore.FORMAT, add the step to AceStore.FORMAT_STEPS, and this test opens every old build's data through it. */
const now = fs.readFileSync(path.join(SITE, 'app/shared/store.js'), 'utf8'), FILE = path.join(__dirname, 'fixtures', 'data-format.json');
const unpacked = storage => clone(storeOf(now, storage).S.get());     // what is stored, with finished jobs opened up again
const list = d => Object.fromEntries([...shape(d)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, [...v].sort().join(' or ')]));
test('the saved format: every field is on the list, none changed type or went away without a new version', () => {
  const S = storeOf(now).S; assert.ok(Number.isInteger(S.FORMAT) && S.FORMAT >= 1, 'AceStore.FORMAT is the version'); const root = { AceVib: require('../app/route/vib.js') };
  for (const f of ['app/demo/demo.js', 'app/demo/demo-work.js']) new Function('self', fs.readFileSync(path.join(SITE, f), 'utf8')).call(root, root);
  const all = { sites: [] }; Object.values(formats).forEach(d => { const o = unpacked({ [KEY]: JSON.stringify(d) }); all.sites.push(...o.sites); Object.keys(o).forEach(k => { if (k !== 'sites') all[k] = o[k]; }); }); delete all.fromALaterBuild; delete all.saw;
  const have = list(all); if (process.argv.includes('--write')) { fs.writeFileSync(FILE, JSON.stringify({ format: S.FORMAT, fields: have }, null, 1) + '\n'); return; }
  const was = JSON.parse(fs.readFileSync(FILE, 'utf8')), fresh = Object.keys(have).filter(k => !was.fields[k]), gone = Object.keys(was.fields).filter(k => !have[k]), changed = Object.keys(have).filter(k => was.fields[k] && was.fields[k] !== have[k]).map(k => `${k}: ${was.fields[k]} became ${have[k]}`);
  assert.deepEqual(fresh, [], 'new fields (run with --write if they are meant)');
  if (S.FORMAT === was.format) assert.deepEqual({ gone, changed }, { gone: [], changed: [] }, 'fields went away or changed type, and AceStore.FORMAT is still ' + S.FORMAT);
  else assert.fail('AceStore.FORMAT moved from ' + was.format + ' to ' + S.FORMAT + ': run with --write once every old build passes above');
});
test('each format step is there, old data goes through all of them, and data from a later format is kept as it is', () => {
  const S = storeOf(now).S; for (let v = 1; v < S.FORMAT; v++) assert.equal(typeof S.FORMAT_STEPS[v], 'function', `the step from format ${v} to ${v + 1}`);
  Object.entries(formats).forEach(([n, d]) => { const A = storeOf(now, { [KEY]: JSON.stringify(d) }); A.S.save(); assert.equal(A.data().v, S.FORMAT, n + ' is saved in the current format'); });
  const later = Object.assign(clone(formats[LAST.name]), { v: S.FORMAT + 1, newThing: [1, 2] }), B = storeOf(now, { [KEY]: JSON.stringify(later) }); B.S.save();
  assert.equal(B.data().v, S.FORMAT + 1, 'a later version number is not lowered'); assert.deepEqual(missing(unpacked({ [KEY]: JSON.stringify(later) }), unpacked(B.dump())), []);
});
run();
