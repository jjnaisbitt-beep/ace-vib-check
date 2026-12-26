/* Data and grading fixes, build 2 (sample marking, mic vs sensor, route grading, spreadsheet spots, dropouts, last comparable reading,
 * route readings in the spot history, lastChecked).
 *   NODE_PATH=/tmp/cv/node_modules node tests/data3.test.js
 * Every machine and reading here is made up (SAMPLE); no customer data.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const factory = require(path.join(__dirname, '..', 'app', 'shared', 'store.js'));
const CSV = require(path.join(__dirname, '..', 'app', 'settings', 'site-csv.js'));
const AceVib = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));
const D = require(path.join(__dirname, '..', 'app', 'shared', 'vib-data.js'));

const DAY = 864e5;
class FakeStorage { constructor() { this.m = new Map(); } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } clear() { this.m.clear(); } }
function fresh() { const G = new EventTarget(); G.localStorage = new FakeStorage(); G.console = { warn() {}, log() {}, error() {} }; const S = factory(G); S.load(); return S; }
function parseCsv(text) {
  const t = text.replace(/^\ufeff/, ''), rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows[0]; return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
// A sample plant like app/demo/demo.js makes: site.demo, its machines demo:true.
function samplePlant(S, now) {
  const s = S.addSite({ id: 'demo-x', name: 'Sample Foods', customer: 'Sample Co', demo: true, machines: [] });
  const a = S.addMachine(s.id, { id: 'dm1', name: 'Sample fan', hp: 20, demo: true, spots: [{ id: 'main', name: 'Motor' }] });
  S.log(a.id, { t: now - DAY, tool: 'vib', level: 4, text: 'SAMPLE', data: { spot: 'main', mode: 'sensor', value: 0.3, unit: 'in/s' } });
  return { s, a };
}

// ---------- 1. sample marking (S21, labels) ----------
test('S21: removing the sample plant keeps the person\'s own machine, its history and the run it was walked on; it opens on "My machines"', () => {
  const S = fresh(), now = Date.now(), { s } = samplePlant(S, now);
  const mine = S.addMachine(s.id, { name: 'My pump', hp: 10, map: { x: 1 } });
  S.log(mine.id, { t: now, tool: 'vib', level: 1, text: 'mine', data: { spot: 'main', mode: 'sensor', value: 0.05, unit: 'in/s' } });
  s.routes = [{ id: 'r-own', name: 'Walk', items: [{ machineId: mine.id, status: 'OK' }, { machineId: 'dm1', status: 'OK' }] }, { id: 'r-demo', demo: true, items: [{ machineId: 'dm1' }] }];
  S.setCurrentSite(s.id);
  S.removeSite(s.id);
  assert.equal(S.site('demo-x'), null, 'sample plant gone');
  const back = S.find(mine.id);
  assert.ok(back.machine, 'own machine kept');
  assert.equal(back.site.name, '', 'in "My machines"');
  assert.equal(back.machine.log.length, 1, 'history kept');
  assert.equal(back.machine.map, undefined, 'its place on the sample drawing dropped');
  assert.deepEqual((back.site.routes || []).map(r => [r.id, r.items.length]), [['r-own', 1]], 'the walk it was on comes too, with only its own item');
  assert.equal(S.currentSite().id, back.site.id, 'opens on My machines');
  assert.equal(S.machine('dm1'), null, 'sample machines go');
});
test('sampleNote: empty for a real site; "SAMPLE, made-up data." for the sample; names a real machine in the sample', () => {
  const S = fresh(), now = Date.now(), { s } = samplePlant(S, now);
  assert.equal(S.sampleNote(S.addSite({ name: 'Real' })), '');
  assert.equal(S.sampleNote(s), 'SAMPLE, made-up data. ');
  const mine = S.addMachine(s.id, { name: 'My pump' });
  assert.equal(S.sampleNote(s), 'My pump is real. The rest is SAMPLE, made-up data. ');
  assert.equal(S.sampleNote(s, [mine]), '', 'only a real machine leaving: no note');
});
test('spreadsheet: sample rows say SAMPLE in the site column; a file that also holds a real site leaves them out', () => {
  const S = fresh(), now = Date.now(), { s } = samplePlant(S, now);
  const mine = S.addMachine(s.id, { name: 'My pump' });
  let rows = parseCsv(CSV.build([s], S));
  assert.equal(rows.find(r => r.Machine === 'Sample fan').Site, 'Sample Foods (SAMPLE, made-up data)');
  assert.equal(rows.find(r => r.Machine === 'My pump').Site, 'Sample Foods', 'own machine is not called made up');
  assert.equal(rows.find(r => r.Machine === 'My pump').Customer, '', 'and does not take the sample customer');
  const real = S.addSite({ name: 'Real plant' }); S.addMachine(real.id, { name: 'Real motor' });
  rows = parseCsv(CSV.build(S.sites(), S));
  assert.ok(!rows.some(r => r.Machine === 'Sample fan'), 'sample machine left out of the every-site file');
  assert.ok(rows.some(r => r.Machine === 'Real motor') && rows.some(r => r.Machine === 'My pump'));
  void mine;
});
test('data ZIP rows: sample readings marked; left out beside a real site that has only route readings; vib.sample marked on any site', () => {
  const S = fresh(), now = Date.now(), { s } = samplePlant(S, now);
  let r = D.collect([s]);
  assert.equal(r.length, 1); assert.equal(r[0].site, 'Sample Foods (SAMPLE, made-up data)');
  assert.ok(/SAMPLE/.test(JSON.parse(D.readingJson(r[0], {})).sample), 'reading.json says sample');
  const real = S.addSite({ name: 'Real plant' }), m = S.addMachine(real.id, { name: 'Real motor', hp: 10 });
  real.routes = [{ id: 'r1', name: 'Walk', started: now, items: [{ machineId: m.id, status: 'OK', points: [{ spotId: 'main', spot: 'Motor', vib: { t: now, overall: 0.05, level5: 1, mode: 'sensor' } },
    { spotId: 'fan', spot: 'Fan', vib: { t: now + 1, overall: 0.06, level5: 1, mode: 'sensor', sample: true } }] }] }];
  r = D.collect(S.sites());
  assert.ok(!r.some(x => x.machine === 'Sample fan'), 'sample plant readings left out (the real site has only route readings)');
  assert.deepEqual(r.map(x => x.site), ['Real plant'], 'a made-up sensor reading on a real site is left out of a file with real ones');
  r = D.collect([real]);
  assert.deepEqual(r.map(x => x.site).sort(), ['Real plant', 'Real plant (SAMPLE, made-up data)'], 'one site: kept, marked');
});

run();
