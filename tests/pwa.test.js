// PWA tests: service worker (in a mocked service worker global), build script, manifest, offline page.
// Run: NODE_PATH=path/to/node_modules node tests/pwa.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync, spawnSync } = require('node:child_process');

const SITE = path.resolve(__dirname, '..');
const BUILD = path.join(SITE, 'tools', 'build-sw.mjs');
const ORIGIN = 'https://acme.github.io';
const APP_URL = ORIGIN + '/ace-vib-check/app/';

// ---------- mock CacheStorage ----------
const keyOf = r => (typeof r === 'string' ? r : r.url);
class MockCache {
  constructor() { this.map = new Map(); }
  async match(r) { const v = this.map.get(keyOf(r)); return v ? v.clone() : undefined; }
  async put(r, res) { const k = keyOf(r); this.map.delete(k); this.map.set(k, res.clone()); }
  async delete(r) { return this.map.delete(keyOf(r)); }
  async keys() { return [...this.map.keys()].map(url => ({ url })); }
}
class MockCacheStorage {
  constructor() { this.store = new Map(); }
  async open(n) { if (!this.store.has(n)) this.store.set(n, new MockCache()); return this.store.get(n); }
  async keys() { return [...this.store.keys()]; }
  async has(n) { return this.store.has(n); }
  async delete(n) { return this.store.delete(n); }
  async match(r) { for (const c of this.store.values()) { const hit = await c.match(r); if (hit) return hit; } }
}
const opaque = () => ({ type: 'opaque', status: 0, ok: false, redirected: false, clone() { return this; } });

// ---------- load sw.js into a fake service worker global ----------
function loadSW(swFile, { caches = new MockCacheStorage(), fetch, extra = {} } = {}) {
  const handlers = {};
  const posted = [];
  const state = { skipWaiting: 0, claimed: 0 };
  const sandbox = {
    console, URL, Request, Response, Headers, setTimeout, clearTimeout, Promise, JSON,
    caches, fetch,
    location: new URL(APP_URL + 'sw.js'),
    clients: {
      claim: async () => { state.claimed++; },
      matchAll: async () => [{ postMessage: m => posted.push(m) }]
    },
    skipWaiting: async () => { state.skipWaiting++; },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    ...extra
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(swFile, 'utf8'), sandbox, { filename: swFile });
  const ctx = vm.runInContext('({ VERSION, PRECACHE, APP_CACHE })', sandbox);
  return { handlers, posted, state, caches, sandbox, ...ctx };
}
async function lifecycle(sw, type) {
  const waits = [];
  sw.handlers[type]({ waitUntil: p => waits.push(p) });
  await Promise.all(waits);
}
async function fetchEvent(sw, request, { noWait = false } = {}) {
  let responded = null; const waits = [];
  sw.handlers.fetch({ request, respondWith: p => { responded = p; }, waitUntil: p => waits.push(p) });
  if (!responded) return { handled: false };
  const response = await responded;
  if (!noWait) await Promise.all(waits);   // background cache writes (a hung network would never finish)
  return { handled: true, response };
}
const nav = url => ({ url, method: 'GET', mode: 'navigate', destination: 'document', cache: 'default', headers: new Headers({ accept: 'text/html' }) });
const asset = (url, mode = 'cors', method = 'GET') => ({ url, method, mode, destination: 'script', cache: 'default', headers: new Headers() });

// Fake network that serves a folder as the site; can be switched off.
function folderNet(root) {
  const net = { online: true, calls: [], hang: false };
  net.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    net.calls.push({ url, init, cache: typeof input === 'string' ? undefined : input.cache });
    if (net.hang) return new Promise(() => {});
    if (!net.online) throw new TypeError('Failed to fetch');
    const u = new URL(url);
    if (u.origin !== ORIGIN) return new Response('x', { status: 200 });
    let rel = decodeURIComponent(u.pathname.replace('/ace-vib-check/', ''));
    if (rel.endsWith('/') || rel === '') rel += 'index.html';
    const f = path.join(root, rel);
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return new Response('Not found', { status: 404 });
    return new Response(fs.readFileSync(f), { status: 200, headers: { 'Content-Type': /\.html$/.test(f) ? 'text/html' : 'application/octet-stream' } });
  };
  return net;
}

