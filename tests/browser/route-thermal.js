// PM route on a phone (390 x 844, touch): the thermal picture quick check on Checks and the meter screenshot on Amps, on the made-up
// sample plant. The pictures go in through the page's own picker (Playwright's file chooser, a generated PNG), as a picture shared
// from a thermal camera's app would on an iPhone. Not part of run-all (needs a real Chromium). Serve the repo folder:
//   python3 -m http.server 8742 --bind 127.0.0.1, then PW=/tmp/pw/node_modules/.. node tests/browser/route-thermal.js 8742 <folder for screenshots>
// Prints what it checks (row sizes, what sits on each screen, the note, the report line) and exits 1 if a check fails.
const R = require('module').createRequire(require('path').join(process.env.PW || '/tmp/pw', 'x.js')); const { chromium } = R('playwright-core'); const sp0 = R('@sparticuz/chromium'); const sp = sp0.default || sp0;
const zlib = require('zlib');
// A made-up "thermal" picture: a PNG with a warm blob on a cool background (no camera, no real machine).
function png(w, h) {
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = b => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]), c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - w * 0.62, y - h * 0.45) / (w * 0.35), t = Math.max(0, 1 - d), o = y * (w * 3 + 1) + 1 + x * 3;
    raw[o] = Math.round(40 + 215 * Math.min(1, t * 1.6)); raw[o + 1] = Math.round(20 + 200 * Math.max(0, t * 1.8 - 0.8)); raw[o + 2] = Math.round(120 * (1 - t) + 30); } }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
