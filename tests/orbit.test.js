/* Tests for the 3D orbit view (app/sitemap/orbit.js and 3d.html): the arrow order, the small card's words, the flick, the flight,
 * the drift, and the page without WebGL (jsdom has none, so it shows the list). Runs on made-up data and the made-up sample plant.
 * The orbit itself (camera, frame rate, screenshots) is checked in a real browser: tests/browser/orbit-3d.js.
 * Run: NODE_PATH=path/to/node_modules node tests/orbit.test.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const O = require('../app/sitemap/orbit.js');
const storeFactory = require('../app/shared/store.js');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const DAY = 864e5, NOW = Date.now(), KEY = 'ace-reliability-v1';

function nodeStore(data) {
  const mem = new Map(), ls = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  if (data) ls.setItem(KEY, JSON.stringify(data));
  const S = storeFactory({ localStorage: ls }); S.load(); return S;
}
const vib = (t, spot, val, level) => ({ t, tool: 'vib', level, text: 'check', data: { spot, mode: 'sensor', overall: val, unit: 'in/s', status: level } });
function mach(id, name, log, extra) { return Object.assign({ id, name, type: 'motor', log: log || [], created: NOW - 400 * DAY, spots: [{ id: 'a', name: 'Motor end' }, { id: 'b', name: 'Pump end' }] }, extra || {}); }
function plant(extraSite) {
  return { v: 1, current: { site: 's1' }, settings: {}, sites: [Object.assign({ id: 's1', name: 'Made-up plant', machines: [
    mach('m1', 'Beta pump', [vib(NOW - DAY, 'a', 0.08, 3)]),
    mach('m2', 'Alpha fan', [vib(NOW - DAY, 'a', 0.31, 5), vib(NOW - DAY, 'b', 0.12, 3)]),
    mach('m3', 'Gamma motor', []),
    mach('m4', 'Delta blower', [vib(NOW - 2 * DAY, 'b', 0.02, 1)]),
    mach('m5', 'Alpha pump', [vib(NOW - DAY, 'a', 0.09, 3)])
  ] }, extraSite || {})] };
}

test('order: worst first, then by name, when there is no route', () => {
  const S = nodeStore(plant()), o = O.order(S.currentSite(), S);
  assert.equal(o.by, 'worst');
  assert.deepEqual(o.ids, ['m2', 'm5', 'm1', 'm4', 'm3'], 'CALL ACE, then the two WATCH IT by name, GOOD, then not checked');
  assert.equal(o.start, 0);
});

test('order: the route walk order when a route was set up, starting at the next machine not done', () => {
  const d = plant(); const ms = d.sites[0].machines;
  ms.find(m => m.id === 'm3').route = { order: 0 }; ms.find(m => m.id === 'm1').route = { order: 1 }; ms.find(m => m.id === 'm4').route = { order: 2 };
  ms.find(m => m.id === 'm2').route = { order: 3, skip: true }; ms.find(m => m.id === 'm5').route = { order: 4 };
  let S = nodeStore(d), o = O.order(S.currentSite(), S);
  assert.equal(o.by, 'route');
  assert.deepEqual(o.ids, ['m3', 'm1', 'm4', 'm5', 'm2'], 'walk order, the machine left off the route last');
  assert.equal(o.start, 0, 'no open walk: the first machine');
  d.sites[0].routes = [{ id: 'r1', started: NOW - 3600e3, items: [{ machineId: 'm3', status: 'OK' }, { machineId: 'm1', status: 'WATCH' }] }];
  S = nodeStore(d); o = O.order(S.currentSite(), S);
  assert.equal(o.ids[o.start], 'm4', 'open walk: the first machine not done yet');
});

test('order: machines with spots but no route set up are not called a route', () => {
  const S = nodeStore(plant()); assert.ok(S.routeState(S.currentSite()), 'the store would call it walkable');
  assert.equal(O.order(S.currentSite(), S).by, 'worst');
});

test('card: worst spot and its in/s, early bearing check, readings over a tapped status, not checked', () => {
  const S = nodeStore(plant()), site = S.currentSite(), m = id => site.machines.find(x => x.id === id);
  let h = O.hud(m('m2'), S, null);
  assert.equal(h.word, 'CALL ACE'); assert.equal(h.n, 5);
  assert.equal(h.thing, 'Motor end 0.310 in/s');
  assert.equal(h.say, 'Alpha fan, CALL ACE, Motor end 0.310 in/s');
  assert.equal(O.hud(m('m3'), S, null).thing, 'Not checked yet');
  assert.equal(O.hud(m('m3'), S, null).word, 'NOT CHECKED');
  const B = { flags: x => (x.id === 'm4' ? [{ spotName: 'Pump end' }, { spotName: 'Pump end' }] : []) };
  h = O.hud(m('m4'), S, B);
  assert.equal(h.word, 'GOOD'); assert.equal(h.thing, 'Early bearing check: Pump end', 'a GOOD machine with a bearing pattern says so, once per spot');
  const S2 = { condition: () => ({ n: 1, t: NOW, over: { label: 'CALL ACE' } }), spotLast: () => null };
  assert.equal(O.hud({ id: 'x', name: 'X' }, S2, null).thing, 'Readings say CALL ACE');
  const S3 = { condition: () => ({ n: 2, t: NOW - 3 * DAY }), spotLast: () => ({ val: null, level: 2 }) };
  assert.equal(O.hud({ id: 'y', name: 'Y', spots: [{ id: 'a', name: 'Motor' }] }, S3, null).thing, 'Checked 3 days ago', 'no in/s reading: when it was checked');
  assert.equal(O.hud({ id: 'z' }, { condition: () => { throw new Error('bad'); } }, { flags: () => { throw new Error('bad'); } }).thing, 'Not checked yet', 'a failing lookup never breaks the card');
});

test('arrows wrap around; a quick sideways flick moves, a slow or upright drag turns', () => {
  assert.equal(O.step(0, 1, 5), 1); assert.equal(O.step(4, 1, 5), 0); assert.equal(O.step(0, -1, 5), 4); assert.equal(O.step(0, 1, 0), 0);
  assert.equal(O.swipe({ dx: -120, dy: 10, ms: 150 }), 1, 'flick left: next');
  assert.equal(O.swipe({ dx: 120, dy: -8, ms: 200 }), -1, 'flick right: previous');
  assert.equal(O.swipe({ dx: -120, dy: 10, ms: 900 }), 0, 'slow drag: turns only');
  assert.equal(O.swipe({ dx: -60, dy: 80, ms: 150 }), 0, 'mostly up and down: tilts only');
  assert.equal(O.swipe({ dx: -30, dy: 0, ms: 100 }), 0, 'too short');
});

test('flight takes 600 to 900 ms with a slight rise; easing and drift stay within bounds', () => {
  assert.equal(O.flight(0).ms, 600); assert.equal(O.flight(0).arc, 0);
  assert.equal(O.flight(5000).ms, 900); assert.ok(O.flight(5000).arc <= 36);
  const mid = O.flight(60); assert.ok(mid.ms > 600 && mid.ms < 900 && mid.arc > 0 && mid.arc < 36);
  assert.equal(O.ease(0), 0); assert.equal(O.ease(1), 1); assert.equal(O.ease(0.5), 0.5); assert.ok(O.ease(0.25) < 0.25 && O.ease(0.75) > 0.75);
  let lo = 0, hi = 0; for (let ph = 0; ph < 7; ph += 0.01) { const d = O.drift(ph, 1); lo = Math.min(lo, d); hi = Math.max(hi, d); }
  const sweep = (hi - lo) * 180 / Math.PI; assert.ok(sweep >= 20 && sweep <= 30, `drift sweeps about 25 degrees end to end (${sweep.toFixed(1)})`);
  assert.equal(O.drift(1.2, 0), 0, 'no drift before it eases in');
  assert.ok(Math.abs(O.LIMITS.yaw * 180 / Math.PI - 70) < 1e-9, 'a finger turns up to 70 degrees either side');
});

// The sample plant, as Home loads it.
function samplePlant() {
  const { JSDOM } = require('jsdom');
  const bare = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/app/demo/', runScripts: 'dangerously' });
  bare.window.eval(read('app/shared/store.js')); bare.window.eval(read('app/route/vib.js')); bare.window.eval(read('app/demo/demo.js'));
  const site = JSON.parse(JSON.stringify(bare.window.AceDemo.buildSite())); bare.window.close();
  return { v: 1, sites: [site], current: { site: site.id }, settings: {} };
}

test('sample plant: every machine gets a card line, in a sensible order', () => {
  const data = samplePlant(), S = nodeStore(data), site = S.currentSite(), o = O.order(site, S);
  const { JSDOM } = require('jsdom'); const w = new JSDOM('<!doctype html>', { runScripts: 'outside-only' }).window;
  w.eval(read('app/shared/bearing.js')); const B = w.AceBearing;
  assert.equal(o.ids.length, site.machines.length);
  const lines = o.ids.map(id => O.hud(site.machines.find(m => m.id === id), S, B));
  lines.forEach(h => { assert.ok(h.name && h.word && h.thing, 'card line for ' + h.name + ': ' + h.thing); assert.ok(h.say.length < 90, 'short enough for one line: ' + h.say); });
  assert.equal(new Set(o.ids).size, o.ids.length, 'each machine once');
  if (o.by === 'worst') assert.equal(lines[0].word, 'CALL ACE', 'worst first');
});

test('page without WebGL: the plain line, the list and Flat map; no orbit card or menu', async () => {
  const { Session } = require('./lib/page');
  const s = new Session({ storage: { [KEY]: JSON.stringify(samplePlant()) }, settle: 400 });
  const p = await s.open('app/sitemap/3d.html');
  try {
    assert.equal(p.$('#panel').hidden, false, 'list shows');
    assert.match(p.$('#pBody').textContent, /3D view isn't available on this device/);
    assert.ok(p.$('#pBody a[href="../sitemap/?flat=1"]'), 'Flat map is one tap away (and stays flat: ?flat=1)');
    assert.equal(p.$('#pBody').querySelectorAll('.list button').length, 12, 'all 12 sample machines');
    assert.equal(p.$('#hud').hidden, true, 'no orbit card');
    assert.equal(p.$('#bMenu').hidden, true, 'no views menu');
    assert.equal(p.$('#gl').hidden, true, 'no canvas');
    assert.ok(p.$('#back').getAttribute('href') === '../', 'Home link (the Site map tab opens this page)');
    p.assertClean('3D page without WebGL');
  } finally { s.close(); }
});

test('page: one small button holds everything else; the old button rows are gone', () => {
  const html = read('app/sitemap/3d.html');
  assert.ok(!/id="side"/.test(html) && !/id="nav"/.test(html), 'no side buttons or bottom button row');
  const menu = html.slice(html.indexOf('id="menu"'), html.indexOf('</div></div>', html.indexOf('id="menu"')));
  ['mFlat', 'bList', 'bTour', 'vHome', 'vTop', 'vLabels', 'vOrbit', 'vXray', 'bEdit', 'bData', 'chips'].forEach(id => assert.ok(menu.includes(`id="${id}"`), id + ' is in Views and tools'));
  assert.ok(/id="hPrev"[^>]*aria-label="Previous machine"/.test(html) && /id="hNext"[^>]*aria-label="Next machine"/.test(html), 'arrows are labelled');
  assert.ok(/prefers-reduced-motion/.test(html), 'reduced motion is read');
  assert.ok(!/https?:\/\/(?!gis\.wildlife\.ca\.gov|basemap\.nationalmap\.gov)[a-z]/i.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'no network but the two photo services');
});

run();
