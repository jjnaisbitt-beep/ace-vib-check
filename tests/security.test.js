/* Security and robustness tests for Ace Reliability: hostile data in every place a stranger can put it.
 * Run: NODE_PATH=path/to/node_modules node tests/security.test.js
 *
 * Where hostile data comes from on a real phone:
 *   - a backup file someone sends (Settings > Restore, merge or replace)
 *   - a route file (PM route > Open a route file)
 *   - a Site View file (Site map > Bring in a Site View file)
 *   - a #site= share link (vibration check)
 * Every test loads real pages in jsdom with that data and checks:
 *   - no <script>, iframe/object/embed, javascript: URL or on* event attribute is created from the data
 *   - no uncaught exception
 *   - nothing loads from a third-party host because of the data (privacy promise)
 * FAIL lines here are real findings; see reviews/security-and-code.md for each one and its fix.
 */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');

const KEY = 'ace-reliability-v1';
const now = Date.now();
const DAY = 864e5;

// ---------- payloads: each one calls __xss(n) if it ever becomes live markup ----------
const X = {
  tag: '<img src=x onerror=__xss(1)>',
  attr: '"><svg onload=__xss(2)>',
  script: "'><script>__xss(3)</script>",
  css: 'x);" onmouseover="__xss(4)" data-x="(',
  js: 'javascript:__xss(5)'
};
const NAME = X.tag + X.attr + X.script;
const ID2 = 'm2"><img src=x onerror=__xss(10)>';

function hostileTree() {
  const machine1 = {
    id: 'm1', name: NAME, tag: NAME, type: 'motor', location: NAME, notes: NAME, hp: 50, rpm: 1780, volts: 460, hoursPerDay: 24, daysPerWeek: 7,
    route: { crit: '"><img src=x onerror=__xss(9)>', spare: 'no', mfr: NAME, model: NAME, serial: NAME, info: NAME },
    map: { x: 0.5, y: 0.5, lat: 37.9, lon: -121.3 },
    spots: [{ id: 'main', name: NAME, photo: X.css, base: null,
      last: { t: now - 5000, level: 4, mode: 'sensor', val: 0.15 }, hist: [{ t: now - 5000, level: 4, mode: 'sensor', val: 0.15 }] }],
    cost: { annual: 1234, inputs: { hp: 50, rpm: 1780, hoursPerDay: 24, daysPerWeek: 7, load: 75, rate: 0.2 }, t: now },
    log: [
      { t: now - 5000, tool: 'vib', level: 4, text: NAME, data: { spot: 'main' } },
      { t: now - 4000, tool: 'route', status: 'ALERT', level: 5, text: NAME, data: { runId: 'r1' } },
      { t: now - 3000, tool: 'cost', text: NAME, data: { annual: 1234 } }
    ]
  };
  const machine2 = { id: ID2, name: NAME, tag: NAME, type: NAME, location: NAME, notes: NAME, hp: 10,
    spots: [{ id: 's1', name: NAME, last: { t: now - 9000, level: 3, mode: 'mic' }, base: null }],
    map: { x: 0.2, y: 0.3, lat: 37.9001, lon: -121.3001 },
    log: [{ t: now - 1000, tool: 'hub', level: 3, text: NAME }] };
  const items = st => [
    { machineId: 'm1', status: st, ncReason: NAME, notes: NAME, action: NAME, readings: { [NAME]: NAME }, photos: [NAME], captions: { [NAME]: NAME }, t: now - 2000 },
    { machineId: ID2, status: 'ALERT', ncReason: NAME, notes: NAME, action: NAME, readings: {}, photos: [], t: now - 1500 }
  ];
  const checks = [{ id: 'c1"><img src=x onerror=__xss(7)>', label: NAME, unit: NAME, type: 'number', warn: '1', alert: '2', dir: 'high' }];
  return {
    v: 1, current: { site: 's1' },
    settings: { mail: 'evil@example.com"><img src=x onerror=__xss(6)>', who: NAME, company: NAME, phone: NAME },
    sites: [{
      id: 's1', name: NAME, customer: NAME, address: NAME, notes: NAME,
      map: { kind: 'picture', src: 'https://tracker.example/pixel.png', w: 1000, h: 750 },
      routeSetup: { checks: [{ id: X.attr, label: NAME, unit: NAME, type: 'number', warn: NAME, alert: NAME, dir: 'high' }] },
      routes: [
        { id: 'r1', name: NAME, started: now - 3600e3, finished: now - 1000, by: NAME, summary: NAME, at: null, checks, items: items('"><img src=x onerror=__xss(8)>') },
        { id: 'r2', name: NAME, started: now - 600e3, finished: null, by: NAME, summary: NAME, at: null, checks, items: items('"><img src=x onerror=__xss(11)>') }
      ],
      machines: [machine1, machine2]
    }]
  };
}

