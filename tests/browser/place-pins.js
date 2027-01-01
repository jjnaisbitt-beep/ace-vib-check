// Browser check of Place pins and moving a pin on a phone (b34). Serve the repo folder, then:
//   NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/place-pins.js http://127.0.0.1:8934/ /tmp/shots
// iPhone-size (390x844), touch. Aerial tiles need the internet; without it the map shows its plain background, which is fine here.
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
const B = (process.argv[2] || 'http://127.0.0.1:8934/') + 'app/', SHOTS = process.argv[3] || '/tmp/shots';
const out = []; const ok = (c, m) => out.push((c ? 'PASS ' : 'FAIL ') + m);
const NOW = Date.now();
const seed = (kind) => ({ v: 1, current: { site: 'sPins' }, settings: { mail: 'service@example.test' }, sites: [{ id: 'sPins', name: 'SAMPLE Pin Plant',
  map: kind === 'picture' ? { kind: 'picture', w: 1200, h: 800, updated: 1 } : { kind: 'aerial', lat: 37.5, lon: -121.0, zoom: 18 },
  machines: ['SAMPLE North collector', 'SAMPLE South fan', 'SAMPLE Mixing motor'].map((n, i) => ({ id: 'm' + i, name: n, type: 'motor', hp: 25, rpm: 1780, created: NOW, log: [], spots: [{ id: 'de', name: 'Motor DE' }] })) }] });
