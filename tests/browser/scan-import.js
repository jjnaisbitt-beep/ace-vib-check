// Browser check of the site scan (app/sitemap/scan.html, scan.js and the hook in 3d.html) on a phone-sized screen (390x844, touch):
// bring in a MADE-UP PLY scan of the sample plant through the file input, check it stands upright, line it up with two taps,
// tie a third machine (and untie and tie it again), see the points in the 3D view, hide and show them, remove the scan, no page errors.
// The scan is generated here (tests/lib/fake-scan.js): a floor and a box or drum for each pinned machine, at the sample plant's own
// pin spots shrunk to metres, turned and shifted into the scan's own frame. No real scan, nothing saved in the repo.
// Serve the repo with no caching, then:
//   ACE_BASE=http://127.0.0.1:8794/app/ NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/scan-import.js [shot-dir]
'use strict';
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
const F = require('../lib/fake-scan.js');
const B = process.env.ACE_BASE || 'http://localhost:8771/app/'; const SHOT = process.argv[2]; const out = []; let fails = 0;
const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true, serviceWorkers: 'block' };
const ang = a => { a = a % (2 * Math.PI); return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };
// The scan's frame against the map: map = SCALE * (R(THETA) scan + T). The sample plant's drawing is 200 "metres" wide, so a 40 m plant.
const THETA = 0.7, SCALE = 5, T = [3, -2], LIFT = -1.2;