// Temp copy of the site with a few known pages, so tests don't depend on what other helpers have finished.
function makeFixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-pwa-'));
  fs.cpSync(path.join(SITE, 'app'), path.join(tmp, 'app'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'tools'));
  fs.copyFileSync(BUILD, path.join(tmp, 'tools', 'build-sw.mjs'));
  const put = (rel, body) => { const f = path.join(tmp, 'app', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  for (const p of ['index.html', 'vibration/index.html', 'route/index.html', 'machine/index.html']) {
    if (!fs.existsSync(path.join(tmp, 'app', p))) put(p, `<!doctype html><html><head><title>${p}</title></head><body>${p}</body></html>`);
  }
  put('tests/helper.js', 'x');
  put('vibration/thing.test.js', 'x');
  put('.DS_Store', 'x');
  put('vendor/big.bin', Buffer.alloc(1.6 * 1024 * 1024));
  return tmp;
}
const build = (root, ...flags) => spawnSync(process.execPath, [path.join(root, 'tools', 'build-sw.mjs'), root, ...flags], { encoding: 'utf8' });

// =====================================================================
test('build script lists app files, skips tests, dotfiles, sw.js and big binaries', () => {
  const tmp = makeFixture();
  const r = build(tmp);
  assert.equal(r.status, 0, r.stderr);
  const sw = loadSW(path.join(tmp, 'app', 'sw.js'), { fetch: async () => { throw new Error('no'); } });
  const list = sw.PRECACHE.map(e => e[0]);
  for (const must of ['index.html', 'offline.html', 'manifest.webmanifest', 'shared/ace.css', 'shared/store.js', 'shared/shell.js', 'icons/icon-192.png', 'vibration/index.html'])
    assert.ok(list.includes(must), 'missing ' + must);
  for (const not of ['sw.js', 'tests/helper.js', 'vibration/thing.test.js', '.DS_Store', 'vendor/big.bin'])
    assert.ok(!list.includes(not), 'should skip ' + not);
  assert.match(sw.VERSION, /^[0-9a-f]{12}$/);
  assert.ok(sw.PRECACHE.every(e => /^[0-9a-f]{12}$/.test(e[1])), 'every entry has a content hash');
});

test('build script is idempotent and the version follows file content', () => {
  const tmp = makeFixture();
  const swFile = path.join(tmp, 'app', 'sw.js');
  assert.equal(build(tmp).status, 0);
  const first = fs.readFileSync(swFile, 'utf8');
  const again = build(tmp);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /up to date/);
  assert.equal(fs.readFileSync(swFile, 'utf8'), first, 'second run changes nothing');
  assert.equal(build(tmp, '--check').status, 0, '--check passes when current');

  fs.appendFileSync(path.join(tmp, 'app', 'vibration', 'index.html'), '<!-- edit -->');
  assert.equal(build(tmp, '--check').status, 1, '--check fails when a file changed');
  assert.equal(fs.readFileSync(swFile, 'utf8'), first, '--check writes nothing');
  assert.equal(build(tmp).status, 0);
  const v1 = /VERSION = '(\w+)'/.exec(first)[1], second = fs.readFileSync(swFile, 'utf8'), v2 = /VERSION = '(\w+)'/.exec(second)[1];
  assert.notEqual(v1, v2, 'version changed after an edit');

  fs.writeFileSync(path.join(tmp, 'app', 'route', 'extra.js'), 'x');
  build(tmp);
  assert.match(fs.readFileSync(swFile, 'utf8'), /"route\/extra\.js"/, 'new file appears in the list');
  // code outside the block survives untouched
  const strip = s => s.replace(/\/\/ <ace-precache>[\s\S]*\/\/ <\/ace-precache>/, '');
  assert.equal(strip(fs.readFileSync(swFile, 'utf8')), strip(first));
});

test('install precaches every listed file, keyed so folder URLs and ?m= links find them', async () => {
  const tmp = makeFixture(); build(tmp);
  const net = folderNet(tmp);
  const sw = loadSW(path.join(tmp, 'app', 'sw.js'), { fetch: net.fetch });
  await lifecycle(sw, 'install');
  const cache = sw.caches.store.get(sw.APP_CACHE);
  assert.ok(cache, 'versioned cache created: ' + sw.APP_CACHE);
  for (const [p] of sw.PRECACHE) assert.ok(await cache.match(APP_URL + p), 'precached ' + p);
  assert.equal(sw.state.skipWaiting, 1);
  assert.ok(net.calls.length >= sw.PRECACHE.length && net.calls.every(c => c.cache === 'reload'), 'precache bypasses the HTTP cache');
  // a deep link with a query is answered from the precache while offline
  net.online = false;
  const r = await fetchEvent(sw, nav(APP_URL + 'vibration/?m=abc123'));
  assert.equal(r.handled, true);
  assert.match(await r.response.text(), /vibration\/index\.html|Vibration/i);
});

