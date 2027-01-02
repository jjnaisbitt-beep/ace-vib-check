/* The board: the headline, decisions, urgent and down machines, honest numbers, the wall, the weekly page and empty states. */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const DAY = 864e5, wait = ms => new Promise(r => setTimeout(r, ms));
let s, p, w, S, C, B;
const q1 = q => w.document.querySelector(q), qa = q => [...w.document.querySelectorAll(q)];
const board = async () => { w.App.go('board'); await wait(20); w.App.refresh(); return w.document.getElementById('view'); };
const day = n => C.addEvery(C.today(), { n: 1, unit: 'day' }, n);
const old = (f, created, done, x) => { const j = C.addJob(f); j.created = Date.now() - created * DAY; if (done != null) { j.status = 'done'; j.done = Date.now() - done * DAY; } Object.assign(j, x || {}); S.save(); return j; };
const submit = async sel => { q1('.ace-sheet ' + (sel || 'form')).dispatchEvent(new w.Event('submit', { cancelable: true })); await wait(40); };
const chip = (pane, g, i) => { const b = q1(`.ace-sheet ${pane} [data-g="${g}"]:nth-of-type(${i})`); b.click(); return b.dataset.v; };
const row = m => qa('.bd-risk').find(x => x.querySelector(`a[href="#machine-${m.id}"]`));
let fan, pump, belt;

test('empty: says what the board will show and gives one step', async () => {
  s = new Session(); p = await s.open('app/work/#board'); w = p.window; S = w.AceStore; C = w.AceCMMS; B = w.AceBoard; S.setSettings({ whoAsked: true });
  const v = await board();
  assert.match(v.querySelector('h1').textContent, /one page/);
  assert.equal(v.querySelectorAll('.btn-primary').length, 1);
  assert.equal(v.querySelector('.btn-primary').getAttribute('href'), '#setup');
});

test('machines but no history: no made up numbers, and what is missing is said', async () => {
  const id = S.currentSite().id;
  fan = S.addMachine(id, { name: 'Evaporator fan 4', type: 'dd_fan', area: 'Cold storage', crit: 'A' });
  pump = S.addMachine(id, { name: 'Feed <b>pump</b>', type: 'frame_pump', area: 'Boiler house' });
  belt = S.addMachine(id, { name: 'Conveyor 5', type: 'gear' });
  const v = await board();
  assert.match(v.querySelector('h1').textContent, /^3 machines/);
  assert.equal(v.querySelector('.btn-primary').getAttribute('href'), '#templates');
  assert.match(v.querySelector('[data-num=onTime]').textContent, /Not enough yet/);
  assert.doesNotMatch(v.querySelector('.bd-nums').textContent, /0%/);
  assert.match(v.querySelector('.bd-bare').textContent, /3 machines are not checked yet/);
  assert.equal(v.querySelectorAll('.bd-wall a.bd-tile').length, 3);
  assert.equal(v.querySelectorAll('.bd-tile b b').length, 0, 'names are escaped');
});

test('headline: worst two things first, and the first step matches', async () => {
  C.addPm({ machineId: pump.id, title: 'Weekly check', every: { n: 1, unit: 'week' }, next: day(-3), minutes: 30 });
  assert.equal(B.headline(B.calc()), '1 PM is late. Nothing is down.'); assert.equal(B.first(B.calc()).act, 'pm');
  C.addPm({ machineId: belt.id, title: 'Chain check', every: { n: 1, unit: 'month' }, next: day(-1), minutes: 60 });
  S.log(fan.id, { tool: 'vib', level: 5, text: 'Shaking went from 0.062 to 0.224 in/s in a month. Points to balance. Send this to Ace now.' });
  assert.equal(B.headline(B.calc()), 'Evaporator fan 4 needs a repair decision and 2 PMs are late.'); assert.equal(B.first(B.calc()).act, 'decide');
  const u = old({ machineId: pump.id, title: 'High level light stays on', status: 'new', prio: 1, by: 'Night shift' }, 17 / 24);
  assert.match(B.headline(B.calc()), /^Feed <b>pump<\/b> has an urgent request and Evaporator fan 4 needs/);
  assert.equal(B.first(B.calc()).id, u.id); assert.match(B.first(B.calc()).text, /17 hours ago/);
  const v = await board(), r = row(pump); assert.match(r.textContent, /Urgent/); assert.match(r.textContent, /17 hours ago/); assert.equal(r, qa('.bd-risk')[0]);
  const j = old({ machineId: belt.id, title: 'Chain broke', down: true, prio: 1 }, 2);
  assert.match(B.headline(B.calc()), /^Conveyor 5 is down and Feed <b>pump<\/b> has an urgent request/); assert.equal(B.first(B.calc()).id, j.id);
  assert.ok(v); u.keep = true;
});

