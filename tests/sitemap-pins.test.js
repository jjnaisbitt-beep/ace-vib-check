/* Pins survive every way a site moves to another device (b34, Jan 1 2027).
 * The owner placed pins on a desktop and saw none on his phone. Each test places pins on three made-up machines on device A
 * (through the Site map's own Place pins flow), moves the site to a fresh device B (fresh storage), and checks every pin
 * arrives at the same spot: site file, site link, the Settings paste box, backup (replace and add), the map file, and what the
 * 3D view reads. Then the Place pins flow itself (one machine at a time, Skip, Undo, pan never drops a pin) and long-press move.
 * Run: NODE_PATH=path/to/node_modules node tests/sitemap-pins.test.js
 */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const C = require('../app/sitemap/core.js');

const KEY = 'ace-reliability-v1';
const DAY = 864e5, NOW = Date.now();
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${b}, got ${a} (eps ${eps})`);

// Three made-up machines at a made-up plant (no customer data). No pins yet: device A places them.
const SPOTS = { 'SAMPLE North collector': [37.50012, -121.00031], 'SAMPLE South fan': [37.49981, -120.99974], 'SAMPLE Mixing motor': [37.50044, -121.00002] };
function plant(extra) {
  const m = (id, name) => ({ id, name, type: 'motor', hp: 25, rpm: 1780, created: NOW - 30 * DAY, spots: [{ id: 'de', name: 'Motor DE', last: null, base: null }],
    log: [{ t: NOW - 3 * DAY, tool: 'vib', level: 2, text: 'Motor DE: steady.', data: { spot: 'de', value: 0.05, unit: 'in/s', mode: 'sensor' } }] });
  return Object.assign({ v: 1, current: { site: 'sPins' }, settings: { mail: 'service@example.test' }, sites: [
    { id: 'sPins', name: 'SAMPLE Pin Plant', map: { kind: 'aerial', lat: 37.5, lon: -121.0, zoom: 18 },
      machines: [m('mN', 'SAMPLE North collector'), m('mS', 'SAMPLE South fan'), m('mX', 'SAMPLE Mixing motor')] }] }, extra || {});
}

// A Leaflet stand-in (no network here), as in sitemap.test.js.
function leafletStub(w) {
  const L = { maps: [] };
  const evts = () => ({ _h: {}, on(e, f) { (this._h[e] = this._h[e] || []).push(f); return this; }, fire(e, a) { (this._h[e] || []).forEach(f => f(a || {})); return this; } });
  L.map = (el, opts) => {
    const m = Object.assign(evts(), { el, opts, layers: [], zoom: 18, center: null, dbl: true,
      doubleClickZoom: { enable() { m.dbl = true; }, disable() { m.dbl = false; } },
      setView(c, z) { this.center = Array.isArray(c) ? { lat: c[0], lng: c[1] } : c; if (z != null) this.zoom = z; return this; },
      getZoom() { return this.zoom; }, getCenter() { return this.center; }, fitBounds(b) { this.fitted = b; return this; },
      zoomIn() { this.zoom++; }, zoomOut() { this.zoom--; }, removeLayer(l) { this.layers = this.layers.filter(x => x !== l); }, remove() {}, invalidateSize() {} });
    L.maps.push(m); return m;
  };
  L.tileLayer = (url, options) => Object.assign(evts(), { url, options, addTo(m) { m.tile = this; return this; }, redraw() {} });
  L.TileLayer = { extend(proto) { return function (url, options) { return Object.assign(L.tileLayer(url, options), { getTileUrl: proto.getTileUrl }); }; } };
  L.divIcon = o => o;
  L.marker = (ll, o) => Object.assign(evts(), { ll, o, addTo(m) { m.layers.push(this); return this; }, getLatLng() { return { lat: this.ll[0], lng: this.ll[1] }; } });
  L.latLngBounds = pts => ({ pts, getCenter() { return { lat: pts[0][0], lng: pts[0][1] }; } });
  w.L = L;
}
const lastMap = p => p.window.L.maps[p.window.L.maps.length - 1];
const opened = [];
async function device(rel, data, leaflet) {
  const s = new Session(data ? { storage: { [KEY]: JSON.stringify(data) } } : {}); opened.push(s);
  const p = await s.open(rel, { beforeParse(w) { if (leaflet) leafletStub(w); } });
  p.session = s; return p;
}
const toasts = p => p.$$('.ace-toast').map(t => t.textContent).join(' | ');
const site = (p, name) => p.window.AceStore.sites().find(s => s.name === (name || 'SAMPLE Pin Plant'));
function pinsOf(p, name) {
  const s = site(p, name); if (!s) return null;
  const o = {}; s.machines.forEach(m => { o[m.name] = m.map && m.map.lat != null ? [m.map.lat, m.map.lon] : null; }); return o;
}
function samePins(got, want, msg) {
  Object.keys(want).forEach(n => { assert.ok(got && got[n], `${msg}: ${n} has no pin`); near(got[n][0], want[n][0], 1e-6, `${msg}: ${n} lat`); near(got[n][1], want[n][1], 1e-6, `${msg}: ${n} lon`); });
}

// Device A: the Site map, one tap on Place pins, then a tap on the map for each machine as it is named.
let A = null, placed = null;
async function placeOnA() {
  A = await device('app/sitemap/', plant(), true);
  const go = A.$('.sm-chip[data-walk]'); assert.ok(go, 'Place pins button on the map'); assert.match(go.textContent, /Place pins/);
  await A.click(go);
  for (let i = 0; i < 3; i++) {
    const bar = A.$('.sm-walkbar'); assert.ok(bar, 'one machine at a time');
    const name = bar.querySelector('b').textContent; assert.match(bar.textContent, new RegExp(`Tap where ${name} is`));
    assert.match(bar.textContent, new RegExp(`${i + 1} of 3`)); assert.ok(bar.querySelector('[data-skip]'), 'Skip is offered');
    A.window.AceSiteMap.state.lastDrop = 0;   // a real hand takes longer than the double-tap guard between drops
    lastMap(A).fire('click', { latlng: { lat: SPOTS[name][0], lng: SPOTS[name][1] } }); await A.settle(10);
  }
  assert.ok(!A.$('.sm-walkbar'), 'done after the last machine'); assert.match(toasts(A), /Placed 3 pins\. Every machine is on the map\./);
  placed = pinsOf(A); samePins(placed, SPOTS, 'device A');
  const mN = A.window.AceStore.machine('mN'); assert.ok(mN.map.at > NOW - 60e3, 'each pin keeps when it was placed');
  A.assertClean('device A placing');
}
const fileFromA = async () => A.window.AceSiteFile.build(A.window.AceStore.site('sPins')).then(j => JSON.stringify(j));

test('device A: Place pins drops three pins, one machine at a time', placeOnA);

test('site file: every pin arrives on a fresh device at the same spot', async () => {
  const text = await fileFromA();
  const B = await device('app/settings/');
  const F = B.window.AceSiteFile, pv = F.preview(F.parse(text));
  assert.deepEqual([pv.newSite, pv.machines, pv.pins, pv.noPins], [true, 3, 3, false]);
  // the real button path: Open site file shows what it adds, then Add
  const pr = F.open(text); await B.settle(30);
  assert.match(B.$('.ace-sheet').textContent, /This adds the site SAMPLE Pin Plant, 3 machines, 3 readings, 3 map pins/);
  await B.click('.ace-sheet [data-yes]'); await pr; await B.settle(20);
  samePins(pinsOf(B), placed, 'site file');
  assert.equal(B.window.AceStore.sites().length, 1, 'no empty extra site');
  B.assertClean('site file on a fresh device');
});

test('site file: onto a phone that got the site from a setup link with no pins (the Dec 31 case)', async () => {
  // the setup link: same site and machines, map centered on the plant, no pins
  const j = { v: 2, at: NOW - DAY, id: 'sPins', name: 'SAMPLE Pin Plant', map: { k: 'a', la: 37.5, lo: -121.0, z: 18 },
    machines: ['mN', 'mS', 'mX'].map(id => ({ id, name: A.window.AceStore.machine(id).name, type: 'motor', spots: [{ id: 'de', name: 'Motor DE' }] })) };
  const B = await device('app/vibration/#site=' + Buffer.from(JSON.stringify(j)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  await B.settle(60);
  assert.ok(site(B), 'setup link added the site');
  assert.match(toasts(B), /This link has no pin positions; place them on the map\./, 'the link says plainly it has no pins');
  assert.ok(Object.values(pinsOf(B)).every(v => v === null), 'no pins yet');
  const r = await B.window.AceSiteFile.apply(B.window.AceSiteFile.parse(await fileFromA()));
  assert.equal(r.pins, 3); samePins(pinsOf(B), placed, 'file after setup link');
  B.assertClean('file after a setup link');
});

test('site file: pins land even where this phone has an empty pin record (taken off the map, or from a map file)', async () => {
  // Before b34 a machine with any m.map object here (e.g. {} after "Take off the map", or { svId } from a map file) kept no pin from
  // the file, while the sheet said "adds 3 map pins".
  const d = plant(); d.sites[0].machines[0].map = {}; d.sites[0].machines[1].map = { svId: 'a2' }; d.sites[0].machines[2].map = { x: 0.4, y: 0.6 };
  const B = await device('app/settings/', d);
  const F = B.window.AceSiteFile, text = await fileFromA();
  assert.equal(F.preview(F.parse(text)).pins, 3);
  await F.apply(F.parse(text));
  samePins(pinsOf(B), placed, 'empty pin records');
  const mX = B.window.AceStore.machine('mX'); assert.deepEqual([mX.map.x, mX.map.y], [0.4, 0.6], 'its site-picture pin is kept too');
  assert.equal(B.window.AceStore.machine('mS').map.svId, 'a2');
  B.assertClean('empty pin records');
});

test('site file: a pin placed later on the other device moves the one here; one placed later here stays', async () => {
  const d = plant(); const old = { lat: 37.6, lon: -121.1 };
  d.sites[0].machines.forEach(m => { m.map = Object.assign({}, old); });          // placed here by an older app (no time)
  d.sites[0].machines[2].map = { lat: 37.7, lon: -121.2, at: NOW + 60e3 };          // placed here after A's
  const B = await device('app/settings/', d);
  const F = B.window.AceSiteFile, text = await fileFromA(), pv = F.preview(F.parse(text));
  assert.deepEqual([pv.pins, pv.moved], [0, 2]);
  const pr = F.open(text); await B.settle(30);
  assert.match(B.$('.ace-sheet').textContent, /It moves 2 map pins to where they were placed later on the other device\./);
  await B.click('.ace-sheet [data-yes]'); await pr;
  const got = pinsOf(B);
  near(got['SAMPLE North collector'][0], placed['SAMPLE North collector'][0], 1e-9); near(got['SAMPLE South fan'][1], placed['SAMPLE South fan'][1], 1e-9);
  assert.deepEqual(got['SAMPLE Mixing motor'], [37.7, -121.2], 'the later pin on this phone is kept');
  B.assertClean('newer pins');
});

test('site file: a same-named site made on each device gets the pins; no second copy of the site', async () => {
  const d = plant(); d.sites[0].id = 'sPhone'; d.current.site = 'sPhone';
  d.sites[0].machines.forEach(m => { m.id = 'p' + m.id; });                      // same names, made by hand here: other ids
  d.sites[0].machines[0].log.push({ t: NOW - DAY, tool: 'vib', level: 3, text: 'Taken on this phone.', data: { spot: 'de' } });
  const B = await device('app/settings/', d);
  const F = B.window.AceSiteFile, text = await fileFromA(), pv = F.preview(F.parse(text));
  assert.deepEqual([pv.newSite, pv.byName, pv.machines, pv.pins], [false, true, 0, 3]);
  const pr = F.open(text); await B.settle(30);
  assert.match(B.$('.ace-sheet').textContent, /It goes into SAMPLE Pin Plant, the site here with the same name\./);
  await B.click('.ace-sheet [data-yes]'); await pr;
  assert.equal(B.window.AceStore.sites().length, 1, 'one site'); assert.equal(site(B).machines.length, 3, 'no twin machines');
  samePins(pinsOf(B), placed, 'same-named site');
  const n = B.window.AceStore.machine('pmN'); assert.ok(n.log.some(e => e.text === 'Taken on this phone.'), "this phone's reading kept");
  assert.equal(n.spots.length, 1, 'spot matched by name, not doubled');
  B.assertClean('same-named site');
});

test('site link: every pin arrives on a fresh device', async () => {
  const L = A.window.AceSiteFile.link(A.window.AceStore.site('sPins'), '');
  const B = await device('app/vibration/' + L.slice(L.indexOf('#')));
  await B.settle(60);
  samePins(pinsOf(B), placed, 'site link');
  assert.match(toasts(B), /3 pins placed/); assert.doesNotMatch(toasts(B), /no pin positions/);
  B.assertClean('site link');
});

test('paste box (Settings): a pasted link, with words around it, brings every pin', async () => {
  const L = A.window.AceSiteFile.link(A.window.AceStore.site('sPins'), '');
  const S0 = await device('app/settings/');
  S0.$('#slPaste').value = 'Here it is: ' + L + ' thanks';
  let went = null; S0.window.__aceNavTo = u => { went = u; };
  const h = S0.window.AceSiteFile.linkHash(S0.$('#slPaste').value);
  assert.equal(h, L.slice(L.indexOf('#')), 'the paste box finds the whole link');
  const B = await device('app/vibration/' + h); await B.settle(60);
  samePins(pinsOf(B), placed, 'paste box');
  B.assertClean('paste box');
});

test('backup (Settings): replace and add both keep every pin, add fills empty pin records', async () => {
  const bk = JSON.stringify(A.window.AceStore.exportJSON());
  let B = await device('app/settings/');
  B.window.AceStore.importJSON(JSON.parse(bk), 'replace');
  samePins(pinsOf(B), placed, 'backup replace');
  B = await device('app/settings/');
  B.window.AceStore.importJSON(JSON.parse(bk), 'merge');
  samePins(pinsOf(B), placed, 'backup add on a fresh device');
  const d = plant(); d.sites[0].machines.forEach(m => { m.map = {}; });
  B = await device('app/settings/', d);
  B.window.AceStore.importJSON(JSON.parse(bk), 'merge');
  samePins(pinsOf(B), placed, 'backup add over empty pin records');
  B.assertClean('backup');
});

test('map file (Site View format): pins come back at the same spot on a fresh device', async () => {
  const j = C.exportSiteMap(A.window.AceStore.site('sPins'), A.window.AceStore, NOW);
  const B = await device('app/sitemap/', null, true);
  const res = await B.window.AceSiteMap.importFile(JSON.stringify(j));
  assert.deepEqual([res.added, res.placed], [3, 3]);
  const got = {}; B.window.AceStore.currentSite().machines.forEach(m => { got[m.name] = [m.map.lat, m.map.lon]; });
  samePins(got, placed, 'map file');   // x and z go as metres to 1 cm: well inside 1e-6 degrees
  B.assertClean('map file');
});

test('3D view: reads the same pins on the new device as on the old one', async () => {
  const B = await device('app/settings/');
  await B.window.AceSiteFile.apply(B.window.AceSiteFile.parse(await fileFromA()));
  const a = C.exportSiteMap(A.window.AceStore.site('sPins'), A.window.AceStore, NOW).assets, b = C.exportSiteMap(site(B), B.window.AceStore, NOW).assets;   // what 3d.html places
  a.forEach(x => { const y = b.find(z => z.aceId === x.aceId); assert.ok(y && !y.unplaced && !x.unplaced, x.name + ' placed in 3D'); near(y.x, x.x, 0.011); near(y.z, x.z, 0.011); });
});

test('site-picture pins travel in the site file with the picture', async () => {
  const d = plant(); d.sites[0].map = { kind: 'picture', w: 1200, h: 800, updated: 1 };
  d.sites[0].machines.forEach((m, i) => { m.map = { x: 0.2 + i * 0.3, y: 0.5 - i * 0.1, pat: NOW - DAY }; });
  const P = await device('app/settings/', d);
  await P.window.AceStore.blobs.put('map:sPins', 'data:image/png;base64,iVBORw0KGgo=');
  const j = await P.window.AceSiteFile.build(P.window.AceStore.site('sPins'));
  assert.ok(/^data:image\/png/.test(j.mapPicture), 'the picture goes along');
  const B = await device('app/settings/');
  await B.window.AceSiteFile.apply(B.window.AceSiteFile.parse(JSON.stringify(j)));
  site(B).machines.forEach((m, i) => { near(m.map.x, 0.2 + i * 0.3, 1e-9); near(m.map.y, 0.5 - i * 0.1, 1e-9); });
  assert.equal(site(B).map.kind, 'picture');
});

test('a link from a site-picture map: pins wait here and the Site map asks for the picture', async () => {
  const j = { v: 2, at: NOW, id: 'sPic', name: 'SAMPLE Picture Plant', map: { k: 'p' }, machines: [{ id: 'q1', name: 'SAMPLE Dock fan', type: 'motor', spots: [], pin: { x: 0.25, y: 0.75 } }] };
  const B = await device('app/vibration/#site=' + Buffer.from(JSON.stringify(j)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  await B.settle(60);
  const s = B.window.AceStore.site('sPic'); assert.equal(s.map.kind, 'picture'); assert.deepEqual([s.machines[0].map.x, s.machines[0].map.y], [0.25, 0.75]);
  assert.match(toasts(B), /The site picture is not in links/);
  const M = await B.session.open('app/sitemap/'); await M.settle(60);
  assert.match(M.$('.sm-setup').textContent, /Add the site picture here/);
});

test('older files and links with no pins say so plainly', async () => {
  const d = plant(); d.sites[0].id = 'sOld';
  const text = JSON.stringify({ schema: 'ace-sitefile/1', exported: new Date().toISOString(), app: 'Ace Reliability', site: d.sites[0] });
  const B = await device('app/settings/');
  const pr = B.window.AceSiteFile.open(text); await B.settle(30);
  assert.match(B.$('.ace-sheet').textContent, /This file has no pin positions; place them on the map\./);
  await B.click('.ace-sheet [data-yes]'); await pr; await B.settle(10);
  assert.match(toasts(B), /This file has no pin positions; place them on the map\./);
  // a v1 link (made before links carried pins)
  const v1 = { v: 1, id: 'sV1', name: 'SAMPLE Old Link Plant', machines: [{ id: 'o1', name: 'SAMPLE Old motor', type: 'motor', spots: [] }] };
  const V = await device('app/vibration/#site=' + Buffer.from(JSON.stringify(v1)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  await V.settle(60);
  assert.match(toasts(V), /Added SAMPLE Old Link Plant: 1 machine, 1 spot\. This link has no pin positions; place them on the map\./);
  // a map file whose machines are all unplaced
  const M = await device('app/sitemap/', null, true);
  await M.window.AceSiteMap.importFile(JSON.stringify({ schema: 'ace-site/1', name: 'SAMPLE', geo: { lat: 37.5, lon: -121 }, assets: [{ id: 'u1', name: 'SAMPLE Spare motor', type: 'Motor', x: 0, z: 0, unplaced: true }] }));
  assert.match(toasts(M), /This file has no pin positions; place them on the map\./);
  // a site map showing the aerial photo while the pins were set on a site picture says why none show
  const d2 = plant(); d2.sites[0].machines.forEach(m => { m.map = { x: 0.5, y: 0.5 }; });
  const P = await device('app/sitemap/', d2, true);
  assert.match(P.$('.sm-sum').textContent, /3 machines have a pin on a site picture, not on this map\./);
});

// ---------------------------------------------------------------- the Place pins flow on a phone
test('Place pins: Skip, Undo, Done; a drag on the picture pans and never drops a pin; a double tap drops one', async () => {
  const d = plant(); d.sites[0].map = { kind: 'picture', w: 1200, h: 800, updated: 1 };
  const P = await device('app/sitemap/', d, false);
  await P.window.AceStore.blobs.put('map:sPins', 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221200%22 height=%22800%22/%3E');
  P.window.AceSiteMap.state.key = ''; P.window.AceSiteMap.render(); await P.settle(40);
  const st = P.window.AceSiteMap.state, cv = P.$('#canvas'), S = P.window.AceStore;
  const tapAt = (x, y, moveBy) => { const e = { pointerId: 7, clientX: x, clientY: y, target: cv, type: 'pointerdown' }; cv.onpointerdown(e);
    if (moveBy) cv.onpointermove(Object.assign({}, e, { clientX: x + moveBy, clientY: y + moveBy, type: 'pointermove' }));
    cv.onpointerup(Object.assign({}, e, { clientX: x + (moveBy || 0), clientY: y + (moveBy || 0), type: 'pointerup' })); };
  await P.click('.sm-chip[data-walk]');
  assert.match(P.$('.sm-walkbar').textContent, /Tap where SAMPLE Mixing motor is.*1 of 3/, 'A to Z, as in the list');
  assert.ok(P.document.body.classList.contains('sm-walking'), 'pins are not in the way while placing');
  // a drag pans: no pin
  const v0 = Object.assign({}, st.view); tapAt(200, 300, 40); await P.settle(10);
  assert.ok(!S.machine('mX').map, 'a drag never drops a pin'); assert.ok(st.view.tx !== v0.tx, 'the drag moved the picture');
  // a short tap drops it; the next machine follows
  const pt = C.picToScreen(0.3, 0.4, st.view, 1200, 800); tapAt(pt.px, pt.py); await P.settle(10);
  near(S.machine('mX').map.x, 0.3, 1e-4); near(S.machine('mX').map.y, 0.4, 1e-4);
  assert.match(P.$('.sm-walkbar').textContent, /Tap where SAMPLE North collector is.*2 of 3/);
  // the second tap of a double tap drops nothing
  tapAt(pt.px + 30, pt.py); await P.settle(10); assert.ok(!S.machine('mN').map, 'double tap guard');
  // Undo takes the last pin off and asks for that machine again
  await P.click('.sm-walkbar [data-undo]'); await P.settle(10);
  assert.ok(!S.machine('mX').map, 'undone'); assert.match(P.$('.sm-walkbar').textContent, /Tap where SAMPLE Mixing motor is.*1 of 3/);
  st.lastDrop = 0; tapAt(pt.px, pt.py); await P.settle(10);
  await P.click('.sm-walkbar [data-skip]'); await P.settle(10);
  assert.match(P.$('.sm-walkbar').textContent, /Tap where SAMPLE South fan is.*3 of 3/);
  await P.click('.sm-walkbar [data-done]'); await P.settle(10);
  assert.ok(!P.$('.sm-walkbar') && !st.placing && !st.walk, 'Done ends it');
  assert.match(toasts(P), /Placed 1 pin\. 2 still not on the map/);
  assert.ok(P.$('.sm-chip[data-walk]'), 'Place pins stays while machines are left');
  P.assertClean('place pins');
});

test('moving a pin: press and hold picks it up, drag moves it, Undo puts it back', async () => {
  const d = plant(); d.sites[0].map = { kind: 'picture', w: 1200, h: 800, updated: 1 };
  d.sites[0].machines.forEach((m, i) => { m.map = { x: 0.2 + i * 0.3, y: 0.5 }; });
  const P = await device('app/sitemap/', d, false);
  await P.window.AceStore.blobs.put('map:sPins', 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221200%22 height=%22800%22/%3E');
  P.window.AceSiteMap.state.key = ''; P.window.AceSiteMap.render(); await P.settle(40);
  const st = P.window.AceSiteMap.state, S = P.window.AceStore, W = P.window;
  const btn = P.$('.sm-pin[data-id="mN"] .k'), at = C.picToScreen(0.2, 0.5, st.view, 1200, 800);
  const ev = (type, x, y) => { const e = new W.Event(type, { bubbles: true }); Object.assign(e, { pointerId: 3, clientX: x, clientY: y }); btn.dispatchEvent(e); };
  ev('pointerdown', at.px, at.py); await P.settle(600);
  assert.ok(st.edit, 'holding the pin turns on editing'); assert.ok(P.document.body.classList.contains('sm-editing'), 'pins show their drag ring');
  const to = C.picToScreen(0.6, 0.7, st.view, 1200, 800), r = P.$('#canvas').getBoundingClientRect();
  ev('pointermove', to.px + r.left, to.py + r.top); ev('pointerup', to.px + r.left, to.py + r.top); await P.settle(10);
  near(S.machine('mN').map.x, 0.6, 1e-3); near(S.machine('mN').map.y, 0.7, 1e-3);
  assert.ok(S.machine('mN').map.pat > NOW - 60e3, 'the move is timed, so the newer pin wins on another device');
  assert.ok(!P.$('.ace-sheet'), 'a hold-and-drag does not open the machine sheet');
  await P.click('.sm-bar [data-undo]'); await P.settle(10);
  assert.deepEqual([S.machine('mN').map.x, S.machine('mN').map.y], [0.2, 0.5], 'Undo puts it back');
  P.assertClean('move pin');
});

test('aerial map: no double-tap zoom while placing (it would drop two pins); pins are bigger targets than 44 px', async () => {
  const P = await device('app/sitemap/', plant(), true);
  await P.click('.sm-chip[data-walk]'); assert.equal(lastMap(P).dbl, false);
  await P.click('.sm-walkbar [data-done]'); assert.equal(lastMap(P).dbl, true);
  const css = require('fs').readFileSync(require('path').join(__dirname, '../app/sitemap/sitemap.css'), 'utf8');
  assert.match(css, /\.sm-pin > \.k::before \{ content: ""; position: absolute; inset: -9px;/, '36 px pin plus 9 px each side: a 54 px target');
});

run().then(() => opened.forEach(s => s.close()));
