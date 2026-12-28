/* Ace Reliability: the last half second of a reading turning into its answer, the answer screen, the whole machine answer
   and the details under it (window.AceResult). Plain script, no dependencies.
   Shows what the page worked out; it never works out, changes or guesses a level, a number or a cause.

     const h = AceResult.show(host, { level, word, machine, spot, value, unit, line, prevLevel, prevWhen, why, nextLabel, onNext, mode, sample })
       level      1 to 5. 0 is NO READING: gray, no ladder. Then line says why and todo says the one thing to do.
       value      number or text, shown as given (0.224 or '0.224'). Leave it out for a phone mic reading: no in/s number is shown.
       line       one plain sentence: what it means. prevLevel, prevWhen ('Nov 22' or a time in ms): left out when not known.
       todo, note, why   optional: a second, quieter sentence; one short warning about this reading; longer text under the action.
       alarm      optional: one sentence that must be seen (the reading was NOT SAVED). White on red, at the top of the card, said at once.
       altLabel, onAlt   optional quieter second button. callLabel, callHref, onCall: the white Call button inside the card.
       impacts    true when the page heard sharp, repeating hits at a low level: marks the card and changes the line.
       wave, sr, from    optional: the recording's own samples, its sample rate, and the live trace's getBoundingClientRect(), so the
                         trace the person was just watching is the one that settles. Without them the three wave line is used.
     h.skip() ends the motion, h.destroy() removes everything, h.done resolves when it is still.  AceResult.TOTAL = 560 ms.

     AceResult.actions({ level, impacts, step, send, call })   the settled button order for a level, to spread into show(). Each is [label, fn].
     AceResult.machine(host, {...as show, spots: [{ name, level, value, unit, mode, worst }] })   the whole machine: rows of spots, no ladder.
     AceResult.details(host, { found, looks, also, check, safe, trend, data })   what sits under the fold. See README.

   The motion is transform and opacity only (Web Animations), so it stays smooth while the page is still busy saving. The finished
   screen is the resting state, so a skip, reduced motion or an old browser simply shows it. */
