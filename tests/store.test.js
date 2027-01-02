/* Unit tests for app/shared/store.js (AceStore), run in plain Node with a fake window. */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { createFakeIndexedDB } = require('./lib/fake-idb');
const factory = require(path.join(__dirname, '..', 'app', 'shared', 'store.js'));

const KEY = 'ace-reliability-v1', OLD = 'ace-vib-check-v1', DAY = 864e5;

class FakeStorage {
  constructor(init) { this.m = new Map(Object.entries(init || {})); this.writes = []; }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.writes.push(k); this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
/** A fresh window-like global plus a fresh AceStore instance bound to it. */
function fresh(init, extra) {
  const G = new EventTarget();
  G.localStorage = init instanceof FakeStorage ? init : new FakeStorage(init);
  G.console = { warn() {}, log() {}, error() {} };
  Object.assign(G, extra || {});
  const S = factory(G);
  return { G, S, ls: G.localStorage, stored: () => JSON.parse(G.localStorage.getItem(KEY)) };
}
const oldVib = o => ({ [OLD]: JSON.stringify(o) });

// ---------- load / defaults ----------
test('fresh load makes one empty default site, saves it, and the shape matches the contract', () => {
  const { S, stored } = fresh();
  const d = S.load();
  assert.equal(d.v, 1);
  assert.equal(d.sites.length, 1);
  assert.deepEqual(d.sites[0], { id: 'main', name: '', machines: [] });
  assert.equal(d.current.site, 'main');
  assert.equal(d.settings.mail, 'j.naisbitt@aceelectricmotor.com');
  assert.ok(stored(), 'saved to ' + KEY);
  assert.equal(S.siteLabel(S.currentSite()), 'My machines');
  assert.deepEqual(S.LEVELS.slice(1).map(l => l.label), ['GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE']);
});

test('corrupt JSON in storage falls back to a clean default instead of throwing', () => {
  const { S } = fresh({ [KEY]: '{not json' });
  const d = S.load();
  assert.equal(d.sites.length, 1);
});

test('normalize repairs missing ids, logs, types and a dangling current site', () => {
  const { S } = fresh({ [KEY]: JSON.stringify({ v: 1, sites: [{ name: 'A', machines: [{ name: 'M' }] }], current: { site: 'gone' } }) });
  const d = S.load();
  const s = d.sites[0], m = s.machines[0];
  assert.ok(s.id && m.id);
  assert.deepEqual(m.log, []);
  assert.equal(m.type, 'motor');
  assert.equal(d.current.site, s.id);
});

// ---------- migration from the old Vibration Check ----------
test('migration: old flat machine list fills the empty default site (no second site)', () => {
  const old = { machines: [{ id: 'm1', name: 'Pump 1', type: 'close-coupled pump', last: { rms: 0.12 } }, { id: 'm2', name: 'Fan', spots: [{ id: 'de', name: 'DE' }] }],
    mail: 'me@plant.test', who: 'Pat', mode: 'mic', fsG: 50 };
  const { S, ls, stored } = fresh(oldVib(old));
  const d = S.load();
  assert.equal(d.sites.length, 1, 'still one site');
  assert.equal(d.sites[0].id, 'main');
  assert.deepEqual(d.sites[0].machines.map(m => m.id), ['m1', 'm2']);
  const m1 = d.sites[0].machines[0];
  assert.equal(m1.last, undefined, 'old .last removed');
  assert.deepEqual(m1.spots, [{ id: 'main', name: 'Motor', last: { rms: 0.12 }, base: null }]);
  assert.deepEqual(m1.log, []);
  assert.deepEqual(d.sites[0].machines[1].spots, [{ id: 'de', name: 'DE' }], 'existing spots kept');
  assert.equal(d.settings.mail, 'me@plant.test');
  assert.equal(d.settings.who, 'Pat');
  assert.deepEqual(d.vib, { mode: 'mic', fsG: 50 });
  assert.equal(d.migratedVib, true);
  assert.equal(ls.getItem(OLD), JSON.stringify(old), 'old key left alone');
  assert.equal(stored().sites[0].machines.length, 2, 'migrated data saved');
});

test('migration: old sites array keeps ids and names, replaces the empty default, keeps the selected site', () => {
  const old = { sites: [{ id: 's1', name: 'North plant', machines: [{ id: 'a', name: 'A' }] }, { id: 's2', name: 'South plant', machines: [{ id: 'b', name: 'B' }] }], site: 's2' };
  const { S } = fresh(oldVib(old));
  const d = S.load();
  assert.deepEqual(d.sites.map(s => s.id), ['s1', 's2']);
  assert.deepEqual(d.sites.map(s => s.name), ['North plant', 'South plant']);
  assert.equal(d.current.site, 's2');
  assert.equal(d.vib.mode, 'sensor', 'default mode');
  assert.equal(d.vib.fsG, 115.6, 'default full scale');
});

test('migration: an old site with id "main" and no name still migrates its machines', () => {
  const { S } = fresh(oldVib({ sites: [{ id: 'main', name: '', machines: [{ id: 'x', name: 'X' }] }] }));
  const d = S.load();
  assert.equal(d.sites.length, 1);
  assert.deepEqual(d.sites[0].machines.map(m => m.id), ['x']);
});

test('migration: each spot\'s last level lands in the shared history, so Home and the report show it', () => {
  const t = Date.now() - 3 * DAY;
  const { S } = fresh(oldVib({ sites: [{ id: 's1', name: 'P', machines: [
    { id: 'a', name: 'Fan', spots: [{ id: 'main', name: 'Motor', last: { t, level: 4, mode: 'sensor', val: 0.142 } }, { id: 's2', name: 'Fan bearing', last: { t, level: 2, mode: 'mic' } }] },
    { id: 'b', name: 'Pump', spots: [{ id: 'main', name: 'Motor', last: { t: t - DAY, level: 'WATCH' } }] },
    { id: 'c', name: 'New', spots: [{ id: 'main', name: 'Motor', last: null }] }] }] }));
  S.load();
  assert.equal(S.condition(S.machine('a')).label, 'FIX SOON', 'worst spot wins');
  assert.equal(S.condition(S.machine('b')).label, 'WATCH IT', 'old word levels map');
  assert.equal(S.condition(S.machine('c')).label, 'NOT CHECKED');
  assert.equal(S.machine('a').log.filter(e => !e.data.summary)[0].data.value, 0.142);
  S.load();
  assert.equal(S.machine('a').log.length, 3, 'no extra entries on reload');
});

test('migration runs once: reloading does not duplicate machines', () => {
  const store = new FakeStorage(oldVib({ machines: [{ id: 'm1', name: 'P' }] }));
  fresh(store).S.load();
  const again = fresh(store).S.load();
  assert.equal(again.sites.length, 1);
  assert.equal(again.sites[0].machines.length, 1);
});

test('migration into an existing new-format store merges by id and keeps named sites', () => {
  const cur = { v: 1, sites: [{ id: 'plant', name: 'Plant', machines: [{ id: 'k', name: 'Keep', log: [] }] }], current: { site: 'plant' } };
  const { S } = fresh(Object.assign({ [KEY]: JSON.stringify(cur) }, oldVib({ machines: [{ id: 'm1', name: 'Old' }] })));
  const d = S.load();
  assert.deepEqual(d.sites.map(s => s.id).sort(), ['main', 'plant']);
  assert.equal(S.site('plant').machines[0].name, 'Keep');
  assert.equal(S.site('main').machines[0].id, 'm1');
});

test('migration does not touch a store that already migrated', () => {
  const cur = { v: 1, migratedVib: true, sites: [{ id: 'main', name: '', machines: [] }] };
  const { S } = fresh(Object.assign({ [KEY]: JSON.stringify(cur) }, oldVib({ machines: [{ id: 'm1' }] })));
  assert.equal(S.load().sites[0].machines.length, 0);
});

// ---------- sites ----------
test('addSite on the empty default replaces it and becomes current', () => {
  const { S, stored } = fresh();
  S.load();
  const s = S.addSite({ name: 'Harbor Mill', customer: 'Demo Co' });
  assert.deepEqual(S.sites().map(x => x.id), [s.id]);
  assert.equal(S.currentSite().id, s.id);
  assert.deepEqual(s.machines, []);
  assert.equal(stored().sites[0].name, 'Harbor Mill');
});

test('addSite keeps a default site that already holds machines', () => {
  const { S } = fresh();
  S.load();
  S.addMachine('main', { name: 'Loose motor' });
  const s = S.addSite({ name: 'Second' });
  assert.deepEqual(S.sites().map(x => x.id), ['main', s.id]);
});

test('addSite keeps a named default site, and fixes a non-array machines field', () => {
  const { S } = fresh();
  S.load();
  S.updateSite('main', { name: 'Named' });
  const s = S.addSite({ name: 'B', machines: 'oops' });
  assert.equal(S.sites().length, 2);
  assert.deepEqual(s.machines, []);
});

test('setCurrentSite ignores unknown ids; removeSite moves current and recreates the default when empty', () => {
  const { S } = fresh();
  S.load();
  const a = S.addSite({ name: 'A' }), b = S.addSite({ name: 'B' });
  assert.equal(S.setCurrentSite('nope').id, b.id);
  S.setCurrentSite(a.id); S.removeSite(a.id);
  assert.equal(S.currentSite().id, b.id);
  S.removeSite(b.id);
  assert.equal(S.sites().length, 1);
  assert.equal(S.currentSite().id, 'main');
});

// ---------- machines ----------
test('addMachine / find / updateMachine / removeMachine', () => {
  const { S } = fresh();
  S.load();
  const s = S.addSite({ name: 'A' });
  const m = S.addMachine(s.id, { name: 'Pump', hp: 75, log: 'bad' });
  assert.deepEqual(m.log, []);
  assert.equal(m.type, 'motor');
  assert.ok(m.created);
  assert.equal(S.find(m.id).site, s);
  assert.equal(S.machine(m.id), m);
  S.updateMachine(m.id, { hp: 100 });
  assert.equal(S.machine(m.id).hp, 100);
  assert.equal(S.allMachines().length, 1);
  assert.equal(S.removeMachine(m.id), true);
  assert.equal(S.removeMachine(m.id), false);
  assert.deepEqual(S.find('nope'), { machine: null, site: null });
  const m2 = S.addMachine('unknown-site', { name: 'Goes to current' });
  assert.equal(S.find(m2.id).site.id, S.currentSite().id);
});

test('moveMachine moves between sites; same site, unknown site and unknown machine are no-ops', () => {
  const { S, stored } = fresh();
  S.load();
  const a = S.addSite({ name: 'A' }), b = S.addSite({ name: 'B' });
  const m = S.addMachine(a.id, { name: 'M' });
  S.log(m.id, { tool: 'vib', level: 3, text: 'x' });
  assert.equal(S.moveMachine(m.id, b.id), m);
  assert.equal(S.site(a.id).machines.length, 0);
  assert.equal(S.site(b.id).machines[0].id, m.id);
  assert.equal(S.site(b.id).machines[0].log.length, 1, 'history moves with it');
  assert.equal(stored().sites.find(s => s.id === b.id).machines.length, 1, 'saved');
  S.moveMachine(m.id, b.id);
  assert.equal(S.site(b.id).machines.length, 1);
  S.moveMachine(m.id, 'nowhere');
  assert.equal(S.site(b.id).machines.length, 1);
  assert.equal(S.moveMachine('ghost', a.id), null);
});

// ---------- log and condition ----------
test('log: route statuses map to levels, NC has no level, explicit level wins, unknown machine returns null', () => {
  const { S } = fresh();
  S.load();
  const m = S.addMachine('main', { name: 'M' });
  assert.equal(S.log(m.id, { tool: 'route', status: 'OK' }).level, 1);
  assert.equal(S.log(m.id, { tool: 'route', status: 'WATCH' }).level, 3);
  assert.equal(S.log(m.id, { tool: 'route', status: 'ALERT' }).level, 5);
  assert.equal(S.log(m.id, { tool: 'route', status: 'NC' }).level, undefined);
  assert.equal(S.log(m.id, { tool: 'route', status: 'ALERT', level: 4 }).level, 4);
  assert.ok(S.log(m.id, { tool: 'vib', level: 2 }).t > 0);
  assert.equal(S.log('ghost', { tool: 'vib', level: 2 }), null);
});

test('log: {save:false} does not write, and history is capped at 300 entries (oldest dropped)', () => {
  const { S, ls } = fresh();
  S.load();
  const m = S.addMachine('main', { name: 'M' });
  const n = ls.writes.length;
  for (let i = 0; i < 305; i++) S.log(m.id, { tool: 'vib', level: 1, text: 'r' + i }, { save: false });
  assert.equal(ls.writes.length, n, 'no writes with save:false');
  assert.equal(m.log.length, 300);
  assert.equal(m.log[0].text, 'r5');
  S.save();
  assert.equal(ls.writes.length, n + 1);
});

test('condition: not checked when there is no leveled reading', () => {
  const { S } = fresh();
  S.load();
  const m = S.addMachine('main', { name: 'M' });
  assert.equal(S.condition(m).n, 0);
  assert.equal(S.condition(m).label, 'NOT CHECKED');
  S.log(m.id, { tool: 'route', status: 'NC' });
  S.log(m.id, { tool: 'cost', text: 'cost only, no level' });
  assert.equal(S.condition(m).n, 0, 'NC and unleveled entries do not count');
  assert.equal(S.condition(null).n, 0);
});

test('condition: worst of each tool\'s latest reading; a newer reading on the same tool replaces an older worse one', () => {
  const { S } = fresh();
  S.load();
  const m = S.addMachine('main', { name: 'M' });
  const now = Date.now();
  S.log(m.id, { t: now - 3 * DAY, tool: 'vib', level: 5, text: 'old bad vib' });
  S.log(m.id, { t: now - 1 * DAY, tool: 'vib', level: 1, text: 'fixed' });
  // (Round 4: a route reading older than the newest vibration check no longer counts, so this walk is after the check.)
  S.log(m.id, { t: now - DAY / 2, tool: 'route', status: 'WATCH', text: 'route watch' });
  const c = S.condition(m);
  assert.equal(c.n, 3);
  assert.equal(c.label, 'WATCH IT');
  assert.equal(c.tool, 'route');
  assert.equal(c.text, 'route watch');
  assert.equal(c.t, now - DAY / 2);
  // a later NC on the route does not clear the route WATCH
  S.log(m.id, { t: now, tool: 'route', status: 'NC' });
  assert.equal(S.condition(m).n, 3);
  // ties go to the newer reading
  S.log(m.id, { t: now - 1000, tool: 'map', level: 3, text: 'map note' });
  assert.equal(S.condition(m).tool, 'map');
});

test('condition: readings older than the cutoff are ignored (default 365 days, custom maxAgeDays)', () => {
  const { S } = fresh();
  S.load();
  const m = S.addMachine('main', { name: 'M' });
  const now = Date.now();
  S.log(m.id, { t: now - 400 * DAY, tool: 'vib', level: 5 });
  assert.equal(S.condition(m).n, 0, 'over a year old');
  S.log(m.id, { t: now - 30 * DAY, tool: 'route', level: 4 });
  assert.equal(S.condition(m).n, 4);
  assert.equal(S.condition(m, 7).n, 0, '7-day cutoff');
  assert.equal(S.condition(m, 500).n, 5, '500-day cutoff brings the old CALL ACE back');
});

test('lastChecked counts only real checks: not a note, a cost, a fixed mark, or a Not checked walk with no reading', () => {
  const { S } = fresh();
  S.load();
  const m = S.addMachine('main', { name: 'M' });
  assert.equal(S.lastChecked(m), null);
  S.log(m.id, { t: 1000, tool: 'vib', level: 1 });
  S.log(m.id, { t: 5000, tool: 'route', status: 'NC', text: 'Not checked: no safe access' });
  S.log(m.id, { t: 6000, tool: 'cost', data: { annual: 100 } });
  S.log(m.id, { t: 7000, tool: 'hub', text: 'Oil under pump', data: { photo: 'p' } });
  S.log(m.id, { t: 8000, tool: 'hub', fixed: true, text: 'Marked fixed' });
  assert.equal(S.lastChecked(m), 1000);
  S.log(m.id, { t: 9000, tool: 'route', status: 'NC', data: { runId: 'r', points: [{ spotId: 'main', level5: 5 }] } });
  assert.equal(S.lastChecked(m), 9000, 'a Not checked walk that still read the sensor counts');
  S.log(m.id, { t: 10000, tool: 'vib', data: { spot: 'main', mode: 'sensor', ungraded: 'mic' } });
  assert.equal(S.lastChecked(m), 10000, 'an ungraded reading is still a check');
  S.log(m.id, { t: 11000, tool: 'work', data: { event: 'done', kind: 'pm', pm: 'g' } });
  S.log(m.id, { t: 12000, tool: 'route', status: 'OK', level: 1 });
  assert.equal(S.lastChecked(m), 12000);
});

test('attention: worst first, ties newest first, not-checked last; filters by site', () => {
  const { S } = fresh();
  S.load();
  const a = S.addSite({ name: 'A' }), b = S.addSite({ name: 'B' });
  const now = Date.now();
  const mk = (site, name, lvl, t) => { const m = S.addMachine(site.id, { name }); if (lvl) S.log(m.id, { t, tool: 'vib', level: lvl }); return m; };
  mk(a, 'never', 0);
  mk(a, 'watch-old', 3, now - 5 * DAY);
  mk(a, 'call', 5, now - 9 * DAY);
  mk(a, 'watch-new', 3, now - 1 * DAY);
  mk(b, 'good-b', 1, now);
  mk(b, 'fix-b', 4, now);
  assert.deepEqual(S.attention().map(x => x.machine.name), ['call', 'fix-b', 'watch-new', 'watch-old', 'good-b', 'never']);
  const onlyA = S.attention(a.id);
  assert.deepEqual(onlyA.map(x => x.machine.name), ['call', 'watch-new', 'watch-old', 'never']);
  assert.ok(onlyA.every(x => x.site.id === a.id && x.cond && 'n' in x.cond));
  assert.deepEqual(S.attention('nope'), []);
});

// ---------- settings / export / import ----------
test('settings and setSettings merge', () => {
  const { S, stored } = fresh();
  S.load();
  S.setSettings({ who: 'Sam', phone: '555' });
  assert.equal(S.settings().who, 'Sam');
  assert.equal(S.settings().mail, 'j.naisbitt@aceelectricmotor.com');
  assert.equal(stored().settings.phone, '555');
});

test('exportJSON wraps the data with a schema tag', () => {
  const { S } = fresh();
  S.load();
  const e = S.exportJSON();
  assert.equal(e.schema, 'ace-reliability/1');
  assert.ok(!isNaN(Date.parse(e.exported)));
  assert.ok(Array.isArray(e.data.sites));
});

function sample() {
  const { S } = fresh();
  S.load();
  const s = S.addSite({ id: 'plant', name: 'Plant' });
  const m = S.addMachine(s.id, { id: 'm1', name: 'Pump' });
  S.log(m.id, { t: 1000, tool: 'vib', level: 2, text: 'a' });
  S.log(m.id, { t: 2000, tool: 'route', status: 'OK', text: 'b' });
  return { S, backup: JSON.parse(JSON.stringify(S.exportJSON())) };
}

test('importJSON merge: no duplicate logs, new logs added in time order, new machines and sites added', () => {
  const { S, backup } = sample();
  // same backup twice: nothing duplicated
  S.importJSON(backup, 'merge');
  assert.equal(S.machine('m1').log.length, 2);
  // a backup from another phone with one shared log, one new log, a new machine and a new site
  const inc = JSON.parse(JSON.stringify(backup));
  const pm = inc.data.sites.find(s => s.id === 'plant');
  pm.machines[0].log.push({ t: 1500, tool: 'map', level: 3, text: 'new from other phone' });
  pm.machines.push({ id: 'm2', name: 'Fan', log: [] });
  inc.data.sites.push({ id: 'other', name: 'Other site', machines: [{ id: 'm3', name: 'Comp', log: [] }] });
  S.importJSON(inc, 'merge');
  assert.deepEqual(S.machine('m1').log.map(e => e.t), [1000, 1500, 2000]);
  assert.ok(S.machine('m2'));
  assert.equal(S.find('m3').site.id, 'other');
  S.importJSON(inc, 'merge');
  assert.equal(S.machine('m1').log.length, 3, 'merging again adds nothing');
});

test('importJSON merge keeps local-only machines and logs, and accepts a raw (unwrapped) tree', () => {
  const { S, backup } = sample();
  S.addMachine('plant', { id: 'local', name: 'Only here' });
  S.log('m1', { t: 3000, tool: 'vib', level: 4, text: 'local reading' });
  S.importJSON(backup.data, 'merge');
  assert.ok(S.machine('local'));
  assert.equal(S.machine('m1').log.length, 3);
});

test('importJSON merge into a fresh phone fills the empty default instead of keeping it', () => {
  const { backup } = sample();
  const { S } = fresh();
  S.load();
  S.importJSON(backup, 'merge');
  assert.deepEqual(S.sites().map(s => s.id), ['plant']);
});

test('importJSON replace swaps the whole tree and normalizes it', () => {
  const { S } = sample();
  S.importJSON({ sites: [{ id: 'z', name: 'Z', machines: [{ id: 'q', name: 'Q' }] }] }, 'replace');
  assert.deepEqual(S.sites().map(s => s.id), ['z']);
  assert.equal(S.currentSite().id, 'z');
  assert.deepEqual(S.machine('q').log, []);
  assert.equal(S.machine('m1'), null);
  assert.equal(S.settings().mail, 'j.naisbitt@aceelectricmotor.com', 'settings defaults filled');
});

test('importJSON rejects files that are not backups', () => {
  const { S } = sample();
  assert.throws(() => S.importJSON({ hello: 1 }, 'merge'), /not an Ace Reliability backup/);
  assert.throws(() => S.importJSON(null, 'merge'), /not an Ace Reliability backup/);
  assert.throws(() => S.importJSON({ schema: 'ace-reliability/1', data: {} }, 'replace'), /not an Ace Reliability backup/);
  assert.ok(S.machine('m1'), 'data untouched after a rejected import');
});

// ---------- events across tabs ----------
test('on(): listeners hear local saves', () => {
  const { S } = fresh();
  S.load();
  const heard = [];
  S.on((d, src) => heard.push(src));
  S.addSite({ name: 'A' });
  assert.deepEqual(heard, ['local']);
});

test('storage event from another tab reloads the data and tells listeners (remote)', () => {
  const { G, S, ls } = fresh();
  S.load();
  const heard = [];
  S.on((d, src) => heard.push(src));
  const other = JSON.parse(ls.getItem(KEY));
  other.sites[0].name = 'Renamed in other tab';
  ls.m.set(KEY, JSON.stringify(other));
  const ev = new Event('storage'); ev.key = KEY; G.dispatchEvent(ev);
  assert.equal(S.currentSite().name, 'Renamed in other tab');
  assert.ok(heard.includes('remote'));
  const before = heard.length;
  const ev2 = new Event('storage'); ev2.key = 'something-else'; G.dispatchEvent(ev2);
  assert.equal(heard.length, before, 'other keys ignored');
});

test('storage event does not write back to storage (else two open tabs ping-pong forever)', () => {
  // After a vibration-check migration, migratedVib stays true. If load() saves whenever migratedVib is true,
  // each tab answers the other tab's storage event with a save, which fires a storage event in the first tab, and so on.
  const { G, S, ls } = fresh(oldVib({ machines: [{ id: 'm1', name: 'P' }] }));
  S.load();
  const n = ls.writes.length;
  const ev = new Event('storage'); ev.key = KEY; G.dispatchEvent(ev);
  assert.equal(ls.writes.length, n, `storage event caused ${ls.writes.length - n} write(s) to ${KEY}`);
});

test('a plain reload of an already migrated store does not rewrite storage', () => {
  const store = new FakeStorage(oldVib({ machines: [{ id: 'm1', name: 'P' }] }));
  fresh(store).S.load();
  const n = store.writes.length;
  fresh(store).S.load();
  assert.equal(store.writes.length, n, 'opening a page should not rewrite the store every time');
});

// ---------- blobs ----------
test('blobs put/get/del round trip through IndexedDB', async () => {
  const { S } = fresh(null, { indexedDB: createFakeIndexedDB() });
  S.load();
  await S.blobs.put('map:plant', { bytes: 3 });
  assert.deepEqual(await S.blobs.get('map:plant'), { bytes: 3 });
  await S.blobs.del('map:plant');
  assert.equal(await S.blobs.get('map:plant'), undefined);
});

test('blobs reject cleanly when there is no IndexedDB', async () => {
  const { S } = fresh();
  await assert.rejects(S.blobs.get('x'), /No IndexedDB/);
});

// ---------- helpers ----------
test('esc, ago, uid', () => {
  const { S } = fresh();
  assert.equal(S.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(S.esc(null), '');
  assert.equal(S.ago(null), 'never');
  assert.equal(S.ago(Date.now() - 10e3), 'just now');
  assert.equal(S.ago(Date.now() - 10 * 60e3), '10 min ago');
  assert.equal(S.ago(Date.now() - 5 * 3600e3), '5 h ago');
  assert.equal(S.ago(Date.now() - 3 * DAY), '3 days ago');
  const ids = new Set(Array.from({ length: 500 }, () => S.uid()));
  assert.equal(ids.size, 500);
});

test('TOOL_NAMES covers every tool key in the contract', () => {
  const { S } = fresh();
  assert.deepEqual(Object.keys(S.TOOL_NAMES).sort(), ['cost', 'hub', 'map', 'route', 'vib', 'work']);
});

// ---------- showing the sample plant, and the route at a site ----------
const twoSites = () => ({ [KEY]: JSON.stringify({ v: 1, current: { site: 'r1' }, settings: { mail: 'a@example.test', who: '', company: '', phone: '' },
  sites: [{ id: 'r1', name: 'SAMPLE Glass plant', machines: [{ id: 'a', name: 'SAMPLE North collector', log: [{ t: 1, tool: 'vib', level: 2, text: 'x', data: { spot: 'main', value: 0.05 } }], spots: [{ id: 'main', name: 'Motor' }] }, { id: 'b', name: 'SAMPLE South collector', log: [], spots: [] }] },
    { id: 'r2', name: 'SAMPLE Second plant', machines: [{ id: 'c', name: 'SAMPLE Pump', log: [] }] },
    { id: 'demo-valley-foods', name: 'Valley Foods', demo: true, machines: [{ id: 'demo-m01', name: 'Evaporator fan 4', demo: true, log: [] }] }] }) });

test('old saves (no current.showing) load as before: not showing, every site listed', () => {
  const { S } = fresh(twoSites());
  assert.equal(S.showing(), false);
  assert.equal(S.shownSites().length, 3);
  assert.equal(S.currentSite().id, 'r1');
});

test('showing the sample plant hides the real sites, back goes to the site the tech was on, and no site record changes', () => {
  const { S, stored } = fresh(twoSites());
  S.setCurrentSite('r2');
  const real = JSON.stringify(S.sites().filter(s => !s.demo));
  S.setCurrentSite('demo-valley-foods');
  assert.equal(S.startShowing('r2'), true);
  assert.equal(S.showing(), true);
  assert.deepEqual(S.shownSites().map(s => s.id), ['demo-valley-foods']);
  assert.equal(stored().current.showing, true, 'kept across a reload');
  const { S: S2 } = fresh({ [KEY]: JSON.stringify(stored()) });
  assert.equal(S2.showing(), true); assert.equal(S2.backSite().id, 'r2');
  const back = S.endShowing();
  assert.equal(back.id, 'r2'); assert.equal(S.showing(), false); assert.equal(S.shownSites().length, 3);
  assert.equal(stored().current.showing, undefined); assert.equal(stored().current.back, undefined);
  assert.equal(JSON.stringify(S.sites().filter(s => !s.demo)), real, 'real sites untouched');
});

test('startShowing only works on the sample plant; going to a real site any other way ends the showing', () => {
  const { S } = fresh(twoSites());
  assert.equal(S.startShowing('r1'), false, 'current site is real: nothing to show');
  S.setCurrentSite('demo-valley-foods'); S.startShowing('r1');
  S.setCurrentSite('r2');
  assert.equal(S.showing(), false); assert.equal(S.get().current.showing, undefined);
  S.setCurrentSite('demo-valley-foods'); assert.equal(S.showing(), false, 'a later visit to the sample is not a showing unless asked');
});

test('removing the sample plant while it is shown goes back to the tech\'s site and leaves real sites alone', () => {
  const { S } = fresh(twoSites());
  const real = JSON.stringify(S.sites().filter(s => !s.demo));
  S.setCurrentSite('r2'); S.setCurrentSite('demo-valley-foods'); S.startShowing('r2');
  S.removeSite('demo-valley-foods');
  assert.equal(S.currentSite().id, 'r2'); assert.equal(S.showing(), false);
  assert.equal(JSON.stringify(S.sites().filter(s => !s.demo)), real);
});

test('endShowing with the back site gone lands on the first real site', () => {
  const { S } = fresh(twoSites());
  S.setCurrentSite('demo-valley-foods'); S.startShowing('r2'); S.get().current.back = 'nope';
  assert.equal(S.endShowing().id, 'r1');
});

test('routeState: two or more machines on the route with spots; the open run counts machines with a status', () => {
  const { S } = fresh(twoSites());
  const r1 = S.site('r1'), r2 = S.site('r2');
  assert.deepEqual(S.routeState(r1), { run: null, walk: 2, done: 0 });
  assert.equal(S.routeState(r2), null, 'one machine: not a route');
  r1.machines[1].route = { skip: true };
  assert.equal(S.routeState(r1), null, 'one machine left on the route');
  delete r1.machines[1].route;
  r1.routes = [{ id: 'x', finished: null, items: [{ machineId: 'a', status: 'OK' }, { machineId: 'b', status: '' }] }];
  const st = S.routeState(r1); assert.equal(st.run.id, 'x'); assert.equal(st.done, 1); assert.equal(st.walk, 2);
  r1.machines.forEach(m => { m.spots = []; }); r1.routes = [];
  assert.equal(S.routeState(r1), null, 'no machine with spots');
});

run({ title: 'store.test.js: app/shared/store.js' });