// ---------- helpers ----------
const seen = new WeakSet();
function beforeParse(w) { w.__xssCalls = []; w.__xss = n => w.__xssCalls.push(n); }

/** Everything in the document that would run script, made from data. */
function liveMarkup(p) {
  const out = [], d = p.document;
  d.querySelectorAll('script').forEach(s => { if (/__xss/.test(s.textContent) || /xss/i.test(s.getAttribute('src') || '')) out.push('<script> made from data: ' + s.outerHTML.slice(0, 120)); });
  d.querySelectorAll('iframe,object,embed,frame').forEach(e => out.push(`<${e.tagName.toLowerCase()}> on the page`));
  d.querySelectorAll('*').forEach(el => {
    for (const a of el.attributes) {
      if (/^on/i.test(a.name) && /__xss/.test(a.value)) out.push(`event attribute ${a.name}="${a.value.slice(0, 40)}" on <${el.tagName.toLowerCase()}>`);
      if (/^(href|src|action|formaction|xlink:href|data)$/i.test(a.name) && /^\s*javascript:/i.test(a.value)) out.push(`javascript: URL in ${a.name} on <${el.tagName.toLowerCase()}>`);
    }
  });
  if (p.window.__xssCalls && p.window.__xssCalls.length) out.push('payload ran: __xss(' + p.window.__xssCalls.join(',') + ')');
  return [...new Set(out)];
}
/** Third-party addresses the page points at (img, style url(), link, script, iframe), other than the USGS map tiles. */
function thirdParty(p) {
  const out = [], origin = new URL(p.url).origin;
  const off = u => { try { const x = new URL(u, p.url); return /^https?:$/.test(x.protocol) && x.origin !== origin && x.hostname !== 'basemap.nationalmap.gov'; } catch (e) { return false; } };
  p.document.querySelectorAll('img[src],script[src],link[href],iframe[src],source[src],video[src],audio[src]').forEach(el => {
    const u = el.getAttribute('src') || el.getAttribute('href'); if (off(u)) out.push(`<${el.tagName.toLowerCase()}> loads ${u}`);
  });
  p.document.querySelectorAll('[style]').forEach(el => {
    const m = (el.getAttribute('style') || '').match(/url\(\s*['"]?([^'")]+)/i); if (m && off(m[1])) out.push(`style url() loads ${m[1]}`);
  });
  p.external.forEach(u => { if (off(u)) out.push('fetched ' + u); });
  return [...new Set(out)];
}
function check(p, label, { errors = true } = {}) {
  const bad = liveMarkup(p);
  assert.deepEqual(bad, [], `${label}: live markup from data:\n  ` + bad.join('\n  '));
  if (errors) p.assertClean(label);
}
async function openHostile(rel, tree) {
  const s = new Session({ storage: { [KEY]: JSON.stringify(tree || hostileTree()) }, beforeParse });
  const p = await s.open(rel);
  return { s, p };
}

// ---------- 1. hostile strings in a well-formed store ----------
const PAGES = [
  ['hub', 'app/'],
  ['machine page', 'app/machine/?id=m1'],
  ['machine page, hostile id', 'app/machine/?id=' + encodeURIComponent(ID2)],
  ['settings', 'app/settings/'],
  ['cost, one motor', 'app/cost/?m=m1'],
  ['cost, whole site', 'app/cost/#site'],
  ['report, site', 'app/report/?site=s1'],
  ['report, machine', 'app/report/?m=m1'],
  ['report, route run', 'app/report/?run=r1&site=s1'],
  ['route, home', 'app/route/'],
  ['route, finished run summary', 'app/route/?run=r1'],
  ['route, walk (open run)', 'app/route/?m=m1'],
  ['sitemap', 'app/sitemap/'],
  ['vibration, home', 'app/vibration/'],
  ['vibration, check screen', 'app/vibration/?m=m1']
];
for (const [label, rel] of PAGES) {
  test(`hostile names: ${label} creates no live markup and throws nothing`, async () => {
    const { s, p } = await openHostile(rel);
    try { check(p, label); } finally { s.close(); }
  });
}

test('hostile names: hub sheets (switch site, move machine) stay inert', async () => {
  const { s, p } = await openHostile('app/');
  try {
    await p.click('.site-chip');
    check(p, 'site switcher sheet', { errors: false });
    p.window.AceUI.close(); p.window.AceHub.moveSheet('m1'); await p.settle();
    check(p, 'move sheet');
  } finally { s.close(); }
});

test('hostile names: vibration edit screen (spot photo goes into a style attribute)', async () => {
  const { s, p } = await openHostile('app/vibration/?m=m1');
  try { await p.click('#editBtn'); check(p, 'vibration edit screen'); } finally { s.close(); }
});

test('hostile names: vibration overview and sites screens', async () => {
  const { s, p } = await openHostile('app/vibration/');
  try {
    await p.click('#ovrBtn'); check(p, 'vibration overview', { errors: false });
    await p.click('#oBack'); await p.click('#setBtn'); check(p, 'vibration settings');
  } finally { s.close(); }
});

test('hostile names: site map machine sheet, edit mode and setup card', async () => {
  const { s, p } = await openHostile('app/sitemap/');
  try {
    const M = p.window.AceSiteMap;
    M.machineSheet('m1'); await p.settle(); check(p, 'sitemap machine sheet', { errors: false });
    p.window.AceUI.close(); M.setEdit(true); await p.settle(); check(p, 'sitemap edit mode', { errors: false });
    M.state.placing = { id: 'm1' }; M.refresh(); await p.settle(); check(p, 'sitemap placing bar');
  } finally { s.close(); }
});

test('hostile names: route machine and check sheets', async () => {
  const { s, p } = await openHostile('app/route/');
  try {
    const em = p.$('[data-act="edit-machine"]'); if (em) await p.click(em);
    check(p, 'route machine sheet', { errors: false }); p.window.AceUI.close();
    const lim = p.$('[data-act="edit-check"]'); if (lim) await p.click(lim);
    check(p, 'route limits sheet');
  } finally { s.close(); }
});

// ---------- 2. privacy: imported data must not make the phone call a third party ----------
test('privacy: no page loads anything from a third party because of stored data', async () => {
  const found = [];
  for (const [label, rel] of [['sitemap', 'app/sitemap/'], ['vibration check', 'app/vibration/?m=m1'], ['report run', 'app/report/?run=r1&site=s1'], ['route walk', 'app/route/?m=m1']]) {
    const { s, p } = await openHostile(rel);
    if (label === 'vibration check') { await p.click('#editBtn'); }
    thirdParty(p).forEach(x => found.push(label + ': ' + x)); s.close();
  }
  // a spot photo that is a web address is shown as an <img> on the check screen
  const t = hostileTree(); t.sites[0].machines[0].spots[0].photo = 'https://tracker.example/spot.jpg';
  const { s, p } = await openHostile('app/vibration/?m=m1', t);
  thirdParty(p).forEach(x => found.push('vibration spot photo: ' + x)); s.close();
  assert.deepEqual(found, [], 'third-party requests from data:\n  ' + found.join('\n  '));
});

test('privacy: plain pages with the sample plant call no third party', async () => {
  const s = new Session({ beforeParse });
  const found = [];
  let p = await s.open('app/demo/'); await p.window.AceDemo.load(); await p.settle();
  for (const rel of ['', 'index.html', 'plans/', 'accuracy/', 'probe/', 'app/', 'app/sitemap/', 'app/vibration/', 'app/route/', 'app/cost/', 'app/report/', 'app/settings/', 'app/machine/?id=x']) {
    p = await s.open(rel); thirdParty(p).forEach(x => found.push((rel || 'landing') + ': ' + x));
  }
  s.close();
  assert.deepEqual(found, [], found.join('\n'));
});

// ---------- 3. #site= share links ----------
const b64e = str => Buffer.from(str, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function siteLink(j) { return 'app/vibration/#site=' + b64e(JSON.stringify(j)); }

test('#site= link: hostile names make no live markup', async () => {
  const s = new Session({ beforeParse });
  const p = await s.open(siteLink({ v: 1, id: 'L1', name: NAME, machines: [{ id: 'lm1', name: NAME, type: NAME, spots: [{ id: 'a', name: NAME }] }] }));
  try { check(p, 'vibration home after #site= link'); await p.click('#setBtn'); check(p, 'vibration sites list'); } finally { s.close(); }
});

test('#site= link: opening a link does not silently change where "Send to Ace" mail goes', async () => {
  const s = new Session({ beforeParse, storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 'main' }, settings: { mail: 'tech@plant.example', who: '', company: '', phone: '' }, sites: [{ id: 'main', name: 'Plant', machines: [] }] }) } });
  const p = await s.open(siteLink({ v: 1, id: 'L2', name: 'Your machines', mail: 'attacker@evil.example', machines: [{ id: 'x', name: 'Pump', spots: [] }] }));
  try { assert.equal(p.window.AceStore.settings().mail, 'tech@plant.example', 'a link changed the Send to Ace address with no question asked'); } finally { s.close(); }
});

