/* Build 3.4.1: a sensor reading an older version saved at exactly 0.000 in/s (a dead input, stored as level 1 GOOD) is NO READING
 * everywhere: Home, the machine page, the report, the data export and the site spreadsheet. Display only: the stored JSON is never
 * rewritten, and a meter value of 0 typed in on the route stays as it was. Every machine here is made up (SAMPLE).
 * Run: NODE_PATH=path/to/node_modules node tests/dead-zero.test.js */
'use strict';
const path = require('path');
const { Session } = require('./lib/page');
const D = require(path.join(__dirname, '..', 'app', 'shared', 'vib-data.js'));

const KEY = 'ace-reliability-v1', DAY = 864e5, NOW = Date.now();
const SAY = "No signal came in (0.000 in/s), so this reading isn't graded. Record it again.";
let passed = 0, failed = 0;
function ok(c, name) { if (c) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name); } }

// The exact shapes the Dec 23 app saved: a log line, the spot's last and hist, all level 1 with a 0.
const deadLine = (t, spot, name) => ({ t, tool: 'vib', level: 1, text: 'Smooth: 0.000 in/s is in the good range for a small machine.',
  data: { spot, spotName: name, value: 0, unit: 'in/s', vs: 'rms 10-1000 Hz', mode: 'sensor', peakHz: 10.1 } });
const deadPt = t => ({ t, level: 1, mode: 'sensor', val: 0 });
function data() {
  const t1 = NOW - 3 * DAY, t0 = NOW - 10 * DAY, tr = NOW - 2 * DAY;
  return {
    v: 1, current: { site: 'sx' }, settings: { mail: 'x@example.test', who: '', company: '', phone: '' },
    sites: [{ id: 'sx', name: 'SAMPLE Plant', customer: 'SAMPLE Co', machines: [
      // only a dead reading
      { id: 'dz1', name: 'SAMPLE Dead Motor', type: 'motor', hp: 10, spots: [{ id: 'main', name: 'Motor', last: deadPt(t1), hist: [deadPt(t1)] }], log: [deadLine(t1, 'main', 'Motor')] },
      // a real 0.15 in/s (10 HP: FIX SOON) and then a dead one at the same spot
      { id: 'dz2', name: 'SAMPLE Pump', type: 'cc_pump', hp: 10, spots: [{ id: 'main', name: 'Motor', last: deadPt(t1), hist: [{ t: t0, level: 4, mode: 'sensor', val: 0.15 }, deadPt(t1)] }],
        log: [{ t: t0, tool: 'vib', level: 4, text: 'Rough: 0.150 in/s is FIX SOON for a small machine.', data: { spot: 'main', spotName: 'Motor', value: 0.15, unit: 'in/s', vs: 'rms 10-1000 Hz', mode: 'sensor', peakHz: 29.5 } }, deadLine(t1, 'main', 'Motor')] },
      // a PM route walk whose one sensor reading is dead, its status set by that reading
      { id: 'dz3', name: 'SAMPLE Fan', type: 'dd_fan', hp: 10, spots: [{ id: 'main', name: 'Motor' }],
        log: [{ t: tr, tool: 'route', status: 'OK', level: 1, text: 'GOOD on PM route. Vibration 0.000 in/s (GOOD).', data: { runId: 'run1', vib: true, points: [{ spotId: 'main', spot: 'Motor', overall: 0, level5: 1 }] } }] },
      // a Betavib value of 0 typed in the route's Vibration box (no sensor reading): a meter's reading, graded as before
      { id: 'mt', name: 'SAMPLE Blower', type: 'motor', hp: 10,
        log: [{ t: tr, tool: 'route', status: 'OK', level: 1, text: 'GOOD on PM route. Vibration 0 in/s (GOOD).', data: { runId: 'run1' } }] }
    ], routes: [{ id: 'run1', name: 'SAMPLE walk', started: tr - 3600e3, finished: tr + 3600e3, checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.3', alert: '0.45', dir: 'high' }], items: [
      { machineId: 'dz3', status: 'OK', autoSet: true, t: tr, readings: { Vibration: '0.000' }, points: [{ spotId: 'main', spot: 'Motor', vib: { overall: 0, level5: 1, t: tr, mode: 'sensor' } }], vib: { overall: 0, level5: 1, t: tr, mode: 'sensor', spotId: 'main', spot: 'Motor' } },
      { machineId: 'mt', status: 'OK', autoSet: true, t: tr, readings: { Vibration: '0' }, points: [{ spotId: 'main', spot: 'Machine', meter: { val: 0, unit: 'in/s', tool: 'Betavib LT', point: 'Motor DE' } }], meter: { val: 0, unit: 'in/s', tool: 'Betavib LT', point: 'Motor DE' } }
    ] }] }]
  };
}
const JSON0 = JSON.stringify(data());
module.exports = { data, JSON0 };