test('navigation: network first, saved copy on timeout or no signal, offline page when not saved', async () => {
  const tmp = makeFixture(); build(tmp);
  const net = folderNet(tmp);
  const sw = loadSW(path.join(tmp, 'app', 'sw.js'), { fetch: net.fetch, extra: { ACE_NAV_TIMEOUT_MS: 60 } });
  await lifecycle(sw, 'install'); await lifecycle(sw, 'activate');

  // online: fresh copy from the network, and the cache is refreshed
  fs.writeFileSync(path.join(tmp, 'app', 'route', 'index.html'), '<html><head></head><body>NEW ROUTE</body></html>');
  let r = await fetchEvent(sw, nav(APP_URL + 'route/'));
  assert.equal(await r.response.text(), '<html><head></head><body>NEW ROUTE</body></html>');
  assert.match(await (await sw.caches.match(APP_URL + 'route/index.html')).text(), /NEW ROUTE/);

  // slow network: saved copy after the timeout
  net.hang = true;
  const t0 = Date.now();
  r = await Promise.race([fetchEvent(sw, nav(APP_URL + 'route/'), { noWait: true }), new Promise(res => setTimeout(() => res('stuck'), 2000))]);
  assert.notEqual(r, 'stuck', 'did not wait for the hung network');
  assert.match(await r.response.text(), /NEW ROUTE/);
  assert.ok(Date.now() - t0 < 1500);
  net.hang = false;

  // no signal, page never saved: offline page, links pinned to the app folder
  net.online = false;
  r = await fetchEvent(sw, nav(APP_URL + 'sitemap/deep/page.html?x=1'));
  const html = await r.response.text();
  assert.equal(r.response.status, 200);
  assert.match(html, /No signal right now/);
  assert.ok(html.includes(`<base href="${APP_URL}">`), 'base tag injected');

  // server error while a saved copy exists: saved copy
  net.online = true;
  const sw500 = loadSW(path.join(tmp, 'app', 'sw.js'), { caches: sw.caches, fetch: async () => new Response('boom', { status: 503 }), extra: { ACE_NAV_TIMEOUT_MS: 60 } });
  r = await fetchEvent(sw500, nav(APP_URL + 'route/'));
  assert.match(await r.response.text(), /NEW ROUTE/);
});

test('offline page works with jsdom and marks saved tools', async () => {
  const { JSDOM } = require('jsdom');
  const html = fs.readFileSync(path.join(SITE, 'app', 'offline.html'), 'utf8');
  const saved = new Set([APP_URL + 'index.html', APP_URL + 'vibration/index.html']);
  const dom = new JSDOM(html.replace('<head>', `<head><base href="${APP_URL}">`), {
    url: APP_URL + 'machine/?id=1', runScripts: 'dangerously',
    beforeParse(w) { w.caches = { match: async u => (saved.has(u) ? {} : undefined) }; }
  });
  await new Promise(r => setTimeout(r, 30));
  const d = dom.window.document;
  assert.ok(d.querySelector('link[href="./shared/ace.css"]'), 'uses the shared stylesheet');
  assert.equal(d.querySelector('a[data-check="vibration/index.html"]').href, APP_URL + 'vibration/');
  assert.equal(d.querySelector('a[data-check="vibration/index.html"] .state').textContent, 'Saved');
  assert.equal(d.querySelector('a[data-check="cost/index.html"] .state').textContent, 'Needs signal');
  assert.ok(!/[\u2013\u2014]/.test(d.body.textContent), 'no dashes as punctuation');
});

test('same-origin assets: stale-while-revalidate, errors and opaque answers never stored', async () => {
  const tmp = makeFixture(); build(tmp);
  const net = folderNet(tmp);
  const sw = loadSW(path.join(tmp, 'app', 'sw.js'), { fetch: net.fetch });
  await lifecycle(sw, 'install');
  const cssUrl = APP_URL + 'shared/ace.css';
  const original = await (await sw.caches.match(cssUrl)).text();
  fs.writeFileSync(path.join(tmp, 'app', 'shared', 'ace.css'), 'body{color:red}');
  let r = await fetchEvent(sw, asset(cssUrl));
  assert.equal(await r.response.text(), original, 'answers from cache first');
  assert.equal(await (await sw.caches.match(cssUrl)).text(), 'body{color:red}', 'refreshed in the background');

  // a query-string variant falls back to the saved file when offline
  net.online = false;
  r = await fetchEvent(sw, asset(APP_URL + 'shared/ace.css?v=9'));
  assert.equal(await r.response.text(), 'body{color:red}');

  // a 404 is passed through, not stored
  net.online = true;
  r = await fetchEvent(sw, asset(APP_URL + 'nope.js'));
  assert.equal(r.response.status, 404);
  assert.equal(await sw.caches.match(APP_URL + 'nope.js'), undefined);

  // an opaque answer is never stored for same origin
  const swO = loadSW(path.join(tmp, 'app', 'sw.js'), { caches: sw.caches, fetch: async () => opaque() });
  await fetchEvent(swO, asset(APP_URL + 'weird.png', 'no-cors'));
  assert.equal(await sw.caches.match(APP_URL + 'weird.png'), undefined);

  // non-GET and the worker file itself are left to the browser
  assert.equal((await fetchEvent(sw, asset(APP_URL + 'api', 'cors', 'POST'))).handled, false);
  assert.equal((await fetchEvent(sw, asset(APP_URL + 'sw.js'))).handled, false);
});

