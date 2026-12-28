// START on screen on the sample plant (tag, place, last reading lines), Sensor and Phone mic, small phones (S3, build 4).
// Not part of run-all (needs a real Chromium). Serve the app: python3 -m http.server --directory app 8731, then
//   PW=/tmp/pw node tests/browser/start-on-screen.js 8731 <folder for screenshots>     prints how much of START is above the tab bar.
const R = require('module').createRequire(require('path').join(process.env.PW || '/tmp/pw', 'x.js')); const { chromium } = R('playwright-core'); const sp0 = R('@sparticuz/chromium'); const sp = sp0.default || sp0;
(async () => {
  const port = process.argv[2] || '8731', out = process.argv[3] || '.';
  const browser = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  for (const [w, h] of [[360, 640], [390, 664]]) for (const mode of ['sensor', 'mic']) for (const name of ['Evaporator fan 4', 'Well pump 1', 'Bottle washer motor']) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'dark' });
    const page = await ctx.newPage(); page.on('pageerror', e => console.log('PAGEERROR', e.message));
    await page.goto(`http://127.0.0.1:${port}/demo/`, { waitUntil: 'networkidle' });
    await page.evaluate(async () => { await window.AceDemo.load(); });
    const id = await page.evaluate(([n, mode]) => { const d = JSON.parse(localStorage.getItem('ace-reliability-v1')); d.vib = Object.assign({}, d.vib, { mode }); localStorage.setItem('ace-reliability-v1', JSON.stringify(d)); return d.sites.flatMap(s => s.machines).find(m => m.name === n).id; }, [name, mode]);
    await page.goto(`http://127.0.0.1:${port}/vibration/?m=${id}`, { waitUntil: 'networkidle' }); await page.waitForTimeout(2500);
    const r = await page.evaluate(() => { const b = document.getElementById('goBtn').getBoundingClientRect(), nav = document.querySelector('.ace-nav'), n = nav ? nav.getBoundingClientRect() : null;
      const bottom = n && n.top > innerHeight / 2 ? n.top : innerHeight; const vis = Math.max(0, Math.min(b.bottom, bottom) - Math.max(b.top, 0)) / b.height;
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), navTop: n && Math.round(n.top), vis: Math.round(vis * 100), mode: document.querySelector('#mode .on') && document.querySelector('#mode .on').dataset.m, sy: scrollY }; });
    console.log(`${w}x${h} ${mode} ${name}: START ${r.vis}%`, JSON.stringify(r)); if (r.vis < 100) process.exitCode = 1;
    await page.screenshot({ path: `${out}/s2-${w}x${h}-${mode}-${name.split(' ')[0]}.png` }); await ctx.close();
  }
  await browser.close();
})();
