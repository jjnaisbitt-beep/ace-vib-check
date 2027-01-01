// PM route on a phone (390 x 844, touch): one sample machine walked with the tech's own words ("Your take", typed) and, when the
// route has it, the amps and grease step. No real microphone: getUserMedia is stubbed; the sample plant plays its own made-up readings.
// Not part of run-all (needs a real Chromium). Serve the repo folder: python3 -m http.server 8741 --bind 127.0.0.1, then
//   PW=/tmp/pw/node_modules/.. node tests/browser/route-words.js 8741 <folder for screenshots>
// Prints what it checks (the note row's size and place, one or two things per screen) and exits 1 if a check fails.
const R = require('module').createRequire(require('path').join(process.env.PW || '/tmp/pw', 'x.js')); const { chromium } = R('playwright-core'); const sp0 = R('@sparticuz/chromium'); const sp = sp0.default || sp0;
(async () => {
  const port = process.argv[2] || '8741', out = process.argv[3] || '.', base = `http://127.0.0.1:${port}/app`;
  const browser = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  await ctx.addInitScript(() => {
    const md = navigator.mediaDevices || {};
    try { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: Object.assign(md, {
      enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'phone1', label: 'iPhone Microphone', groupId: '' }],   // no sensor: the sample plant plays its own readings
      getUserMedia: async () => { const e = new Error('no mic in this test'); e.name = 'NotAllowedError'; throw e; } }) }); } catch (e) { /* keep */ }
  });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
  let fails = 0; const check = (ok, what) => { console.log((ok ? 'ok    ' : 'FAIL  ') + what); if (!ok) fails++; };
  const shot = async n => { await page.waitForTimeout(350); await page.screenshot({ path: `${out}/${n}.png` }); };
  const tap = async sel => { await page.locator(sel).first().tap(); await page.waitForTimeout(250); };
  await page.goto(`${base}/demo/`, { waitUntil: 'networkidle' });
  await page.evaluate(async () => { await window.AceDemo.load(); const d = JSON.parse(localStorage.getItem('ace-reliability-v1')); d.settings = Object.assign({}, d.settings, { who: 'Sample Tech' }); localStorage.setItem('ace-reliability-v1', JSON.stringify(d)); });
  await page.goto(`${base}/route/`, { waitUntil: 'networkidle' }); await page.waitForTimeout(600);
  await tap('.rt-bar [data-act="start"]'); await page.waitForTimeout(500);
  // 1. the machine's first step: the note row, small but plain, before any grade
  const geo = await page.evaluate(() => { const r = document.querySelector('.rt-step [data-take]'), go = document.querySelector('.rw-goring'), nav = document.querySelector('.ace-nav');
    const a = r && r.getBoundingClientRect(), g = go && go.getBoundingClientRect();
    return { row: a && { top: Math.round(a.top), bottom: Math.round(a.bottom), h: Math.round(a.height), w: Math.round(a.width) }, go: g && { top: Math.round(g.top), h: Math.round(g.height) }, nav: nav && Math.round(nav.getBoundingClientRect().top),
      grade: !!document.querySelector('.rt-res:not(.none)'), step: document.querySelector('.rt-machine').dataset.step, name: document.querySelector('.rt-where .nm').textContent }; });
  console.log('first step', JSON.stringify(geo));
  check(geo.row && geo.row.h >= 48 && geo.row.h <= 72, 'Your take row is 48 to 72 px tall (a thumb target, not a main part)');
  check(geo.row && geo.go && geo.row.bottom < geo.go.top, 'the row sits above the Record button, never under it');
  check(!geo.grade, 'no grade on screen while the note is asked');
  await shot('01-first-step');
  // 2. the sheet: tags, voice, a typed line
  await tap('.rt-step [data-take] [data-act="take"]'); await shot('02-take-sheet');
  await tap('.ace-sheet [data-tk-tag="normal"]');
  await page.locator('#rtTakeText').fill('Bearing housing a bit warm, no new noise'); await page.locator('#rtTakeText').blur();
  await shot('03-take-filled');
  await tap('.ace-sheet [data-tk-save]'); await page.waitForTimeout(500);
  await shot('04-take-saved');
  const tk = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('ace-reliability-v1')), s = d.sites.find(x => x.id === d.current.site), r = s.routes.find(x => !x.finished); return r.items.find(i => i.machineId === r.at).take; });
  check(tk && tk.tag === 'normal' && /warm/.test(tk.text) && tk.before === true, 'the typed note and tag are saved with the machine, before any grade');
  // 3. record (the sample plant plays its own made-up reading)
  await tap('.rt-bar [data-act="rec10"]');
  await page.waitForTimeout(1500); await shot('04b-recording');
  await page.waitForFunction(() => document.querySelector('.rt-machine') && document.querySelector('.rt-machine').dataset.step === 'meter' && document.querySelector('.rt-res:not(.busy):not(.none)'), null, { timeout: 30000 });
  await shot('05-reading');
  // 4. amps and grease, when this route has the step
  const hasAmps = await page.locator('.rt-rail [data-step="amps"]').count();
  if (hasAmps) {
    await tap('.rt-rail [data-step="amps"]'); await shot('06-amps-empty');
    const vis = await page.evaluate(() => { const b = document.querySelector('.rt-bar').getBoundingClientRect().top, el = [...document.querySelectorAll('.rt-step > *')];
      return { under: el.filter(e => e.getBoundingClientRect().top > b).map(e => e.className || e.tagName), boxes: document.querySelectorAll('[data-amp]').length, bar: Math.round(b) }; });
    console.log('amps step', JSON.stringify(vis));
    check(vis.boxes === 3, 'three phase boxes on one row');
    for (const [k, v] of [['l1', '21.4'], ['l2', '22.0'], ['l3', '24.9']]) { await page.locator(`[data-amp="${k}"]`).fill(v); }
    await page.locator('[data-amp="l3"]').blur(); await page.waitForTimeout(300);
    await shot('07-amps-typed');
    const say = await page.evaluate(() => document.querySelector('[data-ampsay]').textContent.replace(/\s+/g, ' ').trim());
    console.log('amps say:', say);
    await tap('[data-act="grease"][data-v="yes"]'); await page.locator('[data-grease="shots"]').fill('2'); await page.locator('[data-grease="shots"]').blur();
    await shot('08-grease');
    const it = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('ace-reliability-v1')), s = d.sites.find(x => x.id === d.current.site), r = s.routes.find(x => !x.finished); return r.items.find(i => i.machineId === r.at); });
    check(it.amps && Number(it.amps.l3) === 24.9 && it.grease && it.grease.done === true && Number(it.grease.shots) === 2, 'amps and grease saved');
    const grid = await page.evaluate(() => { const bs = [...document.querySelectorAll('[data-amp]')].map(b => Math.round(b.getBoundingClientRect().top)); return new Set(bs).size; });
    check(grid === 1, 'the three phases sit on one line');
  }
  // 5. status: the take and the readings
  await tap('.rt-rail [data-step="status"]'); await shot('09-status');
  const st = await page.evaluate(() => ({ take: (document.querySelector('[data-step="status"] [data-take]') || {}).textContent, dis: (document.querySelector('[data-disagree]') || {}).textContent }));
  console.log('status', JSON.stringify(st));
  check(/Your take/.test(st.take || '') && /Sounds normal/.test(st.take || ''), 'Status shows the take');
  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await browser.close();
  process.exitCode = fails ? 1 : 0;
})();
