// The demo, as a visitor sees it, in a real Chrome at 390x844 and 1180x800: Home, sample plant, a route check with a reading, review and
// finish, the site map, a machine, the report and Settings. Nothing cut off or off the screen, no page error, no dead link.
// Run by tests/browser/run-all.js; the pictures go in the folder it gives.
'use strict';
const { chromium } = require('playwright-core'), sp = require('@sparticuz/chromium'), B = process.env.ACE_BASE || 'http://127.0.0.1:8790/app/', SHOT = process.argv[2] || '.';
const out = []; let fails = 0; const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const faults = p => p.evaluate(() => {
  const o = [], W = document.documentElement.clientWidth; if (document.documentElement.scrollWidth > W + 1) o.push(`page scrolls sideways (${document.documentElement.scrollWidth} in ${W})`);
  const scrolls = e => { for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowX) && x.scrollWidth > x.clientWidth) return true; return false; };
  document.querySelectorAll('header *, main *, nav *, .ace-sheet *').forEach(e => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || +s.opacity === 0) return; const t = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1); if (!t) return;
    const n = e.textContent.trim().slice(0, 50), id = e.tagName.toLowerCase() + '.' + String(e.className.baseVal == null ? e.className : '').split(' ')[0]; if ((r.right > W + 1 || r.left < -1) && !scrolls(e)) o.push(`off the screen: ${id} "${n}"`); if (/hidden|clip/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 4) o.push(`${s.textOverflow === 'ellipsis' ? 'shortened' : 'cut off'}: ${id} "${n}"`);
    if (/\bundefined\b|\bNaN\b|\[object/.test(n)) o.push(`odd text: "${n}"`); });
  return [...new Set(o)];
});
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args.concat(['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']), headless: true }), links = new Set();
  for (const [w, h] of [[390, 844], [1180, 800]]) {
    const c = await br.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: w < 600, deviceScaleFactor: 1, serviceWorkers: 'block' }), p = await c.newPage(), errs = [], name = w < 600 ? 'p' : 't', bad = []; let n = 0;
    p.on('pageerror', e => errs.push(e.message)); p.setDefaultTimeout(20000); await p.addInitScript(() => { try { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => [], getUserMedia: async () => { const e = new Error('no mic in this test'); e.name = 'NotAllowedError'; throw e; } } }); } catch (e) { /* keep */ } });
    const look = async (where, full) => { await p.waitForTimeout(600); await p.screenshot({ path: `${SHOT}/${name}${String(++n).padStart(2, '0')}-${where}.jpg`, type: 'jpeg', quality: 55, fullPage: !!full }); (await faults(p)).forEach(x => bad.push(`${where}: ${x}`)); (await p.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => a.href))).forEach(x => links.add(x.split('#')[0]));
      out.push(`  ${name} ${where}: ` + (await p.evaluate(() => [...((([...document.querySelectorAll('.ace-scrim:not(.mo-ghost)')].pop()) || document).querySelectorAll('main button,main a,.rt-bar button,.ace-sheet button'))].filter(e => e.offsetWidth).map(e => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 26)).join(' | '))).slice(0, 420)); };
    const tap = async q => { await p.locator(q).filter({ visible: true }).first().click(); await p.waitForTimeout(500); };
    await p.goto(B, { waitUntil: 'networkidle' }); await look('home-new');
    await p.goto(B + 'demo/', { waitUntil: 'networkidle' }); await look('sample-page'); await p.evaluate(async () => { await AceDemo.load(); AceStore.setSettings({ who: 'Sample Tech' }); });
    await p.goto(B, { waitUntil: 'networkidle' }); await look('home-sample', true);
    await p.goto(B + 'route/', { waitUntil: 'networkidle' }); await look('route-home', true); await tap('.rt-bar [data-act="start"]'); await look('route-spot'); await tap('.rt-bar [data-act="rec10"]'); await p.waitForTimeout(4000); await look('route-recording');
    await p.waitForFunction(() => { const m = document.querySelector('.rt-machine'); return m && m.dataset.step === 'meter' && document.querySelector('.rt-res:not(.busy):not(.none)'); }, null, { timeout: 60000 }); await look('route-reading', true);
    for (let i = 0; i < 9; i++) { const was = await p.evaluate(() => (document.querySelector('.rt-machine') || { dataset: {} }).dataset.step + location.hash + document.querySelector('main').textContent.slice(0, 60)); const b = p.locator('.rt-bar .btn-primary, .rt-bar .rw-go').filter({ visible: true }).first(); if (!await b.count()) break; const t = await b.textContent(); if (/record/i.test(t) && i > 0) { out.push('  the bar says ' + t.trim()); break; } await b.click(); await look('route-next' + i); void was; }
    await p.evaluate(() => { const e = document.querySelector('[data-act="review"]'); if (e) e.click(); }); await look('route-review', true);
    const sums = await p.evaluate(() => { const t = document.querySelector('main').textContent, d = /(\d+) of (\d+) done/.exec(t), l = /Still to do \((\d+)\)/.exec(t); return d && l ? [+d[1], +l[1], +d[2]] : null; }); ok(!!sums && sums[0] + sums[1] === sums[2], `${name}: done and still to do add up on the review: ${sums}`);
    const fin = await p.evaluate(() => { const e = document.querySelector('[data-act="finish"]'); if (e) e.click(); return !!e; }); await look('route-finish' + (fin ? '' : '-none'), true);
    await p.evaluate(() => { const y = document.querySelector('.ace-sheet [data-yes]'); if (y) y.click(); }); await p.waitForTimeout(800); await look('route-done', true);
    await p.goto(B + 'sitemap/', { waitUntil: 'load' }); await p.waitForTimeout(5000); await look('map');
    await p.goto(B + 'machine/?id=' + await p.evaluate(() => AceStore.currentSite().machines[0].id), { waitUntil: 'networkidle' }).catch(() => {}); await look('machine', true);
    await p.goto(B + 'report/', { waitUntil: 'networkidle' }); await p.waitForTimeout(1500); await look('report', true); const twice = await p.evaluate(() => [...document.querySelectorAll('a[href*="run="]')].map(x => x.textContent).filter(t => { const d = t.match(/[A-Z][a-z]{2} \d+, \d{4}/g) || []; return new Set(d).size < d.length; })); ok(!twice.length, `${name}: no report link says its date twice ` + twice.join(' | '));
    await p.goto(B + 'settings/', { waitUntil: 'networkidle' }); await look('settings', true);
    ok(!errs.length, `${name}: no page errors ` + errs.join(' | ')); const real = bad.filter(x => !/shortened/.test(x)); ok(!real.length, `${name}: nothing cut off or off the screen`); bad.forEach(x => out.push('   ' + x)); await c.close();
  }
  for (const l of links) if (l.startsWith(B.split('/app/')[0])) { const r = await fetch(l); if (!r.ok) ok(false, 'dead link ' + l); }
  await br.close(); console.log(out.join('\n')); process.exit(fails ? 1 : 0);
})().catch(e => { console.log(out.join('\n')); console.log('ERROR ' + (e.stack || e)); process.exit(1); });