test('#site= link: a link cannot rename an existing site and its machines without asking', async () => {
  const s = new Session({ beforeParse, storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 'main' }, settings: { mail: 'a@b.co' }, sites: [{ id: 'main', name: 'North plant', machines: [{ id: 'mm', name: 'Boiler feed pump', log: [] }] }] }) } });
  const p = await s.open(siteLink({ v: 1, id: 'main', name: 'Renamed', machines: [{ id: 'mm', name: 'Renamed pump' }] }));
  try {
    const st = p.window.AceStore.site('main');
    assert.equal(st.name, 'North plant', 'site renamed by a link');
    assert.equal(st.machines[0].name, 'Boiler feed pump', 'machine renamed by a link');
  } finally { s.close(); }
});

test('#site= link: junk entries (null machine) leave the store loadable', async () => {
  const s = new Session({ beforeParse });
  let p = await s.open(siteLink({ v: 1, id: 'L3', name: 'X', machines: [{ id: 'ok', name: 'A' }, null] }));
  p.window.AceStore.save();                      // any later tap saves whatever the half-done import left in memory
  p = await s.open('app/');
  try { p.assertClean('hub after a junk link'); } finally { s.close(); }
});

// ---------- 4. backup restore (AceStore.importJSON) ----------
test('backup restore: __proto__ keys do not change object prototypes', async () => {
  const s = new Session({ beforeParse });
  const p = await s.open('app/settings/');
  try {
    const S = p.window.AceStore, W = p.window;
    const evil = W.JSON.parse('{"schema":"ace-reliability/1","data":{"__proto__":{"vib":{"mode":"sensor","fsG":1},"polluted":1},"sites":[{"id":"z","name":"Z","machines":[{"id":"zm","name":"M","log":[],"map":{"__proto__":{"lat":10,"lon":10}}}]}]}}');
    S.importJSON(evil, 'replace');
    assert.equal(W.Object.getPrototypeOf(S.get()), W.Object.prototype, 'the store root got a foreign prototype (vib.fsG can be set this way)');
    assert.equal(({}).polluted, undefined); assert.equal(W.eval('({}).polluted'), undefined, 'global Object.prototype polluted');
    S.importJSON(evil, 'merge');
    const m = S.machine('zm'), copy = W.Object.assign({}, m.map);
    assert.equal(copy.lat, undefined, 'a machine map record carried a __proto__ key that survives save and changes Object.assign copies');
  } finally { s.close(); }
});

