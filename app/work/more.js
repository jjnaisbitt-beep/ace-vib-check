/* More: everything that is not on the five buttons, in four short groups. Also the small 'tool' screen a trial copy shows for
 * pages that only exist on the main site (window.ACE_PRIVATE). */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, esc = S.esc, { T, ic } = App;
  const PHONE = '(209) 464-6428', TEL = 'tel:+12094646428';
  const NAMES = { route: 'PM route', vib: 'Vibration check', map: 'Site map', cost: 'Running cost', report: 'Condition report', settings: 'Settings and backup', sites: 'Sites' };
  const page = (name, path) => window.ACE_PRIVATE ? '#tool-' + name : UI.APP + path;
  const gear = '<path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>';
  const pin = '<path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/>', doc = '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>', globe = '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>';
  const words = (title, sub) => `<span class="grow"><b>${esc(T(title))}</b>${sub ? `<span>${esc(T(sub))}</span>` : ''}</span>`;
  const row = (icon, title, sub, href) => `<li><a class="m-row" href="${esc(href)}"><i class="m-ic">${ic(icon)}</i>${words(title, sub)}${ic('chev', 'chev')}</a></li>`;
  const act = (icon, title, sub, id, word) => `<li><button class="m-row" type="button" id="${id}"><i class="m-ic">${ic(icon)}</i><span class="grow"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span>${word ? `<span class="m-do">${esc(word)}</span>` : ic('chev', 'chev')}</button></li>`;
  const down = '<path d="M12 4v11M8 11.5l4 3.5 4-3.5M5 20h14"/>';
  const num = n => n.toLocaleString(window.AceLocale()), day = t => new Date(t).toLocaleDateString(window.AceLocale(), { month: 'long', day: 'numeric' });
  // How full this browser's own storage is. The store knows; the count here is for a version that can't say.
  function usage() { try { if (S.usage) return S.usage(); const used = JSON.stringify(S.get()).length, limit = 5.2e6; return { used, limit, pct: Math.round(100 * used / limit) }; } catch (e) { return null; } }
  const group = (title, rows, after) => `<section class="m-group"><h2>${esc(T(title))}</h2><ul>${rows.join('')}</ul>${after || ''}</section>`;

  function render(el) {
    const who = C.me(), lang = window.AceLang(), last = S.get().lastBackup, any = S.allMachines().length > 0, here = !(S.backend && S.backend.shared);
    const H = window.AceHandoff, site = S.currentSite(), P = window.AceSetup, half = P && P.progress ? P.progress(site.id) : null, wait = P && P.waiting && site.machines.length ? P.waiting(site.id) : { n: 0 }, b = H && H.backupDue ? H.backupDue() : null, u = here ? usage() : null;
    const lastSay = last ? T('Last backup: {date}.', { date: day(last) }) : T('No backup saved yet'), nudge = here && b && b.due;
    const more = half ? `<li><a class="m-row" href="#setup"><i class="m-ic">${ic('machines')}</i><span class="grow"><b>${esc(T('Keep building {plant}', { plant: half.name }))}</b><span>${esc(half.text)}</span></span>${ic('chev', 'chev')}</a></li>` : row('machines', 'Set up more machines', 'Add a few or a whole list', '#setup');
    const waitRow = wait.n ? `<li><a class="m-row" href="#setup-more"><i class="m-ic">${ic('check')}</i><span class="grow"><b>${esc(T('Add checks to more machines'))}</b><span>${esc(wait.when ? T(wait.n === 1 ? '1 machine has none yet. A good day is {d}.' : '{n} machines have none yet. A good day is {d}.', { n: num(wait.n), d: day(C.toDate(wait.when)) }) : T(wait.n === 1 ? '1 machine has none yet.' : '{n} machines have none yet.', { n: num(wait.n) }))}</span></span>${ic('chev', 'chev')}</a></li>` : '';
    const pct = u ? Math.max(1, Math.min(100, Math.round(Number(u.pct) || 0))) : 0, store = u ? `<div class="m-use${pct >= 70 ? ' full' : ''}"><b>${esc(T('Storage used'))}</b><span class="m-bar" role="img" aria-label="${esc(T('{n} percent used', { n: pct }))}"><i style="width:${pct}%"></i></span><span>${esc(T('{n} percent', { n: pct }))}</span></div>${pct >= 70 ? `<p class="m-saved">${esc(T('Getting full. Save a copy now, then remove a site or the sample plant you no longer use.'))}</p>` : ''}` : '';
    const saved = here ? store + `<p class="m-saved">${esc(T('Saved on this device only.'))}${last ? ' ' + esc(lastSay) : ''}</p>` : '';
    el.innerHTML = `${App.head(T('More'))}${nudge ? `<section class="m-nudge"><i class="m-ic">${ic(down)}</i><div class="grow"><h2>${esc(T('{n} days of work are on this device only', { n: b.days }))}</h2><p>${esc(T('One tap saves a copy you can keep somewhere else.'))}</p></div><button class="btn btn-dark" type="button" id="mNudge">${esc(T('Back it up'))}</button></section>` : ''}<div class="m-cols">
      ${group('Manage', [row('machines', 'Machines', 'History, PMs and parts for each one', '#machines'), row('board', 'Board', 'The plant in 60 seconds', '#board'), row('repeat', 'All PMs', 'Every schedule and the calendar', '#pms'), row('parts', 'Parts', 'What is on the shelf and where', '#parts'), row('qr', 'Machine tags', 'Print a tag, scan it, see the machine', '#tags'),
        more, waitRow, row('list', 'PM library', 'Ready-made checks by machine type', '#templates')])}
      ${group('This device', [here && any && H && H.backup ? act(down, T('Back up everything'), last ? T('One file you can keep somewhere else') : lastSay, 'mCopy', T('Save')) : '', here && site.machines.length && H && H.sendPlant ? act('send', T('Send this plant to another device'), T('A file with every machine, check and job'), 'mPlant') : '', H ? row('share', 'Open a link or file', 'A job or a plant someone sent you', '#in') : '', row(pin, NAMES.sites, 'Add a site or switch between them', page('sites', '#sites')), row(gear, NAMES.settings, '', page('settings', 'settings/')),
        `<li><button class="m-row" type="button" id="mWho"><i class="m-ic">${ic('user')}</i><span class="grow"><b>${esc(T('Your name'))}</b><span>${esc(who || T('Goes on the jobs you close'))}</span></span><span class="m-do">${esc(who ? T('Change') : T('Add'))}</span></button></li>`,
        `<li class="m-row m-lang"><i class="m-ic">${ic(globe)}</i><b class="grow" id="mLangL">${esc(T('Language'))}</b><div class="m-seg" role="group" aria-labelledby="mLangL"><button type="button" lang="en" data-lang="en" aria-pressed="${lang === 'en'}">English</button><button type="button" lang="es" data-lang="es" aria-pressed="${lang === 'es'}">Español</button></div></li>`], saved)}
      <section class="steel m-ace"><img src="${esc(window.ACE_LOGO || UI.APP + 'shared/ace-logo.png')}" alt="" width="64" height="64"><h2>${esc(T('Your partner in reliability'))}</h2>
        <p>${esc(T('Ace Electric Motor & Pump, Stockton. Motors, pumps, electrical and field service.'))}</p>
        <a class="btn btn-primary big btn-block" href="#ace">${ic('ace')}${esc(T('Ask Ace'))}</a><a class="btn big btn-block" href="${TEL}">${ic('phone')}${esc(T('Call {phone}', { phone: PHONE }))}</a></section></div>`;
    const copy = async () => { if (await H.backup()) App.refresh(); }; ['#mNudge', '#mCopy'].forEach(k => { const x = el.querySelector(k); if (x) x.onclick = copy; });
    const mp = el.querySelector('#mPlant'); if (mp) mp.onclick = () => H.sendPlant(site.id);
    el.querySelector('#mWho').onclick = async () => { const n = await UI.prompt(T('Your name'), T('Name on the jobs you close'), who); if (n == null) return; const v = String(n).trim().slice(0, 60); S.setSettings({ who: v }); if (v) C.addPerson(S.currentSite().id, v); App.refresh(); const b = document.getElementById('mWho'); if (b) b.focus({ preventScroll: true }); };
    el.querySelectorAll('[data-lang]').forEach(b => { b.onclick = () => { if (b.dataset.lang === window.AceLang()) return; window.AceLang(b.dataset.lang); location.reload(); }; });
  }
  App.view('more', { tab: 'more', title: 'More', wide: true, render });
  App.view('tool', { tab: 'more', title: a => NAMES[a] || 'Tools', render(el, a) {
    el.innerHTML = `${App.backBtn('More', '#more')}${App.head(T(NAMES[a] || 'Tools'))}<p>${esc(T('This tool lives on the main site and is not part of this trial copy.'))}</p><a class="btn" href="#today">${esc(T('Back to today'))}</a>`; } });

  App.css('more', `
.view-more .m-cols { display: grid; gap: 24px; }
.view-more .m-group h2 { margin: 0 4px 10px; font-size: 1.1rem; font-weight: 800; }
.view-more .m-group ul { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 20px; box-shadow: var(--shadow); overflow: hidden; }
.view-more .m-group li + li { border-top: 1px solid var(--line); }
.view-more .m-row { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 68px; padding: 10px 14px; background: none; border: 0; color: inherit; font: inherit; text-align: left; text-decoration: none; -webkit-tap-highlight-color: transparent; }
.view-more a.m-row, .view-more button.m-row { cursor: pointer; } .view-more a.m-row:active, .view-more button.m-row:active { background: var(--surface-2); } .view-more .m-row:focus-visible { outline-offset: -3px; }
.view-more .m-row b { display: block; font-size: 1.05rem; line-height: 1.25; } .view-more .grow > span { display: block; color: var(--muted); font-size: .92rem; line-height: 1.3; margin-top: 1px; overflow-wrap: anywhere; }
.view-more .m-ic { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 13px; color: #fff; background: linear-gradient(150deg, var(--steel-3), var(--steel) 70%); box-shadow: inset 0 1px 0 rgba(255,255,255,.22); } .view-more .m-ic .ic { width: 23px; height: 23px; }
.view-more .m-do { color: var(--accent-ink); font-weight: 700; }
.view-more .m-lang { flex-wrap: wrap; } .view-more .m-seg { display: flex; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--control-line); } .view-more .m-seg button { min-height: 48px; padding: 0 14px; border: 0; border-radius: 999px; background: none; color: var(--ink); font: 700 .95rem var(--font); cursor: pointer; } .view-more .m-seg button[aria-pressed="true"] { background: var(--ink); color: var(--surface); }
.view-more .m-nudge { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin: 0 0 20px; padding: 16px; border-radius: 20px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); } .view-more .m-nudge h2 { font-size: 1.1rem; font-weight: 800; margin: 0 0 2px; } .view-more .m-nudge p { margin: 0; color: var(--ink-2); } .view-more .m-nudge .grow { min-width: 190px; } .view-more .m-nudge .btn { min-height: 52px; } @media (max-width: 599px) { .view-more .m-nudge .btn { width: 100%; } }
.view-more .m-use { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 12px; margin: 14px 4px 0; color: var(--ink-2); } .view-more .m-use b { color: var(--ink); } .view-more .m-bar { display: block; height: 10px; border-radius: 5px; background: var(--line-2); overflow: hidden; } .view-more .m-bar i { display: block; height: 100%; min-width: 6px; border-radius: 5px; background: var(--ink); } .view-more .m-use.full .m-bar i { background: var(--watch); }
.view-more .m-saved { margin: 10px 4px 0; color: var(--ink-2); font-weight: 600; }
.view-more .m-ace { margin: 0; padding: 22px 20px 20px; background: radial-gradient(110% 70% at 10% -5%, #5a5252, transparent 62%), linear-gradient(165deg, var(--steel-2), var(--steel) 60%); } .view-more .m-ace img { background: #fff; border-radius: 14px; object-fit: contain; margin-bottom: 14px; } .view-more .m-ace h2 { font-size: 1.55rem; font-weight: 800; letter-spacing: -.02em; margin: 0 0 6px; } .view-more .m-ace p { color: var(--steel-muted); margin-bottom: 18px; } .view-more .m-ace .btn + .btn { margin-top: 10px; }
@media (min-width: 900px) { .view-more .m-cols { grid-template-columns: 1fr 1fr; align-items: start; gap: 28px; } .view-more a.m-row:hover, .view-more button.m-row:hover { background: var(--surface-2); } }
`);
})();
