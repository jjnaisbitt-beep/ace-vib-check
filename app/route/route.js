/* Ace Reliability: PM route walk-around.
 * Walk the machines of the current site one by one, mark each GOOD / WATCH IT / CALL ACE / Not checked (stored as OK / WATCH /
 * ALERT / NC), add readings, notes, photos and a vibration reading (10 seconds live from the USB sensor, or a WAV file),
 * analysed on the phone by vib.js and graded with the vibration check's own cut points.
 * Data lives in the shared AceStore:
 *   site.routeSetup = { checks:[{id,label,unit,type,warn,alert,dir}], vibFsG, everyDays }  (this page's setup per site;
 *                       everyDays = how often the route runs, in days, e.g. 7, 30, 90; the hub reads it too)
 *   site.routes = [ { id, name, started, finished, by, summary, at, atSpot, checks:[...snapshot], items:[
 *       (at: the machine the walk is on; atSpot: the spot it waits on for a meter value right after a reading there)
 *       { machineId, status:'OK'|'WATCH'|'ALERT'|'NC'|'', ncReason, notes, action, readings:{ [check label]: value },
 *         picked: true once the tech tapped a status in this run (then the readings never change it; they only show a hint, and a
 *           new reading that points worse asks once: "Readings point to CALL ACE. Change status to CALL ACE?"),
 *         kept: the status the readings pointed to when the tech said Keep, or when the tech tapped a status after seeing them
 *           (not asked again unless they point worse still),
 *         ncAsked: true once "Machine running now? Change status." was asked for a reading taken while marked Not checked,
 *         saidStopped: true once the tech said this machine is stopped on this run ("It's stopped", or yes to "Taken while
 *           stopped?"); with it, or the reason "Not running", a GOOD or OKAY reading asks "It's stopped / It's running" first,
 *         autoSet: true while the status came from the readings (it follows them up and down until the tech taps one),
 *         vib:{ file, overall, peakHz, oneXHz, twoXoverOneX, level, rpm, fsG, seconds, sr, t, wav, prevWav,
 *               input:{ label, channels, used:'A'|'B'|'mono', ec, ns, agc, sr, clip }, dir:'H'|'V'|'A', mount:'magnet'|'stud'|'hand-held',
 *               notRunning: true for a reading kept from a stopped machine (not graded, readings.Vibration left empty);
 *               nrByStatus / nrOk: marked as taken while stopped after the machine was marked Not checked, reason Not running, on the
 *               tech's yes. Any other Not checked reason keeps readings graded, flagged like a tapped GOOD with worse readings;
 *               nrAsked: a GOOD or OKAY reading the tech said was taken while stopped (not graded again by a status change) },
 *         meter:{ val, unit:'in/s', tool, point }   the handheld meter's overall (e.g. Betavib LT), typed by the tech; the sensor never writes it,
 *         points:[{ spotId, spot, vib, meter }]   one per spot recorded (spots from machine.spots, else one 'main' / 'Machine').
 *               Each point's vib has the fields above plus level5 (1-5 vibration grade, 0 when not graded), limits and hp (the
 *               AceVib.limitsFor key and the machine's HP it was graded on; graded again when the HP changes), ungraded
 *               ('mic' | 'mismatch' | 'notRunning') when it isn't graded, and t. dir / mount come from the spot (m.spots[i].dir,
 *               .mount, as the vibration check sets them). it.vib and it.meter are kept as a copy of the worst graded point (and
 *               that point's own meter), so older readers keep working. Routes saved before points have it.vib only: on a machine
 *               with one spot (or none) that is the spot's reading; with several spots it is its own point { spotId:'route',
 *               spot:'Machine (older reading)' }. They are turned into points the first time a reading on them changes.
 *         photos:[blobKey], captions:{ [blobKey]: text }, t, auto } ] } ]
 *   machine.route = { crit:'A'|'B'|'C', spare:'yes'|'no'|'unknown', order, skip, mfr, model, serial, info, vibDir, vibMount, meterPoint }
 *   site.routeSetup.meterTool = the meter named last (default "Betavib LT")
 *   machine.log gets one entry per machine per run (tool 'route', data.runId), kept up to date while the run is open.
 * Photos: AceStore.blobs under 'photo:<runId>:<machineId>:<n>' (JPEG, about 1600 px).
 * Recordings: 'vib:<runId>:<machineId>:<spotId>:<t>' (older routes: 'vib:<runId>:<machineId>'). A replacement is written under its
 * own new key first, and the old one is removed only once the new one is saved. A removed recording's key also leaves the list of
 * exported recordings ('ace-vib-exported-v1'), and new keys carry the time, so a new recording never counts as exported.
 */
