// Browser check of the 3D orbit view (Build 3.4): one machine at a time, a small card at the bottom, an arrow each side, a fly to the
// next machine, everything else behind one button. Runs on the made-up sample plant. Serve the repo (or app/) with no caching, then:
//   ACE_BASE=http://127.0.0.1:8793/app/ NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/orbit-3d.js [shot-dir]
// Prints PASS/FAIL lines and the frame rates. Headless Chromium on a server with SwiftShader is not an iPhone: the numbers are a floor check.
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
const B = process.env.ACE_BASE || 'http://localhost:8771/'; const SHOT = process.argv[2]; const out = []; let fails = 0;
const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.CI ? 1 : 3, hasTouch: true, isMobile: true, serviceWorkers: 'block' };   // GitHub draws in software: fewer pixels, the same checks
// Since Jan 2027 the 3D page opens on the whole site; the first arrow goes in close on the card's machine (as it used to open).
const enterOrbit = async p => { await p.waitForFunction(() => window.Ace3D && (!window.Ace3D.state().gl || window.Ace3D.state().rendered > 0), null, { timeout: 60000 }).catch(() => {}); const went = await p.evaluate(() => { const A = window.Ace3D; if (A && A.state().gl && A.state().mode === 'free') { A.go(1); return true; } return false; }); if (went) await p.waitForTimeout(2500); };
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args.concat(['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']), headless: true });
  const page = async (opts, init) => { const c = await br.newContext(Object.assign({}, PHONE, opts || {})); const p = await c.newPage(); p.errs = []; p.net = [];
    p.on('pageerror', e => p.errs.push(p.url().replace(/^.*\/app\//, '') + ': ' + (e.stack || e.message).split('\n').slice(0, 3).join(' <- '))); 
    p.on('request', r => { if (!r.url().startsWith(B.replace(/app\/$/, ''))) p.net.push(r.url()); });
    if (init) await p.addInitScript(init); return p; };
  const sample = async p => { await p.goto(B + 'index.html', { waitUntil: 'domcontentloaded' });
    await p.evaluate(() => new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'demo/demo.js'; s.onload = ok; s.onerror = no; document.head.append(s); }).then(() => window.AceDemo.load()));
    await p.evaluate(() => { try { sessionStorage.clear(); } catch (e) {} }); };
  const st = p => p.evaluate(() => window.Ace3D && window.Ace3D.state());
  const shot = (p, n) => SHOT ? p.screenshot({ path: `${SHOT}/${n}.png` }) : null;

  // ---- first open ----
  const P = await page();
  await sample(P);
  await P.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded' }); await P.waitForTimeout(1800); await enterOrbit(P);
  let s = await st(P);
  out.push('  order: ' + s.names.join(' | '));
  ok(s.gl && s.mode === 'orbit' && s.count >= 10, `opens in the orbit on the sample plant (${s.count} machines, focus ${s.focus})`);
  const hud = await P.evaluate(() => { const r = document.getElementById('hud').getBoundingClientRect(), c = document.getElementById('hCard').getBoundingClientRect(), a = document.getElementById('hPrev').getBoundingClientRect(), b = document.getElementById('hNext').getBoundingClientRect();
    return { shown: !document.getElementById('hud').hidden, h: Math.round(c.height), bottom: Math.round(innerHeight - r.bottom), aw: Math.round(a.width), ah: Math.round(a.height), bw: Math.round(b.width),
      name: document.getElementById('hName').textContent, word: document.getElementById('hWord').textContent, thing: document.getElementById('hThing').textContent, pos: document.getElementById('hPos').textContent,
      href: document.getElementById('hCard').getAttribute('href'), buttons: [...document.querySelectorAll('button')].filter(x => !x.classList.contains('mpk') && x.offsetParent && x.getBoundingClientRect().width > 0).map(x => x.id || x.textContent) }; });
  out.push('  hud: ' + JSON.stringify(hud));
  ok(hud.shown && hud.h >= 56 && hud.h <= 72, `HUD card is small (${hud.h} px tall)`);
  ok(hud.aw >= 48 && hud.ah >= 48 && hud.bw >= 48, 'arrows are 48 px touch targets');
  ok(/^\.\.\/machine\/\?id=/.test(hud.href), 'card opens the machine page');
  ok(hud.name === s.focus && hud.word.length > 0 && hud.thing.length > 0, `HUD says ${hud.name}, ${hud.word} ${hud.thing}`);
  ok(hud.buttons.length <= 3, 'phone shows only the menu button and two arrows (Reading motion puck tap targets aside): ' + hud.buttons.join(', '));
  const lab = await P.evaluate(() => [...document.querySelectorAll('.lbl')].filter(e => e.style.display !== 'none').map(e => e.textContent));
  ok(lab.length === 1, 'only the machine in view has a label: ' + lab.join(' / '));
  await shot(P, '1-first-open');

  // ---- frame rate: drift running, nothing touched ----
  const fps = async (p, ms) => p.evaluate(ms => new Promise(res => { const r0 = window.Ace3D.state().rendered; let n = 0; const t0 = performance.now();
    const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else { const dt = (performance.now() - t0) / 1000; res({ raf: +(n / dt).toFixed(1), drawn: +((window.Ace3D.state().rendered - r0) / dt).toFixed(1) }); } }; requestAnimationFrame(f); }), ms);
  await P.waitForTimeout(4500);   // the drift eases in after 3.5 s
  const f1 = await fps(P, 4000); s = await st(P); for (let i = 0; i < 40 && s.drift.ramp <= 0.3; i++) { await P.waitForTimeout(500); s = await st(P); }   // slow drawing eases in slower
  out.push(`  fps while drifting (390x844 @3x, canvas at ${s.dpr}x): rAF ${f1.raf}, frames drawn ${f1.drawn}/s; drift ramp ${s.drift.ramp.toFixed(2)}`);
  ok(s.drift.ramp > 0.3, 'drift eases in when nothing is touched');
  const y0 = s.cam.yaw; await P.waitForTimeout(1500); const y1 = (await st(P)).cam.yaw;
  ok(Math.abs(y1 - y0) > 0.002 && Math.abs(y1 - y0) < 0.5, `drift turns slowly (${(y1 - y0).toFixed(3)} rad in 1.5 s)`);

  // ---- arrow: fly to the next machine ----
  const before = s.focus, t0 = Date.now();
  await P.tap('#hNext'); await P.waitForTimeout(300);
  const mid = await st(P); await shot(P, '2-arrow-mid-flight');
  ok(mid.flying && mid.index === 1, `mid-flight after an arrow tap (to ${mid.focus})`);
  const f2 = await fps(P, 500);
  await P.waitForTimeout(900); const land = await st(P); await shot(P, '3-arrow-landed');
  ok(!land.flying && land.focus !== before, `landed on ${land.focus} within about 1.2 s (${Date.now() - t0} ms incl. waits)`);
  out.push(`  fps during flight: rAF ${f2.raf}, drawn ${f2.drawn}/s`);
  const hud2 = await P.evaluate(() => document.getElementById('hName').textContent + ' · ' + document.getElementById('hWord').textContent + ' ' + document.getElementById('hThing').textContent + ' · ' + document.getElementById('hPos').textContent);
  ok(hud2.startsWith(land.focus), 'HUD follows: ' + hud2);
  await P.tap('#hPrev'); await P.waitForTimeout(1200); ok((await st(P)).index === 0, 'previous arrow goes back');
  await P.tap('#hPrev'); await P.waitForTimeout(1200); s = await st(P); ok(s.index === s.count - 1, 'wraps around to the last machine');

  // ---- swipe on the canvas, and a slow drag that only turns ----
  const swipe = async (dx, ms, steps) => { const c = await P.$('#gl'); const cdp = await P.context().newCDPSession(P);
    const pt = (x, y) => [{ x, y, id: 1 }]; const x0 = 195, y0 = 420;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(x0, y0) });
    for (let i = 1; i <= steps; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(x0 + dx * i / steps, y0) }); if (ms) await P.waitForTimeout(ms / steps); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach(); };
  // A quick flick: pointer events sent inside the page in one go, as a phone's finger would in about 100 ms (the CDP touch round trips on
  // this software renderer take longer than a flick, so they read as a slow drag, which is tested next).
  const flick = dx => P.evaluate(dx => { const c = document.getElementById('gl'), o = { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, clientY: 420 };
    c.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: 195 }, o))); [0.3, 0.7, 1].forEach(k => c.dispatchEvent(new PointerEvent('pointermove', Object.assign({ clientX: 195 + dx * k }, o))));
    c.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: 195 + dx }, o))); }, dx);
  const i0 = (await st(P)).index; await flick(-160); await P.waitForTimeout(1500);
  s = await st(P); ok(s.index === (i0 + 1) % s.count, `quick swipe left goes to the next machine (${s.focus})`);
  await flick(160); await P.waitForTimeout(1500); s = await st(P); ok(s.index === i0, 'quick swipe right goes back');
  await swipe(-300, 1200, 20); await P.waitForTimeout(150); s = await st(P);
  ok(s.index === i0 && Math.abs(s.drift.off) > 0.3 && Math.abs(s.drift.off) <= 70 * Math.PI / 180 + 1e-6, `slow drag turns the view within 70 degrees (off ${(s.drift.off * 180 / Math.PI).toFixed(0)}°), same machine`);
  await swipe(-900, 2500, 40); s = await st(P); ok(Math.abs(s.drift.off) <= 70 * Math.PI / 180 + 1e-6, 'turn stops at the limit');

  // ---- the ⋯ sheet ----
  await P.tap('#bMenu'); await P.waitForTimeout(300); await shot(P, '4-menu-sheet');
  const menu = await P.evaluate(() => ({ open: !document.getElementById('menu').hidden, items: [...document.querySelectorAll('#menu .grid > *')].map(x => x.textContent), chips: document.getElementById('chips').textContent,
    flat: document.getElementById('mFlat').getAttribute('href') }));
  out.push('  sheet: ' + menu.items.join(' | ') + ' || chips: ' + menu.chips);
  ok(menu.open && menu.flat === '../sitemap/?flat=1' && menu.items.includes('All machines') && menu.items.includes('Tour'), 'sheet has Flat map, All machines, Tour and the rest');
  await P.tap('#bList'); await P.waitForTimeout(300);
  const nList = await P.evaluate(() => document.querySelectorAll('#pBody .list button').length); ok(nList === s.count, `All machines lists ${nList}`);
  await P.tap('#pBody .list li:nth-child(3) button'); await P.waitForTimeout(1300); s = await st(P);
  ok(s.mode === 'orbit' && (await P.evaluate(() => document.getElementById('panel').hidden)), `a list row flies to that machine (${s.focus})`);
  await P.tap('#bMenu'); await P.tap('#vHome'); await P.waitForTimeout(1800); s = await st(P); ok(s.mode === 'free' && !(await P.evaluate(() => document.getElementById('hud').hidden)), 'Whole site leaves the orbit, the card stays');
  await P.tap('#hNext'); await P.waitForTimeout(1800); s = await st(P); ok(s.mode === 'orbit', 'an arrow goes back into the orbit');
  // the card opens the machine
  const name = s.focus; await Promise.all([P.waitForURL(/machine\/\?id=/, { waitUntil: 'commit' }), P.tap('#hCard')]); ok(true, 'card tap opened the machine page');
  await P.goBack(); await P.waitForTimeout(1500); s = await st(P); ok(s.focus === name, 'coming back frames the same machine');
  await Promise.all([P.waitForURL(/sitemap\/(index\.html)?\?flat=1$/, { waitUntil: 'commit' }), P.tap('#bFlat')]); ok(true, 'Flat map in the header goes to the flat map');
  await P.waitForTimeout(800);
  ok(await P.evaluate(() => { const b = document.getElementById('f3d'); return b && !b.hidden && b.offsetWidth > 0; }), 'flat map still shows the 3D button');
  await Promise.all([P.waitForURL(/3d\.html/, { waitUntil: 'commit' }), P.tap('#f3d')]); await P.waitForTimeout(1500); ok((await st(P)).gl, 'the 3D button opens the 3D view again (on the whole site)'); await enterOrbit(P);
  ok(P.errs.length === 0, 'no page errors' + (P.errs.length ? ': ' + P.errs.join(' | ') : ''));
  ok(!P.net.some(u => /^https?:/.test(u) && !/gis\.wildlife|nationalmap/.test(u)), 'no network but the aerial photo services: ' + P.net.slice(0, 3).join(' '));

  // ---- reduced motion: no fly, no drift, draws only when touched ----
  const R = await page({ reducedMotion: 'reduce' }); await sample(R);
  await R.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded' }); await R.waitForTimeout(1500); await enterOrbit(R);
  s = await st(R); await R.waitForTimeout(1200); const r1 = await st(R);
  ok(!s.drift.on && Math.abs(r1.cam.yaw - s.cam.yaw) < 1e-9, 'reduced motion: no drift');
  ok(r1.rendered - s.rendered === 0, `reduced motion: nothing drawn while nothing moves (${r1.rendered - s.rendered} frames in 1.2 s)`);
  await R.tap('#hNext'); await R.waitForTimeout(700); let r2 = await st(R); for (let i = 0; i < 20 && r2.index !== 1; i++) { await R.waitForTimeout(300); r2 = await st(R); } const want = await R.evaluate(() => { const n = Ace3D.state().names[1]; return n; });
  ok(!r2.flying && r2.index === 1 && r2.focus === want, 'reduced motion: the arrow cuts straight to the next machine');
  await shot(R, '5-reduced-motion');
  ok(R.errs.length === 0, 'reduced motion: no page errors' + (R.errs.length ? ': ' + R.errs.join(' | ') : ''));

  // ---- hidden page draws nothing ----
  const h0 = (await st(P)).rendered; await P.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  let hw = -1; for (let i = 0; i < 20 && hw !== (await st(P)).rendered; i++) { hw = (await st(P)).rendered; await P.waitForTimeout(600); } const h1 = (await st(P)).rendered;   // frames already on their way finish first
  await P.waitForTimeout(800); const h2 = (await st(P)).rendered;
  ok(h2 - h1 === 0, `hidden page: no frames drawn (${h2 - h1})`); void h0;

  // ---- no WebGL: the list, with the flat map one tap away ----
  const N = await page({}, () => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { return /webgl/.test(t) ? null : g.call(this, t, o); }; });
  await sample(N); await N.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded' }); await N.waitForTimeout(1200); await enterOrbit(N);
  const nr = await N.evaluate(() => ({ list: !document.getElementById('panel').hidden, txt: document.getElementById('pBody').textContent, flat: !!document.querySelector('#pBody a[href="../sitemap/?flat=1"]'),
    hud: document.getElementById('hud').hidden, menu: document.getElementById('bMenu').hidden, canvas: document.getElementById('gl').hidden }));
  ok(nr.list && /isn't available/.test(nr.txt) && nr.flat && nr.hud && nr.menu && nr.canvas, 'no WebGL: a plain line, the list, and Flat map');
  await shot(N, '6-no-webgl');
  ok(N.errs.length === 0, 'no WebGL: no page errors' + (N.errs.length ? ': ' + N.errs.join(' | ') : ''));

  // ---- a wider screen ----
  const D = await page({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, hasTouch: false, isMobile: false }); await sample(D);
  await D.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded' }); await D.waitForTimeout(5000); await enterOrbit(D);
  const fd = await fps(D, 3000); out.push(`  fps desktop 1280x800 @1x: rAF ${fd.raf}, drawn ${fd.drawn}/s`);
  await D.keyboard.press('ArrowRight'); await D.waitForTimeout(1200); ok((await st(D)).index === 1, 'desktop: the right arrow key goes to the next machine');
  await shot(D, '7-desktop');
  ok(D.errs.length === 0, 'desktop: no page errors' + (D.errs.length ? ': ' + D.errs.join(' | ') : ''));
  await br.close(); console.log(out.join('\n')); console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log(out.join('\n')); console.error(e); process.exit(1); });
