const { launch, open } = require('./lib');
(async () => {
  const b = await launch('deny');
  const { page, app, errors } = await open(b, { framed: true, w: 360, h: 740 });
  const go = async p => { await app().evaluate(p => { location.href = new URL(p, AceArtifact.root).href; }, p); await page.waitForTimeout(1800); };
  await go('vibration/index.html');
  await app().click('#list .m >> nth=0'); await page.waitForTimeout(500);
  await app().click('#goBtn'); await page.waitForTimeout(1500);
  await app().click('#aceArtMic [data-no]'); await page.waitForTimeout(800);
  console.log('after Not now:', await app().locator('#noMic').innerText());
  await page.screenshot({ path: (process.env.ART_SHOTS || '/tmp/sc-shots/pack/') + 'E-small-not-now.png' });
  await app().click('#goBtn'); await page.waitForTimeout(800);
  console.log('second START shows card:', await app().locator('#aceArtMic').isVisible());
  await app().click('#aceArtMic [data-no]');
  // route reading then move pages: is it still there, with its recording?
  await go('route/index.html');
  await app().click('[data-act=start]'); await page.waitForTimeout(600); await app().click('.ace-sheet button[type=submit]'); await page.waitForTimeout(800);
  await app().click('[data-act=rec10]'); await page.waitForTimeout(1500); await app().click('#aceArtMic [data-go]');
  await page.waitForTimeout(15000);
  if (await app().locator('.ace-sheet [data-yes]').isVisible().catch(() => false)) await app().click('.ace-sheet [data-yes]');
  await page.waitForTimeout(3000);
  await go('index.html'); await go('machine/index.html?id=demo-m01');
  const r = await app().evaluate(async () => { const s = AceStore.currentSite(); const run = (s.routes || []).find(x => !x.finished) || (s.routes || []).slice(-1)[0];
    const keys = await AceStore.blobs.keys().catch(e => 'ERR ' + e.message); return { runs: (s.routes || []).length, open: run && run.id, idb: AceArtifact.idb, keys, nameMB: (window.name.length / 1e6).toFixed(2) }; });
  console.log('after moving pages:', JSON.stringify(r));
  await page.screenshot({ path: (process.env.ART_SHOTS || '/tmp/sc-shots/pack/') + 'E-small-machine.png' });
  console.log('ERRORS', errors.filter(e => !e.startsWith('NAV')).join('\n'));
  await b.close();
})();
