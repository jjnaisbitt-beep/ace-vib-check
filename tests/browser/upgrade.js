// The upgrade and the way back in a real Chrome, with its own storage: each old build that was live writes data with its own pages open, then this
// build is put at the same address, every page opens, and every record, recording and picture is compared. Then the old build is put back.
// Run by tests/browser/run-all.js. Needs the repository's whole history.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright-core'), sp = require('@sparticuz/chromium');
const { BUILDS, unpack, ROOT } = require('../lib/old-builds'), { missing } = require('../lib/same');
const out = []; let fails = 0, root = ROOT; const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; }, KEY = 'ace-reliability-v1';
const TYPE = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json' };
const server = http.createServer((q, r) => { let f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); const b = fs.readFileSync(f); r.writeHead(200, { 'content-type': TYPE[f.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); } catch (e) { r.writeHead(404); r.end(); } });
// In the page: every stored file as its type and SHA-256.
const sums = p => p.evaluate(async () => { const o = {}; for (const k of await AceStore.blobs.keys()) { const b = await AceStore.blobs.get(k); if (!(b instanceof Blob)) continue; const h = await crypto.subtle.digest('SHA-256', await b.arrayBuffer()); o[k] = b.type + ' ' + [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); } return o; });
const saved = p => p.evaluate(k => { const d = JSON.parse(JSON.stringify(AceStore.get())); delete d.current; return d; }, KEY);
(async () => {
  await new Promise(r => server.listen(8797, '127.0.0.1', r)); const B = 'http://127.0.0.1:8797/app/', br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  for (const b of BUILDS.slice(-5)) {
    root = unpack(b.commit); const c = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(p.url() + ' ' + e.message));
    await p.goto(B + 'vibration/', { waitUntil: 'load' }); await p.waitForTimeout(500);
    const ids = await p.evaluate(async () => {
      const S = AceStore, s = S.currentSite(), t = Date.now() - 864e5; S.updateSite(s.id, { name: 'SAMPLE Yard' });
      const m = S.addMachine(s.id, { name: 'Well pump', type: 'vert_pump', hp: 75, rpm: 1780 }), sr = 8000, x = new Float64Array(sr * 3).map((_, i) => 0.002 * Math.sin(2 * Math.PI * 29.7 * i / sr)), k = `vibrec:${m.id}:main:${t}`, rk = `vib:r1:${m.id}`;
      const wav = new Blob([AceVib.toWav(x, sr, { app: 'ace-reliability', fsG: 58.1 })], { type: 'audio/wav' }); await S.blobs.put(k, wav); await S.blobs.put(rk, wav);
      const cv = document.createElement('canvas'); cv.width = 60; cv.height = 40; cv.getContext('2d').fillRect(5, 5, 20, 20); await S.blobs.put(`photo:r1:${m.id}:1`, await new Promise(r => cv.toBlob(r, 'image/jpeg', .8)));
      S.updateMachine(m.id, { spots: [{ id: 'main', name: 'Motor top', base: null, last: { t, level: 4, mode: 'sensor', val: 0.14 }, hist: [{ t, level: 4, mode: 'sensor', val: 0.14, wav: k }] }] });
      S.log(m.id, { t, tool: 'vib', level: 4, text: 'Motor top: Strong 1x.', data: { spot: 'main', value: 0.14, unit: 'in/s', mode: 'sensor', fsG: 58.1, scale: 'B', wav: k } });
      S.updateSite(s.id, { routes: [{ id: 'r1', name: 'Monthly', started: t, finished: t + 36e5, checks: [], items: [{ machineId: m.id, status: 'ALERT', t, photos: [`photo:r1:${m.id}:1`], readings: { Vibration: '0.140' }, vib: { overall: 0.14, fsG: 58.1, scale: 'B', wav: rk } }] }] }); S.save();
      return { m: m.id, s: s.id };
    });
    for (const u of ['', 'route/', 'settings/']) { await p.goto(B + u, { waitUntil: 'load' }); await p.waitForTimeout(300); }
    const was = await saved(p), files = await sums(p), n = Object.keys(files).length; errs.length = 0;
    root = ROOT; let lost = [];
    for (const u of ['', 'vibration/?m=' + ids.m, 'route/', 'machine/?id=' + ids.m, 'report/?m=' + ids.m, 'report/?site=' + ids.s + '&run=r1', 'status/', 'work/', 'settings/']) { await p.goto(B + u, { waitUntil: 'load' }); await p.waitForTimeout(500); await p.evaluate(() => AceStore.save()); lost = lost.concat(missing(was, await saved(p)).map(x => u + ' ' + x)); }
    ok(!lost.length, `${b.name}: every record opens in this build${lost.length ? ': ' + lost.slice(0, 4).join(' | ') : ''}`); ok(n === 3 && !missing(files, await sums(p)).length, `${b.name}: ${n} recordings and pictures the same, byte for byte`);
    await p.evaluate(s => { const m = AceStore.addMachine(s, { name: 'New fan', type: 'dd_fan' }); AceStore.log(m.id, { tool: 'hub', text: 'Added by the new build' }); AceStore.save(); }, ids.s); const mine = await saved(p); ok(!errs.length, `${b.name}: no page errors${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`); errs.length = 0;
    root = unpack(b.commit); lost = [];
    for (const u of ['', 'vibration/?m=' + ids.m, 'route/', 'report/?m=' + ids.m]) { await p.goto(B + u, { waitUntil: 'load' }); await p.waitForTimeout(400); await p.evaluate(() => AceStore.save()); lost = lost.concat(missing(mine, await saved(p)).map(x => u + ' ' + x)); }
    ok(!lost.length && !missing(files, await sums(p)).length && !errs.length, `${b.name}: going back to it keeps everything${lost.concat(errs).length ? ': ' + lost.concat(errs).slice(0, 4).join(' | ') : ''}`); await c.close();
  }
  console.log(out.join('\n')); process.exit(fails ? 1 : 0);
})().catch(e => { console.log(out.join('\n')); console.log('ERROR ' + (e.stack || e)); process.exit(1); });
