// Tests for app/report/index.html (printable condition report).
// Run: NODE_PATH=path/to/node_modules node tests/report.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'http://localhost/ace/';
const KEY = 'ace-reliability-v1';
const DAY = 864e5, NOW = Date.now();

class Loader extends ResourceLoader {
  fetch(url) {
    if (!url.startsWith(BASE)) return Promise.resolve(Buffer.from(''));
    const p = path.join(ROOT, decodeURIComponent(new URL(url).pathname.slice('/ace/'.length)));
    if (/\.(png|jpg|webmanifest)$/.test(p)) return Promise.resolve(Buffer.from(''));
    return fs.promises.readFile(p);
  }
}

// The running cost exactly as app/cost saves it: { annual, monthly, kwh, kw, inputs, t }.
function costSaved(inputs) {
  const kw = inputs.hp * 0.746 * (inputs.load / 100) / (inputs.eff / 100), kwh = kw * inputs.hoursPerDay * inputs.daysPerWeek * 365 / 7, annual = Math.round(kwh * inputs.rate);
  return { annual, monthly: Math.round(annual / 12), kwh: Math.round(kwh), kw: Math.round(kw * 100) / 100, inputs, t: NOW - 10 * DAY };
}
// Made-up demo plant.
function data() {
  const log = (lv, tool, text, ago, extra) => Object.assign({ t: NOW - ago * DAY, tool, level: lv, text }, extra || {});
  return {
    v: 1, current: { site: 'plant' }, settings: { mail: 'x@example.com', who: 'Pat Tech', company: 'Demo Foods', phone: '555-0100' },
    sites: [{
      id: 'plant', name: 'North Plant', customer: 'Demo Foods Co.', address: '100 Demo Way, Sampletown',
      machines: [
        { id: 'm-good', name: 'Air Handler 1', type: 'dd_fan', log: [log(1, 'vib', 'Strong 2x points to misalignment (should not print)', 3, { data: { overall: 0.031 } })], spots: [{ id: 'main', name: 'Motor', last: { t: NOW - 3 * DAY, level: 1, mode: 'sensor', val: 0.031 } }] },
        { id: 'm-call', name: 'Boiler Feed Pump 2', tag: 'P-102', type: 'cc_pump', hp: 25, rpm: 3550, log: [log(5, 'vib', 'Overall 0.32 in/s, consistent with a bearing defect at the pump end.', 1)],
          spots: [{ id: 'main', name: 'Motor', last: { t: NOW - DAY, level: 5, mode: 'sensor', val: 0.32 } }] },
        { id: 'm-okay', name: 'Cooling Tower Fan', type: 'belt_fan', log: [log(2, 'route', 'Belt looks worn, possible sheave misalignment (should not print)', 5, { status: 'OK' })] },
        { id: 'm-watch', name: 'Compressor 1', type: 'comp', hp: 50, hoursPerDay: 16, daysPerWeek: 5, cost: costSaved({ hp: 50, rpm: 1800, hoursPerDay: 16, daysPerWeek: 5, load: 75, eff: 94.5, effAuto: false, rate: 0.18 }),
          log: [log(3, 'route', 'Bearing temperature 20 F above last month.', 2, { status: 'WATCH' })] },
        { id: 'm-fix', name: 'Mixer Gearbox', type: 'gear', log: [log(4, 'vib', 'High 1x running speed, consistent with imbalance.', 4, { data: { mode: 'mic' } })] },
        { id: 'm-new', name: 'Spare Pump', type: 'frame_pump', log: [] }
      ],
      routes: [{ id: 'r1', name: 'Monthly walk', runs: [{
        id: 'run1', name: 'Monthly walk', started: NOW - DAY, finished: NOW - DAY + 40 * 60000, by: 'Pat Tech',
        items: [
          { machineId: 'm-good', status: 'OK', notes: 'Loose guard, could be misalignment later', t: NOW - DAY },
          { machineId: 'm-call', status: 'ALERT', notes: 'Grinding noise at pump end. Hot to touch.', readings: { tempF: 180, amps: '31.2' }, vib: { overall: 0.32, peakHz: 59 }, photos: ['ph1', 'ph-missing'], t: NOW - DAY + 600000 },
          { machineId: 'm-new', status: 'NC', reason: 'Locked out', t: NOW - DAY + 900000 },
          { machineId: 'm-watch', status: 'WATCH', notes: 'Warm bearing.', readings: [{ label: 'Bearing temp', value: 160, unit: 'F' }], t: NOW - DAY + 1200000 }
        ] }] }]
    }, { id: 'empty', name: 'East Yard', machines: [] }]
  };
}

