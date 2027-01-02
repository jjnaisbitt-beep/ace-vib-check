/* Header, tab bar and sheets for the maintenance screens (app/work/). The other pages use app/shared/shell.js; this one has the same header and
 * the same first tab (Home), then its own four. window.AceUI has everything the shared one has, plus:
 * Sheets: AceUI.sheet(title, html, { over, onClose }). over:true opens on top of the open sheet and leaves it as it was;
 * without it the open one is replaced. close() closes the top one, closeAll() all of them. The phone's Back closes the top sheet first.
 * AceUI.guard(ms): for a moment (450 ms) taps do nothing, so the second half of a double tap can't press what appears under the finger.
 * It is armed by itself when a sheet closes and when the screen changes; call it after drawing a new screen in place.
 */
(function () {
  'use strict';
  const me = document.currentScript;
  const src = me.getAttribute('src') ? me.src : '';
  const WORK = src ? new URL('./', src).href : '';     // .../app/work/
  const APP = src ? new URL('../', src).href : new URL('./', location.href.split(/[?#]/)[0]).href;   // .../app/
  const ROOT = src ? new URL('../../', src).href : APP;   // site root (landing page)
  const page = me.dataset.page || '', title = me.dataset.title || document.title;
  const S = window.AceStore; let AceTab = null;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICON = {
    today: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/><path d="m9 15 2 2 4-4"/>',
    machines: '<rect x="6" y="8" width="11" height="9" rx="2"/><path d="M17 11h4v3h-4M9 8V5h5v3M8 17v2.5M15 17v2.5M9.5 11v3M12 11v3M14.5 11v3M6 10.5H3.5v4H6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    work: '<path d="M14.7 6.3a4 4 0 0 0-5.2 5.2L4 17v3h3l5.5-5.5a4 4 0 0 0 5.2-5.2l-2.5 2.5-2.3-.7-.7-2.3 2.5-2.5Z"/>',
    more: '<circle cx="6" cy="6" r="1.8"/><circle cx="12" cy="6" r="1.8"/><circle cx="18" cy="6" r="1.8"/><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/><circle cx="6" cy="18" r="1.8"/><circle cx="12" cy="18" r="1.8"/><circle cx="18" cy="18" r="1.8"/>',
    board: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
    parts: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
    ace: '<path d="M12 3 5 6v5.5c0 4.5 3 7.8 7 9.5 4-1.7 7-5 7-9.5V6l-7-3Z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
    tools: '<path d="M3 11.5h18v7H3zM8 11.5V8a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3.5M3 14.5h18M12 13.5v2"/>',
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>',
    route: '<path d="M5 19c4 0 3-7 7-7s3 7 7 7"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M9 5h11M9 9h7"/><path d="m4 4 1.5 1.5L8 3"/>',
    vibration: '<path d="M2 12h3l2-6 3 12 3-9 2 5 2-2h5"/>',
    sitemap: '<path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Z"/><path d="M9 4v13M15 6.5v13"/>',
    cost: '<circle cx="12" cy="12" r="9"/><path d="M15 9.2c-.5-1-1.6-1.6-3-1.6-1.8 0-3 .9-3 2.2 0 3.2 6 1.8 6 4.8 0 1.3-1.3 2.3-3 2.3-1.5 0-2.7-.7-3.1-1.8M12 6v1.6M12 16.9v1.6"/>'
  };
  // Five buttons on a phone. Home is the app's own Home, in the same place as on every other page. The ones marked 'wide' join them in the side bar on a laptop.
  const NAV = [['home', 'Home', ''], ['today', 'Today', '#today'], ['machines', 'Machines', '#machines', 'wide'], ['plus', 'Report', '#report'], ['work', 'Work', '#work'],
    ['board', 'Board', '#board', 'wide'], ['parts', 'Parts', '#parts', 'wide'], ['ace', 'Ace', '#ace', 'wide'], ['more', 'More', '#more']];
  const T = (s, v) => (window.AceT ? window.AceT(s, v) : v ? Object.keys(v).reduce((r, k) => r.split('{' + k + '}').join(v[k]), s) : s);
  const svg = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

  function build() {
    document.body.classList.add('ace-app');
    const h = document.createElement('header');
    h.className = 'ace-header';
    h.innerHTML = `<a class="logo" href="${APP}" aria-label="Ace Reliability, ${esc(T('Home'))}"><img src="${window.ACE_LOGO || APP + 'shared/ace-logo.png'}" alt="" width="40" height="40"></a>
      <div class="title"><span class="t-full">${esc(title)}</span><span class="t-short" aria-hidden="true">${esc(String(title).split(/\s+/)[0])}</span><small>Ace Reliability</small></div>
      <button class="site-chip" type="button" aria-haspopup="dialog"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg><span></span><em class="tag" hidden>${esc(T('SAMPLE'))}</em><span class="sr-only">, ${esc(T('switch site'))}</span><svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>`;
    document.body.prepend(h);
    // skip link: first thing a keyboard or switch user reaches; moves focus to the page content without touching the URL hash
    const main = document.querySelector('main');
    if (main) {
      const skip = document.createElement('a');
      if (!main.id) main.id = 'ace-content';
      skip.className = 'skip-link'; skip.href = '#' + main.id; skip.textContent = T('Skip to content');
      skip.addEventListener('click', e => { e.preventDefault(); if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1'); main.focus(); });
      document.body.prepend(skip);
    }
    liveRegion();
    const n = document.createElement('nav');
    n.className = 'ace-nav'; n.setAttribute('aria-label', T('Main'));
    n.innerHTML = NAV.map(([k, label, href, wide]) => `<a class="${k === 'plus' ? 'nav-plus' : ''}${wide ? ' nav-wide' : ''}" data-tab="${k}" href="${k === 'home' ? APP : href}"${k === page ? ' aria-current="page"' : ''}>${k === 'plus' ? '<i>' + svg(k) + '</i>' : svg(k)}<span>${T(label)}</span></a>`).join('');
    document.body.append(n);
    const chip = h.querySelector('.site-chip');
    if (chip) { paintChip(); chip.onclick = siteSheet; S.on(paintChip); }
    fitChip(); if (window.ResizeObserver) try { new ResizeObserver(fitChip).observe(h); } catch (e) { /* old browsers keep the ellipsis */ } window.addEventListener('resize', fitChip);
  }
  // On a phone the wide ones live under More, so More is the one that lights up.
  AceTab = k => { const x = NAV.find(n => n[0] === k), on = x && x[3] && !(window.matchMedia && matchMedia('(min-width: 900px)').matches) ? 'more' : k;
    document.querySelectorAll('.ace-nav a').forEach(a => { if (a.dataset.tab === on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }); };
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
    const hasShort = t.querySelector('.t-short').textContent !== t.querySelector('.t-full').textContent;
    if (cut()) chip.classList.add('snug');
    if (over() || cut()) t.classList.add('tight');
    if ((over() || (hasShort && cut())) && t.querySelector('.t-short').textContent !== t.querySelector('.t-full').textContent) t.classList.add('short');
    pin();
  }

  function siteSheet() {
    // Showing the sample plant to someone: only the sample is listed, never the tech's own sites, and the way back comes first (as on the other pages).
    const cur = S.currentSite(), showing = S.showing();
    const body = `${showing ? `<button class="btn btn-primary btn-block" type="button" data-back style="margin-bottom:12px">${esc(T('Back to my sites'))}</button>` : ''}<ul class="list">${S.shownSites().map(s => `<li><button class="item" data-s="${esc(s.id)}">
        <span class="dot ${s.id === cur.id ? 'lv1' : ''}"></span><span class="grow"><b>${esc(S.siteLabel(s))}</b><small>${esc(s.machines.length === 1 ? T('1 machine') : T('{n} machines', { n: s.machines.length }))}${s.customer ? ' · ' + esc(s.customer) : ''}</small></span></button></li>`).join('')}</ul>
      ${showing ? '' : `<div class="row" style="margin-top:12px"><button class="btn btn-primary grow" data-new>${esc(T('Add a site'))}</button><a class="btn" href="${APP}#sites">${esc(T('Manage'))}</a></div>`}`;
    const sh = AceUI.sheet(T(showing ? 'Sample plant' : 'Switch site'), body);
    const bk = sh.querySelector('[data-back]'); if (bk) bk.onclick = () => { AceUI.close(); const s = S.endShowing(); paintChip(); window.dispatchEvent(new CustomEvent('ace:site', { detail: s })); };
    sh.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { AceUI.close(); pick(b.dataset.s); });
    const nw = sh.querySelector('[data-new]'); if (nw) nw.onclick = async () => {
      const name = await AceUI.prompt(T('New site'), T('Site or customer name'), '');
      if (name && name.trim()) { AceUI.close(); const s = S.addSite({ name: name.trim() }); pick(s.id, true); }
    };
  }
  function pick(id, force) {
    if (!force && id === S.currentSite().id) return;
    const s = S.setCurrentSite(id); paintChip();
    const ev = new CustomEvent('ace:site', { detail: s, cancelable: true });
    if (window.dispatchEvent(ev) && !ev.defaultPrevented && !window.__aceHandlesSite) location.reload();
  }

  // ---------- UI helpers ----------
  let scrim = null, live = null, guardTill = 0; const stack = [];   // stack: open sheets, the top one last; scrim is the top one
  const FOCUSABLE = 'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"],summary';
  const focusables = root => [...root.querySelectorAll(FOCUSABLE)].filter(el => !el.closest('[hidden],[inert]') && el.getAttribute('aria-hidden') !== 'true');
  // Real taps only (detail 0 is a key press; code that calls click() is not trusted), so nothing but a stray finger is stopped.
  // The count starts again once the new screen is painted, and goes by when the finger landed, so a slow phone is covered too.
  let guardNo = 0; const now = () => performance.now();
  const guard = ms => { const no = ++guardNo, till = () => { if (no === guardNo) guardTill = Math.max(guardTill, now() + (ms || 450)); }; till(); if (window.requestAnimationFrame) requestAnimationFrame(() => setTimeout(till, 0)); };
  window.addEventListener('click', e => { if (e.isTrusted && e.detail > 0 && e.timeStamp < guardTill) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

  /* The phone's Back. An open sheet adds a history entry at the same address, marked { aceSheet: n }. Back then lands on the entry below it,
     and the sheet closes. A sheet closed any other way leaves its entry behind; Back passes over it, and the next sheet uses it again. */
  const mark = () => { try { return Number((window.history.state || {}).aceSheet) || 0; } catch (e) { return 0; } };
  let atMark = mark(), atUrl = document.URL, onLanded = null;
  function addMark() { if (mark() >= stack.length) return; try { history.pushState({ aceSheet: stack.length }, ''); } catch (e) {} atMark = mark(); atUrl = document.URL; }
  window.addEventListener('popstate', () => {
    const was = atMark, same = document.URL === atUrl; atMark = mark(); atUrl = document.URL;
    if (onLanded) { const f = onLanded; onLanded = null; return f(); }
    if (!same || !was || atMark >= was) return;
    if (scrim) AceUI.close(); else history.back();
  });
  window.addEventListener('hashchange', () => { atMark = mark(); atUrl = document.URL; });
  window.addEventListener('pageshow', () => { atMark = mark(); atUrl = document.URL; });
  // Step off any left-behind sheet entry first, then run fn: for code that replaces the current address.
  function offMark(fn) { const n = mark(); if (!n) return fn(); let done = false; const go = () => { if (!done) { done = true; onLanded = null; fn(); } }; onLanded = go; setTimeout(go, 400); history.go(-n); }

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
  const S36 = () => Date.now().toString(36) + stack.length;
  const AceUI = {
    APP, ROOT, WORK, esc, showsSaveErrors: true,
    sheet(heading, html, opts) {
      const o = opts || {}, replaced = !o.over && !!scrim; if (!o.over) AceUI.closeAll();
      const from = document.activeElement, hid = 'aceSheetH' + S36();
      scrim = document.createElement('div'); scrim.className = 'ace-scrim';
      scrim.innerHTML = `<div class="ace-sheet" role="dialog" aria-modal="true" aria-labelledby="${hid}" tabindex="-1"><div class="sheet-head"><h2 id="${hid}">${esc(heading)}</h2>
        <button class="btn btn-sm btn-ghost" type="button" data-close>${esc(T('Close'))}</button></div><div class="sheet-body">${html}</div></div>`;
      const mine = scrim, opened = Date.now();
      // the second half of a double tap lands on the dark part; it must not close what the first half opened
      scrim.addEventListener('click', e => { if (e.target === mine ? !(e.isTrusted && Date.now() - opened < 350) : e.target.closest('[data-close]')) AceUI.close(); });
      // everything behind the sheet is inert while it is open (no tabbing or screen-reader browsing into the page)
      const inerted = [...document.body.children].filter(el => el !== live && !el.hasAttribute('inert') && el.tagName !== 'SCRIPT');
      inerted.forEach(el => el.setAttribute('inert', ''));
      document.body.append(scrim);
      document.documentElement.classList.add('ace-lock');
      stack.push({ scrim, from, inerted, onClose: o.onClose }); addMark(); if (!replaced) { guardTill = 0; guardNo++; }
      const sh = scrim.querySelector('.ace-sheet');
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
      const s = stack.pop(); if (!s) return;
      s.scrim.remove(); scrim = stack.length ? stack[stack.length - 1].scrim : null;
      s.inerted.forEach(el => el.removeAttribute('inert'));
      if (!scrim) { document.documentElement.classList.remove('ace-lock'); if (window.visualViewport) { visualViewport.removeEventListener('resize', fitViewport); visualViewport.removeEventListener('scroll', fitViewport); } }
      guard();
      if (s.from && s.from.focus && s.from.isConnected) s.from.focus();
      if (s.onClose) s.onClose();
    },
    closeAll() { while (scrim) AceUI.close(); },
    guard, offMark,
    isOpen: () => !!scrim, svg, icons: ICON,
    setTab: k => AceTab && AceTab(k),
    setTitle: t => { const h = document.querySelector('.ace-header .title'); if (h) { h.querySelector('.t-full').textContent = t; h.querySelector('.t-short').textContent = t; fitChip(); } document.title = t + ' | Ace Reliability'; },
    toast(msg, ms) {
      const host = liveRegion() || document.documentElement, t = document.createElement('div');
      t.className = 'ace-toast'; t.textContent = msg; host.append(t);
      setTimeout(() => t.remove(), ms || Math.max(2600, Math.min(8000, String(msg).length * 70)));
      return t;
    },
    // A new version is saved on this device. It shows after a reload; the person picks the moment, so nothing half typed is lost.
    updateBar() {
      if (document.querySelector('.ace-update')) return;
      const b = document.createElement('div'); b.className = 'ace-update'; b.setAttribute('role', 'status');
      b.innerHTML = `<span>${esc(T('A new version is ready.'))}</span><button class="btn btn-sm btn-primary" type="button">${esc(T('Reload'))}</button><button class="btn btn-sm btn-ghost" type="button">${esc(T('Later'))}</button>`;
      const [go, later] = b.querySelectorAll('button'); go.onclick = () => (window.__aceReload || (() => location.reload()))(); later.onclick = () => b.remove();
      document.body.append(b); return b;
    },
    prompt(heading, label, value) {
      return new Promise(res => {
        const sh = AceUI.sheet(heading, `<form><div class="field"><label for="acePr">${esc(label)}</label><input id="acePr" value="${esc(value || '')}" autocomplete="off"></div>
          <button class="btn btn-primary btn-block" type="submit">${esc(T('OK'))}</button></form>`);
        let done = false; const fin = v => { if (!done) { done = true; res(v); } };
        sh.querySelector('form').onsubmit = e => { e.preventDefault(); const v = sh.querySelector('input').value; AceUI.close(); fin(v); };
        const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); fin(null); } }); obs.observe(document.body, { childList: true });
      });
    },
    // On the sample plant nothing made up is ever sent: the email and call buttons say what they do on a real machine, as on the live pages.
    sampleNote(mail, call) {
      const sh = AceUI.sheet(T('This is a sample'), `<p>${esc(call ? T('On a real machine this calls Ace at (209) 464-6428.') : T('On a real machine this opens an email to Ace, filled in and ready to send.'))}</p><p>${esc(T('This plant is made up. Nothing was sent.'))}</p>
        <button class="btn btn-primary btn-block" type="button" data-close>${esc(T('OK'))}</button>${mail ? `<a class="btn btn-block" style="margin-top:10px" data-look href="${esc(mail.replace(/([?&]subject=)(?!SAMPLE)/, '$1SAMPLE%3A%20'))}">${esc(T('Look at the email'))}</a>` : ''}`);
      const a = sh.querySelector('[data-look]'); if (a) a.addEventListener('click', () => setTimeout(AceUI.close, 400));
    },
    confirm(heading, text, okLabel) {
      return new Promise(res => {
        const sh = AceUI.sheet(heading, `<p>${esc(text)}</p><div class="row"><button class="btn grow" data-no>${esc(T('Cancel'))}</button><button class="btn btn-primary grow" data-yes>${esc(okLabel || T('OK'))}</button></div>`);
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

  // ---------- storage: one calm band under the header ----------
  // store.js fires 'ace:save-failed' when a write did not land and 'ace:storage-high' when space runs low.
  let bar = null;
  const LATER = 'ace-room-later';
  function sizeBar() { document.documentElement.style.setProperty('--bar-h', bar ? bar.offsetHeight + 'px' : '0px'); }
  function hideBar() { if (bar) { bar.remove(); bar = null; sizeBar(); } }
  function showBar(kind, title, text) {
    if (!document.body) return; if (bar && bar.dataset.kind === kind) return; hideBar();
    bar = document.createElement('section'); bar.className = 'ace-bar no-print ' + kind; bar.dataset.kind = kind; bar.setAttribute('role', kind === 'full' ? 'alert' : 'status');
    bar.innerHTML = `<p><b>${esc(title)}</b>${esc(text)}</p><div class="row"><button class="btn btn-sm btn-dark" type="button" data-bk>${esc(T('Save a backup'))}</button><button class="btn btn-sm" type="button" data-room>${esc(T('Make room'))}</button>${kind === 'full' ? '' : `<button class="btn btn-sm btn-ghost" type="button" data-later>${esc(T('Later'))}</button>`}</div>`;
    bar.querySelector('[data-bk]').onclick = AceUI.saveBackup;
    bar.querySelector('[data-room]').onclick = () => { if (window.App && App.room) App.room(); else location.href = APP + 'settings/'; };
    const l = bar.querySelector('[data-later]'); if (l) l.onclick = () => { try { localStorage.setItem(LATER, Date.now()); } catch (e) {} hideBar(); };
    const h = document.querySelector('.ace-header'); if (h) h.after(bar); else document.body.prepend(bar); sizeBar();
  }
  AceUI.saveBackup = async () => {   // records only, so it works on a full device; Settings can add the photos
    let all; try { all = await (S.exportFull ? S.exportFull() : S.exportJSON()); } catch (e) { all = S.exportJSON(); }
    const d = new Date(), p = n => String(n).padStart(2, '0'), a = document.createElement('a'), u = URL.createObjectURL(new Blob([JSON.stringify(all)], { type: 'application/json' }));
    a.href = u; a.download = `ace-reliability-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    AceUI.toast(T('Backup saved. Look in your downloads. Photos are not in it.'), 5000);
  };
  const failed = e => {
    const x = (e && e.detail) || {}, quota = /quota|full/i.test(x.name + ' ' + x.message) || x.code === 22;
    // the store first tries to pack old jobs away by itself; speak up only when that did not help
    if (quota && S && S.makeRoom && !(e && e.aceLate)) return void setTimeout(() => { if (S.saveError) failed({ aceLate: true, detail: x }); }, 700);
    if (quota) showBar('full', T('This device is full'), T('New work is not being kept. Save a backup, then make room.'));
    else showBar('full', T('This browser is not keeping your work'), T('It is lost when you close this page. Save a backup, or open the app in another browser.'));
  };
  window.addEventListener('ace:save-failed', failed);
  window.addEventListener('ace:storage-high', () => {
    let t = 0; try { t = Number(localStorage.getItem(LATER)) || 0; } catch (e) {}
    if (bar || Date.now() - t < 7 * 864e5) return;
    showBar('high', T('This device is getting full'), T('Everything is saved. Make room soon so it stays that way.'));
  });
  window.addEventListener('resize', sizeBar);
  if (S) S.on(() => { if (!bar) return; if (bar.dataset.kind === 'full') { if (!S.saveError) { hideBar(); AceUI.toast(T('Saving works again. Everything is kept.')); } } else if (S.usage && S.usage().pct < 60) hideBar(); });
  document.addEventListener('keydown', trapKeys);
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('main a[href^="mailto:"]:not([data-mail]), a[data-send="call"], .ace-row a[href^="tel:"]'); if (!a || !S || !S.currentSite().demo) return;
    const C = window.AceCMMS, cur = window.App && window.App.cur && window.App.cur(), id = (cur && cur.arg) || '', j = C && C.job && C.job(id), f = S.find((j && j.machineId) || id);
    if (f.machine ? !f.machine.demo : j && !j.demo && !j.machineId) return;   // a real machine added in the sample plant sends and calls for real
    e.preventDefault(); e.stopImmediatePropagation(); const tel = /^tel:/.test(a.getAttribute('href')); AceUI.sampleNote(tel ? '' : a.getAttribute('href'), tel);
  }, true);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.ACE_PRIVATE) {
    navigator.serviceWorker.register(APP + 'sw.js', { scope: APP }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'ace-sw-updated') AceUI.updateBar(); });
  }
})();
