/* Today: the screen everyone opens. The day's count on a gauge, the next job one tap away, then the rest of the list.
 * Everything shown comes from AceCMMS.todo / findings / calendar; this file only sorts it into groups.
 * Also exports App.today = { model, groups } so other screens and tests can use the same counts. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, esc = S.esc, { T, ic } = App;
  const WIDE = '(min-width: 900px)';
  const art = (fn, ...a) => { try { const f = window.AceArt && window.AceArt[fn]; return (f && f(...a)) || ''; } catch (e) { console.error(e); return ''; } };
  const calm = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const day = (s, o) => { const d = s instanceof Date ? s : C.toDate(s); return d ? d.toLocaleDateString(window.AceLang() === 'es' ? 'es-MX' : undefined, o) : ''; };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const me = () => C.me().toLowerCase();
  const forMe = x => !x.who || x.who.trim().toLowerCase() === me();
  const isToday = () => { const c = App.cur(); return !!c && c.name === 'today'; };

  // ---------- what goes where ----------
  const GROUPS = [['urgent', 'Down or urgent'], ['late', 'Late'], ['today', 'Due today'], ['new', 'Someone reported this'], ['open', 'Open jobs with no date'], ['wait', 'Waiting']];
  const COUNTS = { urgent: 1, late: 1, today: 1, new: 1 };   // the groups that make up "today"
  const canDo = x => !!COUNTS[groupOf(x)] && x.status !== 'wait';   // a machine that is down and waiting stays on top, but nobody can tick it off today
  function groupOf(x) {
    if (x.down) return 'urgent';
    if (x.status === 'wait') return 'wait';
    if (x.prio === 1) return 'urgent';
    if (x.status === 'new') return 'new';
    if (x.late > 0) return 'late';
    if (x.due && x.late === 0) return 'today';
    return x.due && !(x.job && x.job.started) ? 'later' : 'open';
  }
  // A check somebody started and left: how many of its steps are answered, or null.
  function half(x) { const st = (x.job && x.kind === 'pm' && x.job.steps) || [], a = st.filter(C.stepAnswered).length; return a ? { a, b: st.length } : null; }
  function model(siteId) {
    const site = S.site(siteId) || S.currentSite(), t = C.today(), all = C.todo(site.id, { days: 6 }), g = {};
    all.forEach(x => { const k = groupOf(x); (g[k] = g[k] || []).push(x); });
    const active = all.filter(canDo), left = active.length, downs = all.filter(x => x.down);
    if (g.urgent) g.urgent.sort((a, b) => !!b.down - !!a.down);
    const jobs = C.jobs(site.id), done = jobs.filter(w => w.status === 'done' && !w.declined && C.ymd(w.done) === t).length;
    // down or urgent first, then a check somebody already started, then the list in order
    const order = active.filter(x => groupOf(x) === 'urgent').concat(active.filter(x => groupOf(x) !== 'urgent' && half(x)), active.filter(x => groupOf(x) !== 'urgent' && !half(x)));
    const next = (me() && order.find(forMe)) || order[0] || null;
    const coming = (g.later || []).filter(x => C.diffDays(x.due, t) <= 6).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : 0);
    // Monday to Sunday: finished on days gone by, planned on days ahead
    const mon = C.toDate(t); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
    const plan = {}; C.calendar(site.id, 7).forEach((d, i) => { if (i) plan[d.date] = d.items.length; }); (g.later || []).forEach(x => { if (x.kind === 'job') plan[x.due] = (plan[x.due] || 0) + 1; });
    const week = [...Array(7)].map((_, i) => { const d = new Date(mon); d.setDate(d.getDate() + i); const s = C.ymd(d), n = C.diffDays(s, t);
      return { date: s, when: n < 0 ? 'past' : n ? 'ahead' : 'now', done: n > 0 ? 0 : jobs.filter(w => w.status === 'done' && !w.declined && C.ymd(w.done) === s).length, plan: n > 0 ? plan[s] || 0 : n ? 0 : left }; });
    return { site, all, g, left, done, downs, ever: jobs.some(w => w.status === 'done'), total: left + done, late: active.filter(x => x.late > 0).length, next, coming, week, pms: C.pms(site.id).filter(p => !p.paused).length,
      findings: C.findings(site.id), low: C.lowParts(site.id), ace: jobs.filter(w => w.status !== 'done' && (w.ace || /^ace\b/i.test(w.waitFor || ''))) };
  }
  App.today = { model, groupOf, half };

  // ---------- pieces ----------
  // A shop gauge with one lamp per thing to do today. Past 24 it becomes one smooth scale.
  function gauge(m) {
    const stop = !m.left && m.downs.length, clear = !m.left && !stop && (m.done || m.pms), n = m.total && m.total <= 24 ? m.total : 48, on = m.total ? Math.round(n * m.done / m.total) : clear ? n : 0;
    const span = 270, from = 135, gap = n === 1 ? 0 : Math.min(4.5, span / n * .3), w = (span - gap * (n - 1)) / n, R = 64;
    const pt = a => { const r = a * Math.PI / 180; return (80 + R * Math.cos(r)).toFixed(2) + ' ' + (80 + R * Math.sin(r)).toFixed(2); };
    let seg = ''; for (let i = 0; i < n; i++) { const a = from + i * (w + gap); seg += `<path class="s${i < on ? ' on' : ''}" data-i="${i}" d="M${pt(a)}A${R} ${R} 0 ${w > 180 ? 1 : 0} 1 ${pt(a + w)}"/>`; }
    const downText = m.downs.length === 1 ? T('machine down') : T('machines down'), label = stop ? `${m.downs.length} ${downText}` : clear ? T('All clear for today') : m.total ? T('{a} of {b} done today', { a: m.done, b: m.total }) : T('Nothing scheduled yet');
    return `<div class="t-gauge${clear ? ' clear' : ''}${stop ? ' stop' : ''}" role="img" aria-label="${esc(label)}" data-n="${n}" data-on="${on}"><svg viewBox="0 0 160 160" aria-hidden="true">
      <defs><linearGradient id="tgBez" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8d8585"/><stop offset=".45" stop-color="#3a3535"/><stop offset="1" stop-color="#141212"/></linearGradient>
      <radialGradient id="tgFace" cx=".36" cy=".28" r=".85"><stop offset="0" stop-color="#3a3535"/><stop offset=".6" stop-color="#1c1919"/><stop offset="1" stop-color="#121010"/></radialGradient></defs>
      <circle cx="80" cy="80" r="78" fill="url(#tgBez)"/><circle cx="80" cy="80" r="74.5" fill="url(#tgFace)"/><g class="segs">${seg}</g></svg>
      <div class="t-num" aria-hidden="true">${stop ? `<b>${m.downs.length}</b><small>${esc(downText)}</small>` : clear ? ic('check', 't-tick') + `<small>${esc(T('All clear'))}</small>` : m.total ? `<b data-count="${m.done}">${m.done}</b><small>${esc(T('of {n} done', { n: m.total }))}</small>` : `<b>0</b><small>${esc(T('set up'))}</small>`}</div></div>`;
  }
  function weekStrip(m) {
    const done = m.week.reduce((a, d) => a + d.done, 0), togo = m.week.reduce((a, d) => a + d.plan, 0);
    const cells = m.week.map(d => { const v = d.when === 'ahead' ? d.plan : d.done, name = day(d.date, { weekday: 'long' }), say = d.when === 'ahead' ? T('{day}: {n} planned', { day: name, n: v }) : T('{day}: {n} done', { day: name, n: v });
      const p = d.when === 'now' && m.total ? Math.round(100 * m.done / m.total) : 0;
      return `<li class="${d.when}${v ? '' : ' none'}"${d.when === 'now' ? ` style="--p:${p}%" aria-current="date"` : ''}><span aria-hidden="true">${esc(day(d.date, { weekday: 'narrow' }))}</span><i aria-hidden="true">${v || (d.when === 'now' ? '0' : '')}</i><span class="sr-only">${esc(say)}</span></li>`; }).join('');
    return `<a class="t-week" href="#pms"><div class="t-weekhead"><b>${esc(T('This week'))}</b><span>${esc(T('{a} done, {b} to go', { a: done, b: togo }))}</span></div><ul>${cells}</ul></a>`;
  }
  const facts = x => { const p = x.pm || {}, j = x.job || {}, min = p.minutes, f = [];
    if (min) f.push(['clock', T('About {n} min', { n: min })]); if (p.lockout || j.lockout) f.push(['lock', T('Lock it out first')]); if (p.qualified || j.qualified) f.push(['bolt', T('Qualified electrician')]); if (p.certified || j.certified) f.push(['grad', T('Certified specialist')]); const h = half(x); if (h) f.unshift(['check', T('{a} of {b} done', h)]); if (x.who) f.push(['user', x.who]);
    return f.length ? `<ul class="t-facts">${f.map(([i, s]) => `<li>${ic(i)}${esc(s)}</li>`).join('')}</ul>` : ''; };
  const why = x => x.down ? ['tag-down', T('Down')] : x.status === 'new' ? ['', T('New request')] : x.prio === 1 ? ['tag-down', T('Now')] : x.late > 0 ? ['tag-late', App.lateText(x.late)] : ['', T('Due today')];
  function stage(x) {
    const w = why(x), href = x.job ? App.link('job', x.job.id) : App.link('pm', x.pm.id), area = x.machine ? C.areaOf(x.machine) : '';
    const pic = x.machine ? art('hero', x.machine.type || 'motor', { level: App.lamp(x.machine).n }) || App.thumb(x.machine, 160) : '';
    const act = x.status === 'new' ? T('See the request') : x.job && x.job.started ? T('Keep going') : T('Start');
    return `<div class="t-next${pic ? '' : ' noart'}"><div class="t-lead"><h2>${esc(T('Up next'))}</h2><span class="tag ${w[0]}">${esc(w[1])}</span></div>
      <a class="t-job" href="${href}"><span class="t-words"><b>${esc(T(x.title))}</b><span>${esc([x.machineName, area].filter(Boolean).join(', '))}</span></span>${pic ? `<span class="t-art" aria-hidden="true">${pic}</span>` : ''}</a>
      ${facts(x)}<button class="btn btn-primary big btn-block" type="button" data-start="${esc(x.key)}">${esc(act)}</button></div>`;
  }
  const upcoming = (x, t) => `<li><a class="t-up" href="${x.job ? App.link('job', x.job.id) : App.link('pm', x.pm.id)}"><span class="t-day"><b>${esc(C.diffDays(x.due, t) === 1 ? T('Tomorrow') : cap(day(x.due, { weekday: 'short' })))}</b><span>${esc(day(x.due, { month: 'short', day: 'numeric' }))}</span></span>
      <span class="grow"><b>${esc(T(x.title))}</b><span>${esc(x.machineName)}</span></span>${ic('chev', 'chev')}</a></li>`;
  const sec = (title, n) => `<div class="sec"><h2>${esc(title)}</h2>${n ? `<small>${n}</small>` : ''}</div>`;

  // the shared row, with how far a started check has come
  const row = x => { const h = half(x), r = App.todoRow(x); return h ? r.replace(/<span class="tag[^>]*>[^<]*<\/span>/, `<span class="tag t-half">${esc(T('{a} of {b} done', h))}</span>`) : r; };
  const WAITING = { Parts: '{name} is down, waiting on parts', 'A shutdown': '{name} is down, waiting on a shutdown', Ace: '{name} is down, waiting on Ace' };
  // One red line for every stopped machine that is not already the next job.
  function downHtml(m) {
    return m.downs.filter(x => x !== m.next).slice(0, 3).map(x => `<a class="t-down" href="${App.link('job', x.job.id)}"><i aria-hidden="true"></i><span class="grow">${esc(T(x.status === 'wait' ? WAITING[x.job.waitFor] || '{name} is down and waiting' : '{name} is down', { name: x.machineName || T(x.title) }))}</span>${ic('chev', 'chev')}</a>`).join('');
  }
  function listHtml(m, mine) {
    const next = m.next && m.next.key; let hidden = 0, h = '';
    GROUPS.forEach(([k, title]) => {
      const rows = (m.g[k] || []).filter(x => x.key !== next).filter(x => { const ok = !mine || k === 'new' || x.down || forMe(x); if (!ok) hidden++; return ok; });
      if (rows.length) h += `<section class="t-group" data-g="${k}">${sec(T(title), rows.length)}<ul class="todos">${rows.map(row).join('')}</ul></section>`;
    });
    return { h, hidden };
  }
  function clearHtml(m) {
    const n = m.coming[0] || C.todo(m.site.id, { days: 400 }).filter(x => groupOf(x) === 'later').sort((a, b) => a.due < b.due ? -1 : 1)[0];
    const line = m.done > 1 ? T('{n} jobs finished today. The machines will thank you.', { n: m.done }) : m.done ? T('One job finished today. The machines will thank you.') : T('Nothing is due today. Good time for the job you keep putting off.');
    // fresh from setup there is nothing due yet, and that is the best moment to try one
    if (!m.ever && !m.downs.length) {
      const p = C.pms(m.site.id).filter(x => !x.paused && !x.lockout && !x.qualified && !x.certified && S.machine(x.machineId)).sort((a, b) => (C.critOf(S.machine(b.machineId)) === 'A') - (C.critOf(S.machine(a.machineId)) === 'A') || (a.minutes || 10) - (b.minutes || 10))[0], mm = p && S.machine(p.machineId);
      if (p) return `<section class="t-clear"><div class="t-clearart" aria-hidden="true">${art('hero', mm.type || 'motor', { level: App.lamp(mm).n })}</div><h2>${esc(T('Try your first check'))}</h2><p>${esc(T('{title} on {name}. About {n} min, and you will see how it works.', { title: T(p.title), name: mm.name, n: p.minutes || 5 }))}</p><button class="btn btn-primary big btn-block" type="button" data-first="${esc(p.id)}">${esc(T('Do it now'))}</button></section>`;
    }
    return `<section class="t-clear"><div class="t-clearart" aria-hidden="true">${art('empty', 'done')}</div><h2>${esc(T('That is everything for today'))}</h2><p>${esc(line)}</p>
      ${n ? `<ul class="todos">${upcoming(n, C.today())}</ul>` : ''}</section>`;
  }
  function findingsHtml(m) {
    if (!m.findings.length) return '';
    const rows = m.findings.slice(0, 5).map(x => { const c = x.cond, from = [T(S.TOOL_NAMES[c.tool] || ''), day(new Date(c.t), { month: 'short', day: 'numeric' })].filter(Boolean).join(', ');
      return `<li><a class="t-find" href="${App.link('machine', x.machine.id)}"><span class="todo-art">${App.thumb(x.machine)}</span><span class="grow"><b>${esc(x.machine.name)}</b>${c.text ? `<span class="t-text">${esc(T(c.text))}</span>` : ''}<span class="t-from">${esc(from)}</span></span></a>
        <div class="t-findact">${App.condBadge(c)}<button class="btn" type="button" data-find="${esc(x.machine.id)}">${ic('plus')}${esc(T('Make it a job'))}</button></div></li>`; }).join('');
    return `<section class="t-finds">${sec(T('Readings that need a look'), m.findings.length)}<ul>${rows}</ul>${m.findings.length > 5 ? `<a class="btn btn-block" href="#machines">${esc(T('See all {n}', { n: m.findings.length }))}</a>` : ''}</section>`;
  }
  function comingHtml(m, open) {
    if (!m.coming.length) return ''; const t = C.today();
    return `<details class="t-coming"${open ? ' open' : ''}><summary><h2>${esc(T('Next 7 days'))}</h2><small>${m.coming.length}</small>${ic('chev', 'chev')}</summary><ul>${m.coming.map(x => upcoming(x, t)).join('')}</ul></details>`;
  }
  function quietHtml(m) {
    const line = (icon, text, href) => `<li><a class="item" href="${href}">${ic(icon)}<span class="grow">${esc(text)}</span>${ic('chev', 'chev')}</a></li>`; let r = '';
    const d = drafted(m.site); if (d) r += line('edit', d === 1 ? T('Keep building, 1 machine so far') : T('Keep building, {n} machines so far', { n: d }), '#setup');
    if (m.ace.length) r += line('ace', m.ace.length === 1 ? T('1 job is waiting on Ace') : T('{n} jobs are waiting on Ace', { n: m.ace.length }), m.ace.length === 1 ? App.link('job', m.ace[0].id) : '#work');
    if (m.low.length) r += line('parts', m.low.length === 1 ? T('1 part is running low: {name}', { name: m.low[0].name }) : T('{n} parts are running low', { n: m.low.length }), '#parts');
    return r ? `<ul class="list t-quiet">${r}</ul>` : '';
  }

  // ---------- screens ----------
  // "Finish later" in setup keeps the half-built plant on the site. Say so, or it looks lost.
  const drafted = s => { const d = s && s.setupDraft; return d && Array.isArray(d.items) ? d.items.length : 0; };
  function building(el, s) {
    const n = drafted(s), name = (s.setupDraft.name || s.name || '').trim(); if (S.currentSite().id !== s.id) S.setCurrentSite(s.id);
    el.innerHTML = `<section class="steel t-welcome"><div class="t-scene" aria-hidden="true">${art('scene')}</div><div class="t-pitch"><h1>${esc(name ? T('{name} is saved', { name }) : T('Your plant is saved'))}</h1>
      <p>${esc(T('Nothing is lost. Pick up where you stopped, and the first checks are a minute away.'))}</p>
      <a class="btn btn-primary big btn-block t-keep" href="#setup"><span>${esc(T('Keep building'))}</span><small>${esc(n === 1 ? T('1 machine so far') : T('{n} machines so far', { n }))}</small></a></div></section>`;
    const pic = el.querySelector('.t-scene svg'); if (pic) pic.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  }
  function welcome(el) {
    const half = [S.currentSite()].concat(S.sites()).find(drafted); if (half) return building(el, half);
    el.innerHTML = `<section class="steel t-welcome"><div class="t-scene" aria-hidden="true">${art('scene')}</div><div class="t-pitch"><h1>${esc(T('Know what needs doing today'))}</h1>
      <p>${esc(T('Your machines, their PMs and every repair in one place, with Ace one tap away.'))}</p>
      <a class="btn btn-primary big btn-block" href="#setup">${esc(T('Set up my plant'))}</a>
      <a class="btn big btn-block" href="../demo/" id="tSample">${esc(T('Look around a sample plant'))}</a>
      <a class="t-link" href="${window.ACE_PRIVATE ? '#tool-settings' : '#in-file'}">${esc(T('Bring in a backup'))}</a></div></section>`;
    const pic = el.querySelector('.t-scene svg'); if (pic) pic.setAttribute('preserveAspectRatio', 'xMidYMid slice');   // fill the space, whatever shape the screen is
    const s = el.querySelector('#tSample');
    s.onclick = async e => { e.preventDefault(); if (s.dataset.busy) return; s.dataset.busy = 1; s.textContent = T('Loading the sample plant'); try { await App.sample(); } catch (x) { delete s.dataset.busy; s.textContent = T('Look around a sample plant'); UI.toast(T('The sample plant did not load. Try again.')); } };
  }
  const hello = () => { const h = new Date().getHours(), n = C.me().split(/\s+/)[0]; const k = h < 4 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; return n ? T(k + ', {name}', { name: n }) : T(k); };
  let shown = null, justClosed = false, dayShown = '';   // shown: the last gauge fraction drawn, so the next draw moves from there

  function render(el) {
    dayShown = C.today();
    if (!S.allMachines().length && !S.sites().some(s => (s.wos || []).length)) { shown = null; return welcome(el); }
    const m = model(), mine = !!S.settings().todayMine && !!me(), wide = !!(window.matchMedia && window.matchMedia(WIDE).matches), bare = !m.site.machines.length && !m.all.length, plain = !m.pms && !m.all.length && !m.done, stop = m.downs.length && !m.left;
    const say = m.left ? [m.left === 1 ? T('1 thing left') : T('{n} things left', { n: m.left }), m.late ? T('{n} late', { n: m.late }) : ''].filter(Boolean).join(', ') : plain ? '' : stop ? T('Nothing else to do right now') : T('All clear for today');
    const L = listHtml(m, mine), others = L.hidden && !L.h && m.left;
    const seg = `<div class="chips t-who" role="group" aria-label="${esc(T('Whose jobs'))}"><button class="chip" type="button" data-mine="0" aria-pressed="${!mine}">${esc(T('Everyone'))}</button><button class="chip" type="button" data-mine="1" aria-pressed="${mine}">${esc(T('Mine'))}</button></div>`;
    el.innerHTML = `<div class="t-cols"><div class="t-main"><section class="steel t-hero${m.next ? '' : ' free'}">
        <div class="t-top"><div class="grow"><h1>${esc(hello())}</h1><p class="t-date">${esc(cap(day(dayShown, { weekday: 'long', month: wide ? 'long' : 'short', day: 'numeric' })))}</p><p class="t-plant">${esc(S.siteLabel(m.site))}</p>${say ? `<p class="t-say">${esc(say)}</p>` : ''}</div>${gauge(m)}</div>${downHtml(m)}
        ${weekStrip(m)}${m.next ? stage(m.next) : ''}</section>
        ${m.findings.length && !plain ? `<button class="t-jump" type="button"><span class="dot lv${Math.max(3, m.findings[0].cond.n)}"></span><span class="grow">${esc(m.findings.length === 1 ? T('1 reading needs a look') : T('{n} readings need a look', { n: m.findings.length }))}</span>${ic('chev', 'chev')}</button>` : ''}
        ${plain ? `<section class="t-clear"><div class="t-clearart" aria-hidden="true">${art('empty', 'machines')}</div><h2>${esc(bare ? T('No machines here yet') : T('Nothing is scheduled yet'))}</h2><p>${esc(bare ? T('Add your machines and their first PMs. Start with the one that stops the plant.') : T('Give your machines their first PMs and this list fills itself.'))}</p><a class="btn btn-primary big btn-block" href="#setup">${esc(bare ? T('Set up this plant') : T('Set up PMs'))}</a></section>`
      : `${m.left || stop ? '' : clearHtml(m)}
        ${L.h || L.hidden ? `<div class="t-bar"><h2>${esc(m.next ? T('After that') : T('Still open'))}</h2>${seg}</div>` : ''}
        <div class="t-list">${L.h}</div>${L.hidden ? `<button class="btn btn-block t-others" type="button" data-mine="0">${esc(L.hidden === 1 ? T('1 more for someone else') : T('{n} more for other people', { n: L.hidden }))}</button>` : ''}`}
      </div><aside class="t-side" aria-label="${esc(T('This week and readings'))}">${findingsHtml(m)}${comingHtml(m, wide)}${quietHtml(m)}</aside></div>`;
    if (!el.querySelector('.t-side').children.length) el.querySelector('.t-cols').classList.add('solo');
    wire(el, m); move(el, m);
    if (others) el.querySelector('.t-list').innerHTML = `<p class="t-none">${esc(T('Nothing else for you today.'))}</p>`;
  }

  function wire(el, m) {
    el.onclick = async e => {
      const b = e.target.closest('button'); if (!b || !el.contains(b)) return;
      if (b.classList.contains('t-jump')) { const f = el.querySelector('.t-finds'), h = f.querySelector('h2'); h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); f.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' }); }
      else if (b.dataset.start) { const x = m.next, w = x.job || C.startPm(x.pm.id); if (w) App.go('job', w.id); }
      else if (b.dataset.first) { const w = C.startPm(b.dataset.first); if (w) App.go('job', w.id); }
      else if (b.dataset.mine) {
        const on = b.dataset.mine === '1';
        if (on && !me()) { await App.who({ ask: true }); if (!me()) return; }
        S.setSettings({ todayMine: on }); App.refresh(); const c = document.querySelector(`.view-today .chip[data-mine="${on ? 1 : 0}"]`); if (c) c.focus({ preventScroll: true });
      } else if (b.dataset.find) {
        const w = C.jobFromFinding(b.dataset.find); if (!w) return; App.refresh();
        const t = UI.toast(T('Job {n} is on the list.', { n: w.no }) + ' ', 7000), a = document.createElement('a'); t.classList.add('t-toast'); a.href = App.link('job', w.id); a.textContent = T('Open'); a.onclick = () => t.remove(); t.append(a);
      }
    };
  }

  // The gauge moves from where it stood last time to where it is now; finishing the last thing gets a moment, once a day.
  function move(el, m) {
    const g = el.querySelector('.t-gauge'), n = +g.dataset.n, on = +g.dataset.on, was = shown && shown.site === m.site.id && shown.day === dayShown ? Math.min(on, Math.round(shown.f * n)) : 0; shown = { site: m.site.id, day: dayShown, f: n ? on / n : 0 };
    if (!calm() && on > was) g.querySelectorAll('.s.on').forEach((s, i) => { if (i >= was) { s.classList.add('light'); s.style.animationDelay = (180 + (i - was) * Math.min(90, 700 / (on - was))) + 'ms'; } });
    if (justClosed && !m.left && !m.downs.length && m.done) {
      const cheer = S.settings().cheer || {}; justClosed = false;
      if (cheer[m.site.id] !== dayShown) { S.setSettings({ cheer: { [m.site.id]: dayShown } }); el.querySelector('.t-hero').classList.add('won'); if (!calm()) g.insertAdjacentHTML('beforeend', `<div class="t-sparks" aria-hidden="true">${[...Array(26)].map((_, i) => `<i style="--a:${(i * 137) % 360}deg;--d:${70 + (i * 53) % 80}px;--w:${(i % 7) * 40}ms"></i>`).join('')}</div>`); }
    } else if (m.left) justClosed = false;
  }
  window.addEventListener('ace:closed', () => { justClosed = true; if (isToday() && !UI.isOpen()) App.refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && isToday() && dayShown && dayShown !== C.today()) App.refresh(); });   // phone woke up on a new day

  App.view('today', { tab: 'today', title: 'Today', wide: true, render });

  App.css('today', `
.view-today .t-hero { padding: 18px 18px 20px; background: radial-gradient(120% 70% at 12% -8%, #5a5252 0, transparent 60%), linear-gradient(165deg, var(--steel-2), var(--steel) 55%, #161313); box-shadow: 0 14px 34px -14px rgba(0,0,0,.55); }
.view-today .t-top { display: flex; align-items: center; gap: 12px; }
.view-today .t-top h1 { margin: 0 0 6px; font-size: 1.75rem; font-weight: 800; letter-spacing: -.03em; line-height: 1.08; overflow-wrap: anywhere; } .view-today h1:focus { outline: none; }
.view-today .t-top p { margin: 0; } .view-today .t-date { font-weight: 700; } .view-today .t-plant { color: var(--steel-muted); overflow-wrap: anywhere; line-height: 1.3; }
.view-today .t-top .t-say { margin-top: 8px; font-weight: 800; font-size: 1.05rem; }
.view-today .t-gauge { position: relative; flex: none; width: 146px; height: 146px; filter: drop-shadow(0 8px 12px rgba(0,0,0,.45)); }
.view-today .t-gauge > svg { display: block; width: 100%; height: 100%; }
.view-today .segs path { fill: none; stroke: #4c4545; stroke-width: 9; } .view-today .segs .on { stroke: #fff; } .view-today .clear .segs .on { stroke: var(--lv2); }
.view-today .segs .light { animation: tLight .38s both; } @keyframes tLight { from { stroke: #4c4545; stroke-width: 9; } 55% { stroke-width: 14; } }
.view-today .t-num { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.view-today .t-num b { font-size: 3.1rem; font-weight: 800; line-height: .95; letter-spacing: -.05em; font-variant-numeric: tabular-nums; } .view-today .t-num small { max-width: 88px; color: #fff; font-weight: 700; font-size: .85rem; line-height: 1.15; margin-top: 2px; }
.view-today .t-tick { width: 58px; height: 58px; stroke-width: 3; color: var(--lv2); }
.view-today .t-gauge.stop .segs path { stroke: var(--ace-red); }
.view-today .t-down { display: flex; align-items: center; gap: 12px; min-height: 52px; margin: 14px 0 0; padding: 8px 12px 8px 14px; border-radius: 14px; background: var(--ace-red); color: #fff; font-weight: 800; line-height: 1.25; text-decoration: none; overflow-wrap: anywhere; } .view-today .t-down + .t-down { margin-top: 8px; } .view-today .t-down i { flex: none; width: 12px; height: 12px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 4px rgba(255,255,255,.28); } .view-today .t-down .chev { color: #fff; }
.view-today .todo.down { opacity: 1; } .view-today .t-half { background: color-mix(in srgb, var(--ok) 14%, var(--surface)); border-color: var(--ok); color: var(--ink); } .view-today .t-keep { flex-direction: column; gap: 0; } .view-today .t-keep small { font-weight: 700; }
.view-today .t-week { display: block; margin: 16px -6px 0; padding: 6px; border-radius: 14px; color: #fff; text-decoration: none; }
.view-today .t-weekhead { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 8px; font-size: .95rem; } .view-today .t-weekhead span { color: var(--steel-muted); font-weight: 600; }
.view-today .t-week ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(7, 1fr); }
.view-today .t-week li { display: grid; justify-items: center; gap: 4px; font-size: .85rem; font-weight: 700; color: var(--steel-muted); }
.view-today .t-week i { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; font-style: normal; font-weight: 800; font-size: .95rem; font-variant-numeric: tabular-nums; }
.view-today .t-week .past i { background: #fff; color: var(--steel); } .view-today .t-week .ahead i { box-shadow: inset 0 0 0 2px #6d6565; color: #fff; }
.view-today .t-week .now { color: #fff; } .view-today .t-week .now i { color: #fff; background: radial-gradient(circle, #1b1818 0 12px, transparent 12.5px), conic-gradient(#fff var(--p), #6d6565 0); }
.view-today .t-week .none:not(.now) i { background: radial-gradient(circle, #6d6565 0 3.5px, transparent 4px); box-shadow: none; }
.view-today .t-next { position: relative; margin: 16px -18px -20px; padding: 16px 18px 18px; background: radial-gradient(90% 90% at 78% 30%, rgba(255,255,255,.17), transparent 70%), linear-gradient(180deg, #373131, #262121); box-shadow: inset 0 1px 0 rgba(255,255,255,.13); }
.view-today .t-lead { display: flex; align-items: center; gap: 10px; } .view-today .t-lead h2 { margin: 0; font-size: 1.05rem; } .view-today .t-lead .tag { background: rgba(255,255,255,.12); border-color: transparent; color: #fff; max-width: 70%; }
.view-today .t-lead .tag-down { background: var(--ace-red); } .view-today .t-lead .tag-late { background: var(--lv4); }
.view-today .t-job { display: flex; align-items: center; gap: 8px; min-height: 124px; color: #fff; text-decoration: none; }
.view-today .t-words { flex: 1; min-width: 0; } .view-today .t-words b { display: block; font-size: 1.5rem; font-weight: 800; line-height: 1.12; letter-spacing: -.02em; overflow-wrap: anywhere; } .view-today .t-words > span { display: block; margin-top: 6px; color: var(--steel-ink); font-weight: 600; line-height: 1.3; }
.view-today .t-words { position: relative; z-index: 1; }
.view-today .t-art { flex: none; width: 56%; max-width: 230px; margin: -22px -26px 0 -10px; } .view-today .t-art svg { display: block; width: 100%; height: auto; max-height: 190px; }
.view-today .noart .t-job { min-height: 84px; }
.view-today .t-facts { list-style: none; display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 0 0 14px; padding: 0; font-weight: 700; font-size: .95rem; } .view-today .t-facts li { display: inline-flex; align-items: center; gap: 6px; } .view-today .t-facts .ic { width: 20px; height: 20px; }
.view-today .t-next .big { font-size: 1.3rem; box-shadow: inset 0 1px 0 rgba(255,255,255,.28), 0 8px 18px -6px rgba(0,0,0,.6); }
.view-today .t-jump { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; margin-top: 14px; padding: 0 14px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); box-shadow: var(--shadow); color: var(--ink); font: 700 1rem var(--font); text-align: left; cursor: pointer; } .view-today .t-jump .chev { transform: rotate(90deg); } .view-today .t-finds { scroll-margin-top: calc(var(--header-h) + 8px); }
.view-today .t-bar { display: flex; align-items: center; gap: 10px; margin: 22px 2px 0; } .view-today .t-bar h2 { flex: 1; margin: 0; font-size: 1.4rem; font-weight: 800; letter-spacing: -.02em; }
.view-today .t-who { flex-wrap: nowrap; gap: 0; padding: 0; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--control-line); background: var(--surface); } .view-today .t-who .chip { border-color: transparent; background: none; padding: 0 16px; } .view-today .t-who .chip[aria-pressed="true"] { background: var(--ink); color: var(--surface); }
.view-today .t-group .sec { margin-top: 16px; } .view-today .t-group .sec h2, .view-today .t-side .sec h2 { font-size: 1.05rem; flex: none; } .view-today .t-group .sec small, .view-today .t-coming summary small, .view-today .t-finds .sec small { min-width: 26px; padding: 2px 8px; border-radius: 999px; background: var(--surface); box-shadow: inset 0 0 0 1px var(--line-2); color: var(--ink-2); font-weight: 800; text-align: center; }
.view-today .t-others { margin-top: 12px; } .view-today .t-none { margin: 16px 2px 0; color: var(--ink-2); }
.view-today .t-clear { text-align: center; padding: 10px 4px 6px; } .view-today .t-clearart svg { display: block; width: min(260px, 78%); height: auto; margin: 0 auto 6px; } .view-today .t-clear h2 { font-size: 1.6rem; font-weight: 800; letter-spacing: -.02em; margin: 6px 0; } .view-today .t-clear p { color: var(--ink-2); max-width: 34ch; margin: 0 auto 16px; } .view-today .t-clear ul { text-align: left; }
.view-today .t-up { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 10px 14px; color: inherit; text-decoration: none; } .view-today .t-up .grow b { display: block; line-height: 1.25; overflow-wrap: anywhere; } .view-today .t-up .grow span { color: var(--muted); font-size: .9rem; }
.view-today .t-day { flex: none; width: 82px; } .view-today .t-day b { display: block; line-height: 1.2; } .view-today .t-day span { color: var(--muted); font-size: .9rem; }
.view-today .t-clear .t-up, .view-today .t-coming, .view-today .t-finds > ul { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); }
.view-today .t-finds > ul, .view-today .t-coming ul { list-style: none; margin: 0; padding: 0; } .view-today .t-finds li + li, .view-today .t-coming li { border-top: 1px solid var(--line); } .view-today .t-finds > .btn { margin-top: 10px; }
.view-today .t-finds li { padding: 12px 14px 14px; } .view-today .t-find { display: flex; gap: 12px; color: inherit; text-decoration: none; } .view-today .t-find b { display: block; line-height: 1.25; font-size: 1.05rem; overflow-wrap: anywhere; } .view-today .t-text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin-top: 2px; line-height: 1.35; color: var(--ink-2); } .view-today .t-from { display: block; margin-top: 3px; color: var(--muted); font-size: .88rem; }
.view-today .t-findact { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; padding-left: 64px; } .view-today .t-findact .btn { padding: 0 14px; } .view-today .t-findact .ic { width: 18px; height: 18px; }
.view-today .t-coming { margin-top: 22px; overflow: hidden; } .view-today .t-coming summary { display: flex; align-items: center; gap: 10px; min-height: 60px; padding: 0 14px; cursor: pointer; list-style: none; } .view-today .t-coming summary::-webkit-details-marker { display: none; } .view-today .t-coming h2 { margin: 0; font-size: 1.05rem; } .view-today .t-coming summary .chev { margin-left: auto; transform: rotate(90deg); transition: transform .18s; } .view-today .t-coming[open] summary .chev { transform: rotate(-90deg); }
.view-today .t-quiet { margin-top: 14px; border-radius: 18px; } .view-today .t-quiet .item { font-weight: 600; }
.t-toast.ace-toast { pointer-events: auto; padding: 4px 6px 4px 18px; display: flex; align-items: center; gap: 6px; } .t-toast a { display: inline-flex; align-items: center; min-height: 48px; padding: 0 14px; color: inherit; font-weight: 800; }
.view-today .t-sparks { position: absolute; left: 50%; top: 50%; } .view-today .t-sparks i { position: absolute; width: 18px; height: 3px; border-radius: 2px; background: linear-gradient(90deg, transparent, var(--lv3) 40%, #fff); opacity: 0; transform-origin: 0 50%; animation: tSpark 1.1s cubic-bezier(.1,.7,.3,1) var(--w) both; }
@keyframes tSpark { 0% { opacity: 0; transform: rotate(var(--a)) translateX(58px) scaleX(.4); } 12%, 60% { opacity: 1; } 100% { opacity: 0; transform: rotate(var(--a)) translateX(calc(58px + var(--d))) scaleX(1.5); } }
.view-today .won .t-tick { animation: tClunk .5s cubic-bezier(.2,1.5,.4,1) both; } @keyframes tClunk { from { transform: scale(2.2); opacity: 0; } 55% { transform: scale(.9); opacity: 1; } }
.view-today .t-welcome { padding: 0; margin-bottom: 0; background: radial-gradient(110% 60% at 20% 0, #5a5252, transparent 65%), linear-gradient(170deg, var(--steel-2), var(--steel) 60%); } .view-today .t-scene { position: relative; min-height: 190px; -webkit-mask-image: linear-gradient(transparent, #000 22%, #000 86%, transparent); mask-image: linear-gradient(transparent, #000 22%, #000 86%, transparent); } .view-today .t-scene svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; } .view-today .t-pitch { padding: 18px 20px 12px; }
.view-today .t-pitch h1 { font-size: 2.2rem; font-weight: 800; line-height: 1.05; letter-spacing: -.035em; margin: 0 0 10px; } .view-today .t-pitch p { font-size: 1.1rem; margin-bottom: 18px; color: #fff; } .view-today .t-pitch .btn + .btn { margin-top: 10px; } .view-today .t-link { display: flex; align-items: center; justify-content: center; min-height: 52px; margin-top: 4px; color: #fff; font-weight: 700; }
@media (max-width: 360px) { .view-today .t-gauge { width: 122px; height: 122px; } .view-today .t-num b { font-size: 2.5rem; } .view-today .t-num small { font-size: .78rem; } .view-today .t-top h1 { font-size: 1.5rem; } }
/* a small phone with large text: 320 px at 24 px letters is about 13em */
@media (max-width: 17em) { .view-today .t-bar, .view-today .t-findact { flex-wrap: wrap; } .view-today .t-findact { padding-left: 0; } .view-today .t-bar h2 { flex: 1 0 auto; } .view-today .t-coming summary { flex-wrap: wrap; } .view-today .t-group .sec h2, .view-today .t-side .sec h2 { flex: 0 1 auto; } .view-today .t-day { width: 25%; min-width: 4em; } }
@media (max-width: 899px) and (max-height: 640px) { .view-today .t-scene { min-height: 120px; } .view-today .t-pitch { padding-top: 6px; } .view-today .t-pitch h1 { font-size: 1.8rem; } .view-today .t-pitch p { font-size: 1rem; margin-bottom: 12px; } }
@media (max-width: 899px) { .view-today .t-hero, .view-today .t-welcome { margin: -16px -16px 0; border-radius: 0 0 26px 26px; } .view-today .t-welcome { display: flex; flex-direction: column; min-height: calc(100vh - var(--header-h) - var(--nav-h) - 28px); min-height: calc(100svh - var(--header-h) - var(--nav-h) - 28px); } .view-today .t-scene { flex: 1; } }
@media (min-width: 900px) {
  .view-today .t-cols { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(300px, 1fr); gap: 24px; align-items: start; } .view-today .t-cols.solo { grid-template-columns: minmax(0, 760px); justify-content: center; }
  .view-today .t-jump { display: none; }
  .view-today .t-hero { padding: 26px 28px 28px; margin: 0; border-radius: 26px; } .view-today .t-next { margin: 20px -28px -28px; padding: 22px 28px 26px; }
  .view-today .t-top h1 { font-size: 2.4rem; } .view-today .t-gauge { width: 176px; height: 176px; } .view-today .t-num b { font-size: 3.8rem; } .view-today .t-num small { font-size: .95rem; max-width: 110px; } .view-today .t-words b { font-size: 1.9rem; }
  .view-today .t-art { width: 58%; max-width: 380px; margin: -44px -20px 0 -10px; } .view-today .t-art svg { max-height: none; }
  .view-today .t-side > :first-child, .view-today .t-side > :first-child .sec { margin-top: 0; }
  .view-today .t-week i { width: 40px; height: 40px; } .view-today .t-week .now i { background: radial-gradient(circle, #1b1818 0 15px, transparent 15.5px), conic-gradient(#fff var(--p), #6d6565 0); }
  .view-today .t-week:hover, .view-today .t-up:hover, .view-today .t-quiet .item:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
  .view-today .t-scene { margin-right: -60px; -webkit-mask-image: linear-gradient(90deg, #000 68%, transparent); mask-image: linear-gradient(90deg, #000 68%, transparent); }
  .view-today .t-pitch { position: relative; }
  .view-today .t-welcome { display: grid; grid-template-columns: 1.25fr 1fr; min-height: min(640px, calc(100vh - var(--header-h) - 40px)); } .view-today .t-pitch { align-self: center; padding: 32px 40px 24px 28px; } .view-today .t-pitch h1 { font-size: 2.8rem; }
}`);
})();
