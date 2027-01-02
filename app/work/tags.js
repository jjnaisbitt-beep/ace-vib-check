/* Printable machine tags (#tags, #tags-MACHINEID) and what opens when someone scans one (#tag-MACHINEID~TAG~NAME).
 * Everything on a sheet is sized in --u (one inch): the screen sets it from the page width, print sets it to 1in, so the preview is the print.
 * Sheets match common label stock: 6 per page like Avery 5164 (4 x 3 1/3 in), 30 per page like Avery 5160 (2 5/8 x 1 in).
 * A tag stays on a machine for years, so its address must too: set window.ACE_TAG_BASE to a permanent address if the app ever moves. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, App = window.App, esc = S.esc, { T, ic } = App;
  const PHONE = '(209) 464-6428', TEL = 'tel:+12094646428', ACE = 'Ace Electric Motor & Pump Co.';

  // ---------- the address in the code ----------
  const plain = (s, n) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, ' ').trim().replace(/ /g, '_').slice(0, n).replace(/[_-]+$/, '');
  /* Hash only, plain characters. The name is there for a phone without the records, so it is the part that gets shorter:
   * the whole address stays inside a small code (84 characters, 37 squares a side) or the next size up when the site's own address is long. */
  function tagUrl(m) {
    const head = (window.ACE_TAG_BASE || UI.APP) + '#tag-' + encodeURIComponent(m.id) + '~' + plain(m.tag, 14) + '~', name = plain(m.name, 28);
    const room = [84, 106, 122].map(c => c - head.length).find(r => r >= Math.min(name.length, 14)); return head + plain(name.replace(/_/g, ' '), Math.max(8, room == null ? 8 : room));
  }
  function readTag(arg) {
    const s = String(arg || ''), all = S.allMachines(), hit = all.find(x => s === x.machine.id || s.startsWith(x.machine.id + '~')), p = s.split('~').map(x => x.replace(/_/g, ' ').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim());
    const t = { id: p[0].slice(0, 80), tag: (p[1] || '').slice(0, 24), name: (p[2] || '').slice(0, 60), machine: hit ? hit.machine : null };
    if (!hit && t.tag && t.name) {   // the plant was set up again: same number and same name is the same machine
      const same = all.filter(x => plain(x.machine.tag, 14) === plain(t.tag, 14) && plain(x.machine.name, 60).startsWith(plain(t.name, 60))); if (same.length === 1) t.machine = same[0].machine;
    }
    return t;
  }

  // ---------- one tag ----------
  const cw = c => ("\u00a0iIljtfr1.,'|!:;() -".includes(c) ? .36 : 'mwMW@%&'.includes(c) ? .95 : /[A-Z0-9#]/.test(c) ? .73 : .61), tw = s => [...s].reduce((a, c) => a + cw(c), 0);
  // Biggest type that fits the box, wrapping between words. Worked out from letter widths so every device prints the same tag.
  function fit(text, w, h, max, min, lh) {
    const words = String(text).split(/[ \n]+/).filter(Boolean); let z = max;
    for (; z > min; z -= .01) { let n = 1, x = 0; const ok = words.every(q => { const l = tw(q) * z; if (l > w) return false; if (x && x + cw(' ') * z + l > w) { n++; x = l; } else x += (x ? cw(' ') * z : 0) + l; return true; }); if (ok && n * z * lh <= h) break; }
    return Math.max(min, z).toFixed(2);
  }
  const u = n => `calc(var(--u)*${n})`, qrs = new Map();
  const qr = m => { const url = tagUrl(m); if (!qrs.has(url)) qrs.set(url, window.AceQR.svg(url, { size: 240 })); return qrs.get(url); };
  const art = m => { try { return window.AceArt.thumb(m.type || 'motor', { size: 200 }); } catch (e) { return ''; } };   // no level: a printed tag must not show a condition
  const nameOf = m => String(m.name || T('Machine')).replace(/\s+/g, ' ').trim().replace(/ (\S{1,2})$/, '\u00a0$1');   // "pump 2" never leaves the 2 alone on a line
  function big(m, site) {
    const area = C.areaOf(m), plate = m.tag || area, name = nameOf(m), pw = 2.3;
    return `<div class="tg tg-big"><div class="tg-top">${plate ? `<span class="tg-plate" style="font-size:${u(fit(plate, pw, .5, .42, .16, 1.1))}">${esc(plate)}</span>` : ''}<span class="tg-where"><b>${esc(site.name || '')}</b>${m.tag && area ? `<i>${esc(area)}</i>` : ''}</span></div>
      <div class="tg-mid"><div class="tg-left"><strong style="font-size:${u(fit(name, 2.02, 1.02, .44, .15, 1.04))}">${esc(name)}</strong><span class="tg-art">${art(m)}</span></div><div class="tg-code">${qr(m)}<em>${esc(T('Scan to report a problem or see its history'))}</em></div></div>
      <div class="tg-foot"><span>${esc(ACE)}</span><b>${PHONE}</b></div></div>`;
  }
  function small(m) {
    const area = C.areaOf(m), name = nameOf(m);
    return `<div class="tg tg-small"><div class="tg-code">${qr(m)}</div><div class="tg-left"><strong style="font-size:${u(fit(name, 1.38, .37, .21, .1, 1.04))}">${esc(name)}</strong>${m.tag || area ? `<span class="tg-id">${m.tag ? `<b style="font-size:${u(fit(m.tag, area ? 1 : 1.4, .17, .14, .08, 1.04))}">${esc(m.tag)}</b>` : ''}${area ? `<i>${esc(area)}</i>` : ''}</span>` : ''}<em>${esc(T('Scan to report a problem'))}</em><span class="tg-ace">${esc(ACE)}<b>${PHONE}</b></span></div></div>`;
  }

  // Ink on paper: the tag keeps these colors in light and dark.
  const PAPER = `
    .tg { --p-ink: #141212; --p-red: #BF1E2E; background: #fff; color: var(--p-ink); overflow: hidden; font-family: var(--font); line-height: 1.04; -webkit-print-color-adjust: exact; print-color-adjust: exact; text-align: left; }
    .tg i, .tg em { font-style: normal; } .tg strong { display: block; font-weight: 900; letter-spacing: -.025em; overflow-wrap: anywhere; } .tg svg { display: block; width: 100%; height: 100%; }
    .tg-big { width: ${u(4)}; height: ${u(3)}; border: ${u(.035)} solid var(--p-ink); border-radius: ${u(.16)}; display: flex; flex-direction: column; }
    .tg-big .tg-top { display: flex; align-items: stretch; justify-content: space-between; height: ${u(.56)}; } .tg-big .tg-plate { display: flex; align-items: center; background: var(--p-ink); color: #fff; font-weight: 900; padding: 0 ${u(.16)}; white-space: nowrap; border-bottom-right-radius: ${u(.14)}; }
    .tg-big .tg-where { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; text-align: right; padding: ${u(.04)} ${u(.15)} 0 ${u(.1)}; font-size: ${u(.135)}; line-height: 1.18; } .tg-where b, .tg-where i { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; } .tg-where b { font-weight: 800; }
    .tg-big .tg-mid { flex: 1; min-height: 0; display: flex; gap: ${u(.1)}; padding: ${u(.1)} ${u(.13)} ${u(.06)} ${u(.16)}; } .tg-big .tg-left { flex: 1; min-width: 0; display: flex; flex-direction: column; } .tg-big strong { flex: none; max-height: ${u(1.06)}; overflow: hidden; }
    .tg-big .tg-art { flex: 1; min-height: 0; margin-top: ${u(.05)}; } .tg-big .tg-art svg { width: auto; max-width: 100%; height: 100%; }
    .tg-big .tg-code { width: ${u(1.5)}; flex: none; text-align: center; } .tg-big .tg-code svg { width: ${u(1.5)}; height: ${u(1.5)}; margin-top: ${u(-.05)}; } .tg-big em { display: block; margin-top: ${u(-.03)}; font-size: ${u(.122)}; font-weight: 800; line-height: 1.14; }
    .tg-big .tg-foot { flex: none; display: flex; align-items: center; justify-content: space-between; height: ${u(.34)}; padding: 0 ${u(.16)}; background: var(--p-red); color: #fff; font-size: ${u(.135)}; font-weight: 700; } .tg-foot b { font-size: ${u(.185)}; font-weight: 900; }
    .tg-small { width: ${u(2.625)}; height: ${u(1)}; display: flex; align-items: center; gap: ${u(.05)}; padding: ${u(.04)} ${u(.09)} ${u(.04)} ${u(.06)}; } .tg-small::before { content: ''; flex: none; height: ${u(.74)}; border-left: ${u(.05)} solid var(--p-red); }
    .tg-small .tg-code { width: ${u(.9)}; height: ${u(.9)}; flex: none; } .tg-small .tg-left { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: center; } .tg-small strong { flex: none; max-height: ${u(.39)}; overflow: hidden; } .tg-small .tg-left > * { flex: none; }
    .tg-small .tg-id { display: flex; align-items: baseline; gap: ${u(.05)}; margin-top: ${u(.035)}; font-size: ${u(.105)}; min-width: 0; white-space: nowrap; } .tg-small .tg-id b { font-weight: 900; } .tg-small .tg-id i { overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
    .tg-small em { margin-top: ${u(.05)}; font-size: ${u(.088)}; white-space: nowrap; font-weight: 700; line-height: 1.12; } .tg-small .tg-ace { margin-top: ${u(.03)}; font-size: ${u(.07)}; line-height: 1.15; } .tg-small .tg-ace b { display: block; font-size: ${u(.09)}; font-weight: 900; color: var(--p-red); }
    .tg-page { position: relative; width: ${u(8.5)}; height: ${u(11)}; background: #fff; overflow: hidden; } .tg-cell { position: absolute; display: grid; place-items: center; }`;
  const SHEET = { big: { per: 6, cols: 2, x: .15625, y: .5, dx: 4.1875, dy: 10 / 3, w: 4, h: 10 / 3, draw: big, label: 'Machine tag', size: '4 × 3 in', hint: '6 on a page' }, small: { per: 30, cols: 3, x: .1875, y: .5, dx: 2.75, dy: 1, w: 2.625, h: 1, draw: small, label: 'Small label', size: '2⅝ × 1 in', hint: '30 on a page' } };
  function page(list, size, site) { const k = SHEET[size]; return `<div class="tg-page">${list.map((m, i) => `<div class="tg-cell" style="left:${u(+(k.x + (i % k.cols) * k.dx).toFixed(4))};top:${u(+(k.y + Math.floor(i / k.cols) * k.dy).toFixed(4))};width:${u(k.w)};height:${u(+k.h.toFixed(4))}">${k.draw(m, site)}</div>`).join('')}</div>`; }
  const pagesOf = (list, size) => { const out = [], n = SHEET[size].per; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

  App.css('tags', PAPER + `
    .view-tags .tg-lay { display: grid; gap: 18px; } .view-tags .tg-lay > * { min-width: 0; }
    .view-tags .tg-hero { padding: 22px 18px; margin: 0 0 16px; display: grid; place-items: center; } .view-tags .tg-hero .tg { box-shadow: 0 2px 3px rgba(0,0,0,.4), 0 18px 34px rgba(0,0,0,.45); }
    .view-tags .tg-small { border-radius: ${u(.06)}; } .view-tags .tg-page .tg-small { border-radius: 0; }
    .view-tags .tg-sizes { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .view-tags .tg-sizes button { min-height: 84px; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 2px; padding: 12px 14px; border-radius: 16px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font: 700 1.02rem var(--font); text-align: left; cursor: pointer; }
    .view-tags .tg-sizes button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--surface); } .view-tags .tg-sizes small { font-weight: 600; opacity: .85; }
    .view-tags h2 { font-size: 1.1rem; margin: 20px 0 10px; } .view-tags .tg-tips { margin: 14px 2px 0; color: var(--ink-2); font-size: .92rem; }
    .view-tags .tg-pages { display: grid; gap: 16px; } .view-tags .tg-page { border-radius: 4px; box-shadow: 0 1px 2px rgba(0,0,0,.18), 0 8px 24px rgba(0,0,0,.12); }
    .view-tags .tg-count { display: flex; justify-content: space-between; gap: 10px; margin: 0 2px 10px; font-weight: 700; } .view-tags .tg-count span { color: var(--muted); }
    @media (min-width: 900px) { .view-tags .tg-lay { grid-template-columns: 380px 1fr; gap: 32px; align-items: start; } .view-tags .tg-ui { position: sticky; top: calc(var(--header-h) + 16px); } .view-tags .sticky-act { position: static; } }
    .tg-pick { display: grid; gap: 2px; max-height: 52vh; overflow: auto; margin-bottom: 14px; } .tg-pick label { display: flex; align-items: center; gap: 14px; min-height: 52px; margin: 0; padding: 4px 2px; font-size: 1rem; color: var(--ink); } .tg-pick small { color: var(--muted); font-weight: 500; display: block; } .tg-pick input { flex: none; }
    .view-tag .steel h1 { margin: 4px 0; font-size: 2rem; font-weight: 800; letter-spacing: -.02em; line-height: 1.08; overflow-wrap: anywhere; } .view-tag .steel p { margin: 0; color: var(--steel-muted); } .view-tag .tg-no { display: inline-block; padding: 4px 12px; border-radius: 8px; background: #fff; color: var(--steel); font-weight: 900; font-size: 1.15rem; }
    .view-tag .tg-acts { display: grid; gap: 10px; margin: 16px 0; } .view-tag .tg-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .view-tag .tg-two .btn { min-height: 60px; border-radius: 16px; padding: 0 10px; }
    .view-tag .tg-yn { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .view-tag .tg-yn .chip { min-height: 56px; border-radius: 16px; }`);
  const PRINT = `@media print { @page { size: 8.5in 11in; margin: 0; } html, body { background: #fff !important; } .ace-app { padding: 0 !important; min-height: 0 !important; } .ace-main { max-width: none !important; margin: 0 !important; padding: 0 !important; } .ace-live, .ace-scrim, .skip-link, .view-tags .tg-ui, .view-tags .vhead, .view-tags .tg-count, .view-tags .backlink { display: none !important; }
    .view-tags .tg-lay, .view-tags .tg-pages { display: block !important; } .view-tags .tg-pages { --u: 1in !important; } .view-tags .tg-page { box-shadow: none !important; border-radius: 0 !important; break-after: page; break-inside: avoid; } .view-tags .tg-page:last-child { break-after: auto; } }`;

  // ---------- the screen ----------
  let size = 'big', pick = null, group = '*', watch = null, sheetCss = null;
  const byPlace = l => l.slice().sort((a, b) => C.areaOf(a).localeCompare(C.areaOf(b), undefined, { numeric: true }) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  function hostNote() { const h = location.hostname; return /^(localhost|127\.|10\.|192\.168\.|\[?::1)/.test(h) || !/^https?:$/.test(location.protocol) ? T('This copy of the app is only on this computer, so tags printed from it will not open on a phone. Print them from the real site.') : ''; }
  App.view('tags', {
    tab: 'more', title: 'Machine tags', wide: true,
    leave() { if (watch) window.removeEventListener('resize', watch); watch = null; if (sheetCss) sheetCss.remove(); sheetCss = null; pick = null; group = '*'; },
    render(el, arg) {
      const site = S.currentSite(), all = byPlace(site.machines), one = arg && all.find(m => m.id === arg), areas = C.areas(site.id).filter(a => a.name);
      if (!all.length) { el.innerHTML = App.head(T('Machine tags'), T('A tag on every machine: scan it to report a problem or see its history.')) + `<div class="card empty"><p>${esc(T('Add your machines first, then print a tag for each one.'))}</p><a class="btn btn-primary" href="${App.link('setup')}">${esc(T('Add machines'))}</a></div>`; return; }
      const ids = new Set(all.map(m => m.id)); if (pick) pick = new Set([...pick].filter(i => ids.has(i))); else { pick = one ? new Set([one.id]) : ids; group = one ? '' : '*'; }
      const priv = !!window.ACE_PRIVATE, note = priv ? '' : hostNote();
      el.innerHTML = `${one ? App.backBtn(one.name, App.link('machine', one.id)) : ''}${App.head(T('Machine tags'), T('A tag on every machine: scan it to report a problem or see its history.'))}
        <div class="tg-lay"><div class="tg-ui"><div class="steel tg-hero" aria-hidden="true"></div>
          <div class="tg-sizes" role="group" aria-label="${esc(T('Size'))}">${Object.keys(SHEET).map(k => `<button type="button" data-size="${k}">${esc(T(SHEET[k].label))}<small>${SHEET[k].size}</small><small>${esc(T(SHEET[k].hint))}</small></button>`).join('')}</div>
          <h2>${esc(T('Which machines'))}</h2><div class="chips"><button type="button" class="chip" data-g="*">${esc(T('All {n}', { n: all.length }))}</button>${areas.map(a => `<button type="button" class="chip" data-g="a:${esc(a.name)}">${esc(a.name)}</button>`).join('')}<button type="button" class="chip" data-list>${esc(T('Pick from the list'))}</button></div>
          <div class="sticky-act"><button class="btn btn-primary btn-block big" type="button" data-print ${priv ? 'disabled' : ''}></button></div>
          <p class="tg-tips">${esc(priv ? T('This is a preview. Printing works on the real site.') : T('In the print window, set the size to Letter and the scale to 100%.'))} ${esc(T('Fits label sheets 5164 (large) and 5160 (small). For wet or outdoor areas use weatherproof labels, or laminate them.'))}</p>${note ? `<p class="notice warn">${esc(note)}</p>` : ''}</div>
        <div><p class="tg-count"></p><div class="tg-pages"></div></div></div>`;
      const $ = q => el.querySelector(q), fitScreen = () => { const h = $('.tg-hero'), p = $('.tg-pages'); if (!h || !p) return; h.style.setProperty('--u', Math.max(60, Math.min(420, (h.clientWidth || 354) - 36) / (size === 'big' ? 4 : 2.625)) + 'px'); p.style.setProperty('--u', (p.clientWidth || 358) / 8.5 + 'px'); };
      const paint = () => {
        const list = all.filter(m => pick.has(m.id)), pages = pagesOf(list, size);
        el.querySelectorAll('[data-size]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.size === size))); el.querySelectorAll('[data-g]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.g === group))); $('[data-list]').setAttribute('aria-pressed', String(!group));
        $('.tg-hero').innerHTML = SHEET[size].draw(list[0] || all[0], site); $('.tg-pages').innerHTML = pages.map(p => page(p, size, site)).join('');
        $('.tg-count').innerHTML = list.length ? `${esc(list.length === 1 ? T('1 tag') : T('{n} tags', { n: list.length }))}<span>${esc(pages.length === 1 ? T('1 page, exactly as it prints') : T('{n} pages, exactly as they print', { n: pages.length }))}</span>` : esc(T('Pick at least one machine.'));
        const b = $('[data-print]'); b.innerHTML = ic('<path d="M7 8V4h10v4M7 17H4V9h16v8h-3M7 14h10v6H7z"/>') + esc(list.length === 1 ? T('Print 1 tag') : T('Print {n} tags', { n: list.length })); b.disabled = priv || !list.length; fitScreen();
      };
      el.querySelectorAll('[data-size]').forEach(b => { b.onclick = () => { size = b.dataset.size; paint(); }; });
      el.querySelectorAll('[data-g]').forEach(b => { b.onclick = () => { group = b.dataset.g; pick = new Set(all.filter(m => group === '*' || C.areaOf(m) === group.slice(2)).map(m => m.id)); paint(); }; });
      $('[data-list]').onclick = () => { const sh = UI.sheet(T('Pick machines'), `<div class="row" style="margin-bottom:8px"><button type="button" class="btn btn-sm grow" data-allon>${esc(T('Tick all'))}</button><button type="button" class="btn btn-sm grow" data-alloff>${esc(T('Clear all'))}</button></div><div class="tg-pick">${all.map(m => `<label><input type="checkbox" value="${esc(m.id)}" ${pick.has(m.id) ? 'checked' : ''}><span class="grow">${esc(m.name)}<small>${esc([m.tag, C.areaOf(m)].filter(Boolean).join(' · '))}</small></span></label>`).join('')}</div><button type="button" class="btn btn-primary btn-block big" data-ok>${esc(T('Use these'))}</button>`);
        const boxes = [...sh.querySelectorAll('input')]; sh.querySelector('[data-allon]').onclick = () => boxes.forEach(b => { b.checked = true; }); sh.querySelector('[data-alloff]').onclick = () => boxes.forEach(b => { b.checked = false; });
        sh.querySelector('[data-ok]').onclick = () => { pick = new Set(boxes.filter(b => b.checked).map(b => b.value)); group = pick.size === all.length ? '*' : ''; UI.close(); paint(); }; };
      $('[data-print]').onclick = () => { if (!priv && pick.size) window.print(); };
      if (!sheetCss) { sheetCss = document.createElement('style'); sheetCss.textContent = PRINT; document.head.append(sheetCss); }   // only while this screen is open: page size rules can't be scoped
      if (watch) window.removeEventListener('resize', watch); watch = fitScreen; window.addEventListener('resize', watch); paint();
    }
  });

  // ---------- someone scanned a tag ----------
  const SIGNS = ['Strange noise', 'Leaking', 'Hot', 'Shaking', 'Will not start', 'Burning smell'];
  App.view('tag', { tab: 'machines', title: 'Machine', render(el, arg) {
    const t = readTag(arg);
    if (t.machine) { const site = S.find(t.machine.id).site; if (S.currentSite().id !== site.id) S.setCurrentSite(site.id); location.replace(App.link('machine', t.machine.id)); return; }
    const H = window.AceHandoff, name = t.name || t.tag || T('This machine');
    el.innerHTML = `<div class="steel">${t.tag && t.name ? `<span class="tg-no">${esc(t.tag)}</span>` : ''}<h1>${esc(name)}</h1><p>${esc(T("This device doesn't have this plant's records."))} ${esc(T('You can still report a problem.'))}</p></div>
      ${H.inBrowser() ? `<p class="notice">${esc(T('Have Ace on your home screen? Open it there; the records are in that app.'))}</p>` : ''}
      <div class="tg-acts"><button class="btn btn-primary btn-block big" type="button" data-report>${ic('plus')}${esc(T('Report a problem'))}</button>
        <div class="tg-two"><a class="btn" href="${TEL}">${ic('phone')}${esc(T('Call Ace'))}</a><button class="btn" type="button" data-get>${ic('sheet')}${esc(T('Get the records'))}</button></div></div><div data-form></div>`;
    el.querySelector('[data-get]').onclick = () => { const sh = UI.sheet(T('Get the records'), `<p>${esc(T('Ask your lead to open Ace, tap More, then "Send this plant to another device". Open the file they send you here.'))}</p><button class="btn btn-primary btn-block big" type="button" data-file>${ic('sheet')}${esc(T('Choose the file'))}</button>`); sh.querySelector('[data-file]').onclick = H.pickFile; };
    el.querySelector('[data-report]').onclick = e => {
      e.currentTarget.hidden = true; const box = el.querySelector('[data-form]'); let down = null;
      box.innerHTML = `<form class="card"><h2 tabindex="-1">${esc(T('What is wrong?'))}</h2><div class="chips" style="margin-bottom:12px">${SIGNS.map(s => `<button type="button" class="chip" data-sign="${esc(T(s))}">${esc(T(s))}</button>`).join('')}</div>
        <div class="field"><label for="tgWhat">${esc(T('In your words'))}</label><textarea id="tgWhat" rows="2" maxlength="600"></textarea><p class="hint" role="alert" id="tgMsg"></p></div>
        <div class="field"><span class="label">${esc(T('Is the machine down?'))}</span><div class="tg-yn"><button type="button" class="chip" data-down="1" aria-pressed="false">${esc(T('Yes, it is down'))}</button><button type="button" class="chip" data-down="0" aria-pressed="false">${esc(T('No, still running'))}</button></div></div>
        <div class="field"><label for="tgWho">${esc(T('Your name'))}</label><input id="tgWho" autocomplete="name" maxlength="60" value="${esc(C.me())}"></div>
        <button class="btn btn-primary btn-block big" type="submit">${ic('send')}${esc(T('Send it to your lead'))}</button><p class="hint">${esc(T('Opens your own texts, email or sharing. You pick who gets it.'))}</p></form>`;
      const what = box.querySelector('#tgWhat'); box.querySelectorAll('[data-sign]').forEach(b => { b.onclick = () => { const v = what.value.trim(); if (!v.includes(b.dataset.sign)) what.value = v ? v + ', ' + b.dataset.sign.toLowerCase() : b.dataset.sign; }; });
      box.querySelectorAll('[data-down]').forEach(b => { b.onclick = () => { down = b.dataset.down === '1'; box.querySelectorAll('[data-down]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }; });
      box.querySelector('form').onsubmit = ev => { ev.preventDefault(); const v = what.value.trim(); if (!v) { box.querySelector('#tgMsg').textContent = T('Say what is wrong, or tap one above.'); what.focus(); return; }
        const line = v.split('\n')[0]; H.sendReport({ machine: { id: t.id, tag: t.tag, name: t.name }, title: line.slice(0, 100), note: v.length > 100 || v !== line ? v : '', down: !!down, by: box.querySelector('#tgWho').value.trim() }); };
      if (box.scrollIntoView) box.scrollIntoView({ block: 'start', behavior: 'smooth' }); box.querySelector('h2').focus({ preventScroll: true });
    };
  } });
  window.AceTags = { url: tagUrl, read: readTag, fit };
})();
