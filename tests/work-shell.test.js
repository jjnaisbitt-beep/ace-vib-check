/* The maintenance screens' own frame (app/work/shell.js, app.js), the card that leads to them (entry.js), and what Build 3.3 added:
 * an early bearing check can become a job, and the sample plant gets its PMs and jobs once. */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const s = new Session();
const page = (main, store) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>t</title><link rel="stylesheet" href="../../shared/ace.css"><link rel="stylesheet" href="../base.css"></head><body><main id="main" class="ace-wrap">${main}</main>${store ? '<script src="../../shared/store.js"></script>' : ''}<script src="../../shared/cmms.js"></script><script src="../i18n.js"></script><script src="../shell.js" data-page="work" data-title="T"></script></body></html>`;

test('sheets: one can open over another and leaves it as it was; closing gives the page back', async () => {
  const p = await s.openHtml('app/work/_t/', page('<button id="opener">Open</button>', true)), w = p.window, d = w.document, UI = w.AceUI; let closed = 0;
  UI.sheet('Close job', '<textarea id="fix"></textarea>'); d.getElementById('fix').value = 'New belt'; UI.sheet('Who are you?', '<button>Sam</button>', { over: true, onClose: () => closed++ });
  assert.equal(d.querySelectorAll('.ace-scrim').length, 2); assert.ok(d.querySelector('.ace-scrim').hasAttribute('inert'), 'the one below is out of reach');
  UI.close(); assert.equal(closed, 1); assert.equal(d.getElementById('fix').value, 'New belt'); assert.ok(!d.querySelector('.ace-scrim').hasAttribute('inert')); assert.ok(d.querySelector('main').hasAttribute('inert'));
  UI.close(); assert.ok(!UI.isOpen()); assert.ok(!d.querySelector('main').hasAttribute('inert')); assert.ok(!d.documentElement.classList.contains('ace-lock')); p.assertClean('stacked sheets');
});
test('phone Back closes the open sheet first, one closed another way is passed over', async () => {
  const p = await s.open('app/work/'), w = p.window; w.App.go('work'); await p.settle(80); w.AceUI.sheet('A', '<p>x</p>'); await p.settle(40);
  w.history.back(); await p.settle(80); assert.ok(!w.AceUI.isOpen()); assert.equal(w.App.cur().name, 'work');
  w.AceUI.sheet('B', '<p>x</p>'); w.AceUI.close(); w.App.back(); await p.settle(120); assert.equal(w.App.cur().name, 'today'); p.assertClean('back');
});
test('storage full: one band that stays until a save works, with what to do', async () => {
  const p = await s.openHtml('app/work/_t/', page('<p>x</p>', true)), w = p.window, d = w.document, S = w.AceStore, set = w.Storage.prototype.setItem; S.addSite({ name: 'Plant' });
  w.Storage.prototype.setItem = () => { throw new w.DOMException('The quota has been exceeded.', 'QuotaExceededError'); }; S.setSettings({ company: 'a' }); await p.settle(900); S.setSettings({ company: 'b' });
  assert.equal(d.querySelectorAll('.ace-bar.full').length, 1); assert.ok(d.querySelector('.ace-bar [data-bk]') && d.querySelector('.ace-bar [data-room]')); assert.match(d.querySelector('.ace-bar').textContent, /full/);
  w.Storage.prototype.setItem = set; S.setSettings({ company: 'c' }); assert.equal(d.querySelector('.ace-bar'), null, 'gone once saving works');
  w.dispatchEvent(new w.CustomEvent('ace:storage-high')); d.querySelector('.ace-bar [data-later]').click(); w.dispatchEvent(new w.CustomEvent('ace:storage-high')); assert.equal(d.querySelector('.ace-bar'), null, 'Later is kept');
});
test('main app frame: condition words, who once, drafts, escaped rows, one h1 per screen', async () => {
  const p = await s.open('app/work/'), w = p.window, App = w.App, S = w.AceStore, C = w.AceCMMS, d = w.document;
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(App.cond), ['Not checked', 'Good', 'Okay', 'Watch it', 'Fix soon', 'Call Ace']); assert.equal(App.cond({ n: 5, key: 'down', label: 'DOWN' }), 'Down'); assert.match(App.condBadge(S.LEVELS[4]), /lv4">Fix soon</);
  const site = S.currentSite(); C.addPerson(site.id, 'Rosa'); let said = null; App.who().then(n => { said = n; }); App.who(); assert.equal(d.querySelectorAll('.ace-scrim').length, 1, 'asked once, not twice'); d.querySelector('.who-chips .chip').click(); await p.settle(20); assert.equal(said, 'Rosa'); assert.equal(C.me(), 'Rosa'); assert.equal(await App.who(), 'Rosa');
  S.setSettings({ who: '', whoAsked: false }); const q = App.who(); d.querySelector('.ace-scrim [data-skip]').click(); assert.equal(await q, ''); assert.equal(await App.who(), '', 'not asked again after Skip'); assert.ok(!w.AceUI.isOpen());
  const before = w.localStorage.getItem(S.KEY); App.draft('close-1').set({ fix: 'belt' }); assert.equal(w.localStorage.getItem(S.KEY), before, 'records are not saved for a draft'); assert.deepEqual({ ...App.draft('close-1').get() }, { fix: 'belt' }); App.draft('close-1').clear(); assert.equal(App.draft('close-1').get(), null);
  const row = App.todoRow({ job: { id: 'a' }, title: 'x', machineName: '', prio: '"><img src=x>', status: '"><img src=x>', late: 0 }); assert.ok(!/<img/.test(row), row);
  const m = S.addMachine(site.id, { name: 'Pump 1' }), j = C.addJob({ title: 'Leak', machineId: m.id });
  for (const r of ['today', 'work', 'job-' + j.id, 'pms', 'machines', 'machine-' + m.id, 'report', 'report-' + m.id, 'board', 'ace', 'parts', 'setup', 'templates', 'tags', 'more']) { w.location.hash = '#' + r; await p.settle(60); const n = [...d.querySelectorAll('h1')].filter(h => !h.closest('[hidden]')).length; assert.equal(n, 1, `${r}: ${n} h1`); }
  assert.equal(d.querySelector('.ace-header .title').tagName, 'DIV'); p.assertClean('frame');
});


// ---------- the way in ----------
const DAY = 864e5, ymd = t => { const d = new Date(t), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); };
test('the card on Home and on a machine page counts what is due, and no card shows on an empty plant', async () => {
  const q = new Session(); let p = await q.open('app/'), S = p.window.AceStore; assert.ok(!p.$('#wkIn a'), 'nothing to look after yet');
  const site = S.currentSite(), a = S.addMachine(site.id, { name: 'Pump 1' }), b = S.addMachine(site.id, { name: 'Fan 2' }); p = await q.open('app/'); assert.match(p.$('#wkIn').textContent, /Set up PMs and jobs/); assert.match(p.$('#wkIn a').getAttribute('href'), /\/app\/work\/#setup-more$/);
  S = p.window.AceStore; S.updateSite(site.id, { pms: [{ id: 'p1', machineId: a.id, title: 'Look', every: { n: 1, unit: 'week' }, next: ymd(Date.now() - 2 * DAY), steps: [] }, { id: 'p2', machineId: b.id, title: 'Look', every: { n: 1, unit: 'week' }, next: ymd(Date.now()), steps: [] }, { id: 'p3', machineId: b.id, title: 'Off', paused: true, every: { n: 1, unit: 'week' }, next: ymd(Date.now() - DAY), steps: [] }] });
  p = await q.open('app/'); assert.match(p.$('#wkIn').textContent, /1 thing late, 1 due today/); assert.match(p.$('#wkIn a').getAttribute('href'), /#today$/);
  p = await q.open('app/machine/?id=' + b.id); assert.match(p.$('#wkIn').textContent, /PMs, jobs and history1 thing due today/); assert.ok(p.$('#wkIn a').getAttribute('href').endsWith('/app/work/#machine-' + b.id)); p.assertClean('machine page'); q.close();
});
test('the sample plant gets its PMs, jobs and parts once, and its grades stay as the live pages show them', async () => {
  const q = new Session(); let p = await q.open('app/demo/'); await p.window.AceDemo.load(); const grade = () => p.window.AceStore.currentSite().machines.map(m => m.tag + p.window.AceStore.condition(m).n).join(), g = grade(); assert.ok(!p.window.AceStore.currentSite().pms);
  p = await q.open('app/work/'); await p.settle(300); const n = () => { const x = p.window.AceStore.currentSite(); return [x.pms.length, x.wos.length, x.parts.length].join(); }, was = n(); assert.ok(p.window.AceStore.currentSite().wos.length > 20); assert.equal(grade(), g);
  p = await q.open('app/work/#work'); await p.settle(200); assert.equal(n(), was, 'not twice'); p.assertClean('sample'); q.close();
});

// ---------- the early bearing check ----------
test('a bearing pattern on a GOOD machine shows up, becomes a job, and the grade stays as it was', async () => {
  const q = new Session(); let p = await q.open('app/work/'), S = p.window.AceStore; const t = Date.now() - 3600e3;
  const m = S.addMachine(S.currentSite().id, { name: 'Mixer', type: 'motor', spots: [{ id: 's1', name: 'Drive end' }] }), line = { t, tool: 'vib', level: 1, text: 'Drive end 0.05 in/s.', data: { spot: 's1', spotName: 'Drive end', value: .05, mode: 'sensor', bearing: { v: 1, found: true, top: 136.4, f0: 34.1, order: 3.1, prom: 20 } } };
  S.log(m.id, line); p = await q.open('app/work/#machine-' + m.id); await p.settle(100); const w = p.window, C = w.AceCMMS; S = w.AceStore; const mm = S.machine(m.id);
  if (!w.AceBearing.flags(mm).length) return assert.fail('the test reading is not in the form bearing.js reads: ' + JSON.stringify(mm.log));
  assert.equal(S.condition(mm).n, 1); const f = C.findings().filter(x => x.machine.id === m.id); assert.equal(f.length, 1); assert.equal(f[0].cond.early, 'bearing'); assert.match(f[0].cond.text, /^Drive end: Possible bearing problem \(early check\)/);
  const j = C.jobFromFinding(m.id); assert.equal(j.from.early, 'bearing'); assert.equal(C.findings().filter(x => x.machine.id === m.id).length, 0, 'one job is enough'); assert.equal(S.condition(mm).n, 1, 'the grade does not change');
  C.closeJob(j.id, { fix: 'New bearing' }); assert.equal(C.lookAt(S.machine(m.id)).early, undefined, 'a repair clears it'); p.assertClean('bearing'); q.close();
});
test('work a person adds on the sample plant is kept apart from the made-up jobs', async () => {
  const q = new Session(); let p = await q.open('app/demo/'); await p.window.AceDemo.load(); p = await q.open('app/work/'); await p.settle(300); const S = p.window.AceStore, C = p.window.AceCMMS, j = C.addJob({ title: 'My own job' });
  assert.ok(C.job(j.id)); p = await q.open('app/work/#work'); assert.ok(p.window.AceCMMS.job(j.id), 'still there after a reload'); q.close();
});
test('nothing made up is sent: on the sample plant the email button says so, on a real machine added there it opens the email', async () => {
  const q = new Session(); let p = await q.open('app/demo/'); await p.window.AceDemo.load(); p = await q.open('app/work/#askace-demo-m01'); await p.settle(300); let w = p.window; const mail = () => p.$('main a[href^="mailto:"]');
  const tap = () => { const e = new w.MouseEvent('click', { bubbles: true, cancelable: true }); mail().dispatchEvent(e); return e.defaultPrevented; };
  assert.ok(tap()); await p.settle(60); assert.match(p.$('.ace-sheet').textContent, /This is a sample[^]*made up\. Nothing was sent/); assert.match(p.$('.ace-sheet [data-look]').getAttribute('href'), /subject=SAMPLE%3A%20/); assert.ok(!w.AceStore.settings().acePending); w.AceUI.close();
  const m = w.AceStore.addMachine(w.AceStore.currentSite().id, { name: 'My pump' }); w.App.go('askace', m.id); await p.settle(300); w.document.addEventListener('click', e => { w.__went = !e.defaultPrevented; e.preventDefault(); }); tap(); assert.ok(w.__went, 'real machine, real email'); q.close();
});
run({ title: 'work-shell.test.js: the maintenance frame, the way in, and the early bearing check' });
