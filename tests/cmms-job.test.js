/* Doing and closing work: repairs, PM checks, the close-out sheet, undo, and reporting a problem. Counts the taps. */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const s = new Session(); let p, C, S, taps = 0;
const tap = async (t, ms) => { taps++; return p.click(t, ms); };
const type = async (sel, v) => { const i = typeof sel === 'string' ? p.$(sel) : sel; i.value = v; i.dispatchEvent(new p.window.Event('input', { bubbles: true })); await p.settle(10); };
const go = async h => { p.window.location.hash = h; await p.settle(80); };
const has = re => assert.match(p.text(), re);
const btn = re => { const b = p.$$('button,a').find(x => !x.closest('[hidden]') && re.test(x.textContent)); assert.ok(b, 'button ' + re); return b; };
async function plant() {   // a small clean plant, no name set on the device
  p = await s.open('app/work/'); S = p.window.AceStore; C = p.window.AceCMMS; const site = S.addSite({ name: 'Test plant' });
  const pump = S.addMachine(site.id, { name: 'Feed <b>pump</b>', tag: 'P-1', type: 'frame_pump', area: 'Boiler house' }), fan = S.addMachine(site.id, { name: 'Tower fan', type: 'belt_fan' }); return { site, pump, fan };
}
let X;
const weekly = (o) => C.addPm(Object.assign({ machineId: X.pump.id, title: 'Weekly look', every: { n: 1, unit: 'week' }, next: C.today(), minutes: 8, steps: ['Listen', 'Look for leaks', 'Guard tight', { text: 'Bearing temperature', kind: 'reading', unit: '°F', warn: 160, alert: 180 }] }, o || {}));
const iAm = async n => { const b = p.$$('.who-chips .chip').find(x => x.textContent === n); if (b) return p.click(b, 120); await type('#aceWho', n); p.$('.ace-sheet form #aceWho').form.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true })); await p.settle(120); };
const undo = async () => { await p.settle(650); await p.click('[data-undo]'); };   // Undo sleeps for a moment, so a double tap can't reach it
const pmScreen = async id => { if (p.window.location.hash !== '#pm-' + id) await go('#pm-' + id); if (!p.$('.jb-pm')) { p.window.AceJob.renderPmJob(p.$('#view'), id); await p.settle(20); } };   // works with or without the PM screen