let failures = 0, passes = 0;
function ok(cond, msg) { if (cond) { passes++; console.log('  ok  ' + msg); } else { failures++; console.log('  FAIL ' + msg); } }

async function open(query, opts) {
  opts = opts || {};
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', e => errors.push(String(e && e.stack || e)));
  vc.on('jsdomError', e => {
    // jsdom's CSS parser doesn't know @page margin boxes (page numbers); real browsers do. That block is kept separate on purpose.
    if (/Could not parse CSS/.test(e.message) && /@bottom-right/.test(String(e.detail || ''))) return;
    if (!/Could not load img|Not implemented: (navigation|window\.print)/.test(e.message)) errors.push('jsdom: ' + e.message);
  });
  const html = fs.readFileSync(path.join(ROOT, 'app/report/index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: BASE + 'app/report/index.html' + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem(KEY, JSON.stringify(opts.data || data()));
      if (opts.notes) w.localStorage.setItem('ace-report-notes-v1', JSON.stringify(opts.notes));
      w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      // Stub the IndexedDB file store: ph1 exists, everything else is missing.
      let real;
      Object.defineProperty(w, 'AceStore', { configurable: true, get: () => real, set: v => {
        real = v; v.blobs = { get: k => Promise.resolve(k === 'ph1' ? new w.Blob(['x'], { type: 'image/jpeg' }) : undefined), put: () => Promise.resolve(), del: () => Promise.resolve() };
      } });
    }
  });
  await new Promise(r => dom.window.addEventListener('load', r));
  await new Promise(r => setTimeout(r, 50));
  return { dom, w: dom.window, d: dom.window.document, errors };
}
const txt = el => el ? el.textContent.replace(/\s+/g, ' ').trim() : '';

