/* Ace Reliability app shell: header with site switcher, bottom/side navigation, service worker, and small UI helpers (AceUI).
 * Use on every app page, after store.js:
 *   <link rel="stylesheet" href="../shared/ace.css">
 *   <script src="../shared/store.js"></script>
 *   <script src="../shared/shell.js" data-page="vibration" data-title="Vibration check"></script>
 * Put page content in <main class="ace-main">. data-page is one of: home, route, vibration, sitemap, cost, machine, report, settings.
 * Add data-short="Vibration" for the title to use on a very narrow screen (default: the title's first word).
 * Add data-nosite to hide the site switcher. Changing site fires the window event 'ace:site' (detail = site); pages that
 * don't listen for it are reloaded.
 * Accessibility: the header title becomes the page's <h1> when the page has none; a "Skip to content" link goes to <main>;
 * AceUI.sheet() is a modal dialog (focus moves in, Tab stays inside, Escape or Close returns focus to where it was, the
 * rest of the page is inert); AceUI.toast() speaks through one polite live region.
 */
(function () {
  'use strict';
  const me = document.currentScript;
  const APP = new URL('../', me.src).href;             // .../app/
  const ROOT = new URL('../../', me.src).href;         // site root (landing page)
  const page = me.dataset.page || '', title = me.dataset.title || document.title, shortTitle = me.dataset.short || String(title).split(/\s+/)[0];
  const S = window.AceStore;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICON = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>',
    route: '<path d="M5 19c4 0 3-7 7-7s3 7 7 7"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M9 5h11M9 9h7"/><path d="m4 4 1.5 1.5L8 3"/>',
    vibration: '<path d="M2 12h3l2-6 3 12 3-9 2 5 2-2h5"/>',
    sitemap: '<path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Z"/><path d="M9 4v13M15 6.5v13"/>',
    cost: '<circle cx="12" cy="12" r="9"/><path d="M15 9.2c-.5-1-1.6-1.6-3-1.6-1.8 0-3 .9-3 2.2 0 3.2 6 1.8 6 4.8 0 1.3-1.3 2.3-3 2.3-1.5 0-2.7-.7-3.1-1.8M12 6v1.6M12 16.9v1.6"/>'
  };
  const NAV = [['home', 'Home', ''], ['route', 'Route', 'route/'], ['vibration', 'Vibration', 'vibration/'], ['sitemap', 'Site map', 'sitemap/'], ['cost', 'Cost', 'cost/']];
  const svg = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

  function build() {
    document.body.classList.add('ace-app');
    const h = document.createElement('header');
    h.className = 'ace-header';
    const tag = document.querySelector('main h1') ? 'div' : 'h1';
    h.innerHTML = `<a class="logo" href="${APP}" aria-label="Ace Reliability home"><img src="${APP}shared/ace-logo.png" alt="" width="40" height="40"></a>
      <${tag} class="title"><span class="t-full">${esc(title)}</span><span class="t-short" aria-hidden="true">${esc(shortTitle)}</span><small>Ace Reliability</small></${tag}>
      ${me.hasAttribute('data-nosite') || !S ? '' : '<button class="site-chip" type="button" aria-haspopup="dialog"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg><span></span><em class="tag" hidden>SAMPLE</em><span class="sr-only">, switch site</span><svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>'}`;
    document.body.prepend(h);
    // skip link: first thing a keyboard or switch user reaches; moves focus to the page content without touching the URL hash
    const main = document.querySelector('main');
    if (main) {
      const skip = document.createElement('a');
      if (!main.id) main.id = 'ace-content';
      skip.className = 'skip-link'; skip.href = '#' + main.id; skip.textContent = 'Skip to content';
      skip.addEventListener('click', e => { e.preventDefault(); if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1'); main.focus(); });
      document.body.prepend(skip);
    }
    liveRegion();
    const n = document.createElement('nav');
    n.className = 'ace-nav'; n.setAttribute('aria-label', 'Tools');
    n.innerHTML = NAV.map(([k, label, href]) => `<a href="${APP}${href}"${k === page ? ' aria-current="page"' : ''}>${svg(k)}<span>${label}</span></a>`).join('');
    document.body.append(n);
    const chip = h.querySelector('.site-chip');
    if (chip) { paintChip(); chip.onclick = siteSheet; S.on(paintChip); }
    // The title never truncates; the chip gives way. When its name would show only a few letters, it becomes a pin.
    // If the title still doesn't fit (a very narrow phone, or large text), it steps down a size, then to its short form.
    fitChip();
    if (window.ResizeObserver) try { new ResizeObserver(fitChip).observe(h); } catch (e) { /* old browsers keep the ellipsis */ }
    window.addEventListener('resize', fitChip);
  }
  // The chip shows the short site name: "Valley Foods (sample plant)" shows "Valley Foods" (plus a SAMPLE tag on wider screens).
  // The full name stays in the site sheet and the chip's tooltip.
  const shortName = n => { const t = String(n || '').replace(/\s*\([^)]*\)\s*$/, '').trim(); return t || String(n || ''); };
  function paintChip() {
    const chip = document.querySelector('.site-chip'), c = chip && chip.querySelector('span');
    if (!c || !S) return;
    const st = S.currentSite(), full = S.siteLabel(st);   // the SAMPLE tag follows site.demo (and any older copy named "(sample ...)")
    c.textContent = shortName(full); chip.title = full + (st && st.demo ? ' (sample, made-up data)' : '');
    const tag = chip.querySelector('.tag'); if (tag) tag.hidden = !(st && st.demo) && !/\(sample/i.test(full);
    fitChip();
  }
  function fitChip() {
    const h = document.querySelector('.ace-header'), t = h && h.querySelector('.title'), chip = h && h.querySelector('.site-chip'), c = chip && chip.querySelector('span');
    if (!h) return;
    if (t) t.classList.remove('tight', 'short');
    if (chip) chip.classList.remove('snug', 'icon-only');
    // under about 4 letters showing (the text is cut and very narrow): pin only
    const cut = () => { if (!c || !c.clientWidth) return false; if (c.scrollWidth > c.clientWidth + 1) return true;   // scrollWidth rounds: measure the text itself
      try { const r = document.createRange(); r.selectNodeContents(c); return r.getBoundingClientRect().width > c.getBoundingClientRect().width + .5; } catch (e) { return false; } };
    const pin = () => { if (!c) return; chip.classList.remove('icon-only'); const em = parseFloat(getComputedStyle(c).fontSize) || 14;
      if (c.clientWidth && c.clientWidth < Math.max(44, 3.2 * em) && c.scrollWidth > c.clientWidth) chip.classList.add('icon-only'); };
    if (!t || !h.clientWidth) { pin(); return; }
    const over = () => h.scrollWidth > h.clientWidth + 1 || (chip && chip.getBoundingClientRect().right > h.getBoundingClientRect().right + 1);
    // The site's name is cut ("Valley F..."): first a little less padding in the chip, then the title one size down, then its short
    // form where the page gives one (data-short, e.g. "Vibration"), so both read in full on a 360 phone.
    const hasShort = me.hasAttribute('data-short') && t.querySelector('.t-short').textContent !== t.querySelector('.t-full').textContent;
    if (cut()) chip.classList.add('snug');
    if (over() || cut()) t.classList.add('tight');
    if ((over() || (hasShort && cut())) && t.querySelector('.t-short').textContent !== t.querySelector('.t-full').textContent) t.classList.add('short');
    pin();
  }

  function siteSheet() {
    const cur = S.currentSite(), showing = !!(S.showing && S.showing()), list = S.shownSites ? S.shownSites() : S.sites();
    // Showing the sample plant to someone: only the sample is listed (never the tech's own sites, by name or count), and the way back is first.
    // Otherwise, with real sites on the phone, the sample plant is one tap away at the bottom.
    const real = S.sites().some(s => !s.demo && s.machines.length);
    const body = (showing ? `<button class="btn btn-primary btn-block" type="button" data-back style="margin-bottom:12px">Back to my sites</button>` : '') +
      `<ul class="list">${list.map(s => `<li><button class="item" data-s="${esc(s.id)}">
        <span class="dot ${s.id === cur.id ? 'lv1' : ''}"></span><span class="grow"><b>${esc(S.siteLabel(s))}</b><small>${s.machines.length} machine${s.machines.length === 1 ? '' : 's'}${s.customer ? ' · ' + esc(s.customer) : ''}</small></span></button></li>`).join('')}</ul>` +
      (showing ? '' : `<div class="row" style="margin-top:12px"><button class="btn btn-primary grow" data-new>Add a site</button><a class="btn" href="${APP}#sites">Manage</a></div>` +
        (real && S.startShowing ? `<button class="btn btn-block" type="button" data-sample style="margin-top:10px">Show the sample plant</button><p class="hint" style="margin:6px 0 0">Made-up plant for showing customers. Your sites are hidden until you come back.</p>` : ''));
    const sh = AceUI.sheet(showing ? 'Sample plant' : 'Switch site', body);
    sh.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { AceUI.close(); pick(b.dataset.s); });
    const nw = sh.querySelector('[data-new]'); if (nw) nw.onclick = async () => {
      const name = await AceUI.prompt('New site', 'Site or customer name', '');
      if (name && name.trim()) { AceUI.close(); const s = S.addSite({ name: name.trim() }); pick(s.id, true); }
    };
    const smp = sh.querySelector('[data-sample]'); if (smp) smp.onclick = () => { smp.disabled = true; AceUI.showSample().catch(() => { smp.disabled = false; }); };
    const bk = sh.querySelector('[data-back]'); if (bk) bk.onclick = () => { AceUI.close(); AceUI.endSample(); };
  }
  // The sample plant (app/demo/demo.js, loaded when first wanted) opens on Home, with the tech's own sites hidden until Back to my sites.
  // Nothing in a real site changes: the store keeps only which site to come back to (AceStore.startShowing / endShowing).
  function needDemo() {
    if (window.AceDemo) return Promise.resolve(window.AceDemo);
    return new Promise((ok, no) => { const x = document.createElement('script'); x.src = APP + 'demo/demo.js'; x.onload = () => window.AceDemo ? ok(window.AceDemo) : no(new Error('no sample')); x.onerror = () => no(new Error('The sample plant did not load.')); document.head.append(x); });
  }
  function showSample() {
    const back = S.currentSite();
    return needDemo().then(D => D.load()).then(s => {
      S.startShowing(back && !back.demo ? back.id : null); AceUI.close();
      const home = new URL(APP, location.href).href.replace(/#.*$/, ''), here = location.href.replace(/[?#].*$/, '');
      if (here === home || here === home + 'index.html') { paintChip(); window.dispatchEvent(new CustomEvent('ace:site', { detail: s })); if (!window.__aceHandlesSite) location.reload(); window.scrollTo && window.scrollTo(0, 0); }
      else location.href = APP;
      AceUI.toast('Sample plant. The readings are made up.');
      return s;
    }, e => { AceUI.toast((e && e.message) || 'The sample plant did not open.'); throw e; });
  }
  function endSample() {
    const s = S.endShowing(); paintChip();
    const ev = new CustomEvent('ace:site', { detail: s, cancelable: true });
    if (window.dispatchEvent(ev) && !ev.defaultPrevented && !window.__aceHandlesSite) location.reload();
    AceUI.toast('Back to ' + S.siteLabel(s));
    return s;
  }
  function pick(id, force) {
    if (!force && id === S.currentSite().id) return;
    const s = S.setCurrentSite(id); paintChip();
    const ev = new CustomEvent('ace:site', { detail: s, cancelable: true });
    if (window.dispatchEvent(ev) && !ev.defaultPrevented && !window.__aceHandlesSite) location.reload();
  }

  // ---------- UI helpers ----------
  let scrim = null, lastFocus = null, inerted = [], live = null, toastNow = null;
  const FOCUSABLE = 'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"],summary';
  const focusables = root => [...root.querySelectorAll(FOCUSABLE)].filter(el => !el.closest('[hidden],[inert]') && el.getAttribute('aria-hidden') !== 'true');
  // one polite live region for every toast, made before the first message so screen readers announce it
  function liveRegion() {
    if (live && live.isConnected) return live;
    if (!document.body) return null;
    live = document.createElement('div'); live.className = 'ace-live'; live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite'); live.setAttribute('aria-atomic', 'false');
    document.body.append(live); return live;
  }
  // keep the open sheet inside the visible area when the iPhone keyboard is up
  function fitViewport() {
    const v = window.visualViewport;
    if (!scrim || !v) return;
    scrim.style.top = v.offsetTop + 'px'; scrim.style.height = v.height + 'px'; scrim.style.bottom = 'auto';
  }
  /* The phone's Back. An open sheet adds a history entry at the same address, marked { aceSheet: 1 }. Back then lands on the entry below it,
     and the sheet closes. A sheet closed any other way leaves its entry behind; Back passes over it, and the next sheet uses it again. */
  const mark = () => { try { return Number((window.history.state || {}).aceSheet) || 0; } catch (e) { return 0; } };
  let atMark = mark(), atUrl = document.URL, onClose = null;
  function addMark() { if (mark() >= 1) return; try { history.pushState({ aceSheet: 1 }, ''); } catch (e) {} atMark = mark(); atUrl = document.URL; }
  window.addEventListener('popstate', () => {
    const was = atMark, same = document.URL === atUrl; atMark = mark(); atUrl = document.URL;
    if (!same || !was || atMark >= was) return;
    if (scrim) AceUI.close(); else history.back();
  });
  window.addEventListener('hashchange', () => { atMark = mark(); atUrl = document.URL; });
  const backSync = () => { atMark = mark(); atUrl = document.URL; };   // a page that adds its own history entry (Vibration) says so
  window.addEventListener('pageshow', () => { atMark = mark(); atUrl = document.URL; });
  function trapKeys(e) {
    if (!scrim) return;
    if (e.key === 'Escape') { e.preventDefault(); AceUI.close(); return; }
    if (e.key !== 'Tab') return;
    const sh = scrim.querySelector('.ace-sheet'), f = focusables(sh);
    if (!f.length) { e.preventDefault(); sh.focus(); return; }
    const first = f[0], last = f[f.length - 1], a = document.activeElement;
    if (e.shiftKey && (a === first || !sh.contains(a))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (a === last || !sh.contains(a))) { e.preventDefault(); first.focus(); }
  }
  // A toast never covers a main button marked data-toast-clear (START): it moves up under the header when it would.
  function keepClear(t) {
    const keep = [...document.querySelectorAll('[data-toast-clear]')].map(e => e.getBoundingClientRect()).filter(r => r.width && r.height);
    if (!keep.length || !t.getBoundingClientRect) return;
    const hit = () => { const a = t.getBoundingClientRect(); return keep.reduce((n, r) => n + Math.max(0, Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top)) * Math.max(0, Math.min(a.right, r.right) - Math.max(a.left, r.left)), 0); };
    t.classList.remove('top'); const low = hit(); if (!low) return;
    t.classList.add('top'); if (hit() > low) t.classList.remove('top');
  }
  const AceUI = {
    APP, ROOT, esc, backSync, showSample, endSample,
    // The sample plant's Send and Call buttons say what they do on a real reading. Nothing made up is ever sent.
    sampleNote(mail, call) {
      const sh = AceUI.sheet('This is a sample', `<p>${call ? 'On a real reading this calls Ace at (209) 464-6428.' : 'On a real reading this opens an email to Ace, filled in and ready to send.'}</p><p>These readings are made up. Nothing was sent.</p>
        <button class="btn btn-primary btn-block" type="button" data-close>OK</button>${mail ? `<a class="btn btn-block" style="margin-top:10px" data-look href="${esc(mail.replace(/([?&]subject=)(?!SAMPLE)/, '$1SAMPLE%3A%20'))}">Look at the email</a>` : ''}`);
      const a = sh.querySelector('[data-look]'); if (a) a.addEventListener('click', () => setTimeout(AceUI.close, 400));
    },
    // "Motor HP? It sets the limits." Asked before the first reading on a machine with no HP saved (Vibration tab and PM route), once a
    // machine a visit (the pages keep count). Save keeps it with AceStore.updateMachine, which grades the machine's readings again.
    // after(how) runs right inside the tap that answered ('saved' or 'skip'), so a recording it starts still counts as the person's tap.
    // Skip changes nothing: the reading is graded on the strictest limits, with the usual no-HP note. Closing the sheet does nothing.
    askHp(m, after) {
      const sh = AceUI.sheet('Motor HP?', `<form novalidate><p style="margin-top:0">It sets the limits. ${m && m.name ? 'From the nameplate of ' + esc(m.name) + '.' : 'From the nameplate.'}</p>
        <div class="field"><label for="aceHp">Size in HP</label><input id="aceHp" inputmode="decimal" placeholder="e.g. 50" autocomplete="off" enterkeyhint="done"></div>
        <p class="hint" data-err role="alert" style="margin-top:0">Skip and it is graded on the strictest limits.</p>
        <div class="row"><button class="btn grow" type="button" data-skip>Skip</button><button class="btn btn-primary grow" type="submit" data-save>Save</button></div></form>`);
      const go = how => { AceUI.close(); if (after) after(how); };
      sh.querySelector('[data-skip]').onclick = () => go('skip');
      sh.querySelector('form').onsubmit = e => {
        e.preventDefault(); const raw = sh.querySelector('#aceHp').value.trim(), n = Number(raw.replace(',', '.'));
        if (!raw) return go('skip');
        if (!(n > 0 && n < 100000)) { const er = sh.querySelector('[data-err]'); er.textContent = 'Type the HP as a number, like 50, or tap Skip.'; er.style.color = 'var(--alert-ink, #BF1E2E)'; return; }
        if (S && m && S.machine(m.id)) S.updateMachine(m.id, { hp: Math.round(n * 100) / 100 });
        go('saved');
      };
      return sh;
    },
    // opts.onClose runs once the sheet is gone, however it closed (Close, Back, a tap outside, Escape, or another sheet opening).
    sheet(heading, html, opts) {
      AceUI.close(); lastFocus = document.activeElement;
      const hid = 'aceSheetH' + Date.now().toString(36);
      scrim = document.createElement('div'); scrim.className = 'ace-scrim';
      scrim.innerHTML = `<div class="ace-sheet" role="dialog" aria-modal="true" aria-labelledby="${hid}" tabindex="-1"><div class="sheet-head"><h2 id="${hid}">${esc(heading)}</h2>
        <button class="btn btn-sm btn-ghost" type="button" data-close>Close</button></div><div class="sheet-body">${html}</div></div>`;
      const opened = Date.now(), own = scrim;
      // the second half of a double tap lands on the dark part; it must not close what the first half opened
      scrim.addEventListener('click', e => { if (e.target === own ? !(e.isTrusted && Date.now() - opened < 350) : e.target.closest('[data-close]')) AceUI.close(); });
      // everything behind the sheet is inert while it is open (no tabbing or screen-reader browsing into the page)
      inerted = [...document.body.children].filter(el => el !== live && !el.hasAttribute('inert') && el.tagName !== 'SCRIPT');
      inerted.forEach(el => el.setAttribute('inert', ''));
      document.body.append(scrim);
      document.documentElement.classList.add('ace-lock');
      onClose = (opts && opts.onClose) || null; addMark();
      const sh = scrim.querySelector('.ace-sheet'), mine = scrim;
      sh.addEventListener('focusin', e => { // keep the field being typed in visible above the keyboard
        setTimeout(() => { if (scrim === mine && typeof e.target.scrollIntoView === 'function') try { e.target.scrollIntoView({ block: 'nearest' }); } catch (_) { /* old browsers */ } }, 300);
      });
      if (window.visualViewport) { fitViewport(); visualViewport.addEventListener('resize', fitViewport); visualViewport.addEventListener('scroll', fitViewport); }
      const f = focusables(sh.querySelector('.sheet-body'))[0];
      setTimeout(() => { const a = document.activeElement; if (scrim === mine && (a === sh || !sh.contains(a))) (f || sh).focus(); }, 30);
      sh.focus();
      return sh;
    },
    close() {
      if (!scrim) return;
      scrim.remove(); scrim = null;
      inerted.forEach(el => el.removeAttribute('inert')); inerted = [];
      document.documentElement.classList.remove('ace-lock');
      if (window.visualViewport) { visualViewport.removeEventListener('resize', fitViewport); visualViewport.removeEventListener('scroll', fitViewport); }
      if (lastFocus && lastFocus.focus && lastFocus.isConnected) lastFocus.focus();
      const f = onClose; onClose = null; if (f) { try { f(); } catch (e) { if (window.console) console.error(e); } }
    },
    isOpen: () => !!scrim,
    // One toast at a time: a new one takes the old one's place at once (they used to pile up on top of each other).
    toast(msg, ms) {
      const host = liveRegion() || document.documentElement, t = document.createElement('div');
      if (toastNow) { clearTimeout(toastNow.timer); toastNow.el.remove(); }
      t.className = 'ace-toast'; t.textContent = msg; host.append(t); keepClear(t); [60, 400].forEach(ms => setTimeout(() => { if (t.isConnected) keepClear(t); }, ms));   // again once the page has settled
      const me2 = { el: t, timer: setTimeout(() => { t.remove(); if (toastNow === me2) toastNow = null; }, ms || Math.max(2600, Math.min(8000, String(msg).length * 70))) };
      toastNow = me2;
      return t;
    },
    prompt(heading, label, value) {
      return new Promise(res => {
        const sh = AceUI.sheet(heading, `<form><div class="field"><label for="acePr">${esc(label)}</label><input id="acePr" value="${esc(value || '')}" autocomplete="off"></div>
          <button class="btn btn-primary btn-block" type="submit">OK</button></form>`);
        let done = false; const fin = v => { if (!done) { done = true; res(v); } };
        sh.querySelector('form').onsubmit = e => { e.preventDefault(); const v = sh.querySelector('input').value; AceUI.close(); fin(v); };
        const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); fin(null); } }); obs.observe(document.body, { childList: true });
      });
    },
    confirm(heading, text, okLabel) {
      return new Promise(res => {
        const sh = AceUI.sheet(heading, `<p>${esc(text)}</p><div class="row"><button class="btn grow" data-no>Cancel</button><button class="btn btn-primary grow" data-yes>${esc(okLabel || 'OK')}</button></div>`);
        let done = false; const fin = v => { if (!done) { done = true; res(v); } };
        sh.querySelector('[data-yes]').onclick = () => { AceUI.close(); fin(true); };
        sh.querySelector('[data-no]').onclick = () => { AceUI.close(); fin(false); };
        const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); fin(false); } }); obs.observe(document.body, { childList: true });
      });
    },
    level(cond) { // cond from AceStore.condition() or a number 0-5
      const c = typeof cond === 'number' ? (S && S.LEVELS[cond]) || { n: 0, label: 'NOT CHECKED' } : cond;
      return `<span class="lv lv${c.n || 0}">${esc(c.label || 'NOT CHECKED')}</span>`;
    },
    machineUrl: id => `${APP}machine/?id=${encodeURIComponent(id)}`,
    toolUrl: (tool, id) => `${APP}${{ vib: 'vibration/', route: 'route/', cost: 'cost/', map: 'sitemap/' }[tool] || ''}${id ? '?m=' + encodeURIComponent(id) : ''}`
  };
  window.AceUI = AceUI;
  document.addEventListener('keydown', trapKeys);
  // On the sample plant, Send to Ace and Call Ace open the note above instead of a real email or call.
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('main a[href^="mailto:"], .ace-strip a[href^="tel:"], .acebox a[href^="tel:"], .rt-bar a[href^="mailto:"], [data-ace-call]'); if (!a || !S) return;
    const id = page === 'machine' && new URLSearchParams(location.search).get('id'), f = id && S.find(id), site = (f && f.site) || S.currentSite();
    if (!site || !site.demo || (f && f.machine && !f.machine.demo)) return;   // a real machine added in the sample plant sends and calls for real
    e.preventDefault(); e.stopImmediatePropagation(); const tel = /^tel:/.test(a.getAttribute('href')); AceUI.sampleNote(tel ? '' : a.getAttribute('href'), tel);
  }, true);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register(APP + 'sw.js', { scope: APP }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'ace-sw-updated') AceUI.toast('Updated to the latest version'); });
  }
})();
