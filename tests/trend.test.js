/* The one trend rule (Build 3.4, app/shared/trend.js), shared by the vibration check, the PM route and the report.
 *   1 Vibration: the usual is the median of up to the last 5 earlier graded sensor readings at the spot (at least 2, else "Not enough
 *     history yet"); up only when the rise is at least 25% of the machine's B/C limit AND 30% over usual (ISO 20816-3's change
 *     criterion plus the spot's own baseline); lower the same way down; phone mic and ungraded readings skipped; same direction only.
 *   2 Temperature per machine and place (Motor DE, Bearing...): 20 °F or more over usual; the thermal line uses it with 2 or more
 *     earlier readings there, and keeps "Hotter than last time" with one.
 *   3 Amps: the highest phase 15% or more over usual (2 or more earlier walks).
 *   4 Notes only: nothing here changes a grade; saved readings are never rewritten.
 *   5 The same words on the PM route's result card and the report (the vibration check's own words are in vibration.test.js S16).
 * Run: NODE_PATH=path/to/node_modules node tests/trend.test.js
 * Every machine and reading here is made up (SAMPLE).
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const ROOT = path.resolve(__dirname, '..');
const TR = require(path.join(ROOT, 'app/shared/trend.js'));
const TK = require(path.join(ROOT, 'app/shared/route-take.js'));
const AV = require(path.join(ROOT, 'app/route/vib.js'));
const factory = require(path.join(ROOT, 'app/shared/store.js'));

const DAY = 864e5, NOW = Date.now();
class FakeStorage { constructor() { this.m = new Map(); } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } clear() { this.m.clear(); } }
function fresh() { const G = new EventTarget(); G.localStorage = new FakeStorage(); G.console = { warn() {}, log() {}, error() {} }; const S = factory(G); S.load(); return S; }
const pts = vals => vals.map((val, i) => ({ t: NOW - (vals.length - i) * DAY, mode: 'sensor', val }));
const BC_SMALL = AV.limitsFor({}).cuts[1];   // 0.07 in/s: up to 20 HP (or no HP)

test('1: median, and the usual is the median of the last 5 earlier readings', () => {
  assert.equal(TR.median([3, 1, 2]), 2); assert.equal(TR.median([4, 1, 3, 2]), 2.5); assert.equal(TR.median([]), null);
  assert.equal(TR.median(['x', null, 5, '7']), 6, 'numbers only (strings of numbers count)');
  // Three old high readings then five at 0.02: only the last five count, so the usual is 0.020.
  const u = TR.vib({ val: 0.06, t: NOW }, pts([0.5, 0.5, 0.5, 0.02, 0.02, 0.019, 0.021, 0.02]), BC_SMALL);
  assert.equal(u.base, 0.02); assert.equal(u.n, 5); assert.equal(u.state, 'up');
  assert.equal(u.words, "Up 200% from this spot's usual (about 0.020 in/s)");
  // One odd reading among the last five does not move the usual.
  assert.equal(TR.vib({ val: 0.03, t: NOW }, pts([0.03, 0.03, 0.15, 0.03, 0.03]), BC_SMALL).state, 'same');
});

test('1: not enough history yet with fewer than 2 earlier readings', () => {
  for (const e of [[], pts([0.02])]) {
    const u = TR.vib({ val: 0.2, t: NOW }, e, BC_SMALL);
    assert.equal(u.state, 'few'); assert.equal(u.words, 'Not enough history yet'); assert.equal(u.flag, false);
  }
  assert.equal(TR.vib({ val: 0.2, t: NOW }, pts([0.02, 0.02]), BC_SMALL).state, 'up', 'two is enough');
});

test('1: up needs both: 25% of the B/C limit AND 30% over usual (inclusive)', () => {
  // big machine, small percentage: 0.30 usual, 0.37 now, B/C 0.28 -> 0.07 rise is 25% of B/C but only 23% over usual
  assert.equal(TR.vib({ val: 0.37, t: NOW }, pts([0.3, 0.3]), 0.28).state, 'same', 'percent too small');
  // tiny machine, big percentage: 0.010 usual, 0.020 now -> +100%, but 0.010 is under 25% of 0.07 (0.0175)
  assert.equal(TR.vib({ val: 0.02, t: NOW }, pts([0.01, 0.01]), BC_SMALL).state, 'same', 'rise too small next to the limit');
  // exactly on both lines: usual 0.050, B/C 0.06 -> 25% is 0.015 = 30% of 0.050; 0.065 now is up
  const e = TR.vib({ val: 0.065, t: NOW }, pts([0.05, 0.05]), 0.06);
  assert.equal(e.state, 'up', 'on the lines counts'); assert.equal(e.pct, 30); assert.equal(e.flag, true);
  assert.equal(TR.vib({ val: 0.0649, t: NOW }, pts([0.05, 0.05]), 0.06).state, 'same', 'just under');
  // lower than usual, the same two tests the other way
  assert.equal(TR.vib({ val: 0.05, t: NOW }, pts([0.1, 0.1, 0.1]), BC_SMALL).words, 'Lower than usual');
  assert.equal(TR.vib({ val: 0.09, t: NOW }, pts([0.1, 0.1, 0.1]), BC_SMALL).words, 'About the same as usual');
  // the limit comes from the machine's HP: the same numbers on a 200 HP machine (B/C higher) are about the same
  const mid = AV.limitsFor({ hp: 200 }).cuts[1]; assert.ok(mid > BC_SMALL);
  assert.equal(TR.vib({ val: 0.045, t: NOW }, pts([0.02, 0.02]), BC_SMALL).state, 'up');
  assert.equal(TR.vib({ val: 0.045, t: NOW }, pts([0.02, 0.02]), mid).state, 'same', 'a 0.025 rise is under 25% of the ' + mid + ' in/s B/C limit');
});

test('1: phone mic, ungraded and other-direction readings are skipped; a mic reading gets no trend', () => {
  const e = [{ t: NOW - 5 * DAY, mode: 'mic', val: 0.5 }, { t: NOW - 4 * DAY, mode: 'sensor', val: null, ungraded: 'mismatch' }, { t: NOW - 3 * DAY, mode: 'sensor', val: 0.9, ungraded: 'clip' },
    { t: NOW - 2 * DAY, mode: 'sensor', val: 0.02, dir: 'H' }, { t: NOW - DAY, mode: 'sensor', val: 0.02 }];
  const u = TR.vib({ val: 0.06, t: NOW, dir: 'H' }, e, BC_SMALL);
  assert.equal(u.n, 2, 'only the two graded sensor readings'); assert.equal(u.base, 0.02); assert.equal(u.state, 'up');
  // the same history read axially: the horizontal one is left out, the one with no direction stays -> not enough history
  assert.equal(TR.vib({ val: 0.06, t: NOW, dir: 'A' }, e, BC_SMALL).state, 'few');
  assert.equal(TR.vib({ val: 0.06, t: NOW, mode: 'mic' }, e, BC_SMALL).state, 'none');
  assert.equal(TR.vib({ val: 0.06, t: NOW, ungraded: 'clip' }, e, BC_SMALL).words, '');
  // the reading itself, seen twice (within 1 s), never counts as its own history; later readings don't either
  assert.equal(TR.vib({ val: 0.06, t: NOW }, pts([0.02]).concat([{ t: NOW - 500, mode: 'sensor', val: 0.06 }, { t: NOW + DAY, mode: 'sensor', val: 0.02 }]), BC_SMALL).state, 'few');
});

test('1: vibAt reads the spot history from every tool (check and route) and the limit from the machine; dir comes through', () => {
  const S = fresh(), s = S.currentSite() || S.addSite({ name: 'SAMPLE plant' }), site = S.currentSite() || s;
  const m = S.addMachine(site.id, { name: 'SAMPLE fan', hp: 10, spots: [{ id: 'de', name: 'Drive end', dir: 'H', hist: [{ t: NOW - 20 * DAY, level: 1, mode: 'sensor', val: 0.02, dir: 'H' }] }] });
  site.routes = [{ id: 'r1', name: 'Walk', started: NOW - 10 * DAY, finished: NOW - 10 * DAY + 6e5, checks: [], items: [{ machineId: m.id, status: 'OK', t: NOW - 10 * DAY,
    points: [{ spotId: 'de', spot: 'Drive end', vib: { t: NOW - 10 * DAY, overall: 0.022, level5: 1, mode: 'sensor', dir: 'H' } }] }] }];
  S.save();
  const h = S.spotHistory(m, 'de', { mode: 'sensor' });
  assert.deepEqual(h.map(p => [p.source, p.dir]), [['check', 'H'], ['route', 'H']], 'the direction each reading kept');
  const G = { AceStore: S, AceVib: AV };
  const u = TR.vibAt(m, 'de', { val: 0.06, t: NOW, dir: 'H' }, { store: S, vib: AV });
  assert.equal(u.n, 2); assert.ok(Math.abs(u.base - 0.021) < 1e-9, 'usual: the median of 0.020 and 0.022'); assert.equal(u.state, 'up'); assert.match(u.words, /^Up 186% from this spot's usual \(about 0\.021 in\/s\)$/);
  assert.equal(TR.vibAt(m, 'de', { val: 0.06, t: NOW, dir: 'V' }, { store: G.AceStore, vib: AV }).state, 'few', 'a vertical reading has no vertical history');
  assert.equal(TR.vibAt(m, 'de', { val: 0.06, t: NOW }, { earlier: [], bc: 0.07 }).state, 'few', 'earlier given: the store is not read');
});

test('2: temperature per machine and place: 20 °F over usual, and the thermal line keeps "last time" with one earlier reading', () => {
  const run = (id, d, it, checks) => ({ id, name: 'SAMPLE walk', started: NOW - d * DAY, finished: NOW - d * DAY + 6e5, checks: checks || [{ label: 'Temperature', unit: '°F', type: 'number' }], items: [Object.assign({ machineId: 'm1', status: 'OK' }, it)] });
  const site = { routes: [
    run('a', 90, { thermal: { hot: 100, where: 'Motor DE' } }),
    run('b', 60, { readings: { Temperature: '104' }, tempWhere: 'Motor DE' }),
    run('c', 45, { readings: { Temperature: '60' }, tempWhere: 'Motor DE' }, [{ label: 'Temperature', unit: '°C', type: 'number' }]),   // °C: left out
    run('d', 30, { thermal: { hot: 150, where: 'Bearing' }, readings: { Temperature: '102' }, tempWhere: 'Motor DE' }),
    run('now', 1, { thermal: { hot: 130, where: 'Motor DE' } }),
    run('later', -5, { thermal: { hot: 300, where: 'Motor DE' } })] };
  const cur = site.routes[4];
  const de = TR.tempsAt(site, 'm1', 'Motor DE', { run: cur });
  assert.deepEqual(de.map(x => x.v), [100, 104, 102], 'earlier walks only, in °F, one per walk, at that place');
  assert.deepEqual(TR.tempsAt(site, { id: 'm1' }, 'Bearing', { run: cur }).map(x => x.v), [150]);
  assert.deepEqual(TR.tempsAt(site, 'm1', '', { run: cur }), [], 'no place, no history');
  assert.equal(TR.temp(122, de, 'Motor DE').words, 'Up 20 °F from usual at Motor DE', 'usual 102: 20 °F counts');
  assert.equal(TR.temp(121, de, 'Motor DE').state, 'same');
  assert.equal(TR.temp(140, [100], 'Motor DE').state, 'few');
  // the thermal line: the usual with 2 or more earlier readings there, else the last time (over 25 °F), as before
  const th = cur.items[0].thermal;
  assert.equal(TK.thermalLine(th, de), '130 °F hottest at Motor DE. Up 28 °F from usual at Motor DE.');
  assert.equal(TK.thermalRise(th, de), 28);
  assert.equal(TK.thermalLine(Object.assign({ prev: 100 }, th), [100]), '130 °F hottest at Motor DE. Hotter than last time (+30 °F).');
  assert.equal(TK.thermalLine(Object.assign({ prev: 100 }, th), [120, 125]), '130 °F hottest at Motor DE.', 'with a usual, "last time" no longer speaks');
  assert.equal(TK.thermalLine(Object.assign({ prev: 100 }, th)), '130 °F hottest at Motor DE. Hotter than last time (+30 °F).', 'no history given: as before');
  // older walks kept under a route's runs count too
  const nested = { routes: [{ name: 'Monthly', runs: site.routes.slice(0, 2) }] };
  assert.deepEqual(TR.tempsAt(nested, 'm1', 'Motor DE', { before: NOW }).map(x => x.v), [100, 104]);
});

test('3: amps: the highest phase 15% over usual, from 2 earlier walks; a note, never a grade', () => {
  const run = (id, d, a) => ({ id, started: NOW - d * DAY, items: [{ machineId: 'm1', status: 'OK', amps: a }] });
  const site = { routes: [run('a', 60, { l1: 34, l2: 35, l3: 33 }), run('b', 30, { l1: 36 }), run('c', 20, { l1: 'x' }), run('now', 1, { l1: 40, l2: 41, l3: 42 })] };
  const past = TR.ampsAt(site, 'm1', { run: site.routes[3] });
  assert.deepEqual(past.map(x => x.v), [35, 36], 'the highest phase of each earlier walk with a number');
  assert.equal(TR.amps(40.825, past).state, 'up', '15% over 35.5 counts');
  assert.equal(TR.amps(40.8, past).state, 'same');
  const x = TK.amps({ l1: 40, l2: 41, l3: 42 }, 50, past);
  assert.equal(x.usual.state, 'up'); assert.ok(x.notes.includes('Highest phase up 18% from usual (about 35.5 A)'), x.notes.join(' | '));
  assert.equal(TK.ampsLine({ l1: 40, l2: 41, l3: 42 }, 50, past), 'L1 40 A, L2 41 A, L3 42 A; 84% of FLA 50 A; imbalance 2.4%. Highest phase up 18% from usual (about 35.5 A).');
  assert.equal(TK.ampsLine({ l1: 40 }, null, past), 'L1 40 A; no nameplate FLA set.', 'about 13% over usual: under 15%, no note');
  assert.equal(TK.ampsLine({ l1: 42 }, null, [35]), 'L1 42 A; no nameplate FLA set.', 'one earlier walk: no usual yet');
  assert.equal(TK.ampsLine({ l1: 42 }, null), 'L1 42 A; no nameplate FLA set.', 'no history given: as before');
});

test('4: notes only: grades and saved readings are untouched', () => {
  const e = pts([0.02, 0.02, 0.02]), before = JSON.stringify(e);
  TR.vib({ val: 0.06, t: NOW }, e, BC_SMALL); TR.temp(150, [100, 100]); TR.amps(50, [30, 30]);
  assert.equal(JSON.stringify(e), before, 'the history it was given is not changed');
  assert.equal(AV.level5(0.06, null, AV.limitsFor({})), 2, 'still OKAY on the small limits: the trend never grades');
  const rg = require(path.join(ROOT, 'app/shared/route-grade.js'));
  assert.ok(!/trend|usual/i.test(String(rg && Object.keys(rg).join(' '))), 'nothing in the grading knows about it');
});

// ---------- 5: the same words on the PM route and the report ----------
const { load, sig, openPage, SEED } = require('./lib/route-page');
const txt = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
test('5: the PM route result card and the report say the same words, from the same history', async () => {
  // the last two vibration checks at the chiller pump read 0.013 (made up)
  const st = SEED(); st.sites[0].machines[1].log.push({ t: NOW - 14 * DAY, tool: 'vib', level: 1, text: 'SAMPLE check', data: { spot: 'main', mode: 'sensor', overall: 0.013, unit: 'in/s' } },
    { t: NOW - 7 * DAY, tool: 'vib', level: 1, text: 'SAMPLE check', data: { spot: 'main', mode: 'sensor', overall: 0.013, unit: 'in/s' } });
  const P = await load('', { store: st });
  P.start(); P.click('.rt-bar [data-act="next"]');
  const q = await P.record(sig(0.4), 'm2', 'main');
  const want = TR.vib({ val: q.vib.overall, t: q.vib.t }, pts([0.013, 0.013]), AV.limitsFor(st.sites[0].machines[1]).cuts[1]);
  assert.equal(want.state, 'up', 'made-up rise: ' + q.vib.overall);
  assert.equal(txt(P.q('.rt-vib [data-usual]')), want.words + '.', 'route Details');
  assert.match(txt(P.q('.rt-vib')), new RegExp('Still in range\\. ' + want.words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\. Check it again soon'), 'route line under the grade');
  const data = P.data(); P.w.close();
  const R = await openPage('app/report/index.html', '?m=m2', data);
  const rows = [...R.d.querySelectorAll('.rp-spots tbody tr[data-route]')].map(txt);
  assert.ok(rows.some(r => r.includes(want.words)), 'report Last visit: ' + rows.join(' | '));
  assert.deepEqual(R.errors, []); R.w.close();
}, { timeout: 60000 });

test('5: the report: a Temperature taken at a place, the thermal hottest spot and the amps, each against the machine\'s earlier walks', async () => {
  const st = SEED(), m1 = st.sites[0].machines[0]; m1.fla = 50;
  const checks = [{ id: 'c2', label: 'Temperature', unit: '°F', type: 'number', warn: '', alert: '', dir: 'high' }];
  const walk = (id, d, it) => ({ id, name: 'SAMPLE walk ' + id, started: NOW - d * DAY, finished: NOW - d * DAY + 36e5, by: 'Tech', summary: '', checks, items: [Object.assign({ machineId: 'm1', status: 'OK', ncReason: '', notes: '', action: '', photos: [], t: NOW - d * DAY }, it)] });
  st.sites[0].routes = [
    walk('w1', 60, { readings: { Temperature: '100' }, tempWhere: 'Bearing', amps: { l1: 34, l2: 35 }, thermal: { hot: 110, where: 'Motor DE' } }),
    walk('w2', 30, { readings: { Temperature: '104' }, tempWhere: 'Bearing', amps: { l1: 36 }, thermal: { hot: 112, where: 'Motor DE' } }),
    walk('w3', 1, { readings: { Temperature: '125' }, tempWhere: 'Bearing', amps: { l1: 41, l2: 42, l3: 40 }, thermal: { hot: 140, where: 'Motor DE', prev: 112 } })];
  const R = await openPage('app/report/index.html', '?site=s1&run=w3', st), body = txt(R.d.getElementById('runTable'));
  assert.match(body, /Temperature 125 °F at Bearing \(Up 23 °F from usual at Bearing\)/, body);
  assert.match(body, /Thermal: 140 °F hottest at Motor DE\. Up 29 °F from usual at Motor DE\./, 'the thermal line uses the usual (median 111), not "last time"');
  assert.match(body, /Amps L1 41 A, L2 42 A, L3 40 A; 84% of FLA 50 A; imbalance 2\.4%\. Highest phase up 18% from usual \(about 35\.5 A\)\./);
  assert.equal(R.d.querySelector('#runTable tr[data-level]').dataset.level, '1', 'still GOOD: notes never grade');
  assert.deepEqual(R.errors, []); R.w.close();
  // the earlier walk (one walk before it): no usual yet, so no notes from the rule; the thermal line keeps "last time" when over 25 °F
  const E = await openPage('app/report/index.html', '?site=s1&run=w2', st), b2 = txt(E.d.getElementById('runTable'));
  assert.ok(!/from usual/.test(b2), b2); E.w.close();
});

test('5: on the walk: the Temperature taken at a place and the amps get the note; the status never moves for it', async () => {
  const d = SEED(), DAYS = [60, 30];
  d.sites[0].routes = DAYS.map((n, i) => ({ id: 'old' + i, name: 'SAMPLE walk', started: NOW - n * DAY, finished: NOW - n * DAY + 36e5, by: 'Tech', summary: '',
    checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.3', alert: '0.45', dir: 'high' }, { id: 'c2', label: 'Temperature', unit: '°F', type: 'number', warn: '', alert: '', dir: 'high' }],
    items: [{ machineId: 'm1', status: 'OK', ncReason: '', notes: '', action: '', photos: [], t: NOW - n * DAY, readings: { Vibration: '0.05', Temperature: String(98 + 2 * i) }, tempWhere: 'Bearing', amps: { l1: 30 + i } }] }));
  const P = await load('', { store: d }); await P.start(); await new Promise(r => setTimeout(r, 30));
  await P.record(sig(0.3), 'm1', 'a'); await P.record(sig(0.3), 'm1', 'b');
  const st0 = P.itemOf('m1').status;
  P.click('.rt-rail [data-step="checks"]'); await new Promise(r => setTimeout(r, 30));
  const fire = (sel, v) => { const e = P.q(sel); assert.ok(e, 'no field ' + sel); e.focus(); e.value = v; e.dispatchEvent(new P.w.Event('input', { bubbles: true })); e.dispatchEvent(new P.w.Event('change', { bubbles: true })); e.blur(); };
  fire('[data-rd="Temperature"]', '125'); await new Promise(r => setTimeout(r, 20));
  assert.ok(!P.q('[data-tnote]'), 'no place picked: nothing to compare with');
  P.click('[data-act="twhere"][data-v="Bearing"]'); await new Promise(r => setTimeout(r, 20));
  assert.equal(txt(P.q('[data-tnote]')), 'Up 26 °F from usual at Bearing. A note for Ace to look at, not a grade.', 'usual: the median of 98 and 100');
  P.click('[data-act="twhere"][data-v="Motor DE"]'); await new Promise(r => setTimeout(r, 20));
  assert.ok(!P.q('[data-tnote]'), 'nothing taken at Motor DE before');
  P.click('.rt-rail [data-step="amps"]'); await new Promise(r => setTimeout(r, 30));
  fire('[data-amp="l1"]', '40'); await new Promise(r => setTimeout(r, 20));
  assert.match(txt(P.q('[data-ampsay]')), /Highest phase up 31% from usual \(about 30\.5 A\)\. A note for Ace to look at, not a grade\./);
  assert.equal(P.itemOf('m1').status, st0, 'the status never moves for a note');
  P.w.close();
}, { timeout: 60000 });

run();
