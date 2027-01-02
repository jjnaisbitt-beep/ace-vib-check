/* The starter PM library: complete, honest about sources, safe, and spread over the calendar. Add --table to print the planner's view. */
'use strict';
const { test, run, assert } = require('./lib/harness');
let saves = 0; const m = {};
global.window = {}; global.localStorage = undefined;
const S = require('../app/shared/store.js')({ localStorage: { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { saves++; m[k] = String(v); }, removeItem: k => delete m[k] } });
const C = require('../app/shared/cmms.js')(S); S.load(); window.AceStore = S; window.AceCMMS = C;
require('../app/work/templates.js');
const { AceTypes: Y, AceTemplates: L } = window, KEYS = 'motor cc_pump frame_pump vert_pump dd_fan belt_fan gear comp nh3 conveyor chiller vfd panel gen tower boiler dust hvac hoist lift dock tank valve other'.split(' ');
const dow = s => C.toDate(s).getDay(), raw = ts => ts.reduce((a, t) => a + t.minutes * 7 / C.everyDays(t.every), 0), bad = f => L.all.filter(f).map(t => t.id);
const machine = type => S.addMachine(S.currentSite().id, { name: type, type }).id;

test('types: every key, the first eight names match the rest of the app, each in a group', () => {
  assert.deepEqual(Y.list.map(t => t.key), KEYS);
  assert.deepEqual(Y.list.slice(0, 8).map(t => t.name), ['Motor', 'Close-coupled pump', 'Frame-mounted pump', 'Vertical pump motor', 'Direct-drive fan', 'Belt-driven fan or blower', 'Gearbox drive', 'Air compressor']);
  assert.ok(Y.list.every(t => Y.groups.includes(t.group))); assert.ok(Y.groups.every(g => Y.list.some(t => t.group === g)));
  assert.equal(Y.name('nope'), 'Something else'); assert.equal(Y.name('constructor'), 'Something else');
});
// Checks the law sets are in the starters whatever they cost in minutes or people. Named one by one here, so nothing else slips in under the same rule.
const LAW = ['hoist-daily', 'hoist-quarterly', 'hoist-monthly', 'hoist-yearly', 'lift-daily', 'boiler-cutoff', 'boiler-inspection', 'comp-tank', 'nh3-round', 'nh3-service'], easy = ts => ts.filter(t => !LAW.includes(t.id));
test('every type has a light starter of 1 or 2 PMs, easy ones unless the law sets them, and a standard one of 2 to 4 plus those', () => {
  KEYS.forEach(k => {
    const l = L.starter(k, 'light'), s = L.starter(k, 'standard');
    assert.ok(l.length >= 1 && l.length <= 2, k + ' light ' + l.length); assert.ok(s.length > l.length && easy(s).length <= 4 && s.length <= 5, k + ' standard ' + s.length);
    assert.ok(easy(l).every(t => !t.lockout && !t.qualified && !t.certified), k + ' light must need no lockout or special person'); assert.ok(l.every(t => s.includes(t)));
    assert.equal(new Set(L.forType(k).map(t => t.title)).size, L.forType(k).length, k + ' titles repeat');
  });
  LAW.forEach(id => assert.ok(L.get(id).keep, id)); assert.equal(new Set(L.all.map(t => t.id)).size, L.all.length); assert.deepEqual(L.forType('nope'), L.forType('other'));
});
test('steps are short, start with a capital, 2 to 8 to a PM', () => {
  assert.deepEqual(bad(t => t.steps.length < 2 || t.steps.length > 8), []);
  const long = L.all.flatMap(t => t.steps).filter(s => s.text.length >= 60 || !/^[A-Z]/.test(s.text)); assert.deepEqual(long, []);
  assert.deepEqual(bad(t => t.title.length > 42), []); assert.deepEqual(bad(t => t.note.length > 330 || t.care.length > 330), []);
  assert.deepEqual(L.words().filter(w => /[\u2013\u2014]|\p{Extended_Pictographic}| - /u.test(w)), []);
});
test('honest: a source gives the interval, or the note says it is ours', () => {
  assert.deepEqual(bad(t => !t.src.some(s => s.says === 'interval') && !t.note.startsWith("Interval is Ace's starting point.")), []);
  assert.deepEqual(bad(t => t.src.some(s => s.says === 'interval') && t.note.startsWith("Interval is Ace's")), []);
  assert.deepEqual(bad(t => !t.src.length && !/source/.test(t.note)), []);
  assert.deepEqual(bad(t => t.src.some(s => !['interval', 'task only'].includes(s.says))), []);
  const noLink = L.all.flatMap(t => t.src.filter(s => !/^https:\/\//.test(s.url)).map(s => [t.id, s.url, s.says].join('|')));   // one paper source, nobody can open it from here, so it can never back an interval
  assert.deepEqual(noLink, ['boiler-strainer||task only']); const [p] = L.apply(machine('boiler'), ['boiler-strainer']); assert.match(p.src, /^Cleaver-Brooks boiler feed system maintenance procedure \(task only\)$/m); C.removePm(p.id);
});
test('every link is one the research file says was opened', () => {
  const f = require('path').join(__dirname, '../../research/pm-sources.md'), fs = require('fs'); if (!fs.existsSync(f)) return;
  const more = f.replace('pm-sources', 'library-review'), rows = [f, more].map(x => (fs.existsSync(x) ? fs.readFileSync(x, 'utf8') : '')).join('\n').split('\n').filter(r => /\| Opened[^|]*\|\s*$/.test(r)).join('\n');
  L.all.forEach(t => t.src.forEach(s => assert.ok(rows.includes(s.url), t.id + ' ' + s.url)));
});
test('reading limits only where a source or the note backs them', () => {
  const lim = L.all.filter(t => t.steps.some(s => s.warn != null || s.alert != null));
  lim.forEach(t => t.steps.forEach(s => { if (s.warn == null && s.alert == null) return; assert.equal(s.kind, 'reading');
    if (s.warn === 160) assert.match(t.note, /160 °F is the top housing temperature in Greenheck.*180 °F is Ace's/); else assert.match(t.note + t.care, /194 °F|match Ace's vibration check|5 megohms|30% load/, t.id);
    if (s.warn != null && s.alert != null) assert.ok(s.dir === 'low' ? s.warn > s.alert : s.warn < s.alert); }));
});
test('hands-in work is locked out, and never shares a PM with running checks', () => {
  const inside = /^(Grease (the|and)|Add the measured|Block the|Bleed (the|off)|Change (the|belts)|Clean the (wheel|coils|heat sink|sump|strainer|air inlets)|Disconnect|Pull the|Prove|Drain (the oil|and clean)|Set the maintenance prop|Check the (belt tension|shaft alignment|mounting bolts|hold-down bolts|terminals))|sets? screws|^Insulation/i;
  const running = /^(Listen|Watch the belt|Discharge (pressure|temperature)|Vibration|.*housing temperature|Test every)/;
  assert.deepEqual(bad(t => !t.lockout && t.steps.some(s => inside.test(s.text))), []);
  assert.deepEqual(bad(t => t.lockout && t.steps.some(s => running.test(s.text))), []);
  assert.deepEqual(bad(t => t.lockout !== (t.state === 'lock')), []);
});
test('electrical work needs an electrician; regulated work needs the right outside person', () => {
  assert.deepEqual(bad(t => !t.qualified && t.steps.some(s => /megohms/.test(s.unit || '') || /terminals|prove it is dead|electrical connections|Motor amps(?! on the drive or panel display)|motor leads/i.test(s.text))), []);
  ['hoist-monthly', 'hoist-yearly', 'lift-service', 'boiler-inspection', 'chiller-yearly', 'hvac-season', 'dock-door', 'hoist-quarterly', 'comp-tank', 'nh3-service', 'tower-clean'].forEach(id => assert.ok(L.get(id).certified, id));
  assert.deepEqual(bad(t => t.steps.some(s => /refrigerant (leak|lines)|relief valves|heat exchanger/.test(s.text)) && !t.certified), []);
  ['hoist-weekly', 'lift-weekly'].forEach(id => assert.match(L.get(id).note, /does not replace/));
});
test('light work is a sane few minutes a week per machine', () => {
  if (process.argv.includes('--table')) console.log(KEYS.map(k => [k.padEnd(11), raw(L.starter(k, 'light')).toFixed(1).padStart(5), raw(L.starter(k, 'standard')).toFixed(1).padStart(5)].join(' ')).join('\n'));
  KEYS.forEach(k => { const l = raw(easy(L.starter(k, 'light'))), s = raw(easy(L.starter(k, 'standard'))); assert.ok((l > 0 || ['nh3', 'hoist'].includes(k)) && l <= 10, k + ' light ' + l); assert.ok(s <= 30, k + ' standard ' + s); });
  const plant = [].concat(...'motor motor motor motor motor motor cc_pump cc_pump cc_pump frame_pump frame_pump dd_fan dd_fan belt_fan belt_fan belt_fan gear gear conveyor conveyor conveyor comp comp chiller tower boiler hvac hvac hvac panel panel panel vfd vfd vfd lift lift dock dock tank'.split(' ').map(k => L.starter(k, 'light')));
  const h = L.weekly(easy(plant)) / 60; assert.ok(h > 1.5 && h < 4, 'forty machines: ' + h.toFixed(1) + ' hours a week'); assert.ok(L.weekly(plant) / 60 < 6, 'with the checks the law sets'); assert.equal(L.weekly([]), 0);
});
test('apply: makes real PMs, saves once, never doubles a template', () => {
  const id = machine('motor'), ts = L.starter('motor', 'standard'); saves = 0;
  const made = L.apply(id, ts, { start: '2027-01-04', spread: true });
  assert.equal(saves, 1); assert.equal(made.length, 4); assert.deepEqual(made.map(p => p.tpl), ts.map(t => t.id));
  const g = made.find(p => p.tpl === 'motor-electrical'); assert.ok(g.lockout && g.qualified); assert.equal(g.steps.find(s => s.unit === 'megohms').alert, 5); assert.match(g.src, /\(task only\): https:/);
  assert.equal(L.apply(id, ts).length, 0); assert.equal(L.apply(id, ['motor-weekly']).length, 0); assert.equal(C.pmsFor(id).length, 4);
  const h = machine('hoist'); assert.equal(L.apply(h, ['hoist-monthly', 'hoist-monthly', 'zzz']).length, 1); assert.equal(C.pmsFor(h)[0].certified, true); assert.deepEqual(L.apply('nope', ts), []);
  C.pmsFor(id).concat(C.pmsFor(h)).forEach(p => C.removePm(p.id));
});
test('spreading: 40 machines land on workdays, evenly, short intervals first', () => {
  const start = '2027-01-02', made = [].concat(...KEYS.concat(KEYS).map(k => L.apply(machine(k), L.starter(k, 'standard'), { start })));   // a Saturday
  assert.ok(made.length > 130); assert.ok(made.every(p => dow(p.next) % 6), 'weekend due date'); assert.ok(made.every(p => p.next >= '2027-01-04'));
  const per = f => { const by = {}; made.filter(f).forEach(p => { by[p.next] = (by[p.next] || 0) + p.minutes; }); return by; }, is = (n, u) => p => p.every.n === n && p.every.unit === u;
  const wk = Object.entries(per(is(1, 'week'))); assert.equal(wk.length, 5); assert.ok(wk.every(([d]) => d <= '2027-01-08')); const v = wk.map(x => x[1]); assert.ok(Math.max(...v) - Math.min(...v) <= 10, v.join());
  const mo = Object.keys(per(is(1, 'month'))); assert.ok(mo.length >= 15, 'monthly on ' + mo.length + ' days'); assert.ok(mo.every(d => d <= '2027-01-29'));
  assert.ok(made.filter(p => C.everyDays(p.every) > 31).every(p => p.next > '2027-01-29')); assert.ok(made.filter(is(1, 'day')).every(p => p.next === '2027-01-04'));
  const busiest = Math.max(...Object.values(per(p => C.everyDays(p.every) >= 28))); assert.ok(busiest <= 300, 'busiest first day ' + busiest + ' minutes');
  made.forEach(p => C.removePm(p.id)); const p = L.apply(machine('gear'), L.starter('gear'), { start, spread: false }); assert.deepEqual(p.map(x => x.next), ['2027-01-04', '2027-01-04']);
  p.forEach(x => C.removePm(x.id));
});
test('a starter PM runs through the engine: start, answer, close, next date', () => {
  const [p] = L.apply(machine('motor'), ['motor-weekly']), j = C.startPm(p.id); j.steps.forEach(s => C.setStep(j.id, s.id, s.kind === 'reading' ? { value: 165 } : { ok: true }));
  const r = C.closeJob(j.id, {}); assert.match(r.followUp.title, /Bearing housing temperature/); assert.equal(r.followUp.prio, 2); assert.equal(r.next, C.addEvery(C.today(), { n: 1, unit: 'week' })); assert.equal(C.pm(p.id).tpl, 'motor-weekly');
});

// ---------- fixes from the technical review ----------
test('the safety note reaches the PM, apart from where the interval comes from', () => {
  const id = machine('motor'), ps = L.apply(id, L.forType('motor')); assert.ok(ps.every(p => p.care === L.get(p.tpl).care && p.care)); assert.ok(ps.every(p => !/Interval is Ace/.test(p.care)));
  const g = ps.find(p => p.tpl === 'motor-electrical'); assert.match(g.care, /Under 5 megohms, do not run it/); assert.match(g.src, /^Interval is Ace's starting point/); ps.forEach(p => C.removePm(p.id));
  assert.deepEqual(bad(t => t.lockout && t.state !== 'lock' || !('care' in t) || /https?:|Interval is/.test(t.care)), []);
  assert.ok(L.words().includes(L.get('dock-weekly').care));
  assert.deepEqual(bad(t => t.type === 'dust' && !/dust can burn/.test(t.care)), []);
});
test('what gets blocked, propped or opened gets put right again before it runs', () => {
  L.all.forEach(t => { const x = t.steps.map(s => s.text), at = re => x.findIndex(s => re.test(s)), last = re => x.length - 1 - x.slice().reverse().findIndex(s => re.test(s));
    if (at(/^Block the (wheel|shaft|fan)/) >= 0) assert.ok(at(/[Bb]lock out/) > 0, t.id + ' never takes the block out');
    if (at(/open the (drain plug|drain)|Open the drain/) >= 0) assert.ok(last(/refit the drain plug/) === x.length - 1, t.id + ' leaves the drain plug out');
    if (at(/^Run it 15/) >= 0) assert.ok(at(/[Bb]lock out/) < at(/^Run it 15/), t.id);
    if (at(/Turn the shaft by hand/) >= 0) assert.ok(at(/[Bb]lock out/) < at(/Turn the shaft by hand/), t.id);
    if (at(/^Bleed the pressure/) >= 0) assert.ok(at(/plant air line/) === 0 && at(/open the valve/) === x.length - 1, t.id);
    if (at(/motor leads off|electrical connections|terminals|heat marks/) >= 0) assert.ok(at(/prove it is dead/i) === (t.id === 'vert_pump-electrical' ? 1 : 0), t.id + ' prove it is dead first'); });
  const d = L.get('dock-service').steps.map(s => s.text); assert.match(d[0], /Hold RAISE .* prop/); assert.match(d[1], /lock the power off/); assert.match(d[2], /tag the prop/);
});
test('dangerous problems are marked, and no step reads as all clear when it has a problem', () => {
  const must = /ammonia|for gas|burning|fuel leaks|relief valve|emergency stop|guards? (is|are|or)|guards are on|the hook|chain or rope|hoist chain|running rope|brake|limit switch|prove it is dead|low water cutoff; |restraint|auto reverse/i;
  assert.deepEqual(L.all.flatMap(t => t.steps.filter(s => must.test(s.text) && !s.danger && !/^(Book|File)/.test(s.text)).map(s => t.id + ': ' + s.text)), []);
  assert.ok(!L.get('motor-weekly').steps[0].danger, 'not everything is an emergency');
  assert.deepEqual(L.all.flatMap(t => t.steps).filter(s => /^(No|Not|None|Nothing)\b/.test(s.text)), []);
});
test('an ammonia compressor gets its own two PMs and nothing from an air compressor manual', () => {
  assert.deepEqual(L.forType('nh3').map(t => t.id), ['nh3-round', 'nh3-service']); assert.equal(Y.name('nh3'), 'Ammonia compressor'); assert.ok(L.forType('nh3').every(t => !t.lockout));
  assert.match(L.get('nh3-round').care, /stay out, leave upwind and call/); assert.ok(L.get('nh3-round').steps[0].danger); assert.deepEqual(bad(t => t.type === 'nh3' && /oil filter|separator|Bleed/i.test(t.steps.map(s => s.text).join())), []);
  const [p] = L.apply(machine('nh3'), ['nh3-round']); assert.equal(p.weekdays, false, 'it runs on Sunday too'); C.removePm(p.id);
  const g = {}; new Function('self', require('fs').readFileSync(require('path').join(__dirname, '../app/shared/types.js'), 'utf8'))(g); assert.equal(g.AceTypes.label('nh3'), 'Ammonia compressor'); assert.deepEqual(Y.list.map(t => t.key).filter(k => !g.AceTypes.LIST.some(t => t.k === k)), []);
});
test('California: cranes 4 times a year and each day, tank permit, boiler cutoff each day', () => {
  const q = L.get('hoist-quarterly'); assert.deepEqual(q.every, { n: 3, unit: 'month' }); assert.ok(q.core && q.certified && q.lockout && q.keep); assert.ok(q.src.some(s => /dir\.ca\.gov\/Title8\/5031/.test(s.url) && s.says === 'interval')); assert.match(q.steps.map(s => s.text).join(), /never over 750/);
  assert.ok(L.get('hoist-daily').core && L.get('lift-daily').core); assert.match(L.get('hoist-yearly').note, /over 3 tons by a licensed certifying agency.*every 4 years.*48 months/);
  const b = L.get('boiler-cutoff'); assert.ok(b.core && b.every.unit === 'day' && b.allWeek && b.steps[1].danger); assert.match(b.care, /burner does not stop, shut the boiler down/);
  assert.match(L.get('comp-tank').note, /state permit/); assert.ok(L.get('comp-tank').steps.some(s => /relief valve/.test(s.text) && s.danger));
});
test('fans: the same limits as the vibration check', () => {
  ['dd_fan-vibration', 'belt_fan-vibration'].forEach(id => { const r = L.get(id).steps.filter(s => s.kind === 'reading'); assert.equal(r.length, 3); assert.ok(r.every(s => s.unit === 'in/s rms' && s.warn === 0.07 && s.alert === 0.11)); });
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '../app/vibration/index.html'), 'utf8'), /0\.07[\s\S]{0,200}0\.11/);
});
test('greasing by HP, speed and hours, from the Baldor table', () => {
  const g = (hp, rpm, hoursPerDay, daysPerWeek) => { const e = L.greaseEvery({ hp, rpm, hoursPerDay, daysPerWeek }); return e && e.n + ' ' + e.unit; };
  // 24/7 column of the review, then 16 h and 8 h five days a week, rounded down to a plain number
  assert.deepEqual([10, 30, 75, 100].map(h => g(h, 1770, 24)), ['8 month', '6 month', '5 month', '2 month']); assert.deepEqual([15, 40, 50].map(h => g(h, 3550, 24)), ['3 month', '2 month', '6 week']);
  assert.deepEqual([10, 30, 75, 100].map(h => g(h, 1770, 16, 5)), ['1 year', '1 year', '10 month', '5 month']); assert.deepEqual([10, 30, 75, 100].map(h => g(h, 1770, 8, 5)), ['2 year', '2 year', '2 year', '18 month']);
  assert.equal(g(75, 3560, 8, 5), '1 year'); assert.equal(g(20, 1170, 24), '10 month'); assert.ok(C.everyDays(L.greaseEvery({ hp: 20, rpm: 1770, hoursPerDay: 24, vertical: true })) < 100);
  [{}, null, { hp: 10, rpm: 1770 }, { hp: 10, hoursPerDay: 8 }, { hp: 'x', rpm: 1770, hoursPerDay: 8 }, { hp: 10, rpm: 5200, hoursPerDay: 8 }, { hp: 10, rpm: 1500, hoursPerDay: 8 }, { hp: 10, rpm: 1770, hoursPerDay: 30 }].forEach(x => assert.equal(L.greaseEvery(x), null));
  const known = S.addMachine(S.currentSite().id, { name: 'Big fan motor', type: 'motor', hp: 100, rpm: 1785, hoursPerDay: 24, daysPerWeek: 7 }).id, [p] = L.apply(known, ['motor-grease']), [u] = L.apply(machine('motor'), ['motor-grease']);
  assert.deepEqual(p.every, { n: 2, unit: 'month' }); assert.match(p.src, /hours table in Baldor manual/); assert.deepEqual(u.every, { n: 1, unit: 'year' }); assert.match(u.src, /US DOE says yearly/); [p, u].forEach(x => C.removePm(x.id));
});
run();
