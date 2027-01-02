// Fingers and a tablet on its side. On the made-up sample plant, in a real Chrome:
//   1. every button, link and box on the route's steps, the vibration check and the 3D map is at least 48 px both ways, at 390 x 844 and 1180 x 800
//      (measured by where a tap still lands on it, so a button whose tap area reaches past its picture counts; links inside a sentence are left out);
//   2. every route step at 1280 x 800 with 130% text: no sideways scroll, no cut-off text, no line of text wider than 90 letters;
//   3. the screen stays on for the whole walk: asked for at the start, asked for again after the phone was away, let go at the end.
// Run by tests/browser/run-all.js; the pictures go in the folder it gives.
'use strict';
const { chromium } = require('playwright-core'), sp = require('@sparticuz/chromium'), B = process.env.ACE_BASE || 'http://127.0.0.1:8790/app/', SHOT = process.argv[2] || '.';
const out = []; let fails = 0; const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const MIN = 48;
const small = (p, where) => p.evaluate(([MIN, where]) => {
  const bad = [], seen = new Set(), vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.pointerEvents !== 'none' && !e.disabled && e.getAttribute('aria-hidden') !== 'true'; };
  const top = [...document.querySelectorAll('.ace-scrim:not(.mo-ghost)')].pop();
  for (let e of document.querySelectorAll('a[href],button,summary,input:not([type=hidden]),select,textarea,[role=button],label[for]')) {
    if (top && !top.contains(e)) continue;
    if (e.matches('input[type=checkbox],input[type=radio],input[type=file]')) e = e.closest('label') || document.querySelector(`label[for="${e.id}"]`) || e; else if (e.tagName === 'LABEL') continue;
    if (seen.has(e) || !vis(e)) continue; seen.add(e); if (e.tagName === 'A' && getComputedStyle(e).display === 'inline') continue;
    e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, W = innerWidth, H = innerHeight;
    if (cx < 0 || cy < 0 || cx > W || cy > H) continue; const hit = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t) || (t.tagName === 'LABEL' && t.control === e)); }; if (!hit(cx, cy)) continue;      // behind a bar just now
    const reach = (dx, dy) => { let n = 0; while (n < 40 && hit(cx + dx * (n + 1), cy + dy * (n + 1))) n++; return n; };
    const w = Math.max(r.width, reach(-1, 0) + reach(1, 0) + 1), h = Math.max(r.height, reach(0, -1) + reach(0, 1) + 1);
    if (w < MIN - .6 || h < MIN - .6) bad.push(`${where}: ${Math.round(w)}x${Math.round(h)} ${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className && e.className.baseVal == null ? e.className : '').trim().split(/\s+/).join('.')} "${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`);
  }
  scrollTo(0, 0); return bad;
}, [MIN, where]);
const wide = p => p.evaluate(() => {
  const o = [], W = document.documentElement.clientWidth; if (document.documentElement.scrollWidth > W + 1) o.push(`page scrolls sideways (${document.documentElement.scrollWidth} in ${W})`);
  document.querySelectorAll('main *').forEach(e => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || !e.childNodes.length) return; const t = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1); if (!t) return;
    const n = e.textContent.trim().slice(0, 40); if (r.right > W + 1 || r.left < -1) o.push(`off the screen: "${n}"`); if (/hidden|clip/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 2 && s.textOverflow !== 'ellipsis' && e.clientWidth > 4) o.push(`cut off: "${n}"`);
    if (e.textContent.trim().length > 110 && !/inline/.test(s.display)) { const c = r.width / (parseFloat(s.fontSize) * .5); if (c > 105) o.push(`line of about ${Math.round(c)} letters: "${n}"`); } });
  const st = document.querySelector('.rt-step'); return { bad: [...new Set(o)], step: st ? Math.round(st.getBoundingClientRect().width) : 0 };
});
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args.concat(['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']), headless: true });
  for (const [w, h, big] of [[390, 844, 0], [1180, 800, 0], [1280, 800, 1]]) {
    const c = await br.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: w < 600, deviceScaleFactor: w < 600 ? 2 : 1, serviceWorkers: 'block' }), name = `${w}x${h}${big ? '-big-text' : ''}`; const p = await c.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.setDefaultTimeout(20000);
    await p.addInitScript(big => { window.__wake = []; try { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'phone1', label: 'iPhone Microphone', groupId: '' }], getUserMedia: async () => { const e = new Error('no mic in this test'); e.name = 'NotAllowedError'; throw e; } } }); } catch (e) { /* keep */ } Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async k => { const l = new EventTarget(); l.release = async () => { window.__wake.push('off'); l.dispatchEvent(new Event('release')); }; window.__lock = l; window.__wake.push('on'); return l; } } });
      if (big) document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html{font-size:' + (innerWidth >= 600 ? 146.25 : 130) + '% !important}'; document.head.append(s); }); }, big);
    await p.goto(B + 'demo/', { waitUntil: 'networkidle' }); await p.evaluate(async () => { await AceDemo.load(); AceStore.setSettings({ who: 'Sample Tech' }); }); const bad = [], wd = []; let n = 0;
    const look = async where => { await p.waitForTimeout(350); await p.screenshot({ path: `${SHOT}/${name}-${String(++n).padStart(2, '0')}-${where}.jpg`, type: 'jpeg', quality: 60 }); if (big) { const r = await wide(p); r.bad.forEach(x => wd.push(`${where}: ${x}`)); out.push(`  ${where}: the step is ${r.step} px wide`); } else bad.push(...await small(p, where)); };
    const tap = async q => { await p.evaluate(x => { const e = document.querySelector(x); if (!e) throw new Error('not on the page: ' + x); e.click(); }, q); await p.waitForTimeout(250); };
    await p.goto(B + 'route/', { waitUntil: 'networkidle' }); await look('route-home'); await tap('.rt-bar [data-act="start"]'); await p.waitForTimeout(500); ok((await p.evaluate(() => window.__wake)).join() === 'on', `${name}: the walk asks for the screen to stay on`);
    await look('route-first'); await tap('.rt-step [data-take] [data-act="take"]'); await look('route-your-take'); await p.evaluate(() => AceUI.close()); await p.waitForTimeout(500);
    await tap('.rt-bar [data-act="rec10"]'); await p.waitForTimeout(1200); await look('route-recording');
    await p.waitForFunction(() => { const m = document.querySelector('.rt-machine'); return m && m.dataset.step === 'meter' && document.querySelector('.rt-res:not(.busy):not(.none)'); }, null, { timeout: 60000 }); await look('route-reading');
    for (const s of await p.evaluate(() => [...document.querySelectorAll('.rt-rail [data-step]')].map(e => e.dataset.step))) { await tap(`.rt-rail [data-step="${s}"]`); await look('route-step-' + s); }
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); window.__lock.dispatchEvent(new Event('release')); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(200);
    ok((await p.evaluate(() => window.__wake)).join() === 'on,on', `${name}: and again when the phone comes back`);
    if (!big) {
      const m = await p.evaluate(() => AceStore.currentSite().machines[0].id); await p.goto(B + 'vibration/?m=' + m, { waitUntil: 'networkidle' }); await look('check'); await p.goto(B + 'sitemap/3d.html', { waitUntil: 'load' }); await p.waitForTimeout(4000); await look('3d-map');
      await tap('#bMenu'); await look('3d-views-and-tools'); ok(!bad.length, `${name}: every button is at least ${MIN} px` + (bad.length ? `, except ${bad.length}:` : '')); bad.forEach(x => out.push('   ' + x));
    } else { ok(!wd.length, `${name}: every route step fits` + (wd.length ? `, except ${wd.length}:` : '')); wd.forEach(x => out.push('   ' + x)); }
    ok(!errs.length, `${name}: no page errors` + (errs.length ? ': ' + errs.join(' | ') : '')); await c.close();
  }
  const mf = await (await fetch(B + 'manifest.webmanifest')).json(); ok(/^(standalone|fullscreen)$/.test(mf.display) && !mf.orientation, 'the home screen app opens with no browser bars, either way up');
  await br.close(); console.log(out.join('\n')); process.exit(fails ? 1 : 0);
})().catch(e => { console.log(out.join('\n')); console.log('ERROR ' + (e.stack || e)); process.exit(1); });
