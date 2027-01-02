/* The maintenance engine: schedules, jobs, closing, history, numbers, merge. */
'use strict';
const { test, run, assert } = require('./lib/harness');
const mkLS = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => delete m[k] }; };
function fresh(ls) { const S = require('../app/shared/store.js')({ localStorage: ls || mkLS() }); const C = require('../app/shared/cmms.js')(S); S.load(); return { S, C }; }
const { S, C } = fresh(); const site = () => S.currentSite();
const m = S.addMachine(site().id, { name: 'Pump 1', type: 'frame_pump' });
const D = 864e5;

test('dates: month ends, leap years, daylight saving and year steps', () => {
  assert.equal(C.addEvery('2027-01-31', { n: 1, unit: 'month' }), '2027-02-28');
  assert.equal(C.addEvery('2028-02-29', { n: 1, unit: 'year' }), '2029-02-28');
  assert.equal(C.addEvery('2027-03-13', { n: 1, unit: 'day' }, 2), '2027-03-15');
  assert.equal(C.addEvery('2026-12-28', { n: 1, unit: 'week' }), '2027-01-04');
  assert.equal(C.diffDays('2027-03-15', '2027-03-13'), 2);
});
test('a due PM shows once, starts a job on first touch, and rolls forward from the day it was done', () => {
  const p = C.addPm({ machineId: m.id, title: 'Weekly check', every: { n: 1, unit: 'week' }, next: C.addEvery(C.today(), { n: 1, unit: 'day' }, -3), minutes: 10, steps: ['Listen', { text: 'Temp', kind: 'reading', unit: 'F', warn: 160, alert: 180 }] });
  assert.equal(C.todo().length, 1); assert.equal(C.todo()[0].late, 3); assert.equal(C.jobs().length, 0);
  const j = C.startPm(p.id); assert.equal(C.startPm(p.id).id, j.id); assert.equal(C.todo().length, 1);
  C.setStep(j.id, j.steps[0].id, { ok: true }); C.setStep(j.id, j.steps[1].id, { value: '120' });
  const r = C.closeJob(j.id, { ok: true }); assert.equal(r.next, C.addEvery(C.today(), { n: 1, unit: 'week' })); assert.equal(r.followUp, null);
  assert.equal(C.todo().length, 0); assert.equal(S.condition(m).n, 0, 'a clean PM is not a reading, so it does not make a machine GOOD'); assert.equal(C.pm(p.id).steps[1].value, undefined);
  assert.equal(C.stats().onTime.pct, 0);  // three days late on a weekly check is late
});
test('a bad reading opens a follow-up job and marks the machine; fixing it clears the machine', () => {
  const p = C.pmsFor(m.id)[0]; const j = C.startPm(p.id); C.setStep(j.id, j.steps[0].id, { ok: true }); C.setStep(j.id, j.steps[1].id, { value: 185 });
  const r = C.closeJob(j.id, {}); assert.ok(r.followUp); assert.equal(r.followUp.prio, 1); assert.equal(S.condition(m).n, 4);
  assert.equal(C.findings().length, 0, 'already has a job'); C.closeJob(r.followUp.id, { fix: 'New bearing' });
  assert.equal(S.condition(m).n, 0); assert.match(C.history(m.id)[0].text, /^Fixed/);
});
test('an unrelated repair does not clear a finding unless the tech says so', () => {
  S.log(m.id, { tool: 'vib', level: 5, text: 'Shaking' }); assert.equal(C.findings().length, 1);
  const j = C.addJob({ machineId: m.id, title: 'Loose guard' }); C.closeJob(j.id, { fix: 'Tightened' }); assert.equal(S.condition(m).n, 5);
  const k = C.jobFromFinding(m.id); assert.equal(k.prio, 1); C.closeJob(k.id, {}); assert.equal(S.condition(m).n, 0);
});
test('not fixed keeps the job open; reopen puts history and parts back', () => {
  const p = C.addPart({ name: 'Belt', qty: 2, min: 1 }), j = C.addJob({ machineId: m.id, title: 'Belt squeal' });
  C.closeJob(j.id, { ok: false, fix: 'Need a belt' }); assert.equal(C.job(j.id).status, 'open'); assert.equal(C.job(j.id).notes.length, 1);
  C.closeJob(j.id, { parts: [{ partId: p.id, name: 'Belt', qty: 1 }] }); assert.equal(C.part(p.id).qty, 1); assert.equal(C.lowParts().length, 1);
  const n = m.log.length; C.reopenJob(j.id); assert.equal(C.part(p.id).qty, 2); assert.equal(m.log.length, n - 1); C.removeJob(j.id); assert.equal(C.job(j.id), null);
});
test('job numbers count up and never repeat after a delete', () => { const a = C.addJob({ title: 'A' }), b = C.addJob({ title: 'B' }); assert.equal(b.no, a.no + 1); C.removeJob(b.id); assert.equal(C.addJob({ title: 'C' }).no, b.no + 1); });
test('merge: newest record wins, deletes stick, both ways', () => {
  const ls = mkLS(), A = fresh(ls); const mm = A.S.addMachine(null, { name: 'Fan' }), j = A.C.addJob({ machineId: mm.id, title: 'One' }), gone = A.C.addJob({ title: 'Gone' });
  const file = JSON.parse(JSON.stringify(A.S.exportJSON())); const B = fresh(); B.S.importJSON(file, 'merge'); assert.equal(B.C.jobs().length, 2);
  B.C.updateJob(j.id, { title: 'One changed' }); A.C.removeJob(gone.id); A.S.importJSON(JSON.parse(JSON.stringify(B.S.exportJSON())), 'merge');
  assert.equal(A.C.job(j.id).title, 'One changed'); assert.equal(A.C.job(gone.id), null, 'a deleted job stays deleted');
});
test('deleting a machine keeps its finished jobs and drops its PMs; moving takes both', () => {
  const X = fresh(); const s2 = X.S.addSite({ name: 'Two' }), s1 = X.S.addSite({ name: 'One' }); const f = X.S.addMachine(s1.id, { name: 'Fan' }); X.C.addPm({ machineId: f.id, title: 'x' }); X.C.addJob({ machineId: f.id, title: 'y' });
  X.S.moveMachine(f.id, s2.id); assert.equal(s2.pms.length, 1); assert.equal(s2.wos.length, 1); assert.equal(s1.pms.length, 0); X.S.removeMachine(f.id); assert.equal(s2.pms.length, 0); assert.equal(s2.wos[0].machineName, 'Fan');
});
test('old saved data opens untouched; damaged maintenance records are dropped, not fatal', () => {
  const ls = mkLS(); ls.setItem('ace-reliability-v1', JSON.stringify({ v: 1, sites: [{ id: 'a', name: 'P', machines: [{ id: 'm', name: 'M', log: [{ t: Date.now(), tool: 'vib', level: 4 }] }], pms: 'junk', wos: [null, 5, { id: 'ok', title: 't', status: 'open', steps: [] }], gone: [] }] }));
  const X = fresh(ls); assert.equal(X.C.jobs().length, 1); assert.equal(X.C.pms().length, 0); assert.equal(X.S.condition(X.S.machine('m')).n, 4); assert.equal(X.C.findings().length, 1); X.C.stats(); X.C.risk(); X.C.calendar(null, 30);
});
test('the whole app can run on another backend', () => { let kept = null, push; const X = fresh(); X.S.useBackend({ name: 'fake', shared: true, read: () => kept, write: d => { kept = JSON.parse(JSON.stringify(d)); }, watch: f => { push = f; } }); X.C.addJob({ title: 'Shared' }); assert.equal(kept.sites[0].wos.length, 1); kept.sites[0].wos[0].title = 'Changed elsewhere'; push(kept); assert.equal(X.C.jobs()[0].title, 'Changed elsewhere'); });
test('calendar, load and risk read sensibly', () => { const X = fresh(); const f = X.S.addMachine(null, { name: 'Fan', crit: 'A' }); X.C.addPm({ machineId: f.id, every: { n: 1, unit: 'week' }, minutes: 14 }); assert.equal(X.C.calendar(null, 28).filter(d => d.items.length).length, 4); assert.equal(X.C.load(), 14); assert.equal(X.C.risk().length, 0); X.C.addJob({ machineId: f.id, down: true, title: 'x' }); assert.equal(X.C.risk()[0].reasons[0], 'Down now'); });

