/* The restore drill, with the real buttons: fill a phone, save a backup and the recordings file from Settings, open both on an empty phone,
 * and compare every record, picture, recording and scan byte for byte. Then the awkward cases: a phone with its own data, a damaged file,
 * the recordings file first, a file cut short. And the reminder on Home, in Settings and in Maintenance.   Made-up data only. */
'use strict';
const crypto = require('crypto'); const { test, run, assert } = require('./lib/harness'), { Session } = require('./lib/page'), { missing } = require('./lib/same');
const KEY = 'ace-reliability-v1', DAY = 864e5, sha = b => crypto.createHash('sha256').update(Buffer.from(b)).digest('hex'), sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, p) => { for (let i = 0; i < 500; i++) { const v = f(); if (v) return v; await sleep(10); } throw new Error('never happened: ' + what + (p ? '. On screen: ' + sheetText(p).slice(0, 300) : '')); };
const buf = (w, b) => new Promise((res, rej) => { const r = new w.FileReader(); r.onload = () => res(Buffer.from(r.result)); r.onerror = () => rej(r.error); r.readAsArrayBuffer(b); });
const noise = (seed, n) => { let h = Buffer.from(seed), out = []; while (out.length * 32 < n) { h = crypto.createHash('sha256').update(h).digest(); out.push(h); } return new Uint8Array(Buffer.concat(out).subarray(0, n)); };

// Every file on the phone as its kind and SHA-256.
async function files(p) {
  const S = p.window.AceStore, o = {}; for (const k of (await S.blobs.keys()).sort()) { const v = await S.blobs.get(k); o[k] = typeof v === 'string' ? sha(v) : typeof v.slice === 'function' && v.size != null ? v.type + ' ' + sha(await buf(p.window, v)) : JSON.stringify(Object.keys(v).sort().map(x => [x, Object.prototype.toString.call(v[x]), ArrayBuffer.isView(v[x]) ? sha(new Uint8Array(v[x].buffer, v[x].byteOffset, v[x].byteLength)) : v[x]])); } return o;
}
const settings = async s => { const p = await s.open('app/settings/'), w = p.window; p.made = []; w.URL.createObjectURL = b => { p.made.push(b); return 'blob:test' + p.made.length; }; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () {}; return p; };
const choose = (p, bytes, name, type) => { const w = p.window, i = p.$('#importFile'), f = new w.File([bytes], name, { type }); Object.defineProperty(i, 'files', { configurable: true, get: () => [f] }); i.dispatchEvent(new w.Event('change')); };
const sheetText = p => { const l = p.$$('.ace-scrim:not(.mo-ghost)'), e = l[l.length - 1]; return e ? e.textContent : ''; };   // not the one still sliding away