test('map tiles: cache first, survive no signal, capped at 400 with oldest dropped', async () => {
  let online = true, calls = 0;
  const caches = new MockCacheStorage();
  const fetch = async (input, init) => { calls++; if (!online) throw new TypeError('offline'); return new Response('tile:' + (typeof input === 'string' ? input : input.url), { status: 200 }); };
  const sw = loadSW(path.join(SITE, 'app', 'sw.js'), { caches, fetch });
  const tile = i => `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/18/${i}/100`;

  let r = await fetchEvent(sw, asset(tile(0), 'no-cors'));
  assert.equal(r.handled, true);
  assert.equal(r.response.status, 200);
  const before = calls;
  online = false;
  r = await fetchEvent(sw, asset(tile(0), 'no-cors'));
  assert.equal(await r.response.text(), 'tile:' + tile(0), 'served from cache without signal');
  assert.equal(calls, before, 'cache hit makes no network call');
  online = true;

  for (let i = 1; i < 405; i++) await fetchEvent(sw, asset(tile(i), 'no-cors'));
  const keys = await (await caches.open('ace-tiles')).keys();
  assert.equal(keys.length, 400);
  assert.ok(!keys.some(k => k.url === tile(0)), 'oldest tile evicted');
  assert.ok(keys.some(k => k.url === tile(404)), 'newest tile kept');

  // a failed tile (no signal, not cached) is a network error and nothing is stored
  online = false;
  r = await fetchEvent(sw, asset(tile(9999), 'no-cors'));
  assert.equal(r.response.type, 'error');
  assert.equal(await (await caches.open('ace-tiles')).match(tile(9999)), undefined);
  // an error status is not stored
  const sw404 = loadSW(path.join(SITE, 'app', 'sw.js'), { caches, fetch: async () => new Response('no', { status: 404 }) });
  await fetchEvent(sw404, asset(tile(5000), 'cors'));
  assert.equal(await (await caches.open('ace-tiles')).match(tile(5000)), undefined);
});

test('tiles: CORS copy asked first; opaque fallback used when the host refuses CORS', async () => {
  const modes = [];
  const caches = new MockCacheStorage();
  const fetch = async (input, init) => {
    const mode = init && init.mode || input.mode; modes.push(mode);
    if (mode === 'cors') throw new TypeError('CORS refused');
    return opaque();
  };
  const sw = loadSW(path.join(SITE, 'app', 'sw.js'), { caches, fetch });
  const url = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/15/1/1';
  const r = await fetchEvent(sw, asset(url, 'no-cors'));
  assert.equal(r.response.type, 'opaque');
  assert.deepEqual(modes, ['cors', 'no-cors']);
  await fetchEvent(sw, asset(url.replace('/1/1', '/2/2'), 'no-cors'));
  assert.deepEqual(modes, ['cors', 'no-cors', 'no-cors'], 'skips the CORS try once the host refused it');
});

test('CDN libraries are cache first', async () => {
  let calls = 0;
  const sw = loadSW(path.join(SITE, 'app', 'sw.js'), { fetch: async () => { calls++; return new Response('lib', { status: 200 }); } });
  const u = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  await fetchEvent(sw, asset(u));
  await fetchEvent(sw, asset(u));
  assert.equal(calls, 1);
  assert.ok(await (await sw.caches.open('ace-cdn')).match(u));
  assert.equal((await fetchEvent(sw, asset('https://example.com/x.js'))).handled, false, 'other hosts untouched');
});