// ---------- fixes from the engineering, manager and tech reviews ----------
const { createFakeIndexedDB } = require('./lib/fake-idb');
const clone = o => JSON.parse(JSON.stringify(o)), later = (n, from) => C.addEvery(from || C.today(), { n: 1, unit: 'day' }, n);
function plant() { const X = fresh(); X.m = X.S.addMachine(null, { name: 'Pump' }); return X; }
// A finished PM as it would have been closed `ago` days back, due `dueAgo` days back.
function past(X, p, ago, dueAgo, o) { const done = Date.now() - ago * D; return X.S.currentSite().wos.push(Object.assign({ id: X.S.uid(), no: 1000 + (X.S.currentSite().wos || []).length, kind: 'pm', status: 'done', title: p.title, machineId: p.machineId, machineName: 'Pump', pmId: p.id, prio: 2, created: done - 6e5, started: done - 6e5, done, updated: done, due: later(-dueAgo), every: clone(p.every), steps: [], notes: [], photos: [], parts: [], tags: [], minutes: 10, doneBy: 'Rosa', fix: '', by: '', who: '', from: null }, o || {})); }
const oldPm = (X, every, next, o) => { const p = X.C.addPm(Object.assign({ machineId: X.m.id, title: 'Look', every, next, steps: ['Listen'] }, o || {})); p.created = Date.now() - 400 * D; X.S.currentSite().wos = X.S.currentSite().wos || []; return p; };