(async () => {
  const port = process.argv[2] || '8742', out = process.argv[3] || '.', base = `http://127.0.0.1:${port}/app`;
  const browser = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  await ctx.addInitScript(() => {
    const md = navigator.mediaDevices || {};
    try { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: Object.assign(md, {
      enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'phone1', label: 'iPhone Microphone', groupId: '' }],
      getUserMedia: async () => { const e = new Error('no mic in this test'); e.name = 'NotAllowedError'; throw e; } }) }); } catch (e) { /* keep */ }
  });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
  let fails = 0; const check = (ok, what) => { console.log((ok ? 'ok    ' : 'FAIL  ') + what); if (!ok) fails++; };
  const shot = async n => { await page.waitForTimeout(350); await page.screenshot({ path: `${out}/${n}.png` }); };
  const tap = async sel => { await page.locator(sel).first().tap(); await page.waitForTimeout(250); };
  const pick = async (sel, name, buf, type) => { const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator(sel).first().tap()]); await fc.setFiles({ name, mimeType: type, buffer: buf }); await page.waitForTimeout(900); };
  const item = () => page.evaluate(() => { const d = JSON.parse(localStorage.getItem('ace-reliability-v1')), s = d.sites.find(x => x.id === d.current.site), r = s.routes.find(x => !x.finished); return r.items.find(i => i.machineId === r.at) || {}; });
  await page.goto(`${base}/demo/`, { waitUntil: 'networkidle' });
  // The sample plant, with one more made-up walk a week ago: 110 °F hottest at Motor DE on the first machine of the walk.
  await page.evaluate(async () => {
    await window.AceDemo.load(); const d = JSON.parse(localStorage.getItem('ace-reliability-v1')); d.settings = Object.assign({}, d.settings, { who: 'Sample Tech' });
    const s = d.sites.find(x => x.id === d.current.site), first = s.machines.slice().sort((a, b) => ((a.route || {}).order || 0) - ((b.route || {}).order || 0)).find(m => !(m.route && m.route.skip));
    const t = Date.now() - 7 * 864e5;
    s.routes.push({ id: 'sample-thermal-prev', name: 'PM route (sample, a week ago)', started: t, finished: t + 3600e3, by: 'Sample Tech', summary: '', demo: true, checks: s.routeSetup.checks,
      items: s.machines.map(m => ({ machineId: m.id, status: 'OK', ncReason: '', notes: '', action: '', readings: {}, photos: [], t, ...(m.id === first.id ? { thermal: { hot: 110, where: 'Motor DE', t } } : {}) })) });
    localStorage.setItem('ace-reliability-v1', JSON.stringify(d));
  });
  await page.goto(`${base}/route/`, { waitUntil: 'networkidle' }); await page.waitForTimeout(600);
  await tap('.rt-bar [data-act="start"]'); await page.waitForTimeout(500);
  // 1. Checks: the Thermal picture row, one quiet line under the Temperature
  await tap('.rt-rail [data-step="checks"]'); await page.waitForTimeout(300);
  await shot('01-checks-thermal-row');
  const g1 = await page.evaluate(() => { const row = document.querySelector('[data-pic="thermal"]'), tw = document.querySelector('.rt-step > .rt-twhere'), bar = document.querySelector('.rt-bar').getBoundingClientRect().top;
    const a = row && row.getBoundingClientRect(); return { h: a && Math.round(a.height), top: a && Math.round(a.top), bottom: a && Math.round(a.bottom), afterTemp: !!(tw && row && (tw.compareDocumentPosition(row) & 4)), bar: Math.round(bar),
      boxes: document.querySelectorAll('.rt-step input:not([type=hidden])').length, thot: !!document.querySelector('[data-thot]') }; });
  console.log('checks', JSON.stringify(g1));
  check(g1.h >= 56 && g1.h <= 72, 'the Thermal picture row is one thumb-sized line (' + g1.h + ' px)');
  check(g1.afterTemp, 'it sits under the Temperature and its where chips');
  check(!g1.thot, 'the hottest spot box waits for a picture: no extra boxes before one is added');
  // 2. Add picture: the page's own picker, a picture as shared from the camera's app
  await pick('[data-act="pic-add"][data-kind="thermal"]', 'FLIR_sample.png', png(1200, 900), 'image/png');
  await shot('02-thermal-added');
  let it = await item();
  check(it.thermal && /^photo:.+:thermal-\d+$/.test(it.thermal.pic) && it.thermal.orig === it.thermal.pic + '-orig', 'the picture and the file as shared are kept');
  const dims = await page.evaluate(async k => { const b = await window.AceStore.blobs.get(k); const bm = await createImageBitmap(b); return { type: b.type, w: bm.width, h: bm.height }; }, it.thermal.pic);
  console.log('stored copy', JSON.stringify(dims));
  check(dims.type === 'image/jpeg' && Math.max(dims.w, dims.h) <= 1600, 'the stored copy is a JPEG of at most 1600 px');
  const thumb = await page.evaluate(() => { const i = document.querySelector('[data-pic="thermal"] img'); return i && { ok: i.complete && i.naturalWidth > 0, w: Math.round(i.getBoundingClientRect().width) }; });
  check(thumb && thumb.ok && thumb.w >= 40 && thumb.w <= 72, 'a small thumbnail shows (' + JSON.stringify(thumb) + ')');
  // 3. the hottest spot and where; the note against last week
  await page.locator('[data-thot]').tap(); await page.locator('[data-thot]').fill('142'); await page.locator('[data-thot]').blur(); await page.waitForTimeout(200);
  // b34 walk: with the picture open, one set of where chips (data-both) says where for the temperature and the hottest spot
  check(await page.locator('.rt-step .rt-wchips').count() === 1, 'one set of where chips on Checks, not two');
  await tap('[data-act="twhere"][data-both][data-v="Motor DE"]');
  await page.locator('[data-thnote]').scrollIntoViewIfNeeded(); await shot('03-hottest-and-note');
  const note = await page.evaluate(() => (document.querySelector('[data-thnote]') || {}).textContent || '');
  console.log('note:', note.replace(/\s+/g, ' ').trim());
  check(/Hotter than last time \(\+32 °F\)\. A note for Ace to look at, not a grade\./.test(note), 'the note says +32 °F and that it is not a grade');
  it = await item();
  check(it.thermal.hot === 142 && it.thermal.where === 'Motor DE' && it.thermal.prev === 110, 'hottest spot, where and last time saved');
  const g3 = await page.evaluate(() => { const r = [...document.querySelectorAll('.rt-step [data-act="twhere"]')].map(b => b.getBoundingClientRect()); return { chipsH: Math.round(Math.min(...r.map(x => x.height))), rows: new Set(r.map(x => Math.round(x.top))).size }; });
  check(g3.chipsH >= 44, 'where chips are at least 44 px tall (' + g3.chipsH + ')');
  // 4. Amps: the meter screenshot beside the amps boxes
  await tap('.rt-rail [data-step="amps"]'); await page.waitForTimeout(300);
  for (const [k, v] of [['l1', '21.4'], ['l2', '22.0'], ['l3', '22.9']]) await page.locator(`[data-amp="${k}"]`).fill(v);
  await page.locator('[data-amp="l3"]').blur(); await page.waitForTimeout(200);
  await shot('04-amps-meter-row');
  const g4 = await page.evaluate(() => { const a = document.querySelector('.rt-amps').getBoundingClientRect(), m = document.querySelector('[data-pic="meter"]').getBoundingClientRect(), gr = document.querySelector('.rt-grease').getBoundingClientRect();
    return { between: a.bottom <= m.top && m.bottom <= gr.top, h: Math.round(m.height), thermal: !!document.querySelector('.rt-step [data-thermal]') }; });
  console.log('amps', JSON.stringify(g4));
  check(g4.between, 'the Meter screenshot row sits under the amps boxes, above grease');
  check(g4.h >= 56 && g4.h <= 84, 'one thumb-sized line (' + g4.h + ' px)'); check(!g4.thermal, 'no thermal row on the amps step');
  await pick('[data-act="pic-add"][data-kind="meter"]', 'meter_app.png', png(750, 1334), 'image/png');
  await shot('05-meter-added');
  it = await item(); check(it.meterPic && /^photo:.+:meter-\d+$/.test(it.meterPic.pic), 'the meter screenshot is saved');
  // 5. Remove the thermal picture: asked first, the typed spot stays
  await tap('.rt-rail [data-step="checks"]');
  await tap('[data-act="pic-del"][data-kind="thermal"]'); await shot('06-remove-ask');
  await tap('.ace-sheet [data-yes]'); await page.waitForTimeout(500); await shot('07-removed');
  it = await item(); check(!it.thermal.pic && it.thermal.hot === 142, 'the picture is gone, 142 °F stays');
  await pick('[data-act="pic-add"][data-kind="thermal"]', 'FLIR_sample2.png', png(900, 700), 'image/png');
  // 6. the report (the machine marked GOOD first: a machine not reached yet shows as not checked, with no quick checks)
  await tap('.rt-rail [data-step="status"]'); await tap('[data-act="status"][data-s="OK"]'); await page.waitForTimeout(300);
  const ids = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('ace-reliability-v1')), s = d.sites.find(x => x.id === d.current.site); return { s: s.id, r: s.routes.find(x => !x.finished).id }; });
  await page.goto(`${base}/report/?site=${encodeURIComponent(ids.s)}&run=${encodeURIComponent(ids.r)}`, { waitUntil: 'networkidle' }); await page.waitForTimeout(900);
  const rep = await page.evaluate(() => { const row = [...document.querySelectorAll('#runTable tbody tr')].find(r => /Thermal:/.test(r.textContent)); const im = row && row.querySelector('.rp-tthumb img');
    if (row) row.scrollIntoView({ block: 'center' });
    return { line: row ? ([...row.querySelectorAll('small')].map(s => s.textContent).find(t => /Thermal:/.test(t)) || '') : '', img: !!(im && im.complete && im.naturalWidth > 0) }; });
  console.log('report', JSON.stringify(rep));
  check(/Thermal: 142 °F hottest at Motor DE\. Hotter than last time \(\+32 °F\)\./.test(rep.line), 'the report line');
  check(rep.img, 'the thermal thumbnail shows in the report');
  await shot('08-report-row');
  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await browser.close();
  process.exitCode = fails ? 1 : 0;
})();
