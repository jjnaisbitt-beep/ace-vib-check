/* Build 3.4: running speed from a harmonic comb (no nameplate, no typed speed), and the plain "can't tell" sentence per reading.
 *   NODE_PATH=... node tests/speed-comb.test.js
 * Every signal and machine here is made up (SAMPLE); no customer data.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const V = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));

const SR = 48000;
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; }; }
const vel = (ips, f, t) => ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * t + f);
// parts: [[in/s rms, Hz]], noise in g; full-scale units of channel B (58.1 g)
function sig(parts, o) {
  o = o || {}; const n = SR * (o.seconds || 10), x = new Float64Array(n), r = rnd(o.seed || 1);
  for (let i = 0; i < n; i++) { const t = i / SR; let v = 0; parts.forEach(([a, f]) => { v += vel(a, f, t); }); x[i] = (v + (o.noise == null ? 0.02 : o.noise) * r()) / 58.1; }
  return x;
}
const near = (a, b, tol, what) => assert.ok(a != null && Math.abs(a - b) <= tol, `${what}: ${a} (want ${b} ± ${tol})`);
const VFD = [[0.08, 38.4], [0.03, 76.8], [0.015, 115.2], [0.01, 153.6]];   // a drive at 2304 RPM, with 2x, 3x and 4x
const BELT = [[0.06, 17.3], [0.025, 34.6], [0.012, 51.9], [0.008, 69.2]];  // a belt-driven fan shaft at 1038 RPM
const ELEC = [[0.05, 60], [0.08, 120], [0.02, 180], [0.015, 240]];         // the supply and its harmonics only
const EITHER = [[0.01, 17], [0.08, 34], [0.01, 51], [0.05, 68], [0.03, 102], [0.02, 136]];   // 17 or 34: both combs fit

test('a VFD at 38.4 Hz with its harmonics and no nameplate: found from the comb, 2x over 1x kept out of the grade', () => {
  const r = V.analyzeAuto(sig(VFD), SR, { fsG: 58.1 });
  assert.equal(r.rpmSource, 'found'); assert.equal(r.speed.how, 'found'); assert.equal(r.speed.by, 'comb');
  near(r.oneXHz, 38.4, 0.1, '1x'); near(r.speed.hz, 38.4, 0.05, 'speed'); assert.ok(r.speed.n >= 2, 'harmonics: ' + r.speed.n);
  assert.equal(r.twoXoverOneX, null); near(r.twoXInferred, 0.4, 0.1, '2x over 1x, kept aside');
});

test('a belt-driven fan shaft at 17.3 Hz: found from the comb', () => {
  const r = V.analyzeAuto(sig(BELT), SR, { fsG: 58.1 });
  assert.equal(r.rpmSource, 'found'); assert.equal(r.speed.by, 'comb'); near(r.oneXHz, 17.3, 0.1, '1x');
});

test('the supply lines alone (60, 120, 180, 240 Hz) are never a speed: none, as before', () => {
  const r = V.analyzeAuto(sig(ELEC), SR, { fsG: 58.1 });
  assert.equal(r.rpmSource, 'none'); assert.equal(r.oneXHz, null); assert.equal(r.speed, undefined);
  assert.equal(V.combSpeed(sig(ELEC), SR, {}).hz, null);
  // a 50 Hz nameplate: 50, 100, 150, 200 are its supply
  assert.equal(V.combSpeed(sig([[0.05, 50], [0.08, 100], [0.02, 150], [0.015, 200]]), SR, { sup: 50 }).hz, null);
});

test('f or 2f fitting about as well: unclear with a note, no speed guessed', () => {
  const x = sig(EITHER), c = V.combSpeed(x, SR, {});
  assert.equal(c.hz, null); assert.equal(c.why, 'either');
  const r = V.analyzeAuto(x, SR, { fsG: 58.1 });
  assert.equal(r.rpmSource, 'unclear'); assert.equal(r.oneXHz, null); assert.deepEqual(r.speed, { hz: null, how: 'unclear', by: 'comb', why: 'either' });
});

test('a speed typed today wins over the comb', () => {
  const r = V.analyzeAuto(sig(VFD), SR, { fsG: 58.1, typedRpm: 2304 });
  assert.equal(r.rpmSource, 'typed'); assert.equal(r.speed.by, undefined);
});

test('a nameplate that agrees is read as before (record, agrees); the comb never runs', () => {
  const r = V.analyzeAuto(sig([[0.08, 29.6], [0.03, 59.2], [0.01, 88.8]]), SR, { fsG: 58.1, rpm: 1780 });
  assert.equal(r.rpmSource, 'record'); assert.equal(r.speed.how, 'agrees'); assert.equal(r.speed.by, undefined);
  near(r.oneXHz, 29.6, 0.1, '1x'); assert.ok(r.twoXoverOneX != null, 'a nameplate that agrees still grades 2x');
});

test('with a nameplate: a drive running 30% fast is found from the comb only where the old code was unclear, within 40% of the nameplate', () => {
  const x = sig(VFD);
  assert.equal(V.findSpeed(x, SR, { nameplateHz: 1780 / 60 }).how, 'unclear', 'the old read is unclear');
  const r = V.analyzeAuto(x, SR, { fsG: 58.1, rpm: 1780 });
  assert.equal(r.rpmSource, 'found'); assert.equal(r.speed.by, 'comb'); assert.equal(r.nameplateRpm, 1780); assert.equal(r.twoXoverOneX, null);
  // 38.4 Hz is over 140% of a 1180 RPM nameplate (19.7 Hz): left unclear, as before
  const u = V.analyzeAuto(x, SR, { fsG: 58.1, rpm: 1180 });
  assert.notEqual(u.speed && u.speed.by, 'comb');
  // a line the nameplate's own search finds stays found by it
  const f = V.analyzeAuto(sig([[0.08, 20.9], [0.03, 41.8], [0.015, 62.7]]), SR, { fsG: 58.1, rpm: 1780 });
  assert.equal(f.rpmSource, 'found'); assert.equal(f.speed.by, undefined);
});

test('a slip-window find is unchanged: rpmSource reading, no speed object', () => {
  const r = V.analyzeAuto(sig([[0.08, 29.6], [0.03, 59.2], [0.01, 88.8]]), SR, { fsG: 58.1 });
  assert.equal(r.rpmSource, 'reading'); assert.equal(r.speed, undefined); near(r.oneXHz, 29.6, 0.1, '1x');
});

test('a strong 2x from a comb-found speed never counts toward the grade', () => {
  // Over the A/B edge (0.03 in/s for 15 HP): since Jan 1 2027 a strong 2x counts toward the grade only from there (level5).
  const x = sig([[0.008, 38.4], [0.04, 76.8], [0.005, 115.2], [0.01, 153.6]], { noise: 0.002 });
  const lim = V.limitsFor({ hp: 15 });
  for (const rpm of [undefined, 1780]) {
    const r = V.analyzeAuto(x, SR, { fsG: 58.1, rpm });
    assert.equal(r.speed && r.speed.by, 'comb', 'found from the comb (nameplate ' + rpm + ')');
    assert.equal(r.twoXoverOneX, null); assert.ok(r.twoXInferred > 3, 'the 2x is strong: ' + r.twoXInferred);
    assert.equal(V.level5(r.overall, r.twoXoverOneX, lim), 2, 'OKAY on the level alone');
    assert.ok(V.level5(r.overall, r.twoXInferred, lim) >= 3, 'it would have raised the grade');
  }
});

test('the bearing check does not use a comb-found speed (bearingRef, speedUsed)', () => {
  const r = V.analyzeAuto(sig(VFD), SR, { fsG: 58.1 });
  assert.equal(V.bearingRef(r), null); assert.equal(V.speedUsed(r).hz, null);
  assert.equal(V.bearingRef({ oneXHz: 29.6, rpmSource: 'reading' }), 29.6);
  assert.equal(V.speedUsed({ speed: { hz: 29.6, how: 'found' } }).hz, 29.6);
});

test('made-up bearing signals: still only the bearing pattern is called a bearing, with or without a nameplate', () => {
  const signals = require('./lib/bearing-signals.js')();
  for (const np of [true, false]) {
    const got = signals.filter(s => { const r = V.analyzeAuto(s.x, s.sr, { fsG: s.fsG, rpm: np ? s.rpm : undefined }); return V.bearingCheck(s.x, s.sr, s.fsG, V.bearingRef(r)).found; }).map(s => s.name);
    assert.deepEqual(got, ['outer race on VFD'], (np ? 'nameplate' : 'no nameplate') + ': ' + JSON.stringify(got));
  }
});

// ---------- the "can't tell" sentence ----------
test('cantTell: each reason in plain words, in order; nothing when nothing applies', () => {
  const ok = { mode: 'sensor', rpmSource: 'record', oneXHz: 29.6, seconds: 10 };
  assert.deepEqual(V.cantTellWhy(ok, { type: 'motor' }, {}), []); assert.equal(V.cantTell(ok, { type: 'motor' }, {}), '');
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'none', seconds: 10 }, {}, {}), ['speed']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'unclear', seconds: 10 }, {}, {}), ['speed']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'found', oneXHz: 38.4, speed: { hz: 38.4, how: 'found', by: 'comb' }, seconds: 10 }, {}, {}), []);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', ungraded: 'range', rpmSource: 'record', seconds: 10 }, {}, {}), ['range']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'found', speed: { hz: 7.5, how: 'found', by: 'comb' }, seconds: 10 }, {}, {}), ['range'], 'a speed under 10 Hz');
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'record', bearing: { v: 1, found: false, skip: 'hand' }, seconds: 10 }, {}, {}), ['hand']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'record', mount: 'hand-held', seconds: 10 }, {}, {}), ['hand']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'record', seconds: 10 }, {}, { mount: 'hand' }), ['hand']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'record', ungraded: 'clip', seconds: 10 }, {}, {}), ['clip']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'record', incomplete: true, seconds: 10 }, {}, {}), ['dropout']);
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'record', seconds: 3 }, {}, {}), ['short']);
  assert.deepEqual(V.cantTellWhy({ mode: 'mic', seconds: 10 }, { type: 'gear' }, {}), ['mic'], 'a phone mic reading says only that');
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', ungraded: 'mic', seconds: 10 }, {}, {}), ['mic']);
  assert.deepEqual(V.cantTellWhy(ok, { type: 'gear' }, {}), ['gear']);
  assert.deepEqual(V.cantTellWhy(ok, { type: 'cc_pump' }, {}), ['pump']);
  assert.deepEqual(V.cantTellWhy(ok, { type: 'frame_pump', vanes: 6 }, {}), [], 'a vane count on the machine');
  assert.deepEqual(V.cantTellWhy({ mode: 'sensor', rpmSource: 'none', notRunning: true, seconds: 10 }, {}, {}), [], 'not running: its own words');
  assert.equal(V.cantTell({ mode: 'sensor', rpmSource: 'unclear', mount: 'hand-held', seconds: 10 }, { type: 'vert_pump' }, {}),
    "Can't tell more from this reading: the running speed wasn't clear, so the pattern can't be read; the sensor was held by hand, so the bearing check was skipped; no impeller vane count on the machine, so vane pass isn't checked.");
  assert.equal(V.cantTell({ mode: 'sensor', ungraded: 'range', seconds: 10 }, {}, {}), "Can't tell more from this reading: the machine turns under 600 RPM, below this check's range.");
  assert.equal(V.cantTell({ mode: 'mic', seconds: 10 }, {}, {}), "Can't tell more from this reading: the phone mic hears sound, not vibration.");
});

// ---------- the three pages ----------
const { load, txt, sleep, waitFor, SEED, openPage } = require('./lib/route-page');
const twoCh = x => ({ sr: SR, x: x.map(v => v * 58.1 / 115.6), x2: x });   // the Digiducer's two channels: B is the signal, A is B / 1.99
const lead = x => { const b = new Float64Array(x.length + 0.6 * SR); b.set(x.subarray(x.length - 0.6 * SR)); b.set(x, 0.6 * SR); return b; };   // the route drops the first half second

test('route card: a comb-found speed says so in the details; an unclear speed gets the can\'t-tell sentence; the grade is the level alone', async () => {
  const seed = SEED(); Object.assign(seed.sites[0].machines[0], { rpm: 0, hp: 15 });
  const P = await load('', { store: seed });
  P.start();
  const p = await P.record(twoCh(lead(sig(VFD))), 'm1', 'a');
  assert.equal(p.vib.rpmSource, 'found'); assert.equal(p.vib.speed.by, 'comb');
  assert.equal(p.vib.level5, V.level5(p.vib.overall, null, V.limitsFor({ hp: 15 })));
  assert.match(txt(P.q('.rt-det')), /2304 RPM \(found from its harmonics\)/);
  assert.equal(P.q('[data-cant]'), null, 'nothing to say when the speed was found');
  P.w.close();
  const seed2 = SEED(); Object.assign(seed2.sites[0].machines[0], { rpm: 0, hp: 15 });
  const Q = await load('', { store: seed2 });
  Q.start();
  const q = await Q.record(twoCh(lead(sig(EITHER))), 'm1', 'a');
  assert.equal(q.vib.rpmSource, 'unclear');
  assert.match(txt(Q.q('[data-cant]')), /^Can't tell more from this reading: the running speed wasn't clear, so the pattern can't be read/);
  assert.match(txt(Q.q('.rt-det')), /running speed not clear from the recording/);
  Q.w.close();
});

// The vibration check page (as tests/vibration-input.test.js drives it): a two-channel recording through the page's own finish().
function rec2(x) { const a = x.map(v => v * 58.1 / 115.6); return { sr: SR, x: a, chs: [a, x] }; }
const vstore = m => ({ v: 1, migratedVib: true, current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Tech' }, vib: { mode: 'sensor', fsG: 115.6, probe: false },
  sites: [{ id: 's1', name: 'SAMPLE Plant (made up)', machines: [Object.assign({ id: 'm1', name: 'SAMPLE machine', log: [] }, m)] }] });
async function check(m, r) {
  const P = await openPage('app/vibration/index.html', '?m=m1', vstore(m)); P.$ = id => P.d.getElementById(id);
  P.$('res').hidden = true; P.w.finish(r, 'Digiducer 333D06 USB', null, null, null, true, null);
  await waitFor(() => !P.$('res').hidden, 15000, 'the result'); await sleep(30);
  const mm = JSON.parse(P.w.localStorage.getItem('ace-reliability-v1')).sites[0].machines[0];
  return { P, cant: P.$('rCant'), detail: P.$('rDetail').textContent, entry: mm.log.filter(e => !e.data.summary).pop() };
}

test('check page: a comb-found speed is named as such and kept with the reading; a gearbox with no tooth count gets the can\'t-tell sentence', async () => {
  const a = await check({ type: 'motor', hp: 15 }, rec2(sig(VFD)));
  assert.match(a.detail, /running speed 38\.4 Hz \(found in the recording from its harmonics; a tach reading confirms it\)/);
  assert.deepEqual(a.entry.data.speed, { hz: 38.4, how: 'found', by: 'comb' }, 'saved with the reading, so the report and the bearing catch-up know it');
  assert.ok(a.cant.hidden, 'nothing to say');
  a.P.w.close();
  const b = await check({ type: 'gear', hp: 15 }, rec2(sig(EITHER)));
  assert.ok(!b.cant.hidden);
  assert.equal(b.cant.textContent, "Can't tell more from this reading: the running speed wasn't clear, so the pattern can't be read; no gear tooth count on the machine, so gear mesh isn't checked.");
  b.P.w.close();
});

test('report: the appendix caption carries the can\'t-tell sentence (the phone-mic spot of the sample route) and a comb speed note', async () => {
  const src = fs.readFileSync(path.join(__dirname, 'report-points.test.js'), 'utf8');
  assert.ok(/function pointsTree/.test(src), 'the report fixture this test leans on');
  const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
  const ROOT = path.resolve(__dirname, '..'), BASE = 'http://localhost/ace/', DAY = 864e5, NOW = Date.now();
  const sample = require(path.join(ROOT, 'tools/vib-data-sample.js'));
  class Loader extends ResourceLoader { fetch(url) { if (!url.startsWith(BASE)) return Promise.resolve(Buffer.from('')); const p = path.join(ROOT, decodeURIComponent(new URL(url).pathname.slice('/ace/'.length)));
    if (/\.(png|jpg|webmanifest)$/.test(p)) return Promise.resolve(Buffer.from('')); return fs.promises.readFile(p); } }
  const p = sample.pointsSet(), site = p.sites[0], shift = NOW - 3 * DAY - site.routes[1].started;
  const mv = o => { if (o && typeof o === 'object') { if (typeof o.t === 'number') o.t += shift; if (typeof o.started === 'number') { o.started += shift; o.finished += shift; } } };
  site.routes.forEach(r => { mv(r); r.items.forEach(it => { mv(it); (it.points || []).forEach(q => mv(q.vib)); if (it.vib) mv(it.vib); }); });
  const fan = site.machines[0], run2 = site.routes[1], it2 = run2.items[0];
  fan.log = [{ t: it2.t, tool: 'route', status: it2.status, level: 3, text: 'Route check.' }];
  // Motor DE's point: its speed found from the comb (the note), Motor NDE: no speed (the sentence)
  const de = it2.points.find(q => q.spotId === 'de'), nde = it2.points.find(q => q.spotId === 'nde');
  Object.assign(de.vib, { rpmSource: 'found', speed: { hz: 38.4, how: 'found', by: 'comb' } });
  Object.assign(nde.vib, { rpmSource: 'none', seconds: 10 });
  const tree = { v: 1, current: { site: site.id }, settings: { who: 'Sample Tech' }, sites: [site] }, blobs = new Map(p.blobs);
  const vc = new VirtualConsole(), errors = []; vc.on('error', e => errors.push(String(e && e.stack || e)));
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'app/report/index.html'), 'utf8'), { url: BASE + 'app/report/index.html?site=' + site.id + '&run=' + run2.id, runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem('ace-reliability-v1', JSON.stringify(tree));
      w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      let real; Object.defineProperty(w, 'AceStore', { configurable: true, get: () => real, set: v => { real = v; v.blobs = { get: k => Promise.resolve(blobs.has(k) ? new w.Blob([blobs.get(k)], { type: 'audio/wav' }) : undefined), put: () => Promise.resolve(), del: () => Promise.resolve(), keys: () => Promise.resolve([...blobs.keys()]) }; } });
    } });
  await new Promise(r => dom.window.addEventListener('load', r)); await new Promise(r => setTimeout(r, 30));
  await dom.window.AceReportPage.charts();
  const caps = [...dom.window.document.querySelectorAll('#dataSec figure.rp-vc figcaption')].map(txt);
  const at = n => caps.find(c => c.includes(n)) || '';
  assert.match(at('Fan bearing'), /Can't tell more from this reading: the phone mic hears sound, not vibration\.$/, caps.join(' | '));
  assert.match(at('Motor NDE'), /Can't tell more from this reading: the running speed wasn't clear, so the pattern can't be read\.$/);
  assert.ok(!/Can't tell/.test(at('Motor DE')), 'nothing to say at Motor DE: ' + at('Motor DE'));
  dom.window.close();
});

run();
