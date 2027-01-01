/* The report with the PM route walked spot by spot (it.points), and the round-4 report fixes:
 * stored grades printed as stored (F4), five words on the route report (F5/C3), stopped machines never GOOD (F6), the reading's own time (F9),
 * missing HP said on page 1 (C2), dated grades and "recheck first" (C5), calm "check again sooner" (C6), limits in the appendix (C7),
 * "consistent with" (C8), time frames and trend (C9), job number, logo and long cards (C14), scale wording (A9).
 *   NODE_PATH=/tmp/cv/node_modules node tests/report-points.test.js
 * The route data is made by hand in the shape the route keeps (tools/vib-data-sample.js pointsSet); every reading is made up (SAMPLE).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const { test, run, assert } = require('./lib/harness');
const ROOT = path.resolve(__dirname, '..');
const AceVib = require(path.join(ROOT, 'app/route/vib.js'));
const sample = require(path.join(ROOT, 'tools/vib-data-sample.js'));
const BASE = 'http://localhost/ace/', KEY = 'ace-reliability-v1', DAY = 864e5, NOW = Date.now();
const WORDS = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];

class Loader extends ResourceLoader {
  fetch(url) {
    if (!url.startsWith(BASE)) return Promise.resolve(Buffer.from(''));
    const p = path.join(ROOT, decodeURIComponent(new URL(url).pathname.slice('/ace/'.length)));
    if (/\.(png|jpg|webmanifest)$/.test(p)) return Promise.resolve(Buffer.from(''));
    return fs.promises.readFile(p);
  }
}
async function open(query, tree, opts) {
  opts = opts || {};
  const errors = [], vc = new VirtualConsole();
  vc.on('error', e => errors.push(String(e && e.stack || e)));
  vc.on('jsdomError', e => { if (/Could not parse CSS/.test(e.message) && /@bottom-right/.test(String(e.detail || ''))) return; if (!/Could not load img|Not implemented/.test(e.message)) errors.push('jsdom: ' + e.message); });
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'app/report/index.html'), 'utf8'), { url: BASE + 'app/report/index.html' + query, runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem(KEY, JSON.stringify(tree));
      if (opts.ls) Object.entries(opts.ls).forEach(([k, v]) => w.localStorage.setItem(k, v));
      w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      const blobs = opts.blobs || new Map();
      let real; Object.defineProperty(w, 'AceStore', { configurable: true, get: () => real, set: v => { real = v; v.blobs = { get: k => Promise.resolve(blobs.has(k) ? new w.Blob([blobs.get(k)], { type: 'audio/wav' }) : undefined), put: () => Promise.resolve(), del: () => Promise.resolve() }; } });
    } });
  await new Promise(r => dom.window.addEventListener('load', r));
  await new Promise(r => setTimeout(r, 30));
  if (opts.charts) await dom.window.AceReportPage.charts();
  return { w: dom.window, d: dom.window.document, errors };
}
const txt = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const day = t => new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

// The per-spot sample, moved to "now" so its readings fall inside the last 12 months, with the history the route keeps for each item.
function pointsTree() {
  const p = sample.pointsSet(), site = p.sites[0], shift = NOW - 3 * DAY - site.routes[1].started;
  const mv = o => { if (o && typeof o === 'object') { if (typeof o.t === 'number') o.t += shift; if (typeof o.started === 'number') { o.started += shift; o.finished += shift; } } };
  site.routes.forEach(r => { mv(r); r.items.forEach(it => { mv(it); (it.points || []).forEach(q => mv(q.vib)); if (it.vib) mv(it.vib); }); });
  const fan = site.machines[0], [r1, r2] = site.routes, i1 = r1.items[0], i2 = r2.items[0];
  // What the route writes to the machine's history: the tech's status is the level (F4).
  fan.log = [{ t: i1.t, tool: 'route', status: i1.status, level: { OK: 1, WATCH: 3, ALERT: 5 }[i1.status], text: 'Route check.' }, { t: i2.t, tool: 'route', status: i2.status, level: { OK: 1, WATCH: 3, ALERT: 5 }[i2.status], text: 'Route check.' }];
  return { tree: { v: 1, current: { site: site.id }, settings: { who: 'Sample Tech' }, sites: [site] }, site, fan, p, shift };
}
// Build 3.4: the trend is the one rule (app/shared/trend.js), against the spot's usual (median of the last few earlier readings,
// at least 2). The sample has one earlier walk, so a made-up vibration check at Motor DE a month before it gives the spot a usual.
const olderCheck = (fan, r1) => fan.log.unshift({ t: r1.started - 30 * DAY, tool: 'vib', level: 2, text: 'SAMPLE check', data: { spot: 'de', mode: 'sensor', overall: 0.07, unit: 'in/s' } });

test('site report: one route row per spot, each printed with the grade stored with its reading; stopped and phone-mic readings get no grade (F4, F6)', async () => {
  const { tree, fan, p, site: s0 } = pointsTree(); olderCheck(fan, s0.routes[0]);
  const { d, errors } = await open('?site=' + tree.sites[0].id, tree);
  const rows = [...d.querySelectorAll('#condTable tbody tr')], fanRow = rows.find(r => r.dataset.id === fan.id), pumpRow = rows.find(r => r.dataset.id === 'sample-standby');
  assert.equal(fanRow.dataset.level, '3', 'the machine level is the tech\'s status (WATCH IT), from its history');
  assert.equal(pumpRow.dataset.level, '0', 'stopped pump: NOT CHECKED, never GOOD');
  assert.match(txt(pumpRow), /Not checked: Not running\./);
  const card = [...d.querySelectorAll('#detailSec .rp-m')].find(c => txt(c.querySelector('h3')) === fan.name);
  const route = [...card.querySelectorAll('tr[data-route]')];
  assert.deepEqual(route.map(r => r.dataset.spot), ['de', 'nde'], 'one row per graded route spot; the phone-mic spot has none');
  assert.deepEqual([...card.querySelectorAll('.rp-spots tbody tr:not([data-route])')].map(r => txt(r.cells[0])), ['Fan bearing'], 'spots read on the route are not listed again as "Not checked yet"');
  const de = route[0], want = p.expect.de;
  assert.equal(txt(de.cells[0]), 'Motor DE, PM route');
  assert.equal(txt(de.querySelector('.rb')), WORDS[want.level5], 'printed grade = stored grade');
  assert.equal(txt(de.querySelector('.rb')), 'FIX SOON');
  assert.equal(parseFloat(txt(de.cells[2])), +want.overall.toFixed(3));
  // Last visit: the run before, with the trend against this spot's usual (was "up" at 10% over the last visit; now the one rule).
  assert.match(txt(de.cells[3]), /^0\.071 on .*\u2191 Up \d+% from this spot's usual \(about 0\.07\d in\/s\)$/, 'last visit: the same spot on the run before: ' + txt(de.cells[3]));
  assert.equal(txt(route[1].querySelector('.rb')), WORDS[p.expect.nde.level5]);
  assert.ok(!/ISO|Limits for this machine/.test(txt(card)), 'no limits on the card');
  assert.ok(d.querySelector('#limTable tr[data-id="' + fan.id + '"]'), 'limits for the fan in the appendix');
  assert.deepEqual(errors, []);
});

test('the reading\'s own time is printed (vib.t), not the time the status was changed (F9)', async () => {
  const { tree, site, fan } = pointsTree(), it = site.routes[1].items[0];
  it.t = NOW - 1 * DAY;   // the status was tapped again two days after the readings
  const { d } = await open('?site=' + site.id, tree), card = [...d.querySelectorAll('#detailSec .rp-m')].find(c => txt(c.querySelector('h3')) === fan.name);
  const de = card.querySelector('tr[data-route][data-spot="de"]');
  assert.equal(txt(de.cells[4]), day(it.points[0].vib.t), 'checked on the day of the reading');
});

test('run report: five words, the tech\'s band; spot table with stored grades, meter readings and last visit (F5, C3)', async () => {
  const { tree, site, fan, p } = pointsTree(), run2 = site.routes[1]; olderCheck(fan, site.routes[0]);
  const { d, errors } = await open('?site=' + site.id + '&run=' + run2.id, tree);
  const rows = [...d.querySelectorAll('#runTable tbody tr')];
  assert.equal(rows[0].dataset.status, 'WATCH'); assert.equal(txt(rows[0].querySelector('.rb')), 'FIX SOON', 'a WATCH with a FIX SOON reading prints FIX SOON, not WATCH IT');
  assert.match(txt(rows[0]), /Vibration Motor DE 0\.152 in\/s FIX SOON · Motor NDE 0\.091 in\/s OKAY · Fan bearing not graded: phone mic, not the sensor/);
  assert.equal(txt(rows[1].querySelector('.rb')), 'NOT CHECKED');
  const counts = Object.fromEntries([...d.querySelectorAll('.rp-counts div')].map(x => [txt(x.querySelector('span')), +txt(x.querySelector('b'))]));
  assert.equal(counts['FIX SOON'], 1); assert.equal(counts['WATCH IT'], 0); assert.equal(counts['NOT CHECKED'], 1);
  const act = d.querySelector('#actTable tbody tr');
  assert.match(txt(act), /FIX SOON/); assert.match(txt(act), /Within 30 days, sooner if an outage comes first/);
  // The why is the one trend rule's words (was "up about 2.1x since" the last visit).
  assert.match(txt(act.querySelector('.rp-why')), /^Up \d+% from this spot's usual \(about 0\.07\d in\/s\)$/, 'short why: the trend at the spot behind the grade: ' + txt(act.querySelector('.rp-why')));
  const card = d.querySelector('#detailSec .rp-m'), pts = [...card.querySelectorAll('.rp-pts tbody tr')];
  assert.deepEqual(pts.map(r => r.dataset.spot), ['de', 'nde', 'fan']);
  assert.equal(txt(pts[0].querySelector('.rb')), WORDS[p.expect.de.level5]); assert.equal(txt(pts[1].querySelector('.rb')), WORDS[p.expect.nde.level5]);
  assert.ok(!pts[2].querySelector('.rb') && /Not graded: phone mic, not the sensor/.test(txt(pts[2])), 'phone-mic spot: not graded');
  assert.match(txt(pts[0].cells[3]), /^0\.16 in\/s \(SAMPLE handheld meter, Motor DE H\)$/, 'meter reading beside each spot');
  // Build 3.4: the arrow carries the one trend rule's words.
  assert.match(txt(pts[0].cells[4]), /^0\.071 on .*\u2191 Up \d+% from this spot's usual \(about 0\.07\d in\/s\)$/);
  assert.equal(card.querySelector('.hd .rb').textContent, 'FIX SOON');
  assert.ok(!/ISO|Limits for this machine|times the 1x/.test(txt(card)));
  assert.ok(d.querySelector('#limTable tr[data-id="' + fan.id + '"]') && !d.querySelector('#limTable tr[data-id="sample-standby"]'), 'appendix limits: the graded machine only');
  assert.deepEqual(errors, []);
});

test('run report charts: one small spectrum per spot on the card and every spot in the appendix; the job number prints at the top and in the footer (C14)', async () => {
  const { tree, site, p } = pointsTree(), run2 = site.routes[1], blobs = new Map(p.blobs);
  // The sample's keys carry the original times; the moved readings still point at the same keys.
  const { d, w, errors } = await open('?site=' + site.id + '&run=' + run2.id, tree, { blobs, charts: true });
  const card = d.querySelector('#detailSec .rp-m'), caps = [...card.querySelectorAll('figure.rp-vc figcaption')].map(txt);
  assert.equal(caps.length, 3, 'three spots, three small spectra: ' + caps.join(' | '));
  assert.match(caps[0], /^Motor DE · /);
  const fan = [...card.querySelectorAll('figure.rp-vc')].find(f => /^Fan bearing/.test(txt(f.querySelector('figcaption'))));
  assert.equal(fan.dataset.mode, 'mic', 'the phone-mic spot draws as sound');
  const appx = [...d.querySelectorAll('#dataSec figure.rp-vc figcaption')].map(txt);
  assert.ok(appx.length === 3 && appx.every(c => /SAMPLE Fan 40 HP/.test(c)), 'appendix: every spot of the checked machine (not the stopped pump)');
  // Job number (optional): typed once per report, on page 1 and in every page's footer; the PDF name starts with it.
  const job = d.getElementById('job'); assert.equal(job.value, '');
  assert.ok(d.getElementById('jobRow').hidden, 'no job number: nothing printed');
  assert.match(d.getElementById('rp-page').textContent, /@bottom-left \{ content: "Ace Electric/);
  job.value = 'FR1234'; job.dispatchEvent(new w.Event('input'));
  assert.ok(!d.getElementById('jobRow').hidden && txt(d.getElementById('jobOut')) === 'FR1234' && /^Job number/.test(txt(d.getElementById('jobRow'))));
  assert.match(d.getElementById('rp-page').textContent, /@bottom-left \{ content: "Job FR1234  ·  Ace Electric/);
  assert.match(d.getElementById('rp-page').textContent, /@top-right \{[^}]*ace-logo(-trim)?\.png/, 'running header logo');   // round 4: the trimmed logo
  assert.match(d.getElementById('rp-page').textContent, /@page :first \{ @top-right \{ content: none/, 'not on page 1, which has its own logo');
  assert.equal(JSON.parse(w.localStorage.getItem('ace-report-job-v1'))['run:' + run2.id], 'FR1234');
  w.dispatchEvent(new w.Event('beforeprint')); assert.match(d.title, /^ACE_FR1234_/); w.dispatchEvent(new w.Event('afterprint'));
  job.value = 'A"b\\c'; job.dispatchEvent(new w.Event('input'));
  assert.match(d.getElementById('rp-page').textContent, /content: "Job Abc  ·/, 'quotes and backslashes never break the page CSS');
  assert.deepEqual(errors, []);
});

test('older route data (one it.vib per machine) still prints as before, with its grade worked out on the machine\'s limits', async () => {
  const { tree, site } = pointsTree();
  site.routes.forEach(r => r.items.forEach(it => { delete it.points; if (it.vib) { delete it.vib.level5; delete it.vib.t; } }));
  const { d, errors } = await open('?site=' + site.id, tree);
  const card = [...d.querySelectorAll('#detailSec .rp-m')][0], rows = [...card.querySelectorAll('tr[data-route]')];
  assert.equal(rows.length, 1); assert.equal(txt(rows[0].cells[0]), 'PM route, SAMPLE glass plant route');
  const v = site.routes[1].items[0].vib;
  assert.equal(txt(rows[0].querySelector('.rb')), WORDS[AceVib.level5(v.overall, v.twoXoverOneX, AceVib.limitsFor(site.machines[0]))]);
  const r = await open('?site=' + site.id + '&run=' + site.routes[1].id, tree);
  assert.match(txt(r.d.querySelector('#detailSec .rp-m')), /Vibration\s*0\.152 in\/s rms overall, largest peak about 29\.7 Hz FIX SOON/);
  assert.match(txt(r.d.querySelector('#detailSec .rp-m')), /Meter reading\s*0\.16 in\/s \(SAMPLE handheld meter, Motor DE H\)/);
  assert.deepEqual(errors.concat(r.errors), []);
});

test('stopped machine on an older route (it.vib notRunning, status NC) never shows GOOD on the site or machine report (F6)', async () => {
  const tree = { v: 1, current: { site: 'p' }, settings: {}, sites: [{ id: 'p', name: 'SAMPLE', machines: [{ id: 'm', name: 'SAMPLE pump', type: 'cc_pump', hp: 10, log: [] }],
    routes: [{ id: 'r', name: 'Walk', started: NOW - DAY, finished: NOW - DAY + 3e6, items: [{ machineId: 'm', status: 'NC', ncReason: 'Not running', t: NOW - DAY, vib: { overall: 0.004, notRunning: true, t: NOW - DAY } }] }] }] };
  const a = await open('?site=p', tree), b = await open('?m=m', tree);
  assert.ok(!/GOOD/.test(txt(a.d.querySelector('#condTable tbody tr'))), 'site report row: ' + txt(a.d.querySelector('#condTable tbody tr')));
  assert.ok(!b.d.querySelector('tr[data-route]') && !/0\.004/.test(txt(b.d.getElementById('report'))), 'machine report: no graded route row for the stopped reading');
});

test('page 1: missing HP said on the row, dated grades and "recheck first", trend in the action list, calm "check again sooner" (C2, C5, C6, C9)', async () => {
  // Two earlier readings at the same level, so the spot has a usual for the one trend rule (Build 3.4 needs at least 2).
  const sp = (id, name, prevT, prev, t, v, lv) => ({ id, name, hist: [{ t: prevT - 30 * DAY, level: 1, mode: 'sensor', val: prev }, { t: prevT, level: 1, mode: 'sensor', val: prev }, { t, level: lv, mode: 'sensor', val: v }], last: { t, level: lv, mode: 'sensor', val: v } });
  const tree = { v: 1, current: { site: 'p' }, settings: {}, sites: [{ id: 'p', name: 'SAMPLE', machines: [
    { id: 'nohp', name: 'SAMPLE no-HP fan', type: 'dd_fan', spots: [sp('de', 'Drive end', NOW - 40 * DAY, 0.05, NOW - 2 * DAY, 0.15, 4)],
      log: [{ t: NOW - 2 * DAY, tool: 'vib', level: 4, text: 'Drive end: 91% of the shaking is at running speed (29.7 Hz). That\'s 3 times higher than 0.050.', data: { spot: 'de', mode: 'sensor', value: 0.15 } }] },
    { id: 'old', name: 'SAMPLE old reading', type: 'motor', hp: 50, spots: [sp('de', 'Drive end', NOW - 260 * DAY, 0.1, NOW - 200 * DAY, 0.2, 5)],
      log: [{ t: NOW - 200 * DAY, tool: 'vib', level: 5, text: 'Drive end: very high.', data: { spot: 'de', mode: 'sensor', value: 0.2 } }] },
    { id: 'tick', name: 'SAMPLE ticking motor', type: 'motor', hp: 30, spots: [], log: [{ t: NOW - DAY, tool: 'vib', level: 1, text: 'It hears sharp, repeating impacts (knock score 7; a smooth machine is about 3).', data: { spot: 'main', mode: 'sensor', value: 0.03, knock: 7 } }] },
    { id: 'calm', name: 'SAMPLE calm motor', type: 'motor', hp: 30, spots: [], log: [{ t: NOW - DAY, tool: 'vib', level: 1, text: 'Smooth.', data: { spot: 'main', mode: 'sensor', value: 0.03, knock: 3 } }] }
  ] }] };
  const { d, errors } = await open('?site=p', tree), row = id => d.querySelector(`#condTable tr[data-id="${id}"]`);
  assert.match(txt(row('nohp').querySelector('.finding')), /Size \(HP\) not set, so this may read high\. Add HP\./, 'C2 on page 1');
  assert.ok(!/Size \(HP\)/.test(txt(row('old'))), 'machines with HP: no note');
  assert.match(txt(row('old').cells[2]), /over 6 months old: recheck first/, 'C5: a grade from an old reading says recheck first');
  assert.ok(!/recheck first/.test(txt(row('nohp'))));
  const act = [...d.querySelectorAll('#actTable tbody tr')], aOld = act.find(r => /old reading/.test(txt(r))), aNo = act.find(r => /no-HP/.test(txt(r)));
  assert.match(txt(aOld), new RegExp(day(NOW - 200 * DAY).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '.*over 6 months old: recheck first'), 'action list: dated, recheck first');
  assert.equal(txt(aNo.querySelector('.rp-why')), "Up 200% from this spot's usual (about 0.050 in/s)", 'action list: why (the one trend rule): ' + txt(aNo.querySelector('.rp-why')));
  assert.match(txt(row('nohp').querySelector('.finding')), /^Drive end: Most of the shaking is at running speed\./, 'plain finding');
  assert.equal(txt(row('tick').querySelector('.finding')), 'Running normally at the last check. Check again sooner than usual.', 'C6: calm reading with ticks says check again sooner, no cause');
  assert.equal(txt(row('calm').querySelector('.finding')), 'Running normally at the last check.');
  assert.match(txt(d.querySelector('.rp-recs')), /SAMPLE ticking motor: check again sooner than usual\./);
  assert.ok(!/impact|bearing/i.test(txt(row('tick'))), 'no cause named');
  const card = [...d.querySelectorAll('#detailSec .rp-m')].find(c => /old reading/.test(txt(c.querySelector('h3'))));
  assert.match(txt(card), /Vibration check, .*\(over 6 months old: recheck first\)/, 'card: the reading behind the grade is dated and marked');
  const m = await open('?m=tick', tree);
  assert.match(txt(m.d.querySelector('.rp-sec')), /Check again sooner than usual\./);
  assert.deepEqual(errors.concat(m.errors), []);
});

test('a card with more than 8 spots may break across pages; others stay on one page (C14)', async () => {
  const spots = n => Array.from({ length: n }, (_, i) => ({ id: 's' + i, name: 'Spot ' + (i + 1), last: { t: NOW - DAY, level: i ? 1 : 5, mode: 'sensor', val: i ? 0.02 : 0.3 } }));
  const mk = (id, n) => ({ id, name: 'SAMPLE ' + id, type: 'motor', hp: 30, spots: spots(n), log: [{ t: NOW - DAY, tool: 'vib', level: 5, text: 'Very high.', data: { spot: 's0', mode: 'sensor', value: 0.3 } }] });
  const tree = { v: 1, current: { site: 'p' }, settings: {}, sites: [{ id: 'p', name: 'SAMPLE', machines: [mk('long', 9), mk('short', 8)] }] };
  const { d } = await open('?site=p', tree), card = n => [...d.querySelectorAll('#detailSec .rp-m')].find(c => txt(c.querySelector('h3')) === 'SAMPLE ' + n);
  assert.ok(card('long').classList.contains('rp-m-long') && !card('short').classList.contains('rp-m-long'));
  const css = [...d.querySelectorAll('style')].map(s => s.textContent).join('');
  assert.match(css, /@media print \{[^@]*\.rp-m\.rp-m-long \{ break-inside: auto; \}/);
  assert.ok(!/Download the data|own report shows/.test(txt(d.getElementById('report'))), 'paper copy names no app buttons');
});

test('scale wording follows why the scale was not confirmed (A9)', async () => {
  const mk = (id, input, extra) => ({ id, name: 'SAMPLE ' + id, type: 'motor', hp: 30, spots: [], log: [{ t: NOW - DAY, tool: 'vib', level: 5, text: 'Very high.', data: Object.assign({ spot: 'main', mode: 'sensor', value: 0.3, scale: 'none', input }, extra || {}) }] });
  const tree = { v: 1, current: { site: 'p' }, settings: {}, sites: [{ id: 'p', name: 'SAMPLE', machines: [mk('one', { channels: 1, used: 'mono' }), mk('two', { channels: 2, used: 'mono' }), mk('mis', { channels: 2, used: 'mono' }, { scaleWhy: 'mismatch' }), mk('none', null)] }] };
  const { d } = await open('?site=p', tree), note = n => txt([...d.querySelectorAll('#detailSec .rp-m')].find(c => txt(c.querySelector('h3')) === 'SAMPLE ' + n).querySelector('.rp-foot-note'));
  assert.match(note('one'), /the phone passed only one of the sensor's two channels/);
  assert.match(note('two'), /the two channels could not be told apart/); assert.ok(!/one of the sensor/.test(note('two')), 'two channels in: never "one channel"');
  assert.match(note('mis'), /the two channels did not match the sensor's pattern/);
  assert.match(note('none'), /the sensor's two channels could not be told apart/);
});


// ---------- round 5 ----------
test('E1: spots with only a handheld meter reading show their meter number on the run report (results line and spot table), with no grade', async () => {
  const { tree, site } = pointsTree(), run1 = site.routes[0], run2 = site.routes[1];
  const a = await open('?site=' + site.id + '&run=' + run1.id, tree);
  assert.match(txt(a.d.querySelector('#runTable tbody tr')), /Vibration Motor DE 0\.071 in\/s OKAY · Motor NDE 0\.051 in\/s GOOD · Fan bearing meter 0\.03 in\/s/);
  // Flagged item walked with the meter at one spot only: that spot has its own row in the findings table.
  const fanItem = run2.items[0]; fanItem.points.push({ spotId: 'extra', spot: 'Fan outboard', meter: { val: 0.22, unit: 'in/s', tool: 'Betavib LT', point: 'Fan OB H' } });
  const b = await open('?site=' + site.id + '&run=' + run2.id, tree);
  const row = b.d.querySelector('#detailSec .rp-pts tr[data-spot="extra"]');
  assert.ok(row && row.dataset.meterOnly === '1' && !row.querySelector('.rb'), 'meter-only row, no grade');
  assert.deepEqual([...row.cells].map(txt), ["Fan outboard", "Meter only", "", "0.22 in/s (Betavib LT, Fan OB H)", ""]);
  assert.equal(txt(b.d.querySelector('#runTable tbody tr .rb')), 'FIX SOON', 'the grade is unchanged by a meter reading');
  // An older item with the meter reading only (no it.vib, no points), flagged by the tech.
  const pump = site.machines[1]; run2.items[1] = { machineId: pump.id, status: 'WATCH', t: run2.started + 300e3, notes: 'Noisy.', readings: {}, meter: { val: 0.31, unit: 'in/s', tool: 'Betavib LT', point: 'Pump DE' } };
  const c = await open('?site=' + site.id + '&run=' + run2.id, tree), card = [...c.d.querySelectorAll('#detailSec .rp-m')].find(x => /Standby pump/.test(txt(x.querySelector('h3'))));
  assert.match(txt(card), /Meter reading\s*0\.31 in\/s \(Betavib LT, Pump DE\)/);
  assert.match(txt([...c.d.querySelectorAll('#runTable tbody tr')].find(x => /Standby pump/.test(txt(x)))), /Vibration meter 0\.31 in\/s/);
  assert.deepEqual(a.errors.concat(b.errors, c.errors), []);
});
test('E6: a machine walked and marked Not running is "Last checked" on that walk, not "Never"', async () => {
  const { tree, site } = pointsTree(), stop = site.routes[1].items[1];
  const a = await open('?site=' + site.id, tree), row = a.d.querySelector('#condTable tr[data-id="sample-standby"]');
  assert.equal(txt(row.cells[3]), day(stop.t), 'last checked: the walk that found it stopped');
  assert.match(txt(row.cells[4]), /Not checked: Not running\./);
  const m = await open('?m=sample-standby', tree), sum = txt(m.d.querySelector('.rp-sec'));
  assert.match(sum, /because it was not running when it was last walked on the PM route\. Last checked: /);
  assert.ok(!/no check in the last 12 months|Never/.test(sum), sum);
  // Not reached is not a look.
  stop.ncReason = 'Not reached'; stop.points = [];
  const b = await open('?site=' + site.id, tree);
  assert.equal(txt(b.d.querySelector('#condTable tr[data-id="sample-standby"]').cells[3]), 'Never');
  assert.deepEqual(a.errors.concat(m.errors, b.errors), []);
});
test('E2 + round 6: a route reading graded before an HP change is graded again on the HP the machine has now before the report shows it', async () => {
  // (Round 5 printed the old grade with a note; round 6 grades readings left on old limits again before any report or ZIP is built.)
  const { tree, site, fan } = pointsTree(); fan.hp = 500;
  const { d, w, errors } = await open('?site=' + site.id + '&run=' + site.routes[1].id, tree), row = d.querySelector('#limTable tr[data-id="' + fan.id + '"]');
  assert.match(txt(row), /Over 400 HP/);
  assert.ok(!d.querySelector('#limTable .rp-limold'), 'nothing is left on the old limits, so no note');
  const it = JSON.parse(w.localStorage.getItem(KEY)).sites[0].routes[1].items.find(i => i.machineId === fan.id), big = AceVib.limitsFor({ hp: 500 });
  const graded = it.points.filter(q => q.vib && q.vib.level5 > 0);
  assert.ok(graded.length >= 2);
  graded.forEach(q => { assert.equal(q.vib.limits, big.key, 'stored with the limits it is graded on'); assert.equal(q.vib.level5, AceVib.level5(q.vib.overall, q.vib.twoXoverOneX, big)); });
  const worst = Math.max(...graded.map(q => q.vib.level5));
  assert.match(txt(d.querySelector('#runTable tbody')), new RegExp(WORDS[worst]), 'printed grade = the grade on the HP it has now');
  fan.hp = 40; const b = await open('?site=' + site.id + '&run=' + site.routes[1].id, tree);
  assert.ok(!b.d.querySelector('#limTable .rp-limold'), 'no note when the class is the same');
  assert.deepEqual(errors.concat(b.errors), []);
});

run();
