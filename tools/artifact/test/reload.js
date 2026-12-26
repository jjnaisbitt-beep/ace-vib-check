// What a reload keeps in the artifact build.
//   framed (storage throws, like the viewer): a reload of the frame itself, then a reload of the whole host page.
//   direct (real storage): a reload of the page.
// Prints what survived and whether the "Preview: nothing is kept" note shows. Screenshots to ART_SHOTS (default /tmp/sc-shots/pack/).
const { launch, open } = require('./lib');
const SHOTS = process.env.ART_SHOTS || '/tmp/sc-shots/pack/';
const mark = 'Reload probe ' + Date.now();
const state = app => app().evaluate(m => ({
  storage: AceArtifact.storage, kept: AceStore.allMachines().some(x => x.machine.name === m),
  note: (() => { const n = document.querySelector('.aceart-keep'); return n && n.offsetParent !== null ? n.textContent : null; })()
}), mark);
(async () => {
  const b = await launch('deny');
  const out = {};
  {
    const { page, app, errors } = await open(b, { framed: true, w: 390, h: 844 });
    await app().evaluate(m => { const s = AceStore.currentSite(); AceStore.addMachine(s.id, { name: m, type: 'motor' }); }, mark);
    out.framedBefore = await state(app);
    await page.screenshot({ path: SHOTS + 'R-framed-note.png' });
    await app().evaluate(() => location.reload()); await page.waitForTimeout(1800);
    out.framedFrameReload = await state(app);
    await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(1800);
    out.framedHostReload = await state(app);
    out.framedErrors = errors.filter(e => !e.startsWith('NAV'));
    await page.context().close();
  }
  {
    const { page, app, errors } = await open(b, { framed: false, w: 390, h: 844 });
    await app().evaluate(m => { const s = AceStore.currentSite(); AceStore.addMachine(s.id, { name: m, type: 'motor' }); }, mark);
    await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(1500);
    out.direct = await state(app);
    out.directErrors = errors.filter(e => !e.startsWith('NAV'));
    await page.context().close();
  }
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
