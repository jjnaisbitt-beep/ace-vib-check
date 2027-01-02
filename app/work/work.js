/* Work: every job in the plant, from a new request to done. Phone: four tabs and big rows. Laptop: a board, or a list you can sort.
 *   #work  #work-new  #work-open  #work-wait  #work-done     (laptop: #work is the board, the others are the list)
 * window.AceWork, for other screens:
 *   AceWork.add({ machineId, title }) -> Promise(job | null)   the "Add a job" sheet
 *   AceWork.accept(jobId) / AceWork.notNeeded(jobId) / AceWork.wait(jobId) -> Promise(job | null)
 *   AceWork.who(value, label, blank) + AceWork.whoValue(root)  "who does it" chips with a box for a new name
 *   AceWork.mins(95) '1 h 35 min'   AceWork.day('2027-01-05') 'Tue, Jan 5'   AceWork.ago(ms)   AceWork.art(machine, size) */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, esc = S.esc, { T, ic } = App;

  App.css('work', `
.wk-seg { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px; margin: 0 0 14px; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); }
.wk-seg a, .wk-seg button { flex: 1 0 auto; min-width: 0; min-height: 48px; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 0 8px; border: 0; border-radius: 12px; background: none; color: var(--ink-2); font: 700 .95rem var(--font); text-decoration: none; white-space: nowrap; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.wk-seg [aria-current], .wk-seg [aria-pressed="true"] { background: var(--ink); color: var(--surface); }
.wk-seg i { font-style: normal; font-weight: 800; font-size: .82rem; min-width: 24px; padding: 1px 6px; border-radius: 999px; background: var(--surface-2); color: var(--ink-2); text-align: center; }
.wk-seg [aria-current] i { background: var(--surface); color: var(--ink); } .wk-seg i.hot, .wk-seg [aria-current] i.hot { background: var(--ace-red); color: #fff; }
.wk-find { position: relative; margin: 0 0 12px; } .wk-find .ic { position: absolute; left: 14px; top: 13px; color: var(--muted); pointer-events: none; } .wk-find input { padding-left: 44px; border-radius: 14px; }
.wk-find input::-webkit-search-cancel-button { width: 24px; height: 24px; }
.wk-plan { display: flex; align-items: center; gap: 12px; min-height: 56px; margin: 18px 0 0; padding: 10px 14px; border-radius: 16px; background: var(--steel); color: #fff; text-decoration: none; }
.wk-plan b { display: block; } .wk-plan small { color: var(--steel-muted); } .wk-plan .chev { color: var(--steel-muted); }
.wk-art { flex: none; display: grid; place-items: center; width: var(--wk-a, 52px); height: var(--wk-a, 52px); color: var(--muted); } .wk-art svg { width: 100%; height: 100%; } .wk-art.none svg { width: 62%; height: 62%; }
.wk-req { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; }
.wk-req > li { background: var(--surface); border: 1px solid var(--line); border-radius: 20px; box-shadow: var(--shadow); padding: 14px; }
.wk-req .top { display: flex; gap: 12px; align-items: center; color: inherit; text-decoration: none; }
.wk-req .top b { display: block; font-size: 1.15rem; line-height: 1.25; overflow-wrap: anywhere; } .wk-req .top small { color: var(--muted); display: block; margin-top: 2px; }
.wk-req q { display: block; quotes: none; margin: 10px 0 0; padding: 10px 14px; border-radius: 4px 14px 14px 14px; background: var(--surface-2); overflow-wrap: anywhere; }
.wk-req .pics { margin-top: 10px; }
.wk-req .acts { display: grid; grid-template-columns: 1fr 1.25fr; gap: 10px; margin-top: 14px; } .wk-req .acts .btn { white-space: nowrap; padding: 0 10px; }
.wk-day { display: flex; align-items: baseline; gap: 10px; margin: 20px 2px 8px; } .wk-day h2 { margin: 0; font-size: 1.1rem; flex: 1; } .wk-day small { color: var(--muted); font-weight: 600; }
.wk-done { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow); overflow: hidden; }
.wk-done a:focus-visible { outline-offset: -4px; border-radius: 14px; } .wk-done li + li { border-top: 1px solid var(--line); }
.wk-done a { display: grid; grid-template-columns: 28px 1fr auto; gap: 4px 12px; padding: 12px 14px; min-height: 60px; color: inherit; text-decoration: none; }
.wk-done .mk { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: var(--ok); color: #fff; } .wk-done .mk .ic { width: 18px; height: 18px; } .wk-done .mk.found { background: var(--watch); color: #2b1d00; } .wk-done .mk.no { background: var(--nc); }
.wk-done b { display: block; line-height: 1.3; overflow-wrap: anywhere; } .wk-done p { margin: 3px 0 0; color: var(--ink-2); overflow-wrap: anywhere; } .wk-done small { color: var(--muted); } .wk-done .rt { text-align: right; white-space: nowrap; }
.wk-pick { display: grid; gap: 8px; margin: 0; padding: 0; border: 0; } .wk-pick.three { grid-template-columns: repeat(3, 1fr); }
.wk-opt { min-height: 64px; padding: 8px 10px; border-radius: 14px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font: 700 1rem/1.2 var(--font); cursor: pointer; text-align: center; -webkit-tap-highlight-color: transparent; }
.wk-opt small { display: block; margin-top: 3px; font-weight: 500; color: var(--muted); font-size: .8rem; } .wk-opt[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--surface); } .wk-opt[aria-pressed="true"] small { color: inherit; }
.wk-opt.row1 { text-align: left; min-height: 56px; padding: 8px 16px; }
.wk-sub { margin: -6px 0 14px; color: var(--ink-2); overflow-wrap: anywhere; } .wk-err { margin: 6px 0 0; color: var(--alert-ink); font-weight: 700; }
.wk-whonew { margin-top: 8px; }
.wk-none { text-align: center; padding: 34px 18px; border-radius: 20px; background: var(--surface); border: 1px solid var(--line); } .wk-none .ic { width: 44px; height: 44px; color: var(--ok-ink); } .wk-none h2 { margin: 8px 0 4px; } .wk-none p { color: var(--muted); margin: 0 auto 14px; max-width: 34ch; } .wk-none p:last-child { margin-bottom: 0; }
@media (max-width: 440px) { .wk-seg { gap: 2px; padding: 3px; } .wk-seg a, .wk-seg button { font-size: .9rem; padding: 0 4px; gap: 4px; } .wk-seg i { min-width: 20px; padding: 1px 5px; } }

/* laptop: tool bar, board, list */
.wk-bar { display: flex; align-items: center; gap: 12px; margin: 0 0 16px; } .wk-bar h1 { margin: 0; font-size: 1.8rem; font-weight: 800; letter-spacing: -.02em; } .wk-bar h1:focus { outline: none; }
.wk-bar .wk-find { flex: 1; max-width: 380px; margin: 0 0 0 auto; } .wk-bar .wk-seg { margin: 0; flex: none; box-shadow: none; padding: 3px; } .wk-bar .wk-seg a { padding: 0 16px; min-height: 48px; }
.wk-board { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; align-items: start; }
.wk-col { border-radius: 18px; background: color-mix(in srgb, var(--ink) 5%, var(--bg)); padding: 10px; min-height: 420px; }
.wk-col.over { outline: 3px dashed var(--ink-2); outline-offset: -3px; }
.wk-col > header { display: flex; align-items: center; gap: 8px; padding: 4px 6px 10px; } .wk-col h2 { margin: 0; font-size: 1rem; flex: 1; } .wk-col header b { font-size: 1.15rem; font-variant-numeric: tabular-nums; }
.wk-col ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.wk-c { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow); padding: 11px; }
.wk-c[draggable="true"] { cursor: grab; } .wk-c.drag { opacity: .45; }
.wk-c > a { display: grid; grid-template-columns: 1fr 46px; gap: 2px 8px; color: inherit; text-decoration: none; --wk-a: 46px; } .wk-c > a .wk-art { grid-column: 2; grid-row: 1 / 3; }
.wk-c b { line-height: 1.25; overflow-wrap: anywhere; } .wk-c a > small { color: var(--muted); overflow-wrap: anywhere; }
.wk-c .ft { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 9px; font-size: .82rem; color: var(--muted); } .wk-c .ft .tag { max-width: 100%; padding: 2px 9px; } .wk-c .ft .pp { margin-left: auto; }
.wk-c.isdown { border-color: var(--ace-red); }
.wk-c .acts { display: flex; gap: 6px; margin-top: 10px; } .wk-c .acts .btn { flex: 1; padding: 0 6px; font-size: .88rem; }
.wk-pp { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; color: var(--ink-2); } .wk-pp i { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--steel-3); color: #fff; font: 800 .72rem var(--font); font-style: normal; }
.wk-col .nil { padding: 26px 10px; text-align: center; color: var(--muted); } .wk-more { display: flex; align-items: center; justify-content: center; min-height: 48px; font-weight: 700; }
.wk-tbl { width: 100%; border-collapse: separate; border-spacing: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; box-shadow: var(--shadow); table-layout: fixed; }
.wk-tbl th { padding: 0; text-align: left; background: var(--surface-2); border-bottom: 1px solid var(--line-2); } .wk-tbl th button { width: 100%; min-height: 48px; padding: 0 12px; border: 0; background: none; color: var(--ink-2); font: 700 .88rem var(--font); text-align: left; cursor: pointer; } .wk-tbl th button::after { content: ''; margin-left: 6px; } .wk-tbl th[aria-sort="ascending"] button::after { content: '\\2191'; } .wk-tbl th[aria-sort="descending"] button::after { content: '\\2193'; } .wk-tbl th[aria-sort] button { color: var(--ink); }
.wk-tbl td { padding: 8px 12px; border-top: 1px solid var(--line); vertical-align: middle; overflow-wrap: anywhere; } .wk-tbl tr:first-child td { border-top: 0; } .wk-tbl tbody tr { cursor: pointer; } .wk-tbl tbody tr:hover { background: var(--surface-2); }
.wk-tbl .t { display: flex; align-items: center; gap: 12px; color: inherit; text-decoration: none; font-weight: 700; min-height: 44px; --wk-a: 40px; } .wk-tbl .tag { max-width: 100%; display: inline-block; }
@media (prefers-reduced-motion: no-preference) { .wk-out { transition: transform .22s ease-in, opacity .22s; transform: translateX(40%); opacity: 0; } }
`);

  // ---------- words and pieces other screens use too ----------
  const loc = () => (window.AceLang && window.AceLang() === 'es' ? 'es-MX' : undefined);
  const mins = m => { m = Math.round(Number(m) || 0); if (m < 60) return T('{n} min', { n: m }); const h = Math.floor(m / 60), r = m % 60; return r ? T('{h} h {m} min', { h, m: r }) : T('{h} h', { h }); };
  function day(s, long) { const d = C.toDate(s); if (!d) return ''; return d.toLocaleDateString(loc(), Object.assign({ weekday: long ? 'long' : 'short', month: long ? 'long' : 'short', day: 'numeric' }, d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {})); }
  const dayName = s => { const n = C.diffDays(s, C.today()); return n === 0 ? T('Today') : n === -1 ? T('Yesterday') : n === 1 ? T('Tomorrow') : day(s); };
  function ago(t) { const m = Math.max(0, Math.round((Date.now() - t) / 6e4)); if (m < 2) return T('just now'); if (m < 60) return T('{n} min ago', { n: m }); const h = Math.round(m / 60); if (h < 24) return h === 1 ? T('1 hour ago') : T('{n} hours ago', { n: h }); const d = -C.diffDays(C.ymd(t), C.today()); return d <= 1 ? T('yesterday') : T('{n} days ago', { n: d }); }
  const art = (m, size) => { let a = ''; try { a = App.thumb(m, size || 56); } catch (e) { /* no drawing for this kind yet */ } return `<span class="wk-art${a ? '' : ' none'}" aria-hidden="true">${a || UI.svg('machines')}</span>`; };
  const initials = n => String(n || '').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  const person = n => n ? `<span class="wk-pp"><i aria-hidden="true">${esc(initials(n))}</i>${esc(n)}</span>` : '';
  // The ready-made PM library has not been reviewed by a qualified person at Ace yet: say so wherever its PMs are listed or their steps shown.
  // short: one line (a PM check in progress); otherwise the title and the reason.
  const unchecked = short => `<p class="wk-unchecked${short ? ' short' : ''}" role="note">${ic('wait')}<span><b>${esc(T('Not yet checked by Ace'))}</b>${short ? '' : ` ${esc(T("Nobody qualified at Ace has reviewed these ready-made PMs yet. Treat them as a draft: the maker's manual and your site's safety rules come first."))}`}</span></p>`;
  const none = (icon, h, p, more) => `<div class="wk-none">${ic(icon)}<h2>${esc(h)}</h2><p>${esc(p)}</p>${more || ''}</div>`;
  const mach = id => (id ? S.machine(id) : null);
  const wide = () => !!(window.matchMedia && window.matchMedia('(min-width: 900px)').matches);
  // chips where one is on; root.querySelectorAll('[data-g=name]') hold data-v
  function group(root, name, cb) { root.querySelectorAll(`[data-g="${name}"]`).forEach(b => { b.onclick = () => { root.querySelectorAll(`[data-g="${name}"]`).forEach(x => x.setAttribute('aria-pressed', String(x === b))); if (cb) cb(b.dataset.v, b); }; }); }
  const chosen = (root, name) => { const b = root.querySelector(`[data-g="${name}"][aria-pressed="true"]`); return b ? b.dataset.v : null; };
  function who(value, label, blank) {
    const ps = C.people(); if (value && !ps.includes(value)) ps.push(value);
    return `<div class="field"><span class="label" id="wkWhoL">${esc(label || T('Who does it?'))}</span><div class="chips" role="group" aria-labelledby="wkWhoL">
      <button type="button" class="chip" data-g="who" data-v="" aria-pressed="${!value}">${esc(blank || T('Anyone'))}</button>${ps.map(p => `<button type="button" class="chip" data-g="who" data-v="${esc(p)}" aria-pressed="${p === value}">${esc(p)}</button>`).join('')}
      <button type="button" class="chip" data-g="who" data-v="+" aria-pressed="false">${esc(T('Someone new'))}</button></div>
      <input class="wk-whonew" hidden maxlength="60" autocomplete="off" aria-label="${esc(T('Their name'))}" placeholder="${esc(T('Their name'))}"></div>`;
  }
  function bindWho(root) { const box = root.querySelector('.wk-whonew'); group(root, 'who', v => { box.hidden = v !== '+'; if (v === '+') box.focus(); }); }
  function whoValue(root) { const v = chosen(root, 'who'); return v === '+' ? C.addPerson(null, root.querySelector('.wk-whonew').value) : v || ''; }
  const soon = prio => `<div class="field"><span class="label" id="wkSoonL">${esc(T('How soon?'))}</span><div class="wk-pick three" role="group" aria-labelledby="wkSoonL">${[1, 2, 3].map(n => `<button type="button" class="wk-opt" data-g="prio" data-v="${n}" aria-pressed="${n === prio}">${esc(T(C.PRIO[n].label))}<small>${esc(T(C.PRIO[n].hint))}</small></button>`).join('')}</div></div>`;
  // Opens a sheet and resolves once: with whatever fin(v) gets, or null when it is closed.
  function ask(title, html, wire) {
    return new Promise(res => {
      const sh = UI.sheet(title, html); let done = false;
      const fin = v => { if (done) return; done = true; obs.disconnect(); if (sh.isConnected) UI.close(); res(v == null ? null : v); };
      const obs = new MutationObserver(() => { if (!sh.isConnected) fin(null); }); obs.observe(document.body, { childList: true });
      wire(sh, fin);
    });
  }
  const machineOptions = (sel, siteId) => C.areas(siteId).map(a => { const o = a.machines.slice().sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true })).map(m => `<option value="${esc(m.id)}"${m.id === sel ? ' selected' : ''}>${esc(m.name)}${m.tag && !m.name.includes(m.tag) ? ' (' + esc(m.tag) + ')' : ''}</option>`).join(''); return a.name ? `<optgroup label="${esc(a.name)}">${o}</optgroup>` : o; }).join('');

  // ---------- the sheets ----------
  function add(o) {
    o = o || {}; const t = C.today();
    return ask(T('Add a job'), `<form novalidate><div class="field"><label for="wkT">${esc(T('What needs doing?'))}</label><input id="wkT" maxlength="140" autocomplete="off" enterkeyhint="next" value="${esc(o.title || '')}" placeholder="${esc(T('Replace the belt'))}"><p class="wk-err" role="alert" hidden></p></div>
      <div class="field"><label for="wkM">${esc(T('Machine'))}</label><select id="wkM"><option value="">${esc(T('Not about one machine'))}</option>${machineOptions(o.machineId)}</select></div>
      ${soon(2)}${who('')}
      <div class="field"><span class="label" id="wkDueL">${esc(T('Done by'))}</span><div class="chips" role="group" aria-labelledby="wkDueL">${[['', 'No date'], [t, 'Today'], [C.addEvery(t, { n: 1, unit: 'day' }), 'Tomorrow'], [C.addEvery(t, { n: 7, unit: 'day' }), 'In a week'], ['+', 'Pick a day']].map((x, i) => `<button type="button" class="chip" data-g="due" data-v="${x[0]}" aria-pressed="${!i}">${esc(T(x[1]))}</button>`).join('')}</div>
      <input class="wk-whonew" id="wkDue" type="date" min="${t}" hidden aria-label="${esc(T('Done by'))}"></div>
      <button class="btn btn-primary btn-block big" type="submit">${esc(T('Add this job'))}</button></form>`, (sh, fin) => {
      const ti = sh.querySelector('#wkT'), er = sh.querySelector('.wk-err'), du = sh.querySelector('#wkDue');
      group(sh, 'prio'); bindWho(sh); group(sh, 'due', v => { du.hidden = v !== '+'; if (v === '+') du.focus(); });
      sh.querySelector('form').onsubmit = e => { e.preventDefault(); if (!ti.value.trim()) { er.hidden = false; er.textContent = T('Say what needs doing first.'); ti.focus(); return; }
        const d = chosen(sh, 'due'), w = C.addJob({ title: ti.value, machineId: sh.querySelector('#wkM').value || null, prio: Number(chosen(sh, 'prio')) || 2, who: whoValue(sh), due: d === '+' ? du.value : d });
        fin(w); UI.toast(T('Job {n} is on the list', { n: w.no })); App.refresh(); };
    });
  }
  async function accept(id) {
    const w = C.job(id); if (!w) return null;
    const r = await ask(T('Accept this request'), `<p class="wk-sub"><b>${esc(T(w.title))}</b>${w.machineName ? '<br>' + esc(w.machineName) : ''}</p><form>${soon(w.prio)}${who(w.who)}<button class="btn btn-primary btn-block big" type="submit">${esc(T('Put it on the list'))}</button></form>`, (sh, fin) => {
      group(sh, 'prio'); bindWho(sh);
      sh.querySelector('form').onsubmit = e => { e.preventDefault(); fin({ who: whoValue(sh), prio: Number(chosen(sh, 'prio')) || 2 }); };
    });
    if (!r) return null;
    const by = App.who ? await App.who() : C.me();      // asked once on this device, so the record says who said yes
    C.updateJob(id, { status: 'open', prio: r.prio, who: r.who, accepted: { t: Date.now(), by: by || '' } }); UI.toast(r.who ? T('On the list for {who}', { who: r.who }) : T('On the list')); App.refresh(); return w;
  }
  const NOT = ['Already fixed', 'Same as another job', 'Working as it should', 'Not our job'];
  /* A request nobody will work on. The engine keeps it on record with the reason (job.declined, job.why); it never counts as a repair. */
  function notNeeded(id) {
    const w = C.job(id); if (!w) return Promise.resolve(null);
    return ask(T('Why is it not needed?'), `<p class="wk-sub">${esc(T('The reason stays with the request.'))}</p><form><div class="wk-pick">${NOT.map(r => `<button type="button" class="wk-opt row1" data-r="${esc(r)}">${esc(T(r))}</button>`).join('')}</div>
      <div class="field" style="margin-top:14px"><label for="wkR">${esc(T('Something else'))}</label><input id="wkR" maxlength="200" autocomplete="off"></div><button class="btn btn-block" type="submit">${esc(T('Close with this reason'))}</button></form>`, (sh, fin) => {
      const end = r => { C.declineJob(id, r); fin(w); UI.toast(T('Closed as not needed. It stays under Done, with the reason.')); App.refresh(); };
      sh.querySelectorAll('[data-r]').forEach(b => { b.onclick = () => end(b.dataset.r); });
      sh.querySelector('form').onsubmit = e => { e.preventDefault(); const i = sh.querySelector('#wkR'); if (!i.value.trim()) { i.focus(); return; } end(i.value.trim()); };
    });
  }
  const whyNot = w => w.why || (typeof w.declined === 'string' ? w.declined : '');   // older records kept the reason in declined
  const WAIT = ['Parts', 'A shutdown', 'Ace', 'Someone else'];   // same words as the job page
  function wait(id) {
    const w = C.job(id); if (!w) return Promise.resolve(null);
    return ask(T('What is it waiting for?'), `<div class="wk-pick">${WAIT.map(r => `<button type="button" class="wk-opt row1" data-r="${esc(r)}">${esc(T(r))}</button>`).join('')}</div>`, (sh, fin) => {
      sh.querySelectorAll('[data-r]').forEach(b => { b.onclick = () => { C.waitJob(id, b.dataset.r); fin(w); App.refresh(); }; });
    });
  }

  // ---------- what goes where ----------
  const STEP = 25;   // cards at a time in one list, so a big plant's list stays a list
  let more = {};
  let q = '', kind = 'all', shown = 60, sort = { k: '', dir: 1 };
  const DONE_DAYS = 7;
  function lists() {
    const all = C.todo(), done = C.jobs().filter(w => w.status === 'done').sort((a, b) => b.done - a.done), since = Date.now() - DONE_DAYS * C.DAY;
    return { all, new: all.filter(x => x.status === 'new'), open: all.filter(x => x.status === 'open'), wait: all.filter(x => x.status === 'wait'), done, week: done.filter(w => !w.declined && w.done >= since) };
  }
  const norm = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const hit = words => { const n = norm(q).split(/\s+/).filter(Boolean), h = norm(words.join(' ')); return n.every(x => h.includes(x)); };
  const jobWords = w => [w.title, T(w.title), w.machineName, w.who, w.by, w.doneBy, w.fix, w.why, w.waitFor, '#' + w.no, w.no].concat((w.notes || []).map(n => n.text), w.tags || []);
  const okItem = x => !q || hit([x.title, T(x.title), x.machineName, x.who, x.machine && x.machine.tag, x.machine && C.areaOf(x.machine)].concat(x.job ? jobWords(x.job) : []));
  const okDone = w => { if (!q) return true; const m = mach(w.machineId); return hit(jobWords(w).concat(m ? [m.tag, C.areaOf(m)] : [])); };
  const TABS = [['new', 'New'], ['open', 'To do'], ['wait', 'Waiting'], ['done', 'Done']];
  const href = x => x.job ? App.link('job', x.job.id) : App.link('pm', x.pm.id);
  const find = () => `<div class="wk-find">${ic('search')}<input type="search" value="${esc(q)}" placeholder="${esc(T('Search words, machine or person'))}" aria-label="${esc(T('Search jobs'))}" autocomplete="off" enterkeyhint="search"></div>`;
  const cut = (k, rows) => rows.slice(0, more[k] || STEP), moreBtn = (k, rows) => { const left = rows.length - (more[k] || STEP); return left > 0 ? `<button class="btn btn-block" type="button" data-morein="${k}" style="margin-top:12px">${esc(T('Show {n} more', { n: Math.min(left, 50) }))}</button>` : ''; };
  const nothingFound = () => none('search', T('Nothing matches "{q}"', { q }), T('Try fewer words, a machine name or a person.'));

  function request(x) {
    const w = x.job, n = (w.notes || [])[0], from = [w.by, ago(w.created)].filter(Boolean).join(', ');
    return `<li data-req="${esc(w.id)}"><a class="top" href="${href(x)}">${art(x.machine)}<span class="grow"><b>${esc(T(w.title))}</b><small>${esc([w.machineName, from].filter(Boolean).join(' · '))}</small></span>${w.down ? `<span class="tag tag-down">${esc(T('Down'))}</span>` : w.prio === 1 ? `<span class="tag tag-down">${esc(T('Now'))}</span>` : ''}</a>
      ${n ? `<q>${esc(n.text)}</q>` : ''}${(w.photos || []).length ? `<div class="pics">${w.photos.slice(0, 3).map(k => `<img data-blob="${esc(k)}" alt="${esc(T('Photo with the request'))}">`).join('')}</div>` : ''}
      <div class="acts"><button class="btn" data-no="${esc(w.id)}">${esc(T('Not needed'))}</button><button class="btn btn-dark" data-yes="${esc(w.id)}">${ic('check')}${esc(T('Accept'))}</button></div></li>`;
  }
  function doneRow(w) {
    const bad = C.badSteps(w), found = w.kind === 'pm' && bad.length, no = w.declined;
    const what = no ? (whyNot(w) ? T('Not needed: {why}', { why: T(whyNot(w)) }) : T('Not needed')) : w.kind === 'pm' ? (found ? T('Found: {what}', { what: bad.map(s => T(s.text)).join(', ') }) : T(w.fix) || T('Nothing found')) : T(w.fix);
    return `<li><a href="${App.link('job', w.id)}"><span class="mk${no ? ' no' : found ? ' found' : ''}">${no ? ic('x') : found ? ic('search') : ic('check')}</span><span><b>${esc(T(w.title))}</b><small>${esc(w.machineName || '')}</small>${what ? `<p>${esc(what)}</p>` : ''}</span><small class="rt">${esc(w.doneBy || '')}${w.minutes ? '<br>' + esc(mins(w.minutes)) : ''}</small></a></li>`;
  }
  function doneList(L) {
    if (!L.done.length) return none('list', T('Nothing finished yet'), T('Finished jobs land here, day by day, with who did them and what they fixed.'));
    const rows = L.done.filter(w => (kind === 'all' || (kind === 'no' ? w.declined : !w.declined && (kind === 'pm') === (w.kind === 'pm'))) && okDone(w)), by = new Map();
    rows.slice(0, shown).forEach(w => { const d = C.ymd(w.done); if (!by.has(d)) by.set(d, []); by.get(d).push(w); });
    const chips = `<div class="chips" role="group" aria-label="${esc(T('Show'))}">${[['all', 'Everything'], ['fix', 'Repairs'], ['pm', 'PMs']].concat(L.done.some(w => w.declined) ? [['no', 'Not needed']] : []).map(k => `<button class="chip" data-g="kind" data-v="${k[0]}" aria-pressed="${kind === k[0]}">${esc(T(k[1]))}</button>`).join('')}</div>`;
    return chips + ([...by].map(([d, ws]) => { const m = ws.reduce((a, w) => a + (w.minutes || 0), 0), n = kind === 'no' ? ws.length : ws.filter(w => !w.declined).length; return `<section><div class="wk-day"><h2>${esc(dayName(d))}</h2><small>${esc([n === 1 ? T('1 job') : n ? T('{n} jobs', { n }) : '', m ? mins(m) : ''].filter(Boolean).join(' · '))}</small></div><ul class="wk-done">${ws.map(doneRow).join('')}</ul></section>`; }).join('') || `<div style="margin-top:14px">${q ? nothingFound() : none('list', T('Nothing here yet'), T('Pick Everything to see the rest.'))}</div>`)
      + (rows.length > shown ? `<button class="btn btn-block" data-older style="margin-top:14px">${esc(T('Show older jobs'))}</button>` : '');
  }
  function planLink() {
    const n = C.calendar(null, 7).reduce((a, d) => a + d.items.length, 0);
    return `<a class="wk-plan" href="#pms">${ic('repeat')}<span class="grow"><b>${esc(T('PM calendar'))}</b><small>${esc(n ? T('{n} planned in the next 7 days', { n }) : T('Set up checks that come back on their own'))}</small></span>${ic('chev', 'chev')}</a>`;
  }
  function tabBody(L, tab) {
    if (tab === 'done') return doneList(L);
    const rows = L[tab].filter(okItem);
    if (!rows.length) return (q ? nothingFound() : tab === 'new' ? none('check', T('No new requests'), T('Anyone can report a problem with the red button. It shows up here for you to accept.'))
      : !S.currentSite().machines.length && tab === 'open' ? none('list', T('Nothing here yet'), T('Set up your plant and its checks and jobs show up here.'), `<a class="btn btn-primary" href="#setup">${esc(T('Set up my plant'))}</a>`)
      : tab === 'wait' ? none('check', T('Nothing is waiting'), T('A job goes here when it needs parts, a shutdown or someone else.'))
        : none('check', T('All caught up'), T('No jobs open and no PMs due today.'))) + (tab === 'open' ? planLink() : '');
    return tab === 'new' ? `<ul class="wk-req">${cut(tab, rows).map(request).join('')}</ul>${moreBtn(tab, rows)}` : `<ul class="todos">${cut(tab, rows).map(x => App.todoRow(x)).join('')}</ul>${moreBtn(tab, rows)}` + (tab === 'open' ? planLink() : '');
  }
  const seg = (L, tab, all) => `<nav class="wk-seg" aria-label="${esc(T('Jobs by step'))}">${(all ? [['all', 'All open']] : []).concat(TABS).map(([k, l]) => { const n = k === 'done' ? L.week.length : k === 'all' ? L.all.length : L[k].length; return `<a href="${App.link('work', k)}"${k === tab ? ' aria-current="page"' : ''}>${esc(T(l))}${n ? `<i class="${k === 'new' ? 'hot' : ''}"${k === 'done' ? ` title="${esc(T('Last 7 days'))}"` : ''}>${n}</i>` : ''}</a>`; }).join('')}</nav>`;

  // ---------- laptop ----------
  function tags(x) {
    if (x.down) return `<span class="tag tag-down">${esc(T('Down'))}</span>`;
    if (x.late > 0) return `<span class="tag tag-late">${esc(App.lateText(x.late))}</span>`;
    if (x.status === 'wait' && x.job && x.job.waitFor) return `<span class="tag tag-wait">${esc(T(x.job.waitFor))}</span>`;
    if (x.due) return `<span class="tag">${esc(T(C.dueLabel(x.due)))}</span>`;
    return x.prio === 1 ? `<span class="tag tag-down">${esc(T('Now'))}</span>` : `<span class="tag">${esc(T(C.PRIO[x.prio].label))}</span>`;
  }
  const card = x => `<li class="wk-c${x.down ? ' isdown' : ''}" draggable="true" data-key="${esc(x.key)}"><a href="${href(x)}" draggable="false"><b>${esc(T(x.title))}</b><small>${esc(x.machineName || T('Not about one machine'))}</small>${art(x.machine, 46)}</a>
    <div class="ft">${tags(x)}${x.pm ? `<span>${esc(T('PM'))}</span>` : ''}<span class="pp">${x.status === 'new' ? esc([x.job.by, ago(x.job.created)].filter(Boolean).join(', ')) : person(x.who)}</span></div>
    ${x.status === 'new' ? `<div class="acts"><button class="btn btn-sm" data-no="${esc(x.id)}">${esc(T('Not needed'))}</button><button class="btn btn-sm btn-dark" data-yes="${esc(x.id)}">${esc(T('Accept'))}</button></div>` : ''}</li>`;
  const doneCard = w => { const bad = C.badSteps(w); return `<li class="wk-c"><a href="${App.link('job', w.id)}"><b>${esc(T(w.title))}</b><small>${esc(w.machineName || '')}</small>${art(mach(w.machineId), 46)}</a><div class="ft"><span>${esc(dayName(C.ymd(w.done)))}</span>${w.declined ? `<span class="tag">${esc(T('Not needed'))}</span>` : bad.length ? `<span class="tag tag-late">${esc(bad.length === 1 ? T('1 thing found') : T('{n} things found', { n: bad.length }))}</span>` : ''}<span class="pp">${person(w.doneBy)}</span></div></li>`; };
  function board(L) {
    const col = (k, l, n, items, nil, more) => `<section class="wk-col" data-col="${k}" aria-label="${esc(T(l))}"><header><h2>${esc(T(l))}</h2><b>${n}</b></header>${items.length ? `<ul>${items.join('')}</ul>` : `<p class="nil">${esc(q ? T('Nothing matches') : T(nil))}</p>`}${more || ''}</section>`;
    const f = k => L[k].filter(okItem), d = L.week.filter(okDone);
    return `<div class="wk-board">${col('new', 'New', f('new').length, cut('new', f('new')).map(card), 'No new requests', moreBtn('new', f('new')))}${col('open', 'To do', f('open').length, cut('open', f('open')).map(card), 'All caught up', moreBtn('open', f('open')))}${col('wait', 'Waiting', f('wait').length, cut('wait', f('wait')).map(card), 'Nothing is waiting', moreBtn('wait', f('wait')))}
      ${col('done', 'Done this week', d.length, d.slice(0, 8).map(doneCard), 'Nothing finished yet', L.done.length ? `<a class="wk-more" href="#work-done">${esc(T('See everything done'))}</a>` : '')}</div>`;
  }
  const COLS = [['title', 'Job', '34%', x => T(x.title).toLowerCase()], ['machine', 'Machine', '21%', x => (x.machineName || '').toLowerCase()], ['prio', 'How soon', '15%', x => (x.down ? 0 : x.prio) * 1000 - Math.max(0, x.late || 0)], ['due', 'Due', '14%', x => x.due || '9999'], ['who', 'Who', '16%', x => (x.who || '~').toLowerCase()]];
  function table(rows) {
    const c = COLS.find(k => k[0] === sort.k); if (c) rows = rows.slice().sort((a, b) => { const p = c[3](a), r = c[3](b); return (p < r ? -1 : p > r ? 1 : 0) * sort.dir; });
    const soonText = x => x.status === 'new' ? `<span class="tag tag-new">${esc(T('New request'))}</span>` : x.down ? `<span class="tag tag-down">${esc(T('Down'))}</span>` : x.status === 'wait' ? `<span class="tag tag-wait">${esc(T(x.job && x.job.waitFor ? 'Waiting: ' + x.job.waitFor : 'Waiting'))}</span>` : esc(T(C.PRIO[x.prio].label));
    return `<table class="wk-tbl"><thead><tr>${COLS.map(k => `<th scope="col" style="width:${k[2]}"${sort.k === k[0] ? ` aria-sort="${sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button data-sort="${k[0]}">${esc(T(k[1]))}</button></th>`).join('')}</tr></thead><tbody>${rows.map(x => `<tr data-href="${href(x)}"><td><a class="t" href="${href(x)}">${art(x.machine, 40)}<span>${esc(T(x.title))}</span></a></td><td>${esc(x.machineName || '')}</td><td>${soonText(x)}</td><td>${x.late > 0 ? `<span class="tag tag-late">${esc(App.lateText(x.late))}</span>` : esc(x.due ? T(C.dueLabel(x.due)) : '')}</td><td>${person(x.who) || `<span class="muted">${esc(T('Anyone'))}</span>`}</td></tr>`).join('')}</tbody></table>`;
  }

  // Dropping a card asks only what that move needs. Everything a drag does is also on the card or the job's own page.
  function wireBoard(el) {
    const byKey = new Map(C.todo().map(x => [x.key, x])); let cur = null;
    const can = (x, to) => x && to !== x.status && (to === 'open' ? x.job : to === 'wait' ? x.status === 'open' && x.job : to === 'done' ? x.status !== 'new' : false);
    el.querySelectorAll('.wk-c[draggable="true"]').forEach(c => {
      c.addEventListener('dragstart', e => { cur = byKey.get(c.dataset.key); c.classList.add('drag'); if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.dataset.key); } });
      c.addEventListener('dragend', () => { cur = null; c.classList.remove('drag'); el.querySelectorAll('.over').forEach(o => o.classList.remove('over')); });
    });
    el.querySelectorAll('.wk-col').forEach(col => {
      col.addEventListener('dragover', e => { if (can(cur, col.dataset.col)) { e.preventDefault(); col.classList.add('over'); } });
      col.addEventListener('dragleave', e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', e => { e.preventDefault(); const x = cur, to = col.dataset.col; col.classList.remove('over'); if (!can(x, to)) return;
        if (to === 'done') { location.hash = href(x); return; }                              // finishing asks what was fixed, on the job's page
        if (x.status === 'new') accept(x.id); else if (to === 'wait') wait(x.id); else { C.updateJob(x.job.id, { status: 'open', waitFor: '' }); App.refresh(); } });
    });
  }

  function render(el, arg) {
    const W = wide(), L = lists(); let tab = ['all', 'new', 'open', 'wait', 'done'].includes(arg) ? arg : null;
    if (!W && (!tab || tab === 'all')) tab = 'open';
    const isBoard = W && !tab, addBtn = `<button class="btn${W ? ' btn-primary' : ''}" data-add>${ic('plus')}${esc(T('Add a job'))}</button>`;
    el.innerHTML = W ? `<div class="wk-bar"><h1>${esc(T('Work'))}</h1>${find()}<nav class="wk-seg" aria-label="${esc(T('How to show it'))}"><a href="#work"${isBoard ? ' aria-current="page"' : ''}>${esc(T('Board'))}</a><a href="#work-all"${isBoard ? '' : ' aria-current="page"'}>${esc(T('List'))}</a></nav><a class="btn" href="#pms">${ic('repeat')}${esc(T('PM calendar'))}</a>${addBtn}</div>${isBoard ? '' : seg(L, tab, true)}<div data-body></div>`
      : `${App.head(T('Work'), '', addBtn)}${seg(L, tab)}${find()}<div data-body></div>`;
    const body = el.querySelector('[data-body]');
    function paint() {
      if (isBoard) { body.innerHTML = board(L); wireBoard(body); }
      else if (W && tab !== 'done' && tab !== 'new') { const rows = (tab === 'all' ? L.all : L[tab]).filter(okItem); body.innerHTML = rows.length ? table(rows) : tabBody(tab === 'all' ? Object.assign({}, L, { open: L.all }) : L, tab === 'all' ? 'open' : tab); }
      else body.innerHTML = tabBody(L, tab);
      App.photos(body);
      group(body, 'kind', v => { kind = v; shown = 60; paint(); });
      body.querySelectorAll('[data-morein]').forEach(b => { b.onclick = () => { const k = b.dataset.morein; more[k] = (more[k] || STEP) + 50; paint(); }; });
      const older = body.querySelector('[data-older]'); if (older) older.onclick = () => { shown += 60; paint(); };
      body.querySelectorAll('[data-sort]').forEach(b => { b.onclick = () => { sort = { k: b.dataset.sort, dir: sort.k === b.dataset.sort ? -sort.dir : 1 }; paint(); const n = body.querySelector(`[data-sort="${b.dataset.sort}"]`); if (n) n.focus(); }; });
      body.querySelectorAll('tr[data-href]').forEach(r => { r.onclick = e => { if (!e.target.closest('a')) location.hash = r.dataset.href; }; });
      body.querySelectorAll('[data-yes]').forEach(b => { b.onclick = () => accept(b.dataset.yes); });
      body.querySelectorAll('[data-no]').forEach(b => { b.onclick = () => notNeeded(b.dataset.no); });
    }
    el.querySelector('[data-add]').onclick = () => add();
    el.querySelector('.wk-find input').oninput = e => { q = e.target.value.trim(); shown = 60; more = {}; paint(); };
    paint();
  }
  App.view('work', { tab: 'work', title: 'Work', wide: true, render, leave() { kind = 'all'; more = {}; } });
  try { window.matchMedia('(min-width: 900px)').addEventListener('change', () => { const c = App.cur(); if (c && /^(work|pms)$/.test(c.name) && !UI.isOpen()) App.refresh(); }); } catch (e) { /* old browsers keep the layout until the next screen */ }

  window.AceWork = { unchecked, add, accept, notNeeded, wait, ask, who, bindWho, whoValue, group, chosen, machineOptions, mins, day, dayName, ago, art, person, none, wide, loc };
})();
