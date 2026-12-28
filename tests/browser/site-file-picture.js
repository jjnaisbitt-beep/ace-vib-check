// Browser check of the site link and site file (Dec 28). Serve app/ on http://localhost:8771/ with no caching, then: NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/site-link.js
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const A = await (await br.newContext()).newPage(), Bp = await (await br.newContext()).newPage(); const errs = [];
  [A, Bp].forEach(p => p.on('pageerror', e => errs.push(e.message)));
  await A.goto('http://localhost:8771/index.html', { waitUntil: 'networkidle' });
  const f = await A.evaluate(async () => { const S = AceStore, s = S.currentSite(); S.updateSite(s.id, { name: 'Pic site' });
    const c = document.createElement('canvas'); c.width = 40; c.height = 30; c.getContext('2d').fillRect(0, 0, 20, 20); const b = await new Promise(r => c.toBlob(r, 'image/png'));
    await S.blobs.put('map:' + s.id, b); s.map = { kind: 'picture', w: 40, h: 30 }; const m = S.addMachine(s.id, { name: 'M1' }); S.machine(m.id).map = { x: 0.3, y: 0.6 }; S.save();
    const j = await AceSiteFile.build(S.currentSite()); return { j: JSON.stringify(j), id: S.currentSite().id, moved: !!(await S.blobs.get('map:' + S.currentSite().id)), oldGone: !(await S.blobs.get('map:main')) }; });
  await Bp.goto('http://localhost:8771/index.html', { waitUntil: 'networkidle' });
  const r = await Bp.evaluate(async (t) => { await AceSiteFile.apply(JSON.parse(t)); const s = AceStore.currentSite(); const b = await AceStore.blobs.get('map:' + s.id); return { name: s.name, kind: s.map.kind, pin: s.machines[0].map, pic: b ? (b.size || b.length) : 0 }; }, f.j);
  await Bp.goto('http://localhost:8771/sitemap/', { waitUntil: 'networkidle' }); await Bp.waitForTimeout(800); await Bp.screenshot({ path: '/tmp/sl/pic-on-b.png' });
  console.log(JSON.stringify({ hasPic: /"mapPicture":"data:image\/png/.test(f.j), idMoved: f.moved, oldGone: f.oldGone, onB: r, errs }));
  await br.close();
})();
