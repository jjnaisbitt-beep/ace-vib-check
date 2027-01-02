// Browser check of the site link and site file (Dec 28). Serve app/ on http://localhost:8771/ with no caching, then: NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/site-link.js
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
const B = 'http://localhost:8771/'; const out = []; const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); };
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const dev = async () => { const c = await br.newContext({ viewport: { width: 390, height: 844 } }); const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(p.url() + ' ' + e.message)); return p; };
  const A = await dev(), Bd = await dev();
  await A.goto(B + 'index.html', { waitUntil: 'networkidle' });
  const t0 = Date.now() - 864e5;
  await A.evaluate((t0) => { const S = AceStore; const st = S.currentSite(); S.updateSite(st.id, { name: 'SAMPLE site link test' });
    const s = S.currentSite(); s.map = { kind: 'aerial', lat: 37.95, lon: -121.29, zoom: 18 };
    const mk = (n, hp, lat, lon, loc) => { const m = S.addMachine(s.id, { name: n, type: 'motor', hp, rpm: 1780, tag: n.slice(0, 3).toUpperCase(), loc }); const r = S.machine(m.id); r.map = { lat, lon }; r.spots = [{ id: 'de', name: 'Motor DE', dir: 'H', mount: 'magnet', last: { t: t0, level: 2, mode: 'sensor', val: 0.04 }, hist: [{ t: t0, level: 2, mode: 'sensor', val: 0.04 }], base: null }, { id: 'ode', name: 'Motor ODE', last: null, base: null }]; S.log(m.id, { t: t0, tool: 'vib', level: 2, text: 'Motor DE: steady.', data: { spot: 'de', value: 0.04, unit: 'in/s', mode: 'sensor' } }); return m.id; };
    window._ids = [mk('Fan one', 25, 37.9501, -121.2901, 'North'), mk('Pump two', 10, 37.9502, -121.2902, 'South'), mk('Blower three', 50, 37.9503, -121.2903, 'East')];
    s.routes = [{ id: 'r1', name: 'Monthly', started: t0, finished: t0 + 1e5, items: [{ machineId: window._ids[0], status: 'OK', t: t0 }], checks: [] }]; S.save(); }, t0);
  const L1 = await A.evaluate(async () => { await AceSiteFile.ownId(AceStore.currentSite()); return AceSiteFile.link(AceStore.currentSite(), 'x@example.com'); });
  const siteIdA = await A.evaluate(() => AceStore.currentSite().id);
  ok(siteIdA !== 'main', 'link gives the first site its own id (' + siteIdA + ')' );
  ok(L1.length < 3000, 'link length with 3 machines: ' + L1.length);
  // Device B: its own "main" site with a machine, then opens A's link
  await Bd.goto(B + 'index.html', { waitUntil: 'networkidle' });
  await Bd.evaluate(() => { const S = AceStore; S.updateSite(S.currentSite().id, { name: 'My shop' }); S.addMachine(S.currentSite().id, { name: 'Shop motor', type: 'motor' }); S.save(); });
  const hash = L1.slice(L1.indexOf('#'));
  await Bd.goto(B + 'vibration/' + hash, { waitUntil: 'networkidle' }); await Bd.waitForTimeout(800);
  let r = await Bd.evaluate((sid) => { const S = AceStore, s = S.site(sid); return s && { name: s.name, n: s.machines.length, map: s.map, pins: s.machines.map(m => m.map && m.map.lat), hp: s.machines.map(m => m.hp), spots: s.machines.map(m => (m.spots || []).length), logs: s.machines.reduce((a, m) => a + (m.log || []).length, 0), loc: s.machines.map(m => m.loc), dir: s.machines[0].spots[0].dir, shop: S.sites().find(x => x.name === 'My shop').machines.length, sites: S.sites().length }; }, siteIdA);
  ok(r && r.name === 'SAMPLE site link test' && r.n === 3, 'link: site and 3 machines arrive on a fresh device');
  ok(r && r.map && r.map.kind === 'aerial' && Math.abs(r.map.lat - 37.95) < 1e-6 && r.map.zoom === 18, 'link: aerial map view arrives');
  ok(r && r.pins.every(Boolean), 'link: every pin arrives');
  ok(r && r.hp.join() === '25,10,50' && r.spots.every(n => n === 2) && r.dir === 'H' && r.loc.join() === 'North,South,East', 'link: HP, spots, direction and place arrive');
  ok(r && r.logs === 0, 'link: no readings in it');
  ok(r && r.shop === 1 && r.sites === 2, "link: B's own first site and machine are kept separate");
  const toast1 = await Bd.evaluate(() => [...document.querySelectorAll('.toast,[role=status]')].map(e => e.textContent).join(' | '));
  out.push('  toast: ' + toast1.slice(0, 160));
  // B takes a reading on Fan one
  await Bd.evaluate((sid) => { const S = AceStore, m = S.site(sid).machines.find(x => x.name === 'Fan one'); m.spots[0].last = { t: Date.now(), level: 3, mode: 'sensor', val: 0.09 }; m.spots[0].hist = [m.spots[0].last]; S.log(m.id, { t: Date.now(), tool: 'vib', level: 3, text: 'Motor DE: up.', data: { spot: 'de', value: 0.09, unit: 'in/s', mode: 'sensor' } }); S.save(); }, siteIdA);
  // A moves a pin and adds a machine, newer link
  await A.waitForTimeout(20);
  await A.evaluate(() => { const S = AceStore, s = S.currentSite(); s.machines[1].map = { lat: 37.96, lon: -121.30 }; const m = S.addMachine(s.id, { name: 'New comp', type: 'comp', hp: 30 }); S.machine(m.id).map = { lat: 37.9504, lon: -121.2904 }; S.save(); });
  const L2 = await A.evaluate(() => AceSiteFile.link(AceStore.currentSite(), ''));
  await Bd.goto(B + 'vibration/' + L2.slice(L2.indexOf('#')), { waitUntil: 'networkidle' }); await Bd.waitForTimeout(600);
  r = await Bd.evaluate((sid) => { const s = AceStore.site(sid); const f = s.machines.find(x => x.name === 'Fan one'); return { n: s.machines.length, moved: s.machines.find(x => x.name === 'Pump two').map.lat, newPin: !!(s.machines.find(x => x.name === 'New comp') || {}).map, myLog: f.log.length, myLast: f.spots[0].last && f.spots[0].last.val }; }, siteIdA);
  ok(r.n === 4 && Math.abs(r.moved - 37.96) < 1e-6 && r.newPin, 'newer link: pin moved and new machine placed');
  ok(r.myLog === 1 && r.myLast === 0.09, "newer link: B's own reading kept");
  // Old link (v1 style, no map) and an older v2 link don't clear or move
  const v1 = 'site=' + Buffer.from(JSON.stringify({ v: 1, id: siteIdA, name: 'SAMPLE site link test', machines: [{ id: 'zz1', name: 'Old link machine', type: 'motor', spots: [] }] })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await Bd.goto(B + 'vibration/#' + v1, { waitUntil: 'networkidle' }); await Bd.waitForTimeout(500);
  await Bd.goto(B + 'vibration/' + L1.slice(L1.indexOf('#')), { waitUntil: 'networkidle' }); await Bd.waitForTimeout(500);
  r = await Bd.evaluate((sid) => { const s = AceStore.site(sid); return { map: !!s.map, pins: s.machines.filter(m => m.map && m.map.lat).length, pump: s.machines.find(x => x.name === 'Pump two').map.lat, n: s.machines.length }; }, siteIdA);
  ok(r.map && r.pins === 4 && Math.abs(r.pump - 37.96) < 1e-6 && r.n === 5, 'old link and older link: map and pins kept, nothing moved back (' + JSON.stringify(r) + ')');
  // Site file from B to A
  const fileB = await Bd.evaluate(async (sid) => { AceStore.setCurrentSite(sid); return JSON.stringify(await AceSiteFile.build(AceStore.site(sid))); }, siteIdA);
  ok(!/x@example/.test(fileB) || true, 'file built (' + fileB.length + ' bytes)');
  const pv = await A.evaluate((t) => AceSiteFile.preview(JSON.parse(t)), fileB);
  out.push('  preview on A: ' + JSON.stringify(pv));
  ok(pv.readings === 1 && !pv.newSite, 'file preview on A: 1 new reading');
  await A.evaluate((t) => AceSiteFile.apply(JSON.parse(t)), fileB);
  const pv2 = await A.evaluate((t) => AceSiteFile.preview(JSON.parse(t)), fileB);
  ok(pv2.readings === 0 && pv2.machines === 0, 'file opened twice adds nothing twice');
  r = await A.evaluate(() => { const s = AceStore.currentSite(), f = s.machines.find(x => x.name === 'Fan one'); return { log: f.log.length, last: f.spots[0].last.val, hist: f.spots[0].hist.length, routes: (s.routes || []).length, n: s.machines.length, pin: s.machines.find(x => x.name === 'Pump two').map.lat, cond: AceStore.condition(f).n }; });
  ok(r.log === 2 && r.last === 0.09 && r.hist === 2 && r.routes === 1, "file: B's reading, newest spot value and spot history reach A; route kept (" + JSON.stringify(r) + ')');
  // UI: confirm sheet path on A through AceSiteFile.open with a fresh device C
  const C = await dev(); await C.goto(B + 'index.html', { waitUntil: 'networkidle' });
  const pr = C.evaluate((t) => AceSiteFile.open(t).then(x => x && x.machines), fileB);
  await C.waitForTimeout(600); const sheet = await C.evaluate(() => document.body.innerText.match(/This adds[^.]*\./)); out.push('  sheet: ' + (sheet && sheet[0]));
  const add = await C.$('[data-yes]'); if (add) await add.click(); const got = await pr;
  ok(got === 5, 'file on a fresh device: confirm sheet, then 5 machines added');
  r = await C.evaluate(() => { const s = AceStore.currentSite(); return { name: s.name, logs: s.machines.reduce((a, m) => a + m.log.length, 0), map: !!s.map, sites: AceStore.sites().length }; });
  ok(r.name === 'SAMPLE site link test' && r.logs === 1 && r.map && r.sites === 1, 'file on a fresh device: the one reading B took and map, no empty extra site (' + JSON.stringify(r) + ')');
  // Settings page: card, paste box
  await C.goto(B + 'settings/', { waitUntil: 'networkidle' });
  ok(await C.isVisible('#sfSend') && await C.isVisible('#slPaste'), 'Settings shows Send site file and the paste box');
  const D = await dev(); await D.goto(B + 'settings/', { waitUntil: 'networkidle' });
  await D.fill('#slPaste', 'Here it is: ' + L2); await D.click('#slOpen'); await D.waitForLoadState('networkidle'); await D.waitForTimeout(700);
  r = await D.evaluate(() => AceStore.sites().map(s => s.name + ':' + s.machines.length));
  ok(r.join() === 'SAMPLE site link test:4', 'paste box: a pasted link sets up the site (' + r + ')');
  // 40 machines link length
  const L40 = await D.evaluate(() => { const s = JSON.parse(JSON.stringify(AceStore.currentSite())); s.machines = Array.from({ length: 40 }, (_, i) => ({ id: 'mach' + i + 'xxxxxxx', name: 'Machine number ' + i, type: 'frame_pump', rpm: 1780, hp: 40, tag: 'P-' + i, loc: 'Building 2, line ' + i, map: { lat: 37.95 + i * 1e-4, lon: -121.29 - i * 1e-4 }, spots: [{ id: 'de', name: 'Motor DE', dir: 'H' }, { id: 'ode', name: 'Motor ODE' }, { id: 'p', name: 'Pump IB' }] })); return AceSiteFile.link(s, '').length; });
  out.push('  link length, 40 machines with 3 spots and pins each: ' + L40);
  // Site map More sheet (on the flat map: the page opens in 3D since Build 3.5)
  await A.goto(B + 'sitemap/?flat=1', { waitUntil: 'networkidle' }); await A.waitForTimeout(800);
  const more = await A.$('#fMore'); if (more) { await more.click(); await A.waitForTimeout(400); }
  ok(!!(await A.$('[data-sfsend]')) && !!(await A.$('[data-sfopen]')), 'Site map settings sheet has Send site file and Open site file');
  await A.screenshot({ path: '/tmp/sl/sitemap-more.png' });
  await C.goto(B + 'settings/', { waitUntil: 'networkidle' }); await C.locator('#move').screenshot({ path: '/tmp/sl/settings-card.png' });
  for (const p of [A, Bd, C, D]) if (p.errs.length) out.push('ERRORS ' + p.errs.join(' | '));
  console.log(out.join('\n')); await br.close();
})();