test('on time counts due rounds: a daily check done 4 times in 28 days is 4 of 28, not 80%', () => {
  const X = plant(), p = oldPm(X, { n: 1, unit: 'day' }, later(1)); [[21, 27], [14, 20], [7, 13], [0, 6]].forEach(([a, d]) => past(X, p, a, d));
  const r = X.C.onTime(null, 28); assert.deepEqual([r.due, r.ok, r.missed, r.late, r.pct], [28, 4, 24, 0, 14]); assert.equal(X.C.stats(null, 28).onTime.pct, 14);
});
test('a weekday check is not missed on the weekend, not on the calendar there, and loads 5 days a week', () => {
  const X = plant(), mon = later(-((new Date().getDay() + 6) % 7) - 7), fri = later(4, mon), nextMon = later(7, mon), p = oldPm(X, { n: 1, unit: 'day' }, later(30), { weekdays: true, minutes: 10 }), ago = C.diffDays(C.today(), nextMon);
  past(X, p, ago, C.diffDays(C.today(), fri), { weekdays: true }); const r = X.C.onTime(null, 30); assert.deepEqual([r.due, r.missed, r.ok], [2, 1, 1], 'only Friday was missed');
  X.C.updatePm(p.id, { next: X.C.today() }); X.C.calendar(null, 21).slice(1).forEach(d => { if ([0, 6].includes(C.toDate(d.date).getDay())) assert.equal(d.items.length, 0, d.date); }); assert.equal(X.C.load(), 50);
});
test('skipping counts as due and not done, unless the machine was not running; deleting a PM does not make its late check on time', () => {
  const X = plant(), p = oldPm(X, { n: 1, unit: 'week' }, later(-20)); X.C.skipPm(p.id, 'No time this week.'); let r = X.C.onTime(null, 30); assert.deepEqual([r.skipped, r.missed, r.ok, r.pct], [1, 2, 0, 0]);
  const Y = plant(), q = oldPm(Y, { n: 1, unit: 'week' }, C.today()); Y.C.skipPm(q.id, 'The machine is not running.'); assert.equal(Y.C.onTime(null, 30).due, 0);
  const Z = plant(), z = oldPm(Z, { n: 1, unit: 'day' }, later(-2)), j = Z.C.startPm(z.id); Z.C.closeJob(j.id, {}); const was = Z.C.onTime(null, 30); assert.equal(was.missed, 2); Z.C.removePm(z.id); assert.deepEqual(Z.C.onTime(null, 30), was);
});
test('now and before use one formula: a week where nothing was done does not read as going up', () => {
  const X = plant(), p = oldPm(X, { n: 1, unit: 'week' }, later(-29)); for (let k = 0; k < 4; k++) past(X, p, 36 + 7 * k, 36 + 7 * k); const c = X.C.compare(null, 30);
  assert.equal(c.before.pct, 100); assert.equal(c.now.ok, 0); assert.equal(c.now.pct, 0); assert.deepEqual(X.C.onTime(null, 30, Date.now() - 30 * D), c.before);
});
test('rounds from before a PM was made, or while it was paused, are not missed', () => {
  const X = plant(), p = X.C.addPm({ machineId: X.m.id, title: 'New', every: { n: 1, unit: 'day' }, next: later(-10) }); assert.deepEqual([X.C.onTime().missed, X.C.onTime().due], [0, 0]);
  p.created -= 60 * D; assert.equal(X.C.onTime().missed, 10); X.C.updatePm(p.id, { paused: true }); assert.equal(X.C.onTime().due, 0); X.C.updatePm(p.id, { paused: false }); assert.equal(X.C.onTime().missed, 0);
});
test('a down machine is down, whatever its last reading said', () => {
  const X = plant(); X.S.log(X.m.id, { tool: 'vib', level: 1, text: 'Smooth' }); assert.equal(X.C.lamp(X.m).n, 1); assert.equal(X.C.isDown(X.m), false);
  const j = X.C.addJob({ machineId: X.m.id, title: 'Stopped', down: true }); assert.equal(X.C.isDown(X.m), true); assert.equal(X.C.isDown(X.m.id), true); const l = X.C.lamp(X.m); assert.deepEqual([l.n, l.key, l.label], [5, 'down', 'DOWN']); X.C.closeJob(j.id, {}); assert.equal(X.C.lamp(X.m).n, 1);
});
test('an unrelated open job does not hide a finding; linking it does', () => {
  const X = plant(); X.S.log(X.m.id, { tool: 'vib', level: 5, text: 'Bearing wear' }); const j = X.C.addJob({ machineId: X.m.id, title: 'Guard rattles', prio: 3 });
  const f = X.C.findings(); assert.equal(f.length, 1); assert.equal(f[0].job.id, j.id); X.C.linkFinding(j.id); assert.equal(X.C.findings().length, 0); assert.equal(X.C.job(j.id).from.level, 5); assert.equal(X.C.job(j.id).prio, 1); X.C.closeJob(j.id, {}); assert.equal(X.S.condition(X.m).n, 0);
});
test('a problem found on a check becomes a job in the tech\'s own words, urgent when the step is a danger, with the care note along', () => {
  const X = plant(), p = X.C.addPm({ machineId: X.m.id, title: 'Engine room walk', every: { n: 1, unit: 'day' }, care: 'Stay out if the alarm is on.', certified: true, steps: [{ text: 'No ammonia smell or leaks', danger: true }, 'Guards tight'] });
  let j = X.C.startPm(p.id); assert.equal(j.care, 'Stay out if the alarm is on.'); assert.equal(j.certified, true); X.C.setStep(j.id, j.steps[0].id, { ok: false, note: 'Smell by the relief valve' }); X.C.setStep(j.id, j.steps[1].id, { ok: true });
  let r = X.C.closeJob(j.id, {}); assert.equal(r.followUp.title, 'Smell by the relief valve'); assert.equal(r.followUp.prio, 1); assert.equal(r.followUp.care, p.care);
  j = X.C.startPm(p.id); X.C.setStep(j.id, j.steps[1].id, { ok: false }); r = X.C.closeJob(j.id, {}); assert.equal(r.followUp.title, 'Problem: Guards tight'); assert.equal(r.followUp.prio, 2);
});
test('nobody is signed for work they were not named for', () => {
  const X = plant(), p = X.C.addPm({ machineId: X.m.id, title: 'Look', who: 'Rosa', every: { n: 1, unit: 'week' } }); X.C.closeJob(X.C.startPm(p.id).id, {}); assert.equal(X.C.jobs()[0].doneBy, '');
  X.S.setSettings({ who: 'Sam' }); const j = X.C.addJob({ machineId: X.m.id, title: 'x', who: 'Luis' }); X.C.closeJob(j.id, {}); assert.equal(j.doneBy, 'Sam'); const k = X.C.addJob({ title: 'y' }); X.C.closeJob(k.id, { by: 'Luis' }); assert.equal(k.doneBy, 'Luis');
});
test('undo gives back exactly the parts that were taken and the PM\'s own dates', () => {
  const X = plant(), b = X.C.addPart({ name: 'Belt', qty: 1 }), j = X.C.addJob({ title: 'Belts' }); X.C.closeJob(j.id, { parts: [{ partId: b.id, name: 'Belt', qty: 3 }] }); assert.equal(X.C.part(b.id).qty, 0); X.C.reopenJob(j.id); assert.equal(X.C.part(b.id).qty, 1);
  const p = X.C.addPm({ machineId: X.m.id, title: 'Look', every: { n: 1, unit: 'week' }, next: later(-3), last: 12345 }), w = X.C.startPm(p.id); X.C.updateJob(w.id, { due: later(1) }); X.C.closeJob(w.id, {}); X.C.reopenJob(w.id); assert.equal(p.next, later(-3)); assert.equal(p.last, 12345);
});
test('closing the same check twice keeps one follow-up; a second look that finds nothing takes it away', () => {
  const X = plant(), p = X.C.addPm({ machineId: X.m.id, title: 'Look', every: { n: 1, unit: 'week' }, steps: ['Seal'] }), j = X.C.startPm(p.id); X.C.setStep(j.id, j.steps[0].id, { ok: false }); const a = X.C.closeJob(j.id, {}).followUp; X.C.reopenJob(j.id); X.C.setStep(j.id, j.steps[0].id, { note: 'Drips' }); const b = X.C.closeJob(j.id, {}).followUp;
  assert.equal(a.id, b.id); assert.equal(b.title, 'Drips'); assert.equal(X.C.jobs().filter(w => w.status !== 'done').length, 1); X.C.reopenJob(j.id); X.C.setStep(j.id, j.steps[0].id, { ok: true, note: '' }); assert.equal(X.C.closeJob(j.id, {}).followUp, null); assert.equal(X.C.jobs().filter(w => w.status !== 'done').length, 0);
});
test('not needed stays on record and is never a repair', () => {
  const X = plant(), j = X.C.addJob({ machineId: X.m.id, title: 'Light on', status: 'new' }), w = X.C.declineJob(j.id, 'It is a night light'); assert.deepEqual([w.status, w.declined, w.why], ['done', true, 'It is a night light']); const s = X.C.stats(); assert.deepEqual([s.fixDone, s.declined, s.planned], [0, 1, null]); assert.equal(X.C.repeats().length, 0); assert.match(X.C.history(X.m.id)[0].text, /^Not needed: Light on\. It is a night light\.$/);
  X.C.reopenJob(j.id); assert.equal(j.declined, undefined); assert.equal(X.C.history(X.m.id).length, 1);
});
test('planned share goes by minutes when most jobs have them, and says which', () => {
  const X = plant(), pm = oldPm(X, { n: 1, unit: 'week' }, later(3)); past(X, pm, 1, 1, { minutes: 6 }); past(X, pm, 8, 8, { minutes: 6 }); const j = X.C.addJob({ machineId: X.m.id, title: 'Chain' }); X.C.closeJob(j.id, { minutes: 48 });
  assert.deepEqual([X.C.planned().pct, X.C.planned().by], [20, 'minutes']); const k = X.C.addJob({ title: 'a' }); X.C.closeJob(k.id, {}); assert.deepEqual([X.C.stats().planned, X.C.stats().plannedBy], [50, 'jobs']);
});
test('typed text is shown at once and saved once; a change from another tab does not eat it', async () => {
  const X = plant(), j = X.C.addJob({ title: 'x' }); let n = 0; X.S.on(() => n++); 'Grease the fan'.split('').reduce((a, c) => { X.C.touchLater(j.id, { fix: a + c }); return a + c; }, ''); assert.equal(X.C.job(j.id).fix, 'Grease the fan'); assert.equal(n, 0);
  await new Promise(r => setTimeout(r, 480)); assert.equal(n, 1); X.C.touchLater(j.id, { fix: 'More' }); const d = clone(X.S.get()); d.sites[0].wos[0].fix = ''; X.S.receive(d); assert.equal(X.C.job(j.id).fix, 'More'); X.C.flush();
});

