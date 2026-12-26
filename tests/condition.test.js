/* Machine condition (AceStore.condition) per spot, and which of the vibration check and the PM route stands (round 4: C1, C5).
 *   NODE_PATH=/tmp/cv/node_modules node tests/condition.test.js
 * Made-up machines and readings (SAMPLE); no customer data.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const factory = require(path.join(__dirname, '..', 'app', 'shared', 'store.js'));

const DAY = 864e5;
class FakeStorage { constructor() { this.m = new Map(); } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } clear() { this.m.clear(); } }
function fresh() { const G = new EventTarget(); G.localStorage = new FakeStorage(); G.console = { warn() {}, log() {}, error() {} }; const S = factory(G); S.load(); return S; }
const spots = [{ id: 'main', name: 'Motor' }, { id: 's1', name: 'Fan bearing' }];
const vib = (t, spot, level, more) => ({ t, tool: 'vib', level, text: 'SAMPLE', data: Object.assign({ spot, spotName: spot, mode: 'sensor', value: 0.1, unit: 'in/s' }, more || {}) });

test('C1: re-checking one spot GOOD does not clear a CALL ACE on another spot', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'Sample fan', spots });
  S.log(m.id, vib(now - 3 * DAY, 'main', 5)); S.log(m.id, vib(now - 3 * DAY + 1, 's1', 1));
  assert.equal(S.condition(m).label, 'CALL ACE');
  S.log(m.id, vib(now - DAY, 's1', 1));
  assert.equal(S.condition(m).label, 'CALL ACE', 'the other spot still says CALL ACE');
  S.log(m.id, vib(now, 'main', 2));
  assert.equal(S.condition(m).label, 'OKAY', 'the bad spot checked again');
});
test('C1: a whole-machine summary does not count on its own; one that lists its spots (bySpot) counts per spot', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'Sample fan', spots });
  S.log(m.id, vib(now - 2 * DAY, 'main', 4)); S.log(m.id, vib(now - 2 * DAY + 1, 's1', 1));
  S.log(m.id, { t: now - 2 * DAY + 2, tool: 'vib', level: 4, text: 'SAMPLE', data: { summary: true, spots: 2 } });
  S.log(m.id, vib(now, 'main', 1));
  assert.equal(S.condition(m).label, 'GOOD', 'the old summary does not hold the old FIX SOON');
  const n = S.addMachine('main', { name: 'Sample pump', spots });
  S.log(n.id, { t: now - DAY, tool: 'vib', level: 4, text: 'SAMPLE', data: { summary: true, spots: 2, bySpot: [{ id: 'main', level: 4 }, { id: 's1', level: 1 }] } });
  assert.equal(S.condition(n).label, 'FIX SOON');
  S.log(n.id, vib(now, 's1', 1));
  assert.equal(S.condition(n).label, 'FIX SOON', 'the other spot in the summary still counts');
  S.log(n.id, vib(now + 1, 'main', 1));
  assert.equal(S.condition(n).label, 'GOOD');
});
test('C1: old entries with no spot are the first spot; ungraded readings (no level) never set the condition', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'Sample motor', spots });
  S.log(m.id, { t: now - DAY, tool: 'vib', level: 5, text: 'SAMPLE old' });
  S.log(m.id, vib(now - 10, 'main', 1));
  assert.equal(S.condition(m).label, 'GOOD');
  S.log(m.id, vib(now, 'main', undefined, { ungraded: 'mismatch' }));
  assert.equal(S.condition(m).label, 'GOOD', 'an ungraded reading leaves the condition alone');
});
test('C5: a newer vibration check stands over an older PM route reading; a newer route sensor reading over older checks', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'Sample blower', spots });
  S.log(m.id, { t: now - 180 * DAY, tool: 'route', status: 'ALERT', level: 5, text: 'SAMPLE June route' });
  assert.equal(S.condition(m).label, 'CALL ACE');
  S.log(m.id, vib(now - 7 * DAY, 'main', 1));
  assert.equal(S.condition(m).label, 'GOOD', "last week's check stands over June's route");
  S.log(m.id, vib(now - 5 * DAY, 's1', 4));
  S.log(m.id, { t: now - 2 * DAY, tool: 'route', status: 'OK', level: 1, text: 'SAMPLE looked only', data: { runId: 'r1' } });
  assert.equal(S.condition(m).label, 'FIX SOON', 'a walk with no sensor reading does not clear a vibration finding');
  S.log(m.id, { t: now - DAY, tool: 'route', status: 'WATCH', level: 3, text: 'SAMPLE route', data: { runId: 'r2', vib: true } });
  assert.equal(S.condition(m).label, 'WATCH IT', 'a newer route reading with the sensor stands over older checks');
  S.log(m.id, { t: now, tool: 'work', level: 4, text: 'SAMPLE PM found heat', data: { event: 'done', kind: 'pm', pm: 'p1' } });
  assert.equal(S.condition(m).label, 'FIX SOON', 'other tools keep their own lines');
});
test('trimLog keeps the latest reading of every spot', () => {
  const S = fresh(), now = Date.now() - 400 * 1000, m = S.addMachine('main', { name: 'Sample fan', spots });
  S.log(m.id, vib(now, 's1', 5));
  for (let i = 1; i <= 320; i++) S.log(m.id, vib(now + i * 1000, 'main', 1), { save: false });
  assert.ok(m.log.length <= 300);
  assert.ok(m.log.some(e => e.data && e.data.spot === 's1' && e.level === 5), 'the CALL ACE at the other spot stays');
  assert.equal(S.condition(m).label, 'CALL ACE');
});

// ---- round 5 (S1, S2): the route's tapped status and its per-spot sensor readings ----
const twoSpots = [{ id: 'main', name: 'Motor DE' }, { id: 's1', name: 'Motor NDE' }];
const route = (t, status, level, text, data) => ({ t, tool: 'route', status, level, text, data: Object.assign({ runId: 'r1' }, data || {}) });
// A run kept on the site, as the route page keeps it, so the store can see whether the status was tapped or set by the readings.
function addRun(S, m, it, checks) {
  const s = S.currentSite(); s.routes = s.routes || [];
  s.routes.push({ id: 'r1', name: 'SAMPLE route', started: Date.now() - 3 * DAY, checks: checks || [{ label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.3', alert: '0.5' }, { label: 'Temp', unit: 'F', type: 'number', warn: '160', alert: '180' }],
    items: [Object.assign({ machineId: m.id, readings: {} }, it)] });
}
const pt = (spotId, overall, level5, t) => ({ spotId, spot: spotId, vib: { overall, level5, t }, meter: null });

test('S1 (reviewer A): a newer GOOD check at one spot keeps the route CALL ACE the tech tapped (guard missing)', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'SAMPLE A', spots: twoSpots });
  S.log(m.id, route(now - 2 * DAY, 'ALERT', 5, 'Coupling guard missing; vibration 0.020 GOOD', { vib: true }));
  assert.equal(S.condition(m).label, 'CALL ACE');
  S.log(m.id, vib(now - DAY, 's1', 1));
  assert.equal(S.condition(m).label, 'CALL ACE', 'the tapped status is not a vibration reading');
  S.log(m.id, vib(now - DAY + 5, 'main', 1));
  assert.equal(S.condition(m).label, 'CALL ACE', 'checking every spot GOOD still does not clear the guard finding');
});
test('S1 (reviewer B): route CALL ACE at the DE, then a GOOD check at the NDE: the DE still says CALL ACE', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'SAMPLE B', spots: twoSpots });
  S.log(m.id, route(now - 2 * DAY, 'ALERT', 5, 'Motor DE 0.300 CALL ACE', { vib: true, points: [{ spotId: 'main', overall: 0.3, level5: 5 }, { spotId: 's1', overall: 0.02, level5: 1 }] }));
  S.log(m.id, vib(now - DAY, 's1', 1));
  assert.equal(S.condition(m).label, 'CALL ACE');
});
test('S2 (reviewer C): a deleted spot no longer holds the condition', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'SAMPLE C', spots: [{ id: 'main', name: 'DE' }, { id: 's1', name: 'NDE' }, { id: 'x9', name: 'Temp spot' }] });
  S.log(m.id, vib(now - 3 * DAY, 'x9', 5));
  assert.equal(S.condition(m).label, 'CALL ACE');
  m.spots = m.spots.filter(s => s.id !== 'x9');
  S.log(m.id, vib(now - DAY, 'main', 1)); S.log(m.id, vib(now - DAY + 1, 's1', 1));
  assert.equal(S.condition(m).label, 'GOOD');
  // a route point at a deleted spot doesn't count either; readings with no spot always count as the first spot
  S.log(m.id, route(now - 10, 'OK', 1, 'SAMPLE', { vib: true, points: [{ spotId: 'x9', overall: 0.4, level5: 5 }] }));
  assert.equal(S.condition(m).label, 'GOOD');
  S.log(m.id, { t: now, tool: 'vib', level: 4, text: 'SAMPLE old, no spot' });
  assert.equal(S.condition(m).label, 'FIX SOON');
});
test('S1: a status set by the route readings follows a newer check at the same spot; a tapped one holds', () => {
  const now = Date.now();
  // set by the readings (autoSet): the DE sensor reading was the only reason
  let S = fresh(), m = S.addMachine('main', { name: 'SAMPLE auto', spots: twoSpots });
  addRun(S, m, { status: 'ALERT', autoSet: true, readings: { Vibration: '0.300' }, points: [pt('main', 0.3, 5, now - 2 * DAY), pt('s1', 0.02, 1, now - 2 * DAY)] });
  S.log(m.id, route(now - 2 * DAY, 'ALERT', 5, 'SAMPLE', { vib: true, points: [{ spotId: 'main', overall: 0.3, level5: 5 }, { spotId: 's1', overall: 0.02, level5: 1 }] }));
  assert.equal(S.condition(m).label, 'CALL ACE');
  S.log(m.id, vib(now - DAY, 's1', 1));
  assert.equal(S.condition(m).label, 'CALL ACE', 'the DE reading still stands');
  S.log(m.id, vib(now - DAY + 5, 'main', 2));
  assert.equal(S.condition(m).label, 'OKAY', 'the DE checked again: its newer reading stands over the route reading');
  // set by the readings, but a temperature reading also said CALL ACE: that part stays
  S = fresh(); m = S.addMachine('main', { name: 'SAMPLE hot', spots: twoSpots });
  addRun(S, m, { status: 'ALERT', autoSet: true, readings: { Vibration: '0.300', Temp: '190' }, points: [pt('main', 0.3, 5, now - 2 * DAY)] });
  S.log(m.id, route(now - 2 * DAY, 'ALERT', 5, 'SAMPLE', { vib: true, points: [{ spotId: 'main', overall: 0.3, level5: 5 }] }));
  S.log(m.id, vib(now - DAY, 'main', 1));
  assert.equal(S.condition(m).label, 'CALL ACE', 'the temperature finding is not a vibration reading');
  // tapped by the tech
  S = fresh(); m = S.addMachine('main', { name: 'SAMPLE tapped', spots: twoSpots });
  addRun(S, m, { status: 'ALERT', picked: true, readings: { Vibration: '0.300' }, points: [pt('main', 0.3, 5, now - 2 * DAY)] });
  S.log(m.id, route(now - 2 * DAY, 'ALERT', 5, 'SAMPLE', { vib: true, points: [{ spotId: 'main', overall: 0.3, level5: 5 }] }));
  S.log(m.id, vib(now - DAY, 'main', 1));
  assert.equal(S.condition(m).label, 'CALL ACE', "the tech's call holds");
});
test('S1: a walk with no sensor keeps its status over newer checks; old unmarked entries with no run work as before', () => {
  const now = Date.now();
  let S = fresh(), m = S.addMachine('main', { name: 'SAMPLE leak', spots: twoSpots });
  addRun(S, m, { status: 'WATCH', picked: true, notes: 'SAMPLE oil leak' });
  S.log(m.id, route(now - 2 * DAY, 'WATCH', 3, 'SAMPLE oil leak'));
  S.log(m.id, vib(now - DAY, 'main', 1));
  assert.equal(S.condition(m).label, 'WATCH IT', 'the oil leak is not cleared by a vibration check');
  S = fresh(); m = S.addMachine('main', { name: 'SAMPLE old', spots: twoSpots });
  S.log(m.id, { t: now - 2 * DAY, tool: 'route', status: 'ALERT', level: 5, text: 'SAMPLE saved before the mark' });
  S.log(m.id, vib(now - DAY, 'main', 1));
  assert.equal(S.condition(m).label, 'GOOD', 'as before');
});
test('S1: a newer route reading at a spot stands over the older check at that spot only; the next walk replaces the status', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'SAMPLE walk', spots: twoSpots });
  S.log(m.id, vib(now - 5 * DAY, 'main', 4)); S.log(m.id, vib(now - 5 * DAY + 1, 's1', 4));
  S.log(m.id, route(now - 2 * DAY, 'OK', 1, 'SAMPLE', { vib: true, points: [{ spotId: 'main', overall: 0.02, level5: 1 }] }));
  assert.equal(S.condition(m).label, 'FIX SOON', 'the NDE was not recorded on the walk: its check still counts');
  S.log(m.id, Object.assign(route(now - DAY, 'OK', 1, 'SAMPLE', { vib: true, points: [{ spotId: 's1', overall: 0.02, level5: 1 }] }), { data: { runId: 'r2', vib: true, points: [{ spotId: 's1', overall: 0.02, level5: 1 }] } }));
  assert.equal(S.condition(m).label, 'GOOD');
  S.log(m.id, { t: now - 10, tool: 'route', status: 'ALERT', level: 5, text: 'SAMPLE guard', data: { runId: 'r3' } });
  assert.equal(S.condition(m).label, 'CALL ACE');
  S.log(m.id, { t: now, tool: 'route', status: 'OK', level: 1, text: 'SAMPLE guard back on', data: { runId: 'r4' } });
  assert.equal(S.condition(m).label, 'GOOD', 'the next walk replaces the status');
});
test('S1: Mark as fixed and the age limit apply to route spot readings too', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'SAMPLE fixed', spots: twoSpots });
  S.log(m.id, route(now - 2 * DAY, 'ALERT', 5, 'SAMPLE', { vib: true, points: [{ spotId: 'main', overall: 0.3, level5: 5 }] }));
  S.log(m.id, { t: now - DAY, tool: 'work', text: 'SAMPLE fixed', fixed: true });
  assert.equal(S.condition(m).label, 'NOT CHECKED');
  const n = S.addMachine('main', { name: 'SAMPLE old walk', spots: twoSpots });
  S.log(n.id, route(now - 400 * DAY, 'ALERT', 5, 'SAMPLE', { vib: true, points: [{ spotId: 'main', overall: 0.3, level5: 5 }] }));
  assert.equal(S.condition(n).label, 'NOT CHECKED');
});

test('trimLog keeps an older walk that holds the latest reading at a spot', () => {
  const S = fresh(), now = Date.now() - 400 * 1000, m = S.addMachine('main', { name: 'SAMPLE long', spots: twoSpots });
  S.log(m.id, route(now, 'OK', 2, 'SAMPLE NDE OKAY from the sensor', { vib: true, points: [{ spotId: 's1', overall: 0.05, level5: 2 }] }));
  for (let i = 1; i <= 320; i++) S.log(m.id, vib(now + i * 1000, 'main', 1), { save: false });
  S.log(m.id, { t: now + 330 * 1000, tool: 'route', status: 'OK', level: 1, text: 'SAMPLE', data: { runId: 'r2', vib: true, points: [{ spotId: 'main', overall: 0.02, level5: 1 }] } });
  assert.ok(m.log.some(e => e.tool === 'route' && e.data.runId === 'r1'), 'the walk with the latest NDE reading stays');
  assert.equal(S.condition(m).label, 'OKAY');
});

test('S1 / F4: a status the tech tapped is the walk level; its spot readings never say worse than it', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'SAMPLE tapped GOOD', spots: twoSpots });
  S.log(m.id, route(now - 2 * DAY, 'OK', 1, 'SAMPLE tapped GOOD; Motor DE 0.050 OKAY', { vib: true, points: [{ spotId: 'main', overall: 0.05, level5: 2 }] }));
  assert.equal(S.condition(m).label, 'GOOD', "the tech's GOOD is the level, the OKAY stays in the text");
  S.log(m.id, vib(now - DAY, 'main', 3));
  assert.equal(S.condition(m).label, 'WATCH IT', 'a newer check at that spot stands');
});

run();