test('down: first in the list with its age, Open the job, Call Ace beside it, and its own state on the wall', async () => {
  const v = await board(), r = qa('.bd-risk')[0], j = C.downJob(belt);
  assert.match(r.textContent, /Conveyor 5\s*Down/); assert.match(r.textContent, /2 days ago/); assert.match(r.textContent, /Nobody has it yet/);
  assert.equal(r.querySelector('.bd-do .btn').getAttribute('href'), '#job-' + j.id); assert.ok(r.querySelector('a[href^="tel:"]'));
  assert.equal(v.querySelectorAll('.bd-panel a[href^="tel:"]').length, 1, 'one offer on the whole board');
  assert.match(v.querySelector('.bd-key [data-k="6"]').textContent, /1\s*Down/); assert.match(v.querySelector('.bd-key [data-k="5"]').textContent, /1\s*Call Ace/);
  const n = qa('.bd-key [data-k]').filter(x => x.dataset.k !== 'late').reduce((a, x) => a + Number(x.querySelector('b').textContent), 0); assert.equal(n, 3, 'every machine is in the legend once');
});

test('cost of a stop: adds up only what is stopped, the rest says "if it stops"', async () => {
  let v = await board(); assert.doesNotMatch(v.textContent, /\$/); v.querySelector('[data-cost]').click();
  const put = (m, x) => { q1(`.ace-sheet [data-m="${m.id}"]`).value = x; };
  put(fan, 'abc'); await submit(); assert.ok(w.AceUI.isOpen(), 'stays open on a bad number');
  put(fan, '$1,200'); put(belt, '300'); await submit();
  v = q1('#view'); assert.equal(S.machine(fan.id).downCost, 1200); assert.match(v.textContent, /\$300 lost every hour right now/); assert.doesNotMatch(v.textContent, /\$1,500/); assert.match(row(fan).textContent, /\$1,200 an hour if it stops/);
  const j = C.downJob(belt); C.updateJob(j.id, { down: false, status: 'wait', prio: 3 }); v = await board(); assert.doesNotMatch(v.textContent, /lost every hour/);
});

test('a job about something else never hides a finding', async () => {
  const j = C.addJob({ machineId: fan.id, title: 'Coupling guard rattles', who: 'Luis', due: day(3) }), d = B.calc();
  assert.equal(d.decide.map(m => m.id).join(), fan.id); assert.equal(B.nextStep(d.risk.find(x => x.machine.id === fan.id), d).act, 'decide'); C.declineJob(j.id, 'Already fixed');
});

test('decide: stays listed until it has a name and a date', async () => {
  let v = await board(); row(fan).querySelector('[data-decide]').click(); await wait(20);
  assert.match(q1('.ace-sheet').textContent, /0\.224/); assert.doesNotMatch(q1('.ace-sheet .bd-dec-top').textContent, /Send this to Ace/); await submit('[data-p=fix]');
  const j = C.jobs().slice(-1)[0]; assert.equal(j.from.level, 5); assert.equal(j.who, ''); assert.ok(j.due); assert.equal(B.calc().decide.length, 1, 'no name yet'); assert.match(row(fan).textContent, /No name on it yet/);
  row(fan).querySelector('[data-decide]').click(); await wait(20); const inp = q1('.ace-sheet [data-p=fix] .wk-whonew'); q1('.ace-sheet [data-p=fix] [data-g=who][data-v="+"]').click(); inp.value = 'Rosa'; await submit('[data-p=fix]');
  assert.equal(C.jobs().slice(-1)[0].id, j.id, 'same job, not a second one'); assert.equal(C.job(j.id).who, 'Rosa'); assert.equal(B.calc().decide.length, 0); assert.match(row(fan).textContent, /Rosa has it, by/); C.removeJob(j.id);
});