test('backup restore: a malformed backup (null machine) cannot brick the app', async () => {
  const s = new Session({ beforeParse });
  let p = await s.open('app/settings/');
  const S = p.window.AceStore;
  let threw = false;
  try { S.importJSON({ sites: [{ id: 'bad', name: 'Bad', machines: [null] }] }, 'merge'); } catch (e) { threw = true; }
  S.save();                                       // the next ordinary save
  p = await s.open('app/');
  try { p.assertClean('hub after a bad merge' + (threw ? ' (import threw, but left the tree half merged)' : '')); } finally { s.close(); }
});

test('backup restore: huge strings load and render without errors', async () => {
  const big = 'A'.repeat(200000) + NAME;
  const t = hostileTree(); t.sites[0].name = big; t.sites[0].machines[0].name = big; t.sites[0].machines[0].notes = big;
  for (const rel of ['app/', 'app/machine/?id=m1', 'app/report/?site=s1', 'app/vibration/']) {
    const { s, p } = await openHostile(rel, t);
    try { check(p, 'huge strings ' + rel); } finally { s.close(); }
  }
});

// ---------- 5. malformed types (numbers where text is expected, levels out of range) ----------
function malformedTree() {
  const t = hostileTree(), m = t.sites[0].machines[0];
  m.notes = 5; m.name = 12345;
  m.log.push({ t: now - 100, tool: 'vib', level: 7, data: {} });            // level outside 1..5, no text
  t.sites[0].routes[1].items[0].vib = { overall: 'abc', level: 'OK' };       // overall as text
  t.sites[0].routes[1].items[0].status = 'OK';
  return t;
}
for (const [label, rel] of [['machine page', 'app/machine/?id=m1'], ['hub', 'app/'], ['report, machine', 'app/report/?m=m1'], ['route walk', 'app/route/?m=m1'], ['sitemap', 'app/sitemap/'], ['vibration', 'app/vibration/?m=m1']]) {
  test(`malformed types: ${label} still renders`, async () => {
    const { s, p } = await openHostile(rel, malformedTree());
    try { check(p, label); } finally { s.close(); }
  });
}

