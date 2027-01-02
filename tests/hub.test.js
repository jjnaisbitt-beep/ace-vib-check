/* Tests for the hub (app/index.html), machine page (app/machine/) and settings (app/settings/).
 * Run: NODE_PATH=path/to/node_modules node tests/hub.test.js */
'use strict';
const fs = require('fs'), path = require('path');
const { JSDOM, VirtualConsole, ResourceLoader } = require('jsdom');
const SITE = path.resolve(__dirname, '..');
const ORIGIN = 'https://ace.test/ace-vib-check/';
const KEY = 'ace-reliability-v1';
const DAY = 864e5;
const { createFakeIndexedDB } = require('./lib/fake-idb');

class Loader extends ResourceLoader {
  fetch(url) {
    const u = new URL(url);
    if (!url.startsWith(ORIGIN)) return Promise.resolve(Buffer.from(''));
    let p = path.join(SITE, decodeURIComponent(u.pathname.slice(new URL(ORIGIN).pathname.length)));
    if (p.endsWith('/')) p += 'index.html';
    return fs.promises.readFile(p).catch(() => Buffer.from(''));
  }
}

let passed = 0, failed = 0;
const results = [];
function ok(cond, name) { if (cond) { passed++; results.push('  ok   ' + name); } else { failed++; results.push('  FAIL ' + name); } }
const tick = (ms) => new Promise(r => setTimeout(r, ms || 0));

