/* Ace Reliability: PM route grades, shared by the route, vibration check, report and settings pages.
 * A route reading's five-word grade (vib.level5) follows the machine's size (HP) and type: AceVib.limitsFor(m). When HP or type
 * changes on any page, or before a report or a data ZIP is built, the machine's route readings are graded again here, so no page
 * ever shows a grade from old limits. Needs window.AceStore (store.js) and window.AceVib (route/vib.js, or the vibration check's
 * own copy) by the time a function is called; it loads in any order.
 * A regrade only changes grades, the status the readings set (never one the tech tapped) and the history line's words and data.
 * It never changes when anything happened: it.t and the history line's t stay as they were.
 * Data shape: see app/route/route.js (site.routes[].items[] with points[{ spotId, spot, vib, meter }]).
 */
(function (root) {
  'use strict';
  const S = () => root.AceStore, V = () => root.AceVib;
  const STATUSES = ['OK', 'WATCH', 'ALERT', 'NC'];
  const LABEL = { OK: 'GOOD', WATCH: 'WATCH IT', ALERT: 'CALL ACE', NC: 'Not checked' };
  const WORD = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const RANK = { '': -2, NC: -1, OK: 0, WATCH: 1, ALERT: 2 };
  // The highest five-word grade each status covers: GOOD holds GOOD and OKAY, WATCH IT holds WATCH IT and FIX SOON.
  const BAND_TOP = { OK: 2, WATCH: 4, ALERT: 5 };
  const has = v => v !== '' && v != null;
  const clone = o => JSON.parse(JSON.stringify(o));
  function vibLevel(overall, twoX, m) { return V().level5(overall, twoX, V().limitsFor(m)); }
  // A sensor reading is graded only when the machine ran and the sensor (not a phone microphone) was heard.
  const graded = v => !!v && typeof v === 'object' && !v.notRunning && !v.ungraded && v.overall != null && v.overall !== '' && isFinite(Number(v.overall));
  // Marks a route log entry that holds a sensor reading, so a newer route reading can replace older spot checks (store.js condition).
  const routeSensorData = it => { const pts = Array.isArray(it.points) ? it.points.filter(p => p && p.vib && graded(p.vib)) : [];
    if (pts.length) return { vib: true, points: pts.map(p => ({ spotId: p.spotId, spot: p.spot, overall: p.vib.overall, level5: p.vib.level5 || 0 })) };
    return it.vib && graded(it.vib) ? { vib: true, overall: it.vib.overall } : {}; };
  const itemVibLevel = it => { const m = S().machine(it.machineId); if (it.vib) return graded(it.vib) ? vibLevel(it.vib.overall, it.vib.twoXoverOneX, m) : 0; return vibLevel((it.readings || {}).Vibration, null, m); };
  // The Vibration check left on its default limits follows the machine's size class: WATCH IT from zone C, CALL ACE past C/D.
  const isDefaultVib = c => c.label === 'Vibration' && Number(c.warn) === V().LIMITS.warn && Number(c.alert) === V().LIMITS.alert;
  const checkLimits = (c, m) => { if (!isDefaultVib(c)) return c; const k = V().limitsFor(m).cuts; return Object.assign({}, c, { warn: String(k[1]), alert: String(k[3]) }); };
  // Level for the shared machine history. A status the tech tapped is their call and is the level; the sensor grade stays in the
  // entry's text as data. A status the readings set takes the five-word vibration grade when it says worse.
  const entryLevel = it => { if (!it || !STATUSES.includes(it.status) || it.status === 'NC') return 0; const lv = S().ROUTE_TO_LEVEL[it.status] || 0; return it.picked ? lv : Math.max(lv, itemVibLevel(it)); };

  // ---------- spots ----------
  // The machine's spots (from the vibration check's m.spots), else one spot for the whole machine.
  function spotsOf(m) {
    const out = [], seen = new Set();
    (Array.isArray(m && m.spots) ? m.spots : []).forEach(x => {
      if (!x || typeof x !== 'object' || x.id == null || String(x.id) === '' || seen.has(String(x.id))) return;
      seen.add(String(x.id)); out.push({ id: String(x.id), name: String(x.name || 'Spot ' + (out.length + 1)) });
    });
    return out.length ? out : [{ id: 'main', name: 'Machine' }];
  }
  // The item's points as stored. A route saved before points has one reading for the whole machine (it.vib / it.meter). On a machine
  // with one spot (or none) that is the spot's reading. On a machine with several spots it stays a point of its own, 'Machine (older
  // reading)', so recording a spot never turns it into that spot's reading.
  const OLD_PT = { id: 'route', name: 'Machine (older reading)' };
  function ptsOf(it, m) {
    if (!it) return [];
    if (Array.isArray(it.points)) return it.points.filter(p => p && typeof p === 'object');
    if ((it.vib && typeof it.vib === 'object') || (it.meter && typeof it.meter === 'object')) {
      const own = spotsOf(m), sp = own.length === 1 ? own[0] : OLD_PT, p = { spotId: sp.id, spot: sp.name };
      if (it.vib && typeof it.vib === 'object') p.vib = it.vib; if (it.meter && typeof it.meter === 'object') p.meter = it.meter;
      return [p];
    }
    return [];
  }
  // The machine's spots plus any spot a reading was saved on that is no longer on the machine (a reading is never hidden).
  function spotsFor(m, it) {
    const sp = spotsOf(m), ids = new Set(sp.map(x => x.id));
    ptsOf(it, m).forEach(p => { const id = String(p.spotId); if (!ids.has(id)) { ids.add(id); sp.push({ id, name: String(p.spot || 'Spot') }); } });
    return sp;
  }
  const hasVib = (it, m) => ptsOf(it, m).some(p => p.vib && typeof p.vib === 'object');
  function ensurePoints(it, m) { it.points = ptsOf(it, m); return it.points; }
  function pointFor(it, m, spotId, create) {
    const pts = create ? ensurePoints(it, m) : ptsOf(it, m);
    let p = pts.find(x => String(x.spotId) === String(spotId)) || null;
    if (!p && create) { const sp = spotsFor(m, it).find(x => x.id === String(spotId)) || { id: String(spotId), name: 'Spot' }; p = { spotId: sp.id, spot: sp.name }; pts.push(p); }
    return p;
  }

  // ---------- grades ----------
  // Each graded reading keeps the limits it was graded on (vib.limits, AceVib.limitsFor's key, and vib.hp), so a grade and its
  // limits always go together; they follow the machine's HP whenever its readings are graded again.
  function gradeVib(v, m) {
    if (!v || typeof v !== 'object') return;
    if (!graded(v)) { v.level5 = 0; return; }
    const lim = V().limitsFor(m), hp = Number(m && m.hp);
    v.level5 = V().level5(v.overall, v.twoXoverOneX, lim); v.limits = lim.key; v.hp = hp > 0 ? hp : null;
  }
  // it.vib / it.meter / readings.Vibration follow the points: a copy of the worst graded point (by vibration grade, then in/s),
  // or, with nothing graded, the newest reading.
  function mirror(it, m) {
    it.readings = it.readings || {};
    const pts = ensurePoints(it, m);
    let pick = null, best = -1;
    pts.forEach(p => gradeVib(p.vib, m));
    pts.filter(p => graded(p.vib)).forEach(p => { const k = p.vib.level5 * 1e3 + Number(p.vib.overall); if (k > best) { best = k; pick = p; } });
    const anyVib = pts.some(p => p.vib && typeof p.vib === 'object');
    if (!pick) pick = pts.filter(p => p.vib && typeof p.vib === 'object').sort((a, b) => (b.vib.t || 0) - (a.vib.t || 0))[0] || null;
    if (pick) it.vib = Object.assign(clone(pick.vib), { spotId: pick.spotId, spot: pick.spot }); else delete it.vib;
    // it.meter is that same point's meter, never another spot's. With no sensor reading at all, the first spot with a meter value.
    const mp = pick ? (pick.meter ? pick : null) : pts.find(p => p.meter && has(p.meter.val)) || null;
    if (mp) it.meter = clone(mp.meter); else delete it.meter;
    if (anyVib) { if (pick && graded(pick.vib)) it.readings.Vibration = Number(pick.vib.overall).toFixed(3); else delete it.readings.Vibration; }
  }
  // The status the readings point to (one of the three, or '' when the readings say nothing yet).
  // A reading counts only when it can be graded: a number check needs a number (typed "abc" is not a reading) and a limit
  // (warn or alert; a number with no limit, like grease added, is kept as data and says nothing about condition); a pass check
  // needs pass or fail; Vibration is graded on the machine's own limits. Any reading past a limit flags WATCH IT or CALL ACE on its own.
  // GOOD needs more: at least one graded reading in limits, and when the run has a Vibration check, a vibration reading on this
  // machine. A normal temperature alone never says GOOD over a vibration reading nobody took; the tech taps the status then.
  const isNum = x => String(x).trim() !== '' && isFinite(Number(x));
  function autoStatus(run, it) {
    let worst = '', spoke = false, vibCheck = false, vibRead = false;
    const m = S().machine(it.machineId), r = it.readings || {};
    (run.checks || []).forEach(c0 => {
      if (!c0) return;
      const c = checkLimits(c0, m), x = r[c.label], isVib = c0.label === 'Vibration'; if (isVib) vibCheck = true;
      if (!has(x)) return; let s = 'OK';
      if (isDefaultVib(c0)) { if (!isNum(x)) return; vibRead = spoke = true; const lv = vibLevel(x, null, m); s = lv >= 5 ? 'ALERT' : lv >= 3 ? 'WATCH' : 'OK'; if (RANK[s] > RANK[worst]) worst = s; return; }
      if (c.type === 'pass') { if (x !== 'pass' && x !== 'fail') return; if (x === 'fail') s = 'WATCH'; }
      else if (c.type === 'number') {
        if (!isNum(x) || !(isNum(c.warn) || isNum(c.alert))) return;
        const n = Number(x), hi = c.dir !== 'low';
        if (isNum(c.alert) && (hi ? n >= +c.alert : n <= +c.alert)) s = 'ALERT';
        else if (isNum(c.warn) && (hi ? n >= +c.warn : n <= +c.warn)) s = 'WATCH';
        if (isVib) vibRead = true;
      } else return;
      spoke = true;
      if (RANK[s] > RANK[worst]) worst = s;
    });
    if (graded(it.vib)) { vibRead = true; if (it.vib.twoXoverOneX > 3 && RANK[worst] < RANK.WATCH) worst = 'WATCH'; }
    if (worst && worst !== 'OK') return worst;
    return spoke && (!vibCheck || vibRead) ? 'OK' : '';
  }
  // The readings set the status only until the tech taps one. Once tapped (it.picked) the tech's call holds. A status set from the
  // readings follows them up and down. A status saved before this version (neither flag) is only ever raised; Not checked is left alone.
  // o.keepT (a regrade): the status may follow the new grades, but it.t (when it was set) stays.
  function applyAuto(run, it, o) {
    if (it.picked) return;
    const auto = autoStatus(run, it), keep = o && o.keepT, stamp = () => { if (!keep || !it.t) it.t = Date.now(); };
    if (!it.status || it.autoSet) {
      if (auto !== it.status) { it.status = auto; stamp(); }
      if (auto) { it.autoSet = true; it.auto = false; } else delete it.autoSet;
    } else if (it.status !== 'NC' && auto && RANK[auto] > RANK[it.status]) { it.status = auto; it.autoSet = true; it.auto = false; stamp(); }
  }
  // Spots whose sensor grade is FIX SOON or CALL ACE and above what the status the tech gave holds (a GOOD with a CALL ACE reading).
  // null when there are none. { status, n, spots:[{ name, n }] } with the worst first.
  // Not checked (status 'NC') holds nothing: a FIX SOON or CALL ACE reading taken on it while it ran is flagged the same way.
  function overOf(it, m) {
    const top = it && it.status === 'NC' ? 0 : it ? BAND_TOP[it.status] : null;
    if (top == null) return null;
    const own = spotsOf(m).length;
    const pts = ptsOf(it, m).filter(p => p.vib && graded(p.vib)).map(p => {
      const n = Number(p.vib.level5) >= 1 && Number(p.vib.level5) <= 5 ? Math.round(Number(p.vib.level5)) : vibLevel(p.vib.overall, p.vib.twoXoverOneX, m || {});
      return { name: p.spot && String(p.spot) !== 'Machine' && (own > 1 || p.spotId !== 'main') ? String(p.spot) : '', n };
    }).filter(x => x.n >= 4 && x.n > top).sort((a, b) => b.n - a.n);
    return pts.length ? { status: it.status, n: pts[0].n, spots: pts } : null;
  }
  // "CALL ACE at Motor ODE, Fan DE; FIX SOON at Pump DE"
  function overWords(ov) {
    if (!ov) return '';
    return [5, 4].map(n => { const at = ov.spots.filter(x => x.n === n).map(x => x.name).filter(Boolean); return ov.spots.some(x => x.n === n) ? WORD[n] + (at.length ? ' at ' + at.join(', ') : '') : ''; }).filter(Boolean).join('; ');
  }

  // ---------- the history line ----------
  function readingText(run, it) {
    const m = S().machine(it.machineId), pts = ptsOf(it, m), multi = pts.length > 1 || (pts.length === 1 && spotsFor(m, it).length > 1), r = it.readings || {};
    const out = (run.checks || []).filter(c => has(r[c.label]) && !(multi && c.label === 'Vibration')).map(c => {
      const v = r[c.label];
      const lv = c.label === 'Vibration' ? itemVibLevel(it) : 0;
      return c.label + ' ' + (c.type === 'pass' ? (v === 'pass' ? 'pass' : 'fail') : v + (c.unit ? ' ' + c.unit : '')) + (lv ? ' (' + WORD[lv] + ')' : '');
    });
    // One spot: as it always was. Several: each spot with its sensor reading and its meter reading.
    if (multi) pts.forEach(p => {
      const v = p.vib, mt = p.meter, bits = [];
      if (v && typeof v === 'object') bits.push(graded(v) ? 'vibration ' + Number(v.overall).toFixed(3) + ' in/s (' + WORD[vibLevel(v.overall, v.twoXoverOneX, m)] + (v.sample === true ? ', SAMPLE reading, made up' : '') + ')' : 'vibration not graded' + (v.notRunning ? ' (not running)' : ''));
      if (mt && has(mt.val)) bits.push('meter ' + mt.val + ' in/s' + (mt.tool ? ' (' + mt.tool + ')' : ''));
      if (bits.length) out.push(p.spot + ': ' + bits.join(', '));
    });
    else {
      if (it.vib && typeof it.vib === 'object' && !graded(it.vib) && !it.vib.notRunning) out.push('Vibration not graded');
      if (it.meter && has(it.meter.val)) out.push('Meter ' + it.meter.val + ' in/s' + (it.meter.tool ? ' (' + it.meter.tool + (it.meter.point ? ', ' + it.meter.point : '') + ')' : ''));
    }
    if (!multi && it.vib && it.vib.sample === true) out.push('SAMPLE reading, made up');
    return out.join(', ');
  }
  const itemSample = it => (Array.isArray(it.points) && it.points.some(p => p && p.vib && p.vib.sample === true)) || !!(it.vib && it.vib.sample === true);
  function logText(run, it) {
    if (it.status === 'NC') {
      // Readings taken while it ran stay in the line (they are graded and may be flagged); a stopped machine's are not graded.
      const m = S().machine(it.machineId), rd = ptsOf(it, m).some(p => graded(p.vib)) ? readingText(run, it) : '';
      return 'Not checked on PM route' + (it.ncReason ? ': ' + it.ncReason : '') + '.' + (rd ? ' ' + rd + '.' : '');
    }
    const parts = [LABEL[it.status] + ' on PM route.'], rd = readingText(run, it);
    if (rd) parts.push(rd + '.');
    if (it.notes) parts.push(it.notes.length > 140 ? it.notes.slice(0, 137) + '...' : it.notes);
    return parts.join(' ');
  }
  // One log entry per machine per run; kept current while the run is open (status, text, level and the sensor data in it).
  // o.keepT (a regrade): the entry keeps its own time; a missing one is dated when its status was set, never now.
  function writeLog(run, m, it, o) {
    m.log = Array.isArray(m.log) ? m.log : [];
    const keep = o && o.keepT, i = m.log.findIndex(e => e.tool === 'route' && e.data && e.data.runId === run.id);
    if (!it || !it.status) { if (i >= 0) m.log.splice(i, 1); return; }
    const data = Object.assign({ runId: run.id }, routeSensorData(it), itemSample(it) ? { sample: true } : {}), lv = entryLevel(it);
    if (i >= 0) {
      const e = m.log[i];
      e.status = it.status; e.text = logText(run, it); if (!keep || !e.t) e.t = it.t || Date.now(); e.data = data;
      if (lv) e.level = lv; else delete e.level;
    } else {
      const e = { t: it.t || (keep ? run.finished || run.started : 0) || Date.now(), tool: 'route', status: it.status, text: logText(run, it), data };
      if (lv) e.level = lv;
      S().log(m.id, e, { save: false });
    }
  }

  // ---------- regrade ----------
  // Grade the machine's readings again on the limits it has now, in every run of the site, then bring each run's status (unless the
  // tech tapped one) and its history line up to date. onlyStale: only items with a reading graded on other limits than the machine's
  // now (HP changed somewhere that didn't regrade). Returns how many items changed; the caller saves.
  function regrade(s, m, onlyStale) {
    if (!s || !m || !V()) return 0;
    const key = V().limitsFor(m).key; let n = 0;
    (Array.isArray(s.routes) ? s.routes : []).forEach(run => (run && Array.isArray(run.items) ? run.items : []).forEach(it => {
      if (!it || typeof it !== 'object' || it.machineId !== m.id) return;
      it.readings = it.readings || {};
      const vs = (Array.isArray(it.points) ? it.points.map(p => p && p.vib) : []).concat([it.vib]).filter(graded);
      if (onlyStale ? !vs.some(v => v.limits && v.limits !== key) : !vs.length && !has(it.readings.Vibration)) return;
      if (Array.isArray(it.points)) mirror(it, m); else if (graded(it.vib)) gradeVib(it.vib, m);
      applyAuto(run, it, { keepT: true });
      if (it.status && !it.auto) writeLog(run, m, it, { keepT: true });
      n++;
    }));
    return n;
  }
  // Every machine of a site (onlyStale as above).
  function regradeSite(s, onlyStale) { let n = 0; ((s && Array.isArray(s.machines)) ? s.machines : []).forEach(m => { n += regrade(s, m, onlyStale); }); return n; }
  // Readings on a Not checked machine are graded unless it was not running. An older version marked every reading on a Not checked
  // machine as taken while stopped, whatever the reason (No access, Locked out...). Those marks (vib.nrByStatus) that the tech never
  // confirmed (vib.nrOk) are taken off again when the reason isn't "Not running", so the readings count. Returns how many items changed.
  function fixStopped(s) {
    let n = 0;
    (s && Array.isArray(s.routes) ? s.routes : []).forEach(run => (run && Array.isArray(run.items) ? run.items : []).forEach(it => {
      if (!it || typeof it !== 'object' || it.status !== 'NC' || /not running/i.test(String(it.ncReason || ''))) return;
      const m = S().machine(it.machineId) || { id: it.machineId };
      let hit = false;
      ptsOf(it, m).concat([{ vib: it.vib }]).forEach(p => { const v = p && p.vib; if (v && typeof v === 'object' && v.nrByStatus && !v.nrOk) {
        delete v.notRunning; delete v.nrByStatus; if (v.ungraded === 'notRunning') delete v.ungraded; hit = true; } });
      if (!hit) return;
      if (Array.isArray(it.points)) mirror(it, m); else gradeVib(it.vib, m);
      if (m.log) writeLog(run, m, it, { keepT: true });
      n++;
    }));
    return n;
  }
  // Every site on this phone, readings graded on old limits only; saves when anything changed. Call before a report or a ZIP is built,
  // and when a page that shows a machine's condition opens.
  function freshen() {
    let n = 0;
    try { if (!S() || !V()) return 0; S().sites().forEach(s => { n += fixStopped(s) + regradeSite(s, true); }); if (n) S().save(); } catch (e) { /* never stops a page */ }
    return n;
  }
  // HP or type of machine m was just changed (it is the stored record): grade its route readings again. The caller saves.
  function machineChanged(m) {
    try { const s = m && S().find(m.id).site; return s ? regrade(s, m) : 0; } catch (e) { return 0; }
  }
  // HP and type as one string, to tell whether a save changed them.
  const sizeKey = m => String(m && m.hp != null ? m.hp : '') + '|' + String((m && m.type) || '');

  root.AceRouteGrade = { STATUSES, LABEL, WORD, RANK, BAND_TOP, OLD_PT, graded, vibLevel, routeSensorData, itemVibLevel, isDefaultVib, checkLimits, entryLevel,
    spotsOf, ptsOf, spotsFor, hasVib, ensurePoints, pointFor, gradeVib, mirror, autoStatus, applyAuto, overOf, overWords,
    readingText, logText, writeLog, regrade, regradeSite, fixStopped, freshen, machineChanged, sizeKey };
})(typeof self !== 'undefined' ? self : this);
