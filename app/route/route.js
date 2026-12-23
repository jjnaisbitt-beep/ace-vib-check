/* Ace Reliability: PM route walk-around.
 * Walk the machines of the current site one by one, mark each GOOD / WATCH IT / CALL ACE / Not checked (stored as OK / WATCH /
 * ALERT / NC), add readings, notes, photos and a vibration reading (10 seconds live from the USB sensor, or a WAV file),
 * analysed on the phone by vib.js and graded with the vibration check's own cut points.
 * Data lives in the shared AceStore:
 *   site.routeSetup = { checks:[{id,label,unit,type,warn,alert,dir}], vibFsG, everyDays }  (this page's setup per site;
 *                       everyDays = how often the route runs, in days, e.g. 7, 30, 90; the hub reads it too)
 *   site.routes = [ { id, name, started, finished, by, summary, at, checks:[...snapshot], items:[
 *       { machineId, status:'OK'|'WATCH'|'ALERT'|'NC'|'', ncReason, notes, action, readings:{ [check label]: value },
 *         vib:{ file, overall, peakHz, oneXHz, twoXoverOneX, level, rpm, fsG, seconds, sr }, photos:[blobKey], captions:{ [blobKey]: text }, t, auto } ] } ]
 *   machine.route = { crit:'A'|'B'|'C', spare:'yes'|'no'|'unknown', order, skip, mfr, model, serial, info }
 *   machine.log gets one entry per machine per run (tool 'route', data.runId), kept up to date while the run is open.
 * Photos: AceStore.blobs under 'photo:<runId>:<machineId>:<n>' (JPEG, about 1600 px).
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
  const typeName = k => (TYPES.find(t => t[0] === k) || [0, k || 'Machine'])[1];
  const STATUSES = ['OK', 'WATCH', 'ALERT', 'NC'];
  // Stored keys stay OK / WATCH / ALERT / NC; people see the same words as every other Ace tool.
  const LABEL = { OK: 'GOOD', WATCH: 'WATCH IT', ALERT: 'CALL ACE', NC: 'Not checked' };
  const WORD = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  // The vibration check's own cut points (in/s rms): under 0.03 GOOD, 0.07 OKAY, 0.11 WATCH IT, 0.18 FIX SOON, above that CALL ACE.
  // A strong 2x running speed peak (over 3 times the 1x) is at least WATCH IT. Same numbers as app/vibration sensorLevel().
  function vibLevel(overall, twoX) {
    const v = Number(overall); if (!isFinite(v) || v < 0 || overall === '' || overall == null) return 0;
    let l = v < 0.03 ? 1 : v < 0.07 ? 2 : v < 0.11 ? 3 : v <= 0.18 ? 4 : 5;
    if (twoX != null && Number(twoX) > 3) l = Math.max(l, 3);
    return l;
  }
  const itemVibLevel = it => it.vib && it.vib.overall != null ? vibLevel(it.vib.overall, it.vib.twoXoverOneX) : vibLevel((it.readings || {}).Vibration);
  // Level for the shared machine history: the status, raised to the vibration grade when a sensor reading says worse.
  const entryLevel = it => !it || !STATUSES.includes(it.status) || it.status === 'NC' ? 0 : Math.max(S.ROUTE_TO_LEVEL[it.status] || 0, itemVibLevel(it));
  const SCHEDULE = [[7, 'Every week'], [14, 'Every 2 weeks'], [30, 'Every month'], [60, 'Every 2 months'], [90, 'Every 3 months'], [182, 'Every 6 months'], [365, 'Once a year']];
  const DAY = 864e5;
  const ACE_TEL = 'tel:+12094646428', ACE_PHONE = '(209) 464-6428';
  const RANK = { '': -2, NC: -1, OK: 0, WATCH: 1, ALERT: 2 };
  const NC_REASONS = ['Not running', 'No access', 'Out of service', 'Locked out', 'Other'];
  const VIB = { label: 'Vibration', unit: 'in/s', type: 'number', warn: String(AceVib.LIMITS.warn), alert: String(AceVib.LIMITS.alert), dir: 'high' };
  const PRESETS = [VIB, { label: 'Temperature', unit: '°F', type: 'number' }, { label: 'Ultrasonic', unit: 'dB', type: 'number' },
    { label: 'Amps', unit: 'A', type: 'number' }, { label: 'Grease added', unit: 'g', type: 'number' }, { label: 'Visual check', type: 'pass' }];
  const DEFAULT_CHECKS = ['Vibration', 'Temperature', 'Visual check'];
  const VIB_SCALES = [[115.6, 'Channel A', '±100 g'], [58.1, 'Channel B', '±50 g']];
  const PHOTO_MAX = 1600;
  const has = v => v !== '' && v != null;
  const clone = o => JSON.parse(JSON.stringify(o));
  const fmtDate = t => t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';

  // ---------- page state (ids only; records are always looked up fresh from the store) ----------
  const st = { view: 'home', runId: null, mId: null, filter: 'all' };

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
  // Latest finished run (other than this one) that has an entry for the machine.
  function prevOf(s, run, mId) {
    const list = runs(s).filter(r => r.finished && r !== run).sort((a, b) => (b.finished || 0) - (a.finished || 0));
    for (const r of list) { const it = r.items.find(i => i.machineId === mId && i.status && !i.auto); if (it) return { run: r, it }; }
    return null;
  }
  function autoStatus(run, it) {
    let worst = '', any = false;
    (run.checks || []).forEach(c => {
      const x = it.readings[c.label]; if (!has(x)) return; any = true; let s = 'OK';
      if (c.type === 'pass') { if (x === 'fail') s = 'WATCH'; }
      else if (c.type === 'number' && !isNaN(Number(x))) {
        const n = Number(x), hi = c.dir !== 'low';
        if (has(c.alert) && (hi ? n >= +c.alert : n <= +c.alert)) s = 'ALERT';
        else if (has(c.warn) && (hi ? n >= +c.warn : n <= +c.warn)) s = 'WATCH';
      }
      if (RANK[s] > RANK[worst]) worst = s;
    });
    if (it.vib && it.vib.twoXoverOneX > 3 && RANK[worst] < RANK.WATCH) { worst = 'WATCH'; any = true; }
    return any ? worst : '';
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
  function readingText(run, it) {
    return (run.checks || []).filter(c => has(it.readings[c.label])).map(c => {
      const v = it.readings[c.label];
      const lv = c.label === 'Vibration' ? itemVibLevel(it) : 0;
      return c.label + ' ' + (c.type === 'pass' ? (v === 'pass' ? 'pass' : 'fail') : v + (c.unit ? ' ' + c.unit : '')) + (lv ? ' (' + WORD[lv] + ')' : '');
    }).join(', ');
  }
  function logText(run, it) {
    if (it.status === 'NC') return 'Not checked on PM route' + (it.ncReason ? ': ' + it.ncReason : '') + '.';
    const parts = [LABEL[it.status] + ' on PM route.'], rd = readingText(run, it);
    if (rd) parts.push(rd + '.');
    if (it.notes) parts.push(it.notes.length > 140 ? it.notes.slice(0, 137) + '...' : it.notes);
    return parts.join(' ');
  }
  // One log entry per machine per run; kept current while the run is open.
  function syncLog(run, m, it, defer) {
    const i = m.log.findIndex(e => e.tool === 'route' && e.data && e.data.runId === run.id);
    if (!it || !it.status) { if (i >= 0) m.log.splice(i, 1); }
    else if (i >= 0) {
      const e = m.log[i];
      e.status = it.status; e.text = logText(run, it); e.t = it.t || Date.now();
      const lv = entryLevel(it); if (lv) e.level = lv; else delete e.level;
    } else {
      const e = { t: it.t || Date.now(), tool: 'route', status: it.status, text: logText(run, it), data: { runId: run.id } }, lv = entryLevel(it);
      if (lv) e.level = lv;
      S.log(m.id, e, { save: false });
    }
    defer ? saveSoon() : save();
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
    const set = setup(s);
    const run = { id: S.uid(), name: (opts && opts.name) || 'PM route ' + fmtDate(Date.now()), started: Date.now(), finished: null,
      by: (opts && opts.by != null) ? opts.by : (S.settings().who || ''), summary: '', checks: clone(set.checks), items: [], at: null };
    ensureRuns(s).push(run); save();
    return run;
  }
  function finishRun(run) {
    const s = site();
    walkList(s, run).forEach(m => { const it = item(run, m.id, true); if (!it.status) { it.status = 'NC'; it.ncReason = 'Not reached'; it.auto = true; it.t = Date.now(); } });
    run.finished = Date.now(); save();
  }
  async function deleteRun(run) {
    const s = site();
    s.machines.forEach(m => { m.log = m.log.filter(e => !(e.tool === 'route' && e.data && e.data.runId === run.id)); });
    const keys = run.items.flatMap(i => i.photos || []);
    s.routes = runs(s).filter(r => r !== run); save();
    for (const k of keys) { try { await S.blobs.del(k); } catch (e) { /* no file store: nothing to remove */ } }
  }
  function setStatus(run, m, status) {
    const it = item(run, m.id, true);
    // A tap always sets the status, so a gloved double tap can't wipe the mark. Changing your mind is a tap on another button.
    it.status = STATUSES.includes(status) ? status : it.status;
    if (it.status === 'NC' && !it.ncReason) it.ncReason = 'Not running';
    it.auto = false; it.t = Date.now();
    syncLog(run, m, it);
    return it;
  }

  // ---------- rendering ----------
  function render() {
    const s = site();
    if (st.view !== 'home' && !getRun(st.runId, s)) st.view = 'home';
    document.body.classList.toggle('rt-walking', st.view === 'walk');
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
        <p class="hint" style="margin-bottom:0">The next due date counts from the last finished route.</p></div>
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
    const it = item(run, m.id) || { status: '', readings: {}, photos: [], notes: '', action: '', ncReason: '' };
    const done = list.filter(x => (item(run, x.id) || {}).status).length;
    const p = prevOf(s, run, m.id), pv = p ? p.it.readings || {} : {};
    const spec = [m.hp && m.hp + ' HP', m.rpm && m.rpm + ' RPM', m.volts && m.volts + ' V', rinfo(m).mfr, rinfo(m).model].filter(Boolean).map(esc).join(' · ');
    const reading = (c, n) => {
      const v = it.readings[c.label], id = 'rd_' + n;
      const lim = c.type === 'number' && (has(c.warn) || has(c.alert)) ? ` <small>${c.dir === 'low' ? '≤' : '≥'} ${[c.warn, c.alert].filter(has).map(esc).join(' / ')}</small>` : '';
      let input;
      if (c.type === 'pass') input = `<select id="${id}" data-rd="${esc(c.label)}"><option value="">Not done</option><option value="pass"${v === 'pass' ? ' selected' : ''}>Pass</option><option value="fail"${v === 'fail' ? ' selected' : ''}>Fail</option></select>`;
      else input = `<input id="${id}" data-rd="${esc(c.label)}" ${c.type === 'number' ? 'type="text" inputmode="decimal" autocomplete="off"' : 'type="text"'} value="${esc(v == null ? '' : v)}">`;
      return `<div class="field"><label for="${id}">${esc(c.label)}${c.unit ? ' (' + esc(c.unit) + ')' : ''}${lim}</label>${input}<div class="hint" data-last="${esc(c.label)}">${lastHtml(c, v, pv[c.label])}</div></div>`;
    };
    main.innerHTML = `<div class="rt-top"><div class="row"><span class="grow"><b>Machine ${idx + 1} of ${list.length}</b> <span class="muted">· <span data-done>${done}</span> done</span></span>
        <button class="btn" data-act="list">List</button><button class="btn" data-act="review">Review</button></div>
        <div class="rt-prog" style="margin:8px 0 0"><div data-bar style="width:${Math.round(100 * done / list.length)}%"></div></div></div>
      <article class="card rt-machine" data-mid="${esc(m.id)}">
        <div class="row" style="flex-wrap:nowrap"><h2 class="grow">${esc(m.name || m.tag || 'Machine')}</h2>${critTag(m)}<span data-tag>${stTag(it.status)}</span></div>
        <div class="rt-meta">${metaLine(m)}</div>${spec ? `<div class="rt-meta">${spec}</div>` : ''}
        ${p ? `<div class="rt-last">Last route (${esc(fmtDate(p.run.finished))}): ${stTag(p.it.status)}${p.it.action ? ' · ' + esc(p.it.action) : ''}</div>` : ''}
        ${condHtml(m)}
        <div class="rt-status" role="group" aria-label="Condition">${STATUSES.map(k => `<button type="button" class="s-${k}" data-act="status" data-s="${k}" aria-pressed="${it.status === k}">${k === 'NC' ? 'Not<br>checked' : LABEL[k]}</button>`).join('')}</div>
        <div class="rt-hint" data-hint hidden></div>
        <div class="field" data-nc ${it.status === 'NC' ? '' : 'hidden'}><label for="rtNc">Why not checked</label><select id="rtNc" data-f="ncReason">${NC_REASONS.map(r => `<option${(it.ncReason || 'Not running') === r ? ' selected' : ''}>${r}</option>`).join('')}</select></div>
        <div class="rt-readings">${(run.checks || []).filter(c => !(c.label === 'Vibration' && it.vib)).map(reading).join('')}</div>
        <div class="rt-vib">${vibHtml(m, it)}</div>
        <div class="field"><label for="rtNotes">What you saw, heard or smelled</label><textarea id="rtNotes" data-f="notes" placeholder="Notes">${esc(it.notes || '')}</textarea></div>
        <div class="field"><label for="rtAction">Recommended action</label><input id="rtAction" data-f="action" placeholder="One line, like: replace the coupling guard at the next outage" value="${esc(it.action || '')}"></div>
        <button class="btn btn-block" data-act="photo">Add a photo</button>
        <div class="hint">Keep passwords, network details and login screens out of photos.</div>
        <div class="thumbs" data-thumbs></div>
      </article>`;
    const bar = document.createElement('div'); bar.className = 'rt-bar';
    bar.innerHTML = `<button class="btn" data-act="prev"${idx === 0 ? ' disabled' : ''}>Back</button>` +
      (idx < list.length - 1 ? `<button class="btn btn-primary" data-act="next">Next machine</button>` : `<button class="btn btn-primary" data-act="review">Review and finish</button>`);
    bar.addEventListener('click', onClick);
    main.after(bar);   // right after the machine card, so the focus order runs card, then Back / Next
    paintStatus(run, m);
    drawThumbs(run, m);
  }
  function lastHtml(c, cur, pv) {
    const lv = c.label === 'Vibration' && c.type === 'number' ? vibLevel(cur) : 0, grade = lv ? U.level(lv) + ' ' : '';
    if (!has(pv)) return grade;
    let arrow = '';
    if (c.type === 'number' && has(cur) && !isNaN(cur) && !isNaN(pv)) { const d = cur - pv; arrow = d > 0 ? ' <span class="up">▲</span>' : d < 0 ? ' <span class="down">▼</span>' : ' ='; }
    return grade + 'Last: ' + esc(c.type === 'pass' ? (pv === 'pass' ? 'Pass' : 'Fail') : pv + (c.unit ? ' ' + c.unit : '')) + arrow;
  }
  function vibHtml(m, it) {
    const v = it.vib;
    if (!v) return `<button class="btn btn-block" data-act="vib">Add vibration</button>
      <div class="hint">Plug in the USB vibration sensor, put it on the bearing housing and record 10 seconds. A WAV file from another app works too. A phone microphone hears sound, not vibration.</div>`;
    const n = vibLevel(v.overall, v.twoXoverOneX), calm = n <= 2;
    return `<div class="label">Vibration</div><div><span class="big">${(Number(v.overall) || 0).toFixed(3)}</span> in/s rms ${U.level(n)}</div>
      <div class="hint">${calm ? 'Nothing stands out.' : esc(AceVib.hint(v))}</div>
      ${v.micWarn ? `<div class="hint rt-warn">${esc(v.micWarn)}</div>` : ''}
      ${calm ? '' : `<div class="hint">Largest peak ${esc(v.peakHz)} Hz${v.oneXHz ? ' · 1x ' + esc(v.oneXHz) + ' Hz' : ''}${v.twoXoverOneX != null ? ' · 2x is ' + esc(v.twoXoverOneX) + ' times the 1x' : ''}</div>`}
      <div class="hint">${esc(v.live ? 'Live from the sensor' : v.file || 'Recording')} · ${esc(v.seconds)} s · ${esc(v.rpm)} RPM${m.rpm ? '' : ' (default, add the nameplate RPM)'} · ${v.fsG === 58.1 ? 'channel B' : 'channel A'}</div>
      <div class="row" style="margin-top:8px"><button class="btn btn-sm grow" data-act="vib">Record again</button><button class="btn btn-sm btn-ghost" data-act="vib-del">Remove</button></div>`;
  }
  // Repaint status buttons, tag, hint and progress without rebuilding the form (keeps focus while typing).
  function paintStatus(run, m) {
    const it = item(run, m.id) || { status: '', readings: {} };
    main.querySelectorAll('[data-act="status"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.s === it.status)));
    const tag = main.querySelector('[data-tag]'); if (tag) tag.innerHTML = stTag(it.status);
    const nc = main.querySelector('[data-nc]'); if (nc) nc.hidden = it.status !== 'NC';
    const hint = main.querySelector('[data-hint]'), auto = autoStatus(run, it);
    if (hint) { const show = it.status && it.status !== 'NC' && RANK[it.status] < RANK[auto]; hint.hidden = !show; hint.textContent = show ? 'The readings point to ' + LABEL[auto] + '.' : ''; }
    const list = walkList(site(), run), done = list.filter(x => (item(run, x.id) || {}).status).length;
    const d = main.querySelector('[data-done]'); if (d) d.textContent = done;
    const bar = main.querySelector('[data-bar]'); if (bar) bar.style.width = Math.round(100 * done / list.length) + '%';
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
    flagged.forEach(({ m, it }) => {
      const lv = itemVibLevel(it), rd = readingText(run, it);
      L.push(`- ${m.name || 'Machine'}${m.tag ? ' (' + m.tag + ')' : ''}${m.location ? ', ' + m.location : ''}: ${LABEL[it.status]}.`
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
    const list = walkList(s, run), n = counts(run);
    const todo = run.finished ? [] : list.filter(m => !(item(run, m.id) || {}).status);
    const gone = run.items.filter(i => i.status && !S.machine(i.machineId)).length;
    const rows = list.map(m => ({ m, it: item(run, m.id) })).filter(x => x.it);
    const sev = (a, b) => RANK[b.it.status] - RANK[a.it.status] || String(rinfo(a.m).crit || 'C').localeCompare(String(rinfo(b.m).crit || 'C'));
    const onPath = rows.filter(x => critReasons(x.m, x.it).length).sort(sev);
    const others = rows.filter(x => !onPath.includes(x) && (RANK[x.it.status] > 0 || x.it.status === 'NC')).sort(sev);
    const card = x => `<li><button class="item" data-act="goto" data-id="${esc(x.m.id)}"><span class="grow"><b>${esc(x.m.name)}</b>
      <small>${[x.m.tag, x.m.location, 'Criticality ' + critOf(x.m)].filter(Boolean).map(esc).join(' · ')}${critReasons(x.m, x.it).length ? '<br>' + esc(critReasons(x.m, x.it).join('; ')) : ''}${x.it.action ? '<br>Action: ' + esc(x.it.action) : ''}${x.it.status === 'NC' && x.it.ncReason ? '<br>' + esc(x.it.ncReason) : ''}</small></span>${stTag(x.it.status)}</button></li>`;
    const reportUrl = `../report/?site=${encodeURIComponent(s.id)}&run=${encodeURIComponent(run.id)}`;
    const flagged = rows.filter(x => x.it.status === 'WATCH' || x.it.status === 'ALERT').sort(sev), anyAlert = flagged.some(x => x.it.status === 'ALERT');
    const ace = run.finished && flagged.length ? `<section class="card rt-ace" aria-labelledby="rtAceH"><h2 id="rtAceH">Send this to Ace</h2>
        <p class="muted">${flagged.length} machine${flagged.length > 1 ? 's were' : ' was'} flagged on this route. Ace can review ${flagged.length > 1 ? 'them' : 'it'} and send a tech.</p>
        <a class="btn btn-primary btn-lg btn-block" data-ace-mail href="${esc(mailHref(s, run, flagged))}">Send flagged machines to Ace</a>
        ${anyAlert ? `<a class="btn btn-lg btn-block" style="margin-top:10px" data-ace-call href="${ACE_TEL}">Call Ace ${ACE_PHONE}</a>` : ''}</section>` : '';
    main.innerHTML = `<section class="card"><h1>${esc(run.name)}</h1>
        <div class="rt-meta">${run.finished ? 'Finished ' + esc(fmtDate(run.finished)) : 'Open, started ' + esc(S.ago(run.started))}${run.by ? ' · ' + esc(run.by) : ''} · ${esc(S.siteLabel(s))}</div>
        <div class="counts" style="margin-top:12px">${STATUSES.map(k => `<div class="c-${k}"><b>${n[k]}</b>${LABEL[k]}</div>`).join('')}</div>
        ${gone ? `<p class="hint" style="margin-top:10px">${gone} ${gone > 1 ? 'entries are for machines' : 'entry is for a machine'} no longer saved on this phone. ${gone > 1 ? 'They stay' : 'It stays'} in the counts and the report.</p>` : ''}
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
          <button class="btn btn-block" style="margin-top:10px" data-act="resume">Back to the walk</button>`}`;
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
          Object.keys(fields).forEach(k => { if (fields[k] === undefined) delete m[k]; else m[k] = fields[k]; });
          m.route = Object.assign(m.route || {}, rt, { skip: !!(sh.querySelector('#mfSkip') || {}).checked });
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
      sh.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { U.close(); st.mId = b.dataset.go; render(); window.scrollTo(0, 0); });
    };
    const sh = U.sheet('Machines on this route', `<div class="chips" style="margin-bottom:12px"><button class="chip" data-f="all">All</button><button class="chip" data-f="todo">To do</button><button class="chip" data-f="flag">Flagged</button></div>
      <ul class="list" data-l></ul><button class="btn btn-block" style="margin-top:12px" data-add>Add a machine</button>`);
    sh.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { st.filter = b.dataset.f; draw(); });
    sh.querySelector('[data-add]').onclick = async () => { const m = await machineSheet(null); if (m) { st.mId = m.id; render(); } };
    draw();
  }
  function vibSheet(run, m) {
    const set = setup(); let fs = Number(set.vibFsG) || 115.6;
    const live = canListen();
    const sh = U.sheet('Vibration reading', `<p class="muted" style="margin-top:0">Plug the USB vibration sensor into the phone and put it on the bearing housing. The reading is worked out on this phone; the sound is not kept.</p>
      <div class="label">Sensor channel</div><div class="chips" style="margin-bottom:14px">${VIB_SCALES.map(([v, t, g]) => `<button class="chip" type="button" data-fs="${v}">${t} (${g})</button>`).join('')}</div>
      <div class="field"><label for="vbRpm">Running speed (RPM)</label><input id="vbRpm" inputmode="numeric" value="${esc(m.rpm || 1750)}">
        <div class="hint">${m.rpm ? 'From the machine record.' : 'Default 1750. Use the nameplate RPM for a better read.'}</div></div>
      ${live ? '<button class="btn btn-primary btn-lg btn-block" type="button" data-rec>Record 10 seconds</button>' : ''}
      <p class="hint" data-recmsg role="status"></p>
      <button class="btn ${live ? '' : 'btn-primary '}btn-lg btn-block" type="button" data-pick>Pick a WAV file</button>
      <p class="hint">Recorded in another app? Save it as WAV and pick it here.</p>`);
    const paint = () => sh.querySelectorAll('[data-fs]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.fs) === fs)));
    sh.querySelectorAll('[data-fs]').forEach(b => b.onclick = () => { fs = Number(b.dataset.fs); paint(); });
    paint();
    const opts = () => {
      const rpm = parseFloat(sh.querySelector('#vbRpm').value);
      return { runId: run.id, mId: m.id, fsG: fs, rpm: rpm > 0 ? rpm : 1750, rpmTyped: rpm > 0 && !m.rpm && rpm !== 1750 };
    };
    sh.querySelector('[data-pick]').onclick = () => { pendingVib = opts(); U.close(); wavIn.click(); };
    const rec = sh.querySelector('[data-rec]'), msg = sh.querySelector('[data-recmsg]');
    if (rec) rec.onclick = async () => {
      const p = opts(), pick = sh.querySelector('[data-pick]');
      rec.disabled = true; pick.disabled = true; msg.textContent = 'Hold the sensor still.'; rec.textContent = 'Listening 10';
      try {
        const r = await listen(10, f => { rec.textContent = 'Listening ' + Math.max(1, Math.ceil(10 - f * 10)); });
        if (document.body.contains(sh)) U.close();
        await addSamples(p, r.sr, r.x, { live: true, label: r.label, settings: r.settings });
      } catch (e) {
        // A denied or missing microphone never stops the walk: say why and leave the WAV pick ready.
        rec.disabled = false; pick.disabled = false; rec.textContent = 'Record 10 seconds';
        msg.textContent = micWhy(e);
        if (!document.body.contains(sh)) U.toast(micWhy(e), 6000);
      }
    };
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
  const CAP = "class C extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('ace-rt-cap',C)";
  async function listen(seconds, tick) {
    const AC = window.AudioContext || window.webkitAudioContext, ctx = new AC();   // made inside the tap, so the phone allows it
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false, channelCount: 1, sampleRate: { ideal: 48000 }, sampleSize: { ideal: 24 } } });
      if (ctx.resume) await ctx.resume();
    } catch (e) { try { ctx.close(); } catch (_) { /* already closed */ } throw e; }
    const track = stream.getAudioTracks()[0], label = (track && track.label) || '', settings = (track && track.getSettings && track.getSettings()) || {};
    const src = ctx.createMediaStreamSource(stream), skip = Math.round(0.5 * ctx.sampleRate), need = Math.round(seconds * ctx.sampleRate), x = new Float64Array(need);
    let n = -skip, node = null, worklet = false;
    if (ctx.audioWorklet && window.AudioWorkletNode && window.Blob && URL.createObjectURL) {
      try {
        const url = URL.createObjectURL(new Blob([CAP], { type: 'application/javascript' })); await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
        node = new AudioWorkletNode(ctx, 'ace-rt-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' }); worklet = true;
      } catch (e) { node = null; }
    }
    if (!node) node = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain(); mute.gain.value = 0;   // keeps the graph running without playing anything
    const stop = () => { try { if (worklet) node.port.onmessage = null; else node.onaudioprocess = null; src.disconnect(); node.disconnect(); } catch (e) { /* already stopped */ }
      stream.getTracks().forEach(t => t.stop()); try { ctx.close(); } catch (e) { /* already closed */ } };
    return new Promise((ok, no) => {
      const guard = setTimeout(() => { stop(); const e = new Error('The sensor stopped sending sound. Try again, or pick a WAV file.'); e.analysis = true; no(e); }, (seconds + 8) * 1000);
      const take = d => {
        if (n >= need) return;
        for (let i = 0; i < d.length && n < need; i++, n++) if (n >= 0) x[n] = d[i];
        tick(Math.max(0, n) / need);
        if (n >= need) { clearTimeout(guard); stop(); ok({ sr: ctx.sampleRate, x, label, settings }); }
      };
      if (worklet) node.port.onmessage = e => take(e.data); else node.onaudioprocess = e => take(e.inputBuffer.getChannelData(0));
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
      <li><b>Vibration.</b> Plug in the USB sensor, tap <b>Add vibration</b> and record 10 seconds, or pick a WAV file. The phone works out the overall reading in in/s and grades it GOOD to CALL ACE, the same as the vibration check.</li>
      <li><b>Stop any time.</b> Everything saves as you go. Come back and tap <b>Resume route</b>.</li>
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
      try { const ab = await ctx.decodeAudioData(buf.slice(0)); w = { sr: ab.sampleRate, x: Float64Array.from(ab.getChannelData(0)) }; }
      catch (e) { throw new Error('Could not read the recording. Save it as WAV.'); } finally { if (ctx.close) ctx.close(); }
    }
    return addSamples(p, w.sr, w.x, { file: file.name || 'recording.wav' });
  }
  // One vibration reading on a route item, from a WAV file or 10 seconds live from the sensor. Analysis: AceVib (vib.js), unchanged.
  async function addSamples(p, sr, x, src) {
    const s = site(), run = getRun(p.runId, s), m = S.machine(p.mId);
    if (!run || !m) return;
    let out;
    try { out = AceVib.analyze(x, sr, { rpm: p.rpm, fsG: p.fsG }); } catch (e) { e.analysis = true; throw e; }
    const it = item(run, m.id, true);
    if (!(run.checks || []).some(c => c.label === 'Vibration')) (run.checks = run.checks || []).push(mkCheck(VIB));
    const set = setup(s); if (!set.checks.some(c => c.label === 'Vibration')) set.checks.push(mkCheck(VIB));
    set.vibFsG = p.fsG;
    if (p.rpmTyped) m.rpm = p.rpm;
    it.readings.Vibration = out.overall.toFixed(3);
    const extra = src.live ? { live: true, file: 'Live, ' + out.seconds + ' s' } : { file: src.file || 'recording.wav' };
    if (src.live) {
      const ts = src.settings || {}, warn = [];
      if (src.label && !/digiducer|usb|333|sensor|accel/i.test(src.label)) warn.push("This may have come from the phone's own microphone, which hears sound, not vibration. Check the sensor is plugged in and record again.");
      if (ts.autoGainControl === true || ts.noiseSuppression === true || ts.echoCancellation === true) warn.push('This phone kept its voice processing on, so the number may be off.');
      if (warn.length) extra.micWarn = warn.join(' ');
    }
    it.vib = Object.assign(extra, out);
    const auto = autoStatus(run, it); if (auto && RANK[auto] > RANK[it.status]) { it.status = auto; it.auto = false; it.t = Date.now(); }
    syncLog(run, m, it);
    if (st.view === 'walk') render();
    U.toast('Vibration ' + out.overall.toFixed(3) + ' in/s rms, ' + WORD[vibLevel(out.overall, out.twoXoverOneX)]);
    return out;
  }

  // Bundle one run for the office: site basics, its machines, the run and its photos.
  async function bundleRun(s, run) {
    const ids = new Set(run.items.map(i => i.machineId)), photos = {};
    for (const k of run.items.flatMap(i => i.photos || [])) { try { const b = await S.blobs.get(k); if (b) photos[k] = await toDataURL(b); } catch (e) { /* missing photo: skip */ } }
    return { schema: 'ace-route-run/1', exported: new Date().toISOString(),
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
      const e = { t: it.t || run.finished || run.started, tool: 'route', status: it.status, text: logText(run, it), data: { runId: run.id } }, lv = entryLevel(it);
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
    if (old >= 0) {
      if (!(await U.confirm('Replace this route?', 'This phone already has "' + s.routes[old].name + '". Replace it with the copy in the file?', 'Replace'))) return null;
      s.routes.splice(old, 1);
    }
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
        try { await S.blobs.put(key, fromDataURL(u)); keep.push(key); if (it.captions && typeof it.captions[k] === 'string') caps[key] = it.captions[k]; } catch (e) { /* no file store on this phone */ }
      }
      it.photos = keep; if (it.captions || Object.keys(caps).length) it.captions = caps;
    }
    s.routes.push(run);
    addRouteLogs(run, s); save();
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
    const checks = run.checks || [], anyVib = run.items.some(i => i.vib);
    const head = ['Machine', 'Tag', 'Type', 'Location', 'Criticality', 'Spare', 'Status', 'Not checked reason', ...checks.map(c => c.label + (c.unit ? ` (${c.unit})` : '')), 'Notes', 'Recommended action',
      ...(anyVib ? ['Vibration level', 'Vibration largest peak (Hz)', 'Vibration 1x (Hz)', 'Vibration 2x / 1x', 'Vibration recording'] : [])];
    const rows = walkList(s, run).filter(m => !run.finished || item(run, m.id)).map(m => {
      const it = item(run, m.id) || { readings: {} }, r = rinfo(m);
      return [m.name, m.tag, typeName(m.type), m.location, r.crit || 'C', r.spare || 'unknown', LABEL[it.status] || 'Not done', it.status === 'NC' ? it.ncReason : '',
        ...checks.map(c => it.readings[c.label]), it.notes, it.action, ...(anyVib ? (it.vib ? [WORD[itemVibLevel(it)] || '', it.vib.peakHz, it.vib.oneXHz, it.vib.twoXoverOneX, it.vib.file] : ['', '', '', '', '']) : [])];
    });
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
    return saveFile(new Blob([csv], { type: 'text/csv' }), `${slug(S.siteLabel(s))}_${dayStr(run.finished || run.started)}_readings.csv`);
  }

  // ---------- events ----------
  let pendingVib = null, photoTarget = null;
  async function onClick(e) {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const act = b.dataset.act, s = site(), run = getRun(st.runId, s) || activeRun(s);
    const m = st.mId ? S.machine(st.mId) : null;
    switch (act) {
      case 'start': startSheet(); break;
      case 'resume': { const r = activeRun(s); if (!r) break; st.view = 'walk'; st.runId = r.id; st.mId = r.at || null; render(); window.scrollTo(0, 0); break; }
      case 'review': { const r = st.view === 'walk' ? getRun(st.runId, s) : activeRun(s); if (!r) break; st.view = 'summary'; st.runId = r.id; render(); window.scrollTo(0, 0); break; }
      case 'home': st.view = 'home'; render(); window.scrollTo(0, 0); break;
      case 'delete-run': {
        const r = st.view === 'summary' ? getRun(st.runId, s) : activeRun(s); if (!r) break;
        if (await U.confirm('Delete this route?', 'Its statuses, readings and photos are removed from this phone. Machine records stay.', 'Delete')) { await deleteRun(r); st.view = 'home'; render(); U.toast('Route deleted'); }
        break;
      }
      case 'add-machine': { const nm = await machineSheet(null); if (nm) { render(); U.toast(nm.name + ' added'); } break; }
      case 'edit-machine': { const em = S.machine(b.dataset.id); if (em && await machineSheet(em)) render(); break; }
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
      case 'status': if (run && m) { setStatus(run, m, b.dataset.s); paintStatus(run, m); } break;
      case 'next': case 'prev': {
        if (!run) break;
        const list = walkList(s, run), i = list.findIndex(x => x.id === st.mId), j = i + (act === 'next' ? 1 : -1);
        if (list[j]) { if (saveT) save(); st.mId = list[j].id; render(); window.scrollTo(0, 0); }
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
      case 'vib-del': {
        const it = run && m && item(run, m.id);
        if (it && await U.confirm('Remove this recording?', 'The vibration reading is cleared too.', 'Remove')) { delete it.vib; delete it.readings.Vibration; syncLog(run, m, it); render(); }
        break;
      }
      case 'goto': if (run && !run.finished) { st.view = 'walk'; st.mId = b.dataset.id; render(); window.scrollTo(0, 0); } else window.location.href = U.machineUrl(b.dataset.id); break;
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
      if (a) { const fl = walkList(s, r).map(m => ({ m, it: item(r, m.id) })).filter(x => x.it && (x.it.status === 'WATCH' || x.it.status === 'ALERT'));
        fl.sort((x, y) => RANK[y.it.status] - RANK[x.it.status]); a.setAttribute('href', mailHref(s, r, fl)); }
      return;
    }
    if (st.view !== 'walk') return;
    const run = getRun(st.runId, s), m = st.mId && S.machine(st.mId); if (!run || !m) return;
    if (el.dataset.cap) { const it = item(run, m.id, true); it.captions = it.captions || {}; it.captions[el.dataset.cap] = el.value; final ? save() : saveSoon(); return; }
    if (el.dataset.f) { const it = item(run, m.id, true); it[el.dataset.f] = el.value; if (it.status) syncLog(run, m, it, !final); else final ? save() : saveSoon(); return; }
    if (el.dataset.rd != null) {
      const it = item(run, m.id, true), label = el.dataset.rd, c = (run.checks || []).find(x => x.label === label);
      if (has(el.value)) it.readings[label] = el.value.trim(); else delete it.readings[label];
      const auto = autoStatus(run, it);
      if (auto && RANK[auto] > RANK[it.status]) { it.status = auto; it.auto = false; it.t = Date.now(); }
      const last = [...main.querySelectorAll('[data-last]')].find(x => x.dataset.last === label), p = prevOf(s, run, m.id);
      if (last && c) last.innerHTML = lastHtml(c, it.readings[label], p ? (p.it.readings || {})[label] : undefined);
      if (it.status) syncLog(run, m, it, !final); else final ? save() : saveSoon();
      paintStatus(run, m);
    }
  }
  main.addEventListener('input', e => onField(e, false));
  main.addEventListener('change', e => onField(e, true));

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
  S.on((d, src) => { if (src === 'remote') render(); });

  // ---------- boot ----------
  function boot() {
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
    vibLevel, entryLevel, nextDue, mailBody, LABEL };
  boot();
})();
