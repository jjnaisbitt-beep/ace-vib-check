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
 * Recordings: 'vib:<runId>:<machineId>:<spotId>:<t>' (older routes: 'vib:<runId>:<machineId>'), the channel graded from. When two
 * channels came in, vib.raw is '<that key>:all': every channel as received (Build 3.1.1). Recording a spot again keeps the earlier
 * reading, with its recordings, in points[i].earlier (oldest first); the newest stays points[i].vib. Removing a spot's reading
 * removes its earlier ones too. env: app version, browser and input settings (AceStore.envInfo). A removed recording's key also leaves the list of
 * exported recordings ('ace-vib-exported-v1'), and new keys carry the time, so a new recording never counts as exported.
 */
(function () {
  'use strict';
  const S = window.AceStore, U = window.AceUI, esc = S.esc;
  const toast = (msg, ms) => U.toast(msg, ms);   // one message at a time: the shell replaces the last one
  window.__aceHandlesSite = true;
  const main = document.getElementById('routeMain');
  const photoIn = document.getElementById('rtPhoto'), picIn = document.getElementById('rtPic'), wavIn = document.getElementById('rtWav'), importIn = document.getElementById('rtImport');

  // ---------- constants ----------
  const TYPES = [['motor', 'Motor'], ['cc_pump', 'Close-coupled pump'], ['frame_pump', 'Frame-mounted pump'], ['vert_pump', 'Vertical pump motor'],
    ['dd_fan', 'Direct-drive fan'], ['belt_fan', 'Belt-driven fan or blower'], ['gear', 'Gearbox drive'], ['comp', 'Air compressor']];
  const typeName = window.AceTypes ? window.AceTypes.label : k => (TYPES.find(t => t[0] === k) || [0, k || 'Machine'])[1];
  // Grades, spots and the history line are shared with the other pages (app/shared/route-grade.js), so an HP change anywhere
  // grades the route's readings again the same way.
  const RG = window.AceRouteGrade;
  const { STATUSES, LABEL, WORD, RANK, OLD_PT, vibLevel, routeSensorData, itemVibLevel, isDefaultVib, checkLimits, entryLevel,
    spotsOf, ptsOf, spotsFor, hasVib, ensurePoints, pointFor, gradeVib, mirror, autoStatus, applyAuto, readingText, logText, writeLog } = RG;
  // A sensor reading an older version saved at exactly 0.000 (a dead input, Build 3.4.1) is shown as NO READING and counts nowhere on
  // this page; the stored reading is left as it is (AceStore.deadSensor).
  const dead = v => !!(S.deadSensor && S.deadSensor(v));
  const graded = v => RG.graded(v) && !dead(v);
  // A spot counts as recorded once it has a sensor reading (graded, or of a stopped machine). A phone-mic reading, or one whose two
  // channels didn't match, is kept but the spot still needs a real one: no check mark, and the walk stays on that spot.
  // 'tap' (Build 3.5): one channel from an input the quick tap test couldn't confirm as the sensor (AceTapTest).
  const NOT_SENSOR = { mic: 1, mismatch: 1, incomplete: 1, clip: 1, quiet: 1, slow: 1, tap: 1 };
  // Readings this phone couldn't keep (its storage for the app is full): shown, but with no tick and a red NOT SAVED (B10). Cleared
  // as soon as a save goes through again (then they are kept after all).
  let UNSAVED = new WeakSet();
  // Any save that goes through (this page's or another part of it) keeps those readings after all.
  if (S.on) S.on((d, how) => { if (how === 'local' && !S.saveError) UNSAVED = new WeakSet(); });
  const NOT_SAVED = "NOT SAVED. This phone is full, so this reading is lost when the page closes. Send the route to Ace now (Review), then free up space in Settings.";
  const recorded = v => !!v && typeof v === 'object' && !NOT_SENSOR[v.ungraded] && !UNSAVED.has(v);
  // A machine counts as done once it has a status, unless a reading on it couldn't be saved (B10: it would be gone after a reload).
  const doneIt = it => !!(it && it.status) && !(Array.isArray(it.points) ? it.points : []).some(p => p && UNSAVED.has(p.vib));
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
  const BAD = {
    phone: "That was the phone's own microphone, not the sensor. Nothing was saved. Push the sensor's plug in all the way, then tap Record.",
    quiet: 'Almost no signal. Nothing was saved. Is the machine running? If it is, check that the sensor is on the spot and plugged in, then tap Record.',
    clip: 'The signal is too strong and gets cut off. Nothing was saved. Check that the sensor sits flat and tight, then tap Record. Still cut off? The machine is shaking hard: record anyway and call Ace.',
    other: "This input isn't the sensor: it isn't named like it and doesn't send the sensor's two channels. Nothing was saved. Push the sensor's plug in all the way, then tap Record."
  };
  const SCREEN_OFF = 'The screen went off, so the recording stopped. Nothing was saved. Record again.';
  const FULL = "This phone's storage for this app is over 80% full. Download the data in Settings, then clear the exported recordings.";
  // Why a reading isn't graded, in plain words, from what came in (AceVib.pickChannel's why, or the input's name).
  const UNGRADED = {
    mic: "This sounds like the phone's own microphone, not the sensor. Saved, not graded. Check the sensor plug and record again.",
    copies: "Both channels came in the same, so this may be the phone's own microphone, not the sensor. Saved, not graded. Check the sensor plug and record again.",
    mismatch: "The two sensor channels don't match as they should, so the number can't be trusted. Saved, not graded. Check the sensor plug and record again."
  };
  Object.assign(UNGRADED, {
    incomplete: 'The sound dropped out during the recording. Saved, not graded. Close other apps, keep the screen on, and record again.',
    clip: 'The signal was too strong and got cut off at the top, so a low level can\'t be trusted. Saved, not graded. Check that the sensor sits flat and tight, and record again.',
    quiet: 'Almost no signal came in, so this is not graded. Saved. Check that the sensor sits on the machine and that the machine is running, then record again.',
    slow: 'Strong slow movement below 10 Hz. This check covers 10 to 1000 Hz, so it is not graded. Saved. If it is a slow fan or a rocking base, send it to Ace.',
    // Under 600 RPM (Build 3.4): running speed is below the 10 Hz the grade starts at. Saved, not graded, and not asked whether it runs.
    range: "Below this check's range (needs 2–1000 Hz); not graded. This machine turns under 600 RPM. Saved for Ace.",
    // One channel from an input the quick tap test didn't confirm as the sensor (Build 3.5): kept, not graded, asked again next time.
    tap: "Couldn't confirm the sensor (the tap didn't come through), so this reading isn't graded. Check the plug and try the tap again.",
    tapSkip: "Couldn't confirm the sensor (the tap check was skipped), so this reading isn't graded. Check the plug and try the tap again."
  });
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
  // step: the walk's step on this machine ('spot' | 'meter' | 'checks' | 'status'; null: worked out from what is done). pickSpot: a spot
  // was picked by hand (a rail tap or Back), so a recorded one opens on its result. rec: the recording under way on the walk, if any.
  // recMsg: the last recording message for a spot ({ mId, spotId, text, warn }). busy: a reading being worked out ({ mId, spotId }).
  // keys: the machine and spot whose meter keypad is open (null: closed; it never opens by itself).
  let hAt = -1, hKey = '', backing = false;   // the phone's Back (track, below): entries under this one, the step it is on
  const st = { view: 'home', runId: null, mId: null, filter: 'all', spot: null, after: null, stale: false, step: null, pickSpot: false, rec: null, recMsg: null, busy: null, keys: null, animate: false };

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
  // A sensor reading taken today on the Vibration tab at a spot this walk covers counts on the walk: the spot shows done, with that
  // reading, and the walk moves past it. Nothing is copied or changed: the reading stays in the machine's own history (AceStore.spotHistory
  // reads it there), and the walk's own point stays empty until the tech records the spot again here, which then stands for the walk.
  // Only graded sensor readings count (a phone-mic, stopped or mismatched reading still needs one on the walk).
  const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  function tabReading(it, m, spotId) {
    if (!S.spotHistory || !m || !Array.isArray(m.spots) || !m.spots.some(x => x && String(x.id) === String(spotId))) return null;
    const p = it ? pointFor(it, m, spotId, false) : null; if (p && p.vib) return null;   // anything recorded here on the walk stands
    const t0 = dayStart(), h = S.spotHistory(m, spotId, { mode: 'sensor' }).filter(x => x.source === 'check' && x.t >= t0 && x.val != null);
    return h.length ? h[h.length - 1] : null;
  }
  const tabList = (it, m) => spotsOf(m).map(x => ({ sp: x, r: tabReading(it, m, x.id) })).filter(x => x.r);
  // A spot needs nothing more on this walk: recorded here, or read today on the Vibration tab.
  const spotOk = (it, m, spotId) => { const p = it ? pointFor(it, m, spotId, false) : null; return !!(p && recorded(p.vib)) || !!tabReading(it, m, spotId); };
  // The spot that Record 10 s and the meter box apply to: the one picked, else the first with no sensor reading yet.
  function selSpot(it, m) {
    const sp = spotsFor(m, it), pick = st.mId === m.id && st.spot ? sp.find(x => x.id === st.spot) : null;
    return pick || sp.find(x => !spotOk(it, m, x.id)) || sp[0];
  }
  // Moving on from a spot: the next spot along with no reading yet (none left: stay).
  function nextSpot(it, m, fromId) {
    const sp = spotsFor(m, it), i = sp.findIndex(x => x.id === fromId);
    for (let k = 1; k < sp.length; k++) { const x = sp[(i + k) % sp.length]; if (!spotOk(it, m, x.id)) return x.id; }
    return fromId;
  }
  // The machine's own spots that still need a sensor reading, when it has several and the run records vibration (null when none
  // is missing, the machine is Not checked, or nothing was done on it yet).
  function spotsLeft(run, m) {
    const it = item(run, m.id), own = spotsOf(m);
    if (!it || own.length < 2 || it.status === 'NC' || !hasVibCheck(run) || (!it.status && !ptsOf(it, m).length)) return null;
    const missing = own.filter(x => !spotOk(it, m, x.id));
    return missing.length ? { done: own.length - missing.length, total: own.length, missing } : null;
  }
  // Counted as done only with no spot left out, so "done" and the Review's "Still to do" always add up to the whole route.
  const wholeDone = (run, m) => doneIt(item(run, m.id)) && !spotsLeft(run, m);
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
      if (markStopped(it, m, true)) { syncLog(run, m, it); if (st.view === 'walk' && st.mId === m.id && st.runId === run.id) refresh(); toast('Marked as taken while stopped. Kept, not graded.'); }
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
    toast(LABEL[it.status] + ' set from the readings.');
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
      toast((multi ? x.p.spot + ': ' : '') + 'Marked as taken while stopped. Kept, not graded.');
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
  // A reading's stored files: the recording it was graded from, every channel as it came in (raw), and an old one kept after a failed save.
  const vibKeys = v => [v.wav, v.raw, v.prevWav].filter(k => typeof k === 'string' && k);
  // Every recording a run refers to (points, earlier recordings at a point, the copy in it.vib, and an old one kept after a failed save).
  function runRecKeys(run) {
    const ks = new Set();
    (run.items || []).forEach(it => { if (!it) return; const pts = Array.isArray(it.points) ? it.points.filter(p => p && typeof p === 'object') : [];
      const vs = [it.vib].concat(pts.map(p => p.vib), ...pts.map(p => Array.isArray(p.earlier) ? p.earlier : []));
      vs.forEach(v => { if (v && typeof v === 'object') vibKeys(v).forEach(k => ks.add(k)); }); });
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
    if (full && !fullSaid) { fullSaid = true; toast(FULL, 8000); }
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
  function save() { clearTimeout(saveT); saveT = null; S.save(); if (!S.saveError) UNSAVED = new WeakSet(); }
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
      by: (opts && opts.by != null) ? opts.by : (S.settings().who || ''), summary: '', checks: clone(set.checks), items: [], at: null, motor: set.motorChecks !== false };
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
    const recs = runRecKeys(run), keys = run.items.flatMap(i => i.photos || []).concat(recs, runVoiceKeys(run), runPicKeys(run));
    s.routes = runs(s).filter(r => r !== run); save();
    for (const k of keys) { try { await S.blobs.del(k); } catch (e) { /* no file store: nothing to remove */ } }
    forgetExported(recs);
  }
  // Delete a route: say how many of its recordings aren't in a data download yet, and offer the download first.
  function askDeleteRun(run) {
    const ex = exportedMap(), n = runRecKeys(run).filter(k => !ex[k] && !/:all$/.test(k)).length;   // an all-channels file goes with its reading: one recording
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
    // A recording under way is never redrawn under the tech: a redraw that stays on its step waits for the end, and one that leaves
    // the step (Back, List, Review, a rail tap, another machine) stops it first, saving nothing.
    if (st.rec && !st.rec.done && !st.rec.drawing) {
      const r = st.rec;
      if (st.view === 'walk' && st.mId === r.mId && st.step === 'spot' && st.spot === r.spotId) { st.stale = true; return; }
      cancelRec();
    }
    st.stale = false;
    const s = site();
    if (st.view !== 'home' && !getRun(st.runId, s)) st.view = 'home';
    document.body.classList.toggle('rt-walking', st.view === 'walk');
    document.body.classList.toggle('rt-home', st.view === 'home');
    document.body.classList.toggle('rt-review', st.view === 'summary' && !!(getRun(st.runId, s) && !getRun(st.runId, s).finished));
    document.body.classList.toggle('rt-recording', st.view === 'walk' && !!(st.rec && !st.rec.done));
    keepAwake(st.view === 'walk');
    document.querySelectorAll('.rt-bar').forEach(b => b.remove());
    if (st.view === 'walk') renderWalk(s, getRun(st.runId, s));
    else if (st.view === 'summary') renderSummary(s, getRun(st.runId, s));
    else renderHome(s);
    // The page ends above the bar, and messages show above it, whatever its height on this step.
    const bar = document.querySelector('.rt-bar'); document.body.style.setProperty('--rw-bar', (bar ? bar.offsetHeight : 0) + 'px'); fitArt(bar);
    track();
  }
  // Many spots, a long name or a warning: the picture gives way, so nothing on the record step hides under the round button.
  function fitArt(bar) {
    const art = main.querySelector('.rw-art'), go = bar && bar.querySelector('.rw-goring'), box = main.querySelector('.rt-step'); if (!art || !go || !box || getComputedStyle(bar).left !== '0px') return;
    const over = box.getBoundingClientRect().bottom + window.scrollY - go.getBoundingClientRect().top + 14;   // measured as if at the top of the page
    if (over > 0) art.style.height = Math.max(64, art.offsetHeight - over) + 'px';
  }
  // Only known values ever reach a class name, so a shared file can't add markup.
  const stOf = s => STATUSES.includes(s) ? s : '';
  const critOf = m => ['A', 'B', 'C'].includes(rinfo(m).crit) ? rinfo(m).crit : 'C';
  // What a machine's criticality means, said on its own steps of the walk (not in the route's list).
  const CRIT_SAY = { A: 'Stops the line if it fails', B: 'Slows output if it fails' };
  const stTag = s => { s = stOf(s); return `<span class="st s-${s || 'todo'}">${s ? esc(LABEL[s]) : 'to do'}</span>`; };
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
  function condHtml(m, plain) {
    const c = S.condition({ log: (m.log || []).filter(e => e && e.tool !== 'route') });
    if (!(c.n >= 3)) return '';
    const said = String(c.text || '').replace(/\s+/g, ' ').trim();
    if (plain) return `<p><b>${esc(S.TOOL_NAMES[c.tool] || 'Another Ace tool')}, ${esc(S.ago(c.t))}:</b> ${esc(said || WORD[c.n])}</p>`;
    return `<details class="rt-cond"><summary><span class="grow">${esc(S.TOOL_NAMES[c.tool] || 'Another Ace tool')}, ${esc(S.ago(c.t))}: ${U.level(c)}</span></summary>${said ? `<div class="hint">${esc(said.length > 220 ? said.slice(0, 217) + '...' : said)}</div>` : ''}</details>`;
  }
  function miniCounts(run) {
    const n = counts(run);
    const words = STATUSES.filter(k => n[k]).map(k => n[k] + ' ' + LABEL[k]).join(', ');
    return `<span class="mini" role="img" aria-label="${esc(words)}">${STATUSES.filter(k => n[k]).map(k => `<span class="c-${k}" title="${LABEL[k]}">${n[k]}</span>`).join('')}</span>`;
  }

  // ---------- small pieces shared by the screens ----------
  const ICON = {
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1.2"/><circle cx="3.5" cy="12" r="1.2"/><circle cx="3.5" cy="18" r="1.2"/>',
    back: '<path d="m15 5-7 7 7 7"/>', chev: '<path d="m9 5 7 7-7 7"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    warn: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17.5v.5"/>',
    sensor: '<rect x="8" y="3" width="8" height="12" rx="2"/><path d="M12 15v3M9 21h6M12 18v3"/><path d="M5 7c-1 1.5-1 3.5 0 5M19 7c1 1.5 1 3.5 0 5"/>',
    machine: '<circle cx="12" cy="12" r="2.2"/><path d="M12 9.8C11 6 12.5 3 15 3.5c2 .4 1.5 3.6-3 6.3M14.2 12c3.8-1 6.8.5 6.3 3-.4 2-3.6 1.5-6.3-3M12 14.2c1 3.8-.5 6.8-3 6.3-2-.4-1.5-3.6 3-6.3M9.8 12C6 13 3 11.5 3.5 9c.4-2 3.6-1.5 6.3 3"/>',
    doc: '<path d="M14 3H6v18h12V7l-4-4Z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6 8.5 7 8.5-7"/>',
    phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/>', download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    bksp: '<path d="M9 5h11v14H9l-6-7 6-7Z"/><path d="m12 9 5 6M17 9l-5 6"/>', note: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', play: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>'
  };
  const svg = (k, sw) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw || 1.9}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;
  const mName = m => (m && (m.name || m.tag)) || 'Machine';
  // A level is always its own shape plus its word (../shared/ace-icons.js). s-> level: GOOD 1, WATCH IT 3, CALL ACE 5, Not checked 0.
  const ST_LV = { OK: 1, WATCH: 3, ALERT: 5, NC: 0 };
  const shape = (n, size) => `<span class="rw-sh lvs lvs${n}" aria-hidden="true">${window.AceIcons ? AceIcons.svg('lv' + n, { size: size || 20 }) : ''}</span>`;
  const lvMark = (n, word) => `<span class="rw-lv rw-l${n}">${shape(n)}<b>${esc(word || (n ? WORD[n] : 'Not checked'))}</b></span>`;
  const SAMPLE_ID = 'demo-valley-foods';
  // The same five words as Review and the report, for one machine: CALL ACE 5 ... GOOD 1, Not checked 0, no status null.
  function grade5(it, m) {
    if (!it || !STATUSES.includes(it.status)) return null;
    if (it.status === 'NC') return 0;
    const g = itemGrade(it, m);
    return it.status === 'ALERT' ? 5 : it.status === 'WATCH' ? (g === 4 ? 4 : 3) : (g === 2 ? 2 : 1);
  }
  // One segment per machine on the walk: how far along it is, never a level color (the level is on the machine itself).
  function segsHtml(run, list, curId) {
    return `<div class="rt-segs" data-segs aria-hidden="true">${list.map(x => `<i class="${x.id === curId ? 'cur' : doneIt(item(run, x.id)) ? 'did' : ''}"></i>`).join('')}</div>`;
  }

  // ---------- where the sensor goes: a small side view of this kind of machine, with the sensor on the spot ----------
  // Which part and which end come from the spot's name; top, side or end from its direction. A name that says neither gets a plain
  // bearing housing, so the drawing never points at a place the name doesn't.
  function spotPlace(m, sp) {
    const n = ' ' + String(sp.name || '').toLowerCase().replace(/[^a-z0-9-]+/g, ' ') + ' ', type = m.type || 'motor';
    let part = / (motor|mtr|mob|mib|mde|mnde|mode) /.test(n) ? 'motor'
      : / (fan|blower|pump|gear|gearbox|reducer|compressor|screw|impeller|pob|pib|pde|pnde|pode) /.test(n) ? 'driven' : '';
    if (type === 'motor') part = 'motor'; else if (!part && sp.name !== 'Machine' && !/bearing|drive|end|side|board/.test(n)) part = '';
    const out = / (ob|outboard|nde|ode|mob|pob|mnde|pnde|mode|pode|opposite|non-drive|far|free|fan end) /.test(n) && !(type !== 'motor' && / fan end /.test(n));
    const dir = wayOf(m, sp.id).dir || (/ (axial|along the shaft|thrust) /.test(n) ? 'A' : / horizontal /.test(n) ? 'H' : 'V');
    return { part, out, dir };
  }
  function spotArt(m, sp) {
    const w = spotPlace(m, sp), type = m.type || 'motor', P = (d, c) => `<path class="${c || ''}" d="${d}"/>`, B = (x, y, a, h, r, c) => `<rect class="${c || ''}" x="${x}" y="${y}" width="${a}" height="${h}" rx="${r}"/>`, O = (x, y, r, c) => `<circle class="${c || ''}" cx="${x}" cy="${y}" r="${r}"/>`;
    const G = (on, s, t) => `<g class="${on ? 'on' : ''}"${t ? ` transform="${t}"` : ''}>${s}</g>`, mOn = w.part === 'motor', dOn = w.part === 'driven';
    // the sensor: a small block on a magnet with its cable; from the side it is a round face
    const sensor = (x, y, dir) => `<g class="sn" transform="translate(${x} ${y})">${O(0, dir === 'H' ? 0 : dir === 'V' ? -9 : 9, 21, 'ring')}${dir === 'H' ? O(0, 0, 9, 'f') + O(0, 0, 3.2, 'dot') + P('M8 6C22 22 34 20 46 22') : `<g${dir === 'A' ? ' transform="rotate(90)"' : dir === 'AL' ? ' transform="rotate(-90)"' : ''}>${B(-10, -4, 20, 4, 1, 'f')}${B(-7, -18, 14, 14, 2.5, 'f')}${P('M0 -18C0 -34 16 -36 34 -34')}</g>`}</g>`.replace('cy="9"', dir === 'A' || dir === 'AL' ? 'cy="0"' : 'cy="9"');
    const motor = B(44, 46, 84, 56, 8) + B(30, 52, 14, 44, 4) + B(128, 54, 12, 40, 4) + P('M58 58h56M58 68h56M58 80h56M58 90h56', 'thin') + P('M70 46v-12h28v12') + P('M52 102v12h22v-12M98 102v12h22v-12') + P('M140 74h14');
    const coup = B(154, 62, 8, 24, 2) + B(165, 62, 8, 24, 2) + P('M173 74h11');
    let art, at, side;   // at: { mi, mo, di, do } top of each bearing [x, y] and the shaft line; ends for the end faces
    const line = { mi: [134, 54, 74], mo: [37, 52, 74], di: [196, 58, 74], do: [240, 58, 74], me: 30, de: 296 };
    if (!w.part) {
      art = G(1, P('M112 62h-52M208 62h52M112 80h-52M208 80h52', 'thin') + P('M118 114V71a42 42 0 0 1 84 0v43M96 114h128') + O(160, 71, 25) + O(160, 71, 11)); at = [160, 29, 71, 118, 202];
    } else if (type === 'motor') { art = G(1, motor + P('M154 74h24'), 'translate(66 0)'); at = w.out ? [103, 52, 74, 96] : [200, 54, 74, 96]; side = w.out ? ['AL', 96, 74] : ['A', 206, 62]; }
    else if (type === 'vert_pump') {
      art = G(mOn, B(126, 14, 68, 48, 7) + B(134, 4, 52, 10, 4) + P('M138 26h44M138 36h44M138 46h44', 'thin') + P('M194 24h12v18h-12')) + P('M154 62v12M166 62v12') + G(dOn, B(122, 74, 76, 34, 5) + P('M198 82h40M198 100h40M238 76v30') + P('M112 108h96'));
      const y = mOn ? (w.out ? 22 : 54) : 84;
      return wrap(art + (mOn && w.dir === 'A' ? sensor(160, 4, 'V') : sensor(mOn ? 126 : 122, y, 'AL')));
    } else {
      let d;
      if (type === 'cc_pump') { d = O(196, 74, 33) + O(196, 74, 11) + P('M212 45V16h18v43M206 16h30') + P('M184 106v8h24v-8'); line.di = line.do = [184, 43, 74]; line.de = 229; }
      else if (type === 'frame_pump') { d = B(184, 58, 40, 32, 5) + P('M192 90v24h24V90') + O(256, 74, 32) + O(256, 74, 10) + P('M270 45V16h18v55M264 16h30'); line.do = [214, 58, 74]; line.de = 288; }
      else if (type === 'dd_fan') { d = B(184, 58, 22, 56, 5) + O(252, 66, 44) + O(252, 66, 8) + P('M252 58c-9-10-7-24 5-27M260 66c10-9 24-7 27 5M252 74c9 10 7 24-5 27M244 66c-10 9-24 7-27-5', 'thin') + P('M206 74h38M228 104l-8 10M276 104l8 10'); line.di = line.do = [195, 58, 74]; line.de = 296; }
      else if (type === 'gear') { d = B(184, 40, 84, 74, 8) + O(208, 74, 16, 'thin') + O(242, 74, 20, 'thin') + P('M268 74h26M288 64v20'); line.di = [198, 40, 74]; line.do = [254, 40, 74]; line.de = 268; }
      else if (type === 'belt_fan') { d = B(146, 34, 18, 80, 4) + O(236, 62, 46) + O(236, 62, 8) + P('M236 54c-9-10-7-24 5-27M244 62c10-9 24-7 27 5M236 70c9 10 7 24-5 27M228 62c-10 9-24 7-27-5', 'thin') + P('M164 48h64M212 102l-8 12M260 102l8 12'); line.di = line.do = [155, 34, 60]; line.de = 282; }
      else { d = B(184, 48, 88, 60, 8) + P('M200 48V26h22v22M234 48V26h22v22M200 34h22M234 34h22') + P('M196 108v6h20v-6M240 108v6h20v-6'); line.di = [190, 48, 74]; line.do = [264, 48, 74]; line.de = 272; }
      line.dl = { frame_pump: [184, 64], dd_fan: [184, 66], belt_fan: [146, 66] }[type];   // the end of a bearing whose far side is the pump or fan
      if (type === 'belt_fan') {
        const mt = B(30, 66, 76, 42, 7) + B(18, 71, 12, 32, 4) + P('M42 76h52M42 87h52M42 98h52', 'thin') + P('M38 108v6h18v-6M80 108v6h18v-6') + P('M106 87h14');
        art = G(mOn, mt) + G(0, B(118, 70, 10, 34, 2) + B(118, 28, 10, 40, 2) + P('M118 30v72M128 30v72', 'thin') + P('M128 48h18')) + G(dOn, d);
        line.mi = [98, 66, 87]; line.mo = [24, 71, 87]; line.me = 18; line.mr = [106, 78];
      } else art = G(mOn, motor) + G(0, type === 'cc_pump' ? P('M140 62h24M140 86h24') : coup) + G(dOn, d);
      const k = (mOn ? 'm' : 'd') + (w.out ? 'o' : 'i'), q = line[k]; at = [q[0], q[1], q[2], line.me, line.de]; if (w.dir === 'A') side = mOn ? (w.out ? ['AL', line.me, q[2]] : ['A', ...(line.mr || [140, 62])]) : !w.out && line.dl ? ['AL', ...line.dl] : ['A', line.de, q[2]];
    }
    const s = w.dir === 'H' ? sensor(at[0], at[2], 'H') : w.dir === 'A' ? (side ? sensor(side[1], side[2], side[0]) : sensor(at[3], at[2], 'AL')) : sensor(at[0], at[1], 'V');
    return wrap(art + s);
    function wrap(x) { return `<svg class="rw-svg" viewBox="4 ${type === 'vert_pump' && w.dir === 'A' ? '-36 312 156' : '-14 312 134'}" aria-hidden="true" focusable="false">${P('M4 114H316', 'floor')}${x}</svg>`; }
  }
  // "Sensor on the fan bearing, on the side, magnet": the place in words, with the direction and mounting remembered for this spot.
  function spotSay(m, it, sp) {
    const w = wayOf(m, sp.id), plain = spotsFor(m, it).length < 2 && sp.name === 'Machine';
    const [a, ...rest] = String(sp.name).split(','), nm = /^[A-Z][a-z]+( [a-z]+)*$/.test(a) ? a.toLowerCase() : a;
    const on = plain ? 'the bearing housing' : 'the ' + nm + (/bearing/i.test(a) ? '' : ' bearing') + (rest.length ? ',' + rest.join(',') : '');
    const up = m.type === 'vert_pump';   // on a machine that stands up, side and top mean something else: only the letter
    return 'Sensor on ' + on + (up && w.dir ? ', ' + w.dir : w.dir && !(w.dir === 'A' && /shaft|axial/i.test(rest.join())) ? { H: ', on the side', V: ', on top', A: ', on the end' }[w.dir] : '') + (w.mount ? { magnet: ', with the magnet', stud: ', on the stud', 'hand-held': ', held by hand' }[w.mount] : '') + '.';
  }

  // ---------- last time, as one small line ----------
  // The newest graded reading at this spot before this run: from a finished route, or from the vibration check (spot.hist). None: the
  // machine's last word from a route or another Ace tool.
  function lastAt(s, run, m, sp) {
    let best = null; const take = x => { if (x.n >= 1 && x.n <= 5 && x.t > 0 && (!best || x.t > best.t)) best = x; };
    if (sp) {
      const own = realSpot(m, sp.id), h = own && Array.isArray(own.hist) ? own.hist[own.hist.length - 1] : null;
      if (h && !dead(h)) take({ n: Number(h.level) || 0, t: Number(h.t), val: h.mode === 'sensor' ? Number(h.val) : null });
      runs(s).forEach(r => { if (!r.finished || r === run) return; const it = (r.items || []).find(i => i && i.machineId === m.id), p = it && pointFor(it, m, sp.id, false), v = p && p.vib;
        if (graded(v)) take({ n: vibLevel(v.overall, v.twoXoverOneX, m), t: Number(v.t || it.t || r.finished), val: Number(v.overall) }); });
    }
    if (best) return best;
    const c = S.condition({ log: (m.log || []).filter(e => e && !(e.data && e.data.runId === run.id)) });
    if (c && c.n) take({ n: c.n, t: Number(c.t) });
    return best;
  }
  function lastLine(s, run, m, sp) {
    const x = lastAt(s, run, m, sp);
    return x ? `<button class="rw-last" type="button" data-act="last"><span class="w">Last time</span> ${lvMark(x.n)} <span class="w">${esc(S.ago(x.t))}</span>${svg('chev')}</button>`
      : '<p class="rw-last none">No reading here before.</p>';
  }
  function lastSheet(run, m, sp) {
    const s = site(), x = lastAt(s, run, m, sp), p = prevOf(s, run, m.id);
    U.sheet('Last time', `${x ? `<p class="rw-lastbig">${lvMark(x.n)}<span>${esc(sp.name === 'Machine' ? mName(m) : sp.name)}${x.val > 0 ? ', ' + x.val.toFixed(3) + ' in/s rms' : ''}, ${esc(S.ago(x.t))}</span></p>` : ''}
      ${p ? `<p><b>Last route, ${esc(fmtDate(p.run.finished))}:</b> ${esc(p.it.status === 'NC' ? 'Not checked' : LABEL[p.it.status])}.${p.it.action ? ' ' + esc(p.it.action) : ''}${p.it.notes ? '</p><p class="muted">' + esc(p.it.notes) : ''}</p>` : ''}${condHtml(m, true)}
      <p class="muted">${[metaLine(m), m.hp && esc(m.hp) + ' HP', m.rpm && esc(m.rpm) + ' RPM'].filter(Boolean).join(' · ')}</p>
      <button class="btn btn-block" type="button" data-close>OK</button>`);
  }
  // Everything the record step needs only now and then, one tap away. What is picked here is remembered for the spot.
  function moreSheet(run, m, sp) {
    const w = wayOf(m, sp.id), chips = (k, list) => `<div class="rw-chips" role="group" aria-label="${k === 'dir' ? 'Sensor direction' : 'Mounting'}">${list.map(([v, t, u]) => `<button type="button" class="chip" data-act="way" data-k="${k}" data-v="${v}" aria-pressed="${w[k] === v}"><b>${t}</b>${u ? `<small>${u}</small>` : ''}</button>`).join('')}</div>`;
    let turned = false;
    // The spot's optional bearing number (Build 3.4, app/shared/bearings.js): its own fault rates for the early bearing check.
    const bs = window.AceBearings ? realSpot(S.machine(m.id) || m, sp.id) : null;
    const sh = U.sheet(sp.name === 'Machine' ? 'More' : sp.name, `<div class="label">Where the sensor sits</div>${chips('dir', [['H', 'H', 'side'], ['V', 'V', 'top'], ['A', 'A', 'end']])}
      <div class="label" style="margin-top:14px">What holds it</div>${chips('mount', MOUNTS)}${bs ? AceBearings.editorHtml('r', bs) : ''}
      <p class="hint">Remembered for this spot. Optional.</p>
      <div class="rw-more">
        <button class="btn btn-block" type="button" data-act="nc-ask">Machine not running${svg('chev')}</button>
        <button class="btn btn-block" type="button" data-act="meter-only">Type a meter reading only${svg('chev')}</button>
        <button class="btn btn-block" type="button" data-act="vib">Use a WAV file${svg('chev')}</button>
        <button class="btn btn-block" type="button" data-act="edit-machine" data-id="${esc(m.id)}" data-walk="1">${m.hp ? 'Edit this machine' : 'Add HP and edit this machine'}${svg('chev')}</button></div>`,
    { onClose: () => { if (turned && st.view === 'walk') setTimeout(() => { if (!(st.rec && !st.rec.done)) render(); }, 0); } });
    sh.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return; if (b.dataset.act === 'way') { turned = true; onClick(e); return; } U.close(); onClick({ target: b, detail: e.detail, isTrusted: false }); });
    if (bs) AceBearings.wire(sh, 'r', bs, () => save());
  }

  // The walk order as a numbered list: name, place, and during a walk Done or To do (o.here: "You are here"). o.go makes each row
  // a jump on the walk; otherwise a row opens the machine's route settings (edit-machine). after(m) adds a button beside a row.
  function orderHtml(ms, run, after, o) {
    o = o || {}; const all = run ? walkList(site(), run) : null;
    return `<ol class="rt-order">${ms.map(m => {
      const i = (all || ms).indexOf(m), done = run && doneIt(item(run, m.id)), place = [m.name ? m.tag : '', m.location].filter(Boolean).map(esc).join(' · ');
      const act = o.go ? `data-go="${esc(m.id)}"` : `data-act="edit-machine" data-id="${esc(m.id)}"`;
      return `<li class="rt-orow${done ? ' done' : ''}${o.here === m.id ? ' here' : ''}"><button type="button" class="rt-oitem" ${act}${o.here === m.id ? ' aria-current="true"' : ''}>
        <span class="n" aria-hidden="true">${i + 1}</span><span class="grow"><b>${esc(mName(m))}</b>${place ? `<small>${place}</small>` : ''}</span>
        ${run ? `<span class="st">${o.here === m.id ? 'You are here' : done ? svg('check') + 'Done' : 'To do'}</span>` : ''}</button>${after ? after(m) : ''}</li>`; }).join('')}</ol>`;
  }
  function renderHome(s) {
    const run = activeRun(s), list = walkList(s, run), left = ordered(s).filter(m => rinfo(m).skip && !list.includes(m));
    const done = run ? list.filter(m => wholeDone(run, m)).length : 0;
    const past = runs(s).filter(r => r.finished).sort((a, b) => b.finished - a.finished);
    const checks = setup(s).checks, every = Number(setup(s).everyDays);
    let hero;
    if (!s.machines.length) {
      hero = `<section class="card rt-hero"><h1>${esc(S.siteLabel(s))}</h1><p class="muted">No machines here yet. Add them in the order you walk them. They are shared with every Ace tool.</p>
        <button class="btn btn-primary btn-lg btn-block" data-act="add-machine">Add a machine</button>
        <button class="btn btn-block" style="margin-top:10px" data-act="import">Open a route file</button></section>`;
    } else if (run) {
      const at = list.find(m => m.id === run.at) || list.find(m => !(item(run, m.id) || {}).status) || list[0], ai = list.indexOf(at);
      hero = `<section class="card rt-hero"><div class="rt-kick">Route open</div><h1>${esc(run.name)}</h1>
        <div class="rt-meta">Started ${esc(S.ago(run.started))}${run.by ? ' by ' + esc(run.by) : ''} · <b>${done} of ${list.length}</b> machines done</div>
        ${list.length ? segsHtml(run, list, at ? at.id : null) : ''}${dueHtml(s)}
        ${at ? `<div class="rt-first"><span class="glyph">${AceIcons.svg(at.type || 'motor', { size: 28 })}</span><span class="grow"><small>Resume at machine ${ai + 1} of ${list.length}</small><b>${esc(mName(at))}</b></span></div>` : ''}
        <div class="row" style="margin-top:10px"><button class="btn grow" data-act="review">Review and finish</button><button class="btn btn-ghost" data-act="delete-run">Delete</button></div></section>`;
    } else {
      const first = list[0];
      hero = `<section class="card rt-hero"><h1>${esc(s.id === SAMPLE_ID ? S.siteLabel(s).replace(/\s*\(sample plant\)\s*$/i, '') : S.siteLabel(s))}</h1>
        <div class="rt-meta">${s.id === SAMPLE_ID ? 'Sample plant · ' : ''}${list.length} machine${list.length === 1 ? '' : 's'} on this route${past[0] ? ' · last walked ' + esc(S.ago(past[0].finished)) : ''}</div>${dueHtml(s)}
        ${first ? `<div class="rt-first"><span class="glyph">${AceIcons.svg(first.type || 'motor', { size: 28 })}</span><span class="grow"><small>Starts at</small><b>${esc(mName(first))}</b></span></div>` : ''}</section>`;
    }
    // Where do I go next: a plain numbered walk order, name and place, and during a walk done or not done. Grades, trends and history
    // live on Home and on each machine's own page; "stops the line" shows on the machine's step (one fact, one home).
    const upBtn = x => x.id === (list[0] || {}).id ? '' : `<button class="btn order-btn" data-act="up" data-id="${esc(x.id)}" aria-label="Move ${esc(x.name)} up">↑</button>`;
    const few = !st.sorting && !st.allOrder && list.length > 6 ? list.slice(0, 5) : list;
    main.innerHTML = `${hero}
      ${s.machines.length ? `<div class="rt-section-head"><h2>Walk order</h2><button class="btn btn-sm" data-act="add-machine">Add a machine</button></div>
        ${list.length ? orderHtml(few, run, st.sorting ? upBtn : null) : '<p class="empty">Every machine is left off the route.</p>'}
        <div class="rw-two">${few.length < list.length ? `<button class="btn" type="button" data-act="more-order">Show all ${list.length}</button>` : ''}
          ${list.length > 1 ? `<button class="btn" type="button" data-act="sorting" aria-pressed="${!!st.sorting}">${st.sorting ? 'Done' : 'Change the order'}</button>` : ''}</div>
        <p class="hint">${st.sorting ? 'Tap the arrow to move a machine up.' : 'Tap a machine to edit it or leave it off the route.'}</p>
        ${left.length ? `<details class="card" style="margin-top:12px"><summary>Left off the route (${left.length})</summary><ul class="list">${left.map(m => `<li><button class="item" data-act="edit-machine" data-id="${esc(m.id)}"><span class="grow"><b>${esc(m.name)}</b><small>${metaLine(m)}</small></span></button></li>`).join('')}</ul></details>` : ''}` : ''}
      <div class="rt-section-head"><h2>Route setup</h2></div>
      <div class="list rt-setup">
        <details class="rt-set"><summary><span class="grow"><b>Schedule</b><small>${every > 0 ? esc((SCHEDULE.find(x => x[0] === every) || [0, 'Every ' + every + ' days'])[1]) : 'No set schedule'}</small></span>${svg('chev')}</summary>
          <div class="rt-set-body"><div class="field" style="margin:0"><label for="rtEvery">How often you walk this route</label>
            <select id="rtEvery" data-setup="everyDays">${scheduleOptions(setup(s).everyDays)}</select></div>
            <p class="hint" style="margin-bottom:0">The next due date counts from the last finished route.</p></div></details>
        <details class="rt-set"><summary><span class="grow"><b>Checks at each machine</b><small>${esc(checks.map(c => c.label).join(', ') || 'None yet')}</small></span>${svg('chev')}</summary>
          <div class="rt-set-body"><p class="muted" style="margin-top:0">What you record at every machine. A reading past a WATCH IT or CALL ACE limit flags the machine for you.</p>
          <ul class="list">${checks.map(c => `<li><div class="item check-row"><span class="grow"><b>${esc(c.label)}${c.unit ? ' (' + esc(c.unit) + ')' : ''}</b>
            <small>${c.type === 'pass' ? 'Pass or fail. A fail flags WATCH IT.' : c.type === 'text' ? 'Free text' : (has(c.warn) || has(c.alert) ? `WATCH IT at ${esc(c.warn || 'none')}, CALL ACE at ${esc(c.alert || 'none')}${c.dir === 'low' ? ' (flags low)' : ''}` : 'No limits set')}${c.label === 'Vibration' ? '. Graded GOOD to CALL ACE the same way as the vibration check.' : ''}</small></span>
            ${c.type === 'number' ? `<button class="btn btn-sm" data-act="edit-check" data-id="${esc(c.id)}">Limits</button>` : ''}
            <button class="btn btn-sm btn-ghost" data-act="del-check" data-id="${esc(c.id)}" aria-label="Remove ${esc(c.label)}">Remove</button></div></li>`).join('') || '<li><p class="empty">No check points. Add one below.</p></li>'}</ul>
          <div class="label" style="margin-top:12px">Quick add</div>
          <div class="chips">${PRESETS.filter(p => !checks.some(c => c.label === p.label)).map(p => `<button class="chip" data-act="add-preset" data-label="${esc(p.label)}">${esc(p.label)}</button>`).join('')}
            <button class="chip" data-act="add-custom">Custom</button></div>
          ${run ? '<p class="hint">Changes apply to the next route. The open route keeps its check points.</p>' : ''}</div></details>
        <label class="rt-set rt-set-tog" for="rtMotor"><span class="grow"><b>Amps and grease at each machine</b><small>Clamp-on amps against nameplate FLA, and grease shots. Quick checks, no electrical tests.${run ? ' Changes apply to the next route.' : ''}</small></span>
          <input type="checkbox" id="rtMotor" data-setup="motorChecks"${setup(s).motorChecks === false ? '' : ' checked'}></label>
        <label class="rt-set rt-set-tog" for="rtBright"><span class="grow"><b>Bright screen for outdoors</b><small>Light colours on the route, easier to read in sun</small></span>
          <input type="checkbox" id="rtBright" data-bright${bright() ? ' checked' : ''}></label>
      </div>
      <div class="rt-section-head"><h2>Past routes</h2></div>
      ${past.length ? `<ul class="list">${past.map(r => `<li><button class="item" data-act="open-run" data-id="${esc(r.id)}"><span class="grow"><b>${esc(r.name)}</b><small>${esc(fmtDate(r.finished))}${r.by ? ' · ' + esc(r.by) : ''}</small></span><span class="chev">›</span></button></li>`).join('')}</ul>`
        : '<p class="muted">Finished routes show here, with their report.</p>'}
      <div class="row" style="margin-top:16px">${s.machines.length ? '<button class="btn grow" data-act="import">Open a route file</button>' : ''}<button class="btn btn-ghost" data-act="help">How it works</button></div>`;   // empty: the card above offers it
    // Start (or Resume) sits under the thumb, whatever the list above shows.
    if (s.machines.length) {
      const bar = document.createElement('div'); bar.className = 'rt-bar one rw-home';
      bar.innerHTML = run ? '<button class="btn btn-primary" type="button" data-act="resume">Resume route</button>' : `<button class="btn btn-primary" type="button" data-act="start"${list.length ? '' : ' disabled'}>Start route</button>`;
      main.append(bar);
    }
  }

  // ---------- the tech's own words ("Your take") and the quick motor checks (app/shared/route-take.js) ----------
  // Your take: a short voice note or a typed line on how the machine seems today, with three optional tags. Asked on the machine's
  // first step, before the app shows a grade for it, so the tech's opinion isn't steered by the grade; never required (Skip is one
  // tap, and recording right away skips it too). Kept with the machine's route item (it.take) and its reading; the voice stays on
  // this phone (AceStore.blobs 'take:<run>:<machine>:<t>'), nothing is uploaded and nothing turns it into text. It never changes a
  // grade or a status: when it plainly disagrees with the readings, one line says so.
  const TK = window.AceTake;
  const takeOf = it => (it && it.take && typeof it.take === 'object' ? it.take : null);
  // A grade for this machine is on screen once any spot has a reading on this walk, or one from the Vibration tab today counts.
  const gradeShown = (it, m) => ptsOf(it, m).some(p => p && p.vib) || tabList(it, m).length > 0;
  // The readings' own grade (1 GOOD ... 5 CALL ACE, 0 none): the worst graded sensor reading, a Vibration tab reading today, or a
  // typed vibration number. The tech's tapped status is not a reading.
  function readingsLevel(it, m) {
    const g = itemGrade(it, m); if (g) return g;
    const t = tabList(it, m).map(x => x.r.level || vibLevel(x.r.val, null, m) || 0); if (t.length) return Math.max(0, ...t);
    return has((it.readings || {}).Vibration) ? vibLevel(it.readings.Vibration, null, m) || 0 : 0;
  }
  // Who uses this app (Settings, a preference on this device only): in Customer mode the walk leaves out "Your take" (its row, its
  // sheet and its line against the readings). A take saved earlier stays in the data as it was.
  const custMode = () => !!(S.appMode && S.appMode() === 'customer');
  const disagreeOf = (it, m) => (TK && !custMode() ? TK.disagree(takeOf(it), readingsLevel(it, m)) : '');
  const secs = n => { n = Math.max(0, Math.round(Number(n) || 0)); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); };
  // In short on the machine's first step (one line), in full on Status.
  function takeShort(tk, full) {
    const txt = String(tk.text || '').trim();
    return [TK.TAG_WORD[tk.tag] || '', tk.voice ? 'voice ' + secs(tk.voiceSecs) : '', txt ? (full ? '“' + txt + '”' : 'typed note') : ''].filter(Boolean).join(' · ');
  }
  // The row: a mic, "Your take" and one line. where 'first': the machine's first step, with Skip beside it; 'status': on Status.
  function takeRow(run, m, it, where) {
    if (!TK || custMode()) return '';
    const tk = takeOf(it), on = TK.given(tk), mic = AceIcons.svg('mic', { size: 22 });
    if (on) return `<div class="rw-take on" data-take><button type="button" class="rw-take-b" data-act="take" aria-haspopup="dialog"><span class="rw-take-i">${mic}</span><span class="grow"><b>Your take</b><small>${esc(takeShort(tk, where !== 'first'))}</small></span><span class="chg">Change</span></button></div>`;
    return `<div class="rw-take" data-take><button type="button" class="rw-take-b" data-act="take" aria-haspopup="dialog"><span class="rw-take-i">${mic}</span><span class="grow"><b>Your take</b><small>${where === 'first' ? 'How does it seem today?' : 'Optional: how it seemed to you.'}</small></span></button>${where === 'first' ? '<button type="button" class="rw-take-x" data-act="take-skip" aria-label="Skip your take">Skip</button>' : ''}</div>`;
  }
  // On the machine's first step: while no grade is on screen and the tech hasn't given or skipped it.
  const takeFirst = (run, m, it) => !!TK && !custMode() && !takeOf(it) && !gradeShown(it, m);
  // ---------- recording the voice note ----------
  // The plugged-in sensor is an audio input too, so the voice note asks for the phone's own microphone by name
  // (AceTake.pickVoiceMic, the Vibration tab's sensor check in reverse). Where the phone won't say (no names until listening is
  // allowed) or won't choose (iPhone Safari often takes the plugged-in device), the sheet says so in one line, and after the
  // recording a level check says when it didn't sound like a voice.
  let voicePicked = false;   // a voice note asked for the phone's mic by id: the next vibration reading asks for the sensor by name
  const canVoice = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  async function voiceDevices() { try { const l = await navigator.mediaDevices.enumerateDevices(); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
  // A sensor reading on this walk in the last 20 minutes: the sensor is most likely still plugged in.
  const sensorLately = run => (run.items || []).some(i => ptsOf(i, S.machine(i.machineId)).some(p => p && p.vib && p.vib.mode !== 'mic' && Date.now() - Number(p.vib.t) < 20 * 60000));
  const VOICE_MAX = 60;
  async function recordVoice(o) {
    const md = navigator.mediaDevices, opts = id => ({ audio: Object.assign({ echoCancellation: true, noiseSuppression: true }, id ? { deviceId: { exact: id } } : {}) });
    let pick = TK.pickVoiceMic(await voiceDevices());
    let stream = await md.getUserMedia(opts(pick.deviceId));
    let track = stream.getAudioTracks()[0], label = (track && track.label) || '';
    // Names show once the page may listen: look again, and move to the phone's own mic if the sensor answered.
    if (pick.how === 'unknown' || TK.trackKind(label) === 'sensor') {
      const again = TK.pickVoiceMic(await voiceDevices());
      if (again.deviceId && TK.trackKind(label) !== 'phone') {
        try { const s2 = await md.getUserMedia(opts(again.deviceId)); stream.getTracks().forEach(t => t.stop()); stream = s2; track = stream.getAudioTracks()[0]; label = (track && track.label) || ''; } catch (e) { /* keep the first */ }
      }
      pick = again;
    }
    if (pick.deviceId) voicePicked = true;
    const kind = TK.trackKind(label);
    if (o.onWarn) o.onWarn(kind === 'sensor' ? TK.SENSOR_WARN : kind === 'phone' ? '' : pick.warn);
    // Level frames for the speech check, about every 100 ms (where the browser offers an analyser).
    const frames = []; let ac = null, an = null, ft = null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; ac = new AC(); if (ac.resume) await ac.resume();
      const src = ac.createMediaStreamSource(stream); an = ac.createAnalyser(); an.fftSize = 2048; src.connect(an);
      const fd = new Float32Array(an.frequencyBinCount), td = new Float32Array(an.fftSize);
      ft = setInterval(() => { try { an.getFloatFrequencyData(fd); an.getFloatTimeDomainData(td); frames.push(TK.frameOf(fd, ac.sampleRate, td)); } catch (e) { /* no frame */ } }, 100);
    } catch (e) { an = null; }
    const type = ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm'].find(t => { try { return !!(MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)); } catch (e) { return false; } }) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined), parts = [], t0 = Date.now();
    rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    const ended = new Promise((ok, no) => { rec.onstop = () => ok(); rec.onerror = e => no((e && e.error) || new Error('The voice note stopped.')); });
    let cancelled = false, tick = null;
    const ctl = { stop() { try { if (rec.state !== 'inactive') rec.stop(); } catch (e) { /* already stopped */ } }, cancel() { cancelled = true; ctl.stop(); } };
    const tidy = () => { clearInterval(tick); clearInterval(ft); stream.getTracks().forEach(t => t.stop()); try { if (ac) ac.close(); } catch (e) { /* closed */ } };
    rec.start(250);
    tick = setInterval(() => { const s = (Date.now() - t0) / 1000; if (o.onTick) o.onTick(s); if (s >= VOICE_MAX) ctl.stop(); }, 250);
    ctl.result = ended.then(() => {
      tidy(); if (cancelled) return null;
      const blob = new Blob(parts, { type: rec.mimeType || type || 'audio/mp4' }), check = an ? TK.speechCheck(frames) : 'unknown';
      return { blob, type: blob.type, secs: Math.round((Date.now() - t0) / 100) / 10, label, check, mic: kind || (check === 'not-speech' && pick.sensor !== false ? 'sensor' : pick.how === 'phone' ? 'phone' : 'unknown') };
    }, e => { tidy(); throw e; });
    return ctl;
  }
  // The sheet: three tags, the voice note, a typed line, Save and Skip. Nothing is stored until Save.
  function takeSheet(runId, mId) {
    const run0 = getRun(runId, site()), m0 = S.machine(mId); if (!run0 || !m0 || !TK) return;
    const it0 = item(run0, m0.id) || blankItem(), tk0 = takeOf(it0), had = TK.given(tk0) ? tk0 : null, before = !gradeShown(it0, m0);
    const d = { tag: had ? had.tag || '' : '', voice: null, drop: false, ctl: null, warn: '' };
    const sh = U.sheet('Your take', `<p class="rw-tk-q">How does ${esc(mName(m0))} seem to you today? Anything you notice. Optional.</p>
      <div class="rw-chips rw-tk-tags" role="group" aria-label="Quick tag">${TK.TAGS.map(([k, t]) => `<button type="button" class="chip" data-tk-tag="${k}" aria-pressed="${d.tag === k}"><b>${esc(t)}</b></button>`).join('')}</div>
      <div class="rw-tk-voice" data-tk-voice></div>
      <p class="notice warn rt-warn" data-tk-warn role="status" hidden></p>
      <div class="field rw-tk-text"><label for="rtTakeText">Or type a line</label><input id="rtTakeText" type="text" autocomplete="off" maxlength="300" placeholder="Like: louder at the fan end than last time" value="${esc(had ? had.text || '' : '')}"></div>
      <p class="hint">Kept on this phone with this machine's reading, for Ace. It never changes the grade.</p>
      <button class="btn btn-primary btn-lg btn-block" type="button" data-tk-save>Save</button>
      <button class="btn btn-block" style="margin-top:10px" type="button" data-tk-skip>${had ? 'Cancel' : 'Skip'}</button>`, { onClose: () => { if (d.ctl) d.ctl.cancel(); d.ctl = null; } });
    const vbox = sh.querySelector('[data-tk-voice]'), wbox = sh.querySelector('[data-tk-warn]');
    const warn = t => { d.warn = t || ''; wbox.textContent = d.warn; wbox.hidden = !d.warn; };
    const oldVoice = () => !d.drop && had && had.voice ? had : null;
    function paintVoice(recNow, s) {
      const v = d.voice || oldVoice(), mic = AceIcons.svg('mic', { size: 22 });
      if (recNow) { vbox.innerHTML = `<div class="rw-tk-rec" role="status"><span class="rw-tk-dot" aria-hidden="true"></span><b>Recording ${esc(secs(s))}</b><small>up to 1 minute</small></div><button class="btn btn-block rw-tk-stop" type="button" data-tk-stop>${AceIcons.svg('stop', { size: 20 })}Stop</button>`; return; }
      if (v) { vbox.innerHTML = `<div class="rw-tk-have"><span class="grow"><b>Voice note ${esc(secs(v.secs != null ? v.secs : v.voiceSecs))}</b><small>${d.voice ? 'Saved when you tap Save' : 'Kept on this phone'}</small></span>
        <button class="btn btn-sm" type="button" data-tk-play>${AceIcons.svg('play', { size: 18 })}Play</button><button class="btn btn-sm" type="button" data-tk-rec>Again</button><button class="btn btn-sm btn-ghost" type="button" data-tk-drop aria-label="Remove the voice note">${AceIcons.svg('trash', { size: 18 })}</button></div>`; return; }
      vbox.innerHTML = canVoice() ? `<button class="btn btn-block rw-tk-go" type="button" data-tk-rec>${mic}Record a voice note</button>`
        : `<p class="hint">This browser can't record a voice note here. Type a line instead.</p>`;
    }
    paintVoice(false);
    // Said before recording when the phone shows the sensor and can't (or won't) pick its own mic by name.
    if (canVoice()) voiceDevices().then(l => { if (!sh.isConnected || d.ctl) return; const p = TK.pickVoiceMic(l); warn(p.warn || (p.how === 'unknown' && sensorLately(run0) ? TK.SENSOR_WARN : '')); });
    let url = null;
    sh.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || !sh.contains(b)) return;
      if (b.dataset.tkTag != null) { d.tag = d.tag === b.dataset.tkTag ? '' : b.dataset.tkTag; sh.querySelectorAll('[data-tk-tag]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.tkTag === d.tag))); return; }
      if (b.hasAttribute('data-tk-rec')) {
        if (d.ctl || d.opening) return;
        try {
          d.opening = true; d.stopSoon = false; paintVoice(true, 0);
          const ctl = await recordVoice({ onTick: s => { const t = vbox.querySelector('.rw-tk-rec b'); if (t) t.textContent = 'Recording ' + secs(s); }, onWarn: warn });
          d.opening = false;
          if (!sh.isConnected) { ctl.cancel(); return; }
          d.ctl = ctl; if (d.stopSoon) ctl.stop();   // Stop tapped while the microphone was opening
          const r = await ctl.result; d.ctl = null;
          if (!r || !sh.isConnected) return;
          if (r.blob.size < 200) { warn('Nothing was recorded. Try again, or type instead.'); paintVoice(false); return; }
          d.voice = r; warn(TK.checkSay(r.check) || (r.mic === 'sensor' ? TK.SENSOR_WARN : ''));
          paintVoice(false);
        } catch (er) { d.ctl = null; d.opening = false; if (sh.isConnected) { warn(er && (er.name === 'NotAllowedError' || er.name === 'SecurityError') ? "Microphone access is off for this page. Type a line instead, or turn it on in your browser's site settings." : "The voice note didn't start. Type a line instead."); paintVoice(false); } }
        return;
      }
      if (b.hasAttribute('data-tk-stop')) { if (d.ctl) d.ctl.stop(); else d.stopSoon = true; return; }
      if (b.hasAttribute('data-tk-drop')) { d.voice = null; d.drop = true; paintVoice(false); return; }
      if (b.hasAttribute('data-tk-play')) {
        try { const blob = d.voice ? d.voice.blob : await S.blobs.get(had.voice); if (!blob) { toast('That voice note is no longer on this phone.'); return; }
          if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(blob); const a = new Audio(url); await a.play(); } catch (er) { toast("This phone couldn't play it."); }
        return;
      }
      if (b.hasAttribute('data-tk-skip')) { if (d.ctl) d.ctl.cancel(); U.close(); if (!had) skipTake(runId, mId); return; }
      if (b.hasAttribute('data-tk-save')) {
        if (d.ctl) { d.ctl.stop(); const r = await d.ctl.result.catch(() => null); d.ctl = null; if (r && r.blob.size >= 200) d.voice = r; }
        await saveTake(runId, mId, { tag: d.tag, text: (sh.querySelector('#rtTakeText') || { value: '' }).value, voice: d.voice, drop: d.drop, before });
        if (sh.isConnected) U.close();
      }
    });
  }
  async function saveTake(runId, mId, o) {
    const run = getRun(runId, site()), m = S.machine(mId); if (!run || !m) return;
    const it = item(run, m.id, true), old = takeOf(it), had = TK.given(old) ? old : null, text = String(o.text || '').trim().slice(0, 300);
    let voice = had && had.voice && !o.drop ? { key: had.voice, type: had.voiceType, secs: had.voiceSecs, mic: had.voiceMic, check: had.voiceCheck } : null, gone = null;
    if (o.voice) {
      const key = `take:${run.id}:${safeId(m.id)}:${Date.now()}`;
      try { await S.blobs.put(key, o.voice.blob); gone = voice && voice.key; voice = { key, type: o.voice.type, secs: o.voice.secs, mic: o.voice.mic, check: o.voice.check }; }
      catch (e) { toast("This phone's storage is full, so the voice note wasn't kept. The rest is saved.", 5000); }
    } else if (o.drop && had && had.voice) gone = had.voice;
    const tag = TK.TAG_WORD[o.tag] ? o.tag : '';
    it.take = tag || text || voice ? Object.assign({ tag, text, before: !!o.before, t: Date.now() }, voice ? { voice: voice.key, voiceType: voice.type || '', voiceSecs: voice.secs, voiceMic: voice.mic || 'unknown', voiceCheck: voice.check || 'unknown' } : {}) : { skipped: true, t: Date.now() };
    save();
    if (gone && gone !== (it.take && it.take.voice)) { try { await S.blobs.del(gone); } catch (e) { /* already gone */ } }
    if (st.view === 'walk' && st.mId === m.id && st.runId === run.id) refresh();
    toast(TK.given(it.take) ? 'Your take is saved with this machine.' : 'Skipped.');
  }
  function skipTake(runId, mId) {
    const run = getRun(runId, site()), m = S.machine(mId); if (!run || !m) return;
    const it = item(run, m.id, true); if (TK.given(takeOf(it))) return;
    it.take = { skipped: true, t: Date.now() }; save();
    if (st.view === 'walk' && st.mId === m.id && st.runId === run.id) refresh();
  }
  // Voice notes a run keeps (deleted with the run; carried in its protected file).
  const runVoiceKeys = run => (run.items || []).map(i => takeOf(i)).filter(t => t && typeof t.voice === 'string' && /^take:/.test(t.voice)).map(t => t.voice);

  // ---------- amps and grease: quick checks at the motor, never electrical tests ----------
  // On every machine by default (every machine type here is motor driven); the route setup turns it off for new routes (run.motor).
  // Amps are clamp-on readings in A per phase, set against the nameplate FLA (m.fla): percent of FLA and the imbalance between
  // phases, with plain notes for Ace. They never grade the machine or change its status.
  const motorOn = (run, m) => !!m && run.motor !== false && !(m.route && m.route.noAmps);
  const AMPS_SAFE = "For qualified people only, working to your site's electrical safety rules. Clamp-on reading, no panel work beyond that.";
  const r1 = v => String(Math.round(Number(v) * 10) / 10);
  // run: the walk these amps are on; the highest phase is compared with the same machine's earlier walks (AceTrend, a note only).
  const ampsPast = (run, m) => (window.AceTrend && run ? AceTrend.ampsAt(site(), m, { run }) : null);
  // The route's plain Amps check is asked here (ampsOnStep), so its last reading shows here, as it did on Checks ("Last: 7.8 A").
  function ampLast(m, a, run) {
    const it = run && (item(run, m.id) || blankItem()), c = it && (run.checks || []).find(k => ampsOnStep(run, m, it, k)), p = c && prevOf(site(), run, m.id), pv = p ? (p.it.readings || {}).Amps : undefined;
    if (!has(pv) || (p && TK.amps(p.it.amps).n)) return '';
    const hi = window.AceTrend ? AceTrend.maxPhase(a) : null;
    return `<p class="hint rt-alast" data-alast>${lastHtml(c, hi != null ? hi : undefined, pv, m)}</p>`;
  }
  function ampSay(m, a, run) {
    return ampSay0(m, a, run) + ampLast(m, a || {}, run);
  }
  function ampSay0(m, a, run) {
    const x = TK.amps(a, m.fla, ampsPast(run, m)), addFla = `<button class="btn btn-sm" type="button" data-act="edit-machine" data-id="${esc(m.id)}" data-walk="1">Add FLA</button>`;
    if (!x.n) return `<p class="rt-amsay"><span class="grow">${x.fla ? 'Nameplate FLA ' + esc(r1(x.fla)) + ' A.' : 'No nameplate FLA set.'} One reading is fine; three is better.</span>${x.fla ? '' : addFla}</p>`;
    return `<p class="rt-amsay"><span class="grow">${x.pct != null ? `<b>${esc(r1(x.pct))}%</b> of nameplate FLA (${esc(r1(x.fla))} A)` : 'No nameplate FLA set, so no percent.'}${x.imb != null ? ` · Imbalance <b>${esc(r1(x.imb))}%</b>` : x.n === 1 ? ' · Three phases show the imbalance.' : ''}</span>${x.pct != null ? '' : addFla}</p>`
      + x.notes.map(n => `<p class="rt-anote" data-anote>${AceIcons.svg('info', { size: 18 })}<span>${esc(n)}. A note for Ace to look at, not a grade.</span></p>`).join('');
  }
  function panelAmps(s, run, m, it, steps) {
    const a = it.amps || {}, g = it.grease || {}, first = steps && steps[0] && steps[0].k === 'amps' && takeFirst(run, m, it) ? takeRow(run, m, it, 'first') : '';
    const box = (k, lab) => `<div class="field"><label for="rtA_${k}">${lab}</label><input id="rtA_${k}" data-amp="${k}" type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" placeholder="A" value="${esc(has(a[k]) ? a[k] : '')}"></div>`;
    return `<h3>Amps and grease</h3>${first}
      <p class="rt-safe">${esc(AMPS_SAFE)}</p>
      <div class="rt-amps" role="group" aria-label="Amps per phase">${box('l1', 'L1')}${box('l2', 'L2')}${box('l3', 'L3')}</div>
      <div data-ampsay>${ampSay(m, a, run)}</div>${meterPicHtml(it)}
      <div class="field rt-pfw rt-grease"><span class="flabel" id="rtGrH">Greased today?</span><div class="rt-pf" role="group" aria-labelledby="rtGrH">${['yes', 'no'].map(v =>
        `<button type="button" class="pf-${v === 'yes' ? 'pass' : 'fail'}" data-act="grease" data-v="${v}" aria-pressed="${g.done === (v === 'yes')}">${v === 'yes' ? 'Yes' : 'No'}</button>`).join('')}</div>
        <div class="rt-grmore" data-grmore${g.done === true ? '' : ' hidden'}><div class="field"><label for="rtGrShots">Shots</label><input id="rtGrShots" data-grease="shots" type="text" inputmode="numeric" autocomplete="off" value="${esc(has(g.shots) ? g.shots : '')}"></div>
          <div class="field"><label for="rtGrNote">Note <small>optional</small></label><input id="rtGrNote" data-grease="note" type="text" autocomplete="off" placeholder="Like: purged old grease" value="${esc(g.note || '')}"></div></div></div>${thermalStepOf(run, m, it) === 'amps' ? thermalHtml(run, m, it) : ''}`;
  }
  // Where the temperature was taken: one tap, kept with the reading (it.tempWhere).
  // one: the thermal picture is open under it too, so one set of chips says where for both (see oneWhere).
  const tempWhereHtml = (run, m, it, one) => `<div class="rt-twhere"><span class="flabel" id="rtTwH">${one ? 'Where <small>temperature and hottest spot</small>' : 'Temperature taken at'}</span><div class="rt-wchips" role="group" aria-labelledby="rtTwH">${TK.WHERE.map(w =>
    `<button type="button" class="chip" data-act="twhere" data-v="${esc(w)}"${one ? ' data-both="1"' : ''} aria-pressed="${(it.tempWhere || (one && (TK.thermalOf(it) || {}).where)) === w}">${esc(w)}</button>`).join('')}</div><div data-tsay>${tempSay(run, m, it)}</div></div>`;
  // The Temperature check and an open thermal picture on the same Checks step: one "where" for both (the gun and the camera point
  // at the same place), unless the two were already set apart, when both sets show as before and nothing is lost.
  const thermalOpen = it => { const th = TK.thermalOf(it) || {}; return !!(TK.picOk(th.pic) || TK.tempNum(th.hot) != null || TK.whereOk(th.where)); };
  const oneWhere = (run, m, it) => { if (!TK || thermalStepOf(run, m, it) !== 'checks' || !otherChecks(run, m, it).some(c => c.label === 'Temperature') || !thermalOpen(it)) return false;
    const a = TK.whereOk(it.tempWhere), b = TK.whereOk((TK.thermalOf(it) || {}).where); return !a || !b || a === b; };
  // The earlier temperatures at one place on this machine (AceTrend.tempsAt: a thermal hottest spot or the Temperature check there).
  const tempPast = (run, m, where) => (window.AceTrend && run && where ? AceTrend.tempsAt(site(), m, where, { run }) : null);
  // The Temperature check taken at a place, against its usual there (the one trend rule): 20 °F or more over gets a note, never a grade.
  function tempSay(run, m, it) {
    const w = TK.whereOk(it && it.tempWhere), c = (run && run.checks || []).find(x => x && x.label === 'Temperature'), inF = !c || !c.unit || /F/i.test(c.unit);
    const v = w && inF ? TK.tempNum((it.readings || {}).Temperature) : null, u = v != null && window.AceTrend ? AceTrend.temp(v, tempPast(run, m, w) || [], w) : null;
    return u && u.state === 'up' ? `<p class="rt-anote" data-tnote>${AceIcons.svg('info', { size: 18 })}<span>${esc(u.words)}. A note for Ace to look at, not a grade.</span></p>` : '';
  }
  const paintTempSay = (run, m) => { const el = main.querySelector('[data-tsay]'), it = item(run, m.id); if (el) el.innerHTML = it ? tempSay(run, m, it) : ''; };

  // ---------- thermal picture and meter screenshot: quick checks, pictures from the tool's own app ----------
  // A phone web app can't reach a thermal camera or a Bluetooth clamp meter, so the tech shares the picture from the tool's own
  // app (FLIR ONE and the like) or takes one, and types the hottest spot. On the Checks step, under the Temperature, because it is
  // a temperature; the Amps step keeps amps and grease (and the meter screenshot beside the amps). With no Checks step on the route
  // it sits on the Amps step. Kept in AceStore.blobs like route photos (route-take.js has the data). A note, never a grade.
  const PIC_ORIG_MAX = 2 * 1048576;   // the file as shared is kept too when it is 2 MB or less (a radiometric JPG keeps its data)
  const thermalStepOf = (run, m, it) => (otherChecks(run, m, it).length ? 'checks' : motorOn(run, m) ? 'amps' : '');
  // The last typed temperature at the same spot on an earlier walk of this machine: a thermal hottest spot, or the Temperature check
  // taken at that spot (in °F). No spot picked: only an earlier hottest spot with no spot picked either.
  function lastTempAt(s, run, m, where) {
    const t0 = Number(run.started) || Date.now(); let best = null;
    runs(s).forEach(r => {
      if (!r || r === run || r.id === run.id || !Array.isArray(r.items)) return;
      const t = Number(r.started) || Number(r.finished) || 0; if (!(t > 0 && t < t0)) return;
      const it = r.items.find(i => i && i.machineId === m.id); if (!it) return;
      const th = TK.thermalOf(it), c = (Array.isArray(r.checks) ? r.checks : []).find(x => x && x.label === 'Temperature'), inF = !c || !c.unit || /F/i.test(c.unit);
      let v = th && TK.tempNum(th.hot) != null && TK.whereOk(th.where) === where ? TK.tempNum(th.hot) : null;
      if (v == null && where && inF && TK.whereOk(it.tempWhere) === where) v = TK.tempNum((it.readings || {}).Temperature);
      if (v != null && (!best || t > best.t)) best = { v, t };
    });
    return best;
  }
  // past: the earlier temperatures at the hottest spot's place (AceTrend.tempsAt); 2 or more use the one trend rule, else last time.
  function thermalSay(th, past) {
    const hot = TK.hotterLine(th, past), p = th && TK.tempNum(th.prev);
    if (hot) return `<p class="rt-anote" data-thnote>${AceIcons.svg('info', { size: 18 })}<span>${esc(hot)}. A note for Ace to look at, not a grade.</span></p>`;
    return th && TK.tempNum(th.hot) != null && p != null ? `<p class="hint" data-thlast>Last time here: ${esc(r1(p))} °F${th.prevT ? ' (' + esc(fmtDate(th.prevT)) + ')' : ''}.</p>` : '';
  }
  const picRow = (kind, pic, label, sub, addWord) => pic
    ? `<div class="rt-pic on" data-pic="${kind}"><img alt="${esc(label)}" data-pkey="${esc(pic)}"><span class="grow"><b>${esc(label)}</b><small>Kept with this machine</small></span><button class="btn btn-sm" type="button" data-act="pic-del" data-kind="${kind}" aria-label="Remove ${esc(label.toLowerCase())}">Remove</button></div>`
    : `<div class="rt-pic" data-pic="${kind}"><span class="rt-pic-i" aria-hidden="true">${AceIcons.svg('photo', { size: 22 })}</span><span class="grow"><b>${esc(label)}</b><small>${esc(sub)}</small></span><button class="btn btn-sm" type="button" data-act="pic-add" data-kind="${kind}">${esc(addWord)}</button></div>`;
  function thermalHtml(run, m, it) {
    const th = TK.thermalOf(it) || {}, hot = TK.tempNum(th.hot), open = thermalOpen(it), one = oneWhere(run, m, it);
    const more = open ? `<div class="rt-thmore"><div class="field rt-thot"><label for="rtThHot">Hottest spot <small>°F</small></label><input id="rtThHot" data-thot type="text" inputmode="decimal" enterkeyhint="done" autocomplete="off" placeholder="°F" value="${esc(hot != null ? th.hot : '')}"></div>
        ${one ? '' : `<div class="rt-twhere"><span class="flabel" id="rtThwH">Hottest at</span><div class="rt-wchips" role="group" aria-labelledby="rtThwH">${TK.WHERE.map(w =>
          `<button type="button" class="chip" data-act="thwhere" data-v="${esc(w)}" aria-pressed="${th.where === w}">${esc(w)}</button>`).join('')}</div></div>`}
        <div data-thsay>${thermalSay(th, tempPast(run, m, TK.whereOk(th.where)))}</div></div>` : '';
    return `<div class="rt-thermal" data-thermal>${picRow('thermal', TK.picOk(th.pic), 'Thermal picture', "From the camera's app", 'Add picture')}${more}</div>`;
  }
  const meterPicHtml = it => { const mp = TK.meterPicOf(it) || {}; return `<div class="rt-mpic" data-mpic>${picRow('meter', TK.picOk(mp.pic), 'Meter screenshot', "Optional: from the meter's app", 'Add')}</div>`; };
  // Thermal check changes: the hottest spot, where, or the picture. The last temperature at that spot is looked up again each time.
  function setThermal(run, m, patch) {
    const it = item(run, m.id, true), one = !!TK && thermalStepOf(run, m, it) === 'checks' && otherChecks(run, m, it).some(c => c.label === 'Temperature'), th = Object.assign({}, TK.thermalOf(it) || {}, patch);
    Object.keys(th).forEach(k => { if (th[k] == null || th[k] === '') delete th[k]; });
    // One set of chips for both: a picture or hottest spot added after the place was tapped takes that place too.
    if (one && !('where' in patch) && !TK.whereOk(th.where) && TK.whereOk(it.tempWhere) && (TK.picOk(th.pic) || TK.tempNum(th.hot) != null)) th.where = it.tempWhere;
    const hot = TK.tempNum(th.hot), p = hot != null ? lastTempAt(site(), run, m, TK.whereOk(th.where)) : null;
    if (p) { th.prev = p.v; th.prevT = p.t; } else { delete th.prev; delete th.prevT; }
    if (!TK.picOk(th.pic) && hot == null && !TK.whereOk(th.where)) delete it.thermal; else { th.t = Date.now(); it.thermal = th; }
    if (it.status) syncLog(run, m, it); else save();
    const say = main.querySelector('[data-thsay]'); if (say) say.innerHTML = thermalSay(it.thermal, it.thermal ? tempPast(run, m, TK.whereOk(it.thermal.where)) : null);
    return it;
  }
  // A picture from the picker: a copy of at most 1600 px (JPEG) to show, and the file as shared when it is 2 MB or less.
  async function addPic(run, m, kind, file) {
    const it = item(run, m.id, true), t = Date.now(), key = `photo:${run.id}:${safeId(m.id)}:${kind === 'meter' ? 'meter' : 'thermal'}-${t}`;
    const small0 = file.size <= PIC_ORIG_MAX;
    let pic = null; try { pic = await shrink(file); } catch (e) { pic = null; }
    if (!pic) { if (!small0) { toast("Could not read that picture. Try a JPEG or PNG, or take one."); return false; } pic = file; }
    askPersist();
    const keys = [];
    try {
      await S.blobs.put(key, pic); keys.push(key);
      if (pic !== file && small0 && /^image\//.test(file.type || '')) { await S.blobs.put(key + '-orig', file); keys.push(key + '-orig'); }
    } catch (e) { for (const k of keys) { try { await S.blobs.del(k); } catch (er) { /* gone */ } } toast('Could not save the picture on this phone'); return false; }
    const rec = { pic: key, type: String(file.type || '').slice(0, 40), t };
    if (keys[1]) rec.orig = keys[1];
    const was = kind === 'meter' ? TK.meterPicOf(it) : TK.thermalOf(it), old = was ? [was.pic, was.orig].map(TK.picOk).filter(Boolean) : [];
    if (kind === 'meter') { it.meterPic = rec; if (it.status) syncLog(run, m, it); else save(); }
    else { const th = Object.assign({}, TK.thermalOf(it) || {}); delete th.orig; delete th.type; setThermal(run, m, Object.assign(th, rec)); }
    for (const k of old) { try { await S.blobs.del(k); } catch (e) { /* gone */ } }
    toast(kind === 'meter' ? 'Meter screenshot added' : 'Thermal picture added');
    return true;
  }
  async function removePic(run, m, kind) {
    const it = item(run, m.id); if (!it) return;
    const was = kind === 'meter' ? TK.meterPicOf(it) : TK.thermalOf(it); if (!was) return;
    const keys = [was.pic, was.orig].map(TK.picOk).filter(Boolean);
    if (kind === 'meter') { delete it.meterPic; if (it.status) syncLog(run, m, it); else save(); }
    else { const th = Object.assign({}, was); delete th.pic; delete th.orig; delete th.type; it.thermal = th; setThermal(run, m, {}); }
    for (const k of keys) { try { await S.blobs.del(k); } catch (e) { /* gone */ } }
  }
  async function drawPics() { for (const img of main.querySelectorAll('img[data-pkey]')) { const u = await photoUrl(img.dataset.pkey); if (u) img.src = u; } }
  const runPicKeys = run => (run && Array.isArray(run.items) ? run.items : []).flatMap(i => TK.picKeys(i));

  // ---------- the walk: top bar, step rail, one step panel, one big next step ----------
  // st.step is page state only: 'spot' (record a spot), 'meter' (its result and the handheld meter), 'checks', 'status'.
  // null means "work it out" (defaultStep), which happens on every machine change and after a reading.
  const sensorRunOf = run => canListen() || run.items.some(i => hasVib(i, S.machine(i.machineId)));
  // The typed Vibration box is for a route walked without the sensor (as before): shown with the other checks then.
  const showTypedOf = (run, m, it) => !hasVib(it, m) && (!sensorRunOf(run) || has(it.readings.Vibration));
  // A plain "Amps" number check (no watch or call line) is asked on the Amps step instead, per phase, so it is not asked twice. A value
  // already typed in it stays on Checks, so nothing typed disappears.
  const ampsOnStep = (run, m, it, c) => c.label === 'Amps' && c.type === 'number' && motorOn(run, m) && !has(c.warn) && !has(c.alert) && !has((it.readings || {}).Amps);
  const otherChecks = (run, m, it) => (run.checks || []).filter(c => (c.label !== 'Vibration' || showTypedOf(run, m, it)) && !ampsOnStep(run, m, it, c));
  const vibOnOf = (run, m, it) => hasVibCheck(run) || ptsOf(it, m).length > 0;
  // After the last spot: Checks while the machine has no status yet (nothing set it), else straight to Status, where the readings
  // already set it; Checks stays one tap away on the rail. A GOOD two-spot machine is then 5 taps: Record, Next, Record, Next,
  // Next machine (S10+B7). (forward is kept for the callers; it no longer forces Checks.)
  function afterSpots(run, m, it, forward) {   // eslint-disable-line no-unused-vars
    const oc = otherChecks(run, m, it);
    if (oc.length && !it.status && !oc.some(c => has(it.readings[c.label]))) return 'checks';
    return 'status';
  }
  function defaultStep(run, m, it) {
    const sp = selSpot(it, m), p = pointFor(it, m, sp.id, false);
    if (st.after && st.after.mId === m.id && st.after.spotId === sp.id) return 'meter';
    if (it.status === 'NC' && !st.pickSpot) return 'status';
    if (vibOnOf(run, m, it)) {
      if (st.pickSpot) return p && (recorded(p.vib) || p.vib || (p.meter && has(p.meter.val))) ? (p.vib && !recorded(p.vib) ? 'spot' : 'meter') : 'spot';
      if ((canListen() || ptsOf(it, m).length) && !spotOk(it, m, sp.id)) return 'spot';
    }
    return afterSpots(run, m, it);
  }
  // Steps of this machine in walk order, for the rail and for Back.
  function stepsOf(run, m, it) {
    const out = [];
    if (vibOnOf(run, m, it)) spotsFor(m, it).forEach(x => out.push({ k: 'spot', id: x.id, name: x.name }));
    if (otherChecks(run, m, it).length) out.push({ k: 'checks' });
    if (motorOn(run, m)) out.push({ k: 'amps' });
    out.push({ k: 'status' });
    return out;
  }
  const stepIndex = (steps, step, spotId) => steps.findIndex(x => (step === 'spot' || step === 'meter') ? x.k === 'spot' && x.id === spotId : x.k === step);
  const blankItem = () => ({ status: '', readings: {}, photos: [], notes: '', action: '', ncReason: '' });

  function renderWalk(s, run) {
    const list = walkList(s, run);
    if (!list.length) { st.view = 'home'; return renderHome(s); }
    let idx = list.findIndex(m => m.id === st.mId);
    if (idx < 0) { idx = list.findIndex(m => !(item(run, m.id) || {}).status); if (idx < 0) idx = 0; }
    const m = list[idx]; st.mId = m.id;
    if (run.at !== m.id) { run.at = m.id; saveSoon(); }
    if (st.after && st.after.mId !== m.id) setAfter(run, null);
    const it = item(run, m.id) || blankItem();
    const sp = selSpot(it, m);
    st.spot = sp.id;
    let step = st.step || defaultStep(run, m, it);
    if (step === 'checks' && !otherChecks(run, m, it).length) step = 'status';
    if (step === 'amps' && !motorOn(run, m)) step = 'status';
    if ((step === 'spot' || step === 'meter') && !vibOnOf(run, m, it)) step = afterSpots(run, m, it);
    st.step = step; st.pickSpot = false; if (step !== 'meter' || !keysOpen(m, sp)) st.keys = null;
    const steps = stepsOf(run, m, it), si = stepIndex(steps, step, sp.id), recNow = !!(st.rec && !st.rec.done);
    const done = list.filter(x => wholeDone(run, x)).length;
    const panel = step === 'spot' ? panelSpot(s, run, m, it, sp, steps, recNow) : step === 'meter' ? panelMeter(s, run, m, it, sp, steps)
      : step === 'checks' ? panelChecks(s, run, m, it, steps) : step === 'amps' ? panelAmps(s, run, m, it, steps) : panelStatus(s, run, m, it, steps, idx, list);
    main.innerHTML = `<div class="rt-top"><div class="rt-trow">
        <button class="rt-ibtn" type="button" data-act="list" aria-label="All machines on this route">${svg('list')}</button>
        <div class="rt-where"><b><span class="nm">${esc(mName(m))}</span></b><small><span class="rw-mw">Machine </span>${idx + 1} of ${list.length} · <span data-done>${done}</span> done<span data-tag hidden>${stTag(it.status)}</span></small>${CRIT_SAY[critOf(m)] ? `<small class="rt-crit">${CRIT_SAY[critOf(m)]}</small>` : ''}</div>
        <button class="btn rt-rev" type="button" data-act="review">Review</button></div>
        ${segsHtml(run, list, m.id)}<div data-bar hidden style="width:${Math.round(100 * done / list.length)}%"></div></div>
      <div data-full${st.full ? '' : ' hidden'}>${warnBox(FULL)}</div>
      <article class="rt-machine" data-mid="${esc(m.id)}" data-step="${step}">
        ${railHtml(run, m, it, steps, si, step, sp)}
        <section class="rt-step${recNow ? ' is-rec' : ''}" aria-live="off">${panel}</section>
      </article>`;
    const bar = document.createElement('div');
    bar.className = 'rt-bar' + (step === 'spot' ? ' rw-rec' : '') + (recNow ? ' now' : '');
    bar.innerHTML = barHtml(run, m, it, sp, step, steps, si, idx, list, recNow);
    bar.addEventListener('click', onClick);
    main.after(bar);   // right after the walk, so the focus order runs page, then the bar
    paintStatus(run, m); paintBar(); if (step === 'meter') paintSave();
    if (step === 'status') drawThumbs(run, m);
    if (main.querySelector('img[data-pkey]')) drawPics();
    if (st.animate) { const p = main.querySelector('.rt-step'); if (p) p.classList.add('rt-in'); st.animate = false; try { window.scrollTo(0, 0); } catch (e) { /* jsdom */ } }
  }

  // The rail: a square per spot (its number, or the shape of its level once recorded), then Checks, then Status. It always fits the
  // width; many spots wrap onto a second line. A spot that needs another go (phone-mic reading, left out) shows a "!". Any is a jump.
  function railHtml(run, m, it, steps, si, step, sp) {
    const own = spotsOf(m), nDone = own.filter(x => spotOk(it, m, x.id)).length;
    const missing = spotsLeft(run, m);
    const cells = steps.map((x, i) => {
      const on = i === si, cur = on ? ' aria-current="step"' : '';
      if (x.k === 'spot') {
        // left out: a spot with no reading that the walk has already gone past
        const p = pointFor(it, m, x.id, false), v = p && p.vib, tab = tabReading(it, m, x.id), ok = recorded(v) || !!tab, bad = v && !recorded(v), left = missing && i < si && missing.missing.some(y => y.id === x.id) && !bad;
        const g = ok ? (tab ? tab.level || vibLevel(tab.val, null, m) || 0 : graded(v) ? vibLevel(v.overall, v.twoXoverOneX, m) || 0 : 0) : null;
        return `<button type="button" class="rt-pill rt-spot${ok ? ' done' : ''}${bad || left ? ' warn' : ''}${on ? ' on' : ''}" data-act="spot" data-spot="${esc(x.id)}" aria-pressed="${x.id === sp.id}"${cur}>
          <span class="n" aria-hidden="true">${ok ? shape(g, 22) : bad || left ? '!' : i + 1}</span>${ok ? '<span class="sr">✓ </span>' : ''}<b class="sr">${esc(x.name)}</b><small class="sr"> ${tab ? 'Vibration tab ' + esc(hhmm(tab.t)) + ', ' + Number(tab.val).toFixed(3) + ' ' + WORD[g || 0] : chipLine(m, p)}</small></button>`;
      }
      if (x.k === 'checks') {
        const any = otherChecks(run, m, it).some(c => has(it.readings[c.label]));
        return `<button type="button" class="rt-pill w${any ? ' done' : ''}${on ? ' on' : ''}" data-act="step" data-step="checks"${cur}><b>Checks</b></button>`;
      }
      if (x.k === 'amps') {
        const any = TK.amps(it.amps).n > 0 || !!(it.grease && (it.grease.done === true || it.grease.done === false));
        return `<button type="button" class="rt-pill w${any ? ' done' : ''}${on ? ' on' : ''}" data-act="step" data-step="amps"${cur}><b>Amps</b></button>`;
      }
      const g = grade5(it, m);
      return `<button type="button" class="rt-pill w${g != null ? ' done' : ''}${on ? ' on' : ''}" data-act="step" data-step="status"${cur}><b>Status</b></button>`;
    });
    return `<nav class="rt-rail" aria-labelledby="rtSpH"><span id="rtSpH" class="sr">Steps on this machine${own.length > 1 ? ': spots ' + nDone + ' of ' + own.length + ' recorded' : ''}</span>${cells.join('')}</nav>`;
  }
  // Who this machine is, on Status: what the last walk said to do, what another tool said, and Edit. Quiet, under the answer.
  function aboutHtml(s, run, m) {
    const p = prevOf(s, run, m.id), spec = [m.hp && m.hp + ' HP', m.rpm && m.rpm + ' RPM'].filter(Boolean).map(esc).join(' · ');
    return `<div class="rt-about">${p ? `<p class="rw-lastwalk"><b>Last route, ${esc(fmtDate(p.run.finished))}:</b> ${lvMark(ST_LV[p.it.status] || 0, LABEL[p.it.status])}${p.it.action ? `<span class="act">${esc(p.it.action)}</span>` : ''}</p>` : ''}${condHtml(m)}
      <div class="rt-mrow"><span class="grow rt-meta">${[metaLine(m), spec].filter(Boolean).join(' · ')}</span>
      <button class="btn btn-sm${m.hp ? '' : ' rt-addhp'}" type="button" data-act="edit-machine" data-id="${esc(m.id)}" data-walk="1" aria-label="${m.hp ? 'Edit machine' : 'Add HP (edit machine)'}">${m.hp ? 'Edit' : 'Add HP'}</button></div></div>`;
  }
  const spotKick = (m, it, sp) => { const all = spotsFor(m, it), i = all.findIndex(x => x.id === sp.id); return all.length > 1 ? 'Spot ' + (i + 1) + ' of ' + all.length : 'Vibration'; };
  const spotTitle = (m, it, sp) => spotsFor(m, it).length > 1 || sp.name !== 'Machine' ? sp.name : 'Vibration reading';
  function panelSpot(s, run, m, it, sp, steps, recNow) {
    const pt = pointFor(it, m, sp.id, false), v = pt && pt.vib && typeof pt.vib === 'object' ? pt.vib : null, multi = spotsFor(m, it).length > 1;
    const msg = st.recMsg && st.recMsg.mId === m.id && st.recMsg.spotId === sp.id ? st.recMsg : null;
    const busy = st.busy && st.busy.mId === m.id && st.busy.spotId === sp.id;
    if (busy) return `<div class="rt-kick">${esc(spotKick(m, it, sp))}</div><h3>${esc(spotTitle(m, it, sp))}</h3>
      <div class="rt-vib rt-zone"><div class="rt-slot busy" role="status">Working out the reading…</div></div>`;
    const head = `<div class="rt-kick">${esc(spotKick(m, it, sp))}${recNow ? ' · recording' : ''}</div><h3>${esc(spotTitle(m, it, sp))}</h3>`;
    if (recNow) return `${head}<p class="lead">Hold still. It saves by itself at 10 s.</p>
      <div class="rt-vib rt-zone"><div class="rt-slot live" data-live></div><p class="hint" data-recmsg role="status"></p></div>`;
    // One picture, one line, one button. Direction, mounting, not running, meter only and WAV file are under More.
    const done = v && recorded(v), n = done && graded(v) ? vibLevel(v.overall, v.twoXoverOneX, m) : 0, bad = v && !done, tab = !v && tabReading(it, m, sp.id);
    const under = tab ? `<div class="rw-kept rw-tab"><span><span class="w">Vibration tab ${esc(hhmm(tab.t))}</span> ${lvMark(tab.level || vibLevel(tab.val, null, m))} <small>${esc(Number(tab.val).toFixed(3))} in/s</small></span><button class="btn btn-sm" type="button" data-act="tab-next">Keep it</button></div>
      <p class="hint" data-tabsay>Taken today on the Vibration tab, so it counts on this route. Record to take it again here.</p>` : done ? `<div class="rw-kept"><span><span class="w">Recorded${v.t ? ' ' + esc(hhmm(v.t)) : ''}</span> ${n ? lvMark(n) : '<b>not graded</b>'}</span><button class="btn btn-sm" type="button" data-act="keep">Keep it</button></div>` : bad || (msg && msg.warn) ? '' : lastLine(s, run, m, sp);
    // In the claude.ai copy a refused mic only means "no mic here": the next tap plays a sample, so it is said calmly, not as a warning.
    if (msg && msg.warn && window.AceArtifact && window.AceArtifact.mic === 'off' && /^Microphone access is off|^The mic isn't/.test(msg.text)) msg.warn = false;
    const say = msg ? `<div class="rw-msg${msg.warn ? ' warn' : ''}"><p class="${msg.warn ? 'notice warn rt-warn' : 'hint'}" data-recmsg role="status">${esc(msg.text)}</p>
        ${msg.anyway ? '<button class="btn btn-sm" type="button" data-act="rec-anyway">Record anyway</button>' : ''}${msg.warn ? '<button class="btn btn-sm" type="button" data-act="vib">Use a WAV file</button>' : ''}</div>` : '<p class="hint" data-recmsg role="status"></p>';
    return `${head}${takeFirst(run, m, it) || (TK && TK.given(takeOf(it)) && !gradeShown(it, m)) ? takeRow(run, m, it, 'first') : ''}
      <div class="rt-vib rt-zone">${bad ? vibHtml(m, it, pt, multi ? sp : null, true) : msg && msg.warn ? '' : `<div class="rw-art">${spotArt(m, sp)}</div><p class="lead">${esc(spotSay(m, it, sp))}</p>`}</div>
      ${say}${under}${m.hp ? '' : `<button class="rw-last rw-hp" type="button" data-act="edit-machine" data-id="${esc(m.id)}" data-walk="1"><span>No HP set, so it may read high.</span> <b>Add HP</b></button>`}`;
  }
  // The keypad: big keys for gloves. Each key edits the box and fires input, so the half-typed rules of meterNum hold.
  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
  const keysOpen = (m, sp) => st.keys === m.id + '|' + sp.id;
  function openKeys(run, m) {
    const sp = selSpot(item(run, m.id) || blankItem(), m); st.step = 'meter'; st.spot = sp.id; st.keys = m.id + '|' + sp.id; st.animate = true; render();
    const box = main.querySelector('#rtMeter'); if (box) { try { box.focus({ preventScroll: true }); } catch (e) { box.focus(); } }
  }
  function panelMeter(s, run, m, it, sp, steps) {
    const pt = pointFor(it, m, sp.id, false), multi = spotsFor(m, it).length > 1, v = pt && pt.vib && typeof pt.vib === 'object' ? pt.vib : null;
    const mt = (pt && pt.meter) || {}, tool = mt.tool || setup(s).meterTool || METER_DEF;
    const point = mt.point != null ? mt.point : multi ? sp.name : (rinfo(m).meterPoint || '');
    const busy = st.busy && st.busy.mId === m.id && st.busy.spotId === sp.id;
    const pre = busy && st.busy.pre;   // the level is worked out; the recording is still being saved
    const tile = busy ? (pre && pre.level ? bandHtml(pre.level, multi ? sp.name : 'Sensor reading', Number(pre.out.overall).toFixed(3), ' busy', st.busy.sample)
      : `<div class="rt-res busy"><div class="rw-btop"><span class="k">${esc(multi ? sp.name : 'Sensor reading')}</span></div><div class="rt-work">Working out the reading…</div></div>`)
      : v ? vibHtml(m, it, pt, multi ? sp : null)
      : `<div class="rt-res none"><div class="grow"><div class="k">${esc(sp.name !== 'Machine' ? sp.name : 'This machine')}</div><div>No sensor reading here yet.</div><div class="rt-side" data-side>${sideHtml(pt)}</div></div>${canListen() || playsSample(m) ? `<button class="btn btn-sm" type="button" data-act="rec-again" aria-label="Record 10 seconds of vibration on ${esc(mName(m) + (multi ? ', ' + sp.name : ''))}">Record</button>` : ''}</div>`;
    // The answer first. The keypad opens only when asked for; a meter value already in shows as one line with Change.
    if (!keysOpen(m, sp)) return `<div class="rt-vib">${tile}</div>
      <button class="btn btn-block rw-addm" type="button" data-act="meter-open">${has(mt.val) ? `<span>${esc(tool)}: <b>${esc(Number(mt.val).toFixed(3))}</b> in/s</span><span class="chg">Change</span>` : 'Add meter reading'}</button>`;
    return `<div class="rt-vib">${tile}</div>
      <div class="rt-meter" data-mid="${esc(m.id)}" data-spot="${esc(sp.id)}">
        <div class="rt-mlab"><label for="rtMeter">${multi || sp.name !== 'Machine' ? 'Meter<span class="sr"> at ' + esc(sp.name) + '</span>' : 'Meter reading'}<span class="sr"> (in/s) from the handheld meter, kept apart from the sensor</span></label>
          <details class="rt-mtool"><summary><span>${esc(tool)}${point && point !== sp.name ? ' · ' + esc(point) : ''}</span>${AceIcons.svg('edit', { size: 18 })}<span class="sr"> Change meter or point</span></summary>
            <div class="grid2"><div class="field"><label for="rtMeterTool">Which meter</label><input id="rtMeterTool" data-meter="tool" autocomplete="off" value="${esc(tool)}"></div>
              <div class="field"><label for="rtMeterPt">Point and direction</label><input id="rtMeterPt" data-meter="point" autocomplete="off" value="${esc(point)}" placeholder="Motor DE, H"></div></div></details></div>
        <div class="rt-mbox"><input id="rtMeter" data-meter="val" type="text" inputmode="none" autocomplete="off" value="${esc(has(mt.val) ? mt.val : '')}" placeholder="0.000"><span class="u">in/s</span></div>
        <div class="rt-keys" role="group" aria-label="Number keys">${KEYS.map(k => `<button type="button" data-kp="${k}" tabindex="-1"${k === 'del' ? ' aria-label="Delete" class="fn"' : k === '.' ? ' aria-label="Point" class="fn"' : ''}>${k === 'del' ? svg('bksp', 1.8) : k}</button>`).join('')}</div>
      </div>`;
  }
  function panelChecks(s, run, m, it, steps) {
    const p = prevOf(s, run, m.id), pv = p ? p.it.readings || {} : {};
    const reading = (c0, n) => {
      const c = checkLimits(c0, m), v = it.readings[c.label], id = 'rd_' + n;
      if (c.type === 'pass') return `<div class="field rt-pfw"><span class="flabel" id="${id}">${esc(c.label)}</span><div class="rt-pf" role="group" aria-labelledby="${id}">${['pass', 'fail'].map(x =>
        `<button type="button" class="pf-${x}" data-act="pf" data-label="${esc(c.label)}" data-v="${x}" aria-pressed="${v === x}">${AceIcons.svg(x === 'pass' ? 'check' : 'close', { size: 22 })}${x === 'pass' ? 'Pass' : 'Fail'}</button>`).join('')}</div><div class="hint" data-last="${esc(c.label)}">${lastHtml(c, v, pv[c.label], m)}</div></div>`;
      const lim = c.type === 'number' && (has(c.warn) || has(c.alert)) ? ` <small>${[[c.warn, 'watch'], [c.alert, 'call']].filter(x => has(x[0])).map(x => `${x[1]} ${c.dir === 'low' ? 'under' : 'at'} ${esc(x[0])}`).join(', ')}</small>` : '';
      const input = `<input id="${id}" data-rd="${esc(c.label)}" ${c.type === 'number' ? 'type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off"' : 'type="text"'} value="${esc(v == null ? '' : v)}">`;
      return `<div class="field"><label for="${id}">${esc(c.label)}${c.unit ? ' (' + esc(c.unit) + ')' : ''}${lim}</label>${input}<div class="hint" data-last="${esc(c.label)}">${lastHtml(c, v, pv[c.label], m)}</div></div>`;
    };
    const oc = otherChecks(run, m, it);
    const nums = oc.filter(c => c.type !== 'pass'), pfs = oc.filter(c => c.type === 'pass');
    const first = steps[0] && steps[0].k === 'checks' && takeFirst(run, m, it) ? takeRow(run, m, it, 'first') : '';
    return `<h3>Checks</h3>${first}<p class="lead">Skip any you didn't take.</p>
      <div class="rt-readings">${nums.map(c => reading(c, oc.indexOf(c))).join('')}</div>${TK && oc.some(c => c.label === 'Temperature') ? tempWhereHtml(run, m, it, oneWhere(run, m, it)) : ''}${thermalStepOf(run, m, it) === 'checks' ? thermalHtml(run, m, it) : ''}${pfs.map(c => reading(c, oc.indexOf(c))).join('')}`;
  }
  // The answer as a band, the same family as the result screen: who says so, then the level as its shape and its word.
  function bandHtml(n, k, val, cls, sample) {
    return `<div class="rt-res g${n}${cls || ''}"><div class="rw-btop"><span class="k">${sample ? sampleTag() : ''}${esc(k)}${val ? `<span class="sr">: ${sample ? 'sample reading, made up' : 'sensor'}</span>` : ''}</span>${val ? `<span class="v">${esc(val)} <small>in/s rms</small></span>` : ''}</div>
      <div class="rt-gw"><span class="sr">Vibration grade </span>${shape(n, 30)}${U.level(n)}</div></div>`;
  }
  // The status band: what sets the status now. Repainted by paintStatus without rebuilding the panel.
  function sayHtml(run, m, it) {
    const s0 = stOf(it.status);
    if (!s0) return `<div class="rt-say s-none" data-say><small>Nothing recorded sets it yet</small><div class="big">Pick a status</div></div>`;
    const from = s0 === 'NC' ? 'Not checked' : it.autoSet && !it.picked ? 'Readings say' : 'You marked';
    // Set by the readings: their own five words (a FIX SOON reading says FIX SOON, not WATCH IT), as on every other screen.
    const g = from === 'Readings say' ? grade5(it, S.machine(it.machineId) || m) : null, n = g ? g : ST_LV[s0];
    // A made-up SAMPLE reading (sample plant) says so here too: it is never mistaken for a measured one (S2).
    const smp = from === 'Readings say' && itemSample(it, S.machine(it.machineId) || m) ? ' <span class="rt-sample" data-sample>SAMPLE</span> made-up reading' : '';
    return `<div class="rt-say s${n}" data-say><small>${esc(from)}${smp}</small><div class="big">${shape(n, 30)}<span>${esc(s0 === 'NC' ? (it.ncReason || 'Not running') : g ? WORD[g] : LABEL[s0])}</span></div></div>`;
  }
  const quieter = it => it.autoSet && !it.picked ? 'Set from the readings. Tap to change.' : 'Your call. Readings set it until you tap one.';
  function panelStatus(s, run, m, it, steps, idx, list) {
    const l = spotsLeft(run, m);
    const tabs = tabList(it, m);
    return `<h3 id="rtStH">Machine status</h3>
      ${sayHtml(run, m, it)}${disagreeOf(it, m) ? `<p class="rt-disagree" data-disagree>${esc(disagreeOf(it, m))}</p>` : ''}${tabs.length ? `<p class="rt-tabs" data-tabs><b>From the Vibration tab today:</b> ${tabs.map(x => `${esc(x.sp.name)} ${esc(WORD[x.r.level || vibLevel(x.r.val, null, m)] || '')} ${esc(Number(x.r.val).toFixed(3))}`).join(', ')} in/s</p>` : ''}
      <div class="rt-hint" data-hint hidden></div>
      <p class="rt-stq" id="rtStQ">${quieter(it)}</p>
      <div class="rt-status" role="group" aria-labelledby="rtStH rtStQ">${STATUSES.map(k => `<button type="button" class="s-${k}" data-act="status" data-s="${k}" aria-pressed="${it.status === k}">${shape(ST_LV[k], 24)}<span>${LABEL[k]}</span></button>`).join('')}</div>
      <div class="field rt-nc" data-nc ${it.status === 'NC' ? '' : 'hidden'}><label for="rtNc">Why not checked</label><select id="rtNc" data-f="ncReason">${NC_REASONS.map(r => `<option${(it.ncReason || 'Not running') === r ? ' selected' : ''}>${r}</option>`).join('')}</select></div>
      ${l ? `<div class="rt-miss"><span class="grow">${esc(l.missing.map(x => x.name).join(', '))} not recorded<small>${l.done} of ${l.total} spots done</small></span><button class="btn btn-sm" type="button" data-act="record-it" data-spot="${esc(l.missing[0].id)}">Record it</button></div>` : ''}
      ${motorOn(run, m) && it.status !== 'NC' && !TK.amps(it.amps).n && !(it.grease && typeof it.grease.done === 'boolean') ? `<div class="rt-miss rt-amiss"><span class="grow">Amps and grease<small>Quick checks, if you took them</small></span><button class="btn btn-sm" type="button" data-act="step" data-step="amps">Add</button></div>` : ''}
      ${takeRow(run, m, it, 'status')}
      <div class="rt-extras">
        <button class="btn" type="button" data-act="note" aria-expanded="${!!(it.notes || it.action || it.custNote || st.noteOpen)}" aria-controls="rtNoteBox">${AceIcons.svg('note', { size: 22 })}${it.notes || it.action || it.custNote ? 'Note' : 'Add note'}</button>
        <button class="btn" type="button" data-act="photo">${AceIcons.svg('photo', { size: 22 })}Add photo</button></div>
      <div class="rt-notebox" id="rtNoteBox"${it.notes || it.action || it.custNote || st.noteOpen ? '' : ' hidden'}>
        <div class="field"><label for="rtNotes">What you saw, heard or smelled</label><textarea id="rtNotes" data-f="notes" placeholder="Notes">${esc(it.notes || '')}</textarea></div>
        <div class="field"><label for="rtAction">Recommended action</label><input id="rtAction" data-f="action" placeholder="Like: replace the coupling guard at the next outage" value="${esc(it.action || '')}"></div>
        <div class="field"><label for="rtCust">For the customer <small class="muted">(optional)</small></label><textarea id="rtCust" data-f="custNote" rows="2" placeholder="A note the customer should read">${esc(it.custNote || '')}</textarea><p class="hint">Prints in its own section, Notes for you.</p></div></div>
      <div class="thumbs" data-thumbs></div>
      ${idx === 0 || (Array.isArray(it.photos) && it.photos.length) ? '<p class="hint rt-photo-hint">Keep passwords, network details and login screens out of photos.</p>' : ''}
      ${aboutHtml(s, run, m)}`;
  }
  // The bar: Back (narrow) and one big primary that names the next thing. On a spot the primary is the round Record, in the same place
  // every time (the live view opens out of it), with Back and More under it.
  function barHtml(run, m, it, sp, step, steps, si, idx, list, recNow) {
    const back = si > 0 ? `<button class="btn" type="button" data-act="back">Back</button>`
      : `<button class="btn" type="button" data-act="prev">Back</button>`;
    const two = (t, sub) => `<span class="t">${esc(t)}</span><span class="sub">${esc(sub)}</span>`;
    if (step === 'spot') {
      const pt = pointFor(it, m, sp.id, false), again = (pt && pt.vib) || tabReading(it, m, sp.id), live = canListen() || playsSample(m);
      const busy = st.busy && st.busy.mId === m.id && st.busy.spotId === sp.id;
      const go = `<div class="rw-goring"><button class="rw-go" data-mo="off" type="button" ${recNow ? 'tabindex="-1" aria-hidden="true"' : `data-act="rec10" aria-label="${esc(recLabel(run, m, it))}"`}${busy ? ' disabled' : ''}><span><b>${live ? 'Record' : 'Add'}</b> <small>${!live ? 'WAV file' : again ? 'again' : '10 seconds'}</small></span></button></div>`;
      return go + (recNow ? `<button class="btn rt-stop" type="button" data-act="rec-stop"><i aria-hidden="true"></i>Stop <span class="sub">saves nothing</span></button>`
        : `${back}<button class="btn" type="button" data-act="more" aria-haspopup="dialog">More</button>`);
    }
    if (step === 'meter') {
      const nx = nextSpot(it, m, sp.id), nsp = nx !== sp.id ? spotsFor(m, it).find(x => x.id === nx) : null, mt = (pointFor(it, m, sp.id, false) || {}).meter;
      const next = 'Next: ' + (nsp ? nsp.name : afterSpots(run, m, it, true) === 'checks' ? 'checks' : 'status'), typed = mt && has(mt.val);
      return `<button class="btn" type="button" data-act="back">Back</button><button class="btn btn-primary two" type="button" data-act="meter-save" data-next="${esc(next)}">${!keysOpen(m, sp) ? `<span class="t">${esc(next)}</span>` : typed ? two('Save', next) : two(next, 'No meter reading')}</button>`;
    }
    if (step === 'checks') return back + (motorOn(run, m) ? `<button class="btn btn-primary" type="button" data-act="step" data-step="amps">Next: amps</button>` : `<button class="btn btn-primary" type="button" data-act="step" data-step="status">Next: status</button>`);
    if (step === 'amps') return back + `<button class="btn btn-primary" type="button" data-act="step" data-step="status">Next: status</button>`;
    return back + (idx < list.length - 1 ? `<button class="btn btn-primary two" type="button" data-act="next">${two('Next machine', mName(list[idx + 1]))}</button>`
      : `<button class="btn btn-primary" type="button" data-act="review">Review and finish</button>`);
  }
  // Never two big red things: over a red CALL ACE band the next step is solid ink instead of red.
  function paintBar() { const b = document.querySelector('.rt-bar'); if (b) b.classList.toggle('calm', !!main.querySelector('.rt-res.g5, .rt-say.s5')); }
  // The meter box: with a number in it the button says Save; empty, it says what comes next.
  function paintSave() {
    const b = document.querySelector('.rt-bar [data-act="meter-save"]'), box = main.querySelector('#rtMeter'); if (!b || !box) return;
    const typed = box.value.trim() !== '', t = b.querySelector('.t'), sub = b.querySelector('.sub');
    if (t) t.textContent = typed ? 'Save' : b.dataset.next; if (sub) sub.textContent = typed ? b.dataset.next : 'No meter reading';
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
  // A graded reading from a device whose sensor scale isn't confirmed (Dec 29: it keeps its grade, with this warning). Readings saved
  // before Build 3.4 kept a line without "may read high": shown in today's words. A cut-off reading keeps its own line (it reads low).
  const ONE_CH = 'Sensor scale not confirmed on this device, so this may read high. This phone passed only one sensor channel; the recording is kept, so Ace can check it later.';
  function scaleWarnOf(v) {
    const w = String(v.scaleWarn || '');
    if (/cut off/.test(w) || !(graded(v) && v.mode !== 'mic' && v.scale === 'none')) return w;
    return /may read high/.test(w) ? w : /only one sensor channel/.test(w) ? ONE_CH : (S.SCALE_SAY || ONE_CH);
  }
  // Made-up readings (the claude.ai preview's sample sensor, vib.sample) are marked wherever they show or leave the phone.
  const isSample = v => !!(v && typeof v === 'object' && v.sample === true);
  const itemSample = (it, m) => !!it && (isSample(it.vib) || (m ? ptsOf(it, m) : (Array.isArray(it.points) ? it.points : [])).some(p => p && isSample(p.vib)));
  const runSample = run => !!run && (run.items || []).some(it => itemSample(it));
  // On the sample plant the app bar already says SAMPLE: the mark on a reading shows there only where that bar steps aside (route-steps.css).
  const sampleTag = () => `<span class="rt-sample${(site() || {}).demo ? ' dup' : ''}" title="Sample reading: made up, not measured">SAMPLE</span> `;
  // What goes in front of anything that leaves the phone: the sample plant's note (store.sampleNote), else a note when the run holds made-up readings.
  const sampleNote = (s, ms, run) => (S.sampleNote ? S.sampleNote(s, ms) : s && s.demo ? 'SAMPLE, made-up data. ' : '') || (runSample(run) ? 'Some readings are SAMPLE readings (made up, not measured). ' : '');
  const pointText = v => [v.dir ? { H: 'horizontal', V: 'vertical', A: 'axial' }[v.dir] : '', v.mount].filter(Boolean).join(', ');
  // The handheld meter's number beside the sensor's: what makes the side-by-side work.
  function sideHtml(pt) {
    const mt = pt && pt.meter;
    return mt && has(mt.val) ? `Meter${mt.tool ? ' (' + esc(mt.tool) + (mt.point ? ', ' + esc(mt.point) : '') + ')' : ''}: <b>${esc(Number(mt.val).toFixed(3))}</b> in/s` : '';
  }
  // The machine's spots as big chips: tap one, then Record 10 s and the meter box are for that spot. Each chip says what it has.
  // A phone-mic reading shows "not graded" with no check mark: that spot still needs a sensor reading.
  const chipLine = (m, p) => { const v = p && p.vib, mt = p && p.meter;
    return [v ? (isSample(v) ? 'SAMPLE ' : '') + (graded(v) ? Number(v.overall).toFixed(3) + ' ' + WORD[vibLevel(v.overall, v.twoXoverOneX, m)] : NOT_SENSOR[v.ungraded] ? 'not graded, record again' : 'not graded') : 'to do', mt && has(mt.val) ? 'meter ' + esc(mt.val) : ''].filter(Boolean).join(' · '); };
  // What Record 10 s will do: record the picked spot, or, right after a reading there, move on and record the next one.
  function recSpot(run, m, it) {
    const sp = selSpot(it, m);
    const p = pointFor(it, m, sp.id, false);
    if (st.after && st.after.mId === m.id && st.after.spotId === sp.id && p && recorded(p.vib)) { const nx = nextSpot(it, m, sp.id); return spotsFor(m, it).find(x => x.id === nx) || sp; }
    return sp;
  }
  const recLabel = (run, m, it) => 'Record 10 seconds of vibration on ' + (m.name || m.tag || 'this machine') + (spotsFor(m, it).length > 1 ? ', ' + recSpot(run, m, it).name : '');
  // One spot's sensor reading as a tile: what the sensor said, in the grade colour, with one plain line. The lines a technician
  // checks (peak, 1x, channel, limits) sit under Details; warnings stay as banners, never hidden. inSpot: shown on the record step
  // (a reading that needs another go), where the bar's big button records again.
  function vibHtml(m, it, pt, sp, inSpot) {
    const v = pt && pt.vib && typeof pt.vib === 'object' ? pt.vib : null;
    if (!v) return '';
    const where = pointText(v), taken = hhmm(v.t || it.t);
    const warns = (UNSAVED.has(v) ? `<div class="notice warn rt-warn rt-full" role="alert" data-notsaved data-toast-clear>${esc(NOT_SAVED)}</div>` : '') + (v.micWarn ? warnBox(v.micWarn) : '') + (scaleWarnOf(v) ? `<div class="notice warn rt-warn" role="note" data-scalewarn>${esc(scaleWarnOf(v))}</div>` : '') + (v.steadyWarn ? warnBox(v.steadyWarn) : '') + (v.recWarn && !v.wav ? warnBox(v.recWarn) : '');
    const again = `<div class="rt-again">${inSpot ? '' : `<button class="btn btn-sm btn-ghost" type="button" data-act="rec-again" aria-label="Record again: 10 seconds of vibration on ${esc(mName(m) + (sp ? ', ' + sp.name : ''))}">Record again</button>`}<button class="btn btn-sm btn-ghost" type="button" data-act="vib-del">Remove</button></div>`;
    const num = isFinite(Number(v.overall)) ? Number(v.overall).toFixed(3) : '0.000';
    const side = `<div class="rt-side" data-side>${sideHtml(pt)}</div>`;
    const top = `<div class="rw-btop"><span class="k">${isSample(v) ? sampleTag() : ''}${sp ? esc(sp.name) : 'Sensor reading'}</span><span class="v">${num} <small>in/s rms</small></span></div>`;
    const when = taken || where ? `<div class="hint">Reading taken${taken ? ' at ' + esc(taken) : ''}${where ? ', ' + esc(where) : ''}.</div>` : '';
    if (v.notRunning) return `<div class="rt-res g0">${top}<div class="rw-ng">Not graded</div></div>${side}
      ${warnBox(v.nrByStatus ? 'Marked as taken while stopped: this reading is kept, not graded.' : 'Machine not running: the recording and its numbers are kept, not graded. The machine is marked Not checked.')}${warns}${again}`;
    // Not the sensor (phone microphone, channels that don't match) or a number that can't be read: kept, not graded.
    // The why sits under it as a banner, in words: never small grey text.
    // NO READING, as the Vibration page says it, with no in/s number beside it: a phone mic's or a mismatched input's number isn't
    // vibration, and one cut off or under strong slow movement can't be read as a level (S5, B8).
    if (!graded(v)) { const why = v.micWarn || (dead(v) ? S.NO_SIGNAL_SAY : 'Saved, not graded. Record again with the sensor.');
      const top0 = `<div class="rw-btop"><span class="k">${isSample(v) ? sampleTag() : ''}${sp ? esc(sp.name) : 'Sensor reading'}</span></div>`;
      return `<div class="rt-res g0">${top0}<div class="rw-ng" data-noread>NO READING</div></div>${side}
        <div class="notice warn rt-warn" role="note">${esc(why)}</div>
      ${v.scaleWarn ? warnBox(v.scaleWarn) : ''}${v.steadyWarn ? warnBox(v.steadyWarn) : ''}${v.recWarn && !v.wav ? warnBox(v.recWarn) : ''}${v.rawWarn ? warnBox(v.rawWarn) : ''}${again}`; }
    const n = vibLevel(v.overall, v.twoXoverOneX, m), calm = n <= 2, lim = AceVib.limitsFor(m);
    // Against this spot's usual level: the one trend rule (app/shared/trend.js), the same words as the vibration check and the report.
    // Wording only: the grade above is never changed by it.
    const usual = window.AceTrend ? (() => { try { return AceTrend.vibAt(m, sp ? sp.id : 'main', { val: Number(v.overall), t: Number(v.t) || Date.now(), dir: v.dir }); } catch (e) { return null; } })() : null;
    // In range is not always "nothing": sharp repeating hits, or a rise from this spot's usual, are said in words (S16).
    let calmWhy = 'Nothing stands out.';
    if (calm) {
      if (Number(v.impact) >= 6) calmWhy = 'Level is fine, but there are sharp, repeating hits. Send it to Ace.';
      else if (usual && usual.state === 'up') calmWhy = 'Still in range. ' + usual.words + '. Check it again soon.';
    }
    // The early bearing check (Build 3.3), in the same words as the check page, right under the grade: labelled early, never part of it.
    const bear = window.AceBearing ? AceBearing.say(v.bearing, n) : '';
    // The vibration grade has five words (GOOD, OKAY, WATCH IT, FIX SOON, CALL ACE); the machine status (its own step) is the tech's call.
    return `${bandHtml(n, sp ? sp.name : 'Sensor reading', num, '', isSample(v))}
      ${bear ? `<div class="${v.bearing && v.bearing.skip ? 'hint' : 'notice warn rt-warn'} rt-bear" role="note" data-bear>${esc(bear)}</div>` : ''}
      <details class="rt-det"><summary><span class="why hint">${calm ? esc(calmWhy) : esc(AceVib.hint(v))}</span><span class="more">Details</span></summary>
        ${when}
        ${usual && usual.words ? `<div class="hint" data-usual="${esc(usual.state)}">${esc(usual.words)}.</div>` : ''}
        ${calm ? '' : `<div class="hint">Largest peak ${esc(v.peakHz)} Hz${v.oneXHz ? ' · 1x ' + esc(v.oneXHz) + ' Hz' : ''}${v.twoXoverOneX != null ? ' · 2x is ' + esc(v.twoXoverOneX) + ' times the 1x' : ''}</div>`}
        <div class="hint">${esc(isSample(v) ? 'Made-up reading' : v.live ? 'Live from the sensor' : v.file || 'Recording')} · ${esc(v.seconds)} s · ${v.rpmSource === 'none' ? 'running speed unknown, add the nameplate RPM' : v.rpmSource === 'unclear' ? 'running speed not clear from the recording' : esc(Math.round(Number(v.rpm)) || v.rpm) + ' RPM' + (v.rpmSource === 'reading' ? ' (found in the reading)' : v.rpmSource === 'found' ? (v.speed && v.speed.by === 'comb' ? ' (found from its harmonics)' : ' (found in the reading)') : v.rpmSource === 'typed' ? ' (tach or strobe)' : m.rpm ? '' : ' (add the nameplate RPM)')} · ${esc(scaleText(v))}</div>
        ${AceVib.cantTell && AceVib.cantTell(v, m, sp) ? `<div class="hint" data-cant>${esc(AceVib.cantTell(v, m, sp))}</div>` : ''}
        ${AceVib.typedOldSay && AceVib.typedOldSay(v) ? `<div class="hint" data-typedold>${esc(AceVib.typedOldSay(v))}</div>` : ''}
        ${calm ? '' : `<div class="hint">Graded on the limits for ${esc(lim.name)}.</div>`}
        <div class="hint rt-key">Vibration grade, low to high: GOOD, OKAY, WATCH IT, FIX SOON, CALL ACE. The machine status is set on its own step.</div>
        ${again}</details>${side}
      ${warns}
      ${!m.hp && n >= 2 ? `<div class="notice warn rt-warn" role="note">Size (HP) not set, so this may read high. Add HP. <button class="btn btn-sm" type="button" data-act="edit-machine" data-id="${esc(m.id)}">Add HP</button></div>` : ''}`;
  }
  // Repaint the status buttons, tile, hint, rail and progress without rebuilding the panel (keeps focus while typing).
  function paintStatus(run, m) {
    const it = item(run, m.id) || blankItem();
    main.querySelectorAll('[data-act="status"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.s === it.status)));
    const tag = main.querySelector('[data-tag]'); if (tag) tag.innerHTML = stTag(it.status);
    const nc = main.querySelector('[data-nc]'); if (nc) nc.hidden = it.status !== 'NC';
    const say = main.querySelector('[data-say]'); if (say) say.outerHTML = sayHtml(run, m, it);
    const q = main.querySelector('.rt-stq'); if (q) q.textContent = quieter(it);
    const hint = main.querySelector('[data-hint]'), auto = autoStatus(run, it);
    const ov = it.status === 'NC' ? RG.overOf(it, m) : null;
    if (hint) { const show = !!ov || (it.status && it.status !== 'NC' && RANK[it.status] < RANK[auto]); hint.hidden = !show;
      hint.textContent = ov ? 'Readings say ' + RG.overWords(ov) + '. They go to Ace with the flagged machines.' : show ? 'The readings point to ' + LABEL[auto] + '.' : ''; }
    const s = site(), list = walkList(s, run), done = list.filter(x => wholeDone(run, x)).length;
    const d = main.querySelector('[data-done]'); if (d) d.textContent = done;
    const bar = main.querySelector('[data-bar]'); if (bar) bar.style.width = Math.round(100 * done / list.length) + '%';
    const pill = main.querySelector('.rt-rail [data-step="status"]'); if (pill) pill.classList.toggle('done', grade5(it, m) != null);
    paintBar();
  }
  // A text box on the walk is being typed in (the meter box, notes, a reading...).
  const typingIn = () => { const a = document.activeElement; return !!(a && main.contains(a) && a.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select')); };
  // Redraw the walk after something finished in the background (a reading saved, a change from another tab). A box the tech is
  // typing in is never redrawn under their fingers: the parts around it (the reading, the rail, the status) are updated now, and
  // the whole screen once they leave the box. A recording under way is never redrawn either: it waits for the end.
  function refresh() {
    if (st.rec && !st.rec.done && st.view === 'walk') { st.stale = true; return; }
    if (st.view !== 'walk' || !typingIn()) { render(); return; }
    st.stale = true;
    const s = site(), run = getRun(st.runId, s), m = st.mId && S.machine(st.mId); if (!run || !m) return;
    const it = item(run, m.id) || blankItem(), sp = selSpot(it, m), multi = spotsFor(m, it).length > 1;
    st.spot = sp.id;
    const card = main.querySelector('.rt-meter'), v = main.querySelector('.rt-vib');
    if (card && v && card.dataset.mid === m.id) { const csp = spotsFor(m, it).find(x => x.id === card.dataset.spot); const cp = csp && pointFor(it, m, csp.id, false);
      if (cp && cp.vib) v.innerHTML = vibHtml(m, it, cp, multi ? csp : null); }
    const rail = main.querySelector('.rt-rail'), step = (main.querySelector('.rt-machine') || { dataset: {} }).dataset.step;
    if (rail) { const steps = stepsOf(run, m, it), cs = card ? card.dataset.spot : sp.id; rail.outerHTML = railHtml(run, m, it, steps, stepIndex(steps, step, cs), step, spotsFor(m, it).find(x => x.id === cs) || sp); }
    paintStatus(run, m); paintSave();
  }
  // Once the tech leaves the box (and isn't in another one), the waiting redraw happens; after the tap that left the box, so a tap
  // on a button never lands on a redrawn screen.
  function redrawSoon() { setTimeout(() => { if (st.stale && !typingIn() && !(st.rec && !st.rec.done)) render(); }, 0); }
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
    const note = sampleNote(s, flagged.map(x => x.m), run).trim();
    const n = counts(run), L = ['Hi Ace team,', '', ...(note ? [note, ''] : []),
      `These machines were flagged on the PM route "${run.name}" at ${S.siteLabel(s)}${run.finished ? ' on ' + fmtDate(run.finished) : ''}${run.by ? ' (walked by ' + run.by + ')' : ''}:`, ''];
    flagged.forEach(({ m, it, ov }) => {
      const lv = itemVibLevel(it), rd = readingText(run, it);
      L.push(`- ${m.name || 'Machine'}${m.tag ? ' (' + m.tag + ')' : ''}${m.location ? ', ' + m.location : ''}${itemSample(it, m) ? ' [SAMPLE reading, made up]' : ''}: ${LABEL[it.status]}${ov ? ' (marked by the tech). Readings: ' + RG.overWords(ov) : ''}.`
        + (rd ? ' ' + rd + '.' : lv ? ' Vibration ' + WORD[lv] + '.' : '')
        + (TK && TK.thermalLine(TK.thermalOf(it)) ? ' Thermal: ' + TK.thermalLine(TK.thermalOf(it), thPast(run, m, it)) : '')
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
    const subject = sampleNote(s, flagged.map(x => x.m), run) + `${S.siteLabel(s)}: ${flagged.length} machine${flagged.length > 1 ? 's' : ''} flagged on the PM route`;
    return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(mailBody(s, run, flagged))}`;
  }
  // Six count tiles: CALL ACE, FIX SOON, WATCH IT, OKAY, GOOD, Not checked. A zero is an outline, so the real ones stand out.
  const c6Html = n5 => `<div class="counts counts5 rt-c6">${[5, 4, 3, 2, 1, 0].map(k => `<div class="c-L${k}${n5[k] ? '' : ' z'}"><span class="n">${shape(k, 20)}<b>${n5[k]}</b></span>${k ? WORD[k] : 'Not checked'}</div>`).join('')}</div>`;
  function renderSummary(s, run) {
    const list = walkList(s, run), n5 = counts5(run);
    const todo = run.finished ? [] : list.filter(m => !doneIt(item(run, m.id)));
    const short = list.map(m => ({ m, l: spotsLeft(run, m) })).filter(x => x.l);
    const gone = run.items.filter(i => i.status && !S.machine(i.machineId)).length;
    const rows = list.map(m => ({ m, it: item(run, m.id) })).filter(x => x.it);
    const sev = (a, b) => RANK[b.it.status] - RANK[a.it.status] || critOf(a.m).localeCompare(critOf(b.m));
    // A status the tech gave that holds less than a spot's FIX SOON or CALL ACE reading: kept as the tech's call, and still flagged.
    rows.forEach(x => { x.ov = x.it.status ? RG.overOf(x.it, x.m) : null; });
    const overs = rows.filter(x => x.ov);
    // A machine marked GOOD (readings not above it) isn't flagged only because it has no spare (FINDINGS M24).
    const onPath = rows.filter(x => critReasons(x.m, x.it).length && !(x.it.status === 'OK' && !x.ov)).sort(sev);
    const others = rows.filter(x => !onPath.includes(x) && (RANK[x.it.status] > 0 || x.it.status === 'NC' || x.ov)).sort(sev);
    const flagRows = onPath.concat(others);
    const reportUrl = `../report/?site=${encodeURIComponent(s.id)}&run=${encodeURIComponent(run.id)}`;
    const flagged = rows.filter(x => x.it.status === 'WATCH' || x.it.status === 'ALERT' || x.ov).sort(sev), anyAlert = flagged.some(x => x.it.status === 'ALERT' || (x.ov && x.ov.n >= 5));
    const done = list.filter(m => wholeDone(run, m)).length;
    const flagRow = x => runRow(run, x.m, { data: { act: 'goto' }, note: [itemSample(x.it, x.m) ? 'SAMPLE reading, made up' : '', critReasons(x.m, x.it).join('; '), x.ov ? 'Readings: ' + RG.overWords(x.ov) : '', x.it.status === 'NC' && x.it.ncReason ? x.it.ncReason : '', x.it.action ? 'Action: ' + x.it.action : ''].filter(Boolean).join(' · ') });
    const rowsOf = l => AceCards.list(l, { group: false });
    const notes = `${runSample(run) ? '<p class="hint" data-sample-note style="margin-top:10px">Some readings on this route are made up, not measured. They are marked SAMPLE here, in the report and in every export.</p>' : ''}${gone ? `<p class="hint" style="margin-top:10px">${gone} ${gone > 1 ? 'entries are for machines' : 'entry is for a machine'} no longer saved on this phone. ${gone > 1 ? 'They stay' : 'It stays'} in the counts and the report.</p>` : ''}
        ${overs.length ? `<div class="notice warn rt-over" data-over>Readings above the status you gave: ${overs.map(x => `<b>${esc(x.m.name || x.m.tag || 'Machine')}</b> (you marked ${esc(LABEL[x.it.status])}; readings: ${esc(RG.overWords(x.ov))})`).join('; ')}. ${overs.length > 1 ? 'They go' : 'It goes'} to Ace with the flagged machines.</div>` : ''}`;
    if (!run.finished) {
      // Still to do: one row per machine with what is missing, each a tap away. Spots left out first, then machines not walked yet.
      const todoRows = short.map(x => runRow(run, x.m, { data: { act: 'goto', spot: x.l.missing[0].id }, note: x.l.missing.map(sp => sp.name).join(', ') + ' not recorded' }))
        .concat(todo.slice(0, 4).map(m => runRow(run, m, { data: { act: 'goto' }, word: 'Not walked yet' })));
      const more = todo.length > 4 ? `<button class="btn btn-block" type="button" data-act="goto" data-id="${esc(todo[4].id)}">${todo.length - 4} more not walked</button>` : '';
      main.innerHTML = `<div class="rt-top"><div class="rt-trow"><button class="rt-ibtn" type="button" data-act="resume" aria-label="Back to the walk">${svg('back')}</button>
          <div class="rt-where"><b><span class="nm">Review</span></b><small>${esc(run.name)} · ${done} of ${list.length} done</small></div></div>${segsHtml(run, list, null)}</div>
        <section class="rt-review"><h1 class="sr">${esc(run.name)}</h1>${c6Html(n5)}${notes}
          ${short.length ? `<p class="sr" data-spots-left>Spots not recorded: ${short.map(x => `${esc(mName(x.m))} (${x.l.missing.map(sp => esc(sp.name)).join(', ')})`).join('; ')}.</p>` : ''}
          ${todo.length ? `<p class="sr">${todo.length} machine${todo.length > 1 ? 's have' : ' has'} no status yet. Finishing lists ${todo.length > 1 ? 'them' : 'it'} as not checked.</p>` : ''}
          <div class="rt-section-head"><h2>Still to do (${short.length + todo.length})</h2>${todo.length || short.length ? `<button class="btn btn-sm btn-ghost" data-act="goto" data-id="${esc((short[0] ? short[0].m : todo[0]).id)}">Walk them</button>` : ''}</div>
          ${todoRows.length ? rowsOf(todoRows) + more : '<p class="muted rt-none">Every machine has a status.</p>'}
          <div class="rt-section-head"><h2>Flagged (${flagRows.length})</h2></div>
          ${flagRows.length ? rowsOf(flagRows.map(flagRow)) : '<p class="muted rt-none">Nothing flagged so far.</p>'}
          <details class="rt-sumbox"${run.summary ? ' open' : ''}><summary class="btn btn-block">${run.summary ? 'Route summary' : 'Add a route summary'}</summary>
            <div class="field"><label for="rtName">Route name</label><input id="rtName" data-run="name" value="${esc(run.name || '')}" autocomplete="off"></div>
            <div class="field"><label for="rtSummary">Route summary</label><textarea id="rtSummary" data-run="summary" placeholder="A short summary of the route">${esc(run.summary || '')}</textarea></div></details>
          <button class="btn btn-block btn-ghost" style="margin-top:6px" data-act="home">Route home and setup</button></section>`;
      const bar = document.createElement('div'); bar.className = 'rt-bar';
      bar.innerHTML = `<button class="btn" type="button" data-act="resume">Walk</button><button class="btn btn-primary" type="button" data-act="finish">Finish route</button>`;
      bar.addEventListener('click', onClick); main.after(bar);
      return;
    }
    const ace = flagged.length ? `<a class="btn btn-lg btn-block rt-ico" data-ace-mail href="${esc(mailHref(s, run, flagged))}">${svg('mail')}Send ${flagged.length} flagged machine${flagged.length > 1 ? 's' : ''} to Ace</a>
        ${anyAlert ? `<a class="btn btn-block rt-ico" data-ace-call href="${ACE_TEL}">${svg('phone')}Call Ace ${ACE_PHONE}</a>` : ''}` : '';
    main.innerHTML = `<section class="card rt-done"><div class="tick">${svg('check', 2.6)}</div><h1>${esc(run.name)}</h1>
        <p class="rt-meta">Finished ${esc(fmtDate(run.finished))}${run.by ? ' · ' + esc(run.by) : ''} · ${esc(S.siteLabel(s))} · ${list.length} machine${list.length === 1 ? '' : 's'}</p>
        ${c6Html(n5)}${notes}</section>
      <div class="rt-acts">
        <a class="btn btn-primary btn-lg btn-block rt-ico" data-report href="${esc(reportUrl)}">${svg('doc')}Open the report (PDF)</a>
        ${ace ? `<section class="rt-ace" aria-labelledby="rtAceH"><h2 id="rtAceH" class="sr">Send this to Ace</h2>${ace}</section>` : ''}
        <button class="btn btn-block rt-ico" type="button" data-act="data-zip">${svg('download')}Download the data (ZIP)</button></div>
      <p class="hint" style="text-align:center">The report opens ready to print: use Print or Share, then Save as PDF. The data holds every reading with its recording and spectrum.</p>
      ${(() => { const fr = flagRows.filter(x => x.it.status !== 'NC' || x.ov || !x.it.auto); return fr.length ? `<div class="rt-section-head"><h2>Flagged (${fr.length})</h2></div>${rowsOf(fr.map(flagRow))}` : ''; })()}
      <details class="rt-more"><summary>More: summary, protected file, spreadsheet, reopen, delete</summary>
        <div class="field" style="margin-top:8px"><label for="rtSummary">Route summary</label><textarea id="rtSummary" data-run="summary" placeholder="A short summary of the route">${esc(run.summary || '')}</textarea></div>
        <div class="stack">
          <button class="btn btn-block" data-act="export"${RouteCrypto.supported ? '' : ' disabled'}>Save protected route file</button>
          <p class="hint" style="margin-top:4px">A password protected copy of this route, photos included, to send to the office. Give the password by phone or text, never in the same email.</p>
          <button class="btn btn-block" data-act="csv">Export readings (spreadsheet)</button>
          <div class="row"><button class="btn grow" data-act="reopen">Reopen to edit</button><button class="btn btn-ghost" data-act="delete-run">Delete</button></div></div></details>
      <button class="btn btn-block btn-ghost" style="margin-top:10px" data-act="home">Back to the route</button>`;
  }
  // Download the data: this run's readings with their recordings and spectra, as one ZIP (app/shared/vib-data.js, same as Settings).
  async function dataZip(s, run) {
    const VD = window.AceVibData && window.AceVib ? window.AceVibData : null;
    if (!VD) { window.location.href = '../settings/#vdH'; return; }
    let list = []; try { list = VD.collect([s], { label: S.siteLabel, runId: run.id }); } catch (e) { list = []; }
    if (!list.length) { toast('No vibration readings on this route'); return; }
    const rec = list.filter(r => r.wav).length;
    const sh = U.sheet('Download the data', `<p id="dSay" aria-live="polite">${esc('The ZIP holds this route\'s ' + list.length + ' reading' + (list.length === 1 ? '' : 's') + (rec ? ', ' + rec + ' with the recording' : '') + '. Each recording comes with its spectrum and details, readable in Excel, Python or vibration software.')}</p>
      <div class="stack" id="dGo"><button class="btn btn-primary btn-block" type="button" id="dMake">Make the file</button></div>`);
    const say = sh.querySelector('#dSay');
    sh.querySelector('#dMake').onclick = async () => {
      const go = sh.querySelector('#dGo'); go.innerHTML = ''; say.textContent = 'Getting the data ready...';
      let z;
      try { z = await VD.build(list, k => S.blobs.get(k), { onStep: (i, n) => { say.textContent = `Getting the data ready: reading ${i} of ${n}...`; } }); }
      catch (er) { say.textContent = 'Could not build the data file: ' + (er && er.message || 'unknown error') + '.'; return; }
      if (!sh.isConnected) return;
      const name = VD.fileName(S.siteLabel(s) + ' route');
      say.innerHTML = `<b>${esc(z.readings + ' reading' + (z.readings === 1 ? '' : 's') + ', ' + (z.recordings || 'no') + ' recording' + (z.recordings === 1 ? '' : 's') + (VD.mb ? ', ' + VD.mb(z.size) : ''))}.</b>`;
      go.innerHTML = `<button class="btn btn-primary btn-block" type="button" id="dSave">Save the file</button><p class="hint" style="margin:0">${esc(name)}</p>`;
      go.querySelector('#dSave').onclick = () => {
        if (VD.save(z.blob, name) !== 'saved') { say.setAttribute('role', 'alert'); say.textContent = VD.REFUSED || 'This browser would not save the file.'; return; }
        // Keep until exported: note what went out, then ask before anything is cleared.
        const keys = VD.markExported(z.keys, Date.now()), told = VD.framed && VD.framed() ? 'Data sent to your downloads. ' + (VD.NOTHING || '') : 'Data sent to your downloads';
        if (!keys.length || !VD.offerClear) { U.close(); toast(told); return; }
        say.innerHTML = `<b>${esc(told)}</b> <span class="hint">${esc(name)}</span>`;
        VD.offerClear(go, keys, S, U, { onDone: how => { if (sh.isConnected) U.close(); toast(how === 'cleared' ? 'Exported recordings cleared from this phone.' : 'Recordings kept. You can clear them later in Settings, under Vibration data.'); } });
      };
      go.querySelector('#dSave').focus();
    };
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
      <details${st.view === 'walk' && st.step === 'amps' ? ' open' : ''}><summary>Nameplate details</summary>
        <div class="grid2">${f('mfVolts', 'Volts', m && m.volts, 'inputmode="numeric"')}${f('mfFla', 'Full-load amps (FLA)', m && m.fla, 'inputmode="decimal"')}${f('mfMfr', 'Make', r.mfr)}${f('mfModel', 'Model', r.model)}${f('mfSerial', 'Serial', r.serial)}</div>
        <div class="field"><label for="mfInfo">Other info</label><textarea id="mfInfo" placeholder="Frame, bearings, coupling">${esc(r.info || '')}</textarea></div></details>
      ${m ? `<div class="field"><label class="row" style="font-weight:600"><input type="checkbox" id="mfSkip" style="width:24px;min-height:24px"${r.skip ? ' checked' : ''}> Leave off the route</label></div>` : ''}
      <button class="btn btn-primary btn-block btn-lg" type="submit">${m ? 'Save' : 'Add machine'}</button>
      ${m ? `<a class="btn btn-block btn-ghost" style="margin-top:8px" href="${esc(U.machineUrl(m.id))}">Full machine history</a>` : ''}</form>`);
    return new Promise(res => {
      sh.querySelector('form').onsubmit = e => {
        e.preventDefault();
        const v = id => sh.querySelector('#' + id).value.trim(), num = id => { const x = parseFloat(v(id)); return isFinite(x) && x > 0 ? x : undefined; };
        const name = v('mfName') || v('mfTag');
        if (!name) { toast('Give the machine a name'); return; }
        const tag = v('mfTag');
        if (tag && s.machines.some(x => x !== m && (x.tag || '').toLowerCase() === tag.toLowerCase())) { toast('That tag is already used at this site'); return; }
        const fields = { name, tag, type: v('mfType'), location: v('mfLoc'), hp: num('mfHp'), rpm: num('mfRpm'), volts: num('mfVolts'), fla: num('mfFla') };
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
        const label = v('ckLabel'); if (!label) { toast('Give it a name'); return; }
        if (set.checks.some(x => x.label.toLowerCase() === label.toLowerCase())) { toast('That check point is already on the list'); return; }
        set.checks.push(mkCheck({ label, type: v('ckType'), unit: v('ckUnit'), dir: v('ckDir'), warn: lim('ckWarn'), alert: lim('ckAlert') }));
      }
      save(); U.close(); render();
    };
  }
  // Start route asks only who walks it, and only when this phone doesn't know yet (Settings keeps it). The route's name is
  // today's date; it can be changed on Review.
  function startSheet() {
    const sh = U.sheet('Who is walking?', `<form autocomplete="off">
      <div class="field"><label for="srBy">Your name</label><input id="srBy" value="${esc(S.settings().who || '')}" placeholder="Your name" autocomplete="name"></div>
      <p class="hint" style="margin-top:0">It goes on the report. Asked once on this phone.</p>
      <button class="btn btn-primary btn-lg btn-block" type="submit">Start route</button></form>`);
    sh.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const by = sh.querySelector('#srBy').value.trim();
      if (by && !S.settings().who) S.setSettings({ who: by });
      const run = startRun({ by });
      U.close(); st.view = 'walk'; st.runId = run.id; st.mId = null; st.step = null; st.spot = null; render(); window.scrollTo(0, 0);
    };
  }
  // A machine on this run as a row: its status here as shape and word, or "To do".
  function runRow(run, m, x) {
    const g = grade5(item(run, m.id), m);
    return Object.assign({ id: m.id, name: mName(m), tag: m.name ? m.tag : '', type: m.type || 'motor', loc: m.location, level: g || 0, word: g == null ? 'To do' : undefined }, x);
  }
  function listSheet(run) {
    const s = site();
    const draw = () => {
      // The walk order, numbered, with Done or To do: where to go next. Grades are on Review and on Home.
      if (st.filter !== 'todo') st.filter = 'all';
      const list = walkList(s, run).filter(m => st.filter === 'all' || !(item(run, m.id) || {}).status);
      sh.querySelector('[data-l]').innerHTML = list.length ? orderHtml(list, run, null, { go: true, here: st.mId }) : '<p class="empty">Everything is done.</p>';
      sh.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === st.filter)));
      const cur = [...sh.querySelectorAll('[data-go]')].find(b => b.dataset.go === st.mId); if (cur) cur.setAttribute('aria-current', 'true');
      if (cur && cur.offsetTop > 300) { try { cur.scrollIntoView({ block: 'center' }); } catch (e) { /* old browsers */ } }
      sh.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
        const from = st.mId && S.machine(st.mId), left = from && from.id !== b.dataset.go ? leftSay(run, from) : '';
        U.close(); setAfter(run, null); st.mId = b.dataset.go; st.spot = null; st.step = null; render(); window.scrollTo(0, 0); if (left) toast(left, 4000); });
    };
    const sh = U.sheet('Machines on this route', `<div class="chips" style="margin-bottom:12px"><button class="chip" data-f="all">All</button><button class="chip" data-f="todo">To do</button></div>
      <div data-l></div><button class="btn btn-block" style="margin-top:12px" data-add>Add a machine</button>`);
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
      if (!(await sure(q, 'The old reading stays until the new one is saved.', 'Replace'))) return;
      if (!getRun(run.id, site()) || !S.machine(m.id)) return;
    }
    const live = canListen(), w0 = wayOf(m, sp.id);
    // A speed measured today (tach or strobe) for this spot's shaft: shown again for today's next reading, never an older day's.
    const realSp = realSpot(m, sp.id) || { name: sp.name }, drv = AceVib.shaftOf ? AceVib.shaftOf(m, realSp) === 'driven' : false, tach0 = AceVib.typedRpmOf ? AceVib.typedRpmOf(m, realSp) : null;
    const chips = (k, list, cur) => `<div class="chips rt-chips" role="group" aria-label="${k === 'dir' ? 'Direction' : 'Mounting'}">${list.map(([v, t]) => `<button type="button" class="chip" data-${k}="${esc(v)}" aria-pressed="${cur === v}">${esc(t)}</button>`).join('')}</div>`;
    let active = null;   // the recording under way, if any
    const sh = U.sheet('Vibration: ' + name, `<p class="muted" style="margin-top:0">Plug the USB vibration sensor in and put it on the bearing housing. The page works out the sensor's scale by itself. The reading and its 10 second recording stay with ${esc(name)}.</p>
      <div class="field"><label for="vbRpm">Nameplate RPM</label><input id="vbRpm" inputmode="numeric" value="${esc(m.rpm || '')}" placeholder="From the nameplate">
        <div class="hint">${m.rpm ? 'From the machine record.' : 'Leave blank if you don\'t know it: the page looks for running speed in the reading. The nameplate RPM gives a better read.'}</div></div>
      <div class="field"><label for="vbTach">Tach or strobe today (RPM) <small>optional</small></label><input id="vbTach" inputmode="numeric" value="${esc(tach0 || '')}" placeholder="Measured speed">
        <div class="hint">${drv ? 'The fan shaft\'s speed. ' : ''}Used for readings at this shaft taken today; another day the page reads the speed from the recording.</div></div>
      <div class="grid2"><div><div class="label">Direction <small>optional</small></div>${chips('dir', DIRS, w0.dir)}</div><div><div class="label">Mounting <small>optional</small></div>${chips('mount', MOUNTS, w0.mount)}</div></div>
      ${live ? '<button class="btn btn-lg btn-block" type="button" data-rec>Record 10 seconds</button>' : ''}
      <div data-live hidden></div>
      <p class="hint" data-recmsg role="status"></p>
      <button class="btn btn-primary btn-lg btn-block" style="margin-top:10px" type="button" data-pick>Pick a WAV file</button>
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
      const box = sh.querySelector('#vbRpm'), rpm = box ? parseFloat(box.value) : NaN, mm = S.machine(m.id) || m, tb = sh.querySelector('#vbTach'), tach = tb ? parseFloat(tb.value) : NaN;
      return { runId: run.id, mId: m.id, spotId: sp.id, rpm: rpm > 0 ? rpm : null, rpmTyped: rpm > 0 && rpm !== Number(mm.rpm), tach: tach > 0 ? tach : null };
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
      const LV = window.AceLiveMoment || window.AceVibLive;   // the live moment covers the sheet, the older panel sits in it
      try { if (LV) { host.hidden = !!window.AceLiveMoment; lv = LV.create(host, { machine: mName(m), spot: sp.name, mode: 'sensor', seconds: 10, fsG: monoFs(), rpm: p.rpm, label: 'Recording ' + name,
        onStop: () => { ctl.stopped = true; if (ctl.cancel) ctl.cancel(); }, onSilence: () => { if (ctl.quiet) ctl.quiet(); else { ctl.silent = true; ctl.stopped = true; if (ctl.cancel) ctl.cancel(); } } }); } } catch (e) { lv = null; }
      const stopLive = () => { if (lv) { try { lv.destroy(); } catch (e) { /* gone */ } lv = null; } host.hidden = true; };
      const ready = () => { active = null; hide.forEach(el => { el.hidden = false; }); rec.disabled = false; pick.disabled = false; rec.textContent = 'Record 10 seconds'; };
      try {
        const r = await listen(10, f => { if (lv) lv.progress(f); }, (d, d2, sr) => { if (lv) { lv.setSr(sr); lv.push(d, d2); } }, ctl);
        const q = opts(); p.rpm = q.rpm; p.rpmTyped = q.rpmTyped; p.tach = q.tach;   // the RPM boxes as they are now, not as they were at the start
        ctl.done = true; await settleLive(lv); stopLive(); document.removeEventListener('visibilitychange', onVis);
        if (document.body.contains(sh)) U.close();
        active = null;
        await addSamples(p, r.sr, r.chs, { live: true, label: r.label, settings: r.settings, sample: r.sample, tap: r.tap });
      } catch (e) {
        stopLive(); ready(); document.removeEventListener('visibilitychange', onVis);
        const open = document.body.contains(sh), off = ctl.hidden || document.hidden;
        if (e && e.name === 'AbortError') {
          const t = ctl.silent ? (off ? SCREEN_OFF : NO_SIGNAL) : BAD[ctl.bad] || 'Stopped. Nothing was saved.';
          if (open) say(t, ctl.silent || !!BAD[ctl.bad]); else toast(t, 5000);
          return;
        }
        if (off && e && e.analysis) { if (open) say(SCREEN_OFF, true); else toast(SCREEN_OFF, 6000); return; }
        // A denied or missing microphone never stops the walk: say why and leave the WAV pick ready.
        say(micWhy(e), true);
        if (!open) toast(micWhy(e), 6000);
      }
    };
    if (rec) rec.onclick = startRec;
    if (o.record && rec) startRec();
  }
  // ---------- recording on the walk itself (the spot's step shows the live view; nothing else moves) ----------
  // Same capture, live view and rules as the recording sheet: Stop, leaving the step (Back, List, Review, a rail tap, another
  // machine, the phone's Back) or the sensor going quiet for a second all stop it and save nothing. The reading is tied to the
  // machine and spot it started on.
  function cancelRec() {
    const r = st.rec; if (!r || r.done) return;   // done: the 10 seconds are in, so no tap throws them away
    st.rec = null; r.stopped = true; r.left = true;
    if (r.cancel) r.cancel();
  }
  // Not the sensor? The same rule as the vibration check: two channels in the sensor's own ratio settle it, whatever the input is called
  // (some tablets name it "Default"). Only without that: a live input that isn't named like the sensor, copies, or a wrong ratio.
  // -> '' (the sensor) or the UNGRADED key that says why.
  const PHONE_NAME = /iphone|ipad|built-?in|internal|speakerphone|earpiece|phone mic/i;   // the live view's own list (lm-live-moment.js)
  const otherName = l => !!l && !/digiducer|usb|333|sensor|accel/i.test(String(l));
  const notSensor = (pick, label) => pick.scale ? '' : otherName(label) ? 'mic' : pick.why === 'copies' || pick.why === 'mismatch' ? pick.why : '';
  // The quick tap test (Build 3.5, ../shared/tap-test.js): one channel from an input named like the sensor (or with no name) can't be
  // told from a USB headset or sound card by the data. So a live one-channel reading is graded only when the tech's finger tap on the
  // sensor came through for this input name on this device (src.tap 'pass', or 'known' from an earlier pass); otherwise it is kept,
  // not graded ('tap'). Never for two channels (the ratio decides), the sample plant or the preview's made-up sensor, or a WAV file.
  const tapAsks = (label, chans) => chans === 1 && !otherName(label) && !!window.AceTapTest;
  const tapGate = (chs, pick, src) => !!src && !!src.live && !src.sample && !pick.scale && tapAsks(src.label, chs.filter(c => c && c.length).length)
    && src.tap !== 'pass' && src.tap !== 'known' && !AceTapTest.known(src.label, 1);
  // Which channel to read (AceVib.pickChannel), with two cases it can't see that say nothing about the plug (C4, G6):
  //  - both channels cut off at the top: the machine shakes harder than either scale holds, so the two no longer keep their ratio.
  //    Read the smaller one on the smaller full scale: the number is then the least it can be ('clipped'; unfit leaves only
  //    WATCH IT and up graded, as a lower bound).
  //  - both channels almost silent: a stopped machine or the sensor off it, not a plug fault ('quiet': "Is it running?").
  const QUIET_RMS = 1e-4;   // -80 dB of full scale, the Vibration tab's "too quiet" line
  const rmsOf = x => { let m = 0; for (let i = 0; i < x.length; i++) m += x[i]; m /= x.length || 1; let q = 0; for (let i = 0; i < x.length; i++) q += (x[i] - m) * (x[i] - m); return Math.sqrt(q / (x.length || 1)); };
  const cutShare = x => { let c = 0; for (let i = 0; i < x.length; i++) if (x[i] >= 0.985 || x[i] <= -0.985) c++; return c / Math.max(1, x.length); };
  function pickOf(chs) {
    const pick = AceVib.pickChannel(chs);
    if (pick.scale || chs.length < 2 || !chs.every(x => x && x.length)) return pick;
    const r = chs.map(rmsOf), lo = r[0] <= r[1] ? 0 : 1;
    if (chs.every(x => cutShare(x) > CLIPPED)) return { x: chs[lo], fsG: AceVib.FS.A, scale: null, chs: 2, why: 'clipped' };
    if (r.every(v => v < QUIET_RMS)) return Object.assign({}, pick, { x: chs[lo], why: 'quiet' });
    return pick;
  }
  // The same two rules as the vibration check: too much of the sound missing, or cut off at the top while it still reads GOOD or OKAY
  // (the true level is higher than it reads; WATCH IT and up still stand). -> '' or the UNGRADED key.
  const CLIPPED = 0.0005;   // this share of samples at full scale means the signal was cut off
  // Strong movement below 10 Hz (a slow fan, a rocking base) is outside the graded band: GOOD and OKAY can't be said, as on the vibration check.
  function slowHides(x, out, m, sr) {
    if (vibLevel(out.overall, out.twoXoverOneX, m) > 2) return false;
    const lo = AceVib.slowBand(x, sr, out.fsG); return !!lo && lo.v > AceVib.limitsFor(m).cuts[1] && lo.v > 0.5 * out.overall;
  }
  function unfit(x, out, m, sr) {
    if (out.incomplete) return 'incomplete';
    let c = 0; for (let i = 0; i < x.length; i++) if (x[i] >= 0.985 || x[i] <= -0.985) c++;
    return c / Math.max(1, x.length) > CLIPPED && vibLevel(out.overall, out.twoXoverOneX, m) <= 2 ? 'clip' : slowHides(x, out, m, sr) ? 'slow' : '';
  }
  // The grade the page will give, worked out once the 10 seconds are in, so the live view can land on it before the result screen.
  // Same pick, scale and analysis as addSamples (which then uses this result as it is); null when it won't be graded.
  // Running speed options (Build 3.3): which shaft the spot is on, and a measured speed saved on the machine for that shaft (the
  // recording sheet's RPM box is the nameplate speed, kept on the machine as such, so it is checked against the recording).
  // A speed typed in the recording sheet's tach box (p.tach) is today's and wins; one kept on the machine counts only on the day it
  // was typed (Build 3.4), and an older one is noted beside the reading (typedOld).
  function speedOpt(p, m) {
    const sp = (m && Array.isArray(m.spots) ? m.spots : []).find(x => x && x.id === p.spotId) || { name: '' };
    if (!AceVib.shaftOf) return {};
    if (p.tach > 0) return { shaft: AceVib.shaftOf(m, sp), typedRpm: p.tach };
    const now = Date.now();
    return { shaft: AceVib.shaftOf(m, sp), typedRpm: AceVib.typedRpmOf(m, sp, now), typedOld: AceVib.typedOldOf ? AceVib.typedOldOf(m, sp, now) : null };
  }
  // The running speed in RPM when it is under 600 (the sheet's tach, one typed today, else the nameplate of a motor-side spot), else 0.
  function belowRange(p, m) {
    const sp = realSpot(m, p.spotId) || { name: '' }, drv = AceVib.shaftOf ? AceVib.shaftOf(m, sp) === 'driven' : false;
    const v = p.tach > 0 ? p.tach : (AceVib.typedRpmOf && AceVib.typedRpmOf(m, sp, Date.now())) || (drv ? 0 : Number(p.rpm) || Number(m && m.rpm) || 0);
    return v > 0 && v < 600 ? v : 0;
  }
  function preGrade(p, r, m) {
    if (belowRange(p, m)) return null;   // not graded: no level for the live view to land on
    const chs = Array.isArray(r.chs) ? r.chs : [r.chs], pick = pickOf(chs);
    if (notSensor(pick, r.label) || pick.why === 'quiet') return null;
    if (tapGate(chs, pick, { live: true, label: r.label, sample: r.sample, tap: r.tap })) return null;   // not graded: the tap didn't come through
    const fsG = pick.scale || pick.fsG ? pick.fsG : monoFs(), out = AceVib.analyzeAuto(pick.x, r.sr, { rpm: p.rpm, fsG, ...speedOpt(p, m) });
    const stopped = AceVib.maybeStopped(pick.x, r.sr, out);
    if (unfit(pick.x, out, m, r.sr)) return null;
    return { chs, pick, fsG, rpm: p.rpm, tach: p.tach || null, out, level: stopped ? 0 : vibLevel(out.overall, out.twoXoverOneX, m) };
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // U.confirm, but its red button takes no tap for the first 600 ms: the question slides up under the thumb, so the second tap of a
  // double tap (Finish route, Remove, Replace) must never answer it (C6).
  // Only after a real tap (a browser's click, detail 1), so a script that answers at once still can.
  let tapReal = false;
  function sure(heading, text, ok) {
    const p = U.confirm(heading, text, ok), y = [...document.querySelectorAll('.ace-sheet [data-yes]')].pop();
    if (y && tapReal) { y.disabled = true; setTimeout(() => { y.disabled = false; }, 600); }
    return p;
  }
  // The live view's end, for the recording sheet: "Reading it", then the hand-off picture. Only a show: it never loses a reading.
  async function settleLive(lv) { if (!lv || !lv.reading) return; try { await lv.reading(); if (lv.handoff) lv.handoff(); } catch (e) { /* only the picture */ } }
  // A machine that belongs to the sample plant (never one the person added there): START plays its made-up reading.
  const playsSample = m => !!(window.AceSampleSignal && m && m.demo === true);
  async function recordInline(run, m, spotId, anyway) {
    if (st.rec) return;
    const it0 = item(run, m.id) || blankItem(), spots = spotsFor(m, it0), sp = spots.find(x => x.id === spotId) || selSpot(it0, m), multi = spots.length > 1;
    const pt0 = pointFor(it0, m, sp.id, false), name = mName(m) + (multi ? ', ' + sp.name : '');
    // Sample plant, no sensor plugged in: a made-up reading (../shared/sample-signal.js gives null on every real site).
    const sig = playsSample(m) && !(await AceSampleSignal.sensorPlugged()) ? AceSampleSignal.forMachine(m, sp.id, { site: site() }) : null;
    if (st.rec) return;
    // Replacing this spot's reading asks first (not a phone-mic reading, which only says to record again).
    if (pt0 && recorded(pt0.vib)) {
      const q = 'Replace the reading' + (multi ? ' at ' + sp.name : '') + ' taken at ' + (hhmm(pt0.vib.t || it0.t) || 'an earlier time') + '?';
      if (!(await sure(q, 'The old reading stays until the new one is saved.', 'Replace'))) return;
      if (!getRun(run.id, site()) || !S.machine(m.id) || st.rec) return;
    }
    const p = { runId: run.id, mId: m.id, spotId: sp.id, rpm: Number(m.rpm) > 0 ? Number(m.rpm) : null, rpmTyped: false };
    let lv = null;
    const ctl = { mId: m.id, spotId: sp.id, runId: run.id, anyway: !!anyway, onInput: label => { if (lv) lv.setInput(label); } };
    st.recMsg = null; st.view = 'walk'; st.runId = run.id; st.mId = m.id; st.spot = sp.id; st.step = 'spot'; setAfter(run, null);
    st.rec = ctl; ctl.drawing = true; render(); ctl.drawing = false;
    const onVis = () => { if (document.hidden) ctl.hidden = true; }; document.addEventListener('visibilitychange', onVis);
    // Live view (../shared/vib-live.js): signal, time left, waveform, spectrum and a running level. No grade until it's done.
    const host = main.querySelector('[data-live]');
    // The live moment opens out of the round Record button itself, as START does on the vibration check; a browser that can't draw it
    // gets the older panel in the step. A weak or cut-off signal, or the phone's own microphone, stops it at once and says why
    // ("Record anyway" runs to the end), the same as on the check.
    const stopRec = () => { if (ctl.done) return; ctl.stopped = true; if (ctl.cancel) ctl.cancel(); }, stopFor = k => () => { ctl.bad = k; stopRec(); };
    const o = { machine: mName(m), spot: sp.name === 'Machine' ? '' : sp.name, mode: 'sensor', seconds: 10, fsG: monoFs(), rpm: p.rpm, label: sig ? 'SAMPLE: made-up reading' : 'Recording ' + name, cuts: AceVib.limitsFor(m).cuts,
      onSilence: () => { if (ctl.done) return; if (ctl.quiet) ctl.quiet(); else { ctl.silent = true; stopRec(); } } };
    try { if (window.AceLiveMoment && host) lv = AceLiveMoment.create(host, Object.assign({ button: document.querySelector('.rt-bar .rw-go'), onStop: stopRec, onBad: anyway || sig ? null : k => stopFor(k)(), onWrongInput: anyway || sig ? null : stopFor('phone') }, o)); } catch (e) { lv = null; }
    if (!lv) { const b = document.querySelector('.rt-bar'); if (b) b.classList.add('nolens'); try { if (window.AceVibLive && host) lv = AceVibLive.create(host, o); } catch (e) { lv = null; } }
    const stopLive = () => { if (lv) { try { lv.destroy(); } catch (e) { /* gone */ } lv = null; } };
    const mine = () => st.rec === ctl;
    try {
      const r = await (sig ? (t, c, k) => AceSampleSignal.listen(sig, t, c, k) : (t, c, k) => listen(10, t, c, k))(f => { if (lv) lv.progress(f); }, (d, d2, sr) => { if (lv) { if (lv.setSr) lv.setSr(sr); lv.push(d, d2); } }, ctl);
      document.removeEventListener('visibilitychange', onVis);
      // The 10 seconds are in: from here nothing stops it. A tap (another spot, List, Review, Back) moves the walk on and the reading is
      // still kept on its own spot.
      ctl.done = true; document.body.classList.remove('rt-recording'); st.busy = { mId: m.id, spotId: sp.id, sample: r.sample === true };
      // Done: the panel says so and the bar stops offering Stop (the reading is being kept).
      if (mine()) { const k = main.querySelector('.rt-step.is-rec .rt-kick'), b = document.querySelector('.rt-bar [data-act="rec-stop"]');
        const ld = main.querySelector('.rt-step.is-rec .lead'); if (ld) ld.textContent = 'Got it.';
        if (k) k.textContent = spotKick(m, it0, sp) + ' · done'; if (b) b.outerHTML = '<button class="btn rt-stop" type="button" disabled>Saving the reading…</button>'; }
      // From here the reading is kept: the live view's own end ("Reading it", the hand-off picture) is only a show, so nothing it does
      // (a drawing call a phone doesn't know) can throw the 10 seconds away.
      if (lv && lv.reading) { try { await lv.reading(); } catch (e) { /* only the picture */ } }
      let pre = null; try { pre = preGrade(p, r, m); } catch (e) { pre = null; }
      // The live view lands on the grade (the scale colours in, the word drops in), then the result step takes over.
      if (lv && typeof lv.reveal === 'function' && pre && pre.level) {
        const left = new Promise(ok => { const t = setInterval(() => { if (!(st.view === 'walk' && st.mId === m.id && st.spot === sp.id && st.step === 'spot') || !lv) { clearInterval(t); ok(); } }, 60); });   // moved on: no show
        try { await Promise.race([left, Promise.resolve(lv.reveal({ level: pre.level, word: WORD[pre.level], value: pre.out.overall, unit: 'in/s rms' })), wait(2500)]); } catch (e) { /* the reveal is only a show */ }
      }
      if (lv && lv.handoff) { try { lv.handoff(); } catch (e) { /* only the picture */ } } stopLive(); if (mine()) st.rec = null;
      // While the phone works the reading out, the walk already shows the answer: the meter can be typed meanwhile.
      st.busy = { mId: m.id, spotId: sp.id, pre, sample: r.sample === true };
      if (st.view === 'walk' && st.mId === m.id && st.spot === sp.id && st.step === 'spot') { st.step = 'meter'; st.animate = true; render(); }
      try { await addSamples(p, r.sr, r.chs, { live: true, label: r.label, settings: r.settings, pre, sample: r.sample === true, tap: r.tap }); }
      finally {
        if (st.busy) { st.busy = null; if (st.view === 'walk' && st.mId === m.id && !(st.rec && !st.rec.done)) render(); }
        if (st.view === 'summary' && st.runId === run.id && !typingIn()) render();   // Review was opened while it was being saved
      }
    } catch (e) {
      stopLive(); if (mine()) st.rec = null; st.busy = null; document.removeEventListener('visibilitychange', onVis);
      const off = ctl.hidden || document.hidden;
      // The app's sample-reading hand-off (the claude.ai copy, when the mic is refused there and the page has its own sample): the
      // input never opened and nothing was stopped here, so there is nothing to say: the step stays ready.
      if (e && e.name === 'AbortError' && !ctl.stopped && !ctl.silent && window.AceArtifact && typeof window.AceArtifact.sampleHook === 'function') {
        if (st.view === 'walk' && st.mId === m.id && st.step === 'spot') { st.recMsg = null; render(); }
        return;
      }
      let t, warn = true;
      if (e && e.name === 'AbortError') { t = ctl.silent ? (off ? SCREEN_OFF : NO_SIGNAL) : BAD[ctl.bad] || 'Stopped. Nothing was saved.'; warn = !!(ctl.silent || BAD[ctl.bad]); }
      else if (off && e && e.analysis) t = SCREEN_OFF;
      else t = micWhy(e);   // a denied or missing microphone never stops the walk: say why; the WAV pick stays a tap away
      const here = st.view === 'walk' && st.mId === m.id && st.spot === sp.id && st.step === 'spot';
      if (here) { st.recMsg = { mId: m.id, spotId: sp.id, text: t, warn, anyway: !!BAD[ctl.bad] }; render(); }
      else toast(t, 5000);
    }
  }
  window.addEventListener('pagehide', () => { if (st.rec && !st.rec.done) cancelRec(); });

  // ---------- one step back: the bar's Back and the phone's own Back do the same ----------
  // Keypad > answer > record step > the spot before > the machine before (its status) ... > the route's first page. Review goes back to the walk.
  // Everything typed is saved to where it belongs first.
  function goBack() {
    const s = site(), run = getRun(st.runId, s), m = st.mId && S.machine(st.mId);
    if (!run || st.view === 'home') return;
    if (st.view === 'summary') { if (run.finished) st.view = 'home'; else { st.view = 'walk'; if (!m) { st.mId = run.at || null; st.step = null; st.spot = null; } } }
    else if (!m) st.view = 'home';
    else {
      setAfter(run, null); finishTyping(); if (saveT) save();
      const it = item(run, m.id) || blankItem(), steps = stepsOf(run, m, it), to = steps[stepIndex(steps, st.step, st.spot) - 1];
      const pt = st.step === 'meter' && pointFor(it, m, st.spot, false);
      if (st.step === 'meter' && st.keys && ((pt && pt.vib) || st.busy)) st.keys = null;   // the keypad closes on the answer
      else if (st.step === 'meter') st.step = 'spot';
      else if (to && to.k === 'spot') { st.spot = to.id; st.step = null; st.pickSpot = true; }
      else if (to) st.step = to.k;
      else {
        const list = walkList(s, run), was = list[list.findIndex(x => x.id === m.id) - 1], left = leftSay(run, m);
        if (was) { st.mId = was.id; st.spot = null; st.step = (item(run, was.id) || {}).status ? 'status' : null; st.noteOpen = false; if (left) toast(left, 4000); } else st.view = 'home';
      }
    }
    st.animate = st.view === 'walk'; backing = true; try { render(); } finally { backing = false; } window.scrollTo(0, 0);
  }
  // The phone's Back: each step forward on the walk adds one history entry ({ aceWalk: how many }), so Back comes here instead of
  // leaving the page. It closes an open sheet or stops a recording first, else it is one step back. Back on the route's first page
  // leaves, as on any page. aceSheet keeps shell.js (which adds an entry for a sheet) from adding another one on the walk.
  const depth = () => { try { const d = (history.state || {}).aceWalk; return typeof d === 'number' ? d : -1; } catch (e) { return -1; } };
  function track() {
    try {
      if (st.view === 'home') { hKey = ''; return; }
      const key = [st.view, st.runId, st.mId, st.step, st.spot, st.keys].join('|'); if (key === hKey) return;
      hKey = key; if (!backing) deeper();
    } catch (e) { /* no history: Back leaves the page */ }
  }
  function deeper() {
    if (hAt < 0) { history.replaceState({ aceWalk: 0, aceSheet: 1 }, ''); hAt = 0; }
    history.pushState({ aceWalk: hAt + 1, aceSheet: 1 }, ''); hAt++;
  }
  window.addEventListener('popstate', () => {
    const was = hAt, d = depth(); hAt = d;
    if (st.view === 'home') {   // the walk's leftover entries: passed over at once, so Back leaves as it would have
      if (U.isOpen && U.isOpen()) U.close();
      else if (d >= 0) { history.go(-(d + 1)); if (d > 0) setTimeout(() => { if (depth() === d) history.go(-d); }, 200); }   // nothing before this page: at least to its first entry
      return;
    }
    if (d > was) return;   // forward
    if (st.rec && !st.rec.done) cancelRec();
    else if (U.isOpen && U.isOpen()) U.close();
    else goBack();
    if (st.view !== 'home' && hAt < 1) { try { deeper(); } catch (e) { /* no history */ } }
  });
  // Can't check it? One tap on a reason marks the machine Not checked with that reason, then the walk goes to Status.
  // The reason is set before the status: setStatus only asks "Taken while stopped?" for "Not running".
  function setNcReason(run, m, reason, final) {
    const it = item(run, m.id, true), before = it.ncReason; it.ncReason = reason;
    if (it.status !== 'NC') { final ? save() : saveSoon(); return; }
    let redo = false;
    if (!isStoppedWhy(it.ncReason)) { dropStopAsk(); redo = markStopped(it, m, false); }
    syncLog(run, m, it, !final && !redo);
    if (redo) refresh(); else paintStatus(run, m);
    if (final && isStoppedWhy(it.ncReason) && !isStoppedWhy(before) && gradedCount(it, m) && !stopAsk) askStopped(run.id, m.id);
  }
  function ncSheet(run, m) {
    const sh = U.sheet("Can't check it?", `<p>${esc(mName(m))} will be marked <b>Not checked</b>. Why?</p>
      <div class="rt-reasons">${NC_REASONS.map(r => `<button type="button" class="btn btn-block" data-why="${esc(r)}">${esc(r)}${svg('chev')}</button>`).join('')}</div>
      <button class="btn btn-block btn-ghost" style="margin-top:10px" type="button" data-no>Cancel</button>`);
    sh.querySelector('[data-no]').onclick = () => U.close();
    sh.querySelectorAll('[data-why]').forEach(b => b.onclick = () => {
      U.close();
      const r2 = getRun(run.id, site()), m2 = S.machine(m.id); if (!r2 || !m2) return;
      const it = item(r2, m2.id, true), why = b.dataset.why;
      if (it.status !== 'NC') { it.ncReason = why; setStatus(r2, m2, 'NC'); }
      else setNcReason(r2, m2, why, true);
      if (st.view === 'walk' && st.mId === m2.id) { setAfter(r2, null); st.step = 'status'; st.animate = true; render(); }
    });
  }
  // Leaving a step: a box still being typed in is finished first (the meter value saved to its own spot), as leaving it would.
  function finishTyping() {
    const a = document.activeElement;
    if (a && main.contains(a) && typingIn()) { if (a.dataset && a.dataset.meter) onField({ target: a }, true); a.blur(); }
  }
  // The keypad: big keys, no phone keyboard. Each key edits the meter box and fires input (half-typed values wait, as typed ones do).
  main.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('[data-kp]')) e.preventDefault(); });
  main.addEventListener('mousedown', e => { if (e.target.closest && e.target.closest('[data-kp]')) e.preventDefault(); });
  main.addEventListener('click', e => { const k = e.target.closest && e.target.closest('[data-kp]'); if (k) pressKey(k.dataset.kp); });
  function pressKey(k) {
    const box = main.querySelector('#rtMeter'); if (!box) return;
    if (document.activeElement !== box) { try { box.focus({ preventScroll: true }); } catch (e) { box.focus(); } }
    let v = box.value;
    if (k === 'del') v = v.slice(0, -1);
    else if (k === '.') { if (!/[.,]/.test(v)) v = (v || '0') + '.'; }
    else if (v.replace(/[.,]/, '').length < 6) v = v === '0' ? k : v + k;
    if (v === box.value) return;
    box.value = v; box.dispatchEvent(new Event('input', { bubbles: true }));
    if (navigator.vibrate) { try { navigator.vibrate(8); } catch (e) { /* no buzz */ } }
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
      // After a voice note that asked for the phone's own mic by id, some phones keep that choice: ask for the sensor by name then.
      const sensorId = voicePicked ? ((await voiceDevices()).find(d => d && d.kind === 'audioinput' && TK.trackKind(d.label) === 'sensor') || {}).deviceId : null;
      stream = await navigator.mediaDevices.getUserMedia({ audio: Object.assign({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 }, sampleSize: { ideal: 24 } }, sensorId ? { deviceId: { ideal: sensorId } } : {}) });
      if (ctx.resume) await ctx.resume();
    } catch (e) { try { ctx.close(); } catch (_) { /* already closed */ } throw e; }
    const track = stream.getAudioTracks()[0], label = (track && track.label) || '', settings = (track && track.getSettings && track.getSettings()) || {};
    const sample = !!(track && track.aceSample);   // the artifact preview's made-up sensor (tools/artifact/artifact-mode.js), never a real input
    if (ctl && ctl.onInput) { try { ctl.onInput(label); } catch (e) { /* only for the live view */ } }
    const src = ctx.createMediaStreamSource(stream), skip = Math.round(0.5 * ctx.sampleRate), need = Math.round(seconds * ctx.sampleRate);
    const x = new Float64Array(need), x2 = new Float64Array(need), two = (settings.channelCount || 2) > 1;
    let n = -skip, node = null, worklet = false, got2 = false, tapping = null;
    if (ctx.audioWorklet && window.AudioWorkletNode && window.Blob && URL.createObjectURL) {
      try {
        const url = URL.createObjectURL(new Blob([CAP], { type: 'application/javascript' })); await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
        node = new AudioWorkletNode(ctx, 'ace-rt-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'discrete' }); worklet = true;
      } catch (e) { node = null; }
    }
    if (!node) node = ctx.createScriptProcessor(4096, 2, 1);
    const mute = ctx.createGain(); mute.gain.value = 0;   // keeps the graph running without playing anything
    let guard = null, dog = null, waitT = null, lastAt = 0, more = 0;
    const t0 = Date.now();
    const stop = () => { clearTimeout(guard); clearInterval(dog); clearTimeout(waitT); if (track) track.onended = null; if (tapping) { tapping.cancel(); tapping = null; }
      try { if (worklet) node.port.onmessage = null; else node.onaudioprocess = null; src.disconnect(); node.disconnect(); } catch (e) { /* already stopped */ }
      stream.getTracks().forEach(t => t.stop()); try { ctx.close(); } catch (e) { /* already closed */ } };
    return new Promise((ok, no) => {
      const end = e => { if (n >= need) return; n = need; stop(); no(e); };
      const abort = () => { const e = new Error('Stopped'); e.name = 'AbortError'; end(e); };
      // No sound: the sensor was unplugged or its cable knocked out (M5). Said as "No signal", nothing saved.
      const silent = () => { if (ctl) { ctl.silent = true; ctl.stopped = true; } abort(); };
      // A long freeze of the page (the phone busy drawing or saving) holds the sound back, then hands it over all at once. So before
      // calling it silence, wait half a second for sound still on its way, and go on if any came (N1).
      const settle = fn => { if (waitT || n >= need) return; const n0 = n; waitT = setTimeout(() => { waitT = null; if (n < need && n === n0) fn(); }, 500); };
      // No sound for a second once it started (none at all in the first 3 seconds), as on the Vibration tab; an input that ends
      // (the plug pulled) stops at once. The live view's own silence watch comes here too (ctl.quiet), so both wait the same way.
      dog = setInterval(() => { const now = Date.now(); if (lastAt ? now - lastAt > 1000 : now - t0 > 3000) settle(silent); }, 250);
      if (track) track.onended = silent;
      // Last resort: the time it should take plus 8 seconds; sound still coming in keeps it going a little longer.
      const fail = () => { const e = new Error('The sensor stopped sending sound. Try again, or pick a WAV file.'); e.analysis = true; end(e); };
      const onGuard = () => { const n0 = n; guard = setTimeout(() => { if (n >= need) return; if (n > n0 && more++ < 15) onGuard(); else fail(); }, 500); };
      guard = setTimeout(onGuard, (seconds + 8) * 1000);
      if (ctl) { ctl.cancel = abort; ctl.quiet = () => settle(silent); if (ctl.stopped) { ctl.cancel(); return; } }   // Stop pressed while the input was opening
      const take = (d, d2) => {
        if (n >= need) return;
        lastAt = Date.now();
        if (onChunk) { try { onChunk(d, d2, ctx.sampleRate); } catch (e) { /* the live view never stops a reading */ } }
        if (d2) got2 = true;
        if (tapping) { tapping.feed(d); return; }   // the quick tap test listens; the reading itself starts after it
        for (let i = 0; i < d.length && n < need; i++, n++) if (n >= 0) { x[n] = d[i]; x2[n] = d2 ? d2[i] : d[i]; }
        tick(Math.max(0, n) / need);
        // About a second in: an input the end of the reading would call "not the sensor" (S5: not named like it, and not the sensor's
        // two channels) stops now, with nothing saved, instead of after the full 10 seconds. Record anyway (ctl.anyway) runs on.
        if (ctl && !ctl.anyway && !sample && !ctl.inChecked && n >= Math.round(ctx.sampleRate)) {
          ctl.inChecked = true;
          const p1 = pickOf(two && got2 ? [x.subarray(0, n), x2.subarray(0, n)] : [x.subarray(0, n)]);
          if (p1.why !== 'quiet' && p1.why !== 'clipped' && notSensor(p1, label) === 'mic') { ctl.bad = PHONE_NAME.test(label) ? 'phone' : 'other'; abort(); return; }
        }
        // About a second in, one channel from an input named like the sensor (or with no name) that hasn't passed the quick tap test on
        // this device: the capture pauses, the tech taps the sensor (AceTapTest shows the one step and listens), and the 10 seconds
        // then start again from zero, so no tap is in the reading. The outcome goes with the reading (r.tap); addSamples decides.
        if (ctl && !sample && !ctl.tapChecked && n >= Math.round(ctx.sampleRate)) {
          ctl.tapChecked = true;
          if (tapAsks(label, two && got2 ? 2 : 1)) {
            if (AceTapTest.known(label, 1)) ctl.tap = 'known';
            else {
              clearTimeout(guard); guard = null;   // the last-resort timer waits while the tech taps, and starts again with the reading
              const sr = ctx.sampleRate, t = AceTapTest.start({ sr, seed: x.slice(Math.max(0, n - Math.round(sr / 2)), n), label, chans: 1 });
              tapping = t; ctl.tapping = true;
              t.done.then(res => {
                if (tapping !== t) return; tapping = null; ctl.tapping = false;
                if (res === 'cancel' || n >= need) return;
                ctl.tap = res; n = -skip; tick(0);
                guard = setTimeout(onGuard, (seconds + 8) * 1000);
              });
              return;
            }
          }
        }
        if (n >= need) { stop(); ok({ sr: ctx.sampleRate, x, chs: two && got2 ? [x, x2] : [x], label, settings, sample, tap: ctl ? ctl.tap : undefined }); }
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
      <li><b>Set up once per site.</b> Add the machines in the order you walk them and pick the checks you take at each one.</li>
      <li><b>One step at a time.</b> Each machine has its spots, then its checks, then its status. The big button at the bottom always says what comes next.</li>
      <li><b>Record a spot.</b> Plug in the USB sensor, put it on the bearing and tap <b>Record</b>. The wave, the spectrum and the level show live for 10 seconds, then the reading gets its grade: GOOD, OKAY, WATCH IT, FIX SOON or CALL ACE.</li>
      <li><b>Meter beside it.</b> Type the handheld meter's number on the keypad and tap <b>Save</b>. The sensor never overwrites it. No meter? Tap <b>Skip</b>.</li>
      <li><b>Status.</b> The readings set it until you tap one. Machine not running? Tap <b>Not running?</b> and pick why.</li>
      <li><b>Stop any time.</b> Everything saves as you go. Open the page again and it goes straight back to where you were.</li>
      <li><b>Finish.</b> Review shows what is left and what is flagged. Then open the report, send the flagged machines to Ace and download the data.</li></ol>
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
      } catch (e) { toast('Could not save one of the photos on this phone'); }
    }
    if (added) { save(); toast(added === 1 ? 'Photo added' : added + ' photos added'); }
    if (st.view === 'walk' && st.mId === m.id) drawThumbs(run, m);
  }
  async function addVibration(p, file) {
    if (!getRun(p.runId, site()) || !S.machine(p.mId)) return;
    toast('Working out the reading...', 4000);
    const buf = await readBuf(file);
    let w = AceVib.parseWav(buf);
    if (!w) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('This phone cannot read that file. Save it as WAV.');
      const ctx = new AC();
      try { const ab = await ctx.decodeAudioData(buf.slice(0)), ch = [0, 1].filter(i => i < ab.numberOfChannels).map(i => Float64Array.from(ab.getChannelData(i))); w = { sr: ab.sampleRate, x: ch[0], chs: ch }; }
      catch (e) { throw new Error('Could not read the recording. Save it as WAV.'); } finally { if (ctx.close) ctx.close(); }
    }
    let own = null; try { own = AceVib.readMeta(buf); } catch (e) { own = null; }   // a recording this app made says its own full scale
    const used = own && (own.scale || (own.input && own.input.used)), q = own && own.fsG > 0 && (used === 'A' || used === 'B') ? Object.assign({}, p, { fsG: own.fsG }) : p;
    return addSamples(q, w.sr, w.chs || [w.x], { file: file.name || 'recording.wav' });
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
      toast(LABEL[it.status] + ' set from the readings.');
    };
    sh.querySelector('[data-yes]').onclick = yes;
    sh.querySelector('[data-no]').onclick = () => { done = true; U.close(); };
  }
  async function addSamples(p, sr, chs, src) {
    let s = site(), run = getRun(p.runId, s), m = S.machine(p.mId);
    if (!run || !m) return;
    if (!Array.isArray(chs)) chs = [chs];
    // src.pre: the same pick and analysis already worked out on the walk for the live view's grade (preGrade), used as it is.
    const pre = src.pre && src.pre.chs === chs && src.pre.rpm === p.rpm && (src.pre.tach || null) === (p.tach || null) ? src.pre : null;
    const pick = pre ? pre.pick : pickOf(chs), one = !pick.scale && pick.why !== 'clipped';
    const fsG = pick.scale || pick.fsG ? pick.fsG : p.fsG > 0 ? p.fsG : monoFs();
    let out;
    if (pre && pre.fsG === fsG) out = pre.out;
    else { try { out = AceVib.analyzeAuto(pick.x, sr, { rpm: p.rpm, fsG, ...speedOpt(p, m) }); } catch (e) { e.analysis = true; throw e; } }
    // Not the sensor (notSensor): kept, not graded, and the machine status is left as it was.
    let ungraded = null, micWarn = '';
    const wrong = notSensor(pick, src.live ? src.label : '');
    if (wrong) { ungraded = wrong === 'mismatch' ? 'mismatch' : 'mic'; micWarn = UNGRADED[wrong]; }
    else if (tapGate(chs, pick, src)) { ungraded = 'tap'; micWarn = src.tap === 'skip' ? UNGRADED.tapSkip : UNGRADED.tap; }
    else if (belowRange(p, m)) { ungraded = 'range'; micWarn = UNGRADED.range; }
    else { const u = unfit(pick.x, out, m, sr); if (u) { ungraded = u; micWarn = UNGRADED[u]; } }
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
    // Almost silent and not a clean pair, and it runs (or the app can't tell it stopped): not graded, never GOOD (G6).
    if (!ungraded && !notRunning && pick.why === 'quiet') { ungraded = 'quiet'; micWarn = UNGRADED.quiet; }
    out.scale = pick.scale || (pick.why === 'clipped' ? 'none' : p.fsG > 0 ? 'file' : (localStorage.getItem(MONO_KEY) ? 'set' : 'none'));
    out.limits = AceVib.limitsFor(m).key;
    const it = item(run, m.id, true);
    // The spot this reading is for: the one it started on, else the one picked on the walk card.
    const spots = spotsFor(m, it), multi = spots.length > 1;
    const sp = spots.find(x => x.id === String(p.spotId)) || selSpot(it, m);
    if (!(run.checks || []).some(c => c.label === 'Vibration')) (run.checks = run.checks || []).push(mkCheck(VIB));
    const set = setup(s); if (!set.checks.some(c => c.label === 'Vibration')) set.checks.push(mkCheck(VIB));
    if (p.rpmTyped && p.rpm > 0) m.rpm = p.rpm;   // typed in the recording sheet: kept on the machine
    // A tach or strobe speed typed in the sheet: kept on the machine for that shaft, dated, so only today's readings use it.
    if (p.tach > 0 && AceVib.shaftOf) { const k = AceVib.shaftOf(m, realSpot(m, p.spotId) || { name: '' }) === 'driven' ? 'fanRpm' : 'runRpm'; m[k] = p.tach; m[k + 'T'] = Date.now(); }
    const extra = src.live ? { live: true, file: 'Live, ' + out.seconds + ' s' } : { file: src.file || 'recording.wav' };
    if (src.sample) { extra.sample = true; extra.file = 'SAMPLE: made-up reading'; }
    if (micWarn) extra.micWarn = micWarn;
    else if (src.live) {
      const ts = src.settings || {};
      if (ts.autoGainControl === true || ts.noiseSuppression === true || ts.echoCancellation === true) extra.micWarn = 'This phone kept its voice processing on, so the number may be off.';
    }
    if (out.steady === false) extra.steadyWarn = out.used
      ? 'The level changed a lot during the 10 seconds (the machine started, stopped or changed speed), so this is graded on the part where it ran. Record again once it runs steady.'
      : 'The level changed a lot during the 10 seconds, so this number may be off. Record again once it runs steady.';
    // Graded although cut off at the top (WATCH IT and up, unfit): the number is the least it can be. Say so (C4).
    const cutWarn = pick.why === 'clipped' ? 'Both sensor channels were cut off at the top: this machine shakes harder than the sensor can read, so the true level is higher than this number. Call Ace.'
      : 'The signal was cut off at the top: this machine shakes harder than the sensor can read, so the true level is higher than this number. Call Ace.';
    if (!ungraded && !notRunning && cutShare(pick.x) > CLIPPED) extra.scaleWarn = cutWarn;
    else if (one && !ungraded && out.scale === 'none') extra.scaleWarn = ONE_CH;
    const t = Date.now(), r = rinfo(m), way = wayOf(m, sp.id);
    extra.t = t; extra.input = inputOf(chs, pick, sr, src); extra.env = S.envInfo ? S.envInfo(src.settings) : undefined;
    if (way.dir) extra.dir = way.dir;
    if (way.mount) extra.mount = way.mount;
    // Sharp, repeating hits (the knock score; a smooth machine is about 3), for the words under a calm grade (S16).
    if (!notRunning && !ungraded) { try { out.impact = Math.round(AceVib.knock(pick.x, sr).score * 10) / 10; } catch (e) { /* no score: no words */ } }
    // Early bearing check (Build 3.3), beside the grade and never part of it.
    // Held by hand (Build 3.4): the check is skipped, and the card says why.
    if (!notRunning && !ungraded && way.mount === 'hand-held') out.bearing = { v: 1, found: false, skip: 'hand' };
    else if (!notRunning && !ungraded && AceVib.bearingCheck && pick.why !== 'clipped' && cutShare(pick.x) <= CLIPPED) { try {
      // A bearing number on the spot (Build 3.4, app/shared/bearings.js): its own fault rates are checked too, at the speed this reading used.
      const bs = realSpot(m, sp.id), bf = window.AceBearings && bs ? AceBearings.factorsOf(bs) : null;
      const belt = AceVib.beltInfo ? AceVib.beltInfo(m, bs || sp) : null;   // a belt drive: a belt family is told from a bearing (Build 3.4)
      const b = AceVib.bearingCheck(pick.x, sr, fsG, AceVib.bearingRef ? AceVib.bearingRef(out) : out.oneXHz, bf || belt ? Object.assign(bf ? { f: bf.f, q: bf.q, id: bf.id, r: out } : {}, belt ? { belt } : {}) : undefined);
      out.bearing = AceVib.bearingKeep ? AceVib.bearingKeep(b) : { v: 1, found: !!b.found, ...(b.f0 ? { f0: b.f0, top: b.top, n: (b.lines || []).length, prom: b.topP } : {}), ...(b.order ? { order: b.order } : {}), g: b.g }; } catch (e) { /* no check: nothing said */ } }
    if (notRunning) { extra.notRunning = true; extra.ungraded = 'notRunning'; out.level = null; }
    else if (ungraded) { extra.ungraded = ungraded; out.level = null; }
    // Recorded on a machine already marked Not checked and it ran: graded like any reading (askRunNow below offers a status).
    // Keep the recording (the channel used, 24-bit WAV), so Ace can look again and re-check the scale.
    // The 'acev' chunk says what the reading was (contract v2): acceleration in g = sample x fsG.
    // Every recording gets its own key (spot and time in it). An earlier reading on this spot is kept with the point (pt.earlier).
    const key = `vib:${run.id}:${m.id}:${safeId(sp.id)}:${t}`;
    const meta = { app: 'ace-reliability', v: 2, kind: 'route', t, siteId: s.id, machineId: m.id, machine: m.name || '', spotId: sp.id, spot: sp.name, mode: ungraded === 'mic' ? 'mic' : 'sensor', sr: Math.round(sr), fsG,
      scale: out.scale, rpm: out.rpm || null, rpmSource: out.rpmSource || 'none', overall: out.overall, units: 'sample x fsG = acceleration in g',
      input: extra.input, dir: extra.dir || null, mount: extra.mount || null, notRunning: !!extra.notRunning, env: extra.env || null };
    if (extra.ungraded) meta.ungraded = extra.ungraded;
    if (extra.sample) meta.sample = true;
    askPersist();
    let saved = false;
    try { await S.blobs.put(key, new Blob([AceVib.toWav(pick.x, Math.round(sr), meta)], { type: 'audio/wav' })); extra.wav = key; saved = true; }
    catch (e) { extra.recWarn = "The recording wasn't saved on this phone, so only the reading was kept."; }   // no file store or it is full: the reading still counts
    // Every channel that came in, as it came in (Build 3.1.1): a second file beside the one graded from, which stays as it was.
    const raws = chs.filter(c => c && c.length);
    if (raws.length > 1 && S.wavAll) {
      const rawKey = key + ':all';
      try { await S.blobs.put(rawKey, new Blob([S.wavAll(raws, Math.round(sr), Object.assign({}, meta, { channels: raws.length, file: 'all channels as received, interleaved; the reading was graded from ' + (pick.scale || 'one channel') }))], { type: 'audio/wav' })); extra.raw = rawKey; }
      catch (e) { extra.rawWarn = "The second channel wasn't saved on this phone. The main recording was" + (saved ? '' : "n't either") + '.'; }
    }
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
    // Recorded again: the earlier reading and its recordings stay with the point (Build 3.1.1); the newest is the one the route shows.
    if (pt.vib && typeof pt.vib === 'object') { const e = Object.assign({}, pt.vib); delete e.earlier; pt.earlier = (Array.isArray(pt.earlier) ? pt.earlier : []).concat([e]); }
    pt.vib = Object.assign(extra, out);
    mirror(it2, m);
    if (notRunning) {
      if (it2.status !== 'NC' || !it2.ncReason) it2.ncReason = 'Not running';
      it2.status = 'NC'; it2.auto = false; it2.picked = true; delete it2.autoSet; it2.t = t;
      if (techStopped) it2.saidStopped = true;
    } else applyAuto(run, it2);
    syncLog(run, m, it2);   // saves
    const notSaved = !!S.saveError; if (notSaved) UNSAVED.add(pt.vib);
    // On the walk: a reading from the sensor stays on its spot so its meter value can be typed beside it ("Meter at <spot>"); the
    // walk moves on to the next spot once the meter is typed, Record 10 s is tapped again or another spot is tapped. A meter value
    // typed before recording moves it on at once. A phone-mic reading, or a stopped machine, stays where it is (no "Next").
    // A meter value still being typed for this spot (the box has focus) is not finished: the walk waits on the spot, and moves on
    // once the box is left, as after any reading.
    const typingHere = (() => { const a = document.activeElement, card = a && main.contains(a) && a.dataset && a.dataset.meter && a.closest('.rt-meter');
      return !!card && card.dataset.mid === m.id && card.dataset.spot === String(sp.id); })();
    const rec = recorded(pt.vib), meterIn = !!(pt.meter && has(pt.meter.val)) && !typingHere;
    const nextId = nextSpot(it2, m, sp.id), next = multi && rec && !notRunning && nextId !== sp.id ? spots.find(x => x.id === nextId) : null;
    // On the walk at this machine and still on this spot (the tech may have skipped on while it was worked out).
    const here = st.view === 'walk' && st.mId === m.id && st.runId === run.id && (st.busy && st.busy.mId === m.id ? st.spot === String(sp.id) && st.step !== 'checks' && st.step !== 'status' : true);
    let goNow = false;
    if (!here && st.view === 'walk' && st.mId === m.id) { st.busy = null; refresh(); }
    if (here) {
      // The walk shows the result step for this spot (its meter box), or the record step again for a reading that needs another go.
      // A stopped machine goes to its status.
      if (next && meterIn) { setAfter(run, null); st.spot = nextId; goNow = true; }
      else { st.spot = sp.id; setAfter(run, rec && !notRunning ? { mId: m.id, spotId: sp.id } : null); }
      st.step = notRunning ? 'status' : null; st.animate = true; st.busy = null;
      refresh();
    }
    const lv = pt.vib.level5, smp = isSample(pt.vib), where = (smp ? 'SAMPLE reading (made up, not measured). ' : '') + (multi ? sp.name + ': ' : '');
    // On the walk the next step itself is the confirmation; a toast only says what the screen doesn't (an error, a moved value,
    // a reading saved after the walk moved elsewhere).
    const then = here && next && goNow ? ' Next: ' + next.name + '.' : '';
    const said = notRunning ? 'Marked Not checked: not running. The recording is kept.'
      : NOT_SENSOR[pt.vib.ungraded] ? where + (pt.vib.ungraded === 'mic' ? 'Not graded: phone mic. Plug in the sensor and record again.' : pt.vib.ungraded === 'incomplete' ? 'Not graded: the sound dropped out. Record again.' : pt.vib.ungraded === 'clip' ? 'Not graded: the signal was too strong. Check the sensor and record again.' : pt.vib.ungraded === 'quiet' ? 'Not graded: almost no signal. Is the sensor on the machine?' : pt.vib.ungraded === 'tap' ? "Not graded: couldn't confirm the sensor. Check the plug and try the tap again." : "Not graded: the sensor channels don't match. Check the plug and record again.")
      : !lv ? where + 'Saved, not graded.'
      : here && !moved && !goNow ? (smp ? 'SAMPLE reading (made up, not measured).' : '') : where + 'Vibration ' + out.overall.toFixed(3) + ' in/s rms, grade ' + WORD[lv] + '.';
    const boxHere = here && st.spot === String(sp.id), shown = boxHere && NOT_SENSOR[pt.vib.ungraded];
    // Not saved (B10): the red NOT SAVED box on the spot says it; a toast would sit over it. Off this spot, the toast says it.
    // The store's own "out of space" toast came up with the failed save, before the box was drawn: take it down, the box says it.
    const dropFull = () => document.querySelectorAll('.ace-toast').forEach(t => { if (/out of space|NOT SAVED/i.test(t.textContent)) t.remove(); });
    if (notSaved) { if (boxHere) { fullSaid = true; dropFull(); setTimeout(dropFull, 450); } else toast(NOT_SAVED + (moved ? ' ' + moved : ''), 10000); }
    else if ((said && !shown) || moved) toast((shown ? '' : said) + (moved ? ' ' + moved : '') + then, moved ? 6000 : undefined);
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
    const voices = {};   // the tech's voice notes (Your take), under their own keys
    for (const k of runVoiceKeys(run)) { try { const b = await S.blobs.get(k); if (b) voices[k] = await toDataURL(b); } catch (e) { /* missing voice note: skip */ } }
    const pics = {};   // thermal pictures and meter screenshots, under their own keys
    for (const k of runPicKeys(run)) { try { const b = await S.blobs.get(k); if (b) pics[k] = await toDataURL(b); } catch (e) { /* missing picture: skip */ } }
    return { schema: 'ace-route-run/1', recordings, voices, pics, exported: new Date().toISOString(),
      site: { id: s.id, name: s.name || '', customer: s.customer || '', address: s.address || '', ...(s.demo ? { demo: true } : {}) },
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
    if (!s) s = S.addSite({ id: b.site.id, name: b.site.name || 'Imported site', customer: b.site.customer || '', address: b.site.address || '', ...(b.site.demo === true ? { demo: true } : {}) });
    else S.setCurrentSite(s.id);
    (b.machines || []).forEach(bm => { if (!S.machine(bm.id)) { const m = clone(bm); m.log = []; S.addMachine(s.id, m); } });
    ensureRuns(s);
    const old = s.routes.findIndex(r => r.id === b.run.id);
    let was = null;
    if (old >= 0) {
      if (!(await sure('Replace this route?', 'This phone already has "' + s.routes[old].name + '". Replace it with the copy in the file?', 'Replace'))) return null;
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
        delete v.raw; delete v.rawWarn;   // the all-channels recording stays on the phone that made it
      };
      if (it.points != null) {
        it.points = (Array.isArray(it.points) ? it.points : []).filter(p => p && typeof p === 'object');
        let pn2 = 0;
        for (const p of it.points) {
          p.spotId = String(p.spotId == null ? 'main' : p.spotId); p.spot = String(p.spot == null ? 'Spot' : p.spot);
          if (p.vib != null && typeof p.vib !== 'object') delete p.vib;
          if (p.meter != null && typeof p.meter !== 'object') delete p.meter;
          delete p.earlier;   // earlier recordings at a point stay on the phone that made them
          if (p.vib) await putRec(p.vib, `vib:${run.id}:${safeId(it.machineId)}:${safeId(p.spotId)}:${Number(p.vib.t) > 0 ? Math.round(Number(p.vib.t)) : 'f' + (++pn2)}`);
        }
        if (it.vib && typeof it.vib === 'object') { const k = typeof it.vib.wav === 'string' ? it.vib.wav : null; if (k && newKey[k]) it.vib.wav = newKey[k]; else delete it.vib.wav; delete it.vib.prevWav; delete it.vib.raw; }
      } else if (it.vib && typeof it.vib === 'object') await putRec(it.vib, `vib:${run.id}:${it.machineId}`);
      // The tech's voice note comes back under take:<run>:<machine>:<t>; a file's own key is never used as it is. The rest of
      // Your take (tag, typed words) is plain text and stays; a take that isn't an object is dropped.
      if (it.take != null && typeof it.take !== 'object') delete it.take;
      if (it.take && it.take.voice != null) {
        const vs = b.voices && typeof b.voices === 'object' ? b.voices : {}, k0 = it.take.voice, u0 = typeof k0 === 'string' && Object.prototype.hasOwnProperty.call(vs, k0) ? vs[k0] : null;
        const u = typeof u0 === 'string' ? u0.replace(/^data:([\w/.+-]+)(;[\w.-]+=[\w.-]+)*;base64,/, 'data:$1;base64,') : null;
        delete it.take.voice;
        if (u && /^data:audio\/(mp4|x-m4a|aac|webm|ogg|wav|x-wav|wave|mpeg);base64,/.test(u)) {
          const key = `take:${run.id}:${safeId(it.machineId)}:${Number(it.take.t) > 0 ? Math.round(Number(it.take.t)) : Date.now()}`;
          try { await S.blobs.put(key, fromDataURL(u)); it.take.voice = key; written.push(key); } catch (e) { /* no file store */ }
        }
      }
      // Thermal pictures and meter screenshots come back under photo:<run>:<machine>:thermal-<t> (or meter-<t>), the original as
      // '<that>-orig'; a file's own key is never used as it is. The typed hottest spot and where stay; a picture not in the file goes.
      const pics = b.pics && typeof b.pics === 'object' ? b.pics : {};
      const picBack = async (o, kind) => {
        const t = Number(o.t) > 0 ? Math.round(Number(o.t)) : Date.now(), key = `photo:${run.id}:${safeId(it.machineId)}:${kind}-${t}`, src = { pic: o.pic, orig: o.orig };
        delete o.pic; delete o.orig;
        for (const [f, k] of [['pic', key], ['orig', key + '-orig']]) {
          const u0 = typeof src[f] === 'string' && Object.prototype.hasOwnProperty.call(pics, src[f]) ? pics[src[f]] : null;
          if (typeof u0 !== 'string' || !/^data:image\/(jpeg|png|webp|gif|heic|heif);base64,/.test(u0) || (f === 'orig' && !o.pic)) continue;
          try { await S.blobs.put(k, fromDataURL(u0)); o[f] = k; written.push(k); } catch (e) { /* no file store */ }
        }
      };
      if (it.thermal != null && (typeof it.thermal !== 'object' || Array.isArray(it.thermal))) delete it.thermal;
      if (it.thermal) await picBack(it.thermal, 'thermal');
      if (it.meterPic != null) { if (typeof it.meterPic === 'object' && !Array.isArray(it.meterPic)) { await picBack(it.meterPic, 'meter'); if (!it.meterPic.pic) delete it.meterPic; } else delete it.meterPic; }
    }
    // Replacing a route on this phone: the old copy goes the way a deleted route does (its history lines, photos and recordings),
    // except the files the new copy now keeps under the same keys.
    if (was) s.machines.forEach(m => { m.log = (m.log || []).filter(e => !(e.tool === 'route' && e.data && e.data.runId === was.id)); });
    s.routes.push(run);
    addRouteLogs(run, s);
    // Graded on this phone's machines (their HP may differ from the phone the file came from).
    new Set(run.items.map(i => i.machineId)).forEach(id => { const m = s.machines.find(x => x.id === id); if (m) regrade(s, m); });
    save();
    const keepKeys = new Set(written), oldKeys = was ? (was.items || []).flatMap(i => (i && Array.isArray(i.photos) ? i.photos : [])).concat(runRecKeys(was), runVoiceKeys(was), runPicKeys(was)).filter(k => typeof k === 'string' && !keepKeys.has(k)) : [];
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
  // Your take in the spreadsheet: the tag, the typed words, the voice note's name (the audio stays on the phone) and the one line
  // when the words and the readings disagree.
  const TAKE_H = ["Tech's take (quick tag)", "Tech's take (typed)", 'Voice note (kept on the phone)', "Tech's take vs the readings",
    'Temperature taken at', 'Amps L1 (A)', 'Amps L2 (A)', 'Amps L3 (A)', 'Nameplate FLA (A)', 'Percent of FLA (highest phase)', 'Amps imbalance (%)', 'Amps notes (not grades)', 'Greased today', 'Grease shots', 'Grease note',
    'Thermal hottest spot (°F)', 'Thermal hottest at', 'Hotter than usual or last time (°F, a note)', 'Thermal picture', 'Meter screenshot', 'Note for the customer'];
  // The voice note's name, the same as in the data ZIP (app/shared/vib-data.js): Tech_voice_note_<local date>_<time>.<ext>.
  const voiceName = tk => { const d = new Date(Number(tk.t) || Date.now()), p = n => String(n).padStart(2, '0');
    return 'Tech_voice_note_' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + '.' + TK.voiceExt(tk.voiceType); };
  // The thermal hottest spot's earlier temperatures at its place, for the one trend rule (a note).
  const thPast = (run, m, it) => { const th = TK && TK.thermalOf(it); return th && run && m ? tempPast(run, m, TK.whereOk(th.where)) : null; };
  function takeCols(it, m, run) {
    if (!TK) return TAKE_H.map(() => '');
    const th = TK.thermalOf(it), mp = TK.meterPicOf(it);
    const tk = takeOf(it), on = TK.given(tk), a = it.amps || {}, x = TK.amps(a, undefined, run && m ? ampsPast(run, m) : null), g = it.grease && typeof it.grease.done === 'boolean' ? it.grease : null, r = v => (v == null ? '' : Math.round(v * 10) / 10);
    return [on ? TK.TAG_WORD[tk.tag] || '' : '', on ? String(tk.text || '').trim() : '', on && tk.voice ? voiceName(tk) + (Number(tk.voiceSecs) >= 1 ? ' (' + Math.round(tk.voiceSecs) + ' s)' : '') : '', on ? disagreeOf(it, m) : '',
      has((it.readings || {}).Temperature) ? TK.whereOk(it.tempWhere) : '', ...['l1', 'l2', 'l3'].map(k => TK.numOk(a[k]) == null ? '' : TK.numOk(a[k])), x.n ? (x.fla || '') : '', r(x.pct), r(x.imb), x.notes.join('; '),
      g ? (g.done ? 'Yes' : 'No') : '', g && g.done && TK.numOk(g.shots) != null ? TK.numOk(g.shots) : '', g && g.done ? g.note || '' : '',
      th && TK.tempNum(th.hot) != null ? TK.tempNum(th.hot) : '', th ? TK.whereOk(th.where) : '', TK.thermalRise(th, thPast(run, m, it)) || '', th && TK.picOk(th.pic) ? 'Yes (on the phone and in the route file)' : '',
      mp && TK.picOk(mp.pic) ? 'Yes (on the phone and in the route file)' : '', String(it.custNote || '').trim()];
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
    const anySample = pts.some(p => isSample(p.vib));
    const VIBH = ['Vibration grade', 'Sensor overall (in/s rms)', 'Sensor taken at (UTC)', 'Sensor direction', 'Sensor mounting', 'Sensor channel used', 'Vibration largest peak (Hz)', 'Vibration 1x (Hz)', 'Vibration 2x / 1x', 'Vibration recording', ...(anySample ? ['SAMPLE reading (made up)'] : [])];
    const head = ['Machine', 'Tag', 'Type', 'Location', 'Criticality', 'Spare', 'Status', 'Not checked reason', ...checks.map(c => c.label + (c.unit ? ` (${c.unit})` : '')), 'Notes', 'Recommended action', ...TAKE_H,
      ...(anySpot ? ['Spot'] : []), ...(anyVib ? VIBH : []), ...(anyMeter ? ['Meter reading (in/s)', 'Meter', 'Meter point'] : [])];
    const vibCols = (v, m) => [v.notRunning ? 'Not graded (not running)' : !graded(v) ? 'Not graded' : WORD[vibLevel(v.overall, v.twoXoverOneX, m)] || '', v.overall, v.t ? new Date(v.t).toISOString() : '', v.dir || '', v.mount || '',
      v.input ? v.input.used : (v.scale || ''), v.peakHz, v.oneXHz, v.twoXoverOneX, v.file, ...(anySample ? [isSample(v) ? 'SAMPLE, made up' : ''] : [])];
    const rows = list.flatMap(m => {
      const it = item(run, m.id) || { readings: {} }, r = rinfo(m), multi = multiOf(m, it);
      const each = multi ? ptsOf(it, m) : [{ spot: '', vib: it.vib, meter: it.meter }];
      return each.map(p => {
        const mt = p.meter || {}, v = p.vib && typeof p.vib === 'object' ? p.vib : null;
        return [m.name, m.tag, typeName(m.type), m.location, critOf(m), r.spare || 'unknown', LABEL[it.status] || 'Not done', it.status === 'NC' ? it.ncReason : '',
          ...checks.map(c => c.label === 'Vibration' && multi ? (v && graded(v) ? Number(v.overall).toFixed(3) : '') : it.readings[c.label]), it.notes, it.action, ...takeCols(it, m, run),
          ...(anySpot ? [multi ? p.spot : ''] : []), ...(anyVib ? (v ? vibCols(v, m) : VIBH.map(() => '')) : []),
          ...(anyMeter ? [has(mt.val) ? mt.val : '', has(mt.val) ? mt.tool || '' : '', has(mt.val) ? mt.point || '' : ''] : [])];
      });
    });
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
    return saveFile(new Blob([csv], { type: 'text/csv' }), `${s.demo || anySample ? 'SAMPLE_' : ''}${slug(S.siteLabel(s))}_${dayStr(run.finished || run.started)}_readings.csv`);
  }

  // Motor HP before the first reading on a machine with none saved (AceUI.askHp): once a machine while this page is open.
  const hpAsked = new Set();
  const wantsHp = (run, m) => !!(U.askHp && m && !(Number(m.hp) > 0) && !hpAsked.has(m.id) && !ptsOf(item(run, m.id), m).some(p => p && p.vib));
  // ---------- events ----------
  let pendingVib = null, photoTarget = null, picTarget = null;
  // Next, Back and Review and finish share one spot on the bar: the second tap of a gloved double tap (the browser counts it in the
  // click's detail; a real tap within 0.6 s of the last move counts too) is not a second move.
  let navT = 0;
  // A slow second tap (0.6 to 0.9 s) on what has just become "Record <next spot>" would start a reading with the sensor still on
  // the last spot, under the new name: Record waits 0.9 s after the tap before it (B5). (detail 1 is a tap, as a browser sends it.)
  const navTooSoon = (e, ms) => { const now = Date.now(), tap = e && (e.isTrusted || e.detail === 1), soon = (e && e.detail > 1) || (tap && now - navT < (ms || 600)); if (!soon) navT = now; return !!soon; };
  // Said when leaving a machine whose spots aren't all recorded: "Fan: 2 of 4 spots recorded."
  const leftSay = (run, m) => { const l = run && m && spotsLeft(run, m); return l ? (m.name || m.tag || 'Machine') + ': ' + l.done + ' of ' + l.total + ' spots recorded.' : ''; };
  async function onClick(e) {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    tapReal = !!(e && (e.isTrusted || e.detail === 1));
    const act = b.dataset.act, s = site(), run = getRun(st.runId, s) || activeRun(s);
    const m = st.mId ? S.machine(st.mId) : null;
    // Any other tap while recording on the walk stops the recording first (saves nothing), then does what it says.
    if (st.rec && !st.rec.done && act !== 'rec-stop') cancelRec();
    // The bar's big button changes under the thumb (Save becomes Record Fan end, Next: status becomes Next machine): a gloved double
    // tap does the first thing only (FINDINGS M6: a double Save never starts a reading or opens More).
    if (st.view === 'walk' && b.closest('.rt-bar') && ['meter-save', 'step', 'rec10', 'more'].includes(act) && navTooSoon(e, act === 'rec10' ? 900 : 600)) return;
    switch (act) {
      case 'start': {
        // Starts at once when this phone knows who walks it; asks only for the name when it doesn't.
        if (!String(S.settings().who || '').trim()) { startSheet(); break; }
        const r = startRun(); st.view = 'walk'; st.runId = r.id; st.mId = null; st.step = null; st.spot = null; render(); window.scrollTo(0, 0);
        break;
      }
      case 'resume': { const r = activeRun(s); if (!r) break; const back = st.view === 'summary' && st.runId === r.id && st.mId; st.view = 'walk'; st.runId = r.id; if (!back) { st.mId = r.at || null; st.step = null; st.spot = null; } render(); window.scrollTo(0, 0); break; }
      case 'review': {
        if (st.view === 'walk' && navTooSoon(e)) break;   // a gloved double tap on Next can land on Review and finish
        const r = st.view === 'walk' ? getRun(st.runId, s) : activeRun(s); if (!r) break;
        const left = st.view === 'walk' && m ? leftSay(r, m) : '';
        if (st.view === 'walk') finishTyping();
        setAfter(r, null); st.view = 'summary'; st.runId = r.id; render(); window.scrollTo(0, 0); if (left) toast(left, 4000); break;
      }
      case 'home': st.view = 'home'; render(); window.scrollTo(0, 0); break;
      case 'delete-run': {
        const r = st.view === 'summary' ? getRun(st.runId, s) : activeRun(s); if (!r) break;
        if (await askDeleteRun(r)) { await deleteRun(r); st.view = 'home'; render(); toast('Route deleted'); }
        break;
      }
      case 'add-machine': { const nm = await machineSheet(null); if (nm) { render(); toast(nm.name + ' added'); } break; }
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
            if (st.step === 'spot' || st.step === 'meter') st.step = null;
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
      case 'add-preset': { const p = PRESETS.find(x => x.label === b.dataset.label); if (p) { setup(s).checks.push(mkCheck(p)); save(); render(); toast(p.label + ' added'); } break; }
      case 'add-custom': checkSheet(null); break;
      case 'edit-check': { const c = setup(s).checks.find(x => x.id === b.dataset.id); if (c) checkSheet(c); break; }
      case 'del-check': {
        const set = setup(s), c = set.checks.find(x => x.id === b.dataset.id);
        if (c && await sure('Remove ' + c.label + '?', 'Past routes keep their readings.', 'Remove')) { set.checks = set.checks.filter(x => x !== c); save(); render(); }
        break;
      }
      case 'open-run': st.view = 'summary'; st.runId = b.dataset.id; render(); window.scrollTo(0, 0); break;
      case 'import': importIn.click(); break;
      case 'help': helpSheet(); break;
      case 'status': if (run && m) { const it = setStatus(run, m, b.dataset.s); if (hasVib(it, m)) render(); else paintStatus(run, m); } break;
      case 'spot': if (run && m) { finishTyping(); st.spot = b.dataset.spot; st.step = null; st.pickSpot = true; st.animate = true; setAfter(run, null); if (saveT) save(); render(); const c = main.querySelector(`[data-act="spot"][aria-pressed="true"]`); if (c && c.focus) c.focus(); } break;
      case 'more': if (run && m) moreSheet(run, m, selSpot(item(run, m.id) || blankItem(), m)); break;
      case 'last': if (run && m) lastSheet(run, m, selSpot(item(run, m.id) || blankItem(), m)); break;
      case 'keep': if (run && m) { st.step = 'meter'; st.animate = true; render(); } break;
      case 'tab-next': if (run && m) {   // a Vibration tab reading kept for this spot: on to the next spot that needs one, else past the spots
        const it = item(run, m.id) || blankItem(), here = st.spot, nx = nextSpot(it, m, here);
        st.spot = nx; st.pickSpot = false; st.step = nx === here || spotOk(it, m, nx) ? afterSpots(run, m, it) : null; st.animate = true; render(); window.scrollTo(0, 0);
      } break;
      case 'rec-anyway': if (run && m) recordInline(run, m, selSpot(item(run, m.id) || blankItem(), m).id, true); break;
      case 'sorting': st.sorting = !st.sorting; render(); break;
      case 'step': if (run && m) { finishTyping(); st.step = b.dataset.step; st.animate = true; render(); window.scrollTo(0, 0); } break;
      case 'back': case 'prev': if (run && m && !navTooSoon(e)) goBack(); break;
      case 'meter-save': if (run && m) {
        // Save: the value goes to the spot its box was drawn for (as Enter does), then the walk moves on.
        // An empty box where nothing was typed before saves nothing and just moves on.
        const box = main.querySelector('#rtMeter'), card = box && box.closest('.rt-meter'), from = (card && card.dataset.spot) || st.spot;
        const had = ((pointFor(item(run, m.id) || blankItem(), m, from, false) || {}).meter || {}).val;
        if (box && !box.value.trim() && !has(had)) box.blur();
        else if (box) { box.dispatchEvent(new Event('change', { bubbles: true })); box.blur(); }
        const r2 = getRun(run.id, site()), m2 = S.machine(m.id); if (!r2 || !m2) break;
        const it = item(r2, m2.id) || blankItem();
        setAfter(r2, null);
        const nx = nextSpot(it, m2, from);
        if (nx !== from) { st.spot = nx; st.step = null; } else { st.spot = from; st.step = afterSpots(r2, m2, it, true); }
        st.animate = true; render(); window.scrollTo(0, 0);
      } break;
      case 'meter-only': if (run && m) { setAfter(run, null); openKeys(run, m); } break;
      case 'meter-open': if (run && m) openKeys(run, m); break;
      case 'record-it': if (run && m) { setAfter(run, null); st.spot = b.dataset.spot; st.step = 'spot'; st.animate = true; render(); window.scrollTo(0, 0); } break;
      case 'nc-ask': if (run && m) ncSheet(run, m); break;
      case 'take': if (run && m && !custMode()) { finishTyping(); takeSheet(run.id, m.id); } break;
      case 'take-skip': if (run && m) skipTake(run.id, m.id); break;
      case 'grease': if (run && m) {
        const it = item(run, m.id, true), yes = b.dataset.v === 'yes', g = it.grease && typeof it.grease === 'object' ? it.grease : {};
        it.grease = yes ? Object.assign({}, g, { done: true, t: Date.now() }) : { done: false, t: Date.now() };
        main.querySelectorAll('[data-act="grease"]').forEach(x => x.setAttribute('aria-pressed', String((x.dataset.v === 'yes') === yes)));
        const more = main.querySelector('[data-grmore]'); if (more) more.hidden = !yes;
        if (it.status) syncLog(run, m, it); else save();
        const pill = main.querySelector('.rt-rail [data-step="amps"]'); if (pill) pill.classList.add('done');
      } break;
      case 'twhere': if (run && m) {
        // Where the temperature was taken: one tap, tapped again to clear.
        // With the thermal picture open (data-both) the same tap says where the hottest spot is too.
        const it = item(run, m.id, true), v = TK.whereOk(b.dataset.v), both = !!b.dataset.both, on = (it.tempWhere || (both && (TK.thermalOf(it) || {}).where)) !== v;
        if (on && v) it.tempWhere = v; else delete it.tempWhere;
        main.querySelectorAll('[data-act="twhere"]').forEach(x => x.setAttribute('aria-pressed', String(on && x.dataset.v === v)));
        paintTempSay(run, m);
        if (both) setThermal(run, m, { where: on && v ? v : null });
        if (it.status) syncLog(run, m, it); else save();
      } break;
      case 'thwhere': if (run && m) {
        // Where the hottest spot is: one tap, tapped again to clear.
        const th = TK.thermalOf(item(run, m.id, true)) || {}, v = TK.whereOk(b.dataset.v), on = th.where !== v;
        setThermal(run, m, { where: on && v ? v : null });
        main.querySelectorAll('[data-act="thwhere"]').forEach(x => x.setAttribute('aria-pressed', String(on && x.dataset.v === v)));
      } break;
      case 'pic-add': if (run && m && picIn) { finishTyping(); picTarget = { runId: run.id, mId: m.id, kind: b.dataset.kind === 'meter' ? 'meter' : 'thermal' }; picIn.click(); } break;
      case 'pic-del': if (run && m) {
        const kind = b.dataset.kind === 'meter' ? 'meter' : 'thermal';
        if (await sure(kind === 'meter' ? 'Remove the meter screenshot?' : 'Remove the thermal picture?', kind === 'meter' ? '' : 'The hottest spot you typed stays.', 'Remove')) {
          finishTyping(); await removePic(run, m, kind); if (st.view === 'walk' && st.mId === m.id) render();
        }
      } break;
      case 'more-order': st.allOrder = true; render(); break;
      case 'note': { const box = main.querySelector('#rtNoteBox'); if (!box) break; box.hidden = !box.hidden; st.noteOpen = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) { const t = box.querySelector('textarea'); if (t) t.focus(); } break; }
      case 'rec-stop': if (st.rec && !st.rec.done) cancelRec(); break;
      case 'rec-again': if (run && m) { finishTyping(); const card = main.querySelector('.rt-meter'); recordInline(run, m, (card && card.dataset.spot) || st.spot); } break;
      case 'way': if (m) {
        // Direction: one tap, remembered for this spot (or the machine, with no spots), read when the reading is saved.
        const k = b.dataset.k, v = b.dataset.v, on = wayOf(m, st.spot)[k] !== v;
        setWay(m, st.spot, k, on ? v : ''); save();
        document.querySelectorAll(`[data-act="way"][data-k="${k}"]`).forEach(x => x.setAttribute('aria-pressed', String(on && x.dataset.v === v)));
      } break;
      case 'data-zip': { const r = getRun(st.runId, s); if (r) dataZip(s, r); break; }
      case 'next': {
        if (!run || navTooSoon(e)) break;   // a gloved double tap moves one machine, not two
        const list = walkList(s, run), i = list.findIndex(x => x.id === st.mId), j = i + 1;
        if (list[j]) {
          const left = m ? leftSay(run, m) : '';
          finishTyping(); if (saveT) save(); setAfter(run, null); st.mId = list[j].id; st.spot = null; st.step = null; st.noteOpen = false; st.animate = true; render(); window.scrollTo(0, 0);
          if (left) toast(left, 4000);
        }
        break;
      }
      case 'list': if (run) { finishTyping(); listSheet(run); } break;
      case 'photo': if (run && m) { photoTarget = { runId: run.id, mId: m.id }; photoIn.click(); } break;
      case 'photo-del': {
        const it = run && m && item(run, m.id);
        if (it && await sure('Remove this photo?', '', 'Remove')) {
          it.photos = it.photos.filter(k => k !== b.dataset.key); if (it.captions) delete it.captions[b.dataset.key]; save();
          try { await S.blobs.del(b.dataset.key); } catch (er) { /* ignore */ }
          drawThumbs(run, m);
        }
        break;
      }
      case 'vib': if (run && m) vibSheet(run, m); break;
      case 'rec10': if (run && m) {
        // Motor HP first, on a machine with none saved, before its first reading on this walk (once a machine while the page is open).
        // The answer's own tap goes on to record; Skip records on the strictest limits, as before.
        if (wantsHp(run, m)) { hpAsked.add(m.id); const mid = m.id, rid = run.id; U.askHp(m, () => { const r2 = getRun(rid, site()), m2 = S.machine(mid); if (r2 && m2 && st.view === 'walk' && st.mId === mid) { render(); const b2 = document.querySelector('.rt-bar [data-act="rec10"]'); if (b2) b2.click(); } }); break; }
        // A box still being typed in is finished first (the meter value saved to its own spot), as leaving it would.
        finishTyping();
        // Right after a reading, Record 10 s moves on to the next spot and records there (the meter value was skipped).
        const it = item(run, m.id);
        if (it && st.after && st.after.mId === m.id) { const to = recSpot(run, m, it); setAfter(run, null); st.spot = to.id; }
        // No live input on this browser: the sheet offers a WAV file.
        if (!canListen() && !playsSample(m)) { vibSheet(run, m); break; }
        recordInline(run, m, selSpot(item(run, m.id) || blankItem(), m).id);
      } break;
      case 'pf': if (run && m) {
        setReading(run, m, b.dataset.label, b.dataset.v, true);
        main.querySelectorAll('[data-act="pf"]').forEach(x => { if (x.dataset.label === b.dataset.label) x.setAttribute('aria-pressed', String(x.dataset.v === b.dataset.v)); });
      } break;
      case 'vib-del': {
        const it = run && m && item(run, m.id); if (!it) break;
        const sp = selSpot(it, m), multi = spotsFor(m, it).length > 1;
        if (await sure('Remove this recording?', 'The vibration reading' + (multi ? ' at ' + sp.name : '') + ' is cleared too. The meter reading stays.', 'Remove')) {
          const r2 = getRun(run.id, site()), m2 = S.machine(m.id), it2 = r2 && m2 && item(r2, m2.id); if (!it2) break;
          const pt = pointFor(it2, m2, sp.id, true), v = pt.vib && typeof pt.vib === 'object' ? pt.vib : null;
          const ks = (v ? vibKeys(v) : []).concat(...(Array.isArray(pt.earlier) ? pt.earlier : []).filter(e => e && typeof e === 'object').map(vibKeys));
          delete pt.vib; delete pt.earlier;
          if (!pt.meter) it2.points = it2.points.filter(x => x !== pt);
          mirror(it2, m2);
          if (!hasVib(it2, m2)) { delete it2.readings.Vibration; delete it2.vib; }
          applyAuto(r2, it2); syncLog(r2, m2, it2); st.spot = sp.id; st.step = 'spot'; setAfter(r2, null); render();   // Record 10 s now records this spot again
          forgetExported(ks);
          for (const k of ks) { try { await S.blobs.del(k); } catch (e) { /* already gone */ } }
        }
        break;
      }
      case 'goto': if (run && !run.finished) { setAfter(run, null); st.view = 'walk'; st.mId = b.dataset.id; st.spot = b.dataset.spot || null; st.step = b.dataset.spot ? 'spot' : null; st.animate = true; render(); window.scrollTo(0, 0); } else window.location.href = U.machineUrl(b.dataset.id); break;
      case 'finish': {
        const r = getRun(st.runId, s); if (!r) break;
        const todo = walkList(s, r).filter(x => !(item(r, x.id) || {}).status).length;
        if (todo && !(await sure('Finish with ' + todo + ' not done?', (todo > 1 ? 'They will be' : 'It will be') + ' listed as not checked.', 'Finish'))) break;
        finishRun(r); render(); window.scrollTo(0, 0);
        break;
      }
      case 'reopen': {
        const r = getRun(st.runId, s); if (!r) break;
        if (activeRun(s)) { toast('Finish or delete the open route first'); break; }
        r.items = r.items.filter(i => !i.auto); r.finished = null; save(); st.view = 'walk'; st.mId = null; render(); break;
      }
      case 'export': {
        const r = getRun(st.runId, s); if (!r) break;
        const pw = await askPassword({ title: 'Protect the route file', text: 'Anyone with the file and this password can open it. Give the password by phone or text, never in the same email as the file.', ok: 'Save protected file', confirm: true });
        if (!pw) break;
        try { await exportRun(r, pw); toast('Protected route file saved'); } catch (er) { toast('Could not save the file: ' + er.message, 5000); }
        break;
      }
      case 'csv': {
        const r = getRun(st.runId, s); if (!r) break;
        if (await sure('Export a spreadsheet?', 'Spreadsheets are not password protected. Share them only through Ace email or your own company systems.', 'Export')) exportCsv(r);
        break;
      }
    }
  }
  main.addEventListener('click', onClick);
  main.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) { e.preventDefault(); onClick(e); } });
  function onField(e, final) {
    const el = e.target, s = site();
    if (el.dataset.bright != null) { try { localStorage.setItem(BRIGHT, el.checked ? '1' : '0'); } catch (er) { /* not kept */ } paintBright(); return; }
    if (el.dataset.setup === 'motorChecks') { const set = setup(s); if (el.checked) delete set.motorChecks; else set.motorChecks = false; save(); return; }
    if (el.dataset.setup === 'everyDays') {
      const set = setup(s), n = Math.round(Number(el.value));
      if (n > 0 && n <= 730) set.everyDays = n; else delete set.everyDays;
      save(); if (final) render();
      return;
    }
    if (el.dataset.run === 'name') { const r = getRun(st.runId, s); if (!r) return; const v = el.value.trim(); if (v || final) { r.name = v || r.name; final ? save() : saveSoon(); } return; }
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
    // Why not checked: only "Not running" can mark the readings as taken while stopped, and only on the tech's yes.
    if (el.dataset.f === 'ncReason') { setNcReason(run, m, el.value, final); return; }
    if (el.dataset.f) { const it = item(run, m.id, true); it[el.dataset.f] = el.value; if (it.status) syncLog(run, m, it, !final); else final ? save() : saveSoon(); return; }
    if (el.dataset.rd != null) setReading(run, m, el.dataset.rd, el.value, final);
    if (el.dataset.amp) {
      // Amps per phase, numbers only; the machine's nameplate FLA goes with them as it was when they were typed.
      const it = item(run, m.id, true), k = el.dataset.amp, raw = el.value.trim(), n = TK.numOk(raw), a = Object.assign({}, it.amps || {});
      el.setAttribute('aria-invalid', String(!!raw && n == null));
      if (n != null) a[k] = n; else if (!raw || final) delete a[k]; else return;
      if (['l1', 'l2', 'l3'].some(x => a[x] != null)) { const f = TK.numOk(m.fla); if (f) a.fla = f; else delete a.fla; a.t = Date.now(); it.amps = a; } else delete it.amps;
      const say = main.querySelector('[data-ampsay]'); if (say) say.innerHTML = ampSay(m, it.amps || {}, run);
      const pill = main.querySelector('.rt-rail [data-step="amps"]'); if (pill) pill.classList.toggle('done', !!it.amps || !!(it.grease && typeof it.grease.done === 'boolean'));
      if (it.status) syncLog(run, m, it, !final); else final ? save() : saveSoon();
      return;
    }
    if (el.dataset.thot != null) {
      // The hottest spot in °F, numbers only; a half-typed value ("-", "1.") waits until the box is left.
      const raw = el.value.trim(), n = TK.tempNum(raw);
      el.setAttribute('aria-invalid', String(!!raw && n == null && final));
      if (n == null && raw && !final) return;
      setThermal(run, m, { hot: n != null ? n : null });
      return;
    }
    if (el.dataset.grease) {
      const it = item(run, m.id, true), g = Object.assign({ done: true }, it.grease || {}), k = el.dataset.grease;
      if (k === 'shots') { const n = TK.numOk(el.value); if (n != null) g.shots = n; else delete g.shots; }
      else { const v = el.value.trim().slice(0, 200); if (v) g.note = v; else delete g.note; }
      it.grease = g;
      if (it.status) syncLog(run, m, it, !final); else final ? save() : saveSoon();
      return;
    }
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
        st.spot = nextSpot(it, mm, spotId); st.step = null; setAfter(run, null); st.stale = true; redrawSoon();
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
    // A number check only keeps a number: "abc" in Temperature is not a reading, so it can't mark the machine GOOD (FINDINGS S11).
    const v = has(value) ? String(value).trim() : '', bad = !!(v && c && c.type === 'number' && !isFinite(Number(v.replace(',', '.'))));
    if (v && !bad) it.readings[label] = v; else delete it.readings[label];
    applyAuto(run, it);
    const last = [...main.querySelectorAll('[data-last]')].find(x => x.dataset.last === label), p = prevOf(s, run, m.id);
    if (last && c) last.innerHTML = bad ? '<b class="rt-numonly">Numbers only</b>' : lastHtml(c, it.readings[label], p ? (p.it.readings || {})[label] : undefined, m);
    if (label === 'Temperature') paintTempSay(run, m);
    syncLog(run, m, it, !final);
    paintStatus(run, m);
  }
  main.addEventListener('input', e => { onField(e, false); if (e.target.id === 'rtMeter') paintSave(); });
  main.addEventListener('change', e => onField(e, true));
  // Enter (Go / Done on the phone's number pad) in the meter box finishes it: the keyboard closes and the value is saved.
  main.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-meter="val"]')) { e.preventDefault(); e.target.blur(); } });

  photoIn.addEventListener('change', async () => {
    const files = [...photoIn.files]; photoIn.value = ''; const t = photoTarget; photoTarget = null;
    if (!files.length || !t) return;
    const run = getRun(t.runId), m = S.machine(t.mId); if (run && m) { toast('Adding photo...'); await addPhotos(run, m, files); }
  });
  if (picIn) picIn.addEventListener('change', async () => {
    const f = picIn.files[0]; picIn.value = ''; const t = picTarget; picTarget = null;
    if (!f || !t) return;
    const run = getRun(t.runId), m = S.machine(t.mId); if (!run || !m) return;
    toast('Adding picture...');
    if (await addPic(run, m, t.kind, f) && st.view === 'walk' && st.mId === m.id) render();
  });
  wavIn.addEventListener('change', async () => {
    const f = wavIn.files[0]; wavIn.value = ''; const p = pendingVib; pendingVib = null;
    if (!f || !p) return;
    try { await addVibration(p, f); } catch (er) { toast('Vibration: ' + er.message, 6000); }
  });
  importIn.addEventListener('change', async () => {
    const f = importIn.files[0]; importIn.value = ''; if (!f) return;
    if (f.size > 60 * 1024 * 1024) { toast('That file is too big to be an Ace route file.', 5000); return; }
    try {
      const d = JSON.parse(await readText(f));
      const run = await importObject(d, () => askPassword({ title: 'Password for this file', text: 'This route file is password protected.', ok: 'Open file', confirm: false }));
      if (run) { st.view = 'summary'; st.runId = run.id; render(); toast('Opened ' + (f.name || 'route file')); }
    } catch (er) { toast('Could not open the file: ' + er.message, 5000); }
  });
  window.addEventListener('ace:site', () => { st.view = 'home'; st.runId = null; st.mId = null; render(); });
  // A change from another tab (an HP set on the vibration check or the hub, say): readings graded on other limits are graded again.
  S.on((d, src) => { if (src === 'remote') { regradeStale(site()); refresh(); } });

  // ---------- boot ----------
  hAt = depth();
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
      } else toast('That machine is not on this phone');
    } else if (q.get('run') && getRun(q.get('run'))) { st.view = 'summary'; st.runId = q.get('run'); }
    else if (q.get('go') && !activeRun(site()) && walkList(site(), null).length) {
      // Start route from Home or the Vibration tab: one tap, straight onto the first machine (the name is asked once, as Start does).
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* a reload starts nothing new: the open route resumes */ }
      if (!String(S.settings().who || '').trim()) { render(); startSheet(); return; }
      const r = startRun(); st.view = 'walk'; st.runId = r.id; render(); return;
    } else {
      if (q.get('go')) try { history.replaceState(null, '', location.pathname); } catch (e) { /* nothing to drop */ }
      // An open route opens straight on the machine you were at, after a reload or the phone sleeping and dropping the page.
      const run = activeRun(site()), list = run ? walkList(site(), run) : [];
      if (run && list.length) {
        st.view = 'walk'; st.runId = run.id; st.mId = run.at && list.some(x => x.id === run.at) ? run.at : null;
        // Reloaded while waiting on a spot's meter value: back on that spot.
        if (st.mId && run.atSpot) { st.spot = String(run.atSpot); st.after = { mId: st.mId, spotId: st.spot }; }
        render(); const i = list.findIndex(x => x.id === st.mId);
        toast('Back on ' + run.name + (i >= 0 ? ': machine ' + (i + 1) + ' of ' + list.length : ''), 3000);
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
    vibLevel, entryLevel, nextDue, mailBody, LABEL, spotsOf, ptsOf, mirror, readingText, exportCsv, checkStorage, toast };
  boot();
})();
