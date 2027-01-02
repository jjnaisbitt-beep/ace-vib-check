/* Tests for the site map (app/sitemap/): core logic (coordinates, overview, trend, picture math, Site View files)
 * and the page itself in jsdom with a Leaflet stand-in (no network here).
 * Run: NODE_PATH=path/to/node_modules node tests/sitemap.test.js
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const C = require('../app/sitemap/core.js');
const storeFactory = require('../app/shared/store.js');

const DAY = 864e5;
const KEY = 'ace-reliability-v1';

// A store running in Node on a fake localStorage.
function nodeStore(data) {
  const mem = new Map();
  const ls = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  if (data) ls.setItem(KEY, JSON.stringify(data));
  const S = storeFactory({ localStorage: ls });
  S.load();
  return S;
}
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${b}, got ${a} (eps ${eps})`);

// Made-up demo plant. Positions are near a made-up anchor in the Central Valley.
const NOW = Date.now();
const ANCHOR = { lat: 37.5, lon: -121.0 };
function mach(id, name, log, extra) { return Object.assign({ id, name, type: 'motor', log: log || [], created: NOW - 400 * DAY }, extra || {}); }
function dataSet() {
  return {
    v: 1, current: { site: 'sA' }, settings: { mail: 'service@example.test' },
    sites: [
      { id: 'sA', name: 'Demo Plant North', map: { kind: 'aerial', lat: ANCHOR.lat, lon: ANCHOR.lon, zoom: 18 }, machines: [
        mach('m1', 'Boiler feed pump', [{ t: NOW - 1 * DAY, tool: 'vib', level: 3, text: 'Strong 1x at running speed.' }], { tag: 'P-101', type: 'cc_pump', map: { lat: 37.5001, lon: -121.0002 } }),
        mach('m2', 'Cooling tower fan', [{ t: NOW - 2 * DAY, tool: 'route', status: 'ALERT', level: 5, text: 'Loud grinding at fan bearing.' }], { type: 'belt_fan', map: { lat: 37.5003, lon: -121.0001 } }),
        mach('m3', 'Air compressor 1', [{ t: NOW - 3 * 3600e3, tool: 'vib', level: 1, text: 'Smooth.' }], { type: 'comp', map: { lat: 37.4999, lon: -120.9998 } }),
        mach('m4', 'Mixer drive', [], { type: 'gear', tag: 'MX-4' }),
        mach('m5', 'Hot water pump', [{ t: NOW - 120 * DAY, tool: 'vib', level: 2, text: 'A bit above normal.' }], { type: 'frame_pump', map: { lat: 37.5002, lon: -121.0003 } }),
        mach('m6', 'Glycol pump', [{ t: NOW - 5 * DAY, tool: 'vib', level: 4, text: 'Bearing tone rising.' }, { t: NOW - 1 * DAY, tool: 'route', status: 'OK', level: 1 }], { type: 'cc_pump', map: { lat: 37.5, lon: -121.0 } })
      ] },
      { id: 'sB', name: 'Demo Warehouse', machines: [mach('b1', 'Dock fan', [{ t: NOW - DAY, tool: 'vib', level: 5, text: 'Very rough.' }])] }
    ]
  };
}

// ---------------------------------------------------------------- coordinates and links
test('parse: plain coordinates in several forms', () => {
  const cases = [
    ['37.957712, -121.290812', 37.957712, -121.290812],
    ['37.957712,-121.290812', 37.957712, -121.290812],
    ['  37.957712   -121.290812 ', 37.957712, -121.290812],
    ['-33.8568, 151.2153', -33.8568, 151.2153],
    ['37.9577° N, 121.2908° W', 37.9577, -121.2908],
    ['geo:37.9577,-121.2908', 37.9577, -121.2908]
  ];
  cases.forEach(([s, la, lo]) => { const p = C.parseLocation(s); assert.ok(p, 'no result for ' + s); near(p.lat, la, 1e-9, s); near(p.lon, lo, 1e-9, s); });
});
test('parse: degrees, minutes, seconds', () => {
  const p = C.parseLocation(`37°56'49.8"N 121°19'36.1"W`);
  near(p.lat, 37 + 56 / 60 + 49.8 / 3600, 1e-9); near(p.lon, -(121 + 19 / 60 + 36.1 / 3600), 1e-9);
  const q = C.parseLocation('37° 56′ 49.8″ S, 121° 19′ 36.1″ E');
  assert.ok(q.lat < 0 && q.lon > 0, 'hemispheres');
});
test('parse: Google Maps links', () => {
  let p = C.parseLocation('https://www.google.com/maps/@37.9577123,-121.2908123,17z');
  near(p.lat, 37.9577123, 1e-9); near(p.lon, -121.2908123, 1e-9); assert.equal(p.zoom, 17);
  // place link: the pin (!3d!4d) wins over the view centre (@)
  p = C.parseLocation('https://www.google.com/maps/place/Some+Plant/@37.9500000,-121.2800000,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d37.9577123!4d-121.2908123!16s');
  near(p.lat, 37.9577123, 1e-9); near(p.lon, -121.2908123, 1e-9); assert.equal(p.zoom, 15);
  p = C.parseLocation('https://www.google.com/maps/search/?api=1&query=37.957712%2C-121.290812');
  near(p.lat, 37.957712, 1e-9); near(p.lon, -121.290812, 1e-9);
  p = C.parseLocation('https://maps.google.com/?q=37.957712,-121.290812&z=19');
  near(p.lon, -121.290812, 1e-9); assert.equal(p.zoom, 19);
  p = C.parseLocation('https://maps.google.com/maps?ll=37.957712,-121.290812&spn=0.01');
  near(p.lat, 37.957712, 1e-9);
  p = C.parseLocation('https://www.google.com/maps/search/37.957712,+-121.290812?entry=tts');
  near(p.lat, 37.957712, 1e-9); near(p.lon, -121.290812, 1e-9);
  assert.deepEqual(C.parseLocation('https://maps.app.goo.gl/AbCdEf123'), { error: 'short' });
  assert.equal(C.parseLocation('Main plant by the river'), null);
  assert.equal(C.parseLocation('95.1, -121.3'), null, 'latitude over 90 is refused');
  assert.equal(C.parseLocation(''), null);
});
test('Google Maps link out and coordinate format', () => {
  assert.equal(C.googleMapsUrl({ lat: 37.5, lon: -121 }), 'https://www.google.com/maps/search/?api=1&query=37.500000%2C-121.000000');
  assert.equal(C.fmtLatLon({ lat: 37.5000001, lon: -121.25 }), '37.500000, -121.250000');
});
test('metres from a geo anchor to lat/lon (known offset)', () => {
  const g = { lat: 37.9, lon: -121.3 };
  const p = C.xzToLatLon(g, 100, -50);                       // 100 m east, 50 m north
  near(p.lat, 37.9 + 50 / 111320, 1e-10, 'lat');
  near(p.lon, -121.3 + 100 / (111320 * Math.cos(37.9 * Math.PI / 180)), 1e-10, 'lon');
  // Independent check with the haversine distance
  const R = 6371008.8, r = d => d * Math.PI / 180;
  const h = Math.sin(r(p.lat - g.lat) / 2) ** 2 + Math.cos(r(g.lat)) * Math.cos(r(p.lat)) * Math.sin(r(p.lon - g.lon) / 2) ** 2;
  near(2 * R * Math.asin(Math.sqrt(h)), Math.hypot(100, 50), 0.3, 'distance');
  const back = C.latLonToXZ(g, p); near(back.x, 100, 1e-6); near(back.z, -50, 1e-6);
});

// ---------------------------------------------------------------- overview and trend
test('overview: counts per level, due and worst first', () => {
  const S = nodeStore(dataSet());
  const ov = C.overview(S.site('sA').machines, m => S.condition(m), NOW);
  assert.equal(ov.total, 6);
  // m6: route OK (newer) and vib 4 -> worst of each tool's latest = 4
  assert.deepEqual(ov.counts, { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 });
  assert.equal(ov.attention, 3);
  assert.equal(ov.notChecked, 1, 'Mixer drive never checked');
  assert.equal(ov.overdue, 1, 'Hot water pump: last reading 120 days ago');
  assert.equal(ov.due, 2);
  assert.deepEqual(ov.rows.map(r => r.machine.id), ['m2', 'm6', 'm1', 'm5', 'm3', 'm4']);
  // tie on level: the one checked longest ago comes first
  const S2 = nodeStore({ v: 1, sites: [{ id: 'x', name: 'X', machines: [
    mach('a', 'A', [{ t: NOW - 2 * DAY, tool: 'vib', level: 3 }]), mach('b', 'B', [{ t: NOW - 30 * DAY, tool: 'vib', level: 3 }]), mach('c', 'C', [{ t: NOW - 9 * DAY, tool: 'vib', level: 3 }])] }] });
  assert.deepEqual(C.overview(S2.site('x').machines, m => S2.condition(m), NOW).rows.map(r => r.machine.id), ['b', 'c', 'a']);
});
test('trend: monthly buckets carry each machine\'s level forward', () => {
  const now = new Date(2026, 11, 20, 12).getTime();          // 20 Dec 2026
  const t = (mo, d) => new Date(2026, mo, d, 10).getTime();
  const ms = [
    { id: 'a', name: 'A', created: t(0, 1), log: [{ t: t(8, 5), tool: 'vib', level: 1 }, { t: t(10, 10), tool: 'vib', level: 4 }, { t: t(11, 2), tool: 'vib', level: 2 }] },
    { id: 'b', name: 'B', created: t(0, 1), log: [{ t: t(9, 15), tool: 'route', level: 3 }, { t: t(9, 20), tool: 'vib', level: 1 }] },
    { id: 'c', name: 'C', created: t(11, 1), log: [] }        // added in December, never checked
  ];
  const b = C.trend(ms, now, 6);
  assert.deepEqual(b.map(x => x.key), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual(b.map(x => x.label), ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  const by = k => b.find(x => x.key === k);
  assert.equal(by('2026-08').checked, 0); assert.equal(by('2026-08').avg, null); assert.equal(by('2026-08').counts[0], 2, 'C not on the books yet');
  assert.deepEqual([by('2026-09').avg, by('2026-09').worst, by('2026-09').readings], [1, 1, 1]);
  // October: A still 1 (carried), B worst of route 3 and vib 1 = 3
  assert.deepEqual([by('2026-10').avg, by('2026-10').worst, by('2026-10').readings], [2, 3, 2]);
  assert.deepEqual([by('2026-11').avg, by('2026-11').worst, by('2026-11').counts[4], by('2026-11').counts[3]], [3.5, 4, 1, 1]);
  const dec = by('2026-12');
  assert.deepEqual([dec.avg, dec.worst, dec.counts[2], dec.counts[3], dec.counts[0], dec.readings], [2.5, 3, 1, 1, 1, 1]);
  assert.match(C.trendCaption(b), /Average level 2\.5 in Dec, getting worse since Sep \(1\.0\)/);
  assert.match(C.trendCaption(C.trend([], now, 6)), /No readings yet/);
});

// ---------------------------------------------------------------- picture math
test('picture pins: fit, screen and picture coordinates, zoom about a point', () => {
  const v = C.fitView(390, 600, 1200, 800, 16);
  near(v.s, (390 - 32) / 1200, 1e-12, 'fit scale'); near(v.tx, 16, 1e-9); near(v.ty, (600 - 800 * v.s) / 2, 1e-9);
  const sp = C.picToScreen(0.25, 0.6, v, 1200, 800);
  near(sp.px, 16 + 0.25 * 1200 * v.s, 1e-9);
  const back = C.screenToPic(sp.px, sp.py, v, 1200, 800); near(back.x, 0.25, 1e-12); near(back.y, 0.6, 1e-12);
  const z = C.zoomAt(v, 3, 200, 300, 0.01, 10);
  const before = C.screenToPic(200, 300, v, 1200, 800), after = C.screenToPic(200, 300, z, 1200, 800);
  near(after.x, before.x, 1e-12, 'zoom keeps the point under the finger'); near(after.y, before.y, 1e-12);
  near(z.s, v.s * 3, 1e-12);
  assert.equal(C.zoomAt(v, 1e6, 0, 0, 0.01, 2).s, 2, 'zoom clamps');
  assert.deepEqual(C.clampPic({ x: -0.2, y: 1.3 }), { x: 0, y: 1 });
  assert.ok(C.inPic({ x: 0.5, y: 0.5 }) && !C.inPic({ x: 1.01, y: 0.5 }));
  assert.ok(C.placed({ map: { x: 0, y: 0 } }, 'picture') && !C.placed({ map: { x: 0, y: 0 } }, 'aerial'));
  assert.ok(C.placed({ map: { lat: 0, lon: 0 } }, 'aerial') && !C.placed({ map: {} }, 'aerial') && !C.placed({}, 'picture'));
});

// ---------------------------------------------------------------- Site View files
function svFile() {
  return {
    schema: 'ace-site/1', rev: 1, sid: 'demo1', name: 'Demo Plant (sample)', geo: { lat: 37.9, lon: -121.3 }, ground: { size: 300 }, structures: [{ id: 's1', kind: 'building', x: 0, z: 0, w: 10, d: 10, h: 5 }],
    assets: [
      { id: 'a1', name: 'Cooling water pump P-1', type: 'Pump', x: 100, z: -50, y: 0, rot: 0, unplaced: false,
        reading: { id: 'v1', name: 'Cooling water pump P-1', level: 4, t: NOW - 2 * DAY, spots: [{ name: 'Motor, drive end', last: { t: NOW - 2 * DAY, level: 4, hear: 'Sharp impacts.' }, hist: [{ t: NOW - 30 * DAY, level: 2 }, { t: NOW - 2 * DAY, level: 4 }] }] },
        pm: { tag: 'P-1', status: 'WATCH', date: new Date(NOW - 10 * DAY).toISOString().slice(0, 10), notes: 'Bearing housing warm.' } },   // between the two readings, whatever today is
      { id: 'a2', name: 'Exhaust fan EF-2', type: 'Fan', x: -20, z: 30, unplaced: false, reading: null, pm: null },
      { id: 'a3', name: 'Spare motor', type: 'Motor', x: 0, z: 0, unplaced: true },
      { id: 'a4', name: 'Boiler feed pump', type: 'Pump', x: 5, z: 5 }               // same name as an existing machine
    ]
  };
}
test('Site View import: machines land on the current site with the right lat/lon', () => {
  const data = dataSet(); delete data.sites[0].map;
  const S = nodeStore(data);
  const before = JSON.stringify(S.site('sB'));
  const m1Before = JSON.parse(JSON.stringify(S.machine('m1')));
  const res = C.importSiteView(svFile(), S, 'sA');
  assert.deepEqual([res.added, res.updated, res.placed, res.unplaced, res.noGeo, res.mapSet], [3, 1, 3, 1, false, true]);
  const site = S.site('sA');
  assert.deepEqual(site.map, { kind: 'aerial', lat: 37.9, lon: -121.3, zoom: 18 });
  const p1 = site.machines.find(m => m.name === 'Cooling water pump P-1');
  near(p1.map.lat, 37.9 + 50 / 111320, 1e-7, 'P-1 lat'); near(p1.map.lon, -121.3 + 100 / (111320 * Math.cos(37.9 * Math.PI / 180)), 1e-7, 'P-1 lon');
  assert.equal(p1.type, 'frame_pump'); assert.equal(p1.tag, 'P-1'); assert.equal(p1.map.svId, 'a1');
  assert.deepEqual(p1.log.map(e => [e.tool, e.level]), [['vib', 2], ['route', 3], ['vib', 4]]);
  assert.equal(S.condition(p1).n, 4);
  assert.equal(site.machines.find(m => m.name === 'Exhaust fan EF-2').type, 'dd_fan');
  assert.ok(!C.placed(site.machines.find(m => m.name === 'Spare motor'), 'aerial'), 'unplaced stays unplaced');
  // Existing machine matched by name: gets a spot, keeps everything else
  const m1 = S.machine('m1');
  assert.equal(site.machines.filter(m => m.name === 'Boiler feed pump').length, 1, 'no duplicate');
  assert.deepEqual(Object.assign({}, m1, { map: undefined }), Object.assign({}, m1Before, { map: undefined }));
  near(m1.map.lat, 37.9 - 5 / 111320, 1e-7);
  assert.equal(JSON.stringify(S.site('sB')), before, 'other site untouched');
  // Bringing the same file in again adds nothing new
  const res2 = C.importSiteView(svFile(), S, 'sA');
  assert.deepEqual([res2.added, res2.updated], [0, 4]);
  assert.equal(site.machines.length, 9); assert.equal(p1.log.length, 3);
  assert.throws(() => C.importSiteView({ schema: 'pm-route/1' }, S, 'sA'), /not a Site View file/);
});
test('Site View import keeps an existing map', () => {
  const S = nodeStore(dataSet());
  C.importSiteView(svFile(), S, 'sA');
  assert.deepEqual(S.site('sA').map, { kind: 'aerial', lat: ANCHOR.lat, lon: ANCHOR.lon, zoom: 18 });
});
test('export round trip: aerial map file comes back whole on a new site', () => {
  const S = nodeStore(dataSet());
  const j = C.exportSiteMap(S.site('sA'), S, NOW);
  assert.equal(j.schema, 'ace-site/1'); assert.deepEqual(j.geo, ANCHOR); assert.equal(j.credit, 'Aerial: USGS The National Map');
  assert.equal(j.assets.length, 6); assert.equal(j.assets.find(a => a.aceId === 'm4').unplaced, true);
  assert.equal(j.assets.find(a => a.aceId === 'm2').reading.level, 5, 'condition goes along so Site View can color it');
  assert.equal(j.assets.find(a => a.aceId === 'm1').type, 'Pump');
  const text = JSON.stringify(j);
  // Into a brand new site
  const s2 = S.addSite({ name: 'Copy' });
  const res = C.importSiteView(JSON.parse(text), S, s2.id);
  assert.deepEqual([res.added, res.placed, res.unplaced], [6, 5, 1]);
  assert.deepEqual(S.site(s2.id).map, { kind: 'aerial', lat: ANCHOR.lat, lon: ANCHOR.lon, zoom: 18 });
  S.site('sA').machines.forEach(m => {
    const c = S.site(s2.id).machines.find(x => x.name === m.name); assert.ok(c, 'copied ' + m.name);
    if (m.map) { near(c.map.lat, m.map.lat, 1e-6, m.name + ' lat'); near(c.map.lon, m.map.lon, 1e-6, m.name + ' lon'); }
    assert.equal(S.condition(c).n, S.condition(m).n, m.name + ' keeps its level');
  });
  // Back into the same site: positions restored, no extra history
  const orig = S.site('sA'); const logs = orig.machines.map(m => m.log.length);
  const saved = orig.machines.map(m => m.map && Object.assign({}, m.map));
  orig.machines.forEach(m => { if (m.map) m.map = { lat: 1, lon: 1 }; });
  const r3 = C.importSiteView(JSON.parse(text), S, 'sA');
  assert.deepEqual([r3.added, r3.updated], [0, 6]);
  orig.machines.forEach((m, i) => { if (saved[i]) { near(m.map.lat, saved[i].lat, 1e-6); near(m.map.lon, saved[i].lon, 1e-6); } });
  assert.deepEqual(orig.machines.map(m => m.log.length), logs);
});
test('export round trip: picture pins (and the demo drawing kind)', () => {
  const S = nodeStore({ v: 1, sites: [{ id: 'p', name: 'Pic', map: { kind: 'drawing', src: 'demo/demo-plant.svg', w: 1200, h: 800, blob: 'map:p' }, machines: [mach('q1', 'Q1', [], { map: { x: 0.25, y: 0.75 } }), mach('q2', 'Q2')] }] });
  const j = C.exportSiteMap(S.site('p'), S, NOW);
  assert.equal(j.geo, null); assert.equal(j.aceMap.kind, 'picture'); assert.equal(j.aceMap.blob, undefined);
  assert.deepEqual(j.assets[0].pic, { x: 0.25, y: 0.75 }); assert.equal(j.assets[0].unplaced, false); assert.equal(j.assets[1].unplaced, true);
  const s2 = S.addSite({ name: 'Pic copy', map: { kind: 'picture', w: 1200, h: 800 } });
  const res = C.importSiteView(JSON.parse(JSON.stringify(j)), S, s2.id);
  assert.deepEqual([res.added, res.placed, res.noGeo], [2, 1, true]);
  const c = S.site(s2.id).machines.find(m => m.name === 'Q1'); assert.deepEqual([c.map.x, c.map.y], [0.25, 0.75]);
});

// ---------------------------------------------------------------- the page in jsdom
function leafletStub(w) {
  const L = { maps: [] };
  const evts = () => ({ _h: {}, on(e, f) { (this._h[e] = this._h[e] || []).push(f); return this; }, fire(e, a) { (this._h[e] || []).forEach(f => f(a || {})); return this; } });
  L.map = (el, opts) => {
    const m = Object.assign(evts(), { el, opts, layers: [], zoom: 18, center: null, fitted: null,
      setView(c, z) { this.center = Array.isArray(c) ? { lat: c[0], lng: c[1] } : c; if (z != null) this.zoom = z; return this; },
      getZoom() { return this.zoom; }, getCenter() { return this.center; }, fitBounds(b) { this.fitted = b; return this; },
      zoomIn() { this.zoom++; this.fire('zoomend'); }, zoomOut() { this.zoom--; this.fire('zoomend'); },
      removeLayer(l) { this.layers = this.layers.filter(x => x !== l); }, remove() { this.removed = true; }, invalidateSize() {} });
    L.maps.push(m); return m;
  };
  L.tileLayer = (url, options) => Object.assign(evts(), { url, options, addTo(m) { m.tile = this; return this; }, redraw() {} });
  L.TileLayer = { extend(proto) { return function (url, options) { return Object.assign(L.tileLayer(url, options), { naip: true, getTileUrl: proto.getTileUrl }); }; } };
  L.divIcon = o => o;
  L.marker = (ll, o) => Object.assign(evts(), { ll, o, addTo(m) { m.layers.push(this); this.map = m; return this; }, getLatLng() { return { lat: this.ll[0], lng: this.ll[1] }; } });
  L.latLngBounds = pts => ({ pts, getCenter() { return { lat: pts[0][0], lng: pts[0][1] }; } });
  w.L = L;
}
const lastMap = p => p.window.L.maps[p.window.L.maps.length - 1];
const markers = p => lastMap(p).layers;

let session = null, page = null;
async function openMap(rel, data, extra) {
  if (session) session.close();
  session = new Session({ storage: { [KEY]: JSON.stringify(data) } });
  return session.open(rel, { beforeParse(w) { if (!extra || extra.leaflet !== false) leafletStub(w); if (extra && extra.before) extra.before(w); } });
}

test('page: loads clean with an aerial map, pins colored by condition', async () => {
  page = await openMap('app/sitemap/', dataSet());
  page.assertClean('site map');
  assert.equal(page.$('.ace-nav a[aria-current="page"]').textContent.trim(), 'Site map');
  const L = page.window.L, map = lastMap(page);
  // A California site gets the 2022 NAIP photo, each tile asked for by its own box.
  assert.ok(map.tile.naip, 'California site uses the 2022 photo');
  const tu = map.tile.getTileUrl({ x: 42205, y: 101147, z: 18 });
  assert.match(tu, /^https:\/\/gis\.wildlife\.ca\.gov\/images\/rest\/services\/Base_Remote_Sensing\/NAIP_2022\/ImageServer\/exportImage\?bbox=-?\d+\.\d+,/);
  assert.match(tu, /&bboxSR=3857&imageSR=3857&size=256,256&format=jpg&f=image$/);
  const bb = tu.split('bbox=')[1].split('&')[0].split(',').map(Number);
  assert.ok(Math.abs((bb[2] - bb[0]) - 152.874) < 0.01 && Math.abs((bb[3] - bb[1]) - 152.874) < 0.01, 'zoom 18 tile is 152.87 m square in web mercator');
  assert.equal(map.tile.options.maxNativeZoom, 18);
  assert.equal(page.$('#credit').textContent, 'Aerial: NAIP 2022 (60 cm), California Department of Fish and Wildlife');
  // jsdom draws no 3D: the flat map stays, with no 3D button and one short line saying why (tests/sitemap-default-3d.test.js has the rest)
  assert.equal(page.$('#f3d').hidden, true, 'no 3D button on a device without 3D');
  assert.match(page.$('#smWhy').textContent, /can't draw 3D, so the map is flat/);
  assert.equal(markers(page).length, 5, 'five machines placed, Mixer drive not');
  const cls = id => markers(page).find(mk => mk.o.alt === id).o.icon.html;
  assert.match(cls('Cooling tower fan'), /sm-pin lv5/);
  assert.match(cls('Hot water pump'), /sm-pin lv2 due/);
  assert.match(cls('Boiler feed pump'), /P-101/, 'short label uses the tag');
  assert.ok(map.fitted && map.fitted.pts.length === 5, 'fits all pins');
  assert.ok(L.maps.length === 1);
});
// Site map = where is it? (build 3, one job per tab): no counts, level tiles, "need a look" headline or trend under the map. One slim
// line (the site's name, no count; b4) and, pulled up, an A to Z list to find a machine: names and places only, no grade icons (b4).
test('page: 2022 photo falls back to USGS when its tiles fail; USGS can be chosen; outside California is USGS', async () => {
  page = await openMap('app/sitemap/', dataSet());
  let map = lastMap(page);
  for (let i = 0; i < 6; i++) map.tile.fire('tileerror', { coords: { z: 18 } });
  assert.equal(map.tile.url, 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}', 'fell back to USGS');
  assert.equal(page.$('#credit').textContent, 'Aerial: USGS The National Map');
  assert.ok(!JSON.parse(page.window.localStorage.getItem(KEY)).sites[0].map.maxNative, 'NAIP failures do not change the USGS detail setting');
  const d = dataSet(); d.sites[0].map.photo = 'usgs';
  page = await openMap('app/sitemap/', d); map = lastMap(page);
  assert.ok(!map.tile.naip && /USGSImageryOnly/.test(map.tile.url) && map.tile.options.maxNativeZoom === 19, 'USGS when chosen');
  const o = dataSet(); o.sites[0].map.lat = 45.52; o.sites[0].map.lon = -122.68;
  page = await openMap('app/sitemap/', o); map = lastMap(page);
  assert.ok(!map.tile.naip && /USGSImageryOnly/.test(map.tile.url), 'USGS outside California');
  page.assertClean('photo choice');
});

test('page: under the map one line and an A to Z list; no counts, tiles or trend', async () => {
  assert.equal(page.$$('.sm-tile').length, 0, 'no count tiles'); assert.ok(!page.$('svg.sm-trend'), 'no trend chart');
  assert.doesNotMatch(page.$('#panelBody').textContent, /need a look/);
  assert.match(page.$('.sm-sum').textContent, /Tap a pin to open its machine/); assert.doesNotMatch(page.$('.sm-sum').textContent, /\d|machines on the map/, 'no machine count (b4)');
  assert.deepEqual(page.$$('.sm-list [data-m]').map(b => b.dataset.m), ['m3', 'm1', 'm2', 'm6', 'm5', 'm4']);
  assert.ok(page.$('.sm-list [data-m="m4"]').textContent.includes('Not on the map'));
  assert.ok(!page.$('.sm-list .dot') && !page.$('.sm-list .sr-only'), 'no grade icon or grade word in the list (b4: the pins carry it)');
  assert.doesNotMatch(page.$('.sm-list').textContent, /GOOD|OKAY|WATCH IT|FIX SOON|CALL ACE|NOT CHECKED/);
  assert.ok(page.$$('.sm-chip').length >= 2 && page.$$('.sm-chip').every(c => !/\d/.test(c.textContent)), 'filter chips without counts');
});
test('page: filter by level hides other pins', async () => {
  await page.click('.sm-chip[data-f="5"]');
  assert.equal(markers(page).length, 1);
  assert.deepEqual(page.$$('.sm-list [data-m]').map(b => b.dataset.m), ['m2']);
  await page.click('.sm-chip[data-f="due"]');
  assert.deepEqual(page.$$('.sm-list [data-m]').map(b => b.dataset.m).sort(), ['m4', 'm5']);
  await page.click('.sm-chip[data-f="all"]');
  assert.equal(markers(page).length, 5);
});
test('page: tap a pin opens the machine sheet with tool links and Google Maps', async () => {
  markers(page).find(mk => mk.o.alt === 'Boiler feed pump').fire('click');
  await page.settle(30);
  const sh = page.$('.ace-sheet'); assert.ok(sh, 'sheet open');
  const t = sh.textContent.replace(/\s+/g, ' ');
  assert.match(t, /Boiler feed pump/); assert.match(t, /WATCH IT/); assert.match(t, /Last checked: 1 days? ago|Last checked: 24 h ago/); assert.match(t, /Strong 1x at running speed/);
  const hrefs = [...sh.querySelectorAll('a')].map(a => a.getAttribute('href'));
  ['../vibration/?m=m1', '../route/?m=m1', '../cost/?m=m1'].forEach(h => assert.ok(hrefs.includes(h), 'link ' + h));
  assert.ok(hrefs.some(h => /\/app\/machine\/\?id=m1$/.test(h)), 'machine page');
  assert.ok(hrefs.includes('https://www.google.com/maps/search/?api=1&query=37.500100%2C-121.000200'), 'Google Maps link');
  const rt = [...sh.querySelectorAll('a')].find(a => a.getAttribute('href') === '../route/?m=m1');
  assert.equal(rt.textContent.trim(), 'Check on PM route', 'route button says what it does');
  assert.ok(!/Add to route/.test(t));
  page.window.AceUI.close();
});
test('page: plain words in the panel, phone link, h2 headings', async () => {
  const body = page.$('#panelBody');
  assert.ok(!/Site View/.test(page.text()), 'no old product name');
  assert.ok([...body.querySelectorAll('button')].some(b => b.textContent.trim() === 'Open a map file'));
  assert.ok(body.querySelector('a[href="tel:+12094646428"]'), 'Ace phone number dials');
  assert.ok(body.querySelectorAll('.sm-h h2').length >= 2 && !body.querySelector('h3'), 'panel headings are h2 under the page h1');
});
test('page: edit mode places an unplaced machine and drags a pin', async () => {
  await page.click('#fEdit');
  assert.ok(markers(page).every(mk => mk.o.draggable === true), 'pins draggable in edit mode');
  const tray = page.$('.sm-tray [data-place="m4"]'); assert.ok(tray, 'Mixer drive waits in the tray');
  await page.click(tray);
  assert.match(page.$('.sm-bar').textContent, /Tap the spot where Mixer drive stands/);
  lastMap(page).fire('click', { latlng: { lat: 37.50042, lng: -121.00011 } });
  await page.settle(30);
  const m4 = page.window.AceStore.machine('m4');
  assert.deepEqual([m4.map.lat, m4.map.lon], [37.50042, -121.00011]);
  assert.equal(markers(page).length, 6);
  const mk = markers(page).find(x => x.o.alt === 'Air compressor 1'); mk.ll = [37.4995, -120.9991]; mk.fire('dragend');
  assert.deepEqual([page.window.AceStore.machine('m3').map.lat, page.window.AceStore.machine('m3').map.lon], [37.4995, -120.9991]);
  const saved = JSON.parse(page.window.localStorage.getItem(KEY));
  assert.equal(saved.sites[0].machines.find(m => m.id === 'm3').map.lat, 37.4995, 'saved to the store');
  await page.click('.sm-bar [data-done]');
  assert.ok(markers(page).every(x => !x.o.draggable));
  page.assertClean('after editing');
});
test('page: switching site re-renders without a reload', async () => {
  let reloaded = false;
  page.window.addEventListener('beforeunload', () => { reloaded = true; });
  page.window.AceStore.setCurrentSite('sB');
  page.window.dispatchEvent(new page.window.CustomEvent('ace:site', { detail: page.window.AceStore.site('sB') }));
  await page.settle(30);
  assert.equal(page.window.__aceHandlesSite, true);
  assert.ok(!reloaded);
  assert.ok(page.$('.sm-setup'), 'site without a map shows the setup choices');
  assert.match(page.$('.sm-setup').textContent, /Put Demo Warehouse on a map/);
  assert.deepEqual(page.$$('.sm-list [data-m]').map(b => b.dataset.m), ['b1']);
  page.assertClean('after site switch');
});
test('page: aerial setup from a pasted Google Maps link', async () => {
  await page.click('.sm-setup [data-aerial]');
  const inp = page.$('#smLoc'); inp.value = 'https://www.google.com/maps/@37.6012345,-121.1012345,18z';
  inp.dispatchEvent(new page.window.Event('input'));
  assert.match(page.$('#smLocOut').textContent, /37\.60123\d, -121\.10123\d/);
  page.$('.ace-sheet form').dispatchEvent(new page.window.Event('submit', { cancelable: true }));
  await page.settle(80);
  const s = page.window.AceStore.site('sB');
  assert.deepEqual([s.map.kind, s.map.lat, s.map.lon, s.map.zoom], ['aerial', 37.6012345, -121.1012345, 18]);
  assert.ok(!page.$('.sm-setup'));
  assert.equal(page.window.AceSiteMap.state.edit, true, 'opens edit mode to place the machines');
  page.assertClean('after aerial setup');
});
test('page: Site View import and map file export', async () => {
  page.window.AceStore.setCurrentSite('sA');
  page.window.dispatchEvent(new page.window.CustomEvent('ace:site'));
  await page.settle(30);
  const res = await page.window.AceSiteMap.importFile(JSON.stringify(svFile()));
  assert.deepEqual([res.added, res.updated, res.placed], [3, 1, 3]);
  const p1 = page.window.AceStore.currentSite().machines.find(m => m.name === 'Cooling water pump P-1');
  near(p1.map.lat, 37.9 + 50 / 111320, 1e-7);
  const toasts = page.$$('.ace-toast'); assert.match(toasts[toasts.length - 1].textContent, /Added 3 machines, updated 1\. 3 on the map\./);
  let got = null; const A = page.window.HTMLAnchorElement.prototype; const oc = A.click;
  A.click = function () { got = this.download; };
  const j = await page.window.AceSiteMap.exportMap();
  A.click = oc;
  assert.equal(got, 'site-map-demo-plant-north.json');
  assert.equal(j.schema, 'ace-site/1'); assert.equal(j.assets.length, 9);
  const bad = await page.window.AceSiteMap.importFile('{"schema":"ace-reliability/1","data":{}}');
  assert.equal(bad, null);
  page.assertClean('after import and export');
});
test('page: picture map, tap to place in picture coordinates', async () => {
  const data = dataSet();
  data.sites[0].map = { kind: 'picture', w: 1200, h: 800, updated: 1 };
  data.sites[0].machines.forEach(m => { delete m.map; });
  data.sites[0].machines[0].map = { x: 0.5, y: 0.5 };
  page = await openMap('app/sitemap/?m=m2', data, { leaflet: false, before(w) { w.__smPicKey = 1; } });
  // put a picture in IndexedDB the way an upload does, then render again
  await page.window.AceStore.blobs.put('map:sA', 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221200%22 height=%22800%22/%3E');
  page.window.AceSiteMap.state.key = ''; page.window.AceSiteMap.render();
  await page.settle(40);
  const img = page.$('img.sm-pic'); assert.ok(img, 'picture shown');
  img.dispatchEvent(new page.window.Event('load')); await page.settle(20);
  const st = page.window.AceSiteMap.state;
  assert.ok(st.view && st.view.s > 0, 'fitted');
  assert.equal(page.$$('.sm-pins .sm-pin').length, 1);
  const pin = page.$('.sm-pins .sm-pin'); const exp = C.picToScreen(0.5, 0.5, st.view, 1200, 800);
  assert.equal(pin.style.transform, `translate(${exp.px.toFixed(1)}px,${exp.py.toFixed(1)}px)`);
  // place m2 by tapping at picture point (0.25, 0.6)
  page.window.AceSiteMap.setEdit(true); await page.settle(10);
  await page.click('.sm-tray [data-place="m2"]');
  const sp = C.picToScreen(0.25, 0.6, st.view, 1200, 800), cv = page.$('#canvas');
  const ev = { pointerId: 1, clientX: sp.px, clientY: sp.py, target: cv, type: 'pointerdown' };
  cv.onpointerdown(ev); cv.onpointerup(Object.assign({}, ev, { type: 'pointerup' }));
  await page.settle(20);
  const m2 = page.window.AceStore.machine('m2');
  near(m2.map.x, 0.25, 1e-4); near(m2.map.y, 0.6, 1e-4);
  assert.equal(page.$$('.sm-pins .sm-pin').length, 2);
  // pinch and wheel zoom keep the point under the fingers
  const v0 = Object.assign({}, st.view), under = C.screenToPic(300, 200, v0, 1200, 800);
  cv.onwheel({ deltaY: -300, clientX: 300, clientY: 200, preventDefault() {} });
  const after = C.screenToPic(300, 200, st.view, 1200, 800);
  assert.ok(st.view.s > v0.s); near(after.x, under.x, 1e-9); near(after.y, under.y, 1e-9);
  page.assertClean('picture map');
});
test('page: deep link ?m= opens that machine\'s sheet', async () => {
  // opened above with ?m=m2 (not placed then): the sheet offers to place it
  page = await openMap('app/sitemap/?m=m6', dataSet());
  const sh = page.$('.ace-sheet'); assert.ok(sh, 'sheet open for the deep link');
  assert.match(sh.textContent, /Glycol pump/); assert.match(sh.textContent, /FIX SOON/);
  assert.equal(page.window.AceSiteMap.state.sel, 'm6');
  page.assertClean('deep link');
});
test('page: when Leaflet fails to load, the aerial map falls back to the list with a note', async () => {
  // Leaflet ships with the app (vendor/leaflet, cached by the service worker). Simulate a failed load: a file that isn't there.
  page = await openMap('app/sitemap/', dataSet(), { leaflet: false, before(w) { w.__smLeafletPaths = { js: '../vendor/leaflet/missing-leaflet.js' }; w.__smLeafletTimeout = 2000; } });
  await page.settle(150);
  assert.ok(page.$('.sm-setup'), 'fallback card');
  assert.match(page.$('.sm-setup').textContent, /aerial photo needs signal/);   // round 4: one calm panel for no Leaflet and no signal
  assert.ok([...page.$$('.sm-setup button')].some(b => /Try again/.test(b.textContent)), 'Try again button');
  assert.equal(page.$$('.sm-list [data-m]').length, 6, 'list still there');
  assert.ok(page.$('#fEdit').hidden, 'map buttons hidden');
  assert.ok(!page.external.length, 'nothing requested from the internet: ' + page.external.join(', '));
  const sc = page.$$('script').find(s => /missing-leaflet\.js$/.test(s.src));
  assert.ok(sc && /^sha256-/.test(sc.integrity), 'loaded with SRI');
  // the only error is the missing file we pointed at
  const other = page.errors.filter(e => !/missing-leaflet\.js/.test(e));
  assert.deepEqual(other, []);
});
test('page: the real Leaflet path is the copy that ships with the app', async () => {
  const src = require('fs').readFileSync(path.join(__dirname, '../app/sitemap/sitemap.js'), 'utf8');
  assert.match(src, /js: '\.\.\/vendor\/leaflet\/leaflet\.js'/);
  assert.ok(require('fs').existsSync(path.join(__dirname, '../app/vendor/leaflet/leaflet.js')));
});
test('page: offline phone shows the no-signal note without trying the aerial photo', async () => {
  page = await openMap('app/sitemap/', dataSet(), { before(w) { Object.defineProperty(w.navigator, 'onLine', { value: false, configurable: true }); } });
  await page.settle(60);
  assert.match(page.$('.sm-setup').textContent, /aerial photo needs signal/);
  assert.equal(page.$$('.sm-list [data-m]').length, 6);
  page.assertClean('offline');
});
test('page: the sample plant drawing (kind drawing, src) and a picture kept on another phone', async () => {
  const data = dataSet(); data.sites[0].map = { kind: 'drawing', src: 'demo/demo-plant.svg', w: 1200, h: 800 };
  page = await openMap('app/sitemap/', data, { leaflet: false });
  await page.settle(40);
  const img = page.$('img.sm-pic'); assert.ok(img, 'drawing shown');
  assert.ok(/\/ace-vib-check\/app\/demo\/demo-plant\.svg$/.test(img.src), img.src);
  page.assertClean('drawing');
  data.sites[0].map = { kind: 'picture', w: 1200, h: 800 };
  page = await openMap('app/sitemap/', data, { leaflet: false });
  await page.settle(40);
  assert.match(page.$('.sm-setup').textContent, /Add the site picture here/);
  page.assertClean('missing picture');
});
test('page: the sample plant shows its drawing and all 12 pins, from the stored copy or from the file', async () => {
  const mod = require('../app/demo/demo.js'), AceDemo = mod.AceDemo || global.AceDemo; (mod.AceDemo ? mod : global).AceVib = require('../app/route/vib.js');   // demo.js attaches AceDemo to its root
  const site = AceDemo.buildSite(Date.now());
  const data = { v: 1, current: { site: site.id }, sites: [site] };
  // 1) the drawing stored in the file store (what AceDemo.load does when IndexedDB works)
  site.map.blob = 'map:' + site.id;
  page = await openMap('app/sitemap/', data, { leaflet: false, before(w) {
    w.addEventListener('DOMContentLoaded', () => { w.AceStore.blobs.put('map:' + site.id, new w.Blob([AceDemo.SVG], { type: 'image/svg+xml' })); });
  } });
  await page.settle(60);
  page.window.AceSiteMap.state.key = ''; page.window.AceSiteMap.render(); await page.settle(60);
  let img = page.$('img.sm-pic');
  assert.ok(img && /^blob:/.test(img.src), 'stored drawing used: ' + (img && img.src));
  assert.equal(page.$$('.sm-pins .sm-pin').length, 12, 'pins show before the picture finishes loading');
  page.assertClean('sample plant from the stored copy');
  // 2) no stored copy (a phone where the file store failed, or a restored backup): the file that ships with the app
  page = await openMap('app/sitemap/', data, { leaflet: false });
  await page.settle(60);
  img = page.$('img.sm-pic');
  assert.ok(img && /\/app\/demo\/demo-plant\.svg$/.test(img.src), 'file used: ' + (img && img.src));
  assert.equal(page.$$('.sm-pins .sm-pin').length, 12);
  const worst = page.$('.sm-pins .sm-pin.lv5'); assert.ok(worst, 'CALL ACE pin colored');
  page.assertClean('sample plant from the file');
  // 3) a stored copy that won't open falls back to the file
  page = await openMap('app/sitemap/', data, { leaflet: false, before(w) {
    w.addEventListener('DOMContentLoaded', () => { w.AceStore.blobs.put('map:' + site.id, 'data:image/png;base64,broken'); });
  } });
  await page.settle(60);
  page.window.AceSiteMap.state.key = ''; page.window.AceSiteMap.render(); await page.settle(60);
  img = page.$('img.sm-pic'); assert.ok(img && /^data:/.test(img.src));
  img.dispatchEvent(new page.window.Event('error')); await page.settle(20);
  img = page.$('img.sm-pic');
  assert.ok(img && /demo-plant\.svg$/.test(img.src), 'fell back to the file: ' + (img && img.src));
  assert.ok(!page.$('.sm-setup'), 'no error card');
  assert.equal(page.$$('.sm-pins .sm-pin').length, 12);
  page.assertClean('broken stored copy');
});
test('page: 200 machines on one picture map stay quick', async () => {
  const ms = [];
  for (let i = 0; i < 200; i++) {
    const log = []; for (let k = 0; k < 20; k++) log.push({ t: NOW - (k * 9 + i % 7) * DAY, tool: 'vib', level: 1 + ((i + k) % 5), text: 'r' });
    ms.push(mach('x' + i, 'Machine ' + i, log, { map: { x: (i % 20) / 20 + 0.02, y: Math.floor(i / 20) / 10 + 0.02 } }));
  }
  const data = { v: 1, current: { site: 'big' }, sites: [{ id: 'big', name: 'Big plant', map: { kind: 'drawing', src: 'demo/demo-plant.svg', w: 1200, h: 800 }, machines: ms }] };
  page = await openMap('app/sitemap/', data, { leaflet: false });
  await page.settle(60);
  assert.equal(page.$$('.sm-pins .sm-pin').length, 200);
  const t0 = Date.now();
  for (let i = 0; i < 5; i++) { page.window.AceSiteMap.state.key = ''; page.window.AceSiteMap.render(); }
  const per = (Date.now() - t0) / 5;
  await page.settle(80);
  assert.ok(per < 600, 'render took ' + per + ' ms');
  assert.equal(page.$$('.sm-pins .sm-pin').length, 200);
  page.assertClean('200 machines');
});
test('page: an empty site offers to add a machine, with no errors', async () => {
  page = await openMap('app/sitemap/', { v: 1, sites: [{ id: 'e', name: 'Empty', machines: [] }] });
  assert.match(page.text(), /No machines at this site yet/);
  assert.ok(page.$('.sm-setup'));
  page.assertClean('empty');
  session.close();
});

// The 3D page catches up the early bearing check on readings no page has checked yet, as Home does: with a spot's bearing number
// (AceBearings, app/shared/bearings.js) its own fault rates are checked too. Made-up machine and a made-up recording.
test('3D page: the background bearing catch-up uses the spot\'s bearing number, the same as Home (bearings.js loaded first)', async () => {
  const fs = require('fs'), read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const tags = html => [...html.matchAll(/<script src="[^"]*\/(bearings?\.js)"><\/script>/g)].map(m => m[1]);
  assert.deepEqual(tags(read('app/sitemap/3d.html')), ['bearings.js', 'bearing.js'], '3D page: the table, then the words and catch-up');
  assert.deepEqual(tags(read('app/index.html')), ['bearings.js', 'bearing.js'], 'Home: the same order');
  assert.ok(read('app/sw.js').includes('shared/bearings.js'), 'precached for offline');
  // A pre-3.3 reading with its recording on a spot that has bearing 6309: inner race hits at 4.963 x 29.6 Hz.
  const V = require('../app/route/vib.js'), T = require('../app/shared/bearings.js'), SR = 48000, hz = 29.6, fi = T.find('6309').f.bpfi * hz;
  let seed = 21; const r = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
  const x = new Float64Array(SR * 10); let next = 0.01, ring = 0, ringT = -1;
  for (let i = 0; i < x.length; i++) { const t = i / SR; let v = 0.04 * Math.SQRT2 * 2 * Math.PI * hz / 386.09 * Math.sin(2 * Math.PI * hz * t) + 0.01 * Math.SQRT2 * 4 * Math.PI * hz / 386.09 * Math.sin(4 * Math.PI * hz * t);
    if (t >= next) { ringT = t; ring = 2 * (1 + 0.3 * r()) * (1 + 0.7 * Math.cos(2 * Math.PI * hz * t)); next += (1 / fi) * (1 + 0.004 * r()); }
    v += ring * Math.exp(-(t - ringT) * 900) * Math.sin(2 * Math.PI * 3200 * (t - ringT)) + 0.8 * r() * 2; x[i] = v / 58.1; }
  const wav = V.toWav(x, SR, { mode: 'sensor', fsG: 58.1 }), key = 'vibrec:m1:de:1';
  const site = { id: 's1', name: 'Made-up plant', machines: [{ id: 'm1', name: 'SAMPLE pump', type: 'motor', hp: 50, rpm: 1785, spots: [{ id: 'de', name: 'Motor DE', bearing: '6309', bearingF: T.find('6309').f }],
    log: [{ t: NOW - DAY, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', value: 0.04, unit: 'in/s', mode: 'sensor', fsG: 58.1, wav: key } }] }] };
  const s = new Session({ storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 's1' }, settings: {}, sites: [site] }) }, settle: 100 });
  try {
    // the recording goes into the page's own file store first, from a page that runs no catch-up
    const pre = await s.openHtml('app/sitemap/put.html', '<!doctype html><script src="../shared/store.js"></script>');
    await pre.window.AceStore.blobs.put(key, new pre.window.Uint8Array(wav).buffer); pre.close();
    const p = await s.open('app/sitemap/3d.html');
    let d = null; for (let i = 0; i < 100 && !(d && d.bearing !== undefined); i++) { await new Promise(res => setTimeout(res, 200)); d = s.data().sites[0].machines[0].log[0].data; }
    assert.ok(d.bearing && d.bearing.from === 'recording', 'checked from its recording: ' + JSON.stringify(d.bearing));
    assert.equal(d.bearing.brg, '6309', 'the spot\'s bearing number was used'); assert.equal(d.bearing.rate, 'bpfi', JSON.stringify(d.bearing));
    assert.equal(s.data().sites[0].machines[0].log[0].level, 1, 'grade unchanged');
    p.assertClean('3D page bearing catch-up');
  } finally { s.close(); }
});

run({ title: 'sitemap.test.js' });
