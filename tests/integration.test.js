/* Cross-site user story: one phone (shared localStorage + IndexedDB) walking through every tool.
 * Each step loads a real page with its scripts and must finish with zero console errors or uncaught exceptions.
 * A step whose page isn't built yet prints SKIPPED, so this runs today and fully once every page exists.
 * After every page the shared data is checked: the machine, its history and fields no tool owns must survive
 * (contract: "never replace the whole tree; leave fields you don't own alone").
 */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session, pageExists } = require('./lib/page');

const SITE_NAME = 'Harness Demo Plant';
const M = { name: 'Cooling Tower Fan 7', tag: 'CTF-7', type: 'direct-drive fan', hp: 75, rpm: 1780, volts: 460, hoursPerDay: 24, daysPerWeek: 7, location: 'North yard' };
const READING = 'Harness reading 0.42 in/s overall';
const MARK = 'keep-me-' + Date.now().toString(36);

const s = new Session({ settle: 200 });
let siteId = null, mId = null;

const SHELL_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="../shared/ace.css"><title>Harness | Ace Reliability</title></head>
<body><main class="ace-main"><h1>Harness</h1></main><script src="../shared/store.js"></script>
<script src="../shared/shell.js" data-page="home" data-title="Harness"></script></body></html>`;

/** Open a page or skip the step if it doesn't exist yet. */
async function openOrSkip(ctx, page, label) {
  if (!pageExists(page)) ctx.skip(`${label} not built yet (no ${page.split('?')[0]}index.html)`);
  const p = await s.open(page);
  p.assertClean(label);
  return p;
}
/** The shared data must still hold our site, machine, history and the marker fields after any page ran. */
function checkData(label, { needLog } = {}) {
  const d = s.data();
  assert.ok(d, `${label}: ace-reliability-v1 missing from storage`);
  assert.ok(Array.isArray(d.sites), `${label}: sites is not an array`);
  if (!mId) return;
  const site = d.sites.find(x => x.id === siteId);
  assert.ok(site, `${label}: the site disappeared`);
  assert.equal(site.name, SITE_NAME, `${label}: site name changed`);
  const m = site.machines.find(x => x.id === mId);
  assert.ok(m, `${label}: the machine disappeared from its site`);
  assert.equal(m.name, M.name, `${label}: machine name changed`);
  assert.equal(Number(m.hp), M.hp, `${label}: machine hp changed`);
  assert.equal(m.harnessMark, MARK, `${label}: a field no tool owns (machine.harnessMark) was dropped, so a page replaced the machine object`);
  assert.equal(d.harnessRoot, MARK, `${label}: a root field no tool owns (data.harnessRoot) was dropped, so a page replaced the whole tree`);
  assert.ok(Array.isArray(m.log), `${label}: machine.log is not an array`);
  if (needLog) assert.ok(m.log.some(e => e.text === READING && e.level === 4), `${label}: the logged reading is gone from machine.log`);
}
function hasText(p, str, label) {
  assert.ok(p.text().includes(str), `${label}: page text does not include "${str}". It starts: "${p.text().slice(0, 200)}"`);
}

test('0. harness: store.js and shell.js load clean in a bare page', async () => {
  const p = await s.openHtml('app/_harness/', SHELL_PAGE);
  p.assertClean('bare shell page');
  assert.equal(typeof p.window.AceStore, 'object', 'window.AceStore');
  assert.equal(typeof p.window.AceUI, 'object', 'window.AceUI');
  assert.equal(p.$$('.ace-nav a').length, 5, 'bottom nav has 5 links');
  assert.ok(p.$('.ace-header .site-chip'), 'site switcher');
  s.close();
  s.storage.clear(); s.idb.clear();
});

test('1. hub loads on an empty phone', async ctx => {
  const p = await openOrSkip(ctx, 'app/', 'hub (empty)');
  assert.ok(p.text().length > 20, 'hub shows something');
});

test('2. add a site and a machine through AceStore in the page', async () => {
  const p = pageExists('app/') ? await s.open('app/') : await s.openHtml('app/_harness/', SHELL_PAGE);
  const S = p.window.AceStore;
  const site = S.addSite({ name: SITE_NAME, customer: 'Demo Co', address: '1 Test Way' });
  const m = S.addMachine(site.id, Object.assign({ harnessMark: MARK }, M));
  S.get().harnessRoot = MARK;
  S.save();
  siteId = site.id; mId = m.id;
  p.assertClean('adding data');
  checkData('after adding');
});

test('3. vibration/?m=ID opens on the machine; log a reading', async ctx => {
  if (!mId) ctx.skip('no machine (step 2 failed)');
  let p;
  if (pageExists('app/vibration/')) {
    p = await s.open('app/vibration/?m=' + encodeURIComponent(mId));
    p.assertClean('vibration page');
    hasText(p, M.name, 'vibration page');
  } else {
    p = await s.openHtml('app/_harness/', SHELL_PAGE);
    ctx.note('vibration page not built yet; logged the reading from a bare page instead');
  }
  const e = p.window.AceStore.log(mId, { tool: 'vib', level: 4, text: READING, data: { overall: 0.42, units: 'in/s', spot: 'main' } });
  assert.ok(e && e.t, 'AceStore.log returned an entry');
  await p.settle(50);
  p.assertClean('vibration page after logging');
  checkData('vibration', { needLog: true });
  if (!pageExists('app/vibration/')) ctx.skip('vibration page not built yet (reading logged from a bare page so later steps still run)');
});

test('4. hub shows the machine in Needs attention', async ctx => {
  const p = await openOrSkip(ctx, 'app/', 'hub');
  hasText(p, M.name, 'hub');
  hasText(p, 'FIX SOON', 'hub');
  if (!/attention/i.test(p.text())) ctx.note('hub text has no "attention" heading');
  const S = p.window.AceStore;
  assert.equal(S.attention()[0].machine.id, mId, 'machine is first in AceStore.attention()');
  checkData('hub', { needLog: true });
});

test('5. machine/?id=ID shows the timeline', async ctx => {
  const p = await openOrSkip(ctx, 'app/machine/?id=' + encodeURIComponent(mId), 'machine page');
  hasText(p, M.name, 'machine page');
  assert.ok(p.text().includes(READING) || p.text().includes('0.42'), `machine page: the logged reading ("${READING}") is not on the timeline`);
  checkData('machine page', { needLog: true });
});

test('6. cost/?m=ID prefills horsepower', async ctx => {
  const p = await openOrSkip(ctx, 'app/cost/?m=' + encodeURIComponent(mId), 'cost page');
  const fields = p.$$('input, select, output');
  const hit = fields.find(el => parseFloat(el.value) === M.hp);
  assert.ok(hit, `cost page: no field holds the machine's ${M.hp} hp. Field values: ${fields.map(f => (f.id || f.name || f.tagName) + '=' + f.value).slice(0, 15).join(', ')}`);
  ctx.note(`hp prefilled in #${hit.id || hit.name || hit.tagName.toLowerCase()}`);
  if (!p.text().includes(M.name)) ctx.note('cost page text does not name the machine');
  checkData('cost page', { needLog: true });
});