(function () {
  'use strict';
  const S = window.AceStore, U = window.AceUI, esc = S.esc;
  window.__aceHandlesSite = true;
  const main = document.getElementById('routeMain');
  const photoIn = document.getElementById('rtPhoto'), wavIn = document.getElementById('rtWav'), importIn = document.getElementById('rtImport');

  // ---------- constants ----------
  const TYPES = [['motor', 'Motor'], ['cc_pump', 'Close-coupled pump'], ['frame_pump', 'Frame-mounted pump'], ['vert_pump', 'Vertical pump motor'],
    ['dd_fan', 'Direct-drive fan'], ['belt_fan', 'Belt-driven fan or blower'], ['gear', 'Gearbox drive'], ['comp', 'Air compressor']];
  const typeName = window.AceTypes ? window.AceTypes.label : k => (TYPES.find(t => t[0] === k) || [0, k || 'Machine'])[1];
  // Grades, spots and the history line are shared with the other pages (app/shared/route-grade.js), so an HP change anywhere
  // grades the route's readings again the same way.
  const RG = window.AceRouteGrade;
  const { STATUSES, LABEL, WORD, RANK, OLD_PT, graded, vibLevel, routeSensorData, itemVibLevel, isDefaultVib, checkLimits, entryLevel,
    spotsOf, ptsOf, spotsFor, hasVib, ensurePoints, pointFor, gradeVib, mirror, autoStatus, applyAuto, readingText, logText, writeLog } = RG;
  // A spot counts as recorded once it has a sensor reading (graded, or of a stopped machine). A phone-mic reading, or one whose two
  // channels didn't match, is kept but the spot still needs a real one: no check mark, and the walk stays on that spot.
  const NOT_SENSOR = { mic: 1, mismatch: 1 };
  const recorded = v => !!v && typeof v === 'object' && !NOT_SENSOR[v.ungraded];
  const SCHEDULE = [[7, 'Every week'], [14, 'Every 2 weeks'], [30, 'Every month'], [60, 'Every 2 months'], [90, 'Every 3 months'], [182, 'Every 6 months'], [365, 'Once a year']];
  const DAY = 864e5;
  const ACE_TEL = 'tel:+12094646428', ACE_PHONE = '(209) 464-6428';
  const NC_REASONS = ['Not running', 'No access', 'Out of service', 'Locked out', 'Other'];
  const VIB = { label: 'Vibration', unit: 'in/s', type: 'number', warn: String(AceVib.LIMITS.warn), alert: String(AceVib.LIMITS.alert), dir: 'high' };
  const PRESETS = [VIB, { label: 'Temperature', unit: '°F', type: 'number' }, { label: 'Ultrasonic', unit: 'dB', type: 'number' },
    { label: 'Amps', unit: 'A', type: 'number' }, { label: 'Grease added', unit: 'g', type: 'number' }, { label: 'Visual check', type: 'pass' }];
  const DEFAULT_CHECKS = ['Vibration', 'Temperature', 'Visual check'];
  const VIB_SCALES = [[115.6, 'Channel A', '±100 g'], [58.1, 'Channel B', '±50 g']];
  const METER_DEF = 'Betavib LT';
  const DIRS = [['H', 'H'], ['V', 'V'], ['A', 'A']], MOUNTS = [['magnet', 'Magnet'], ['stud', 'Stud'], ['hand-held', 'Hand-held']];
  const NO_SIGNAL = 'No signal: plug the sensor back in and record again.';
  const SCREEN_OFF = 'The screen went off, so the recording stopped. Nothing was saved. Record again.';
  const FULL = "This phone's storage for this app is over 80% full. Download the data in Settings, then clear the exported recordings.";
  // Why a reading isn't graded, in plain words, from what came in (AceVib.pickChannel's why, or the input's name).
  const UNGRADED = {
    mic: "This sounds like the phone's own microphone, not the sensor. Saved, not graded. Check the sensor plug and record again.",
    copies: "Both channels came in the same, so this may be the phone's own microphone, not the sensor. Saved, not graded. Check the sensor plug and record again.",
    mismatch: "The two sensor channels don't match as they should, so the number can't be trusted. Saved, not graded. Check the sensor plug and record again."
  };
  const EXPORTED = 'ace-vib-exported-v1';   // keys that went out in a saved data file (app/shared/vib-data.js keep rule)
  const hhmm = t => t ? new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
  // When this phone passes only one sensor channel, the page can't tell A from B. Ace sets that phone's scale from a side-by-side
  // check with a calibrated meter; until then it stays on channel A and the reading says the scale isn't confirmed.
  const MONO_KEY = 'ace-vib-one-channel-fs';
  const monoFs = () => { try { const v = Number(localStorage.getItem(MONO_KEY)); return v > 0 ? v : 115.6; } catch (e) { return 115.6; } };
  const scaleText = v => v.scale === 'A' || v.scale === 'B' ? 'channel ' + v.scale + ', found automatically' : v.scale === 'set' ? 'one channel, scale set for this phone' : v.scale === 'none' ? 'scale not confirmed (one channel)' : v.fsG === 58.1 ? 'channel B' : 'channel A';
  const PHOTO_MAX = 1600;
  const has = v => v !== '' && v != null;
  const clone = o => JSON.parse(JSON.stringify(o));
  const fmtDate = t => t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';

  // ---------- page state (ids only; records are always looked up fresh from the store) ----------
  // spot: the spot picked on the walk card. after: { mId, spotId } right after a reading on that spot, while the walk waits on that
  // spot for its meter value (it moves on once the meter is typed, Record 10 s is tapped again or another spot is tapped).
  // stale: the walk card needs a redraw that waits until the tech leaves the box being typed in.
  const st = { view: 'home', runId: null, mId: null, filter: 'all', spot: null, after: null, stale: false };

  // ---------- data helpers ----------
  const site = () => S.currentSite();
  const runs = s => (s || site()).routes || [];
  const ensureRuns = s => (s.routes = Array.isArray(s.routes) ? s.routes : []);
  const getRun = (id, s) => runs(s).find(r => r.id === id) || null;
  const activeRun = s => runs(s).find(r => !r.finished) || null;
  function mkCheck(p) { return Object.assign({ id: S.uid(), label: '', unit: '', type: 'number', warn: '', alert: '', dir: 'high' }, clone(p)); }
  function setup(s) {
    s = s || site();
    if (!s.routeSetup) s.routeSetup = { checks: DEFAULT_CHECKS.map(l => mkCheck(PRESETS.find(p => p.label === l))), vibFsG: (S.get().vib && S.get().vib.fsG) || 115.6 };
    if (!Array.isArray(s.routeSetup.checks)) s.routeSetup.checks = [];
    return s.routeSetup;
  }
  const rinfo = m => m.route || {};
  function ordered(s) {
    const ms = s.machines.slice();
    return ms.map((m, i) => ({ m, i })).sort((a, b) => {
      const oa = rinfo(a.m).order, ob = rinfo(b.m).order;
      return (oa == null ? 1e9 + a.i : oa) - (ob == null ? 1e9 + b.i : ob);
    }).map(x => x.m);
  }
  // Machines on this walk: the site's machines in walk order, minus ones left off, plus any that already have an entry in the run.
  function walkList(s, run) {
    return ordered(s).filter(m => !rinfo(m).skip || (run && run.items.some(i => i.machineId === m.id)));
  }
  function item(run, mId, create) {
    let it = run.items.find(i => i.machineId === mId);
    if (!it && create) { it = { machineId: mId, status: '', ncReason: '', notes: '', action: '', readings: {}, photos: [], t: null }; run.items.push(it); }
    if (it) { it.readings = it.readings || {}; it.photos = it.photos || []; if (it.status == null) it.status = ''; }
    return it || null;
  }
  // ---------- spots: one sensor reading and one meter reading per spot ----------
  const safeId = x => String(x == null ? '' : x).replace(/[^\w.-]/g, '_').slice(0, 60) || 'main';
  // Sensor direction and mounting. A machine's own spot keeps its own (set here or on the vibration check, which calls hand-held
  // 'hand'); a machine with no spots keeps one pair for the machine (m.route.vibDir / vibMount), as before.
  const realSpot = (m, id) => (Array.isArray(m && m.spots) ? m.spots : []).find(x => x && typeof x === 'object' && x.id != null && String(x.id) === String(id)) || null;
  const MOUNT_IN = { magnet: 'magnet', stud: 'stud', hand: 'hand-held', 'hand-held': 'hand-held' }, MOUNT_OUT = { magnet: 'magnet', stud: 'stud', 'hand-held': 'hand' };
  function wayOf(m, spotId) {
    const sp = realSpot(m, spotId), r = rinfo(m), dir = sp ? sp.dir : r.vibDir, mount = sp ? sp.mount : r.vibMount;
    return { dir: ['H', 'V', 'A'].includes(dir) ? dir : '', mount: MOUNT_IN[mount] || '' };
  }
  function setWay(m, spotId, k, v) {
    const sp = realSpot(m, spotId);
    if (sp) { const val = k === 'mount' ? MOUNT_OUT[v] : v; if (val) sp[k] = val; else delete sp[k]; }
    else m.route = Object.assign(m.route || {}, { [k === 'dir' ? 'vibDir' : 'vibMount']: v || '' });
  }
  // The spot that Record 10 s and the meter box apply to: the one picked, else the first with no sensor reading yet.
  function selSpot(it, m) {
    const sp = spotsFor(m, it), pick = st.mId === m.id && st.spot ? sp.find(x => x.id === st.spot) : null;
    return pick || sp.find(x => { const p = pointFor(it, m, x.id, false); return !(p && recorded(p.vib)); }) || sp[0];
  }
  // Moving on from a spot: the next spot along with no reading yet (none left: stay).
  function nextSpot(it, m, fromId) {
    const sp = spotsFor(m, it), i = sp.findIndex(x => x.id === fromId);
    for (let k = 1; k < sp.length; k++) { const x = sp[(i + k) % sp.length], p = pointFor(it, m, x.id, false); if (!(p && recorded(p.vib))) return x.id; }
    return fromId;
  }
  // The machine's own spots that still need a sensor reading, when it has several and the run records vibration (null when none
  // is missing, the machine is Not checked, or nothing was done on it yet).
  function spotsLeft(run, m) {
    const it = item(run, m.id), own = spotsOf(m);
    if (!it || own.length < 2 || it.status === 'NC' || !hasVibCheck(run) || (!it.status && !ptsOf(it, m).length)) return null;
    const missing = own.filter(x => { const p = pointFor(it, m, x.id, false); return !(p && recorded(p.vib)); });
    return missing.length ? { done: own.length - missing.length, total: own.length, missing } : null;
  }
  // A machine marked Not checked after it was recorded keeps its readings graded: they were taken while it ran, and a bad one is
  // flagged like a GOOD tapped over a CALL ACE reading. Only when the reason is "Not running" and the tech says yes to one question
  // are they marked as taken while stopped (kept, not graded; vib.nrByStatus, vib.nrOk). Another reason, or marking it checked
  // again, grades them again (only the ones this marked, never one the tech said was stopped when it was recorded).
  const gradedCount = (it, m) => ptsOf(it, m).filter(p => graded(p.vib)).length;
  const isStoppedWhy = why => /^not running$/i.test(String(why || '').trim());
  function markStopped(it, m, on) {
    if (!hasVib(it, m)) return false;
    let changed = false;
    ensurePoints(it, m).forEach(p => {
      const v = p.vib; if (!v || typeof v !== 'object') return;
      if (on && graded(v)) { v.notRunning = true; v.nrByStatus = true; v.nrOk = true; v.ungraded = 'notRunning'; changed = true; }
      if (!on && v.nrByStatus) { delete v.notRunning; delete v.nrByStatus; delete v.nrOk; if (v.ungraded === 'notRunning') delete v.ungraded; changed = true; }
    });
    if (changed) mirror(it, m);
    return changed;
  }
  // "Mark the 2 readings on this machine as taken while stopped? They won't be graded." Asked once when the machine is marked Not
  // checked with the reason "Not running" and has graded readings. When they all grade GOOD or OKAY (what a stopped machine picks
  // up from its neighbours), "taken while stopped" is the big button; at WATCH IT or worse keeping them graded is, so a bad reading
  // is never hidden by one tap. Closing keeps them graded.
  let stopAsk = null;
  const worstGraded = (it, m) => Math.max(0, ...ptsOf(it, m).filter(p => graded(p.vib)).map(p => Number(p.vib.level5) || 0));
  function askStopped(runId, mId) {
    const run0 = getRun(runId, site()), m0 = S.machine(mId), it0 = run0 && m0 && item(run0, m0.id), n = it0 ? gradedCount(it0, m0) : 0; if (!n) return;
    const calm = worstGraded(it0, m0) <= 2;
    const keep = `<button class="btn${calm ? '' : ' btn-primary btn-lg'} btn-block"${calm ? ' style="margin-top:10px"' : ''} type="button" data-no>Keep ${n > 1 ? 'them' : 'it'} graded</button>`;
    const stop = `<button class="btn${calm ? ' btn-primary btn-lg' : ''} btn-block"${calm ? '' : ' style="margin-top:10px"'} type="button" data-yes>${calm ? 'Taken while stopped' : 'Yes, taken while stopped'}</button>`;
    const sh = U.sheet('Taken while stopped?', `<p>${n > 1 ? 'Mark the ' + n + ' readings on this machine as taken while stopped? They won\'t be graded.' : 'Mark the reading on this machine as taken while stopped? It won\'t be graded.'}</p>
      <p class="hint">Keep ${n > 1 ? 'them' : 'it'} graded if the machine was running when you recorded.</p>
      ${calm ? stop + keep : keep + stop}`);
    stopAsk = sh;
    sh.querySelector('[data-yes]').onclick = () => {
      stopAsk = null; U.close();
      const run = getRun(runId, site()), m = S.machine(mId), it = run && m && item(run, m.id);
      if (!it || it.status !== 'NC' || !isStoppedWhy(it.ncReason)) return;   // changed meanwhile: leave it
      it.saidStopped = true;
      if (markStopped(it, m, true)) { syncLog(run, m, it); if (st.view === 'walk' && st.mId === m.id && st.runId === run.id) refresh(); U.toast('Marked as taken while stopped. Kept, not graded.'); }
      else save();
    };
    sh.querySelector('[data-no]').onclick = () => { stopAsk = null; U.close(); };
  }
  const dropStopAsk = () => { if (stopAsk && document.body.contains(stopAsk)) U.close(); stopAsk = null; };
  // The machine marked Not checked runs after all: the readings set its status again.
  function setRunning(runId, mId) {
    const run = getRun(runId, site()), m = S.machine(mId), it = run && m && item(run, m.id);
    if (!it || it.status !== 'NC') return;
    markStopped(it, m, false);
    it.status = ''; it.ncReason = ''; delete it.picked; delete it.kept; delete it.ncAsked; delete it.saidStopped; it.autoSet = true; it.auto = false; it.t = Date.now();
    applyAuto(run, it);
    if (!it.status) { it.status = 'OK'; it.autoSet = true; }
    syncLog(run, m, it);
    if (st.view === 'walk' && st.mId === m.id && st.runId === run.id) { if (typingIn()) paintStatus(run, m); else render(); }
    U.toast(LABEL[it.status] + ' set from the readings.');
  }
  // "Machine running now? Change status." Asked once when a reading taken on a machine marked Not checked grades as running: at
  // WATCH IT or worse, or at GOOD or OKAY when the reason is not "Not running" and the tech never said it was stopped.
  function askRunNow(runId, mId, lv) {
    const run0 = getRun(runId, site()), m0 = S.machine(mId), it0 = run0 && m0 && item(run0, m0.id); if (!it0 || it0.status !== 'NC') return;
    it0.ncAsked = true; save();
    const sh = U.sheet('Machine running now?', `<p>${esc(m0.name || m0.tag || 'This machine')} is marked <b>Not checked</b>, but this reading shows it running${lv ? ' (vibration grade ' + esc(WORD[lv]) + ')' : ''}. Change status?</p>
      <button class="btn btn-primary btn-lg btn-block" type="button" data-yes>Change status</button>
      <button class="btn btn-block" style="margin-top:10px" type="button" data-no>Keep Not checked</button>`);
    sh.querySelector('[data-yes]').onclick = () => { U.close(); setRunning(runId, mId); };
    sh.querySelector('[data-no]').onclick = () => U.close();
  }
  // The tech said this machine is stopped (the reason is "Not running", or "It's stopped" earlier in this run) and a new reading
  // grades GOOD or OKAY: a stopped machine picks up its neighbours through the floor. "It's stopped" is the big button; it, or
  // closing the question, marks that reading as taken while stopped (kept, not graded). "It's running" lets the readings set the status.
  const saidStopped = it => !!it && it.status === 'NC' && (isStoppedWhy(it.ncReason) || !!it.saidStopped);
  function askStopNow(runId, mId, spotId, t) {
    const look = () => { const run = getRun(runId, site()), m = S.machine(mId), it = run && m && item(run, m.id), p = it && pointFor(it, m, spotId, false);
      return p && p.vib && typeof p.vib === 'object' && p.vib.t === t && it.status === 'NC' ? { run, m, it, p } : null; };
    const x0 = look(); if (!x0 || !graded(x0.p.vib)) return;
    const v0 = x0.p.vib, lv = Number(v0.level5) || 0, multi = spotsFor(x0.m, x0.it).length > 1, ov = Number(v0.overall);
    let done = false;
    const stopped = () => {
      const x = look(); if (!x || !graded(x.p.vib)) return;
      const v = x.p.vib; v.notRunning = true; v.ungraded = 'notRunning'; v.nrAsked = true; x.it.saidStopped = true;
      mirror(x.it, x.m); syncLog(x.run, x.m, x.it);
      if (st.view === 'walk' && st.mId === x.m.id && st.runId === x.run.id) refresh();
      U.toast((multi ? x.p.spot + ': ' : '') + 'Marked as taken while stopped. Kept, not graded.');
    };
    const sh = U.sheet('Machine stopped?', `<p>${esc(x0.m.name || x0.m.tag || 'This machine')} is marked <b>Not checked</b>${isStoppedWhy(x0.it.ncReason) ? ' (not running)' : ''}${x0.it.saidStopped ? ' and you said it was stopped' : ''}. This reading${multi ? ' at ' + esc(x0.p.spot) : ''} picked up a little vibration${isFinite(ov) ? ' (' + esc(ov.toFixed(3)) + ' in/s' + (lv ? ', ' + esc(WORD[lv]) : '') + ')' : ''}, which can come from machines running nearby. Is it running?</p>
      <p class="hint">Either way the recording is kept.</p>
      <button class="btn btn-primary btn-lg btn-block" type="button" data-no>It's stopped</button>
      <button class="btn btn-block" style="margin-top:10px" type="button" data-yes>It's running</button>`, { onClose: () => { if (!done) { done = true; stopped(); } } });
    sh.querySelector('[data-no]').onclick = () => { if (done) return; done = true; U.close(); stopped(); };
    sh.querySelector('[data-yes]').onclick = () => { if (done) return; done = true; U.close(); setRunning(runId, mId); };
  }
  // A status question never opens while the tech is typing in a box on the walk card: the sheet would take the focus, and the rest
  // of a meter value would land in the next spot's box. It waits until the box is left (the meter value saved to its own spot
  // first) and until no other sheet is open. The newest question wins.
  let heldAsk = null;
  function askWhenFree(fn) { heldAsk = fn; runHeld(); }
  function runHeld() {
    setTimeout(() => {
      if (!heldAsk || typingIn()) return;   // asked again when the box is left
      if (U.isOpen && U.isOpen()) { setTimeout(runHeld, 200); return; }
      const f = heldAsk; heldAsk = null; f();
    }, 0);
  }
  // Keep rule: a recording that is gone is no longer "exported", so a later one can never be cleared on its say-so.
  function exportedMap() { try { const o = JSON.parse(localStorage.getItem(EXPORTED) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } }
  function forgetExported(keys) {
    try {
      const o = exportedMap(); let n = 0;
      (keys || []).forEach(k => { if (typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k)) { delete o[k]; n++; } });
      if (n) localStorage.setItem(EXPORTED, JSON.stringify(o));
    } catch (e) { /* no storage: nothing noted */ }
  }
  // Every recording a run refers to (points, the copy in it.vib, and an old one kept after a failed save).
  function runRecKeys(run) {
    const ks = new Set();
    (run.items || []).forEach(it => { if (!it) return; const vs = [it.vib].concat(Array.isArray(it.points) ? it.points.map(p => p && p.vib) : []);
      vs.forEach(v => { if (v && typeof v === 'object') [v.wav, v.prevWav].forEach(k => { if (typeof k === 'string' && k) ks.add(k); }); }); });
    return [...ks];
  }
  // Ask the phone once to keep this app's storage (the browser may not clear it when space runs low).
  let persistAsked = false;
  function askPersist() { if (persistAsked) return; persistAsked = true; try { if (navigator.storage && navigator.storage.persist) Promise.resolve(navigator.storage.persist()).catch(() => {}); } catch (e) { /* not offered */ } }
  // Over 80% of this app's storage used: say so once in a toast, and keep a banner on the walk card.
  let fullSaid = false;
  async function checkStorage() {
    let full = false;
    try { const ns = navigator.storage; if (ns && ns.estimate) { const e = await ns.estimate(); full = !!(e && e.quota > 0 && e.usage / e.quota > 0.8); } } catch (e) { full = false; }
    st.full = full;
    const el = main.querySelector('[data-full]'); if (el) el.hidden = !full;
    if (full && !fullSaid) { fullSaid = true; U.toast(FULL, 8000); }
    return full;
  }
  // The screen stays on while walking the route (where the phone allows it).
  let wake = null, wakeBusy = false, wakeWant = false;
  async function keepAwake(on) {
    wakeWant = on;
    if (wakeBusy) return; wakeBusy = true;
    try {
      if (on && !wake && navigator.wakeLock && navigator.wakeLock.request && !document.hidden) {
        const l = await navigator.wakeLock.request('screen'); wake = l;
        if (l && l.addEventListener) l.addEventListener('release', () => { if (wake === l) wake = null; });
      } else if (!on && wake) { const w0 = wake; wake = null; await w0.release(); }
    } catch (e) { wake = null; } finally { wakeBusy = false; }
    if (wakeWant !== on) keepAwake(wakeWant);   // asked the other way while busy
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st.view === 'walk') keepAwake(true); });
  // Bright screen for outdoors: light colours on this page whatever the phone's dark mode says.
  const BRIGHT = 'ace-route-bright';
  const bright = () => { try { return localStorage.getItem(BRIGHT) === '1'; } catch (e) { return false; } };
  const paintBright = () => document.documentElement.classList.toggle('rt-bright', bright());

  // Latest finished run (other than this one) that has an entry for the machine.
  function prevOf(s, run, mId) {
    const list = runs(s).filter(r => r.finished && r !== run).sort((a, b) => (b.finished || 0) - (a.finished || 0));
    for (const r of list) { const it = r.items.find(i => i.machineId === mId && i.status && !i.auto); if (it) return { run: r, it }; }
    return null;
  }
  function critReasons(m, it) {
    const r = rinfo(m), s = (it && it.status) || '', out = [];
    if (r.crit !== 'A') return out;
    if (s === 'WATCH' || s === 'ALERT') out.push('Critical machine on ' + LABEL[s]);
    if (s === 'NC') out.push('Critical machine not checked');
    if (r.spare === 'no') out.push('No spare on hand');
    return out;
  }
  function counts(run) {
    const n = { OK: 0, WATCH: 0, ALERT: 0, NC: 0 };
    run.items.forEach(i => { if (STATUSES.includes(i.status)) n[i.status]++; });
    return n;
  }
  // The same five words as the printed report (report/index.html renderRun): CALL ACE, FIX SOON, WATCH IT, OKAY, GOOD, and Not
  // checked. The status is the tech's call; a WATCH IT whose worst vibration grade is FIX SOON counts as FIX SOON, a GOOD graded
  // OKAY counts as OKAY. Machines with no status yet aren't counted.
  function itemGrade(it, m) {
    const vs = (Array.isArray(it.points) ? it.points.map(p => p && p.vib) : [it.vib]).filter(graded);
    return Math.max(0, ...vs.map(v => { const n = Number(v.level5); return n >= 1 && n <= 5 ? n : vibLevel(v.overall, v.twoXoverOneX, m || {}); }));
  }
  function counts5(run) {
    const n = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0, 0: 0 };
    run.items.forEach(i => {
      if (!i || !STATUSES.includes(i.status)) return;
      const g = i.status === 'NC' ? 0 : itemGrade(i, S.machine(i.machineId));
      n[i.status === 'NC' ? 0 : i.status === 'ALERT' ? 5 : i.status === 'WATCH' ? (g === 4 ? 4 : 3) : (g === 2 ? 2 : 1)]++;
    });
    return n;
  }
  function syncLog(run, m, it, defer) {
    writeLog(run, m, it);
    defer ? saveSoon() : save();
  }
  // The machine's HP (its size class) changed, or a route came in from another phone: grade its readings again on the limits it has
  // now, in every run, then bring each run's status (unless the tech tapped one) and its history line up to date.
  // onlyStale: only readings graded on other limits than the machine's now (HP changed on another page).
  // (app/shared/route-grade.js: grades, status unless tapped, history line; never the times.)
  const regrade = (s, m, onlyStale) => RG.regrade(s, m, onlyStale);
  function regradeStale(s) {
    let n = 0; ((s && s.machines) || []).forEach(m => { n += regrade(s, m, true); });
    if (n) save();
    return n;
  }
  let saveT = null;
  function save() { clearTimeout(saveT); saveT = null; S.save(); }
  function saveSoon() { clearTimeout(saveT); saveT = setTimeout(save, 400); }
  window.addEventListener('pagehide', () => { if (saveT) save(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveT) save(); });

  // ---------- runs ----------
  function startRun(opts) {
    const s = site(), cur = activeRun(s);
    if (cur) return cur;
    checkStorage();
    const set = setup(s);
    const run = { id: S.uid(), name: (opts && opts.name) || 'PM route ' + fmtDate(Date.now()), started: Date.now(), finished: null,
      by: (opts && opts.by != null) ? opts.by : (S.settings().who || ''), summary: '', checks: clone(set.checks), items: [], at: null };
    ensureRuns(s).push(run); save();
    return run;
  }
  function finishRun(run) {
    const s = site();
    walkList(s, run).forEach(m => { const it = item(run, m.id, true); if (!it.status) { it.status = 'NC'; it.ncReason = 'Not reached'; it.auto = true; it.t = Date.now(); } });
    run.finished = Date.now(); delete run.atSpot; save();
  }
  async function deleteRun(run) {
    const s = site();
    s.machines.forEach(m => { m.log = m.log.filter(e => !(e.tool === 'route' && e.data && e.data.runId === run.id)); });
    const recs = runRecKeys(run), keys = run.items.flatMap(i => i.photos || []).concat(recs);
    s.routes = runs(s).filter(r => r !== run); save();
    for (const k of keys) { try { await S.blobs.del(k); } catch (e) { /* no file store: nothing to remove */ } }
    forgetExported(recs);
  }
  // Delete a route: say how many of its recordings aren't in a data download yet, and offer the download first.
  function askDeleteRun(run) {
    const ex = exportedMap(), n = runRecKeys(run).filter(k => !ex[k]).length;
    return new Promise(res => {
      const sh = U.sheet('Delete this route?', `<p>Its statuses, readings and photos are removed from this phone. Machine records stay.</p>
        ${n ? `${warnBox(n + (n > 1 ? ' recordings on this route are' : ' recording on this route is') + ' not in a data download yet. Deleting removes ' + (n > 1 ? 'them' : 'it') + ' for good.')}
          <a class="btn btn-primary btn-block" style="margin-bottom:10px" href="../settings/#vdH" data-dl>Download the data first</a>` : ''}
        <div class="row"><button class="btn grow" type="button" data-no>Cancel</button><button class="btn grow${n ? '' : ' btn-primary'}" type="button" data-yes>Delete</button></div>`);
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      sh.querySelector('[data-yes]').onclick = () => { fin(true); U.close(); };
      sh.querySelector('[data-no]').onclick = () => { fin(false); U.close(); };
      const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); fin(false); } }); obs.observe(document.body, { childList: true });
    });
  }
  function setStatus(run, m, status) {
    const it = item(run, m.id, true);
    // A tap always sets the status, so a gloved double tap can't wipe the mark. Changing your mind is a tap on another button.
    const was = it.status;
    it.status = STATUSES.includes(status) ? status : it.status;
    if (it.status === 'NC' && !it.ncReason) it.ncReason = 'Not running';
    it.auto = false; it.picked = true; delete it.autoSet; it.t = Date.now();
    // A status tapped after seeing the readings is the tech's answer to them: not asked about again unless they point worse later.
    const auto = autoStatus(run, it); if (auto) it.kept = auto; else delete it.kept;
    // Readings stay graded; only a confirmed "Not running" marks them as taken while stopped (askStopped).
    if (it.status !== 'NC') { markStopped(it, m, false); delete it.ncAsked; }
    else if (!isStoppedWhy(it.ncReason)) markStopped(it, m, false);
    syncLog(run, m, it);
    if (it.status === 'NC' && was !== 'NC' && isStoppedWhy(it.ncReason) && gradedCount(it, m)) setTimeout(() => askStopped(run.id, m.id), 0);
    return it;
  }

  // ---------- rendering ----------
  function render() {
    st.stale = false;
    const s = site();
    if (st.view !== 'home' && !getRun(st.runId, s)) st.view = 'home';
    document.body.classList.toggle('rt-walking', st.view === 'walk');
    keepAwake(st.view === 'walk');
    document.querySelectorAll('.rt-bar').forEach(b => b.remove());
    if (st.view === 'walk') renderWalk(s, getRun(st.runId, s));
    else if (st.view === 'summary') renderSummary(s, getRun(st.runId, s));
    else renderHome(s);
  }
  // Only known values ever reach a class name, so a shared file can't add markup.
  const stOf = s => STATUSES.includes(s) ? s : '';
  const critOf = m => ['A', 'B', 'C'].includes(rinfo(m).crit) ? rinfo(m).crit : 'C';
  const stTag = s => { s = stOf(s); return `<span class="st s-${s || 'todo'}">${s ? esc(LABEL[s]) : 'to do'}</span>`; };
  const critTag = m => { const c = critOf(m); return `<span class="crit c-${c}" title="Criticality ${c}" role="img" aria-label="Criticality ${c}">${c}</span>`; };
  const metaLine = m => [m.tag, typeName(m.type), m.location].filter(Boolean).map(esc).join(' · ');
  // Next due date: last finished route plus the site's schedule (site.routeSetup.everyDays).
  function nextDue(s) {
    const every = Number(setup(s).everyDays);
    if (!(every > 0)) return null;
    const last = runs(s).filter(r => r.finished).sort((a, b) => b.finished - a.finished)[0];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const t = last ? last.finished + every * DAY : today.getTime();
    return { t, every, late: t < today.getTime(), first: !last };
  }
  function dueHtml(s) {
    const d = nextDue(s); if (!d) return '';
    if (d.first) return '<p class="rt-due">Next route due today</p>';
    return `<p class="rt-due${d.late ? ' late' : ''}">Next route due ${esc(fmtDate(d.t))}${d.late ? ' (overdue)' : ''}</p>`;
  }
  function scheduleOptions(cur) {
    const n = Number(cur), list = SCHEDULE.slice();
    if (n > 0 && !list.some(x => x[0] === n)) list.push([n, 'Every ' + n + ' days']);
    return `<option value="">No set schedule</option>` + list.map(([v, t]) => `<option value="${v}"${v === n ? ' selected' : ''}>${esc(t)}</option>`).join('');
  }
  // What the other Ace tools last said about this machine (vibration check, hub notes...), when it is WATCH IT or worse.
  function condHtml(m) {
    const c = S.condition({ log: (m.log || []).filter(e => e && e.tool !== 'route') });
    if (!(c.n >= 3)) return '';
    const said = String(c.text || '').replace(/\s+/g, ' ').trim();
    return `<div class="rt-cond"><div>${esc(S.TOOL_NAMES[c.tool] || 'Another Ace tool')}, ${esc(S.ago(c.t))}: ${U.level(c)}</div>${said ? `<div class="hint">${esc(said.length > 160 ? said.slice(0, 157) + '...' : said)}</div>` : ''}</div>`;
  }
  function miniCounts(run) {
    const n = counts(run);
    const words = STATUSES.filter(k => n[k]).map(k => n[k] + ' ' + LABEL[k]).join(', ');
    return `<span class="mini" role="img" aria-label="${esc(words)}">${STATUSES.filter(k => n[k]).map(k => `<span class="c-${k}" title="${LABEL[k]}">${n[k]}</span>`).join('')}</span>`;
  }

  function renderHome(s) {
    const run = activeRun(s), list = walkList(s, run), left = ordered(s).filter(m => rinfo(m).skip && !list.includes(m));
    const done = run ? list.filter(m => (item(run, m.id) || {}).status).length : 0;
    const past = runs(s).filter(r => r.finished).sort((a, b) => b.finished - a.finished);
    const checks = setup(s).checks;
    let hero;
    if (!s.machines.length) {
      hero = `<section class="card rt-hero"><h1>${esc(S.siteLabel(s))}</h1><p class="muted">No machines here yet. Add them in the order you walk them. They are shared with every Ace tool.</p>
        <button class="btn btn-primary btn-lg btn-block" data-act="add-machine">Add a machine</button>
        <button class="btn btn-block" style="margin-top:10px" data-act="import">Open a route file</button></section>`;
    } else if (run) {
      hero = `<section class="card rt-hero"><h1>${esc(run.name)}</h1>
        <div class="rt-meta">Started ${esc(S.ago(run.started))}${run.by ? ' by ' + esc(run.by) : ''}</div>
        <div class="rt-prog"><div style="width:${list.length ? Math.round(100 * done / list.length) : 0}%"></div></div>
        <p class="muted">${done} of ${list.length} machines done</p>${dueHtml(s)}
        <button class="btn btn-primary btn-lg btn-block" data-act="resume">Resume route</button>
        <div class="row" style="margin-top:10px"><button class="btn grow" data-act="review">Review and finish</button><button class="btn btn-ghost" data-act="delete-run">Delete</button></div></section>`;
    } else {
      hero = `<section class="card rt-hero"><h1>${esc(S.siteLabel(s))}</h1>
        <p class="muted">${list.length} machine${list.length === 1 ? '' : 's'} on this route${past[0] ? ' · last walked ' + esc(S.ago(past[0].finished)) : ''}</p>${dueHtml(s)}
        <button class="btn btn-primary btn-lg btn-block" data-act="start"${list.length ? '' : ' disabled'}>Start route</button></section>`;
    }
    const mRow = (m, i, arr) => {
      const p = prevOf(s, run, m.id);
      return `<li><div class="item"><span class="grow" data-act="edit-machine" data-id="${esc(m.id)}" role="button" tabindex="0"><b>${esc(m.name || m.tag || 'Machine')}</b><small>${metaLine(m)}</small></span>
        ${p ? stTag(p.it.status) : ''}${critTag(m)}
        ${i > 0 ? `<button class="btn btn-sm order-btn" data-act="up" data-id="${esc(m.id)}" aria-label="Move ${esc(m.name)} up">↑</button>` : ''}</div></li>`;
    };
    main.innerHTML = `${hero}
      ${s.machines.length ? `<div class="rt-section-head"><h2>Walk order</h2><button class="btn btn-sm" data-act="add-machine">Add a machine</button></div>
        <ul class="list">${list.map(mRow).join('') || '<li><p class="empty">Every machine is left off the route.</p></li>'}</ul>
        <p class="hint">Tap a machine to edit it or leave it off the route. Use ↑ to match the order you walk. A, B and C show how critical each machine is: A stops the line.</p>
        ${left.length ? `<details class="card" style="margin-top:12px"><summary>Left off the route (${left.length})</summary><ul class="list">${left.map(m => `<li><button class="item" data-act="edit-machine" data-id="${esc(m.id)}"><span class="grow"><b>${esc(m.name)}</b><small>${metaLine(m)}</small></span></button></li>`).join('')}</ul></details>` : ''}` : ''}
      <div class="rt-section-head"><h2>Schedule</h2></div>
      <div class="card"><div class="field" style="margin:0"><label for="rtEvery">How often you walk this route</label>
        <select id="rtEvery" data-setup="everyDays">${scheduleOptions(setup(s).everyDays)}</select></div>
        <p class="hint" style="margin-bottom:0">The next due date counts from the last finished route.</p>
        <label class="row" style="font-weight:700;margin-top:12px;min-height:48px"><input type="checkbox" id="rtBright" data-bright style="width:28px;min-height:28px"${bright() ? ' checked' : ''}> Bright screen for outdoors</label>
        <p class="hint" style="margin:0">Light colours on the route, easier to read in sun, even when the phone is in dark mode.</p></div>
      <div class="rt-section-head"><h2>Check points</h2></div>
      <div class="card">
        <p class="muted" style="margin-top:0">What you record at every machine. A reading past a WATCH IT or CALL ACE limit flags the machine for you.</p>
        <ul class="list">${checks.map(c => `<li><div class="item check-row"><span class="grow"><b>${esc(c.label)}${c.unit ? ' (' + esc(c.unit) + ')' : ''}</b>
          <small>${c.type === 'pass' ? 'Pass or fail. A fail flags WATCH IT.' : c.type === 'text' ? 'Free text' : (has(c.warn) || has(c.alert) ? `WATCH IT at ${esc(c.warn || 'none')}, CALL ACE at ${esc(c.alert || 'none')}${c.dir === 'low' ? ' (flags low)' : ''}` : 'No limits set')}${c.label === 'Vibration' ? '. Graded GOOD to CALL ACE the same way as the vibration check.' : ''}</small></span>
          ${c.type === 'number' ? `<button class="btn btn-sm" data-act="edit-check" data-id="${esc(c.id)}">Limits</button>` : ''}
          <button class="btn btn-sm btn-ghost" data-act="del-check" data-id="${esc(c.id)}" aria-label="Remove ${esc(c.label)}">Remove</button></div></li>`).join('') || '<li><p class="empty">No check points. Add one below.</p></li>'}</ul>
        <div class="label" style="margin-top:12px">Quick add</div>
        <div class="chips">${PRESETS.filter(p => !checks.some(c => c.label === p.label)).map(p => `<button class="chip" data-act="add-preset" data-label="${esc(p.label)}">${esc(p.label)}</button>`).join('')}
          <button class="chip" data-act="add-custom">Custom</button></div>
        ${run ? '<p class="hint">Changes apply to the next route. The open route keeps its check points.</p>' : ''}
      </div>
      <div class="rt-section-head"><h2>Past routes</h2></div>
      ${past.length ? `<ul class="list">${past.map(r => `<li><button class="item" data-act="open-run" data-id="${esc(r.id)}"><span class="grow"><b>${esc(r.name)}</b><small>${esc(fmtDate(r.finished))}${r.by ? ' · ' + esc(r.by) : ''}</small></span>${miniCounts(r)}<span class="chev">›</span></button></li>`).join('')}</ul>`
        : '<p class="muted">Finished routes show here, with their report.</p>'}
      <div class="row" style="margin-top:16px"><button class="btn grow" data-act="import">Open a route file</button><button class="btn btn-ghost" data-act="help">How it works</button></div>`;
  }

  function renderWalk(s, run) {
    const list = walkList(s, run);
    if (!list.length) { st.view = 'home'; return renderHome(s); }
    let idx = list.findIndex(m => m.id === st.mId);
    if (idx < 0) { idx = list.findIndex(m => !(item(run, m.id) || {}).status); if (idx < 0) idx = 0; }
    const m = list[idx]; st.mId = m.id;
    if (run.at !== m.id) { run.at = m.id; saveSoon(); }
    if (st.after && st.after.mId !== m.id) setAfter(run, null);
    const it = item(run, m.id) || { status: '', readings: {}, photos: [], notes: '', action: '', ncReason: '' };
    const spots = spotsFor(m, it), sp = selSpot(it, m), pt = pointFor(it, m, sp.id, false), multi = spots.length > 1;
    st.spot = sp.id;
    // The typed Vibration box is for a route walked without the sensor. When this phone records with the sensor (or this run
    // already has a sensor reading) a Betavib value goes in Meter reading instead, so a recording never takes its place.
    // A value already typed is always shown.
    const sensorRun = canListen() || run.items.some(i => hasVib(i, S.machine(i.machineId)));
    const showTyped = !hasVib(it, m) && (!sensorRun || has(it.readings.Vibration));
    const done = list.filter(x => (item(run, x.id) || {}).status).length;
    const p = prevOf(s, run, m.id), pv = p ? p.it.readings || {} : {};
    const spec = [m.hp && m.hp + ' HP', m.rpm && m.rpm + ' RPM', m.volts && m.volts + ' V', rinfo(m).mfr, rinfo(m).model].filter(Boolean).map(esc).join(' · ');
    const reading = (c0, n) => {
      const c = checkLimits(c0, m), v = it.readings[c.label], id = 'rd_' + n;
      const lim = c.type === 'number' && (has(c.warn) || has(c.alert)) ? ` <small>${[[c.warn, 'watch'], [c.alert, 'call']].filter(x => has(x[0])).map(x => `${x[1]} ${c.dir === 'low' ? 'under' : 'at'} ${esc(x[0])}`).join(', ')}</small>` : '';
      // Pass or fail: one tap on Pass or on Fail (a gloved double tap keeps it set; the other button changes it).
      if (c.type === 'pass') return `<div class="field"><span class="flabel" id="${id}">${esc(c.label)}</span><div class="rt-pf" role="group" aria-labelledby="${id}">${['pass', 'fail'].map(x =>
        `<button type="button" class="pf-${x}" data-act="pf" data-label="${esc(c.label)}" data-v="${x}" aria-pressed="${v === x}">${x === 'pass' ? 'Pass' : 'Fail'}</button>`).join('')}</div><div class="hint" data-last="${esc(c.label)}">${lastHtml(c, v, pv[c.label], m)}</div></div>`;
      const input = `<input id="${id}" data-rd="${esc(c.label)}" ${c.type === 'number' ? 'type="text" inputmode="decimal" autocomplete="off"' : 'type="text"'} value="${esc(v == null ? '' : v)}">`;
      return `<div class="field"><label for="${id}">${esc(c.label)}${c.unit ? ' (' + esc(c.unit) + ')' : ''}${lim}</label>${input}<div class="hint" data-last="${esc(c.label)}">${lastHtml(c, v, pv[c.label], m)}</div></div>`;
    };
    main.innerHTML = `<div class="rt-top"><div class="row"><span class="grow"><b>Machine ${idx + 1} of ${list.length}</b> <span class="muted">· <span data-done>${done}</span> done</span></span>
        <button class="btn" data-act="list">List</button><button class="btn" data-act="review">Review</button></div>
        <div class="rt-prog" style="margin:8px 0 0"><div data-bar style="width:${Math.round(100 * done / list.length)}%"></div></div></div>
      <div data-full${st.full ? '' : ' hidden'}>${warnBox(FULL)}</div>
      <article class="card rt-machine" data-mid="${esc(m.id)}">
        <div class="row" style="flex-wrap:nowrap"><h2 class="grow">${esc(m.name || m.tag || 'Machine')}</h2>${critTag(m)}<span data-tag>${stTag(it.status)}</span></div>
        <div class="row rt-mrow"><div class="grow"><div class="rt-meta">${metaLine(m)}</div>${spec ? `<div class="rt-meta">${spec}</div>` : ''}</div>
          <button class="btn btn-sm" type="button" data-act="edit-machine" data-id="${esc(m.id)}" data-walk="1" aria-label="${m.hp ? 'Edit machine' : 'Add HP (edit machine)'}">${m.hp ? 'Edit machine' : 'Add HP'}</button></div>
        ${p ? `<div class="rt-last">Last route (${esc(fmtDate(p.run.finished))}): ${stTag(p.it.status)}${p.it.action ? ' · ' + esc(p.it.action) : ''}</div>` : ''}
        ${condHtml(m)}
        <div class="label rt-sthead" id="rtStH">Machine status <small>your call; readings set it until you tap one</small></div>
        <div class="rt-status" role="group" aria-labelledby="rtStH">${STATUSES.map(k => `<button type="button" class="s-${k}" data-act="status" data-s="${k}" aria-pressed="${it.status === k}">${k === 'NC' ? 'Not<br>checked' : LABEL[k]}</button>`).join('')}</div>
        <div class="rt-hint" data-hint hidden></div>
        <div class="field" data-nc ${it.status === 'NC' ? '' : 'hidden'}><label for="rtNc">Why not checked</label><select id="rtNc" data-f="ncReason">${NC_REASONS.map(r => `<option${(it.ncReason || 'Not running') === r ? ' selected' : ''}>${r}</option>`).join('')}</select></div>
        <div class="rt-readings">${(run.checks || []).filter(c => !(c.label === 'Vibration' && !showTyped)).map(reading).join('')}</div>
        <div data-chips>${multi ? spotChips(m, it, spots, sp) : ''}</div>
        <div class="rt-vib">${vibHtml(m, it, pt, multi ? sp : null)}</div>
        ${hasVibCheck(run) || ptsOf(it, m).length ? meterHtml(s, m, it, pt, multi ? sp : null) : ''}
        <div class="field"><label for="rtNotes">What you saw, heard or smelled</label><textarea id="rtNotes" data-f="notes" placeholder="Notes">${esc(it.notes || '')}</textarea></div>
        <div class="field"><label for="rtAction">Recommended action</label><input id="rtAction" data-f="action" placeholder="One line, like: replace the coupling guard at the next outage" value="${esc(it.action || '')}"></div>
        <button class="btn btn-block" data-act="photo">Add a photo</button>
        <div class="hint">Keep passwords, network details and login screens out of photos.</div>
        <div class="thumbs" data-thumbs></div>
      </article>`;
    const bar = document.createElement('div'), recBtn = hasVibCheck(run);
    bar.className = 'rt-bar' + (recBtn ? ' has-rec' : '');
    bar.innerHTML = `<button class="btn" data-act="prev"${idx === 0 ? ' disabled' : ''}>Back</button>` +
      (recBtn ? `<button class="btn rt-rec" data-act="rec10" aria-label="${esc(recLabel(run, m, it))}">Record 10 s</button>` : '') +
      (idx < list.length - 1 ? `<button class="btn btn-primary" data-act="next">Next machine</button>` : `<button class="btn btn-primary" data-act="review">Review and finish</button>`);
    bar.addEventListener('click', onClick);
    main.after(bar);   // right after the machine card, so the focus order runs card, then Back / Next
    paintStatus(run, m);
    drawThumbs(run, m);
  }
  function lastHtml(c, cur, pv, m) {
    const lv = c.label === 'Vibration' && c.type === 'number' ? vibLevel(cur, null, m) : 0, grade = lv ? U.level(lv) + ' ' : '';
    if (!has(pv)) return grade;
    let arrow = '';
    if (c.type === 'number' && has(cur) && !isNaN(cur) && !isNaN(pv)) { const d = cur - pv; arrow = d > 0 ? ' <span class="up">▲</span>' : d < 0 ? ' <span class="down">▼</span>' : ' ='; }
    return grade + 'Last: ' + esc(c.type === 'pass' ? (pv === 'pass' ? 'Pass' : 'Fail') : pv + (c.unit ? ' ' + c.unit : '')) + arrow;
  }
  const hasVibCheck = run => (run.checks || []).some(c => c.label === 'Vibration');
  const warnBox = t => `<div class="notice warn rt-warn" role="note">${esc(t)}</div>`;
  const pointText = v => [v.dir ? { H: 'horizontal', V: 'vertical', A: 'axial' }[v.dir] : '', v.mount].filter(Boolean).join(', ');
  // The handheld meter's number beside the sensor's: what makes the side-by-side work.
  function sideHtml(pt) {
    const mt = pt && pt.meter;
    return mt && has(mt.val) ? `Meter${mt.tool ? ' (' + esc(mt.tool) + (mt.point ? ', ' + esc(mt.point) : '') + ')' : ''}: <b>${esc(Number(mt.val).toFixed(3))}</b> in/s` : '';
  }
  // The machine's spots as big chips: tap one, then Record 10 s and the meter box are for that spot. Each chip says what it has.
  // A phone-mic reading shows "not graded" with no check mark: that spot still needs a sensor reading.
  const chipLine = (m, p) => { const v = p && p.vib, mt = p && p.meter;
    return [v ? (graded(v) ? Number(v.overall).toFixed(3) + ' ' + WORD[vibLevel(v.overall, v.twoXoverOneX, m)] : NOT_SENSOR[v.ungraded] ? 'not graded, record again' : 'not graded') : 'to do', mt && has(mt.val) ? 'meter ' + esc(mt.val) : ''].filter(Boolean).join(' · '); };
  function spotChips(m, it, spots, sp) {
    const own = spotsOf(m), done = own.filter(x => { const p = pointFor(it, m, x.id, false); return p && recorded(p.vib); }).length;
    return `<div class="label rt-sthead" id="rtSpH">Spots <small>${done} of ${own.length} recorded</small></div>
      <div class="rt-spots" role="group" aria-labelledby="rtSpH">${spots.map(x => {
        const p = pointFor(it, m, x.id, false), ok = p && recorded(p.vib);
        return `<button type="button" class="rt-spot${ok ? ' done' : ''}" data-act="spot" data-spot="${esc(x.id)}" aria-pressed="${x.id === sp.id}"><b>${ok ? '✓ ' : ''}${esc(x.name)}</b><small>${chipLine(m, p)}</small></button>`;
      }).join('')}</div>`;
  }
  // What Record 10 s will do: record the picked spot, or, right after a reading there, move on and record the next one.
  function recSpot(run, m, it) {
    const sp = selSpot(it, m);
    const p = pointFor(it, m, sp.id, false);
    if (st.after && st.after.mId === m.id && st.after.spotId === sp.id && p && recorded(p.vib)) { const nx = nextSpot(it, m, sp.id); return spotsFor(m, it).find(x => x.id === nx) || sp; }
    return sp;
  }
  const recLabel = (run, m, it) => 'Record 10 seconds of vibration on ' + (m.name || m.tag || 'this machine') + (spotsFor(m, it).length > 1 ? ', ' + recSpot(run, m, it).name : '');
  // One spot's sensor reading (sp is null on a one-spot machine, which reads as it always has).
  function vibHtml(m, it, pt, sp) {
    const v = pt && pt.vib && typeof pt.vib === 'object' ? pt.vib : null, at = sp ? ' at ' + esc(sp.name) : '';
    if (!v) return `${sp ? `<div class="label">${esc(sp.name)}</div>` : ''}<button class="btn btn-block" data-act="vib">Add vibration${at}</button>
      <div class="hint">Plug in the USB vibration sensor, put it on the bearing housing and tap <b>Record 10 s</b>. A WAV file from another app works too. A phone microphone hears sound, not vibration.</div>
      <div class="rt-side" data-side>${sideHtml(pt)}</div>`;
    const where = pointText(v), taken = hhmm(v.t || it.t);
    const head = `<div class="label">${sp ? esc(sp.name) + ': sensor' : 'Sensor reading'}${taken ? ' <small>taken ' + esc(taken) + (where ? ', ' + esc(where) : '') + '</small>' : ''}</div>`;
    const warns = (v.micWarn ? warnBox(v.micWarn) : '') + (v.scaleWarn ? warnBox(v.scaleWarn) : '') + (v.steadyWarn ? warnBox(v.steadyWarn) : '') + (v.recWarn && !v.wav ? warnBox(v.recWarn) : '');
    const again = `<div class="row" style="margin-top:8px"><button class="btn btn-sm grow" data-act="vib">Record again</button><button class="btn btn-sm btn-ghost" data-act="vib-del">Remove</button></div>`;
    const num = isFinite(Number(v.overall)) ? Number(v.overall).toFixed(3) : '0.000';
    if (v.notRunning) return `${head}<div><span class="big">${num}</span> in/s rms · not graded</div>
      ${warnBox(v.nrByStatus ? 'Marked as taken while stopped: this reading is kept, not graded.' : 'Machine not running: the recording and its numbers are kept, not graded. The machine is marked Not checked.')}${warns}
      <div class="rt-side" data-side>${sideHtml(pt)}</div>${again}`;
    // Not the sensor (phone microphone, channels that don't match) or a number that can't be read: kept, not graded.
    if (!graded(v)) return `${head}<div><span class="big">${num}</span> in/s rms · not graded</div>
      ${v.micWarn ? '' : warnBox('Saved, not graded. Record again with the sensor.')}${warns}
      <div class="rt-side" data-side>${sideHtml(pt)}</div>${again}`;
    const n = vibLevel(v.overall, v.twoXoverOneX, m), calm = n <= 2, lim = AceVib.limitsFor(m);
    // The vibration grade has five words (GOOD, OKAY, WATCH IT, FIX SOON, CALL ACE); the machine status above has three, and is the tech's call.
    return `${head}<div><span class="big">${num}</span> in/s rms · <span class="rt-gw">Vibration grade</span> ${U.level(n)}</div>
      <div class="hint">${calm ? 'Nothing stands out.' : esc(AceVib.hint(v))}</div>
      <div class="rt-side" data-side>${sideHtml(pt)}</div>
      ${warns}
      ${!m.hp && n >= 2 ? `<div class="notice warn rt-warn" role="note">Size (HP) not set, so this may read high. Add HP. <button class="btn btn-sm" type="button" data-act="edit-machine" data-id="${esc(m.id)}">Add HP</button></div>` : ''}
      ${calm ? '' : `<div class="hint">Largest peak ${esc(v.peakHz)} Hz${v.oneXHz ? ' · 1x ' + esc(v.oneXHz) + ' Hz' : ''}${v.twoXoverOneX != null ? ' · 2x is ' + esc(v.twoXoverOneX) + ' times the 1x' : ''}</div>`}
      <div class="hint">${esc(v.live ? 'Live from the sensor' : v.file || 'Recording')} · ${esc(v.seconds)} s · ${v.rpmSource === 'none' ? 'running speed unknown, add the nameplate RPM' : esc(v.rpm) + ' RPM' + (v.rpmSource === 'reading' ? ' (found in the reading)' : m.rpm ? '' : ' (add the nameplate RPM)')} · ${esc(scaleText(v))}</div>
      ${calm ? '' : `<div class="hint">Graded on the limits for ${esc(lim.name)}.</div>`}
      <div class="hint rt-key">Vibration grade, low to high: GOOD, OKAY, WATCH IT, FIX SOON, CALL ACE. The machine status above is set separately.</div>
      ${again}`;
  }
  // Meter reading: the handheld meter's overall (in/s), typed by the tech, never touched by the sensor. Which meter and the point
  // are remembered (meter per site, point per machine) so the next machine needs only the number. With spots, it is the picked spot's.
  function meterHtml(s, m, it, pt, sp) {
    const mt = (pt && pt.meter) || {}, tool = mt.tool || setup(s).meterTool || METER_DEF;
    const point = mt.point != null ? mt.point : sp ? sp.name : (rinfo(m).meterPoint || '');
    return `<div class="rt-meter" data-mid="${esc(m.id)}" data-spot="${esc(sp ? sp.id : (pt && pt.spotId) || selSpot(it, m).id)}"><div class="field"><label for="rtMeter">${sp ? 'Meter at ' + esc(sp.name) + ' (in/s)' : 'Meter reading (in/s)'} <small>from the handheld meter, kept apart from the sensor</small></label>
        <input id="rtMeter" data-meter="val" type="text" inputmode="decimal" autocomplete="off" value="${esc(has(mt.val) ? mt.val : '')}" placeholder="e.g. 0.085"></div>
      <div class="grid2"><div class="field"><label for="rtMeterTool">Which meter</label><input id="rtMeterTool" data-meter="tool" autocomplete="off" value="${esc(tool)}"></div>
        <div class="field"><label for="rtMeterPt">Point and direction</label><input id="rtMeterPt" data-meter="point" autocomplete="off" value="${esc(point)}" placeholder="Motor DE, H"></div></div></div>`;
  }
  // Repaint status buttons, tag, hint and progress without rebuilding the form (keeps focus while typing).
  function paintStatus(run, m) {
    const it = item(run, m.id) || { status: '', readings: {} };
    main.querySelectorAll('[data-act="status"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.s === it.status)));
    const tag = main.querySelector('[data-tag]'); if (tag) tag.innerHTML = stTag(it.status);
    const nc = main.querySelector('[data-nc]'); if (nc) nc.hidden = it.status !== 'NC';
    const hint = main.querySelector('[data-hint]'), auto = autoStatus(run, it);
    const ov = it.status === 'NC' ? RG.overOf(it, m) : null;
    if (hint) { const show = !!ov || (it.status && it.status !== 'NC' && RANK[it.status] < RANK[auto]); hint.hidden = !show;
      hint.textContent = ov ? 'Readings say ' + RG.overWords(ov) + '. They go to Ace with the flagged machines.' : show ? 'The readings point to ' + LABEL[auto] + '.' : ''; }
    const list = walkList(site(), run), done = list.filter(x => (item(run, x.id) || {}).status).length;
    const d = main.querySelector('[data-done]'); if (d) d.textContent = done;
    const bar = main.querySelector('[data-bar]'); if (bar) bar.style.width = Math.round(100 * done / list.length) + '%';
  }
  // A text box on the walk card is being typed in (the meter box, notes, a reading...).
  const typingIn = () => { const a = document.activeElement; return !!(a && main.contains(a) && a.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select')); };
  // Redraw the walk card after something finished in the background (a reading saved, a change from another tab). A box the tech
  // is typing in is never redrawn under their fingers: the parts around it (sensor reading, spot chips, status) are updated now,
  // and the whole card once they leave the box.
  function refresh() {
    if (st.view !== 'walk' || !typingIn()) { render(); return; }
    st.stale = true;
    const s = site(), run = getRun(st.runId, s), m = st.mId && S.machine(st.mId); if (!run || !m) return;
    const it = item(run, m.id) || { status: '', readings: {}, photos: [] }, spots = spotsFor(m, it), sp = selSpot(it, m), multi = spots.length > 1;
    st.spot = sp.id;
    const v = main.querySelector('.rt-vib'); if (v) v.innerHTML = vibHtml(m, it, pointFor(it, m, sp.id, false), multi ? sp : null);
    const ch = main.querySelector('[data-chips]'); if (ch) ch.innerHTML = multi ? spotChips(m, it, spots, sp) : '';
    const rb = document.querySelector('.rt-bar [data-act="rec10"]'); if (rb) rb.setAttribute('aria-label', recLabel(run, m, it));
    paintStatus(run, m);
  }
  // Once the tech leaves the box (and isn't in another one), the waiting redraw happens; after the tap that left the box, so a tap
  // on a button never lands on a redrawn card.
  function redrawSoon() { setTimeout(() => { if (st.stale && !typingIn()) render(); }, 0); }
  main.addEventListener('focusout', e => {
    // A question held while typing: the meter value goes to its own spot first, then the question opens.
    const held = !!heldAsk; if (held) { const el = e.target; if (el && el.dataset && el.dataset.meter) onField({ target: el }, true); }
    if (st.stale) redrawSoon();
    if (held) runHeld();
  });
  // The walk waits on a spot for its meter value; kept with the run so a reload comes back to the same spot.
  function setAfter(run, v) {
    st.after = v;
    if (!run) return;
    const at = v ? v.spotId : null;
    if ((run.atSpot || null) !== at) { if (at) run.atSpot = at; else delete run.atSpot; saveSoon(); }
  }
  const urls = new Map();
  async function photoUrl(key) {
    if (urls.has(key)) return urls.get(key);
    let b = null; try { b = await S.blobs.get(key); } catch (e) { b = null; }
    let u = '';
    if (b && typeof b === 'string') u = b;
    else if (b && window.URL && URL.createObjectURL) u = URL.createObjectURL(b);
    urls.set(key, u); return u;
  }
  async function drawThumbs(run, m) {
    const box = main.querySelector('[data-thumbs]'), it = item(run, m.id);
    if (!box || !it) return;
    const caps = it.captions || {};
    box.innerHTML = it.photos.map((k, i) => `<div class="thumb"><img alt="Photo ${i + 1}" data-key="${esc(k)}">
      <button class="x" data-act="photo-del" data-key="${esc(k)}" aria-label="Remove photo ${i + 1}">✕</button>
      <input data-cap="${esc(k)}" placeholder="Caption" aria-label="Caption for photo ${i + 1}" value="${esc(caps[k] || '')}"></div>`).join('');
    for (const img of box.querySelectorAll('img[data-key]')) { const u = await photoUrl(img.dataset.key); if (u) img.src = u; }
  }
  // Email to Ace (settings.mail) listing each flagged machine with its status, notes and recommended action.
  function mailBody(s, run, flagged) {
    const n = counts(run), L = ['Hi Ace team,', '',
      `These machines were flagged on the PM route "${run.name}" at ${S.siteLabel(s)}${run.finished ? ' on ' + fmtDate(run.finished) : ''}${run.by ? ' (walked by ' + run.by + ')' : ''}:`, ''];
    flagged.forEach(({ m, it, ov }) => {
      const lv = itemVibLevel(it), rd = readingText(run, it);
      L.push(`- ${m.name || 'Machine'}${m.tag ? ' (' + m.tag + ')' : ''}${m.location ? ', ' + m.location : ''}: ${LABEL[it.status]}${ov ? ' (marked by the tech). Readings: ' + RG.overWords(ov) : ''}.`
        + (rd ? ' ' + rd + '.' : lv ? ' Vibration ' + WORD[lv] + '.' : '')
        + (it.notes ? ' Notes: ' + String(it.notes).replace(/\s+/g, ' ').slice(0, 300) + (/[.!?]$/.test(it.notes.trim()) ? '' : '.') : '')
        + (it.action ? ' Recommended action: ' + String(it.action).replace(/\s+/g, ' ').slice(0, 200) + (/[.!?]$/.test(it.action.trim()) ? '' : '.') : ''));
    });
    L.push('', 'Whole route: ' + STATUSES.filter(k => n[k]).map(k => n[k] + ' ' + LABEL[k]).join(', ') + '.');
    if (run.summary) L.push('Summary: ' + String(run.summary).replace(/\s+/g, ' ').slice(0, 600));
    L.push('', 'Sent from Ace Reliability.');
    return L.join('\n');
  }
  function mailHref(s, run, flagged) {
    const to = String(S.settings().mail || 'j.naisbitt@aceelectricmotor.com').trim();
    const subject = `${S.siteLabel(s)}: ${flagged.length} machine${flagged.length > 1 ? 's' : ''} flagged on the PM route`;
    return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(mailBody(s, run, flagged))}`;
  }
  function renderSummary(s, run) {
    const list = walkList(s, run), n5 = counts5(run);
    const todo = run.finished ? [] : list.filter(m => !(item(run, m.id) || {}).status);
    const short = list.map(m => ({ m, l: spotsLeft(run, m) })).filter(x => x.l);
    const gone = run.items.filter(i => i.status && !S.machine(i.machineId)).length;
    const rows = list.map(m => ({ m, it: item(run, m.id) })).filter(x => x.it);
    const sev = (a, b) => RANK[b.it.status] - RANK[a.it.status] || critOf(a.m).localeCompare(critOf(b.m));
    // A status the tech gave that holds less than a spot's FIX SOON or CALL ACE reading: kept as the tech's call, and still flagged.
    rows.forEach(x => { x.ov = x.it.status ? RG.overOf(x.it, x.m) : null; });
    const overs = rows.filter(x => x.ov);
    const onPath = rows.filter(x => critReasons(x.m, x.it).length).sort(sev);
    const others = rows.filter(x => !onPath.includes(x) && (RANK[x.it.status] > 0 || x.it.status === 'NC' || x.ov)).sort(sev);
    const card = x => `<li><button class="item" data-act="goto" data-id="${esc(x.m.id)}"><span class="grow"><b>${esc(x.m.name)}</b>
      <small>${[x.m.tag, x.m.location, 'Criticality ' + critOf(x.m)].filter(Boolean).map(esc).join(' · ')}${critReasons(x.m, x.it).length ? '<br>' + esc(critReasons(x.m, x.it).join('; ')) : ''}${x.ov ? '<br>Readings: ' + esc(RG.overWords(x.ov)) : ''}${x.it.action ? '<br>Action: ' + esc(x.it.action) : ''}${x.it.status === 'NC' && x.it.ncReason ? '<br>' + esc(x.it.ncReason) : ''}</small></span>${stTag(x.it.status)}</button></li>`;
    const reportUrl = `../report/?site=${encodeURIComponent(s.id)}&run=${encodeURIComponent(run.id)}`;
    const flagged = rows.filter(x => x.it.status === 'WATCH' || x.it.status === 'ALERT' || x.ov).sort(sev), anyAlert = flagged.some(x => x.it.status === 'ALERT' || (x.ov && x.ov.n >= 5));
    const ace = run.finished && flagged.length ? `<section class="card rt-ace" aria-labelledby="rtAceH"><h2 id="rtAceH">Send this to Ace</h2>
        <p class="muted">${flagged.length} machine${flagged.length > 1 ? 's were' : ' was'} flagged on this route. Ace can review ${flagged.length > 1 ? 'them' : 'it'} and send a tech.</p>
        <a class="btn btn-primary btn-lg btn-block" data-ace-mail href="${esc(mailHref(s, run, flagged))}">Send flagged machines to Ace</a>
        ${anyAlert ? `<a class="btn btn-lg btn-block" style="margin-top:10px" data-ace-call href="${ACE_TEL}">Call Ace ${ACE_PHONE}</a>` : ''}</section>` : '';
    main.innerHTML = `<section class="card"><h1>${esc(run.name)}</h1>
        <div class="rt-meta">${run.finished ? 'Finished ' + esc(fmtDate(run.finished)) : 'Open, started ' + esc(S.ago(run.started))}${run.by ? ' · ' + esc(run.by) : ''} · ${esc(S.siteLabel(s))}</div>
        <div class="counts counts5" style="margin-top:12px">${[5, 4, 3, 2, 1, 0].map(k => `<div class="c-L${k}"><b>${n5[k]}</b>${k ? WORD[k] : 'Not checked'}</div>`).join('')}</div>
        ${gone ? `<p class="hint" style="margin-top:10px">${gone} ${gone > 1 ? 'entries are for machines' : 'entry is for a machine'} no longer saved on this phone. ${gone > 1 ? 'They stay' : 'It stays'} in the counts and the report.</p>` : ''}
        ${overs.length ? `<div class="notice warn" style="margin-top:12px" data-over>Readings above the status you gave: ${overs.map(x => `<b>${esc(x.m.name || x.m.tag || 'Machine')}</b> (you marked ${esc(LABEL[x.it.status])}; readings: ${esc(RG.overWords(x.ov))})`).join('; ')}. ${overs.length > 1 ? 'They go' : 'It goes'} to Ace with the flagged machines.</div>` : ''}
        ${short.length ? `<div class="notice warn" style="margin-top:12px" data-spots-left>Spots not recorded: ${short.map(x => `<b>${esc(x.m.name || x.m.tag || 'Machine')}</b> (${x.l.missing.map(sp => esc(sp.name)).join(', ')})`).join('; ')}.</div>` : ''}
        ${todo.length ? `<div class="notice warn" style="margin-top:12px">${todo.length} machine${todo.length > 1 ? 's have' : ' has'} no status yet: ${todo.map(m => esc(m.name)).join(', ')}. Finishing lists ${todo.length > 1 ? 'them' : 'it'} as not checked.</div>` : ''}
      </section>
      ${ace}
      ${run.finished ? `<a class="btn ${ace ? '' : 'btn-primary '}btn-lg btn-block" data-report href="${esc(reportUrl)}">Open the Ace report (PDF)</a>
        <p class="hint" style="text-align:center">Opens the printable report. Use Print or Share, then Save as PDF.</p>` : ''}
      <h2 style="margin-top:18px">Critical machines (${onPath.length})</h2>
      ${onPath.length ? `<ul class="list">${onPath.map(card).join('')}</ul>` : '<p class="muted">No critical machine is flagged, unchecked or missing a spare.</p>'}
      <h2 style="margin-top:18px">Other flagged (${others.length})</h2>
      ${others.length ? `<ul class="list">${others.map(card).join('')}</ul>` : '<p class="muted">None.</p>'}
      <div class="field" style="margin-top:18px"><label for="rtSummary">Route summary</label><textarea id="rtSummary" data-run="summary" placeholder="A short summary of the route">${esc(run.summary || '')}</textarea></div>
      ${run.finished ? `<div class="stack">
          <button class="btn btn-block" data-act="export"${RouteCrypto.supported ? '' : ' disabled'}>Save protected route file</button>
          <p class="hint" style="margin-top:4px">A password protected copy of this route, photos included, to send to the office. Give the password by phone or text, never in the same email.</p>
          <button class="btn btn-block" data-act="csv">Export readings (spreadsheet)</button>
          <div class="row"><button class="btn grow" data-act="reopen">Reopen to edit</button><button class="btn btn-ghost" data-act="delete-run">Delete</button></div>
          <button class="btn btn-block btn-ghost" data-act="home">Back to the route</button></div>`
        : `<button class="btn btn-primary btn-lg btn-block" data-act="finish">Finish route</button>
          <button class="btn btn-block" style="margin-top:10px" data-act="resume">Back to the walk</button>
          <button class="btn btn-block btn-ghost" style="margin-top:10px" data-act="home">Route home and setup</button>`}`;
  }

  // ---------- sheets ----------
  function machineSheet(m) {
    const s = site(), r = m ? rinfo(m) : {};
    const opt = (v, cur, t) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(t)}</option>`;
    const f = (id, label, val, extra) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" value="${esc(val == null ? '' : val)}" ${extra || ''}></div>`;
    const sh = U.sheet(m ? 'Edit machine' : 'Add a machine', `<form autocomplete="off">
      ${f('mfName', 'Name', m && m.name, 'placeholder="Supply fan motor" required')}
      <div class="grid2">${f('mfTag', 'Tag or ID', m && m.tag, 'placeholder="MTR-01"')}${f('mfLoc', 'Location', m && m.location, 'placeholder="Boiler room"')}</div>
      <div class="field"><label for="mfType">Type</label><select id="mfType">${TYPES.map(([v, t]) => opt(v, (m && m.type) || 'motor', t)).join('')}</select></div>
      <div class="grid2">${f('mfHp', 'HP', m && m.hp, 'inputmode="decimal"')}${f('mfRpm', 'RPM', m && m.rpm, 'inputmode="numeric"')}</div>
      <div class="grid2"><div class="field"><label for="mfCrit">Criticality</label><select id="mfCrit">${opt('A', r.crit || 'C', 'A: line stops')}${opt('B', r.crit || 'C', 'B: slows output')}${opt('C', r.crit || 'C', 'C: standard')}</select></div>
        <div class="field"><label for="mfSpare">Spare on hand</label><select id="mfSpare">${opt('unknown', r.spare || 'unknown', 'Not sure')}${opt('yes', r.spare, 'Yes')}${opt('no', r.spare, 'No')}</select></div></div>
      <details><summary>Nameplate details</summary>
        <div class="grid2">${f('mfVolts', 'Volts', m && m.volts, 'inputmode="numeric"')}${f('mfMfr', 'Make', r.mfr)}${f('mfModel', 'Model', r.model)}${f('mfSerial', 'Serial', r.serial)}</div>
        <div class="field"><label for="mfInfo">Other info</label><textarea id="mfInfo" placeholder="Frame, bearings, coupling">${esc(r.info || '')}</textarea></div></details>
      ${m ? `<div class="field"><label class="row" style="font-weight:600"><input type="checkbox" id="mfSkip" style="width:24px;min-height:24px"${r.skip ? ' checked' : ''}> Leave off the route</label></div>` : ''}
      <button class="btn btn-primary btn-block btn-lg" type="submit">${m ? 'Save' : 'Add machine'}</button>
      ${m ? `<a class="btn btn-block btn-ghost" style="margin-top:8px" href="${esc(U.machineUrl(m.id))}">Full machine history</a>` : ''}</form>`);
    return new Promise(res => {
      sh.querySelector('form').onsubmit = e => {
        e.preventDefault();
        const v = id => sh.querySelector('#' + id).value.trim(), num = id => { const x = parseFloat(v(id)); return isFinite(x) && x > 0 ? x : undefined; };
        const name = v('mfName') || v('mfTag');
        if (!name) { U.toast('Give the machine a name'); return; }
        const tag = v('mfTag');
        if (tag && s.machines.some(x => x !== m && (x.tag || '').toLowerCase() === tag.toLowerCase())) { U.toast('That tag is already used at this site'); return; }
        const fields = { name, tag, type: v('mfType'), location: v('mfLoc'), hp: num('mfHp'), rpm: num('mfRpm'), volts: num('mfVolts') };
        const rt = { crit: v('mfCrit'), spare: v('mfSpare'), mfr: v('mfMfr'), model: v('mfModel'), serial: v('mfSerial'), info: v('mfInfo') };
        let out;
        if (m) {
          const was = String(m.hp == null ? '' : m.hp) + '|' + (m.type || '');
          Object.keys(fields).forEach(k => { if (fields[k] === undefined) delete m[k]; else m[k] = fields[k]; });
          m.route = Object.assign(m.route || {}, rt, { skip: !!(sh.querySelector('#mfSkip') || {}).checked });
          // A new size (HP) or type: its readings are graded again on the limits it has now, in every run.
          if (was !== String(m.hp == null ? '' : m.hp) + '|' + (m.type || '')) regrade(s, m);
          save(); out = m;
        } else {
          Object.keys(fields).forEach(k => fields[k] === undefined && delete fields[k]);
          const maxO = Math.max(-1, ...s.machines.map((x, i) => rinfo(x).order != null ? rinfo(x).order : i));
          out = S.addMachine(s.id, Object.assign(fields, { route: Object.assign(rt, { order: maxO + 1 }) }));
        }
        U.close(); res(out);
      };
      const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); res(null); } }); obs.observe(document.body, { childList: true });
    });
  }
  function checkSheet(c) {
    const sh = U.sheet(c ? 'Limits for ' + c.label : 'Custom check point', `<form autocomplete="off">
      ${c ? '' : `<div class="field"><label for="ckLabel">Name</label><input id="ckLabel" placeholder="Belt tension" required></div>
        <div class="field"><label for="ckType">Kind</label><select id="ckType"><option value="number">Number reading</option><option value="pass">Pass or fail</option><option value="text">Text</option></select></div>`}
      <div class="grid2"><div class="field"><label for="ckUnit">Unit</label><input id="ckUnit" value="${esc(c ? c.unit : '')}" placeholder="in/s"></div>
        <div class="field"><label for="ckDir">Flag when</label><select id="ckDir"><option value="high">High</option><option value="low"${c && c.dir === 'low' ? ' selected' : ''}>Low</option></select></div>
        <div class="field"><label for="ckWarn">WATCH IT at</label><input id="ckWarn" inputmode="decimal" value="${esc(c ? c.warn : '')}"></div>
        <div class="field"><label for="ckAlert">CALL ACE at</label><input id="ckAlert" inputmode="decimal" value="${esc(c ? c.alert : '')}"></div></div>
      <p class="hint">Leave a limit blank for no automatic flag.</p>
      <button class="btn btn-primary btn-block" type="submit">Save</button></form>`);
    sh.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const v = id => (sh.querySelector('#' + id) || { value: '' }).value.trim(), set = setup();
      const lim = id => { const x = v(id); return x && isFinite(Number(x)) ? x : ''; };
      if (c) Object.assign(c, { unit: v('ckUnit'), dir: v('ckDir'), warn: lim('ckWarn'), alert: lim('ckAlert') });
      else {
        const label = v('ckLabel'); if (!label) { U.toast('Give it a name'); return; }
        if (set.checks.some(x => x.label.toLowerCase() === label.toLowerCase())) { U.toast('That check point is already on the list'); return; }
        set.checks.push(mkCheck({ label, type: v('ckType'), unit: v('ckUnit'), dir: v('ckDir'), warn: lim('ckWarn'), alert: lim('ckAlert') }));
      }
      save(); U.close(); render();
    };
  }
  function startSheet() {
    const sh = U.sheet('Start the route', `<form autocomplete="off">
      <div class="field"><label for="srName">Route name</label><input id="srName" value="${esc('PM route ' + fmtDate(Date.now()))}"></div>
      <div class="field"><label for="srBy">Done by</label><input id="srBy" value="${esc(S.settings().who || '')}" placeholder="Your name"></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">Start</button></form>`);
    sh.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const by = sh.querySelector('#srBy').value.trim();
      if (by && !S.settings().who) S.setSettings({ who: by });
      const run = startRun({ name: sh.querySelector('#srName').value.trim() || undefined, by });
      U.close(); st.view = 'walk'; st.runId = run.id; st.mId = null; render(); window.scrollTo(0, 0);
    };
  }
  function listSheet(run) {
    const s = site();
    const draw = () => {
      const list = walkList(s, run).filter(m => { const x = (item(run, m.id) || {}).status || ''; return st.filter === 'all' || (st.filter === 'todo' ? !x : (RANK[x] > 0 || x === 'NC')); });
      sh.querySelector('[data-l]').innerHTML = list.map(m => `<li><button class="item" data-go="${esc(m.id)}"><span class="grow"><b>${esc(m.name)}</b><small>${metaLine(m)}</small></span>${stTag((item(run, m.id) || {}).status)}</button></li>`).join('')
        || `<li><p class="empty">${st.filter === 'todo' ? 'Everything is done.' : 'Nothing flagged.'}</p></li>`;
      sh.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === st.filter)));
      sh.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
        const from = st.mId && S.machine(st.mId), left = from && from.id !== b.dataset.go ? leftSay(run, from) : '';
        U.close(); setAfter(run, null); st.mId = b.dataset.go; st.spot = null; render(); window.scrollTo(0, 0); if (left) U.toast(left, 4000); });
    };
    const sh = U.sheet('Machines on this route', `<div class="chips" style="margin-bottom:12px"><button class="chip" data-f="all">All</button><button class="chip" data-f="todo">To do</button><button class="chip" data-f="flag">Flagged</button></div>
      <ul class="list" data-l></ul><button class="btn btn-block" style="margin-top:12px" data-add>Add a machine</button>`);
    sh.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { st.filter = b.dataset.f; draw(); });
    sh.querySelector('[data-add]').onclick = async () => { const m = await machineSheet(null); if (m) { st.mId = m.id; render(); } };
    draw();
  }
  // One vibration reading for machine m: Record 10 seconds live (o.record starts it at once, from the bar's Record 10 s) or a WAV file.
  // The recording is tied to the machine it started on. While it records, Close, the phone's Back, Escape or a tap outside the
  // sheet all act as Stop and save nothing; so does the sensor going quiet for a second.
  async function vibSheet(run, m, o) {
    o = o || {};
    const it0 = item(run, m.id), sp = selSpot(it0, m), multi = spotsFor(m, it0).length > 1, pt0 = pointFor(it0, m, sp.id, false);
    const name = (m.name || m.tag || 'Machine') + (multi ? ', ' + sp.name : '');
    // Replacing this spot's reading asks first (not a phone-mic reading, which only says to record again). A typed Vibration value
    // is never replaced: it moves to the meter reading.
    if (pt0 && recorded(pt0.vib)) {
      const q = 'Replace the reading' + (multi ? ' at ' + sp.name : '') + ' taken at ' + (hhmm(pt0.vib.t || it0.t) || 'an earlier time') + '?';
      if (!(await U.confirm(q, 'The old reading stays until the new one is saved.', 'Replace'))) return;
      if (!getRun(run.id, site()) || !S.machine(m.id)) return;
    }
    const live = canListen(), w0 = wayOf(m, sp.id);
    const chips = (k, list, cur) => `<div class="chips rt-chips" role="group" aria-label="${k === 'dir' ? 'Direction' : 'Mounting'}">${list.map(([v, t]) => `<button type="button" class="chip" data-${k}="${esc(v)}" aria-pressed="${cur === v}">${esc(t)}</button>`).join('')}</div>`;
    let active = null;   // the recording under way, if any
    const sh = U.sheet('Vibration: ' + name, `<p class="muted" style="margin-top:0">Plug the USB vibration sensor in and put it on the bearing housing. The page works out the sensor's scale by itself. The reading and its 10 second recording stay with ${esc(name)}.</p>
      <div class="field"><label for="vbRpm">Running speed (RPM)</label><input id="vbRpm" inputmode="numeric" value="${esc(m.rpm || '')}" placeholder="Nameplate RPM">
        <div class="hint">${m.rpm ? 'From the machine record.' : 'Leave blank if you don\'t know it: the page looks for running speed in the reading. The nameplate RPM gives a better read.'}</div></div>
      <div class="grid2"><div><div class="label">Direction <small>optional</small></div>${chips('dir', DIRS, w0.dir)}</div><div><div class="label">Mounting <small>optional</small></div>${chips('mount', MOUNTS, w0.mount)}</div></div>
      ${live ? '<button class="btn btn-primary btn-lg btn-block" type="button" data-rec>Record 10 seconds</button>' : ''}
      <div data-live hidden></div>
      <p class="hint" data-recmsg role="status"></p>
      <button class="btn ${live ? '' : 'btn-primary '}btn-lg btn-block" type="button" data-pick>Pick a WAV file</button>
      <p class="hint">Recorded in another app? Save it as WAV and pick it here.</p>`, {
      onClose: () => { if (active && !active.done) { active.closed = true; active.stopped = true; if (active.cancel) active.cancel(); } } });
    // Direction and mounting: one tap each, remembered for this spot (or the machine, with no spots), read when the reading is saved
    // (so a tap while recording counts).
    sh.querySelectorAll('[data-dir], [data-mount]').forEach(b => b.onclick = () => {
      const k = b.dataset.dir != null ? 'dir' : 'mount', v = b.dataset[k], mm = S.machine(m.id); if (!mm) return;
      const on = wayOf(mm, sp.id)[k] !== v;
      setWay(mm, sp.id, k, on ? v : ''); save();
      sh.querySelectorAll('[data-' + k + ']').forEach(x => x.setAttribute('aria-pressed', String(on && x.dataset[k] === v)));
    });
    // Read when the reading is saved, so an RPM typed while it records counts; a typed RPM is kept on the machine.
    const opts = () => {
      const box = sh.querySelector('#vbRpm'), rpm = box ? parseFloat(box.value) : NaN, mm = S.machine(m.id) || m;
      return { runId: run.id, mId: m.id, spotId: sp.id, rpm: rpm > 0 ? rpm : null, rpmTyped: rpm > 0 && rpm !== Number(mm.rpm) };
    };
    sh.querySelector('[data-pick]').onclick = () => { pendingVib = opts(); U.close(); wavIn.click(); };
    const rec = sh.querySelector('[data-rec]'), msg = sh.querySelector('[data-recmsg]');
    const say = (t, warn) => { msg.textContent = t; msg.className = warn ? 'notice warn rt-warn' : 'hint'; };
    const startRec = async () => {
      if (active) return;
      const p = opts(), pick = sh.querySelector('[data-pick]'), hide = sh.querySelectorAll('[data-rec], [data-pick], [data-pick] + .hint');
      // While it records the sheet shows only the live view: the seconds left are shown once, there, and its Stop saves nothing.
      rec.disabled = true; pick.disabled = true; say('Hold the sensor still.'); hide.forEach(el => { el.hidden = true; });
      const ctl = active = { onInput: label => { if (lv) lv.setInput(label); } };
      // The screen going off stops the sound coming in: say that, not "plug the sensor back in".
      const onVis = () => { if (document.hidden) ctl.hidden = true; }; document.addEventListener('visibilitychange', onVis);
      // Live view while it records (../shared/vib-live.js): signal check, seconds left, waveform, spectrum. No grade until it's done.
      // No sound for a second (unplugged, cable knocked out): stop at once and say so.
      const host = sh.querySelector('[data-live]'); let lv = null;
      try { if (window.AceVibLive) { host.hidden = false; lv = AceVibLive.create(host, { mode: 'sensor', seconds: 10, fsG: monoFs(), rpm: p.rpm, label: 'Recording ' + name,
        onStop: () => { ctl.stopped = true; if (ctl.cancel) ctl.cancel(); }, onSilence: () => { ctl.silent = true; ctl.stopped = true; if (ctl.cancel) ctl.cancel(); } }); } } catch (e) { lv = null; }
      const stopLive = () => { if (lv) { try { lv.destroy(); } catch (e) { /* gone */ } lv = null; } host.hidden = true; };
      const ready = () => { active = null; hide.forEach(el => { el.hidden = false; }); rec.disabled = false; pick.disabled = false; rec.textContent = 'Record 10 seconds'; };
      try {
        const r = await listen(10, f => { if (lv) lv.progress(f); }, (d, d2, sr) => { if (lv) { lv.setSr(sr); lv.push(d, d2); } }, ctl);
        const q = opts(); p.rpm = q.rpm; p.rpmTyped = q.rpmTyped;   // the RPM box as it is now, not as it was at the start
        ctl.done = true; stopLive(); document.removeEventListener('visibilitychange', onVis);
        if (document.body.contains(sh)) U.close();
        active = null;
        await addSamples(p, r.sr, r.chs, { live: true, label: r.label, settings: r.settings });
      } catch (e) {
        stopLive(); ready(); document.removeEventListener('visibilitychange', onVis);
        const open = document.body.contains(sh), off = ctl.hidden || document.hidden;
        if (e && e.name === 'AbortError') {
          const t = ctl.silent ? (off ? SCREEN_OFF : NO_SIGNAL) : 'Stopped. Nothing was saved.';
          if (open) say(t, ctl.silent); else U.toast(t, 5000);
          return;
        }
        if (off && e && e.analysis) { if (open) say(SCREEN_OFF, true); else U.toast(SCREEN_OFF, 6000); return; }
        // A denied or missing microphone never stops the walk: say why and leave the WAV pick ready.
        say(micWhy(e), true);
        if (!open) U.toast(micWhy(e), 6000);
      }
    };
    if (rec) rec.onclick = startRec;
    if (o.record && rec) startRec();
  }
  // A reading that looks stopped: two plain answers. Closing the question (Close, Back, a tap outside) asks again, so a reading is
  // never thrown away by a stray tap. Resolves true for "It's running", false for "It's stopped".
  async function askRunning(overall) {
    for (;;) { const a = await askRunningOnce(overall); if (a != null) return a; await new Promise(r => setTimeout(r, 30)); }
  }
  function askRunningOnce(overall) {
    return new Promise(res => {
      const sh = U.sheet('Machine stopped?', `<p>Almost no vibration and no running-speed peak. Is the machine running?</p>
        <p class="hint">Reading: ${Number(overall) < 0.001 ? 'under 0.001' : esc(Number(overall).toFixed(3))} in/s rms. Either way the recording is kept.</p>
        <div class="row"><button class="btn grow" type="button" data-no>It's stopped</button><button class="btn btn-primary grow" type="button" data-yes>It's running</button></div>`);
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      sh.querySelector('[data-yes]').onclick = () => { fin(true); U.close(); };
      sh.querySelector('[data-no]').onclick = () => { fin(false); U.close(); };
      const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); fin(null); } }); obs.observe(document.body, { childList: true });
    });
  }
  // ---------- live sensor (same capture as the vibration check: voice processing off, the phone's own sample rate) ----------
  const canListen = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && !!(window.AudioContext || window.webkitAudioContext);
  function micWhy(e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') return "Microphone access is off for this page, so the sensor can't be heard. Turn it on in your browser's site settings, or pick a WAV file.";
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No sensor was found. Plug it in and try again, or pick a WAV file.';
    if (e && e.analysis) return e.message;
    return "The sensor didn't start. Try again, or pick a WAV file.";
  }
  // Both sensor channels are kept: the Digiducer sends the same signal on two channels at two scales, and AceVib.pickChannel tells them apart.
  // Only the channels that really came in are passed on: one channel stays one (AceVib.pickChannel's 'one'), so two identical
  // channels ('copies') can only mean the input itself sent the same sound twice, like a phone microphone.
  const CAP = "class C extends AudioWorkletProcessor{process(i){const a=i[0];if(a&&a[0])this.port.postMessage(a[1]?[a[0].slice(0),a[1].slice(0)]:[a[0].slice(0)]);return true}}registerProcessor('ace-rt-cap',C)";
  // onChunk (optional) sees each chunk as it arrives, for the live view; it only reads them, so what gets analysed is unchanged.
  // ctl (optional): ctl.onInput(label) hears the input's name as soon as it opens; listen sets ctl.cancel(), which stops it and
  // rejects with an AbortError, keeping nothing.
  async function listen(seconds, tick, onChunk, ctl) {
    const AC = window.AudioContext || window.webkitAudioContext, ctx = new AC();   // made inside the tap, so the phone allows it
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 }, sampleSize: { ideal: 24 } } });
      if (ctx.resume) await ctx.resume();
    } catch (e) { try { ctx.close(); } catch (_) { /* already closed */ } throw e; }
    const track = stream.getAudioTracks()[0], label = (track && track.label) || '', settings = (track && track.getSettings && track.getSettings()) || {};
    if (ctl && ctl.onInput) { try { ctl.onInput(label); } catch (e) { /* only for the live view */ } }
    const src = ctx.createMediaStreamSource(stream), skip = Math.round(0.5 * ctx.sampleRate), need = Math.round(seconds * ctx.sampleRate);
    const x = new Float64Array(need), x2 = new Float64Array(need), two = (settings.channelCount || 2) > 1;
    let n = -skip, node = null, worklet = false, got2 = false;
    if (ctx.audioWorklet && window.AudioWorkletNode && window.Blob && URL.createObjectURL) {
      try {
        const url = URL.createObjectURL(new Blob([CAP], { type: 'application/javascript' })); await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
        node = new AudioWorkletNode(ctx, 'ace-rt-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'discrete' }); worklet = true;
      } catch (e) { node = null; }
    }
    if (!node) node = ctx.createScriptProcessor(4096, 2, 1);
    const mute = ctx.createGain(); mute.gain.value = 0;   // keeps the graph running without playing anything
    const stop = () => { try { if (worklet) node.port.onmessage = null; else node.onaudioprocess = null; src.disconnect(); node.disconnect(); } catch (e) { /* already stopped */ }
      stream.getTracks().forEach(t => t.stop()); try { ctx.close(); } catch (e) { /* already closed */ } };
    return new Promise((ok, no) => {
      const guard = setTimeout(() => { stop(); const e = new Error('The sensor stopped sending sound. Try again, or pick a WAV file.'); e.analysis = true; no(e); }, (seconds + 8) * 1000);
      if (ctl) { ctl.cancel = () => { if (n >= need) return; n = need; clearTimeout(guard); stop(); const e = new Error('Stopped'); e.name = 'AbortError'; no(e); }; if (ctl.stopped) { ctl.cancel(); return; } }   // Stop pressed while the input was opening
      const take = (d, d2) => {
        if (n >= need) return;
        if (onChunk) { try { onChunk(d, d2, ctx.sampleRate); } catch (e) { /* the live view never stops a reading */ } }
        if (d2) got2 = true;
        for (let i = 0; i < d.length && n < need; i++, n++) if (n >= 0) { x[n] = d[i]; x2[n] = d2 ? d2[i] : d[i]; }
        tick(Math.max(0, n) / need);
        if (n >= need) { clearTimeout(guard); stop(); ok({ sr: ctx.sampleRate, x, chs: two && got2 ? [x, x2] : [x], label, settings }); }
      };
      if (worklet) node.port.onmessage = e => Array.isArray(e.data) ? take(e.data[0], e.data[1]) : take(e.data);
      else node.onaudioprocess = e => { const b = e.inputBuffer; take(b.getChannelData(0), b.numberOfChannels > 1 ? b.getChannelData(1) : null); };
      src.connect(node); node.connect(mute); mute.connect(ctx.destination);
    });
  }
  function askPassword(o) {
    return new Promise(res => {
      const sh = U.sheet(o.title, `<form autocomplete="off"><p class="muted" style="margin-top:0">${esc(o.text || '')}</p>
        <div class="field"><label for="pw1">Password</label><input id="pw1" type="password" autocomplete="new-password" placeholder="${o.confirm ? '8 or more characters' : 'File password'}"></div>
        ${o.confirm ? '<div class="field"><label for="pw2">Type it again</label><input id="pw2" type="password" autocomplete="new-password"></div>' : ''}
        <div class="hint" data-err role="alert" style="color:var(--alert-ink);min-height:1.2em"></div>
        <button class="btn btn-primary btn-block btn-lg" type="submit">${esc(o.ok)}</button></form>`);
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      sh.querySelector('form').onsubmit = e => {
        e.preventDefault();
        const a = sh.querySelector('#pw1').value, b = o.confirm ? sh.querySelector('#pw2').value : a, err = sh.querySelector('[data-err]');
        if (!a) { err.textContent = 'Enter the password.'; return; }
        if (o.confirm && a.length < 8) { err.textContent = 'Use at least 8 characters.'; return; }
        if (a !== b) { err.textContent = 'The two entries do not match.'; return; }
        U.close(); fin(a);
      };
      const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); fin(null); } }); obs.observe(document.body, { childList: true });
    });
  }
  function helpSheet() {
    U.sheet('How the PM route works', `<ol style="padding-left:20px;line-height:1.5">
      <li><b>Set up once per site.</b> Add the machines in the order you walk them and pick the check points you record at each one.</li>
      <li><b>Start the route.</b> At each machine, tap <b>GOOD</b>, <b>WATCH IT</b>, <b>CALL ACE</b> or <b>Not checked</b>, type the readings, add a note and photos, then tap <b>Next machine</b>. Tapped the wrong one? Tap the right one.</li>
      <li><b>Vibration.</b> Plug in the USB sensor, put it on the bearing and tap <b>Record 10 s</b> at the bottom, or pick a WAV file. The phone works out the overall in in/s and gives it a vibration grade (GOOD, OKAY, WATCH IT, FIX SOON, CALL ACE). The machine status stays your call: once you tap one, the readings never change it.</li>
      <li><b>Machines with several spots.</b> Tap <b>Record 10 s</b>, then type the meter reading for that spot: the next spot is picked once the meter is in. No meter? Tap <b>Record 10 s</b> again for the next spot. Typing the meter first works too. Spots are set on the vibration check.</li>
      <li><b>Side by side with a handheld meter.</b> Type its overall in <b>Meter reading</b>. The sensor never overwrites it, and both go in the spreadsheet.</li>
      <li><b>Stop any time.</b> Everything saves as you go. Open the page again and it goes straight back to the machine you were at.</li>
      <li><b>Finish.</b> Write a short summary, tap <b>Finish route</b>, send anything flagged to Ace, then open the Ace report and save it as a PDF.</li></ol>
      <p class="muted">Readings are screening, not a diagnosis. For anything on WATCH IT or CALL ACE, Ace can review the data and send a tech: <a href="${ACE_TEL}">${ACE_PHONE}</a>.</p>`);
  }

  // ---------- files ----------
  function readBuf(file) {
    if (file.arrayBuffer) return file.arrayBuffer();
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsArrayBuffer(file); });
  }
  function readText(file) {
    if (file.text) return file.text();
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsText(file); });
  }
  function toDataURL(blob) {
    if (typeof blob === 'string') return Promise.resolve(blob);
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  }
  function fromDataURL(u) {
    const m = /^data:([^;,]*)(;base64)?,(.*)$/.exec(u || ''); if (!m) return null;
    const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]), b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return new Blob([b], { type: m[1] || 'image/jpeg' });
  }
  async function saveFile(blob, name) {
    if (window.__aceRouteSaveFile) return window.__aceRouteSaveFile(blob, name);   // test hook
    try {
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) { await navigator.share({ files: [file], title: name }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  const slug = t => String(t || 'route').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'route';
  const dayStr = t => { const d = new Date(t || Date.now()); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

  async function shrink(file) {
    if (!window.createImageBitmap) return file;          // very old browser: keep the original
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmp = await createImageBitmap(file); }
    const sc = Math.min(1, PHOTO_MAX / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); if (bmp.close) bmp.close();
    return new Promise(ok => c.toBlob(b => ok(b || file), 'image/jpeg', 0.82));
  }
  async function addPhotos(run, m, files) {
    const it = item(run, m.id, true);
    let n = Math.max(0, ...it.photos.map(k => +String(k).split(':').pop() || 0));
    let added = 0;
    for (const f of files) {
      try {
        askPersist();
        const blob = await shrink(f), key = `photo:${run.id}:${m.id}:${++n}`;
        await S.blobs.put(key, blob); it.photos.push(key); added++;
      } catch (e) { U.toast('Could not save one of the photos on this phone'); }
    }
    if (added) { save(); U.toast(added === 1 ? 'Photo added' : added + ' photos added'); }
    if (st.view === 'walk' && st.mId === m.id) drawThumbs(run, m);
  }
  async function addVibration(p, file) {
    if (!getRun(p.runId, site()) || !S.machine(p.mId)) return;
    U.toast('Working out the reading...', 4000);
    const buf = await readBuf(file);
    let w = AceVib.parseWav(buf);
    if (!w) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('This phone cannot read that file. Save it as WAV.');
      const ctx = new AC();
      try { const ab = await ctx.decodeAudioData(buf.slice(0)), ch = [0, 1].filter(i => i < ab.numberOfChannels).map(i => Float64Array.from(ab.getChannelData(i))); w = { sr: ab.sampleRate, x: ch[0], chs: ch }; }
      catch (e) { throw new Error('Could not read the recording. Save it as WAV.'); } finally { if (ctx.close) ctx.close(); }
    }
    return addSamples(p, w.sr, w.chs || [w.x], { file: file.name || 'recording.wav' });
  }
  // One vibration reading on a route item, from a WAV file or 10 seconds live from the sensor. Analysis: AceVib (vib.js), unchanged.
  // chs: the recording's channels (one or two). Which Digiducer channel is which is worked out here, never picked by hand.
  // What the analyst needs to trust a number: which input, how many channels came in, which one was used, the phone's voice
  // processing, the real sample rate and how much of the used channel was cut off.
  function inputOf(chs, pick, sr, src) {
    const ts = src.settings || {}, b = v => v === true || v === false ? v : null;
    let channels = chs.length;
    if (channels > 1) {   // a mono input can arrive as two identical channels, or with a silent second one
      const a = chs[0], c = chs[1], step = Math.max(1, Math.floor(a.length / 4000)); let same = true, quiet = true;
      for (let i = 0; i < a.length; i += step) { if (a[i] !== c[i]) same = false; if (c[i] !== 0) quiet = false; if (!same && !quiet) break; }
      if (same || quiet) channels = 1;
    }
    let clip = 0; const x = pick.x; for (let i = 0; i < x.length; i++) if (x[i] >= 0.985 || x[i] <= -0.985) clip++;
    return { label: src.live ? String(src.label || '') : String(src.file || 'file'), channels, used: pick.scale === 'A' || pick.scale === 'B' ? pick.scale : 'mono',
      ec: b(ts.echoCancellation), ns: b(ts.noiseSuppression), agc: b(ts.autoGainControl), sr: Math.round(sr), clip: x.length ? Math.round(1e6 * clip / x.length) / 1e6 : 0 };
  }
  // "Readings point to CALL ACE. Change status to CALL ACE?" Yes (the big button) lets the readings set the status again; No, Close or
  // the next recording keep the status the tech tapped, and the same answer isn't asked again unless the readings get worse still.
  function askChange(runId, mId, auto) {
    const run0 = getRun(runId, site()), m0 = S.machine(mId), it0 = run0 && m0 && item(run0, m0.id); if (!it0) return;
    const was = it0.status; it0.kept = auto; save();
    const sh = U.sheet('Readings point to ' + LABEL[auto], `<p>${esc(m0.name || m0.tag || 'This machine')}: you marked it <b>${esc(LABEL[was])}</b> before this reading. Change status to <b>${esc(LABEL[auto])}</b>?</p>
      <button class="btn btn-primary btn-lg btn-block" type="button" data-yes>Change to ${esc(LABEL[auto])}</button>
      <button class="btn btn-block" style="margin-top:10px" type="button" data-no>Keep ${esc(LABEL[was])}</button>`);
    let done = false;
    const yes = () => {
      if (done) return; done = true; U.close();
      const run = getRun(runId, site()), m = S.machine(mId), it = run && m && item(run, m.id);
      if (!it || it.status !== was || !it.picked) return;   // changed meanwhile: leave it
      it.status = auto; delete it.picked; delete it.kept; it.autoSet = true; it.auto = false; it.t = Date.now();
      applyAuto(run, it);
      syncLog(run, m, it);
      if (st.view === 'walk' && st.mId === m.id && st.runId === run.id) { if (typingIn()) paintStatus(run, m); else render(); }
      U.toast(LABEL[it.status] + ' set from the readings.');
    };
    sh.querySelector('[data-yes]').onclick = yes;
    sh.querySelector('[data-no]').onclick = () => { done = true; U.close(); };
  }
  async function addSamples(p, sr, chs, src) {
    let s = site(), run = getRun(p.runId, s), m = S.machine(p.mId);
    if (!run || !m) return;
    if (!Array.isArray(chs)) chs = [chs];
    const pick = AceVib.pickChannel(chs), one = !pick.scale;
    const fsG = pick.scale ? pick.fsG : p.fsG > 0 ? p.fsG : monoFs();
    let out;
    try { out = AceVib.analyzeAuto(pick.x, sr, { rpm: p.rpm, fsG }); } catch (e) { e.analysis = true; throw e; }
    // Not the sensor: a live input that isn't named like it, or two channels that are copies of each other or not in the
    // sensor's ratio. Kept, not graded, and the machine status is left as it was.
    let ungraded = null, micWarn = '';
    if (src.live && src.label && !/digiducer|usb|333|sensor|accel/i.test(src.label)) { ungraded = 'mic'; micWarn = UNGRADED.mic; }
    else if (pick.why === 'copies') { ungraded = 'mic'; micWarn = UNGRADED.copies; }
    else if (pick.why === 'mismatch') { ungraded = 'mismatch'; micWarn = UNGRADED.mismatch; }
    // A stopped machine is not graded GOOD: ask. "It's stopped" marks it Not checked (Not running) and still keeps the recording
    // and its numbers, as a reading that isn't graded. Closing the question asks again.
    let notRunning = false, techStopped = false;
    const nc0 = (item(run, m.id) || {}).status === 'NC';
    // On a machine already marked Not checked, the app's own stopped check is enough: a stopped reading is kept, not graded.
    if (!ungraded && !p.running && nc0 && AceVib.maybeStopped(pick.x, sr, out)) notRunning = true;
    else if (!ungraded && !p.running && AceVib.maybeStopped(pick.x, sr, out)) {
      notRunning = !(await askRunning(out.overall)); techStopped = notRunning;
      s = site(); run = getRun(p.runId, s); m = S.machine(p.mId);
      if (!run || !m) return;
    }
    out.scale = pick.scale || (p.fsG > 0 ? 'file' : (localStorage.getItem(MONO_KEY) ? 'set' : 'none'));
    out.limits = AceVib.limitsFor(m).key;
    const it = item(run, m.id, true);
    // The spot this reading is for: the one it started on, else the one picked on the walk card.
    const spots = spotsFor(m, it), multi = spots.length > 1;
    const sp = spots.find(x => x.id === String(p.spotId)) || selSpot(it, m);
    if (!(run.checks || []).some(c => c.label === 'Vibration')) (run.checks = run.checks || []).push(mkCheck(VIB));
    const set = setup(s); if (!set.checks.some(c => c.label === 'Vibration')) set.checks.push(mkCheck(VIB));
    if (p.rpmTyped && p.rpm > 0) m.rpm = p.rpm;   // typed in the recording sheet: kept on the machine
    const extra = src.live ? { live: true, file: 'Live, ' + out.seconds + ' s' } : { file: src.file || 'recording.wav' };
    if (micWarn) extra.micWarn = micWarn;
    else if (src.live) {
      const ts = src.settings || {};
      if (ts.autoGainControl === true || ts.noiseSuppression === true || ts.echoCancellation === true) extra.micWarn = 'This phone kept its voice processing on, so the number may be off.';
    }
    if (out.steady === false) extra.steadyWarn = out.used
      ? 'The level changed a lot during the 10 seconds (the machine started, stopped or changed speed), so this is graded on the part where it ran. Record again once it runs steady.'
      : 'The level changed a lot during the 10 seconds, so this number may be off. Record again once it runs steady.';
    if (one && !ungraded && out.scale === 'none') extra.scaleWarn = "This phone passed only one sensor channel, so the page can't confirm the scale yet (scale not confirmed). The recording is kept, so Ace can check it later.";
    const t = Date.now(), r = rinfo(m), way = wayOf(m, sp.id);
    extra.t = t; extra.input = inputOf(chs, pick, sr, src);
    if (way.dir) extra.dir = way.dir;
    if (way.mount) extra.mount = way.mount;
    if (notRunning) { extra.notRunning = true; extra.ungraded = 'notRunning'; out.level = null; }
    else if (ungraded) { extra.ungraded = ungraded; out.level = null; }
    // Recorded on a machine already marked Not checked and it ran: graded like any reading (askRunNow below offers a status).
    // Keep the recording (the channel used, 24-bit WAV), so Ace can look again and re-check the scale.
    // The 'acev' chunk says what the reading was (contract v2): acceleration in g = sample x fsG.
    // Every recording gets its own key (spot and time in it). The old one on this spot is removed only once the new one is saved.
    const pt0 = pointFor(it, m, sp.id, false), oldV = pt0 && pt0.vib && typeof pt0.vib === 'object' ? pt0.vib : null;
    const old = oldV && oldV.wav, oldPrev = oldV && oldV.prevWav, key = `vib:${run.id}:${m.id}:${safeId(sp.id)}:${t}`;
    const meta = { app: 'ace-reliability', v: 2, kind: 'route', t, siteId: s.id, machineId: m.id, machine: m.name || '', spotId: sp.id, spot: sp.name, mode: ungraded === 'mic' ? 'mic' : 'sensor', sr: Math.round(sr), fsG,
      scale: out.scale, rpm: out.rpm || null, rpmSource: out.rpmSource || 'none', overall: out.overall, units: 'sample x fsG = acceleration in g',
      input: extra.input, dir: extra.dir || null, mount: extra.mount || null, notRunning: !!extra.notRunning };
    if (extra.ungraded) meta.ungraded = extra.ungraded;
    askPersist();
    let saved = false;
    try { await S.blobs.put(key, new Blob([AceVib.toWav(pick.x, Math.round(sr), meta)], { type: 'audio/wav' })); extra.wav = key; saved = true; }
    catch (e) { extra.recWarn = "The recording wasn't saved on this phone, so only the reading was kept."; }   // no file store or it is full: the reading still counts
    if (!saved && (old || oldPrev)) extra.prevWav = old || oldPrev;   // the old recording stays findable (and is removed with the route)
    // Look the records up again: the save took a moment.
    s = site(); run = getRun(p.runId, s); m = S.machine(p.mId);
    if (!run || !m) { if (saved) { try { await S.blobs.del(key); } catch (e) { /* gone */ } } return; }
    const it2 = item(run, m.id, true);
    // A Vibration value typed before the first recording is a meter value: it moves to this spot's meter reading (or the notes
    // when that is already filled), never lost.
    let moved = '';
    if (!hasVib(it2, m) && has(it2.readings.Vibration)) {
      const typed = String(it2.readings.Vibration).trim(), ptm = pointFor(it2, m, sp.id, true), n = parseFloat(typed.replace(',', '.'));
      if (!(ptm.meter && has(ptm.meter.val)) && isFinite(n) && n >= 0) {
        ptm.meter = { val: n, unit: 'in/s', tool: (ptm.meter && ptm.meter.tool) || setup(s).meterTool || METER_DEF, point: ptm.meter && ptm.meter.point != null ? ptm.meter.point : (multi ? sp.name : (r.meterPoint || '')) };
        moved = 'The ' + typed + ' in/s you typed is now the meter reading.';
      } else {
        it2.notes = (it2.notes ? it2.notes.replace(/\s+$/, '') + ' ' : '') + 'Typed vibration: ' + typed + ' in/s.';
        moved = 'The ' + typed + ' in/s you typed is kept in the notes.';
      }
      delete it2.readings.Vibration;
    }
    const pt = pointFor(it2, m, sp.id, true);
    pt.vib = Object.assign(extra, out);
    mirror(it2, m);
    if (notRunning) {
      if (it2.status !== 'NC' || !it2.ncReason) it2.ncReason = 'Not running';
      it2.status = 'NC'; it2.auto = false; it2.picked = true; delete it2.autoSet; it2.t = t;
      if (techStopped) it2.saidStopped = true;
    } else applyAuto(run, it2);
    syncLog(run, m, it2);
    if (saved) {
      const gone = [old, oldPrev].filter(k => k && k !== key);
      for (const k of gone) { try { await S.blobs.del(k); } catch (e) { /* already gone */ } }
      forgetExported(gone);
    }
    // On the walk: a reading from the sensor stays on its spot so its meter value can be typed beside it ("Meter at <spot>"); the
    // walk moves on to the next spot once the meter is typed, Record 10 s is tapped again or another spot is tapped. A meter value
    // typed before recording moves it on at once. A phone-mic reading, or a stopped machine, stays where it is (no "Next").
    // A meter value still being typed for this spot (the box has focus) is not finished: the walk waits on the spot, and moves on
    // once the box is left, as after any reading.
    const typingHere = (() => { const a = document.activeElement, card = a && main.contains(a) && a.dataset && a.dataset.meter && a.closest('.rt-meter');
      return !!card && card.dataset.mid === m.id && card.dataset.spot === String(sp.id); })();
    const rec = recorded(pt.vib), meterIn = !!(pt.meter && has(pt.meter.val)) && !typingHere;
    const nextId = nextSpot(it2, m, sp.id), next = multi && rec && !notRunning && nextId !== sp.id ? spots.find(x => x.id === nextId) : null;
    const here = st.view === 'walk' && st.mId === m.id && st.runId === run.id;
    let goNow = false;
    if (here) {
      if (next && meterIn) { setAfter(run, null); st.spot = nextId; goNow = true; }
      else { st.spot = sp.id; setAfter(run, rec && !notRunning && multi ? { mId: m.id, spotId: sp.id } : null); }
      refresh();
    }
    const lv = pt.vib.level5, where = multi ? sp.name + ': ' : '';
    const then = !next ? '' : goNow ? ' Next: ' + next.name + '.' : ' Type its meter reading, or tap Record 10 s for ' + next.name + '.';
    U.toast((notRunning ? 'Marked Not checked: not running. The recording is kept.'
      : NOT_SENSOR[pt.vib.ungraded] ? where + (pt.vib.ungraded === 'mic' ? 'Not graded: phone mic. Plug in the sensor and record again.' : "Not graded: the sensor channels don't match. Check the plug and record again.")
      : !lv ? where + 'Saved, not graded.'
      : where + 'Vibration ' + out.overall.toFixed(3) + ' in/s rms, grade ' + WORD[lv] + '.') + (moved ? ' ' + moved : '') + (here ? then : ''), moved ? 6000 : undefined);
    checkStorage();
    // The tech tapped a status before this reading and the readings now point worse: ask once. A status tapped after a reading is
    // never questioned (the tech's call stands while alarm limits are being set).
    // Every question waits until the tech leaves a box being typed in (askWhenFree).
    const rid = run.id, mid = m.id;
    if (!notRunning && it2.picked && it2.status && it2.status !== 'NC') {
      const auto = autoStatus(run, it2);
      if (auto && RANK[auto] > RANK[it2.status] && RANK[auto] > RANK[it2.kept || '']) askWhenFree(() => askChange(rid, mid, auto));
    }
    else if (!notRunning && graded(pt.vib) && it2.status === 'NC') {
      // Said stopped and this reads GOOD or OKAY: most likely picked up from nearby machines. Ask "It's stopped / It's running".
      if (lv >= 1 && lv <= 2 && saidStopped(it2)) { const sid = sp.id; askWhenFree(() => askStopNow(rid, mid, sid, t)); }
      // Marked Not checked, and this reading says it runs: offer the status once.
      else if (it2.picked && !it2.ncAsked) askWhenFree(() => askRunNow(rid, mid, lv));
    }
    return out;
  }

  // Bundle one run for the office: site basics, its machines, the run and its photos.
  async function bundleRun(s, run) {
    const ids = new Set(run.items.map(i => i.machineId)), photos = {};
    for (const k of run.items.flatMap(i => i.photos || [])) { try { const b = await S.blobs.get(k); if (b) photos[k] = await toDataURL(b); } catch (e) { /* missing photo: skip */ } }
    const recordings = {};
    const wavs = new Set(); run.items.forEach(i => [i.vib].concat(Array.isArray(i.points) ? i.points.map(p => p && p.vib) : []).forEach(v => { if (v && typeof v.wav === 'string' && v.wav) wavs.add(v.wav); }));
    for (const k of wavs) { try { const b = await S.blobs.get(k); if (b) recordings[k] = await toDataURL(b); } catch (e) { /* missing recording: skip */ } }
    return { schema: 'ace-route-run/1', recordings, exported: new Date().toISOString(),
      site: { id: s.id, name: s.name || '', customer: s.customer || '', address: s.address || '' },
      machines: s.machines.filter(m => ids.has(m.id)).map(m => { const c = clone(m); delete c.log; delete c.spots; delete c.map; delete c.cost; return c; }),
      run: clone(run), photos };
  }
  async function exportRun(run, password) {
    const s = site();
    const file = await RouteCrypto.encryptFile(await bundleRun(s, run), password);
    await saveFile(new Blob([JSON.stringify(file)], { type: 'application/json' }), `${slug(S.siteLabel(s))}_${dayStr(run.finished || run.started)}.ace-route.json`);
    return file;
  }
  function addRouteLogs(run, s) {
    run.items.forEach(it => {
      if (!it.status || it.auto) return;
      const m = s.machines.find(x => x.id === it.machineId); if (!m) return;
      if (m.log.some(e => e.tool === 'route' && e.data && e.data.runId === run.id)) return;
      const e = { t: it.t || run.finished || run.started, tool: 'route', status: it.status, text: logText(run, it), data: Object.assign({ runId: run.id }, routeSensorData(it)) }, lv = entryLevel(it);
      if (lv) e.level = lv;
      m.log.push(e); m.log.sort((a, b) => a.t - b.t);
    });
  }
  async function importBundle(b) {
    let s = S.site(b.site.id);
    if (!s) s = S.addSite({ id: b.site.id, name: b.site.name || 'Imported site', customer: b.site.customer || '', address: b.site.address || '' });
    else S.setCurrentSite(s.id);
    (b.machines || []).forEach(bm => { if (!S.machine(bm.id)) { const m = clone(bm); m.log = []; S.addMachine(s.id, m); } });
    ensureRuns(s);
    const old = s.routes.findIndex(r => r.id === b.run.id);
    let was = null;
    if (old >= 0) {
      if (!(await U.confirm('Replace this route?', 'This phone already has "' + s.routes[old].name + '". Replace it with the copy in the file?', 'Replace'))) return null;
      was = s.routes.splice(old, 1)[0];
    }
    const written = [];   // every photo and recording key this copy writes
    const run = clone(b.run); if (!run.finished) run.finished = Date.now();
    if (!Array.isArray(run.items)) run.items = [];
    run.items = run.items.filter(it => it && typeof it === 'object');
    // Photos get fresh keys of this page's own form (photo:<run>:<machine>:<n>), so a file can never overwrite another stored picture.
    const files = b.photos && typeof b.photos === 'object' ? b.photos : {};
    let pn = 0;
    for (const it of run.items) {
      const keep = [], caps = {};
      for (const k of Array.isArray(it.photos) ? it.photos : []) {
        const u = typeof k === 'string' && Object.prototype.hasOwnProperty.call(files, k) ? files[k] : null;
        if (typeof u !== 'string' || !/^data:image\/(jpeg|png|webp|gif);base64,/.test(u)) continue;
        const key = `photo:${run.id}:${it.machineId}:${++pn}`;
        try { await S.blobs.put(key, fromDataURL(u)); keep.push(key); written.push(key); if (it.captions && typeof it.captions[k] === 'string') caps[key] = it.captions[k]; } catch (e) { /* no file store on this phone */ }
      }
      it.photos = keep; if (it.captions || Object.keys(caps).length) it.captions = caps;
      // Recordings come back under this page's own key form too: vib:<run>:<machine>:<spot>:<t> for a spot's reading,
      // vib:<run>:<machine> for a route saved before spots. A file's own keys are never used as they are.
      const recs = b.recordings && typeof b.recordings === 'object' ? b.recordings : {}, newKey = {};
      const putRec = async (v, key) => {
        const u = typeof v.wav === 'string' && Object.prototype.hasOwnProperty.call(recs, v.wav) ? recs[v.wav] : null;
        let kept = false;
        if (typeof u === 'string' && /^data:audio\/(wav|x-wav|wave);base64,/.test(u)) { try { await S.blobs.put(key, fromDataURL(u)); newKey[v.wav] = key; v.wav = key; kept = true; written.push(key); } catch (e) { /* no file store */ } }
        if (!kept) delete v.wav;
        delete v.prevWav;   // an old recording kept after a failed save is not in the file
      };
      if (it.points != null) {
        it.points = (Array.isArray(it.points) ? it.points : []).filter(p => p && typeof p === 'object');
        let pn2 = 0;
        for (const p of it.points) {
          p.spotId = String(p.spotId == null ? 'main' : p.spotId); p.spot = String(p.spot == null ? 'Spot' : p.spot);
          if (p.vib != null && typeof p.vib !== 'object') delete p.vib;
          if (p.meter != null && typeof p.meter !== 'object') delete p.meter;
          if (p.vib) await putRec(p.vib, `vib:${run.id}:${safeId(it.machineId)}:${safeId(p.spotId)}:${Number(p.vib.t) > 0 ? Math.round(Number(p.vib.t)) : 'f' + (++pn2)}`);
        }
        if (it.vib && typeof it.vib === 'object') { const k = typeof it.vib.wav === 'string' ? it.vib.wav : null; if (k && newKey[k]) it.vib.wav = newKey[k]; else delete it.vib.wav; delete it.vib.prevWav; }
      } else if (it.vib && typeof it.vib === 'object') await putRec(it.vib, `vib:${run.id}:${it.machineId}`);
    }
    // Replacing a route on this phone: the old copy goes the way a deleted route does (its history lines, photos and recordings),
    // except the files the new copy now keeps under the same keys.
    if (was) s.machines.forEach(m => { m.log = (m.log || []).filter(e => !(e.tool === 'route' && e.data && e.data.runId === was.id)); });
    s.routes.push(run);
    addRouteLogs(run, s);
    // Graded on this phone's machines (their HP may differ from the phone the file came from).
    new Set(run.items.map(i => i.machineId)).forEach(id => { const m = s.machines.find(x => x.id === id); if (m) regrade(s, m); });
    save();
    const keepKeys = new Set(written), oldKeys = was ? (was.items || []).flatMap(i => (i && Array.isArray(i.photos) ? i.photos : [])).concat(runRecKeys(was)).filter(k => typeof k === 'string' && !keepKeys.has(k)) : [];
    for (const k of oldKeys) { try { await S.blobs.del(k); } catch (e) { /* already gone */ } }
    // Keep rule: a key written now holds the file's copy, not one that went out in a data download, and a removed one is gone.
    forgetExported(written.concat(oldKeys));
    return run;
  }
  // Files saved by the old PM Route app (schema pm-route/1).
  const OLD_TYPES = { 'Motor': 'motor', 'Pump': 'frame_pump', 'Fan / Blower': 'dd_fan', 'Gearbox': 'gear', 'Compressor': 'comp' };
  async function importLegacy(d) {
    const r = d.route || {};
    const s = S.addSite({ name: r.site || r.customer || 'Imported route', customer: r.customer || '' });
    const checks = (d.checks || []).map(c => mkCheck({ label: c.label, unit: c.unit || '', type: c.type || 'number', warn: c.warn || '', alert: c.alert || '', dir: c.dir || 'high' }));
    s.routeSetup = { checks: clone(checks), vibFsG: Number(r.vibFsG) || 115.6 };
    const t0 = Date.parse(r.date) || Date.now();
    const run = { id: S.uid(), name: r.runLabel || r.routeName || 'Imported route', started: t0, finished: t0, by: r.tech || '', summary: d.summary || '', checks, items: [], at: null };
    let pn = 0;
    for (const [i, a] of (d.assets || []).entries()) {
      const np = a.nameplate || {}, num = v => { const x = parseFloat(v); return isFinite(x) && x > 0 ? x : undefined; };
      const f = { name: a.name || a.tag || 'Machine', tag: a.tag || '', type: OLD_TYPES[a.type] || 'motor', location: a.location || '', hp: num(np.hp), rpm: num(np.rpm), volts: num(np.volts),
        route: { crit: a.criticality || 'C', spare: a.spare || 'unknown', mfr: np.mfr || '', model: np.model || '', serial: np.serial || '', info: np.info || '', order: i } };
      Object.keys(f).forEach(k => f[k] === undefined && delete f[k]);
      const m = S.addMachine(s.id, f), res = a.result || {};
      if (!res.status) continue;
      const readings = {}; (d.checks || []).forEach(c => { if (has((res.values || {})[c.id])) readings[c.label] = res.values[c.id]; });
      const it = { machineId: m.id, status: res.status, ncReason: res.ncReason || '', notes: res.notes || '', action: res.action || '', readings, photos: [], captions: {}, t: t0 };
      if (res.vib) it.vib = res.vib;
      for (const ph of res.photos || []) { const key = `photo:${run.id}:${m.id}:${++pn}`; try { await S.blobs.put(key, fromDataURL(ph.data)); it.photos.push(key); if (ph.caption) it.captions[key] = ph.caption; } catch (e) { /* skip */ } }
      run.items.push(it);
    }
    ensureRuns(s).push(run); addRouteLogs(run, s); save();
    return run;
  }
  async function importObject(d, getPassword) {
    if (RouteCrypto.isEncryptedFile(d)) {
      const pw = await getPassword(); if (!pw) return null;
      d = await RouteCrypto.decryptFile(d, pw);
    }
    if (d && d.schema === 'ace-route-run/1' && d.site && d.run) return importBundle(d);
    if (d && d.schema === 'pm-route/1' && Array.isArray(d.assets)) return importLegacy(d);
    throw new Error('This is not an Ace route file.');
  }
  function exportCsv(run) {
    // A cell a spreadsheet would run as a formula (starts with = + - @, tab or return) gets a leading ' so it stays text. Plain numbers stay numbers.
    const s = site(), q = v => { v = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+(\.\d+)?$/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    // One row per machine; a machine with several spots gets one row per spot, each with that spot's sensor and meter readings.
    const list = walkList(s, run).filter(m => !run.finished || item(run, m.id));
    const multiOf = (m, it) => it && spotsFor(m, it).length > 1 && ptsOf(it, m).length > 0;
    const pts = list.flatMap(m => ptsOf(item(run, m.id), m));
    const checks = run.checks || [], anyVib = pts.some(p => p.vib), anyMeter = pts.some(p => p.meter && has(p.meter.val)), anySpot = list.some(m => multiOf(m, item(run, m.id)));
    // Sensor and handheld meter side by side: the sensor's overall, then the meter's, each in its own columns.
    const VIBH = ['Vibration grade', 'Sensor overall (in/s rms)', 'Sensor taken at (UTC)', 'Sensor direction', 'Sensor mounting', 'Sensor channel used', 'Vibration largest peak (Hz)', 'Vibration 1x (Hz)', 'Vibration 2x / 1x', 'Vibration recording'];
    const head = ['Machine', 'Tag', 'Type', 'Location', 'Criticality', 'Spare', 'Status', 'Not checked reason', ...checks.map(c => c.label + (c.unit ? ` (${c.unit})` : '')), 'Notes', 'Recommended action',
      ...(anySpot ? ['Spot'] : []), ...(anyVib ? VIBH : []), ...(anyMeter ? ['Meter reading (in/s)', 'Meter', 'Meter point'] : [])];
    const vibCols = (v, m) => [v.notRunning ? 'Not graded (not running)' : !graded(v) ? 'Not graded' : WORD[vibLevel(v.overall, v.twoXoverOneX, m)] || '', v.overall, v.t ? new Date(v.t).toISOString() : '', v.dir || '', v.mount || '',
      v.input ? v.input.used : (v.scale || ''), v.peakHz, v.oneXHz, v.twoXoverOneX, v.file];
    const rows = list.flatMap(m => {
      const it = item(run, m.id) || { readings: {} }, r = rinfo(m), multi = multiOf(m, it);
      const each = multi ? ptsOf(it, m) : [{ spot: '', vib: it.vib, meter: it.meter }];
      return each.map(p => {
        const mt = p.meter || {}, v = p.vib && typeof p.vib === 'object' ? p.vib : null;
        return [m.name, m.tag, typeName(m.type), m.location, critOf(m), r.spare || 'unknown', LABEL[it.status] || 'Not done', it.status === 'NC' ? it.ncReason : '',
          ...checks.map(c => c.label === 'Vibration' && multi ? (v && graded(v) ? Number(v.overall).toFixed(3) : '') : it.readings[c.label]), it.notes, it.action,
          ...(anySpot ? [multi ? p.spot : ''] : []), ...(anyVib ? (v ? vibCols(v, m) : VIBH.map(() => '')) : []),
          ...(anyMeter ? [has(mt.val) ? mt.val : '', has(mt.val) ? mt.tool || '' : '', has(mt.val) ? mt.point || '' : ''] : [])];
      });
    });
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
    return saveFile(new Blob([csv], { type: 'text/csv' }), `${slug(S.siteLabel(s))}_${dayStr(run.finished || run.started)}_readings.csv`);
  }

  // ---------- events ----------
  let pendingVib = null, photoTarget = null;
  // Next, Back and Review and finish share one spot on the bar: the second tap of a gloved double tap (the browser counts it in the
  // click's detail; a real tap within 0.6 s of the last move counts too) is not a second move.
  let navT = 0;
  const navTooSoon = e => { const now = Date.now(), soon = (e && e.detail > 1) || (e && e.isTrusted && now - navT < 600); if (!soon) navT = now; return !!soon; };
  // Said when leaving a machine whose spots aren't all recorded: "Fan: 2 of 4 spots recorded."
  const leftSay = (run, m) => { const l = run && m && spotsLeft(run, m); return l ? (m.name || m.tag || 'Machine') + ': ' + l.done + ' of ' + l.total + ' spots recorded.' : ''; };
  async function onClick(e) {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const act = b.dataset.act, s = site(), run = getRun(st.runId, s) || activeRun(s);
    const m = st.mId ? S.machine(st.mId) : null;
    switch (act) {
      case 'start': startSheet(); break;
      case 'resume': { const r = activeRun(s); if (!r) break; st.view = 'walk'; st.runId = r.id; st.mId = r.at || null; render(); window.scrollTo(0, 0); break; }
      case 'review': {
        if (st.view === 'walk' && navTooSoon(e)) break;   // a gloved double tap on Next can land on Review and finish
        const r = st.view === 'walk' ? getRun(st.runId, s) : activeRun(s); if (!r) break;
        const left = st.view === 'walk' && m ? leftSay(r, m) : '';
        setAfter(r, null); st.view = 'summary'; st.runId = r.id; render(); window.scrollTo(0, 0); if (left) U.toast(left, 4000); break;
      }
      case 'home': st.view = 'home'; render(); window.scrollTo(0, 0); break;
      case 'delete-run': {
        const r = st.view === 'summary' ? getRun(st.runId, s) : activeRun(s); if (!r) break;
        if (await askDeleteRun(r)) { await deleteRun(r); st.view = 'home'; render(); U.toast('Route deleted'); }
        break;
      }
      case 'add-machine': { const nm = await machineSheet(null); if (nm) { render(); U.toast(nm.name + ' added'); } break; }
      case 'edit-machine': {
        const em = S.machine(b.dataset.id); if (!em) break;
        // On the walk the card comes back on the spot it was on (or, right after a reading there, the one Record 10 s goes to next),
        // never on a recorded spot that would make the next Record ask to Replace.
        const walk = st.view === 'walk' && st.mId === em.id && run ? { spot: st.spot, after: st.after, runId: run.id } : null;
        const saved = await machineSheet(em);
        if (walk && st.view === 'walk' && st.mId === em.id) {
          const r2 = getRun(walk.runId, site()), m2 = S.machine(em.id), it2 = r2 && m2 && item(r2, m2.id);
          if (r2 && m2) {
            const ids = spotsFor(m2, it2).map(x => x.id);
            st.spot = ids.includes(walk.spot) ? walk.spot : null;
            if (st.spot && walk.after && walk.after.mId === m2.id && walk.after.spotId === st.spot) setAfter(r2, walk.after);   // still waiting for its meter
            else { const p0 = st.spot && it2 ? pointFor(it2, m2, st.spot, false) : null; if (p0 && recorded(p0.vib)) st.spot = null; setAfter(r2, null); }
          }
        }
        if (saved || walk) render();
        break;
      }
      case 'up': {
        const full = ordered(s), vis = walkList(s, activeRun(s)), i = vis.findIndex(x => x.id === b.dataset.id);
        if (i > 0) {
          const a = full.indexOf(vis[i - 1]), c = full.indexOf(vis[i]); [full[a], full[c]] = [full[c], full[a]];
          full.forEach((x, k) => { x.route = Object.assign(x.route || {}, { order: k }); }); save(); render();
        }
        break;
      }
      case 'add-preset': { const p = PRESETS.find(x => x.label === b.dataset.label); if (p) { setup(s).checks.push(mkCheck(p)); save(); render(); U.toast(p.label + ' added'); } break; }
      case 'add-custom': checkSheet(null); break;
      case 'edit-check': { const c = setup(s).checks.find(x => x.id === b.dataset.id); if (c) checkSheet(c); break; }
      case 'del-check': {
        const set = setup(s), c = set.checks.find(x => x.id === b.dataset.id);
        if (c && await U.confirm('Remove ' + c.label + '?', 'Past routes keep their readings.', 'Remove')) { set.checks = set.checks.filter(x => x !== c); save(); render(); }
        break;
      }
      case 'open-run': st.view = 'summary'; st.runId = b.dataset.id; render(); window.scrollTo(0, 0); break;
      case 'import': importIn.click(); break;
      case 'help': helpSheet(); break;
      case 'status': if (run && m) { const it = setStatus(run, m, b.dataset.s); if (hasVib(it, m)) render(); else paintStatus(run, m); } break;
      case 'spot': if (run && m) { st.spot = b.dataset.spot; setAfter(run, null); if (saveT) save(); render(); const c = main.querySelector(`[data-act="spot"][aria-pressed="true"]`); if (c && c.focus) c.focus(); } break;
      case 'next': case 'prev': {
        if (!run || navTooSoon(e)) break;   // a gloved double tap moves one machine, not two
        const list = walkList(s, run), i = list.findIndex(x => x.id === st.mId), j = i + (act === 'next' ? 1 : -1);
        if (list[j]) {
          const left = m ? leftSay(run, m) : '';
          if (saveT) save(); setAfter(run, null); st.mId = list[j].id; st.spot = null; render(); window.scrollTo(0, 0);
          if (left) U.toast(left, 4000);
        }
        break;
      }
      case 'list': if (run) listSheet(run); break;
      case 'photo': if (run && m) { photoTarget = { runId: run.id, mId: m.id }; photoIn.click(); } break;
      case 'photo-del': {
        const it = run && m && item(run, m.id);
        if (it && await U.confirm('Remove this photo?', '', 'Remove')) {
          it.photos = it.photos.filter(k => k !== b.dataset.key); if (it.captions) delete it.captions[b.dataset.key]; save();
          try { await S.blobs.del(b.dataset.key); } catch (er) { /* ignore */ }
          drawThumbs(run, m);
        }
        break;
      }
      case 'vib': if (run && m) vibSheet(run, m); break;
      case 'rec10': if (run && m) {
        // A box still being typed in is finished first (the meter value saved to its own spot), as leaving it would.
        const a = document.activeElement;
        if (a && main.contains(a) && typingIn()) { if (a.dataset && a.dataset.meter) onField({ target: a }, true); a.blur(); }
        // Right after a reading, Record 10 s moves on to the next spot and records there (the meter value was skipped).
        const it = item(run, m.id);
        if (it && st.after && st.after.mId === m.id) { const to = recSpot(run, m, it); setAfter(run, null); if (to.id !== st.spot) { st.spot = to.id; render(); } }
        vibSheet(run, m, { record: true });
      } break;
      case 'pf': if (run && m) {
        setReading(run, m, b.dataset.label, b.dataset.v, true);
        main.querySelectorAll('[data-act="pf"]').forEach(x => { if (x.dataset.label === b.dataset.label) x.setAttribute('aria-pressed', String(x.dataset.v === b.dataset.v)); });
      } break;
      case 'vib-del': {
        const it = run && m && item(run, m.id); if (!it) break;
        const sp = selSpot(it, m), multi = spotsFor(m, it).length > 1;
        if (await U.confirm('Remove this recording?', 'The vibration reading' + (multi ? ' at ' + sp.name : '') + ' is cleared too. The meter reading stays.', 'Remove')) {
          const r2 = getRun(run.id, site()), m2 = S.machine(m.id), it2 = r2 && m2 && item(r2, m2.id); if (!it2) break;
          const pt = pointFor(it2, m2, sp.id, true), v = pt.vib && typeof pt.vib === 'object' ? pt.vib : null;
          const ks = v ? [v.wav, v.prevWav].filter(k => typeof k === 'string' && k) : [];
          delete pt.vib;
          if (!pt.meter) it2.points = it2.points.filter(x => x !== pt);
          mirror(it2, m2);
          if (!hasVib(it2, m2)) { delete it2.readings.Vibration; delete it2.vib; }
          applyAuto(r2, it2); syncLog(r2, m2, it2); st.spot = sp.id; setAfter(r2, null); render();   // Record 10 s now records this spot again
          for (const k of ks) { try { await S.blobs.del(k); } catch (e) { /* already gone */ } }
          forgetExported(ks);
        }
        break;
      }
      case 'goto': if (run && !run.finished) { setAfter(run, null); st.view = 'walk'; st.mId = b.dataset.id; st.spot = null; render(); window.scrollTo(0, 0); } else window.location.href = U.machineUrl(b.dataset.id); break;
      case 'finish': {
        const r = getRun(st.runId, s); if (!r) break;
        const todo = walkList(s, r).filter(x => !(item(r, x.id) || {}).status).length;
        if (todo && !(await U.confirm('Finish with ' + todo + ' not done?', (todo > 1 ? 'They will be' : 'It will be') + ' listed as not checked.', 'Finish'))) break;
        finishRun(r); render(); window.scrollTo(0, 0); U.toast('Route finished');
        break;
      }
      case 'reopen': {
        const r = getRun(st.runId, s); if (!r) break;
        if (activeRun(s)) { U.toast('Finish or delete the open route first'); break; }
        r.items = r.items.filter(i => !i.auto); r.finished = null; save(); st.view = 'walk'; st.mId = null; render(); break;
      }
      case 'export': {
        const r = getRun(st.runId, s); if (!r) break;
        const pw = await askPassword({ title: 'Protect the route file', text: 'Anyone with the file and this password can open it. Give the password by phone or text, never in the same email as the file.', ok: 'Save protected file', confirm: true });
        if (!pw) break;
        try { await exportRun(r, pw); U.toast('Protected route file saved'); } catch (er) { U.toast('Could not save the file: ' + er.message, 5000); }
        break;
      }
      case 'csv': {
        const r = getRun(st.runId, s); if (!r) break;
        if (await U.confirm('Export a spreadsheet?', 'Spreadsheets are not password protected. Share them only through Ace email or your own company systems.', 'Export')) exportCsv(r);
        break;
      }
    }
  }
  main.addEventListener('click', onClick);
  main.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) { e.preventDefault(); onClick(e); } });
  function onField(e, final) {
    const el = e.target, s = site();
    if (el.dataset.bright != null) { try { localStorage.setItem(BRIGHT, el.checked ? '1' : '0'); } catch (er) { /* not kept */ } paintBright(); return; }
    if (el.dataset.setup === 'everyDays') {
      const set = setup(s), n = Math.round(Number(el.value));
      if (n > 0 && n <= 730) set.everyDays = n; else delete set.everyDays;
      save(); if (final) render();
      return;
    }
    if (el.dataset.run === 'summary') {
      const r = getRun(st.runId, s); if (!r) return;
      r.summary = el.value; final ? save() : saveSoon();
      const a = main.querySelector('[data-ace-mail]');
      if (a) { const fl = walkList(s, r).map(m => ({ m, it: item(r, m.id) })).filter(x => x.it && x.it.status).map(x => Object.assign(x, { ov: RG.overOf(x.it, x.m) }))
        .filter(x => x.it.status === 'WATCH' || x.it.status === 'ALERT' || x.ov);
        fl.sort((x, y) => RANK[y.it.status] - RANK[x.it.status]); a.setAttribute('href', mailHref(s, r, fl)); }
      return;
    }
    if (st.view !== 'walk') return;
    const run = getRun(st.runId, s), m = st.mId && S.machine(st.mId); if (!run || !m) return;
    if (el.dataset.cap) { const it = item(run, m.id, true); it.captions = it.captions || {}; it.captions[el.dataset.cap] = el.value; final ? save() : saveSoon(); return; }
    if (el.dataset.f === 'ncReason') {
      // Why not checked: only "Not running" can mark the readings as taken while stopped, and only on the tech's yes.
      const it = item(run, m.id, true), before = it.ncReason; it.ncReason = el.value;
      if (it.status !== 'NC') { final ? save() : saveSoon(); return; }
      let redo = false;
      if (!isStoppedWhy(it.ncReason)) { dropStopAsk(); redo = markStopped(it, m, false); }
      syncLog(run, m, it, !final && !redo);
      if (redo) refresh(); else paintStatus(run, m);
      if (final && isStoppedWhy(it.ncReason) && !isStoppedWhy(before) && gradedCount(it, m) && !stopAsk) askStopped(run.id, m.id);
      return;
    }
    if (el.dataset.f) { const it = item(run, m.id, true); it[el.dataset.f] = el.value; if (it.status) syncLog(run, m, it, !final); else final ? save() : saveSoon(); return; }
    if (el.dataset.rd != null) setReading(run, m, el.dataset.rd, el.value, final);
    if (el.dataset.meter) {
      // The meter box belongs to the spot (and machine) it was drawn for, whatever is picked by the time it is saved, so a value is
      // never split across spots. A half-typed value ("0.", ".") waits until it is complete or the box is left.
      const card = el.closest('.rt-meter') || main.querySelector('.rt-meter'); if (!card) return;
      const mm = S.machine(card.dataset.mid) || m, it = item(run, mm.id, true), k = el.dataset.meter, spotId = card.dataset.spot || selSpot(it, mm).id;
      const multi = spotsFor(mm, it).length > 1;
      const val = k => (card.querySelector(`[data-meter="${k}"]`) || { value: '' }).value.trim();
      const pv = pointFor(it, mm, spotId, false), was = pv && pv.meter && has(pv.meter.val) ? pv.meter.val : null;
      const n = meterNum(val('val'), final);
      if (n === undefined && k === 'val') return;
      const pt = pv || pointFor(it, mm, spotId, true);
      pt.meter = { val: n === undefined ? was : n, unit: 'in/s', tool: val('tool'), point: val('point') };
      if (!has(pt.meter.val) && !pt.vib) it.points = it.points.filter(x => x !== pt);   // nothing left on that spot
      mirror(it, mm);
      if (k === 'tool' && final) setup(s).meterTool = pt.meter.tool || METER_DEF;
      if (k === 'point' && final && !multi) mm.route = Object.assign(mm.route || {}, { meterPoint: pt.meter.point });
      if (final) {
        const side = main.querySelector('[data-side]'); if (side && st.spot === spotId) side.innerHTML = sideHtml(pt);
        const chip = main.querySelector(`[data-act="spot"][data-spot="${CSS_ESC(spotId)}"] small`); if (chip) chip.innerHTML = chipLine(mm, pt);
      }
      if (it.status) syncLog(run, mm, it, !final); else final ? save() : saveSoon();
      // The meter value for the spot just recorded: now the walk moves on to the next spot.
      if (final && k === 'val' && has(pt.meter.val) && st.after && st.after.mId === mm.id && st.after.spotId === spotId) {
        st.spot = nextSpot(it, mm, spotId); setAfter(run, null); st.stale = true; redrawSoon();
      }
    }
  }
  // A meter value as typed: a number once it is complete. undefined while half typed ("0.", "."), so nothing is saved yet; when
  // the box is left (final) "0." counts as 0 and anything else that isn't a number clears it.
  const METER_OK = /^(\d+([.,]\d+)?|[.,]\d+)$/;
  function meterNum(raw, final) {
    raw = String(raw || '').trim();
    if (raw === '') return final ? null : undefined;
    if (METER_OK.test(raw)) return parseFloat(raw.replace(',', '.'));
    if (final && /^\d+[.,]$/.test(raw)) return parseFloat(raw);
    return final ? null : undefined;
  }
  const CSS_ESC = v => (window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'));
  // A typed or tapped reading: stored, the status follows it unless the tech has tapped one, and the "Last" line updates.
  function setReading(run, m, label, value, final) {
    const s = site(), it = item(run, m.id, true), c = (run.checks || []).find(x => x.label === label);
    if (has(value) && String(value).trim() !== '') it.readings[label] = String(value).trim(); else delete it.readings[label];
    applyAuto(run, it);
    const last = [...main.querySelectorAll('[data-last]')].find(x => x.dataset.last === label), p = prevOf(s, run, m.id);
    if (last && c) last.innerHTML = lastHtml(c, it.readings[label], p ? (p.it.readings || {})[label] : undefined, m);
    syncLog(run, m, it, !final);
    paintStatus(run, m);
  }
  main.addEventListener('input', e => onField(e, false));
  main.addEventListener('change', e => onField(e, true));
  // Enter (Go / Done on the phone's number pad) in the meter box finishes it: the keyboard closes and the value is saved.
  main.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-meter="val"]')) { e.preventDefault(); e.target.blur(); } });

  photoIn.addEventListener('change', async () => {
    const files = [...photoIn.files]; photoIn.value = ''; const t = photoTarget; photoTarget = null;
    if (!files.length || !t) return;
    const run = getRun(t.runId), m = S.machine(t.mId); if (run && m) { U.toast('Adding photo...'); await addPhotos(run, m, files); }
  });
  wavIn.addEventListener('change', async () => {
    const f = wavIn.files[0]; wavIn.value = ''; const p = pendingVib; pendingVib = null;
    if (!f || !p) return;
    try { await addVibration(p, f); } catch (er) { U.toast('Vibration: ' + er.message, 6000); }
  });
  importIn.addEventListener('change', async () => {
    const f = importIn.files[0]; importIn.value = ''; if (!f) return;
    if (f.size > 60 * 1024 * 1024) { U.toast('That file is too big to be an Ace route file.', 5000); return; }
    try {
      const d = JSON.parse(await readText(f));
      const run = await importObject(d, () => askPassword({ title: 'Password for this file', text: 'This route file is password protected.', ok: 'Open file', confirm: false }));
      if (run) { st.view = 'summary'; st.runId = run.id; render(); U.toast('Opened ' + (f.name || 'route file')); }
    } catch (er) { U.toast('Could not open the file: ' + er.message, 5000); }
  });
  window.addEventListener('ace:site', () => { st.view = 'home'; st.runId = null; st.mId = null; render(); });
  // A change from another tab (an HP set on the vibration check or the hub, say): readings graded on other limits are graded again.
  S.on((d, src) => { if (src === 'remote') { regradeStale(site()); refresh(); } });

  // ---------- boot ----------
  function boot() {
    paintBright();
    try { regradeStale(site()); } catch (e) { /* never stops the page opening */ }
    const q = new URLSearchParams(location.search), mid = q.get('m');
    if (mid) {
      const f = S.find(mid);
      if (f.machine) {
        if (f.site.id !== site().id) S.setCurrentSite(f.site.id);
        const run = activeRun(site());
        if (run) { item(run, mid, true); save(); st.view = 'walk'; st.runId = run.id; st.mId = mid; }
        else { render(); startAtSheet(f.machine); return; }   // never start a route without asking
      } else U.toast('That machine is not on this phone');
    } else if (q.get('run') && getRun(q.get('run'))) { st.view = 'summary'; st.runId = q.get('run'); }
    else {
      // An open route opens straight on the machine you were at, after a reload or the phone sleeping and dropping the page.
      const run = activeRun(site()), list = run ? walkList(site(), run) : [];
      if (run && list.length) {
        st.view = 'walk'; st.runId = run.id; st.mId = run.at && list.some(x => x.id === run.at) ? run.at : null;
        // Reloaded while waiting on a spot's meter value: back on that spot.
        if (st.mId && run.atSpot) { st.spot = String(run.atSpot); st.after = { mId: st.mId, spotId: st.spot }; }
        render(); const i = list.findIndex(x => x.id === st.mId);
        U.toast('Back on ' + run.name + (i >= 0 ? ': machine ' + (i + 1) + ' of ' + list.length : ''), 3000);
        return;
      }
    }
    render();
  }
  // ?m= with no open route: ask before starting one (a tap on "PM route" from the machine page or site map may only mean "show me").
  function startAtSheet(m) {
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* old browsers: the question shows again on reload */ }
    const sh = U.sheet(`Start today's route at ${m.name || m.tag || 'this machine'}?`, `<p class="muted" style="margin-top:0">There is no open route at ${esc(S.siteLabel(site()))}. Start one here, or just look at the route.</p>
      <button class="btn btn-primary btn-lg btn-block" type="button" data-start-here>Start route</button>
      <button class="btn btn-lg btn-block" style="margin-top:10px" type="button" data-just-show>Just show the route</button>`);
    sh.querySelector('[data-start-here]').onclick = () => {
      const run = startRun(); item(run, m.id, true); save();
      U.close(); st.view = 'walk'; st.runId = run.id; st.mId = m.id; render(); window.scrollTo(0, 0);
    };
    sh.querySelector('[data-just-show]').onclick = () => U.close();
  }
  window.AceRoute = { st, render, startRun, finishRun, setStatus, deleteRun, walkList, activeRun, addVibration, addSamples, addPhotos, exportRun, importObject, bundleRun, autoStatus, setup,
    vibLevel, entryLevel, nextDue, mailBody, LABEL, spotsOf, ptsOf, mirror, readingText, exportCsv, checkStorage };
  boot();
})();
