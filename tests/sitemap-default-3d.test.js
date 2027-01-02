/* The Site map tab opens in 3D (Jan 2027): app/sitemap/core.js mapView, the hand-over in app/sitemap/sitemap.js, and the Flat map
 * way back in app/sitemap/3d.html. jsdom draws no WebGL, so the page is told whether 3D works (window.__smWebGL) and where it would go
 * (window.__smGo records the address instead of leaving the page). Made-up sites only.
 * Run: NODE_PATH=path/to/node_modules node tests/sitemap-default-3d.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const C = require('../app/sitemap/core.js');

const KEY = 'ace-reliability-v1', VKEY = 'ace-map-view-v1', DAY = 864e5, NOW = Date.now();
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const mach = (id, name, map, level) => ({ id, name, type: 'motor', created: NOW - 100 * DAY, map, log: level ? [{ t: NOW - DAY, tool: 'route', status: 'OK', level }] : [] });
function data(opts) {
  opts = opts || {};
  const map = opts.noMap ? undefined : { kind: 'drawing', name: 'Made-up layout', src: 'demo/demo-plant.svg', w: 1200, h: 800, type: 'image/svg+xml', blob: null };
  const ms = opts.noPins ? [mach('a1', 'Made-up pump A')] : [mach('a1', 'Made-up pump A', { x: 0.3, y: 0.4 }, 3), mach('a2', 'Made-up fan A', { x: 0.6, y: 0.5 }, 1), mach('a3', 'Made-up motor A (not placed)')];
  return { v: 1, current: { site: 'sA' }, settings: {}, sites: [
    { id: 'sA', name: 'Made-up plant A', map, machines: ms },
    { id: 'sB', name: 'Made-up plant B', map: { kind: 'drawing', src: 'demo/demo-plant.svg', w: 1200, h: 800, blob: null }, machines: [mach('b1', 'Made-up blower B', { x: 0.5, y: 0.5 }, 4)] }
  ] };
}
// Opens the Site map tab. o: { gl, pref, data, url, referrer, back }
async function openTab(o) {
  o = o || {};
  const storage = { [KEY]: JSON.stringify(o.data || data()) }; if (o.pref) storage[VKEY] = o.pref;
  const s = new Session({ storage, settle: 200 }), went = [];
  const p = await s.open(o.url || 'app/sitemap/', { beforeParse(w) {
    w.__smWebGL = o.gl !== false; w.__smGo = u => went.push(u);
    if (o.referrer) Object.defineProperty(w.document, 'referrer', { configurable: true, get: () => w.location.origin + o.referrer });
    if (o.back) w.performance.getEntriesByType = t => (t === 'navigation' ? [{ type: 'back_forward' }] : []);
  } });
  return { s, p, went };
}

// ---------------------------------------------------------------- the rule itself
test('mapView: 3D when there is a map, a machine on it and WebGL; otherwise flat with the reason', () => {
  const ok = { kind: 'picture', placed: 2, webgl: true };
  assert.deepEqual(C.mapView(ok), { open3d: true, why: '' });
  assert.deepEqual(C.mapView(Object.assign({}, ok, { kind: null })), { open3d: false, why: 'nomap' });
  assert.deepEqual(C.mapView(Object.assign({}, ok, { placed: 0 })), { open3d: false, why: 'nopins' });
  assert.deepEqual(C.mapView(Object.assign({}, ok, { webgl: false })), { open3d: false, why: 'nogl' });
  ['flat', 'back', 'from3d', 'deepUnplaced'].forEach(k => assert.equal(C.mapView(Object.assign({}, ok, { [k]: true })).open3d, false, k + ' keeps it flat'));
  assert.equal(C.mapView(Object.assign({}, ok, { pref: 'flat' })).open3d, false, 'Flat map chosen on this device');
  assert.equal(C.mapView(Object.assign({}, ok, { pref: '3d' })).open3d, true, '3D chosen again');
  assert.equal(C.VIEW_KEY, VKEY);
  ['nomap', 'nopins', 'nogl'].forEach(k => assert.ok(C.VIEW_WHY[k] && C.VIEW_WHY[k].length < 110, k + ' line is short'));
});

// ---------------------------------------------------------------- the tab
test('tab: a site with a map and pins opens the 3D view in place of the flat map', async () => {
  const { s, p, went } = await openTab();
  try {
    assert.deepEqual(went, ['3d.html'], 'hands over to 3d.html');
    assert.ok(p.document.body.classList.contains('sm-to3d'), 'flat map hidden while it hands over (no flash)');
    assert.equal(p.$$('.sm-setup').length, 0, 'no flat map drawn');
    p.assertClean('tab to 3D');
  } finally { s.close(); }
});

test('tab: a link to one machine carries over (?m=), also from another site; one not on the map yet stays flat to be placed', async () => {
  let t = await openTab({ url: 'app/sitemap/?m=a2' });
  try { assert.deepEqual(t.went, ['3d.html?m=a2']); } finally { t.s.close(); }
  t = await openTab({ url: 'app/sitemap/?m=b1' });
  try { assert.deepEqual(t.went, ['3d.html?m=b1'], 'machine on site B'); assert.equal(t.s.data().current.site, 'sB', 'its site is current'); } finally { t.s.close(); }
  t = await openTab({ url: 'app/sitemap/?m=a3' });
  try { assert.deepEqual(t.went, [], 'unplaced machine: flat map, so it can be placed'); t.p.assertClean('unplaced deep link'); } finally { t.s.close(); }
});

test('tab: Flat map chosen on this device sticks; the 3D button chooses 3D again', async () => {
  const { s, p, went } = await openTab({ pref: 'flat' });
  try {
    assert.deepEqual(went, [], 'stays flat');
    const b = p.$('#f3d'); assert.equal(b.hidden, false, '3D button shows'); assert.equal(b.getAttribute('href'), '3d.html');
    assert.ok(!p.$('#smWhy') || p.$('#smWhy').hidden, 'no reason line: it was their choice');
    b.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(p.window.localStorage.getItem(VKEY), '3d', '3D remembered');
    p.assertClean('flat chosen');
  } finally { s.close(); }
});

test('tab: never loops back into 3D: ?flat=1, Back, or coming from the 3D page stay flat', async () => {
  for (const o of [{ url: 'app/sitemap/?flat=1' }, { back: true }, { referrer: '/app/sitemap/3d.html' }, { referrer: '/app/sitemap/3d.html?m=a1' }]) {
    const t = await openTab(o);
    try { assert.deepEqual(t.went, [], 'stays flat: ' + JSON.stringify(o)); t.p.assertClean(JSON.stringify(o)); } finally { t.s.close(); }
  }
  const t = await openTab({ referrer: '/app/' });
  try { assert.deepEqual(t.went, ['3d.html'], 'from Home it still opens 3D'); } finally { t.s.close(); }
});

test('tab: no WebGL, no pins or no map: flat, with one short line saying why', async () => {
  let t = await openTab({ gl: false });
  try {
    assert.deepEqual(t.went, []); assert.match(t.p.$('#smWhy').textContent, /This device can't draw 3D, so the map is flat\./);
    assert.equal(t.p.$('#f3d').hidden, true, 'no 3D button where 3D can\'t draw');
    t.p.$('#smWhy button').dispatchEvent(new t.p.window.MouseEvent('click', { bubbles: true })); assert.equal(t.p.$('#smWhy').hidden, true, 'the line can be hidden');
    t.p.assertClean('no WebGL');
  } finally { t.s.close(); }
  t = await openTab({ data: data({ noPins: true }) });
  try { assert.deepEqual(t.went, []); assert.match(t.p.$('#smWhy').textContent, /No machines on this map yet/); } finally { t.s.close(); }
  t = await openTab({ data: data({ noMap: true }) });
  try { assert.deepEqual(t.went, []); assert.match(t.p.$('.sm-setup').textContent, /No site photo or drawing yet, so there is no 3D view/); t.p.assertClean('no map'); } finally { t.s.close(); }
});

// ---------------------------------------------------------------- the 3D page's side
test('3D page: Flat map is in the header, goes to ?flat=1 and is remembered; ?m= picks that machine\'s site', async () => {
  const html = read('app/sitemap/3d.html');
  assert.match(html, /<div class="bar">[^\n]*id="bFlat" href="\.\.\/sitemap\/\?flat=1"[^>]*>Flat map<\/a>/, 'Flat map button in the header bar');
  assert.match(html, /id="mFlat" href="\.\.\/sitemap\/\?flat=1"/, 'and in Views and tools');
  assert.match(read('app/sitemap/sitemap.js'), /location\.replace\(u\)/, 'the tab replaces itself, so Back from 3D skips it');
  const s = new Session({ storage: { [KEY]: JSON.stringify(data()) }, settle: 300 });
  try {
    const p = await s.open('app/sitemap/3d.html?m=b1');
    assert.equal(s.data().current.site, 'sB', '?m= machine on site B: site B is shown');
    assert.equal(p.$('#siteName').textContent, 'Made-up plant B');
    p.$('#bFlat').dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(p.window.localStorage.getItem(VKEY), 'flat', 'Flat map remembered on this device');
    p.assertClean('3D page');
  } finally { s.close(); }
});

test('sample plant: the 3D view has its buildings, tanks and pads (traced from its drawing), and a site with none gets Draw buildings', () => {
  const html = read('app/sitemap/3d.html'), demo = read('app/demo/demo.js');
  assert.match(demo, /view3d: \{ structures: D3/, 'the sample site carries its 3D buildings');
  ['Processing', 'Boiler house', 'Cold storage', 'Tank farm', 'Tank 1', 'Boiler stack'].forEach(n => assert.ok(demo.includes(`'${n}'`), n));
  assert.match(html, /site\.view3d && Array\.isArray\(site\.view3d\.structures\)/, 'used until buildings are drawn here');
  assert.match(html, /id="noBld"[^>]*hidden><span>No buildings drawn yet\.<\/span><button class="pri" id="nbDraw">Draw buildings<\/button>/);
});

run({ title: 'sitemap-default-3d.test.js' });
