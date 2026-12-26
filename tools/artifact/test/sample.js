// Framed like the viewer, mic refused: a sample reading on the route is kept as vib.sample and marked; the check's sample says SAMPLE.
//   ART_PD/ART_PF/ART_PH/ART_HOST as in lib.js; screenshots to ART_SHOTS.
const { launch, open } = require('./lib');
const SHOTS = process.env.ART_SHOTS || '/tmp/sc-shots/pack/';
(async () => {
  const b = await launch('deny');
  const { page, app, errors } = await open(b, { framed: true, w: +(process.env.W || 390), h: +(process.env.H || 844) });
  const go = async p => { await app().evaluate(p => { location.href = new URL(p, AceArtifact.root).href; }, p); await page.waitForTimeout(1800); };
  await go('route/index.html');
  await app().click('[data-act=start]'); await page.waitForTimeout(600);
  if (await app().$('.ace-sheet button[type=submit]')) { await app().click('.ace-sheet button[type=submit]'); await page.waitForTimeout(600); }
  await app().click('.rt-bar [data-act="rec10"]'); await page.waitForTimeout(1500);
  if (await app().locator('#aceArtMic [data-go]').isVisible().catch(() => false)) await app().click('#aceArtMic [data-go]');
  await page.waitForTimeout(4000); await page.screenshot({ path: SHOTS + 'S-route-recording.png' });
  await page.waitForTimeout(12000);
  if (await app().locator('.ace-sheet [data-yes]').isVisible().catch(() => false)) await app().click('.ace-sheet [data-yes]');
  await page.waitForTimeout(2500);
  const r = await app().evaluate(() => { const s = AceStore.currentSite(), run = (s.routes || []).find(x => !x.finished), it = run && run.items.find(i => (i.points || []).some(p => p.vib));
    const p = it && it.points.find(q => q.vib); const chip = document.querySelector('.rt-spot small'); return { sample: p ? p.vib.sample : 'no reading', chip: chip ? chip.textContent.trim() : '', tag: !!document.querySelector('.rt-vib .rt-sample'), keep: (document.querySelector('.aceart-keep') || {}).textContent || null }; });
  console.log('route:', JSON.stringify(r));
  await page.screenshot({ path: SHOTS + 'S-route-sample-result.png' });
  await go('vibration/index.html');
  await app().click('#list .m >> nth=0'); await page.waitForTimeout(600);
  await app().evaluate(() => { if (window.AceUI && AceUI.close) AceUI.close(); }); await page.waitForTimeout(400);   // the How to hold it sheet opens by itself the first time
  await app().click('#goBtn'); await page.waitForTimeout(1200);
  if (await app().locator('#aceArtMic [data-go]').isVisible().catch(() => false)) await app().click('#aceArtMic [data-go]');
  await page.waitForTimeout(3500); await page.screenshot({ path: SHOTS + 'S-check-sample-live.png' });
  await page.waitForTimeout(10000);
  const v = await app().evaluate(() => ({ where: (document.getElementById('rWhere') || {}).textContent, word: (document.getElementById('rWord') || {}).textContent }));
  console.log('check:', JSON.stringify(v));
  await page.screenshot({ path: SHOTS + 'S-check-sample-result.png' });
  console.log('ERRORS', errors.filter(e => !e.startsWith('NAV')).join('\n') || 'none');
  await b.close();
})();
