// Browser check that the plans page is one tap from the front page and from the app's Home (Jan 1), on a 390 x 844 touch phone.
// Serve the site root (the folder above app/), then: NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/plans-one-tap.js [http://127.0.0.1:8734/]
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
const B = process.argv[2] || 'http://127.0.0.1:8734/'; const out = []; const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); };
// Leaving the app for a page outside it (accuracy/ too) drops the app's page transition: Chrome logs 'ViewTransition opt-in disabled'; nothing breaks, so that one message is ignored.
const TABS = 'Home|Route|Vibration|Site map|Cost';
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const phone = async (w) => { const c = await br.newContext({ viewport: { width: w || 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' }); const p = await c.newPage(); p.errs = []; p.on('pageerror', e => { if (!/ViewTransition opt-in disabled/.test(e.message)) p.errs.push(p.url() + ' ' + e.message); }); return p; };
  // a plans/ link the thumb can reach on the first screen, with no menu opened and no scrolling
  const firstScreen = p => p.evaluate(() => [...document.querySelectorAll('a')].filter(a => /(^|\/)plans\/(\?|$)/.test(a.getAttribute('href') || '')).map(a => ({ a, r: a.getBoundingClientRect() }))
    .filter(({ a, r }) => r.width >= 24 && r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight && getComputedStyle(a).visibility !== 'hidden' && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('a') === a)
    .map(({ a }) => a.textContent.trim()));

  for (const w of [390, 375]) {
    const p = await phone(w);
    await p.goto(B + 'index.html', { waitUntil: 'networkidle' });
    const vis = await firstScreen(p);
    ok(vis.includes('Plans'), `front page ${w} px: Plans shows in the header on the first screen (${vis.join(', ') || 'none'})`);
    const brand = await p.evaluate(() => { const s = document.querySelector('.brand span'); return s.scrollWidth <= s.clientWidth + 1 || s.firstChild.textContent.trim() === 'Ace Reliability' && s.getBoundingClientRect().width > 90; });
    ok(brand, `front page ${w} px: the brand still has room beside Plans and the button`);
    await Promise.all([p.waitForURL(/\/plans\/$/), p.locator('header.top a[href="plans/"]:visible').tap()]);
    await p.waitForLoadState('networkidle');
    ok(/\/plans\/$/.test(p.url()) && /Plans that grow/.test(await p.textContent('h1')), `front page ${w} px: one tap opens the plans page`);
    ok(!p.errs.length, `front page ${w} px: no page errors ` + p.errs.join(' | '));
    await p.context().close();
  }

  for (const who of ['new user', 'sample plant']) {
    const p = await phone();
    if (who === 'sample plant') { await p.goto(B + 'app/demo/', { waitUntil: 'networkidle' }); const b = p.locator('button:has-text("Load"), a:has-text("Load"), button:has-text("Open the sample")').first(); if (await b.count()) await b.tap(); await p.waitForTimeout(800); }
    await p.goto(B + 'app/', { waitUntil: 'networkidle' }); await p.waitForTimeout(600);
    const tabs = await p.$$eval('.ace-nav a', as => as.map(a => a.textContent.trim()).join('|'));
    ok(tabs === TABS, `app Home (${who}): bottom bar is still ${TABS.replace(/\|/g, ', ')} (${tabs})`);
    const link = p.locator('main .foot a[href^="../plans/"]');
    ok(await link.count() === 1 && await link.isVisible(), `app Home (${who}): the footer has one Plans link`);
    await link.scrollIntoViewIfNeeded(); await Promise.all([p.waitForURL(/\/plans\//), link.tap()]); await p.waitForLoadState('networkidle');
    ok(/\/plans\/\?from=app$/.test(p.url()), `app Home (${who}): one tap opens the plans page in the same tab`);
    const back = p.locator('header a#toolsBtn');
    ok(await back.isVisible() && (await back.textContent()) === 'Back to the tools', `plans page from the app (${who}): Back to the tools shows in the header`);
    await Promise.all([p.waitForURL(/\/app\/$/), back.tap()]); await p.waitForLoadState('networkidle');
    ok(/\/app\/$/.test(p.url()), `plans page (${who}): one tap back to the app`);
    ok(!p.errs.length, `app (${who}): no page errors ` + p.errs.join(' | '));
    await p.context().close();
  }
  await br.close();
  console.log(out.join('\n'));
  const f = out.filter(l => l.startsWith('FAIL')).length;
  console.log(`\n${out.length - f} passed, ${f} failed`);
  process.exit(f ? 1 : 0);
})();