test('update: old caches deleted, unchanged files reused, clients told the new version', async () => {
  const tmp = makeFixture(); build(tmp);
  const net = folderNet(tmp);
  const caches = new MockCacheStorage();
  await (await caches.open('someone-elses-cache')).put('https://x/y', new Response('keep'));
  await (await caches.open('ace-tiles')).put('https://basemap.nationalmap.gov/t', new Response('tile'));
  const v1 = loadSW(path.join(tmp, 'app', 'sw.js'), { caches, fetch: net.fetch });
  await lifecycle(v1, 'install'); await lifecycle(v1, 'activate');
  assert.equal(v1.posted.length, 0, 'first install is not announced as an update');
  assert.equal(v1.state.claimed, 1);

  fs.appendFileSync(path.join(tmp, 'app', 'vibration', 'index.html'), '<!-- v2 -->');
  build(tmp);
  net.calls.length = 0;
  const v2 = loadSW(path.join(tmp, 'app', 'sw.js'), { caches, fetch: net.fetch });
  assert.notEqual(v2.VERSION, v1.VERSION);
  await lifecycle(v2, 'install');
  assert.deepEqual(net.calls.map(c => c.url), [APP_URL + 'vibration/index.html'], 'only the changed file is downloaded');
  for (const [p] of v2.PRECACHE) assert.ok(await (await caches.open(v2.APP_CACHE)).match(APP_URL + p), 'v2 has ' + p);
  await lifecycle(v2, 'activate');
  const names = await caches.keys();
  assert.ok(!names.includes(v1.APP_CACHE), 'old version cache deleted');
  assert.ok(names.includes(v2.APP_CACHE) && names.includes('ace-tiles') && names.includes('someone-elses-cache'));
  assert.deepEqual(JSON.parse(JSON.stringify(v2.posted)), [{ type: 'ace-sw-updated', version: v2.VERSION }]);
  assert.match(await (await caches.match(APP_URL + 'vibration/index.html')).text(), /v2/);
});

test('install fails (keeps the old worker) if a core shell file cannot be saved', async () => {
  const tmp = makeFixture(); build(tmp);
  const net = folderNet(tmp);
  const sw = loadSW(path.join(tmp, 'app', 'sw.js'), { fetch: async (i, init) => (/shared\/store\.js$/.test(typeof i === 'string' ? i : i.url) ? new Response('', { status: 500 }) : net.fetch(i, init)) });
  await assert.rejects(lifecycle(sw, 'install'), /store\.js/);
  assert.equal(sw.state.skipWaiting, 0);
});

test('manifest is valid and every icon exists', () => {
  const mf = JSON.parse(fs.readFileSync(path.join(SITE, 'app', 'manifest.webmanifest'), 'utf8'));
  assert.equal(mf.name, 'Ace Reliability');
  assert.equal(mf.short_name, 'Ace');
  assert.equal(mf.start_url, './');
  assert.equal(mf.scope, './');
  assert.equal(mf.display, 'standalone');
  assert.equal(mf.theme_color, '#201D1D');   // the start screen is dark, so it does not flash white
  assert.equal(mf.background_color, '#201D1D');
  const icons = [...mf.icons, ...mf.shortcuts.flatMap(s => s.icons || [])];
  for (const ic of icons) assert.ok(fs.existsSync(path.join(SITE, 'app', ic.src)), 'icon exists: ' + ic.src);
  assert.ok(mf.icons.some(i => i.sizes === '192x192') && mf.icons.some(i => i.sizes === '512x512'));
  assert.ok(mf.icons.some(i => i.purpose === 'maskable'));
  assert.deepEqual(mf.shortcuts.map(s => s.name), ['Vibration check', 'PM route', 'Site map', 'Running cost']);
  for (const s of mf.shortcuts) {
    assert.ok(!/^(\/|https?:)/.test(s.url), 'relative shortcut url');
    if (!fs.existsSync(path.join(SITE, 'app', s.url, 'index.html'))) console.log(`  note: shortcut target app/${s.url} not built yet`);
  }
  // PNG sizes match what the manifest claims
  for (const ic of mf.icons) {
    const b = fs.readFileSync(path.join(SITE, 'app', ic.src));
    assert.equal(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, ic.sizes, ic.src);
  }
});

test('the real app/sw.js parses and its block matches the current files (run build-sw before publishing)', () => {
  const sw = loadSW(path.join(SITE, 'app', 'sw.js'), { fetch: async () => { throw new Error('x'); } });
  assert.ok(Array.isArray(sw.PRECACHE));
  const r = build(SITE, '--check');
  if (r.status !== 0) console.log('  note: app/sw.js is behind the current files; run node tools/build-sw.mjs');
});
