/* #machines: the plant at a glance.  #machine-ID: one machine's whole story.
 * Both only read and write through AceStore and AceCMMS. Adding a machine and the nameplate form live in nameplate.js (AceNameplate).
 * Extra fields kept on the machine here: area, tag, crit 'A'|'B'|'C', spare 'yes'|'no', photo and plate (photo store keys), parentId, notes.
 * AceMachines.facts(site) -> Map(machineId -> { cond, open, down, late, pms, look, fact }) is the one-pass summary behind the wall; it stays
 * fast with hundreds of machines because every list on the site is walked once, not once per machine. */
(function () {
  'use strict';
  const { T, ic, link } = App, S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, esc = S.esc, NP = () => window.AceNameplate;
  const DAY = 864e5, YEAR = 365 * DAY;
  const typeName = k => (NP() && NP().typeName ? NP().typeName(k) : 'Machine');
  const art = (m, level, size) => (window.AceArt ? window.AceArt.thumb(m.type || 'motor', { level, size: size || 72 }) : '');
  const daysAgo = t => { const n = C.diffDays(C.today(), C.ymd(t)); return n <= 0 ? T('today') : n === 1 ? T('yesterday') : n < 45 ? T('{n} days ago', { n }) : date(t); };
  const date = t => new Date(t).toLocaleDateString(window.AceLocale(), Object.assign({ month: 'short', day: 'numeric' }, new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}));

  const DOWN = { n: 5, key: 'down', label: 'DOWN' };   // what C.lamp() answers for a machine that is down; the wall works it out in its own one pass
  /* Findings often end in "Send this to Ace now." On a screen that already has the button that tells the reader the same thing twice,
   * so what we show is the finding alone. */
  const finding = s => String(s || '').replace(/,? (?:and|y) (?:send|mandar) (?:this|esto) (?:to|a) ace[^.!?]*/gi, '').replace(/(^|[.!?]\s+)(?:send|mandar) (?:this|esto) (?:to|a) ace[^.!?]*[.!?]?\s*/gi, '$1').trim();
  const STILL = ['vfd', 'panel', 'lift', 'dock', 'tank', 'valve'];   // nothing on these turns, so there is no vibration to check

  // "Readings say CALL ACE": what the PM route readings say when the tech's status holds them down (AceStore.condition's over).
  const overSay = ov => T('Readings say {lv}', { lv: ov.label });
  function facts(site) {
    const t = C.today(), by = new Map(); site.machines.forEach(m => by.set(m.id, { cond: S.condition(m), open: 0, down: false, late: 0, pms: 0, now: false }));
    (site.wos || []).forEach(w => { const f = w.status !== 'done' && by.get(w.machineId); if (!f) return; if (w.kind !== 'pm') f.open++; if (w.down) f.down = true; if (w.prio === 1 && w.kind !== 'pm') f.now = true; });
    (site.pms || []).forEach(p => { const f = !p.paused && by.get(p.machineId); if (!f) return; f.pms++; if (C.isYmd(p.next)) f.late = Math.max(f.late, C.diffDays(t, p.next)); });
    site.machines.forEach(m => { const f = by.get(m.id), last = S.lastChecked(m); if (f.down) f.cond = Object.assign({}, DOWN);
      // over: a status the tech tapped (GOOD, Not checked) holds a FIX SOON or CALL ACE reading down; it needs a look all the same.
      f.over = !f.down && f.cond.over && f.cond.n < 3 ? overSay(f.cond.over) : ''; f.look = f.down || f.cond.n >= 3 || !!f.over || !!C.lookAt(m).early;   // the same count as Home, plus what is down
      f.fact = f.down ? ['bad', T('Down now')] : f.over ? ['late', f.over] : f.open ? ['', f.open === 1 ? T('1 job open') : T('{n} jobs open', { n: f.open })] : f.late > 0 ? ['late', f.late === 1 ? T('PM 1 day late') : T('PM {n} days late', { n: f.late })]
        : f.cond.n >= 3 ? ['late', T('Needs a look')] : !f.pms ? ['', T('No PM yet')] : last ? ['', T('Checked {when}', { when: daysAgo(last) })] : ['', T('Not checked yet')]; });
    return by;
  }
  window.AceMachines = { facts, finding };

  // =================================================== the wall ===================================================
  App.css('machines', `
.view-machines .top { padding: 16px; } .view-machines .top-row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; } .view-machines .top-row .grow { flex: 1 1 8.5em; } .view-machines .top h1 { margin: 0; font-size: 1.6rem; font-weight: 800; letter-spacing: -.02em; overflow-wrap: anywhere; } .view-machines .top h1:focus { outline: none; } .view-machines .top p { margin: 2px 0 0; color: var(--steel-muted); }
.view-machines .panel { display: flex; flex-wrap: wrap; gap: 5px 14px; margin: 16px 0; } .view-machines .panel span { display: flex; flex-wrap: wrap; gap: 5px; }
.view-machines .panel i { width: 18px; height: 18px; border-radius: 5px; background: linear-gradient(135deg, rgba(255,255,255,.34), rgba(255,255,255,0) 55%), var(--lv0); box-shadow: inset 0 0 0 1px rgba(255,255,255,.12); transition: opacity .15s; } .view-machines .panel i.off { opacity: .16; }
.view-machines .panel.many i { width: 12px; height: 12px; border-radius: 3px; } .view-machines .panel.many, .view-machines .panel.many span { gap: 4px; } .view-machines .panel.many { column-gap: 10px; }
.view-machines .panel.huge, .view-machines .panel.huge span { gap: 3px; } .view-machines .panel.huge span { display: contents; } .view-machines .panel.huge i { width: 8px; height: 8px; border-radius: 2px; }
.view-machines .panel .l1 { background-color: var(--lv1); } .view-machines .panel .l2 { background-color: var(--lv2); } .view-machines .panel .l3 { background-color: var(--lv3); } .view-machines .panel .l4 { background-color: #E65100; } .view-machines .panel .l5 { background-color: #DE2E3D; box-shadow: 0 0 10px rgba(222,46,61,.75), inset 0 0 0 1px rgba(255,255,255,.25); }
.view-machines .counts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; } .view-machines .counts button { min-height: 74px; padding: 8px 4px; border-radius: 14px; border: 1px solid transparent; background: rgba(255,255,255,.08); color: #fff; font: 700 .8rem/1.15 var(--font); cursor: pointer; -webkit-tap-highlight-color: transparent; }
.view-machines .counts b { display: block; font-size: 1.7rem; line-height: 1.1; font-weight: 800; letter-spacing: -.02em; font-variant-numeric: tabular-nums; } .view-machines .counts button[aria-pressed="true"] { background: #fff; color: #17181A; } .view-machines .counts button:active { transform: scale(.97); }
.view-machines .bar { display: flex; gap: 10px; align-items: center; margin-bottom: 4px; } .view-machines .find { position: relative; flex: 1; min-width: 0; } .view-machines .find input { padding-left: 44px; } .view-machines .find .ic { position: absolute; left: 12px; top: 13px; color: var(--muted); pointer-events: none; }
.view-machines .mode { display: flex; border: 1px solid var(--control-line); border-radius: 12px; overflow: hidden; flex: none; } .view-machines .mode button { width: 48px; height: 48px; display: grid; place-items: center; border: 0; background: var(--surface); color: var(--ink-2); cursor: pointer; } .view-machines .mode button[aria-pressed="true"] { background: var(--ink); color: var(--surface); } .view-machines .mode button:focus-visible { outline-offset: -3px; }
.view-machines .areas.lots section { content-visibility: auto; contain-intrinsic-size: auto 420px; } .view-machines .top [data-add] { flex: none; } .view-machines .more { margin-top: 18px; } .view-machines .sec { margin: 20px 2px 10px; }
.view-machines .wall { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(156px, 1fr)); gap: 12px; }
.view-machines .tile { position: relative; display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); overflow: hidden; }
.view-machines .tile > a { display: flex; flex-direction: column; flex: 1; color: inherit; text-decoration: none; padding: 0 12px 12px; -webkit-tap-highlight-color: transparent; } .view-machines .tile > a:active { background: var(--surface-2); }
.view-machines .tile > a:focus-visible, .view-machines .kids a:focus-visible, .view-machines .rows a:focus-visible { outline-offset: -3px; border-radius: 18px; }
.view-machines .pic { display: grid; place-items: center; margin: 0 -12px 10px; padding: 12px; background: linear-gradient(155deg, var(--surface) 10%, color-mix(in srgb, var(--steel) 13%, var(--surface))); } .view-machines .pic svg { width: 108px; height: 108px; display: block; }
.view-machines .tile b { font-size: 1.02rem; line-height: 1.2; overflow-wrap: anywhere; } .view-machines .tile .mtg { color: var(--muted); font-size: .85rem; font-weight: 600; margin-top: 2px; }
.view-machines .fact { margin-top: auto; padding-top: 8px; font-size: .88rem; font-weight: 700; color: var(--ink-2); } .view-machines .fact.bad { color: var(--alert-ink); } .view-machines .fact.late { color: var(--ink); } .view-machines .fact.late::before, .view-machines .fact.bad::before { content: ''; display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; background: var(--lv4); } .view-machines .fact.bad::before { background: var(--lv5); }
.view-machines .kids { list-style: none; margin: 0; padding: 0 0 4px; } .view-machines .kids a { display: flex; align-items: center; gap: 8px; min-height: 48px; padding: 4px 12px; border-top: 1px solid var(--line); color: inherit; text-decoration: none; font-weight: 700; font-size: .88rem; line-height: 1.2; } .view-machines .kids span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.view-machines .rows { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); overflow: hidden; } .view-machines .rows li + li { border-top: 1px solid var(--line); }
.view-machines .rows a { display: flex; align-items: center; gap: 12px; min-height: 68px; padding: 8px 12px; color: inherit; text-decoration: none; } .view-machines .rows a:active { background: var(--surface-2); } .view-machines .rows .rp { width: 48px; height: 48px; flex: none; } .view-machines .rows .rp svg { width: 100%; height: 100%; } .view-machines .rows b { display: block; line-height: 1.25; overflow-wrap: anywhere; } .view-machines .rows small { color: var(--muted); } .view-machines .rows .fact { margin: 0; padding: 0; text-align: right; flex: 0 1 34%; } .view-machines .rows .kid a { padding-left: 36px; }
.view-machines .none { text-align: center; padding: 26px 16px; } .view-machines .none svg { width: 132px; height: 132px; }
.view-machines .first { text-align: center; padding: 26px 18px 22px; } .view-machines .first .line { display: flex; justify-content: center; gap: 4px; margin-bottom: 12px; } .view-machines .first .line svg { width: 30%; max-width: 120px; height: auto; } .view-machines .first p { color: var(--steel-muted); max-width: 34ch; margin: 0 auto 16px; } .view-machines .first .btn + .btn { margin-top: 10px; }
@media (max-width: 599px) {   /* two across; one left over lies down across the whole row, so no row is half empty */
  .view-machines .wall { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .view-machines .tile:last-child:nth-child(odd) { grid-column: 1 / -1; } .view-machines .tile:last-child:nth-child(odd) > a { display: grid; grid-template-columns: 132px minmax(0, 1fr); grid-template-rows: auto auto 1fr; column-gap: 14px; padding: 0 14px 0 0; }
  .view-machines .tile:last-child:nth-child(odd) .pic { grid-row: 1 / 4; margin: 0; } .view-machines .tile:last-child:nth-child(odd) > a > b { padding-top: 16px; font-size: 1.1rem; } .view-machines .tile:last-child:nth-child(odd) .fact { padding-bottom: 14px; }
}
@media (min-width: 600px) and (max-width: 899px) {   /* small areas share a line on a tablet too */
  .view-machines .areas.few { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0 14px; } .view-machines .areas.few section { display: flex; flex-direction: column; } .view-machines .areas.few .wall { flex: 1; grid-template-columns: minmax(0, 1fr); } .view-machines .areas.few .sec small { display: none; }
  .view-machines .areas.few section:has(.tile:nth-child(2)) { grid-column: span 2; } .view-machines .areas.few section:has(.tile:nth-child(2)) .wall { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .view-machines .areas.few section:has(.tile:nth-child(3)) { grid-column: 1 / -1; } .view-machines .areas.few section:has(.tile:nth-child(3)) .wall { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (min-width: 900px) {
  .view-machines .top { display: grid; grid-template-columns: 1fr minmax(420px, 480px); gap: 4px 28px; align-items: center; padding: 22px; } .view-machines .top-row { grid-column: 1; } .view-machines .panel { grid-column: 1; margin: 12px 0 0; } .view-machines .counts { grid-column: 2; grid-row: 1 / span 2; } .view-machines .counts button { min-height: 92px; font-size: .9rem; } .view-machines .counts b { font-size: 2.1rem; }
  .view-machines .wall { grid-template-columns: repeat(auto-fill, minmax(178px, 1fr)); gap: 14px; } .view-machines .areas.few { display: flex; flex-wrap: wrap; gap: 0 28px; } .view-machines .areas.few section { max-width: 100%; } .view-machines .areas.few .wall { display: flex; flex-wrap: wrap; } .view-machines .areas.few .tile { width: 190px; } .view-machines .areas.few .sec small { display: none; } .view-machines .tile { transition: transform .14s, box-shadow .14s; } .view-machines .tile:hover { transform: translateY(-3px); box-shadow: 0 3px 6px rgba(0,0,0,.08), 0 14px 28px rgba(0,0,0,.12); }
}
@media (prefers-reduced-motion: reduce) { .view-machines .tile:hover, .view-machines .counts button:active { transform: none; } }
`);
  const ui = { q: '', f: 'all' };
  const FILTERS = [['all', 'All'], ['look', 'Needs a look'], ['late', 'PM late'], ['nopm', 'No PM yet']];
  const pass = (f, k) => (k === 'look' ? f.look : k === 'late' ? f.late > 0 : k === 'nopm' ? !f.pms : true);
  const TILES = '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>';

  App.view('machines', { tab: 'machines', title: 'Machines', wide: true, render(el) {
    const site = S.currentSite(), ms = site.machines, add = () => NP().addSheet({ siteId: site.id });
    if (!ms.length) {
      const pick = ['frame_pump', 'motor', 'belt_fan'], dr = site.setupDraft, half = dr && Array.isArray(dr.items) ? dr.items : [];
      if (half.length) {   // "Finish later" in setup: show that nothing was lost
        const kinds = [...new Set(half.map(x => x && x.type).filter(Boolean))].slice(0, 3), n = half.length;
        el.innerHTML = `<div class="steel first"><div class="line">${kinds.map(t => art({ type: t }, undefined, 110)).join('')}</div><h1>${esc(dr.name ? T('{site} is half built', { site: dr.name }) : T('Your plant is half built'))}</h1><p>${esc(n === 1 ? T('1 machine picked so far, and it is saved.') : T('{n} machines picked so far, and they are saved.', { n }))}</p>
          <a class="btn btn-primary btn-block big" href="${link('setup')}">${esc(T('Keep building'))}</a><button class="btn btn-block" type="button" data-add>${ic('plus')}${esc(T('Add one machine by itself'))}</button></div>`;
        el.querySelector('[data-add]').onclick = add; return;
      }
      el.innerHTML = `<div class="steel first"><div class="line">${pick.map(t => art({ type: t }, undefined, 110)).join('')}</div><h1>${esc(T('Your machines go here'))}</h1><p>${esc(T('Start with the one that worries you most. It takes about a minute.'))}</p>
        <button class="btn btn-primary btn-block big" type="button" data-add>${ic('plus')}${esc(T('Add a machine'))}</button><a class="btn btn-block" href="${link('setup')}">${esc(T('Set up the whole plant'))}</a></div>`;
      el.querySelector('[data-add]').onclick = add; return;
    }
    const F = facts(site), n = Object.fromEntries(FILTERS.map(([k]) => [k, ms.filter(m => pass(F.get(m.id), k)).length])), areas = C.areas(site.id), ids = new Set(ms.map(m => m.id));
    const kidsOf = new Map(); ms.forEach(m => { if (m.parentId && ids.has(m.parentId) && m.parentId !== m.id) { if (!kidsOf.has(m.parentId)) kidsOf.set(m.parentId, []); kidsOf.get(m.parentId).push(m); } });
    if (!n[ui.f]) ui.f = 'all';
    el.innerHTML = `<div class="steel top"><div class="top-row"><div class="grow"><h1>${esc(T('Machines'))}</h1><p>${esc(ms.length === 1 ? T('1 machine at {site}', { site: S.siteLabel(site) }) : T('{n} machines at {site}', { n: ms.length, site: S.siteLabel(site) }))}</p></div><button class="btn" type="button" data-add aria-label="${esc(T('Add a machine'))}">${ic('plus')}${esc(T('Add'))}</button></div>
      <div class="panel${ms.length > 150 ? ' many huge' : ms.length > 60 ? ' many' : ''}" aria-hidden="true">${areas.map(a => `<span>${a.machines.map(m => `<i class="l${F.get(m.id).cond.n}" data-lamp="${esc(m.id)}"></i>`).join('')}</span>`).join('')}</div>
      <div class="counts" role="group" aria-label="${esc(T('Show'))}">${FILTERS.map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${ui.f === k}"><b>${n[k]}</b>${esc(T(l))}</button>`).join('')}</div></div>
      <div class="bar"><div class="find">${ic('search')}<input type="search" id="mq" aria-label="${esc(T('Find a machine'))}" placeholder="${esc(T('Name, tag or area'))}" value="${esc(ui.q)}" autocomplete="off" enterkeyhint="search"></div>
        <div class="mode" role="group" aria-label="${esc(T('View'))}"><button type="button" data-mode="tiles" aria-label="${esc(T('Tiles'))}">${ic(TILES)}</button><button type="button" data-mode="list" aria-label="${esc(T('List'))}">${ic('list')}</button></div></div>
      <div class="areas"></div><button class="btn btn-block big more" type="button" data-add>${ic('plus')}${esc(T('Add a machine'))}</button>`;
    const box = el.querySelector('.areas'), lamps = new Map([...el.querySelectorAll('[data-lamp]')].map(i => [i.dataset.lamp, i]));
    const hay = new Map(ms.map(m => [m.id, [m.name, m.tag, C.areaOf(m), m.location, T(typeName(m.type)), m.maker, m.model, m.serial].filter(Boolean).join(' ').toLowerCase()]));
    const fact = f => `<span class="fact ${f.fact[0]}">${esc(f.fact[1])}</span>`, cond = f => `<span class="sr-only">${esc(App.cond(f.cond))}. </span>`;   // f.over is the fact beside it
    const paint = () => {
      const terms = ui.q.toLowerCase().split(/\s+/).filter(Boolean), list = S.settings().machinesView === 'list', hit = m => pass(F.get(m.id), ui.f) && terms.every(t => hay.get(m.id).includes(t)), show = new Set(ms.filter(hit).map(m => m.id));
      lamps.forEach((i, id) => i.classList.toggle('off', !show.has(id)));
      el.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === ui.f)); el.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', (b.dataset.mode === 'list') === list));
      const tile = m => { const f = F.get(m.id), kids = (kidsOf.get(m.id) || []).filter(k => show.has(k.id)); return `<li class="tile"><a href="${link('machine', m.id)}"><span class="pic">${art(m, f.cond.n, 108)}</span><b>${esc(m.name)}</b><span class="mtg">${esc(m.tag || T(typeName(m.type)))}</span>${cond(f)}${fact(f)}</a>${kids.length ? `<ul class="kids">${kids.map(k => `<li><a href="${link('machine', k.id)}"><i class="dot lv${F.get(k.id).cond.n}"></i><span>${esc(k.name)}</span>${cond(F.get(k.id))}</a></li>`).join('')}</ul>` : ''}</li>`; };
      const row = (m, kid) => { const f = F.get(m.id); return `<li${kid ? ' class="kid"' : ''}><a href="${link('machine', m.id)}"><span class="rp">${art(m, f.cond.n, 48)}</span><span class="grow"><b>${esc(m.name)}</b><small>${esc([m.tag, T(typeName(m.type))].filter(Boolean).join(' · '))}</small></span>${cond(f)}${fact(f)}</a></li>${(kidsOf.get(m.id) || []).filter(k => show.has(k.id)).map(k => row(k, true)).join('')}`; };
      const html = areas.map(a => { const tops = a.machines.filter(m => show.has(m.id) && !(m.parentId && show.has(m.parentId) && ids.has(m.parentId))); if (!tops.length) return ''; const cnt = a.machines.filter(m => show.has(m.id)).length;
        return `<section><div class="sec"><h2>${esc(a.name || T('No area yet'))}</h2><small>${esc(cnt === 1 ? T('1 machine') : T('{n} machines', { n: cnt }))}</small></div><ul class="${list ? 'rows' : 'wall'}">${tops.map(m => (list ? row(m) : tile(m))).join('')}</ul></section>`; }).join('');
      // small areas share a line on a laptop, so the wall has no big holes in it
      box.className = 'areas' + (!list && areas.length > 3 && ms.length / areas.length < 4 ? ' few' : '') + (ms.length > 40 ? ' lots' : '');
      box.innerHTML = html || `<div class="none"><h2>${esc(T('Nothing matches'))}</h2><p>${esc(T('Try part of the name, or the number on the tag.'))}</p><button class="btn" type="button" data-clear>${esc(T('Show all machines'))}</button></div>`;
      const c = box.querySelector('[data-clear]'); if (c) c.onclick = () => { ui.q = ''; ui.f = 'all'; el.querySelector('#mq').value = ''; paint(); };
    };
    let tm; el.querySelector('#mq').oninput = e => { ui.q = e.target.value; clearTimeout(tm); tm = setTimeout(paint, ms.length > 80 ? 140 : 0); };
    el.querySelectorAll('[data-f]').forEach(b => { b.onclick = () => { ui.f = ui.f === b.dataset.f ? 'all' : b.dataset.f; paint(); }; });
    el.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => { S.setSettings({ machinesView: b.dataset.mode }); paint(); }; });
    el.querySelectorAll('[data-add]').forEach(b => { b.onclick = add; }); paint();
  } });

  // =================================================== one machine ===================================================
  App.css('machine', `
.view-machine .mhero { padding: 0 18px 18px; margin-bottom: 14px; } .view-machine .mhero .pic { margin: 0 -18px; padding: 6px 10px 0; min-height: 150px; display: grid; place-items: center; } .view-machine .mhero .pic svg { width: 100%; max-width: 420px; height: auto; display: block; }
.view-machine .mhero h1 { margin: 4px 0 2px; font-size: 1.75rem; font-weight: 800; letter-spacing: -.02em; line-height: 1.1; overflow-wrap: anywhere; } .view-machine .mhero h1:focus { outline: none; } .view-machine .mhero .sub { color: var(--steel-muted); margin: 0 0 12px; overflow-wrap: anywhere; } .view-machine .mhero .sub a { color: #fff; }
.view-machine .state { display: flex; gap: 10px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 16px; } .view-machine .state p { flex: 1 1 200px; margin: 0; } .view-machine .state small { display: block; margin-top: 2px; } .view-machine .lv { font-size: .85rem; padding: 4px 12px; letter-spacing: 0; }
.view-machine .acts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.8em), 1fr)); gap: 10px; } .view-machine .acts .btn { min-height: 56px; padding: 6px 8px; line-height: 1.15; } .view-machine .acts .btn:not(.big) { font-size: .94rem; gap: 5px; padding: 6px 4px; } .view-machine .acts .wide { grid-column: 1 / -1; } .view-machine .acts .btn .ic { width: 18px; height: 18px; } .view-machine .acts .big { grid-column: 1 / -1; min-height: 64px; }
.view-machine .ace-row { margin: 0 0 14px; } .view-machine .ace-row .btn { white-space: nowrap; }
@media (max-width: 599px) { .view-machine .state { gap: 8px; } .view-machine .state p { flex-basis: 100%; } }
.view-machine .story.lean { padding: 16px 18px; } .view-machine .story.lean h2 { margin-bottom: 6px; } .view-machine .story.lean .nums { margin: 12px 0 0; justify-content: start; gap: 28px; } .view-machine .story > p:not(.key) { margin: 0; color: var(--steel-muted); }
.view-machine .story { padding: 18px; } .view-machine .story h2 { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; margin: 0 0 14px; font-size: 1.2rem; } .view-machine .story h2 small { font-weight: 600; font-size: .85rem; } .view-machine .nums { display: grid; grid-template-columns: repeat(4, auto); justify-content: space-between; gap: 10px; margin: 0 0 18px; } .view-machine .nums div { min-width: 0; } .view-machine .nums dd { margin: 0; font-size: 2rem; line-height: 1; font-weight: 800; letter-spacing: -.03em; font-variant-numeric: tabular-nums; } .view-machine .nums dt { margin-top: 4px; color: var(--steel-muted); font-size: .82rem; font-weight: 600; line-height: 1.2; } .view-machine .nums div { display: flex; flex-direction: column-reverse; justify-content: flex-end; }
.view-machine .lane { position: relative; margin-top: 4px; } .view-machine .lane > span { display: block; font-size: .8rem; font-weight: 700; color: var(--steel-muted); margin-bottom: 4px; } .view-machine .track { position: relative; height: 30px; }
.view-machine .track.cond { height: 50px; border-bottom: 1px solid rgba(255,255,255,.28); } .view-machine .track.cond i { position: absolute; bottom: 0; border-radius: 3px 3px 0 0; min-width: 2px; background: rgba(255,255,255,.14); } .view-machine .track.cond .l1 { background: #43A047; } .view-machine .track.cond .l2 { background: var(--lv2); } .view-machine .track.cond .l3 { background: var(--lv3); } .view-machine .track.cond .l4 { background: #F0641A; } .view-machine .track.cond .l5 { background: #E5384A; }
.view-machine .grid12 { position: absolute; inset: 0; pointer-events: none; } .view-machine .grid12 i { position: absolute; top: 0; bottom: 20px; border-left: 1px solid rgba(255,255,255,.09); } .view-machine .yr { position: relative; } .view-machine .months { display: flex; position: relative; height: 20px; margin-top: 6px; font-size: .78rem; font-weight: 600; color: var(--steel-muted); } .view-machine .months span { position: absolute; transform: translateX(-50%); }
.view-machine .mk { position: absolute; top: 50%; width: 14px; height: 14px; margin: -7px 0 0 -7px; background: #fff; transform: rotate(45deg); border-radius: 3px; box-shadow: 0 0 0 2px var(--steel); } .view-machine .mk.dn { background: #E5384A; box-shadow: 0 0 0 2px var(--steel), 0 0 0 3px #fff; } .view-machine a.mk::after { content: ''; position: absolute; inset: -10px; } .view-machine .tk { position: absolute; top: 5px; bottom: 5px; width: 4px; margin-left: -2px; border-radius: 2px; background: #C4BFBF; } .view-machine .tk.found { background: var(--lv3); }
.view-machine .key { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 12px 0 0; font-size: .82rem; color: var(--steel-muted); } .view-machine .key span { display: inline-flex; align-items: center; gap: 8px; } .view-machine .key .mk, .view-machine .key .tk { position: static; margin: 0; flex: none; } .view-machine .key .mk { width: 11px; height: 11px; } .view-machine .key .tk { height: 14px; }
.view-machine .plan { list-style: none; margin: 0; padding: 0; } .view-machine .plan a { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 8px 0; color: inherit; text-decoration: none; } .view-machine .plan li + li a { border-top: 1px solid var(--line); } .view-machine .plan b { display: block; line-height: 1.25; } .view-machine .plan small { color: var(--muted); } .view-machine .plan .cal { flex: none; width: 52px; text-align: center; border-radius: 12px; background: var(--surface-2); padding: 6px 2px; font-size: .75rem; font-weight: 700; color: var(--ink-2); line-height: 1.1; } .view-machine .plan .cal b { font-size: 1.3rem; color: var(--ink); } .view-machine .plan .cal.late { background: color-mix(in srgb, var(--lv4) 16%, var(--surface)); }
.view-machine .card h2 { font-size: 1.15rem; } .view-machine .ch { display: flex; align-items: center; gap: 10px; margin: 0 0 6px; } .view-machine .ch h2 { flex: 1; margin: 0; } .view-machine .ch .btn { flex: none; } .view-machine .card > p:last-child { margin-bottom: 0; }
.view-machine .hf { display: flex; gap: 8px; overflow-x: auto; margin: 6px -16px 4px; padding: 2px 16px 6px; scrollbar-width: none; } .view-machine .hf .chip { flex: none; } .view-machine .hf .chip small { opacity: .75; font-weight: 700; }
.view-machine .tl { list-style: none; margin: 0; padding: 0; position: relative; } .view-machine .tl .mo { font-weight: 800; font-size: 1rem; padding: 16px 0 6px; background: var(--surface); position: relative; z-index: 1; } .view-machine .tl .ev { position: relative; display: flex; gap: 12px; padding: 8px 0 14px; } .view-machine .tl .ev::before { content: ''; position: absolute; left: 18px; top: 40px; bottom: -8px; width: 2px; background: var(--line-2); } .view-machine .tl .ev.end::before { display: none; }
.view-machine .tl .nd { flex: none; position: relative; z-index: 1; width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; background: var(--surface-2); border: 1px solid var(--line-2); color: var(--ink-2); } .view-machine .tl .nd .ic { width: 20px; height: 20px; } .view-machine .tl .nd.rep { background: var(--steel); border-color: var(--steel); color: #fff; } .view-machine .tl .nd.bad { background: var(--ace-red); border-color: var(--ace-red); color: #fff; }
.view-machine .tl .bd { flex: 1; min-width: 0; } .view-machine .tl .bd > b, .view-machine .tl .bd > a > b { display: block; line-height: 1.3; overflow-wrap: anywhere; } .view-machine .tl .bd > a { color: inherit; text-decoration: none; } .view-machine .tl .bd p { margin: 2px 0 0; color: var(--ink-2); overflow-wrap: anywhere; } .view-machine .tl .bd small { display: block; color: var(--muted); margin-top: 3px; } .view-machine .tl .bd .lv { margin: 4px 0 2px; } .view-machine .tl .bd img { display: block; margin-top: 8px; max-width: min(100%, 260px); max-height: 200px; border-radius: 12px; object-fit: cover; }
.view-machine .kv { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; margin: 4px 0 0; } .view-machine .kv dt { font-size: .84rem; color: var(--muted); font-weight: 600; } .view-machine .kv dd { margin: 0; font-weight: 700; font-size: 1.05rem; overflow-wrap: anywhere; } .view-machine .kv .w { grid-column: 1 / -1; }
.view-machine .notes { white-space: pre-wrap; overflow-wrap: anywhere; } .view-machine .shot { display: block; width: 100%; max-height: 300px; object-fit: cover; border-radius: 12px; margin-bottom: 10px; } .view-machine .shot.plate { object-fit: contain; background: var(--steel); }
.view-machine .go { list-style: none; margin: 0; padding: 0; } .view-machine .go li + li { border-top: 1px solid var(--line); } .view-machine .go a, .view-machine .go button { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 6px 0; border: 0; background: none; color: inherit; font: 600 1rem var(--font); text-align: left; text-decoration: none; cursor: pointer; } .view-machine .go .rp { width: 44px; height: 44px; flex: none; } .view-machine .go .rp svg { width: 100%; height: 100%; } .view-machine .go small { display: block; color: var(--muted); font-weight: 500; } .view-machine .go .out { color: var(--alert-ink); font-weight: 700; }
@media (min-width: 900px) {
  .view-machine .mhero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 440px); column-gap: 24px; padding: 20px 24px; align-items: center; } .view-machine .mhero .pic { grid-column: 2; grid-row: 1; margin: 0; padding: 0; } .view-machine .mhero .txt { grid-column: 1; grid-row: 1; } .view-machine .mhero h1 { font-size: 2.3rem; } .view-machine .acts { grid-template-columns: 1.35fr 1fr 1fr; } .view-machine .acts.two { grid-template-columns: 1.35fr 1fr; } .view-machine .acts.four { grid-template-columns: 1fr 1fr; } .view-machine .acts .big, .view-machine .acts .wide { grid-column: auto; } .view-machine .acts .big { font-size: 1.08rem; min-height: 56px; }
  .view-machine .cols { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(280px, 1fr); gap: 16px; align-items: start; } .view-machine .nums { justify-content: start; gap: 44px; } .view-machine .nums dd { font-size: 2.6rem; } .view-machine .track { height: 34px; } .view-machine .track.cond { height: 64px; }
}
@media (prefers-reduced-motion: no-preference) { .view-machine .fresh .cond i { transform-origin: bottom; animation: mcUp .5s cubic-bezier(.2,.8,.3,1) both; } @keyframes mcUp { from { transform: scaleY(0); } } }
.msheet .btn { margin-top: 10px; } .msheet .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 10px; } .msheet .pmadd { display: flex; align-items: center; gap: 14px; min-height: 60px; margin: 0; padding: 8px 2px; border-top: 1px solid var(--line); font: inherit; color: var(--ink); cursor: pointer; } .msheet .pmadd small { display: block; color: var(--muted); } .msheet .pmadd input { flex: none; } .msheet .danger { color: var(--alert-ink); }
`);

  // Condition through time, worked out the way AceStore.condition() works it out for today: worst of each tool's latest reading since the last fix.
  function condTrack(m, from, to) {
    const ev = (m.log || []).filter(e => e && (e.level || e.fixed) && e.t <= to).sort((a, b) => a.t - b.t), segs = []; let last = {}, lv = 0, at = from;
    ev.forEach(e => { if (e.fixed) last = {}; else last[e.tool] = e.tool === 'work' && e.level < 3 ? 0 : e.level; const n = Math.max(0, ...Object.values(last)); if (e.t <= from) { lv = n; return; } if (n !== lv) { if (e.t > at) segs.push({ a: at, b: e.t, lv }); at = e.t; lv = n; } });
    segs.push({ a: at, b: to, lv }); return segs;
  }
  const KIND = e => e.tool === 'work' ? (e.data.skipped || e.data.kind === 'pm' ? 'pm' : 'fix') : e.data.photo || e.data.note || e.tool === 'hub' ? 'note' : e.fixed ? 'fix' : 'read';
  const photoOf = e => (typeof e.data.photo === 'string' ? e.data.photo : '');
  /* The machine's story: one entry per thing that happened. A finished job shows once (not once opened and once closed), and a vibration check
   * that wrote a line per spot shows as its summary. */
  function story(m) {
    const h = C.history(m.id), done = new Set(h.filter(e => e.event === 'done').map(e => e.wo)), sums = h.filter(e => e.tool === 'vib' && e.data.summary).map(e => e.t);
    return h.filter(e => !(e.event === 'opened' && (done.has(e.wo) || !C.job(e.wo))) && !(e.tool === 'vib' && !e.data.summary && sums.some(t => Math.abs(t - e.t) < 15 * 6e4))).map(e => Object.assign(e, { k: KIND(e) }));
  }
  function year(m) {
    const now = Date.now(), all = C.jobsFor(m.id), fin = all.filter(w => w.status === 'done' && !w.declined && now - w.done <= YEAR), fixes = all.filter(w => w.kind !== 'pm' && !w.declined && w.status === 'done' && now - w.done <= YEAR);
    const parts = fin.reduce((a, w) => a + (w.parts || []).reduce((b, p) => b + (Number(p.qty) || 1), 0), 0), min = fin.reduce((a, w) => a + (Number(w.minutes) || 0), 0);
    return { now, fixes, pms: fin.filter(w => w.kind === 'pm'), parts, hours: min / 60 };
  }
  window.AceMachines.story = story; window.AceMachines.year = year; window.AceMachines.condTrack = condTrack;

  let hist = { id: null, f: 'all', n: 12 };
  App.view('machine', { tab: 'machines', wide: true, title: id => (S.machine(id) || {}).name || 'Machine', render(el, id) {
    const { machine: m, site } = S.find(id);
    if (!m) { el.innerHTML = App.backBtn('All machines', link('machines')) + `<div class="card empty"><h2>${esc(T('That machine is not on this device'))}</h2><p>${esc(T('It may have been deleted, or the link came from another device.'))}</p><a class="btn btn-primary" href="${link('machines')}">${esc(T('See all machines'))}</a></div>`; return; }
    if (hist.id !== id) hist = { id, f: 'all', n: 12 };
    const c = C.lamp ? C.lamp(m) : S.condition(m), down = c.key === 'down', open = C.todo(site.id, { days: 0 }).filter(x => x.job && x.machine && x.machine.id === id), pms = C.pmsFor(id).slice().sort((a, b) => (a.paused - b.paused) || String(a.next).localeCompare(String(b.next))), next = pms.find(p => !p.paused);
    const y = year(m), st = story(m), kids = C.childrenOf(id), parent = m.parentId && S.machine(m.parentId), parts = C.partsFor(id), lastFix = st.find(e => e.fixed);
    const hero = window.AceArt ? (window.AceArt.hero ? window.AceArt.hero(m.type || 'motor', { level: c.n, spin: !down }) : art(m, c.n, 200)) : '';
    const sub = [m.tag ? T('Tag {tag}', { tag: m.tag }) : '', C.areaOf(m), T(typeName(m.type))].filter(Boolean).map(esc).join(' · ') + (parent ? ` · <a href="${link('machine', parent.id)}">${esc(T('Part of {name}', { name: parent.name }))}</a>` : '');
    const say = down ? T(c.text) : c.over && c.n < 3 ? overSay(c.over) + '. ' + T(c.over.status === 'NC' ? 'Marked not checked on the PM route.' : 'The tech marked it {st} on the PM route.', { st: ({ OK: 'GOOD', WATCH: 'WATCH IT', ALERT: 'CALL ACE' })[c.over.status] || 'GOOD' }) : c.n ? (finding(T(c.text)) || T('Latest check looked fine.')) : lastFix ? T('Repaired. The next check sets its condition.') : T('No checks yet. Start a PM or check its vibration and its story begins.');
    const when = !c.t ? '' : down ? T('Reported {when}', { when: daysAgo(c.t) }) : [T(S.TOOL_NAMES[c.tool] || 'Check'), daysAgo(c.t)].join(', ');
    // The big button is the next real step. Down: go to that job. A finding nobody is on: make it a job. Else: report something new.
    const downId = down && (c.job || (open.find(x => x.down) || {}).id), make = !down && c.n >= 4 && C.findings(site.id).some(x => x.machine.id === id), still = STILL.includes(m.type);
    const report = cls => `<a class="btn ${cls}" href="${link('report', id)}">${esc(T('Report a problem'))}</a>`, main = downId ? `<a class="btn btn-primary big" href="${link('job', downId)}">${esc(T('Open the job'))}</a>` : make ? `<button class="btn btn-primary big" type="button" data-makejob>${esc(T('Make it a job'))}</button>` : report('btn-primary big');
    const nbtn = 2 + (still ? 0 : 1) + (downId || make ? 1 : 0);
    let ace = ''; try { ace = window.AceAsk && window.AceAsk.row ? window.AceAsk.row({ machine: m }) || '' : ''; } catch (e) { console.error(e); }   // the one place Ace shows up here; ace.js picks the words, and says nothing for a healthy machine
    el.innerHTML = App.backBtn('All machines', link('machines')) + `
      <div class="steel mhero"><div class="pic" aria-hidden="true">${hero}</div><div class="txt"><h1>${esc(m.name)}</h1><p class="sub">${sub}</p>
        <div class="state">${App.condBadge(c)}<p>${esc(short(say, 170))}${when ? `<small>${esc(when)}</small>` : ''}</p></div>
        <div class="acts${nbtn === 4 ? ' four' : nbtn === 2 ? ' two' : ''}">${main}
          ${next ? `<button class="btn" type="button" data-pm>${ic('check')}${esc(T('Start next PM'))}</button>` : `<button class="btn" type="button" data-addpm>${ic('plus')}${esc(T('Add a PM'))}</button>`}
          ${still ? '' : `<a class="btn" href="${App.toolHref('vib', id)}">${ic('vibration')}${esc(T('Check vibration'))}</a>`}
          ${downId || make ? report('wide') : ''}</div></div></div>
      ${ace}
      <div class="cols"><div class="main">
        ${open.length ? `<div class="sec" style="margin-top:8px"><h2>${esc(T('Open jobs'))}</h2><small>${open.length}</small></div><ul class="todos" style="margin-bottom:14px">${open.map(x => App.todoRow(x, { noThumb: true, noMachine: true })).join('')}</ul>` : ''}
        ${storyCard(m, y)}
        <section class="card"><div class="ch"><h2>${esc(T('PM schedule'))}</h2>${pms.length ? `<button class="btn btn-sm" type="button" data-addpm>${esc(T('Add PM'))}</button>` : ''}</div>
          ${pms.length ? `<ul class="plan">${pms.map(pmRow).join('')}</ul>` : `<p>${esc(T('Nothing planned yet. A short look on a schedule is the easiest way to spot trouble early.'))}</p><button class="btn btn-block" type="button" data-addpm>${esc(T('Pick PMs for this machine'))}</button>`}</section>
        <section class="card" id="hist"><div class="ch"><h2>${esc(T('History'))}</h2><button class="btn btn-sm" type="button" data-note>${esc(T('Add a note'))}</button></div><div class="hist"></div></section>
      </div><div class="side">
        <section class="card"><div class="ch"><h2>${esc(T('Parts it takes'))}</h2><a class="btn btn-sm" href="${link('parts')}">${esc(T(parts.length ? 'All parts' : 'Add parts'))}</a></div>${parts.length ? `<ul class="go">${parts.map(p => `<li><a href="${link('parts')}"><span class="grow">${esc(p.name)}<small>${esc([p.no, p.bin].filter(Boolean).join(' · '))}</small></span>${p.qty == null ? '' : `<span class="${p.qty > 0 ? '' : 'out'}">${esc(p.qty > 0 ? T('{n} on hand', { n: p.qty }) : T('None left'))}</span>`}</a></li>`).join('')}</ul>` : `<p>${esc(T('Belts, bearings, seals and filters. List them once and nobody hunts for the number again.'))}</p>`}</section>
        ${kids.length ? `<section class="card"><div class="ch"><h2>${esc(T('Parts of this machine'))}</h2></div><ul class="go">${kids.map(k => `<li><a href="${link('machine', k.id)}"><span class="rp">${art(k, (C.lamp ? C.lamp(k) : S.condition(k)).n, 44)}</span><span class="grow">${esc(k.name)}<small>${esc(k.tag || T(typeName(k.type)))}</small></span>${ic('chev', 'chev')}</a></li>`).join('')}</ul></section>` : ''}
        ${plateCard(m)}
        <section class="card"><div class="ch"><h2>${esc(T('Photo and notes'))}</h2></div>${m.photo ? `<img class="shot" data-blob="${esc(m.photo)}" alt="${esc(T('Photo of {name}', { name: m.name }))}">` : ''}${m.notes ? `<p class="notes">${esc(m.notes)}</p>` : `<p class="muted">${esc(T('Where the breaker is, which valve sticks, who to call. Write it here.'))}</p>`}
          <div class="row"><button class="btn btn-sm grow" type="button" data-photo>${ic('camera')}${esc(T(m.photo ? 'New photo' : 'Add a photo'))}</button><button class="btn btn-sm grow" type="button" data-notes>${ic('edit')}${esc(T('Edit notes'))}</button></div></section>
        <section class="card"><ul class="go">${window.ACE_PRIVATE ? '' : `<li><a href="${UI.machineUrl(id)}" data-trends>${ic('gauge')}<span class="grow">${esc(T('All readings and trends'))}</span>${ic('chev', 'chev')}</a></li>`}<li><a href="${link('tags', id)}">${ic('qr')}<span class="grow">${esc(T('Print its tag'))}</span>${ic('chev', 'chev')}</a></li><li><button type="button" data-edit>${ic('edit')}<span class="grow">${esc(T('Edit, move or delete'))}</span>${ic('chev', 'chev')}</button></li></ul></section>
      </div></div>`;
    el.querySelectorAll('.story').forEach(x => x.classList.add('fresh'));
    App.photos(el); paintHist(el.querySelector('.hist'), m, st);
    const on = (q, f) => el.querySelectorAll(q).forEach(b => { b.onclick = f; });
    on('[data-pm]', () => { const j = C.openJobForPm(next.id); if (j) App.go('job', j.id); else if (C.diffDays(next.next, C.today()) <= 0) App.go('job', C.startPm(next.id).id); else App.go('pm', next.id); });
    on('[data-makejob]', () => { const j = C.jobFromFinding(id); if (j) App.go('job', j.id); });
    on('[data-addpm]', () => pmSheet(m)); on('[data-note]', () => noteSheet(m)); on('[data-notes]', () => notesSheet(m)); on('[data-edit]', () => editSheet(m)); on('[data-plate]', () => NP().plateSheet(id));
    on('[data-photo]', async () => { const k = await App.photo('machine'); if (!k) return; const old = m.photo; S.updateMachine(id, { photo: k }); if (old) S.blobs.del(old).catch(() => {}); App.refresh(); });
  } });
  const short = (s, n) => { s = String(s).replace(/\s+/g, ' '); if (s.length <= n) return s; const cut = s.slice(0, n), stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? ')); return stop > 40 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, '') + '...'; };   // whole sentences where it can

  function pmRow(p) {
    const d = C.toDate(p.next), late = !p.paused && C.isYmd(p.next) ? C.diffDays(C.today(), p.next) : 0;
    return `<li><a href="${link('pm', p.id)}"><span class="cal${late > 0 ? ' late' : ''}">${d ? `${esc(d.toLocaleDateString(window.AceLocale(), { month: 'short' }))}<b>${d.getDate()}</b>` : '<b>?</b>'}</span><span class="grow"><b>${esc(T(p.title))}</b><small>${esc([T(C.everyLabel(p.every)), p.paused ? T('Paused') : late > 0 ? App.lateText(late) : T(C.dueLabel(p.next)), p.minutes ? T('{n} min', { n: p.minutes }) : ''].filter(Boolean).join(' · '))}</small></span>${ic('chev', 'chev')}</a></li>`;
  }

  // ---------- the last 12 months ----------
  function storyCard(m, y) {
    const first = Math.min(y.now, ...(m.log || []).map(e => e.t), ...y.fixes.map(w => w.created), ...y.pms.map(w => w.done)), whole = first <= y.now - YEAR + 20 * DAY;
    // a young record gets a shorter window, so the picture is never mostly empty
    const span = whole ? YEAR : Math.max(92 * DAY, Math.min(YEAR, y.now - first + 12 * DAY)), from = y.now - span, x = t => Math.max(0, Math.min(100, 100 * (t - from) / span)).toFixed(2), segs = condTrack(m, from, y.now), found = w => C.badSteps(w).length > 0;
    const months = []; const d = new Date(y.now); d.setDate(1); d.setHours(0, 0, 0, 0); for (let i = 0; i < 12; i++) { if (+d > from) months.push({ t: +d, s: d.toLocaleDateString(window.AceLocale(), { month: 'short' }) }); d.setMonth(d.getMonth() - 1); }
    const lab = months.reverse().filter((o, i) => (months.length <= 6 || i % 2 === 0) && x(o.t) > 3 && x(o.t) < 96), hrs = y.hours >= 10 ? Math.round(y.hours) : Math.round(y.hours * 10) / 10, nums = [[y.fixes.length, y.fixes.length === 1 ? 'repair' : 'repairs'], [y.pms.length, y.pms.length === 1 ? 'PM done' : 'PMs done'], [hrs, hrs === 1 ? 'hour of work' : 'hours of work'], [y.parts, y.parts === 1 ? 'part used' : 'parts used']].filter(x => x[0]);
    const down = y.fixes.some(w => w.down), work = y.fixes.length || y.pms.length, reads = (m.log || []).filter(e => e && e.level && e.t >= from).length;
    const chart = y.now - first >= 14 * DAY && y.fixes.length + y.pms.length + reads >= 3, cur = App.cond(C.lamp ? C.lamp(m) : S.condition(m));   // a day or two of records is a number, not a picture
    const said = T('Last 12 months: {r} repairs, {p} PMs done, {h} hours of work, {n} parts used. Condition now: {c}.', { r: y.fixes.length, p: y.pms.length, h: hrs, n: y.parts, c: cur });
    const dl = nums.length ? `<dl class="nums">${nums.map(([n, l]) => `<div><dt>${esc(T(l))}</dt><dd>${n}</dd></div>`).join('')}</dl>` : '';
    if (!chart) return `<section class="steel story lean"><h2>${esc(T('What this machine has needed'))}${work ? `<small>${esc(T('Since {date}', { date: date(first) }))}</small>` : ''}</h2>${dl || `<p>${esc(T('No repairs or PMs on record yet. From now on they draw themselves here, so you can see if this machine earns its keep.'))}</p>`}</section>`;
    return `<section class="steel story"><h2>${esc(T('What this machine has needed'))}<small>${esc(whole ? T('Last 12 months') : T('Since {date}', { date: date(first) }))}</small></h2>
      ${dl || `<p style="margin-bottom:14px">${esc(T('No repairs or PMs on record yet.'))}</p>`}
      <div class="yr"><div class="grid12" aria-hidden="true">${months.map(o => `<i style="left:${x(o.t)}%"></i>`).join('')}</div>
        ${reads ? `<div class="lane"><span>${esc(T('Condition'))}</span><div class="track cond" role="img" aria-label="${esc(said)}">${segs.map(s => `<i class="l${s.lv}" title="${esc(App.cond(s.lv))}" style="left:${x(s.a)}%;width:${Math.max(.4, x(s.b) - x(s.a)).toFixed(2)}%;height:${s.lv ? 20 + 16 * s.lv : 5}%"></i>`).join('')}</div></div>` : ''}
        ${y.fixes.length ? `<div class="lane"><span>${esc(T('Repairs'))}</span><div class="track">${y.fixes.map(w => `<a class="mk${w.down ? ' dn' : ''}" href="${link('job', w.id)}" style="left:${x(w.created)}%" title="${esc(T(w.title) + ', ' + date(w.created))}" aria-label="${esc(T(w.title) + ', ' + date(w.created))}"></a>`).join('')}</div></div>` : ''}
        ${y.pms.length ? `<div class="lane"><span>${esc(T('PMs'))}</span><div class="track" aria-hidden="true">${y.pms.map(w => `<i class="tk${found(w) ? ' found' : ''}" style="left:${x(w.done)}%" title="${esc(T(w.title) + ', ' + date(w.done))}"></i>`).join('')}</div></div>` : ''}
        <div class="months" aria-hidden="true">${lab.map(o => `<span style="left:${x(o.t)}%">${esc(o.s)}</span>`).join('')}</div></div>
      ${down || y.pms.some(found) ? `<p class="key">${down ? `<span><i class="mk dn"></i>${esc(T('Machine was down'))}</span>` : ''}${y.pms.some(found) ? `<span><i class="tk found"></i>${esc(T('PM found something'))}</span>` : ''}</p>` : ''}</section>`;
  }

  // ---------- timeline ----------
  const HF = [['all', 'All'], ['fix', 'Repairs'], ['pm', 'PMs'], ['read', 'Readings'], ['note', 'Notes']];
  function paintHist(box, m, st) {
    const n = Object.fromEntries(HF.map(([k]) => [k, k === 'all' ? st.length : st.filter(e => e.k === k).length])), list = st.filter(e => hist.f === 'all' || e.k === hist.f), show = list.slice(0, hist.n);
    if (!st.length) { box.innerHTML = `<p style="margin:0">${esc(T('Nothing yet. The first job, PM or note starts the record.'))}</p>`; return; }
    let mo = '';
    box.innerHTML = `<div class="hf" role="group" aria-label="${esc(T('Show'))}">${HF.map(([k, l]) => `<button class="chip" type="button" data-h="${k}" aria-pressed="${hist.f === k}"${n[k] ? '' : ' disabled style="opacity:.45"'}>${esc(T(l))} <small>${n[k]}</small></button>`).join('')}</div>
      <ul class="tl">${show.map((e, i) => { const mm = new Date(e.t).toLocaleDateString(window.AceLocale(), { month: 'long', year: 'numeric' }), h = mm === mo ? '' : `<li class="mo">${esc(mm)}</li>`; mo = mm; const nx = show[i + 1]; return h + entry(e, !nx || new Date(nx.t).toLocaleDateString(window.AceLocale(), { month: 'long', year: 'numeric' }) !== mm); }).join('')}</ul>
      ${list.length > show.length ? `<button class="btn btn-block" type="button" data-more>${esc(T('Show older ({n} more)', { n: list.length - show.length }))}</button>` : ''}`;
    App.photos(box); box.querySelectorAll('[data-h]').forEach(b => { b.onclick = () => { hist.f = b.dataset.h; hist.n = 12; paintHist(box, m, st); }; }); const more = box.querySelector('[data-more]'); if (more) more.onclick = () => { hist.n += 30; paintHist(box, m, st); };
  }
  function entry(e, end) {
    const w = e.wo && C.job(e.wo), lv = e.level >= 3 ? App.condBadge(e.level) : ''; let icon = 'gauge', title, text = '', extra = [], cls = '', href = '', pics = [];
    if (w && e.tool === 'work') {
      href = link('job', w.id); const pm = w.kind === 'pm', bad = pm && C.badSteps(w).length; icon = pm ? 'check' : 'work'; cls = pm ? '' : w.down ? 'bad' : 'rep'; title = T(w.title);
      if (e.event === 'opened') text = T('Still open'); else if (pm) text = bad ? short(C.badSteps(w).map(s => T(s.text) + (s.kind === 'reading' && s.value != null ? ' ' + s.value + (s.unit ? ' ' + T(s.unit) : '') : '')).map((t, i) => { const nt = C.badSteps(w)[i].note; return nt ? T(nt) + ' (' + t + ')' : T('Problem: {what}', { what: t }); }).join('; '), 220) : [T('Done, nothing found.'), T(w.fix)].filter(Boolean).join(' '); else text = T(w.fix) || T('Fixed');
      const rd = Object.keys(e.data.readings || {}).map(k => T(k) + ' ' + e.data.readings[k].value + (e.data.readings[k].unit ? ' ' + T(e.data.readings[k].unit) : '')); if (pm && rd.length && !bad) text += ' ' + rd.join(', ') + '.';
      if ((w.parts || []).length && e.event === 'done') extra.push(T('Parts: {list}', { list: w.parts.map(p => (p.qty > 1 ? p.qty + ' x ' : '') + p.name).join(', ') })); if (w.down && !pm) extra.push(T('Machine was down')); pics = e.event === 'done' ? w.photos || [] : [];
    } else if (e.tool === 'work') { icon = e.data.kind === 'pm' || e.data.skipped ? 'check' : 'work'; cls = e.k === 'fix' ? 'rep' : ''; title = T(e.text); }
    else if (e.k === 'note') { icon = photoOf(e) ? 'camera' : 'edit'; title = e.text || T('Photo'); if (photoOf(e)) pics = [photoOf(e)]; }
    else { icon = { vib: 'vibration', route: 'route', cost: 'cost', map: 'sitemap' }[e.tool] || 'gauge'; title = e.fixed ? T('Marked as fixed') : T(S.TOOL_NAMES[e.tool] || 'Check'); text = short(finding(T(e.text)), 260); }
    const by = e.by || (w && e.event === 'done' && w.doneBy) || '', min = e.event === 'done' && (e.data.minutes || (w && w.minutes));
    const foot = [date(e.t), by, min ? App.minText(min) : ''].filter(Boolean).join(' · '), head = `<b>${esc(title)}</b>`;
    return `<li class="ev${end ? ' end' : ''}" data-k="${e.k}"><span class="nd ${cls}">${ic(icon)}</span><div class="bd">${href ? `<a href="${href}">${head}</a>` : head}${lv}${text ? `<p>${esc(text)}</p>` : ''}${extra.map(x => `<p>${esc(x)}</p>`).join('')}${pics.map(p => `<img data-blob="${esc(p)}" alt="${esc(T('Photo from {date}', { date: date(e.t) }))}">`).join('')}<small>${esc(foot)}</small></div></li>`;
  }

  // ---------- nameplate and facts ----------
  const CRITW = { A: 'The plant stops', B: 'We lose some production', C: 'We can wait' };
  function plateCard(m) {
    const spare = m.spare || (m.route && m.route.spare), rows = (NP() ? NP().fields : []).filter(f => m[f[0]] != null && m[f[0]] !== '').map(([k, l]) => [T(l), m[k], k === 'model' || k === 'serial']); const crit = C.critOf(m);
    if (crit) rows.push([T('If it stops'), T(CRITW[crit] || crit), true]); if (spare === 'yes' || spare === 'no') rows.push([T('Spare on the shelf'), T(spare === 'yes' ? 'Yes' : 'No'), true]);
    const any = rows.length > (crit ? 1 : 0) + (spare === 'yes' || spare === 'no' ? 1 : 0);
    return `<section class="card"><div class="ch"><h2>${esc(T('Nameplate'))}</h2><button class="btn btn-sm" type="button" data-plate>${esc(T(any ? 'Edit' : 'Fill in'))}</button></div>${m.plate ? `<img class="shot plate" data-blob="${esc(m.plate)}" alt="${esc(T('Photo of the nameplate'))}">` : ''}${any ? '' : `<p>${esc(T('Take a photo or scan the plate, so a replacement can be ordered without walking back.'))}</p>`}${rows.length ? `<dl class="kv">${rows.map(([l, v, w]) => `<div${w ? ' class="w"' : ''}><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}</section>`;
  }

  // ---------- sheets ----------
  function pmSheet(m) {
    let list = []; try { const A = window.AceTemplates; if (A && A.starter) { const have = new Set(C.pmsFor(m.id).map(p => p.title.toLowerCase())); list = (A.starter(m.type || 'motor', 'standard') || []).filter(p => !have.has(String(p.title).toLowerCase())); } } catch (e) { console.error(e); }
    const canEdit = window.AcePm && typeof window.AcePm.edit === 'function', own = () => { UI.close(); if (canEdit) Promise.resolve(window.AcePm.edit(null, { machineId: m.id })).then(p => { if (p) App.refresh(); }); else ownSheet(m); };
    if (!list.length) return own();
    const sh = UI.sheet(T('Add a PM'), `<div class="msheet"><p>${esc(T('Good ones for this kind of machine. Change anything later. The maker\'s manual and your site\'s rules win.'))}</p>${list.map((p, i) => `<label class="pmadd"><input type="checkbox" value="${i}"${!C.pmsFor(m.id).length && p.core !== false ? ' checked' : ''}><span><b>${esc(T(p.title))}</b><small>${esc([T(C.everyLabel(p.every)), p.minutes ? T('{n} min', { n: p.minutes }) : '', p.lockout ? T('Locked out') : '', p.qualified ? T('Qualified electrician') : '', p.certified ? T('Needs a certified specialist') : ''].filter(Boolean).join(' · '))}</small></span></label>`).join('')}
      <button class="btn btn-primary btn-block big" type="button" data-ok>${esc(T('Add these'))}</button><button class="btn btn-block" type="button" data-own>${esc(T('Write my own'))}</button></div>`);
    sh.querySelector('[data-own]').onclick = own;
    sh.querySelector('[data-ok]').onclick = () => { const on = [...sh.querySelectorAll('input:checked')].map(i => list[+i.value]); if (!on.length) return UI.toast(T('Tick at least one')); const n = C.pmsFor(m.id).length; try { window.AceTemplates.apply(m.id, on); } catch (e) { console.error(e); } const k = C.pmsFor(m.id).length - n; UI.close(); App.refresh(); UI.toast(k === 1 ? T('1 PM added') : k ? T('{n} PMs added', { n: k }) : T('Could not add those. Try writing your own.')); };
  }
  function ownSheet(m) {   // plain fallback so a PM can always be added
    const sh = UI.sheet(T('Add a PM'), `<form class="msheet"><div class="field"><label for="opT">${esc(T('What needs doing?'))}</label><input id="opT" required maxlength="120" placeholder="${esc(T('Check belts and guards'))}"></div><div class="field"><label for="opE">${esc(T('How often?'))}</label><select id="opE">${[['1 week', 'Every week'], ['2 week', 'Every 2 weeks'], ['1 month', 'Every month'], ['3 month', 'Every 3 months'], ['6 month', 'Every 6 months'], ['1 year', 'Every year']].map(([v, l], i) => `<option value="${v}"${i === 2 ? ' selected' : ''}>${esc(T(l))}</option>`).join('')}</select></div>
      <div class="field"><label for="opS">${esc(T('Steps, one per line'))}</label><textarea id="opS"></textarea></div><button class="btn btn-primary btn-block big" type="submit">${esc(T('Add PM'))}</button></form>`);
    sh.querySelector('form').onsubmit = e => { e.preventDefault(); const t = sh.querySelector('#opT').value.trim(); if (!t) return; const [n, unit] = sh.querySelector('#opE').value.split(' '); C.addPm({ machineId: m.id, title: t, every: { n: +n, unit }, steps: sh.querySelector('#opS').value.split('\n').map(x => x.trim()).filter(Boolean) }); UI.close(); App.refresh(); UI.toast(T('1 PM added')); };
  }
  function noteSheet(m) {
    let photo = null, saved = false; const sh = UI.sheet(T('Add a note'), `<form class="msheet"><div class="field"><label for="ntT">${esc(T('What should the next person know?'))}</label><textarea id="ntT" maxlength="2000"></textarea></div><div class="pics"></div><button class="btn btn-block" type="button" data-pic>${ic('camera')}${esc(T('Add a photo'))}</button><button class="btn btn-primary btn-block big" type="submit">${esc(T('Save to its history'))}</button></form>`);
    sh.querySelector('[data-pic]').onclick = async () => { const k = await App.photo('note'); if (!k) return; if (photo) S.blobs.del(photo).catch(() => {}); photo = k; const b = sh.querySelector('.pics'); b.innerHTML = `<img data-blob="${esc(k)}" alt="">`; App.photos(b); };
    sh.querySelector('form').onsubmit = e => { e.preventDefault(); const t = sh.querySelector('textarea').value.trim(); if (!t && !photo) return UI.toast(T('Write something or add a photo')); if (saved) return; saved = true; S.log(m.id, { tool: 'hub', text: t, data: Object.assign({ note: true, by: C.me() }, photo ? { photo } : {}) }); UI.close(); App.refresh(); UI.toast(T('Saved')); };
  }
  function notesSheet(m) {
    const sh = UI.sheet(T('Notes for {name}', { name: m.name }), `<form class="msheet"><label class="sr-only" for="mnT">${esc(T('Notes'))}</label><textarea id="mnT" rows="7" maxlength="4000">${esc(m.notes || '')}</textarea><button class="btn btn-primary btn-block big" type="submit">${esc(T('Save'))}</button></form>`);
    sh.querySelector('form').onsubmit = e => { e.preventDefault(); S.updateMachine(m.id, { notes: sh.querySelector('textarea').value.trim() }); UI.close(); App.refresh(); };
  }
  function editSheet(m) {
    const { site } = S.find(m.id), types = NP().types(), kin = new Set([m.id]); let grew = true; while (grew) { grew = false; site.machines.forEach(x => { if (x.parentId && kin.has(x.parentId) && !kin.has(x.id)) { kin.add(x.id); grew = true; } }); }   // nothing can sit under itself
    const spare = m.spare || (m.route && m.route.spare) || '', opt = (v, l, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
    const sh = UI.sheet(T('Edit {name}', { name: m.name }), `<form class="msheet"><div class="field"><label for="edN">${esc(T('Name'))}</label><input id="edN" required maxlength="80" value="${esc(m.name)}"></div>
      <div class="two"><div class="field"><label for="edG">${esc(T('Tag'))}</label><input id="edG" maxlength="40" value="${esc(m.tag || '')}"></div><div class="field"><label for="edA">${esc(T('Area'))}</label><input id="edA" list="edAl" maxlength="60" value="${esc(C.areaOf(m))}"><datalist id="edAl">${C.areas(site.id).filter(a => a.name).map(a => `<option value="${esc(a.name)}">`).join('')}</datalist></div></div>
      <div class="field"><label for="edT">${esc(T('Kind of machine'))}</label><select id="edT">${types.map(t => opt(t.key, T(t.name), t.key === m.type)).join('')}${types.some(t => t.key === m.type) ? '' : opt(m.type, T(typeName(m.type)), true)}</select></div>
      <div class="two"><div class="field"><label for="edC">${esc(T('If it stops'))}</label><select id="edC">${opt('', T('Not set'), !C.critOf(m))}${Object.keys(CRITW).map(k => opt(k, T(CRITW[k]), C.critOf(m) === k)).join('')}</select></div><div class="field"><label for="edS">${esc(T('Spare on the shelf'))}</label><select id="edS">${opt('', T('Not sure'), spare !== 'yes' && spare !== 'no')}${opt('yes', T('Yes'), spare === 'yes')}${opt('no', T('No'), spare === 'no')}</select></div></div>
      ${site.machines.length > 1 ? `<div class="field"><label for="edP">${esc(T('Part of a bigger machine?'))}</label><select id="edP">${opt('', T('No, it stands alone'), !m.parentId)}${site.machines.filter(x => !kin.has(x.id)).sort((a, b) => a.name.localeCompare(b.name)).map(x => opt(x.id, x.name + (x.tag ? ' (' + x.tag + ')' : ''), x.id === m.parentId)).join('')}</select></div>` : ''}
      <button class="btn btn-primary btn-block big" type="submit">${esc(T('Save'))}</button>${S.sites().length > 1 ? `<button class="btn btn-block" type="button" data-move>${esc(T('Move to another site'))}</button>` : ''}<button class="btn btn-block btn-ghost danger" type="button" data-del>${ic('trash')}${esc(T('Delete this machine'))}</button></form>`);
    const v = q => { const i = sh.querySelector(q); return i ? i.value.trim() : ''; };
    sh.querySelector('form').onsubmit = e => { e.preventDefault(); if (!v('#edN')) return; const sp = v('#edS'), cr = v('#edC'), patch = { name: v('#edN'), tag: v('#edG'), area: v('#edA'), type: v('#edT'), crit: cr, spare: sp };
      if (m.route) patch.route = Object.assign({}, m.route, { crit: cr || m.route.crit, spare: sp || m.route.spare });   // the PM route tool keeps its own copy; keep them saying the same
      const par = sh.querySelector('#edP'); if (par) patch.parentId = par.value || undefined; if (patch.name !== m.name) C.jobsFor(m.id).filter(w => w.status !== 'done').forEach(w => { w.machineName = patch.name; }); if (!patch.area && m.location) patch.location = ''; S.updateMachine(m.id, patch); if (par && !par.value) delete m.parentId; S.save(); UI.close(); App.refresh(); UI.toast(T('Saved')); };
    const mv = sh.querySelector('[data-move]'); if (mv) mv.onclick = () => {
      const s2 = UI.sheet(T('Move {name}', { name: m.name }), `<div class="msheet"><p>${esc(T('Its history, jobs and PMs go with it.'))}</p>${S.sites().filter(s => s !== site).map(s => `<button class="btn btn-block" type="button" data-to="${esc(s.id)}">${esc(S.siteLabel(s))}</button>`).join('')}</div>`);
      s2.querySelectorAll('[data-to]').forEach(b => { b.onclick = () => { S.moveMachine(m.id, b.dataset.to); UI.close(); UI.toast(T('Moved to {site}', { site: b.textContent })); App.go('machines'); }; }); };
    sh.querySelector('[data-del]').onclick = async () => {
      if (!await UI.confirm(T('Delete {name}?', { name: m.name }), T('Its history and PM schedule go too, and this can\'t be undone. Finished jobs stay in the job list.'), T('Delete machine'))) return;
      const keys = [m.photo, m.plate].concat((m.log || []).map(e => e.data && e.data.photo), (Array.isArray(m.spots) ? m.spots : []).map(x => x && x.photoKey)).filter(k => typeof k === 'string');
      S.removeMachine(m.id); keys.forEach(k => { try { Promise.resolve(S.blobs.del(k)).catch(() => {}); } catch (e) {} }); UI.toast(T('Machine deleted')); App.go('machines');
    };
  }
})();
