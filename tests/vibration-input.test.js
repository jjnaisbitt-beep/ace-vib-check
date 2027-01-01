/* Input audit fixes (Build 3.4) on the vibration check page: the words use the speed the analysis used, mounting and direction,
 * dated typed speeds, slow machines, and the pattern code kept with each reading for the report.
 *   NODE_PATH=... node tests/vibration-input.test.js
 * The page runs in jsdom (tests/lib/route-page.js openPage); a made-up recording goes through the page's own finish(), as a reading
 * from the sensor does. Machines and signals are made up (SAMPLE); no customer data.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { openPage, sleep, waitFor } = require('./lib/route-page');

const SR = 48000, DAY = 24 * 3600e3;
const vel = (ips, f, t) => ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * t);
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }
// A two-channel Digiducer recording (A = g / 115.6, B = g / 58.1): parts [[in/s rms, Hz]], noise in g.
function rec(parts, o) {
  o = o || {}; const n = SR * (o.seconds || 10), a = new Float64Array(n), b = new Float64Array(n), r = rnd(o.seed || 3);
  for (let i = 0; i < n; i++) { const t = i / SR; let v = 0; parts.forEach(([ips, f]) => { v += vel(ips, f, t); }); v += (o.noise || 0.01) * r(); a[i] = v / 115.6; b[i] = v / 58.1; }
  return { sr: SR, x: a, chs: [a, b] };
}
const store = (m, extra) => Object.assign({ v: 1, migratedVib: true, current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech' }, vib: { mode: 'sensor', fsG: 115.6, probe: false },
  sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [Object.assign({ id: 'm1', name: 'SAMPLE machine', log: [] }, m)] }] }, extra || {});
async function page(m) { const P = await openPage('app/vibration/index.html', '?m=m1', store(m)); P.$ = id => P.d.getElementById(id); return P; }
// One reading through the page's own path, as if it came from the sensor (running: no "is it running?" question).
async function reading(P, r) {
  P.$('res').hidden = true; P.w.finish(r, 'Digiducer 333D06 USB', null, null, null, true, null);
  await waitFor(() => !P.$('res').hidden, 15000, 'the result'); await sleep(30);
  const mm = JSON.parse(P.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0];
  return { hear: P.$('rHear').textContent, why: P.$('rWhy').textContent, detail: P.$('rDetail').textContent, top: P.$('rTop').textContent, entry: mm.log.filter(e => !e.data.summary).pop(), m: mm };
}
const tx = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

test('E: the edit sheet dates a typed speed when it is typed; saving the sheet again leaves the date alone', async () => {
  const P = await page({ type: 'motor', hp: 50, rpm: 1780, spots: [{ id: 'de', name: 'Motor DE', last: null, base: null }] });
  P.$('editBtn').onclick(); await sleep(20);
  const box = P.$('eRun'); box.value = '1776'; box.dispatchEvent(new P.w.Event('input', { bubbles: true }));
  P.$('editForm').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(30);
  let m = JSON.parse(P.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0];
  assert.equal(m.runRpm, 1776); assert.ok(Math.abs(m.runRpmT - Date.now()) < 60e3, String(m.runRpmT));
  const t0 = m.runRpmT; await sleep(15);
  P.$('editBtn').onclick(); await sleep(20);
  assert.match(tx(P.$('eRunWhen')), /\(today\)/);
  P.$('editForm').dispatchEvent(new P.w.Event('submit', { bubbles: true, cancelable: true })); await sleep(30);
  m = JSON.parse(P.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0];
  assert.equal(m.runRpmT, t0, 'not retyped: same date');
  P.w.close();
});

test('E: a speed typed on an earlier day is not used on the check page; the details say so and the log keeps it', async () => {
  const P = await page({ type: 'motor', hp: 50, rpm: 1780, runRpm: 1776, runRpmT: Date.now() - 3 * DAY, spots: [{ id: 'de', name: 'Motor DE', last: null, base: null }] });
  const r = await reading(P, rec([[0.1, 28.33], [0.02, 56.67]]));
  assert.notEqual(r.entry.data.rpmSource, 'typed'); assert.ok(Math.abs(r.entry.data.oneXHz - 28.3) < 0.15, String(r.entry.data.oneXHz));
  assert.match(r.detail, /Typed speed is from [A-Z][a-z]{2} \d+; used the speed found in the recording\./);
  assert.equal(r.entry.data.typedOld.rpm, 1776);
  P.w.close();
});

test('A: the words use the speed the analysis used: a belt fan\'s fan-side bearing at its own found speed, not the motor nameplate', async () => {
  const P = await page({ type: 'belt_fan', hp: 50, rpm: 1780, spots: [{ id: 'f', name: 'Fan-side bearing', last: null, base: null }] });
  const r = await reading(P, rec([[0.2, 38.2], [0.01, 76.4]]));
  assert.equal(r.entry.data.rpmSource, 'found'); assert.ok(Math.abs(r.entry.data.oneXHz - 38.2) < 0.1);
  assert.match(r.hear, /of the shaking is at running speed \(38\.2 Hz\)/, r.hear);
  assert.ok(!/above running speed|1\.3x running speed/.test(r.hear), 'not scored against the motor nameplate: ' + r.hear);
  assert.match(r.why, /fan/i); assert.ok(!/motor sheave or motor rotor/.test(r.why), 'fan speed, so not the motor sheave: ' + r.why);
  P.w.close();
});

test('A: when the recording doesn\'t show the running speed, the pattern is not scored at the nameplate', async () => {
  const P = await page({ type: 'motor', hp: 50, rpm: 1780, spots: [{ id: 'de', name: 'Motor DE', last: null, base: null }] });
  const r = await reading(P, rec([[0.02, 29.6]], { noise: 7, seed: 9 }));
  assert.equal(r.entry.data.rpmSource, 'unclear', JSON.stringify(r.entry.data.speed));
  assert.ok(r.entry.level >= 3, 'WATCH IT or worse on broadband noise: ' + r.entry.level);
  assert.match(r.why, /Can't tell the pattern without the running speed/, r.why);
  assert.ok(!/running speed \([\d.]+ Hz\)|times running speed|x running speed/.test(r.hear), r.hear);
  P.w.close();
});

const outerRace = () => { const s = require('./lib/bearing-signals.js')().find(q => q.name === 'outer race on VFD'), b = Float64Array.from(s.x); return { sr: SR, x: b.map(v => v * 58.1 / 115.6), chs: [b.map(v => v * 58.1 / 115.6), b] }; };
test('D: a hand-held reading skips the bearing check and says why; with a magnet the same recording is checked', async () => {
  const P = await page({ type: 'motor', hp: 15, rpm: 3579, spots: [{ id: 'de', name: 'Motor DE', mount: 'hand', last: null, base: null }] });
  const h = await reading(P, outerRace());
  assert.deepEqual(h.entry.data.bearing, { v: 1, found: false, skip: 'hand' });
  assert.match(tx(P.$('rBear')), /^Bearing check skipped: hand-held readings lose the high frequencies it needs\.$/);
  assert.ok(!/Possible bearing problem/.test(h.top), h.top);
  P.w.close();
  const Q = await page({ type: 'motor', hp: 15, rpm: 3579, spots: [{ id: 'de', name: 'Motor DE', mount: 'magnet', last: null, base: null }] });
  const g = await reading(Q, outerRace());
  assert.ok(g.entry.data.bearing.found, JSON.stringify(g.entry.data.bearing)); assert.match(g.top, /Possible bearing problem \(early check\)/);
  assert.equal(g.entry.level, h.entry.level, 'the grade does not change with the mount');
  Q.w.close();
});

test('D: a strong 1x along the shaft (axial) points to misalignment or a bent shaft more than imbalance; the grade is the same', async () => {
  const one = async dir => { const P = await page({ type: 'motor', hp: 50, rpm: 1780, spots: [{ id: 'de', name: 'Motor DE', dir, last: null, base: null }] });
    const r = await reading(P, rec([[0.16, 29.6], [0.01, 59.2]])); P.w.close(); return r; };
  const h = await one('H'), a = await one('A');
  assert.match(h.hear, /of the shaking is at running speed \(29\.\d Hz\)\./); assert.match(h.why, /imbalance/i);
  assert.match(a.hear, /of the shaking is at running speed \(29\.\d Hz\), along the shaft, which points to misalignment or a bent shaft more than imbalance\./, a.hear);
  assert.ok(!/usually means imbalance/.test(a.why), a.why);
  assert.equal(a.entry.level, h.entry.level, 'wording only');
});

test('G: a machine under 600 RPM is not graded and says it is below this check\'s range, instead of asking whether it runs', async () => {
  const P = await page({ type: 'belt_fan', hp: 20, rpm: 300, spots: [{ id: 'de', name: 'Motor DE', last: null, base: null }] });
  P.$('res').hidden = true; P.w.finish(rec([[0.3, 5]], { noise: 0.002 }), 'Digiducer 333D06 USB', null, null, null, false, null);
  await waitFor(() => !P.$('res').hidden || P.d.querySelector('.askq'), 15000, 'a result or a question'); await sleep(30);
  assert.ok(!P.d.querySelector('.askq'), 'no "is the machine running?" question');
  const mm = JSON.parse(P.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0], e = mm.log.filter(x => !x.data.summary).pop();
  assert.equal(e.data.ungraded, 'range'); assert.equal(e.level, undefined, 'not graded');
  assert.match(P.$('rTop').textContent, /Below this check's range \(needs 2–1000 Hz\); not graded\./);
  assert.match(P.$('rDetail').textContent, /not graded/);
  P.w.close();
});

test('I: each check reading keeps a short pattern code (misalignment, unbalance, none when calm)', async () => {
  const one = async (parts, m) => { const P = await page(Object.assign({ type: 'motor', hp: 50, rpm: 1780, spots: [{ id: 'de', name: 'Motor DE', last: null, base: null }] }, m || {}));
    const r = await reading(P, rec(parts)); P.w.close(); return r.entry; };
  const mis = await one([[0.04, 29.6], [0.15, 59.2]]), unb = await one([[0.16, 29.6], [0.01, 59.2]]), calm = await one([[0.02, 29.6]]);
  assert.ok(mis.level >= 3 && unb.level >= 3, mis.level + ' ' + unb.level);
  assert.equal(mis.data.pattern, 'misalignment'); assert.equal(unb.data.pattern, 'unbalance');
  assert.equal(calm.level <= 2, true); assert.strictEqual(calm.data.pattern, null);
  const loose = await one([[0.04, 29.6], [0.15, 59.2]], { type: 'cc_pump' });
  assert.equal(loose.data.pattern, 'looseness', 'no coupling to misalign: a strong 2x is a loose or uneven base');
});

test('I: the report goes by the saved pattern code, and by the words only for older readings without one', async () => {
  const NOW = Date.now(), L = (id, name, text, extra) => ({ id, name, type: 'motor', log: [{ t: NOW - 3600e3, tool: 'vib', level: 5, text, data: Object.assign({ mode: 'sensor', value: 0.3, unit: 'in/s' }, extra || {}) }] });
  const st = store({}); st.sites[0].id = 'plant';
  st.current = { site: 'plant' };
  st.sites[0].machines = [L('a', 'SAMPLE coded fan', '91% of the shaking is at running speed (29.4 Hz).', { pattern: 'looseness' }),
    L('b', 'SAMPLE old fan', '91% of the shaking is at running speed (29.4 Hz).'),
    L('c', 'SAMPLE unclear fan', 'The biggest peak is at 41 Hz.', { pattern: 'unclear', knock: 7 })];
  const R = await openPage('app/report/index.html', '?site=plant', st);
  const by = Object.fromEntries([...R.d.querySelectorAll('#detailSec .rp-m')].map(el => [tx(el.querySelector('h3')), tx(el.querySelector('dd'))]));
  assert.equal(by['SAMPLE coded fan'], 'Pattern is consistent with looseness; Ace confirms on site.', JSON.stringify(by));
  assert.equal(by['SAMPLE old fan'], 'Pattern is consistent with imbalance; Ace confirms on site.', 'no code: the words, as before');
  assert.ok(!/consistent with/.test(by['SAMPLE unclear fan']), 'unclear: the general line, not a guess from the knock score: ' + by['SAMPLE unclear fan']);
  R.w.close();
});

run();
