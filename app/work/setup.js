/* Set up a plant in about two minutes: name it, tap in the machines, drop them in areas, pick the critical ones, get a PM plan.
 * Screens: #setup (picks up where you left off) #setup-name #setup-machines #setup-areas #setup-critical #setup-plan #setup-done #setup-import
 * Nothing touches the machine list until the last step. The unfinished plan is kept on the site as setupDraft, so a reload loses nothing.
 * Afterwards the site has: crew { people, hours } (hours each, a week), crewHours (people times hours, the one number every screen reads),
 * setup { t, machines:[id], pms:[id], resumed:[id] } (what the last run made) and setupNext 'YYYY-MM-DD' when some machines still wait for checks.
 *   AceSetup.types() -> [{key,name,group}]   AceSetup.cover([machineId]) opens setup for machines that exist but have no PMs
 *   AceSetup.schedule(list, { site }) -> puts a start date on each { every, minutes, area, crit } so the weeks come out even, counting the PMs
 *     the site already runs. One that has a start keeps it.
 *   AceSetup.waiting(siteId) -> { n, machines, next:[the ten to do next], when }   #setup-more plans those ten
 *   AceSetup.progress(siteId) -> { n, name, text } for a setup someone left half done, else null (#setup picks it up)
 * A check from a spreadsheet on a machine that waits is saved as a paused PM with wait:true; planning that machine turns it on. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, App = window.App, { T } = App, esc = S.esc;
  const STEPS = ['name', 'machines', 'areas', 'critical', 'plan'], MAX_CRIT = 10, MAX_OF_ONE = 99, FIRST = 10, BIG = 40;
  const DAY1 = { n: 1, unit: 'day' };
  const FALLBACK = [['comp', 'Air compressor', 'Air and cooling'], ['frame_pump', 'Pump', 'Pumps'], ['motor', 'Electric motor', 'Motors and drives'], ['belt_fan', 'Belt-driven fan', 'Fans'], ['gear', 'Gearbox drive', 'Motors and drives'], ['cc_pump', 'Close-coupled pump', 'Pumps'], ['vert_pump', 'Vertical pump', 'Pumps'], ['dd_fan', 'Direct-drive fan', 'Fans']].map(([key, name, group]) => ({ key, name, group }));
  const types = () => (window.AceTypes && Array.isArray(window.AceTypes.list) && window.AceTypes.list.length ? window.AceTypes.list : FALLBACK);
  const typeName = k => { const t = types().find(x => x.key === k); return T(t ? t.name : 'Machine'); };
  const art = (type, size) => { try { return (window.AceArt && window.AceArt.thumb(type, { size })) || ''; } catch (e) { return ''; } };
  const n1 = (n, one, many, v) => T(n === 1 ? one : many, Object.assign({ n: n.toLocaleString(window.AceLocale()) }, v));
  // What people call one: "Pump 3", not "Frame-mounted pump 3".
  const SHORT = { cc_pump: 'Pump', frame_pump: 'Pump', vert_pump: 'Vertical pump', dd_fan: 'Fan', belt_fan: 'Fan', gear: 'Gearbox', vfd: 'Drive', panel: 'Electrical panel', gen: 'Generator', boiler: 'Boiler', hvac: 'Air handler', hoist: 'Hoist', lift: 'Lift truck', nh3: 'Ammonia compressor', dock: 'Dock door', tank: 'Tank', valve: 'Valve', other: 'Machine' };
  const shortName = k => (SHORT[k] ? T(SHORT[k]) : typeName(k));
  const wide = () => !!(window.matchMedia && window.matchMedia('(min-width: 900px)').matches);
  const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const buzz = () => { try { if (navigator.vibrate && !reduced()) navigator.vibrate(10); } catch (e) {} };

  const HRS = [.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20];
  // Early setups saved one person's hours as the whole crew's. Put that right once.
  try { let fixed = 0; S.sites().forEach(s => { const c = s.crew; if (c && !c.total && c.people > 0 && c.hours > 0) { c.total = c.people * c.hours; if (!s.crewHours || s.crewHours === c.hours) s.crewHours = c.total; fixed++; } }); if (fixed) S.save(); } catch (e) { console.error(e); }

  // ---------- the draft ----------
  let d = null, dSite = null, timer = null;
  const fresh = site => ({ v: 1, step: 'name', mode: site.demo ? 'new' : 'add', name: site.demo ? '' : site.name || '', who: '', items: [], areas: [], plan: '', people: 2, hours: 2 });
  function draft() {
    const site = S.currentSite(); if (d && dSite === site.id) return d; flush(); dSite = site.id;
    const o = site.setupDraft; d = o && o.v === 1 && Array.isArray(o.items) ? Object.assign(fresh(site), JSON.parse(JSON.stringify(o))) : fresh(site);
    if (!o && !site.demo && (site.crew || site.crewHours)) { const all = Number(site.crewHours) || 0; d.people = (site.crew && site.crew.people) || 2; d.hours = all ? HRS.reduce((a, h) => (Math.abs(h - all / d.people) < Math.abs(a - all / d.people) ? h : a)) : site.crew.hours || 2; }
    d.items = d.items.filter(x => x && x.type && (!x.mid || S.machine(x.mid))); return d;
  }
  const keep = () => { clearTimeout(timer); timer = setTimeout(flush, 250); };
  function flush() { if (!timer) return; clearTimeout(timer); timer = null; if (d && S.site(dSite)) S.updateSite(dSite, { setupDraft: d }); }
  window.addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  const old = () => (draft().mode === 'new' ? [] : S.currentSite().machines);
  const waits = p => !!(p.wait && p.paused);
  const bare = () => { const has = new Set((S.currentSite().pms || []).filter(p => !waits(p)).map(p => p.machineId)), inn = new Set(d.items.map(x => x.mid)); return old().filter(m => !has.has(m.id) && !inn.has(m.id)); };
  // Names: "Air compressor 1", "Air compressor 2", carrying on from what the plant already has.
  function names() {
    const used = new Set(old().map(m => m.name.toLowerCase())), next = {}; d.items.forEach(x => { if (x.name) used.add(x.name.toLowerCase()); });
    const out = new Map(); d.items.forEach(x => { if (x.name) return out.set(x.k, x.name); const b = shortName(x.type); let n = next[b] || 1; while (used.has((b + ' ' + n).toLowerCase())) n++; next[b] = n + 1; out.set(x.k, b + ' ' + n); }); return out;
  }

  // ---------- the PM plan ----------
  const cache = {}; const ready = () => !!(window.AceTemplates && window.AceTemplates.starter);
  function starter(type, level) { const k = type + '|' + level; if (cache[k]) return cache[k]; let l = []; try { l = window.AceTemplates.starter(type, level) || []; } catch (e) { console.error(e); } return (cache[k] = l); }
  const wd = c => !!(c.weekdays && c.every && c.every.unit === 'day'), rate = x => x.minutes * (x.wd ? 5 : 7) / C.everyDays(x.every), minutesOf = list => list.reduce((a, x) => a + rate(x), 0);
  const DAILY = t => !!(window.AceImport && window.AceImport.DAILY.test(t.id));   // the look before use on hoists and lift trucks: a switch of its own
  const baseLoad = () => (d && d.mode === 'new' ? 0 : C.load(S.currentSite().id));
  /* The checks one machine gets: [{ unit, c (what AceImport.makePm needs) or resume (a waiting PM to turn on), every, minutes, area, crit, start }].
   * What its spreadsheet row asked for always comes along. A row that only says how often gets our check for
   * that kind of machine on its timing. The rest of our checks stay on, unless the list already names three or more tasks for that machine. */
  function checksFor(x, level) {
    const I = window.AceImport, own = x.mid ? C.pmsFor(x.mid).filter(waits) : I ? I.checksOf(x) : [], unit = { unit: x, area: x.area || '', crit: !!x.crit }, out = own.map(c => Object.assign(x.mid ? { resume: c.id } : { c }, unit, { every: c.every, wd: wd(c), minutes: Number(c.minutes) || 10, start: !x.mid && !c.late && c.next ? c.next : '' }));
    if (!level || own.filter(c => c.named).length >= 3) return out;
    const has = new Set((x.mid ? C.pmsFor(x.mid) : own).map(c => c.tpl).filter(Boolean));
    starter(x.type, level).forEach(t => { if (has.has(t.id) || (d.daily === false && DAILY(t))) return; const c = I.fromTpl(t, x); out.push(Object.assign({ c, every: c.every, wd: wd(c), minutes: Number(c.minutes) || 10, start: '' }, unit)); });
    return out;
  }
  const WEIGHT = { boiler: 60, nh3: 58, comp: 55, chiller: 50, panel: 45, gen: 42, tower: 38, frame_pump: 36, vfd: 35, cc_pump: 34, vert_pump: 34, belt_fan: 28, conveyor: 28, gear: 26, dd_fan: 24, hoist: 22, hvac: 20, dust: 20 };
  const byNeed = l => l.map((x, i) => [x, (x.crit === true || x.crit === 'A' ? 1000 : x.critWas === 'A' ? 500 : x.critWas === 'B' || x.crit === 'B' ? 120 : 0) + (WEIGHT[x.type] || 10), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(x => x[0]);
  /* What each plan gives -> { list, wait:[items that get nothing yet] }. light: everything on the critical ones, the quick looks on the rest.
   * full: everything. first: the ten that matter most, only as much as the crew's hours hold; the rest wait their turn. */
  function planned(plan) {
    if (!ready()) { const list = []; d.items.forEach(x => list.push(...checksFor(x, null))); return { list, wait: [] }; }
    if (plan !== 'first') { const list = []; d.items.forEach(x => list.push(...checksFor(x, plan === 'full' || x.crit ? 'standard' : 'light'))); return { list, wait: [] }; }
    const cap = Math.max(0, d.people * d.hours * 60 - baseLoad()), got = new Map(); let used = 0;
    byNeed(d.items).slice(0, FIRST).forEach(x => { const l = checksFor(x, 'light'), m = minutesOf(l); if (l.length && (used + m <= cap || !got.size)) { got.set(x, l); used += m; } });
    [...got.keys()].forEach(x => { const l = checksFor(x, 'standard'), m = minutesOf(l) - minutesOf(got.get(x)); if (used + m <= cap) { got.set(x, l); used += m; } });
    return { list: [].concat(...got.values()), wait: d.items.filter(x => !got.has(x)) };
  }
  const hoursText = m => { if (m < 1) return T('under a minute a week'); if (m < 55) return T('about {n} minutes a week', { n: m < 5 ? Math.ceil(m) : Math.round(m / 5) * 5 }); const h = m / 60, n = h >= 10 ? Math.round(h) : Math.round(h * 2) / 2; return n === 1 ? T('about 1 hour a week') : T('about {n} hours a week', { n }); };
  // What is on already: the running PMs of a site, as { every, minutes, start }.
  const running = site => (site ? site.pms || [] : []).filter(p => !p.paused && C.isYmd(p.next)).map(p => ({ every: p.every, wd: wd(p), minutes: Number(p.minutes) || 10, start: p.next < C.today() ? C.today() : p.next }));
  /* Start dates. A year is laid out as weeks, first with the PMs the plant already runs. Each new check then takes the work day, inside a
   * window that suits how often it comes, whose weeks are lightest over the whole year, all its repeats counted. Often-done and long ones pick first, and
   * the slower ones pick again at the end, so the weeks come out even. Yearly work starts after the first quarter; week one counts a little
   * extra so it stays easy; a day with another stop in the same area is a little cheaper, so people walk less. */
  function schedule(list, o) {
    const H = 364, t0 = C.today(), W = new Float64Array(H / 7), D = new Float64Array(H + 1), area = Array.from({ length: H + 1 }, () => new Set()), date = [], work = [];
    for (let i = 0, s = t0; i <= H; i++, s = C.addEvery(s, DAY1)) { date.push(s); work.push(i > 0 && C.toDate(s).getDay() % 6 !== 0 && !/-(12-25|01-01|07-04)$/.test(s)); }
    const wk = i => Math.max(0, Math.min(W.length - 1, Math.floor((i - 1) / 7))), rest = date.map(x => C.toDate(x).getDay() % 6 === 0), each = (s, a, f) => { for (let k = 0, i = s; i <= H; i = s + Math.round(++k * a.step)) if (!a.wd || !rest[i]) f(i); };
    const put = (x, s, sign) => { each(s, x, i => { W[wk(i)] += sign * x.m; D[i] += sign * x.m; }); if (sign > 0) area[s].add(x.area); };
    running(o && 'site' in o ? o.site : null).forEach(p => put({ m: p.minutes, step: C.everyDays(p.every), wd: p.wd, area: '' }, Math.min(H, Math.max(0, C.diffDays(p.start, t0))), 1));
    const all = list.map((x, i) => ({ x, i, m: Number(x.minutes) || 10, step: C.everyDays(x.every), wd: x.wd, area: x.area || '', crit: !!x.crit })), todo = all.filter(a => { if (!C.isYmd(a.x.start) || a.x.start <= t0) return true; const s = C.diffDays(a.x.start, t0); if (s <= H) put(a, s, 1); return false; });
    const win = a => (a.step < 5 ? [1, 5] : a.step < 10 ? [1, 14] : a.step < 25 ? [1, 21] : a.step < 45 ? [1, 31] : a.step < 130 ? [5, Math.min(91, Math.round(a.step))] : a.step < 300 ? [19, 182] : [85, a.crit ? 200 : 330]);
    const pick = a => { const [lo, hi] = win(a); let best = lo, score = Infinity;
      for (let s = lo; s <= hi; s++) { if (!work[s]) continue; let c = 0, n = 0; each(s, a, i => { const w = wk(i); c += (2 * W[w] + a.m) * (w ? 1 : 1.2) + .5 * D[i]; n++; }); c = c / n + (s < 8 ? Math.max(0, W[0] + a.m - .55 * Math.max(W[1], 20)) : 0) + s * (a.crit ? .3 : .06) - (a.area && area[s].has(a.area) ? 5 : 0); if (c < score - .001) { score = c; best = s; } if (a.step < 5) break; }
      return best; };
    const lane = a => (a.step < 10 ? 0 : a.step < 45 ? 1 : a.step < 130 ? 2 : 3); todo.sort((a, b) => lane(a) - lane(b) || b.m - a.m || b.crit - a.crit || a.i - b.i);
    todo.forEach(a => { a.s = pick(a); put(a, a.s, 1); });
    for (let k = 0; k < (todo.length > 3000 ? 1 : 3); k++) todo.forEach(a => { if (a.step < 5) return; put(a, a.s, -1); a.s = pick(a); put(a, a.s, 1); });
    todo.forEach(a => { a.x.start = date[a.s]; }); return list;
  }
  // Minutes in each of the next n weeks, by the real calendar.
  function firstWeeks(list, n) { const w = Array(n).fill(0), t = C.today(); list.forEach(x => { let s = x.start, g = 0; while (s && g++ < 7 * n + 9) { const k = C.diffDays(s, t), i = Math.max(0, Math.floor((k - 1) / 7)); if (i >= n) break; if (!x.wd || C.toDate(s).getDay() % 6) w[i] += x.minutes; s = C.addEvery(s, x.every); } }); return w; }
  const soon = () => C.addEvery(C.today(), { n: 4, unit: 'week' }), dayText = s => C.toDate(s).toLocaleDateString(window.AceLocale(), { month: 'long', day: 'numeric' });

  // ---------- the plant drawing: a building cut open, one room per area ----------
  const OUT = /yard|outside|outdoor|patio|exterior|afuera|parking|dock|lift station|cooling tower/i, ROOF = /\broof|techo|azotea/i;
  function plant(o) {   // o: { units, name, lit, pick (selected area), rooms (names to show even when empty), fresh:Set of keys that just landed, tap }
    const units = o.units, many = units.length > 48, by = new Map(); (o.rooms || []).forEach(a => by.set(a, [])); units.forEach(u => { const a = u.area || ''; if (!by.has(a)) by.set(a, []); by.get(a).push(u); });
    let all = [...by.entries()].filter(([a, l]) => (l.length || (o.rooms || []).includes(a)) && (!o.focus || a === o.pick)), one = all.length <= 1, n = units.length;
    const cap = o.focus ? 99 : o.big ? (wide() ? 10 : 6) : 12;   // a plant with thirty areas still fits on one picture
    if (all.length > cap) { const s = all.slice().sort((a, b) => b[1].length - a[1].length), keepers = new Set(s.slice(0, cap - 1)); if (o.pick) { const pk = all.find(x => x[0] === o.pick); if (pk) keepers.add(pk); } const left = all.filter(x => !keepers.has(x)); all = all.filter(x => keepers.has(x)); all.push([T('{n} more areas', { n: left.length }), left.reduce((a, x) => a.concat(x[1]), []), true]); }
    const w = wide(), biggest = Math.max(1, ...all.map(x => x[1].length));   // drawings shrink as the plant fills, so the picture keeps its height
    const size = o.big ? (w ? (n <= 14 || many ? 74 : n <= 28 ? 58 : 44) : many ? 46 : n <= 5 ? 62 : n <= 15 ? 42 : n <= 28 ? 34 : 28) : one ? (w ? (n <= 12 ? 74 : n <= 30 ? 54 : 40) : Math.max(27, Math.min(56, Math.floor(318 / Math.ceil(n / 2) - 5)))) : w ? (n <= 24 ? 54 : 40) : o.focus ? Math.max(30, Math.min(54, Math.floor(318 / Math.ceil(biggest / 2) - 5))) : 30;
    let idx = 0;
    const stand = l => { if (many) { const t = new Map(); l.forEach(u => t.set(u.type, (t.get(u.type) || 0) + 1)); return [...t.entries()].slice(0, 8).map(([k, c]) => `<span class="su-m su-many" style="--i:${idx++};--s:${size}px">${art(k, size)}${c > 1 ? `<em>${c}</em>` : ''}</span>`).join(''); }
      return l.map(u => `<span class="su-m${o.fresh && o.fresh.has(u.k) ? ' in' : ''}${u.crit && o.crit ? ' crit' : ''}" style="--i:${idx++};--s:${size}px">${art(u.type, size)}</span>`).join(''); };
    const room = ([a, l, more], i) => { const tag = o.tap && a && !more ? 'button' : 'div', cls = 'su-room' + (OUT.test(a) ? ' yard' : '') + (o.pick === a && a ? ' on' : '') + (l.length ? '' : ' empty');
      return `<${tag} class="${cls}" ${tag === 'button' ? `type="button" data-room="${esc(a)}" aria-pressed="${o.pick === a}" aria-label="${esc(a + ', ' + n1(l.length, '1 machine', '{n} machines'))}"` : ''} style="--n:${Math.max(1, Math.min(l.length, 7))};--w:${Math.max(1, Math.min(many ? new Set(l.map(u => u.type)).size : l.length, 6)) * (size + 5) + 14}px;--r:${i}">${a ? `<span class="su-door">${esc(a)}</span>` : ''}<span class="su-row">${stand(l)}</span></${tag}>`; };
    const roof = all.filter(([a]) => ROOF.test(a)), inside = all.filter(([a]) => !ROOF.test(a)).sort((a, b) => (!!a[2] - !!b[2]) || (OUT.test(a[0]) - OUT.test(b[0])) || (!a[0]) - (!b[0]));
    return `<div class="su-plant${o.lit ? ' lit' : ''}${o.big ? ' big' : ''}${o.dark ? ' dark' : ''}" ${o.tap ? '' : `role="img" aria-label="${esc(T('Your plant: {n}', { n: n1(n, '1 machine', '{n} machines') }))}"`}>
      <div class="su-top"><svg class="su-saw" viewBox="0 0 150 40" aria-hidden="true"><g class="su-puff"><circle cx="126" cy="8" r="4"/><circle cx="131" cy="2" r="5"/><circle cx="124" cy="-5" r="6"/></g><path class="su-wall" d="M0 40V20L26 6v14L52 6v14L78 6v34zM118 40V14h14v26z"/><path class="su-glass" d="M4 35V23l19-10v10L4 33zM30 35V23l19-10v10L30 33zM56 35V23l19-10v10L56 33z"/><path class="su-band" d="M118 18h14v4h-14z"/></svg>
        ${roof.map(r => room(r, 0).replace('su-room', 'su-room roof')).join('')}</div>
      <div class="su-front"><b class="su-sign">${esc(o.name || T('Your plant'))}</b></div>
      <div class="su-in">${inside.length ? inside.map(room).join('') : `<div class="su-room empty" style="--n:1;--w:100%"><span class="su-row"></span></div>`}</div><div class="su-ground"></div></div>`;
  }

  App.css('setup', `
    @media (max-width: 899px) { body.su-on .ace-nav { display: none; } body.su-on.ace-app { padding-bottom: 0; } body.su-on.ace-app .ace-main { padding-bottom: 0; } .view-setup .su-next { padding-bottom: calc(12px + env(safe-area-inset-bottom)); } }
    .view-setup h1 { font-size: 1.75rem; font-weight: 800; letter-spacing: -.025em; margin: 0 0 4px; } .view-setup h1:focus { outline: none; } .su-lead { color: var(--ink-2); margin: 0 0 16px; }
    .su-bar { display: flex; align-items: center; gap: 12px; margin: -10px -6px 8px; } .su-bar .su-ib { min-width: 48px; min-height: 48px; display: grid; place-items: center; border: 0; background: none; color: var(--ink-2); font: 700 .95rem var(--font); cursor: pointer; text-decoration: none; padding: 0 6px; border-radius: 12px; }
    .su-prog { flex: 1; display: grid; grid-auto-flow: column; gap: 6px; } .su-prog i { height: 8px; border-radius: 4px; background: var(--line-2); overflow: hidden; } .su-prog i::after { content: ''; display: block; height: 100%; border-radius: 4px; background: var(--ink); transform: scaleX(0); transform-origin: left; } .su-prog i.done::after { transform: none; } .su-prog i.now::after { transform: none; animation: su-fill .35s ease-out; }
    @keyframes su-fill { from { transform: scaleX(0); } }

    .su-plant { position: relative; background: linear-gradient(180deg, #3b3535 0, var(--steel) 70%); border-radius: 20px; padding: 14px 14px 0; overflow: hidden; color: #fff; isolation: isolate; }
    .su-plant::before { content: ''; position: absolute; inset: 0; z-index: -1; background: radial-gradient(120% 90% at 0 0, rgba(255,255,255,.13), transparent 55%); }
    .su-top { display: flex; align-items: flex-end; justify-content: space-between; min-height: 34px; padding: 0 10px; } .su-saw { width: 128px; height: 34px; overflow: visible; flex: none; display: block; } .su-wall { fill: #575050; } .su-glass { fill: #2c2727; transition: fill .6s; } .su-band { fill: var(--ace-red); } .su-puff { opacity: 0; fill: #8b8383; }
    .su-front { position: relative; background: linear-gradient(180deg, #6a6262, #4b4545); border-radius: 5px 5px 0 0; box-shadow: inset 0 1px 0 rgba(255,255,255,.28); min-height: 32px; padding: 5px 12px; display: flex; align-items: center; justify-content: center; }
    .su-sign { font-weight: 800; letter-spacing: .06em; text-transform: uppercase; font-size: .82rem; line-height: 1.2; color: #fff; text-align: center; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; padding: 12px 26px; margin: -12px 0; }
    .su-in { display: flex; flex-wrap: wrap; gap: 5px; background: #5b5454; padding: 0 5px; }
    .su-room { position: relative; flex: var(--n) 1 var(--w); min-width: 90px; min-height: 74px; padding: 0 6px; margin: 0; border: 0; border-radius: 0; font: inherit; color: #fff; text-align: center; display: flex; flex-direction: column; justify-content: flex-end; background: linear-gradient(180deg, #1a1717, #272222 78%, #332d2d); border-bottom: 5px solid #7a7171; overflow: hidden; }
    .su-room::before { content: ''; position: absolute; inset: 0; background: radial-gradient(70% 105% at 50% -8%, rgba(255,216,150,.62), rgba(255,190,110,.17) 55%, transparent 78%); opacity: .16; transition: opacity .4s; pointer-events: none; }
    .su-room::after { content: ''; position: absolute; top: 0; left: 50%; width: 26px; height: 4px; margin-left: -13px; border-radius: 0 0 4px 4px; background: #6b6363; }
    button.su-room { cursor: pointer; -webkit-tap-highlight-color: transparent; } .su-room.on::before { opacity: 1; } .su-room.on::after, .lit .su-room::after { background: #ffe2ae; } .su-room.on { border-bottom-color: #ffe2ae; } .su-room:focus-visible { outline-offset: -4px; outline-color: #fff; }
    .su-room.yard { background: repeating-linear-gradient(90deg, transparent 0 15px, rgba(255,255,255,.13) 15px 17px) 0 100% / 100% 26px no-repeat, linear-gradient(rgba(255,255,255,.16), rgba(255,255,255,.16)) 0 calc(100% - 20px) / 100% 2px no-repeat, linear-gradient(180deg, #474146, #39343a); border-bottom-color: #66705f; } .su-room.yard::after, .su-room.yard::before { display: none; }
    .su-room.roof { flex: 0 1 auto; min-width: 72px; min-height: 48px; background: none; border: 0; } .su-room.roof::after, .su-room.roof::before { display: none; } .su-room.roof.on { box-shadow: inset 0 0 0 2px #ffe2ae; border-radius: 8px; }
    .su-door { position: relative; order: -1; margin: 9px auto auto; padding: 0 2px; font-size: .74rem; font-weight: 700; line-height: 1.2; color: #fff; max-width: 100%; overflow: hidden; text-overflow: ellipsis; display: block; } .roof .su-door { margin: 0 auto; } .roof .su-row { padding-top: 0; }
    .su-row { position: relative; display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-end; gap: 2px 5px; padding-top: 6px; }
    .su-m { position: relative; width: var(--s); height: var(--s); display: block; } .su-m svg { width: 100%; height: 100%; display: block; } .su-many { margin: 0 12px 0 2px; } .su-m em { position: absolute; right: -14px; top: -4px; min-width: 20px; padding: 1px 5px; border-radius: 9px; background: #fff; color: #17181A; font: 800 .7rem/1.4 var(--font); }
    .su-m.crit::after { content: ''; position: absolute; left: 14%; right: 14%; bottom: -3px; height: 3px; border-radius: 2px; background: #ffd48a; }
    .su-m.in { animation: su-land .42s cubic-bezier(.3,1.3,.5,1); } @keyframes su-land { 0% { transform: translateY(-46px); opacity: 0; } 55% { transform: translateY(2px) scale(1.05,.93); opacity: 1; } 100% { transform: none; } }
    .su-ground { height: 13px; margin: 0 -14px; background: repeating-linear-gradient(115deg, #4a4444 0 9px, #423c3c 9px 18px); }
    .lit .su-room::before { opacity: 1; } .lit .su-glass { fill: #ffdc9c; } .su-plant.big { padding: 16px 12px 0; border-radius: 24px; } .big .su-saw { width: 150px; height: 40px; } .big .su-front { min-height: 44px; } .big .su-sign { font-size: clamp(1.05rem, 5vw, 1.7rem); } .big .su-room { min-height: 88px; } .big .roof { min-height: 0; } @media (min-width: 900px) { .su-room { min-height: 104px; } .big .su-room { min-height: 150px; } .big .roof { min-height: 0; } .su-door { font-size: .82rem; } .big .su-door { font-size: .95rem; } }
    /* the lights come on: sign, then room by room, then the stack */
    .su-go .su-sign { animation: su-sign 1.1s linear both; } @keyframes su-sign { 0%, 12% { opacity: .15; text-shadow: none; } 14% { opacity: 1; } 20% { opacity: .25; } 34%, 100% { opacity: 1; text-shadow: 0 0 18px rgba(255,214,150,.75); } }
    .lit .su-sign { text-shadow: 0 0 18px rgba(255,214,150,.75); } .su-go .su-room::before { animation: su-on .5s calc(.65s + var(--r) * .16s) ease-out both; } @keyframes su-on { 0% { opacity: 0; } 30% { opacity: .9; } 45% { opacity: .3; } 100% { opacity: 1; } }
    .su-go .su-m { animation: su-wake .5s calc(.7s + var(--i) * .035s) ease-out both; } @keyframes su-wake { from { filter: brightness(.18); } 60% { filter: brightness(1.35); } to { filter: none; } }
    .su-go .su-glass { animation: su-glass 1s .5s both; } @keyframes su-glass { from { fill: #2c2727; } } .lit .su-puff { opacity: .55; } .su-go .su-puff { animation: su-puff 2.2s 1.5s ease-out both; } @keyframes su-puff { from { opacity: 0; transform: translateY(14px); } to { opacity: .55; transform: none; } }
    .su-up { animation: su-up .5s var(--d, 1.2s) ease-out both; } @keyframes su-up { from { opacity: 0; transform: translateY(12px); } }

    .su-stick { position: sticky; top: calc(var(--header-h) + env(safe-area-inset-top) + 6px); z-index: 15; margin: 0 -6px 14px; box-shadow: 0 10px 18px -12px rgba(0,0,0,.5); border-radius: 20px; }
    .su-form { display: grid; gap: 4px; margin-top: 18px; } .su-form input { min-height: 58px; font-size: 1.15rem; font-weight: 600; border-radius: 14px; } .su-form label { font-size: 1rem; }
    .su-seg { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 0 0 16px; } .su-seg button { min-height: 60px; border-radius: 14px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font: 700 1rem var(--font); padding: 6px 10px; cursor: pointer; } .su-seg [aria-pressed="true"] { background: var(--ink); color: var(--surface); border-color: var(--ink); }
    .su-sheet { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 68px; margin: 0 0 6px; padding: 10px 16px; border-radius: 16px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; } .su-sheet .ic { width: 28px; height: 28px; } .su-sheet b { display: block; } .su-sheet small { color: var(--muted); }
    .su-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; } .view-setup .sec { margin: 20px 2px 10px; }
    .su-tile { position: relative; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); overflow: hidden; display: flex; flex-direction: column; } .su-tile.has { box-shadow: 0 0 0 2px var(--ink); border-color: transparent; }
    .su-tap { border: 0; background: none; color: inherit; font: 700 .98rem/1.2 var(--font); padding: 10px 8px 2px; display: flex; flex-direction: column; align-items: center; gap: 4px; cursor: pointer; flex: 1; width: 100%; -webkit-tap-highlight-color: transparent; } .su-tap:active .su-pic { transform: scale(.93); } .su-pic { width: 76px; height: 76px; display: grid; place-items: center; transition: transform .12s; } .su-pic svg { width: 100%; height: 100%; } .su-tap span:last-child { min-height: 2.4em; display: grid; place-items: center; }
    .su-count { display: grid; grid-template-columns: 52px 1fr 52px; align-items: center; text-align: center; } .su-count button { min-height: 52px; border: 0; background: none; color: var(--ink); font: 700 1.6rem/1 var(--font); cursor: pointer; -webkit-tap-highlight-color: transparent; } .su-count button[disabled] { opacity: .25; } .su-count b { font-size: 1.35rem; font-weight: 800; font-variant-numeric: tabular-nums; } .su-count b.pop { animation: su-pop .22s ease-out; } @keyframes su-pop { 40% { transform: scale(1.4); } }
    .view-setup .su-next { display: flex; gap: 10px; margin: 0 -16px; padding: 26px 16px 12px; bottom: 0; background: linear-gradient(180deg, transparent, var(--bg) 24px); pointer-events: none; } .su-next > * { pointer-events: auto; } .su-next .big { flex: 1; } .su-next .su-skip { flex: 0 1 auto; }
    .view-setup .sticky-act.su-next, .view-setup .sticky-act.imp-act { position: sticky !important; width: auto; } .view-setup .su-next::before, .view-setup .imp-act::before { display: none; }   /* these bars have their own fade; one that lets go while typing moves away from the thumb */
    .su-chips { display: flex; gap: 8px; flex-wrap: wrap; } .su-chips .chip { display: inline-flex; align-items: center; gap: 6px; } .su-chips .ic { width: 18px; height: 18px; }
    .su-stacks { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 10px; align-items: start; } .su-stack { display: grid; grid-template-columns: 52px 1fr; align-items: center; gap: 8px; min-height: 68px; padding: 6px 8px; border-radius: 16px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font: 700 .93rem/1.2 var(--font); text-align: left; cursor: pointer; width: 100%; } .su-stack:active { transform: scale(.98); } .su-stack .su-pic { width: 52px; height: 52px; } .su-stack small { display: block; font-weight: 600; color: var(--muted); margin-top: 2px; } .su-cell { display: grid; } .su-all { min-height: 48px; border: 0; background: none; color: var(--accent-ink); font: 700 .92rem var(--font); cursor: pointer; }
    .su-pickm { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 10px; } .su-mc { position: relative; min-height: 124px; padding: 10px 6px 8px; border-radius: 18px; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); font: 700 .86rem/1.2 var(--font); cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 4px; overflow-wrap: anywhere; -webkit-tap-highlight-color: transparent; transition: transform .12s; } .su-mc:active { transform: scale(.96); } .su-mc .su-pic { width: 64px; height: 64px; } .su-mc small { font-weight: 600; color: var(--muted); }
    .su-mc[aria-pressed="true"] { background: linear-gradient(160deg, var(--steel-3), var(--steel)); border-color: var(--steel); color: #fff; } .su-mc[aria-pressed="true"] small { color: var(--steel-muted); } .su-mc i { position: absolute; top: 8px; right: 8px; width: 26px; height: 26px; border-radius: 50%; border: 2px solid var(--control-line); display: grid; place-items: center; } .su-mc i .ic { width: 18px; height: 18px; opacity: 0; } .su-mc[aria-pressed="true"] i { background: #fff; border-color: #fff; color: var(--steel); } .su-mc[aria-pressed="true"] i .ic { opacity: 1; stroke-width: 3; }
    .su-tally { font-weight: 800; font-size: 1.05rem; margin: 0 2px 12px; } .su-tally span { color: var(--muted); font-weight: 600; }
    .su-plans { display: grid; gap: 10px; } .su-planb { display: grid; grid-template-columns: 28px 1fr; gap: 2px 12px; align-items: start; min-height: 84px; padding: 14px 16px; border-radius: 18px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font: inherit; text-align: left; cursor: pointer; } .su-planb i { width: 26px; height: 26px; border-radius: 50%; border: 2px solid var(--control-line); } .su-planb b { font-size: 1.15rem; } .su-planb small { display: block; color: var(--muted); font-size: .92rem; } .su-planb em { grid-column: 2; font-style: normal; font-weight: 800; } .su-best { display: inline-block; margin-left: 8px; padding: 3px 10px; border-radius: 999px; background: var(--ok); color: #fff; font-size: .8rem; font-weight: 700; vertical-align: 2px; }
    .su-planb[aria-checked="true"] { box-shadow: 0 0 0 3px var(--ink); border-color: transparent; } .su-planb[aria-checked="true"] i { border: 8px solid var(--ink); }
    .su-tog { display: flex; gap: 14px; align-items: center; min-height: 56px; padding: 6px 4px; margin: 4px 0 0; font-size: 1rem; color: var(--ink); } .su-tog input { flex: none; } .su-tog small { display: block; color: var(--muted); font-weight: 500; }
    .su-crew { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 0 0 14px; } .su-crew > div { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; padding: 12px 4px 4px; text-align: center; } .su-crew span { font-weight: 700; font-size: .95rem; display: block; min-height: 2.6em; padding: 0 6px; }
    .su-sum { margin-top: 14px; } .su-sum .su-num { font-size: 1.55rem; font-weight: 800; letter-spacing: -.02em; line-height: 1.15; margin: 0; } .su-weeks { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; height: 92px; margin: 16px 0 6px; position: relative; align-items: end; } .su-weeks div { position: relative; height: 100%; display: flex; align-items: flex-end; } .su-weeks i { display: block; width: 100%; min-height: 4px; border-radius: 6px 6px 2px 2px; background: linear-gradient(180deg, #fff, #cfc9c9); transition: height .35s cubic-bezier(.3,1.2,.5,1); } .su-weeks i.over { background: linear-gradient(180deg, #ffc55c, var(--watch)); } .su-cap { position: absolute; left: 0; right: 0; border-top: 2px dashed #a79f9f; } .su-cap span { position: absolute; right: 0; bottom: 3px; font-size: .78rem; font-weight: 700; color: #fff; background: var(--steel); padding: 0 4px; border-radius: 4px; }
    .su-weeks i { overflow: hidden; display: flex; align-items: flex-end; } .su-weeks u { display: block; width: 100%; background: #8f8686; } .su-plus { margin: 4px 0 0; color: var(--steel-muted); } .su-key { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 8px 0 0; font-size: .85rem; font-weight: 700; color: var(--steel-muted); } .su-key u { width: 14px; height: 14px; border-radius: 4px; background: #8f8686; }
    .su-wl { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; font-size: .8rem; font-weight: 700; color: var(--steel-muted); text-align: center; } .su-fit { margin: 12px 0 0; }
    .su-fin h1 { font-size: 2rem; margin: 18px 0 10px; } .su-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 0 0 16px; } .su-stats div { min-width: 0; } .su-stats b { display: block; font-size: 2.1rem; font-weight: 800; letter-spacing: -.03em; line-height: 1.05; overflow-wrap: anywhere; } .su-stats .word b { font-size: 1.35rem; line-height: 1.65; } .su-stats span { color: var(--muted); font-weight: 600; font-size: .92rem; }
    .su-acts { display: grid; gap: 10px; } .su-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .su-pair .btn { min-height: 56px; }
    .su-first small { display: block; font-weight: 600; font-size: .92rem; opacity: .92; } .su-fin .su-first { flex-direction: row; justify-content: flex-start; gap: 14px; text-align: left; line-height: 1.25; padding: 13px 20px; } .su-first small { margin-top: 3px; } .su-first .ic { flex: none; width: 28px; height: 28px; }
    .su-after { list-style: none; margin: 18px 0 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); overflow: hidden; } .su-after li + li { border-top: 1px solid var(--line); } .su-after a, .su-after button { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 68px; padding: 10px 16px; border: 0; background: none; color: var(--ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; } .su-after b { display: block; line-height: 1.25; } .su-after small { display: block; color: var(--muted); font-size: .92rem; line-height: 1.3; margin-top: 2px; } .su-after .ic { flex: none; width: 26px; height: 26px; } .su-after .ok .ic:first-child { color: var(--ok-ink); } .su-after button:disabled { cursor: default; } .su-ace { margin-top: 14px; }
    .su-ren > summary { min-height: 56px; display: flex; align-items: center; font-weight: 700; cursor: pointer; margin-top: 14px; } .su-ren ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; } .su-ren li { display: grid; grid-template-columns: 44px minmax(0,1fr) minmax(0,.55fr); gap: 8px; align-items: center; } .su-ren .su-pic { width: 44px; height: 44px; }
    @media (min-width: 640px) { .su-grid { grid-template-columns: repeat(3, minmax(0,1fr)); } .su-stacks { grid-template-columns: repeat(3, minmax(0,1fr)); } .su-pickm { grid-template-columns: repeat(4, minmax(0,1fr)); } }
    @media (min-width: 900px) { .su-two { display: grid; grid-template-columns: minmax(340px, 5fr) 7fr; gap: 28px; align-items: start; } .su-two > .su-stick, .su-two > .su-side { position: sticky; top: calc(var(--header-h) + 16px); margin: 0; } .su-next { justify-content: flex-end; } .su-next .big { flex: 0 1 340px; } .su-pickm { grid-template-columns: repeat(6, minmax(0,1fr)); } .su-acts { grid-template-columns: 1fr 1fr; } .su-ren ul { grid-template-columns: 1fr 1fr; gap: 8px 24px; } .su-fin h1 { font-size: 2.6rem; } }
    @media (prefers-reduced-motion: reduce) { .su-plant *, .su-up { animation-delay: 0s !important; } .su-plant *::before { animation-delay: 0s !important; } }`);

  // ---------- frame around each step ----------
  let trail = [];
  // location.replace, not App.go(..., true): it fires hashchange, so the frame's own record of the last screen stays right.
  const goto = (step, replace) => { if (!replace) trail.push(step); const h = App.link('setup', step); if (replace && location.hash !== h) location.replace(h); else App.go('setup', step); };
  function backTo(step) { const here = App.cur() && App.cur().arg; if (trail.length && trail[trail.length - 1] === here) { trail.pop(); App.back('today'); } else { trail = []; goto(step, true); } }
  function frame(el, step, title, lead, body, next) {
    const i = STEPS.indexOf(step);
    el.innerHTML = `<div class="su-bar">${i > 0 ? `<button class="su-ib" data-back aria-label="${esc(T('Back'))}">${App.ic('back')}</button>` : '<span style="width:6px"></span>'}<div class="su-prog" role="img" aria-label="${esc(T('Step {n} of {t}', { n: i + 1, t: STEPS.length }))}">${STEPS.map((s, k) => `<i class="${k < i ? 'done' : k === i ? 'now' : ''}"></i>`).join('')}</div><a class="su-ib" href="#today" data-later>${esc(T('Finish later'))}</a></div>
      <h1>${esc(title)}</h1>${lead ? `<p class="su-lead">${esc(lead)}</p>` : ''}${body}<div class="sticky-act su-next" data-next>${next || ''}</div>`;
    const b = el.querySelector('[data-back]'); if (b) b.onclick = () => { flush(); backTo(STEPS[i - 1]); };
    el.querySelector('[data-later]').onclick = () => { keep(); flush(); trail = []; const p = progress(S.currentSite().id); if (p) UI.toast(T('Saved. {text}', { text: p.text })); };
  }
  function progress(siteId) {
    const s = S.site(siteId) || S.currentSite(), o = s.setupDraft, n = o && Array.isArray(o.items) ? o.items.length : 0; if (!n) return null;
    return { n, name: S.siteLabel(s), step: o.step, text: n === 1 ? T('1 machine so far. Pick it up any time.') : T('{n} machines so far. Pick it up any time.', { n: n.toLocaleString(window.AceLocale()) }) };
  }
  const $$ = (el, s) => [...el.querySelectorAll(s)];
  const unitsText = n => n1(n, '1 machine', '{n} machines');

  // ---------- 1. name ----------
  function stepName(el) {
    const site = S.currentSite(), have = site.machines.length; const who = d.who || S.settings().who || '';
    frame(el, 'name', T('Let\'s build your plant'), T('Tap in what you have and get a working PM plan. It takes about two minutes, and you can skip anything.'),
      `${site.demo ? `<div class="su-seg" role="group" aria-label="${esc(T('Which plant'))}"><button data-mode="new" aria-pressed="${d.mode === 'new'}">${esc(T('Start my own plant'))}</button><button data-mode="add" aria-pressed="${d.mode !== 'new'}">${esc(T('Add to the sample plant'))}</button></div>` : ''}
       <div data-plant></div><form class="su-form"><div class="field"><label for="suName">${esc(T('Plant name'))}</label><input id="suName" maxlength="60" autocomplete="organization" value="${esc(d.name)}"></div><div class="field"><label for="suWho">${esc(T('Your name'))}</label><input id="suWho" maxlength="60" autocomplete="name" value="${esc(who)}"><p class="hint">${esc(T('Goes on the jobs you close.'))}</p></div><button hidden></button></form>
       ${have && d.mode !== 'new' ? `<p class="notice">${esc(T('{s} already has {n}. This adds to it. Nothing there changes.', { s: S.siteLabel(site), n: unitsText(have) }))}</p>` : ''}`,
      `<button class="btn btn-primary big" data-go>${esc(d.items.length ? T('Next') : T('Start building'))}</button>`);
    const draw = () => { el.querySelector('[data-plant]').innerHTML = plant({ units: d.items.length ? d.items : d.mode === 'new' ? [] : old().slice(0, 40).map(m => ({ k: m.id, type: m.type, area: '' })), name: d.name.trim(), lit: true }); }; draw();
    const nm = el.querySelector('#suName'), wh = el.querySelector('#suWho'); nm.oninput = () => { d.name = nm.value; const s = el.querySelector('.su-sign'); s.textContent = d.name.trim() || T('Your plant'); keep(); }; wh.oninput = () => { d.who = wh.value; keep(); };
    $$(el, '[data-mode]').forEach(b => { b.onclick = () => { d.mode = b.dataset.mode; d.name = d.mode === 'new' ? '' : site.name || ''; keep(); stepName(el); }; });
    const go = () => {
      let s = site; const name = nm.value.trim(); d.name = name; d.step = 'machines';
      if (d.mode === 'new') { s = S.addSite({ name: name || T('My plant') }); delete site.setupDraft; d.mode = 'add'; dSite = s.id; }
      else if (name && name !== site.name) S.updateSite(site.id, { name });
      const w = wh.value.trim(); if (w && w !== S.settings().who) S.setSettings({ who: w }); if (w) C.addPerson(s.id, w); keep(); flush(); goto('machines');
    };
    el.querySelector('form').onsubmit = e => { e.preventDefault(); go(); }; el.querySelector('[data-go]').onclick = go;
  }

  // ---------- 2. machines ----------
  function stepMachines(el) {
    const l = types().filter(t => t.key !== 'other'), COMMON = 8, groups = new Map(); l.slice(COMMON).forEach(t => { const g = t.group || T('More'); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); });
    const mine = k => d.items.filter(x => x.type === k && !x.sheet && !x.mid), sheetN = () => d.items.filter(x => x.sheet).length, coverN = () => d.items.filter(x => x.mid).length;
    const tile = t => `<div class="su-tile" data-t="${esc(t.key)}"><button class="su-tap" data-plus aria-label="${esc(T('Add {x}', { x: T(t.name) }))}"><span class="su-pic">${art(t.key, 76)}</span><span>${esc(T(t.name))}</span></button><div class="su-count"><button data-minus aria-label="${esc(T('Take one off: {x}', { x: T(t.name) }))}">&minus;</button><b aria-live="polite">0</b><button data-plus tabindex="-1" aria-hidden="true">+</button></div></div>`;
    const have = old().length;
    frame(el, 'machines', T('What do you have?'), T('Tap a picture for each one. Close is good enough. You can fix it any time.'),
      `<div class="su-two"><div class="su-stick" data-plant></div><div><div data-sheet></div><div class="sec"><h2>${esc(T('Most plants have these'))}</h2></div><div class="su-grid">${l.slice(0, COMMON).map(tile).join('')}</div>
        ${[...groups].map(([g, ts]) => `<div class="sec"><h2>${esc(T(g))}</h2></div><div class="su-grid">${ts.map(tile).join('')}</div>`).join('')}
        <button class="btn btn-block btn-lg" style="margin-top:14px" data-other>${App.ic('plus')}${esc(T('Something else'))}</button><div class="su-chips" data-named style="margin-top:10px"></div></div></div>`, '');
    const paint = fresh => {
      el.querySelector('[data-plant]').innerHTML = plant({ units: d.items.map(x => ({ k: x.k, type: x.type, area: '' })), name: d.name, fresh, lit: d.items.length > 0 });
      $$(el, '.su-tile').forEach(t => { const n = mine(t.dataset.t).length, b = t.querySelector('b'); if (b.textContent !== String(n)) { b.textContent = n; b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); } t.classList.toggle('has', n > 0); t.querySelector('[data-minus]').disabled = !n; });
      const own = d.items.filter(x => x.name && !x.sheet && !x.mid); el.querySelector('[data-named]').innerHTML = own.map(x => `<button class="chip" data-gone="${esc(x.k)}" aria-label="${esc(T('Take one off: {x}', { x: x.name }))}">${esc(x.name)}${App.ic('x')}</button>`).join('');
      const sn = sheetN(), cn = coverN(), bn = bare().length; el.querySelector('[data-sheet]').innerHTML = (sn ? `<div class="su-sheet">${App.ic('sheet')}<span class="grow"><b>${esc(T('{n} from your list', { n: unitsText(sn) }))}</b></span><button class="btn btn-sm" data-drop>${esc(T('Take out'))}</button></div>` : `<a class="su-sheet" href="#setup-import">${App.ic('sheet')}<span class="grow"><b>${esc(T('I have a spreadsheet'))}</b><small>${esc(T('Paste it or pick the file'))}</small></span>${App.ic('chev', 'chev')}</a>`)
        + (cn ? `<div class="su-sheet">${App.ic('check')}<span class="grow"><b>${esc(T('{n} already here', { n: unitsText(cn) }))}</b><small>${esc(T('Getting PMs in this plan'))}</small></span><button class="btn btn-sm" data-uncover>${esc(T('Leave out'))}</button></div>` : have ? `<p class="notice" style="margin:8px 0 0">${esc(T('{n} already here. Anything you tap is added to them.', { n: unitsText(have) }))}${bn ? ` <button class="btn btn-sm" style="margin-top:8px" data-cover>${esc(n1(bn, 'Also plan the 1 with no PMs', 'Also plan the {n} with no PMs'))}</button>` : ''}</p>` : '');
      const q = (s, f) => { const b = el.querySelector(s); if (b) b.onclick = f; };
      q('[data-drop]', () => { const was = d.items; d.items = d.items.filter(x => !x.sheet); keep(); paint(); undoToast(T('Your list was taken out'), () => { d.items = was; keep(); paint(); }); }); q('[data-uncover]', () => { d.items = d.items.filter(x => !x.mid); keep(); paint(); }); q('[data-cover]', () => { const b = bare(); coverItems(b.map(m => m.id)); keep(); paint(new Set(b.map(m => m.id))); });
      const n = d.items.length; el.querySelector('[data-next]').innerHTML = n ? `<button class="btn btn-primary big" data-go>${esc(T('Next: {n}', { n: unitsText(n) }))}</button>` : `<button class="btn big" disabled>${esc(T('Tap a machine to start'))}</button>`; q('[data-go]', () => { d.step = 'areas'; keep(); flush(); goto('areas'); });
    };
    el.onclick = e => {
      const g = e.target.closest('[data-gone]'); if (g) { d.items = d.items.filter(x => x.k !== g.dataset.gone); keep(); return paint(); }
      const t = e.target.closest('.su-tile'), p = e.target.closest('[data-plus]'), m = e.target.closest('[data-minus]'); if (!t || !(p || m)) return; const k = t.dataset.t, own = mine(k);
      if (p) { if (own.length >= MAX_OF_ONE) return UI.toast(T('That is a lot of one kind. A spreadsheet is faster for these.')); const u = { k: S.uid(), type: k }; d.items.push(u); buzz(); paint(new Set([u.k])); } else if (own.length) { const last = own.filter(x => !x.name).pop() || own[own.length - 1]; d.items = d.items.filter(x => x !== last); paint(); } keep();
    };
    el.querySelector('[data-other]').onclick = async () => { const name = await UI.prompt(T('Something else'), T('What do you call it?'), ''); if (!name || !name.trim()) return; const n = name.trim().slice(0, 80), k = (window.AceImport && window.AceImport.core.guessType('', n)) || (types().some(t => t.key === 'other') ? 'other' : 'motor'), u = { k: S.uid(), type: k, name: n }; d.items.push(u); keep(); if (el.querySelector('[data-plant]')) paint(new Set([u.k])); };
    paint();
  }
  function undoToast(msg, fn) { const t = document.createElement('div'); t.className = 'ace-toast'; t.style.pointerEvents = 'auto'; t.innerHTML = `${esc(msg)} <button class="btn btn-sm" style="margin-left:8px">${esc(T('Undo'))}</button>`; document.body.append(t); const h = setTimeout(() => t.remove(), 7000); t.querySelector('button').onclick = () => { clearTimeout(h); t.remove(); fn(); }; }
  function coverItems(ids) { const inn = new Set(d.items.map(x => x.mid)); ids.forEach(id => { const m = S.machine(id); if (m && !inn.has(id)) d.items.push({ k: id, mid: id, type: m.type, name: m.name, area: C.areaOf(m), crit: C.critOf(m) === 'A' }); }); }

  // ---------- 3. areas ----------
  const AREAS = ['Boiler room', 'Compressor room', 'Production', 'Packaging', 'Shipping', 'Cold storage', 'Electrical room', 'Shop', 'Yard', 'Roof'];
  const HOME = [[/boiler|heat exch/, 'Boiler room'], [/compressor|air dryer|vacuum/, 'Compressor room'], [/refrig|condens|evapor|chiller/, 'Cold storage'], [/tower|generator|well|lift|submers|vertical|dust|tank/, 'Yard'], [/air handl|rooftop|ahu|rtu|hvac|\bfan\b/, 'Roof'], [/vfd|panel|mcc|switch|transform|electrical/, 'Electrical room'], [/pallet|packag|filler|wrap|label/, 'Packaging'], [/fork|dock/, 'Shipping'], [/pump/, 'Boiler room'], [/saw|lathe|mill|grinder|press|tool/, 'Shop']];
  const guessArea = type => { const t = types().find(x => x.key === type), s = ((t && t.name) + ' ' + type).toLowerCase().replace(/_/g, ' '); return T((HOME.find(h => h[0].test(s)) || [0, 'Production'])[1]); };
  let pick = '';
  function stepAreas(el) {
    const here = () => [...new Set(d.areas.concat(d.items.map(x => x.area || '')).filter(Boolean))], known = C.areas().map(a => a.name).filter(Boolean); if (!here().includes(pick)) pick = '';
    frame(el, 'areas', T('Where are they?'), T('Pick an area, then tap what sits in it. Or skip this and do it later.'), `<div class="su-two"><div class="su-stick" data-plant></div><div data-body></div></div>`, '');
    el.querySelector('[data-plant]').style.marginBottom = '14px';
    const place = (list, area) => { list.forEach(x => { x.area = area; }); keep(); buzz(); paint(new Set(list.map(x => x.k))); };
    function paint(fresh) {
      const nm = names(), loose = d.items.filter(x => !x.area), rooms = here(), inside = pick ? d.items.filter(x => x.area === pick) : [], away = pick ? d.items.filter(x => x.area && x.area !== pick) : [], sug = [...new Set(known.concat(AREAS.map(a => T(a))))].filter(a => !rooms.includes(a)), stacks = new Map(); loose.forEach(x => { const key = x.name ? 'n:' + x.k : x.type; if (!stacks.has(key)) stacks.set(key, []); stacks.get(key).push(x); });
      const y = window.scrollY; el.querySelector('[data-plant]').innerHTML = plant({ units: d.items, name: d.name, rooms: d.areas, pick, tap: true, fresh, focus: !!pick && !wide() }); el.querySelector('[data-plant]').classList.toggle('su-stick', !!pick || wide());
      const chipRow = l => `<div class="su-chips">${l.map(a => `<button class="chip" data-area="${esc(a)}" aria-pressed="${a === pick}">${esc(a)}</button>`).join('')}<button class="chip" data-new>${App.ic('plus')}${esc(T('Other area'))}</button></div>`;
      el.querySelector('[data-body]').innerHTML = `${loose.length && !pick ? `<button class="su-sheet" data-auto style="margin-bottom:16px">${App.ic('repeat')}<span class="grow"><b>${esc(T('Sort them for me'))}</b><small>${esc(T('A first guess you can change'))}</small></span></button>` : ''}
        ${pick ? '' : chipRow(rooms.concat(sug))}
        ${pick ? `<div class="sec"><h2>${esc(loose.length ? T('Tap what is in {a}', { a: pick }) : T('Everything has a place'))}</h2></div>` : loose.length ? `<div class="sec"><h2>${esc(T('Not placed yet'))}</h2><small>${loose.length}</small></div>` : ''}
        ${loose.length ? `<div class="su-stacks">${[...stacks.entries()].slice(0, 60).map(([k, l]) => `<div class="su-cell"><button class="su-stack" data-one="${esc(k)}"><span class="su-pic">${art(l[0].type, 52)}</span><span>${esc(l.length === 1 ? nm.get(l[0].k) : typeName(l[0].type))}<small>${l.length > 1 ? esc(T('{n} to place', { n: l.length })) : ''}</small></span></button>${l.length > 1 && pick ? `<button class="su-all" data-allof="${esc(k)}">${esc(T('Put all {n} here', { n: l.length }))}</button>` : ''}</div>`).join('')}</div>` : ''}
        ${inside.length ? `<div class="sec"><h2>${esc(T('In {a}', { a: pick }))}</h2><small>${esc(T('Tap to take out'))}</small></div><div class="su-chips">${inside.slice(0, 60).map(x => `<button class="chip" data-out="${esc(x.k)}">${esc(nm.get(x.k))}${App.ic('x')}</button>`).join('')}</div>` : ''}
        ${away.length ? `<div class="sec"><h2>${esc(T('In other areas'))}</h2><small>${esc(T('Tap to move here'))}</small></div><div class="su-chips">${away.slice(0, 60).map(x => `<button class="chip" data-move="${esc(x.k)}">${App.ic('plus')}${esc(nm.get(x.k))}</button>`).join('')}</div>` : ''}`;
      if (pick) { el.querySelector('[data-next]').innerHTML = `<button class="btn btn-dark big" data-go>${esc(T('Done with {a}', { a: pick }))}</button>`; el.querySelector('[data-go]').onclick = () => { pick = ''; paint(); window.scrollTo(0, 0); }; el._stacks = stacks; if (fresh !== false) window.scrollTo(0, y); return; }
      const some = d.items.some(x => x.area); el.querySelector('[data-next]').innerHTML = `<button class="btn ${some ? 'btn-primary' : ''} big" data-go>${esc(some ? T('Next') : T('Skip for now'))}</button>`;
      el.querySelector('[data-go]').onclick = () => { d.areas = here().filter(a => d.items.some(x => x.area === a)); d.step = 'critical'; pick = ''; keep(); flush(); goto('critical'); }; if (fresh !== false) window.scrollTo(0, y); el._stacks = stacks;
    }
    const choose = a => { if (!a) return; pick = pick === a ? '' : a; if (pick && !d.areas.includes(a)) d.areas.push(a); keep(); paint(); };
    el.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return; const x = b.dataset;
      if (x.room != null) choose(x.room); else if (x.area != null) choose(x.area); else if (x.auto != null) { const l = d.items.filter(i => !i.area); l.forEach(i => { i.area = guessArea(i.type); if (!d.areas.includes(i.area)) d.areas.push(i.area); }); keep(); buzz(); paint(new Set(l.map(i => i.k))); }
      else if (x.new != null) { const v = await UI.prompt(T('Other area'), T('What do you call it?'), ''); const a = String(v || '').trim().slice(0, 60); if (a && el.querySelector('[data-body]')) { pick = ''; choose(here().find(h => h.toLowerCase() === a.toLowerCase()) || a); } }
      else if (x.one != null || x.allof != null) { if (!pick) return UI.toast(T('Pick an area first, then tap what is in it.')); const l = el._stacks.get(x.one != null ? x.one : x.allof) || []; place(x.one != null ? l.slice(0, 1) : l, pick); }
      else if (x.move != null) { const u = d.items.filter(i => i.k === x.move); if (pick && u.length) place(u, pick); }
      else if (x.out != null) { const u = d.items.find(i => i.k === x.out); if (u) { delete u.area; keep(); paint(); } }
    };
    paint(false);
  }

  // ---------- 4. critical ----------
  function stepCritical(el) {
    const nm = names(), many = d.items.length > 30, marked = d.items.filter(x => x.critWas === 'A' && !x.crit).length; let q = '', shown = 60;
    frame(el, 'critical', T('Which ones hurt most if they stop?'), marked > MAX_CRIT ? T('Your list marks {n} as critical. Pick the ten to start with. The rest keep their mark.', { n: marked }) : T('Pick up to ten. They get their checks first and go to the top of the list.'), `<p class="su-tally" aria-live="polite" data-tally></p>${many ? `<div class="field"><input type="search" data-q placeholder="${esc(T('Find a machine'))}" aria-label="${esc(T('Find a machine'))}"></div>` : ''}<div class="su-pickm" data-list></div>`, '');
    const crit = () => d.items.filter(x => x.crit).length;
    const paint = () => { const n = crit(); el.querySelector('[data-tally]').innerHTML = `${esc(T('{n} picked', { n }))} <span>${esc(n >= MAX_CRIT ? T('That is a full list') : T('of up to ten'))}</span>`; const nx = el.querySelector('[data-next]'); nx.innerHTML = `<button class="btn ${n ? 'btn-primary' : ''} big" data-go>${esc(n ? T('Next') : T('Not sure, skip'))}</button>`; nx.firstChild.onclick = () => { d.step = 'plan'; keep(); flush(); goto('plan'); }; };
    const list = () => { const w = q.toLowerCase(), l = d.items.filter(x => !w || (nm.get(x.k) + ' ' + (x.tag || '') + ' ' + (x.area || '')).toLowerCase().includes(w)); if (many && !w) l.sort((a, b) => !!b.crit - !!a.crit || (b.critWas === 'A') - (a.critWas === 'A'));
      el.querySelector('[data-list]').innerHTML = l.slice(0, shown).map(x => `<button class="su-mc" data-k="${esc(x.k)}" aria-pressed="${!!x.crit}"><i>${App.ic('check')}</i><span class="su-pic">${art(x.type, 64)}</span><span>${esc(nm.get(x.k))}</span>${x.area ? `<small>${esc(x.area)}</small>` : ''}</button>`).join('') + (l.length > shown ? `<button class="btn" style="grid-column:1/-1" data-more>${esc(T('Show more'))}</button>` : '') + (l.length ? '' : `<p class="empty" style="grid-column:1/-1">${esc(T('No machine by that name.'))}</p>`); };
    el.onclick = e => { if (e.target.closest('[data-more]')) { shown += 120; return list(); } const b = e.target.closest('[data-k]'); if (!b) return; const u = d.items.find(x => x.k === b.dataset.k); if (!u) return; if (!u.crit && crit() >= MAX_CRIT) return UI.toast(T('Ten is plenty to start with. Tap one to take it off first.')); u.crit = !u.crit; if (!u.crit && u.critWas === 'A') delete u.critWas; b.setAttribute('aria-pressed', u.crit); buzz(); keep(); paint(); };
    const s = el.querySelector('[data-q]'); if (s) s.oninput = () => { q = s.value.trim(); list(); }; list(); paint();
  }

  // ---------- 5. plan ----------
  function stepPlan(el) {
    const ok = ready(), nCrit = d.items.filter(x => x.crit).length, site = d.mode === 'new' ? null : S.currentSite(), base = ok ? baseLoad() : 0, on = running(site), nOn = on.length, trucks = d.items.filter(x => /^(hoist|lift)$/.test(x.type) && (x.pms || []).filter(p => !p.bare).length < 3).length;
    const spin = (k, label) => `<div><span id="su-${k}">${esc(label)}</span><div class="su-count" data-c="${k}" role="group" aria-labelledby="su-${k}"><button data-d="-1" aria-label="${esc(T('Fewer'))}">&minus;</button><b aria-live="polite"></b><button data-d="1" aria-label="${esc(T('More'))}">+</button></div></div>`;
    frame(el, 'plan', T('How much can you keep up with?'), ok ? T('Start small. A short plan that gets done beats a long one that does not.') : T('Starter PMs are not here yet. Your machines will be, and you can add PMs to each one.'), ok ? `<div class="su-two"><div><div class="su-crew">${spin('people', T('People who do maintenance'))}${spin('hours', T('PM hours each, every week'))}</div><div class="su-plans" role="radiogroup" aria-label="${esc(T('Pick a plan'))}" data-plans></div>
      ${trucks ? `<label class="su-tog"><input type="checkbox" data-daily${d.daily === false ? '' : ' checked'}><span><b>${esc(n1(trucks, 'Daily look at the lift truck or hoist', 'Daily look at the {n} lift trucks and hoists'))}</b><small>${esc(T('OSHA wants one before use each day. Turn this off if your drivers already fill in a sheet.'))}</small></span></label>` : ''}</div><div class="su-side" data-sum></div></div>` : '', '');
    let memo = {}; const get = k => memo[k] || (memo[k] = planned(k)), cost = k => base + minutesOf(get(k).list);
    // The plans on offer. "First" is there when the lot does not fit, or when a list is too long to start all at once.
    const options = cap => { const all = nCrit === d.items.length ? 'full' : 'light', big = d.items.length > BIG, need = big || cost(all) > cap * 1.05; return { best: need ? 'first' : all, ks: (need ? ['first'] : []).concat(nCrit < d.items.length ? ['light'] : [], ['full']) }; };
    const text = k => k === 'first' ? [T('Most important first'), (n => n1(n, 'Checks on 1 machine now. The rest wait.', 'Checks on {n} machines now. The rest wait.'))(d.items.length - get('first').wait.length)] : k === 'light' ? [T('Light'), nCrit ? T('All the checks on the critical ones, a quick weekly look at the rest.') : T('A quick weekly look at every machine.')] : [T('Full'), T('Everything we suggest, on every machine.')];
    function paint() {
      const nx = el.querySelector('[data-next]'), cap = d.people * d.hours * 60, { best, ks } = ok ? options(cap) : { best: 'none', ks: [] }, cur = ks.includes(d.plan) ? d.plan : best, got = get(cur), list = got.list; list.forEach(x => { if (!x.keep) x.keep = x.start || '-'; x.start = x.keep === '-' ? '' : x.keep; }); schedule(list, { site });
      nx.innerHTML = `<button class="btn btn-primary big" data-go>${esc(T('Turn it on'))}</button>`; nx.firstChild.onclick = () => finish(el, list, got.wait); if (!ok) return;
      const mins = base + minutesOf(list), say = l => `${n1(l.length, '1 check', '{n} checks')}, ${hoursText(minutesOf(l))}`;
      el.querySelector('[data-plans]').innerHTML = ks.map(k => { const on = cur === k, [t, sub] = text(k); return `<button class="su-planb" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-plan="${k}"><i></i><span><b>${esc(t)}</b>${k === best ? `<span class="su-best">${esc(cost(k) <= cap * 1.05 ? T('Best place to start') : T('Closest to your time'))}</span>` : ''}<small>${esc(sub)}</small></span><em>${esc(say(get(k).list))}</em></button>`; }).join('');
      ['people', 'hours'].forEach(k => { const c = el.querySelector(`[data-c="${k}"]`); c.querySelector('b').textContent = d[k]; const i = k === 'people' ? d.people - 1 : HRS.indexOf(d.hours), top = k === 'people' ? 29 : HRS.length - 1; c.firstChild.disabled = i <= 0; c.lastChild.disabled = i >= top; });
      const old = firstWeeks(on, 12), all = firstWeeks(list, 12).map((x, i) => x + old[i]), w = all.slice(0, 4), top = Math.max(cap * 1.15, ...w, 1), over = mins > cap * 1.05, busy = all.findIndex(x => x > cap * 1.05), sum = el.querySelector('[data-sum]'), h = x => Math.round(100 * x / top), had = [...sum.querySelectorAll('.su-weeks div > i')].map(x => x.style.height), step = over && cur !== best, wait = got.wait.length;
      const fit = !list.length ? T('No checks yet. You can add them to any machine later.') : step ? T('That is more than the time you have. Start smaller and add the rest in a month or two.') : over ? (base > cap * .9 ? T('Your crew\'s hours are already full. Add time, or let these wait.') : T('That is more than the time you have. Give PMs a little more time each week.')) : busy >= 0 ? T('It fits, with a busy week {n}. Move any check when you need to.', { n: busy + 1 }) : T('It fits, and it stays even for the first 12 weeks.');
      sum.innerHTML = `<div class="steel su-sum" aria-live="polite"><p class="su-num">${esc(say(list))}</p>${nOn ? `<p class="su-plus">${esc(n1(nOn, 'With the 1 PM you run now: {h}.', 'With the {n} PMs you run now: {h}.', { h: hoursText(mins) }))}</p>` : ''}${list.length ? `<div class="su-weeks" role="img" aria-label="${esc(T('Your first four weeks'))}">${w.map((x, i) => `<div><i class="${x > cap * 1.05 ? 'over' : ''}" style="height:${had[i] || '4%'}">${old[i] ? `<u style="height:${Math.round(100 * old[i] / Math.max(1, x))}%"></u>` : ''}</i></div>`).join('')}<span class="su-cap" style="bottom:${h(cap)}%"><span>${esc(T('{n} hours you have', { n: Math.round(cap / 6) / 10 }))}</span></span></div><div class="su-wl">${w.map((x, i) => `<span>${esc(T('Week {n}', { n: i + 1 }))}</span>`).join('')}</div>${nOn ? `<p class="su-key"><u></u>${esc(T('Already running'))}</p>` : ''}` : ''}
        <p class="su-fit">${esc(fit)}</p>${wait ? `<p class="su-fit">${esc(n1(wait, '1 machine waits. A good day to add it is {d}.', '{n} machines wait. A good day to add the next ten is {d}.', { d: dayText(soon()) }))}</p>` : ''}${step ? `<button class="btn" style="margin-top:12px" data-best>${esc(T('Use {p}', { p: text(best)[0] }))}</button>` : ''}</div>`;
      requestAnimationFrame(() => sum.querySelectorAll('.su-weeks div > i').forEach((x, i) => { x.style.height = Math.max(w[i] ? 6 : 2, h(w[i])) + '%'; })); const bb = sum.querySelector('[data-best]'); if (bb) bb.onclick = () => { d.plan = best; keep(); paint(); };
    }
    el.onclick = e => { const p = e.target.closest('[data-plan]'), c = e.target.closest('[data-c] [data-d]'); if (p) { d.plan = p.dataset.plan; keep(); paint(); const n = el.querySelector(`[data-plan="${d.plan}"]`); if (n) n.focus({ preventScroll: true }); } else if (c) { const k = c.closest('[data-c]').dataset.c, s = +c.dataset.d; if (k === 'people') d.people = Math.max(1, Math.min(30, d.people + s)); else { const i = HRS.indexOf(d.hours); d.hours = HRS[Math.max(0, Math.min(HRS.length - 1, (i < 0 ? 3 : i) + s))]; } delete memo.first; keep(); paint(); } };
    el.onchange = e => { if (e.target.matches('[data-daily]')) { d.daily = e.target.checked; memo = {}; keep(); paint(); } };
    el.onkeydown = e => { const b = e.target.closest('[role=radio]'); if (!b || !/^Arrow/.test(e.key)) return; e.preventDefault(); const ks = $$(el, '[data-plan]').map(x => x.dataset.plan), i = ks.indexOf(b.dataset.plan) + (/Down|Right/.test(e.key) ? 1 : -1); d.plan = ks[(i + ks.length) % ks.length]; keep(); paint(); el.querySelector(`[data-plan="${d.plan}"]`).focus(); };
    paint();
  }

  // ---------- make it real ----------
  const tick = () => new Promise(r => setTimeout(r, 0));
  let busy = false;
  async function finish(el, list, wait) {
    if (busy) return; busy = true; const site = S.currentSite(), nm = names(), I = window.AceImport, made = { machines: [], pms: [], resumed: [], covered: 0 }, ids = new Map(), btn = el.querySelector('[data-go]'); if (btn) { btn.disabled = true; btn.textContent = T('Turning it on...'); }
    try {
      list = list.concat().sort((a, b) => a.start < b.start ? -1 : 1);
      d.items.forEach(x => {
        if (x.mid) { const m = S.machine(x.mid); if (!m) return; if (x.area && x.area !== C.areaOf(m)) m.area = x.area; if (x.crit) m.crit = 'A'; ids.set(x.k, m.id); made.covered++; return; }
        const m = I.record(Object.assign({}, x, { name: nm.get(x.k), crit: x.crit ? 'A' : x.critWas || '' })); site.machines.push(m); ids.set(x.k, m.id); made.machines.push(m.id);
      });
      if (!site.pms) site.pms = [];
      for (let i = 0; i < list.length; i++) {
        const x = list[i], id = ids.get(x.unit.k); if (!id) continue;
        if (x.resume) { const p = C.pm(x.resume); if (p) { delete p.wait; p.paused = false; p.next = x.start; p.updated = Math.max(Date.now(), (p.updated || 0) + 1); made.resumed.push(p.id); } }
        else { const p = I.makePm(id, x.c, x.start); if (p) made.pms.push(p.id); }
        if (i % 150 === 149) { if (btn) btn.textContent = T('{n} of {t} checks', { n: i + 1, t: list.length }); await tick(); }
      }
      // Machines that wait keep the checks their list asked for, switched off until their turn.
      for (const x of wait || []) if (!x.mid) checksFor(x, null).forEach(e => { const p = I.makePm(ids.get(x.k), e.c, e.start || C.today(), true); if (p) made.pms.push(p.id); });
      const total = d.people * d.hours; site.crew = { people: d.people, hours: d.hours, total }; site.crewHours = total; if (waiting(site.id).n) site.setupNext = soon(); else delete site.setupNext;
      site.setup = Object.assign({ t: Date.now() }, made); clearTimeout(timer); timer = null; delete site.setupDraft; d = null; dSite = null; trail = []; S.save();
      reveal = true; goto('done', true);
    } finally { busy = false; }
  }
  // Machines with no check running, the ones that matter most first.
  function waiting(siteId) {
    const s = S.site(siteId) || S.currentSite(), has = new Set((s.pms || []).filter(p => !waits(p)).map(p => p.machineId)), l = byNeed(s.machines.filter(m => !has.has(m.id)).map(m => ({ type: m.type, crit: C.critOf(m), m }))).map(x => x.m);
    return { n: l.length, machines: l, next: l.slice(0, FIRST), when: l.length && C.isYmd(s.setupNext) ? s.setupNext : '' };
  }

  // ---------- 6. the lights come on ----------
  let reveal = false;
  // A real check someone can do right now: short, machine running, no lockout, no outside specialist, on the machine that matters most.
  function firstCheck(pms) {
    const l = pms.filter(p => { const m = S.machine(p.machineId); return m && !p.paused && !p.lockout && !p.qualified && !p.certified && (p.steps || []).length && (Number(p.minutes) || 10) <= 10 && m.type !== 'nh3'; }), crit = p => (C.critOf(S.machine(p.machineId)) === 'A' ? 0 : 1);
    const numbers = p => p.steps.filter(x => x.kind === 'reading').length;   // no gauge to find on the very first go
    return l.sort((a, b) => (numbers(a) > 0) - (numbers(b) > 0) || crit(a) - crit(b) || (C.everyDays(a.every) < 5) - (C.everyDays(b.every) < 5) || (a.next < b.next ? -1 : a.next > b.next ? 1 : 0))[0] || null;
  }
  function stepDone(el) {
    const site = S.currentSite(), r = site.setup; if (!r) return goto('name', true);
    const mine = new Set(r.machines), pmIds = new Set(r.pms.concat(r.resumed || [])), ms = site.machines, news = ms.filter(m => mine.has(m.id)), pms = (site.pms || []).filter(p => pmIds.has(p.id) && !p.paused), first = pms.map(p => p.next).filter(Boolean).sort()[0], show = news.length ? news : ms, go = reveal && !reduced(); reveal = false;
    const n = news.length || r.covered || ms.length, when = first ? C.dueLabel(first < C.today() ? C.today() : first) : '', H = window.AceHandoff, A = window.AceAsk, tried = pms.some(p => p.last && p.last >= r.t), one = tried ? null : firstCheck(pms), wait = waiting(site.id), last = S.get().lastBackup || 0, saved = last >= r.t;
    const mins = one ? Number(one.minutes) || 5 : 0, item = (icon, title, sub, tag, cls) => `<li><${tag}${cls ? ` class="${cls}"` : ''}>${App.ic(icon)}<span class="grow"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${App.ic('chev', 'chev')}</${tag.split(' ')[0]}></li>`;
    let ace = ''; try { ace = (A && A.row && A.row({ walkdown: true }, { tone: 'quiet' })) || ''; } catch (e) { console.error(e); }
    el.innerHTML = `<div class="su-fin${go ? ' su-go' : ''}">${plant({ units: show.map(m => ({ k: m.id, type: m.type, area: C.areaOf(m), crit: m.crit === 'A' })), name: S.siteLabel(site), lit: true, big: true })}
      <h1 class="${go ? 'su-up' : ''}">${esc(pms.length ? T('Your plan is ready') : T('Your plant is ready'))}</h1>
      <div class="su-stats ${go ? 'su-up' : ''}" style="--d:1.35s"><div><b data-n="${n}">${n.toLocaleString(window.AceLocale())}</b><span>${esc(n === 1 ? T('machine') : T('machines'))}</span></div>${pms.length ? `<div><b data-n="${pms.length}">${pms.length.toLocaleString(window.AceLocale())}</b><span>${esc(pms.length === 1 ? T('check') : T('checks'))}</span></div><div class="word"><b>${esc(T(when))}</b><span>${esc(tried ? T('next one') : T('first one'))}</span></div>` : ''}</div>
      <div class="su-acts ${go ? 'su-up' : ''}" style="--d:1.5s">${one ? `<button class="btn btn-primary big btn-block su-first" type="button" data-try>${App.ic('check')}<span>${esc(T('Try your first one now'))}<small>${esc(T('{pm}, {machine}, {n} minutes', { pm: T(one.title), machine: S.machine(one.machineId).name, n: mins }))}</small></span></button>` : ''}<a class="btn ${one ? '' : 'btn-primary '}big btn-block" href="#today">${esc(T('Go to today'))}</a></div>
      <ul class="su-after ${go ? 'su-up' : ''}" style="--d:1.65s">${H && H.backup ? (saved ? item('check', T('You have a copy of your plan'), T('Keep it somewhere other than this device.'), 'button type="button" data-copy', 'ok') : item('<path d="M12 4v11M8 11.5l4 3.5 4-3.5M5 20h14"/>', T('Save a copy of your plan'), T('It lives on this device only. One tap saves a file you can keep.'), 'button type="button" data-copy')) : ''}
        ${wait.n ? item('machines', T('Add checks to more machines'), wait.when ? n1(wait.n, '1 machine has none yet. A good day is {d}.', '{n} machines have none yet. A good day is {d}.', { d: dayText(wait.when) }) : n1(wait.n, '1 machine has none yet.', '{n} machines have none yet.'), 'a href="#setup-more"') : ''}
        ${H && H.sendPlant ? item('share', T('Send this plant to another device'), T('A file with every machine and check, for the rest of the crew.'), 'button type="button" data-plantfile') : ''}
        ${item('qr', T('Print tags'), T('Scan one to see the machine or report a problem.'), 'a href="#tags"')}${pms.length ? item('clock', T('See all PMs'), '', 'a href="#pms"') : item('machines', T('See machines'), '', 'a href="#machines"')}</ul>
      ${ace ? `<div class="su-ace">${ace}</div>` : ''}
      <p class="muted" style="margin:14px 2px 0">${esc(T('Add nameplates later, one machine at a time, when you are standing next to it.'))}${pms.length ? ' ' + esc(T('These PMs are a starting point. The maker\'s manual and your site\'s rules win.')) : ''}</p>
      ${news.length ? `<details class="su-ren"><summary>${App.ic('edit')}&nbsp;${esc(T('Use the names your crew uses'))}</summary><ul></ul></details>` : ''}<button class="btn btn-ghost btn-block" data-undo style="margin-top:6px">${esc(T('Undo this setup'))}</button></div>`;
    const on = (k, f) => { const b = el.querySelector(`[data-${k}]`); if (b) b.onclick = f; };
    on('try', () => { const j = C.startPm(one.id); if (j) App.go('job', j.id); }); on('plantfile', () => H.sendPlant(site.id)); on('copy', async () => { if (await H.backup()) { const y = window.scrollY; el.innerHTML = ''; stepDone(el); window.scrollTo(0, y); const b = el.querySelector('[data-copy]'); if (b) b.focus({ preventScroll: true }); } });
    const det = el.querySelector('.su-ren'); let shown = 0; const more = () => { const u = det.querySelector('ul'), part = news.slice(shown, shown + 40); shown += part.length; u.insertAdjacentHTML('beforeend', part.map(m => `<li><span class="su-pic">${art(m.type, 44)}</span><input value="${esc(m.name)}" maxlength="80" data-id="${esc(m.id)}" data-f="name" aria-label="${esc(T('Name'))}"><input value="${esc(m.tag || '')}" maxlength="40" data-id="${esc(m.id)}" data-f="tag" placeholder="${esc(T('Tag'))}" aria-label="${esc(T('Tag for {m}', { m: m.name }))}"></li>`).join('')); const b = det.querySelector('[data-more]'); if (b) b.remove(); if (shown < news.length) { det.insertAdjacentHTML('beforeend', `<button class="btn btn-block" style="margin-top:10px" data-more>${esc(T('Show more'))}</button>`); det.querySelector('[data-more]').onclick = more; } };
    if (det) { det.ontoggle = () => { if (det.open && !shown) more(); }; det.addEventListener('change', e => { const i = e.target, m = i.dataset.id && S.machine(i.dataset.id); if (!m) return; const v = i.value.trim(); if (!v && i.dataset.f === 'name') { i.value = m.name; return; } S.updateMachine(m.id, { [i.dataset.f]: v }); }); }
    el.querySelector('[data-undo]').onclick = async () => { if (!await UI.confirm(T('Undo this setup'), T('This takes out the machines and PMs setup just added. Anything someone already worked on stays.'), T('Undo'))) return; (r.resumed || []).forEach(id => { const p = C.pm(id); if (p) { p.paused = true; p.wait = true; } }); window.AceImport.undo({ siteId: site.id, machines: r.machines, pms: r.pms }); S.updateSite(site.id, { setup: undefined, setupNext: undefined }); d = null; UI.toast(T('Setup undone.')); goto('name', true); };
    if (go) $$(el, '[data-n]').forEach(b => { const to = +b.dataset.n, t0 = Date.now() + 1300; b.textContent = '0'; const f = () => { if (!b.isConnected) return; const k = Math.max(0, Math.min(1, (Date.now() - t0) / 650)); b.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString(window.AceLocale()); if (k < 1) requestAnimationFrame(f); }; f(); });
  }

  // ---------- the spreadsheet path ----------
  function stepImport(el) {
    el.innerHTML = `<div class="su-bar"><button class="su-ib" data-back aria-label="${esc(T('Back'))}">${App.ic('back')}</button></div><h1>${esc(T('Bring in your list'))}</h1>`;
    el.querySelector('[data-back]').onclick = () => backTo('machines'); const host = document.createElement('div'); el.append(host); if (!window.AceImport) return;
    el._import = window.AceImport.mount(host, { page: true, existing: () => old().concat(d.items.filter(x => !x.mid && x.name).map(x => ({ name: x.name, tag: x.tag || '', area: x.area || '' }))), onAdd(items) {
      let room = MAX_CRIT - d.items.filter(x => x.crit).length; const many = items.filter(i => i.crit === 'A').length > room;
      items.forEach(i => { const x = Object.assign({ k: S.uid(), sheet: true }, i, { crit: i.crit === 'A' && !many && room-- > 0, critWas: i.crit || undefined }); Object.keys(x).forEach(k => { if (x[k] === '' || x[k] == null || k === 'guess' || (k === 'pms' && !x.pms.length)) delete x[k]; }); d.items.push(x); });
      d.step = 'areas'; keep(); flush(); const placed = d.items.every(x => x.area); UI.toast(items.length === 1 ? T('1 machine is in your plant') : T('{n} machines are in your plant', { n: items.length })); goto(placed ? 'critical' : 'areas', true);
    } });
  }

  const RUN = { name: stepName, machines: stepMachines, areas: stepAreas, critical: stepCritical, plan: stepPlan, done: stepDone, import: stepImport };
  App.view('setup', { tab: 'more', title: 'Set up', wide: true,
    render(host, arg) {
      document.body.classList.add('su-on'); const el = document.createElement('div'); el.className = 'su'; host.append(el); if (arg !== 'done') draft(); let step = RUN[arg] ? arg : null;
      if (arg === 'more') { const l = waiting(S.currentSite().id).next; if (!l.length) return goto('machines', true); coverItems(l.map(m => m.id)); d.plan = ''; d.step = 'plan'; keep(); flush(); return goto('plan', true); }
      if (!step) { const s = S.currentSite(); step = STEPS.includes(d.step) ? d.step : 'name'; if (step === 'name' && !d.items.length && d.mode !== 'new' && s.name && s.machines.length) step = 'machines'; }   // adding more later starts at the pictures
      if (['areas', 'critical', 'plan'].includes(step) && !d.items.length) step = 'machines';
      if (arg && step !== arg) return goto(step, true);
      if (STEPS.includes(step) && d.step !== step) { d.step = step; if (d.items.length) keep(); }
      RUN[step](el);
    },
    leave() { document.body.classList.remove('su-on'); flush(); } });

  window.AceSetup = { types, schedule, plant, waiting, progress, cover(ids) { draft(); coverItems(ids); d.step = d.items.every(x => x.area) ? 'critical' : 'areas'; keep(); flush(); App.go('setup', d.step); } };
})();