(async () => {
  require('fs').mkdirSync(SHOTS, { recursive: true });
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const dev = async (data) => {
    const c = await br.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
    await c.addInitScript(d => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('ace-reliability-v1', d); localStorage.setItem('ace-first-open-done', '1'); sessionStorage.setItem('seeded', '1'); } }, JSON.stringify(data));
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.cdp = await c.newCDPSession(p); return p;
  };
  // one finger: down, optional moves, up (a real touch sequence, so Leaflet and the picture map see what a phone sends)
  const touch = async (p, pts) => { const at = ([x, y]) => [{ x, y, id: 1 }];
    await p.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(pts[0]) });
    for (const q of pts.slice(1)) { await p.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(q) }); await p.waitForTimeout(16); }
    await p.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
  const drag = (a, b, n) => Array.from({ length: (n || 8) + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / (n || 8), a[1] + (b[1] - a[1]) * i / (n || 8)]);
  const pins = p => p.evaluate(() => AceStore.currentSite().machines.map(m => m.map ? [m.name, m.map.lat != null ? +m.map.lat.toFixed(6) : null, m.map.x != null ? +m.map.x.toFixed(3) : null] : [m.name, null, null]));

  // ---------- aerial map ----------
  const A = await dev(seed('aerial'));
  await A.goto(B + 'sitemap/', { waitUntil: 'networkidle' }); await A.waitForTimeout(1500);
  await A.screenshot({ path: SHOTS + '/1-aerial-start.png' });
  const go = await A.$('.sm-chip[data-walk]'); ok(!!go, 'Place pins button shows on the map');
  const gb = go && await go.boundingBox(); ok(gb && gb.height >= 44, 'Place pins is at least 44 px tall (' + (gb && gb.height) + ')');
  await A.tap('.sm-chip[data-walk]'); await A.waitForTimeout(300);
  await A.screenshot({ path: SHOTS + '/2-aerial-walk-first.png' });
  let bar = await A.textContent('.sm-walkbar'); ok(/Tap where SAMPLE Mixing motor is/.test(bar) && /1 of 3/.test(bar), 'first machine named: ' + bar.replace(/\s+/g, ' ').trim());
  // a drag pans and drops nothing
  await touch(A, drag([200, 420], [120, 360])); await A.waitForTimeout(500);
  let pp = await pins(A); ok(pp.every(x => x[1] == null), 'a drag on the map drops no pin');
  bar = await A.textContent('.sm-walkbar'); ok(/1 of 3/.test(bar), 'still on the first machine after a drag');
  // taps drop pins one by one
  for (const [i, xy] of [[0, [150, 380]], [1, [250, 430]], [2, [200, 300]]]) {
    await touch(A, [xy]); await A.waitForTimeout(650);
    if (i === 0) await A.screenshot({ path: SHOTS + '/3-aerial-walk-second.png' });
  }
  pp = await pins(A); ok(pp.every(x => x[1] != null), 'three taps placed three pins: ' + JSON.stringify(pp));
  ok(!(await A.$('.sm-walkbar')), 'walk ends after the last machine');
  await A.waitForTimeout(300); await A.screenshot({ path: SHOTS + '/4-aerial-placed.png' });
  // edit: pins get their ring; drag one
  await A.tap('#fEdit'); await A.waitForTimeout(300);
  await A.screenshot({ path: SHOTS + '/5-aerial-edit.png' });
  const mk = await A.$('.leaflet-marker-icon .sm-pin .k'); const mb = mk && await mk.boundingBox();
  if (mb) { const before = await pins(A); await touch(A, drag([mb.x + mb.width / 2, mb.y + mb.height / 2], [mb.x + 70, mb.y + 60], 10)); await A.waitForTimeout(500);
    const after = await pins(A); ok(JSON.stringify(before) !== JSON.stringify(after), 'dragging a pin in edit mode moves it');
    ok(!!(await A.$('.sm-bar [data-undo]')), 'Undo shows after a move');
    await A.screenshot({ path: SHOTS + '/6-aerial-moved-undo.png' });
    await A.tap('.sm-bar [data-undo]'); await A.waitForTimeout(300); const back = await pins(A);
    ok(JSON.stringify(back) === JSON.stringify(before), 'Undo puts the pin back'); }
  else ok(false, 'no pin to drag');
  // out of edit mode, press and hold a pin: editing comes on, no machine sheet
  await A.tap('.sm-bar [data-done]'); await A.waitForTimeout(300);
  const mk2 = await A.$('.leaflet-marker-icon .sm-pin .k'), hb = await mk2.boundingBox(), hc = { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2, id: 1 };
  await A.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [hc] }); await A.waitForTimeout(750);
  await A.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await A.waitForTimeout(300);
  ok(await A.evaluate(() => document.body.classList.contains('sm-editing')), 'aerial: press and hold a pin turns on moving pins');
  ok(!(await A.$('.ace-sheet')), 'aerial: the hold did not open the machine sheet');
  await A.screenshot({ path: SHOTS + '/6b-aerial-held.png' });
  await A.tap('.sm-bar [data-done]'); await A.waitForTimeout(200);
  // small targets and overlaps
  const small = await A.evaluate(() => [...document.querySelectorAll('.sm-stage button, .sm-stage a, .sm-top button')].filter(e => e.offsetParent && !e.closest('.leaflet-marker-icon')).map(e => { const r = e.getBoundingClientRect(); return [e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label'), Math.round(r.width), Math.round(r.height)]; }).filter(x => x[1] < 44 || x[2] < 44));
  ok(!small.length, 'no map button under 44 px: ' + JSON.stringify(small));
  const over = await A.evaluate(() => { const c = document.getElementById('credit'), f = document.getElementById('fabs'); if (!c || c.hidden) return 'credit hidden'; const a = c.getBoundingClientRect(); return [...f.children].filter(b => b.offsetParent).some(b => { const r = b.getBoundingClientRect(); return a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top; }) ? 'overlaps' : 'clear'; });
  ok(over !== 'overlaps', 'photo credit clear of the map buttons (' + over + ')');
  ok(!A.errs.length, 'no page errors: ' + A.errs.join('; '));

  // ---------- picture map: hold a pin to move it ----------
  const P = await dev(seed('picture'));
  await P.goto(B + 'sitemap/', { waitUntil: 'networkidle' });
  await P.evaluate(async () => { const c = document.createElement('canvas'); c.width = 1200; c.height = 800; const g = c.getContext('2d'); g.fillStyle = '#eef1f4'; g.fillRect(0, 0, 1200, 800); g.strokeStyle = '#8a96a3'; g.lineWidth = 8;
    [[80, 80, 500, 300], [640, 80, 480, 300], [80, 440, 1040, 280]].forEach(r => g.strokeRect(...r)); g.fillStyle = '#56606b'; g.font = 'bold 48px sans-serif'; g.fillText('SAMPLE plant drawing', 340, 620);
    const b = await new Promise(r => c.toBlob(r, 'image/png')); await AceStore.blobs.put('map:sPins', b); AceSiteMap.state.key = ''; AceSiteMap.render(); });
  await P.waitForTimeout(800);
  await P.tap('.sm-chip[data-walk]'); await P.waitForTimeout(200);
  for (const xy of [[110, 300], [260, 330], [200, 420]]) { await touch(P, [xy]); await P.waitForTimeout(600); }
  let q = await pins(P); ok(q.every(x => x[2] != null), 'picture map: three taps, three pins ' + JSON.stringify(q));
  await P.screenshot({ path: SHOTS + '/7-picture-placed.png' });
  const k = await P.$('.sm-pins .sm-pin .k'); const kb = await k.boundingBox();
  const c0 = [kb.x + kb.width / 2, kb.y + kb.height / 2];
  await P.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c0[0], y: c0[1], id: 1 }] }); await P.waitForTimeout(700);
  await P.screenshot({ path: SHOTS + '/8-picture-held.png' });
  for (const pt of drag(c0, [c0[0] + 60, c0[1] + 80], 10)) { await P.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pt[0], y: pt[1], id: 1 }] }); await P.waitForTimeout(16); }
  await P.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await P.waitForTimeout(400);
  const q2 = await pins(P); ok(JSON.stringify(q) !== JSON.stringify(q2), 'press and hold then drag moves a pin on the picture');
  ok(!(await P.$('.ace-sheet')), 'the hold did not open the machine sheet');
  await P.screenshot({ path: SHOTS + '/9-picture-moved.png' });
  ok(!P.errs.length, 'no page errors (picture): ' + P.errs.join('; '));
  await br.close();
  console.log(out.join('\n')); console.log(out.filter(l => l.startsWith('FAIL')).length ? 'SOME FAILED' : 'ALL PASSED');
})().catch(e => { console.error(e); process.exit(1); });
