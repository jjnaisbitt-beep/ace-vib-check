// Browser check of Reading motion in the 3D view (app/sitemap/motion.js, drawn by app/sitemap/3d.html) on the made-up sample plant:
// the label is on screen whenever anything moves, only the machine in view has pucks, a puck moves only along its stored direction,
// the bearing tick, a machine with no direction, tapping a puck, the toggle, reduced motion, the slow-phone fallback, frame rates.
// Serve the repo with no caching, then:
//   ACE_BASE=http://127.0.0.1:8841/app/ NODE_PATH=<playwright-core + @sparticuz/chromium> node tests/browser/motion-3d.js [shot-dir]
// Prints PASS/FAIL lines and the frame rates. Headless Chromium with software drawing is not an iPhone: the numbers are a floor.
// ACE_MOTION_KEEP (set before the page loads) keeps the pucks moving on this slow software renderer; the fallback is checked without it.
const { chromium } = require('playwright-core'); const sp0 = require('@sparticuz/chromium'); const sp = sp0.default || sp0;
const B = process.env.ACE_BASE || 'http://127.0.0.1:8841/app/'; const SHOT = process.argv[2]; const out = []; let fails = 0;
const ok = (c, m) => { out.push((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.CI ? 1 : 3, hasTouch: true, isMobile: true, serviceWorkers: 'block' };   // GitHub draws in software: fewer pixels, the same checks
// Since Jan 2027 the 3D page opens on the whole site; the first arrow goes in close on the card's machine (as it used to open).
const enterOrbit = async p => { await p.waitForFunction(() => window.Ace3D && (!window.Ace3D.state().gl || window.Ace3D.state().rendered > 0), null, { timeout: 60000 }).catch(() => {}); const went = await p.evaluate(() => { const A = window.Ace3D; if (A && A.state().gl && A.state().mode === 'free') { A.go(1); return true; } return false; }); if (went) await p.waitForTimeout(2500); };
(async () => {
  const br = await chromium.launch({ executablePath: await sp.executablePath(), args: sp.args, headless: true });
  const errs = [], net = [];
  const page = async (opts, keep) => { const c = await br.newContext(Object.assign({}, PHONE, opts || {})); const p = await c.newPage();
    p.on('pageerror', e => errs.push(p.url().replace(/^.*\/app\//, '') + ': ' + (e.stack || e.message).split('\n').slice(0, 3).join(' <- ')));
    p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    p.on('request', r => { const u = r.url(); if (!u.startsWith(B.replace(/app\/$/, '')) && !/^(blob|data):/.test(u)) net.push(u); });   // blob: is the site picture from the phone's own store
    if (keep) await p.addInitScript(() => { window.ACE_MOTION_KEEP = 1; });
    return p; };
  // The sample plant, with the early bearing check run on its recordings the way Home does it.
  const sample = async p => { await p.goto(B + 'index.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.evaluate(() => new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'demo/demo.js'; s.onload = ok; s.onerror = no; document.head.append(s); }).then(() => window.AceDemo.load()));
    await p.waitForTimeout(1200);
    const n = await p.evaluate(async () => { if (!window.AceVib) { const s = document.createElement('script'); s.src = 'route/vib.js'; document.head.append(s); await new Promise(r => { s.onload = r; }); }
      return window.AceBearing.enrich(AceStore.sites(), k => AceStore.blobs.get(k), null, () => AceStore.save()); });
    await p.evaluate(() => { try { sessionStorage.clear(); localStorage.removeItem('ace-3d-motion'); } catch (e) {} }); return n; };
  const press = q => P.evaluate(x => document.querySelector(x).click(), q);   // in the page: drawing in software can hold a real tap past its time limit
  const st = p => p.evaluate(() => window.Ace3D.state());
  // This software renderer can draw only a few frames a second (less with other work on the machine): wait for frames, not time.
  const frames = (p, n, ms) => p.evaluate(([n, ms]) => new Promise(res => { const r0 = window.Ace3D.state().rendered, t0 = performance.now();
    const f = () => { if (window.Ace3D.state().rendered - r0 >= n || performance.now() - t0 > ms) res(window.Ace3D.state().rendered - r0); else setTimeout(f, 30); }; f(); }), [n, ms || 20000]);
  const landed = async p => { for (let i = 0; i < 60; i++) { const s = await st(p); if (!s.flying && s.motion.pucks.every(q => q.at.some(v => v !== 0))) return s; await p.waitForTimeout(250); } return st(p); };
  const open3d = async p => { await p.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded', timeout: 90000 }); await p.waitForTimeout(1500); await enterOrbit(p); await landed(p); await frames(p, 2); };
  const shot = (p, n) => SHOT ? p.screenshot({ path: `${SHOT}/${n}.png` }) : null;
  const rect = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom, r: r.right }; }, sel);
  const go = async (p, name) => { await p.evaluate(n => window.Ace3D.focusOn(n), name); await p.waitForTimeout(900); await landed(p); await frames(p, 2); };
  const fps = async (p, ms) => p.evaluate(ms => new Promise(res => { const r0 = window.Ace3D.state().rendered; let n = 0; const t0 = performance.now();
    const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else { const dt = (performance.now() - t0) / 1000; res({ raf: +(n / dt).toFixed(1), drawn: +((window.Ace3D.state().rendered - r0) / dt).toFixed(1) }); } }; requestAnimationFrame(f); }), ms);
  // The label is on screen whenever anything moves: sampled over a second, every animating frame has the label.
  const labelWhileMoving = p => p.evaluate(() => new Promise(res => { let bad = 0, n = 0; const t0 = performance.now();
    const f = () => { const m = window.Ace3D.state().motion, L = document.getElementById('mLab'), r = L.getBoundingClientRect();
      if (m.animating) { n++; if (L.hidden || r.bottom <= 0 || r.top >= innerHeight || r.height < 40) bad++; }
      if (performance.now() - t0 < 1000) requestAnimationFrame(f); else res({ n, bad }); }; requestAnimationFrame(f); }));

  const P = await page(null, true);
  const enriched = await sample(P);
  out.push('  bearing checks run on sample recordings: ' + enriched);
  await open3d(P);
  let s = await st(P);
  out.push(`  first machine: ${s.focus}; motion ${JSON.stringify(s.motion)}`);
  ok(s.motion.shown && s.motion.on && s.motion.animating && s.motion.label, 'opens with Reading motion on and the label up on a machine with readings');
  const lab = await rect(P, '#mLab'), card = await rect(P, '#hCard'), txt = await P.evaluate(() => document.getElementById('mLab').innerText);
  ok(lab && card && lab.b < card.y - 100, `label sits at the top (ends at ${Math.round(lab.b)} px), well clear of the card (starts at ${Math.round(card.y)} px)`);
  ok(/Exaggerated illustration from the readings\. Not a motion amplification video\./.test(txt), 'short label always says exaggerated illustration from the readings, not motion amplification');
  await press('#mLab'); await P.waitForTimeout(300); const full = await P.evaluate(() => document.getElementById('mLab').innerText);
  ok(/Exaggerated illustration from the readings: slowed \(1 shaft turn = 1 second; really 1\/\d+ s at [\d,]+ rpm\) and enlarged\./.test(full) && /Ace can film it with a motion amplification camera\./.test(full), 'tapping the label shows the full wording with the real rpm');
  if (SHOT) await P.screenshot({ path: SHOT + '/0-label-open.png' });
  await press('#mLab'); await P.waitForTimeout(200);
  const fs = await P.evaluate(() => parseFloat(getComputedStyle(document.getElementById('mL1')).fontSize));
  ok(fs >= 11, `label text is ${fs} px (phone readable, small)`);
  // Pucks sit under the label and over the machine, not under the card
  const pk = await P.evaluate(() => [...document.querySelectorAll('.mpk')].filter(b => b.style.display !== 'none').map(b => { const r = b.getBoundingClientRect(); return { t: r.top, b: r.bottom, name: b.textContent }; }));
  ok(pk.length >= 1 && pk.every(r => r.t > lab.b - 5 && r.b < card.y), `puck tap targets between the label and the card (${pk.map(r => r.name).join(', ')})`);
  const w = await labelWhileMoving(P); ok(w.n > 0 && w.bad === 0, `label on screen in every moving frame (${w.n} frames sampled)`);
  const f1 = await fps(P, 3000); s = await st(P);
  out.push(`  fps with Reading motion playing (390x844 @3x, canvas at ${s.dpr}x, software drawing): rAF ${f1.raf}, frames drawn ${f1.drawn}/s`);
  await shot(P, '1-label-evaporator-fan');

  // ---- a moving machine: moves only along its direction, only on the machine in view ----
  await go(P, 'Cooling tower fan'); s = await st(P);
  const pos = async () => (await st(P)).motion.pucks;
  const a1 = await pos(); await frames(P, 2); const a2 = await pos();
  const mot = a1.find(p => p.name === 'Motor'), mot2 = a2.find(p => p.name === 'Motor');
  ok(mot && mot.dir === 'V' && Math.abs(mot2.at[1] - mot.at[1]) > 1e-4 && Math.abs(mot2.at[0] - mot.at[0]) < 1e-9 && Math.abs(mot2.at[2] - mot.at[2]) < 1e-9, `Cooling tower fan motor (V) moves up and down only (dy ${(mot2.at[1] - mot.at[1]).toFixed(4)} m)`);
  const fan = a1.find(p => p.name === 'Fan bearing'), fan2 = a2.find(p => p.name === 'Fan bearing');
  ok(fan && fan.dir === 'H' && Math.abs(fan2.at[1] - fan.at[1]) < 1e-9 && Math.abs(fan2.at[0] - fan.at[0]) < 1e-9, 'fan bearing (H) moves across the shaft only');
  const cam = s.cam; ok(a1.every(p => Math.hypot(p.at[0] - cam.tx, p.at[2] - cam.tz) < 3), 'every puck is on the machine in view');
  out.push(`  framed at ${cam.dist.toFixed(1)} m (was 40 m) so the pucks can be seen`);
  // mid-swing: wait until the motor puck is near the top of its travel
  for (let i = 0; i < 20; i++) { const q = (await pos()).find(p => p.name === 'Motor'); if (q && q.at[1] > mot.at[1]) break; await P.waitForTimeout(60); }
  await shot(P, '2-cooling-tower-mid-swing');
  // flight: nothing moves, then only the new machine
  // every frame drawn while flying: nothing animates (checked inside the page, frame by frame)
  const fl = await P.evaluate(() => new Promise(res => { window.Ace3D.go(1); let n = 0, bad = 0; const s0 = window.Ace3D.state();
    const f = () => { const s = window.Ace3D.state(); if (s.flying) { n++; if (s.motion.animating) bad++; requestAnimationFrame(f); } else res({ n, bad, first: s0.flying && !s0.motion.animating, focus: s.focus }); }; requestAnimationFrame(f); }));
  ok(fl.first && fl.bad === 0, `no motion during the fly-over (to ${fl.focus}, ${fl.n} flying frames)`);
  s = await landed(P);
  ok(s.motion.machine === s.focus, `pucks follow the machine in view (${s.focus})`);

  // ---- bearing tick on Mixer drive 2; no direction on the motor ----
  await go(P, 'Mixer drive 2'); s = await st(P);
  const gb = s.motion.pucks.find(p => p.name === 'Gearbox'), mm = s.motion.pucks.find(p => p.name === 'Motor');
  ok(gb && gb.bearing, 'Mixer drive 2 gearbox shows the early bearing check tick'); ok(mm && mm.kind === 'pulse' && mm.dir === '', 'its motor has no direction: neutral pulse');
  const notes = await P.evaluate(() => document.getElementById('mNotes').textContent);
  ok(/Gearbox: Early bearing check: impacts about every [\d.]+ ms/.test(notes) && /Motor: Sensor direction not recorded/.test(notes), 'label notes: ' + notes);
  await P.evaluate(() => { [...document.querySelectorAll('.mpk')].find(b => /Gearbox/.test(b.textContent)).click(); }); await P.waitForTimeout(300);
  const det = await P.evaluate(() => document.getElementById('mDetail').textContent);
  ok(/^Gearbox, H, 0\.0\d\d in\/s, OKAY, [A-Z][a-z]{2} \d+, \d{4}/.test(det) && /Early bearing check/.test(det), 'tap a puck: ' + det);
  // wait for the tick to be in one of its pulses for the picture
  await P.waitForTimeout(100); await shot(P, '3-mixer-drive-2-bearing-tick');

  // ---- a machine with no direction at all ----
  await go(P, 'Plant air compressor 2'); s = await st(P);
  ok(s.motion.pucks.every(p => p.dir === ''), 'Plant air compressor 2: no direction on any spot');
  const n2 = await P.evaluate(() => document.getElementById('mNotes').textContent);
  ok(/Sensor direction not recorded/.test(n2), 'it says Sensor direction not recorded');
  const c1 = await pos(); await frames(P, 2); const c2 = await pos();
  ok(c1.every((p, i) => p.at.every((v, k) => Math.abs(v - c2[i].at[k]) < 1e-9)), 'no direction: the pucks pulse in place, they never travel');
  await shot(P, '5-no-direction-plant-air-compressor');

  // ---- a GOOD-only machine and a mic-only machine ----
  await go(P, 'Chilled water pump 1'); s = await st(P);
  ok(s.motion.pucks.length && s.motion.pucks.every(p => p.kind === 'still') && !s.motion.animating, 'GOOD machine: still pucks, nothing moves');
  await go(P, 'Bottle washer motor'); s = await st(P);
  ok(s.motion.pucks.length === 1 && s.motion.pucks[0].kind === 'grey' && !s.motion.animating, 'mic-only machine: one grey puck, no motion');

  // ---- the toggle: Reading motion off shows still arrows ----
  await go(P, 'Cooling tower fan');
  await press('#bMenu'); await P.waitForTimeout(200);
  const btn = await P.evaluate(() => { const b = document.getElementById('vMotion'); return { t: b.textContent, p: b.getAttribute('aria-pressed'), d: b.disabled }; });
  ok(btn.p === 'true' && !btn.d, 'Views and tools has Reading motion, on: ' + btn.t);
  await press('#vMotion'); await press('#mClose'); await P.waitForTimeout(400); s = await st(P);
  await frames(P, 1); const d1 = await pos(); await P.waitForTimeout(600); const d2 = await pos();
  ok(!s.motion.on && s.motion.still && d1.every((p, i) => p.at.every((v, k) => Math.abs(v - d2[i].at[k]) < 1e-9)), 'toggle off: still arrows, nothing moves');
  const t2 = await P.evaluate(() => document.getElementById('mL1').textContent); ok(/shown still/.test(t2), 'label says shown still: ' + t2.slice(0, 70));
  await press('#bMenu'); await P.waitForTimeout(150); await press('#vMotion'); await press('#mClose'); await P.waitForTimeout(300);
  ok((await st(P)).motion.animating, 'toggle on again: it plays');
  // the flat-map fallback, card and arrows still there
  ok(await P.evaluate(() => !document.getElementById('hud').hidden && !!document.getElementById('hNext') && document.getElementById('mFlat').getAttribute('href') === '../sitemap/?flat=1'), 'card, arrows and Flat map unchanged');

  // ---- idle: still after 30 s untouched, a tap plays it again ----
  await P.evaluate(() => window.Ace3D.untouched(31000));
  await P.waitForTimeout(400); s = await st(P);
  const idleTxt = await P.evaluate(() => !document.getElementById('mReplay').hidden);
  ok(s.motion.still && !s.motion.animating && idleTxt, 'after 30 s untouched: still, with "Tap to play again"');
  await press('#mLab'); await P.waitForTimeout(300);
  ok((await st(P)).motion.animating, 'a tap plays it again');

  // ---- slow phone fallback (without ACE_MOTION_KEEP) ----
  await P.context().close();
  const Q = await page(null, false); await sample(Q);
  await open3d(Q);
  const fq = await fps(Q, 4000); s = await st(Q);
  for (let i = 0; i < 60 && fq.raf < 50 && !s.motion.slow; i++) { await Q.waitForTimeout(1000); s = await st(Q); }   // 30 frames at this renderer's rate
  out.push(`  without the test switch: rAF ${fq.raf}/s; fell back to still arrows: ${s.motion.slow}`);
  ok(fq.raf >= 50 ? !s.motion.slow : s.motion.slow && s.motion.still, fq.raf >= 50 ? 'fast enough: keeps moving' : 'frames over 20 ms: falls back to still arrows, and says so');
  if (s.motion.slow) ok(/draws it too slowly/.test(await Q.evaluate(() => document.getElementById('mNotes').textContent)), 'label says it is shown still because the phone is slow');

  // ---- reduced motion ----
  await Q.context().close();
  const R = await page({ reducedMotion: 'reduce' }, true); await sample(R);
  await R.goto(B + 'sitemap/3d.html', { waitUntil: 'domcontentloaded', timeout: 90000 }); await R.waitForTimeout(1500); await enterOrbit(R);
  await R.evaluate(() => window.Ace3D.focusOn('Cooling tower fan')); await R.waitForTimeout(800);
  s = await st(R); const r1 = s.motion.pucks; await R.waitForTimeout(500); const r2 = (await st(R)).motion.pucks;
  ok(s.motion.still && !s.motion.animating && r1.every(p => p.at.some(v => v !== 0)) && r1.every((p, i) => p.at.every((v, k) => Math.abs(v - r2[i].at[k]) < 1e-9)), 'reduced motion: still arrows, no movement');
  ok(await R.evaluate(() => !document.getElementById('mLab').hidden && /shown still/.test(document.getElementById('mL1').textContent) && document.getElementById('vMotion').disabled), 'reduced motion: label says shown still, the toggle is off');
  ok(await R.evaluate(() => [...document.querySelectorAll('.mpk')].some(b => b.classList.contains('still') && getComputedStyle(b.querySelector('.ic')).display !== 'none')), 'reduced motion: level icons show beside the arrows');
  await shot(R, '4-reduced-motion-arrows');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  ok(net.length === 0, 'no network beyond the served app' + (net.length ? ': ' + [...new Set(net)].slice(0, 4).join(' | ') : ''));
  await br.close();
  console.log(out.join('\n')); console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log(out.join('\n')); console.log('ERROR ' + (e.stack || e)); process.exit(1); });
