/* Work, PM calendar, one PM, the PM editor and the library, used the way a person would. */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const wide = w => { w.matchMedia = q => ({ matches: /min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }); };
let s, p, C, S, W, D;
const go = async (hash, opts) => { p = await s.open('app/work/#' + hash, opts); C = p.window.AceCMMS; S = p.window.AceStore; W = p.window; D = p.document; return p; };
const main = () => D.getElementById('view').textContent.replace(/\s+/g, ' ');
const sheet = () => p.$('.ace-sheet');
const type = async (sel, v) => { const i = typeof sel === 'string' ? p.$(sel) : sel; i.value = v; i.dispatchEvent(new W.Event('input', { bubbles: true })); i.dispatchEvent(new W.Event('change', { bubbles: true })); await p.settle(20); };
const submit = async () => { sheet().querySelector('form').dispatchEvent(new W.Event('submit', { bubbles: true, cancelable: true })); await p.settle(); };
const press = t => p.click([...(sheet() || D).querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t)));
const drag = async (from, to) => { const ev = (el, n) => el.dispatchEvent(new W.Event(n, { bubbles: true, cancelable: true })); ev(from, 'dragstart'); ev(to, 'dragover'); ev(to, 'drop'); await p.settle(); };
const id = hash => hash.replace(/^#[a-z]+-/, '');
const clean = () => { p.assertClean(p.rel); };

test('sample plant loads', async () => { s = new Session(); await s.open('app/demo/'); await s.current.window.AceDemo.load(); await s.current.settle(); });

test('work: tabs count what is really there, and every open job is listed', async () => {
  await go('work'); const td = C.todo();
  const n = k => { const i = p.$(`.wk-seg a[href="#work-${k}"] i`); return i ? Number(i.textContent) : 0; };
  assert.equal(n('new'), td.filter(x => x.status === 'new').length); assert.equal(n('open'), td.filter(x => x.status === 'open').length); assert.equal(n('wait'), td.filter(x => x.status === 'wait').length);
  assert.equal(p.$$('.todos .todo').length, td.filter(x => x.status === 'open').length); clean();
});
test('work: search finds words, machines and people, and says so when nothing matches', async () => {
  await type('.wk-find input', 'luis'); assert.ok(p.$$('.todo').length > 0); assert.ok(p.$$('.todo').every(x => /Luis/.test(x.textContent)));
  await type('.wk-find input', 'coupling boiler'); assert.equal(p.$$('.todo').length, 1); await type('.wk-find input', 'zzzz'); assert.match(main(), /Nothing matches/); await type('.wk-find input', '');
});
test('work: accept a request in place with how soon and who, including a new name', async () => {
  await go('work-new'); const r = C.todo().find(x => x.status === 'new').job; await p.click('[data-yes]'); await p.click(sheet().querySelector('[data-g="prio"][data-v="2"]')); await press('Someone new'); await type('.wk-whonew', 'Ana'); await submit(); assert.match(sheet().textContent, /Who are you/); await p.click([...sheet().querySelectorAll('.chip')].find(b => b.textContent === 'Rosa'));
  const w = C.job(r.id); assert.equal(w.status, 'open'); assert.equal(w.prio, 2); assert.equal(w.who, 'Ana'); assert.ok(C.people().includes('Ana')); assert.equal(w.accepted.by, 'Rosa', 'who said yes is on the record'); assert.equal(sheet(), null); assert.match(main(), /No new requests/); clean();
});
test('work: not needed closes with a reason, without looking like a repair', async () => {
  const m = S.currentSite().machines[0], lv = S.condition(m).n, w = C.addJob({ title: 'Smells odd', machineId: m.id, status: 'new' }); await go('work-new'); await p.click(`[data-no="${w.id}"]`); await press('Already fixed');
  const j = C.job(w.id), log = S.machine(m.id).log.slice(-1)[0]; assert.equal(j.status, 'done'); assert.equal(j.declined, true); assert.equal(j.why, 'Already fixed'); assert.ok(C.job(w.id), 'never deleted'); assert.match(log.text, /^Not needed/); assert.ok(!log.fixed); assert.equal(S.condition(S.machine(m.id)).n, lv);
  await go('work-done'); assert.match(main(), /Not needed: Already fixed/); await press('Repairs'); assert.doesNotMatch(main(), /Smells odd/); await press('Not needed'); assert.match(main(), /Smells odd/); assert.equal(p.$$('.wk-done li').length, C.jobs().filter(x => x.declined).length); clean();
});
test('work: finished jobs are grouped by day with who and what, newest first', async () => {
  await go('work-done');
  const days = p.$$('.wk-day h2').map(x => x.textContent); assert.equal(new Set(days).size, days.length); assert.equal(days[0], 'Today');
  await p.click([...p.$$('.chip')].find(b => b.textContent === 'Repairs')); assert.match(main(), /Replaced the output seal/); assert.doesNotMatch(p.$$('.wk-done').map(x => x.textContent).join(), /Weekly look and listen/);
});
test('work: add a job needs a title, then lands on the list', async () => {
  await go('work'); await p.click('[data-add]'); await submit(); assert.match(sheet().textContent, /Say what needs doing first/); await type('#wkT', 'Paint <b>the</b> rail'); await p.click(sheet().querySelector('[data-g="prio"][data-v="3"]')); await press('Tomorrow'); await submit();
  const w = C.jobs().slice(-1)[0]; assert.equal(w.title, 'Paint <b>the</b> rail'); assert.equal(w.prio, 3); assert.equal(C.diffDays(w.due, C.today()), 1); assert.match(main(), /Paint <b>the<\/b> rail/); clean();
});
test('work on a laptop: board columns, dragging a card, and a list that sorts', async () => {
  await go('work', { beforeParse: wide }); assert.equal(p.$$('.wk-col').length, 4); const w = C.jobs().find(x => x.title === 'Coupling guard rattles');
  await drag(p.$(`[data-key="job-${w.id}"]`), p.$('[data-col="wait"]')); assert.ok(sheet()); await press('Parts'); assert.equal(C.job(w.id).status, 'wait'); assert.equal(C.job(w.id).waitFor, 'Parts');
  await drag(p.$(`[data-key="job-${w.id}"]`), p.$('[data-col="open"]')); assert.equal(C.job(w.id).status, 'open'); clean();
  await go('work-all', { beforeParse: wide }); await p.click('[data-sort="title"]'); const t = p.$$('.wk-tbl tbody .t').map(x => x.textContent.trim().toLowerCase()); assert.deepEqual(t, t.slice().sort()); assert.equal(p.$('th[aria-sort]').getAttribute('aria-sort'), 'ascending'); clean();
});

test('calendar on a phone: every day opens its own list, and Move changes the date', async () => {
  await go('pms'); assert.match(main(), /of PMs a week/); const cal = C.calendar(null, 7), d = cal.find((x, i) => i && x.items.length > 1 && x.items.some(y => y.pm.next === x.date)); await p.click(`.pmx-d[data-d="${d.date}"]`); assert.equal(p.$$('[data-day] li').length, d.items.length);
  const b = p.$('[data-day] [data-move]'), pid = b.dataset.move; await p.click(b); const to = C.addEvery(C.today(), { n: 5, unit: 'day' }); await p.click(sheet().querySelector(`[data-d="${to}"]`)); assert.equal(C.pm(pid).next, to); assert.equal(sheet(), null); clean();
});
test('calendar: moving a late PM leaves a line in the history; no moving into the past', async () => {
  const x = C.todo().find(y => y.pm && !y.job && y.late > 0).pm, was = x.next, to = C.addEvery(C.today(), { n: 2, unit: 'day' }); assert.equal(W.AcePm.setDay(x.id, '2020-01-01'), null); W.AcePm.setDay(x.id, to); assert.equal(C.pm(x.id).next, to);
  const e = S.machine(x.machineId).log.slice(-1)[0]; assert.ok(e.data.moved); assert.equal(e.data.due, was);
});
test('calendar on a laptop: five weeks, drag moves the PM, later weeks open', async () => {
  await go('pms', { beforeParse: wide }); assert.equal(p.$$('.pmx-c').length, 35); const a = p.$('[data-drag]'), pid = a.dataset.drag, to = C.addEvery(C.today(), { n: 8, unit: 'day' }); await drag(a, p.$(`.pmx-c[data-day="${to}"]`)); assert.equal(C.pm(pid).next, to); assert.ok(p.$(`.pmx-c[data-day="${to}"] [data-drag="${pid}"]`));
  await p.click('[data-pg="1"]'); assert.equal(p.$$('.pmx-c').length, 35); assert.ok(p.$$('.pmx-p').length > 3); clean();
});
test('a schedule bigger than the crew says so and names the PM that takes the most', async () => {
  const m = S.currentSite().machines[0], big = C.addPm({ machineId: m.id, title: 'Huge daily clean', every: { n: 1, unit: 'day' }, minutes: 600, next: C.today() }); const f = W.AcePm.fit(); assert.equal(f.level, 3); assert.equal(f.big.id, big.id);
  W.App.go('pms'); W.App.refresh(); await p.settle(); assert.match(main(), /That is a lot/); assert.match(p.$('[data-tip="load"]').textContent, /Huge daily clean/); C.removePm(big.id); assert.ok(W.AcePm.fit().level < 3);
});
test('advice to do less never points at a safety, legal or insurer check', async () => {
  const m = S.currentSite().machines[0], mk = f => C.addPm(Object.assign({ machineId: m.id, every: { n: 1, unit: 'day' }, minutes: 900, next: C.today() }, f)), a = [mk({ title: 'Test the low water cutoff' }), mk({ title: 'Yearly crane inspection', certified: true }), mk({ title: 'Walk', steps: [{ text: 'Check the brakes', danger: true }] })];
  assert.ok(a.every(x => W.AcePm.guarded(x))); assert.ok(!W.AcePm.guarded({ title: 'Weekly look and listen', steps: [] })); const f = W.AcePm.fit(); assert.equal(f.level, 3); assert.ok(!a.some(x => x.id === f.big.id));
  W.App.go('pms'); W.App.refresh(); await p.settle(); assert.match(p.$('[data-tip="load"]').textContent, /Never cut back a safety check/); assert.equal(p.$$('[data-ace="load"]').length, 1); a.forEach(x => C.removePm(x.id));
});
test('one answer on crew hours: the board and the PM page read the same number', async () => {
  const site = S.currentSite(); S.updateSite(site.id, { crewHours: 1 }); let f = W.AcePm.fit(); assert.equal(f.have, 60); assert.equal(f.level, f.load > 60 ? 3 : f.load > 48 ? 2 : 1); S.updateSite(site.id, { crewHours: 40 }); f = W.AcePm.fit(); assert.equal(f.level, 1);
  W.App.go('pms'); W.App.refresh(); await p.settle(); assert.match(main(), /The crew has 40 h a week for PMs. It fits/); assert.equal(W.AceBoard.calc().crew, 40); S.updateSite(site.id, { crewHours: null });
});
test('hours by week count every PM, the daily and the yearly ones too', async () => {
  const L = W.AcePm.weekLoad(), m = S.currentSite().machines[0]; assert.equal(L.length, 12); const y = C.addPm({ machineId: m.id, title: 'Yearly', every: { n: 1, unit: 'year' }, minutes: 200, next: C.addEvery(C.today(), { n: 1, unit: 'day' }, 30) }), d = C.addPm({ machineId: m.id, title: 'Rounds', every: { n: 1, unit: 'day' }, minutes: 10, weekdays: true, next: C.today() }), N = W.AcePm.weekLoad();
  assert.equal(N[4].min - L[4].min, 250); assert.equal(N[6].min - L[6].min, 50, 'weekdays only'); assert.equal(W.AcePm.often(d), 'Every weekday'); W.App.refresh(); await p.settle(); assert.equal(p.$$('[data-weekload] li:not(.line)').length, 12); C.removePm(y.id); C.removePm(d.id);
});
test('PM page: every safety line that applies, the note before you start, no name yet, one quiet offer', async () => {
  const m = S.currentSite().machines[0], x = C.addPm({ machineId: m.id, title: 'Clean the basin', every: { n: 6, unit: 'month' }, next: C.addEvery(C.today(), { n: 5, unit: 'day' }), lockout: true, qualified: true, certified: true, care: 'Drain it first.', steps: ['Drain'], src: 'Some book (interval)\nMaker (interval): https://example.com/a' });
  await go('pmplan-' + x.id); const t = main(); ['Lock it out and try it', 'qualified electrician', 'Book a specialist', 'Before you start', 'Drain it first.', 'No name on it yet'].forEach(q => assert.ok(t.includes(q), q)); assert.doesNotMatch(t, /Anyone can do it/);
  assert.match(p.$('.pmx-src').textContent, /Some book(?! \(interval)/); assert.equal(p.$$('.pmx-src small').length, 1, 'only the source with a link says it gives the timing'); assert.equal(p.$$('[data-ace]').length, 1); C.removePm(x.id); clean();
});
test('editor: weekdays, certified and the note are kept, a changed PM says so, and the same PM elsewhere can follow', async () => {
  const [a, b] = S.currentSite().machines.filter(m => m.type === S.currentSite().machines[0].type).concat(S.addMachine(null, { name: 'Twin', type: S.currentSite().machines[0].type })), mk = m => C.addPm({ machineId: m.id, title: 'Rounds', every: { n: 1, unit: 'week' }, next: C.addEvery(C.today(), { n: 3, unit: 'day' }), tpl: 'x-rounds', src: 'Maker (interval): https://example.com/a', steps: ['Look'] }), x = mk(a), y = mk(b), ids = y.steps[0].id;
  await go('pmplan-' + x.id); W.AcePm.edit(x.id); await p.settle(); await p.click(sheet().querySelector('[data-g="ev"][data-v="1 weekday"]')); await p.click('#peC'); await type('#peCare', 'Hearing protection on.'); await submit(); const g = () => C.pm(x.id);
  assert.equal(g().every.unit, 'day'); assert.equal(g().weekdays, true); assert.equal(g().certified, true); assert.equal(g().care, 'Hearing protection on.'); assert.ok(g().changed); assert.match(sheet().textContent, /Change the others too/); await p.click('[data-yes]');
  assert.equal(C.pm(y.id).weekdays, true); assert.equal(C.pm(y.id).steps[0].id, ids); assert.match(main(), /Changed by your plant/); assert.match(main(), /Every weekday/); C.removePm(x.id); C.removePm(y.id); clean();
});
test('by machine: every PM is there, and machines with none point to the library', async () => {
  const bare = S.addMachine(null, { name: 'New blower', type: 'belt_fan' }); await go('pms-machines'); assert.equal(p.$$('.pmx-m .r').length, C.pms().length); assert.ok(p.$(`.pmx-bare a[href="#templates-${bare.id}"]`)); await type('.wk-find input', 'engine room'); assert.ok(p.$$('.pmx-m').length >= 1 && p.$$('.pmx-m').length < 5); clean();
});

test('a PM that is not due shows its page: steps, past times, reading trend', async () => {
  await go('pm-dpm-p110w'); const n = C.jobs().filter(w => w.pmId === 'dpm-p110w' && w.status === 'done').length; assert.match(main(), /Listen for new noise/); assert.match(main(), new RegExp(n + ' on record')); const tr = W.AcePm.trend('dpm-p110w'); assert.equal(tr.length, 1); assert.equal(tr[0].points.length, n); assert.ok(tr[0].points.every((x, i, a) => !i || x.t >= a[i - 1].t)); assert.ok(p.$('.pmx-tr svg'));
  assert.equal(C.openJobForPm('dpm-p110w'), null, 'looking makes no job'); clean();
});
test('Do it now opens the job screen early; leaving and coming back shows the page again', async () => {
  await go('pmplan-dpm-p110w'); await p.click('[data-a="now"]'); assert.equal(W.location.hash, '#pm-dpm-p110w'); assert.ok(p.$('a[href="#pmplan-dpm-p110w"]')); assert.equal(p.$('.pmx-hero'), null); assert.equal(p.$('[data-a="skip"]'), null);
  W.App.go('pms'); await p.settle(); W.App.go('pm', 'dpm-p110w'); await p.settle(); assert.ok(p.$('[data-a="skip"]')); clean();
});
test('skip asks why, moves to the next date and writes it down', async () => {
  await go('pmplan-dpm-p110w'); const was = C.pm('dpm-p110w').next; await p.click('[data-a="skip"]'); assert.match(sheet().textContent, /counts as not done in PM on time/); await press('The machine is not running'); const x = C.pm('dpm-p110w'); assert.equal(x.next, C.addEvery(was < C.today() ? C.today() : was, x.every)); assert.match(main(), /Skipped/); assert.match(main(), /The machine is not running/); clean();
});
test('pause takes it off the lists, starting again brings it back today at the earliest', async () => {
  await p.click('[data-a="pause"]'); assert.ok(C.pm('dpm-p110w').paused); assert.match(main(), /This PM is paused/); C.updatePm('dpm-p110w', { next: '2020-01-01' }); assert.ok(!C.todo().some(x => x.pm && x.pm.id === 'dpm-p110w')); await p.click('[data-a="resume"]'); assert.equal(C.pm('dpm-p110w').paused, false); assert.equal(C.pm('dpm-p110w').next, C.today()); clean();
});
test('delete asks first and keeps the history', async () => {
  const n = C.jobs().filter(w => w.pmId === 'dpm-mx2m').length; assert.ok(n); await go('pmplan-dpm-mx2m'); await p.click('[data-a="del"]'); await p.click('[data-no]'); assert.ok(C.pm('dpm-mx2m')); await p.click('[data-a="del"]'); await p.click('[data-yes]', 400); assert.equal(C.pm('dpm-mx2m'), null); assert.equal(C.jobs().filter(w => w.pmId === 'dpm-mx2m').length, n); assert.equal(W.location.hash, '#pms');
  await go('pm-dpm-mx2m'); assert.match(main(), /This PM is not here/); clean();
});

test('editor: a new PM with a custom interval, a reading with limits and steps in order', async () => {
  await go('pms'); const m = S.currentSite().machines[1], res = W.AcePm.edit(null, { machineId: m.id }); await p.settle(); await submit(); assert.match(sheet().textContent, /Give it a name first/);
  await type('#peT', 'Check amps'); await p.click(sheet().querySelector('[data-g="ev"][data-v="+"]')); await type('#peN', '10'); await type('#peU', 'day'); await type('[data-i="0"] [data-f="text"]', 'Amps leg A'); await type('[data-i="0"] [data-f="kind"]', 'reading'); await type('[data-i="0"] [data-f="unit"]', 'A'); await type('[data-i="0"] [data-f="warn"]', '40'); await type('[data-i="0"] [data-f="alert"]', '45,5');
  await press('Add a step'); await type('[data-i="1"] [data-f="text"]', 'Look at the fan'); await p.click('[data-i="1"] [data-mv="-1"]'); await press('Add a step'); await p.click('#peQ'); await submit(); const x = await res;
  assert.equal(x.every.n + x.every.unit, '10day'); assert.deepEqual([...x.steps].map(q => q.text), ['Look at the fan', 'Amps leg A'], 'empty steps are dropped'); const r = x.steps[1]; assert.equal(r.kind, 'reading'); assert.equal(r.warn, 40); assert.equal(r.alert, 45.5); assert.equal(x.machineId, m.id); clean();
});
test('editor: changing a PM keeps its steps, so the reading trend goes on', async () => {
  const x = C.pm('dpm-ac2w'), ids = x.steps.map(q => q.id), n = W.AcePm.trend('dpm-ac2w')[0].points.length; const res = W.AcePm.edit('dpm-ac2w'); await p.settle(); await p.click(sheet().querySelector('[data-g="ev"][data-v="2 week"]')); await type('#peMin', '12'); await submit(); const y = await res; assert.equal(y.steps.map(q => q.id).join(), ids.join()); assert.equal(y.every.n, 2); assert.equal(y.minutes, 12); assert.equal(W.AcePm.trend('dpm-ac2w')[0].points.length, n);
  const none = W.AcePm.edit('dpm-ac2w'); await p.settle(); await p.click('[data-close]'); assert.equal(await none, null, 'closing changes nothing');
});

const LIB = () => { W.AceTypes = { list: [{ key: 'belt_fan', name: 'Belt fan', group: 'Fans' }, { key: 'motor', name: 'Motor', group: 'Motors' }], name: k => k }; const ts = [{ id: 't1', type: 'belt_fan', title: 'Belt check', every: { n: 1, unit: 'month' }, minutes: 10, core: true, steps: ['Look'], src: [{ name: 'Maker', url: 'https://example.com/m' }, { name: 'Bad', url: 'javascript:alert(1)' }] }, { id: 't2', type: 'belt_fan', title: 'Grease', every: { n: 6, unit: 'month' }, minutes: 20, steps: ['Grease'], src: [] }];
  W.AceTemplates = { forType: k => ts.filter(t => t.type === k), apply: (mid, list, o) => list.map(t => C.addPm({ machineId: mid, title: t.title, every: t.every, next: o.start, steps: t.steps, tpl: t.id })) }; };
test('library: opens by kind of machine, ticks the usual ones, adds them once', async () => {
  await go('pms'); LIB(); const m = S.currentSite().machines.find(x => x.name === 'New blower'); W.App.go('templates'); await p.settle(); assert.ok(p.$('a[href="#templates-belt-fan"]')); assert.equal(p.$('a[href="#templates-motor"]'), null, 'kinds with nothing ready are left out');
  W.App.go('templates', m.id); await p.settle(); assert.deepEqual(p.$$('.pmx-lib input').map(i => i.checked), [true, false]); assert.equal(p.$('.pmx-src a').getAttribute('href'), 'https://example.com/m'); assert.ok(!D.body.innerHTML.includes('href="javascript'));
  await p.click('[data-apply]'); await submit(); assert.equal(C.pmsFor(m.id).length, 1); assert.equal(W.location.hash, '#machine-' + m.id); W.App.go('templates', m.id); await p.settle(); assert.ok(p.$('.pmx-lib input').disabled); assert.match(main(), /Already on this machine/);
});
test('library missing: says so and still lets you write one', async () => { W.AceTemplates = undefined; W.AceTypes = undefined; W.App.go('templates'); await p.settle(); assert.match(main(), /did not load/); await p.click('[data-own]'); assert.ok(p.$('#peT')); });
test('the real library works from end to end', async ctx => {
  await go('templates'); if (!W.AceTemplates) return ctx.skip('templates.js is not built yet'); assert.ok(p.$$('.pmx-types a').length >= 10); for (const a of p.$$('.pmx-types a').map(x => x.getAttribute('href'))) { W.location.hash = a; await p.settle(5); assert.ok(p.$$('.pmx-lib > li').length, a); assert.ok(p.$('.pmx-lib input:checked'), a + ' has a usual one'); }
  const m = S.addMachine(null, { name: 'Spare pump', type: 'frame_pump' }); W.App.go('templates', m.id); await p.settle(); const n = p.$$('.pmx-lib input:checked').length; await p.click('[data-apply]'); await submit(); assert.equal(C.pmsFor(m.id).length, n); const x = C.pmsFor(m.id)[0]; W.App.go('pmplan', x.id); await p.settle(); assert.ok(p.$('.pmx-src a[href^="https://"]')); assert.match(main(), /The maker's manual and your site's rules win/); clean();
});
test('a big plant: long lists start short, say how much is left, and every daily check names its machine', async () => {
  s = new Session(); await go('work'); const site = S.currentSite();
  for (let i = 0; i < 60; i++) { const m = S.addMachine(site.id, { name: 'Hoist ' + i, type: 'hoist' }); C.addPm({ machineId: m.id, title: 'Look before use', every: { n: 1, unit: 'day' }, next: C.today(), minutes: 3 }); }
  await go('work'); assert.equal(p.$$('.todos .todo').length, 25); assert.match(p.$('.wk-seg a[href="#work-open"]').textContent, /60/); await p.click('[data-morein="open"]'); assert.equal(p.$$('.todos .todo').length, 60); assert.ok(!p.$('[data-morein]')); clean();
  await type('.wk-find input', 'hoist 59'); assert.equal(p.$$('.todos .todo').length, 1, 'search looks at all of them');
  await go('pms'); const hid = () => p.$$('.pmx-list > li').filter(x => x.hidden).length; assert.equal(hid(), 35); await p.click('[data-daymore]'); assert.equal(hid(), 0);
  await go('pms', { beforeParse: wide }); const pills = () => p.$$('.pmx-ev a').filter(x => !x.hidden); assert.equal(pills().length, 5); assert.ok(pills().every(x => /Hoist \d+/.test(x.textContent))); await p.click('[data-evmore]'); assert.equal(pills().length, 60); clean();
});
test('empty plant: every screen says what to do next', async () => {
  s = new Session(); for (const [h, re] of [['work', /Set up my plant|All caught up/], ['work-done', /Nothing finished yet/], ['pms', /Add a machine first/], ['pms-machines', /Add a machine first/], ['templates', /./], ['pm-nope', /not here/]]) for (const b of [null, wide]) { await go(h, b ? { beforeParse: b } : {}); assert.match(main(), re, h); clean(); }
});
run();