(async () => {
  console.log('Site report');
  {
    const { w, d, errors } = await open('?site=plant');
    const rep = d.getElementById('report');
    ok(txt(rep).includes('Machine Condition Report') && txt(rep).includes('North Plant') && txt(rep).includes('Demo Foods Co.'), 'header shows title, site and customer');
    ok(txt(rep).includes('Pat Tech, Demo Foods'), 'prepared by comes from settings');
    ok(txt(rep).includes('(209) 464-6428'), 'Ace contact shown');
    const levels = [...d.querySelectorAll('#condTable tbody tr')].map(r => +r.dataset.level);
    ok(JSON.stringify(levels) === JSON.stringify([5, 4, 3, 2, 1, 0]), 'condition table is worst first: ' + levels.join(','));
    const rows = [...d.querySelectorAll('#condTable tbody tr')];
    const calmRows = rows.filter(r => r.dataset.level === '1' || r.dataset.level === '2');
    ok(calmRows.every(r => !/misalign|sheave|worn|should not print/i.test(txt(r))), 'GOOD/OKAY rows carry no cause text');
    ok(!/should not print/.test(txt(rep)), 'no GOOD/OKAY cause text anywhere in the report');
    ok(txt(rows[0]).includes('consistent with a bearing defect'), 'CALL ACE row shows its finding');
    const det = d.getElementById('detailSec');
    ok(det && det.classList.contains('pb'), 'detail section starts a new printed page');
    const cards = det ? [...det.querySelectorAll('.rp-m h3')].map(txt) : [];
    ok(JSON.stringify(cards) === JSON.stringify(['Boiler Feed Pump 2', 'Mixer Gearbox', 'Compressor 1']), 'details only for WATCH IT and up, worst first: ' + cards.join(' | '));
    ok(/What to check/.test(txt(det)) && /Call Ace at \(209\) 464-6428/.test(txt(det)), 'detail has what to check and Ace next step');
    ok(/phone mic screening/i.test(txt(det)), 'phone mic result is labeled as sound, not vibration');
    ok(txt(d.getElementById('calmList')).includes('Air Handler 1') && txt(d.getElementById('calmList')).includes('Cooling Tower Fan'), 'GOOD/OKAY machines listed calmly');
    ok(/Not checked recently: Spare Pump/.test(txt(rep)), 'not checked machine listed');
    ok(/Running cost/.test(txt(rep)) && /\$\d/.test(txt(d.querySelector('.rp-cost'))), 'running cost summary from cost data');
    ok(/Needs attention: Boiler Feed Pump 2 \(CALL ACE\), Mixer Gearbox \(FIX SOON\), Compressor 1 \(WATCH IT\)/.test(txt(rep)), 'executive summary names machines needing action');
    ok(/Reviewed by/.test(txt(rep)) && /Recommended actions/.test(txt(rep)), 'sign-off and recommended actions present');
    const nums = [...d.querySelectorAll('#report .rp-sec:not([hidden]) h2 .n')].map(txt);
    ok(nums.join(',') === nums.map((_, i) => i + 1).join(','), 'sections numbered in order: ' + nums.join(','));
    ok(!/[\u2013\u2014]/.test(txt(rep)), 'no dashes as punctuation in report text');
    ok(d.getElementById('notesSec').hidden === true, 'notes section hidden while empty');
    // notes box prints
    const ta = d.getElementById('notes');
    ta.value = 'Pump 2 parts are on order.';
    ta.dispatchEvent(new w.Event('input'));
    const ns = d.getElementById('notesSec');
    ok(!ns.hidden && txt(d.getElementById('notesOut')) === 'Pump 2 parts are on order.' && ns.closest('#report') && !ns.closest('.no-print'), 'notes box text appears in the printed report');
    ok(d.getElementById('notesCard').classList.contains('no-print'), 'notes editor itself is screen only');
    ok(JSON.parse(w.localStorage.getItem('ace-report-notes-v1'))['site:plant'] === 'Pump 2 parts are on order.', 'notes saved on the phone');
    ok(txt(ns.querySelector('.n')) === '2', 'notes become numbered section 2');
    const css = [...d.querySelectorAll('style')].map(s => s.textContent).join('');
    ok(/size:\s*letter/.test(css) && /counter\(pages\)/.test(css) && /break-before:\s*page/.test(css), 'print CSS: letter, page numbers, page breaks');
    ok(d.querySelector('.rp-tools').classList.contains('no-print'), 'toolbar not printed');
    ok(d.querySelector('script[data-page="report"][data-title="Report"]'), 'shell uses data-page report');
    w.dispatchEvent(new w.Event('beforeprint'));
    ok(/^ACE_Demo_Foods_Co_Condition_Report_\d{4}-\d{2}-\d{2}$/.test(d.title), 'PDF file name set before print: ' + d.title);
    w.dispatchEvent(new w.Event('afterprint'));
    ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  }

  console.log('Default site and empty site');
  {
    const { d, errors } = await open('');
    ok(txt(d.getElementById('report')).includes('North Plant'), 'no query uses the current site');
    const e = await open('?site=empty');
    ok(/No machines are saved for East Yard/.test(txt(e.d.getElementById('report'))), 'empty site explains what to do');
    ok(errors.length === 0 && e.errors.length === 0, 'no console errors');
  }

  console.log('Missing records');
  {
    const a = await open('?site=nope');
    ok(/Site not found/.test(txt(a.d.getElementById('report'))) && a.d.getElementById('print').disabled, 'missing site shows a clear message and disables print');
    const b = await open('?m=nope');
    ok(/Machine not found/.test(txt(b.d.getElementById('report'))), 'missing machine shows a clear message');
    const c = await open('?site=plant&run=nope');
    ok(/Route run not found/.test(txt(c.d.getElementById('report'))), 'missing run shows a clear message');
    ok(!a.errors.length && !b.errors.length && !c.errors.length, 'no console errors');
  }

  console.log('Route run report');
  {
    const { d, errors } = await open('?site=plant&run=run1');
    const rep = d.getElementById('report');
    ok(txt(rep).includes('PM Route Report') && txt(rep).includes('Monthly walk'), 'run header');
    const st = [...d.querySelectorAll('#runTable tbody tr')].map(r => r.dataset.status);
    ok(st.join(',') === 'ALERT,WATCH,OK,NC', 'run results worst first: ' + st.join(','));
    ok(/3 of 4 machines/.test(txt(rep)) && /40 minutes/.test(txt(rep)), 'run summary counts and duration');
    const okRow = d.querySelector('#runTable tr[data-status="OK"]');
    ok(txt(okRow).includes('No issues found') && !/misalign|guard/i.test(txt(rep)), 'OK item gets no cause text and no internal note');
    ok(/Locked out/.test(txt(d.querySelector('#runTable tr[data-status="NC"]'))), 'not checked reason shown');
    const det = d.getElementById('detailSec');
    ok(/Temp F: 180/.test(txt(det)) && /Bearing temp: 160 F/.test(txt(det)), 'readings (object and list) shown');
    ok(/0\.320 in\/s rms overall, largest peak about 59 Hz/.test(txt(det)), 'vibration reading shown');
    const imgs = det.querySelectorAll('.rp-photos img'), miss = [...det.querySelectorAll('.rp-photos .miss')].map(txt);
    ok(imgs.length === 1 && miss.length === 1 && miss[0] === 'Photo not saved on this phone', 'photo from blob store shown, missing photo handled');
    ok(/Figure 1\. Boiler Feed Pump 2/.test(txt(det)), 'photos captioned');
    ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  }
  {
    const d2 = data(); d2.sites[0].routes = [Object.assign({ id: 'flat' }, d2.sites[0].routes[0].runs[0], { id: 'flat' })];
    const { d, errors } = await open('?run=flat', { data: d2 });
    ok(d.querySelectorAll('#runTable tbody tr').length === 4, 'run stored directly in site.routes also works (no site in URL)');
    const d3 = data(); d3.sites[0].routes[0].runs[0].items[1].photos = ['ph-missing'];
    const x = await open('?run=run1', { data: d3 });
    ok(!errors.length && !x.errors.length, 'no console errors');
  }

  console.log('Machine report');
  {
    const { d, errors } = await open('?m=m-call', { notes: { 'm:m-call': 'Spare pump ready.' } });
    const rep = d.getElementById('report');
    ok(txt(rep).includes('Machine Report') && txt(rep).includes('Boiler Feed Pump 2') && txt(rep).includes('P-102'), 'machine header');
    ok(/Findings/.test(txt(rep)) && /Next step/.test(txt(rep)), 'findings for CALL ACE machine');
    ok(/0\.320 in\/s rms/.test(txt(rep)), 'vibration spots shown');
    ok(d.querySelectorAll('#histTable tbody tr').length === 1, 'timeline lists the log');
    ok(txt(d.getElementById('notesOut')) === 'Spare pump ready.' && !d.getElementById('notesSec').hidden, 'saved notes load and print');
    ok(/\/app\/machine\/\?id=m-call$/.test(d.getElementById('back').href), 'back goes to the machine page');
    const g = await open('?m=m-good');
    const gr = g.d.getElementById('report');
    ok(!/misalign|should not print/i.test(txt(gr)), 'GOOD machine timeline has no cause text');
    ok(/Running normally at the last check\. Overall 0\.031 in\/s rms\./.test(txt(gr)), 'GOOD timeline shows calm note and value');
    ok(!g.d.getElementById('detailSec') && !/What to check/.test(txt(gr)), 'GOOD machine gets no findings section');
    const c = await open('?m=m-watch');
    ok(/Running cost/.test(txt(c.d.getElementById('report'))), 'machine running cost shown');
    const yearly = 50 * 0.746 * 0.75 / 0.945 * 16 * 5 * 365 / 7 * 0.18;
    ok(txt(c.d.querySelector('.rp-cost')).includes('$' + Math.round(yearly).toLocaleString('en-US')), 'cost matches the calculator math ($' + Math.round(yearly) + ')');
    ok(!errors.length && !g.errors.length && !c.errors.length, 'no console errors');
  }

  console.log('Escaping');
  {
    const d2 = data(); d2.sites[0].machines[1].name = '<img src=x onerror=alert(1)>';
    const { d, errors } = await open('?site=plant', { data: d2 });
    ok(!d.querySelector('#report img[src="x"]'), 'machine names are escaped');
    ok(!errors.length, 'no console errors');
  }

  console.log('Site switch and route links');
  {
    const { d, w, errors } = await open('?m=m-call');
    w.AceStore.setCurrentSite('empty'); w.dispatchEvent(new w.CustomEvent('ace:site', { detail: w.AceStore.currentSite() }));
    ok(/Machine Condition Report/.test(txt(d.getElementById('report'))) && /East Yard/.test(txt(d.querySelector('.rp-head'))), 'switching site from a machine report shows that site\'s report');
    const d2 = data(); d2.sites[0].routes = [Object.assign({}, d2.sites[0].routes[0].runs[0], { id: 'flat' })];
    const r = await open('?site=plant', { data: d2 });
    const links = [...r.d.querySelectorAll('#runLinks a')];
    ok(!r.d.getElementById('runLinks').hidden && links.length === 1 && /run=flat/.test(links[0].getAttribute('href')), 'site report links to its finished route runs (screen only)');
    ok(r.d.getElementById('runLinks').classList.contains('no-print'), 'route links are not printed');
    ok(!errors.length && !r.errors.length, 'no console errors');
  }

  console.log('Route app run, real shape');
  {
    const { Session } = require('./lib/page');
    const sess = new Session({ storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 'p' }, settings: { who: 'Pat Tech' }, sites: [{ id: 'p', name: 'Demo Plant', machines: [
      { id: 'a', name: 'Supply fan', type: 'dd_fan', log: [] }, { id: 'b', name: 'Return pump', type: 'cc_pump', log: [] }, { id: 'c', name: 'Roof exhaust fan', type: 'dd_fan', log: [] }] }] }) } });
    let p = await sess.open('app/route/');
    const R = p.window.AceRoute, S = p.window.AceStore;
    const run = R.startRun({ name: 'Weekly walk', by: 'Pat Tech' });
    const site = S.currentSite(), ma = S.machine('a'), mb = S.machine('b');
    R.setStatus(run, ma, 'OK'); R.setStatus(run, mb, 'WATCH');
    const ia = run.items.find(i => i.machineId === 'a'), ib = run.items.find(i => i.machineId === 'b');
    ia.readings.Temperature = '142'; ib.readings.Temperature = '171'; ib.readings['Visual check'] = 'fail'; ib.notes = 'Coupling guard rattles. Check it.'; ib.action = 'Tighten guard bolts';
    S.save(); R.finishRun(run);
    ok(run.checks.some(c => c.label === 'Temperature' && c.unit), 'route run keeps its checks with units');
    ok(run.items.find(i => i.machineId === 'c').ncReason === 'Not reached', 'unvisited machine marked Not reached');
    p = await sess.open('app/report/?site=p&run=' + encodeURIComponent(run.id));
    const rep = p.$('#report'), t = p.text();
    ok(/PM Route Report/.test(t) && /Weekly walk/.test(t) && /Walked by\s*Pat Tech/.test(t), 'route app run: header');
    ok(/2 of 3 machines/.test(t), 'route app run: 2 of 3 checked');
    const nc = p.$('#runTable tr[data-status="NC"]');
    ok(nc && /Roof exhaust fan/.test(nc.textContent) && /Not reached on this run\./.test(nc.textContent), 'route app run: not reached machine reads clearly');
    const okRow = p.$('#runTable tr[data-status="OK"]');
    ok(okRow && /Temperature 142 °F/.test(okRow.textContent), 'route app run: OK row shows its reading with the unit');
    const det = p.$('#detailSec');
    ok(det && /Temperature: 171 °F/.test(det.textContent) && /Visual check: fail/.test(det.textContent), 'route app run: finding readings use check labels and units');
    ok(det && /Action noted\s*Tighten guard bolts/.test(det.textContent), 'route app run: recommended action shown');
    ok(!/undefined|null|NaN/.test(rep.textContent), 'route app run: no undefined, null or NaN');
    ok(!p.errors.length, 'route app run: no console errors' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));

    // An open run: machines not reached yet read as not checked yet.
    p = await sess.open('app/route/');
    const run2 = p.window.AceRoute.startRun({ name: 'Open walk' });
    p.window.AceRoute.setStatus(run2, p.window.AceStore.machine('a'), 'OK');
    p = await sess.open('app/report/?run=' + encodeURIComponent(run2.id));
    ok(/still open/.test(p.text()), 'open run says it is still open');
    sess.close();
  }

  console.log('Third round: plain words on paper');
  {
    // Prepared by is left out when it is blank, and the notes box is called Notes.
    const dd = data(); dd.settings.who = ''; dd.settings.company = '';
    const { d, errors } = await open('?site=plant', { data: dd });
    ok(!/Prepared by/.test(txt(d.getElementById('report'))) && !/Not set/.test(txt(d.getElementById('report'))), 'blank Prepared by is left out, no "Not set"');
    ok(txt(d.querySelector('label[for="notes"]')) === 'Notes', 'notes box is labeled Notes');
    ok(!d.getElementById('report').hasAttribute('aria-live'), 'report is not a live region');
    ok(!errors.length, 'blank prepared by: no console errors');
  }
  {
    // Route results use GOOD / WATCH IT / CALL ACE / NOT CHECKED, print the run summary and use the run's own units.
    const dd = data(), run = dd.sites[0].routes[0].runs[0];
    run.summary = 'Hot day, 104 F outside.'; run.checks = [{ id: 'c1', label: 'Temperature', unit: '°F', type: 'number' }];
    run.items[1].readings = { Temperature: 180 };
    const { d, errors } = await open('?site=plant&run=run1', { data: dd });
    const rep = txt(d.getElementById('report'));
    const badges = [...d.querySelectorAll('#runTable .rb')].map(txt);
    ok(JSON.stringify(badges) === JSON.stringify(['CALL ACE', 'WATCH IT', 'GOOD', 'NOT CHECKED']), 'route badges use the shared words: ' + badges.join(','));
    ok(!/\bALERT\b/.test(rep) && !/\bOK\b/.test(rep), 'no ALERT or OK words on the route report');
    ok(/Hot day, 104 F outside\./.test(rep), 'run summary prints');
    ok(/Temperature: 180 °F/.test(rep), 'reading uses the run check unit');
    ok(!errors.length, 'route words: no console errors');
  }
  {
    // Vibration history reads data.value as well as data.overall, and Mark as fixed starts the count again.
    const dd = data(), m = dd.sites[0].machines.find(x => x.id === 'm-good');
    m.log = [{ t: NOW - 2 * DAY, tool: 'vib', level: 1, text: '', data: { mode: 'sensor', value: 0.027 } }];
    const a = await open('?m=m-good', { data: dd });
    ok(/Overall 0\.027 in\/s rms/.test(txt(a.d.getElementById('histTable'))), 'history reads data.value for a sensor reading');
    const mc = dd.sites[0].machines.find(x => x.id === 'm-call');
    mc.log.push({ t: NOW - 3600e3, tool: 'hub', fixed: true, text: 'Marked fixed: Replaced pump end bearing.' });
    const b = await open('?m=m-call', { data: dd });
    ok(!b.d.getElementById('detailSec') && !/consistent with a bearing defect/.test(txt(b.d.querySelector('.rp-sec'))), 'fixed machine has no open findings');
    ok(/FIXED/.test(txt(b.d.getElementById('histTable'))) && /Replaced pump end bearing/.test(txt(b.d.getElementById('histTable'))), 'history shows the fix');
    const c = await open('?site=plant', { data: dd });
    ok(!/Boiler Feed Pump 2 \(CALL ACE\)/.test(txt(c.d.getElementById('report'))), 'site report drops the fixed machine from Needs attention');
    ok(!a.errors.length && !b.errors.length && !c.errors.length, 'value and fixed: no console errors');
  }

  console.log('Sample plant');
  {
    const { Session } = require('./lib/page');
    const sess = new Session();
    let p = await sess.open('app/demo/');
    await p.click('#loadBtn', 300);
    p = await sess.open('app/report/?site=demo-valley-foods&run=demo-run-7');
    const t = p.text();
    ok(/10 of 11 machines/.test(t), 'sample run: 10 of 11 checked');
    ok(/Temperature: 98 °F/.test(t) && /Amps: 19\.6 A/.test(t), 'sample run: readings with units');
    ok(/Not checked: \w/.test(p.$('#runTable tr[data-status="NC"]').textContent), 'sample run: not checked note shown');
    ok(!p.errors.length, 'sample run: no console errors');
    p = await sess.open('app/report/');
    const S = p.window.AceStore, page = p.window.AceReportPage;
    const ms = S.currentSite().machines, withCost = ms.filter(m => page.costOf(m));
    ok(withCost.length === 11, 'sample site: 11 machines with a running cost (' + withCost.length + ')');
    const total = withCost.reduce((a, m) => a + page.costOf(m).annual, 0);
    ok(p.$('.rp-cost') && p.$('.rp-cost').textContent.includes('$' + Math.round(total).toLocaleString('en-US')), 'sample site: cost total in the report');
    const fan = S.machine('demo-m02'), yr = page.costOf(fan).annual;
    p = await sess.open('app/machine/?id=demo-m02');
    ok(p.$('#cost').textContent.includes('$' + Math.round(yr).toLocaleString('en-US')), 'machine page shows the same yearly cost as the report');
    p = await sess.open('app/cost/?m=demo-m02');
    ok(p.$('#msub').textContent.includes('$' + Math.round(yr).toLocaleString('en-US')), 'cost page shows the same saved yearly cost');
    ok(!p.errors.length, 'sample: no console errors');
    sess.close();
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