async function open(rel, opts) {
  opts = opts || {};
  const errors = [], navs = [];
  const vc = new VirtualConsole();
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  vc.on('warn', (...a) => errors.push('console.warn: ' + a.join(' ')));
  vc.on('jsdomError', e => {
    const msg = String(e && (e.message || e));
    if (/Could not parse CSS stylesheet/.test(msg)) return;          // jsdom's CSS parser doesn't know env()/color-mix()
    if (/Not implemented: navigation/.test(msg)) { navs.push(msg); return; }
    errors.push('jsdom: ' + msg + (e && e.detail ? ' ' + (e.detail.stack || e.detail) : ''));
  });
  const htmlPath = path.join(SITE, rel.replace(/[?#].*$/, '').replace(/\/$/, '/index.html'));
  const html = fs.readFileSync(htmlPath, 'utf8');
  const dom = new JSDOM(html, {
    url: ORIGIN + rel, runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.clear();
      if (opts.data) w.localStorage.setItem(KEY, JSON.stringify(opts.data));
      w.Element.prototype.scrollIntoView = function () {};
      w.scrollTo = function () {};
      w.__aceNav = u => navs.push('nav:' + u);
      if (opts.before) opts.before(w);
    }
  });
  await new Promise(r => dom.window.addEventListener('load', r));
  await tick(60);
  return { w: dom.window, d: dom.window.document, errors, navs, dom };
}

function machine(id, name, log, extra) { return Object.assign({ id, name, type: 'motor', log: log || [] }, extra || {}); }
function dataSet() {
  const now = Date.now();
  return {
    v: 1, current: { site: 'sA' }, settings: { mail: 'service@example.test', who: 'Sam Tech', company: 'Demo Foods', phone: '555-0100' },
    sites: [
      { id: 'sA', name: 'North Plant', customer: 'Demo Foods', machines: [
        machine('m1', 'Boiler feed pump', [{ t: now - 1 * DAY, tool: 'vib', level: 3, text: 'Strong 1x at running speed.' }], { tag: 'P-101', type: 'cc_pump', location: 'Boiler room' }),
        machine('m2', 'Cooling tower fan', [{ t: now - 2 * DAY, tool: 'route', status: 'ALERT', level: 5, text: 'Loud grinding at fan bearing.' }], { type: 'belt_fan' }),
        machine('m3', 'Air compressor 1', [{ t: now - 3 * 3600e3, tool: 'vib', level: 1, text: 'Smooth.' }], { type: 'comp' }),
        machine('m4', 'Mixer drive', [], { type: 'gear', tag: 'MX-4' }),
        machine('m5', 'Hot water pump', [{ t: now - 120 * DAY, tool: 'vib', level: 2, text: 'A bit above normal.' }], { type: 'frame_pump' }),
        machine('m6', 'Glycol pump', [{ t: now - 5 * DAY, tool: 'vib', level: 4, text: 'Bearing tone rising.' }, { t: now - 1 * DAY, tool: 'route', status: 'OK', level: 1, text: 'Looks fine.' }], { type: 'cc_pump' })
      ] },
      { id: 'sB', name: 'South Warehouse', machines: [machine('b1', 'Dock fan', [{ t: now - DAY, tool: 'vib', level: 5, text: 'Very rough.' }])] }
    ]
  };
}
const stored = w => JSON.parse(w.localStorage.getItem(KEY));
const submit = (form) => form.dispatchEvent(new form.ownerDocument.defaultView.Event('submit', { cancelable: true, bubbles: true }));
function setVal(w, el, v) { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); el.dispatchEvent(new w.Event('change', { bubbles: true })); }
// The open sheet: a closed one can still be fading out (ace-motion's ghost copy), so take the newest live one.
const sheet = d => [...d.querySelectorAll('.ace-sheet')].filter(sh => !sh.closest('.mo-ghost')).pop() || null;
// Home lists each machine once: Needs attention, then the rest under Machines. listed() counts both; rows() the Machines list alone.
const rows = d => d.querySelectorAll('#machList [data-id]').length;
const listed = d => d.querySelectorAll('#attUl [data-id]').length + rows(d);

(async () => {
  // ---------- hub: empty ----------
  {
    const { d, errors } = await open('app/');
    ok(!d.getElementById('welcome').hidden, 'hub empty: welcome shown');
    ok(d.getElementById('summary').hidden && d.getElementById('machines').hidden, 'hub empty: summary and machine list hidden');
    ok(d.getElementById('firstAdd') && /Add a machine/.test(d.getElementById('firstAdd').textContent), 'hub empty: Add a machine by hand link');
    ok(d.getElementById('tryDemo').getAttribute('href') === 'demo/', 'hub empty: Try with sample data links to ./demo/');
    ok(!!d.querySelector('#welcome a[href="vibration/"]'), 'hub empty: Start a vibration check link');
    // Build 3.5: the steel panel adds a third, quiet button beside them (Site status, #statusLink); the two stay as they were.
    ok(d.getElementById('goCheck') && d.getElementById('routeDue') && d.querySelectorAll('#tools .btn:not(#statusLink)').length === 2, 'hub empty: the two buttons, Check a machine and Walk the route');
    ok(d.querySelector('.ace-header') && d.querySelector('.ace-nav a[aria-current="page"]'), 'hub: shell header and nav present');
    ok(d.getElementById('callAceQuiet').getAttribute('href') === 'tel:+12094646428' && !d.getElementById('sendAce'), 'hub empty: one quiet call line, no Send button');
    d.getElementById('firstAdd').click();
    ok(sheet(d) && sheet(d).querySelector('#fName'), 'hub empty: first add opens the add sheet');
    ok(errors.length === 0, 'hub empty: no console errors' + (errors.length ? ' ' + errors.join(' | ') : ''));
  }

  // ---------- hub: data set ----------
  {
    const { w, d, errors } = await open('app/', { data: dataSet() });
    ok(d.getElementById('welcome').hidden, 'hub data: welcome hidden');
    const stat = k => +d.querySelector(`#stats [data-f="${k}"] b`).textContent;
    ok(stat('5') === 1 && stat('4') === 1 && stat('3') === 1 && stat('2') === 1 && stat('1') === 1, 'hub data: one machine at each level 1 to 5');
    ok(stat('nc') === 1, 'hub data: one not checked');
    ok(stat('overdue') === 1, 'hub data: one overdue (120 days)');
    ok(stat('all') === 6, 'hub data: counts only the current site');
    const att = [...d.querySelectorAll('#attUl [data-id]')].map(a => a.dataset.id);
    ok(JSON.stringify(att) === JSON.stringify(['m2', 'm6', 'm1']), 'hub data: attention worst first ' + att.join(','));
    ok(/machine\/\?id=m2$/.test(d.querySelector('#attUl a').href), 'hub data: attention row opens machine page');
    ok(/Loud grinding/.test(d.querySelector('#attUl').textContent), 'hub data: attention shows latest finding');
    ok(listed(d) === 6, 'hub data: machine list shows 6');
    // search
    const q = d.getElementById('q'); q.value = 'boiler'; q.dispatchEvent(new w.Event('input'));
    ok(rows(d) === 1, 'hub data: search by location/name');
    q.value = 'mx-4'; q.dispatchEvent(new w.Event('input'));
    ok(rows(d) === 1 && d.querySelector('#machList [data-id]').dataset.id === 'm4', 'hub data: search by tag');
    q.value = ''; q.dispatchEvent(new w.Event('input'));
    d.querySelector('#stats [data-f="nc"]').click();
    ok(rows(d) === 1, 'hub data: not checked filter');
    d.querySelector('#stats [data-f="5"]').click();
    ok(rows(d) === 1 && /CALL ACE/.test(d.getElementById('filters').textContent), 'hub data: tapping a count filters the list');
    d.querySelector('#stats [data-f="overdue"]').click();
    ok(d.querySelector('#machList [data-id]').dataset.id === 'm5', 'hub data: overdue filter');
    d.querySelector('#filters [data-f="all"]').click();
    // mailto
    const mail = decodeURIComponent(d.getElementById('sendAce').href);
    ok(mail.startsWith('mailto:service@example.test?subject=') && /Cooling tower fan: CALL ACE/.test(mail) && /Sam Tech/.test(mail), 'hub data: Send to Ace mailto has address, attention list and signature');

    // add machine
    d.getElementById('addMachine').click();
    const sh = sheet(d);
    sh.querySelector('#fName').value = 'Chiller pump 3'; sh.querySelector('#fTag').value = 'CH-3'; sh.querySelector('#fType').value = 'frame_pump';
    sh.querySelector('#fHp').value = '40'; sh.querySelector('#fRpm').value = '1780'; sh.querySelector('#fHours').value = '24'; sh.querySelector('#fDays').value = '7';
    sh.querySelector('#fLoc').value = 'Mech room'; sh.querySelector('#fNotes').value = 'New seal last spring';
    submit(sh.querySelector('form'));
    const sA = stored(w).sites.find(s => s.id === 'sA'), nm = sA.machines.find(m => m.name === 'Chiller pump 3');
    ok(nm && nm.hp === 40 && nm.rpm === 1780 && nm.hoursPerDay === 24 && nm.daysPerWeek === 7 && nm.type === 'frame_pump' && nm.tag === 'CH-3' && nm.location === 'Mech room', 'hub: add machine saves all fields as numbers/strings');
    ok(listed(d) === 7, 'hub: new machine appears in list');
    ok(sheet(d) && /added/.test(sheet(d).querySelector('h2').textContent) && sheet(d).querySelector(`a[href$="vibration/?m=${nm.id}"]`), 'hub: after add, offers vibration check for it');
    w.AceUI.close();
    // validation: empty name
    d.getElementById('addMachine').click(); submit(sheet(d).querySelector('form'));
    ok(/name/.test(sheet(d).querySelector('#fErr').textContent) && stored(w).sites[0].machines.length === 7, 'hub: add machine needs a name');
    w.AceUI.close();

    // add site
    d.getElementById('addSite').click();
    let s2 = sheet(d); s2.querySelector('#sName').value = 'East Yard'; s2.querySelector('#sCust').value = 'Demo Foods';
    submit(s2.querySelector('form'));
    let st = stored(w); const east = st.sites.find(s => s.name === 'East Yard');
    ok(east && st.current.site === east.id, 'sites: add site and switch to it');
    ok(d.querySelector('.site-chip span').textContent === 'East Yard', 'sites: header chip follows the switch');
    ok(!d.getElementById('machines').hidden && /No machines at East Yard/.test(d.getElementById('machList').textContent), 'sites: empty site shows add prompt');
    w.AceUI.close();
    // rename / details
    d.querySelector(`[data-site="${east.id}"] [data-act="edit"]`).click();
    s2 = sheet(d); s2.querySelector('#sName').value = 'East Yard 2'; s2.querySelector('#sAddr').value = '1 Demo Way'; s2.querySelector('#sNotes').value = 'Gate code at office';
    submit(s2.querySelector('form'));
    st = stored(w); const e2 = st.sites.find(s => s.id === east.id);
    ok(e2.name === 'East Yard 2' && e2.address === '1 Demo Way' && e2.notes === 'Gate code at office' && e2.customer === 'Demo Foods', 'sites: rename and set address and notes');
    // switch back
    d.querySelector('[data-site="sA"] [data-act="switch"]').click();
    ok(stored(w).current.site === 'sA' && listed(d) === 7, 'sites: switch site re-renders');
    // move machine
    w.AceHub.moveSheet('m3');
    const ms = sheet(d); ms.querySelector('#mvS').value = 'sB'; submit(ms.querySelector('form'));
    st = stored(w);
    ok(st.sites.find(s => s.id === 'sB').machines.some(m => m.id === 'm3') && !st.sites.find(s => s.id === 'sA').machines.some(m => m.id === 'm3'), 'sites: move machine to another site');
    ok(listed(d) === 6, 'sites: moved machine leaves current list');
    // delete site with confirm
    d.querySelector(`[data-site="${east.id}"] [data-act="delete"]`).click();
    await tick(); sheet(d).querySelector('[data-no]').click(); await tick();
    ok(stored(w).sites.some(s => s.id === east.id), 'sites: cancel keeps the site');
    d.querySelector(`[data-site="${east.id}"] [data-act="delete"]`).click();
    await tick(); sheet(d).querySelector('[data-yes]').click(); await tick();
    ok(!stored(w).sites.some(s => s.id === east.id) && !d.querySelector(`[data-site="${east.id}"]`), 'sites: delete site after confirm');
    // site switch from the shell chip fires ace:site and the page re-renders without reload
    w.AceStore.setCurrentSite('sB'); w.dispatchEvent(new w.CustomEvent('ace:site', { detail: w.AceStore.currentSite() }));
    ok(+d.querySelector('#stats [data-f="all"] b').textContent === 2, 'sites: ace:site event re-renders hub');
    ok(errors.length === 0, 'hub data: no console errors' + (errors.length ? ' ' + errors.join(' | ') : ''));
  }

  // ---------- hub: #site= forward ----------
  {
    const { navs } = await open('app/#site=eyJ2IjoxfQ');
    ok(navs.includes('nav:vibration/#site=eyJ2IjoxfQ'), 'hub: old #site= link forwards to vibration/ with the hash');
    const r2 = await open('app/#sites', { data: dataSet() });
    ok(!r2.navs.some(n => n.startsWith('nav:')), 'hub: #sites does not forward');
  }

  // ---------- machine page ----------
  {
    const data = dataSet(), now = Date.now();
    const m = data.sites[0].machines[0];
    m.hp = 25; m.rpm = 3550; m.volts = 460;
    m.log = [
      { t: now - 10 * DAY, tool: 'cost', text: 'About $9,800 a year to run at $0.21 per kWh.' },
      { t: now - 3 * DAY, tool: 'route', status: 'WATCH', level: 3, text: 'Seal weeping.' },
      { t: now - 1 * DAY, tool: 'vib', level: 4, text: 'Strong 1x at running speed. Check balance.' }
    ];
    m.spots = [{ id: 'main', name: 'Motor', last: { t: now - DAY, level: 4, mode: 'sensor', val: 0.312 }, base: null }, { id: 's1', name: 'Pump end', last: null, base: { level: 50 } }];
    m.cost = { yearly: 9800, rate: 0.21 };
    const { w, d, errors, navs } = await open('app/machine/?id=m1', { data });
    ok(d.getElementById('mName').textContent === 'Boiler feed pump', 'machine: header name');
    ok(/FIX SOON/.test(d.getElementById('head').textContent) && /Strong 1x/.test(d.getElementById('head').textContent), 'machine: condition badge and the finding behind it');
    ok(/Close-coupled pump/.test(d.querySelector('.mhead .sub').textContent) && /North Plant/.test(d.querySelector('.site-chip').textContent), 'machine: type in the header, the site on the header chip');
    const tools = [...d.querySelectorAll('#tlUl li')].map(li => li.dataset.tool);
    ok(JSON.stringify(tools) === JSON.stringify(['vib', 'route', 'cost']), 'machine: timeline from three tools, newest first');
    ok(d.querySelectorAll('#tlUl li svg').length === 3, 'machine: icon per entry');
    const hrefs = [...d.querySelectorAll('#acts a')].map(a => a.getAttribute('href'));
    ok(['vibration/?m=m1', 'route/?m=m1', 'cost/?m=m1', 'sitemap/?m=m1'].every(x => hrefs.some(h => h.endsWith('/app/' + x))) && hrefs.includes('../report/?m=m1'), 'machine: tool buttons carry ?m=');
    ok(/Motor\s*FIX SOON\s*0\.312 in\/s/.test(d.getElementById('spots').textContent) && /Pump end\s*Not checked/.test(d.getElementById('spots').textContent), 'machine: spots summary (each spot, its level, its last value)');
    ok(/\$9,800/.test(d.getElementById('cost').textContent), 'machine: cost summary');
    ok(/^mailto:service@example\.test\?/.test(d.getElementById('mailOne').getAttribute('href')) && /Boiler feed pump/.test(decodeURIComponent(d.getElementById('mailOne').href)), 'machine: Send to Ace mailto');
    // inline edits
    setVal(w, d.getElementById('f_hp'), '30');
    setVal(w, d.getElementById('f_location'), 'Boiler room north');
    setVal(w, d.getElementById('f_notes'), 'Coupling replaced in May');
    setVal(w, d.getElementById('f_hoursPerDay'), '20');
    let sm = stored(w).sites[0].machines.find(x => x.id === 'm1');
    ok(sm.hp === 30 && sm.location === 'Boiler room north' && sm.notes === 'Coupling replaced in May' && sm.hoursPerDay === 20, 'machine: inline edits save');
    setVal(w, d.getElementById('f_name'), 'Boiler feed pump A');
    ok(d.getElementById('mName').textContent === 'Boiler feed pump A' && stored(w).sites[0].machines[0].name === 'Boiler feed pump A', 'machine: rename updates header');
    setVal(w, d.getElementById('f_hoursPerDay'), '30');
    ok(stored(w).sites[0].machines[0].hoursPerDay === 20, 'machine: rejects 30 hours a day');
    // move then delete
    d.getElementById('moveBtn').click(); const mv = sheet(d); mv.querySelector('#mvS').value = 'sB'; submit(mv.querySelector('form'));
    ok(stored(w).sites[1].machines.some(x => x.id === 'm1') && /South Warehouse/.test(d.querySelector('.mhead .sub').textContent), 'machine: move to another site');
    d.getElementById('delBtn').click(); await tick(); sheet(d).querySelector('[data-yes]').click(); await tick();
    ok(!stored(w).sites.some(s => s.machines.some(x => x.id === 'm1')) && d.getElementById('deleted') && navs.includes('nav:../'), 'machine: delete with confirm then home');
    ok(errors.length === 0, 'machine: no console errors' + (errors.length ? ' ' + errors.join(' | ') : ''));
  }
  {
    const { d, errors } = await open('app/machine/?id=nope', { data: dataSet() });
    ok(d.querySelector('[data-kind="not-found"]') && d.querySelector('[data-kind="not-found"] button, [data-kind="not-found"] a'), 'machine: unknown id shows a message and a way home');
    const r = await open('app/machine/?id=m4', { data: dataSet() });
    ok(/No readings yet/.test(r.d.getElementById('head').textContent) && /Not checked/i.test(r.d.getElementById('head').textContent), 'machine: never checked machine reads clearly');
    ok(errors.length === 0 && r.errors.length === 0, 'machine: unknown id no console errors');
  }

  // machine page reads the cost tool's real shape, and agrees with the report
  {
    const data = dataSet();
    const m = data.sites[0].machines[0];
    m.hp = 25; m.hoursPerDay = 24; m.daysPerWeek = 7;
    m.cost = { annual: 31234, monthly: 2603, kwh: 145400, kw: 16.6, inputs: { hp: 25, rpm: 3600, hoursPerDay: 24, daysPerWeek: 7, load: 75, eff: 91.7, effAuto: true, rate: 0.2148 }, t: Date.now() - 2 * DAY };
    const { d, errors } = await open('app/machine/?id=m1', { data });
    const t = d.getElementById('cost').textContent;
    ok(/\$31,234/.test(t) && /\$2,603/.test(t) && /145,400/.test(t) && /\$0\.215/.test(t), 'machine: cost tool shape (annual, monthly, kWh, rate from inputs)');
    ok(/25 HP, 24 h a day, 7 days a week/.test(t), 'machine: cost basis line');
    const r = await open('app/report/?m=m1', { data });
    ok(/\$31,234/.test(r.d.querySelector('.rp-cost').textContent), 'report shows the same yearly cost as the machine page');
    // older or sample records: { cost } with flat inputs
    const d2 = dataSet(); d2.sites[0].machines[0].cost = { hp: 25, rate: 0.2148, kwh: 50000, cost: 10740 };
    const b = await open('app/machine/?id=m1', { data: d2 });
    ok(/\$10,740/.test(b.d.getElementById('cost').textContent) && /\$895/.test(b.d.getElementById('cost').textContent), 'machine: older cost shape still reads');
    const c = await open('app/machine/?id=m4', { data: dataSet() });
    ok(/Not worked out yet/.test(c.d.getElementById('cost').textContent), 'machine: no cost yet offers the calculator');
    ok(!errors.length && !r.errors.length && !b.errors.length && !c.errors.length, 'machine cost: no console errors');
  }
  // machine page: switching site from the header
  {
    const a = await open('app/machine/?id=m1', { data: dataSet() });
    a.w.AceStore.setCurrentSite('sA'); a.w.dispatchEvent(new a.w.CustomEvent('ace:site', { detail: a.w.AceStore.currentSite() }));
    ok(!a.navs.some(n => n === 'nav:../'), 'machine: switching to its own site stays');
    a.w.AceStore.setCurrentSite('sB'); a.w.dispatchEvent(new a.w.CustomEvent('ace:site', { detail: a.w.AceStore.currentSite() }));
    ok(a.navs.includes('nav:../'), 'machine: switching to another site goes to that site\'s machines');
  }
  // a machine with nothing saved but a name, and a very long name
  {
    const data = dataSet(), LONG = 'Number 4 boiler feedwater recirculation pump motor behind the deaerator tank ' + 'x'.repeat(120);
    data.sites[0].machines.push({ id: 'bare', name: LONG });
    const h = await open('app/', { data });
    ok(h.d.querySelector('#machUl a[data-id="bare"]') && !/undefined|NaN/.test(h.d.getElementById('machList').textContent), 'hub: bare machine lists cleanly');
    const m = await open('app/machine/?id=bare', { data });
    ok(m.d.getElementById('mName').textContent === LONG && !/undefined|NaN/.test(m.d.getElementById('main').textContent), 'machine: bare machine reads cleanly');
    ok(!h.errors.length && !m.errors.length, 'bare machine: no console errors');
  }
  // settings: sample plant link changes once it is loaded
  {
    const data = dataSet(); data.sites.push({ id: 'demo-valley-foods', name: 'Valley Foods (sample plant)', machines: [] });
    const { d } = await open('app/settings/', { data });
    ok(/Start over or remove the sample plant/.test(d.getElementById('demoLink').textContent) && !d.getElementById('demoShow').hidden && /Show the sample plant/.test(d.getElementById('demoShow').textContent), 'settings: with real sites, Show the sample plant is one tap; start over or remove stays');
  }

  // ---------- settings ----------
  {
    let blob = null;
    const { w, d, errors } = await open('app/settings/', { data: dataSet(), before(w) { w.URL.createObjectURL = b => { blob = b; return 'blob:test'; }; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () {}; } });
    ok(d.getElementById('mail').value === 'service@example.test' && d.getElementById('who').value === 'Sam Tech', 'settings: fields load from store');
    d.getElementById('who').value = 'Pat Lead'; d.getElementById('phone').value = '555-0199';
    submit(d.getElementById('youForm'));
    ok(stored(w).settings.who === 'Pat Lead' && stored(w).settings.phone === '555-0199', 'settings: save name and phone');
    d.getElementById('mail').value = ''; submit(d.getElementById('youForm'));
    ok(stored(w).settings.mail === 'j.naisbitt@aceelectricmotor.com', 'settings: blank Send to Ace email goes back to the default');
    ok(d.getElementById('demoLink').getAttribute('href') === '../demo/', 'settings: sample data link');
    ok(!!d.querySelector('a[href="../../accuracy/"]') && !!d.querySelector('a[href="tel:+12094646428"]'), 'settings: about links');
    // export
    d.getElementById('exportBtn').click(); await new Promise(r => setTimeout(r, 200));   // the backup also gathers jobs kept in the archive
    const text = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blob); });
    const backup = JSON.parse(text);
    ok(backup.schema === 'ace-reliability/1' && backup.data.sites.length === 2 && backup.data.sites[0].machines.length === 6, 'settings: export holds all data');
    // erase (confirm twice)
    d.getElementById('eraseBtn').click(); await tick(); sheet(d).querySelector('[data-yes]').click(); await tick(10);
    ok(stored(w).sites[0].machines.length === 6, 'settings: erase waits for the second confirm');
    sheet(d).querySelector('[data-yes]').click(); await tick(10);
    ok(w.AceStore.allMachines().length === 0 && stored(w).sites[0].machines.length === 0 && stored(w).settings.who === '', 'settings: erase clears everything');
    // import: merge
    const file = new w.File([text], 'backup.json', { type: 'application/json' });
    const inp = d.getElementById('importFile');
    Object.defineProperty(inp, 'files', { configurable: true, get: () => [file] });
    inp.dispatchEvent(new w.Event('change')); await tick(50);
    ok(sheet(d) && /2 sites and 7 machines/.test(sheet(d).textContent), 'settings: restore shows what the file holds');
    sheet(d).querySelector('#rMerge').click(); await tick();
    ok(w.AceStore.allMachines().length === 7 && stored(w).sites.length === 2, 'settings: merge restore round trip');
    // merge again does not duplicate
    inp.dispatchEvent(new w.Event('change')); await tick(50); sheet(d).querySelector('#rMerge').click(); await tick();
    ok(w.AceStore.allMachines().length === 7, 'settings: merge twice does not duplicate');
    // replace
    w.AceStore.addMachine('sA', { name: 'Extra' });
    inp.dispatchEvent(new w.Event('change')); await tick(50);
    sheet(d).querySelector('#rReplace').click(); await tick(); sheet(d).querySelector('[data-yes]').click(); await tick();
    ok(w.AceStore.allMachines().length === 7 && !w.AceStore.allMachines().some(x => x.machine.name === 'Extra'), 'settings: replace restore');
    // bad file
    const bad = new w.File(['{"nope":1}'], 'x.json');
    Object.defineProperty(inp, 'files', { configurable: true, get: () => [bad] });
    inp.dispatchEvent(new w.Event('change')); await tick(50);
    ok(!d.querySelector('#rMerge') && /isn't an Ace Reliability backup/.test(d.querySelector('.ace-toast:last-of-type').textContent), 'settings: rejects a file that is not a backup');
    ok(errors.length === 0, 'settings: no console errors' + (errors.length ? ' ' + errors.join(' | ') : ''));
  }

  // settings: a damaged backup file restores what is sound and leaves the app working
  {
    const { w, d, errors } = await open('app/settings/', { data: dataSet() });
    const text = '{"schema":"ace-reliability/1","data":{"__proto__":{"polluted":1},"sites":[null,{"id":"x1","name":"Restored yard","machines":[null,{"id":"mx","name":"Yard pump","log":[null,{"t":1,"tool":"vib","level":2}]}]}]}}';
    const inp = d.getElementById('importFile');
    Object.defineProperty(inp, 'files', { configurable: true, get: () => [new w.File([text], 'b.json')] });
    inp.dispatchEvent(new w.Event('change')); await tick(50);
    ok(sheet(d) && /1 site and 1 machine/.test(sheet(d).textContent), 'settings: damaged backup counts only sound records');
    sheet(d).querySelector('#rMerge').click(); await tick();
    ok(w.AceStore.machine('mx') && w.AceStore.machine('mx').log.length === 1 && !('polluted' in w.AceStore.get()), 'settings: damaged backup merges cleanly');
    const h = await open('app/', { data: JSON.parse(w.localStorage.getItem(KEY)) });
    ok(!errors.length && !h.errors.length, 'settings: damaged backup leaves no errors');
  }

  // ---------- third round: Ace where trouble is ----------
  {
    const { d, errors } = await open('app/', { data: dataSet() });
    const strip = d.getElementById('aceStrip');
    // The count is said once, in the summary at the top; under Needs attention, the way to send that list (WATCH IT and worse).
    ok(strip && /3\s*machines need a look/.test(d.getElementById('stats').textContent) && !/need a look/.test(strip.textContent), 'hub: the count once, in the summary; not again under Needs attention');
    ok(d.getElementById('sendAce') && strip.contains(d.getElementById('sendAce')) && /Send these to Ace/.test(d.getElementById('sendAce').textContent), 'hub: Send these to Ace under Needs attention');
    ok(d.getElementById('callAceQuiet').getAttribute('href') === 'tel:+12094646428', 'hub: Ace phone number on the quiet call line');
    ok(!d.querySelector('.talk'), 'hub: no dark Talk to Ace card');
    ok(/Check a machine/.test(d.getElementById('goCheck').textContent) && /Walk the route/.test(d.getElementById('routeDue').textContent) && !/OK, WATCH or ALERT/.test(d.getElementById('tools').textContent), 'hub: the two buttons, in plain words');
    ok(!errors.length, 'hub strip: no console errors');
  }
  {
    const data = dataSet(), now = Date.now();
    data.sites[0].machines = [machine('w1', 'Well pump', [{ t: now - DAY, tool: 'vib', level: 3, text: 'Up a little.' }]), machine('g1', 'Fan', [{ t: now - DAY, tool: 'vib', level: 1 }])];
    const { d } = await open('app/', { data });
    ok(d.getElementById('sendAce') && !d.getElementById('callAce'), 'hub: WATCH IT only shows Send, no Call');
    data.sites[0].machines = [machine('g1', 'Fan', [{ t: now - DAY, tool: 'vib', level: 1 }]), machine('g2', 'Pump', [{ t: now - 2 * DAY, tool: 'route', status: 'OK', level: 1 }])];
    const g = await open('app/', { data });
    ok(!g.d.getElementById('sendAce') && !g.d.getElementById('callAce') && !g.d.querySelector('#aceStrip .ace-strip') && /Questions\? Call Ace/.test(g.d.getElementById('quiet').textContent), 'hub: all GOOD shows only the quiet line');
    ok(!g.d.querySelector('#stats [data-f="overdue"]'), 'hub: Overdue tile hidden at 0');
  }
  {
    const data = dataSet(); data.sites[0].name = 'Demo Foods'; data.sites[0].customer = 'demo foods';
    const { d } = await open('app/', { data });
    ok((d.getElementById('helloSub').textContent.match(/demo foods/gi) || []).length === 1, 'hub: greeting does not repeat the customer when it matches the site');
  }
  // route due date from the route schedule
  {
    const data = dataSet(), now = Date.now(), s = data.sites[0];
    s.routeSetup = { everyDays: 30, checks: [] }; s.routes = [{ id: 'r1', name: 'Walk', started: now - 10 * DAY, finished: now - 10 * DAY, items: [] }];
    s.machines = [machine('a', 'A', [{ t: now - 35 * DAY, tool: 'vib', level: 1 }]), machine('b', 'B', [{ t: now - 5 * DAY, tool: 'vib', level: 1 }])];
    const { d, w } = await open('app/', { data });
    const due = d.getElementById('routeDue');
    ok(!due.hidden && /Walk the route/.test(due.textContent) && /Due [A-Z][a-z]{2} \d+/.test(due.textContent) && !due.classList.contains('late'), 'hub: Walk the route says the due date from the last finished run');
    ok(+d.querySelector('#stats [data-f="overdue"] b').textContent === 1 && /no reading in 30 days/.test(d.querySelector('#stats [data-f="overdue"]').getAttribute('aria-label')), 'hub: overdue follows the route schedule instead of 90 days');
    s.routes[0].finished = now - 40 * DAY;
    const r2 = await open('app/', { data });
    ok(/Was due [A-Z][a-z]{2} \d+/.test(r2.d.getElementById('routeDue').textContent) && r2.d.getElementById('routeDue').classList.contains('late'), 'hub: Walk the route says Was due when the schedule has passed');
    delete s.routeSetup;
    const r3 = await open('app/', { data });
    ok(!/due/i.test(r3.d.getElementById('routeDue').textContent) && !r3.d.querySelector('#stats [data-f="overdue"]'), 'hub: no schedule, no due date, 90 day rule');
    ok(w.AceHub.routeInfo({ routeSetup: { everyDays: 'x' } }) === null, 'hub: a bad schedule is ignored');
  }
  // site spreadsheet
  {
    const data = dataSet(), now = Date.now(), s = data.sites[0];
    s.machines[0].name = '=HYPERLINK("http://x.test","click")'; s.machines[0].route = { crit: 'A' }; s.machines[0].cost = { annual: 9812.4 };
    s.machines[1].route = { crit: '<b>' };
    s.machines[2].spots = [{ id: 'main', name: 'Motor', last: { t: now - DAY, level: 1, mode: 'sensor', val: 0.0214 } }];
    s.routes = [{ id: 'r1', started: now - 2 * DAY, finished: now - 2 * DAY, checks: [{ id: 'c', label: 'Temperature', unit: '°F' }], items: [{ machineId: 'm2', status: 'ALERT', readings: { Temperature: 182, Note: '+cmd' } }] }];
    let blob = null;
    const { w, d, errors } = await open('app/', { data, before(w) { w.URL.createObjectURL = b => { blob = b; return 'blob:test'; }; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () {}; } });
    d.getElementById('csvBtn').click();
    const text = blob ? await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blob); }) : '';
    const lines = text.replace(/^\ufeff/, '').trim().split(/\r\n/);
    ok(lines.length === 7 && /^Site,Customer,Machine,Tag/.test(lines[0]) && /Last vibration check/.test(lines[0]) && /Running cost a year/.test(lines[0]), 'csv: header plus one row per machine at this site');
    ok(lines.some(l => l.includes(`"'=HYPERLINK(""http://x.test"",""click"")"`)), 'csv: a formula in a name is neutralised');
    const r1 = lines.find(l => l.includes('HYPERLINK'));
    ok(/,A,WATCH IT,Vibration check,/.test(r1) && /,9812,/.test(r1), 'csv: criticality, condition, source and running cost');
    const r2 = lines.find(l => l.includes('Cooling tower fan'));
    ok(/,,CALL ACE,PM route,/.test(r2) && /CALL ACE: Temperature 182 °F; Note \+cmd/.test(r2) && w.AceCSV.cell('+cmd') === "'+cmd" && w.AceCSV.cell('-2.5') === '-2.5' && w.AceCSV.cell('@SUM(A1)') === "'@SUM(A1)", 'csv: bad criticality left blank, route readings with units, formulas neutralised, numbers kept');
    ok(/,0\.021,/.test(lines.find(l => l.includes('Air compressor 1'))), 'csv: last vibration in in/s');
    ok(!errors.length, 'csv: no console errors');
  }
  // photo note shows up in the hub mail
  {
    const data = dataSet(); data.sites[0].machines[0].log.push({ t: Date.now() - 3600e3, tool: 'hub', text: 'Oil under pump', data: { photo: 'note:m1:x' } });
    const { d } = await open('app/', { data });
    ok(/Boiler feed pump[^\n]*Photo on the phone\./.test(decodeURIComponent(d.getElementById('sendAce').href)), 'hub mail: lists the photo as on the phone');
  }

  // ---------- third round: machine page ----------
  {
    const { d, errors } = await open('app/machine/?id=m2', { data: dataSet() });   // CALL ACE
    const box = d.getElementById('aceBox');
    ok(box && box.contains(d.getElementById('mailOne')) && box.contains(d.getElementById('callAce')) && d.querySelector('#acts #fixedBtn'), 'machine: CALL ACE head card has Call and Send; Mark as fixed is with the tools');
    ok(d.getElementById('callAce').getAttribute('href') === 'tel:+12094646428', 'machine: Call Ace dials Ace');
    ok(d.querySelector('#acts #noteBtn') && d.querySelector('#acts #fixedBtn') && ['Route', 'Cost', 'Map', 'Report'].every(t => [...d.querySelectorAll('#acts a')].some(a => a.textContent.trim() === t)) && !d.querySelector('#acts #mailOne'), 'machine: the tools, Photo and Mark as fixed; Send is not in the tool grid');
    const a = await open('app/machine/?id=m1', { data: dataSet() });   // WATCH IT
    ok(a.d.getElementById('aceBox') && a.d.getElementById('mailOne') && !a.d.getElementById('callAce'), 'machine: WATCH IT has Send, no Call');
    const g = await open('app/machine/?id=m3', { data: dataSet() });   // GOOD
    ok(!g.d.getElementById('aceBox') && !g.d.getElementById('fixedBtn') && /Send to Ace/.test(g.d.getElementById('mailOne').textContent) && g.d.getElementById('mailOne').closest('section').querySelector('#mH'), 'machine: GOOD moves Send to Ace down to Manage');
    ok(/condition update/.test(decodeURIComponent(g.d.getElementById('mailOne').href)), 'machine: GOOD share mail is a calm update');
    ok(!errors.length && !a.errors.length && !g.errors.length, 'machine Ace box: no console errors');
  }
  {
    const { w, d, errors } = await open('app/machine/?id=m2', { data: dataSet() });
    d.getElementById('fixedBtn').click();
    submit(sheet(d).querySelector('form'));
    ok(sheet(d) && /Say what was done/.test(sheet(d).querySelector('#fxErr').textContent) && !w.AceStore.machine('m2').log.some(e => e.fixed), 'mark fixed: asks what was done first');
    sheet(d).querySelector('#fxWhat').value = 'Replaced fan bearings and belt.';
    sheet(d).querySelector('#fxWho').value = 'Pat';
    sheet(d).querySelector('#fxJob').value = 'J-20417';
    submit(sheet(d).querySelector('form'));
    const e = stored(w).sites[0].machines.find(x => x.id === 'm2').log.slice(-1)[0];
    ok(e.fixed === true && e.tool === 'hub' && e.text === 'Marked fixed: Replaced fan bearings and belt. By Pat. Ace job J-20417.' && e.data.job === 'J-20417', 'mark fixed: logs a hub entry with fixed:true, who and job');
    ok(w.AceStore.condition(w.AceStore.machine('m2')).n === 0 && /Marked fixed/.test(d.getElementById('head').textContent) && !d.getElementById('aceBox'), 'mark fixed: condition resets and the Ace box goes away');
    const first = d.querySelector('#tlUl li');
    ok(first.dataset.fixed === '1' && /Marked fixed/.test(first.textContent) && /Replaced fan bearings/.test(first.textContent), 'mark fixed: timeline shows it on top');
    const h = await open('app/', { data: stored(w) });
    ok(![...h.d.querySelectorAll('#attUl [data-id]')].some(a => a.dataset.id === 'm2'), 'mark fixed: hub drops it from Needs attention');
    ok(!errors.length && !h.errors.length, 'mark fixed: no console errors');
  }
  {
    const dbs = new Map();
    const { w, d, errors } = await open('app/machine/?id=m3', { data: dataSet(), before(w) {
      w.indexedDB = createFakeIndexedDB(dbs); w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {};
      w.HTMLCanvasElement.prototype.getContext = () => null;   // jsdom has no canvas: the original photo is kept
    } });
    d.getElementById('noteBtn').click();
    const sh = sheet(d), inp = sh.querySelector('#ntPhoto');
    submit(sh.querySelector('form')); await tick(10);
    ok(/Add a photo or a note/.test(sh.querySelector('#ntErr').textContent), 'photo note: needs a photo or a note');
    const file = new w.File([new Uint8Array([255, 216, 255, 224, 1, 2, 3])], 'leak.jpg', { type: 'image/jpeg' });
    Object.defineProperty(inp, 'files', { configurable: true, get: () => [file] });
    inp.dispatchEvent(new w.Event('change'));
    sh.querySelector('#ntText').value = 'Oil under the coupling guard';
    submit(sh.querySelector('form')); await tick(80);
    const e = w.AceStore.machine('m3').log.slice(-1)[0];
    ok(e.tool === 'hub' && e.text === 'Oil under the coupling guard' && /^note:m3:/.test(e.data.photo) && e.level == null, 'photo note: logged as hub with a note: key and no level');
    const b = await w.AceStore.blobs.get(e.data.photo);
    ok(b && b.type === 'image/jpeg', 'photo note: the photo is in the file store, not the record');
    ok(!w.localStorage.getItem(KEY).includes('base64'), 'photo note: nothing heavy in localStorage');
    await tick(30);
    const img = d.querySelector('#tlUl img.tphoto');
    ok(img && img.getAttribute('src') === 'blob:test' && /Photo note/.test(d.querySelector('#tlUl li').textContent), 'photo note: shown in the timeline');
    ok(/Oil under the coupling guard \(photo on the phone\)/.test(decodeURIComponent(d.getElementById('mailOne').href)), 'photo note: listed in the mail as photo on the phone');
    ok(w.AceStore.condition(w.AceStore.machine('m3')).n === 1, 'photo note: does not change the condition');
    ok(!errors.length, 'photo note: no console errors' + (errors.length ? ' ' + errors.join(' | ') : ''));
  }
  // trends: vibration spots and route readings
  {
    const data = dataSet(), now = Date.now(), s = data.sites[0], m = s.machines[0];
    m.spots = [{ id: 'main', name: 'Motor DE', last: { t: now - DAY, level: 5, mode: 'sensor', val: 0.21 },
      hist: [{ t: now - 60 * DAY, level: 2, mode: 'sensor', val: 0.05 }, { t: now - 30 * DAY, level: 3, mode: 'sensor', val: 0.08 }, { t: now - DAY, level: 5, mode: 'sensor', val: 0.21 }] },
      { id: 's1', name: 'Pump end', last: { t: now - DAY, level: 1, mode: 'mic' }, hist: [{ t: now - DAY, level: 1, mode: 'mic' }] }];
    const chk = [{ id: 'c1', label: 'Temperature', unit: '°F', type: 'number', warn: '160', alert: '180', dir: 'high' }, { id: 'c2', label: 'Amps', unit: 'A', type: 'number' }, { id: 'c3', label: 'Visual check', type: 'pass' }];
    s.routeSetup = { checks: chk };
    s.routes = [
      { id: 'r1', started: now - 40 * DAY, finished: now - 40 * DAY, checks: chk, items: [{ machineId: 'm1', status: 'OK', readings: { Temperature: 140, 'Visual check': 'pass' }, t: now - 40 * DAY }] },
      { id: 'r2', started: now - 9 * DAY, finished: now - 9 * DAY, checks: chk, items: [{ machineId: 'm1', status: 'WATCH', readings: { Temperature: '155', Amps: 22.5 }, vib: { overall: 0.09 }, t: now - 9 * DAY }] }];
    const { d, errors } = await open('app/machine/?id=m1', { data });
    const sp = d.querySelector('#spots svg.spark');
    ok(sp && sp.querySelector('line.lim.w') && sp.querySelector('line.lim.a') && sp.querySelector('polyline.sl').getAttribute('points').split(' ').length === 3, 'trends: spot sparkline with WATCH IT and CALL ACE lines');
    ok(/Last 0\.210 in\/s, was 0\.050 in\/s/.test(sp.getAttribute('aria-label')) && /WATCH IT at 0\.070 in\/s, CALL ACE at 0\.180 in\/s/.test(sp.getAttribute('aria-label')), 'trends: spot sparkline has a spoken summary');
    ok(d.querySelectorAll('#spots svg.spark').length === 1, 'trends: no sparkline for a phone mic spot');
    const rt = d.getElementById('routeTrends');
    ok(!rt.hidden, 'trends: route readings section shows');
    const temp = rt.querySelector('[data-label="Temperature"]');
    ok(temp && temp.querySelector('svg.spark line.lim.w') && temp.querySelector('svg.spark line.lim.a') && /155 °F now, 140 on/.test(temp.textContent), 'trends: temperature line with its limits');
    ok(/22\.5 A on/.test(rt.querySelector('[data-label="Amps"]').textContent) && !rt.querySelector('[data-label="Amps"] svg'), 'trends: one reading shows as text until the next route');
    ok(!rt.querySelector('[data-label="Visual check"]') && rt.querySelector('[data-label="Vibration"]'), 'trends: pass or fail checks left out, route vibration kept');
    ok(!errors.length, 'trends: no console errors');
    const n = await open('app/machine/?id=m4', { data: dataSet() });
    ok(n.d.getElementById('routeTrends').hidden && !n.d.querySelector('svg.spark'), 'trends: nothing drawn without readings');
  }
  // machine page: bad stored types do not crash
  {
    const data = dataSet(); const m = data.sites[0].machines[0];
    m.notes = 42; m.log.push({ t: Date.now() - 100, tool: 'vib', level: 9, text: 7 }, { t: Date.now() - 50, tool: 'route', status: '<img src=x onerror=alert(1)>' });
    const { d, errors } = await open('app/machine/?id=m1', { data });
    ok(d.getElementById('mName') && !d.querySelector('#main img[onerror]') && !errors.length, 'machine: odd stored types render without errors' + (errors.length ? ' ' + errors.join(' | ') : ''));
  }

  // ---------- third round: settings ----------
  {
    const dbs = new Map(), data = dataSet(), s = data.sites[0], now = Date.now();
    s.map = { kind: 'picture', w: 100, h: 80 };
    s.routes = [{ id: 'r1', started: now, finished: now, items: [{ machineId: 'm1', status: 'OK', photos: ['photo:r1:m1:1'] }] }];
    s.machines[0].log.push({ t: now, tool: 'hub', text: 'Leak', data: { photo: 'note:m1:a' } });
    s.machines[1].spots = [{ id: 'main', name: 'Motor', photoKey: 'spot:m2:main' }];
    let blob = null;
    const before = w => {
      w.indexedDB = createFakeIndexedDB(dbs);
      w.URL.createObjectURL = b => { blob = b; return 'blob:test'; }; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () {};
      w.localStorage.setItem('ace-report-notes-v1', JSON.stringify({ 'site:sA': 'Thanks for having us out.' }));
    };
    const { w, d, errors } = await open('app/settings/', { data, before });
    const jpg = () => new w.Blob([new Uint8Array([255, 216, 255, 1, 2])], { type: 'image/jpeg' });
    for (const k of ['map:sA', 'photo:r1:m1:1', 'note:m1:a', 'spot:m2:main']) await w.AceStore.blobs.put(k, jpg());
    await w.AceStore.blobs.put('other:thing', jpg());
    ok(JSON.stringify(w.AceSettings.blobKeys(w.AceStore.get()).filter(k => !/^map:sB/.test(k)).sort()) === JSON.stringify(['map:sA', 'note:m1:a', 'photo:r1:m1:1', 'spot:m2:main']), 'backup: finds map, route, note and spot picture keys');
    const cb = d.getElementById('withPhotos'); cb.checked = true; cb.dispatchEvent(new w.Event('change')); await tick(80);
    ok(/4 pictures, about/.test(d.getElementById('photoHint').textContent), 'backup: size warning counts the pictures');
    d.getElementById('exportBtn').click(); await tick(120);
    const text = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blob); });
    const bk = JSON.parse(text);
    ok(bk.files && Object.keys(bk.files).length === 4 && Object.values(bk.files).every(u => /^data:image\/jpeg;base64,/.test(u)) && !bk.files['other:thing'], 'backup: photos and map pictures go in the file');
    ok(bk.notes && bk.notes['site:sA'] === 'Thanks for having us out.', 'backup: report notes go in the file');
    // restore on a fresh phone, with a hostile extra picture and a different Send to Ace address
    bk.files['map:evil'] = 'data:text/html;base64,PHNjcmlwdD4=';
    bk.files['../x'] = bk.files['map:sA'];
    bk.data.settings.mail = 'someone@else.test';
    const dbs2 = new Map();
    const r = await open('app/settings/', { data: { v: 1, sites: [], settings: { mail: 'j.naisbitt@aceelectricmotor.com' } }, before(w2) { w2.indexedDB = createFakeIndexedDB(dbs2); } });
    const inp = r.d.getElementById('importFile');
    Object.defineProperty(inp, 'files', { configurable: true, get: () => [new r.w.File([JSON.stringify(bk)], 'b.json')] });
    inp.dispatchEvent(new r.w.Event('change')); await tick(60);
    ok(/plus 4 pictures/.test(sheet(r.d).textContent) && sheet(r.d).querySelector('#rMail') && /someone@else\.test/.test(sheet(r.d).textContent), 'restore: says how many pictures and asks about the other email');
    ok(!sheet(r.d).querySelector('#rReplace'), 'restore: on an empty phone there is one button, nothing to add to or replace'); sheet(r.d).querySelector('#rMerge').click(); await tick(250);
    ok(r.w.AceStore.allMachines().length === 7 && r.w.AceStore.settings().mail === 'j.naisbitt@aceelectricmotor.com', 'restore: replace keeps this phone\'s Send to Ace email unless ticked');
    const got = await Promise.all(['map:sA', 'photo:r1:m1:1', 'note:m1:a', 'spot:m2:main', 'map:evil'].map(k => r.w.AceStore.blobs.get(k)));
    ok(got.slice(0, 4).every(b => b && b.type === 'image/jpeg') && !got[4], 'restore: pictures come back, a non-image is skipped');
    ok(JSON.parse(r.w.localStorage.getItem('ace-report-notes-v1'))['site:sA'] === 'Thanks for having us out.', 'restore: report notes come back');
    // spreadsheet of every machine from settings
    blob = null; d.getElementById('csvBtn').click();
    const csv = await new Promise(res => { const fr = new w.FileReader(); fr.onload = () => res(fr.result); fr.readAsText(blob); });
    ok(csv.trim().split(/\r\n/).length === 8 && /South Warehouse,,Dock fan/.test(csv), 'settings: spreadsheet covers every site');
    ok(!errors.length && !r.errors.length, 'backup with photos: no console errors' + (errors.concat(r.errors).length ? ' ' + errors.concat(r.errors).join(' | ') : ''));
  }

  // ---------- wave 2: Home says each thing once ----------
  {
    const data = dataSet(); data.sites[0].id = 'demo-valley-foods'; data.sites[0].name = 'Valley Foods (sample plant)'; data.sites[0].customer = 'Valley Foods (sample)'; data.sites[0].demo = true;
    data.current = { site: 'demo-valley-foods' };
    data.sites[0].machines.forEach(m => m.log.forEach(e => { if (e.text) e.text = 'Shaking went up at the fan end, a lot more than last month. That points to imbalance, such as ice or buildup on the blades or a lost balance weight. Send this to Ace now.'; }));
    const { d, errors } = await open('app/', { data });
    const sub = d.getElementById('helloSub');
    ok((sub.textContent.match(/Valley Foods/g) || []).length === 1 && !/\(sample/i.test(sub.textContent) && d.querySelector('#helloMark[href="demo/"]') && /made-up/.test(d.getElementById('helloMark').getAttribute('aria-label')), 'home: the site shows once, with one small sample mark');
    ok([...d.querySelectorAll('#stats .mc-win')].map(b => b.dataset.f).slice(0, 5).join() === '5,4,3,2,1', 'home: the five levels in order, worst first');
    ok(d.querySelector('#stats [data-f="nc"]') && d.querySelector('#stats .mc-all[data-f="all"]') && d.querySelector('#stats [data-f="overdue"]'), 'home: Not checked, Overdue and All are one tap each');
    ok(!/CALL ACE|FIX SOON|WATCH IT/.test(d.querySelector('#stats .mc-say').textContent) && /All\s*6/.test(d.querySelector('#stats .mc-all').textContent), 'home: the headline line does not repeat the level counts');
    const allText = d.getElementById('main').textContent;
    ok((allText.match(/need a look/g) || []).length === 1, 'home: "need a look" is said once');
    const site = [...d.querySelectorAll('#siteList [data-site]')].find(r => r.dataset.site === 'demo-valley-foods');
    ok(site && (site.textContent.match(/Valley Foods/g) || []).length === 1 && /sample/i.test(site.textContent), 'home: the sites list shows the sample site once, marked');
    const mail = decodeURIComponent(d.getElementById('sendAce').href);
    ok(/subject=Valley Foods \(sample plant\)/.test(mail), 'home: Send to Ace says it is the sample plant');
    ok(/lost balance weight\. /.test(mail) && !/Send this to Ace now/.test(mail), 'home: a long finding is cut at a sentence, not mid-word');
    ok(!errors.length, 'home wave 2: no console errors' + (errors.length ? ' ' + errors.join(' | ') : ''));
  }
  {
    const data = dataSet(), now = Date.now(); data.settings = { mail: 'service@example.test' };
    data.sites[0].routes = [{ id: 'r1', name: 'Walk', started: now - 3600e3, finished: null, items: [{ machineId: 'm1', status: 'OK' }, { machineId: 'm2', status: 'WATCH' }, { machineId: 'm3', status: '' }] }];
    const { d } = await open('app/', { data });
    const due = d.getElementById('routeDue');
    ok(!due.hidden && /Route in progress/.test(due.textContent) && /2 of 6/.test(due.textContent) && due.getAttribute('href') === 'route/', 'home: an open route walk shows how far it got, one tap back');
    ok(/Please reply to this email/.test(decodeURIComponent(d.getElementById('sendAce').href)), 'home: Send to Ace with no name or phone asks for a reply');
  }
  {
    const { d, w, navs } = await open('app/');
    const first = d.querySelector('#welcome a[href="vibration/"]');
    ok(first && /Check a machine/.test(first.textContent) && d.querySelectorAll('#welcome li').length === 5, 'first open: one red button and the five answers');
    first.click(); await tick(10);
    const ms = w.AceStore.allMachines();
    ok(ms.length === 1 && ms[0].machine.name === 'Machine 1' && navs.some(n => n === 'nav:' + w.AceUI.toolUrl('vib', ms[0].machine.id)), 'first open: Check a machine makes Machine 1 and goes straight to its START');
  }
  // ---------- wave 2: a backup is only noted once the file is seen ----------
  {
    const { w, d } = await open('app/settings/', { data: dataSet(), before(w) { w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () {}; } });
    const toasts = () => [...d.querySelectorAll('.ace-toast')].map(t => t.textContent).join(' | ');
    d.getElementById('exportBtn').click(); await tick(20);
    ok(sheet(d) && /Did the backup save\?/.test(sheet(d).textContent) && /ace-reliability-backup-/.test(sheet(d).textContent) && !/saved to your downloads/i.test(toasts()), 'backup: asks whether the file saved, never says saved');
    ok(!w.AceStore.get().lastBackup && !/Last backup/.test(d.getElementById('bkMeta').textContent), 'backup: not noted before the file is seen');
    sheet(d).querySelector('#bkSeen').click(); await tick(20);
    ok(w.AceStore.get().lastBackup > 0 && /Last backup/.test(d.getElementById('bkMeta').textContent) && !sheet(d), 'backup: I see the file notes it');
    const r = await open('app/settings/', { data: dataSet(), before(w) { w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () { throw new Error('blocked'); }; } });
    r.d.getElementById('exportBtn').click(); await tick(20);
    ok(sheet(r.d) && /would not save the file/.test(sheet(r.d).textContent) && !r.w.AceStore.get().lastBackup, 'backup: a refused save says so and notes nothing');
  }

  // ---------- walking the site: the route leads where machines have spots; the sample plant for showings ----------
  {
    const spots = () => [{ id: 'main', name: 'Motor outboard' }, { id: 's1', name: 'Fan bearing' }];
    const routeData = (run) => { const data = dataSet(); data.sites[0].machines.forEach(m => { m.spots = spots(); });
      if (run) data.sites[0].routes = [{ id: 'run1', name: 'PM route', started: Date.now() - 3600e3, finished: null, items: [{ machineId: 'm1', status: 'OK' }, { machineId: 'm2', status: 'WATCH' }] }]; return data; };
    let { d, errors } = await open('app/', { data: routeData() });
    const go = d.getElementById('goCheck'), rt = d.getElementById('routeDue');
    ok(rt.classList.contains('btn-primary') && !go.classList.contains('btn-primary') && /Start route/.test(rt.textContent) && /6 machines/.test(rt.textContent) && rt.getAttribute('href') === 'route/?go=1' && /Check one machine/.test(go.textContent) && d.getElementById('tools').classList.contains('hm-route'),
      'home: machines with spots: Start route is the red first button (one tap starts it), Check one machine steps back');
    ({ d } = await open('app/', { data: routeData(true) }));
    ok(/Resume route/.test(d.getElementById('routeDue').textContent) && /2 of 6 done/.test(d.getElementById('routeDue').textContent) && d.getElementById('routeDue').classList.contains('btn-primary'), 'home: an open route says Resume route, 2 of 6 done');
    ({ d } = await open('app/', { data: dataSet() }));
    ok(d.getElementById('goCheck').classList.contains('btn-primary') && /Check a machine/.test(d.getElementById('goCheck').textContent) && !d.getElementById('routeDue').classList.contains('btn-primary'), 'home: machines without spots keep Check a machine first, as before');
    // first screen (machines, no readings yet) on a route site: Start route leads, one machine is the second choice
    const fresh2 = routeData(); fresh2.sites = [fresh2.sites[0]]; fresh2.sites[0].machines.forEach(m => { m.log = []; });
    ({ d } = await open('app/', { data: fresh2 }));
    const fo = d.querySelector('#welcome [data-fo="route"]');
    ok(fo && /Start route/.test(fo.textContent) && fo.getAttribute('href') === 'route/?go=1' && d.querySelector('#welcome [data-fo="check"]') && /Check one machine/.test(d.querySelector('#welcome [data-fo="check"]').textContent) && d.getElementById('tools').hidden,
      'home first screen on a route site: Start route leads, Check one machine second, no second pair of buttons');
    ok(!errors.length, 'home route buttons: no console errors ' + errors.join(' | '));
  }
  {
    // Showing the sample plant: one tap from the site switcher or Settings, real sites hidden, Back to my sites just as close
    const data = dataSet(), demoSite = { id: 'demo-valley-foods', name: 'Valley Foods', demo: true, customer: 'Sample plant, made-up data', machines: [machine('demo-m01', 'Evaporator fan 4', [], { demo: true })] };
    data.sites.push(demoSite);
    let { w, d, errors } = await open('app/', { data });
    const real = JSON.stringify(w.AceStore.sites().filter(x => !x.demo));
    d.querySelector('.site-chip').click(); await tick(20);
    ok(sheet(d) && sheet(d).querySelector('[data-sample]') && /Show the sample plant/.test(sheet(d).textContent), 'site switcher: Show the sample plant, one tap');
    w.AceUI.close();
    // what the tap does, without loading demo.js in this test: the sample is current, then the showing starts
    w.AceStore.setCurrentSite('demo-valley-foods'); w.AceStore.startShowing('sA'); w.dispatchEvent(new w.CustomEvent('ace:site')); await tick(20);
    const siteNames = [...d.querySelectorAll('#siteList [data-site]')].map(li => li.dataset.site);
    ok(siteNames.join() === 'demo-valley-foods' && !d.getElementById('backMine').hidden && d.getElementById('addSite').hidden && d.getElementById('moveMachine').hidden && !/North Plant|South Warehouse/.test(d.getElementById('sites').textContent),
      'home while showing: only the sample plant is listed, no real site name, Back to my sites in place of Add');
    ok(!d.getElementById('goReal'), 'home while showing: no button that opens a real site');
    d.querySelector('.site-chip').click(); await tick(20);
    ok(sheet(d) && /Back to my sites/.test(sheet(d).querySelector('[data-back]').textContent) && !/North Plant|South Warehouse/.test(sheet(d).textContent) && !sheet(d).querySelector('[data-new]'), 'site switcher while showing: Back to my sites first, no real site listed');
    sheet(d).querySelector('[data-back]').click(); await tick(20);
    ok(w.AceStore.currentSite().id === 'sA' && !w.AceStore.showing() && /North Plant/.test(d.getElementById('helloSub').textContent) && JSON.stringify(w.AceStore.sites().filter(x => !x.demo)) === real, 'Back to my sites: on North Plant again, real sites exactly as they were');
    ok(!errors.length, 'showing: no console errors ' + errors.join(' | '));
    // Settings while showing
    data.current = { site: 'demo-valley-foods', showing: true, back: 'sA' };
    ({ d } = await open('app/settings/', { data }));
    ok(/Back to my sites/.test(d.getElementById('demoShow').textContent) && d.getElementById('demoLink').hidden, 'settings while showing: Back to my sites');
    // deleting the sample plant from Home keeps the pictures of a machine the person added there
    const d2 = dataSet(); d2.sites.push(JSON.parse(JSON.stringify(demoSite))); d2.sites[2].machines.push(machine('own1', 'My own pump', [{ t: Date.now(), tool: 'hub', text: 'note', data: { photo: 'photo:own1:1' } }], { spots: [{ id: 'main', name: 'Pump', photoKey: 'spot:own1:main' }] }));
    d2.sites[2].machines[0].spots = [{ id: 'main', name: 'Fan', photoKey: 'spot:demo-m01:main' }];
    const gone = [];
    const r2 = await open('app/', { data: d2 });
    r2.w.AceStore.blobs.del = k => { gone.push(k); return Promise.resolve(); };
    r2.w.AceUI.confirm = () => Promise.resolve(true);
    r2.d.querySelector('#siteList [data-site="demo-valley-foods"] [data-act="delete"]').click(); await tick(30);
    ok(gone.includes('spot:demo-m01:main') && !gone.includes('spot:own1:main') && !gone.includes('photo:own1:1') && r2.w.AceStore.machine('own1'), 'deleting the sample plant on Home removes its own pictures, never those of a machine the person added');
  }

  console.log(results.join('\n'));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log(results.join('\n')); console.error(e); process.exit(1); });
