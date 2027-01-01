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
    ok(det && !det.classList.contains('pb'), 'detail section follows the table with no forced page break (no near-empty page 2)');
    const cards = det ? [...det.querySelectorAll('.rp-m h3')].map(txt) : [];
    ok(JSON.stringify(cards) === JSON.stringify(['Boiler Feed Pump 2', 'Mixer Gearbox', 'Compressor 1']), 'details only for WATCH IT and up, worst first: ' + cards.join(' | '));
    ok(/What Ace will check/.test(txt(det)) && /Call Ace at \(209\) 464-6428/.test(txt(det)), 'detail has what Ace will check and the next step');
    ok(/phone mic screening/i.test(txt(det)), 'phone mic result is labeled as sound, not vibration');
    ok(!d.getElementById('calmList') && !/Running normally\s*$/m.test([...d.querySelectorAll('#report h2')].map(txt).join('\n')), 'no duplicate "Running normally" section: the table already lists every machine');
    ok(/Running normally at the last check/.test(txt(rows.find(r => /Air Handler 1/.test(txt(r))))) && /Fine at the last check/.test(txt(rows.find(r => /Cooling Tower Fan/.test(txt(r))))), 'GOOD/OKAY machines listed calmly in the table');
    ok(/Not checked: Locked out\./.test(txt(rows.find(r => /Spare Pump/.test(txt(r))))), 'not checked machine gives the reason from the route run: ' + txt(rows[5]));
    ok(/Check this machine on the next round: Spare Pump/.test(txt(rep)), 'not checked machine is in the recommended actions');
    // Plant manager items: action list with time frames under the counts, a level key, the caveat, limits and last visit, black and white badges
    const sum = d.querySelector('#report .rp-sec'), act = [...d.querySelectorAll('#actTable tbody tr')];
    ok(sum.querySelector('#actTable') && sum.querySelector('.rp-counts').compareDocumentPosition(sum.querySelector('#actTable')) & 4, 'action list sits under the counts on page 1');
    ok(act.map(r => r.dataset.level).join() === '5,4,3' && /Now/.test(txt(act[0])) && /Call Ace at \(209\) 464-6428/.test(txt(act[0])), 'CALL ACE first: now, call Ace: ' + txt(act[0]));
    ok(/Within 30 days, sooner if an outage comes first/.test(txt(act[1])) && /Recheck within 30 days/.test(txt(act[2])) && !/next planned outage/.test(txt(rep)), 'FIX SOON and WATCH IT get their time frames');
    const key = d.getElementById('levelKey'), keyT = txt(key);
    ok(key && sum.contains(key) && ['CALL ACE', 'FIX SOON', 'WATCH IT', 'OKAY', 'GOOD', 'NOT CHECKED'].every(w => keyT.includes(w)), 'level key under the counts explains each level');
    ok(/If ignored, the machine can fail/.test(keyT) && /If ignored, wear speeds up/.test(keyT) && /If ignored, it can climb to FIX SOON/.test(keyT), 'key says what ignoring each flagged level risks');
    const calmKey = [...key.querySelectorAll('tr')].filter(r => /^(GOOD|OKAY)/.test(txt(r))).map(txt).join(' ');
    ok(!/fail|wear|repair|risk|ignored|damage/i.test(calmKey), 'GOOD and OKAY key lines stay calm: ' + calmKey);
    ok(/screening readings taken on site/.test(txt(sum.querySelector('.rp-caveat'))) && !/Readings are screening checks taken on site/.test(txt(rep)), 'screening caveat is one line under the summary, not small print at the end');
    ok(/a check from the last 12 months/.test(txt(rep)) && !/last year/.test(txt(rep)), '"last 12 months", not "last year"');
    const call = [...det.querySelectorAll('.rp-m')].find(c => /Boiler Feed Pump 2/.test(txt(c.querySelector('h3'))));
    // Limits, standards and units are for the analyst: they sit in the appendix, not on the customer's cards.
    ok(!/ISO|Limits for this machine|10 to 1000 Hz/.test(txt(det)) && !call.querySelector('.rp-lim'), 'no limits, standards or units notes on the cards');
    const limRow = d.querySelector('#dataSec #limTable tr[data-id="m-call"]');
    const limT = limRow ? [...limRow.cells].map(txt).join(' | ') : '';
    ok(limT === 'Boiler Feed Pump 2 | 25 | 20 to 400 HP, rigid (ISO 10816-3 Group 2) | 0.110 | 0.140 | 0.177', 'appendix shows the limits basis from AceVib.limitsFor: ' + limT);
    ok(/Sensor readings are overall velocity in in\/s rms, 10 to 1000 Hz/.test(txt(d.getElementById('dataSec'))), 'units note is in the appendix');
    ok([...call.querySelectorAll('.rp-spots th')].map(txt).join('|') === 'Spot|Condition|Reading|Last visit|Checked', 'spot table has Last visit');
    ok(/PM route, Monthly walk/.test(txt(call.querySelector('tr[data-route]'))) && /CALL ACE/.test(txt(call.querySelector('tr[data-route]'))), 'route reading has its own row, graded on the machine\'s limits');
    ok(/By when\s*Now/.test(txt(call)), 'card says by when');
    const cssAll = [...d.querySelectorAll('style')].map(s => s.textContent).join('');
    ok(/\.rb4 \{ background: #fff; border-color: #E65100/.test(cssAll) && /\.rb5 \{ background: #C41230/.test(cssAll), 'FIX SOON is outlined and CALL ACE solid, so they differ in black and white');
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

  console.log('What to check follows the finding');
  {
    const dd = data(), L = (id, name, text, extra) => ({ id, name, type: 'motor', log: [{ t: NOW - DAY, tool: 'vib', level: 5, text, data: Object.assign({ mode: 'sensor', value: 0.3 }, extra || {}) }] });
    dd.sites[0].machines = [L('a', 'Unbalanced fan', '91% of the shaking is at running speed (29.4 Hz).'), L('b', 'Soft foot pump', '85% of the shaking is at 2x running speed (62 Hz), 33.1 times the 1x level.', { twoX: 33.1 }),
      L('c', 'Noisy gearbox', 'It hears sharp, repeating impacts (knock score 11.4; a smooth machine is about 3).', { knock: 11.4 }), L('d', 'Loose pump', 'Pump: The shaking shows up at many multiples of running speed (3x to 10x carry 29% of it).')];
    const { d } = await open('?site=plant', { data: dd });
    const dl = [...d.querySelectorAll('#detailSec .rp-m')].map(el => [txt(el.querySelector('h3')), txt(el.querySelector('dd'))]), by = Object.fromEntries(dl);
    ok(by['Unbalanced fan'] === 'Pattern is consistent with imbalance; Ace confirms on site.' && by['Soft foot pump'] === 'Pattern is consistent with misalignment; Ace confirms on site.'
      && by['Noisy gearbox'] === 'Pattern is consistent with bearing wear; Ace confirms on site.' && by['Loose pump'] === 'Pattern is consistent with looseness; Ace confirms on site.', 'each machine gets one "consistent with" line that fits its finding: ' + JSON.stringify(by));
    ok(new Set(dl.map(x => x[1])).size === 4, 'no two of the four machines share the same line');
    const det = txt(d.getElementById('detailSec')), page1 = txt(d.getElementById('condTable'));
    ok(!/\d+%|times the 1x|knock score|\(29\.4 Hz\)/.test(det + page1), 'findings in plain words: no percentages, ratios or knock scores on the customer pages');
    ok(/Most of the shaking is at running speed\./.test(page1) && /Most of the shaking is at twice running speed\./.test(page1) && /It hears sharp, repeating impacts\./.test(page1), 'page 1 says "most of the shaking is at running speed"');
    ok(!/Check the bearings|base bolts|grease|soft foot under/.test(det), 'no lists of causes or instructions on the cards');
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
    // Last visit: the spot's earlier reading with an arrow; the route run's previous run for the same machine; the scale explained.
    const dd = data(), mc = dd.sites[0].machines.find(x => x.id === 'm-call');
    // Build 3.4: two earlier readings per spot (and two earlier walks), so each has a usual for the one trend rule (app/shared/trend.js).
    mc.spots = [{ id: 'main', name: 'Motor', hist: [{ t: NOW - 61 * DAY, level: 3, mode: 'sensor', val: 0.141 }, { t: NOW - 31 * DAY, level: 3, mode: 'sensor', val: 0.141 }, { t: NOW - DAY, level: 5, mode: 'sensor', val: 0.32 }], last: { t: NOW - DAY, level: 5, mode: 'sensor', val: 0.32 } },
      { id: 'b', name: 'Pump', hist: [{ t: NOW - 61 * DAY, level: 4, mode: 'sensor', val: 0.15 }, { t: NOW - 31 * DAY, level: 4, mode: 'sensor', val: 0.15 }, { t: NOW - DAY, level: 4, mode: 'sensor', val: 0.152 }], last: { t: NOW - DAY, level: 4, mode: 'sensor', val: 0.152 } },
      { id: 'c', name: 'Fan end', hist: [{ t: NOW - DAY, level: 1, mode: 'sensor', val: 0.02 }], last: { t: NOW - DAY, level: 1, mode: 'sensor', val: 0.02 } }];
    mc.log[0].data = { spot: 'main', mode: 'sensor', value: 0.32, scale: 'none', input: { channels: 1, used: 'mono' } };
    dd.sites[0].routes[0].runs.unshift({ id: 'run0', name: 'Monthly walk', started: NOW - 31 * DAY, finished: NOW - 31 * DAY + 3e6, items: [{ machineId: 'm-call', status: 'WATCH', t: NOW - 31 * DAY, vib: { overall: 0.21 } }] });
    dd.sites[0].routes[0].runs.unshift({ id: 'run00', name: 'Monthly walk', started: NOW - 61 * DAY, finished: NOW - 61 * DAY + 3e6, items: [{ machineId: 'm-call', status: 'WATCH', t: NOW - 61 * DAY, vib: { overall: 0.2 } }] });
    const { d, errors } = await open('?site=plant', { data: dd }), card = [...d.querySelectorAll('#detailSec .rp-m')].find(c => /Boiler Feed Pump 2/.test(txt(c.querySelector('h3'))));
    const row = n => txt([...card.querySelectorAll('.rp-spots tbody tr')].find(r => txt(r.cells[0]).startsWith(n)).cells[3]);
    ok(new RegExp('^0\\.141 on ' + new Date(NOW - 31 * DAY).toLocaleDateString('en-US', { month: 'short' }) + ".*\u2191 Up \\d+% from this spot's usual \\(about 0\\.141 in/s\\)$").test(row('Motor')), 'Last visit: earlier value, date and the trend against usual: ' + row('Motor'));
    ok(/^0\.150 on .*\(About the same as usual\)$/.test(row('Pump')) && row('Fan end') === 'No earlier reading', 'about the same as usual, and no earlier reading: ' + row('Pump') + ' / ' + row('Fan end'));
    ok(/^0\.210 on .*\u2191 Up \d+% from this spot's usual \(about 0\.205 in\/s\)$/.test(row('PM route')), 'route row: the previous run, and the trend against the earlier walks: ' + row('PM route'));
    ok(/Sensor scale not confirmed: the phone passed only one of the sensor's two channels/.test(txt(card)), 'unconfirmed scale explained in plain words in the card');
    const r = await open('?site=plant&run=run1', { data: dd }), rc = [...r.d.querySelectorAll('#detailSec .rp-m')].find(c => /Boiler Feed Pump 2/.test(txt(c.querySelector('h3'))));
    ok(/Last visit\s*0\.210 on .*\u2191 Up \d+% from this spot's usual/.test(txt(rc)) && !/Limits for this machine|ISO/.test(txt(rc)) && /By when\s*Now/.test(txt(rc)), 'route run card: last visit from the previous run, by when, no limits');
    ok(/Vibration\s*0\.320 in\/s rms overall, largest peak about 59 Hz CALL ACE/.test(txt(rc)), 'route run card: the reading with its five-word vibration grade: ' + txt(rc));
    ok(r.d.querySelector('#dataSec #limTable tr[data-id="m-call"]'), 'route run report: limits in the appendix');
    ok(r.d.getElementById('actTable') && /screening readings/.test(txt(r.d.querySelector('.rp-caveat'))) && r.d.getElementById('levelKey'), 'route run report: action list, caveat and key on page 1');
    const g = await open('?m=m-good', { data: dd });
    ok(/Running smoothly/.test(txt(g.d.getElementById('levelKey'))) && !/If ignored/.test(txt(g.d.getElementById('levelKey'))), 'GOOD machine report: calm key line only');
    ok(!errors.length && !r.errors.length && !g.errors.length, 'last visit: no console errors');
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

  console.log('Sample labels, wording and phone tables');
  {
    // Nothing made up goes out unlabelled: a site saved with sample:true gets the SAMPLE band, the footer and the share text say it too.
    const dd = data(); dd.sites[0].sample = true;
    const a = await open('?site=plant', { data: dd });
    ok(a.d.getElementById('sampleBand') && /SAMPLE/.test(txt(a.d.getElementById('sampleBand'))) && /Not a real report/.test(txt(a.d.getElementById('sampleBand'))), 'sample site: SAMPLE band at the top');
    ok(/SAMPLE \(made-up data\)/.test(a.d.getElementById('rp-page').textContent), 'sample site: SAMPLE in every page footer');
    ok(!a.d.querySelector('#report .rp-tag-s'), 'whole report made up: one band, no tag on every row');
    // One made-up reading in a real site: the band says so and that machine's rows carry a SAMPLE tag.
    const d2 = data(), m = d2.sites[0].machines.find(x => x.id === 'm-watch'); m.log[0].sample = true;
    const b = await open('?site=plant', { data: d2 });
    const row = b.d.querySelector('#condTable tr[data-id="m-watch"]'), other = b.d.querySelector('#condTable tr[data-id="m-good"]');
    ok(b.d.getElementById('sampleBand') && /includes made-up sample readings/.test(txt(b.d.getElementById('sampleBand'))), 'some sample readings: the band says so');
    ok(row && row.querySelector('.rp-tag-s') && other && !other.querySelector('.rp-tag-s'), 'some sample readings: only that machine is tagged SAMPLE');
    const c = await open('?site=plant');
    ok(!c.d.getElementById('sampleBand') && !/SAMPLE/.test(c.d.getElementById('rp-page').textContent), 'real data: no SAMPLE band or footer');
    // Tables are labelled for the phone list; condition and route tables keep their own phone layout.
    const act = c.d.getElementById('actTable');
    ok(act && act.classList.contains('rp-stack') && act.querySelector('tbody td:nth-child(3)').dataset.h === 'By when', 'action table cells carry their column name');
    // Round 4 (br-cover.js): every report table becomes a stacked list on a phone, the condition table too, each cell named.
    { const ct = c.d.getElementById('condTable'), td = ct && ct.querySelector('tbody td:nth-child(2)');
      ok(ct && ct.classList.contains('rp-stack') && td && td.dataset.h, 'condition table stacks on a phone, its cells carry their column name'); }
    ok(c.d.querySelector('#report > .rp-end') && /\(209\) 464-6428/.test(txt(c.d.querySelector('#report > .rp-end'))), 'a real last line with Ace\'s phone (iPhone print has no page footer)');
    ok(/Share summary/.test(txt(c.d.getElementById('share'))), 'the share button says what it shares');
    // "points to" in a saved finding prints as "consistent with" (Ace report standard).
    const d3 = data(), mc = d3.sites[0].machines.find(x => x.id === 'm-call'); mc.log.forEach(e => { if (e.level >= 3) e.text = 'Shaking at running speed. That points to imbalance, such as buildup on the blades.'; });
    const e = await open('?site=plant', { data: d3 });
    ok(/This is consistent with imbalance/.test(txt(e.d.getElementById('report'))) && !/points to/.test(txt(e.d.getElementById('report'))), '"points to" prints as "consistent with"');
    ok(!a.errors.length && !b.errors.length && !c.errors.length && !e.errors.length, 'sample labels: no console errors');
  }

  console.log('Site run lessons (made-up plant): peak wording, assumed run hours, blank fields, name case, Not checked reasons');
  {
    const log = (lv, text, ago, extra) => Object.assign({ t: NOW - ago * DAY, tool: 'vib', level: lv, text }, extra || {});
    const cost = (h, d, set) => costSaved(Object.assign({ hp: 15, rpm: 3600, hoursPerDay: h, daysPerWeek: d, load: 75, eff: 91, effAuto: true, rate: 0.2 }, set ? { hoursSet: true } : {}));
    const lessons = who => ({
      v: 1, current: { site: 'lp' }, settings: { who },
      sites: [{ id: 'lp', name: 'SAMPLE Glass Plant', machines: [
        { id: 'l1', name: 'SAMPLE Cooling fan', type: 'motor', hp: 15, rpm: 3550, cost: cost(24, 5, false),
          log: [log(4, 'Motor ODE: 62% of the shaking is at 12.5 Hz, below running speed (0.2x running speed).', 1)] },
        { id: 'l2', name: 'SAMPLE Exhaust fan', type: 'motor', hp: 15, rpm: 1780, cost: cost(16, 7, true),
          log: [log(3, 'Motor DE: The shaking is spread out, with the biggest peak at 12.5 Hz (0.4x running speed).', 1)] },
        { id: 'l3', name: 'SAMPLE Dryer fan', type: 'motor', hp: 10, rpm: 1780,
          log: [log(3, 'Motor DE: The shaking is spread out, with no one main frequency; the biggest peak is at 41 Hz (1.4x running speed).', 1)] },
        { id: 'l4', name: 'SAMPLE Crush collector', type: 'belt_fan', hp: 200, log: [] },
        { id: 'l5', name: 'SAMPLE Mixing fan', type: 'dd_fan', log: [log(1, 'Smooth.', 20)] }
      ], routes: [{ id: 'lr', name: 'Year end walk', runs: [{ id: 'lrun', name: 'Year end walk', started: NOW - DAY, finished: NOW - DAY + 3600000, by: 'jj naisbitt', items: [
        { machineId: 'l4', status: 'NC', ncReason: 'Other', notes: 'Lift in use. Back next week.', t: NOW - DAY },
        { machineId: 'l5', status: 'NC', ncReason: 'No access', t: NOW - DAY + 60000 }
      ] }] }] }]
    });
    const { d, errors } = await open('?site=lp', { data: lessons('jj naisbitt') });
    const rep = d.getElementById('report'), all = txt(rep), row = n => txt([...d.querySelectorAll('#condTable tbody tr')].find(r => r.textContent.includes(n)));
    // 1. One main peak keeps its frequency; "no one main frequency" only where the reading said so.
    ok(/Most of the shaking is at 12\.5 Hz, below running speed\./.test(row('SAMPLE Cooling fan')), 'one main peak below running speed keeps its frequency: ' + row('SAMPLE Cooling fan'));
    ok(/The biggest peak is at 12\.5 Hz, below running speed\./.test(row('SAMPLE Exhaust fan')) && !/no one main frequency/.test(row('SAMPLE Exhaust fan')), 'an older "spread out" line keeps only its peak: ' + row('SAMPLE Exhaust fan'));
    ok(/spread out, with no one main frequency; the biggest peak is at 41 Hz, above running speed\./.test(row('SAMPLE Dryer fan')), 'truly spread out still says so, with its peak');
    ok(!/%|0\.2x|0\.4x|1\.4x/.test(txt(d.getElementById('condTable'))), 'no percentages or ratios in the customer table');
    // 2. Running cost on hours nobody confirmed is an estimate; confirmed hours stay as they are.
    const cs = d.querySelector('.rp-cost'), ct = txt(cs);
    ok(/about \$/.test(ct) && /These are estimates/.test(ct) && /SAMPLE Cooling fan were not confirmed/.test(ct) && /assumes 120 hours a week/.test(ct), 'unconfirmed hours: labelled as an estimate with the hours used: ' + ct.slice(0, 260));
    const cRows = [...cs.querySelectorAll('#costTable tbody tr')];
    ok(cRows.length === 2 && cRows.some(r => r.hasAttribute('data-assumed') && /SAMPLE Cooling fan/.test(txt(r)) && txt(r.cells[2]) === '120*'), 'the assumed row is marked 120*');
    ok(cRows.some(r => !r.hasAttribute('data-assumed') && /SAMPLE Exhaust fan/.test(txt(r)) && txt(r.cells[2]) === '112'), 'a cost on entered hours is shown as entered, no mark');
    ok(/Total \(estimate\)/.test(txt(cs.querySelector('tfoot'))) && /\* Run hours not confirmed/.test(ct), 'total says estimate and the mark is explained');
    ok(/Not counted here: SAMPLE Dryer fan, SAMPLE Crush collector \(no running cost saved yet\)/.test(ct) && /Add run hours on the Cost tab to see their running cost/.test(ct), 'a motor with no saved hours is left out and told to add run hours: ' + txt(cs.querySelector('#costLeft')));
    // 3. Blank fields are left out, not printed as "Not recorded".
    ok(!/Not recorded/.test(all) && !/Not recorded/.test(txt(d.querySelector('.br-cover'))), 'no "Not recorded" anywhere');
    ok(![...d.querySelectorAll('.rp-info > div b')].some(b => /Address/.test(txt(b))) && [...d.querySelectorAll('.rp-info > div b')].some(b => /Report date/.test(txt(b))), 'empty address row hidden, report date kept');
    // 4. Prepared by in proper case.
    ok(/Prepared by\s*JJ Naisbitt/.test(all) && !/jj naisbitt/.test(all), 'prepared by in proper case: JJ Naisbitt');
    ok(/JJ Naisbitt/.test(txt(d.querySelector('.br-cover'))), 'cover prepared by in proper case');
    // 5. Not checked shows its reason.
    ok(/Not checked: Lift in use\. Back next week\./.test(row('SAMPLE Crush collector')) && !/Other/.test(row('SAMPLE Crush collector')), '"Other" shows the tech\'s note as the reason: ' + row('SAMPLE Crush collector'));
    ok(/Check these machines on the next round: .*SAMPLE Crush collector \(lift in use\)/.test(all) || /next round: SAMPLE Crush collector \(lift in use\)/.test(all), 'recommended action carries the reason');
    ok(/Latest route: Not checked: No access\./.test(row('SAMPLE Mixing fan')), 'a graded machine skipped on the latest route shows why: ' + row('SAMPLE Mixing fan'));
    ok(!errors.length, 'lessons site: no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    // Route report: the reason on the run table, in the actions, and Walked by in proper case.
    const r = await open('?site=lp&run=lrun', { data: lessons('jj naisbitt') });
    const rt = txt(r.d.getElementById('report'));
    ok(/Not checked: Lift in use\./.test(txt(r.d.getElementById('runTable'))) && /Check on the next run: .*SAMPLE Crush collector \(lift in use\)/.test(rt) && /SAMPLE Mixing fan \(no access\)/.test(rt), 'route report: reasons in the table and the actions');
    ok(/by JJ Naisbitt/.test(rt) && !/jj naisbitt/.test(rt), 'route report: walked by in proper case');
    ok(!r.errors.length, 'lessons run: no console errors' + (r.errors.length ? ': ' + r.errors.join(' | ') : ''));
    // Name case keeps what the user typed with capitals; two-letter initials are capitalised.
    for (const [typed, want] of [['Jj', 'JJ'], ['Pat McKay', 'Pat McKay'], ["mary-ann o'neil", "Mary-Ann O'Neil"], ['DJ smith', 'DJ Smith'], ['tech2@example.com', 'tech2@example.com']]) {
      const n = await open('?site=lp', { data: lessons(typed) });
      const got = (txt(n.d.querySelector('.rp-sign p')).match(/Prepared by: (.*)$/) || [])[1];
      ok(got === want, `name "${typed}" prints as "${want}" (got "${got}")`);
    }
    // A machine report on confirmed hours: no estimate wording.
    const m2 = await open('?m=l2', { data: lessons('Pat Tech') });
    ok(/from the run hours entered/.test(txt(m2.d.querySelector('.rp-cost'))) && !/estimate\)|These are estimates|\*/.test(txt(m2.d.querySelector('.rp-cost'))), 'confirmed hours: cost printed as entered, no estimate marks');
  }

  console.log('Sample plant');
  {
    const { Session } = require('./lib/page');
    const sess = new Session();
    let p = await sess.open('app/demo/');
    // Wait for the sample plant to finish loading (its recordings too) before leaving the page, however slow the machine is: a fixed
    // 300 ms left the load running on a closed page under load, and its failure showed up as an error on the report page (b3-tester).
    // The click still runs the page's own handler; a load that fails still shows as an error.
    const AD = p.window.AceDemo, load0 = AD.load; let loading = null; AD.load = function () { return (loading = load0.apply(this, arguments)); };
    await p.click('#loadBtn', 0);
    ok(!!loading, 'sample plant: the button starts the load');
    await Promise.race([Promise.resolve(loading).catch(e => { p.errors.push('sample plant load failed: ' + (e && e.message)); }), new Promise(r => setTimeout(r, 30000))]);
    await p.settle(50);
    ok(!p.errors.filter(e => !/navigation/i.test(e)).length, 'sample plant page: no console errors' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
    p = await sess.open('app/report/?site=demo-valley-foods&run=demo-run-7');
    const t = p.text();
    ok(/10 of 11 machines/.test(t), 'sample run: 10 of 11 checked');
    ok(/Temperature: 71 °F/.test(t) && /Amps: 7\.8 A/.test(t), 'sample run: readings with units');
    ok(/Not checked: \w/.test(p.$('#runTable tr[data-status="NC"]').textContent), 'sample run: not checked note shown');
    ok(!p.errors.length, 'sample run: no console errors');
    p = await sess.open('app/report/');
    const S = p.window.AceStore, page = p.window.AceReportPage;
    const ms = S.currentSite().machines, withCost = ms.filter(m => page.costOf(m));
    ok(withCost.length === ms.length && ms.length >= 11, 'sample site: every machine has a running cost, the standby pump at 1 h a week (' + withCost.length + ' of ' + ms.length + ')');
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
