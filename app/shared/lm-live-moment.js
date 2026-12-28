/* Ace Reliability: the live moment (window.AceLiveMoment). Tap START and START itself opens into the machine, live.
 * Takes the place of AceVibLive.create while a reading records, with the same calls. Needs vib-live.js (its FFT and signal check)
 * and lm-live-moment.css. It only shows: it never changes what is captured, never grades, and shows no level or level color while
 * it records. The level only appears through reveal(), with the grade the page worked out.
 *
 *   const lv = AceLiveMoment.create(host, { mode, seconds, fsG, rpm, sr, label, onStop, onSilence,      as AceVibLive.create, plus:
 *       button      the START button that was tapped: the lens opens exactly where it is. Without it, bottom center.
 *       machine, spot      names for the top line.   sample: true      shows the SAMPLE mark (a label starting with SAMPLE does too)
 *       onBad(key)         once, when 'clip' or 'quiet' has held for 2 s on an unconfirmed input: the page stops and says why
 *       onWrongInput(name) once, about half a second in, when the phone's own microphone answered in sensor mode });
 *   lv.push(ch0, ch1)  lv.progress(f)  lv.setSr(sr)  lv.setInput(label)  lv.signal()  lv.destroy()      as before
 *   await lv.reading()     at the end: shows "Reading it" and resolves once that is on the glass, so heavy work can start
 *   await lv.reveal(r)     after the page graded it: r = { level:0..5, word, value, unit }. The level colour runs round the rim and the
 *                          word lands in the lens (about 1 s; at once with reduced motion). The grade is the page's, never worked out here.
 *   lv.handoff()           { from, trace } for AceResult.show; then lv.destroy() lets the lens go while the trace travels on
 *   lv.scale               'confirmed' | 'unconfirmed' | '' (not known yet).   lv.stats: chunk, draw and frame timings for tests
 *
 * What is drawn, and why it is true:
 *   White wave  how the machine moves, in in/s (the unit the grade uses). Height is a fixed scale: half the lens is 0.5 in/s. A calm
 *               machine is a nearly flat line. If a machine is too strong for the scale it steps to 1, 2.5, 5, 10 and the label says so.
 *   Gray behind the raw signal in g, fixed scale too (2 g and up). Knocks stand out here first.
 *   Mountains   the live spectrum in in/s rms, a new line every half second flowing back, so the 10 seconds build one picture.
 *   Number      in/s rms, 10 to 1000 Hz, over about the last second. Only when the sensor's two channels confirm the scale.
 *   Phone mic   sound only: shape and level in dB, never in/s.
 * Light on the phone: push() only averages 6 samples into 1 in fixed buffers; all drawing is in requestAnimationFrame, 30 a second
 * at most, fewer by itself when the phone is slow, 4 a second with reduced motion.
 */