let was, had, backup, recs;
test('a phone with sites, readings, a route walk, jobs, pictures, recordings of both kinds and a site scan', async () => {
  const s = new Session(), p = await s.open('app/work/'), w = p.window, S = w.AceStore, C = w.AceCMMS, t = Date.now() - 3 * DAY, put = (k, n, type) => S.blobs.put(k, new w.Blob([noise(k, n)], { type }));
  S.updateSite(S.currentSite().id, { name: 'SAMPLE North' }); const a = S.currentSite().id, b = S.addSite({ name: 'SAMPLE Yard', notes: 'Gate by the scale' }).id;
  for (const [site, n] of [[a, 4], [b, 2]]) for (let i = 0; i < n; i++) {
    const m = S.addMachine(site, { name: `SAMPLE machine ${i + 1}`, type: 'motor', hp: 25 + i, rpm: 1780 }), k = `vibrec:${m.id}:de:${t + i}`, pic = `spot:${m.id}:de`; await put(k, 30001 + i, 'audio/wav'); await put(k + ':all', 60003 + i, 'audio/wav'); await put(pic, 900, 'image/jpeg');
    S.updateMachine(m.id, { spots: [{ id: 'de', name: 'Motor DE', photoKey: pic, base: null, last: { t: t + i, level: 2, mode: 'sensor', val: 0.06, wav: k }, hist: [{ t: t + i, level: 2, mode: 'sensor', val: 0.06, wav: k }] }] });
    S.log(m.id, { t: t + i, tool: 'vib', level: 2, text: 'Motor DE: steady.', data: { spot: 'de', value: 0.06, unit: 'in/s', mode: 'sensor', wav: k, raw: k + ':all', fsG: 58.1, scale: 'B' } });
  }
  const m = S.site(a).machines[0], rk = `vib:r1:${m.id}`, ph = `photo:r1:${m.id}:1`, v = `voice:r1:${m.id}`; await put(rk, 44444, 'audio/wav'); await put(ph, 1200, 'image/png'); await put(v, 7000, 'audio/mp4'); await put('map:' + a, 2000, 'image/png');
  await S.blobs.put('scan:' + a, { v: 1, pos: new w.Float32Array([1.5, -2.25, 3]), col: new w.Uint8Array([9, 8, 7]) }); await S.blobs.put('scan:' + a + ':meta', { v: 1, points: 1, name: 'made up' });
  S.updateSite(a, { routes: [{ id: 'r1', name: 'Monthly', started: t, finished: t + 36e5, checks: [], items: [{ machineId: m.id, status: 'WATCH', t, photos: [ph], take: { text: 'Hums', voice: v }, readings: { Vibration: '0.090' }, vib: { overall: 0.09, wav: rk } }] }] });
  const pm = C.addPm({ machineId: m.id, title: 'Weekly look', every: { n: 1, unit: 'week' }, steps: ['Listen'] }), j = C.startPm(pm.id); C.closeJob(j.id, { by: 'Sam', minutes: 5 }); C.addJob({ machineId: m.id, title: 'Guard loose' });
  for (let i = 0; i < 3; i++) { const o = C.addJob({ siteId: a, machineId: m.id, title: 'Old repair ' + i, created: Date.now() - 200 * DAY }); C.closeJob(o.id, { at: Date.now() - (200 - i) * DAY, fix: 'New belt', by: 'Luis' }); } assert.equal(await C.tidyUp(), 3);
  S.setSettings({ who: 'Sam', company: 'SAMPLE Foods', phone: '555-0100' }); S.setCurrentSite(a); S.save();
  const q = await settings(s); for (const k of await q.window.AceStore.blobs.keys()) { const f = await q.window.AceStore.blobs.get(k); if (f && f.size != null) await q.window.AceStore.blobs.put(k, new q.window.Blob([await buf(q.window, f)], { type: f.type })); }   // a browser hands each page its own copy; the stand-in store doesn't
  await until(() => !q.$('#recBtn').hidden, 'the recordings button'); assert.match(q.$('#recBtn').textContent, /^Save the recordings too \(16, about \d+ KB\)$/);
  q.$('#withPhotos').checked = true; q.$('#exportBtn').click(); await until(() => q.made.length === 1, 'the backup file'); backup = await buf(q.window, q.made[0]); q.window.AceUI.close();
  q.$('#recBtn').click(); await until(() => q.made.length === 2 && q.$('#rcSave'), 'the recordings file'); recs = await buf(q.window, q.made[1]); assert.match(q.$('#rcSave').getAttribute('download'), /^ace-reliability-recordings-\d{4}-\d\d-\d\d\.zip$/);
  was = JSON.parse(JSON.stringify(q.window.AceStore.get())); had = await files(q); assert.equal(Object.keys(had).length, 6 * 3 + 6 + 1, 'files on the phone: ' + Object.keys(had)); q.assertClean('settings'); s.close();
});
test('on an empty phone: backup, then recordings; every record, picture, recording and scan is back, byte for byte', async () => {
  const s = new Session(); let p = await settings(s); choose(p, recs, 'r.zip', 'application/zip'); await until(() => /Restore the backup first/.test(sheetText(p)), 'recordings before the backup are turned down'); assert.equal((await p.window.AceStore.blobs.keys()).length, 0); p.window.AceUI.close();
  choose(p, backup, 'b.json', 'application/json'); (await until(() => p.$('#rMerge'), 'the restore question')).click(); await until(() => /Your plant is back/.test(sheetText(p)), 'the backup is in', p); await p.window.AceStore.settled();
  choose(p, recs, 'r.zip', 'application/zip'); await until(() => /16 recordings brought back\./.test(sheetText(p)), 'the recordings are in', p); assert.doesNotMatch(sheetText(p), /damaged|no reading/);
  assert.deepEqual(await files(p), had); const now = JSON.parse(JSON.stringify(p.window.AceStore.get())), want = JSON.parse(JSON.stringify(was)); delete want.settings.mail; assert.deepEqual(missing(want, now), []); assert.equal(now.sites.length, was.sites.length);
  p.assertClean('settings'); const m = was.sites[0].machines[0].id; p = await s.open('app/report/?m=' + m); p.assertClean('report'); s.close();
});
test('on a phone in use: nothing of its own changes, a second go adds nothing, a damaged recording is left out and said, a cut file is turned down', async () => {
  const s = new Session(); let p = await settings(s); const S = p.window.AceStore, mine = S.addMachine(S.currentSite().id, { name: 'My own motor' }), mk = `vibrec:${mine.id}:x:1`; S.updateSite(S.currentSite().id, { name: 'My shop' }); await S.blobs.put(mk, new p.window.Blob(['mine'], { type: 'audio/wav' })); const own = await files(p);
  choose(p, backup, 'b.json', 'application/json'); (await until(() => p.$('#rMerge'), 'the question')).click(); await until(() => S.allMachines().length === 7 && !p.$('#rMerge'), 'merged'); await sleep(60);
  const bad = Buffer.from(recs); bad[200] ^= 255; choose(p, bad, 'r.zip', 'application/zip'); await until(() => /15 recordings brought back\. 1 was damaged in the file and left out/.test(sheetText(p)), 'the damaged one is named: ' + sheetText(p)); p.window.AceUI.close();
  choose(p, recs, 'r.zip', 'application/zip'); await until(() => /1 recording brought back\. 15 already on this phone were left/.test(sheetText(p)), 'a good copy fills the gap'); p.window.AceUI.close(); assert.deepEqual(missing(own, await files(p)), []); assert.equal(S.find(mine.id).site.name, 'My shop'); assert.equal((await S.blobs.keys()).length, Object.keys(had).length + 1);
  choose(p, recs.subarray(0, 50000), 'r.zip', 'application/zip'); await until(() => /isn't an Ace Reliability recordings file/.test(sheetText(p)), 'a cut file'); p.assertClean('settings'); s.close();
});
test('the reminder: after 14 days of work with no backup, on Home and in Settings; gone after a backup; never over the sample plant or for its data', async () => {
  const at = async (d, rel) => { const s = new Session({ storage: { [KEY]: JSON.stringify(d) } }), p = await s.open(rel), e = p.$('#bkDue'), r = e.hidden ? '' : e.textContent; p.assertClean(rel); s.close(); return r; };
  const m = days => ({ id: 'm1', name: 'Fan', type: 'dd_fan', created: Date.now() - days * DAY, log: [{ t: Date.now() - days * DAY, tool: 'vib', level: 1, text: 'Smooth.', data: { value: 0.02 } }] }), d = (days, x) => Object.assign({ v: 1, current: { site: 's' }, settings: {}, sites: [{ id: 's', name: 'Plant', machines: [m(days)] }] }, x);
  assert.match(await at(d(20), 'app/'), /^20 days of work are on this phone only\. Save a backup$/); assert.match(await at(d(20), 'app/settings/'), /^20 days of work/); assert.equal(await at(d(9), 'app/'), ''); assert.equal(await at(d(20, { lastBackup: Date.now() - DAY }), 'app/'), '');
  const demo = d(20); demo.sites[0].demo = true; assert.equal(await at(demo, 'app/'), ''); assert.equal(await at({ v: 1, sites: [] }, 'app/'), '');
});
run();