test('watch it: a dated recheck that comes back when it is due or the reading gets worse', async () => {
  const m = S.addMachine(null, { name: 'Tower fan', type: 'belt_fan' }); S.log(m.id, { tool: 'vib', level: 4, text: 'Up to 0.3 in/s.' }); await board(); w.AceBoard.decide(m.id); await wait(20);
  q1('.ace-sheet [data-g=path][data-v=watch]').click(); assert.equal(q1('.ace-sheet [data-p=watch]').hidden, false); const pick = q1('.ace-sheet [data-p=watch] [data-g=who][data-v="Rosa"]'); pick.click(); await submit('[data-p=watch]');
  const j = C.jobs().slice(-1)[0], has = () => B.calc().decide.some(x => x.id === m.id); assert.equal(j.kind, 'pm'); assert.equal(j.pmId, null); assert.ok(j.watch); assert.ok(!has()); assert.equal(S.condition(m).n, 4);
  w.App.go('job', j.id); await wait(30); assert.match(q1('#view').textContent, /Check Tower fan again/); await board();
  C.updateJob(j.id, { due: day(-1) }); assert.ok(has(), 'the day passed'); C.updateJob(j.id, { due: day(5) }); S.log(m.id, { tool: 'vib', level: 5, text: 'Worse.' }); assert.ok(has(), 'it got worse');
  C.removeJob(j.id); S.removeMachine(m.id);
});

test('five numbers come from the engine, with the fraction, and compare like with like', async () => {
  const pm = C.pmsFor(pump.id)[0]; pm.created = Date.now() - 90 * DAY;
  for (const [ago, late] of [[5, 0], [10, 0], [17, 0], [24, 5], [35, 0], [42, 5]]) old({ kind: 'pm', machineId: pump.id, pmId: pm.id, title: 'Weekly check', due: day(-ago - late) }, ago + 1, ago);
  old({ machineId: fan.id, title: 'Blade' }, 12, 8); old({ machineId: fan.id, title: 'Seal' }, 45, 39); const no = C.addJob({ machineId: fan.id, title: 'Odd smell', status: 'new' }); const pl = C.planned(null, 30).pct; C.declineJob(no.id, 'Not our job');
  const d = B.calc(), n = d.num, cp = C.compare(null, 30); assert.equal(n.onTime.now, cp.now.pct); assert.equal(n.onTime.prev, cp.before.due >= 3 ? cp.before.pct : null); assert.equal(n.planned.now, pl, 'not needed is no repair'); assert.equal(n.planned.by, 'jobs');
  const v = await board(); assert.match(v.querySelector('[data-num=onTime]').textContent, new RegExp(`${cp.now.ok} of ${cp.now.due} on time`)); assert.match(v.querySelector('[data-num=planned]').textContent, /By number of jobs/);
  C.jobs().forEach(j => { if (j.status === 'done') j.minutes = 20; }); assert.equal(B.calc().num.planned.by, 'minutes'); assert.match((await board()).querySelector('[data-num=planned]').textContent, /By hours/);
  v.querySelector('[data-num=onTime]').click(); assert.match(q1('.ace-sheet').textContent, /so does a skipped one/); w.AceUI.close(); await wait(10);
  v.querySelector('[data-num=late]').click(); assert.match(q1('.ace-sheet').textContent, /Never cut back a safety check/); w.AceUI.close(); await wait(10);
});

test('on time counts missed and skipped rounds', () => {
  const m = S.addMachine(null, { name: 'Walk' }), pm = C.addPm({ machineId: m.id, title: 'Walk', every: { n: 1, unit: 'week' }, next: day(-21) }); pm.created = Date.now() - 60 * DAY; const a = B.calc().num.onTime; assert.ok(a.missed >= 2);
  C.skipPm(pm.id, 'No time this week'); const b = B.calc().num.onTime; assert.ok(b.due >= a.due - 1); assert.ok(b.now <= a.now + 1, 'skipping does not lift the number'); C.removePm(pm.id); S.removeMachine(m.id);
});

test('what it did for the plant: counts things that happened, never a machine that broke down', async () => {
  const m = S.addMachine(null, { name: 'Mixer', type: 'gear' }), pm = C.addPm({ machineId: m.id, title: 'Look', every: { n: 1, unit: 'week' }, next: day(0), steps: ['Listen for noise'] }), base = B.calc().caught.length, j = C.startPm(pm.id); C.setStep(j.id, j.steps[0].id, { ok: false, note: 'Growling at the output end' }); C.closeJob(j.id, { by: 'Sam' });
  const c = B.calc().caught; assert.equal(c.length, base + 1); assert.match(c[0].text, /Growling/); assert.match((await board()).querySelector('.bd-val').textContent, /caught on a check before a breakdown/); assert.match(q1('.bd-val').textContent, /records on this device/);
  const dj = C.addJob({ machineId: m.id, title: 'Seized', down: true }); assert.equal(B.calc().caught.length, base); C.removeJob(dj.id); C.jobsFor(m.id).forEach(x => C.removeJob(x.id)); C.removePm(pm.id); S.removeMachine(m.id);
});