test('7. report/?m=ID builds a report for the machine', async ctx => {
  const p = await openOrSkip(ctx, 'app/report/?m=' + encodeURIComponent(mId), 'report page');
  hasText(p, M.name, 'report page');
  if (!p.text().includes('FIX SOON')) ctx.note('report text does not show the FIX SOON level');
  checkData('report page', { needLog: true });
});

test('8. sitemap/ opens on the current site', async ctx => {
  const p = await openOrSkip(ctx, 'app/sitemap/', 'site map');
  if (!p.text().includes(M.name)) ctx.note('site map text does not list the machine (may only show once pinned)');
  checkData('site map', { needLog: true });
});

test('9. route/?m=ID opens on the machine', async ctx => {
  const p = await openOrSkip(ctx, 'app/route/?m=' + encodeURIComponent(mId), 'PM route');
  hasText(p, M.name, 'PM route');
  checkData('PM route', { needLog: true });
});

test('10. settings page loads with data on the phone', async ctx => {
  const p = await openOrSkip(ctx, 'app/settings/', 'settings');
  checkData('settings', { needLog: true });
});

test('11. tools without ?m still load with data on the phone', async ctx => {
  const pages = ['app/vibration/', 'app/cost/', 'app/route/', 'app/report/', 'app/machine/'].filter(pageExists);
  if (!pages.length) ctx.skip('no tool pages built yet');
  const bad = [];
  for (const pg of pages) { const p = await s.open(pg); if (p.errors.length) bad.push(`${pg}: ${p.errors[0]}`); }
  assert.ok(!bad.length, 'errors:\n  - ' + bad.join('\n  - '));
  checkData('tools without ?m', { needLog: true });
  ctx.note('loaded ' + pages.join(', '));
});

test('12. an unknown ?m id does not crash any tool', async ctx => {
  const pages = ['app/vibration/?m=nope', 'app/cost/?m=nope', 'app/route/?m=nope', 'app/report/?m=nope', 'app/machine/?id=nope'].filter(pageExists);
  if (!pages.length) ctx.skip('no tool pages built yet');
  const bad = [];
  for (const pg of pages) { const p = await s.open(pg); if (p.errors.length) bad.push(`${pg}: ${p.errors[0]}`); }
  assert.ok(!bad.length, 'errors:\n  - ' + bad.join('\n  - '));
  checkData('unknown id', { needLog: true });
});

test('13. old Vibration Check data shows up in the hub after migration', async ctx => {
  if (!pageExists('app/')) ctx.skip('hub not built yet');
  const old = { machines: [{ id: 'oldm1', name: 'Legacy Boiler Feed Pump', type: 'close-coupled pump', last: { rms: 0.1 } }], mail: 'tech@plant.test', mode: 'sensor', fsG: 115.6 };
  const s2 = new Session({ settle: 200, storage: { 'ace-vib-check-v1': JSON.stringify(old) } });
  try {
    const p = await s2.open('app/');
    p.assertClean('hub with old data');
    hasText(p, 'Legacy Boiler Feed Pump', 'hub with old data');
    const d = s2.data();
    assert.equal(d.sites.length, 1, 'migration made one site, not two');
    assert.equal(s2.dump()['ace-vib-check-v1'], JSON.stringify(old), 'old key left alone');
    if (pageExists('app/vibration/')) {
      const v = await s2.open('app/vibration/?m=oldm1');
      v.assertClean('vibration with migrated machine');
      hasText(v, 'Legacy Boiler Feed Pump', 'vibration with migrated machine');
    }
  } finally { s2.close(); }
});

test('cleanup', () => { s.close(); });

run({ title: 'integration.test.js: one phone, every tool' });
