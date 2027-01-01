// Tests for the sample plant (app/demo). Run: NODE_PATH=path/to/node_modules node tests/demo.test.js
'use strict';
const fs = require('fs'), path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name); } }

// A bare window with the store and the sample script. blobs is stubbed (jsdom has no IndexedDB).
function bare(seed) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/app/demo/', runScripts: 'dangerously' });
  const w = dom.window;
  if (seed) w.localStorage.setItem('ace-reliability-v1', JSON.stringify(seed));
  w.eval(read('app/shared/store.js'));
  const store = new Map();
  w.AceStore.blobs = { put: (k, v) => { store.set(k, v); return Promise.resolve(); }, get: k => Promise.resolve(store.get(k)), del: k => { store.delete(k); return Promise.resolve(); } };
  w.eval(read('app/demo/demo.js'));
  return { w, S: w.AceStore, D: w.AceDemo, blobStore: store };
}

(async () => {
  console.log('sample plant data');
  {
    const { w, S, D, blobStore } = bare();
    S.load();
    const site = await D.load();
    const s = S.site(D.SITE_ID);
    ok(!!s && s === site, 'load() adds the sample site and returns it');
    ok(s.name === 'Valley Foods' && s.demo === true, 'site name, sample flag apart');
    ok(S.currentSite().id === D.SITE_ID, 'sample becomes the current site');
    ok(S.sites().length === 2 && S.sites().some(x => !x.demo && S.siteLabel(x) === 'My machines' && !x.machines.length), 'My machines stays in the list beside the sample');
    ok(s.machines.length === 12, '12 machines (got ' + s.machines.length + ')');
    const TYPES = ['motor', 'cc_pump', 'frame_pump', 'vert_pump', 'dd_fan', 'belt_fan', 'gear', 'comp'];
    ok(TYPES.every(t => s.machines.some(m => m.type === t)), 'every vibration check machine type is used');
    ok(s.machines.every(m => TYPES.includes(m.type)), 'only vibration check type keys');
    ok(s.machines.every(m => m.hp >= 5 && m.hp <= 300 && m.rpm > 0 && m.hoursPerDay > 0 && m.daysPerWeek > 0 && m.location && m.tag), 'hp 5 to 300, rpm, hours, days, location, tag');
    ok(new Set(s.machines.map(m => m.id)).size === 12, 'machine ids are unique');

    // history
    const now = Date.now(), all = s.machines.flatMap(m => m.log);
    ok(all.length > 150, 'plenty of history (' + all.length + ' entries)');
    ok(all.every(e => typeof e.t === 'number' && e.t <= now && ['vib', 'route', 'cost'].includes(e.tool) && typeof e.text === 'string' && e.text), 'log entries have t, tool, text');
    const oldest = Math.min.apply(null, all.map(e => e.t));
    ok(now - oldest > 170 * 864e5 && now - oldest < 190 * 864e5, 'history spans about six months');
    ok(all.filter(e => e.tool === 'route').every(e => ['OK', 'WATCH', 'ALERT', 'NC'].includes(e.status) && (e.status === 'NC' ? e.level == null : e.level === S.ROUTE_TO_LEVEL[e.status])), 'route entries map OK/WATCH/ALERT to levels, NC has none');
    ok(s.machines.every(m => m.log.every((e, i, a) => !i || a[i - 1].t <= e.t)), 'each log is in time order');

    // levels
    const by = name => s.machines.find(m => m.name === name);
    const cond = name => S.condition(by(name)).label;
    const labels = s.machines.map(m => S.condition(m).label);
    const count = l => labels.filter(x => x === l).length;
    ok(cond('Evaporator fan 4') === 'CALL ACE', 'Evaporator fan 4 is CALL ACE');
    ok(cond('Cooling tower fan') === 'FIX SOON', 'Cooling tower fan is FIX SOON');
    ok(cond('Boiler feed pump 2') === 'WATCH IT', 'Boiler feed pump 2 is WATCH IT');
    ok(count('CALL ACE') === 1 && count('FIX SOON') === 1 && count('WATCH IT') === 1, 'one each of WATCH IT, FIX SOON, CALL ACE');
    ok(count('NOT CHECKED') === 2, 'two NOT CHECKED (got ' + count('NOT CHECKED') + ')');
    ok(count('GOOD') + count('OKAY') === 7 && count('GOOD') >= 3 && count('OKAY') >= 2, 'the rest GOOD or OKAY (' + count('GOOD') + ' GOOD, ' + count('OKAY') + ' OKAY)');
    const vibOf = n => by(n).log.filter(e => e.tool === 'vib');
    const fsLast = vibOf('Cooling tower fan').pop();
    ok(fsLast.data.twoXoverOneX > 3 && fsLast.level === 4, 'FIX SOON shows a strong 2x pattern');
    const caLast = vibOf('Evaporator fan 4').pop();
    ok(caLast.level === 5 && caLast.data.overall > 0.18 && caLast.data.twoXoverOneX < 1 && /1x/.test(caLast.text), 'CALL ACE shows high 1x');
    const rising = n => { const v = vibOf(n).map(e => e.data.overall); return v[v.length - 1] > v[0] * 2; };
    ok(rising('Cooling tower fan') && rising('Boiler feed pump 2'), 'WATCH IT and FIX SOON machines trend up');
    const calm = s.machines.filter(m => S.condition(m).n && S.condition(m).n <= 2).flatMap(m => m.log.filter(e => e.level && e.level <= 2));
    ok(calm.every(e => !/imbalance|misalign|bearing|EASA|ISO/i.test(e.text)), 'GOOD and OKAY readings stay calm (no causes or standards)');

    // attention order
    const att = S.attention(D.SITE_ID);
    ok(att[0].machine.name === 'Evaporator fan 4' && att[1].machine.name === 'Cooling tower fan' && att[2].machine.name === 'Boiler feed pump 2', 'attention() lists worst first');
    ok(att.every((x, i) => !i || att[i - 1].cond.n >= x.cond.n), 'attention() is sorted by level');
    ok(att.slice(-2).every(x => x.cond.label === 'NOT CHECKED'), 'NOT CHECKED machines come last');

    // vibration spots in the vibration page shape
    const spotsOk = s.machines.every(m => Array.isArray(m.spots) && m.spots.length && m.spots[0].id === 'main' &&
      m.spots.every(x => x.id && x.name && 'last' in x && 'base' in x));
    ok(spotsOk, 'every machine has spots [{id, name, last, base}] with the first id "main"');
    const lastOk = s.machines.flatMap(m => m.spots).filter(x => x.last).every(x => typeof x.last.t === 'number' && x.last.level >= 1 && x.last.level <= 5 &&
      (x.last.mode === 'mic' || (x.last.mode === 'sensor' && typeof x.last.val === 'number')) && Array.isArray(x.hist) && x.hist[x.hist.length - 1].t === x.last.t);
    ok(lastOk, 'spot.last is {t, level, mode, val} and matches the end of spot.hist');
    const mic = by('Bottle washer motor').spots[0];
    ok(mic.base && Array.isArray(mic.base.bands) && mic.base.bands.length === 8 && typeof mic.base.level === 'number' && mic.base.probe === false, 'phone mic spot has a normal (base) with 8 bands');
    const vibWorst = by('Cooling tower fan');
    ok(Math.max.apply(null, vibWorst.spots.map(x => x.last.level)) === vibOf('Cooling tower fan').pop().level, 'spot levels agree with the log');
    ok(by('Conveyor drive 5').log.every(e => e.tool === 'cost') && by('Conveyor drive 5').spots.every(x => !x.last), 'new machine has no readings (only its running cost, so Cost and the report add up the same)');

    // cost
    const costed = s.machines.filter(m => m.cost);
    ok(costed.length >= 10, 'running cost on the motors (' + costed.length + ')');
    const shapeOk = costed.every(m => JSON.stringify(Object.keys(m.cost).sort()) === JSON.stringify(['annual', 'inputs', 'kw', 'kwh', 'monthly', 't'])
      && JSON.stringify(Object.keys(m.cost.inputs).sort()) === JSON.stringify(['daysPerWeek', 'eff', 'effAuto', 'hoursPerDay', 'hoursSet', 'hp', 'load', 'rate', 'rpm']) && typeof m.cost.t === 'number');
    ok(shapeOk, 'machine.cost is exactly the cost page shape {annual, monthly, kwh, kw, inputs, t}');
    const costOk = costed.every(m => { const c = m.cost, i = c.inputs, kw = m.hp * 0.746 * 0.75 / (i.eff / 100), kwh = kw * m.hoursPerDay * m.daysPerWeek * 365 / 7, yr = kwh * 0.2148;
      return i.load === 75 && i.rate === 0.2148 && i.effAuto === true && [3600, 1800, 1200].includes(i.rpm) && i.eff > 85 && i.eff < 97
        && c.annual === Math.round(yr) && c.monthly === Math.round(yr / 12) && c.kwh === Math.round(kwh) && c.kw === Math.round(kw * 100) / 100; });
    ok(costOk, 'cost numbers follow the calculator math');
    ok(s.machines.flatMap(m => m.log).filter(e => e.tool === 'cost').every(e => e.data && typeof e.data.annual === 'number' && /Runs about \$[\d,]+ a year/.test(e.text)), 'cost log entries look like the cost page writes them');
    ok(s.machines.flatMap(m => m.log).every(e => !/NaN|undefined/.test(e.text)), 'no NaN or undefined in any reading text');
    ok(by('Ammonia compressor 1').cost.inputs.eff === 96.2 && by('Boiler feed pump 2').cost.inputs.eff === 91 && by('Bottle washer motor').cost.inputs.eff === 91.7 && by('Boiler feed pump 2').cost.inputs.rpm === 3600, 'NEMA Premium efficiency by size and speed');

    // map
    ok(s.map && s.map.src === 'demo/demo-plant.svg' && s.map.w === 1200 && s.map.h === 800, 'site.map has src fallback and size');
    ok(s.map.blob === 'map:' + D.SITE_ID && blobStore.has('map:' + D.SITE_ID), 'drawing stored in AceStore.blobs as map:<siteId>');
    const b = blobStore.get('map:' + D.SITE_ID);
    const btext = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(b); });
    ok(b && b.type === 'image/svg+xml' && btext === D.SVG, 'stored Blob is the SVG');
    ok(s.machines.every(m => m.map && m.map.x > 0 && m.map.x < 1 && m.map.y > 0 && m.map.y < 1), 'every machine has a map position 0 to 1');

    // route runs, in the PM route page's own shape (app/route/route.js)
    ok(Array.isArray(s.routes) && s.routes.length === 7, 'seven monthly route runs');
    ok(s.routeSetup && s.routeSetup.checks.map(c => c.label).join() === 'Vibration,Temperature,Amps,Visual check' && s.routeSetup.vibFsG === 115.6, 'site.routeSetup has the check points');
    const r = s.routes[s.routes.length - 1];
    ok(s.routes.every((x, i) => !i || s.routes[i - 1].finished < x.started), 'runs are in time order');
    ok(r.id === 'demo-run-7' && r.name && r.started < r.finished && r.finished < now && r.by && r.summary, 'last run has id, name, started, finished, by and a summary');
    ok(s.routes.every(x => Array.isArray(x.checks) && x.checks.every(c => c.id && c.label && 'unit' in c && ['number', 'pass', 'text'].includes(c.type))), 'each run keeps a checks snapshot {id, label, unit, type}');
    const itemKeys = ['machineId', 'status', 'ncReason', 'notes', 'action', 'readings', 'photos', 'captions', 't'];
    ok(r.items.length === 11 && r.items.every(i => s.machines.some(m => m.id === i.machineId) && ['OK', 'WATCH', 'ALERT', 'NC'].includes(i.status) && typeof i.t === 'number' && itemKeys.every(k => k in i) && Array.isArray(i.photos)), 'run items in the route shape');
    ok(r.items.filter(i => i.status === 'NC').length === 1 && r.items.some(i => i.status === 'ALERT') && r.items.some(i => i.status === 'WATCH'), 'run has a mix of OK, WATCH, ALERT and NC');
    ok(r.items.every(i => i.t >= r.started && i.t <= r.finished), 'item times fall inside the run');
    const checkLabels = new Set(r.checks.map(c => c.label));
    ok(s.routes.every(x => x.items.every(i => Object.keys(i.readings).every(k => checkLabels.has(k)))), 'readings are keyed by check label');
    const nc = r.items.find(i => i.status === 'NC');
    ok(nc.ncReason && nc.notes && !Object.keys(nc.readings).length, 'not checked item has a reason, a note and no readings');
    ok(r.items.filter(i => i.status === 'WATCH' || i.status === 'ALERT').every(i => i.action && i.notes && i.readings['Visual check'] === 'fail'), 'flagged items have a note, an action and a failed visual check');
    const routeLogs = s.machines.flatMap(m => m.log.filter(e => e.tool === 'route').map(e => ({ m, e })));
    ok(routeLogs.every(({ m, e }) => { const run = s.routes.find(x => x.id === e.data.runId), it = run && run.items.find(i => i.machineId === m.id); return it && it.status === e.status && it.t === e.t; }), 'every route log entry points at its run (data.runId) and matches the item');
    ok(by('Conveyor drive 5').route.skip === true && r.items.every(i => i.machineId !== by('Conveyor drive 5').id), 'the new machine is left off the route');
    ok(s.machines.every(m => m.route && ['A', 'B', 'C'].includes(m.route.crit) && ['yes', 'no', 'unknown'].includes(m.route.spare)), 'every machine has route criticality and spare');
    const crit = k => s.machines.filter(m => m.route.crit === k).map(m => m.name).sort().join(', ');
    ok(crit('A') === 'Ammonia compressor 1, Boiler feed pump 2, Evaporator fan 4' && crit('B') === 'Cooling tower fan, Well pump 1', 'criticality: A on the evaporator fan, ammonia compressor and boiler feed pump; B on the cooling tower fan and well pump; C on the rest');
    ok(by('Evaporator fan 4').route.spare === 'no', 'no spare on hand for Evaporator fan 4');
    ok(s.machines.every((m, i) => m.route.order === i), 'walk order by index');
    ok(s.routes.every(x => x.items.filter(i => i.status === 'WATCH' || i.status === 'ALERT').every(i => i.action && i.action.length > 10)), 'every flagged item in every run has a one line action');
    ok(r.checks.map(c => c.label).join() === 'Temperature,Amps,Visual check' && r.items.some(i => i.readings.Temperature && i.readings.Amps), 'runs carry Temperature, Amps and Visual check, with readings under those labels');
    const vibLast = vibOf('Cooling tower fan').pop();
    ok(vibLast.data.value === vibLast.data.overall && vibLast.data.unit === 'in/s' && by('Cooling tower fan').spots.some(x => x.id === vibLast.data.spot && x.name === vibLast.data.spotName), 'vibration log data uses the vibration page fields (value, unit, spot id)');
    ok(mic.base.level < 0, 'phone mic normal is on the same relative scale the page measures');
  }

  console.log('load twice, remove, other sites');
  {
    const seed = { v: 1, sites: [{ id: 'mine', name: 'My plant', machines: [{ id: 'mx', name: 'Pump A', type: 'motor', log: [{ t: Date.now() - 864e5, tool: 'vib', level: 2, text: 'x' }] }] }], current: { site: 'mine' }, settings: {} };
    const { w, S, D, blobStore } = bare(seed);
    S.load();
    await D.load(); await D.load();
    ok(S.sites().length === 2, 'loading twice keeps one sample (2 sites total)');
    ok(S.sites().filter(s => s.id === D.SITE_ID).length === 1, 'no duplicate sample site');
    ok(S.site('mine').machines.length === 1 && S.site('mine').name === 'My plant', 'user site untouched by load');
    const stored = JSON.parse(w.localStorage.getItem('ace-reliability-v1'));
    ok(stored.sites.some(s => s.id === D.SITE_ID && s.machines.length === 12), 'sample saved to localStorage');
    ok(D.isLoaded(), 'isLoaded() true');
    await D.remove();
    ok(!S.site(D.SITE_ID) && !D.isLoaded(), 'remove() deletes the sample');
    ok(S.sites().length === 1 && S.site('mine').machines[0].log.length === 1, 'remove() leaves other sites alone');
    ok(S.currentSite().id === 'mine', 'current site falls back to the user site');
    ok(!blobStore.has('map:' + D.SITE_ID), 'remove() deletes the stored drawing');
    ok((await D.remove()) === false, 'remove() with no sample is a no-op');
  }

  // B12: the sample report and data download need recordings: the machines that need a look get short made-up ones, marked sample,
  // noted as exported (so nothing asks to save made-up data), and removed with the sample.
  console.log('sample recordings');
  {
    const { w, S, D, blobStore } = bare();
    w.TextEncoder = require('util').TextEncoder;
    w.eval(read('app/shared/vib-live.js')); w.eval(read('app/route/vib.js')); w.eval(read('app/shared/sample-signal.js'));
    S.blobs.ok = true; S.load();
    await D.load();
    const keys = [...blobStore.keys()].filter(k => /^vibrec:/.test(k)), s = S.site(D.SITE_ID);
    const flagged = s.machines.filter(m => (m.spots || []).some(x => x.last && x.last.mode === 'sensor' && x.last.level >= 3));
    ok(flagged.length >= 3 && keys.length >= flagged.length, 'every machine that needs a look has a recording (' + keys.length + ' for ' + flagged.length + ' machines)');
    const marked = s.machines.flatMap(m => (m.spots || []).map(x => x.last)).filter(l => l && l.wav);
    ok(marked.length === keys.length && marked.every(l => l.sample === true && keys.includes(l.wav) && l.fsG > 0), 'each recording is on its spot, marked sample, with its scale');
    const ex = JSON.parse(w.localStorage.getItem('ace-vib-exported-v1') || '{}');
    ok(keys.every(k => ex[k]), 'noted as exported, so clearing never asks to save made-up data');
    await D.remove();
    ok(![...blobStore.keys()].some(k => /^vibrec:/.test(k)), 'remove() deletes the sample recordings');
  }

  console.log('no blobs');
  {
    const { S, D } = bare();
    S.load(); S.blobs = { put: () => Promise.reject(new Error('No IndexedDB')), get: () => Promise.reject(), del: () => Promise.reject() };
    await D.load();
    const s = S.site(D.SITE_ID);
    ok(s && s.map.blob === null && s.map.src === 'demo/demo-plant.svg', 'falls back to map.src when blobs fail');
  }

  console.log('drawing');
  {
    const svg = read('app/demo/demo-plant.svg');
    const dom = new JSDOM('');
    const doc = new dom.window.DOMParser().parseFromString(svg, 'image/svg+xml');
    ok(!doc.getElementsByTagName('parsererror').length && doc.documentElement.nodeName === 'svg', 'demo-plant.svg is valid XML with an svg root');
    ok(doc.documentElement.getAttribute('viewBox') === '0 0 1200 800', 'viewBox 1200 x 800');
    const { D } = bare();
    ok(D.SVG === svg, 'drawing inside demo.js matches demo-plant.svg (run node app/demo/build-demo.js after edits)');
    ok(/Cooling tower/i.test(svg) && /Tank farm/i.test(svg) && /Not to scale/i.test(svg), 'drawing has labels');
  }

  console.log('sample page');
  {
    class Files extends ResourceLoader {
      fetch(url) {
        const u = new URL(url); if (u.host !== 'example.test') return null;
        const f = path.join(ROOT, decodeURIComponent(u.pathname));
        return fs.existsSync(f) && fs.statSync(f).isFile() ? Promise.resolve(fs.readFileSync(f)) : Promise.reject(new Error('404 ' + url));
      }
    }
    const errors = [], vc = new VirtualConsole();
    vc.on('jsdomError', e => { if (!/navigation|Could not load img|404/i.test(e.message)) errors.push(e.message); });
    vc.on('error', e => errors.push(String(e)));
    const dom = new JSDOM(read('app/demo/index.html'), { url: 'https://example.test/app/demo/', runScripts: 'dangerously', resources: new Files(), virtualConsole: vc, pretendToBeVisual: true });
    const w = dom.window;
    await new Promise(r => w.addEventListener('load', r));
    const blobs = new Map();
    w.AceStore.blobs = { put: (k, v) => { blobs.set(k, v); return Promise.resolve(); }, get: k => Promise.resolve(blobs.get(k)), del: k => { blobs.delete(k); return Promise.resolve(); } };
    const $ = id => w.document.getElementById(id);
    ok(!!w.document.querySelector('.ace-header') && !!w.document.querySelector('.ace-nav'), 'shell header and nav render');
    ok(!!$('loadBtn') && /Open the sample plant/.test($('loadBtn').textContent), 'shows "Open the sample plant"');
    ok(!$('actions').hasAttribute('aria-live') && $('msg').getAttribute('role') === 'status', 'buttons are not a live region; the short status line is');
    $('loadBtn').click();
    await new Promise(r => setTimeout(r, 50));
    ok(w.AceDemo.isLoaded() && w.AceStore.currentSite().id === w.AceDemo.SITE_ID, 'tap loads the sample and makes it current');
    // the page tried to go to the hub (jsdom cannot navigate); re-render as a returning visitor would see it
    w.dispatchEvent(new w.Event('ace:site'));
    ok(!!$('openBtn') && !!$('removeBtn') && !$('loadBtn'), 'when loaded, offers "Open it" and "Remove sample"');
    $('removeBtn').click();
    await new Promise(r => setTimeout(r, 30));
    const yes = w.document.querySelector('[data-yes]');
    ok(!!yes, 'remove asks first');
    yes.click();
    await new Promise(r => setTimeout(r, 50));
    ok(!w.AceDemo.isLoaded() && !!$('loadBtn'), 'remove deletes the sample and shows load again');
    const text = w.document.querySelector('main').textContent;
    ok(!/[\u2013\u2014]| - /.test(text), 'no dashes as punctuation in page copy');
    ok(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  }

  // ---------- the cost page reads the sample's saved cost and works out the same number ----------
  {
    const { ResourceLoader: RL } = require('jsdom');
    class Files2 extends RL { fetch(url) { const f = path.join(ROOT, new URL(url).pathname); return fs.existsSync(f) && fs.statSync(f).isFile() ? Promise.resolve(fs.readFileSync(f)) : Promise.reject(new Error('404 ' + url)); } }
    const bare = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/app/demo/', runScripts: 'dangerously' });
    bare.window.eval(read('app/shared/store.js')); bare.window.eval(read('app/demo/demo.js'));
    const site = bare.window.AceDemo.buildSite();
    const vc = new VirtualConsole(), errs = []; vc.on('jsdomError', e => { if (!/navigation|Could not load img|404|Not implemented/i.test(e.message)) errs.push(e.message); });
    const dom = new JSDOM(read('app/cost/index.html'), { url: 'https://example.test/app/cost/?m=demo-m02', runScripts: 'dangerously', resources: new Files2(), virtualConsole: vc, pretendToBeVisual: true,
      beforeParse(w) { w.localStorage.setItem('ace-reliability-v1', JSON.stringify({ v: 1, sites: [JSON.parse(JSON.stringify(site))], current: { site: site.id }, settings: {} })); } });
    await new Promise(r => dom.window.addEventListener('load', r)); await new Promise(r => setTimeout(r, 50));
    const fan = site.machines.find(m => m.id === 'demo-m02'), money = v => '$' + Math.round(v).toLocaleString('en-US');
    const msub = (dom.window.document.getElementById('msub') || {}).textContent || '', ann = (dom.window.document.getElementById('annual') || {}).textContent || '';
    ok(msub.includes(money(fan.cost.annual)), 'cost page shows the sample fan\'s saved yearly cost (' + money(fan.cost.annual) + ')');
    ok(ann.includes(money(fan.cost.annual)), 'cost page works out the same yearly cost from the saved inputs (' + ann.trim() + ')');
    ok(!errs.length, 'cost page loads the sample cleanly' + (errs.length ? ': ' + errs.join(' | ') : ''));
    dom.window.close();
  }

  console.log('showing the sample plant on a phone that holds real sites');
  {
    const seed = { v: 1, current: { site: 'r1' }, settings: { mail: 'a@example.test', who: 'Tech', company: '', phone: '' },
      sites: [{ id: 'r1', name: 'SAMPLE Glass plant', customer: 'SAMPLE Co', machines: [{ id: 'a', name: 'SAMPLE North collector', hp: 75, log: [{ t: 5, tool: 'vib', level: 2, text: 'x', data: { spot: 'main', value: 0.05, wav: 'vibrec:a:main:5' } }], spots: [{ id: 'main', name: 'Motor', hist: [{ t: 5, level: 2, mode: 'sensor', val: 0.05, wav: 'vibrec:a:main:5' }] }] }] },
        { id: 'r2', name: 'SAMPLE Second plant', machines: [{ id: 'b', name: 'SAMPLE Pump', log: [] }] }] };
    const { S, D, blobStore } = bare(seed);
    S.load(); S.setCurrentSite('r2');
    blobStore.set('vibrec:a:main:5', 'REAL RECORDING'); blobStore.set('spot:a:main', 'data:image/png;base64,AAAA');
    const real = JSON.stringify(S.sites().filter(x => !x.demo));
    await D.load(); S.startShowing('r2');
    ok(S.showing() && S.currentSite().id === D.SITE_ID && S.shownSites().length === 1, 'the sample opens as a showing: only the sample plant is listed');
    ok(JSON.stringify(S.sites().filter(x => !x.demo)) === real, 'loading the sample changes no real site');
    S.endShowing();
    ok(S.currentSite().id === 'r2' && !S.showing() && S.sites().length === 3, 'Back to my sites: the site the tech was on, the sample kept for next time');
    await D.load(); S.startShowing('r2'); await D.remove();
    ok(S.currentSite().id === 'r2' && !S.showing() && !S.site(D.SITE_ID), 'Remove sample while showing: back on the tech\'s site');
    ok(JSON.stringify(S.sites().filter(x => !x.demo)) === real && blobStore.get('vibrec:a:main:5') === 'REAL RECORDING' && blobStore.get('spot:a:main'), 'removing the sample never touches real sites, their recordings or photos');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
