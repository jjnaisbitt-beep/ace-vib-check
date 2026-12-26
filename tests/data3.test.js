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

// ---------- 2. S15: a phone-mic reading never lowers a sensor grade ----------
const vibE = (t, spot, level, mode, more) => ({ t, tool: 'vib', level, text: 'SAMPLE ' + mode, data: Object.assign({ spot, spotName: spot, mode, value: mode === 'mic' ? 3 : 0.3, unit: mode === 'mic' ? 'dB' : 'in/s' }, more || {}) });
test('S15: a phone-mic GOOD after a sensor FIX SOON at the same spot leaves FIX SOON; a worse mic reading still raises it', () => {
  const S = fresh(), now = Date.now(), m = S.addMachine('main', { name: 'Sample tower fan', spots: [{ id: 'main', name: 'Motor' }, { id: 'f', name: 'Fan' }] });
  S.log(m.id, vibE(now - DAY, 'main', 4, 'sensor'));
  S.log(m.id, vibE(now, 'main', 1, 'mic'));
  assert.equal(S.condition(m).label, 'FIX SOON', 'mic GOOD does not lower the sensor grade');
  assert.equal(S.condition(m).tool, 'vib');
  S.log(m.id, vibE(now + 1, 'main', 5, 'mic'));
  assert.equal(S.condition(m).label, 'CALL ACE', 'a mic CALL ACE (big change from normal) still raises it');
  S.log(m.id, vibE(now + 2, 'main', 1, 'sensor'));
  assert.equal(S.condition(m).label, 'GOOD', 'a newer sensor reading at the spot stands over the older mic reading');
  // a whole-round summary from the mic, listing its spots, does not lower either
  const n = S.addMachine('main', { name: 'Sample pump', spots: [{ id: 'main', name: 'Motor' }] });
  S.log(n.id, vibE(now - DAY, 'main', 4, 'sensor'));
  S.log(n.id, { t: now, tool: 'vib', level: 1, text: 'SAMPLE', data: { summary: true, mode: 'mic', spots: 1, bySpot: [{ id: 'main', level: 1 }] } });
  assert.equal(S.condition(n).label, 'FIX SOON');
  // with no sensor reading at all, the mic reading is the spot's word, as before
  const k = S.addMachine('main', { name: 'Sample blower', spots: [{ id: 'main', name: 'Motor' }] });
  S.log(k.id, vibE(now, 'main', 3, 'mic'));
  assert.equal(S.condition(k).label, 'WATCH IT');
});
test('S15: a mic GOOD does not lower a route sensor CALL ACE at that spot either', () => {
  const S = fresh(), now = Date.now(), s = S.currentSite(), m = S.addMachine(s.id, { name: 'Sample fan', hp: 20, spots: [{ id: 'main', name: 'Motor' }] });
  s.routes = [{ id: 'r1', checks: [], items: [{ machineId: m.id, status: 'ALERT', points: [{ spotId: 'main', spot: 'Motor', vib: { t: now - DAY, overall: 0.6, level5: 5, mode: 'sensor' } }] }] }];
  S.log(m.id, { t: now - DAY, tool: 'route', status: 'ALERT', text: 'SAMPLE walk', data: { runId: 'r1', points: [{ spotId: 'main', level5: 5 }] } });
  S.log(m.id, vibE(now, 'main', 1, 'mic'));
  assert.equal(S.condition(m).label, 'CALL ACE');
});

