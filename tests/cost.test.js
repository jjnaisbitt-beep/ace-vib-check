/* Tests for the Running cost tool (app/cost/) and the old /motor-cost/ redirect.
 * Run: NODE_PATH=path/to/node_modules node tests/cost.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session, SITE, BASE } = require('./lib/page');

// The old motor-cost page, kept outside the site folder (set ACE_ORIGINAL_COST to point elsewhere).
const ORIGINAL = process.env.ACE_ORIGINAL_COST || path.join(__dirname, '..', '..', 'sources', 'repo-original', 'motor-cost', 'index.html');
const KEY = 'ace-reliability-v1';
const norm = s => String(s || '').replace(/\s+/g, ' ').replace(/ Change$/, '').trim();
const money = v => '$' + Math.round(v).toLocaleString('en-US');

// Demo plant (made up)
function demoStore() {
  return {
    v: 1, current: { site: 's1' }, settings: { mail: 'x@example.com', who: '', company: '', phone: '' }, migratedVib: true,
    sites: [
      { id: 's1', name: 'Riverbend Demo Plant', machines: [
        { id: 'mA', name: 'Cooling tower fan', type: 'direct-drive fan', hp: 50, rpm: 1180, hoursPerDay: 16, daysPerWeek: 5, log: [] },
        { id: 'mB', name: 'Hot water pump', type: 'close-coupled pump', hp: 15, log: [] },
        { id: 'mC', name: 'Main air compressor', type: 'air compressor', hp: 100, rpm: 1780, log: [] },
        { id: 'mD', name: 'Conveyor drive', type: 'gearbox drive', log: [] }
      ] },
      { id: 's2', name: 'Second Demo Site', machines: [{ id: 'mZ', name: 'Other site motor', hp: 500, hoursPerDay: 24, daysPerWeek: 7, log: [] }] }
    ]
  };
}
const seeded = () => new Session({ storage: { [KEY]: JSON.stringify(demoStore()) } });

test('new page: 50 HP 24/7 at each speed matches the published figures', async () => {
  const s = new Session();
  const want = { 1800: '$55,703', 3600: '$56,601', 1200: '$55,940', 900: '$56,969' };
  for (const rpm of Object.keys(want)) {
    const p = await s.open(`app/cost/?hp=50&h=24${rpm === '1800' ? '' : '&rpm=' + rpm}`);
    assert.equal(p.$('#annual').textContent.replace(' a year', '').trim(), want[rpm], 'rpm ' + rpm);
    assert.ok(p.$(`#rchips .chip[data-r="${rpm}"]`).classList.contains('on'));
    p.assertClean('cost page rpm ' + rpm);
  }
  // Also by typing and tapping chips, no query
  const p = await s.open('app/cost/');
  p.$('#hp').value = '50'; p.$('#hp').dispatchEvent(new p.window.Event('input'));
  await p.click('#hchips .chip[data-h="24"]');
  assert.match(p.$('#annual').textContent, /\$55,703/);
  await p.click('#rchips .chip[data-r="900"]');
  assert.match(p.$('#annual').textContent, /\$56,969/);
  p.assertClean('typed input');
  s.close();
});

test('original page and new page agree on 10 random input sets', async ctx => {
  if (!fs.existsSync(ORIGINAL)) return ctx.skip('old motor-cost page not found at ' + ORIGINAL);
  const orig = fs.readFileSync(ORIGINAL, 'utf8');
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const s = new Session();
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams();
    q.set('hp', pick([0.75, 1, 2.5, 7.5, 12, 40, 55, 125, 333, 600]));
    q.set('h', pick([1, 6, 8, 10.5, 16, 20, 24]));
    const rpm = pick([3600, 1800, 1200, 900, 1750, 3550, 1180]); if (rpm !== 1800) q.set('rpm', rpm);
    const d = pick([5, 6, 7]); if (d !== 7) q.set('d', d);
    if (rnd() < 0.6) q.set('load', Math.round(30 + rnd() * 80));
    if (rnd() < 0.4) q.set('eff', (85 + rnd() * 12).toFixed(1));
    if (rnd() < 0.5) q.set('rate', (0.08 + rnd() * 0.3).toFixed(4));
    if (rnd() < 0.5) q.set('old', rnd() < 0.5 ? '1' : (80 + rnd() * 12).toFixed(1));
    const qs = '?' + q.toString();
    const a = await s.openHtml('motor-cost-original/' + qs, orig);
    const outA = norm(a.$('#out').textContent), effA = a.$('#eff').value, oeffA = a.$('#oeff').value;
    a.assertClean('original page');
    const b = await s.open('app/cost/' + qs);
    const outB = norm(b.$('#out').textContent);
    b.assertClean('new page');
    assert.match(outA, /a year/, 'original gave a result for ' + qs);
    assert.equal(outB, outA, 'result text for ' + qs);
    assert.equal(b.$('#eff').value, effA, 'efficiency for ' + qs);
    assert.equal(b.$('#oeff').value, oeffA, 'older efficiency for ' + qs);
    // same compute() on a raw input set
    const p = { hp: 1 + rnd() * 400, hoursPerDay: 1 + rnd() * 23, daysPerWeek: 7, load: 75, eff: 92.4, rate: 0.2148, oldEff: 90 };
    assert.equal(JSON.stringify(b.window.AceMotorCost.compute(p)), JSON.stringify(a.window.AceMotorCost.compute(p)));
  }
  s.close();
});

test('query prefill: hp, h, rpm, d, load, eff, rate, old', async () => {
  const s = new Session();
  const p = await s.open('app/cost/?hp=75&h=10&rpm=1180&d=5&load=60&eff=93.2&rate=0.18&old=1');
  assert.equal(p.$('#hp').value, '75'); assert.equal(p.$('#hpd').value, '10');
  assert.ok(p.$('#rchips .chip[data-r="1200"]').classList.contains('on'));
  assert.ok(p.$('#dchips .chip[data-d="5"]').classList.contains('on'));
  assert.equal(p.$('#load').value, '60'); assert.equal(p.$('#eff').value, '93.2'); assert.equal(p.$('#rate').value, '0.18');
  assert.ok(p.$('#cmp').checked); assert.equal(p.$('#oeff').value, '93.6'); // EPAct 75 HP 1200
  assert.ok(p.$('#advd').open);
  // URL is rewritten in the same format
  const u = new URL(p.window.location.href);
  assert.equal(u.searchParams.get('rpm'), '1200'); assert.equal(u.searchParams.get('old'), '1'); assert.equal(u.searchParams.get('eff'), '93.2');
  p.assertClean('query prefill');
  s.close();
});

test('?m= prefills from the machine and saving writes cost, log and empty fields only', async () => {
  const s = seeded();
  let p = await s.open('app/cost/?m=mA');
  assert.equal(p.$('#hp').value, '50'); assert.equal(p.$('#hpd').value, '16');
  assert.ok(p.$('#rchips .chip[data-r="1200"]').classList.contains('on'));
  assert.ok(p.$('#dchips .chip[data-d="5"]').classList.contains('on'));
  assert.match(p.$('#mname').textContent, /Cooling tower fan/);
  assert.equal(p.$('#save').textContent, 'Save to this machine');
  const want = 50 * 0.746 * 0.75 / 0.941 * 16 * 5 * 365 / 7 * 0.2148;
  assert.equal(p.$('#annual').textContent.replace(' a year', '').trim(), money(want));
  await p.click('#save');
  let m = s.data().sites[0].machines[0];
  assert.equal(m.cost.annual, Math.round(want)); assert.equal(m.cost.monthly, Math.round(want / 12));
  assert.ok(m.cost.kwh > 0 && m.cost.kw > 0 && m.cost.t > 0);
  assert.deepEqual(Object.keys(m.cost.inputs).sort(), ['daysPerWeek', 'eff', 'effAuto', 'hoursPerDay', 'hoursSet', 'hp', 'load', 'rate', 'rpm']);
  assert.equal(m.rpm, 1180, 'machine rpm kept as it was'); assert.equal(m.hoursPerDay, 16);
  const e = m.log[m.log.length - 1];
  assert.equal(e.tool, 'cost'); assert.equal(e.text, 'Runs about ' + money(want) + ' a year'); assert.deepEqual(e.data, { annual: Math.round(want) });
  assert.equal(e.level, undefined, 'no level on a cost entry');
  p.assertClean('save mA');

  // Machine with only hp: hours default stays empty; typing hours and saving fills the empty fields
  p = await s.open('app/cost/?m=mB');
  assert.equal(p.$('#hp').value, '15'); assert.equal(p.$('#hpd').value, '');
  await p.click('#hchips .chip[data-h="24"]');
  await p.click('#rchips .chip[data-r="3600"]');
  await p.click('#save');
  m = s.data().sites[0].machines[1];
  assert.equal(m.hp, 15); assert.equal(m.hoursPerDay, 24); assert.equal(m.rpm, 3600); assert.equal(m.daysPerWeek, 7);
  assert.equal(m.cost.annual, Math.round(15 * 0.746 * 0.75 / 0.91 * 24 * 365 * 0.2148));
  p.assertClean('save mB');

  // Re-open: the saved assumptions come back (manual efficiency and rate)
  p = await s.open('app/cost/?m=mB&eff=90&rate=0.15');
  await p.click('#save');
  p = await s.open('app/cost/?m=mB');
  assert.equal(p.$('#eff').value, '90'); assert.equal(p.$('#rate').value, '0.15'); assert.ok(p.$('#advd').open);
  assert.match(p.$('#msub').textContent, /Last saved/);
  p.assertClean('reopen mB');

  // Pick a machine from the sheet
  p = await s.open('app/cost/');
  await p.click('#pick');
  const items = p.$$('.ace-sheet [data-m]').map(b => b.textContent);
  assert.equal(items.length, 4, 'lists only the current site');
  await p.click('.ace-sheet [data-m="mC"]');
  assert.equal(p.$('#hp').value, '100'); assert.ok(p.$('#rchips .chip[data-r="1800"]').classList.contains('on'));
  assert.match(new URL(p.window.location.href).search, /m=mC/);
  p.assertClean('pick sheet');
  // A machine on another site: the tool switches to that site
  p = await s.open('app/cost/?m=mZ');
  assert.equal(p.window.AceStore.currentSite().id, 's2'); assert.equal(p.$('#hp').value, '500');
  assert.match(p.$('#mname').textContent, /Other site motor/);
  p.assertClean('other site machine');
  s.close();
});

test('picking another machine never carries the hours (or size, or days) of the machine shown before; saves say the hours were set', async () => {
  const s = seeded();
  let p = await s.open('app/cost/?m=mA');   // 50 HP, 16 h a day, 5 days a week
  assert.equal(p.$('#hpd').value, '16');
  await p.click('#pick'); await p.click('.ace-sheet [data-m="mC"]');   // 100 HP, no hours, no days
  assert.equal(p.$('#hp').value, '100');
  assert.equal(p.$('#hpd').value, '', 'hours from the machine before are cleared');
  assert.ok(p.$('#dchips .chip[data-d="7"]').classList.contains('on'), 'days go back to 7, not the 5 from the machine before');
  assert.equal(p.$('#annual'), null, 'no cost until this machine\'s hours are entered');
  await p.click('#pick'); await p.click('.ace-sheet [data-m="mD"]');   // nothing set at all
  assert.equal(p.$('#hp').value, '', 'size from the machine before is cleared');
  await p.click('#pick'); await p.click('.ace-sheet [data-m="mC"]');
  await p.click('#hchips .chip[data-h="8"]');
  await p.click('#save');
  const m = s.data().sites[0].machines.find(x => x.id === 'mC');
  assert.equal(m.cost.inputs.hoursPerDay, 8); assert.equal(m.cost.inputs.daysPerWeek, 7); assert.equal(m.cost.inputs.hoursSet, true);
  p.assertClean('pick without carrying hours');
  s.close();
});

test('saving with no machine offers to add one', async () => {
  const s = seeded();
  const p = await s.open('app/cost/?hp=40&h=8');
  await p.click('#save');
  assert.match(p.$('.ace-sheet').textContent, /Save to which machine/);
  await p.click('.ace-sheet [data-add]');
  const input = p.$('#acePr'); assert.ok(input, 'name prompt shows');
  assert.equal(input.value, '40 HP motor');
  input.value = 'Boiler feed pump';
  p.$('.ace-sheet form').dispatchEvent(new p.window.Event('submit', { cancelable: true }));
  await p.settle();
  const ms = s.data().sites[0].machines;
  const m = ms.find(x => x.name === 'Boiler feed pump');
  assert.ok(m, 'machine added on the current site');
  assert.equal(m.hp, 40); assert.equal(m.hoursPerDay, 8); assert.equal(m.rpm, 1800); assert.equal(m.daysPerWeek, 7);
  assert.equal(m.cost.annual, Math.round(40 * 0.746 * 0.75 / 0.941 * 8 * 365 * 0.2148));
  assert.equal(m.log.length, 1); assert.equal(m.log[0].tool, 'cost');
  assert.match(p.$('#mname').textContent, /Boiler feed pump/);
  p.assertClean('add machine');
  s.close();
});

test('whole site: total, biggest first, uncounted machines, efficiency note', async () => {
  const s = seeded();
  const p = await s.open('app/cost/#site');
  assert.equal(p.$('#siteView').hidden, false); assert.equal(p.$('#oneView').hidden, true);
  // A: 50 HP 1200 (94.1%) 16 h x 5 d; B: 15 HP 1800 (92.4%) no hours -> 24 h x 7 d; C: 100 HP 1800 (95.4%) no hours -> 24 x 7; D: no hp
  const c = (hp, eff, h, d) => hp * 0.746 * 0.75 / (eff / 100) * h * d * 365 / 7 * 0.2148;
  const A = c(50, 94.1, 16, 5), B = c(15, 92.4, 24, 7), C = c(100, 95.4, 24, 7);
  assert.equal(p.$('#siteTotal').textContent.replace(' a year', '').trim(), money(A + B + C));
  const order = p.$$('#siteList [data-m]').map(b => b.dataset.m);
  assert.deepEqual(order, ['mC', 'mA', 'mB']);
  assert.match(p.text(), /2 machines have no run hours set/);
  assert.match(p.text(), /Not counted yet/); assert.match(p.text(), /1 machine has no horsepower/);
  const onePt = c(50, 94.1, 16, 5) - c(50, 95.1, 16, 5) + c(15, 92.4, 24, 7) - c(15, 93.4, 24, 7) + c(100, 95.4, 24, 7) - c(100, 96.4, 24, 7);
  assert.match(p.$('#siteWorth').textContent, new RegExp('about \\' + money(onePt) + ' a year'));
  assert.doesNotMatch(p.text(), /Other site motor/, 'only the current site');
  // Change the assumed hours to 8
  await p.click('#ahChips [data-ah="8"]');
  assert.equal(p.$('#siteTotal').textContent.replace(' a year', '').trim(), money(A + c(15, 92.4, 8, 7) + c(100, 95.4, 8, 7)));
  // Tap a machine: opens One motor on it
  await p.click('#siteList [data-m="mA"]');
  assert.equal(p.$('#oneView').hidden, false); assert.equal(p.$('#hp').value, '50'); assert.match(p.$('#mname').textContent, /Cooling tower fan/);
  p.assertClean('whole site');
  // A saved cost with manual efficiency is used in the site total
  const s2 = seeded();
  let q = await s2.open('app/cost/?m=mA&eff=90');
  await q.click('#save');
  q = await s2.open('app/cost/#site');
  assert.equal(q.$('#siteTotal').textContent.replace(' a year', '').trim(), money(c(50, 90, 16, 5) + B + C));
  // Site switch redraws without a reload
  q.window.AceStore.setCurrentSite('s2');
  q.window.dispatchEvent(new q.window.CustomEvent('ace:site'));
  await q.settle();
  assert.equal(q.$('#siteTotal').textContent.replace(' a year', '').trim(), money(c(500, 96.2, 24, 7)));
  q.assertClean('site switch');
  s.close(); s2.close();
});

test('old /motor-cost/ URL redirects to app/cost/ keeping query and hash', async () => {
  const html = fs.readFileSync(path.join(SITE, 'motor-cost/index.html'), 'utf8');
  const head = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const from = BASE + 'motor-cost/?hp=50&h=24#x';
  let went = null;
  new Function('location', head)({ search: '?hp=50&h=24', hash: '#x', replace: u => { went = u; } });
  const dest = new URL(went, from);
  assert.equal(dest.pathname, '/ace-vib-check/app/cost/'); assert.equal(dest.search, '?hp=50&h=24'); assert.equal(dest.hash, '#x');
  assert.match(html, /<noscript><meta http-equiv="refresh" content="0; url=..\/app\/cost\/"><\/noscript>/);
  // Loaded in jsdom: the visible link carries the query too
  const s = new Session();
  const r = await s.open('motor-cost/?hp=50&h=24');
  assert.equal(r.$('#go').href, BASE + 'app/cost/?hp=50&h=24');
  r.assertClean('redirect page');
  // And the destination fills in the values
  const p = await s.open(dest.href.replace(BASE, '').replace('#x', ''));
  assert.equal(p.$('#hp').value, '50'); assert.equal(p.$('#hpd').value, '24');
  assert.match(p.$('#annual').textContent, /\$55,703/);
  p.assertClean('redirect destination');
  s.close();
});

test('older or sample cost records ({ cost } with flat inputs) still read: last saved figure and assumptions', async () => {
  const s = new Session({ storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 'p' }, sites: [{ id: 'p', name: 'Plant', machines: [
    { id: 'old', name: 'Old record pump', type: 'cc_pump', hp: 40, rpm: 1780, hoursPerDay: 16, daysPerWeek: 7, log: [],
      cost: { hp: 40, rpm: 1780, hoursPerDay: 16, daysPerWeek: 7, load: 80, eff: 93, rate: 0.25, kwh: 100000, cost: 25000, t: Date.now() - 864e5 } }] }] }) } });
  const p = await s.open('app/cost/?m=old');
  assert.match(p.$('#msub').textContent, /Last saved: \$25,000 a year/);
  assert.equal(p.$('#load').value, '80'); assert.equal(+p.$('#rate').value, 0.25);
  p.assertClean('older cost record');
  s.close();
});

test('third round: no big live regions, the yearly cost is spoken once, bad links and records are tamed', async () => {
  const s = new Session();
  let p = await s.open('app/cost/?hp=50&h=24&d=50');
  assert.ok(!p.$$('section.result').some(x => x.hasAttribute('aria-live')), 'result cards are not live regions');
  assert.ok(p.$('#outSay[role="status"]'), 'one small status line for the number');
  assert.ok(p.$('#dchips .chip[data-d="7"]').classList.contains('on'), 'd=50 in a link falls back to 7 days a week');
  assert.match(p.$('#annual').textContent, /\$55,703/);
  await new Promise(r => setTimeout(r, 1000));
  assert.equal(p.$('#outSay').textContent, '$55,703 a year');
  p.assertClean('cost third round');
  p = await s.open('app/cost/?hp=50&h=24&d=-3');
  assert.ok(p.$('#dchips .chip[data-d="7"]').classList.contains('on'), 'negative days fall back too');
  s.close();
  const t = new Session({ storage: { [KEY]: JSON.stringify({ v: 1, current: { site: 'p' }, sites: [{ id: 'p', name: 'Plant', machines: [
    { id: 'x', name: 'Odd record', hp: 20, hoursPerDay: 24, daysPerWeek: 7, log: [], cost: { inputs: { hp: 20, rpm: 1800, eff: 250, effAuto: false, rate: 0.2 }, annual: 'lots' } }] }] }) } });
  const q = await t.open('app/cost/#site');
  assert.ok(!/NaN/.test(q.text()), 'no $NaN from an odd stored record');
  assert.ok(!/250/.test(q.$('#siteBody').textContent), 'efficiency over 100 is ignored');
  q.assertClean('odd record');
  t.close();
});

run({ title: 'cost.test.js' });
