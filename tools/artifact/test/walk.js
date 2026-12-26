// node walk.js <name> <framed 0|1> <fake|deny> <w> <h> [scheme]
const { launch, open } = require('./lib');
const fs = require('fs');
const [name, framedS, mic, W, H, scheme = 'dark'] = process.argv.slice(2);
const OUT = (process.env.ART_SHOTS || '/tmp/sc-shots/pack/'); fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await launch(mic);
  const { page, app, errors } = await open(b, { framed: framedS === '1', w: +W, h: +H, scheme });
  const log = [];
  const shot = async n => { await page.screenshot({ path: OUT + name + '-' + n + '.png' }); log.push('shot ' + name + '-' + n + '.png'); };
  const step = async (label, fn) => { try { await fn(); } catch (e) { log.push('FAIL ' + label + ': ' + e.message.split('\n')[0]); } };
  const vis = async sel => app().locator(sel).first().isVisible().catch(() => false);
  const PATHS = { Home: 'index.html', Route: 'route/index.html', Vibration: 'vibration/index.html', 'Site map': 'sitemap/index.html', Cost: 'cost/index.html' };
  const tab = async t => {
    const l = app().locator(`.ace-nav a:has-text("${t}")`).first();
    if (await l.isVisible().catch(() => false)) { await l.click(); } else { log.push('(nav hidden: opened ' + t + ' by address)'); await app().evaluate(p => { location.href = new URL(p, AceArtifact.root).href; }, PATHS[t]); }
    await page.waitForTimeout(1800);
  };
  const micCard = async () => vis('#aceArtMic');

  await step('home', async () => {
    const info = await app().evaluate(() => ({ storage: AceArtifact.storage, sites: AceStore.sites().map(s => s.name + ':' + s.machines.length) }));
    log.push('home: ' + JSON.stringify(info)); await shot('01-home');
  });
  await step('vibration', async () => { await tab('Vibration'); await shot('02-vibration'); });
  await step('machine', async () => { await app().click('#list .m >> nth=1'); await page.waitForTimeout(600); await shot('03-check'); });
  await step('start', async () => {
    await app().click('#goBtn'); await page.waitForTimeout(2500);
    if (await micCard()) { log.push('vib: mic card shown'); await shot('04-mic-card'); await app().click('#aceArtMic [data-go]'); await page.waitForTimeout(3000); log.push('vib: sample playing'); }
    await shot('05-live');
    await app().waitForSelector('#res:not([hidden])', { timeout: 30000 }); await page.waitForTimeout(800);
    log.push('vib: result ' + (await app().locator('#res').innerText()).replace(/\s+/g, ' ').slice(0, 160));
    await shot('06-result');
  });
  await step('route', async () => {
    await tab('Route'); await shot('07-route');
    await app().click('[data-act=start]'); await page.waitForTimeout(700);
    await app().click('.ace-sheet button[type=submit]'); await page.waitForTimeout(900); await shot('08-walk');
    await app().click('[data-act=rec10]'); await page.waitForTimeout(2500);
    if (await micCard()) { log.push('route: mic card shown'); await shot('09-mic-card'); await app().click('#aceArtMic [data-go]'); await page.waitForTimeout(3000); log.push('route: sample playing'); }
    await shot('10-route-live');
    for (let i = 0; i < 40; i++) { await page.waitForTimeout(500); if (await vis('.ace-sheet [data-yes]')) { log.push('route: asked running'); await app().click('.ace-sheet [data-yes]'); } if (!(await vis('.ace-sheet [data-live]:not([hidden])')) && !(await vis('[data-live] canvas'))) break; }
    await page.waitForTimeout(1500); await shot('11-route-after');
    const t = await app().evaluate(() => { const s = AceStore.currentSite(), r = (s.routes || []).slice(-1)[0]; return r ? JSON.stringify(r).slice(0, 0) + (r.items || []).length + ' items; vib on m01: ' + JSON.stringify(((r.items || []).find(i => i && i.mId === 'demo-m01') || {}).vib || ((r.items||[])[0]||{})).slice(0, 220) : 'no run'; });
    log.push('route: ' + t);
  });
  await step('sitemap', async () => { await tab('Site map'); await page.waitForTimeout(800); await shot('12-sitemap'); });
  await step('cost', async () => { await tab('Cost'); await shot('13-cost'); });
  await step('report', async () => { await tab('Home'); await app().click('a.tool:has-text("Report")'); await page.waitForLoadState('load'); await page.waitForTimeout(2500); await shot('14-report'); });
  await step('print', async () => { if (await vis('#print')) { await app().click('#print'); await page.waitForTimeout(1200); await shot('15-print'); log.push('after print toasts: ' + JSON.stringify(await app().evaluate(() => [...document.querySelectorAll('.ace-toast')].map(t => t.textContent)))); } });
  await step('settings', async () => { await app().goto ? null : null; await tab('Home'); await app().click('.hello a[aria-label=Settings]'); await page.waitForLoadState('load'); await page.waitForTimeout(1200); await shot('16-settings'); });
  await step('backup', async () => {
    const dl = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
    const btn = app().locator('button:has-text("backup"), button:has-text("Backup")').first();
    log.push('backup button: ' + (await btn.innerText().catch(() => 'none')));
    await btn.click(); const d = await dl; log.push('backup download: ' + (d ? d.suggestedFilename() : 'none'));
    await page.waitForTimeout(800); await shot('17-backup');
    log.push('saved through downloads capability: ' + JSON.stringify(await app().evaluate(() => window.__saved || null)));
  });
  await step('persist', async () => {
    await tab('Home');
    const t = await app().evaluate(() => { const m = AceStore.machine('demo-m02'); return 'demo-m02 log entries: ' + (m.log || []).length + '; last: ' + JSON.stringify((m.log || []).slice(-1)[0] || {}).slice(0, 160); });
    log.push('persist: ' + t);
  });
  console.log(log.join('\n'));
  console.log('ERRORS (' + errors.filter(e => !e.startsWith('NAV')).length + '):\n' + errors.filter(e => !e.startsWith('NAV')).join('\n'));
  await b.close();
})();