// ---------- 6. route file import ----------
function routeBundle() {
  return { schema: 'ace-route-run/1', exported: new Date().toISOString(),
    site: { id: 's1', name: NAME, customer: NAME, address: NAME },
    machines: [{ id: 'rm1', name: NAME, tag: NAME, type: 'motor', route: { crit: '"><img src=x onerror=__xss(12)>' }, spots: [{ id: 'q', name: NAME, photo: X.css }] }],
    run: { id: 'imp1', name: NAME, started: now - 7200e3, finished: now - 3600e3, by: NAME, summary: NAME,
      checks: [{ id: 'k"><img src=x onerror=__xss(13)>', label: NAME, unit: NAME, type: 'number', warn: '', alert: '' }],
      items: [{ machineId: 'rm1', status: '"><img src=x onerror=__xss(14)>', notes: NAME, action: NAME, readings: { [NAME]: '=HYPERLINK("http://evil.example","x")' }, photos: ['map:s1'], t: now - 4000e3 }] },
    photos: { 'map:s1': 'data:image/png;base64,iVBORw0KGgo=' } };
}

test('route import: hostile route file shows no live markup in the summary and walk', async () => {
  const s = new Session({ beforeParse, storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 's1' }, settings: {}, sites: [{ id: 's1', name: 'Plant', machines: [] }] }) } });
  let p = await s.open('app/route/');
  try {
    const run = await p.window.AceRoute.importObject(routeBundle(), () => null);
    assert.ok(run, 'import returned a run');
    p.window.AceRoute.st.view = 'summary'; p.window.AceRoute.st.runId = run.id; p.window.AceRoute.render(); await p.settle();
    check(p, 'route summary after import', { errors: false });
    p = await s.open('app/route/?m=rm1'); check(p, 'route walk after import', { errors: false });
    p = await s.open('app/vibration/?m=rm1'); await p.click('#editBtn'); check(p, 'vibration edit after route import');
  } finally { s.close(); }
});

test('route import: photo keys in the file cannot overwrite other stored pictures (map:<site>)', async () => {
  const s = new Session({ beforeParse, storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 's1' }, settings: {}, sites: [{ id: 's1', name: 'Plant', machines: [], map: { kind: 'picture', w: 10, h: 10 } }] }) } });
  const p = await s.open('app/route/');
  try {
    const B = p.window.AceStore.blobs;
    await B.put('map:s1', 'ORIGINAL SITE PICTURE');
    await p.window.AceRoute.importObject(routeBundle(), () => null);
    assert.equal(await B.get('map:s1'), 'ORIGINAL SITE PICTURE', 'a route file replaced the site map picture');
  } finally { s.close(); }
});