// Since Jan 2027 the 3D page opens on the whole site; the first arrow goes in close on the card's machine (as it used to open).
const enterOrbit = async p => { await p.waitForFunction(() => window.Ace3D && (!window.Ace3D.state().gl || window.Ace3D.state().rendered > 0), null, { timeout: 60000 }).catch(() => {}); const went = await p.evaluate(() => { const A = window.Ace3D; if (A && A.state().gl && A.state().mode === 'free') { A.go(1); return true; } return false; }); if (went) await p.waitForTimeout(2500); };
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const ctx = await br.newContext(PHONE); const P = await ctx.newPage(); const errs = [];
  // Chrome's own notice when a page-to-page transition (3d.html opts in with @view-transition) is cut short by the next navigation: not a page bug.
  P.on('pageerror', e => /Transition was aborted/.test(e.message) || errs.push(P.url().replace(/^.*\/app\//, '') + ': ' + (e.stack || e.message).split('\n').slice(0, 3).join(' <- ')));
  P.on('console', m => { if (m.type() === 'error' && !/Transition was aborted/.test(m.text())) errs.push(P.url().replace(/^.*\/app\//, '') + ' console: ' + m.text()); });
  const shot = n => SHOT ? P.screenshot({ path: `${SHOT}/${n}.png` }) : null;
  const wait = ms => P.waitForTimeout(ms);
  await P.goto(B + 'index.html', { waitUntil: 'domcontentloaded' });
  await P.evaluate(() => new Promise((y, n) => { const s = document.createElement('script'); s.src = 'demo/demo.js'; s.onload = y; s.onerror = n; document.head.append(s); }).then(() => window.AceDemo.load()));
  await P.evaluate(() => { try { sessionStorage.clear(); } catch (e) {} }); await wait(1500);   // the sample's recordings are written in the background
  const dataBefore = await P.evaluate(() => localStorage.getItem('ace-reliability-v1'));
  const recKeys = () => P.evaluate(() => AceStore.blobs.keys().then(k => k.filter(x => typeof x === 'string').sort()));
  const keysBefore = await recKeys();

  // ---- 3D view: the ⋯ sheet has Site scan; with no scan it offers to bring one in ----
  await P.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded' }); await wait(1600); await enterOrbit(P);
  await P.tap('#bMenu'); await wait(250);
  const menu = await P.evaluate(() => ({ scan: !!document.getElementById('bScan') && document.getElementById('bScan').offsetWidth > 0, show: document.getElementById('vScan').hidden }));
  ok(menu.scan && menu.show, 'the ⋯ sheet has Site scan; Show scan is hidden with no scan');
  await P.tap('#bScan'); await wait(300); await shot('1-3d-panel-no-scan');
  const p1 = await P.evaluate(() => document.getElementById('pBody').textContent);
  ok(/Bring in a scan/.test(p1) && /stays on this phone/.test(p1), 'panel offers Bring in a scan and says the scan stays on the phone');
  await Promise.all([P.waitForURL(/scan\.html/, { waitUntil: 'commit' }), P.tap('#scGo')]); await wait(700);
  await shot('2-scan-intro');
  ok(await P.evaluate(() => !document.getElementById('intro').hidden && !document.getElementById('iPick').disabled), 'scan page opens on Choose the PLY file');

  // ---- a made-up scan of the sample plant ----
  const mp = await P.evaluate(() => AceScanPage.mapPos());
  const pinnedM = mp.filter(m => m.placed);
  const real = m => [m.x / SCALE, m.z / SCALE];
  const objects = pinnedM.map((m, i) => ({ name: m.name, id: m.id, kind: i % 3 === 0 ? 'cyl' : 'box', x: real(m)[0], z: real(m)[1], w: 1.6, d: 1.0, h: 1.0 + (i % 3) * 0.3, r: 0.8, n: 2500 }));
  const xs = objects.map(o => o.x), zs = objects.map(o => o.z);
  const sc = F.scene({ floor: { x0: Math.min(...xs) - 6, x1: Math.max(...xs) + 6, z0: Math.min(...zs) - 6, z1: Math.max(...zs) + 6, n: 120000 }, objects, seed: 21, noise: 0.008 });
  const scan = F.toScan(sc, { theta: THETA, tx: T[0], tz: T[1], lift: LIFT });
  const buf = F.toPLY(scan, { format: 'binary_little_endian', up: 'y', color: true });
  out.push(`  made-up scan: ${scan.pos.length / 3} points, ${(buf.length / 1048576).toFixed(1)} MB, ${objects.length} machines`);
  const A = scan.objects[0]; let Bi = 1, bd = 0; scan.objects.forEach((o, i) => { const d = Math.hypot(o.x - A.x, o.z - A.z); if (d > bd) { bd = d; Bi = i; } });
  const Bo = scan.objects[Bi], Ci = scan.objects.findIndex((o, i) => i && i !== Bi), Co = scan.objects[Ci];
  const idOf = o => objects.find(x => x.name === o.name).id;

  // ---- bring it in through the file input ----
  const t0 = Date.now();
  await P.setInputFiles('#fPly', { name: 'made-up-plant.ply', mimeType: 'application/octet-stream', buffer: buf });
  await P.waitForFunction(() => window.AceScanPage && AceScanPage.state().step === 'upright', null, { timeout: 30000 });
  let s = await P.evaluate(() => AceScanPage.state());
  out.push(`  read in ${Date.now() - t0} ms: ${s.meta.kept} of ${s.meta.total} points kept, axes ${JSON.stringify(s.meta.axes)}`);
  ok(s.meta.total === scan.pos.length / 3 && s.meta.kept > 0 && s.meta.kept <= 300000, 'every point read, kept within the budget');
  ok(s.meta.axes.up === 'y' && s.meta.axes.sign === 1 && Math.abs(s.meta.axes.floor - LIFT) < 0.05, `Y up found, floor at ${s.meta.axes.floor.toFixed(3)} (made at ${LIFT})`);
  ok(s.meta.fitScale === true, 'the sample plant is a drawing, not to scale: the scan will be sized to fit it');
  await wait(300); await shot('3-upright-check');
  const dock1 = await P.evaluate(() => document.getElementById('dStep').textContent);
  ok(/floor at the bottom/.test(dock1), 'asks whether the floor is at the bottom');
  await P.tap('#dYes'); await wait(200);
  ok(/Step 1 of 2: tap machine A/.test(await P.evaluate(() => document.getElementById('dStep').textContent)), 'step 1 of 2: tap machine A');

  // A tap on a machine's top in the scan, then its row in the list.
  const tapOn = async o => { const q = await P.evaluate(([x, y, z]) => AceScanPage.project(x, y, z), [o.scanTop[0], o.h, o.scanTop[2]]);
    if (!q) return false; await P.touchscreen.tap(q.x, q.y); await wait(400); return true; };
  const pickRow = async o => { await P.tap(`#pList button[data-id="${idOf(o)}"]`); await wait(250); };
  // Frame from the top so every machine is in view.
  await P.tap('#dTop'); await wait(300);
  ok(await tapOn(A), 'machine A is on screen'); await shot('4-which-machine');
  const sheet = await P.evaluate(() => ({ open: !document.getElementById('pick').hidden, rows: document.querySelectorAll('#pList button').length, off: document.querySelectorAll('#pList button[disabled]').length, pend: AceScanPage.state().pending }));
  ok(sheet.open && sheet.rows > 5 && sheet.pend >= 0, `a tap on the scan asks which machine (${sheet.rows} rows, ${sheet.off} without pins greyed out)`);
  await pickRow(A);
  ok(/Step 2 of 2: tap machine B/.test(await P.evaluate(() => document.getElementById('dStep').textContent)), 'step 2 of 2: tap machine B');
  await tapOn(Bo); await pickRow(Bo); await wait(200);
  s = await P.evaluate(() => AceScanPage.state());
  out.push(`  fit: ${JSON.stringify(s.fit)}`);
  ok(s.fit && s.fit.n === 2 && Math.abs(ang(s.fit.theta - THETA)) < 0.03, `lined up with 2 machines: turn ${(s.fit && s.fit.theta * 180 / Math.PI).toFixed(1)}° (made at ${(THETA * 180 / Math.PI).toFixed(1)}°)`);
  ok(s.fit && Math.abs(s.fit.s - SCALE) / SCALE < 0.03, `size ${s.fit && s.fit.s.toFixed(3)} (made at ${SCALE})`);
  ok(s.fit && Math.abs(s.fit.tx - SCALE * T[0]) < 1.5 && Math.abs(s.fit.tz - SCALE * T[1]) < 1.5, `shift ${s.fit && s.fit.tx.toFixed(2)}, ${s.fit && s.fit.tz.toFixed(2)} (made at ${SCALE * T[0]}, ${SCALE * T[1]})`);
  const dock2 = await P.evaluate(() => document.getElementById('dStep').textContent + ' | ' + document.getElementById('dHint').textContent);
  out.push('  card: ' + dock2);
  ok(/Lined up with 2 machines/.test(dock2) && /third one with a pin checks/.test(dock2), 'card says lined up, and that a third machine checks it (two always agree when the size is fitted)');
  
  await shot('5-lined-up');

  // ---- tie a third machine, untie it, tie it again ----
  await tapOn(Co); await pickRow(Co);
  s = await P.evaluate(() => AceScanPage.state());
  ok(s.meta.ties.length === 3 && s.meta.ties.includes(idOf(Co)), `third machine tied (${Co.name}); fit now from ${s.fit.n} machines, off by ${s.fit.rms.toFixed(2)} map units`);
  ok(s.fit.rms / s.fit.s < 0.3, `three machines agree within ${(s.fit.rms / s.fit.s).toFixed(2)} m`);
  ok(/Lined up · off by/.test(await P.evaluate(() => document.getElementById('dStep').textContent)), 'with three, the card says how far off');
  await P.tap('#dTies'); await wait(250); await shot('6-tied-list');
  await P.tap(`#tList [data-un="${idOf(Co)}"]`); await wait(200);
  s = await P.evaluate(() => AceScanPage.state()); ok(s.meta.ties.length === 2, 'untie takes it off');
  await P.tap('#tClose'); await wait(150); await tapOn(Co); await pickRow(Co);
  s = await P.evaluate(() => AceScanPage.state()); ok(s.meta.ties.length === 3, 'tied again');
  ok(s.frames > 0 && s.gl, `the scan view drew ${s.frames} frames`);

  // ---- the 3D view: points under the machines, tied machines at their scan spots ----
  await Promise.all([P.waitForURL(/3d\.html/, { waitUntil: 'commit' }), P.tap('#dDone')]); await wait(2200);
  const st3 = await P.evaluate(() => window.AceScan3D && AceScan3D.state());
  out.push('  3D: ' + JSON.stringify(st3));
  ok(st3 && st3.points > 0 && st3.shown && st3.drawn > 0 && st3.tied === 3 && st3.lined, `3D view draws ${st3 && st3.points} scan points, 3 machines tied`);
  const where = await P.evaluate(n => { const s = Ace3D.state(); Ace3D.focusOn(n); return s.count; }, Co.name);
  await wait(1500); await shot('7-3d-with-scan');
  // machine C stands where the scan says: map = SCALE * (R scan + T)
  const c = Math.cos(THETA), sn = Math.sin(THETA), wantC = [SCALE * (c * Co.scanTop[0] - sn * Co.scanTop[2] + T[0]), SCALE * (sn * Co.scanTop[0] + c * Co.scanTop[2] + T[1])];
  const gotC = await P.evaluate(() => { const s = Ace3D.state(); return [s.cam.tx, s.cam.tz]; });
  ok(Math.hypot(gotC[0] - wantC[0], gotC[1] - wantC[1]) < 2.5, `${Co.name} framed at its scan spot (${gotC.map(v => v.toFixed(1))} vs ${wantC.map(v => v.toFixed(1))}) of ${where} machines`);
  await P.tap('#bMenu'); await wait(250);
  ok(await P.evaluate(() => !document.getElementById('vScan').hidden && document.getElementById('vScan').getAttribute('aria-pressed') === 'true'), 'Show scan shows in the sheet, on');
  await shot('8-menu-with-scan');
  await P.tap('#vScan'); await wait(300);
  let st4 = await P.evaluate(() => AceScan3D.state()); ok(!st4.shown, 'Show scan turns the points off');
  await P.tap('#vScan'); await wait(200); st4 = await P.evaluate(() => AceScan3D.state()); ok(st4.shown, 'and on again');

  // ---- the panel: one line, remove (asks first) ----
  await P.tap('#bScan'); await wait(300); await shot('9-3d-panel-scan');
  const p2 = await P.evaluate(() => ({ line: document.getElementById('scLine').textContent, body: document.getElementById('pBody').textContent }));
  out.push('  panel: ' + p2.line);
  ok(/made-up-plant · [\d,]+ points · \w{3} \d+, \d{4}/.test(p2.line), 'panel line: scan name, point count, date');
  ok(/send the PLY file itself to move it/.test(p2.body) && /leave it out/.test(p2.body), 'panel says the site file leaves the scan out');
  await wait(1500); const dataAtRemove = await P.evaluate(() => localStorage.getItem('ace-reliability-v1'));   // the 3D page's bearing catch-up may have saved its results by now
  // Both presses are made in the page, one after the other: a slow computer could otherwise take longer between them than the button waits.
  const asked = await P.evaluate(() => { document.getElementById('scRemove').click(); return document.getElementById('scRemove').textContent; });
  ok(/Tap again/.test(asked) && (await recKeys()).some(k => /^scan:/.test(k)), 'first tap on Remove scan only asks');
  await P.evaluate(() => { const b = () => document.getElementById('scRemove'); if (!/Tap again/.test(b().textContent)) b().click(); b().click(); }); for (let i = 0; i < 40 && (await recKeys()).some(k => /^scan:/.test(k)); i++) await wait(250); await wait(500); await shot('9b-after-remove-tap');
  out.push('  after remove: ' + await P.evaluate(() => document.getElementById('toast').textContent + ' | ' + (document.getElementById('scRemove') ? document.getElementById('scRemove').outerHTML : 'no button')));
  const keysAfter = await recKeys(), dataAfter = await P.evaluate(() => localStorage.getItem('ace-reliability-v1'));
  ok(!keysAfter.some(k => /^scan:/.test(k)), 'second tap removes the scan from the phone');
  ok(JSON.stringify(keysAfter) === JSON.stringify(keysBefore), `recordings and pictures untouched (${keysAfter.length} stored files before and after)`);
  ok(dataAfter === dataAtRemove, 'machines, readings and pins untouched by Remove scan (the site record is byte for byte the same)');
  ok(typeof dataBefore === 'string', 'site record present from the start');
  st4 = await P.evaluate(() => AceScan3D.state()); ok(!st4.scan && !st4.points, 'the points are gone from the 3D view');
  ok(await P.evaluate(() => document.getElementById('vScan').hidden), 'Show scan hides again');
  await wait(400); await shot('10-3d-after-remove');

  // ---- not a PLY: a plain message ----
  await P.goto(B + 'sitemap/scan.html', { waitUntil: 'domcontentloaded' }); await wait(500);
  await P.setInputFiles('#fPly', { name: 'site.e57', mimeType: 'application/octet-stream', buffer: Buffer.concat([Buffer.from('ASTM-E57'), Buffer.alloc(64)]) }); await P.waitForFunction(() => document.getElementById('iErr').textContent, null, { timeout: 15000 }).catch(() => {});
  const e57 = await P.evaluate(() => document.getElementById('iErr').textContent);
  ok(/E57 isn't read yet; export PLY from SiteScape, or convert to PLY on a computer/.test(e57), 'E57 gets its own message: ' + e57);
  await shot('11-e57-message');
  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await br.close();
  console.log(out.join('\n')); console.log(`\n${fails ? fails + ' FAILED' : 'all passed'} (${out.filter(l => /^(PASS|FAIL)/.test(l)).length} checks)`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log(out.join('\n')); console.error(e); process.exit(1); });
