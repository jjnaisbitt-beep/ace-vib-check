const { launch, open } = require('./lib');
(async () => {
  const b = await launch('deny');
  const { page, app, errors } = await open(b, { framed: true });
  await app().evaluate(() => { location.href = new URL('report/index.html', AceArtifact.root).href; }); await page.waitForTimeout(2500);
  await app().click('#data'); await page.waitForTimeout(1200);
  await page.screenshot({ path: (process.env.ART_SHOTS || '/tmp/sc-shots/pack/') + 'F-zip-sheet.png' });
  const btns = await app().evaluate(() => [...document.querySelectorAll('.ace-sheet button')].map(b => b.textContent.trim()));
  console.log(btns);
  const go = app().locator('.ace-sheet button.btn-primary').first(); await go.click(); await page.waitForTimeout(3000); await app().locator('.ace-sheet button:has-text("Save the file")').click(); await page.waitForTimeout(3000);
  console.log('saved:', JSON.stringify(await app().evaluate(() => window.__saved || null)));
  await page.screenshot({ path: (process.env.ART_SHOTS || '/tmp/sc-shots/pack/') + 'F-zip-after.png' });
  console.log('ERRORS', errors.filter(e => !e.startsWith('NAV')).join('\n'));
  await b.close();
})();
