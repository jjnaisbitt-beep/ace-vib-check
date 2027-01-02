/* Today and More: what goes in which group, what comes next, one-tap actions, first run and the all-clear moment. */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');

/** Open #today with one machine and whatever build(C, S, machine, day) adds. */
async function plant(build, o) {
  o = o || {}; const s = new Session(); const p = await s.open('app/work/', { beforeParse: w => { if (o.private) w.ACE_PRIVATE = true; if (o.before) o.before(w); } });
  const { AceStore: S, AceCMMS: C, App } = p.window, day = n => C.addEvery(C.today(), { n: 1, unit: 'day' }, n);
  if (build) { S.updateSite(S.currentSite().id, { name: 'North plant' }); const m = S.addMachine(S.currentSite().id, { name: 'Pump 1', type: 'frame_pump' }); await build(C, S, m, day); App.go('today'); await p.settle(); }
  return { s, p, S, C, App, day, w: p.window };
}
const inGroup = (p, g) => p.$$(`[data-g="${g}"] .todo b`).map(b => b.textContent);
const pmF = (m, title, next, o) => Object.assign({ machineId: m.id, title, every: { n: 1, unit: 'month' }, next, steps: ['Look'] }, o || {});

test('first run sells it and points to setup, the sample and a backup', async () => {
  const { s, p } = await plant();
  assert.ok(p.$('a[href="#setup"]')); assert.equal(p.$('#tSample').getAttribute('href'), '../demo/'); assert.ok(p.$('a[href="#in-file"]')); assert.equal(p.$('.t-gauge'), null);
  p.assertClean('first run'); s.close();
});
test('Bring in a backup opens on the file button, not on a page of settings', async () => {
  const { s, p, App, w } = await plant(); App.go('in', 'file'); await p.settle(); assert.match(p.$('#view h1').textContent, /Bring in a backup/); assert.ok(p.$('#view [data-file].btn-primary')); assert.equal(p.$('#hoPaste'), null);
  App.go('in'); await p.settle(); assert.ok(p.$('#hoPaste'), 'the plain page still takes a pasted link'); p.assertClean(); s.close();
});
test('first run in a trial copy loads the sample in place', async () => {
  const { s, p, w, S } = await plant(null, { private: true }); let n = 0;
  w.AceDemo = { load: async () => { n++; S.addMachine(S.currentSite().id, { name: 'Sample fan' }); } };
  await p.click('#tSample'); assert.equal(n, 1); assert.ok(p.$('.t-gauge')); p.assertClean(); s.close();
});
test('things land in the right group and tomorrow stays out of the count', async () => {
  const { s, p } = await plant((C, S, m, day) => {
    C.addJob({ machineId: m.id, title: 'Pump down', down: true, prio: 1, due: day(3) }); C.addJob({ machineId: m.id, title: 'Smoke', prio: 1 });
    C.addPm(pmF(m, 'Late check', day(-4))); C.addPm(pmF(m, 'Check today', day(0))); C.addPm(pmF(m, 'Check tomorrow', day(1))); C.addPm(pmF(m, 'Far away', day(40)));
    C.addJob({ machineId: m.id, title: 'Reported noise', status: 'new' }); C.addJob({ machineId: m.id, title: 'Paint it' }); C.addJob({ machineId: m.id, title: 'Next week job', due: day(9) });
    const w = C.addJob({ machineId: m.id, title: 'Needs a belt' }); C.waitJob(w.id, 'Parts');
  });
  assert.match(p.$('.t-next').textContent, /Pump down/); assert.deepEqual(inGroup(p, 'urgent'), ['Smoke']); assert.deepEqual(inGroup(p, 'late'), ['Late check']); assert.deepEqual(inGroup(p, 'today'), ['Check today']);
  assert.deepEqual(inGroup(p, 'new'), ['Reported noise']); assert.deepEqual(inGroup(p, 'open'), ['Paint it']); assert.deepEqual(inGroup(p, 'wait'), ['Needs a belt']);
  assert.match(p.$('.t-coming').textContent, /Check tomorrow/); assert.equal(p.$('.t-coming').open, false); assert.doesNotMatch(p.$('#view').textContent, /Far away|Next week job/);
  assert.match(p.$('.t-gauge').getAttribute('aria-label'), /0 of 5/); assert.equal(p.$$('.t-week li').length, 7); p.assertClean(); s.close();
});
test('Start makes the PM job once and opens it; an open job just opens', async () => {
  const { s, p, C, w } = await plant((C, S, m, day) => { C.addPm(pmF(m, 'Check today', day(0))); });
  assert.equal(C.jobs().length, 0); await p.click('[data-start]'); assert.equal(C.jobs().length, 1); assert.equal(w.location.hash, '#job-' + C.jobs()[0].id);
  w.App.go('today'); await p.settle(); assert.match(p.$('[data-start]').textContent, /Keep going/); await p.click('[data-start]'); assert.equal(C.jobs().length, 1); p.assertClean(); s.close();
});
test('Mine asks for a name once, hides work for others, says how much, and next up is mine', async () => {
  const { s, p, S } = await plant((C, S, m, day) => { C.addPm(pmF(m, 'For Rosa', day(-2), { who: 'Rosa' })); C.addPm(pmF(m, 'For Sam', day(0), { who: 'Sam' })); C.addPm(pmF(m, 'For anyone', day(0))); });
  assert.match(p.$('.t-next').textContent, /For Rosa/);
  await p.click('[data-mine="1"]'); p.$('#aceWho').value = 'sam'; p.$('.ace-sheet form').dispatchEvent(new p.window.Event('submit', { cancelable: true, bubbles: true })); await p.settle();
  assert.equal(S.settings().who, 'sam'); const v = p.$('#view').textContent; assert.match(v, /For Sam/); assert.match(v, /For anyone/); assert.doesNotMatch(v, /For Rosa/); assert.match(p.$('.t-others').textContent, /1 more/);
  await p.click('.t-others'); assert.match(p.$('#view').textContent, /For Rosa/); p.assertClean(); s.close();
});
test('a finding becomes a job in one tap, with a way to open it', async () => {
  const { s, p, C } = await plant((C, S, m) => { S.log(m.id, { tool: 'vib', level: 4, text: 'Shaking <b>hard</b>' }); });
  assert.match(p.$('.t-finds').textContent, /Shaking <b>hard<\/b>/); await p.click('[data-find]');
  assert.equal(C.jobs().length, 1); assert.equal(C.jobs()[0].from.level, 4); assert.equal(p.$('.t-finds'), null); assert.equal(p.$('.ace-toast a').getAttribute('href'), '#job-' + C.jobs()[0].id); p.assertClean(); s.close();
});
test('closing the last one clears the gauge and celebrates once a day', async () => {
  const { s, p, C, S, w } = await plant((C, S, m, day) => { C.addPm(pmF(m, 'A', day(0))); C.addPm(pmF(m, 'B', day(0))); });
  const [a, b] = C.pms(); C.closeJob(C.startPm(a.id).id, {}); await p.settle(); assert.equal(p.$('.t-gauge.clear'), null); assert.match(p.$('.t-gauge').getAttribute('aria-label'), /1 of 2/);
  C.closeJob(C.startPm(b.id).id, {}); await p.settle(); assert.ok(p.$('.t-gauge.clear')); assert.ok(p.$('.t-hero.won')); assert.ok(p.$('.t-clear'));
  const j = C.addJob({ title: 'One more', prio: 1 }); C.closeJob(j.id, {}); await p.settle(); assert.ok(p.$('.t-clear')); assert.equal(p.$('.t-hero.won'), null);
  assert.equal(S.settings().cheer[S.currentSite().id], C.today()); w.App.refresh(); assert.equal(p.$('.t-hero.won'), null); p.assertClean(); s.close();
});
test('machines without PMs get a push to set some up, not a pat on the back', async () => {
  const { s, p } = await plant(() => {}); assert.equal(p.$('.t-gauge.clear'), null); assert.match(p.$('.t-clear').textContent, /Nothing is scheduled/); assert.ok(p.$('.t-clear a[href="#setup"]')); p.assertClean(); s.close();
});
test('low parts and jobs waiting on Ace get one quiet line each', async () => {
  const { s, p, C } = await plant((C, S, m) => { C.addPart({ name: 'Belt', qty: 0, min: 1 }); const j = C.addJob({ machineId: m.id, title: 'Rewind', ace: { kind: 'quote', t: 1 } }); C.waitJob(j.id, 'Ace'); });
  const l = p.$$('.t-quiet a').map(a => a.getAttribute('href')); assert.deepEqual(l, ['#job-' + C.jobs()[0].id, '#parts']); p.assertClean(); s.close();
});
test('the sample plant opens clean, in English and Spanish', async () => {
  const { s, p, S, w } = await plant(); const html = require('fs').readFileSync(require('path').join(__dirname, '../app/route/vib.js'), 'utf8') + ';' + require('fs').readFileSync(require('path').join(__dirname, '../app/demo/demo-work.js'), 'utf8') + ';' + require('fs').readFileSync(require('path').join(__dirname, '../app/demo/demo.js'), 'utf8');
  w.eval(html); await w.AceDemo.load(); await w.App.sample(); w.App.refresh(); assert.ok(p.$$('.todo').length > 4); w.AceLang('es'); w.App.refresh(); assert.ok(p.$('.t-gauge')); p.assertClean(); s.close();
});
test('a machine that is down and waiting stays on top, in red, and is never "all clear"', async () => {
  const { s, p, C, w } = await plant((C, S, m, day) => { const j = C.addJob({ machineId: m.id, title: 'Broken shaft', down: true, prio: 1 }); C.waitJob(j.id, 'Parts'); C.addPm(pmF(m, 'Late check', day(-4))); });
  assert.match(p.$('.t-down').textContent, /Pump 1 is down, waiting on parts/); assert.match(p.$('.t-next').textContent, /Late check/); assert.equal(p.$('.t-list section').dataset.g, 'urgent'); assert.deepEqual(inGroup(p, 'urgent'), ['Broken shaft']);
  C.closeJob(C.startPm(C.pms()[0].id).id, {}); await p.settle(); assert.equal(p.$('.t-gauge.clear'), null); assert.ok(p.$('.t-gauge.stop')); assert.equal(p.$('.t-clear'), null); assert.doesNotMatch(p.$('#view').textContent, /All clear/); p.assertClean(); s.close();
});
test('a half-done check says how far it got and comes up next', async () => {
  const { s, p, C, w } = await plant((C, S, m, day) => { C.addPm(pmF(m, 'Late one', day(-9))); const x = C.addPm(pmF(m, 'Half one', day(0), { steps: ['A', 'B', 'C', 'D'] })), j = C.startPm(x.id); C.setStep(j.id, j.steps[0].id, { ok: true }); });
  assert.match(p.$('.t-next').textContent, /Half one/); assert.match(p.$('.t-next').textContent, /1 of 4 done/); C.addJob({ title: 'Smoke', prio: 1 }); w.App.refresh(); assert.match(p.$('.t-next').textContent, /Smoke/); assert.match(p.$('.t-half').textContent, /1 of 4 done/); p.assertClean(); s.close();
});
test('a half-built plant says it is saved instead of the first-time welcome', async () => {
  const { s, p, S, w } = await plant(); S.updateSite(S.currentSite().id, { setupDraft: { v: 1, name: 'Plant B', items: [{ type: 'motor' }, { type: 'comp' }, { type: 'gear' }, { type: 'motor' }] } }); w.App.go('today'); await p.settle();
  assert.match(p.$('.t-keep').textContent, /Keep building.*4 machines so far/); assert.equal(p.$('.t-keep').getAttribute('href'), '#setup'); assert.equal(p.$('#tSample'), null); p.assertClean(); s.close();
});
test('fresh from setup, a quiet day offers the first check', async () => {
  const { s, p, C, w } = await plant((C, S, m, day) => { C.addPm(pmF(m, 'First look', day(3))); }); assert.match(p.$('.t-clear').textContent, /Try your first check/); await p.click('[data-first]'); assert.equal(w.location.hash, '#job-' + C.jobs()[0].id); p.assertClean(); s.close();
});
test('More: every link goes somewhere, name and last backup show', async () => {
  const { s, p, S, w } = await plant((C, S) => { S.setSettings({ who: 'Sam' }); }); w.App.go('more'); await p.settle();
  const h = p.$$('#view a').map(a => a.getAttribute('href')); ['#board', '#pms', '#parts', '#tags', '#setup', '#templates', '#ace', 'tel:+12094646428'].forEach(x => assert.ok(h.includes(x), x)); assert.ok(h.some(y => y.endsWith('/app/#sites')) && !h.some(y => /\/(route|vibration|cost|report|sitemap)\//.test(y)), 'the tools have their own tabs on Home, so they are not listed twice');
  assert.doesNotMatch(p.$('.m-saved').textContent, /Last backup/); assert.match(p.$('#mWho').textContent, /Sam/); S.get().lastBackup = Date.now(); w.App.refresh(); assert.match(p.$('.m-saved').textContent, /Last backup/);
  await p.click('[data-lang="es"]'); assert.equal(S.settings().lang, 'es'); p.assertClean(); s.close();
});
test('More in a trial copy points tools to one plain line', async () => {
  const { s, p, w } = await plant(() => {}, { private: true }); w.App.go('more'); await p.settle();
  const h = p.$$('#view a').map(a => a.getAttribute('href')); assert.ok(h.every(x => /^(#|tel:)/.test(x)), h.join()); assert.ok(h.includes('#tool-settings') || h.includes('#tool-sites'));
  w.App.go('tool', 'vib'); await p.settle(); assert.match(p.$('#view').textContent, /Vibration check.*main site/); p.assertClean(); s.close();
});
run();
