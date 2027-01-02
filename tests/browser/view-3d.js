// The Site map opens in 3D since Build 3.5, so the flat map is asked for here (?flat=1).
// Browser check of the 3D view and the 2022 photo layer (Dec 28; Build 3.4: the list and More sit behind the one Views and tools button). Serve app/ on http://localhost:8771/ with no caching, then: NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/view-3d.js [shot-dir]
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
const B = process.env.ACE_BASE || 'http://localhost:8771/'; const out = []; const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); }; const SHOT = process.argv[2];
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args.concat(['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']), headless: true });
  const dev = async (w, h) => { const c = await br.newContext({ viewport: { width: w, height: h } }); const p = await c.newPage(); p.errs = []; p.reqs = [];
    p.on('pageerror', e => p.errs.push(p.url() + ' ' + e.message)); p.on('request', r => p.reqs.push(r.url())); return p; };
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    const A = await dev(w, h);
    await A.goto(B + 'index.html', { waitUntil: 'networkidle' });
    await A.evaluate(() => { const S = AceStore, s = S.currentSite(); S.updateSite(s.id, { name: 'Plant test' }); s.map = { kind: 'aerial', lat: 37.9500, lon: -121.2900, zoom: 18 };
      const mk = (n, lat, lon, lv) => { const m = S.addMachine(s.id, { name: n, type: 'motor', hp: 25, rpm: 1780 }); const r = S.machine(m.id); if (lat) r.map = { lat, lon };
        if (lv) S.log(m.id, { t: Date.now() - 864e5, tool: 'vib', level: lv, text: 'test' }); return m.id; };
      window._ids = [mk('Fan one', 37.9503, -121.2903, 5), mk('Pump two', 37.9497, -121.2897, 1), mk('Not placed', 0, 0, 0)]; S.save(); });
    await A.goto(B + 'sitemap/?flat=1', { waitUntil: 'domcontentloaded' }); await A.waitForTimeout(1500);
    const fab = await A.evaluate(() => { const b = document.getElementById('f3d'); return b && { shown: !b.hidden && b.offsetWidth > 0, href: b.getAttribute('href') }; });
    ok(fab && fab.shown && fab.href === '3d.html', `${w}px: Site map shows the 3D button`);
    const naip = A.reqs.filter(u => /NAIP_2022\/ImageServer\/exportImage/.test(u)); ok(naip.length > 0, `${w}px: flat map asks for 2022 photo tiles (${naip.length})`);
    out.push('  sample tile: ' + (naip[0] || '').slice(0, 220));
    await A.waitForTimeout(4000);
    const cr = await A.evaluate(() => document.getElementById('credit').textContent); out.push('  credit after tiles fail here: ' + cr);
    if (SHOT) await A.screenshot({ path: `${SHOT}/sitemap-${w}.png` });
    await A.click('#f3d'); await A.waitForURL(/3d\.html/); await A.waitForTimeout(3500);
    const r = await A.evaluate(() => ({ gl: !document.getElementById('gl').hidden, labels: [...document.querySelectorAll('.lbl')].map(e => e.textContent), chips: document.getElementById('chips').textContent,
      site: document.getElementById('siteName').textContent, credit: document.getElementById('credit').textContent, list: !document.getElementById('panel').hidden && document.getElementById('pBody').textContent.slice(0, 160) }));
    out.push('  3d: ' + JSON.stringify(r).slice(0, 400));
    ok(r.site === 'Plant test' && r.labels.length === 3, `${w}px: 3D view opens with the site's 3 machines`);
    ok(/CALL ACE/.test(r.labels.join()) && /not on the map yet/.test(r.labels.join()), `${w}px: levels and the unplaced machine show`);
    const photoReq = A.reqs.filter(u => /exportImage|MapServer\/export/.test(u)); out.push('  3d photo asks: ' + photoReq.map(u => u.split('/services/')[1].slice(0, 60)).join(' , '));
    if (SHOT) await A.screenshot({ path: `${SHOT}/3d-${w}.png` });
    await A.click('#bMenu'); await A.waitForTimeout(200); await A.click('#bList'); await A.waitForTimeout(400);
    ok(await A.evaluate(() => document.querySelectorAll('#pBody .list button').length === 3), `${w}px: List shows the machines`);
    await A.click('#pClose'); await A.waitForTimeout(200); await A.click('#bMenu'); await A.waitForTimeout(200); await A.click('#bData'); await A.waitForTimeout(200); out.push('  More: ' + (await A.evaluate(() => document.getElementById('dPhoto').textContent)));
    await A.click('#dClose');
    // buildings from a Site View file, placed by its own anchor
    const sv = { schema: 'ace-site/1', name: 'SV', geo: { lat: 37.9501, lon: -121.2900 }, structures: [{ id: 'b1', kind: 'building', name: 'Shop', x: 0, z: 0, w: 20, d: 10, h: 6, rot: 0 }], assets: [] };
    await A.click('#bMenu'); await A.waitForTimeout(200); await A.click('#bData'); await A.waitForTimeout(100);
    await A.setInputFiles('#fJson', { name: 'sv.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sv)) }); await A.waitForTimeout(500);
    const st = await A.evaluate(() => JSON.parse(localStorage.getItem('ace-3d-v1')));
    const s0 = st && Object.values(st)[0].structures[0]; ok(s0 && Math.abs(s0.z - (-11.1)) < 1 && Math.abs(s0.x) < .1, `${w}px: Site View building moved onto this site's anchor (z ${s0 && s0.z.toFixed(1)})`);
    await A.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded' }); await A.waitForTimeout(1500);
    ok(await A.evaluate(() => [...document.querySelectorAll('.slbl')].some(e => e.textContent === 'Shop')), `${w}px: building is still there after reopening`);
    await A.click('#back'); await A.waitForURL(/\/(sitemap|app)\/(index\.html)?(\?flat=1)?$/);
    ok(A.errs.length === 0, `${w}px: no page errors` + (A.errs.length ? ': ' + A.errs.join(' | ') : ''));
  }
  // No WebGL: the list
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 } }); const N = await ctx.newPage(); const errs = []; N.on('pageerror', e => errs.push(e.message));
  await N.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { return /webgl/.test(t) ? null : g.call(this, t, o); }; });
  await N.goto(B + 'index.html', { waitUntil: 'networkidle' });
  await N.evaluate(() => { const S = AceStore, s = S.currentSite(); s.map = { kind: 'aerial', lat: 37.95, lon: -121.29 }; const m = S.addMachine(s.id, { name: 'Only one', type: 'motor' }); S.machine(m.id).map = { lat: 37.95, lon: -121.29 }; S.save(); });
  await N.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded' }); await N.waitForTimeout(1200);
  const nr = await N.evaluate(() => ({ list: !document.getElementById('panel').hidden, txt: document.getElementById('pBody').textContent, canvas: document.getElementById('gl').hidden }));
  ok(nr.list && /isn't available/.test(nr.txt) && /Only one/.test(nr.txt) && nr.canvas, 'no WebGL: shows the list instead');
  ok(errs.length === 0, 'no WebGL: no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  // Outside California: USGS only
  await N.evaluate(() => { const s = AceStore.currentSite(); s.map = { kind: 'aerial', lat: 45.5, lon: -122.6 }; AceStore.save(); });
  N.reqs = []; N.on('request', r => N.reqs.push(r.url()));
  await N.goto(B + 'sitemap/?flat=1', { waitUntil: 'domcontentloaded' }); await N.waitForTimeout(1500);
  ok(N.reqs.some(u => /USGSImageryOnly/.test(u)) && !N.reqs.some(u => /NAIP/.test(u)), 'outside California: USGS photo only');
  await br.close(); console.log(out.join('\n'));
})().catch(e => { console.log(out.join('\n')); console.error(e); process.exit(1); });
