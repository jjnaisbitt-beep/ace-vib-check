/* Keep until exported: recordings stay on the device until a saved data file holds them and the person says to clear them.
 *   NODE_PATH=/tmp/cv/node_modules node tests/vib-keep.test.js
 * Every reading is made up (SAMPLE).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const D = require(path.join(__dirname, '..', 'app', 'shared', 'vib-data.js'));
const sample = require(path.join(__dirname, '..', 'tools', 'vib-data-sample.js'));
const { Session } = require('./lib/page');

// A store like AceStore, enough for clear() and keepStatus(): blobs in a Map, records in an object.
function fakeStore(sites, blobs) {
  const files = new Map(blobs || []); let saves = 0;
  const D0 = { sites };
  return { files, get: () => D0, save: () => { saves++; }, saves: () => saves, esc: s => String(s),
    blobs: { get: async k => files.get(k) || undefined, del: async k => { files.delete(k); }, keys: async () => [...files.keys()], put: async (k, v) => { files.set(k, v); } } };
}
function fakeLs(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => m.delete(k), m };
}
const KEYS = s => { const st = sample.sampleSet(); return s ? st : [...st.blobs.keys()]; };

test('markExported notes the keys and when; odd stored data and non-recording keys are skipped', () => {
  const ls = fakeLs({ [D.EXPORTED]: '{"vibrec:m:s:1": 5, "photo:x": 9, "vib:r:m": "nope", "bad": 1}' });
  assert.deepEqual(D.exportedMap(ls), { 'vibrec:m:s:1': 5 }, 'only recording keys with a time');
  assert.deepEqual(D.markExported(['vibrec:m:s:2', 'photo:y', 'vibrec:m:s:2'], 1000, ls), ['vibrec:m:s:2']);
  assert.deepEqual(D.exportedMap(ls), { 'vibrec:m:s:1': 5, 'vibrec:m:s:2': 1000 });
  assert.deepEqual(D.exportedMap(fakeLs({ [D.EXPORTED]: 'not json' })), {}, 'unreadable map: nothing exported');
  assert.deepEqual(D.exportedMap(fakeLs({ [D.EXPORTED]: '[1,2]' })), {});
  assert.deepEqual(D.exportedMap(fakeLs()), {}, 'old data with no map still works');
  const full = fakeLs(); full.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.deepEqual(D.markExported(['vibrec:m:s:3'], 1, full), [], 'a note that could not be written notes nothing, so nothing can be cleared');
});

test('build lists the recordings it put in the file (z.keys), and only those', async () => {
  const { sites, blobs } = KEYS(true), list = D.collect(sites), k = [...blobs.keys()];
  const z = await D.build(list, async key => (key === k[1] ? null : blobs.get(key)));
  assert.deepEqual(z.keys.slice().sort(), k.filter(x => x !== k[1]).sort(), 'a recording not found on the device is not in the file, so not marked');
});

test('clear removes only exported recordings and marks every reference: wav goes, wavCleared comes', async () => {
  const { sites, blobs } = KEYS(true), k = [...blobs.keys()], st = fakeStore(sites, blobs), ls = fakeLs();
  D.markExported([k[0], k[2]], 1000, ls);
  const r = await D.clear(k, st, { ls, t: 2000 });   // asks for all four: only the two exported go
  assert.equal(r.cleared, 2); assert.deepEqual(r.keys.sort(), [k[0], k[2]].sort()); assert.ok(r.bytes > 0);
  assert.ok(!st.files.has(k[0]) && !st.files.has(k[2]), 'exported recordings cleared');
  assert.ok(st.files.has(k[1]) && st.files.has(k[3]), 'recordings not exported are kept');
  assert.equal(st.saves(), 1, 'records saved once');
  const m = sites[0].machines[0], ob = m.spots.find(x => x.id === 'ob'), route = sites[0].routes[0].items[0].vib;
  const h = ob.hist.find(x => x.wavCleared); assert.equal(h.wavCleared, 2000); assert.ok(!('wav' in h));
  const e = m.log.find(x => x.data && x.data.wavCleared); assert.equal(e.data.wavCleared, 2000); assert.ok(!('wav' in e.data));
  assert.ok(e.data.value > 0 && h.val > 0, 'the reading itself stays');
  assert.equal(route.wavCleared, 2000); assert.ok(!('wav' in route)); assert.ok(route.overall > 0, 'route reading stays');
  assert.ok(m.spots.find(x => x.id === 'ib').hist[0].wav, 'other references untouched');
  assert.deepEqual(Object.keys(D.exportedMap(ls)), [], 'cleared keys leave the map');
  const again = await D.clear(k, st, { ls }); assert.equal(again.cleared, 0, 'nothing exported left: nothing more cleared');
});

test('a recording made after the export is never cleared, even if a caller passes it', async () => {
  const { sites, blobs } = KEYS(true), k = [...blobs.keys()], st = fakeStore(sites, blobs), ls = fakeLs();
  D.markExported(k, 1000, ls);
  const late = 'vibrec:sample-motor:ob:9999999999999'; st.files.set(late, new Uint8Array(500));
  sites[0].machines[0].spots[0].hist.push({ t: 9999999999999, mode: 'sensor', val: 0.1, level: 1, wav: late });
  const r = await D.clear(k.concat(late), st, { ls });
  assert.equal(r.cleared, 4); assert.ok(st.files.has(late), 'the later recording stays');
  assert.equal(sites[0].machines[0].spots[0].hist.slice(-1)[0].wav, late);
  const s2 = await D.keepStatus(st, ls); assert.equal(s2.count, 1); assert.equal(s2.notExported, 1); assert.equal(s2.exported.length, 0);
});

test('keepStatus: old data with no export map counts every recording as not exported, and clear does nothing', async () => {
  const { sites, blobs } = KEYS(true), st = fakeStore(sites, blobs), ls = fakeLs();
  st.files.set('photo:p1', new Uint8Array(10));   // pictures are not recordings
  const s = await D.keepStatus(st, ls);
  assert.equal(s.count, 4); assert.equal(s.notExported, 4); assert.ok(s.notExportedBytes > 1e5); assert.equal(s.exported.length, 0);
  assert.equal((await D.clear([...blobs.keys()], st, { ls })).cleared, 0); assert.equal(st.files.size, 5);
});

test('the export says plainly when a recording was exported and cleared', async () => {
  const { sites, blobs } = KEYS(true), k = [...blobs.keys()], st = fakeStore(sites, blobs), ls = fakeLs();
  D.markExported([k[0]], 1, ls); await D.clear([k[0]], st, { ls, t: Date.UTC(2026, 11, 24, 12) });
  const list = D.collect(sites), gone = list.filter(r => r.cleared);
  assert.equal(gone.length, 1); assert.equal(gone[0].wav, null);
  assert.deepEqual(D.count(sites), { readings: 5, recordings: 3, cleared: 1 });
  const z = await D.build(list, async key => st.files.get(key) || null);
  assert.equal(z.cleared, 1); assert.equal(z.missing, 0, 'a cleared recording is not "missing"'); assert.equal(z.recordings, 3);
  const zip = Buffer.concat(z.parts.map(p => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  // readings.csv is the first entry, stored or deflated; read it back with the same small reader as vibdata.test.js would.
  const csvText = await (async () => { const zlib = require('zlib'), method = zip.readUInt16LE(8), cs = zip.readUInt32LE(18), nl = zip.readUInt16LE(26), raw = zip.slice(30 + nl, 30 + nl + cs); return (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8'); })();
  // Cells may be quoted ("20 to 400 HP, rigid ..."): split on commas outside quotes. recording and folder are columns 10 and 11.
  const cells = l => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
  const rows = csvText.replace(/^\ufeff/, '').trim().split(/\r\n/).map(cells);
  assert.deepEqual(rows[0].slice(9, 11), ['recording', 'folder']);
  const said = rows.slice(1).map(r => r[9]);
  assert.ok(said.includes('exported earlier and cleared from the device on 2026-12-24'), said.join(' | '));
  assert.equal(said.filter(x => x === 'in folder').length, 3); assert.ok(said.includes('not saved'), 'the old reading that never had a recording');
  assert.match(D.README, /exported earlier and cleared from\s+the device on <date>/);
});

test('storage warning says what to do, on the vibration check page and in Settings', () => {
  assert.equal(D.STORAGE_FULL, "This phone's storage for this app is over 80% full. Download the data in Settings, then clear the exported recordings.");
  const vib = fs.readFileSync(path.join(__dirname, '..', 'app', 'vibration', 'index.html'), 'utf8');
  assert.ok(vib.includes(D.STORAGE_FULL), 'vibration check page uses the same words'); assert.ok(!/Back up in Settings soon/.test(vib));
  assert.equal(D.askText(3, 3 * 1048576), 'Did the file save? You can clear the 3 recordings in it (3.0 MB) from this device to free space. The readings, grades and charts history stay; only the sound files go. Make the report first: its charts need the recordings.');
});

test('per-spot route (it.points): clear marks every spot reading and the item copy (it.vib); counts read one reading per spot', async () => {
  const { sites, blobs } = sample.pointsSet(), st = fakeStore(sites, blobs), ls = fakeLs(), k = [...blobs.keys()];
  const run2 = sites[0].routes[1], fan = run2.items[0], de = fan.points[0];
  assert.equal(fan.vib.wav, de.vib.wav, 'the item copy points at the worst spot\'s recording');
  const st0 = await D.keepStatus(st, ls); assert.equal(st0.count, 6); assert.equal(st0.notExported, 6);
  D.markExported([de.vib.wav, fan.points[1].vib.wav], 1000, ls);
  const r = await D.clear(k, st, { ls, t: 3000 });
  assert.equal(r.cleared, 2);
  assert.ok(!('wav' in de.vib) && de.vib.wavCleared === 3000 && !('wav' in fan.vib) && fan.vib.wavCleared === 3000, 'spot reading and its item copy both marked');
  assert.ok(fan.points[1].vib.wavCleared === 3000 && fan.points[2].vib.wav, 'other spots: cleared only when exported');
  assert.ok(de.vib.overall > 0 && de.vib.level5 > 0, 'the reading and its grade stay');
  const c = D.count(sites); assert.deepEqual(c, { readings: 7, recordings: 4, cleared: 2 }, 'one reading per spot (the meter-only spot too), cleared ones counted');
  const st1 = await D.keepStatus(st, ls); assert.equal(st1.count, 4); assert.equal(st1.exported.length, 0);
});

// ---------- Settings ----------
const seed = sites => ({ 'ace-reliability-v1': JSON.stringify({ v: 1, sites, current: { site: sites[0].id }, settings: { mail: 'x@example.com' }, migratedVib: true }) });
async function settings(sites, opts) {
  opts = opts || {};
  const s = new Session({ storage: Object.assign(seed(sites), opts.ls || {}) });
  const p = await s.open('app/settings/', { beforeParse: w => {
    w.__saved = []; const make = w.URL.createObjectURL; w.URL.createObjectURL = b => { w.__saved.push({ blob: b }); return make(b); };
    w.HTMLAnchorElement.prototype.click = function () {};
    if (opts.full) w.navigator.storage.estimate = () => w.Promise.resolve({ usage: 4.5e8, quota: 5e8 });
  } });
  const w = p.window;
  if (opts.blobs) { for (const [k, v] of opts.blobs) await w.AceStore.blobs.put(k, new w.Blob([v], { type: 'audio/wav' })); w.AceSettings.fill(); }
  return { s, p, w };
}
const until = async (p, f, n) => { for (let i = 0; i < (n || 200) && !f(); i++) await p.settle(50); };
const yes = async p => { const b = [...p.document.querySelectorAll('[data-yes]')].pop(); assert.ok(b, 'a confirm is showing'); b.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true })); await p.settle(80); };
async function saveData(p) {
  await p.click('#dataBtn', 50); await until(p, () => p.$('#dSave'));
  await p.click('#dSave', 80); await until(p, () => p.$('#kAsk') || !p.$('#dSave'), 60);
}

test('Settings: card shows recordings on the device, how many not exported and their size; no clear button yet', async () => {
  const { sites, blobs } = KEYS(true), { s, p } = await settings(sites, { blobs });
  await until(p, () => /Recordings on this device: 4/.test(p.$('#keepSay').textContent));
  assert.match(p.$('#keepSay').textContent, /^Recordings on this device: 4 \([\d.]+ MB\)\. Not yet exported: 4 \([\d.]+ MB\)\. Recordings stay until you download the data and choose to clear them\.$/);
  assert.ok(p.$('#keepClear').hidden, 'nothing exported, nothing to clear');
  assert.ok(p.$('#keepFull').hidden, 'storage is fine: no warning');
  p.assertClean(); s.close();
});

test('Settings: after a save it asks; Keep them keeps everything, and the exported ones can be cleared later from the card', async () => {
  const { sites, blobs } = KEYS(true), { s, p, w } = await settings(sites, { blobs });
  await saveData(p);
  assert.match(p.$('#kAsk').textContent, /^Did the file save\? You can clear the 4 recordings in it \([\d.]+ MB\) from this device to free space\. The readings, grades and charts history stay; only the sound files go\. Make the report first: its charts need the recordings\.$/);
  assert.equal(p.$('#kClear').textContent, 'Clear 4 recordings'); assert.equal(p.$('#kKeep').textContent, 'Keep them');
  const map = JSON.parse(w.localStorage.getItem(D.EXPORTED)); assert.deepEqual(Object.keys(map).sort(), [...blobs.keys()].sort(), 'every recording in the file is noted as exported');
  await p.click('#kKeep', 100);
  assert.deepEqual(((await w.AceStore.blobs.keys()) || []).sort(), [...blobs.keys()].sort(), 'Keep them: nothing cleared');
  assert.match(p.text(), /Recordings kept/);
  await until(p, () => !p.$('#keepClear').hidden);
  assert.match(p.$('#keepSay').textContent, /Recordings on this device: 4 .*All of them are in a saved data file/);
  assert.match(p.$('#keepClear').textContent, /^Clear 4 recordings already exported \([\d.]+ MB\)$/);
  await p.click('#keepClear', 80); await yes(p);   // first confirm
  assert.equal((await w.AceStore.blobs.keys()).length, 4, 'one yes is not enough');
  await yes(p); await until(p, () => /Cleared 4 recordings/.test(p.text()), 60);
  assert.equal((await w.AceStore.blobs.keys()).length, 0);
  const m = w.AceStore.get().sites[0].machines[0];
  assert.ok(m.log.filter(e => e.data && e.data.wavCleared).length === 3 && !m.log.some(e => e.data && e.data.wav), 'log references marked cleared');
  await until(p, () => p.$('#keepClear').hidden);
  assert.match(p.$('#keepSay').textContent, /No recordings on this device\. .*4 recordings were exported and cleared earlier; their readings stay\./);
  p.assertClean(); s.close();
});

test('Settings: Clear from the question needs a second yes, clears exactly the file\'s recordings and marks them', async () => {
  const { sites, blobs } = KEYS(true), { s, p, w } = await settings(sites, { blobs });
  await saveData(p);
  // a recording made after the file was built: never in the list
  const late = 'vibrec:sample-motor:ib:9999999999999'; await w.AceStore.blobs.put(late, new w.Blob([new Uint8Array(400)]));
  await p.click('#kClear', 80);
  assert.match([...p.document.querySelectorAll('[data-yes]')].pop().textContent, /Yes, clear them/);
  assert.equal((await w.AceStore.blobs.keys()).length, 5, 'nothing cleared before the second yes');
  await yes(p); await until(p, () => /Cleared 4 recordings/.test(p.text()), 60);
  assert.deepEqual(await w.AceStore.blobs.keys(), [late], 'only the file\'s recordings went');
  const saved = JSON.parse(w.localStorage.getItem('ace-reliability-v1')), m = saved.sites[0].machines[0];
  assert.ok(m.spots.every(x => x.hist.every(h => !h.wav)), 'no reference left pointing at a cleared recording');
  assert.equal(m.spots[0].hist.filter(h => h.wavCleared).length, 2); assert.ok(saved.sites[0].routes[0].items[0].vib.wavCleared > 0);
  assert.equal(m.spots[0].hist[1].val > 0, true, 'readings stay');
  p.assertClean(); s.close();
});

test('Settings: a refused save notes nothing as exported and asks nothing', async () => {
  const { sites, blobs } = KEYS(true), { s, p, w } = await settings(sites, { blobs });
  await p.click('#dataBtn', 50); await until(p, () => p.$('#dSave'));
  w.URL.createObjectURL = () => { throw new Error('Downloads are blocked in this frame'); };
  await p.click('#dSave', 80);
  assert.match(p.$('#dSay').textContent, /would not save the file/);
  assert.equal(w.localStorage.getItem(D.EXPORTED), null, 'nothing noted'); assert.ok(!p.$('#kAsk'));
  assert.equal((await D.keepStatus(w.AceStore)).exported.length, 0);
  p.assertClean(); s.close();
});

test('Settings: storage over 80% says to download the data, then clear the exported recordings', async () => {
  const { sites, blobs } = KEYS(true), { s, p } = await settings(sites, { blobs, full: true });
  await until(p, () => !p.$('#keepFull').hidden, 40);
  assert.equal(p.$('#keepFull').textContent, D.STORAGE_FULL);
  assert.equal(p.$('#keepFull').closest('section').id, 'vibdata');
  await until(p, () => /Recordings on this device: 4/.test(p.$('#keepSay').textContent), 40);
  p.assertClean(); s.close();
});

// ---------- the report's Download the data ----------
test('Report: the data sheet says plainly which recordings were exported and cleared, and asks after a save', async () => {
  const { sites, blobs } = KEYS(true), k = [...blobs.keys()];
  // k[0] (outboard sensor) was exported and cleared on an earlier day
  const m = sites[0].machines[0], t = Date.UTC(2026, 11, 22, 12);
  m.spots[0].hist.forEach(h => { if (h.wav === k[0]) { delete h.wav; h.wavCleared = t; } });
  m.log.forEach(e => { if (e.data && e.data.wav === k[0]) { delete e.data.wav; e.data.wavCleared = t; } });
  const s = new Session({ storage: seed(sites) });
  const p = await s.open('app/report/?site=' + sites[0].id, { beforeParse: w => {
    w.__saved = []; const make = w.URL.createObjectURL; w.URL.createObjectURL = b => { w.__saved.push(b); return make(b); };
    w.HTMLAnchorElement.prototype.click = function () {};
  } });
  const w = p.window;
  for (const key of k.slice(1)) await w.AceStore.blobs.put(key, new w.Blob([blobs.get(key)], { type: 'audio/wav' }));
  await until(p, () => p.$('#data') && !p.$('#data').hidden, 40);
  await p.click('#data', 80);
  assert.match(p.$('#dSay').textContent, /1 recording was exported earlier and cleared from this device; its reading is in the list, marked "recording exported and cleared"\./);
  await p.click('#dMake', 50); await until(p, () => p.$('#dSave'));
  assert.match(p.$('#dSay').textContent, /1 recording was exported earlier and cleared/);
  await p.click('#dSave', 80); await until(p, () => p.$('#kAsk'), 60);
  assert.match(p.$('#kAsk').textContent, /^Did the file save\? You can clear the 3 recordings in it/);
  assert.deepEqual(Object.keys(JSON.parse(w.localStorage.getItem(D.EXPORTED))).sort(), k.slice(1).sort());
  await p.click('#kClear', 80); await yes(p); await until(p, () => /Cleared 3 recordings/.test(p.text()), 60);
  assert.equal((await w.AceStore.blobs.keys()).length, 0);
  p.assertClean(); s.close();
});

test('Settings with a per-spot route: counts one reading per spot; after a save the exported spot recordings can be cleared, and the clear says to make the report first', async () => {
  const { sites, blobs } = sample.pointsSet(), { s, p } = await settings(sites, { blobs });
  await until(p, () => /Recordings on this device: 6/.test(p.$('#keepSay').textContent));
  assert.match(p.$('#dataHint').textContent, /7 readings, 6 recordings/);
  await saveData(p);
  assert.match(p.$('#kAsk').textContent, /clear the 6 recordings in it .* Make the report first: its charts need the recordings\.$/);
  await p.click('#kKeep', 80); await until(p, () => !p.$('#keepClear').hidden);
  await p.click('#keepClear', 80);
  assert.match(p.text(), /Make the report first: its charts need the recordings\./, 'the clear question says it too');
  await yes(p); await yes(p); await until(p, () => /No recordings on this device/.test(p.$('#keepSay').textContent), 60);
  const d = JSON.parse(p.window.localStorage.getItem('ace-reliability-v1')), fan = d.sites[0].routes[1].items[0];
  assert.ok(fan.points.every(q => !q.vib.wav && q.vib.wavCleared > 0) && !fan.vib.wav, 'every spot reading and the item copy marked cleared');
  assert.match(p.$('#keepSay').textContent, /6 recordings were exported and cleared earlier; their readings stay\./);
  p.assertClean(); s.close();
}, { timeout: 90000 });

// Build 4, item 9: the sample plant notes its made-up recordings as exported (so nothing asks to save them), but they never went out
// in a file. A fresh sample load must not say "Clear 7 recordings already exported".
function sampleMarked() {
  const { sites, blobs } = KEYS(true), copy = JSON.parse(JSON.stringify(sites)), made = [...blobs.keys()].filter(k => k.startsWith('vibrec:'));
  copy.forEach(st => st.machines.forEach(m => (m.spots || []).forEach(x => (x.hist || []).concat(x.last ? [x.last] : []).forEach(h => { if (made.includes(h.wav)) h.sample = true; }))));
  return { sites: copy, blobs, made };
}
test('item 9: keepStatus lists the sample plant\'s made-up recordings as samples, apart from ones that really went out in a file', async () => {
  const { sites, blobs, made } = sampleMarked(), st = fakeStore(sites, blobs), map = {}; made.forEach(k => { map[k] = 1; });
  const ls = fakeLs({ [D.EXPORTED]: JSON.stringify(map) }), out = await D.keepStatus(st, ls);
  assert.deepEqual(out.samples.slice().sort(), made.slice().sort()); assert.equal(out.exported.length, made.length); assert.equal(out.notExported, blobs.size - made.length);
  const plain = await D.keepStatus(fakeStore(KEYS(true).sites, blobs), ls); assert.equal(plain.samples.length, 0, 'unmarked recordings are not samples');
});
test('item 9: Settings on a fresh sample load names the made-up recordings as samples, never "already exported"', async () => {
  const { sites, blobs, made } = sampleMarked(), map = {}; made.forEach(k => { map[k] = Date.now(); });
  const { s, p } = await settings(sites, { blobs, ls: { [D.EXPORTED]: JSON.stringify(map) } });
  await until(p, () => !p.$('#keepClear').hidden);
  assert.equal(p.$('#keepClear').textContent.replace(/ \([^)]*\)$/, ''), `Clear ${made.length} sample recordings`);
  assert.doesNotMatch(p.$('#keepClear').textContent + p.$('#keepSay').textContent, /already exported|All of them are in a saved data file/);
  p.assertClean(); s.close();
  // every one of them made up: the card says so
  const all = {}; [...blobs.keys()].forEach(k => { all[k] = Date.now(); });
  const only = sampleMarked(); only.sites.forEach(st => (st.routes || []).forEach(r => [r].concat(r.runs || []).forEach(run => (run.items || []).forEach(it => { if (it.vib) it.vib.sample = true; (it.points || []).forEach(q => { if (q.vib) q.vib.sample = true; }); }))));
  const t = await settings(only.sites, { blobs, ls: { [D.EXPORTED]: JSON.stringify(all) } });
  await until(t.p, () => /made-up sample recordings/.test(t.p.$('#keepSay').textContent));
  assert.match(t.p.$('#keepSay').textContent, /All of them are made-up sample recordings\./);
  assert.match(t.p.$('#keepClear').textContent, /^Clear \d+ sample recordings/);
  t.p.assertClean(); t.s.close();
});

run();