test('repair: opened to closed in three taps, with what was done on record', async () => {
  X = await plant(); const j = C.addJob({ machineId: X.pump.id, title: 'Seal drips', by: 'Rosa', note: 'Wet floor' });
  await go('#job-' + j.id); has(/Seal drips/); has(/Wet floor/); has(/Reported by Rosa/); assert.ok(p.$('.jb-top').textContent.includes('Feed <b>pump</b>'));
  taps = 0; await tap('[data-act=done]'); await tap('[data-t=Adjusted]'); assert.equal(p.$('[data-close-job]').disabled, false); await tap('[data-close-job]');
  has(/Who are you/); assert.equal(C.job(j.id).status, 'open'); await iAm('Sam'); assert.equal(C.job(j.id).doneBy, 'Sam'); assert.equal(S.settings().who, 'Sam');
  assert.equal(taps, 3); const w = C.job(j.id); assert.equal(w.status, 'done'); assert.deepEqual([...w.tags], ['Adjusted']); has(/Job 1 is closed/);
  assert.match(C.history(X.pump.id)[0].text, /^Fixed: Seal drips/); p.assertClean();
});
test('undo opens it again and takes the line out of the history', async () => {
  const j = C.jobs()[0]; await p.click('[data-undo]'); assert.equal(C.job(j.id).status, 'done', 'a tap in the first moment does nothing'); await undo(); assert.equal(C.job(j.id).status, 'open'); assert.doesNotMatch(C.history(X.pump.id)[0].text, /^Fixed/); assert.ok(p.$('[data-act=done]'));
});
test('two taps are enough, and a finished job shows a clean record that can be reopened', async () => {
  const j = C.jobs()[0]; taps = 0; await tap('[data-act=done]'); await tap('[data-close-job]'); assert.equal(taps, 2); assert.equal(C.job(j.id).status, 'done');
  await go('#work'); await go('#job-' + j.id); has(/Closed/); assert.equal(p.$('.jb-win'), null); await p.click('[data-re]'); assert.equal(C.job(j.id).status, 'open'); p.assertClean();
});
test('note, time, name and parts from the sheet land on the job and the shelf', async () => {
  const j = C.jobs()[0], belt = C.addPart({ name: 'Seal 1.5', qty: 2, min: 1, machineIds: [X.pump.id] });
  await go('#work'); await go('#job-' + j.id); await p.click('[data-act=done]'); assert.equal(p.$('[data-pbox]').hidden, true); await p.click('[data-t="Replaced a part"]'); assert.equal(p.$('[data-pbox]').hidden, false);
  await p.click('.ace-sheet [data-more]'); await type('.ace-sheet [data-pname]', 'O-ring'); await type('[data-fix]', 'New seal'); await p.click('[data-m="30"]'); has(/As Sam/); await p.click('[data-close-job]');
  const w = C.job(j.id); assert.equal(w.fix, 'New seal'); assert.equal(w.minutes, 30); assert.equal(w.doneBy, 'Sam'); assert.equal(S.settings().who, 'Sam'); assert.deepEqual([...w.parts].map(x => [x.name, x.qty]), [['Seal 1.5', 1], ['O-ring', 1]]);
  assert.equal(C.part(belt.id).qty, 1); has(/Seal 1.5: 1 left/); await undo(); assert.equal(C.part(belt.id).qty, 2); C.closeJob(j.id, {});
});
test('the finding question shows only when it applies, and only a yes clears the machine', async () => {
  S.log(X.pump.id, { tool: 'vib', level: 4, text: 'Shaking at the pump end' }); const a = C.addJob({ machineId: X.pump.id, title: 'Loose guard' });
  await go('#job-' + a.id); await p.click('[data-act=done]'); has(/Did this also take care of this/); has(/Shaking at the pump end/); await p.click('[data-close-job]'); assert.equal(S.condition(X.pump).n, 4);
  await undo(); await p.click('[data-act=done]'); await p.click('[data-c="1"]'); await p.click('[data-close-job]'); assert.equal(S.condition(X.pump).n, 0); has(/Take a new reading/);
  S.log(X.pump.id, { tool: 'vib', level: 5, text: 'Bad bearing' }); const b = C.jobFromFinding(X.pump.id); await go('#job-' + b.id); has(/Bad bearing/); has(/Call Ace/); await p.click('[data-act=done]'); assert.equal(p.$('[data-clears]'), null); await p.click('[data-close-job]'); assert.equal(S.condition(X.pump).n, 0); p.assertClean();
});
test('looking at a due PM creates nothing; the first tap starts it and moves the address without a redraw', async () => {
  X.pm = weekly({ lockout: true }); const n = C.jobs().length; await go('#pm-' + X.pm.id); await pmScreen(X.pm.id); assert.equal(C.jobs().length, n); has(/Lock it out/); has(/Should stay under 160 °F/);
  const root = p.$('.jb-pm'); await p.click('[data-yes]'); assert.equal(C.jobs().length, n + 1); const j = C.openJobForPm(X.pm.id); assert.equal(p.window.location.hash, '#job-' + j.id); assert.equal(p.$('.jb-pm'), root); assert.equal(j.steps[0].ok, true);
  await p.click('[data-yes]'); assert.equal(C.stepAnswered(j.steps[0]), false, 'tapping again takes it back'); await p.click('[data-yes]');
});
test('all good marks the plain checks and never the readings; finish asks about what is left', async () => {
  const j = C.openJobForPm(X.pm.id); await p.click('[data-act=allgood]'); assert.equal(j.steps.filter(x => x.ok === true).length, 3); assert.equal(C.stepAnswered(j.steps[3]), false);
  await p.click('[data-act=finish]'); assert.equal(j.status, 'open'); has(/1 step left/); p.window.AceUI.close();
  await type('[data-val]', '172'); assert.equal(j.steps[3].level, 3); has(/High\. Worth a look/); await type('[data-val]', '181'); has(/Too high/); await type('[data-val]', '98,5'); assert.equal(j.steps[3].value, '98.5'); assert.equal(j.steps[3].level, 1);
  await p.click('[data-act=finish]'); assert.equal(j.status, 'done'); has(/Done: Weekly look/); has(/take your lock off/); has(/Next time/); assert.equal(C.pm(X.pm.id).next, C.addEvery(C.today(), { n: 1, unit: 'week' })); p.assertClean();
});
test('a PM with nothing wrong takes a tap for all good, one number and a tap to finish; last time shows', async () => {
  const pm = C.pm(X.pm.id); C.updatePm(pm.id, { next: C.today() }); await go('#work'); await go('#pm-' + pm.id); await pmScreen(pm.id); has(/Last time 98.5 °F/);
  taps = 0; await tap('[data-act=allgood]'); await type('[data-val]', '120'); has(/21\.5 °F higher than last time/); await tap('[data-act=finish]'); assert.equal(taps, 2); assert.equal(C.openJobForPm(pm.id), null);
});
test('a problem keeps going, makes a job, and undo takes that job away again', async () => {
  const pm = C.pm(X.pm.id), last = pm.last; C.updatePm(pm.id, { next: C.today() }); await go('#work'); await pmScreen(pm.id); await p.click(p.$$('[data-no]')[1]); await type(p.$$('[data-note]')[1], 'Drip at the flange');
  await p.click('[data-act=allgood]'); await type('[data-val]', '120'); const n = C.jobs().length; await p.click('[data-act=finish]'); assert.equal(C.jobs().length, n + 1); has(/1 thing found/); const fu = C.jobs()[n]; assert.match(fu.from.text, /Drip at the flange/); assert.equal(fu.title, 'Drip at the flange');
  await undo(); assert.equal(C.job(fu.id), null); assert.equal(C.history(X.pump.id).some(e => e.wo === fu.id), false); assert.ok(C.openJobForPm(pm.id)); assert.equal(C.pm(pm.id).last, last); has(/Drip at the flange|What is wrong/); assert.equal(p.$$('[data-note]')[1].value, 'Drip at the flange');
  await p.click('[data-act=finish]'); p.assertClean();
});
test('finish without the rest skips them and says so on the record', async () => {
  const pm = weekly({ title: 'Quick one' }); await pmScreen(pm.id); await p.click('[data-yes]'); const j = C.openJobForPm(pm.id); await p.click('[data-act=finish]'); await p.click('[data-anyway]'); assert.equal(j.status, 'done'); assert.equal(j.steps.filter(x => x.skipped).length, 3);
  await go('#work'); await go('#job-' + j.id); has(/Skipped/);
});
test('waiting, down, notes and details save as they are tapped', async () => {
  const j = C.addJob({ machineId: X.fan.id, title: 'Belt squeals' }); await go('#job-' + j.id); await p.click('[data-act=wait]'); await p.click('[data-w=Parts]'); assert.equal(j.status, 'wait'); has(/Waiting on parts/); await p.click('[data-act=unwait]'); assert.equal(j.status, 'open');
  await p.click('[data-act=down]'); assert.equal(j.down, true); assert.equal(p.$('[data-act=down]').getAttribute('aria-pressed'), 'true'); has(/Need a hand/); assert.ok(p.$('[data-offer] a[href^="tel:"]')); assert.equal(p.$('[data-act=ace]'), null, 'Ace is offered once'); await type('[data-newnote]', 'Ordered a <belt>'); await p.click('.jb-say1 [type=submit]'); p.$('.jb-say1').dispatchEvent(new p.window.Event('submit', { cancelable: true })); assert.equal(j.notes.length, 1); has(/Ordered a <belt>/);
  p.$('.jb-more').open = true; await p.settle(40); await p.click('[data-set=prio] [data-v="1"]'); assert.equal(j.prio, 1); await p.click('[data-set=who] [data-v=Sam]'); assert.equal(j.who, 'Sam'); has(/For Sam · Now/);
  await type('[data-newnote]', 'typed, not added'); await p.click('[data-act=done]'); assert.equal(j.notes.length, 2, 'a typed note is not lost'); p.window.AceUI.close(); p.assertClean();
});
test('report a problem: machine, what is wrong, send', async () => {
  await go('#report'); assert.equal(p.$$('.rp-m').length, 3); taps = 0; await tap(p.$$('.rp-m').find(a => /Tower fan/.test(a.textContent)), 120); has(/Belt squeals/); await tap('[data-x=Belt]'); await tap('[data-send]'); assert.equal(taps, 3);
  const w = C.jobs().at(-1); assert.equal(w.status, 'new'); assert.equal(w.title, 'Belt'); assert.equal(w.by, 'Sam'); has(/Only on this device so far/); assert.equal(w.down, false); has(new RegExp(`Job ${w.no} is on the list`)); assert.equal(p.$('.view').classList.contains('view-report'), true);
});
test('report: nothing picked asks once; stopped means now; fixing it now opens the job started', async () => {
  await p.click('[data-again]', 120); await go('#report-' + X.pump.id); const n = C.jobs().length; await p.click('[data-send]'); assert.equal(C.jobs().length, n); has(/Tap what's wrong first/);
  await p.click('[data-d="1"]'); await type('[data-text]', 'Smoke at the coupling'); await p.click('[data-now]', 120); const w = C.jobs().at(-1); assert.equal(w.status, 'open'); assert.equal(w.down, true); assert.equal(w.prio, 1); assert.equal(w.title, 'Smoke at the coupling'); assert.ok(w.started); assert.equal(w.who, 'Sam'); assert.equal(p.window.location.hash, '#job-' + w.id); p.assertClean();
});
test('report something that is not a machine, and a bad job address', async () => {
  await go('#report-other'); await type('#rpWhere', 'Dock door 3'); await p.click('[data-x="Won\'t start"]'); await p.click('[data-send]'); const w = C.jobs().at(-1); assert.equal(w.machineId, null); assert.equal(w.machineName, 'Dock door 3'); await p.click(btn(/Open the job/), 120); await go('#job-' + w.id); has(/Dock door 3/); await p.click('[data-act=done]'); await p.click('[data-close-job]'); assert.equal(w.status, 'done');
  await go('#job-nope'); has(/not on this device/); p.assertClean();
});
// ---------- fixes from the reviews ----------
test('a job is never signed for the person it was meant for', async () => {
  S.setSettings({ who: '', whoAsked: false }); const pm = weekly({ title: 'Round', who: 'Rosa', steps: ['Listen'] }); await go('#work'); await pmScreen(pm.id); await p.click('[data-yes]'); await p.click('[data-act=finish]');
  has(/Who are you/); const j = C.openJobForPm(pm.id); assert.ok(j); await p.click('[data-skip]', 120); assert.equal(C.job(j.id).status, 'done'); assert.equal(C.job(j.id).doneBy, ''); assert.doesNotMatch(p.$('.jb-stamp').textContent, /Rosa/);
  S.setSettings({ who: 'Sam', whoAsked: true }); p.assertClean();
});
test('answers land on the live record after another tab changed the data', async () => {
  const pm = weekly({ title: 'Two tabs' }); await go('#work'); await pmScreen(pm.id); await p.click('[data-yes]'); const id = C.openJobForPm(pm.id).id;
  p.$$('[data-note]')[0].focus(); S.receive(JSON.parse(JSON.stringify(S.get())));   // the store swaps its objects while a box is in use, so nothing is redrawn
  await p.click(p.$$('[data-yes]')[1]); await p.click(p.$$('[data-yes]')[2]); await type('[data-val]', '142'); assert.match(p.$('[data-act=finish]').textContent, /All 4 done/);
  await p.click('[data-act=finish]'); const w = C.job(id); assert.equal(w.status, 'done'); assert.equal(w.steps.some(x => x.skipped), false); assert.equal(w.steps[3].value, '142');
  const j = C.addJob({ machineId: X.fan.id, title: 'Two tabs fix' }); await go('#job-' + j.id); p.$('[data-newnote]').focus(); S.receive(JSON.parse(JSON.stringify(S.get()))); C.updateJob(j.id, { photos: ['a'] });
  await p.click('[data-act=down]'); assert.equal(C.job(j.id).down, true); assert.deepEqual([...C.job(j.id).photos], ['a']); await p.click('[data-act=run]'); assert.equal(C.job(j.id).down, false);
  C.closeJob(j.id, {}); await p.click('[data-act=done]'); has(/already finished somewhere else/); assert.equal(p.$('[data-close-job]'), null); p.assertClean();
});
test('quick words name the follow-up, dangerous ones come first with the care line and make it urgent', async () => {
  const pm = weekly({ title: 'Guards', steps: ['Check the guards are on', 'Listen for new noise'] }); await go('#work'); await pmScreen(pm.id); await p.click('[data-no]');
  const row = p.$('.jb-step'), w0 = row.querySelector('[data-word]'); assert.equal(w0.dataset.word, 'Guard missing'); assert.equal(row.querySelector('.rp-care').hidden, true); await p.click(w0); assert.equal(p.$('.jb-step .rp-care').hidden, false);
  await type('[data-note]', 'by the gearbox'); assert.equal(C.openJobForPm(pm.id).steps[0].note, 'Guard missing, by the gearbox'); await p.click('[data-yes]:not([aria-pressed=true])'); await p.click(p.$$('[data-no]')[0]); await p.click(p.$$('[data-yes]')[1]); await p.click('[data-act=finish]');
  const fu = C.jobs().at(-1); assert.equal(fu.title, 'Guard missing, by the gearbox'); assert.equal(fu.prio, 1); assert.equal(p.$('[data-next]').getAttribute('href'), '#job-' + fu.id); C.removeJob(fu.id); p.assertClean();
});
test('a reading without limits is never called good', async () => {
  const pm = weekly({ title: 'Pressure', steps: [{ text: 'Discharge pressure', kind: 'reading', unit: 'psi' }, { text: 'Insulation', kind: 'reading', unit: 'MΩ', alert: 5, dir: 'low' }] }); C.setStep(C.startPm(pm.id).id, pm.steps[0].id, { value: '100' }); C.closeJob(C.openJobForPm(pm.id).id, {});
  await go('#work'); await pmScreen(pm.id); await type('[data-val]', '96'); has(/Got it\. 4 psi lower than last time\./); assert.doesNotMatch(p.$('[data-say]').textContent, /Good/); await type('[data-val]', '60'); has(/That is a big change/);
  await type(p.$$('[data-val]')[1], '2'); has(/Too low\. Do not run it until someone has looked\./); p.assertClean();
});
test('before you start: every line that applies plus the note, open once and folded after', async () => {
  const pm = weekly({ title: 'Megger', lockout: true, qualified: true, certified: true, care: 'Never test through a drive.', steps: ['Prove it is dead'] }); await go('#work'); await pmScreen(pm.id);
  const d = p.$('.jb-care'); assert.equal(d.open, true); assert.equal(d.querySelectorAll('li').length, 3); assert.match(d.textContent, /Never test through a drive/); await p.click('[data-yes]'); await go('#work'); await go('#job-' + C.openJobForPm(pm.id).id); assert.equal(p.$('.jb-care').open, false); p.assertClean();
});
test('the close-out sheet and a typed note survive leaving and a reload', async () => {
  const j = C.addJob({ machineId: X.fan.id, title: 'Draft me' }); await go('#job-' + j.id); await p.click('[data-act=done]'); await p.click('[data-t=Cleaned]'); await type('[data-fix]', 'Blew out the fins'); await p.click('[data-m="15"]'); p.window.AceUI.closeAll(); await type('[data-newnote]', 'half a tho');
  p = await s.open('app/work/#job-' + j.id); S = p.window.AceStore; C = p.window.AceCMMS; assert.equal(p.$('[data-newnote]').value, 'half a tho'); await type('[data-newnote]', ''); await p.click('[data-act=done]'); has(/Picked up where you left off/); assert.equal(p.$('[data-fix]').value, 'Blew out the fins');
  assert.equal(p.$('[data-t=Cleaned]').getAttribute('aria-pressed'), 'true'); await p.click('[data-close-job]'); const w = C.job(j.id); assert.equal(w.fix, 'Blew out the fins'); assert.equal(w.minutes, 15); assert.equal(p.window.App.draft('close-' + j.id).get(), null); p.assertClean();
});
test('a report is kept with its photos until it is sent or a week has passed', async () => {
  const id = S.currentSite().machines[0].id; await S.blobs.put('photo:t:1', 'x'); await go('#report-' + id); await p.click('[data-x=Hot]'); await type('[data-text]', 'Smoke near the gearbox'); const d = p.window.App.draft('report-' + id); d.set(Object.assign(d.get(), { photos: ['photo:t:1'] }));
  p = await s.open('app/work/#report'); S = p.window.AceStore; C = p.window.AceCMMS; has(/Finish your report on/); await p.click('.rp-open', 120); await p.settle(80); assert.equal(p.$('[data-x=Hot]').getAttribute('aria-pressed'), 'true'); assert.equal(p.$('[data-text]').value, 'Smoke near the gearbox'); assert.ok(p.$('[data-pic]'));
  await p.click('[data-send]', 120); const w = C.jobs().at(-1); assert.deepEqual([...w.photos], ['photo:t:1']); assert.equal(await S.blobs.get('photo:t:1'), 'x'); assert.equal(p.window.App.draft('report-' + id).get(), null);
  await p.click('[data-again]', 120); await go('#report-' + id); await p.click('[data-x=Leak]'); const o = p.window.App.draft('report-' + id), l = p.window.App.draft('reports'); await S.blobs.put('photo:t:2', 'y'); o.set(Object.assign(o.get(), { photos: ['photo:t:2'] })); l.set({ [id]: Date.now() - 8 * 864e5 });
  await go('#work'); await go('#report'); await p.settle(60); assert.equal(o.get(), null); assert.equal(await S.blobs.get('photo:t:2'), undefined); p.assertClean();
});
test('not needed asks why, keeps the request on record and is not a repair', async () => {
  const m = S.currentSite().machines[1], j = C.addJob({ machineId: m.id, title: 'False alarm', status: 'new', note: 'Seen by nights' }), n = C.stats().fixDone; await go('#job-' + j.id); await p.click('[data-act=drop]'); await p.click('[data-r="Working as it should"]', 120);
  const w = C.job(j.id); assert.equal(w.status, 'done'); assert.equal(w.declined, true); assert.equal(w.why, 'Working as it should'); assert.equal(C.stats().fixDone, n); has(/Closed as not needed/); has(/Seen by nights/); assert.equal(p.$('.jb-stamp'), null); p.assertClean();
});
test('starting work on a request accepts it, and waiting takes the question away', async () => {
  const m = S.currentSite().machines[1], j = C.addJob({ machineId: m.id, title: 'Needs a link', status: 'new' }); await go('#job-' + j.id); assert.ok(p.$('.jb-new')); await p.click('[data-act=wait]'); await p.click('[data-w=Parts]'); assert.equal(p.$('.jb-new'), null); has(/Can't find it\? Ace can look/); await go('#work');
  const k = C.addJob({ machineId: m.id, title: 'Another', status: 'new' }); await go('#job-' + k.id); await type('[data-newnote]', 'Looked at it'); p.$('.jb-say1').dispatchEvent(new p.window.Event('submit', { cancelable: true })); await p.settle(80); assert.equal(C.job(k.id).status, 'open'); assert.equal(p.$('.jb-new'), null); p.assertClean();
});
test('passing a job on writes down who has it', async () => {
  C.addPerson(null, 'Luis'); const j = C.addJob({ title: 'Paint the rail', status: 'new' }); await go('#job-' + j.id); await p.click('[data-act=send]', 200); await p.click('[data-copy]', 60); p.window.AceUI.close(); await p.settle(200); has(/Who did you send it to/);
  await p.click(p.$$('.ace-sheet [data-n]').find(b => b.textContent === 'Luis'), 120); const w = C.job(j.id); assert.equal(w.who, 'Luis'); assert.equal(w.passed.to, 'Luis'); assert.equal(w.status, 'open'); has(/Passed on to Luis/); has(/For Luis/); p.assertClean();
});
test('a job that came from another device offers to go back', async () => {
  const j = C.addJob({ title: 'Sent to me' }); C.updateJob(j.id, { via: { from: 'Rosa', t: 1 } }); await go('#job-' + j.id); await p.click('[data-act=done]'); await p.click('[data-close-job]', 120); assert.match(p.$('[data-back]').textContent, /Send it back to Rosa/); assert.ok(p.$('[data-back]').classList.contains('btn-primary')); await p.click('[data-back]', 200); assert.ok(p.window.AceUI.isOpen()); p.window.AceUI.closeAll();
  await go('#work'); await go('#job-' + j.id); assert.ok(p.$('[data-back]')); p.assertClean();
});
test('a job can take on the machine\'s finding, and nothing says done when the device is full', async () => {
  const m = S.addMachine(S.currentSite().id, { name: 'Mixer', type: 'gear' }); S.log(m.id, { tool: 'vib', level: 4, text: 'Gear whine' }); const j = C.addJob({ machineId: m.id, title: 'Guard rattles' }); assert.equal(C.findings().length > 0, true); await go('#job-' + j.id); await p.click('[data-act=link]', 80); assert.equal(C.job(j.id).from.text, 'Gear whine'); assert.equal(C.findings().some(x => x.machine.id === m.id), false);
  const real = S.backend.write; S.backend.write = () => { throw new Error('full'); }; await p.click('[data-act=done]'); await p.click('[data-close-job]', 120); assert.equal(C.job(j.id).status, 'open'); assert.equal(p.$('.jb-win'), null); has(/Not saved/); S.backend.write = real; S.save(); await p.click('[data-act=done]'); await p.click('[data-close-job]', 120); assert.equal(C.job(j.id).status, 'done'); p.assertClean();
});
test('gloves: tapping the part name takes one, and the order list is one tap from the low line', async () => {
  const m = S.addMachine(S.currentSite().id, { name: 'Blower', type: 'dd_fan' }), pt = C.addPart({ name: 'Bearing 6205', qty: 2, min: 1, machineIds: [m.id] }), j = C.addJob({ machineId: m.id, title: 'Squeal' }); await go('#work'); await go('#job-' + j.id); await p.click('[data-act=done]'); await p.click('[data-t="Replaced a part"]');
  await p.click('.ace-sheet [data-row]'); assert.equal(p.$('.ace-sheet .jb-parts output').textContent, '1'); await p.click('.ace-sheet [data-row]'); assert.equal(p.$('.ace-sheet .jb-parts output').textContent, '1', 'a second tap on the name does not count twice');
  await p.click('[data-close-job]', 120); assert.equal(C.part(pt.id).qty, 1); assert.ok(p.$('.jb-win a[href="#parts-low"]')); p.assertClean();
});
run();
