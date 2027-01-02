/* Board: the plant in 60 seconds. Things done from here: hours the crew has for PMs (site.crewHours, per week), what a stopped hour
 * costs (machine.downCost, dollars), and a decision on a finding: fix it (who, by when), ask Ace, or watch it (a dated recheck).
 * A finding stays on the list until it has an owner and a date. window.AceBoard holds the sums so tests can check them without a screen.
 * On-time and planned figures come from the engine only (C.onTime, C.compare, C.planned). */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, { T, ic } = App, esc = S.esc, DAY = 864e5, W = () => window.AceWork;
  const te = (s, v) => esc(T(s, v));
  const loc = () => (window.AceLang && window.AceLang() === 'es' ? 'es-MX' : 'en-US');
  const dstr = (d, o) => (typeof d === 'string' ? C.toDate(d) : new Date(d)).toLocaleDateString(loc(), o || { month: 'short', day: 'numeric' });
  const dday = d => dstr(d, { weekday: 'short', month: 'short', day: 'numeric' });
  const num = n => Number(n).toLocaleString(loc(), { maximumFractionDigits: 1 });
  const usd = n => '$' + Math.round(n).toLocaleString('en-US');
  const MIN = 3;   // fewer finished PMs or jobs than this says nothing yet
  const plus = n => C.addEvery(C.today(), { n: 1, unit: 'day' }, n);

  // ---------- the sums ----------
  const doneIn = (all, a, b) => all.filter(w => w.status === 'done' && !w.declined && w.done > a && w.done <= b);
  function daysToFix(all, a, b) { const r = doneIn(all, a, b).filter(w => w.kind === 'fix'); return r.length ? Math.round(10 * r.reduce((s, w) => s + (w.done - w.created) / DAY, 0) / r.length) / 10 : null; }
  function repeatsAt(all, t) { const by = {}; all.forEach(w => { if (w.kind === 'fix' && !w.declined && w.status !== 'new' && w.machineId && w.created <= t && w.created > t - 90 * DAY) by[w.machineId] = (by[w.machineId] || 0) + 1; }); return Object.keys(by).filter(k => by[k] > 1).length; }
  // What was late at a moment in the past, from due dates and finish times.
  function lateAt(site, t) {
    const day = C.ymd(t), jobs = (site.wos || []).filter(w => !w.declined && C.isYmd(w.due) && C.diffDays(day, w.due) > 0 && (w.status !== 'done' || w.done > t) && w.status !== 'wait' && w.created <= t + DAY), seen = new Set(jobs.filter(w => w.status !== 'done').map(w => w.pmId));
    return jobs.length + (site.pms || []).filter(p => !p.paused && C.isYmd(p.next) && C.diffDays(day, p.next) > 0 && !seen.has(p.id) && (p.created || 0) <= t).length;
  }
  const crewOf = site => window.AcePm.crewHours(site);   // the same answer the PM page gives
  /* What a finding on one machine still needs. A job settles it only when it is about the finding and has a name and a date;
   * a recheck settles it only until its day comes or the reading gets worse. */
  function planOf(site, m, cond, asks) {
    const js = (site.wos || []).filter(w => w.machineId === m.id && w.status !== 'done' && w.from), done = j => !!(j.who && C.isYmd(j.due)) && (!j.watch || (C.diffDays(j.due, C.today()) >= 0 && cond.n <= (j.watch.level || 5)));
    const j = js.sort((a, b) => done(b) - done(a) || !!a.watch - !!b.watch || b.created - a.created)[0] || null, ask = (asks || []).find(a => a.machine && a.machine.id === m.id && a.status !== 'done' && Date.now() - a.t < 60 * DAY) || null;
    return { job: j, watch: !!(j && j.watch), who: j ? j.who || '' : '', due: j && C.isYmd(j.due) ? j.due : '', ask, settled: !!j && done(j) };
  }
  /* Trouble a check or a reading found while the machine was still running. One a machine, and none for a machine that broke down in the
   * same time, so the number never claims more than happened. [{ machine, text, by, t, job }] */
  function caught(site, a, b) {
    const by = new Map(), wos = site.wos || [], broke = new Set(wos.filter(w => w.down && !w.declined && w.created > a - 7 * DAY && w.created <= b).map(w => w.machineId)), put = (m, x) => { if (m && !broke.has(m.id) && (!by.has(m.id) || by.get(m.id).t < x.t)) by.set(m.id, Object.assign({ machine: m }, x)); };
    const byId = new Map(site.machines.map(m => [m.id, m]));
    doneIn(wos, a, b).forEach(w => { const bad = w.kind === 'pm' ? C.badSteps(w) : []; if (bad.length) put(byId.get(w.machineId), { t: w.done, by: w.doneBy || '', text: bad.map(s => s.note || T(s.text) + (s.kind === 'reading' && s.value != null && s.value !== '' ? ' ' + s.value + (s.unit ? ' ' + s.unit : '') : '')).join('; '), job: wos.find(x => x.from && x.from.wo === w.id) || null }); });
    site.machines.forEach(m => { let seen = null; (m.log || []).forEach(e => { if (e.level >= 4 && !e.fixed && e.tool !== 'work' && e.t > a && e.t <= b) seen = !seen || e.t < seen.t ? e : seen; }); if (seen) put(m, { t: seen.t, by: (seen.data && seen.data.by) || '', text: clean(T(seen.text), 80), job: wos.find(x => x.machineId === m.id && x.from && x.created >= seen.t) || null }); });
    return [...by.values()].sort((x, y) => y.t - x.t);
  }
  const pct = x => (x && x.due >= MIN ? x.pct : null);
  function calc(siteId) {
    const site = (siteId && S.site(siteId)) || S.currentSite(), all = site.wos || [], now = Date.now(), td = C.todo(site.id), cond = new Map(site.machines.map(m => [m.id, S.condition(m)])), n = m => cond.get(m.id).n;
    const late = td.filter(x => x.late > 0 && x.status !== 'wait').sort((a, b) => b.late - a.late), latePm = late.filter(x => x.kind === 'pm');
    const downJobs = all.filter(w => w.status !== 'done' && w.down).sort((a, b) => a.prio - b.prio || a.created - b.created), downIds = [...new Set(downJobs.map(w => w.machineId || w.id))], downSet = new Set(downIds);
    const asks = window.AceAsk && window.AceAsk.asks ? window.AceAsk.asks(site.id) : [], plan = new Map(site.machines.filter(m => n(m) >= 3).map(m => [m.id, planOf(site, m, cond.get(m.id), asks)]));
    // Marked "Now" and nobody has it. A follow-up on a finding is not counted twice: it is on the decision list.
    const urgent = all.filter(w => w.prio === 1 && w.kind !== 'pm' && !w.down && !downSet.has(w.machineId) && (w.status === 'new' || (w.status === 'open' && !w.who)) && !(w.from && plan.has(w.machineId))).sort((a, b) => a.created - b.created);
    const cr = m => C.critOf(m) || 'Z', decide = site.machines.filter(m => n(m) >= 4 && !downSet.has(m.id) && !plan.get(m.id).settled).sort((a, b) => n(b) - n(a) || cr(a).localeCompare(cr(b)));
    const st = C.stats(site.id), cp = C.compare(site.id, 30), closed = all.filter(w => w.kind === 'pm' && w.status === 'done').length, sp = C.planned(site.id, 30), before = C.planned(site.id, 30, now - 30 * DAY), ot = closed >= MIN ? pct(cp.now) : null, wk = [];
    for (let i = 7; i >= 0; i--) wk.push(i ? pct(C.onTime(site.id, 30, now - i * 7 * DAY)) : ot);
    const had = t => all.some(w => w.created <= t);   // was anyone using it back then?
    const lateDay = new Map(); late.forEach(x => { if (x.kind === 'pm' && x.machine) lateDay.set(x.machine.id, Math.max(lateDay.get(x.machine.id) || 0, x.late)); });
    const cal = C.calendar(site.id, 28), ahead = [0, 1, 2, 3].map(i => { const d = cal.slice(i * 7, i * 7 + 7), items = d.flatMap(x => x.items); return { from: d[0].date, to: d[6].date, n: items.length, days: d, min: items.reduce((a, x) => a + (Number(x.pm.minutes) || 10), 0), hours: Math.round(items.reduce((a, x) => a + (Number(x.pm.minutes) || 10), 0) / 6) / 10 }; });
    const d = { site, cond, late, latePm, lateDay, downJobs, downIds, urgent, decide, plan, asks, stats: st, requests: all.filter(w => w.status === 'new').sort((a, b) => a.prio - b.prio || a.created - b.created), repeats: C.repeats(site.id), weeks: C.weeks(site.id, 8), ahead, crew: crewOf(site),
      bare: site.machines.filter(m => !(site.pms || []).some(p => p.machineId === m.id)).length, unchecked: site.machines.filter(m => !n(m)).length, caught: caught(site, now - 30 * DAY, now), checks: st.pmDone,
      num: { onTime: { now: ot, prev: pct(cp.before), ok: cp.now.ok, due: cp.now.due, missed: cp.now.missed || 0, skipped: cp.now.skipped || 0, trend: wk }, late: { now: late.length, prev: had(now - 7 * DAY) ? lateAt(site, now - 7 * DAY) : null, max: late.length ? late[0].late : 0 },
        open: { now: st.open, prev: had(now - 7 * DAY) ? all.filter(w => w.created <= now - 7 * DAY && (w.status !== 'done' || w.done > now - 7 * DAY)).length : null, days: daysToFix(all, now - 30 * DAY, now), daysPrev: daysToFix(all, now - 60 * DAY, now - 30 * DAY), oldest: Math.max(0, ...all.filter(w => w.status !== 'done' && w.kind === 'fix').map(w => Math.floor((now - w.created) / DAY))) },
        planned: { now: sp.n >= MIN ? sp.pct : null, pm: st.pmDone, fix: st.fixDone, by: sp.by, prev: before.n >= MIN && before.by === sp.by ? before.pct : null }, repeat: { now: C.repeats(site.id).length, prev: had(now - 30 * DAY) ? repeatsAt(all, now - 30 * DAY) : null } } };
    d.risk = exposed(d); return d;
  }
  // The engine's list, with machines that are down first and an urgent request nobody has picked up right after.
  function exposed(d) {
    const list = C.risk(d.site.id).slice(), has = new Set(list.map(x => x.machine.id)), urg = new Map(d.urgent.slice().reverse().map(w => [w.machineId, w]));
    d.site.machines.forEach(m => { if (!has.has(m.id) && (urg.has(m.id) || d.downIds.includes(m.id))) list.push({ machine: m, score: 0, cond: d.cond.get(m.id), reasons: [] }); });
    const step = x => (d.downIds.includes(x.machine.id) ? 0 : urg.has(x.machine.id) ? 1 : d.decide.includes(x.machine) ? 2 : 3);
    return list.map((x, i) => Object.assign({}, x, { cond: d.cond.get(x.machine.id), down: d.downIds.includes(x.machine.id), urgent: urg.get(x.machine.id) || null, i })).sort((a, b) => step(a) - step(b) || (b.score - a.score) || a.i - b.i);
  }
  function nextStep(x, d) {   // one next step for one exposed machine
    const id = x.machine.id, P = d.plan.get(id), late = C.pmsFor(id).filter(p => !p.paused && C.isYmd(p.next) && C.diffDays(C.today(), p.next) > 0).sort((a, b) => (a.next < b.next ? -1 : 1))[0];
    if (x.down) return { act: 'job', label: 'Open the job', id: d.downJobs.find(w => w.machineId === id).id };
    if (x.urgent) return { act: 'job', label: x.urgent.status === 'new' ? 'Answer it' : 'Open the job', id: x.urgent.id };
    if (P && !P.settled && (x.cond.n >= 4 || !P.job)) return { act: 'decide', label: 'Decide', id };
    if (P && P.job) return { act: 'job', label: P.watch ? 'Open the recheck' : 'Open the job', id: P.job.id };
    if (d.repeats.some(r => r.machine.id === id)) return { act: 'askace', label: 'Ask Ace', id };
    if (late) return { act: 'pm', label: 'Do the PM', id: late.id };
    return { act: 'machine', label: 'Open the machine', id };
  }
  // The one sentence: the two most urgent things, worst first. Whole sentences for every pair, so each can be translated as it reads.
  function headline(d, paper) {
    const m = d.site.machines, w0 = d.downJobs[0], u0 = d.urgent[0], uIds = new Set(d.urgent.map(w => w.machineId)), decs = d.decide.filter(x => !uIds.has(x.id)), n = { D: d.downIds.length, U: d.urgent.length, R: decs.length, L: d.latePm.length };
    const v = { down: n.D === 1 ? w0.machineName || w0.title : n.D, urg: n.U === 1 ? u0.machineName || T('the plant') : n.U, dec: n.R === 1 ? decs[0].name : n.R, n: n.L };
    const key = ['D', 'U', 'R', 'L'].filter(k => n[k]).slice(0, 2).map(k => k + (n[k] === 1 ? '1' : 'n')).join('');
    const H = { D1U1: '{down} is down and {urg} has an urgent request.', D1Un: '{down} is down and {urg} urgent requests are waiting.', DnU1: '{down} machines are down and {urg} has an urgent request.', DnUn: '{down} machines are down and {urg} urgent requests are waiting.',
      D1R1: '{down} is down and {dec} needs a repair decision.', D1Rn: '{down} is down and {dec} machines need a repair decision.', DnR1: '{down} machines are down and {dec} needs a repair decision.', DnRn: '{down} machines are down and {dec} more need a repair decision.',
      D1: '{down} is down.', Dn: '{down} machines are down.', D1L1: '{down} is down and 1 PM is late.', D1Ln: '{down} is down and {n} PMs are late.', DnL1: '{down} machines are down and 1 PM is late.', DnLn: '{down} machines are down and {n} PMs are late.',
      U1: '{urg} has an urgent request nobody has picked up.', Un: '{urg} urgent requests are waiting to be picked up.', U1R1: '{urg} has an urgent request and {dec} needs a repair decision.', U1Rn: '{urg} has an urgent request and {dec} machines need a repair decision.', UnR1: '{urg} urgent requests are waiting and {dec} needs a repair decision.', UnRn: '{urg} urgent requests are waiting and {dec} machines need a repair decision.',
      U1L1: '{urg} has an urgent request and 1 PM is late.', U1Ln: '{urg} has an urgent request and {n} PMs are late.', UnL1: '{urg} urgent requests are waiting and 1 PM is late.', UnLn: '{urg} urgent requests are waiting and {n} PMs are late.',
      R1: '{dec} needs a repair decision.', Rn: '{dec} machines need a repair decision.', R1L1: '{dec} needs a repair decision and 1 PM is late.', R1Ln: '{dec} needs a repair decision and {n} PMs are late.', RnL1: '{dec} machines need a repair decision and 1 PM is late.', RnLn: '{dec} machines need a repair decision and {n} PMs are late.',
      L1: '1 PM is late. Nothing is down.', Ln: '{n} PMs are late. Nothing is down.' };
    if (H[key]) return T(H[key], v).replace(/^\S/, c => c.toUpperCase());
    if (!m.length) return T('Your plant on one page, every Monday.');
    if (!paper && !(d.site.pms || []).length && !(d.site.wos || []).length) return m.length === 1 ? T('1 machine is on the wall. Give it its first PM.') : T('{n} machines are on the wall. Give them their first PMs.', { n: m.length });
    const w = m.filter(x => d.cond.get(x.id).n >= 3); if (w.length === 1) return T('Nothing is late, nothing is down. Keep an eye on {name}.', { name: w[0].name });
    if (w.length) return T('Nothing is late, nothing is down. {n} machines are worth a second look.', { n: w.length });
    if (!paper && d.unchecked === m.length) return m.length === 1 ? T('The machine is on the wall. Its first check gives it a color.') : T('{n} machines are on the wall. The first checks give them a color.', { n: m.length });
    return T('Nothing is late and nothing is down.');
  }
  const ago = t => (W() ? W().ago(t) : dstr(t));
  // What to do first: { text, label, act, id }
  function first(d) {
    if (d.downJobs.length) { const t = d.risk[0] || {}, w = d.downJobs.find(j => t.down && j.machineId === t.machine.id) || d.downJobs[0]; return { text: T('Do first: get {name} running. Reported {ago}.', { name: w.machineName || w.title, ago: ago(w.created) }), label: 'Open the job', act: 'job', id: w.id }; }
    if (d.urgent.length) { const w = d.urgent[0]; return { text: T('Do first: "{title}". Reported as urgent {ago}.', { title: T(w.title), ago: ago(w.created) }), label: w.status === 'new' ? 'Answer the request' : 'Open the job', act: 'job', id: w.id }; }
    if (d.decide.length) { const m = d.decide[0]; return { text: T('Do first: decide who fixes {name}, and by when.', { name: m.name }), label: 'Decide', act: 'decide', id: m.id }; }
    if (d.latePm.length) { const x = d.latePm[0]; return { text: T('Do first: {pm} on {name}.', { pm: T(x.title), name: x.machineName }), label: x.job ? 'Open the job' : 'Do the PM', act: x.job ? 'job' : 'pm', id: x.id }; }
    if (d.requests.length) { const w = d.requests[0]; return { text: T('Do first: read the new request, {title}.', { title: T(w.title) }), label: 'Open the request', act: 'job', id: w.id }; }
    if (!d.site.machines.length) return { text: T('Start with your ten most important machines.'), label: 'Add machines', act: 'setup' };
    if (!(d.site.pms || []).length) return { text: T('Pick from ready made checks for each kind of machine.'), label: 'Pick starter PMs', act: 'templates' };
    const f = d.risk.find(x => x.cond.n === 3 && !(d.plan.get(x.machine.id) || {}).settled); if (f) return { text: T('Do first: take a look at {name}.', { name: f.machine.name }), label: 'Decide', act: 'decide', id: f.machine.id };
    return { text: T('Stay ahead: see what is due next.'), label: 'See the PMs', act: 'pms' };
  }
  const repText = r => { const { open, done } = r; return !open ? T('{n} repairs in 90 days', { n: done }) : !done ? T('{n} repairs open at once', { n: open }) : done === 1 ? T('1 repair in 90 days, {m} more open', { m: open }) : T('{n} repairs in 90 days, {m} more open', { n: done, m: open }); };
  // The engine's reasons in plain words. Condition, down, urgent and repeats are left out here: the row says those itself.
  const plainReason = r => { let k; if (/^(WATCH IT|FIX SOON|CALL ACE|DOWN|Down now)$/.test(r) || /repairs? in 90 days|urgent/i.test(r)) return ''; if ((k = /^(\d+) PMs? overdue$/.exec(r))) return k[1] === '1' ? T('1 PM late') : T('{n} PMs late', { n: k[1] }); return T(r); };
  const cost = m => Number(m.downCost) || 0;
  const costLine = (m, down) => (!cost(m) ? '' : down ? T('{cost} lost every hour it is down', { cost: usd(cost(m)) }) : T('{cost} an hour if it stops', { cost: usd(cost(m)) }));
  const stopped = d => d.site.machines.filter(m => d.downIds.includes(m.id)).reduce((a, m) => a + cost(m), 0);   // only machines that are stopped right now
  // Who has a finding, and by when. Says what is missing when it is not settled.
  function ownerLine(P) {
    if (!P) return ''; const v = { who: P.who, day: P.due ? dday(P.due) : '' };
    if (P.watch) return P.settled ? T('{who} checks it again {day}', v) : C.diffDays(P.due || C.today(), C.today()) < 0 ? T('The recheck was due {day}', v) : T('It got worse since the last decision');
    if (P.settled) return T('{who} has it, by {day}', v);
    if (P.job) return P.who ? T('{who} has it. No date yet', v) : P.due ? T('Due {day}. No name on it yet', v) : T('On the list. No name or date yet');
    return P.ask ? T('Asked Ace {day}. No date yet', { day: dstr(P.ask.t) }) : '';
  }
  // Readings are written for the crew. On a page for the boss: whole sentences, not too many, and no call to action.
  function clean(t, max) {
    const all = String(t || '').replace(/\s+/g, ' ').trim().match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*\s*/g) || [], out = []; let n = 0;
    for (const s of all) { if (/\bAce\b/.test(s) && /\b(send|call|ask|email|manda|llama|p[ií]d)/i.test(s)) continue; if (out.length && n + s.length > max) break; out.push(s.trim()); n += s.length; }
    return out.join(' ');
  }

  // ---------- weekly page: one sheet someone would forward ----------
  const TAG = { 5: 'Urgent', 4: 'Soon', 3: 'Watch' };
  const cap = (a, n) => ({ items: a.slice(0, n), more: a.length > n ? T('and {n} more', { n: a.length - n }) : '' });
  const facts = (m, d) => [C.critOf(m) === 'A' ? T('Critical machine') : '', (m.spare || (m.route && m.route.spare)) === 'no' ? T('No spare') : ''].filter(Boolean);
  const list1 = a => a.map((x, i) => (i ? x.replace(/^\S/, c => c.toLowerCase()) : x)).join(', ');
  const names = a => { try { return new Intl.ListFormat(loc(), { type: 'conjunction' }).format(a); } catch (e) { return a.join(', '); } };
  function weekly(d) {
    const now = Date.now(), site = d.site, all = site.wos || [], fin = doneIn(all, now - 7 * DAY, now), lastFin = doneIn(all, now - 14 * DAY, now - 7 * DAY), isPm = w => w.kind === 'pm', pm = fin.filter(isPm), fix = fin.filter(w => !isPm(w)).sort((a, b) => b.done - a.done), used = lastFin.length || all.some(w => w.created < now - 7 * DAY), n = d.num, h = min => (W() ? W().mins(min) : Math.round(min) + ' min'), sumMin = a => a.reduce((s, w) => s + (Number(w.minutes) || 0), 0), M = id => S.machine(id);
    const item = (o) => Object.assign({ tag: '', key: '', what: '', why: '', facts: [], owner: '', by: '', cost: '' }, o), nobody = T('Nobody yet'), noDate = T('No date yet');
    const order = new Map(d.risk.map((x, i) => [x.machine.id, i])), one = d.downJobs.filter((w, i, a) => !w.machineId || a.findIndex(y => y.machineId === w.machineId) === i).sort((a, b) => (order.get(a.machineId) || 0) - (order.get(b.machineId) || 0));
    const down = one.map(w => { const m = M(w.machineId); return item({ tag: T('Down'), key: 'down', what: w.machineName || w.title, why: T('{title}. Down since {ago}.', { title: T(w.title).replace(/[.!]$/, ''), ago: dday(w.created) }) + (w.status === 'wait' && w.waitFor ? ' ' + T('Waiting for: {what}.', { what: T(w.waitFor).toLowerCase() }) : ''), facts: m ? facts(m, d) : [], owner: w.who || nobody, by: C.isYmd(w.due) ? dday(w.due) : noDate, cost: m ? costLine(m, true) : '' }); });
    const dec = d.urgent.map(w => { const m = M(w.machineId); return item({ tag: T('Urgent'), key: 'l5', what: w.machineName || T('The plant'), why: T(w.who ? '"{title}". Reported {day}{by}.' : '"{title}". Reported {day}{by}. Who takes it?', { title: T(w.title), day: dday(w.created), by: w.by ? ', ' + w.by : '' }), facts: m ? facts(m, d) : [], owner: w.who || nobody, by: C.isYmd(w.due) ? dday(w.due) : noDate, cost: m ? costLine(m) : '' }); })
      .concat(d.decide.map(m => { const c = d.cond.get(m.id), P = d.plan.get(m.id); return item({ tag: T(TAG[c.n]), key: 'l' + c.n, what: m.name, why: clean(T(c.text), 170) + (P.ask ? ' ' + T('Asked Ace {day}.', { day: dstr(P.ask.t) }) : ''), facts: facts(m, d), owner: P.who || nobody, by: P.due ? dday(P.due) : noDate, cost: costLine(m) }); }))
      .concat(d.repeats.filter(r => !d.downIds.includes(r.machine.id) && !d.decide.includes(r.machine)).map(r => { const op = r.jobs.find(w => w.status !== 'done' && w.who); return item({ tag: T('Repeat'), key: 'rep', what: r.machine.name, why: repText(r) + '. ' + T('Keep fixing it, or find the cause?'), facts: facts(r.machine, d), owner: op ? op.who : nobody, by: op && C.isYmd(op.due) ? dday(op.due) : noDate, cost: costLine(r.machine) }); }))
      .concat(d.requests.filter(w => !w.down && !d.urgent.includes(w)).map(w => item({ tag: T('Request'), key: 'req', what: w.machineName || T('The plant'), why: T('"{title}". Reported {day}{by}. Do it or not?', { title: T(w.title), day: dday(w.created), by: w.by ? ', ' + w.by : '' }), owner: w.who || nobody, by: noDate })));
    const settled = [...d.plan].filter(([id, P]) => P.settled && d.cond.get(id).n >= 4).map(([id, P]) => M(id).name + ': ' + ownerLine(P));
    const late = d.late.map(x => (x.machineName ? x.machineName + ': ' : '') + T(x.title) + ', ' + App.lateText(x.late));
    const pmOn = [...new Set(pm.map(w => w.machineName).filter(Boolean))], got = caught(site, now - 7 * DAY, now), days = d.ahead[0].days, daily = [], next = [];
    days.forEach(x => { const its = []; x.items.forEach(i => { if (C.everyDays(i.pm.every) < 2) { if (!daily.includes(i.pm)) daily.push(i.pm); } else its.push(i.machine.name + (i.pm.who ? ' (' + i.pm.who + ')' : '')); }); const u = [...new Set(its)]; if (u.length) next.push(dday(x.date) + ': ' + (u.length > 4 ? u.slice(0, 3).concat(T('{n} more', { n: u.length - 3 })) : u).join(', ')); });
    const kindOf = k => { const x = ((window.AceAsk || {}).kinds || []).find(y => y.id === k); return x ? T(x.label) : T('Ask Ace'); }, asked = d.asks.filter(a => a.status !== 'done' && now - a.t < 30 * DAY).map(a => T('{what}: {kind}. Asked {day}, no answer written down yet', { what: a.machine ? a.machine.name : a.title || T('The plant'), kind: kindOf(a.kind), day: dstr(a.t) }));
    const was = (v, unit) => (v == null ? '' : T('was {n}', { n: v + (unit || '') })), ph = d.ahead[0];
    return { plant: S.siteLabel(site), title: T('{site}: maintenance this week', { site: S.siteLabel(site) }), dates: T('{a} to {b}', { a: dstr(now - 6 * DAY), b: dstr(now, { month: 'short', day: 'numeric', year: 'numeric' }) }), head: headline(d, true),
      facts: [{ k: T('PM on time, 30 days'), v: n.onTime.now == null ? T('Not enough yet') : n.onTime.now + '%', sub: n.onTime.now == null ? '' : [T('{a} of {b}', { a: n.onTime.ok, b: n.onTime.due }), was(n.onTime.prev, '%')].filter(Boolean).join(', ') },
        { k: T('PMs this week'), v: pm.length, sub: used ? was(lastFin.filter(isPm).length) : '' }, { k: T('Repairs done'), v: fix.length, sub: used ? was(lastFin.filter(w => !isPm(w)).length) : '' }, { k: T('Late now'), v: n.late.now, sub: was(n.late.prev) }, { k: T('Open jobs'), v: n.open.now, sub: was(n.open.prev) }],
      down, dec, lost: stopped(d), late, settled,
      done: (pm.length ? [(pm.length === 1 ? T('1 PM done') : T('{n} PMs done', { n: pm.length })) + (sumMin(pm) ? ', ' + h(sumMin(pm)) : '') + (pmOn.length ? ': ' + names(pmOn.length > 6 ? pmOn.slice(0, 5).concat(T('{n} more', { n: pmOn.length - 5 })) : pmOn) : '') + '.'] : []).concat(fix.map(w => (w.machineName ? w.machineName + ': ' : '') + (T(w.fix) || T(w.title)).replace(/[.]$/, '') + (w.doneBy || w.minutes ? ' (' + [w.doneBy, w.minutes ? h(w.minutes) : ''].filter(Boolean).join(', ') + ')' : ''))),
      caught: got.map(x => x.machine.name + ': ' + x.text.replace(/[.]$/, '') + (x.by ? ' (' + x.by + ')' : '') + (x.job ? '. ' + (x.job.status === 'done' ? T('Fixed') : x.job.watch ? T('Being watched') : T('Job {n} is open', { n: x.job.no })) : '')),
      ahead: ph.n ? (ph.n === 1 ? T('1 PM, about {t}.', { t: h(ph.min) }) : T('{n} PMs, about {t}.', { n: ph.n, t: h(ph.min) })) + (d.crew ? ' ' + (ph.hours > d.crew ? T('The crew has {h} hours, so some of it will not fit.', { h: num(d.crew) }) : T('The crew has {h} hours, so it fits.', { h: num(d.crew) })) : '') : '', next: (daily.length ? [T('Every day') + ': ' + daily.slice(0, 3).map(p => (M(p.machineId) || {}).name).concat(daily.length > 3 ? T('{n} more', { n: daily.length - 3 }) : []).join(', ')] : []).concat(next), asked,
      foot: T('From the records on this device, {when}. Work written down on another phone is not in here until it is brought in.', { when: dstr(now, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }) };
  }
  const none = { dec: () => T('Nothing needs a decision this week.'), done: () => T('No jobs were closed in the last 7 days.'), caught: () => T('No new trouble found on a check.'), next: () => T('No PMs are due.') };
  function weeklyText(w) {
    const ROW = x => '* ' + x.what + ' (' + x.tag.toLowerCase() + '): ' + [x.why, list1(x.facts) + (x.facts.length ? '.' : ''), x.cost ? x.cost + '.' : ''].filter(Boolean).join(' ') + '\n  ' + T('Owner: {who}. By: {when}.', { who: x.owner, when: x.by }), li = a => a.map(i => '* ' + i).join('\n'), lim = (a, n, f) => { const c = cap(a, n); return (f ? c.items.map(f).join('\n') : li(c.items)) + (c.more ? '\n* ' + c.more : ''); }, sec = (h, b) => (b ? h.toUpperCase() + '\n' + b + '\n' : '');
    return [w.title, w.dates, '', w.head, '', w.facts.map(f => f.k + ': ' + f.v + (f.sub ? ' (' + f.sub + ')' : '')).join('\n'), '', sec(T('Down now'), lim(w.down, 12, ROW)), sec(T('Needs a decision'), w.dec.length ? lim(w.dec, 12, ROW) : none.dec()), sec(T('Already decided'), lim(w.settled, 8)), sec(T('Late'), lim(w.late, 10)), sec(T('Caught before a breakdown'), w.caught.length ? lim(w.caught, 8) : none.caught()), sec(T('Done'), w.done.length ? lim(w.done, 12) : none.done()), sec(T('Next 7 days'), w.ahead ? w.ahead + '\n' + lim(w.next, 10) : none.next()), sec(T('Asked Ace'), lim(w.asked, 5)), w.foot].filter((x, i, a) => x || a[i - 1]).join('\n').trim() + '\n';
  }
  function weeklyHtml(w) {
    // A page has room for about nine rows with reasons and four short lists. What does not fit is counted, never dropped silently.
    const dn = cap(w.down, 5), dc = cap(w.dec, Math.max(3, 8 - dn.items.length)), tight = w.down.length + w.dec.length > 5, K = tight ? 4 : 6, KN = tight ? 5 : 8;
    const row = x => `<tr><td><b>${esc(x.what)}</b><i class="wk-tag ${x.key}">${esc(x.tag)}</i></td><td>${esc(x.why)}${x.facts.length ? ` <span>${esc(list1(x.facts) + '.')}</span>` : ''}${x.cost ? ` <strong>${esc(x.cost)}.</strong>` : ''}</td><td data-l="${te('Owner')}"${x.owner === T('Nobody yet') ? ' class="nil"' : ''}>${esc(x.owner)}</td><td data-l="${te('By when')}"${x.by === T('No date yet') ? ' class="nil"' : ''}>${esc(x.by)}</td></tr>`;
    const table = (h, c, cls, extra) => `<section class="wk-dec ${cls}"><h3>${esc(h)}${extra ? `<small>${esc(extra)}</small>` : ''}</h3><table><thead><tr><th scope="col">${te('Machine')}</th><th scope="col">${te('Why')}</th><th scope="col">${te('Owner')}</th><th scope="col">${te('By when')}</th></tr></thead><tbody>${c.items.map(row).join('')}</tbody></table>${c.more ? `<p class="wk-more2">${esc(c.more)}</p>` : ''}</section>`;
    const box = (h, items, n, nil, lead) => { const c = cap(items, n); return `<section><h3>${esc(h)}</h3>${lead ? `<p>${esc(lead)}</p>` : ''}${items.length ? `<ul>${c.items.map(i => `<li>${esc(i)}</li>`).join('')}${c.more ? `<li class="more">${esc(c.more)}</li>` : ''}</ul>` : lead ? '' : `<p>${esc(nil)}</p>`}</section>`; };
    return `<header class="wk-mast"><div><h2>${esc(w.plant)}</h2><p>${te('Maintenance this week')}</p></div><p class="wk-dates">${esc(w.dates)}</p></header>
      <p class="wk-head">${esc(w.head)}</p>
      <dl class="wk-facts">${w.facts.map(f => `<div><dt>${esc(f.k)}</dt><dd${String(f.v).length > 5 ? ' class="na"' : ''}>${esc(f.v)}</dd><dd class="sub">${esc(f.sub)}</dd></div>`).join('')}</dl>
      ${w.down.length ? table(T('Down now'), dn, 'down', w.lost ? T('{cost} lost every hour', { cost: usd(w.lost) }) : '') : ''}
      ${w.dec.length ? table(T('Needs a decision'), dc, '') : `<section class="wk-dec"><h3>${te('Needs a decision')}</h3><p>${esc(none.dec())}</p></section>`}
      <div class="wk-two"><div>${box(T('Got done'), w.done, K, none.done())}${box(T('Next 7 days'), w.next, KN, none.next(), w.ahead)}</div>
        <div>${box(T('Caught before a breakdown'), w.caught, K, none.caught())}${w.late.length ? box(T('Late'), w.late, K) : ''}${w.settled.length ? box(T('Already decided'), w.settled, 3) : ''}${w.asked.length ? box(T('Asked Ace'), w.asked, 3) : ''}</div></div>
      <footer class="wk-foot"><span>${esc(w.foot)}</span><b>Ace Reliability<small>${esc(T('Ace Electric Motor & Pump Co.'))} (209) 464-6428</small></b></footer>`;
  }

  window.AceBoard = { calc, headline, first, nextStep: (x, d) => nextStep(x, d && d.plan ? d : calc()), weekly, weeklyText, weeklyHtml, lateAt, caught, decide: id => decideSheet(calc(), id) };

  // ---------- pieces ----------
  const lamp = (n, cls) => `<i class="bd-lamp l${n}${cls ? ' ' + cls : ''}" aria-hidden="true"></i>`;
  const btn = (s, cls) => (s.act === 'decide' ? `<button class="btn ${cls}" type="button" data-decide="${esc(s.id)}">${te(s.label)}</button>` : `<a class="btn ${cls}" href="${App.link(s.act, s.id)}">${te(s.label)}</a>`);
  // One offer of Ace on the whole board: the worst machine that is down gets it, in AceAsk's own words.
  const aceRow = (x, o) => (window.AceAsk && window.AceAsk.row ? window.AceAsk.row(x, o) || '' : '');
  function riskRow(x, d, i) {
    const s = nextStep(x, d), m = x.machine, P = d.plan.get(m.id), rep = d.repeats.find(r => r.machine.id === m.id), n = x.cond.n, job = x.down ? d.downJobs.find(w => w.machineId === m.id) : null, pic = App.thumb(m, 72);
    const why = [rep && (!x.down || rep.done > 1) ? repText(rep) : ''].concat(x.reasons.map(plainReason)).filter(Boolean), wait = (d.site.wos || []).find(w => w.machineId === m.id && w.status === 'wait' && w !== job); if (wait) why.push(wait.waitFor ? T('job waiting: {what}', { what: T(wait.waitFor).toLowerCase() }) : T('job waiting'));
    const word = x.down ? T('Down') : x.urgent ? T('Urgent') : n >= 3 ? App.cond(x.cond) : '';   // "Good" next to "why you are exposed" reads as a mistake
    const txt = job ? T('{title}. Reported {ago}', { title: T(job.title).replace(/[.!]$/, ''), ago: ago(job.created) }) : x.urgent ? T('"{title}", reported {ago}', { title: T(x.urgent.title), ago: ago(x.urgent.created) }) : n >= 3 ? clean(T(x.cond.text), 60) : '';
    const own = job ? (job.who && C.isYmd(job.due) ? T('{who} has it, by {day}', { who: job.who, day: dday(job.due) }) : job.who ? T('{who} has it. No date yet', { who: job.who }) : T('Nobody has it yet')) : n >= 3 ? ownerLine(P) : '', c = costLine(m, x.down);
    const ace = x.down && i === 0 ? aceRow({ job }, { tone: 'down' }) : '';
    return `<li class="bd-risk${x.down ? ' down' : ''}"${i >= d.cap ? ' hidden' : ''}><a class="bd-risk-main" href="${App.link('machine', m.id)}"><span class="bd-art">${pic}</span>
      <span class="grow"><span class="bd-name">${pic ? '' : lamp(x.down ? 6 : n)}<b>${esc(m.name)}</b>${word ? `<em${x.down || x.urgent ? ' class="hot"' : ''}>${esc(word)}</em>` : ''}</span>
      ${txt ? `<span class="bd-txt">${esc(txt)}</span>` : ''}${why.length ? `<span class="bd-why">${esc(why.join(' · '))}</span>` : ''}${own ? `<span class="bd-own">${ic('user')}${esc(own)}</span>` : ''}${c ? `<span class="bd-money">${esc(c)}</span>` : ''}</span></a>
      <span class="bd-do">${btn(s, 'btn-sm')}${x.down && !ace ? `<a class="btn btn-sm" href="${App.link('ace', job.id)}">${te('Ask Ace')}</a>` : ''}</span>${ace ? `<div class="bd-ace">${ace}</div>` : ''}</li>`;
  }
  function wall(d) {
    const many = d.site.machines.length > 30, areas = C.areas(d.site.id), cnt = [0, 0, 0, 0, 0, 0, 0], urg = new Set(d.urgent.map(w => w.machineId)); let i = 0;
    const state = m => (d.downIds.includes(m.id) ? 6 : d.cond.get(m.id).n); d.site.machines.forEach(m => { cnt[state(m)]++; });   // a machine that is down is Down and nothing else
    const wordOf = n => (n === 6 ? T('Down') : App.cond(n));
    const strip = (icon, text) => `<span class="bd-late">${ic(icon)}${many ? '' : esc(text)}</span>`;
    const tile = m => { const n = state(m), late = d.lateDay.get(m.id), u = urg.has(m.id), word = n >= 3 || !n ? wordOf(n) : '', name = many && m.tag ? m.tag : m.name;
      return `<a class="bd-tile l${n}${n === 6 ? ' down' : ''}" style="--i:${Math.min(40, i++)}" href="${App.link('machine', m.id)}" title="${esc(m.name)}" aria-label="${esc([m.name, wordOf(n), u ? T('urgent request') : '', late ? App.lateText(late) : ''].filter(Boolean).join(', '))}"><b>${esc(name)}</b>${many ? '' : `<span>${esc(word)}</span>`}${u ? strip('<path d="M12 4v10M12 19h.01"/>', T('Urgent request')) : late ? strip('clock', App.lateText(late)) : ''}</a>`; };
    const nLate = d.lateDay.size;
    return `<div class="bd-wall-top"><h2>${te('The plant right now')}</h2></div>
      <div class="bd-areas${many ? ' many' : ''}">${areas.map(a => `<section class="bd-area" style="--n:${a.machines.length}">${areas.length > 1 || a.name ? `<h3>${esc(a.name ? T(a.name) : T('No area set'))}</h3>` : ''}<div class="bd-tiles">${a.machines.map(tile).join('')}</div></section>`).join('')}</div>
      <ul class="bd-key">${[6, 5, 4, 3, 2, 1, 0].filter(n => cnt[n]).map(n => `<li data-k="${n}">${lamp(n)}<b>${cnt[n]}</b> ${esc(wordOf(n))}</li>`).join('')}${nLate ? `<li data-k="late">${ic('clock')}<b>${nLate}</b> ${te(nLate === 1 ? 'with a late PM' : 'with late PMs')}</li>` : ''}</ul>`;
  }
  const spark = a => { const p = a.map((v, i) => [i, v]).filter(x => x[1] != null); if (p.length < 3) return ''; const X = i => 4 + i * 80 / (a.length - 1), Y = v => 26 - v * 22 / 100;
    return `<svg class="bd-spark" viewBox="0 0 88 30" aria-hidden="true"><path d="M4 26H84" class="base"/><polyline points="${p.map(x => X(x[0]).toFixed(1) + ',' + Y(x[1]).toFixed(1)).join(' ')}"/><circle cx="${X(p[p.length - 1][0])}" cy="${Y(p[p.length - 1][1]).toFixed(1)}" r="4"/></svg>`; };
  const cmp = (now, prev, unit, when) => prev == null || now == null ? T('No earlier numbers yet') : now === prev ? T(when === 'week' ? 'Same as a week ago' : 'Same as the 30 days before') : T((now > prev ? 'Up' : 'Down') + (when === 'week' ? ' from {n} a week ago' : ' from {n} the 30 days before'), { n: prev + unit });
  const lateMix = d => { const p = d.latePm.length, j = d.late.length - p; return [p ? (p === 1 ? T('1 PM') : T('{n} PMs', { n: p })) : '', j ? (j === 1 ? T('1 job') : T('{n} jobs', { n: j })) : ''].filter(Boolean).join(', '); };
  function numbers(d) {
    const n = d.num, na = `<b class="na">${te('Not enough yet')}</b>`, cell = (k, label, big, sub, extra) => `<li><button type="button" data-num="${k}" aria-haspopup="dialog"><span class="bd-label">${te(label)}</span><span class="bd-big">${big}${extra || ''}</span><small>${esc(sub)}</small></button></li>`, r = d.repeats;
    return `<ul class="bd-nums" aria-label="${te('Five numbers')}">
      ${cell('onTime', 'PM on time', n.onTime.now == null ? na : `<b>${n.onTime.now}%</b>`, n.onTime.now == null ? T('Shows after {n} PMs are done', { n: MIN }) : T('{a} of {b} on time', { a: n.onTime.ok, b: n.onTime.due }) + (n.onTime.prev == null ? '' : '. ' + cmp(n.onTime.now, n.onTime.prev, '%')), spark(n.onTime.trend))}
      ${cell('late', 'Late now', `<b>${n.late.now}</b>`, n.late.now ? lateMix(d) + '. ' + (n.late.max === 1 ? T('Longest: 1 day') : T('Longest: {n} days', { n: n.late.max })) : n.late.prev == null ? T('Nothing is late') : cmp(n.late.now, n.late.prev, '', 'week'))}
      ${cell('open', 'Open jobs', `<b>${n.open.now}</b>`, n.open.oldest > 1 ? T('Oldest repair: {n} days', { n: n.open.oldest }) : !n.open.now && n.open.prev == null ? T('Nothing is open') : cmp(n.open.now, n.open.prev, '', 'week'))}
      ${cell('planned', 'Planned work', n.planned.now == null ? na : `<b>${n.planned.now}%</b>`, n.planned.now == null ? T('Shows after {n} finished jobs', { n: MIN }) : T(n.planned.by === 'minutes' ? 'By hours worked: {what}' : 'By number of jobs: {what}', { what: weekLine({ pm: n.planned.pm, fix: n.planned.fix }) }))}
      ${cell('repeat', 'Repeat machines', `<b>${n.repeat.now}</b>`, n.repeat.now === 1 ? r[0].machine.name : n.repeat.now ? T('Worst: {name}', { name: r[0].machine.name }) : T('None in 90 days'))}</ul>`;
  }
  // What the program did for the plant: things that happened and were written down. No guessed dollars.
  function valueLine(d) {
    const o = d.num.onTime, c = d.caught.length, bits = [c ? (c === 1 ? T('1 problem caught on a check before a breakdown.') : T('{n} problems caught on a check before a breakdown.', { n: c })) : '', d.checks ? (d.checks === 1 ? T('1 check done.') : T('{n} checks done.', { n: d.checks })) : ''].filter(Boolean);
    return `<section class="bd-val bd-full">${bits.length ? `<p${c ? ' class="won"' : ''}>${c ? ic('check') : ''}<span><b>${te('Last 30 days:')}</b> ${esc(bits.join(' '))}</span>${c ? `<button class="bd-link" type="button" data-caught>${te('See which')}</button>` : ''}</p>` : ''}<p class="src">${te('Every number here comes from the records on this device.')} <a class="bd-link" href="#in">${te('Bring in work from another phone')}</a></p></section>`;
  }
  function caughtSheet(d) {
    const sh = UI.sheet(T('Caught before a breakdown'), `<p>${te('Trouble a check or a reading found in the last 30 days while the machine was still running. Each machine counts once. A machine that broke down in that time is left out.')}</p><ul class="list">${d.caught.slice(0, 20).map(x => `<li><a class="item" href="${x.job ? App.link('job', x.job.id) : App.link('machine', x.machine.id)}"><span class="grow"><b>${esc(x.machine.name)}</b><small>${esc([dstr(x.t), x.by, x.text].filter(Boolean).join(' · '))}</small></span>${ic('chev', 'chev')}</a></li>`).join('')}</ul>`);
    sh.querySelectorAll('a').forEach(a => a.addEventListener('click', () => UI.close()));
  }
  function numSheet(k, d) {
    const n = d.num, V = {
      onTime: ['PM on time', T('Every round that came due in the last 30 days, and how many were done by their date. Each gets a little grace: 1 day on a weekly check, 4 days on a monthly one. A round nobody did counts against it, and so does a skipped one. A daily check counts every day it was due.'), [T('{a} of {b} on time', { a: n.onTime.ok, b: n.onTime.due }), n.onTime.missed ? T('{n} missed', { n: n.onTime.missed }) : '', n.onTime.skipped ? T('{n} skipped', { n: n.onTime.skipped }) : ''].filter(Boolean).join(', ') + '. ' + cmp(n.onTime.now, n.onTime.prev, '%'), T('Which way it moves matters more than the number.'), ['pms', 'See the PMs']],
      late: ['Late now', T('PMs and jobs past their due date today. Jobs waiting on parts or people are left out.'), cmp(n.late.now, n.late.prev, '', 'week'), T('If this stays high, the schedule may ask for more than the crew has. Spread the PMs out, or do the ones that never find anything less often. Never cut back a safety check or one the law, your permit or your insurer asks for.'), ['work', 'See the work']],
      open: ['Open jobs', T('Everything reported or started and not finished yet, including new requests and jobs that are waiting.'), cmp(n.open.now, n.open.prev, '', 'week') + (n.open.days != null ? '. ' + (n.open.days < 1 ? T('Repairs closed in the last 30 days took under a day on average') : T('Repairs closed in the last 30 days took {n} days on average', { n: num(n.open.days) })) : ''), T('A steady list is fine. A list that grows every week means more comes in than goes out.'), ['work', 'See the work']],
      planned: ['Planned work', n.planned.by === 'minutes' ? T('Out of the hours written down on finished jobs in the last 30 days, the share that went to PMs and to repairs a check found in time.') : T('Out of the jobs finished in the last 30 days, the share that were PMs or repairs a check found in time. It counts jobs, because the minutes are missing on too many of them.'), cmp(n.planned.now, n.planned.prev, '%'), T('More planned work usually means fewer surprises. Watch it over months, not days.'), ['work', 'See the work']],
      repeat: ['Repeat machines', T('Machines with two or more repairs in the last 90 days. New requests nobody has looked at are not counted.'), cmp(n.repeat.now, n.repeat.prev, ''), T('A machine that keeps coming back usually has a cause nobody has found yet, like alignment, load or the wrong part.'), null] }[k];
    const sh = UI.sheet(T(V[0]), `<div class="bd-def"><p>${esc(V[1])}</p><p class="bd-cmp"><b>${esc(V[2])}</b></p><p>${esc(V[3])}</p>${k === 'repeat' && d.repeats.length ? `<ul class="list">${d.repeats.slice(0, 5).map(r => `<li><a class="item" href="${App.link('machine', r.machine.id)}"><span class="grow"><b>${esc(r.machine.name)}</b><small>${esc(repText(r))}</small></span>${ic('chev', 'chev')}</a></li>`).join('')}</ul>` : ''}${V[4] ? `<a class="btn btn-block" href="#${V[4][0]}">${te(V[4][1])}</a>` : ''}</div>`);
    sh.querySelectorAll('a').forEach(a => a.addEventListener('click', () => UI.close()));
  }
  const weekLine = w => [w.pm === 1 ? T('1 PM') : T('{n} PMs', { n: w.pm }), w.late ? T('{n} of them late', { n: w.late }) : '', w.fix === 1 ? T('1 repair') : T('{n} repairs', { n: w.fix })].filter(Boolean).join(', ');
  function weeksChart(d) {
    const K = d.weeks, up = Math.max(1, ...K.map(w => w.pm)), dn = Math.max(1, ...K.map(w => w.fix)), px = 176 / (up + dn), h = n => (n * px).toFixed(1);
    if (!K.some(w => w.pm || w.fix)) return `<h2>${te('Work finished')}</h2><div class="bd-ghost" aria-hidden="true">${[2, 3, 3, 5, 5, 6, 7, 8].map(n => `<i style="height:${n * 20}px"></i>`).join('')}</div><p class="bd-hint">${te('PMs and repairs show up here week by week. Close one job to start it.')}</p>`;
    return `<h2>${te('Work finished, last 8 weeks')}</h2>
      <ul class="bd-legend"><li><i class="k pm"></i>${te('PMs')}</li>${K.some(w => w.late) ? `<li><i class="k late"></i>${te('PMs done late')}</li>` : ''}<li><i class="k fix"></i>${te('Repairs')}</li></ul>
      <div class="bd-weeks" style="--up:${h(up)}px;--dn:${h(dn)}px">${K.map((w, i) => `<button type="button" data-week="${i}"${i === 7 ? ' class="on"' : ''} aria-label="${esc((i === 7 ? T('This week') : T('Week of {d}', { d: dstr(w.start) })) + ': ' + weekLine(w))}">
        <span class="up">${w.pm ? `<em>${w.pm}</em>` : ''}${w.late ? `<i class="late" style="height:${h(w.late)}px"></i>` : ''}${w.pm - w.late ? `<i class="pm" style="height:${h(w.pm - w.late)}px"></i>` : ''}</span><span class="dn">${w.fix ? `<i class="fix" style="height:${h(w.fix)}px"></i>` : ''}</span><small>${esc(i === 7 ? T('Now') : dstr(w.start))}</small></button>`).join('')}</div>
      <p class="bd-read" data-read aria-live="polite"></p>
      <details class="bd-table"><summary>${te('See it as a table')}</summary><table><thead><tr><th scope="col">${te('Week of')}</th><th scope="col">${te('PMs')}</th><th scope="col">${te('Late')}</th><th scope="col">${te('Repairs')}</th></tr></thead><tbody>${K.map(w => `<tr><th scope="row">${esc(dstr(w.start))}</th><td>${w.pm}</td><td>${w.late}</td><td>${w.fix}</td></tr>`).join('')}</tbody></table></details>`;
  }
  function aheadChart(d) {
    const A = d.ahead, tot = A.reduce((a, x) => a + x.n, 0), max = Math.max(.5, d.crew * 1.08, ...A.map(x => x.hours)), pc = v => (100 * v / max).toFixed(1), open = d.stats.open;
    if (!tot) return `<h2>${te('The next 4 weeks')}</h2><p class="bd-hint">${te('Once PMs are scheduled, this shows how many hours each week asks for.')}</p><a class="btn" href="#templates">${te('Pick starter PMs')}</a>`;
    const over = d.crew ? A.filter(x => x.hours > d.crew) : [];
    return `<h2>${te('PM hours, next 4 weeks')}</h2>
      <p class="bd-say">${esc(!d.crew ? T('Add the hours your crew has for PMs to see if it fits.') : over.length ? (over.length === 1 ? T('The week of {d} asks for more than the crew has.', { d: dstr(over[0].from) }) : T('{n} weeks ask for more than the crew has.', { n: over.length })) : T('It fits. The crew has {h} hours a week for PMs.', { h: num(d.crew) }))}</p>
      <ul class="bd-ahead">${A.map((x, i) => { const o = d.crew && x.hours > d.crew; return `<li><span class="when">${esc(i ? T('{a} to {b}', { a: dstr(x.from), b: dstr(x.to) }) : T('Next 7 days'))}</span><span class="track"><i class="pm" style="width:${pc(o ? d.crew : x.hours)}%"></i>${o ? `<i class="late" style="width:${pc(x.hours - d.crew)}%"></i>` : ''}<em>${esc(W() ? W().mins(x.min) : num(x.hours) + ' h')}</em>${d.crew ? `<u style="left:calc((100% - 96px) * ${(d.crew / max).toFixed(3)})"></u>` : ''}</span><span class="cnt">${esc(x.n === 1 ? T('1 PM') : T('{n} PMs', { n: x.n }))}</span></li>`; }).join('')}</ul>
      ${d.crew ? `<p class="bd-cap"><u></u>${te('Crew has {h} hours a week', { h: num(d.crew) })}</p>` : ''}
      ${open ? `<p class="bd-hint">${esc(open === 1 ? T('1 open job is not counted here.') : T('{n} open jobs are not counted here.', { n: open }))}</p>` : ''}
      <div class="row"><button class="btn btn-sm" type="button" data-crew>${te(d.crew ? 'Change crew hours' : 'Add crew hours')}</button>${over.length ? `<a class="btn btn-sm" href="#pms">${te('Move some PMs')}</a>` : ''}</div>${over.length && !d.downIds.length ? aceRow({ load: true }, { tone: 'quiet' }) : ''}`;
  }

  // ---------- sheets ----------
  async function crewHours(d) {
    const v = await UI.prompt(T('Crew hours for PMs'), T('Hours a week, all people together'), d.crew || ''); if (v == null) return;
    const n = Number(String(v).replace(',', '.')); if (v.trim() !== '' && !(n >= 0 && n <= 10000)) return void UI.toast(T('Type the hours as a number, like 12.'));
    S.updateSite(d.site.id, Object.assign({ crewHours: n || null }, d.site.crew && n ? { crew: Object.assign({}, d.site.crew, { hours: n / (d.site.crew.people || 1) }) } : {})); App.refresh();
  }
  function costSheet(d) {
    const rank = new Map(d.risk.map((x, i) => [x.machine.id, i])), ms = d.site.machines.slice().sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 999) - (rank.has(b.id) ? rank.get(b.id) : 999) || a.name.localeCompare(b.name));
    const sh = UI.sheet(T('What a stop costs'), `<form class="bd-cost"><p>${te('Dollars lost for each hour a machine is stopped. Fill in only the ones you know. The board adds up only the machines that are down. For the rest it says what an hour would cost if they stop.')}</p>
      ${ms.map(m => `<div class="r"><label for="dc-${esc(m.id)}">${esc(m.name)}</label><span>$<input id="dc-${esc(m.id)}" data-m="${esc(m.id)}" inputmode="decimal" autocomplete="off" value="${m.downCost ? esc(m.downCost) : ''}"></span></div>`).join('')}
      <button class="btn btn-primary btn-block" type="submit">${te('Save')}</button></form>`);
    sh.querySelector('form').onsubmit = e => { e.preventDefault(); let bad = null;
      const vals = [...sh.querySelectorAll('[data-m]')].map(i => { const t = i.value.replace(/[$,\s]/g, ''), n = Number(t); if (t && !(n >= 0 && isFinite(n))) bad = bad || i; return [i.dataset.m, n > 0 ? n : null]; });
      if (bad) { bad.focus(); return void UI.toast(T('Type dollars as a number, like 500.')); }
      vals.forEach(([id, n]) => { const m = S.machine(id); if (m && (m.downCost || null) !== n) S.updateMachine(id, { downCost: n }); }); UI.close(); App.refresh(); };
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const a = document.createElement('textarea'); a.value = text; a.setAttribute('readonly', ''); a.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; (document.querySelector('.ace-sheet') || document.body).append(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (er) {} a.remove(); return ok; }
  }
  // The PDF gets the plant's name and the day in its file name.
  function printPage(w) {
    const was = document.title, back = () => { document.title = was; window.removeEventListener('afterprint', back); };
    document.title = (w.plant + ' maintenance ' + C.today()).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' '); window.addEventListener('afterprint', back); window.print(); setTimeout(back, 4000);
  }
  // One sheet of paper, always: a long week is made a little smaller instead of running onto a second page.
  function fitPaper() {
    const p = document.querySelector('.view-board > .wk-paper'); if (!p) return; p.style.zoom = p.style.width = '';
    const c = p.cloneNode(true); document.body.append(c); const tall = z => { c.style.cssText = `display:block;position:absolute;left:-9999px;top:0;width:${Math.round(740 / z)}px`; return c.scrollHeight * z; };
    let z = 1; while (z > .6 && tall(z) > 975) z -= .02; c.remove(); if (z < 1) { p.style.zoom = z.toFixed(2); p.style.width = Math.round(740 / z) + 'px'; }
  }
  window.addEventListener('beforeprint', fitPaper);
  function weeklySheet(d) {
    const w = weekly(d), priv = !!window.ACE_PRIVATE, sh = UI.sheet(T('Weekly page'), `<p>${te(priv ? 'One page for the owner or plant manager. Copy it into an email or a message.' : 'One page for the owner or plant manager. Print it, save it as a PDF, or copy the words into an email.')}</p>
      <div class="row">${priv ? '' : `<button class="btn btn-primary grow" type="button" data-print>${te('Print or save as PDF')}</button>`}<button class="btn${priv ? ' btn-primary' : ''} grow" type="button" data-copy>${te('Copy summary text')}</button></div><div class="wk wk-preview">${weeklyHtml(w)}</div>`);
    sh.classList.add('bd-widesheet'); const p = sh.querySelector('[data-print]'); if (p) p.onclick = () => { UI.close(); printPage(w); };
    sh.querySelector('[data-copy]').onclick = async () => { const ok = await copy(weeklyText(w)); UI.toast(T(ok ? 'Copied. Paste it into your email.' : 'This browser blocked the copy. Select the text on the page instead.')); };
  }

  // ---------- one decision on one finding: fix it, ask Ace, or watch it ----------
  function decideSheet(d, id) {
    const m = S.machine(id), A = W(); if (!m || !A) return Promise.resolve(null);
    const c = S.condition(m), P = d.plan.get(id) || planOf(d.site, m, c, d.asks), mine = P.job && !P.watch ? P.job : null, others = (d.site.wos || []).filter(w => w.machineId === id && w.kind === 'fix' && w.status !== 'done' && w !== mine);
    const days = [[plus(0), 'Today'], [plus(1), 'Tomorrow'], [plus(7), 'In a week'], [plus(14), 'In 2 weeks'], ['+', 'Pick a day']], again = c.n >= 5 ? [[plus(1), 'Tomorrow'], [plus(3), 'In 3 days'], [plus(7), 'In a week'], ['+', 'Pick a day']] : c.n === 4 ? [[plus(3), 'In 3 days'], [plus(7), 'In a week'], [plus(14), 'In 2 weeks'], ['+', 'Pick a day']] : [[plus(7), 'In a week'], [plus(14), 'In 2 weeks'], [plus(30), 'In a month'], ['+', 'Pick a day']];
    const when = (g, label, list, on) => `<div class="field"><span class="label" id="bdw-${g}">${te(label)}</span><div class="chips" role="group" aria-labelledby="bdw-${g}">${list.map((x, i) => `<button type="button" class="chip" data-g="${g}" data-v="${x[0]}" aria-pressed="${i === on}">${te(x[1])}</button>`).join('')}</div><input class="wk-whonew" type="date" data-day="${g}" min="${plus(0)}" hidden aria-label="${te(label)}"></div>`;
    const why = [clean(T(c.text), 220)].filter(Boolean), tags = facts(m, d).concat(costLine(m, false) || []), start = mine && mine.due ? -1 : c.n >= 5 ? 1 : 2, own = ownerLine(P);
    return A.ask(T('What happens with {name}?', { name: m.name }), `<div class="bd-dec"><div class="bd-dec-top"><span class="bd-art">${App.thumb(m, 72)}</span><div class="grow">${App.condBadge(c)}<p>${esc(why.join(' '))}</p>${tags.length ? `<p class="bd-why">${esc(tags.join(' · '))}</p>` : ''}${own ? `<p class="bd-own">${ic('user')}${esc(own)}</p>` : ''}</div></div>
      <div class="wk-pick three" role="group" aria-label="${te('What happens next')}">${[['fix', "We'll fix it"], ['ace', 'Ask Ace'], ['watch', 'Watch it']].map((x, i) => `<button type="button" class="wk-opt" data-g="path" data-v="${x[0]}" aria-pressed="${!i}">${te(x[1])}</button>`).join('')}</div>
      <form data-p="fix">${others.length && !mine ? `<div class="field"><span class="label" id="bdJob">${te('Which job is it?')}</span><div class="chips" role="group" aria-labelledby="bdJob"><button type="button" class="chip" data-g="job" data-v="" aria-pressed="true">${te('A new job')}</button>${others.slice(0, 3).map(w => `<button type="button" class="chip" data-g="job" data-v="${esc(w.id)}" aria-pressed="false">${esc(T('Job {n}: {title}', { n: w.no, title: T(w.title) }))}</button>`).join('')}</div></div>` : ''}
        ${A.who(mine ? mine.who : '', T('Who does it?'), T('No name yet'))}${when('by', 'Done by', (mine && mine.due ? [[mine.due, dday(mine.due)]] : []).concat(days), mine && mine.due ? 0 : start)}<p class="hint">${te('It stays on the board until it has a name and a date.')}</p><button class="btn btn-primary btn-block big" type="submit">${te(mine ? 'Save' : 'Put it on the list')}</button></form>
      <div data-p="ace" hidden><p>${te('Ace gets the reading, the nameplate and the past repairs. You read it over before you send it.')}</p><a class="btn btn-primary btn-block big" href="${mine ? App.link('ace', mine.id) : App.link('askace', id)}">${te('Ask Ace')}</a></div>
      <form data-p="watch" hidden><p>${te(c.n >= 5 ? 'This one is at the top of the scale. If you watch it, look again soon.' : 'Fine, as long as someone looks again on a set day.')}</p>${when('re', 'Check it again', again, c.n >= 5 ? 0 : 1)}${A.who('', T('Who checks it?'), T('No name yet')).replace(/wkWhoL/g, 'wkWhoL2')}<button class="btn btn-primary btn-block big" type="submit">${te('Set the recheck')}</button></form></div>`, (sh, fin) => {
      const panes = [...sh.querySelectorAll('[data-p]')], pane = k => panes.find(p => p.dataset.p === k);
      A.group(sh, 'path', v => panes.forEach(p => { p.hidden = p.dataset.p !== v; }));
      ['fix', 'watch'].forEach(k => { const p = pane(k); A.bindWho(p); A.group(p, 'job'); const g = k === 'fix' ? 'by' : 're', day = p.querySelector('[data-day]'); A.group(p, g, v => { day.hidden = v !== '+'; if (v === '+') day.focus(); });
        p.onsubmit = e => { e.preventDefault(); const v = A.chosen(p, g); fin({ path: k, who: A.whoValue(p), due: v === '+' ? (C.isYmd(day.value) ? day.value : '') : v || '', job: A.chosen(p, 'job') || '' }); }; });
      pane('ace').querySelector('a').onclick = () => fin(null);
    }).then(async r => {
      if (!r) return null; const me = App.who ? await App.who() : C.me(); let w;
      if (r.path === 'fix') {
        const link = r.job && C.job(r.job); w = link || mine;
        if (w) { if (link && C.linkFinding) C.linkFinding(w.id); C.updateJob(w.id, Object.assign({ who: r.who, due: r.due }, w.status === 'new' ? { status: 'open' } : {})); } else w = C.jobFromFinding(id, { who: r.who, due: r.due, by: me });
        if (P.watch) C.removeJob(P.job.id);   // the recheck is replaced by the repair
        UI.toast(r.who && r.due ? T('{who} has it, by {day}', { who: r.who, day: dday(r.due) }) : T('On the list. It still needs a name and a date'));
      } else {
        if (P.watch) C.removeJob(P.job.id);
        w = C.addJob({ kind: 'pm', title: T('Check {name} again', { name: m.name }), machineId: id, who: r.who, due: r.due || plus(7), by: me, from: { tool: c.tool, t: c.t, level: c.n, text: c.text }, steps: [T('Take the same reading at the same spot'), T('Listen for new noise'), T('Look for leaks, smoke and loose parts')] });
        C.updateJob(w.id, { watch: { t: Date.now(), level: c.n, by: me } });
        UI.toast(r.who ? T('{who} checks it again {day}', { who: r.who, day: dday(w.due) }) : T('Recheck set for {day}. It still needs a name', { day: dday(w.due) }));
      }
      App.refresh(); return w;
    });
  }

  // ---------- looks ----------
  App.css('board', `
.ace-main.wide:has(.view-board) { max-width: 1180px; }
.view-board h2 { font-size: 1.15rem; margin: 0; }
.bd-top { display: grid; gap: 14px; margin: 2px 2px 20px; }
.bd-top time { display: block; margin-bottom: 4px; color: var(--ink-2); font-weight: 650; }
.bd-top h1 { margin: 0; font-size: clamp(1.75rem, 1.2rem + 2vw, 2.35rem); font-weight: 820; letter-spacing: -.028em; line-height: 1.1; text-wrap: balance; overflow-wrap: anywhere; } .bd-top h1:focus { outline: none; }
.bd-first { display: grid; gap: 10px; } .bd-first p { margin: 0; font-size: 1.05rem; font-weight: 650; color: var(--ink-2); }
.bd-grid { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
.bd-panel { background: var(--surface); border-radius: 20px; box-shadow: var(--shadow); padding: 16px; min-width: 0; }
.bd-panel-top { display: flex; align-items: center; gap: 8px; min-height: 48px; margin: -6px 0 2px; } .bd-panel-top h2 { flex: 1; }
.bd-link { display: inline-flex; align-items: center; min-height: 48px; padding: 0 2px; border: 0; background: none; color: var(--ink-2); font: 650 .92rem var(--font); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }

.bd-risks { list-style: none; margin: 0; padding: 0; }
.bd-risk { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 12px 0; } .bd-risk + .bd-risk { border-top: 1px solid var(--line); } .bd-risk[hidden] { display: none; }
.bd-risk-main { display: flex; gap: 12px; align-items: center; color: inherit; text-decoration: none; border-radius: 12px; min-height: 48px; }
.bd-art { flex: none; width: 60px; height: 60px; display: grid; place-items: center; } .bd-art:empty { display: none; } .bd-art svg { width: 100%; height: 100%; }
.bd-name { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; } .bd-name b { font-size: 1.08rem; line-height: 1.2; overflow-wrap: anywhere; } .bd-name em { font-style: normal; font-weight: 750; font-size: .88rem; color: var(--ink-2); }
.bd-txt, .bd-why, .bd-money { display: block; font-size: .92rem; line-height: 1.35; margin-top: 2px; overflow-wrap: anywhere; } .bd-txt { color: var(--ink); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; } .bd-why { color: var(--muted); } .bd-money { font-weight: 750; }
.bd-do { display: flex; gap: 8px; } .bd-do .btn { flex: 1; } .bd-ace { grid-column: 1 / -1; } .bd-ace > * { margin: 0; } .bd-ace .btn { white-space: nowrap; padding: 0 14px; }
.bd-name em.hot { padding: 1px 9px; border-radius: 999px; background: var(--ace-red); color: #fff; } .bd-own { display: flex; align-items: center; gap: 6px; margin-top: 3px; font-size: .92rem; font-weight: 650; color: var(--ink-2); } .bd-own .ic { width: 16px; height: 16px; flex: none; } .bd-hint { color: var(--muted); font-size: .92rem; margin: 10px 0; }

.bd-lamp { flex: none; display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: radial-gradient(circle at 34% 28%, rgba(255,255,255,.75), transparent 38%), var(--c); box-shadow: inset 0 -1px 2px rgba(0,0,0,.35); --c: var(--lv0); }
.bd-lamp.l1 { --c: var(--lv1); } .bd-lamp.l2 { --c: var(--lv2); } .bd-lamp.l3 { --c: var(--lv3); } .bd-lamp.l4 { --c: var(--lv4); } .bd-lamp.l5 { --c: var(--lv5); } .bd-lamp.l6 { --c: var(--lv5); box-shadow: 0 0 0 2px var(--steel), 0 0 0 4px #fff; margin: 0 4px 0 3px; }

/* the wall: an annunciator panel. Quiet green glass when all is well, lit windows where it is not. */
.bd-wall { background: radial-gradient(120% 90% at 0 0, var(--steel-3), transparent 60%), linear-gradient(160deg, var(--steel-2), var(--steel) 70%); color: var(--steel-ink); border-radius: 20px; padding: 16px; box-shadow: inset 1px 1px 0 rgba(255,255,255,.14), 0 1px 2px rgba(0,0,0,.2), 0 14px 30px -14px rgba(0,0,0,.5); display: flex; flex-direction: column; min-width: 0; }
.bd-wall h2 { color: var(--steel-ink); } .bd-wall-top { display: flex; min-height: 36px; align-items: center; margin-bottom: 6px; }
.bd-areas { --cols: 2; display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); gap: 14px 8px; grid-auto-flow: dense; flex: 1; }
.bd-area { --s: min(var(--n), var(--cols)); grid-column: span var(--s); min-width: 0; display: flex; flex-direction: column; } .bd-area h3 { margin: 0 0 5px 2px; font-size: .88rem; font-weight: 700; letter-spacing: 0; color: var(--steel-muted); line-height: 1.25; overflow-wrap: break-word; }
.bd-tiles { display: grid; grid-template-columns: repeat(var(--s), minmax(0, 1fr)); gap: 8px; flex: 1; }
.bd-tile { --c: var(--lv0); position: relative; display: flex; flex-direction: column; min-height: 84px; padding: 9px 10px 8px; border-radius: 9px; text-decoration: none; color: #fff; overflow: hidden; -webkit-tap-highlight-color: transparent;
  background: linear-gradient(165deg, color-mix(in srgb, var(--g) 92%, #fff), var(--g) 34%, color-mix(in srgb, var(--g) 82%, #000)); box-shadow: 0 0 0 2px #110F0F, inset 1px 1px 0 2px rgba(255,255,255,.2), inset -1px -1px 0 2px rgba(0,0,0,.28); }
.bd-tile b { font-size: .92rem; line-height: 1.18; font-weight: 720; overflow-wrap: break-word; hyphens: auto; } .bd-tile > span:not(.bd-late) { margin-top: auto; font-size: .84rem; font-weight: 800; }
.bd-tile.l0 { --g: #413C3C; box-shadow: 0 0 0 2px #110F0F, inset 0 0 0 1px rgba(255,255,255,.16); } .bd-tile.l1 { --g: color-mix(in srgb, var(--lv1) 46%, #1B2119); } .bd-tile.l2 { --g: color-mix(in srgb, var(--lv2) 42%, #1F2416); }
.bd-tile.l3 { --g: var(--lv3); --c: var(--lv3); color: #2b1d00; } .bd-tile.l4 { --g: var(--lv4); --c: var(--lv4); } .bd-tile.l5, .bd-tile.l6 { --g: var(--lv5); --c: var(--lv5); }
.bd-tile.l3, .bd-tile.l4, .bd-tile.l5, .bd-tile.l6 { background: linear-gradient(165deg, color-mix(in srgb, var(--g) 97%, #fff), var(--g) 40%, color-mix(in srgb, var(--g) 90%, #000)); box-shadow: 0 0 0 2px #110F0F, inset 1px 1px 0 2px rgba(255,255,255,.45), inset -1px -1px 0 2px rgba(0,0,0,.2), 0 0 26px 2px color-mix(in srgb, var(--c) 62%, transparent); z-index: 1; }
.bd-tile .bd-late { display: flex; align-items: center; gap: 5px; margin: auto -10px -8px; padding: 4px 10px 5px; background: #fff; color: #17181A; font-size: .8rem; font-weight: 800; line-height: 1.15; } .bd-tile > span:not(.bd-late):not(:empty) + .bd-late { margin-top: 5px; } .bd-tile > span:empty { display: none; }
.bd-late .ic { width: 15px; height: 15px; stroke-width: 2.6; }
.bd-tile:focus-visible { outline: 3px solid #fff; outline-offset: 3px; } .bd-tile:active { transform: scale(.975); }
@media (hover: hover) { .bd-tile { transition: transform .12s, filter .12s; } .bd-tile:hover { filter: brightness(1.12); transform: translateY(-1px); } }
.bd-tile.l6 { box-shadow: 0 0 0 2px #110F0F, inset 0 0 0 3px #fff, 0 0 26px 2px color-mix(in srgb, var(--c) 62%, transparent); padding: 11px 12px 10px; } .bd-tile.down > span:not(.bd-late)::before { content: ''; display: inline-block; width: 9px; height: 9px; margin-right: 6px; border-radius: 50%; background: #fff; animation: bd-flash 1.1s steps(2, jump-none) infinite; }
@keyframes bd-ring { to { box-shadow: 0 0 0 2px #110F0F, inset 0 0 0 4px #fff; } }
@keyframes bd-flash { to { opacity: .15; } }
.bd-areas.many { --cols: 5; gap: 12px 6px; } .many .bd-area { --s: max(2, min(var(--n), var(--cols))); } .many .bd-tiles { gap: 6px; }  .many .bd-tile { min-height: 48px; padding: 6px 5px 6px 6px; justify-content: flex-end; } .many .bd-tile.down { animation: bd-ring 1.1s steps(2, jump-none) infinite; } .many .bd-tile b { font-size: .8rem; letter-spacing: -.02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; hyphens: none; } .many .bd-late { position: absolute; top: 4px; right: 4px; margin: 0 !important; padding: 1px; border-radius: 50%; } .many .bd-late .ic { width: 13px; height: 13px; }
.bd-key { list-style: none; display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 14px 0 0; padding: 0; font-size: .9rem; color: var(--steel-muted); } .bd-key li { display: flex; align-items: center; gap: 6px; } .bd-key b { color: var(--steel-ink); font-size: 1rem; } .bd-key .ic { width: 16px; height: 16px; color: #fff; }
.bd-wake .bd-tile { animation: bd-lamptest .5s calc(var(--i) * 18ms) both cubic-bezier(.3,.7,.3,1); } @keyframes bd-lamptest { from { filter: brightness(.25) saturate(.4); } 45% { filter: brightness(1.7); } to { filter: none; } }

.bd-nums { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; background: var(--surface); border-radius: 20px; box-shadow: var(--shadow); overflow: hidden; }
.bd-nums li { min-width: 0; border-top: 1px solid var(--line); } .bd-nums li:first-child { grid-column: 1 / -1; border-top: 0; } .bd-nums li:nth-child(odd):not(:first-child) { border-left: 1px solid var(--line); }
.bd-nums button { width: 100%; height: 100%; min-height: 96px; padding: 13px 16px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; display: flex; flex-direction: column; } .bd-nums button:focus-visible { outline-offset: -4px; border-radius: 16px; }
@media (hover: hover) { .bd-nums button:hover { background: var(--surface-2); } }
.bd-label { font-weight: 700; font-size: .95rem; color: var(--ink-2); } .bd-big { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 42px; } .bd-big b { font-size: 2.15rem; line-height: 1.15; font-weight: 820; letter-spacing: -.03em; font-variant-numeric: tabular-nums; } .bd-big b.na { font-size: 1.1rem; letter-spacing: -.01em; }
.bd-nums small { color: var(--muted); font-size: .88rem; line-height: 1.3; overflow-wrap: anywhere; }
.bd-spark { width: 104px; height: 34px; flex: none; } .bd-spark polyline { fill: none; stroke: var(--ink); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; } .bd-spark .base { stroke: var(--line-2); stroke-width: 1; } .bd-spark circle { fill: var(--ink); stroke: var(--surface); stroke-width: 2; }

.bd-legend { list-style: none; display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 8px 0 12px; padding: 0; font-size: .9rem; color: var(--ink-2); } .bd-legend li { display: flex; align-items: center; gap: 7px; } .k { width: 12px; height: 12px; border-radius: 3px; }
.view-board { --bar: var(--ink); } .view-board .pm { background: var(--bar); } .view-board i.late { background: var(--lv4); } .view-board .fix { background: var(--control-line); }
@media (prefers-color-scheme: dark) { .view-board { --bar: var(--ink-2); } }
.bd-weeks { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); } .bd-weeks button { padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; border-radius: 10px; min-width: 0; } .bd-weeks button.on { background: var(--surface-2); }
.bd-weeks .up, .bd-weeks .dn { display: flex; flex-direction: column; align-items: center; gap: 2px; } .bd-weeks .up { height: calc(var(--up) + 26px); justify-content: flex-end; border-bottom: 1px solid var(--control-line); padding-bottom: 1px; } .bd-weeks .dn { height: calc(var(--dn) + 6px); padding-top: 1px; }
.bd-weeks i { width: min(24px, 62%); } .bd-weeks .up i:first-of-type { border-radius: 4px 4px 0 0; } .bd-weeks .dn i { border-radius: 0 0 4px 4px; } .bd-weeks em { font-style: normal; font-weight: 800; font-size: .9rem; line-height: 1.2; }
.bd-weeks small { display: block; padding: 2px 0 5px; font-size: .78rem; color: var(--ink-2); white-space: nowrap; }
.bd-read { margin: 8px 0 4px; font-weight: 650; min-height: 1.45em; }
.bd-table summary { min-height: 48px; display: flex; align-items: center; color: var(--ink-2); font-weight: 650; font-size: .92rem; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; } .bd-table table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; } .bd-table th, .bd-table td { padding: 6px 4px; text-align: right; border-bottom: 1px solid var(--line); font-size: .92rem; } .bd-table th:first-child { text-align: left; }
.bd-ghost { display: flex; align-items: flex-end; gap: 14px; height: 176px; margin: 14px 0 6px; border-bottom: 1px solid var(--line-2); } .bd-ghost i { flex: 1; max-width: 24px; border-radius: 4px 4px 0 0; background: var(--line); }
.bd-say { margin: 6px 0 14px; color: var(--ink-2); } .bd-ahead { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.bd-ahead li { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; } .bd-ahead .when { font-weight: 650; font-size: .92rem; } .bd-ahead .cnt { font-size: .9rem; color: var(--muted); grid-column: 2; grid-row: 1; }
.bd-ahead .track { position: relative; grid-column: 1 / -1; display: flex; align-items: center; gap: 2px; height: 34px; padding-right: 96px; } .bd-ahead .track i { height: 18px; flex: none; } .bd-ahead .track i:last-of-type { border-radius: 0 4px 4px 0; } .bd-ahead .track em { font-style: normal; font-weight: 800; font-size: .92rem; padding: 1px 5px; white-space: nowrap; background: var(--surface); position: relative; z-index: 1; }
.bd-ahead .track::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 1px; background: var(--control-line); } .bd-ahead  u { position: absolute; top: -2px; bottom: -2px; margin-left: -1px; border-left: 2px dashed var(--ink-2); }
.bd-cap { display: flex; align-items: center; gap: 8px; margin: 10px 0 0; font-weight: 650; font-size: .92rem; color: var(--ink-2); } .bd-cap u { height: 18px; border-left: 2px dashed var(--ink-2); }
.bd-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; } .bd-foot p { margin: 0; flex: 1 1 260px; color: var(--ink-2); } .bd-foot h2 { margin-bottom: 2px; }
.bd-def p { margin-bottom: 12px; } .bd-cmp { font-size: 1.1rem; } .bd-def .list { margin-bottom: 14px; }
.bd-cost .r { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; } .bd-cost label { flex: 1; margin: 0; font-size: 1rem; color: var(--ink); } .bd-cost span { display: flex; align-items: center; gap: 6px; font-weight: 700; } .bd-cost input { width: 116px; text-align: right; } .bd-cost .btn { margin-top: 12px; }

.bd-val { padding: 2px 6px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 28px; } .bd-val p { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; margin: 0; } .bd-val p:first-child:not(.src) { font-size: 1.08rem; font-weight: 550; } .bd-val p:first-child .ic { color: #fff; background: var(--ok); border-radius: 50%; padding: 4px; width: 26px; height: 26px; flex: none; stroke-width: 3; } .bd-val p > span { flex: 0 1 auto; min-width: 0; } .bd-val .src { color: var(--muted); font-size: .92rem; } @media (max-width: 559px) { .bd-val p > span { flex: 1; } }
.bd-half { display: grid; gap: 14px; }
.bd-bare { display: flex; flex-wrap: wrap; gap: 0 18px; margin: 4px 0 0; padding: 4px 0 0; border-top: 1px solid var(--line); } .bd-bare .bd-link { color: var(--ink-2); }
.bd-dec-top { display: flex; gap: 12px; align-items: flex-start; margin-bottom: 14px; } .bd-dec-top p { margin: 6px 0 0; } .bd-dec-top .bd-why { margin-top: 4px; } .bd-dec [data-p] { margin-top: 18px; } .bd-dec .hint { margin: -4px 0 14px; font-size: .92rem; } .bd-dec .wk-opt { font-size: 1.02rem; font-weight: 800; }
.ace-app .bd-widesheet, .bd-widesheet { max-width: 860px; }

.wk { --ink: #17181A; --ink-2: #45474B; --muted: #5F6166; --line: #DADBDE; --line-2: #CDCFD3; background: #fff; color: var(--ink); font-size: .92rem; line-height: 1.38; print-color-adjust: exact; -webkit-print-color-adjust: exact; } .wk-preview { margin-top: 14px; border-radius: 4px; box-shadow: 0 0 0 1px var(--line-2), 0 8px 22px rgba(0,0,0,.14); overflow: hidden; }
.wk-mast { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 4px 20px; padding: 16px 20px 14px; background: linear-gradient(120deg, #433E3E, #201D1D 62%); color: #fff; border-bottom: 5px solid #BF1E2E; } .wk .wk-mast h2 { margin: 0; font-size: 1.7rem; line-height: 1.1; font-weight: 820; letter-spacing: -.025em; color: #fff; overflow-wrap: anywhere; } .wk-mast p { margin: 3px 0 0; color: #D8D4D4; font-weight: 600; } .wk-mast .wk-dates { white-space: nowrap; }
.wk-head { margin: 16px 20px 14px; font-size: 1.36rem; font-weight: 800; line-height: 1.22; letter-spacing: -.015em; text-wrap: balance; }
.wk-facts { display: grid; grid-template-columns: repeat(2, 1fr); margin: 0 20px 16px; border: solid var(--ink); border-width: 2px 0 1px; } .wk-facts > div { padding: 9px 10px 8px 0; min-width: 0; } .wk-facts dt { font-size: .82rem; line-height: 1.2; color: var(--ink-2); font-weight: 650; } .wk-facts dd { margin: 0; font-size: 1.75rem; line-height: 1.15; font-weight: 820; letter-spacing: -.025em; font-variant-numeric: tabular-nums; } .wk-facts dd.na { font-size: .98rem; letter-spacing: 0; line-height: 2; } .wk-facts dd.sub { font-size: .82rem; line-height: 1.25; font-weight: 500; letter-spacing: 0; color: var(--muted); }
.wk section { break-inside: avoid; } .wk h3 { margin: 0 0 4px; font-size: 1.04rem; font-weight: 800; letter-spacing: -.01em; } .wk h3 small { margin-left: 10px; font-size: .92rem; font-weight: 700; color: #A31825; }
.wk-dec { margin: 0 20px 16px; } .wk-dec table { width: 100%; border-collapse: collapse; table-layout: fixed; } .wk-dec th { padding: 3px 10px 4px 0; text-align: left; font-size: .82rem; font-weight: 650; color: var(--ink-2); border-bottom: 1px solid var(--ink); } .wk-dec td { padding: 8px 10px 8px 0; vertical-align: top; border-bottom: 1px solid var(--line); overflow-wrap: break-word; }
.wk-dec th:nth-child(1) { width: 23%; } .wk-dec th:nth-child(3) { width: 14%; } .wk-dec th:nth-child(4) { width: 15%; } .wk-dec td b { display: block; font-size: .98rem; line-height: 1.22; } .wk-dec td span { color: var(--ink-2); } .wk-dec td strong { font-weight: 800; } .wk-dec td.nil { color: var(--ink-2); font-style: italic; }
.wk-tag { display: inline-block; margin-top: 4px; padding: 1px 8px; border-radius: 4px; font-style: normal; font-size: .78rem; line-height: 1.45; font-weight: 800; background: #E9E9EB; color: #17181A; } .wk-tag.l5, .wk-tag.down { background: #BF1E2E; color: #fff; } .wk-tag.l4 { background: #C64500; color: #fff; } .wk-tag.l3 { background: #E8A100; color: #2b1d00; }
.wk-more2, .wk li.more { margin: 5px 0 0; color: var(--ink-2); font-weight: 650; } .wk-two { display: grid; gap: 14px 30px; align-items: start; margin: 0 20px 16px; } .wk ul { margin: 0; padding: 0; list-style: none; } .wk-two li { position: relative; margin: 0 0 4px; padding-left: 13px; overflow-wrap: anywhere; } .wk-two li::before { content: ''; position: absolute; left: 1px; top: .56em; width: 5px; height: 5px; border-radius: 1px; background: #8A8484; } .wk-two li.more::before { display: none; } .wk-two > div { display: grid; gap: 14px; min-width: 0; } .wk-two section { border-top: 1px solid var(--ink); padding-top: 7px; } .wk-two section p { margin: 0 0 5px; }
.wk-foot { display: flex; gap: 6px 24px; justify-content: space-between; align-items: flex-end; margin: 0 20px; padding: 9px 0 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: .82rem; } .wk-foot b { color: var(--ink-2); white-space: nowrap; text-align: right; } .wk-foot b small { display: block; font-size: inherit; font-weight: 500; } @media (max-width: 639px) { .wk-foot { flex-wrap: wrap; } .wk-foot b { text-align: left; } }
@media (min-width: 640px) { .wk-facts { grid-template-columns: 1.25fr 1fr 1fr 1fr 1fr; } .wk-facts > div + div { padding-left: 12px; border-left: 1px solid var(--line); } .wk-two { grid-template-columns: 1fr 1fr; } }
@media (max-width: 639px) { .wk-dec thead { display: none; } .wk-dec tr { display: grid; grid-template-columns: auto 1fr; gap: 3px 14px; padding: 10px 0; border-bottom: 1px solid var(--line); } .wk-dec td { padding: 0; border: 0; } .wk-dec td:nth-child(-n+2) { grid-column: 1 / -1; } .wk-dec td:nth-child(n+3) { grid-column: 1 / -1; font-weight: 650; } .wk-dec td[data-l]::before { content: attr(data-l) ': '; font-weight: 500; font-style: normal; color: var(--ink-2); } }
.view-board > .wk { display: none; }
.wk-paper { width: 740px; font-size: 12.6px; } .wk-paper .wk-mast { border-radius: 3px 3px 0 0; } .wk-paper .wk-facts { grid-template-columns: 1.25fr 1fr 1fr 1fr 1fr; } .wk-paper .wk-facts > div + div { padding-left: 12px; border-left: 1px solid var(--line); } .wk-paper .wk-two { grid-template-columns: 1fr 1fr; } .wk-paper .wk-head { margin: 12px 4px 10px; } .wk-paper .wk-facts, .wk-paper .wk-dec, .wk-paper .wk-two, .wk-paper .wk-foot { margin-left: 4px; margin-right: 4px; } .wk-paper .wk-dec { margin-bottom: 12px; } .wk-paper .wk-dec td { padding-top: 5px; padding-bottom: 5px; } .wk-paper .wk-foot { padding-bottom: 0; }
@media print { @page { size: letter; margin: 9mm 10mm; } html, body { background: #fff !important; } .view-board > * { display: none !important; } .view-board > .wk { display: block !important; } .ace-scrim, .ace-toast, .ace-live, .skip-link, .ace-header, .ace-nav, .ace-update { display: none !important; } .ace-app, .ace-main, .ace-main.wide:has(.view-board) { max-width: none; padding: 0 !important; margin: 0 !important; min-height: 0; } }

@media (max-width: 559px) { .bd-weeks button:nth-child(odd) small { visibility: hidden; } .bd-weeks small { margin: 0 -8px; } }
@media (min-width: 560px) { .bd-risk { grid-template-columns: minmax(0, 1fr) auto; align-items: center; } .bd-do { flex-direction: column; } .bd-do .btn { min-width: 132px; flex: none; } .bd-areas { --cols: 4; } .bd-areas.many { --cols: 8; } .bd-first { grid-template-columns: auto 1fr; align-items: center; } }
@media (min-width: 900px) {
  .bd-top { grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 14px 28px; margin: -4px 2px 14px; } .bd-first { grid-template-columns: auto; justify-items: end; gap: 8px; } .bd-first p { text-align: right; max-width: 27rem; }
  .bd-grid { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); } .bd-full { grid-column: 1 / -1; } .bd-half { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 14px; }
  .bd-areas:not(.many) { flex: 0 0 auto; } .bd-areas:not(.many) .bd-tile { min-height: 108px; } .bd-areas:not(.many) + .bd-key { margin-top: auto; padding-top: 12px; } .bd-riskp.many { align-self: start; position: sticky; top: calc(var(--header-h) + 14px); }
  .bd-areas { --cols: 5; } .bd-area h3 { font-size: .84rem; letter-spacing: -.012em; } .bd-areas.many { --cols: 10; }
  .bd-panel, .bd-wall { padding: 13px 16px; } .bd-panel-top { min-height: 40px; margin: -5px 0 0; } .bd-panel-top .bd-link { min-height: 40px; } .bd-riskp { padding-bottom: 4px; } .bd-risk { padding: 9px 0; } .bd-key { margin-top: 12px; }
  .bd-nums { grid-template-columns: 1.55fr 1fr 1fr 1.1fr 1.15fr; } .bd-nums li, .bd-nums li:first-child { grid-column: auto; border-top: 0; } .bd-nums li + li { border-left: 1px solid var(--line) !important; }
  .bd-nums button { min-height: 98px; padding: 9px 14px; }
}
@media (min-width: 900px) and (max-width: 1199px) { .bd-risk { grid-template-columns: minmax(0, 1fr); } .bd-do { flex-direction: row; } .bd-do .btn { flex: none; } .bd-areas { --cols: 4; } }
@media (min-width: 1500px) { .ace-main.wide:has(.view-board) { max-width: 1620px; } .bd-tile { min-height: 108px; } .bd-tile b { font-size: 1.1rem; } .bd-top h1 { font-size: 2.9rem; } .bd-big b { font-size: 2.8rem; } .bd-name b { font-size: 1.25rem; } .bd-txt, .bd-why, .bd-money, .bd-key { font-size: 1.05rem; } .bd-art { width: 76px; height: 76px; } .bd-area h3, .bd-tile > span:not(.bd-late), .bd-tile .bd-late { font-size: 1rem; } }
@media (forced-colors: active) { .bd-tile, .bd-lamp, .wk-tag, .bd-weeks i, .bd-ahead i, .k { forced-color-adjust: none; } .bd-tile { border: 1px solid CanvasText; } }
`);

  // ---------- the screen ----------
  let woke = false;
  App.view('board', { tab: 'board', title: 'Board', wide: true, render(el) {
    const d = calc(), f = first(d), n = d.site.machines.length, go = btn(f, 'btn-primary');
    const top = `<div class="bd-top"><div><time datetime="${C.today()}">${esc(dstr(Date.now(), { weekday: 'long', month: 'long', day: 'numeric' }))}</time><h1>${esc(headline(d))}</h1></div><div class="bd-first"><p>${esc(f.text)}</p>${go}</div></div>`;
    if (!n) {   // nothing yet: the same board with its lights off, and the one step that turns them on
      el.innerHTML = top + `<div class="bd-grid"><section class="bd-wall bd-full"><div class="bd-wall-top"><h2>${te('Your plant wall')}</h2></div><div class="bd-areas">${[['Boiler house', 'Feed pump', 1], ['Packaging', 'Conveyor drive', 3], ['Yard', 'Well pump', 1], ['Cold storage', 'Evaporator fan', 5], ['Mixing', 'Mixer drive', 1]].map(x => `<section class="bd-area" style="--n:1" aria-hidden="true"><h3>${te(x[0])}</h3><div class="bd-tiles"><span class="bd-tile l0"><b>${te(x[1])}</b></span></div></section>`).join('')}</div>
        <p class="bd-key">${te('Each machine becomes a window on this wall. It stays a quiet green when all is well and lights up when something needs you.')}</p></section>
        <section class="bd-panel bd-full"><h2>${te('What you will see here')}</h2><p class="bd-hint">${te('The machines most likely to stop you and the next step for each. What is late. Whether PMs get done on time. One page to hand the boss.')}</p></section></div>`;
      return;
    }
    const many = n > 30, list = d.risk.slice(0, 60), lost = stopped(d), anyCost = d.site.machines.some(m => m.downCost); d.cap = many ? 8 : 4;
    const bare = [d.bare && (d.site.pms || []).length ? `<a class="bd-link" href="#pms-machines">${te(d.bare === 1 ? '1 machine has no PM' : '{n} machines have no PM', { n: d.bare })}</a>` : '', d.unchecked ? `<a class="bd-link" href="#machines">${te(d.unchecked === 1 ? '1 machine is not checked yet' : '{n} machines are not checked yet', { n: d.unchecked })}</a>` : ''].join('');
    const risk = `<section class="bd-panel bd-riskp${many ? ' many' : ''}"><div class="bd-panel-top"><h2>${te('Where you are exposed')}</h2>${d.risk.length || anyCost ? `<button class="bd-link" type="button" data-cost>${te(anyCost ? 'Cost of a stop' : 'Add cost of a stop')}</button>` : ''}</div>
      ${lost ? `<p class="bd-say" style="margin:0"><b>${te('{cost} lost every hour right now, on machines that are down.', { cost: usd(lost) })}</b></p>` : ''}
      ${list.length ? `<ul class="bd-risks">${list.map((x, i) => riskRow(x, d, i)).join('')}</ul>${list.length > d.cap ? `<button class="bd-link" type="button" data-more>${te('Show {n} more', { n: list.length - d.cap })}</button>` : ''}`
        : `<p class="bd-hint">${te(d.unchecked === n ? 'No machine has been checked yet. The first finished PM or reading puts its condition here.' : 'No machine stands out today. Repairs, findings and late PMs show up here first.')}</p>`}${bare ? `<div class="bd-bare">${bare}</div>` : ''}</section>`;
    const wl = `<section class="bd-wall${woke ? '' : ' bd-wake'}">${wall(d)}</section>`, nums = `<div class="bd-full">${numbers(d)}</div>${valueLine(d)}`; woke = true;
    el.innerHTML = top + `<div class="bd-grid">${many ? nums + risk + wl : risk + wl + nums}<div class="bd-half bd-full"><section class="bd-panel">${weeksChart(d)}</section><section class="bd-panel">${aheadChart(d)}</section></div>
      <section class="bd-panel bd-full bd-foot"><div class="grow" style="flex:1 1 260px"><h2>${te('Weekly page')}</h2><p>${te('What needs a decision and why, what got done, what a check caught in time and what is next. One page, ready to forward.')}</p></div><button class="btn" type="button" data-weekly>${ic('sheet')}${te('Open the weekly page')}</button></section></div>
      ${window.ACE_PRIVATE ? '' : `<div class="wk wk-paper" aria-hidden="true">${weeklyHtml(weekly(d))}</div>`}`;
    const read = el.querySelector('[data-read]'), cols = [...el.querySelectorAll('[data-week]')], say = i => { const w = d.weeks[i]; read.textContent = (i === 7 ? T('This week so far') : T('Week of {d}', { d: dstr(w.start) })) + ': ' + weekLine(w); cols.forEach((c, k) => c.classList.toggle('on', k === i)); };
    cols.forEach((c, i) => ['click', 'mouseenter', 'focus'].forEach(e => c.addEventListener(e, () => say(i)))); if (read) say(7);
    el.querySelectorAll('[data-num]').forEach(b => { b.onclick = () => numSheet(b.dataset.num, d); });
    el.querySelectorAll('[data-decide]').forEach(b => { b.onclick = () => decideSheet(d, b.dataset.decide); });
    const on = (q, fn) => { const x = el.querySelector(q); if (x) x.onclick = fn; };
    on('[data-more]', e => { el.querySelectorAll('.bd-risk[hidden]').forEach(x => { x.hidden = false; }); e.target.outerHTML = d.risk.length > list.length ? `<a class="bd-link" href="#machines">${te('See the other {n} on the machines page', { n: d.risk.length - list.length })}</a>` : ''; }); on('[data-cost]', () => costSheet(d)); on('[data-caught]', () => caughtSheet(d)); on('[data-crew]', () => crewHours(d)); on('[data-weekly]', () => weeklySheet(d));
  } });
})();