(function (root) {
  'use strict';
  const TOTAL = 560, WAVE_H = 96, EASE = 'cubic-bezier(.2,.8,.2,1)', CALM = 'cubic-bezier(.45,0,.25,1)';
  const WORD = ['NO READING', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const SHAPE = ['<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="4 3"/>',
    '<circle cx="12" cy="12" r="10"/>', '<rect x="2.5" y="2.5" width="19" height="19" rx="5"/>', '<path d="M12 2.2 22.8 21H1.2z"/>', '<path d="M12 .8 23.2 12 12 23.2.8 12z"/>',
    '<path d="M7.6 1.5h8.8l6.1 6.1v8.8l-6.1 6.1H7.6l-6.1-6.1V7.6z"/>'];
  const ARROW = { up: 'M12 20V5M5.5 11.5 12 5l6.5 6.5', down: 'M12 4v15M5.5 12.5 12 19l6.5-6.5', same: 'M4 9h16M4 15h16', hits: 'M1.5 14H5l1.7-9.5L9.5 20l1.5-6h2.5l1.7-9.5L18 20l1.5-6h3' };
  const HITS = 'Level is fine, but there are sharp, repeating hits. Send it to Ace.';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const whole = t => String(t).split(/(?<=\.)\s+/).map(x => '<span>' + esc(x) + '</span>').join(' ');   // each sentence keeps together when there is room
  const svg = (d, extra) => '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" ' + (extra || 'fill="currentColor"') + '>' + d + '</svg>';
  function shape(n, px) {   // the icon set's level shape when it is loaded, ours until then
    try { if (root.AceIcons && root.AceIcons.svg) { const s = root.AceIcons.svg('lv' + n, { size: px || 26 }); if (s) return typeof s === 'string' ? s : s.outerHTML; } } catch (e) { /* use ours */ }
    return svg(SHAPE[n]);
  }
  const stroke = k => svg('<path d="' + ARROW[k] + '"/>', 'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"');
  function icon(name) { try { if (root.AceIcons && root.AceIcons.has && root.AceIcons.has(name)) return root.AceIcons.svg(name, { size: 24 }); } catch (e) { /* ours */ }
    return svg('<path d="M6.5 2.5 10 3l1.200 4.700-2.300 1.900a13 13 0 0 0 5.500 5.500l1.900-2.300L21 14l.5 3.500c0 2-1.600 4-3.600 4C9.800 21.500 2.500 14.200 2.500 6.1c0-2 2-3.600 4-3.600z"/>'); }
  const day = v => typeof v === 'number' ? new Date(v).toDateString() === new Date().toDateString() ? 'earlier today' : new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : String(v || '');
  const calm = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let current = null;

  function changeText(n, prev, when) {
    if (!prev || !n) return null;
    const today = when === 'earlier today', d = when ? ', ' + when : '', on = today ? ' ' + when : when ? ' on ' + when : '';
    if (prev === n) return { k: 'same', t: 'Same as ' + (today ? when : 'last time' + d) + '.' };
    return n > prev ? { k: 'up', t: 'Worse. It was ' + WORD[prev] + (on || ' last time') + '.' } : { k: 'down', t: 'Better. It was ' + WORD[prev] + (on || ' last time') + '.' };
  }

  function show(host, o) {
    o = o || {};
    if (current) current.destroy();
    const doc = host.ownerDocument, n = Math.max(0, Math.min(5, Math.round(Number(o.level)) || 0)), mic = o.mode === 'mic';
    const prev = Math.max(0, Math.min(5, Math.round(Number(o.prevLevel)) || 0)), when = day(o.prevWhen), chg = changeText(n, prev, when);
    const word = String(o.word || WORD[n]), hasVal = o.value != null && o.value !== '' && !mic, unit = o.unit || '', spots = Array.isArray(o.spots) ? o.spots : null;
    const hits = !!o.impacts && n > 0 && n < 3, line = hits ? o.hitsLine || HITS : o.line, call = o.callLabel && (o.callHref || o.onCall);
    const rung = i => '<div class="rs-rung ' + (n && i < n ? 'rs-dn' : 'rs-up') + (i === prev ? ' rs-was' : '') + '" data-lv="' + i + '" aria-hidden="true">' + shape(i, 18) + '<span>' + WORD[i] + '</span>' + (i === prev ? '<span class="rs-tag">Last time</span>' : '') + '</div>';
    const field = '<div class="rs-field" data-lv="' + n + '"><i class="rs-bg"></i><div class="rs-top rs-in">' + (n ? '<span class="rs-pos">' + shape(n) + n + ' of 5</span>' : '<span class="rs-pos">' + shape(0) + '</span>') +
      (hasVal ? '<span class="rs-val"><b>' + esc(o.value) + '</b> ' + esc(unit) + '</span>' : mic && n ? '<span class="rs-val">Phone mic</span>' : '') + '</div>' +
      '<div class="rs-end rs-in">' + (hits ? '<p class="rs-hits">' + stroke('hits') + 'Sharp hits</p>' : '') + '<div class="rs-word" role="heading" aria-level="1">' + word.split(' ').map(w => '<span>' + esc(w) + '</span>').join(' ') + '</div></div>' +
      (call ? '<a class="rs-call" ' + (o.callHref ? 'href="' + esc(o.callHref) + '"' : 'href="#" role="button"') + '>' + icon('phone') + '<span>' + esc(o.callLabel).replace(/\(?\d[\d ().-]+\d/, '<i>$&</i>') + '</span></a>' : '') + '</div>';
    let ladder = ''; if (spots || !n) ladder = field; else for (let i = 5; i > 0; i--) ladder += i === n ? field : rung(i);
    if (spots) ladder += '<ul class="rs-spots">' + spots.map(x => { const l = Math.max(0, Math.min(5, Math.round(Number(x.level)) || 0)), v = x.mode === 'mic' ? 'Phone mic' : x.value != null && x.value !== '' ? x.value + ' ' + (x.unit || unit) : '';
      return '<li class="' + (x.worst ? 'rs-worst' : '') + '"><i class="rs-chip" data-lv="' + l + '">' + shape(l, 20) + '</i><b>' + esc(x.name) + '</b><span><em>' + (l ? WORD[l] : 'Not checked') + '</em>' + (v ? '<small>' + esc(v) + '</small>' : '') + '</span></li>'; }).join('') + '</ul>';

    const el = doc.createElement('div'); el.className = 'rs' + (n ? '' : ' rs-none') + (spots ? ' rs-all' : '') + (call ? ' rs-hot' : ''); el.tabIndex = -1; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Result');
    el.innerHTML = '<div class="rs-head"><p class="rs-machine">' + esc(o.machine) + '</p>' + (o.spot ? '<p class="rs-spot">' + esc(o.spot) + '</p>' : '') +
      (o.sample ? '<p class="rs-sample">SAMPLE: made-up reading</p>' : '') + (o.alarm ? '<p class="rs-alarm" role="alert">' + esc(o.alarm) + '</p>' : '') + '</div>' +
      '<div class="rs-ladder">' + ladder + '</div><div class="rs-text">' +
      (line ? '<p class="rs-line">' + whole(line) + '</p>' : '') +
      [].concat(o.todo || []).map(t => '<p class="rs-todo">' + esc(t) + '</p>').join('') +
      (chg ? '<p class="rs-change">' + stroke(chg.k) + '<span>' + esc(chg.t) + '</span></p>' : '') +
      (o.note ? '<p class="rs-note">' + esc(o.note) + '</p>' : '') + '</div><p class="rs-sr" role="status"></p>' +
      (o.nextLabel ? '<div class="rs-act"><button type="button" class="rs-go">' + esc(o.nextLabel) + '</button>' + (o.altLabel ? '<button type="button" class="rs-alt">' + esc(o.altLabel) + '</button>' : '') + '</div>' : '') +
      (o.why ? '<p class="rs-why">' + esc(o.why) + '</p>' : '');
    host.textContent = ''; host.appendChild(el);
    const q = s => el.querySelector(s), F = q('.rs-field'), Wd = q('.rs-word');
    if (q('.rs-go')) q('.rs-go').onclick = e => { if (typeof o.onNext === 'function') o.onNext(e); };
    if (q('.rs-alt')) q('.rs-alt').onclick = e => { if (typeof o.onAlt === 'function') o.onAlt(e); };

    if (q('.rs-call')) q('.rs-call').onclick = e => { if (!o.callHref) e.preventDefault(); if (typeof o.onCall === 'function') o.onCall(e); };

    // The whole answer in one breath for a screen reader: level first, then where, number, meaning, change.
    const say = (o.alarm ? o.alarm + ' ' : '') + (o.sample ? 'Sample, a made-up reading. ' : '') + word + (n ? ', level ' + n + ' of 5. ' : '. ') + [o.machine, o.spot].filter(Boolean).join(', ') + '. ' +
      (hasVal ? o.value + ' ' + unit.replace('in/s', 'inches per second').replace('rms', 'R M S') + '. ' : mic && n ? 'Phone mic reading. ' : '') + [line, [].concat(o.todo || []).join(' '), chg && chg.t, o.note, spots && spots.map(x => x.name + ', ' + (WORD[x.level] || 'not checked') + '.').join(' ')].filter(Boolean).join(' ');

    // Fill the first screen between the header and the bottom bar, then make the word as big as the open rung allows.
    function fit() {
      if (dead || !el.isConnected) return;
      const vh = root.innerHeight, nav = doc.querySelector('.ace-nav'), r = nav && nav.getBoundingClientRect();
      const bottom = r && r.height && r.top > vh / 2 ? vh - r.top : 0;   // a side rail (wide screens) takes nothing off the bottom
      const top = el.getBoundingClientRect().top + (root.scrollY || 0);
      const room = Math.round(vh - bottom - top - (o.why || host.nextElementSibling ? 26 : 8));   // a sliver of what comes next shows there is more below
      el.style.setProperty('--rs-bottom', bottom + 'px'); el.classList.remove('rs-loose', 'rs-tight');
      el.style.setProperty('--rs-fs', '20px'); el.style.setProperty('--rs-h', Math.min(room, 980) + 'px');
      // Too much for one screen: first the names of the other levels go, then only the main button stays stuck to the bottom.
      for (const c of ['rs-tight', 'rs-loose']) if (el.offsetHeight > room + 4) el.classList.add(c);
      const cs = root.getComputedStyle(F), w = F.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      Wd.classList.remove('rs-one');
      const sp = [...Wd.children], lines = sp.length, probe = doc.createElement('span'); probe.textContent = n ? 'WATCH' : 'READING'; Wd.appendChild(probe);
      const wide = Math.max(1, probe.offsetWidth, ...sp.map(c => c.offsetWidth)), whole = sp.reduce((t, c) => t + c.offsetWidth, 7 * (lines - 1)); Wd.removeChild(probe);
      const extra = (q('.rs-call') ? q('.rs-call').offsetHeight + 14 : 0) + (q('.rs-hits') ? q('.rs-hits').offsetHeight + 8 : 0);
      const free = F.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - q('.rs-top').offsetHeight - 14 - extra;
      let fs = Math.max(48, Math.min(20 * w / wide, free / (.86 * Math.max(2, lines)), 200));   // two lines' worth of room, so every level's word is the same size
      const flat = Math.min(20 * w / whole, free / .86, 200); if (lines > 1 && flat > fs) { fs = flat; Wd.classList.add('rs-one'); }   // short screens: one line can be the bigger word
      el.style.setProperty('--rs-fs', Math.floor(fs) + 'px');
    }

    let dead = false, anims = [], swallow = null, guard = 0, finish; const done = new Promise(k => { finish = k; });
    function wave(y0) {
      if (o.trace && o.from) {   // the live screen's own picture of its last wave, laid exactly where it was (lm-live-moment.js)
        const c = o.trace, b = el.getBoundingClientRect(), g = c.getContext('2d'); c.classList.add('rs-wave');
        if (g) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = root.getComputedStyle(el).color; g.fillRect(0, 0, c.width, c.height); }   // white in the dark lens, but it travels over the page: the page's ink
        c.style.cssText = 'top:' + y0 + 'px;left:' + (o.from.left - b.left) + 'px;width:' + o.from.width + 'px;height:' + o.from.height + 'px'; return c;
      }
        // the trace that settles: the real recording if we were given it, otherwise the three wave line
      const W = Math.max(1, el.clientWidth), x = o.wave;
      if (x && x.length > 64) {
        const c = doc.createElement('canvas'), k = Math.min(2, root.devicePixelRatio || 1), g = c.getContext && c.getContext('2d');
        if (g) {
          c.width = W * k; c.height = WAVE_H * k; const len = Math.min(x.length, Math.round((Number(o.sr) || 48000) * 2)), s = x.length - len, per = len / c.width, st = Math.max(1, Math.floor(per / 24));
          const lo = new Float32Array(c.width), hi = new Float32Array(c.width); let mean = 0, pk = 1e-12, m = 0;
          for (let i = s; i < x.length; i += 97) { mean += x[i]; m++; } mean /= m;
          for (let i = 0; i < c.width; i++) { let a = 1e9, b = -1e9; for (let j = s + Math.floor(i * per), e = Math.min(x.length, s + Math.floor((i + 1) * per) + 1); j < e; j += st) { const v = x[j] - mean; if (v < a) a = v; if (v > b) b = v; } lo[i] = a; hi[i] = b; pk = Math.max(pk, b, -a); }
          g.strokeStyle = root.getComputedStyle(el).color; g.lineWidth = 1; g.beginPath(); const mid = c.height / 2, h = mid * .92 / pk;
          for (let i = 0; i < c.width; i++) { g.moveTo(i + .5, mid - hi[i] * h - 1); g.lineTo(i + .5, mid - lo[i] * h + 1); } g.stroke();
          c.className = 'rs-wave'; c.style.top = y0 + 'px'; return c;
        }
      }
      const path = (ph, col, sw) => { let d = ''; for (let i = 0; i <= 90; i++) d += (i ? 'L' : 'M') + i * 4 + ' ' + (48 + 38 * Math.sin(i / 90 * 6 * Math.PI + ph)).toFixed(1); return '<path d="' + d + '" stroke="' + col + '" stroke-width="' + sw + '" vector-effect="non-scaling-stroke"/>'; };
      const t = doc.createElement('div'); t.innerHTML = '<svg class="rs-wave" viewBox="0 0 360 96" preserveAspectRatio="none" fill="none" aria-hidden="true">' + path(0, 'var(--control-line)', 2.5) + path(4.19, 'var(--line-2)', 2.5) + path(2.09, 'var(--ace-red)', 3) + '</svg>';
      t.firstChild.style.top = y0 + 'px'; return t.firstChild;
    }
    function play() {
      const box = el.getBoundingClientRect(), f = F.getBoundingClientRect(), L = q('.rs-ladder').getBoundingClientRect();
      const mid = f.top + f.height / 2 - box.top, one = (q('.rs-rung') || F).getBoundingClientRect().height, k = Math.min(1, 4 / f.height), shift = (f.height - one) / 2;
      const own = o.trace && o.from, H = own ? o.from.height : WAVE_H, wide = own ? Math.max(1, F.clientWidth / o.from.width) : 1;
      const from = o.from && o.from.height ? o.from.top + o.from.height / 2 - box.top : L.top + L.height / 2 - box.top;
      const y0 = (own ? from : Math.max(48, Math.min(box.height - 48, from))) - H / 2, w = spots ? null : wave(y0), early = spots ? 150 : 0;   // the whole machine has no trace of its own: it starts at step 2
      if (w) el.appendChild(w);
      const add = (s, kf, delay, duration, easing) => (typeof s === 'string' ? el.querySelectorAll(s) : [s]).forEach(e => anims.push(e.animate(kf, { delay: Math.max(0, delay - early), duration, easing: easing || EASE, fill: 'backwards' })));
      const drop = 'translateY(' + (mid - H / 2 - y0) + 'px)', soft = n <= 2;
      // 1. the trace calms and travels to its rung: down for GOOD, up for CALL ACE
      if (w) add(w, [{ transform: 'none' }, { transform: drop + ' scale(' + wide + ',' + 3 / H + ')' }], 0, 210, CALM);
      if (w) { add(w, [{ opacity: 1 }, { opacity: 0 }], 165, 45, 'linear'); w.style.opacity = 0; }
      // 2. it is now a flat line in the level's color, in a gap between the closed rungs; the line opens into the band
      const open = soft ? 300 : 250;
      add('.rs-bg', [{ opacity: 0 }, { opacity: 1 }], 150, 50, 'linear');
      add('.rs-bg', [{ transform: 'scaleY(' + k + ')' }, { transform: 'none' }], 205, open);
      if (n) { add('.rs-up', [{ transform: 'translateY(' + shift + 'px)' }, { transform: 'none' }], 205, open); add('.rs-dn', [{ transform: 'translateY(' + -shift + 'px)' }, { transform: 'none' }], 205, open); }
      add('.rs-rung, .rs-spots', [{ opacity: 0 }, { opacity: 1 }], 70, 140, 'linear');
      // 3. the word lands: GOOD and OKAY just fade in, the rest arrive with a short, firm step
      add('.rs-in, .rs-call', soft ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 290, soft ? 260 : 210, soft ? 'ease-out' : EASE);
      add('.rs-text', [{ opacity: 0 }, { opacity: 1 }], 360, 190, 'ease-out');
      if (q('.rs-act')) add('.rs-act', [{ opacity: 0 }, { opacity: 1 }], 300, 160, 'ease-out');
    }
    function still() {   // everything at rest; safe to call twice
      if (guard) clearTimeout(guard); guard = 0;
      anims.forEach(a => { try { a.cancel(); } catch (e) { /* already gone */ } }); anims = [];
      const w = q('.rs-wave'); if (w) w.remove();
      doc.removeEventListener('pointerdown', tap, true); doc.removeEventListener('keydown', key, true);
      finish();
    }
    // A tap anywhere skips, and only skips: it never also presses a button the person has not had time to read.
    function tap() { still(); swallow = e => { e.preventDefault(); e.stopPropagation(); unswallow(); }; doc.addEventListener('click', swallow, true); swT = setTimeout(unswallow, 500); }
    let swT = 0; function unswallow() { clearTimeout(swT); if (swallow) doc.removeEventListener('click', swallow, true); swallow = null; }
    function key(e) { if (e.key !== 'Tab') { if (e.key === 'Enter' || e.key === ' ') e.preventDefault(); } still(); }
    let rz = 0; const onSize = () => { clearTimeout(rz); rz = setTimeout(fit, 80); };
    function destroy() { if (dead) return; dead = true; still(); unswallow(); clearTimeout(rz); clearTimeout(sayT); root.removeEventListener('resize', onSize); el.remove(); if (current === api) current = null; }

    const api = { el, skip: still, destroy, done }; current = api;
    fit(); root.addEventListener('resize', onSize);
    try { el.focus({ preventScroll: true }); } catch (e) { /* focus is a help, not a need */ }
    const sayT = setTimeout(() => { const s = q('.rs-sr'); if (s) s.textContent = say; }, 60);   // the region has to exist first, or it is not read out
    if (!calm() && el.animate) {
      try { play(); doc.addEventListener('pointerdown', tap, true); doc.addEventListener('keydown', key, true); guard = setTimeout(still, TOTAL + 20 - (spots ? 150 : 0)); } catch (e) { still(); }
    } else still();
    return api;
  }
  // The settled order of buttons. 1 and 2: go on. 3 and 4, or sharp hits: Send, then go on. 5: Call (white, in the card), Send, go on.
  // No reading: whatever step is given (Try again). A part that isn't passed is left out, so a review shows only its own step.
  function actions(a) {
    const n = Number(a.level) || 0, worry = n > 2 || (n > 0 && a.impacts), rest = [worry && a.send, a.step].filter(Boolean), r = {};
    if (n === 5 && a.call) { r.callLabel = a.call[0]; if (typeof a.call[1] === 'function') r.onCall = a.call[1]; else r.callHref = a.call[1]; if (a.call[2]) r.onCall = a.call[2]; }
    if (rest[0]) { r.nextLabel = rest[0][0]; r.onNext = rest[0][1]; }
    if (rest[1]) { r.altLabel = rest[1][0]; r.onAlt = rest[1][1]; }
    return r;
  }
  const machine = (host, o) => show(host, Object.assign({}, o, { spots: (o && o.spots) || [] }));

  // ---------- under the fold ----------
  // details(host, o): words and numbers come from the page as they should read. Anything not passed is not shown.
  //   found    text or list: what the reading showed. looks, also: the likely cause and at most one other.
  //   check    what Ace can check. safe: the one safety line. id: a class name for the page's own use.
  //   trend    { canvas, draw(canvas), caption, title }: the page draws the line; draw() returns { edges:[y0..y5], at } in px from the
  //            top of the canvas (the bottom of GOOD up to the top of CALL ACE; at = the newest level), and the bands get their names.
  //   data     { node, title, sub, open }: the page's own charts, closed until asked for. A <details> is used as it is.
  function details(host, o) {
    o = o || {};
    const doc = host.ownerDocument, t = o.trend, d = o.data, mk = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const parts = (cls, text) => { const e = mk('p', cls); e.innerHTML = whole(text); return e; };
    // The page's own nodes are only borrowed. They stay in the document, hidden, whenever they are not on show.
    let park = host.querySelector(':scope > .rd-park'); if (!park) { park = mk('div', 'rd-park'); park.hidden = true; }
    host.querySelectorAll('[data-rd]').forEach(e => park.appendChild(e));
    [...host.childNodes].forEach(e => { if (e !== park) e.remove(); }); host.appendChild(park);
    const el = mk('div', 'rd'); host.insertBefore(el, park);
    const found = [].concat(o.found || []).filter(Boolean);
    if (found.length || o.looks || o.check) {
      const s = el.appendChild(mk('section', 'rd-found')); s.appendChild(mk('h2', '', o.title || 'What it found')); found.forEach(x => s.appendChild(mk('p', 'rd-say', x)));
      if (o.looks) { const b = s.appendChild(mk('div', 'rd-looks')), p = b.appendChild(mk('p', 'rd-like', 'Looks most like: ')); p.appendChild(mk('b', '', o.looks));
        if (o.also) { const q = b.appendChild(mk('p', 'rd-also', 'Also possible: ')); q.appendChild(mk('b', '', o.also)); }
        b.appendChild(parts('rd-care', 'A pattern, not a diagnosis. Ace can confirm it.')); }
      if (o.check) s.appendChild(mk('p', 'rd-check', o.check));
      if (o.safe) s.appendChild(parts('rd-safe', o.safe));
    }
    let names = null, cv = null;
    if (t && t.draw) {
      const s = el.appendChild(mk('section', 'rd-trend')); s.appendChild(mk('h2', '', t.title || 'Trend at this spot'));
      const f = s.appendChild(mk('div', 'rd-plot')); cv = t.canvas || mk('canvas'); if (t.canvas) cv.setAttribute('data-rd', ''); cv.classList.add('rd-cv'); f.appendChild(cv);
      cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', (t.title || 'Trend at this spot') + '. ' + (t.caption || '')); names = f.appendChild(mk('div', 'rd-names')); names.setAttribute('aria-hidden', 'true');
      if (t.caption) s.appendChild(mk('p', 'rd-cap', t.caption));
    }
    if (d && d.node) {
      const own = /^details$/i.test(d.node.tagName), x = own ? d.node : mk('details'); d.node.setAttribute('data-rd', ''); x.classList.add('rd-data');
      let h = x.querySelector(':scope > summary'); if (!h) { h = mk('summary'); x.insertBefore(h, x.firstChild); }
      h.textContent = ''; const w = h.appendChild(mk('span')); w.appendChild(mk('b', '', d.title || 'See the data')); if (d.sub) w.appendChild(mk('small', '', d.sub));
      h.insertAdjacentHTML('beforeend', svg('<path d="M5 9l7 7 7-7"/>', 'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"'));
      if (!own) x.appendChild(d.node); d.node.hidden = false; x.hidden = false; x.open = !!d.open; el.appendChild(x);
    }
    // Every band gets its name. Names keep their order and never touch: a squeezed band is joined to its name by a short line.
    function redraw() {
      if (!cv || !el.isConnected) return;
      const g = t.draw(cv); names.textContent = ''; if (!g || !g.edges) return;
      const e = g.edges, H = cv.clientHeight;
      const rows = [1, 2, 3, 4, 5].map(l => { const r = mk('span', l === g.at ? 'rd-now' : ''); r.dataset.lv = l; r.innerHTML = shape(l, 16) + '<b>' + WORD[l] + '</b>'; names.appendChild(r); return { l, r, mid: (e[l - 1] + e[l]) / 2 }; });
      const h = Math.min(rows[0].r.offsetHeight + 1, H / 5); let y = H;
      rows.forEach(x => { x.y = y = Math.min(y - h, x.mid - h / 2); }); let top = 0;   // up from the bottom, then back down from the top
      rows.slice().reverse().forEach(x => { x.y = top = Math.max(x.y, top); top += h; });
      let lines = ''; rows.forEach(x => { x.r.style.top = x.y + 'px'; lines += '<path d="M0 ' + x.mid.toFixed(1) + 'L10 ' + (x.y + h / 2).toFixed(1) + '" stroke="var(--lv' + x.l + ')"/>'; });
      names.insertAdjacentHTML('afterbegin', '<svg width="10" height="' + H + '" fill="none" stroke-width="2" stroke-linecap="round">' + lines + '</svg>');
    }
    let rz = 0; const again = () => { clearTimeout(rz); rz = setTimeout(redraw, 160); };
    if (host.__rd) host.__rd(); root.addEventListener('resize', again); const off = host.__rd = () => { clearTimeout(rz); root.removeEventListener('resize', again); };
    redraw();
    return { el, redraw, destroy() { off(); if (!el.isConnected) return; el.querySelectorAll('[data-rd]').forEach(e => park.appendChild(e)); el.remove(); } };
  }
  root.AceResult = { show, machine, details, actions, TOTAL };
})(window);