test('weeks chart: tapping a week reads it out, and there is a table', async () => {
  const v = await board();
  assert.equal(v.querySelectorAll('[data-week]').length, 8); assert.equal(v.querySelectorAll('.bd-table tbody tr').length, 8);
  v.querySelectorAll('[data-week]')[3].click(); assert.match(v.querySelector('[data-read]').textContent, /^Week of/);
});

test('crew hours: one number for the whole crew, bad input refused, over hours offers Ace once', async () => {
  const set = async val => { (await board()).querySelector('[data-crew]').click(); q1('.ace-sheet input').value = val; await submit(); };
  await set('lots'); assert.equal(S.currentSite().crewHours, undefined);
  C.addPm({ machineId: pump.id, title: 'Long clean', every: { n: 1, unit: 'week' }, next: day(1), minutes: 120 });
  await set('1'); assert.equal(S.currentSite().crewHours, 1); assert.match(q1('.bd-half').textContent, /asks? for more than the crew has/); assert.ok(q1('.bd-half [data-ace=load]'));
  await set('40'); assert.match(q1('.bd-half').textContent, /It fits/); assert.equal(q1('.bd-half [data-ace=load]'), null);
  S.updateSite(S.currentSite().id, { crew: { people: 3, hours: 4 }, crewHours: 4 }); assert.equal(B.calc().crew, 12, 'an old setup saved one person'); await set('10'); assert.equal(B.calc().crew, 10); S.updateSite(S.currentSite().id, { crewHours: 40 });
});

test('weekly page: reasons, owners, dates and cost for each decision, down machines first, prints and copies', async () => {
  const dj = old({ machineId: belt.id, title: 'Chain broke', down: true, prio: 1, who: 'Rosa', due: day(1) }, 1), k = B.weekly(B.calc()), t = B.weeklyText(k), at = x => t.indexOf(x);
  ['DOWN NOW', 'NEEDS A DECISION', 'CAUGHT BEFORE A BREAKDOWN', 'DONE', 'NEXT 7 DAYS', 'High level light stays on', 'Night shift', '0.224', '$1,200 an hour if it stops', '$300 lost every hour', 'Owner: Rosa', 'Nobody yet', 'From the records on this device'].forEach(x => assert.ok(t.includes(x), x + '\n' + t));
  assert.ok(at('DOWN NOW') < at('NEEDS A DECISION')); assert.doesNotMatch(t, /Send this to Ace|Call Ace|Fix soon/);
  (await board()).querySelector('[data-weekly]').click(); assert.match(q1('.wk-preview .wk-mast').textContent, new RegExp(S.siteLabel(S.currentSite())));
  q1('.ace-sheet [data-copy]').click(); await wait(20); assert.match(q1('.ace-live').textContent, /Copied/);
  q1('.ace-sheet [data-print]').click(); assert.ok(!w.AceUI.isOpen()); assert.match(w.document.title, /maintenance \d{4}-/); w.dispatchEvent(new w.Event('afterprint')); assert.doesNotMatch(w.document.title, /\d{4}-/);
  w.ACE_PRIVATE = true; const v = await board();
  assert.equal(v.querySelectorAll('.wk').length, 0); v.querySelector('[data-weekly]').click();
  assert.equal(qa('.ace-sheet [data-print]').length, 0); assert.ok(q1('.ace-sheet [data-copy]')); w.AceUI.close(); w.ACE_PRIVATE = false; await wait(10); C.removeJob(dj.id);
});

test('weekly page: a machine that is down is one line, however many jobs say so, and the numbers agree with the board', async () => {
  const a = old({ machineId: belt.id, title: 'Chain broke', down: true, prio: 1 }, 1), b = C.addJob({ machineId: belt.id, title: 'Guard bent', down: true, prio: 1 }), d = B.calc(), k = B.weekly(d);
  assert.equal(k.down.length, d.downIds.length); assert.equal(k.down.filter(x => x.what === belt.name).length, 1); assert.equal(d.checks, d.num.planned.pm, 'one count of checks'); assert.match(B.weeklyHtml(k), /Ace Electric Motor &amp; Pump Co\..*464-6428/); C.removeJob(a.id); C.removeJob(b.id);
});

test('no errors, no dashes as punctuation, and a big plant still draws', async () => {
  for (let i = 0; i < 180; i++) S.currentSite().machines.push({ id: 'm' + i, name: 'Pump ' + i, tag: 'P-' + i, type: 'motor', log: [], area: 'Line ' + i % 6 });
  S.save(); const v = await board();
  assert.equal(v.querySelectorAll('.bd-wall .bd-tile').length, 183);
  assert.doesNotMatch(v.textContent, /[\u2013\u2014]/); p.assertClean('board'); s.close();
});

run();