(function (root) {
  'use strict';
  const FS = { A: 115.6, B: 58.1 }, RATIO = FS.A / FS.B, G_IN = 386.09, TAU = 2 * Math.PI, NF = 4096, HALF = NF >> 1;
  const FULL_V = [.5, 1, 2.5, 5, 10], FULL_S = [.3, .6, 1.5, 3, 6], BAR_S = [.1, .2, .5, 1, 2], FULL_G = [2, 5, 10, 20, 50, 120];   // half lens in/s peak, spectrum top in/s rms, its scale bar, half lens g
  const SILENT_MS = 1000, HOLD_MS = 400, BAD_MS = 2000, RIDGE_S = .5, MIC_LO = -100, MIC_HI = -35;
  const PHONE = /iphone|ipad|built-?in|internal|speakerphone|earpiece|phone mic/i;   // FINDINGS S2: a name like "Default" says nothing
  const ico = d => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  const ICON = { wait: ico('<circle cx="12" cy="12" r="10" stroke-dasharray="4 4"/>'), ok: ico('<circle cx="12" cy="12" r="10"/><path d="m7.5 12.5 3 3 6-6.5"/>'), bad: ico('<circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 16.8v.1"/>') };
  const WORDS = {
    sensor: { open: ['wait', 'Getting ready'], allow: ['wait', 'Tap Allow if your phone asks'], wait: ['wait', 'Checking the signal'], ok: ['ok', 'Signal good. Hold still.'], calm: ['ok', 'Very little movement. Is it running?'],
      quiet: ['bad', 'Almost nothing coming in. Is it running?'],   /* G6: the machine first, then the sensor (the page asks at 2 s) */ clip: ['bad', 'Too strong. The signal is cut off.'], none: ['bad', 'No signal. Is the sensor plugged in?'], phone: ['bad', "This is the phone's microphone, not the sensor."], read: ['wait', 'Reading it'],
      one: ['wait', 'One channel only. Scale not confirmed.'], odd: ['bad', "This doesn't look like the sensor."] },
    mic: { quiet: ['bad', 'Almost no sound. Uncover the bottom of the phone.'], clip: ['bad', 'Too loud. Move the phone back a little.'], none: ['bad', 'No sound is coming in.'], ok: ['ok', 'Hearing it. Hold still.'], wait: ['wait', 'Checking the sound'] } };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, near = (x, y) => Math.abs(x / y - 1) < .12;
  let last = null;

  function create(host, o) {
    o = o || {};
    const L = root.AceVibLive, doc = (host && host.ownerDocument) || document, mic = o.mode === 'mic', seconds = Number(o.seconds) || 10;
    if (!L || !L.fft) throw new Error('AceLiveMoment needs vib-live.js');
    if (last) last.kill();
    const calm = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches), dpr = Math.min(2, root.devicePixelRatio || 1);
    const word = k => (mic && WORDS.mic[k]) || WORDS.sensor[k], sample = !!o.sample || /^SAMPLE/.test(o.label || '');
    const mk = (tag, cls, html) => { const e = doc.createElement(tag); e.className = cls; if (html) e.innerHTML = html; return e; }, text = (e, t) => { if (e.textContent !== t) e.textContent = t; };

    // ---------- the screen ----------
    const el = mk('div', 'lm', '<div class="lm-bg"></div><div class="lm-col"><div class="lm-id"><p class="lm-machine"></p><p class="lm-spot"></p><p class="lm-sample"></p></div>' +
      '<div class="lm-sig"><span class="lm-ico"></span><span class="lm-words"></span></div><div class="lm-spec"><canvas aria-hidden="true"></canvas></div></div>' +
      '<div class="lm-lens" aria-hidden="true"><div class="lm-cap"></div><div class="lm-hole"></div><div class="lm-face"><canvas></canvas><canvas class="lm-turn"></canvas></div></div><div class="lm-row"><span class="lm-num">&nbsp;</span><span class="lm-left"></span></div><p class="lm-hint"></p>' + (typeof o.onStop === 'function' ? '<button type="button" class="lm-stop"><i></i>Stop</button>' : '') + '<p class="lm-sr" role="status"></p>');
    el.tabIndex = -1; el.dataset.mo = 'off'; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Recording');
    const q = s => el.querySelector(s), col = q('.lm-col'), sig = q('.lm-sig'), words = q('.lm-words'), left = q('.lm-left'), lens = q('.lm-lens'), num = q('.lm-num'), row = q('.lm-row'), hint = q('.lm-hint'), stop = q('.lm-stop'), say = q('.lm-sr'), specBox = q('.lm-spec');
    const cS = specBox.firstChild, cW = q('.lm-face canvas'), cT = q('.lm-turn'), gS = cS.getContext('2d'), gW = cW.getContext('2d'); if (!gS || !gW) throw new Error('No canvas');   // the page falls back to the older panel
    text(hint, mic ? 'Sound from the phone mic. It is not vibration.' : 'White is movement. Gray is the raw signal.'); text(q('.lm-machine'), o.machine || (sample ? '' : o.label) || (mic ? 'Listening' : 'Recording')); text(q('.lm-spot'), o.spot || '');
    q('.lm-spot').hidden = !o.spot; q('.lm-sample').hidden = !sample; text(q('.lm-sample'), 'SAMPLE: made-up reading');

    // The lens takes the real button's place, size, cap and collar. Everything else fits around it, so START never moves.
    let D = 0, box = null, kids = null, face = 'sans-serif', ink = '#fff', page = '#000', soft = '#888', head = 0;
    function layout() {
      const vw = root.innerWidth, vh = root.innerHeight, hd = doc.querySelector('.ace-header'), hb = hd && hd.getBoundingClientRect(), css = root.getComputedStyle(doc.documentElement);
      head = hb && hb.height ? hb.bottom : 0; el.style.setProperty('--lm-top', head + 'px');
      const main = doc.querySelector('main') || doc.body, ms = root.getComputedStyle(main), mr = main.getBoundingClientRect(), x0 = Math.max(0, mr.left) + (parseFloat(ms.paddingLeft) || 0), x1 = Math.min(vw, mr.right) - (parseFloat(ms.paddingRight) || 0), pad = Math.max(8, Math.min(16, parseFloat(ms.paddingTop) || 16));
      const b = o.button && o.button.isConnected && o.button.getBoundingClientRect(), round = b && b.width > 90 && near(b.width, b.height), tilt = vw > vh && vh < 520;
      if (!box) box = round ? { x: b.left, y: b.top, d: b.width } : null;   // measured once: the button may be hidden while this shows
      const side = tilt || !!(box && box.x > x0 + (x1 - x0) * .42 && vw >= 700);   // START on the right (a phone on its side, a wide tablet): data on the left
      const short = vh <= 700; let stopH = stop ? Math.max(short ? 52 : vw >= 700 ? 68 : 56, stop.scrollHeight) : 0, safe = parseFloat(css.getPropertyValue('--lm-safe')) || 0, stopTop = vh - safe - (short || side ? 8 : 12) - stopH;
      const rim = 15;   // the steel collar around START is drawn outside the button
      let d, x, y; const maxD = side ? vh - head - 2 * rim - 16 : stopTop - head - 2 * rim - 130;
      d = Math.min(box ? box.d : Math.min(vw * .6, vw >= 700 ? 340 : 230), Math.max(120, maxD));
      x = box ? box.x + (box.d - d) / 2 : side ? x1 - d - rim : (x0 + x1 - d) / 2; y = box ? box.y + (box.d - d) / 2 : stopTop - 52 - rim - d;
      if (box && !side && box.d === d) { const low = y + d + rim + 6; if (low > stopTop && vh - safe - 6 - low >= 48) { stopH = vh - safe - 6 - low; stopTop = low; } }   // START sits low: Stop gives way, not START
      y = clamp(y, head + rim + 8, (side ? vh - 8 : stopTop - 6) - rim - d);
      D = Math.round(d); const px = (e, s) => { for (const k in s) e.style[k] = Math.round(s[k]) + 'px'; };
      px(lens, { left: x, top: y - head, width: D, height: D }); el.style.setProperty('--lm-fs', clamp(D * .078, 14, 30) + 'px');
      if (side) px(col, { left: x0, top: 8, width: x - rim - 20 - x0, height: stopTop - head - 16 }); else px(col, { left: x0, top: pad, width: x1 - x0, height: Math.max(40, y - rim - 8 - head - pad) });
      // the number and the seconds left: right under the lens, or under the signal line where there is no room
      const gap = stopTop - (y + D + rim), under = !side && gap >= 38; if (under) { if (row.parentNode !== el) el.insertBefore(row, stop || say); px(row, { left: x0, top: y + D + rim - head + clamp((gap - 34) / 3, 2, 16), width: x1 - x0 }); }
      else if (row.parentNode !== col) { row.style.cssText = ''; col.insertBefore(row, specBox); }
      const tall = under && gap >= 92; hint.hidden = !tall; if (tall) px(hint, { left: x0, top: y + D + rim - head + 20 + row.offsetHeight, width: x1 - x0 });
      if (stop) px(stop, { left: x0, top: stopTop - head, width: side ? x - rim - 20 - x0 : x1 - x0, height: stopH });
      const rs = root.getComputedStyle(el); ink = rs.color; face = rs.fontFamily || face; page = rs.getPropertyValue('--bg').trim() || '#000'; soft = rs.getPropertyValue('--muted').trim() || '#888';
      cap(d / (box ? box.d : d)); fit([cS, cW, cT]);
      const g = cT.getContext('2d'), R = cT.width / 2; g.clearRect(0, 0, 2 * R, 2 * R); arc(g, R, .22, '#DE2E3D'); kids = null;
    }
    function fit(list) { for (const c of list) { const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; if (c === cS) kids = null; } } specBox.style.visibility = specBox.clientHeight < 72 ? 'hidden' : ''; }
    // seconds left: a thin white line that closes around the red rim. cT is the short red piece that runs round it while it reads.
    let shown = 0; function arc(g, R, f, style) { if (f > 0) { g.strokeStyle = style; g.lineWidth = 4.5 * dpr; g.lineCap = 'round'; g.beginPath(); g.arc(R, R, R - 6.5 * dpr, -Math.PI / 2, -Math.PI / 2 + TAU * f); g.stroke(); g.lineCap = 'butt'; } }

    let capFs = 0; const cap = k => { const c = q('.lm-cap').firstChild; if (c) c.style.fontSize = Math.min(capFs * k, D * .19) + 'px'; };
    function dress() {   // a copy of the real button, so whatever START the page draws is the one that opens
      const b = o.button, box = q('.lm-cap'); if (!b || !b.isConnected || !near(b.offsetWidth, b.offsetHeight)) { box.classList.add('plain'); return; }
      const c = b.cloneNode(true), s = root.getComputedStyle(b); capFs = parseFloat(s.fontSize) || 34; c.removeAttribute('id'); c.disabled = false; c.tabIndex = -1; c.classList.remove('mo-down');
      c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;min-width:0;margin:0;--p:0;padding:0'; for (const k of ['background-color', 'background-image', 'border-radius', 'border', 'box-shadow', 'color', 'font-family', 'font-weight', 'letter-spacing']) c.style.setProperty(k, s.getPropertyValue(k)); box.appendChild(c);
    }
    const others = [];   // nothing behind can be tapped or read out while it records (the tabs would lose the reading)
    function shut() { for (const e of doc.body.children) if (e !== el && !e.inert && !/^(SCRIPT|STYLE|LINK)$/.test(e.tagName)) { e.inert = true; others.push(e); } }
    function free() { others.splice(0).forEach(e => { e.inert = false; }); }

    // ---------- the samples: averaged 6 to 1 for the picture only. The recording itself is the page's. ----------
    let sr = Number(o.sr) || 0, step = 1, fs = 0, len = 0, mask = 0, X = null, LO = null, HI = null, SQ = null, V = null, wpos = 0, two = false, acc = [0, 0], sq = [0, 0], lo = [1, 1], hi = [-1, -1], cnt = 0;
    // The result's rule for "cut off" and "too quiet" (AceVibLive.judge): every raw sample counts, not the averaged ones drawn.
    // cut: samples at full scale per channel, loud: the loudest sample, both since the count started (the end of the settle), like the saved recording.
    const SIG = L.SIG || { clipAt: .985, clipShare: .0005, quietDb: -80 }, cut = [0, 0], loud = [0, 0]; let cutN = 0, counting = false;
    let lastChunk = 0, silent = false, silenceT = 0, silenceSaid = false, watching = true, dead = false, over = false, prog = 0, raf = 0;
    const stats = { chunks: 0, worstChunk: 0, frames: 0, draw: 0, worstDraw: 0, worstGap: 0, first: 0 };
    function alloc() {
      if (!sr) sr = 48000; step = Math.max(1, Math.round(sr / 8000)); fs = sr / step; len = 16384; mask = len - 1; const f = () => [new Float32Array(len), new Float32Array(len)];
      X = f(); LO = f(); HI = f(); SQ = f(); V = new Float32Array(len); wpos = 0;
    }
    function setSr(v) { if (v > 0 && v !== sr) { sr = v; X = null; } }
    function push(d, d2) {
      if (dead || over || !d || !d.length) return;
      const t = root.performance.now();
      lastChunk = t; silent = false; if (watching && !silenceT) silenceT = setTimeout(watch, SILENT_MS + 20);
      if (!X) { alloc(); stats.t0 = t; }
      if (d.length > 2048) coarse = true;   // the old capture (ScriptProcessor) loses sound when the page is busy, so it gets half the drawing
      if (d2 && d2 !== d) two = true; else d2 = d;
      const ca = SIG.clipAt;
      for (let i = 0; i < d.length; i++) {
        const a = d[i], b = d2[i], x = a < 0 ? -a : a, y = b < 0 ? -b : b; acc[0] += a; acc[1] += b; sq[0] += a * a; sq[1] += b * b;
        if (x >= ca) cut[0]++; if (y >= ca) cut[1]++; if (x > loud[0]) loud[0] = x; if (y > loud[1]) loud[1] = y;
        if (a < lo[0]) lo[0] = a; if (a > hi[0]) hi[0] = a; if (b < lo[1]) lo[1] = b; if (b > hi[1]) hi[1] = b;
        if (++cnt === step) { const p = wpos & mask; X[0][p] = acc[0] / step; X[1][p] = acc[1] / step; SQ[0][p] = sq[0] / step; SQ[1][p] = sq[1] / step; LO[0][p] = lo[0]; LO[1][p] = lo[1]; HI[0][p] = hi[0]; HI[1][p] = hi[1]; wpos++; acc[0] = acc[1] = sq[0] = sq[1] = cnt = 0; lo[0] = lo[1] = 9; hi[0] = hi[1] = -9; }
      }
      cutN += d.length;
      stats.chunks++; const ms = root.performance.now() - t; if (ms > stats.worstChunk) stats.worstChunk = ms;
    }
    function watch() {
      silenceT = 0; if (dead || over || !watching) return;
      const gap = root.performance.now() - lastChunk; if (gap < SILENT_MS) { silenceT = setTimeout(watch, SILENT_MS - gap + 20); return; }
      silent = true; setState('none');
      if (!silenceSaid && typeof o.onSilence === 'function') { silenceSaid = true; try { o.onSilence(); } catch (e) { /* the page decides */ } }
    }

    // ---------- which channel is the sensor, and is its scale confirmed (as AceVib.pickChannel does on the whole recording) ----------
    let coarse = false, use = 0, gFs = Number(o.fsG) || FS.A, scale = '', phone = '', wrongSaid = false, badSaid = false;
    function level(c, n) { let pk = 0, m = 0, s = 0; const x = X[c], h = HI[c], l = LO[c], a = wpos - n; for (let i = a; i < wpos; i++) { const p = i & mask, v = Math.max(h[p], -l[p]); if (v > pk) pk = v; m += x[p]; } m /= n || 1; for (let i = a; i < wpos; i++) { const v = x[i & mask] - m; s += v * v; } return { pk, rms: Math.sqrt(s / (n || 1)) }; }
    function choose() {
      const n = Math.min(wpos, Math.round(fs / 2)), a = level(0, n), b = two ? level(1, n) : a;
      if (!mic && two && a.rms > 0 && b.rms > 0) {
        const r = b.rms / a.rms, fine = near(r, RATIO) ? 1 : near(r, 1 / RATIO) ? 0 : -1;
        if (fine >= 0) { scale = 'confirmed'; const f = fine ? b : a; use = f.pk < .98 && loud[fine] < .98 ? fine : 1 - fine; gFs = use === fine ? FS.B : FS.A; }   // B, unless it has been cut off anywhere so far (as pickChannel on the whole recording)
      }
      if (!scale && wpos > fs * .5) scale = 'unconfirmed';
    }
    // the raw, full-band rms of a channel over the last n points (the drawn samples are averaged, which hides a high whine)
    function rawRms(c, n) { let m = 0, e = 0; const x = X[c], q2 = SQ[c], a = wpos - n; for (let i = a; i < wpos; i++) { const p = i & mask; m += x[p]; e += q2[p]; } n = n || 1; m /= n; return Math.sqrt(Math.max(0, e / n - m * m)); }
    function check() {
      const n = Math.min(wpos, Math.round(fs / 4)), N = Math.max(1, cutN), share = two && !mic && scale !== 'confirmed' ? Math.max(cut[0], cut[1]) / N : cut[use] / N, db = 20 * Math.log10(Math.max(rawRms(use, n), 1e-10)), md = mic ? 'mic' : 'sensor';
      return (L.judge ? L.judge(share, db, md) : L.check(share > SIG.clipShare ? 1 : 0, db, md)).key;
    }
    function signal() { if (dead || silent || !X || !wpos) return 'none'; try { return check(); } catch (e) { return 'none'; } }
    // A confirmed sensor that hears next to nothing is a calm or a stopped machine, not a bad plug: the page asks about that at the end.
    let state = '', cand = '', candAt = 0, since = 0;
    function setState(k, now) {
      if (state === k) return; state = k; since = now || root.performance.now();
      const w = word(k); sig.classList.toggle('bad', w[0] === 'bad'); q('.lm-ico').innerHTML = ICON[w[0]]; text(words, w[1]);
      if (k !== 'open') text(say, k === 'wait' ? 'Recording, ' + seconds + ' seconds. ' + w[1] : w[1]);
    }
    function judge(now) {
      let k = silent ? 'none' : phone && scale !== 'confirmed' ? 'phone' : check(); if (k === 'quiet' && scale === 'confirmed') k = 'calm';
      // Sensor mode, a good level, but the sensor's two channels in their 1.99 ratio never came (FINDINGS S5): never "Signal good. Hold
      // still." One channel can still be the sensor (scale not confirmed); two that don't match are not. Whatever the input's name.
      if (k === 'ok' && !mic && scale === 'unconfirmed') k = two ? 'odd' : 'one';
      if (k !== cand) { cand = k; candAt = now; }
      if (state === 'wait' || state === 'open' || state === 'allow' ? wpos > fs / 4 : k === 'none' || now - candAt > HOLD_MS) { if (!stats.first && k === 'ok') stats.first = now - stats.t0; setState(k, now); }
      const call = (f, a) => { if (typeof f === 'function') try { f(a); } catch (e) { /* the page decides */ } };
      if (state === 'phone' && !wrongSaid && wpos > fs / 2) { wrongSaid = true; call(o.onWrongInput, phone); }
      else if ((state === 'clip' || state === 'quiet') && !badSaid && prog > 0 && now - since > BAD_MS) { badSaid = true; call(o.onBad, state); }
    }
    function setInput(label) { if (!dead && !mic && PHONE.test(String(label || ''))) phone = String(label); }

    // ---------- movement: g to in/s, for the wave ----------
    let vAt = 0, dc = 0, v1 = 0, v2 = 0;
    function integrate() {
      const x = X[use], k = gFs * G_IN / fs, a = TAU * 2 / fs; if (wpos - vAt > len) vAt = wpos - len;
      for (; vAt < wpos; vAt++) { const p = vAt & mask, s = x[p]; dc += (s - dc) * a; v1 += (s - dc) * k; v1 -= v1 * a; v2 += (v1 - v2) * a; V[p] = v1 - v2; }
    }

    // ---------- spectrum: 4096 points of the averaged samples (about half a second), ten times a second ----------
    const re = new Float64Array(NF), im = new Float64Array(NF), hann = new Float64Array(NF), P = new Float64Array(HALF), wide = new Float64Array(HALF);
    let top = 500, NP = 0, now1 = null, to1 = null, ridges = [], ridgeAt = 0, specAt = 0, live = 0, primed = 0, peakHz = 0;
    for (let i = 0; i < NF; i++) hann[i] = .5 - .5 * Math.cos(TAU * i / NF);
    function spectrum() {
      const n = Math.min(wpos, NF); if (n < fs * .12) return; const x = X[use], a = wpos - n, k0 = NF / n; let m = 0, ws = 0, w2 = 0;
      for (let i = 0; i < n; i++) m += x[(a + i) & mask]; m /= n; re.fill(0); im.fill(0);
      for (let i = 0; i < n; i++) { const w = n === NF ? hann[i] : hann[Math.floor(i * k0)]; ws += w; w2 += w * w; re[i] = (x[(a + i) & mask] - m) * w; }
      L.fft(re, im); const df = fs / NF; top = mic ? Math.min(4000, fs / 2) : L.viewTop(o.rpm, sr); if (!NP) { NP = Math.min(180, Math.floor(HALF * top / (fs / 2))); now1 = new Float32Array(NP); to1 = new Float32Array(NP); }
      const kept = prog > 0 && ++primed > 4, al = primed < 14 ? 1 / Math.max(1, primed - 4) : .1; let sum = 0, best = 0; peakHz = 0;
      for (let k = 1; k < HALF; k++) { const p = re[k] * re[k] + im[k] * im[k], f = k * df, u = mic ? 1 : gFs * G_IN / (TAU * f); P[k] = Math.sqrt(2 * p) / ws * u;   // rms of a line
        if (!mic && f >= 10 && f <= 1000) { const e = 2 * p / (n * w2) * u * u; wide[k] = kept ? wide[k] + (e - wide[k]) * al : 0; sum += wide[k]; }
        if (!mic && f > 5 && f < 200 && P[k] > best) { best = P[k]; peakHz = f; } }
      live = kept && primed > 6 ? Math.sqrt(sum) : 0;
      const per = top / df / NP; for (let i = 0; i < NP; i++) { const c = (i + .5) * per; let v = 0; for (let k = Math.max(mic ? 3 : Math.ceil(5 / df), Math.floor(c - per / 2)); k <= c + per / 2; k++) if (P[k] > v) v = P[k];
        to1[i] = mic ? clamp((20 * Math.log10(Math.max(v, 1e-9)) - MIC_LO) / (MIC_HI - MIC_LO), 0, 1) : v; }
    }

    // ---------- drawing ----------
    let rng = 0, rngG = 0, sv = FULL_V[0], ss = FULL_S[0], sg = FULL_G[0], overV = 0, overG = 0, view = -1, tmpl = new Float32Array(64), have = false, wPk = 0;
    // Like a strobe light: find the newest stretch that looks like the one just drawn, then let it slide half a turn a second.
    function strobe(dt) {
      const f = !mic && o.rpm > 0 && o.rpm < 12000 ? o.rpm / 60 : peakHz || 30, turn = fs / f, w = Math.round(mic ? fs * .06 : clamp(turn * 5, fs * .08, fs * .4)), hunt = Math.round(clamp(turn * 1.15, 40, fs * .15)), src = mic ? X[use] : V;
      const slide = calm || mic ? 0 : dt * .5 * turn, end = wpos - w - 2 - Math.ceil(slide); if (end - hunt < Math.max(0, wpos - len + 4)) return null;
      let at = end; const g = w / 64;
      if (have) { let best = -1e30; for (let s = end - hunt; s <= end; s += 2) { let c = 0; for (let i = 0; i < 64; i += 2) c += src[(s + Math.floor(i * g)) & mask] * tmpl[i]; if (c > best) { best = c; at = s; } } }
      const s = at + slide, si = Math.floor(s); for (let i = 0; i < 64; i++) tmpl[i] = src[(si + Math.floor(i * g)) & mask]; have = true; return { s, w };
    }
    function grid(g, x0, x1, y) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); }
    let kept = null;   // the last wave drawn, for the hand-off
    function wave(dt) {
      const S = cW.width, R = S / 2, r = R - 13 * dpr, g = gW; g.clearRect(0, 0, S, S); arc(g, R, shown, '#fff'); g.save(); g.beginPath(); g.arc(R, R, r, 0, TAU); g.clip();
      g.lineWidth = dpr; g.strokeStyle = '#3A3B3F'; grid(g, 0, S, R);
      const good = state === 'ok' || state === 'calm', mark = !mic && good && scale === 'confirmed' ? FULL_V[rng] / 2 : 0, my = mark / sv * r;
      const z = X && strobe(dt); if (!z) { g.strokeStyle = '#fff'; g.lineWidth = 2.5 * dpr; grid(g, R - r, R + r, R); g.restore(); return; }
      const x0 = R - r, wd = 2 * r, si = Math.floor(z.s), fr = z.s - si, bad = state === 'clip' || state === 'none' || state === 'phone' || state === 'quiet', src = mic ? X[use] : V; let pk = 1e-9;
      for (let i = 0; i < z.w; i++) { const a = Math.abs(src[(si + i) & mask]); if (a > pk) pk = a; } wPk = pk;
      let k;
      if (mic) k = r * clamp(.06 + .8 * (20 * Math.log10(pk) + 66) / 60, .02, .86) / pk;   // sound: height follows the level in dB on a fixed scale
      else {
        if (pk > FULL_V[rng] * .97 && rng < FULL_V.length - 1) { overV += dt; if (overV > .25) { rng++; overV = 0; } } else overV = 0;
        sv += (FULL_V[rng] - sv) * Math.min(1, dt * 9); ss = Math.abs(FULL_S[rng] - ss) < .01 * ss ? FULL_S[rng] : ss + (FULL_S[rng] - ss) * Math.min(1, dt * 9); k = r / sv;
        // raw signal behind: one stroke from low to high for each step across
        const h = HI[use], l = LO[use], m = dc, cols = Math.floor(wd / (1.5 * dpr)), per = z.w / cols; let gp = 0; g.strokeStyle = '#85878E'; g.lineWidth = 1.5 * dpr; g.beginPath();
        for (let c = 0; c < cols; c++) { let a = 9, b = -9; for (let i = Math.floor(c * per), e = Math.max(i + 1, Math.floor((c + 1) * per)); i < e; i++) { const p = (si + i) & mask; if (l[p] < a) a = l[p]; if (h[p] > b) b = h[p]; } a = (a - m) * gFs; b = (b - m) * gFs; if (b > gp) gp = b; if (-a > gp) gp = -a;
          const x = x0 + (c + .5) * 1.5 * dpr; g.moveTo(x, R - b / sg * r); g.lineTo(x, R - a / sg * r + .5); } g.stroke();
        if (gp > FULL_G[rngG] && rngG < FULL_G.length - 1) { overG += dt; if (overG > .25) { rngG++; overG = 0; } } else overG = 0; sg += (FULL_G[rngG] - sg) * Math.min(1, dt * 9);
      }
      const st = Math.max(1, Math.floor(z.w / (wd / dpr / 1.2))); g.beginPath(); for (let i = 0; i <= z.w; i += st) { const x = x0 + (i - fr) / z.w * wd, y = R - src[(si + i) & mask] * k; i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.lineJoin = 'round'; g.strokeStyle = '#121212'; g.lineWidth = 6 * dpr; if (!mic) g.stroke(); g.strokeStyle = bad ? '#8C8E94' : '#fff'; g.lineWidth = Math.max(2.5, D / 90) * dpr; g.stroke();
      if (mark) { g.strokeStyle = '#5A5C62'; g.lineWidth = dpr; g.setLineDash([2 * dpr, 4 * dpr]); grid(g, 0, S, R - my); grid(g, 0, S, R + my); g.setLineDash([]);   // the lens scale, written on its own line
        g.font = '600 ' + Math.max(12, D * .056) * dpr + 'px ' + face; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineWidth = 5 * dpr; g.strokeStyle = '#121212'; const s = '\u00b1 ' + mark + ' in/s', ty = R - r * .76; g.strokeText(s, R, ty); g.fillStyle = '#C9CACD'; g.fillText(s, R, ty); }
      g.restore();
      kept = { src, si, w: z.w, k, st, fr };
    }
    function mountains(dt, now) {
      const g = gS, w = cS.width, h = cS.height; if (h < 60 * dpr || !w) return; g.clearRect(0, 0, w, h);
      const fpx = 13 * dpr, axis = 23 * dpr, base = h - axis, room = base - 4 * dpr, low = room < 95 * dpr, per = low ? 1 : RIDGE_S, n = Math.round(seconds / per), gap = Math.max(1, Math.round(room * (low ? .3 : .44) / n)), back = gap * n, amp = room * (low ? .8 : .62), lean = Math.max(1, Math.round(w * .13 / n)) * n, wd = w - lean, X1 = f => f / top * wd;
      const slow = calm ? 1 : Math.min(1, dt * 11), full = mic ? 1 : ss;
      if (NP) { for (let i = 0; i < NP; i++) now1[i] += (to1[i] - now1[i]) * (to1[i] > now1[i] ? Math.min(1, slow * 1.6) : slow); }
      const el0 = prog * seconds; if (NP && prog > 0 && !over && el0 - ridgeAt >= per) { ridgeAt = Math.floor(el0 / per) * per; ridges.push({ t: ridgeAt, y: Float32Array.from(now1) }); if (ridges.length > n) ridges.shift(); }
      // each line hides what is behind it; older ones sit higher, further right and fainter
      let G = g; const line = (y, age, style, lw) => { const y0 = base - age * gap, x0 = age / n * lean; G.beginPath(); G.moveTo(x0, y0); for (let i = 0; i < NP; i++) G.lineTo(x0 + (i + .5) / NP * wd, y0 - Math.min(1.02, y[i] / full) * amp); G.lineTo(x0 + wd, y0); G.fillStyle = page; G.fill(); G.strokeStyle = style; G.lineWidth = lw * dpr; G.lineJoin = 'round'; G.stroke(); };
      const f1 = !mic && o.rpm > 0 ? o.rpm / 60 : 0; g.font = '600 ' + fpx + 'px ' + face; g.textBaseline = 'alphabetic'; g.lineWidth = dpr;
      if (!over) { g.strokeStyle = mix(0); g.beginPath(); g.moveTo(0, base); g.lineTo(lean, base - back); g.lineTo(w, base - back); g.lineTo(wd, base); g.closePath(); g.stroke(); }   // the floor the ten seconds fill
      if (NP) {   // finished lines all move back together: one picture that slides, and gets one new line each half second
        if (ridges.length && (!kids || kids.n !== ridgeAt || kids.full !== full)) {
          const old = kids && kids.full === full && kids.n === ridgeAt - per ? kids : null, sheet = c => { c = c || doc.createElement('canvas'); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } G = c.getContext('2d'); G.clearRect(0, 0, w, h); return c; };
          const c = sheet(old ? kids.spare : kids && kids.spare);
          if (old) { G.globalAlpha = .93; G.drawImage(old.c, lean / n, -gap); G.globalAlpha = 1; line(ridges[ridges.length - 1].y, 0, mix(1), 1.25); }
          else for (const q of ridges) { const age = (ridgeAt - q.t) / per; G.globalAlpha = Math.pow(.93, age); if (age <= n) line(q.y, age, mix(1), 1.25); G.globalAlpha = 1; }
          G = g; kids = { c, spare: kids && kids.c, n: ridgeAt, full: full };
        }
        if (kids) { const f = clamp((el0 - kids.n) / per, 0, 1); g.drawImage(kids.c, f * lean / n, -f * gap); }
        line(now1, 0, ink, 2.25); }
      // running speed, where the nameplate says it is
      if (f1 && f1 < top) { g.strokeStyle = ink; g.lineWidth = 2 * dpr; g.beginPath(); g.moveTo(X1(f1), base + dpr); g.lineTo(X1(f1), base + 6 * dpr); g.stroke(); }
      g.fillStyle = soft; g.textAlign = 'left'; const y = h - 5 * dpr; let from = 0;
      if (f1 && f1 < top) { const lx = Math.max(0, X1(f1) - g.measureText('Running speed').width * .22); g.fillStyle = ink; g.fillText('Running speed', lx, y); from = lx + g.measureText('Running speed').width; g.fillStyle = soft; } else { g.fillText('0', 0, y); from = 12 * dpr; }
      g.textAlign = 'right'; const end = Math.round(top).toLocaleString('en-US') + ' Hz'; if (wd - g.measureText(end).width > from + 12 * dpr) g.fillText(end, wd, y);
      // the scale bar, like the one on a map: this tall is this much
      if (!mic && scale === 'confirmed') { const b = BAR_S[rng], bh = b / full * amp, bx = w - 5 * dpr, by = base - back - bh - 8 * dpr; g.strokeStyle = soft; g.lineWidth = 1.5 * dpr; g.beginPath(); g.moveTo(bx - 4 * dpr, by); g.lineTo(bx + 4 * dpr, by); g.moveTo(bx, by); g.lineTo(bx, by + bh); g.moveTo(bx - 4 * dpr, by + bh); g.lineTo(bx + 4 * dpr, by + bh); g.stroke(); g.fillText(b + ' in/s', bx - 9 * dpr, by + bh / 2 + 4 * dpr); }
    }
    let inkRgb = null; function mix(a) { if (!inkRgb) { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(ink) || [0, 255, 255, 255]; inkRgb = m[1] + ',' + m[2] + ',' + m[3]; } return 'rgba(' + inkRgb + ',' + (.16 + .56 * a * a).toFixed(3) + ')'; }

    // ---------- the frame ----------
    let fresh = false, lastDraw = 0, every = calm ? 250 : 1000 / 30, cost = 0, numAt = 0, openAt = root.performance.now();
    function frame(now) {
      if (dead || over) return; raf = root.requestAnimationFrame(frame);
      if (now - lastDraw < every - 5) return;
      const dt = clamp((now - (lastDraw || now)) / 1000, 0, .3); if (lastDraw && now - lastDraw > stats.worstGap) stats.worstGap = now - lastDraw; lastDraw = now; const t = root.performance.now();
      try {
        if (X && wpos > 8) { choose(); integrate(); judge(now); if (now - specAt > 95 && !fresh) { specAt = now; spectrum(); } }
        else if (now - openAt > 900) setState('allow', now);
        const r0 = ridgeAt; wave(dt); mountains(dt, now); fresh = ridgeAt !== r0 && every < 60;   // the two heavier steps never share a frame
        if (now - numAt > 400) { numAt = now; numbers(); fit([cS]); }   // large text can wrap later and change the room there is
      } catch (e) { stats.error = String(e && e.message || e); /* a drawing problem never stops a reading */ }
      const ms = root.performance.now() - t; stats.frames++; stats.draw += ms; if (ms > stats.worstDraw) stats.worstDraw = ms;
      cost = cost ? cost * .9 + ms * .1 : ms; if (!calm) every = cost > 22 ? 100 : cost > 11 || coarse ? 1000 / 15 : 1000 / 30;   // a slow phone draws less often, so the audio always comes first
    }
    function numbers() {
      const good = state === 'ok' || state === 'calm' || state === 'one';
      if (mic) { const s = wpos ? level(use, Math.min(wpos, Math.round(fs / 2))) : null; num.innerHTML = s && good ? Math.round(20 * Math.log10(Math.max(s.rms, 1e-9))).toString().replace('-', '\u2212') + ' dB <small>sound level</small>' : '&nbsp;'; return; }
      num.innerHTML = !good ? '&nbsp;' : scale === 'confirmed' ? (live ? live.toFixed(2) + ' in/s <small>rms, live</small>' : '&nbsp;') : scale ? '<small>Scale not confirmed</small>' : '&nbsp;';
    }
    function progress(f) {
      if (dead || over) return; prog = clamp(Number(f) || 0, 0, 1);
      if (prog > 0 && !counting) { counting = true; cut[0] = cut[1] = cutN = 0; loud[0] = loud[1] = 0; }   // the settle is over: count as the recording does
      if (prog >= 1) { watching = false; clearTimeout(silenceT); silenceT = 0; }
      shown = prog;
      const s = prog > 0 ? Math.max(1, Math.ceil(seconds * (1 - prog))) + ' s left' : ''; if (left.textContent !== s) { left.textContent = s; if (s === '5 s left') text(say, '5 seconds left'); }
    }

    // ---------- the end ----------
    function settle() { over = true; watching = false; clearTimeout(silenceT); silenceT = 0; root.cancelAnimationFrame(raf); }
    function reading() {
      if (dead) return Promise.resolve(); settle(); shown = 1; try { if (X) integrate(); wave(0); } catch (e) { /* only the picture */ } text(left, ''); num.innerHTML = '&nbsp;'; setState('read'); sig.classList.remove('bad'); el.classList.add('read');
      return new Promise(ok => { let done = false; const go = () => { if (!done) { done = true; ok(); } }; root.requestAnimationFrame(() => setTimeout(go, 0)); setTimeout(go, 250); });
    }
    // The grade lands on the lens (after the page has graded, unchanged): the wave settles back, the level colour runs round the rim,
    // then the word comes up in the middle and the number under the lens. About 1 s at about 30 frames a second; with reduced motion
    // the end state shows at once. Resolves when it is done, so the page then shows its result screen.
    let graded = false;
    function reveal(r) {
      if (dead || graded) return Promise.resolve(); graded = true; settle(); r = r || {};
      const n = clamp(Math.round(Number(r.level) || 0), 0, 5), cs = root.getComputedStyle(doc.documentElement), col = (cs.getPropertyValue('--lv' + n) || '').trim() || '#6B6D70';
      const word = String(r.word || (n ? '' : 'NOT GRADED')), val = Number(r.value), hasVal = r.value != null && isFinite(val);
      const tag = mk('div', 'lm-grade'); tag.innerHTML = '<b></b>'; text(tag.firstChild, word); tag.firstChild.style.fontSize = clamp(D * (word.length > 8 ? .13 : .16), 18, 64) + 'px'; q('.lm-face').appendChild(tag);
      num.innerHTML = hasVal ? val.toFixed(3) + ' <small>' + String(r.unit || 'in/s rms').replace(/[<>&]/g, '') + '</small>' : '&nbsp;'; text(left, '');
      el.classList.remove('read'); el.classList.add('graded'); el.style.setProperty('--lm-lv', col); sig.classList.remove('bad'); q('.lm-ico').innerHTML = ICON.ok; text(words, n ? 'Done' : 'Not graded');
      text(say, word + (hasVal ? ', ' + val.toFixed(3) + ' ' + (r.unit || 'in/s rms') : ''));
      const g = cT.getContext('2d'), R = cT.width / 2, ring = 13 * dpr, DUR = 620, HOLD = calm ? 350 : 420;
      const rim = f => { g.clearRect(0, 0, 2 * R, 2 * R); if (f <= 0) return; g.strokeStyle = col; g.lineWidth = ring; g.lineCap = f < 1 ? 'round' : 'butt'; g.beginPath(); g.arc(R, R, R - ring / 2, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, f)); g.stroke(); };
      return new Promise(ok => {
        if (calm) { rim(1); tag.classList.add('on'); setTimeout(ok, HOLD); return; }
        const t0 = root.performance.now(); let lastF = 0, wordOn = false;
        const step = now => { if (dead) return ok(); const t = now - t0;
          if (now - lastF >= 28 || t >= DUR) { lastF = now; const f = clamp((t - 120) / (DUR - 120), 0, 1); rim(1 - Math.pow(1 - f, 3)); }   // ease out
          if (!wordOn && t > DUR * .55) { wordOn = true; tag.classList.add('on'); }
          if (t < DUR) root.requestAnimationFrame(step); else { rim(1); setTimeout(ok, HOLD); } };
        root.requestAnimationFrame(step); setTimeout(() => { rim(1); tag.classList.add('on'); }, DUR + 200);   // a stalled frame loop still lands
      });
    }
    let gone = false;
    function handoff() {   // the trace the person was watching, as its own picture, for the result to settle
      const r = lens.getBoundingClientRect(), hole = 13, d = r.width - 2 * hole, H = Math.round(d * .9), c = doc.createElement('canvas'); c.width = d * dpr; c.height = H * dpr; c.className = 'lm-trace'; const g = c.getContext('2d'); try { if (kept && g) {
        const { src, si, w, k, st, fr } = kept; g.beginPath(); g.arc(c.width / 2, c.height / 2, c.width / 2, 0, TAU); g.clip(); g.beginPath(); for (let i = 0; i <= w; i += st) { const x = (i - fr) / w * c.width, y = c.height / 2 - src[(si + i) & mask] * k; i ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.lineWidth = Math.max(2.5, D / 90) * dpr; g.stroke();
        const f = g.createLinearGradient(0, 0, c.width, 0); f.addColorStop(.03, '#0000'); f.addColorStop(.16, '#000'); f.addColorStop(.84, '#000'); f.addColorStop(.97, '#0000'); g.globalCompositeOperation = 'destination-in'; g.fillStyle = f; g.fillRect(0, 0, c.width, c.height); } } catch (e) { /* only the picture: the reading is never lost to it */ }   // soft ends, so no cut pieces travel with it
      gone = true; free(); return { from: { left: r.left + hole, top: r.top + (r.height - H) / 2, width: d, height: H }, trace: c };
    }
    function kill() { dead = true; settle(); free(); root.removeEventListener('resize', onSize); if (el.parentNode) el.remove(); X = LO = HI = SQ = V = kept = kids = null; ridges = []; if (last === api) last = null; }
    function destroy() {
      if (dead) return; const back = !gone; dead = true; settle(); free(); el.setAttribute('aria-hidden', 'true');
      if (back) { gW.clearRect(0, 0, cW.width, cW.height); el.classList.remove('on', 'read'); el.classList.add('off'); } else { gW.clearRect(0, 0, cW.width, cW.height); el.classList.add('done'); }
      setTimeout(kill, calm ? 0 : back ? 250 : 190);
    }
    const onSize = () => { if (!dead) { const b = o.button && o.button.getBoundingClientRect(); if (b && b.width) box = null; else if (box) box = { x: (root.innerWidth - box.d) / 2, y: 1e5, d: box.d }; layout(); } };

    const api = { el, push, progress, setSr, setInput, signal, reading, reveal, handoff, destroy, kill, stats, draw: () => {}, get scale() { return scale; }, get mode() { return mic ? 'mic' : 'sensor'; } };
    last = api; dress(); doc.body.appendChild(el); layout(); setState('open'); shut();
    if (stop) stop.onclick = () => { if (!dead && !over) o.onStop(); };
    root.addEventListener('resize', onSize); try { el.focus({ preventScroll: true }); } catch (e) { /* a help, not a need */ }
    void el.offsetWidth; el.classList.add('on'); raf = root.requestAnimationFrame(frame);
    return api;
  }
  root.AceLiveMoment = { create };
})(window);
