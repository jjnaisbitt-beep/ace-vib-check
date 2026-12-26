// The sample plant in the artifact build: START plays the machine's own made-up reading through the real grading.
//   node demo.js <name> <framed 0|1> <fake|deny> <w> <h> [scheme]
// Same servers and env as walk.js (ART_PD, ART_PF, ART_PH, ART_HOST, ART_SHOTS). Checks, with the mic refused:
//   Evaporator fan 4 (CALL ACE on Home) reads CALL ACE, labelled SAMPLE, saved nowhere; a second START plays it straight away;
//   Chilled water pump 1 (GOOD) reads GOOD; the route records a sample on the walk's machine; the site map draws with no street map.
// With the fake mic: START records the real input (live data), and no sample card shows.
const { launch, open } = require('./lib');
const fs = require('fs');
const [name, framedS, mic, W, H, scheme = 'dark'] = process.argv.slice(2);
const OUT = process.env.ART_SHOTS || '/tmp/sc-shots/pack/'; fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await launch(mic);
  const { page, app, errors } = await open(b, { framed: framedS === '1', w: +W, h: +H, scheme });
  const log = []; let bad = 0;
  const ok = (c, t) => { if (!c) bad++; log.push((c ? 'ok   ' : 'FAIL ') + t); };
  const _push = log.push.bind(log); log.push = s => { console.error(s); return _push(s); };
  const shot = async n => { await page.screenshot({ path: OUT + name + '-' + n + '.png' }); };
  const vis = async sel => app().locator(sel).first().isVisible().catch(() => false);
  const go = async p => { await app().evaluate(p => { location.href = new URL(p, AceArtifact.root).href; }, p); await page.waitForTimeout(1800); };
  const step = async (label, fn) => { try { await fn(); } catch (e) { bad++; log.push('FAIL ' + label + ': ' + e.message.split('\n')[0]); await shot('ERR-' + label).catch(() => {}); } };
  const howOk = async () => { if (await vis('.ace-sheet #howOk, #howOk')) { await app().click('#howOk'); await page.waitForTimeout(500); } };
  const vibCount = id => app().evaluate(id => { const m = AceStore.machine(id); return (m.log || []).filter(e => e.tool === 'vib').length + ':' + JSON.stringify(m.spots.map(s => (s.hist || []).length)); }, id);

  // a reading on the vibration page; returns the result word
  async function check(id, label) {
    await go('vibration/index.html?m=' + id); await howOk();
    const before = await vibCount(id);
    await shot(label + '-a-ready');
    await app().click('#goBtn'); await page.waitForTimeout(1200);
    if (await vis('#aceArtMic')) { log.push('     ' + label + ': mic card'); await shot(label + '-b-card'); await app().click('#aceArtMic [data-go]'); }
    await page.waitForTimeout(3500); await shot(label + '-c-live');
    await app().waitForSelector('#res:not([hidden])', { timeout: 30000 }); await page.waitForTimeout(900);
    await shot(label + '-d-result');
    const r = await app().evaluate(() => ({ word: document.getElementById('rWord').textContent, num: (document.getElementById('rNum') || {}).textContent, where: document.getElementById('rWhere').textContent }));
    const after = await vibCount(id);
    return Object.assign(r, { saved: before !== after, before, after });
  }

  await step('home', async () => {
    const info = await app().evaluate(() => ({ storage: AceArtifact.storage, site: AceStore.currentSite().name, demo: AceStore.currentSite().demo, sig: !!window.AceSampleSignal }));
    log.push('     home ' + JSON.stringify(info)); await shot('01-home');
    ok(info.demo === true, 'opens on the sample plant');
  });
  if (mic === 'deny') {
    await step('evap', async () => {
      const r = await check('demo-m01', '02-evap');
      log.push('     ' + JSON.stringify(r));
      ok(r.word === 'CALL ACE', 'Evaporator fan 4 sample reads CALL ACE (got ' + r.word + ' ' + r.num + ')');
      ok(/SAMPLE/.test(r.where), 'result says SAMPLE');
      ok(!r.saved, 'sample saved nowhere');
    });
    await step('evap-again', async () => {
      await app().evaluate(() => { const b = [...document.querySelectorAll('#res button, #res a')].find(x => /check again|again|back|next/i.test(x.textContent)); if (b) b.click(); });
      await page.waitForTimeout(1200);
      if (!(await vis('#goBtn'))) await go('vibration/index.html?m=demo-m01');
      await howOk();
      await app().click('#goBtn'); await page.waitForTimeout(1000);
      ok(!(await vis('#aceArtMic')), 'second START plays the sample straight away (no card)');
      await shot('03-again-live');
      await app().waitForSelector('#res:not([hidden])', { timeout: 30000 }); await page.waitForTimeout(500);
      const w = await app().evaluate(() => document.getElementById('rWord').textContent); ok(w === 'CALL ACE', 'again CALL ACE (got ' + w + ')');
    });
    await step('good', async () => {
      const r = await check('demo-m05', '04-good');
      log.push('     ' + JSON.stringify(r));
      ok(r.word === 'GOOD', 'Chilled water pump 1 sample reads GOOD (got ' + r.word + ' ' + r.num + ')');
    });
    await step('tower', async () => {
      const r = await check('demo-m02', '05-tower');
      ok(r.word === 'FIX SOON', 'Cooling tower fan motor sample reads FIX SOON (got ' + r.word + ' ' + r.num + ')');
    });
  } else {
    await step('live-mic', async () => {
      const r = await check('demo-m01', '02-mic');
      log.push('     ' + JSON.stringify(r));
      ok(!/SAMPLE/.test(r.where), 'with a working mic, START records the real input (no SAMPLE)');
    });
  }
  await step('route', async () => {
    await go('route/index.html'); await shot('06-route');
    await app().click('[data-act=start]'); await page.waitForTimeout(700);
    if (await vis('.ace-sheet button[type=submit]')) await app().click('.ace-sheet button[type=submit]');
    await page.waitForTimeout(900); await shot('07-walk');
    const mId = await app().evaluate(() => AceRoute.st.mId);
    await app().click('[data-act=rec10]'); await page.waitForTimeout(1500);
    if (await vis('#aceArtMic')) { log.push('     route: mic card'); await app().click('#aceArtMic [data-go]'); }
    await page.waitForTimeout(3500); await shot('08-route-live');
    let pt = null;
    for (let i = 0; i < 40 && !pt; i++) {
      await page.waitForTimeout(500);
      if (await vis('.ace-sheet [data-yes]')) await app().click('.ace-sheet [data-yes]');
      pt = await app().evaluate(id => { const r = AceRoute.activeRun && AceRoute.activeRun(); const it = r && (r.items || []).find(i => i.machineId === id); const p = it && (it.points || []).find(p => p.vib); return p ? { spot: p.spot, overall: p.vib.overall, level5: p.vib.level5, input: p.vib.input && (p.vib.input.label || p.vib.input.name) } : null; }, mId);
    }
    await page.waitForTimeout(1200); await shot('09-route-after');
    log.push('     route ' + mId + ' ' + JSON.stringify(pt));
    ok(!!pt && pt.overall > 0, 'route recorded a reading');
    if (mic === 'deny' && pt) {
      const exp = await app().evaluate(id => { const m = AceStore.machine(id); const sp = m.spots[0]; return sp && sp.last ? { val: sp.last.val, level: sp.last.level } : null; }, mId);
      log.push('     route expected (history) ' + JSON.stringify(exp));
      ok(!exp || pt.level5 === exp.level, 'route sample grades like the machine history (' + pt.level5 + ' vs ' + (exp && exp.level) + ')');
    }
  });
  await step('sitemap', async () => {
    const n0 = errors.length;
    await go('sitemap/index.html'); await page.waitForTimeout(1200); await shot('10-sitemap');
    const e = errors.slice(n0).filter(x => !x.startsWith('NAV'));
    ok(!e.length, 'site map: no errors without vendor/leaflet' + (e.length ? ': ' + e.join(' | ') : ''));
    const pins = await app().evaluate(() => document.querySelectorAll('[data-id], .pin, .sm-pin, button.pin').length);
    log.push('     site map pins-ish elements: ' + pins);
  });
  await step('demo-page', async () => { await go('demo/index.html'); await shot('11-demo-page'); });
  console.log(log.join('\n'));
  const errs = errors.filter(e => !e.startsWith('NAV'));
  console.log('ERRORS (' + errs.length + '):\n' + errs.join('\n'));
  console.log(bad ? bad + ' FAILED' : 'ALL OK');
  await b.close();
  process.exit(bad ? 1 : 0);
})();