// ---------- 3. S11: route readings that can't be graded set no status; GOOD needs a vibration reading when the run has one ----------
function routeGrade(S) { const root = { AceStore: S, AceVib }; const fn = new Function('self', require('fs').readFileSync(path.join(__dirname, '..', 'app', 'shared', 'route-grade.js'), 'utf8')); fn(root); return root.AceRouteGrade; }
test('S11: "abc", or a normal temperature alone, does not make "Readings say GOOD"; a reading past a limit still flags on its own', () => {
  const S = fresh(), RG = routeGrade(S), m = S.addMachine('main', { name: 'Sample pump', hp: 20 });
  const VIBC = { label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' };
  const temp = { label: 'Temperature', unit: '°F', type: 'number', warn: '', alert: '' }, tempL = { label: 'Temperature', unit: '°F', type: 'number', warn: '150', alert: '180', dir: 'high' };
  const run = (checks) => ({ checks });
  assert.equal(RG.autoStatus(run([VIBC, temp]), { machineId: m.id, readings: { Temperature: 'abc' } }), '', 'typed abc: no status');
  assert.equal(RG.autoStatus(run([tempL]), { machineId: m.id, readings: { Temperature: 'abc' } }), '', 'typed abc with limits: no status');
  assert.equal(RG.autoStatus(run([VIBC, temp]), { machineId: m.id, readings: { Temperature: '98' } }), '', 'a number with no limit says nothing');
  assert.equal(RG.autoStatus(run([VIBC, tempL]), { machineId: m.id, readings: { Temperature: '98' } }), '', 'a normal temperature does not stand in for the vibration reading');
  assert.equal(RG.autoStatus(run([tempL]), { machineId: m.id, readings: { Temperature: '98' } }), 'OK', 'no vibration on this run: a graded temperature in limits is GOOD');
  assert.equal(RG.autoStatus(run([VIBC, tempL]), { machineId: m.id, readings: { Temperature: '190' } }), 'ALERT', 'a reading past its limit flags without vibration');
  assert.equal(RG.autoStatus(run([VIBC, tempL]), { machineId: m.id, readings: { Temperature: '98', Vibration: '0.03' } }), 'OK', 'with the vibration reading: GOOD');
  assert.equal(RG.autoStatus(run([VIBC, { label: 'Visual check', type: 'pass' }]), { machineId: m.id, readings: { 'Visual check': 'yes' } }), '', 'a pass check needs pass or fail');
  assert.equal(RG.autoStatus(run([VIBC, { label: 'Visual check', type: 'pass' }]), { machineId: m.id, readings: { 'Visual check': 'fail' } }), 'WATCH');
  // applyAuto: a typed "abc" leaves the item without a status
  const it = { machineId: m.id, readings: { Temperature: 'abc' } }; RG.applyAuto(run([VIBC, tempL]), it); assert.ok(!it.status && !it.autoSet);
});

// ---------- 4. S20: the spreadsheet names the spot and shows the value that sets the grade ----------
test('S20: a CALL ACE route reading at the fan shows as the vibration value, with its spot; every spot listed; mic and pre-fix readings left out', () => {
  const S = fresh(), now = Date.now(), s = S.currentSite();
  const m = S.addMachine(s.id, { name: 'Sample evaporator fan', hp: 20, spots: [{ id: 'main', name: 'Motor' }, { id: 'fan', name: 'Fan end' }] });
  s.routes = [{ id: 'r1', started: now - 2 * DAY, checks: [], items: [{ machineId: m.id, status: 'ALERT', t: now - 2 * DAY, points: [{ spotId: 'fan', spot: 'Fan end', vib: { t: now - 2 * DAY, overall: 0.62, level5: 5, mode: 'sensor' } }] }] }];
  S.log(m.id, { t: now - 2 * DAY, tool: 'route', status: 'ALERT', text: 'SAMPLE', data: { runId: 'r1', vib: true, points: [{ spotId: 'fan', level5: 5 }] } });
  S.log(m.id, vibE(now - DAY, 'main', 1, 'sensor', { value: 0.051 }));
  S.log(m.id, vibE(now, 'main', 1, 'mic'));
  const row = parseCsv(CSV.build([s], S)).find(r => r.Machine === 'Sample evaporator fan');
  assert.equal(row.Condition, 'CALL ACE');
  assert.equal(row['Vibration spot'], 'Fan end'); assert.equal(row['Vibration (in/s rms)'], '0.620'); assert.equal(row['Vibration level'], 'CALL ACE');
  assert.ok(/^Motor 0\.051 GOOD \(\d{4}-\d\d-\d\d\); Fan end 0\.620 CALL ACE \(/.test(row['Each spot (in/s rms)']), row['Each spot (in/s rms)']);
  assert.ok(!('Last vibration (in/s rms)' in row));
  S.log(m.id, { t: now + 5, tool: 'hub', fixed: true, text: 'Fixed' });
  const row2 = parseCsv(CSV.build([s], S)).find(r => r.Machine === 'Sample evaporator fan');
  assert.equal(row2['Vibration (in/s rms)'], '', 'readings before Mark as fixed no longer set it');
});

// ---------- 5. N2 / S8: dropped audio does not read as impacts; too much missing is incomplete ----------
function rngS(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function fanSignal(sec, seed) {   // imbalance: a strong 1x at 29.6 Hz (0.12 in/s rms) and a little broadband noise; fraction of full scale (fsG 115.6)
  const sr = 48000, n = sr * sec, x = new Float64Array(n), r = rngS(seed || 7), G = 386.09, fsG = 115.6, f = 29.6, v = 0.12;
  for (let i = 0; i < n; i++) { const t = i / sr, g = v * Math.SQRT2 * 2 * Math.PI * f / G * Math.sin(2 * Math.PI * f * t) + 0.004 * (r() + r() + r() - 1.5); x[i] = Math.round(g / fsG * 8388607) / 8388607; }
  return { x, sr };
}
// The check page's own knock score before this fix (app/vibration/index.html impactScore), to show what a dropout did to it.
function oldImpact(x, sr) {
  const fc = Math.min(1000, sr / 4), w0 = 2 * Math.PI * fc / sr, c = Math.cos(w0), a = Math.sin(w0) / Math.SQRT2;
  const b0 = (1 + c) / 2, b1 = -(1 + c), a0 = 1 + a, a1 = -2 * c, a2 = 1 - a, y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  const n = Math.round(sr / 4), ks = [];
  for (let s = 0; s + n <= y.length; s += n) { let m = 0; for (let i = s; i < s + n; i++) m += y[i]; m /= n;
    let m2 = 0, m4 = 0; for (let i = s; i < s + n; i++) { const d = y[i] - m, d2 = d * d; m2 += d2; m4 += d2 * d2; } m2 /= n; m4 /= n; ks.push(m2 > 0 ? m4 / (m2 * m2) : 3); }
  ks.sort((p, q) => p - q); return ks.length ? ks[ks.length >> 1] : 3;
}
// A stalled input: buffers of zeros (kind 'zero') or the last sample held (kind 'hold'), every `every` seconds.
function withGaps(x, sr, every, len, kind) {
  const y = Float64Array.from(x);
  for (let s = Math.round(every * sr * 0.7); s + len < y.length; s += Math.round(every * sr)) for (let i = s; i < s + len; i++) y[i] = kind === 'hold' ? y[s - 1] : 0;
  return y;
}
test('N2: the same imbalance signal with dropped buffers keeps a smooth knock score and the same overall; the old score read impacts', () => {
  const { x, sr } = fanSignal(10), clean = AceVib.analyzeAuto(x, sr, { rpm: 1776, fsG: 115.6 }), k0 = AceVib.impactScore(x, sr);
  assert.ok(Math.abs(k0 - oldImpact(x, sr)) < 1e-9, 'a clean signal: the same knock score as before');
  assert.ok(k0 < 4, 'clean knock score is smooth (' + k0.toFixed(2) + ')');
  assert.equal(clean.dropout, undefined); assert.equal(clean.incomplete, undefined);
  ['zero', 'hold'].forEach(kind => {
    const y = withGaps(x, sr, 0.5, 4096, kind), k = AceVib.knock(y, sr), r = AceVib.analyzeAuto(y, sr, { rpm: 1776, fsG: 115.6 });
    assert.ok(oldImpact(y, sr) > 6, kind + ': the old score called the gaps impacts (' + oldImpact(y, sr).toFixed(1) + ')');
    assert.ok(k.score < 4 && !k.incomplete, kind + ': knock score stays smooth (' + k.score.toFixed(2) + ')');
    assert.ok(k.missing > 0.1 && k.missing < 0.2, kind + ': about 17% missing (' + k.missing + ')');
    assert.ok(r.dropout && r.dropout.gaps >= 15, kind + ': the reading says it had gaps');
    assert.ok(r.incomplete, kind + ': no clean stretch of 3 s: the reading is incomplete, not graded on a level the gaps pulled down');
    const y4 = withGaps(x, sr, 4, 4096, kind), r4 = AceVib.analyzeAuto(y4, sr, { rpm: 1776, fsG: 115.6 });
    assert.ok(!r4.incomplete && r4.used && Math.abs(r4.overall - clean.overall) / clean.overall < 0.03, kind + ': gaps 4 s apart: read from a clean stretch (' + r4.overall + ' vs ' + clean.overall + ', ' + r4.used + ')');
    assert.ok(AceVib.impactScore(y4, sr) < 4);
  });
});
test('N2: a reading read from the longest clean stretch matches the clean overall; heavy dropouts make it incomplete, not a diagnosis', () => {
  const { x, sr } = fanSignal(10), clean = AceVib.analyzeAuto(x, sr, { rpm: 1776, fsG: 115.6 });
  const y = Float64Array.from(x); for (let i = Math.round(2.0 * sr); i < Math.round(2.3 * sr); i++) y[i] = 0;   // one 0.3 s stall
  const tiny = Float64Array.from(x); tiny.fill(0, 5 * sr, 5 * sr + 128);   // one 128-sample buffer lost: whole recording read, gap noted
  const rt = AceVib.analyzeAuto(tiny, sr, { rpm: 1776, fsG: 115.6 });
  assert.ok(rt.dropout && rt.dropout.gaps === 1 && !rt.used && !rt.incomplete && Math.abs(rt.overall - clean.overall) / clean.overall < 0.01, 'a tiny gap: whole recording (' + rt.overall + ')');
  const r = AceVib.analyzeAuto(y, sr, { rpm: 1776, fsG: 115.6 });
  assert.ok(Math.abs(r.overall - clean.overall) / clean.overall < 0.03, 'overall within 3% (' + r.overall + ' vs ' + clean.overall + ')');
  assert.ok(r.used && r.used[0] >= 2.3 && r.used[1] === 10, 'used the clean 7.7 s (' + r.used + ')');
  assert.ok(!r.incomplete && r.dropout.gaps === 1);
  const z = withGaps(x, sr, 0.25, 6000, 'zero'), ri = AceVib.analyzeAuto(z, sr, { rpm: 1776, fsG: 115.6 }), ki = AceVib.knock(z, sr);
  assert.ok(ri.incomplete && ki.incomplete, 'about half missing: incomplete');
  assert.equal(ki.score, 3, 'an incomplete knock score says nothing');
  // a sensor that sent nothing at all is not a dropout: left to the not-running and no-signal checks, as before
  const nothing = AceVib.analyzeAuto(new Float64Array(sr * 10), sr, { rpm: 1776 });
  assert.ok(!nothing.incomplete && !nothing.dropout);
  // leading and trailing silence (started late, stopped early) is the steadiness check's job, as before
  const late = Float64Array.from(x); late.fill(0, 0, 2 * sr);
  const rl = AceVib.analyzeAuto(late, sr, { rpm: 1776, fsG: 115.6 }), rl0 = (() => { const c = Float64Array.from(late); return AceVib.analyzeAuto(c, sr, { rpm: 1776, fsG: 115.6 }); })();
  assert.equal(rl.dropout, undefined); assert.deepEqual(rl, rl0);
});

// ---------- 6 and 7. S14, S13: one spot history from every tool; the comparison and the trend agree ----------
function spotCase() {
  const S = fresh(), now = Date.now(), s = S.currentSite();
  const m = S.addMachine(s.id, { name: 'Sample fan', hp: 20, spots: [{ id: 'main', name: 'Motor', hist: [], last: null }, { id: 'fan', name: 'Fan end', hist: [] }] });
  const sp = m.spots[0];
  // the vibration check: Jul 5 0.021, then Dec 20 0.030 (hist and log line), a phone-mic check after it, an ungraded one
  [[now - 170 * DAY, 0.021, 1], [now - 6 * DAY, 0.030, 1]].forEach(([t, val, level]) => { sp.hist.push({ t, level, mode: 'sensor', val }); S.log(m.id, Object.assign(vibE(t, 'main', level, 'sensor', { value: val }), { t })); });
  sp.hist.push({ t: now - 5 * DAY, level: 1, mode: 'mic' }); sp.hist.push({ t: now - 4 * DAY, level: 0, mode: 'sensor', ungraded: 'mismatch' });
  sp.last = { t: now - 5 * DAY, level: 1, mode: 'mic' };
  // the PM route, Dec 23: Motor 0.051 (graded), Fan end 0.40; then Finish route
  s.routes = [{ id: 'r1', name: 'Walk', started: now - 3 * DAY, finished: now - 3 * DAY + 600e3, checks: [], items: [{ machineId: m.id, status: 'WATCH', t: now - 3 * DAY,
    points: [{ spotId: 'main', spot: 'Motor', vib: { t: now - 3 * DAY, overall: 0.051, level5: 2, mode: 'sensor' } }, { spotId: 'fan', spot: 'Fan end', vib: { t: now - 3 * DAY + 60e3, overall: 0.40, level5: 4, mode: 'sensor' } }] }] }];
  S.save();
  return { S, m, now, s };
}
test('S13: route spot readings are in the spot history the vibration page reads, after Finish route, without being stored twice', () => {
  const { S, m, now } = spotCase(), h = S.spotHistory(m, 'main');
  assert.deepEqual(h.map(p => [p.source, p.mode, p.val]), [['check', 'sensor', 0.021], ['check', 'sensor', 0.03], ['check', 'mic', null], ['route', 'sensor', 0.051]], 'check and route, oldest first; log twins listed once; ungraded left out');
  assert.equal(S.spotLast(m, 'fan').val, 0.40); assert.equal(S.spotLast(m, 'fan').level, 4); assert.equal(S.spotLast(m, 'fan').source, 'route');
  assert.equal(S.spotHistory(m, 'main', { all: true }).length, 5, 'all: true keeps the ungraded one');
  assert.equal(m.spots[0].hist.length, 4, 'nothing copied into the spot');
  assert.equal(D.collect([S.currentSite()]).filter(r => r.machineId === m.id).length, 6, 'the ZIP still has each reading once (2 check, 1 mic, 1 ungraded, 2 route)');
  void now;
});
test('S14: the reading a new check is compared with is the trend\'s point before now: same spot, same mode, from either tool', () => {
  const { S, m, now } = spotCase(), prev = S.lastComparable(m, 'main', 'sensor', now);
  assert.equal(prev.val, 0.051, 'the route reading of Dec 23, not the phone-mic check or an older check');
  const trend = S.spotHistory(m, 'main', { mode: 'sensor', before: now });
  assert.deepEqual(trend[trend.length - 1], prev, 'the trend ends with the same reading');
  assert.deepEqual(trend.map(p => p.val), [0.021, 0.03, 0.051]);
  assert.equal(S.lastComparable(m, 'main', 'mic', now).mode, 'mic');
  assert.equal(S.lastComparable(m, 'main', 'sensor', now - 4 * DAY).val, 0.03, 'before a time: older ones only');
  assert.equal(S.lastComparable(m, 'nowhere', 'sensor', now), null);
  // an older record: spot.last only, no hist
  const S2 = fresh(), m2 = S2.addMachine('main', { name: 'Sample old', spots: [{ id: 'main', name: 'Motor', last: { t: now - DAY, level: 'WATCH', val: 0.09 } }] });
  assert.deepEqual(S2.lastComparable(m2, 'main', 'sensor', now), { t: now - DAY, mode: 'sensor', val: 0.09, level: 3, source: 'check' });
});

run();
