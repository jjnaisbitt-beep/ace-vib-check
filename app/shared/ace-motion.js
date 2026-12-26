/* Ace Reliability motion (window.AceMotion). Plain script, no dependencies. Load it in <head>, right after ace-motion.css.
 * By itself it does: instant press states, the tab marker, page to page and in-page screen changes, START to recording and back,
 * sheet and toast exits, a drawn check on messages that already say something was saved.
 * It only adds motion on top of what the page has already done: every handler runs first and untouched, everything it adds is
 * pointer-events:none, and every part is wrapped so that a failure leaves the plain app.
 *   AceMotion.waves(host, { state:'idle'|'busy'|'done', label }) -> { el, set(state, label), remove() }
 *   AceMotion.saved(button, 'Saved')   or   AceMotion.saved('Saved to Pump 2')
 *   AceMotion.screen(el, 'fwd'|'back'|'in')   entrance for a screen drawn in place
 *   AceMotion.buzz(ms)   short vibration; does nothing while a reading records
 * data-mo="off" on a section, button or panel leaves it alone. data-mo="fwd"/"back" on a button sets the direction of what it opens.
 */
(function () {
  'use strict';
  if (window.AceMotion) return;
  const D = document, R = D.documentElement, me = D.currentScript;
  const APP = me && me.src ? new URL('../', me.src).href : '';
  const mq = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const calm = () => mq.matches, EASE = 'cubic-bezier(.2,.8,.2,1)';
  const safe = f => function () { try { return f.apply(this, arguments); } catch (e) { /* motion never breaks the page */ } };
  const anim = (el, frames, o) => { if (el && el.animate && !calm()) return el.animate(frames, Object.assign({ duration: 200, easing: EASE }, o)); };
  const seen = el => !!el && el.getClientRects().length > 0;

  /* ---------- press: on in the same frame as the touch, off on lift or scroll ---------- */
  const HIT = 'button,a[href],summary,[role="button"],label.chk';
  let down = null, downAt = 0, tap = null;
  const lift = (el, wait) => { if (el) setTimeout(() => { if (el !== down) el.classList.remove('mo-down'); }, wait); };
  D.addEventListener('pointerdown', safe(e => {
    if (e.button) return;
    const el = e.target.closest && e.target.closest(HIT);
    if (down) { const d = down; down = null; d.classList.remove('mo-down'); }
    if (!el || el.disabled) return;
    down = el; downAt = performance.now(); el.classList.add('mo-down');
  }), { passive: true, capture: true });
  const up = scroll => safe(() => { const el = down; down = null; lift(el, scroll ? 0 : Math.max(0, 110 - (performance.now() - downAt))); });
  D.addEventListener('pointerup', up(false), { passive: true, capture: true });
  D.addEventListener('pointercancel', up(true), { passive: true, capture: true });

  // what was tapped last, and where START was: read before the page's own handler changes the screen
  window.addEventListener('click', safe(e => {
    const el = e.target.closest && e.target.closest(HIT); if (!el) return;
    const go = [...D.querySelectorAll('.go')].find(seen), from = go || el, r = from.getBoundingClientRect();
    tap = { cap: go && getComputedStyle(go).getPropertyValue('--cap'), at: performance.now(), text: (el.textContent || '').trim(), dir: el.dataset.mo, r: { x: r.left + r.width / 2, y: r.top + r.height / 2, d: Math.min(r.width, r.height) } };
  }), true);

  /* ---------- in-page screens ---------- */
  let ready = false;
  const shift = d => d === 'back' ? -16 : d === 'fwd' ? 16 : 0;
  function screen(el, dir) {
    if (!el || calm() || el.dataset.mo === 'off') return;
    const x = shift(dir); let list = [el];
    // a transform would move a fixed bar's anchor, so such a screen moves child by child and its bars stay put
    if (el.tagName === 'MAIN' || [...el.children].some(c => getComputedStyle(c).position === 'fixed')) list = [...el.children].filter(c => c.dataset.mo !== 'off').slice(0, 14);
    list.forEach(c => { const p = c === el ? '' : getComputedStyle(c).position, still = p === 'fixed' || p === 'sticky' || !x;
      if (still) anim(c, [{ opacity: .35 }, { opacity: 1 }], { duration: 160, easing: 'linear' });
      else anim(c, [{ opacity: .35, translate: x + 'px 0' }, { opacity: 1, translate: '0 0' }], { duration: 220 }); });
  }
  const trail = [];
  function direction(id) {
    const i = trail.lastIndexOf(id), t = tap && performance.now() - tap.at < 900 ? tap : null;
    if (i >= 0) trail.length = i; trail.push(id);
    if (t && (t.dir === 'fwd' || t.dir === 'back')) return t.dir;
    if (t && /^(next|check next|review|continue)/i.test(t.text)) return 'fwd';
    if (t && /^(back|previous|cancel|done|close)/i.test(t.text)) return 'back';
    return i >= 0 ? 'back' : 'fwd';
  }
  // Pages that redraw <main> in place (the route): the same screen drawn again stays still, a new one moves.
  const keyOf = m => m.dataset.moScreen || ['.rt-top b', 'h1', 'h2'].map(s => m.querySelector(s)).filter(Boolean).slice(0, 2).map(x => x.textContent.trim()).join('|');
  function watchMain(main) {
    let key = keyOf(main); const vis = [...main.children].find(c => c.tagName === 'SECTION' && !c.hidden);
    if (vis && vis.id) trail.push(vis.id); else trail.push(key);
    new MutationObserver(safe(list => {
      const swap = list.filter(m => m.type === 'attributes' && m.target.parentNode === main && /^(SECTION|DIV)$/.test(m.target.tagName));
      const on = swap.map(m => m.target).find(t => !t.hidden && seen(t)), off = swap.some(m => m.target.hidden);
      if (on && off) { if (ready) screen(on, direction(on.id || keyOf(on))); return; }
      if (list.some(m => m.type === 'childList' && m.target === main)) { const k = keyOf(main); if (k && k !== key) { key = k; const d = direction(k); if (ready) screen(main, d); } }
    })).observe(main, { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true });
  }

  /* ---------- page to page ---------- */
  const TABS = /^(?:(?:index\.html)?|(?:route|vibration|sitemap|cost)\/(?:index\.html)?)$/;
  const depth = u => { if (!APP || !u || u.indexOf(APP) !== 0) return 0; const p = u.slice(APP.length).split(/[?#]/)[0]; return TABS.test(p) ? 0 : /^report/.test(p) ? 2 : 1; };
  function way() {
    const a = window.navigation && navigation.activation, nav = performance.getEntriesByType('navigation')[0];
    if (a && a.navigationType === 'traverse' && a.from && a.from.index >= 0) return a.entry.index < a.from.index ? 'back' : 'fwd';
    if (!a && nav && nav.type === 'back_forward') return 'back';
    const f = depth((a && a.from && a.from.url) || D.referrer), t = depth(location.href);
    return t > f ? 'fwd' : t < f ? 'back' : 'tab';
  }
  const vtOff = () => { R.classList.remove('mo-vt'); delete R.dataset.moNav; };
  window.addEventListener('pageswap', safe(e => { if (e.viewTransition) { if (calm() || D.querySelector('.ace-scrim')) return e.viewTransition.skipTransition(); R.classList.add('mo-vt'); } }));
  window.addEventListener('pagereveal', safe(e => {
    const v = e.viewTransition; vtOff(); if (!v) return;
    if (!D.querySelector('.ace-nav')) return v.skipTransition();   // bars not drawn yet: a plain load beats a flicker
    settle(); R.dataset.moNav = way(); R.classList.add('mo-vt'); live = v; const end = () => { if (live === v) live = null; vtOff(); }; v.finished.then(end, end);
  }));
  // While the two pages cross, the browser gives every touch to <html>. A finger ends the crossing at once and its tap is handed to what is under it.
  let live = null, pass = false;
  window.addEventListener('pointerdown', safe(() => { pass = !!live; if (live) live.skipTransition(); }), true);
  window.addEventListener('click', safe(e => {
    if (!pass || !e.isTrusted || e.target !== R) return; pass = false;
    const el = D.elementFromPoint(e.clientX, e.clientY); if (!el || el === R) return;
    e.stopImmediatePropagation(); const f = el.closest('input,select,textarea,button,a[href]'); if (f) f.focus({ preventScroll: true }); el.click();
  }), true);
  // Hold the first paint until the page and its bars are there (the browser lets go by itself once the file has been read).
  if (D.head && !D.body && 'PageRevealEvent' in window) safe(() => { const l = D.createElement('link'); l.rel = 'expect'; l.href = '#mo-page-end'; l.setAttribute('blocking', 'render'); D.head.append(l); })();

  /* ---------- tab marker, and an answer while a page is slow to come ---------- */
  let ind = null, wait = null, waitT = null;
  function place(a, slide) {
    const nav = D.querySelector('.ace-nav'); if (!nav || !ind) return;
    if (!a) { ind.style.display = 'none'; return; }
    const side = nav.offsetWidth < 200, w = side ? 3 : a.offsetWidth, h = side ? a.offsetHeight : 3, was = ind.style.transform;
    ind.style.display = ''; ind.style.width = w + 'px'; ind.style.height = h + 'px';
    ind.style.transform = `translate(${a.offsetLeft}px,${a.offsetTop}px)`;
    if (slide && was) anim(ind, [{ transform: was }, { transform: ind.style.transform }], { duration: 220 });
  }
  const here = () => D.querySelector('.ace-nav a[aria-current="page"]');
  function settle() {
    clearTimeout(waitT); if (wait) { wait.remove(); wait = null; }
    R.classList.remove('mo-going'); D.querySelectorAll('.mo-to').forEach(x => x.classList.remove('mo-to'));
    const nav = D.querySelector('.ace-nav'); if (!nav) return;
    if (!ind) { ind = D.createElement('i'); ind.className = 'mo-ind'; ind.setAttribute('aria-hidden', 'true'); nav.append(ind); R.classList.add('mo-on');
      new MutationObserver(safe(() => { if (!R.classList.contains('mo-going')) place(here(), true); })).observe(nav, { attributes: true, attributeFilter: ['aria-current'], subtree: true }); }
    place(here());
  }
  window.addEventListener('click', safe(e => {   // after the page's own handlers
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.hasAttribute('download')) return;
    const u = new URL(a.href, location.href); if (u.origin !== location.origin || u.href.split('#')[0] === location.href.split('#')[0]) return;
    if (a.closest('.ace-nav')) { R.classList.add('mo-going'); a.classList.add('mo-to'); place(a, true); }
    clearTimeout(waitT); waitT = setTimeout(safe(() => { wait = D.createElement('div'); wait.className = 'mo-wait'; D.body.append(wait); waves(wait, { state: 'busy' }); waitT = setTimeout(settle, 9000); }), 450);
  }));
  window.addEventListener('pageshow', safe(e => { if (e.persisted) { vtOff(); settle(); D.querySelectorAll('.mo-down').forEach(x => x.classList.remove('mo-down')); } }));
  window.addEventListener('resize', safe(() => place(here())));

  /* ---------- three-wave line ---------- */
  const SINE = p => { let d = ''; for (let x = 0; x <= 400; x += 5) d += (x ? 'L' : 'M') + x + ' ' + (20 - 15 * Math.sin((x / 100) * 2 * Math.PI - p)).toFixed(1); return d; };
  const TURN = -25, OFF = [1 / 3, 2 / 3, 0];   // one period is a quarter of the layer; the three lines sit a third of a turn apart
  function waves(host, o) {
    o = o || {}; const box = D.createElement('div'); box.className = 'mo-wavebox'; box.setAttribute('role', 'status');
    box.innerHTML = '<div class="mo-waves" aria-hidden="true">' + OFF.map(p => `<span><svg viewBox="0 0 400 40" preserveAspectRatio="none"><path vector-effect="non-scaling-stroke" stroke="currentColor" d="${SINE(p * 2 * Math.PI)}"/></svg></span>`).join('') + '</div><p style="margin:0" hidden></p>';
    host.append(box); const rows = [...box.querySelectorAll('span')], say = box.querySelector('p'); let run = [], state = '';
    const pose = s => i => s === 'done' ? `translateX(${TURN * OFF[i]}%) scaleY(.62)` : s === 'busy' ? 'translateX(0%) scaleY(1)' : 'translateX(0%) scaleY(.62)';
    function set(s, label) {
      if (label != null) { say.textContent = label; say.hidden = !label; }
      if (s === state) return; const first = !state; state = s; box.dataset.state = s;
      const now = rows.map(r => getComputedStyle(r).transform); run.forEach(a => a && a.cancel()); run = [];
      rows.forEach((r, i) => { const to = pose(s)(i); r.style.transform = to;
        if (calm()) return;
        if (s === 'busy') run.push(r.animate([{ transform: 'translateX(0%) scaleY(1)' }, { transform: `translateX(${TURN}%) scaleY(1)` }], { duration: 1100, iterations: Infinity }));
        else if (!first) run.push(anim(r, [{ transform: now[i] }, { transform: to }], { duration: 320 })); });
    }
    set(o.state || 'idle', o.label);
    return { el: box, set, remove() { run.forEach(a => a && a.cancel()); box.remove(); } };
  }

  /* ---------- START to recording, recording to stop ---------- */
  let recording = 0;
  const buzz = ms => { if (recording || !navigator.vibrate) return false; try { return navigator.vibrate(ms || 35); } catch (e) { return false; } };
  const begin = safe(el => {
    if (!el || calm() || el.dataset.mo === 'off') return;
    const at = tap && performance.now() - tap.at < 1500 ? tap.r : null, bar = el.querySelector('[data-mo-rec],.acevl-bar') || el, b = bar.getBoundingClientRect();
    anim(el, [{ opacity: 0, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { duration: 260 });
    if (!at || at.d < 20) return;
    const c = D.createElement('i'), d = at.d, k = Math.min(1, 12 / d); c.className = 'mo-cap'; c.setAttribute('aria-hidden', 'true'); c.style.width = c.style.height = d + 'px'; if (tap.cap) c.style.setProperty('--cap', tap.cap);
    const P = (x, y, s) => `translate(${x - d / 2}px,${y - d / 2}px) scale(${s})`; R.append(c);
    const a = anim(c, [{ transform: P(at.x, at.y, .925), opacity: 1 }, { transform: P(b.left + 6, b.top + Math.min(b.height, 8) / 2, k), opacity: 1, offset: .86 }, { transform: P(b.left + 6, b.top + Math.min(b.height, 8) / 2, k), opacity: 0 }], { duration: 340, easing: 'cubic-bezier(.5,0,.2,1)' });
    const end = () => c.remove(); if (a) a.finished.then(end, end); else end(); setTimeout(end, 600);
  });
  // after the page has put its own screen back: START comes up again
  const ended = safe(done => {
    if (done) setTimeout(() => buzz(35), 0);
    const go = [...D.querySelectorAll('.go')].find(seen);
    if (!done && go) anim(go, [{ scale: .82, opacity: .5 }, { scale: 1, opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  });
  function wrapLive() {
    const L = window.AceVibLive; if (!L || !L.create || L.create.mo) return;
    const make = L.create;
    L.create = function () {
      const lv = make.apply(this, arguments); let done = false, over = false;
      if (!lv || !lv.destroy) return lv;
      recording++; begin(lv.el);
      const pr = lv.progress, ds = lv.destroy;
      if (pr) lv.progress = function (f) { if (f >= 1) done = true; return pr.apply(this, arguments); };
      lv.destroy = function () { const r = ds.apply(this, arguments); if (!over) { over = true; recording = Math.max(0, recording - 1); Promise.resolve().then(() => ended(done)); } return r; };
      return lv;
    };
    L.create.mo = true;
  }

  /* ---------- sheets and toasts ---------- */
  function wrapUI() {
    const U = window.AceUI; if (!U || U.close.mo) return;
    const close = U.close, sheet = U.sheet, toast = U.toast; let shut = 0;
    U.close = function () {
      let g = null; const all = D.querySelectorAll('.ace-scrim:not(.mo-ghost)'), s = all[all.length - 1];
      if (s && !calm()) safe(() => {
        const sh = s.querySelector('.ace-sheet'), top = sh.scrollTop; g = s.cloneNode(true); g.classList.add('mo-ghost'); g.setAttribute('aria-hidden', 'true'); g.inert = true;
        g.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
        const a = s.querySelectorAll('input,textarea,select'), b = g.querySelectorAll('input,textarea,select'); a.forEach((x, i) => { if (x.type !== 'file') b[i].value = x.value; b[i].removeAttribute('name'); });
        const ca = s.querySelectorAll('canvas'), cb = g.querySelectorAll('canvas'); ca.forEach((x, i) => { if (x.width && x.height) cb[i].getContext('2d').drawImage(x, 0, 0); });
        g.moTop = top;
      })();
      const r = close.apply(this, arguments); shut = performance.now();
      if (g && !s.isConnected) Promise.resolve().then(safe(() => {   // if another sheet took its place, there is nothing to see leave
        if (D.querySelector('.ace-scrim:not(.mo-ghost)')) return;
        D.body.append(g); const sh = g.querySelector('.ace-sheet'); sh.scrollTop = g.moTop; const end = () => g.remove(), wide = innerWidth >= 700;
        anim(g, [{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'linear', fill: 'forwards', pseudoElement: '::before' });
        const a = anim(sh, wide ? [{ translate: '0 0', opacity: 1 }, { translate: '0 20px', opacity: 0 }] : [{ translate: '0 0' }, { translate: '0 100%' }], { duration: 200, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
        if (a) a.finished.then(end, end); setTimeout(end, 400);
      }));
      return r;
    };
    U.close.mo = true;
    if (sheet) U.sheet = function () { const t = shut; const open = !!D.querySelector('.ace-scrim:not(.mo-ghost)'), r = sheet.apply(this, arguments);
      safe(() => { if (open || performance.now() - t < 60) r.closest('.ace-scrim').classList.add('mo-swap'); })(); return r; };
    if (toast) U.toast = function (msg, ms) {
      const life = ms || Math.max(2600, Math.min(8000, String(msg).length * 70)), t = toast.call(this, msg, life);
      safe(() => { t.style.setProperty('--mo-life', life - 170 + 'ms'); if (/\b(saved|added)\b/i.test(msg) && !/\b(not|nothing|no|could|couldn't|wasn't|already|failed)\b/i.test(msg)) { t.prepend(check()); t.classList.add('mo-ok'); } })();
      return t;
    };
  }
  function check() { const s = D.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'mo-check'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<path pathLength="1" d="M4.5 12.8 10 18 19.5 6.8"/>'; return s; }
  function saved(el, text) {
    if (typeof el === 'string' || !el) return window.AceUI && AceUI.toast(el || text || 'Saved');
    const old = el.querySelector('.mo-saved'); if (old) old.remove();
    const s = D.createElement('span'); s.className = 'mo-saved'; s.setAttribute('role', 'status'); s.append(check(), text || 'Saved'); el.classList.add('mo-saved-host'); el.append(s);
    setTimeout(() => { const a = anim(s, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }), end = () => { s.remove(); if (!el.querySelector('.mo-saved')) el.classList.remove('mo-saved-host'); }; if (a) a.finished.then(end, end); else end(); }, 1300);
    return s;
  }

  const boot = safe(() => { safe(wrapUI)(); safe(wrapLive)(); safe(settle)(); const m = D.querySelector('main'); if (m) safe(watchMain)(m); requestAnimationFrame(() => requestAnimationFrame(() => { ready = true; })); });
  window.AceMotion = { waves, saved, screen: safe(screen), buzz, check, wrap: () => { wrapUI(); wrapLive(); }, get recording() { return recording > 0; } };
  if (D.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot); else boot();   // on window: after shell.js has drawn the bars
})();