// ---------- old jobs ----------
function idb(S0) { const G = new EventTarget(); G.localStorage = mkLS(); G.indexedDB = createFakeIndexedDB(new Map()); G.console = console; const S = require('../app/shared/store.js')(G), C = require('../app/shared/cmms.js')(S); S.load(); return { S, C, G }; }
function year(X, days) {      // a plant that worked for `days` days
  const S = X.S, C = X.C; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const site = S.addSite({ name: 'Works' }); X.site = site; site.wos = [];
  for (let i = 0; i < 6; i++) { const m = S.addMachine(site.id, { name: 'M' + i, crit: i ? 'B' : 'A' }); [['Daily', 1, 'day'], ['Weekly', 1, 'week'], ['Monthly', 1, 'month']].forEach(([t, n, unit], k) => { if (k === 0 && i > 1) return; const p = C.addPm({ machineId: m.id, title: t + ' look', every: { n, unit }, weekdays: k === 0, next: later(-days + i), minutes: 8 + k, steps: ['Listen', { text: 'Temp', kind: 'reading', unit: 'F', warn: 160, alert: 180 }] }); p.created = Date.now() - (days + 5) * D; }); }
  const real = Date.now, write = S.backend.write; let no = 0; S.backend.write = () => {};      // one write at the end is enough
  try { for (let d = days; d >= 0; d--) { const now = real() - d * D; Date.now = () => now + no++; if (rnd() < .25) continue;
    site.pms.forEach(p => { if (p.next > C.ymd(now)) return; if (rnd() < .2) return; const j = C.startPm(p.id); C.setStep(j.id, j.steps[0].id, { ok: true }); const v = rnd() < .04 ? 185 : 120; C.setStep(j.id, j.steps[1].id, { value: v }); const f = C.closeJob(j.id, { by: 'Rosa', minutes: 9 }).followUp; if (f && rnd() < .8) C.closeJob(f.id, { fix: 'New bearing', minutes: 60, by: 'Luis' }); });
    if (rnd() < .15) { const j = C.addJob({ machineId: site.machines[Math.floor(rnd() * 6)].id, title: 'Leak', down: rnd() < .3 }); if (rnd() < .1) C.declineJob(j.id, 'No leak'); else C.closeJob(j.id, { fix: 'Seal', minutes: 45, by: 'Sam' }); } } } finally { Date.now = real; S.backend.write = write; }
  S.save(); return site;
}
const facts = X => { const w = X.site; return JSON.stringify({ a: [30, 90, 200].map(d => X.C.onTime(w.id, d)), b: X.C.compare(w.id, 90), c: X.C.weeks(w.id, 40), d: [30, 90, 250].map(d => X.C.planned(w.id, d)), e: w.machines.map(m => X.S.condition(X.S.machine(m.id)).n) }); };
test('old jobs move to the archive and nothing is lost: every job, every line, every number', async () => {
  const X = idb(); year(X, 300); const jobs0 = clone(X.C.jobs(X.site.id)), before = facts(X), lines = X.site.machines.map(m => clone(X.C.history(m.id)).map(e => JSON.stringify(e)).sort()), size = X.G.localStorage.getItem('ace-reliability-v1').length;
  const n = await X.C.tidyUp(); assert.ok(n > 200, 'moved ' + n); const live = X.C.jobs(X.site.id); assert.equal(live.length + n, jobs0.length); assert.ok(!live.some(w => w.status === 'done' && w.done < Date.now() - 121 * D)); assert.equal(X.C.archivedCount(X.site.id), n);
  assert.equal(facts(X), before, 'the numbers read the same'); assert.ok(X.G.localStorage.getItem('ace-reliability-v1').length < size * .75);
  const old = await X.C.archive(X.site.id), all = new Map(old.concat(clone(X.C.jobs(X.site.id))).map(w => [w.id, w])); jobs0.forEach(w => assert.deepEqual(all.get(w.id), w)); assert.equal(old.length, n);
  for (const [i, m] of X.site.machines.entries()) assert.deepEqual((await X.C.historyAll(m.id)).map(e => JSON.stringify(e)).sort(), lines[i]);
  X.site.machines.forEach((m, i) => assert.deepEqual(X.C.history(m.id).map(e => JSON.stringify(e)).sort(), lines[i], 'the page reads the same history')); assert.equal(X.site.machines.reduce((a, m) => a + X.C.jobsFor(m.id).length, 0), jobs0.length);
  assert.equal(await X.C.tidyUp(), 0, 'a second run has nothing to do'); X.S.load(); X.site = X.S.site(X.site.id); assert.equal(facts(X), before, 'and after a reload');
});
test('a full backup holds the archive and restores on an empty phone, twice without doubling; without IndexedDB too', async () => {
  const X = idb(); year(X, 260); await X.C.tidyUp(); const file = clone(await X.S.exportFull()), total = X.C.jobs(X.site.id).length + X.C.archivedCount(X.site.id), before = facts(X);
  const Y = idb(); Y.S.importJSON(clone(file), 'merge'); await Y.S.settled(); Y.site = Y.S.site(X.site.id); assert.equal(Y.C.jobs(Y.site.id).length + Y.C.archivedCount(Y.site.id), total); assert.equal(facts(Y), before);
  Y.S.importJSON(clone(file), 'merge'); await Y.S.settled(); Y.site = Y.S.site(X.site.id); assert.equal(facts(Y), before); assert.equal((await Y.C.archive(Y.site.id)).length, Y.C.archivedCount(Y.site.id)); assert.equal(Y.C.jobs(Y.site.id).length + Y.C.archivedCount(Y.site.id), total);
  Y.S.importJSON(clone(file), 'replace'); await Y.S.settled(); Y.site = Y.S.site(X.site.id); assert.equal(facts(Y), before);
  const Z = fresh(); Z.S.importJSON(clone(file), 'merge'); assert.equal(Z.C.jobs(X.site.id).length, total); Z.site = Z.S.site(X.site.id); assert.equal(facts(Z), before); assert.equal(await Z.C.tidyUp(), 0, 'no IndexedDB: jobs stay where they are'); assert.equal(Z.C.jobs(X.site.id).length, total);
});
test('an archived job can be found, taken back and opened again', async () => {
  const X = idb(); year(X, 200); await X.C.tidyUp(); const n = X.C.archivedCount(X.site.id), o = (await X.C.archive(X.site.id)).find(w => w.kind === 'fix' && !w.declined); assert.ok(!X.C.jobs(X.site.id).some(w => w.id === o.id)); assert.deepEqual(clone(X.C.job(o.id)), clone(o)); assert.equal((await X.C.findJob(o.id)).archived, true);
  await X.C.bringBack(o.id); assert.deepEqual(clone(X.C.job(o.id)), clone(o)); assert.equal(X.C.archivedCount(X.site.id), n - 1); X.C.reopenJob(o.id); assert.equal(X.C.job(o.id).status, 'open'); assert.equal(await X.C.findJob('nothing'), null);
  const Y = require('../app/shared/cmms.js')(X.S); assert.ok(await Y.loadOld() > 0); const q = X.site.machines.flatMap(x => Y.jobsFor(x.id)).find(w => w.done && w.done < Date.now() - 130 * D && w.kind === 'fix' && !w.declined && w.id !== o.id), was = X.C.archivedCount(X.site.id); Y.reopenJob(q.id); await X.S.settled(); assert.equal(Y.job(q.id).status, 'open'); assert.equal(Y.archivedCount(X.site.id), was - 1); assert.ok(!(await Y.archive(X.site.id)).some(w => w.id === q.id));
});
test('when space runs out, old jobs are packed away by themselves and the save lands', async () => {
  const X = idb(); year(X, 110); const ls = X.G.localStorage, set = ls.setItem, now = ls.getItem('ace-reliability-v1').length; ls.setItem = (k, v) => { if (String(v).length > now + 100) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' }); set(k, v); };
  for (let i = 0; i < 20; i++) X.C.addJob({ siteId: X.site.id, title: 'More work ' + i }); assert.ok(X.S.saveError); await new Promise(r => setTimeout(r, 60)); await X.S.settled(); assert.equal(X.S.saveError, null); assert.ok(X.C.archivedCount(X.site.id) > 100); assert.equal(X.C.jobs(X.site.id).filter(w => /^More work/.test(w.title)).length, 20);
});
test('a write to the archive that fails leaves the jobs where they were', async () => { const X = idb(); year(X, 200); const n = X.C.jobs(X.site.id).length; X.S.arch.add = () => Promise.reject(new Error('disk')); assert.equal(await X.C.tidyUp(), 0); assert.equal(X.C.jobs(X.site.id).length, n); });
test('another backend keeps all its jobs: nothing is archived under it', async () => { const X = idb(); year(X, 200); const n = X.C.jobs(X.site.id).length; let kept = clone(X.S.get()); X.S.useBackend({ name: 'fake', shared: true, read: () => kept, write: d => { kept = clone(d); } }); assert.equal(await X.C.tidyUp(), 0); assert.equal(X.C.jobs(X.site.id).length, n); });
run();