async function page(rel) {
  const s = new Session({ storage: { [KEY]: JSON0 }, settle: 300 });
  const p = await s.open(rel);
  return { s, p, w: p.window, d: p.window.document, same: () => s.dump()[KEY] === JSON0 };
}

if (require.main === module) (async () => {
  // ---------- the store ----------
  {
    const { s, w, same } = await page('app/');
    const S = w.AceStore, m = id => S.machine(id);
    ok(S.condition(m('dz1')).n === 0, 'store: a machine whose only reading is a dead 0.000 is not graded');
    ok(S.condition(m('dz2')).n === 4 && /0\.150/.test(S.condition(m('dz2')).text), 'store: the earlier real 0.15 reading stands (FIX SOON)');
    ok(S.condition(m('dz3')).n === 0, 'store: a route walk whose status came only from a dead reading gives no level');
    ok(S.condition(m('mt')).n === 1, 'store: a typed meter 0 on the route is graded as before (GOOD)');
    const h = S.spotHistory(m('dz1'), 'main', { all: true });
    ok(h.length === 1 && h[0].ungraded === 'noSignal' && h[0].level === 0 && h[0].val === null, 'store: spotHistory marks it ungraded noSignal, no level, no value');
    ok(S.spotHistory(m('dz1'), 'main').length === 0 && S.lastComparable(m('dz2'), 'main', 'sensor').val === 0.15, 'store: left out of graded history; a new reading compares with 0.15');
    ok(S.noSignal(m('dz2')).length === 1 && S.noSignal(m('mt')).length === 0, 'store: noSignal names the spot whose newest reading is dead');
    ok(S.deadSensor({ val: 0, unit: 'in/s', tool: 'Betavib LT' }) === false && S.deadSensor({ mode: 'mic', val: 0 }) === false && S.deadSensor({ tool: 'vib', data: { mode: 'mic', value: 0, unit: 'dB' } }) === false,
      'store: a typed meter value and a phone mic reading are never dead');
    ok(S.levelOf(m('dz1').log[0]) === 0 && m('dz1').log[0].level === 1, 'store: levelOf 0, the entry keeps level 1');
    // Saving something else (a new note on another machine) leaves the old entries exactly as they were.
    S.log('mt', { tool: 'hub', text: 'SAMPLE note' });
    const after = s.data();
    // The dead readings themselves: dz1 whole, dz2's 0.000 line and points, dz3's walk (its line and its run item).
    const deadOf = x => { const ms = x.sites[0].machines, g = id => ms.find(mm => mm.id === id), sp = g('dz2').spots[0];
      return JSON.stringify([g('dz1'), g('dz2').log[1], sp.last, sp.hist[1], g('dz3').log, x.sites[0].routes[0].items[0]]); };
    ok(deadOf(after) === deadOf(JSON.parse(JSON0)), 'store: saving another change keeps the dead entries byte for byte');
    ok(w.AceRouteGrade ? w.AceRouteGrade.freshen() === 0 : true, 'store: the route grades refresh changes nothing');
    s.close();
    ok(true, 'store: page closed');
    void same;
  }

  // ---------- Home ----------
  {
    const { s, w, d, same, p } = await page('app/');
    const stat = k => +d.querySelector(`#stats [data-f="${k}"] b`).textContent;
    ok(stat('1') === 1 && stat('4') === 1 && stat('nc') === 2, 'Home: counts: 1 GOOD (the typed meter), 1 FIX SOON, 2 not checked ' + ['1', '4', 'nc'].map(stat).join('/'));
    const row = id => d.querySelector(`[data-id="${id}"]`);
    ok(row('dz1') && /NO READING/.test(row('dz1').textContent) && !/GOOD/.test(row('dz1').textContent), 'Home: the dead machine says NO READING, never GOOD');
    ok(row('dz1') && row('dz1').textContent.includes(SAY), 'Home: and why, in plain words');
    ok(row('dz3') && !/GOOD/.test(row('dz3').textContent), 'Home: the dead route walk is not GOOD');
    ok(row('dz2') && /FIX SOON/.test(row('dz2').textContent) && /0\.150/.test(row('dz2').textContent) && !/GOOD/.test(row('dz2').textContent), 'Home: the pump shows its 0.15 reading (FIX SOON), not GOOD');
    ok(w.AceCSV, 'Home: spreadsheet builder loaded');
    if (w.AceCSV) {
      const csv = w.AceCSV.build(w.AceStore.sites(), w.AceStore).split('\r\n'), line = n => csv.find(l => l.includes(n)) || '';
      ok(/,Not checked,/.test(line('SAMPLE Dead Motor')) && !/GOOD/.test(line('SAMPLE Dead Motor')), 'spreadsheet: the dead machine is Not checked, no vibration grade');
      ok(/FIX SOON/.test(line('SAMPLE Pump')) && /0\.150/.test(line('SAMPLE Pump')) && !/0\.000/.test(line('SAMPLE Pump')), 'spreadsheet: the pump keeps its 0.15 FIX SOON, the 0.000 is left out');
      ok(!/0\.000/.test(line('SAMPLE Fan')), 'spreadsheet: the dead route reading is left out');
    }
    ok(same(), 'Home: stored JSON byte-identical after loading');
    p.assertClean && (() => { try { p.assertClean('Home'); ok(true, 'Home: no console errors'); } catch (e) { ok(false, 'Home: ' + e.message); } })();
    s.close();
  }

  // ---------- machine page ----------
  {
    const { s, d, same, p } = await page('app/machine/?id=dz1');
    const head = d.getElementById('head').textContent.replace(/\.(?=[A-Z])/g, '. ');
    ok(/NO READING/.test(head) && head.includes(SAY) && !/GOOD/.test(head), 'machine: the dead machine heads with NO READING and why');
    const tl = d.querySelector('#timeline li');
    ok(tl && /NO READING/.test(tl.textContent) && tl.textContent.includes(SAY) && !/good range/.test(tl.textContent), 'machine: its history line says NO READING, not the stored words');
    const sp = d.querySelector('#spots li');
    ok(sp && /NO READING/.test(sp.textContent) && !/GOOD/.test(sp.textContent), 'machine: its spot says NO READING');
    ok(same(), 'machine: stored JSON byte-identical after loading');
    try { p.assertClean('machine dz1'); ok(true, 'machine: no console errors'); } catch (e) { ok(false, 'machine: ' + e.message); }
    s.close();
  }
  {
    const { s, d, same } = await page('app/machine/?id=dz2');
    const head = d.getElementById('head').textContent;
    ok(/FIX SOON/.test(head) && /0\.150/.test(head) && !!d.getElementById('noSignalSay'), 'machine: the pump shows its 0.15 reading\'s level, and a line on the dead one');
    const lines = [...d.querySelectorAll('#timeline li')].map(li => li.textContent);
    ok(/NO READING/.test(lines[0]) && /FIX SOON/.test(lines[1]), 'machine: history: NO READING, then FIX SOON');
    ok(same(), 'machine: stored JSON byte-identical (pump)');
    s.close();
  }
  {
    const { s, d, same } = await page('app/machine/?id=mt');
    ok(/GOOD/.test(d.getElementById('head').textContent) && !d.getElementById('noSignalSay'), 'machine: the typed meter 0 is still GOOD, no no-signal line');
    ok(same(), 'machine: stored JSON byte-identical (meter)');
    s.close();
  }

  // ---------- report ----------
  {
    const { s, d, same, p } = await page('app/report/?m=dz1');
    const rep = d.getElementById('report');
    ok(rep && !rep.querySelector('.rb1') && /NO READING/.test(rep.textContent), 'report: the dead machine has no GOOD badge and says NO READING');
    const hist = d.querySelector('#histTable tbody tr');
    ok(/latest reading had no signal/.test(rep.textContent), 'report: its summary says the latest reading had no signal');
    ok(hist && hist.dataset.level === '0' && hist.textContent.includes(SAY), 'report: its history row is level 0 with why');
    ok(same(), 'report: stored JSON byte-identical after loading');
    try { p.assertClean('report dz1'); ok(true, 'report: no console errors'); } catch (e) { ok(false, 'report: ' + e.message); }
    s.close();
  }
  {
    const { s, d, same } = await page('app/report/?m=dz2');
    const rep = d.getElementById('report').textContent;
    ok(/FIX SOON/.test(rep) && /0\.150/.test(rep), 'report: the pump is graded on its 0.15 reading');
    ok(same(), 'report: stored JSON byte-identical (pump)');
    s.close();
  }
  {
    const { s, d, same } = await page('app/report/?run=run1');
    const row = id => [...d.querySelectorAll('#runTable tr')].find(tr => tr.textContent.includes(id));
    ok(row('SAMPLE Fan') && /NO READING/.test(row('SAMPLE Fan').textContent) && !/GOOD/.test(row('SAMPLE Fan').querySelector('td:nth-child(3)').textContent), 'route report: the dead walk prints NO READING, not GOOD');
    ok(row('SAMPLE Blower') && /GOOD/.test(row('SAMPLE Blower').textContent), 'route report: the typed meter 0 walk is GOOD as before');
    ok(same(), 'route report: stored JSON byte-identical');
    s.close();
  }
  {
    const { s, d, same } = await page('app/report/');
    const rep = d.getElementById('report').textContent;
    ok(!/SAMPLE Dead Motor[^.]*GOOD/.test(rep), 'site report: the dead machine is not listed GOOD');
    ok(same(), 'site report: stored JSON byte-identical');
    s.close();
  }

  // ---------- data export ----------
  {
    const rows = D.collect(JSON.parse(JSON0).sites, {});
    const dz1 = rows.filter(r => r.machineId === 'dz1');
    ok(dz1.length === 1 && dz1[0].levelNum === 0 && dz1[0].ungraded === 'noSignal' && /^Not graded/.test(dz1[0].level) && dz1[0].overall === 0, 'export: the dead reading is not graded, its 0 kept as saved');
    const dz2 = rows.filter(r => r.machineId === 'dz2').sort((a, b) => a.t - b.t);
    ok(dz2.length === 2 && dz2[0].level === 'FIX SOON' && dz2[1].levelNum === 0, 'export: the real 0.15 keeps FIX SOON, the dead one has no grade');
    const rt = rows.find(r => r.machineId === 'dz3');
    ok(rt && rt.levelNum === 0 && rt.ungraded === 'noSignal', 'export: the dead route reading has no grade');
    const mt = rows.find(r => r.machineId === 'mt');
    ok(mt && mt.mode === 'meter' && mt.level === '' && mt.meter && mt.meter.val === 0, 'export: the typed meter 0 is a meter row, as before');
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