test('route import: spreadsheet export neutralises formulas (=, +, -, @)', async () => {
  const s = new Session({ beforeParse, storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 's1' }, settings: {}, sites: [{ id: 's1', name: 'Plant', machines: [] }] }) } });
  const p = await s.open('app/route/');
  try {
    const b = routeBundle(); b.machines[0].name = '=HYPERLINK("http://evil.example","open")'; b.run.items[0].status = 'ALERT';
    b.run.checks = [{ id: 'k1', label: 'Temp', unit: 'F', type: 'number' }]; b.run.items[0].readings = { Temp: '@SUM(1+1)' }; b.photos = {};
    const run = await p.window.AceRoute.importObject(b, () => null);
    let csv = null; p.window.__aceRouteSaveFile = async blob => { csv = await blob.text(); };
    p.window.AceRoute.st.view = 'summary'; p.window.AceRoute.st.runId = run.id; p.window.AceRoute.render(); await p.settle();
    await p.click('[data-act="csv"]'); await p.click('[data-yes]', 120);
    assert.ok(csv, 'CSV was produced');
    const cells = csv.replace(/^\ufeff/, '').split(/\r\n/).slice(1).join(',').split(',');
    const live = cells.filter(c => /^"?[=+\-@]/.test(c) && !/^"?-?\d/.test(c));
    assert.deepEqual(live, [], 'cells that a spreadsheet runs as formulas: ' + live.join(' | '));
  } finally { s.close(); }
});

// ---------- 7. Site View import (site map) ----------
test('Site View import: hostile file shows no live markup, no prototype change, no SVG kept as the map', async ctx => {
  const s = new Session({ beforeParse, storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 's1' }, settings: {}, sites: [{ id: 's1', name: 'Plant', machines: [] }] }) } });
  const p = await s.open('app/sitemap/');
  try {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>__xss(15)</script></svg>';
    const text = '{"__proto__":{"polluted":1},"schema":"ace-site/1","name":' + JSON.stringify(NAME) + ',"geo":{"lat":37.9,"lon":-121.3},' +
      '"assets":[{"id":' + JSON.stringify(X.attr) + ',"name":' + JSON.stringify(NAME) + ',"tag":' + JSON.stringify(NAME) + ',"type":"__proto__","x":3,"z":4,' +
      '"pm":{"status":"ALERT","date":"2026-01-01","notes":' + JSON.stringify(NAME) + '},"reading":{"t":' + (now - DAY) + ',"level":4,"spots":[{"name":' + JSON.stringify(NAME) + ',"last":{"t":' + (now - DAY) + ',"level":4,"hear":' + JSON.stringify(NAME) + '}}]}}],' +
      '"aceMap":{"kind":"picture","picture":"data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + '"}}';
    await p.window.AceSiteMap.importFile(text); await p.settle(120);
    check(p, 'site map after Site View import', { errors: false });
    const m = p.window.AceStore.currentSite().machines[0];
    p.window.AceSiteMap.machineSheet(m.id); await p.settle(); check(p, 'site map sheet after import', { errors: false });
    assert.equal(p.window.eval('({}).polluted'), undefined, 'Object.prototype polluted');
    const blob = await p.window.AceStore.blobs.get('map:s1');
    if (!blob) ctx.note('the test page cannot fetch() a data: URL, so the SVG-as-map path was not exercised here (see review M7)');
    assert.ok(!blob || !/svg/i.test(blob.type || ''), 'an SVG from a file was stored as the site picture (type ' + (blob && blob.type) + ')');
  } finally { s.close(); }
});

// ---------- 8. storage failures ----------
test('storage: a failed save (phone storage full) is shown to the user, not swallowed', async () => {
  const s = new Session({ beforeParse });
  const p = await s.open('app/');
  try {
    const ls = p.window.localStorage, orig = ls.setItem.bind(ls);
    p.window.Storage.prototype.setItem = function () { const e = new p.window.DOMException('full', 'QuotaExceededError'); throw e; };
    p.window.AceStore.addMachine(p.window.AceStore.currentSite().id, { name: 'Lost machine' }); await p.settle();
    p.window.Storage.prototype.setItem = orig;
    const told = !!p.$('.ace-toast') || p.errors.some(e => /save/i.test(e));
    assert.ok(told, 'AceStore.save() failed silently: the machine looks saved but is gone on reload');
  } finally { s.close(); }
});

test('storage: vibration spot photos are not kept in localStorage', async () => {
  const t = hostileTree(); t.sites[0].machines[0].spots[0].photo = 'data:image/jpeg;base64,' + 'A'.repeat(60000);
  const { s, p } = await openHostile('app/vibration/?m=m1', t);
  try {
    p.window.AceStore.save();
    const raw = p.window.localStorage.getItem(KEY) || '';
    assert.ok(!/data:image\//.test(raw), 'spot photos are saved inside the localStorage record (about 50 KB each; a few dozen fill the 5 MB quota)');
  } finally { s.close(); }
});

run({ title: 'security.test.js' });
