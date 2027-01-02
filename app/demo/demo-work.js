/* Made-up maintenance records for the sample plant (Valley Foods): PMs, jobs from open to closed, parts and crew names.
 * window.AceDemoWork(site, now) adds them to the site object built in demo.js, the first time the maintenance screens (app/work/) open on it.
 * Every date is counted back from the day the sample was loaded, so it always looks current.
 *
 * Nothing here is typed in twice. Each PM gets a list of days it was done; its due dates, last and next all come from that list by the same rule the
 * app uses (counted from the day it was done), so the schedule, the history and the on-time number always agree. Work days only, except the
 * two weekly rounds that fall due today.
 *
 * The stories, one per problem machine (readings and walk-around notes are in demo.js):
 *   LS-2    motor burned up about 15 weeks ago, Ace rewound it. The plant set up its PMs right after. Last night a high level light stuck on.
 *   CV-5    chain keeps giving trouble: stretched, then a leaking gearbox seal caught on a PM, then a new chain. The worn sprocket is on order.
 *   P-202   pump bearing getting warmer for months; last week's round caught it over the limit. New oil did not cool it down. Not a loose guard.
 *   CT-1    belts tightened last month, squealing again on the walk-around, belt check now late.
 *   M-310   motor ran hot, fan cover was packed with labels.
 *   EF-104  fine on its last PM, shaking hard with ice on the blades this week.
 *   FD-1    growled at the fan end for weeks, bearing changed on a planned down day, smooth since. demo.js already has that repair in the history. */
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0'), START = 88;                             // PMs were set up this many days ago
  root.AceDemoWork = function (site, now) {
    // ---- dates: n = days ago, negative is ahead ----
    const day = n => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d; };
    const at = (n, h, m) => { const d = day(n); d.setHours(h == null ? 9 : h, m || 0, 0, 0); return Math.min(+d, now - 6e4); };
    const ymd = n => { const d = day(n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    const off = n => day(n).getDay() % 6 === 0;
    const back = n => { while (off(n)) n++; return n; };                               // that day, or the Friday before
    const fwd = n => { n--; while (off(n)) n--; return n; };                           // the next work day
    // Next due date after a PM is done n days ago, as days ago. The same rule as addEvery and nextDate in shared/cmms.js.
    function next(n, p) {
      const e = p.every, d = day(n), dom = d.getDate();
      if (e.unit === 'day') d.setDate(dom + e.n); else if (e.unit === 'week') d.setDate(dom + 7 * e.n);
      else { d.setDate(1); d.setMonth(d.getMonth() + e.n * (e.unit === 'year' ? 12 : 1)); d.setDate(Math.min(dom, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
      let r = Math.round((day(0) - d) / 864e5); if (p.weekdays && e.unit === 'day') while (off(r)) r--; return r;
    }

    const M = Object.fromEntries(site.machines.map(m => [m.tag, m])), crew = ['Sam', 'Rosa', 'Luis'];
    site.people = crew.slice(); site.pms = []; site.wos = []; site.parts = []; site.gone = {};
    const AREA = { 'EF-104': 'Cold storage', 'CT-1': 'Cooling tower', 'P-202': 'Boiler house', 'NH3-1': 'Engine room', 'P-110': 'Engine room', 'M-310': 'Packaging', 'WP-1': 'Yard', 'LS-2': 'Yard', 'MX-2': 'Mixing', 'CV-5': 'Packaging', 'FD-1': 'Boiler house', 'AC-2': 'Compressor room' };
    if (M['CV-5']) Object.assign(M['CV-5'], { notes: 'Not on the route yet.', created: at(START + 30, 9) });   // demo.js says it came last week; here it has a history
    site.machines.forEach(m => { m.area = AREA[m.tag] || ''; m.crit = (m.route && m.route.crit) || 'C'; });

    // ---- which days each PM was done, newest first ----
    const FAR = START - 2;
    // Weekly: the same weekday each time. late: { k: 1 } = that round (0 is the newest) was done two or more days late.
    const weekly = (due, late) => { const o = []; for (let k = 0, n = due + 7; n <= FAR; k++, n += 7) { let m = n; if (late && late[k]) { m = n - 2; while (off(m)) m--; } o.push(m); } return o; };
    // Monthly: found going back from the next due date. Each round is a work day whose next date lands on, or up to a few days before, the round after it.
    // The newest one is picked so the next date is a work day close to the one asked for.
    function monthly(due, late) {
      const p = { every: { n: 1, unit: 'month' } }, o = []; let target = due;
      for (let k = 0; k < 4; k++) {
        const ahead = !k && due < 0, min = k && late && late[k - 1] ? 6 : ahead ? -5 : !k ? -1 : 0; let best = null;
        for (let n = target + 24; n <= target + 42; n++) { if (off(n) || n < 1) continue; const l = next(n, p) - target; if (l < min || (ahead && (next(n, p) >= 0 || off(next(n, p))))) continue; if (best == null || Math.abs(l) < Math.abs(best.l)) best = { n, l }; }
        if (!best || best.n > FAR) break; o.push(best.n); target = best.n;
      }
      return o;
    }
    // Every work day except a few that nobody got to. More of those early on, while the crew was getting used to it.
    const daily = missed => { const o = []; for (let n = 1, i = 0; n <= FAR; n++) if (!off(n)) { if (!missed.includes(i)) o.push(n); i++; } return o; };

    // ---- PMs ----
    const step = (id, text, o) => Object.assign({ id, text, kind: 'check' }, o || {}), danger = { danger: true }, num = (unit, warn, alert, dir) => ({ kind: 'reading', unit, warn, alert, dir: dir || 'high' });
    const look = k => [step(k + 'a', 'Listen for new noise'), step(k + 'b', 'Look for leaks'), step(k + 'g', 'Check the guards are on and tight', danger), step(k + 'c', 'Bearing temperature', num('°F', 160, 180))];
    const days = {};
    function PM(tag, key, title, n, unit, done, minutes, steps, o) {
      const m = M[tag], p = Object.assign({ id: 'dpm-' + key, machineId: m.id, title, every: { n, unit }, next: '', last: null, minutes, who: '', steps, lockout: false, qualified: false, certified: false, care: '', weekdays: false, tpl: '', src: '', paused: false, created: at(START, 13), updated: at(START, 13), demo: true }, o || {});
      p.next = ymd(next(done[0], p)); p.last = at(done[0], 9); days[p.id] = unit === 'year' ? [] : done; site.pms.push(p); return p;
    }
    const soon = n => { while (off(-n)) n++; return -n; };                             // n days from now, or the Monday after
    const yearAgo = due => { let n = due + 365; while (next(n, { every: { n: 1, unit: 'year' } }) > due) n--; return n; };   // done before the PMs were set up, date typed in from the old log
    PM('P-202', 'p202w', 'Weekly look and listen', 1, 'week', weekly(0, { 4: 1 }), 8, look('a'), { who: 'Sam' });
    PM('AC-2', 'ac2w', 'Drain the tank and check oil', 1, 'week', weekly(soon(0), { 2: 1, 6: 1, 9: 1 }), 10, [step('b1', 'Drain water from the tank'), step('b2', 'Oil level in the sight glass'), step('b3', 'Discharge temperature', num('°F', 210, 225))], { care: 'Open the tank drain slowly and stand to the side.' });
    PM('CT-1', 'ct1m', 'Belt and fan check', 1, 'month', monthly(3), 25, [step('c1', 'Belt tension and wear'), step('c2', 'Sheave alignment'), step('c3', 'Look for dirt and cracks on the fan blades'), step('c4', 'Put the guard back on and tighten it', danger)], { lockout: true, who: 'Luis', care: 'Block the fan so wind cannot turn it. Take the block out before your lock comes off.' });
    PM('M-310', 'm310y', 'Grease the motor bearings', 1, 'year', [yearAgo(back(1))], 30, [step('d1', 'Wipe the fitting clean and open the drain plug'), step('d2', 'Add the amount on the machine tag'), step('d3', 'Guards on, people clear, take your lock off, run 15 min'), step('d4', 'Bearing temperature', num('°F', 160, 180)), step('d5', 'Lock out again and refit the drain plug')], { lockout: true, care: 'Match the grease to the nameplate and never mix types.' });
    PM('NH3-1', 'nh3w', 'Engine room walk', 1, 'day', daily([6, 15, 26, 31, 37, 41, 47, 50, 56]), 6, [step('e1', 'Oil pressure', num('psi', 40, 30, 'low')), step('e2', 'Discharge pressure', num('psi', 195, 210)), step('e3', 'Smell for ammonia, look for leaks', danger)], { who: 'Rosa', weekdays: true, care: 'For trained refrigeration operators. If the alarm is on or you smell ammonia, stay out, leave upwind and call.' });
    PM('CV-5', 'cv5m', 'Chain and gearbox check', 1, 'month', monthly(soon(1)), 20, [step('f1', 'Chain tension'), step('f2', 'Gearbox oil level'), step('f4', 'Look for fresh oil under the gearbox'), step('f3', 'Put the guards back on and tighten them', danger)], { lockout: true, care: 'Tell the packaging crew before you lock it out.' });
    PM('P-110', 'p110w', 'Weekly look and listen', 1, 'week', weekly(soon(2), { 5: 1, 8: 1 }), 8, look('g'));
    PM('MX-2', 'mx2m', 'Gearbox oil and seal check', 1, 'month', monthly(soon(4), { 1: 1 }), 15, [step('h1', 'Oil level'), step('h2', 'Look for leaks at the seals'), step('h3', 'Look at the breather, clean it if it is plugged')], { care: 'Stop the mixer and let the oil settle before you read the level.' });
    PM('FD-1', 'fd1m', 'Fan inlet and bearing check', 1, 'month', monthly(soon(6)), 20, look('i'));
    PM('WP-1', 'wp1m', 'Motor oil level and amps', 1, 'month', monthly(soon(9)), 15, [step('j1', 'Check the oil shows in the sight glass'), step('j2', 'Amps on each leg', num('A', 118, 124))], { qualified: true });
    PM('EF-104', 'ef104m', 'Fan and coil check', 1, 'month', monthly(soon(11)), 20, look('k'));
    PM('LS-2', 'ls2m', 'Lift pump and alarm check', 1, 'month', monthly(soon(13)), 20, [step('l1', 'Run both pumps from the panel'), step('l2', 'Test the high level light'), step('l3', 'Look for alarms on the panel')], { care: 'Work from the panel. Nobody goes in the pit without a confined space permit.' });
    PM('WP-1', 'wp1y', 'Yearly motor electrical test', 1, 'year', [yearAgo(soon(48))], 60, [step('m0', 'Prove it is dead before you touch the leads', danger), step('m1', 'Insulation to ground', num('megohms', 100, 5, 'low')), step('m2', 'Winding resistance balanced'), step('m3', 'Discharge the windings after the test')], { lockout: true, qualified: true, care: 'Block the shaft so water cannot spin it backward, and take the block out before your lock comes off.' });

    // ---- readings, newest first, one per round. Bearings and pressures drift the way the route and the vibration checks say they do. ----
    const wob = (k, n) => [0, 2, 1, 3, 1, 0, 2, 3][k % 8] % n;
    const READ = { 'dpm-p202w': k => ({ ac: [167, 159, 158, 157, 156, 155, 153, 152, 151, 149, 148, 147, 146][k] }), 'dpm-ac2w': k => ({ b3: 188 + Math.floor(k * 0.7) + wob(k, 3) }), 'dpm-p110w': k => ({ gc: 113 + wob(k, 4) }), 'dpm-fd1m': k => ({ ic: [149, 131, 118, 116][k] || 116 }),
      'dpm-ef104m': k => ({ kc: 62 + wob(k, 3) }), 'dpm-wp1m': k => ({ j2: 106 - wob(k, 3) }), 'dpm-nh3w': k => ({ e1: 50 + wob(k, 4), e2: 174 + Math.floor(k / 8) + wob(k + 3, 4) }) };
    // What the tech added when closing a round (0 is the newest).
    const SAID = { 'dpm-ct1m': { 0: 'Set the belt tension, it was at the low end.' }, 'dpm-ef104m': { 0: 'Light frost on the coil, normal before a defrost.' }, 'dpm-mx2m': { 0: 'Wiped the breather clean.' } };

    // ---- jobs: made in any order, numbered by date at the end ----
    const all = [], ID = { guard: 'dwo-53', sprocket: 'dwo-54', light: 'dwo-55' };     // the open ones keep these ids, so links to them stay good
    const J = o => { const m = M[o.tag], w = Object.assign({ id: '', no: 0, kind: 'fix', title: '', machineId: m.id, machineName: m.name, status: 'open', prio: 2, down: false, by: 'Sam', who: '', due: '', started: null, done: null, doneBy: '', minutes: null, fix: '', tags: [], parts: [], steps: [], photos: [], notes: [], from: null, pmId: null, lockout: false, qualified: false, certified: false, care: '', demo: true }, o); delete w.tag; if (w.done) w.status = 'done'; w.updated = w.done || w.created; all.push(w); return w; };
    const byId = Object.fromEntries(site.machines.map(m => [m.id, m])), closed = {};
    site.pms.forEach((p, pi) => days[p.id].forEach((n, k) => {
      const m = byId[p.machineId], prev = days[p.id][k + 1], v = READ[p.id] ? READ[p.id](k) : {}, done = at(n, 7 + (pi * 2 + k) % 7, (k * 17 + pi * 11) % 60);
      const steps = p.steps.map(s => { const r = Object.assign({}, s, { ok: true }); if (s.kind === 'reading') { r.value = v[s.id]; const lim = x => (s.dir === 'low' ? r.value <= x : r.value >= x); r.level = lim(s.alert) ? 4 : lim(s.warn) ? 3 : 1; r.ok = r.level < 3; } return r; });
      const w = J({ tag: m.tag, kind: 'pm', title: p.title, pmId: p.id, created: done - (p.minutes + k % 4) * 6e4, started: done - (p.minutes + k % 4) * 6e4, done, doneBy: p.who && k % 5 !== 3 ? p.who : crew[(k + pi) % 3], who: p.who, minutes: p.minutes + k % 4, due: ymd(prev == null ? n : next(prev, p)),
        steps, every: Object.assign({}, p.every), lockout: p.lockout, qualified: p.qualified, care: p.care, fix: (SAID[p.id] || {})[k] || '' });
      if (p.weekdays) w.weekdays = true; if (k === 0) p.last = done; closed[p.id + k] = w;
    }));
    // A problem found on a PM: the tech's note on the step, and the job that came out of it.
    const found = (w, stepId, note, o) => { const s = w.steps.find(x => x.id === stepId); s.ok = false; if (note) s.note = note; const lv = s.level || 3, title = note || `Problem: ${s.text} ${s.value} ${s.unit}`;
      return J(Object.assign({ title, by: w.doneBy, created: w.done + 6e4, from: { tool: 'work', t: w.done, level: lv, text: s.text + ': ' + (note || s.value + ' ' + s.unit), wo: w } }, o)); };

    // before the PMs: the stop that got it started, passed to Ace and finished
    const burn = back(104), backIn = back(97);
    J({ tag: 'LS-2', title: 'Lift pump tripped and will not restart', by: 'Night shift', created: at(burn, 5, 40), started: at(burn, 7), done: at(backIn, 14, 30), doneBy: 'Sam', minutes: 210, prio: 1, down: true, tags: ['Replaced a part'], fix: 'Winding was burned. Ace rewound the motor and put in new bearings. Back in and pumping.',
      ace: { kind: 'repair', t: at(burn, 8, 15), urgency: 'now', note: 'Trips as soon as it starts. Smells burned.' }, notes: [{ t: at(burn, 7, 50), who: 'Sam', text: 'Pulled the motor. It smells burned.' }, { t: at(fwd(burn), 10, 5), who: 'Sam', text: 'Ace picked it up.' }] });
    // the conveyor that keeps coming back
    J({ tag: 'CV-5', title: 'Conveyor stops under load', by: 'Rosa', created: at(back(52), 7), started: at(back(52), 8), done: at(fwd(back(52)), 14), doneBy: 'Luis', minutes: 95, fix: 'Chain had stretched. Took out two links and set the tension.', tags: ['Adjusted'], down: true, prio: 1 });
    const cv = closed['dpm-cv5m0']; const cvDay = days['dpm-cv5m'][0];
    found(cv, 'f4', 'Gearbox leaking oil at the output seal', { tag: 'CV-5', started: at(fwd(fwd(cvDay)), 10), done: at(fwd(fwd(cvDay)), 13), doneBy: 'Luis', minutes: 70, fix: 'Replaced the output seal and topped up the oil.', tags: ['Replaced a part'], parts: [{ partId: null, name: 'Output shaft seal', qty: 1 }] });
    const jump = back(9), chain = jump > 8 ? fwd(jump) : jump;
    J({ tag: 'CV-5', title: 'Chain jumping again', by: 'Rosa', created: at(jump, 8), started: at(jump, 13), done: at(chain, 15), doneBy: 'Luis', minutes: 80, fix: 'New chain. The sprocket is worn too, order one.', tags: ['Replaced a part'], parts: [{ partId: 'dpt-1', name: 'Roller chain, size 60', qty: 1 }] });
    J({ key: 'sprocket', tag: 'CV-5', title: 'Replace the worn sprocket', created: at(chain, 15, 10), by: 'Luis', who: 'Luis', status: 'wait', waitFor: 'Parts', notes: [{ t: at(chain, 15, 10), who: 'Luis', text: 'Sprocket ordered from the usual supplier.' }] });
    J({ tag: 'M-310', title: 'Motor running hot', by: 'Rosa', created: at(back(17), 6), started: at(back(17), 9), done: at(back(17), 10), doneBy: 'Rosa', minutes: 45, fix: 'Cleaned the fan cover, it was packed with labels. Runs 40 °F cooler.', tags: ['Cleaned'] });
    // the feed pump: last week's round went over the limit
    const hot = closed['dpm-p202w0'], hotAt = at(days['dpm-p202w'][0], 15);
    found(hot, 'ac', '', { tag: 'P-202', started: hotAt - 40 * 6e4, done: hotAt, doneBy: 'Sam', minutes: 40, fix: 'Changed the bearing oil, the old oil was dark. Still warm after an hour.', tags: ['Adjusted'] });
    // the forced draft fan: found by the vibration check, fixed on a planned day. demo.js wrote the 'fixed' line, so this job does not write a second one.
    const fd = M['FD-1'].log.find(e => e.fixed), seen = fd && M['FD-1'].log.filter(e => e.tool === 'vib' && e.level >= 3 && e.t < fd.t).pop();
    if (fd && seen) J({ tag: 'FD-1', title: 'Growling at the fan end', by: 'Sam', created: seen.t + 36e5, started: fd.t - 200 * 6e4, done: fd.t, doneBy: 'Luis', minutes: 200, due: '', tags: ['Replaced a part'], fix: 'Changed the fan end bearing on a planned down day. The old one had damage on the outer ring.', parts: [{ partId: null, name: 'Bearing, fan end', qty: 1 }],
      from: { tool: 'vib', t: seen.t, level: seen.level, text: seen.text, wo: { id: null } }, said: true });
    // open now
    J({ key: 'guard', tag: 'P-202', title: 'Coupling guard rattles', created: at(back(2), 13), by: 'Rosa', prio: 3, notes: [{ t: at(back(2), 13), who: 'Rosa', text: 'One bolt missing on the east side.' }] });
    J({ key: 'light', tag: 'LS-2', title: 'High level light stays on', created: at(0, 6, 20), by: 'Night shift', status: 'new', prio: 1, notes: [{ t: at(0, 6, 20), who: 'Night shift', text: 'Pump runs but the light never goes off.' }] });

    all.sort((a, b) => a.created - b.created); const kept = new Set(Object.values(ID));
    all.forEach((w, i) => { w.no = i + 1; w.id = ID[w.key] || (kept.has('dwo-' + w.no) ? 'dwo-' + w.no + 'b' : 'dwo-' + w.no); delete w.key; });
    // ---- each job's lines in its machine's history, worded the way the app words them ----
    all.forEach(w => {
      if (w.from) { w.from.wo = w.from.wo.id; if (!w.from.wo) delete w.from.wo; } const said = w.said; delete w.said; const log = byId[w.machineId].log;
      if (w.kind !== 'pm') log.push({ t: w.created, tool: 'work', text: `Job ${w.no}: ${w.title}`, data: { wo: w.id, event: 'opened', by: w.by, down: w.down } });
      if (w.ace) log.push({ t: w.ace.t, tool: 'work', text: `Asked Ace: Repair a motor or pump. Now. ${w.ace.note}`, data: { event: 'ace', kind: w.ace.kind, urgency: w.ace.urgency, note: w.ace.note, what: '', by: 'Sam', wo: w.id } });
      if (!w.done || said) return;
      const bad = w.steps.filter(s => s.ok === false), readings = {}; w.steps.forEach(s => { if (s.kind === 'reading') readings[s.text] = { value: s.value, unit: s.unit, level: s.level }; });
      const e = { t: w.done, tool: 'work', data: { wo: w.id, no: w.no, event: 'done', kind: w.kind, by: w.doneBy, minutes: w.minutes, tags: w.tags, parts: w.parts, readings, due: w.due } };
      if (w.kind === 'pm') { e.data.pm = w.pmId; e.level = bad.length ? Math.max(3, ...bad.map(s => s.level || 3)) : 1;
        e.text = bad.length ? `${w.title}: found ${bad.map(s => s.text + (s.kind === 'reading' ? ` ${s.value} ${s.unit}` : '') + (s.note ? ` (${s.note})` : '')).join('; ')}` : `${w.title}: done, nothing found.${w.fix ? ' ' + w.fix : ''}`;
      } else { if (w.from) e.fixed = true; e.text = `Fixed: ${w.title}. ${w.fix}`; }
      log.push(e);
    });
    site.wos = all; site.woSeq = all.length;

    const P = (name, no, bin, qty, min, tags) => site.parts.push({ id: 'dpt-' + site.parts.length, name, no, maker: '', bin, qty, min, machineIds: tags.map(t => M[t].id), note: '', created: at(START, 14), updated: at(chain, 15), demo: true });
    P('V-belt set, 5VX, 4 belts', '5VX', 'Shelf A2', 0, 1, ['CT-1']); P('Roller chain, size 60', '60-1R', 'Shelf B1', 0, 1, ['CV-5']); P('Mechanical seal, 1.5 in', 'MS-150', 'Drawer 3', 2, 1, ['P-110']); P('Air filter element', 'AF-220', 'Shelf A1', 4, 2, ['AC-2']);
    P('Bearing 6309', '6309-C3', 'Drawer 1', 2, 1, ['P-202']); P('Compressor oil, 5 gal', '', 'Oil cabinet', 3, 1, ['AC-2']); P('Bearing 6307', '6307-C3', 'Drawer 1', 2, 1, ['M-310']);
    site.machines.forEach(m => m.log.sort((a, b) => a.t - b.t));
    return site;
  };
})(typeof self !== 'undefined' ? self : this);
