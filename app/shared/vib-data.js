// Ace Reliability: the vibration data export. Every reading and its recording, as one ZIP file anyone can open.
// Runs in the browser (window.AceVibData, needs AceVib from ../route/vib.js loaded first) and in Node for tests (module.exports).
//
//   AceVibData.collect(sites, { label, machineId, runId }) -> readings[]: every vibration reading on these sites, with or without a recording.
//       machineId keeps one machine's readings (vibration check and route); runId keeps one route run's readings.
//       Readings come from the vibration check (machine.log entries with tool 'vib', and spot.hist points) and from routes
//       (site.routes[].items[].vib, or site.routes[].runs[].items[].vib). Recordings are referenced by key: hist[i].wav, log[i].data.wav, items[i].vib.wav.
//       A route item walked spot by spot has items[i].points = [{ spotId, spot, vib, meter }]: one reading per point (items[i].vib is then a copy of the worst).
//       A point (or an older item) with a handheld meter reading and no vib is a reading too: mode 'meter', no overall or level, the meter filled.
//       A route item marked Not checked (status 'NC') is not graded unless its reading kept a grade (vib.level5, read while it ran). Each reading's limits are the ones stored with it (vib.limits, the
//       size class at grading), else the machine's HP now. Rows: per site, vibration check readings, then route runs in walk order.
//   AceVibData.build(readings, getBlob, { compress, onStep, waveformCsv }) -> Promise<{ blob, size, readings, recordings, missing }>
//       getBlob(key) -> Promise<Blob | ArrayBuffer | Uint8Array | null> (AceStore.blobs.get in the app).
//       The ZIP: readings.csv and README.txt at the top, then Site/Machine/Spot_YYYY-MM-DD_HHMM/ with recording.wav (as stored),
//       spectrum.csv (0 to 1000 Hz, fine lines), spectrum_full.csv (whole band, sensor only), envelope.csv (sensor only: envelope
//       spectrum of the 2 to 8 kHz band, to 500 Hz), reading.json (ids, limits basis, input details, flat-top peaks, meter reading), and waveform.csv only
//       when waveformCsv is true (about 9 MB per 10 s reading; the WAV already holds the whole waveform).
//   AceVibData.estimate(readings, getBlob) -> Promise<{ bytes, withWaveform, recordings }>: about how big the file will be, without and with waveform.csv.
//   AceVibData.save(blob, name) -> 'saved' | 'refused': hands the file to the browser's download. 'refused' when the browser or viewer won't.
//   AceVibData.zip(entries) -> { parts, size }: a plain ZIP (store, or deflate where the browser has CompressionStream), UTF-8 names.
//   AceVibData.crc32(bytes, crc) / fileName(label) / count(sites)
// Keep until exported (the owner's rule): recordings are never deleted on their own. After a saved export the keys in that file are
// noted in localStorage 'ace-vib-exported-v1' ({ key: time }); only those can be cleared, and only when the person says so.
//   AceVibData.exportedMap(ls) / markExported(keys, t, ls) -> keys noted / markCleared(sites, keys, t) -> references marked
//   AceVibData.clear(keys, store, { ls, t }) -> Promise<{ cleared, bytes, keys }>: deletes exported recordings and marks their
//       references (route vib.wav, spot.hist[i].wav, log[i].data.wav): wav goes, wavCleared: time comes, so the readings stay.
//   AceVibData.keepStatus(store, ls) -> Promise<{ count, bytes, notExported, notExportedBytes, exported: keys[], exportedBytes }>
//   AceVibData.offerClear(box, keys, store, ui, { onDone }) (browser): the "Did the file save?" question after a save.
// Units: acceleration in g = WAV sample x fsG. Velocity in in/s rms per line. Overall = in/s rms, 10 to 1000 Hz, as AceVib.analyze.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../route/vib.js'));
  else root.AceVibData = factory(root.AceVib);
})(typeof self !== 'undefined' ? self : this, function (AceVib) {
  'use strict';
  const G_IN = 386.09;   // 1 g in in/s^2
  const WORD = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const REC_KEY = /^(vib|vibrec):[\w:.-]{1,200}$/;
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const num = x => (x === '' || x == null || !isFinite(Number(x)) ? null : Number(x));
  // UTF-8 bytes. TextEncoder where there is one (every current browser), else by hand.
  let te = null;
  const enc = { encode(s) {
    if (te || (typeof TextEncoder === 'function' && (te = new TextEncoder()))) return te.encode(s);
    const u = unescape(encodeURIComponent(s)), a = new Uint8Array(u.length); for (let i = 0; i < u.length; i++) a[i] = u.charCodeAt(i); return a;
  } };

  // ---------- CRC-32 (IEEE, as ZIP uses) ----------
  const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes, crc) {
    let c = crc == null ? 0xFFFFFFFF : (crc ^ 0xFFFFFFFF) >>> 0;
    for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  // ---------- ZIP writer ----------
  // entries: [{ name, chunks: Uint8Array[], date: Date, deflate: bool }]. Returns the parts of the file, ready for new Blob(parts).
  function dosTime(d) {
    d = d instanceof Date && !isNaN(d) ? d : new Date();
    const y = Math.max(1980, Math.min(2107, d.getFullYear()));
    return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
  }
  async function deflateRaw(chunks) {
    const cs = new CompressionStream('deflate-raw'), w = cs.writable.getWriter(), r = cs.readable.getReader(), out = [];
    const writing = (async () => { for (const c of chunks) await w.write(c); await w.close(); })();
    for (;;) { const { value, done } = await r.read(); if (done) break; out.push(value); }
    await writing;
    return out;
  }
  const canDeflate = () => { try { return typeof CompressionStream === 'function' && !!new CompressionStream('deflate-raw'); } catch (e) { return false; } };
  async function zip(entries, opts) {
    opts = opts || {};
    const deflateOk = opts.compress !== false && canDeflate();
    const parts = [], central = [];
    let off = 0;
    for (const e of entries) {
      const name = enc.encode(e.name), chunks = e.chunks.filter(c => c.length);
      let crc = 0, size = 0;
      for (const c of chunks) { crc = crc32(c, crc); size += c.length; }
      let data = chunks, method = 0, csize = size;
      if (deflateOk && e.deflate && size > 256) {
        const z = await deflateRaw(chunks), zs = z.reduce((a, c) => a + c.length, 0);
        if (zs < size) { data = z; method = 8; csize = zs; }
      }
      const { time, date } = dosTime(e.date);
      const h = new Uint8Array(30 + name.length), v = new DataView(h.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, method, true);
      v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, crc, true); v.setUint32(18, csize, true); v.setUint32(22, size, true);
      v.setUint16(26, name.length, true); v.setUint16(28, 0, true); h.set(name, 30);
      const c = new Uint8Array(46 + name.length), cv = new DataView(c.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, method, true);
      cv.setUint16(12, time, true); cv.setUint16(14, date, true); cv.setUint32(16, crc, true); cv.setUint32(20, csize, true); cv.setUint32(24, size, true);
      cv.setUint16(28, name.length, true); cv.setUint32(42, off, true); c.set(name, 46);
      parts.push(h); data.forEach(x => parts.push(x)); central.push(c);
      off += h.length + csize;
      if (off > 0xFFFFFFFF) throw new Error('The data file would be over 4 GB. Download one site at a time.');
    }
    const cdSize = central.reduce((a, c) => a + c.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
    central.forEach(c => parts.push(c)); parts.push(end);
    return { parts, size: off + cdSize + 22, deflated: deflateOk };
  }

  // ---------- collecting readings ----------
  const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^[\s.-]+|[\s.]+$/g, '').slice(0, max || 60).trim();
  const pad = n => String(n).padStart(2, '0');
  const stamp = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`; };
  const recKey = k => (typeof k === 'string' && REC_KEY.test(k) ? k : null);
  // When a recording was exported and then cleared from the device: its reference keeps wavCleared (a time) in place of wav.
  const clearedAt = o => (isObj(o) && !recKey(o.wav) && num(o.wavCleared) > 0 ? num(o.wavCleared) : null);

  // One reading, in the shape the rest of this file uses.
  function reading(o) {
    return Object.assign({ site: '', siteId: '', machine: '', machineId: '', spot: '', spotId: '', t: 0, mode: 'sensor', source: 'check',
      overall: null, levelNum: 0, level: '', rpm: null, rpmSource: '', fsG: null, sr: null, scale: '', wav: null, peakHz: null, twoX: null,
      micValue: null, micVs: '', route: '', runId: '', hp: null, cleared: null, input: null, dir: '', mount: '', meter: null, accel: null,
      steady: null, blocks: null, used: null, ungraded: '', storedLevel: null, why: '', twoXInf: null, limitsKey: '', gradedHp: null, routeStatus: '', ncWhy: '', raw: null, rawWarn: '', env: null, earlier: false, brg: null, bcheck: null }, o);
  }
  // How the sound came in (the capture page and the route save it): device label, channels received and which was used,
  // the browser's voice processing (echo cancellation, noise suppression, auto gain), the actual sample rate and the clipped fraction.
  const str = (v, max) => (v == null || v === '' ? '' : String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max || 120));
  const bool = v => (v === true || v === 'on' || v === 1 ? true : v === false || v === 'off' || v === 0 ? false : null);
  // What made the reading (Build 3.1.1): app version, browser and the input's own settings. Kept as stored, plain values only.
  const envOf = e => (isObj(e) ? JSON.parse(JSON.stringify(e, (k, v) => (typeof v === 'string' ? v.slice(0, 400) : v))) : null);
  function inputOf(x) {
    if (!isObj(x)) return null;
    const o = { label: str(x.label), channels: num(x.channels), used: x.used == null || x.used === '' ? null : str(x.used, 20), ec: bool(x.ec), ns: bool(x.ns), agc: bool(x.agc), sr: num(x.sr), clip: num(x.clip), match: num(x.match) };
    return Object.keys(o).some(k => o[k] != null && o[k] !== '') ? o : null;
  }
  // A handheld meter's reading taken side by side with the sensor (route item it.meter): value, unit, which meter, where on the machine.
  function meterOf(x) {
    if (!isObj(x)) return null;
    const v = num(x.val) != null ? num(x.val) : str(x.val, 40);
    if (v === '' || v == null) return null;
    return { val: v, unit: str(x.unit, 20), tool: str(x.tool, 60), point: str(x.point, 60) };
  }

  // Whether the level held steady over the recording (AceVib.analyzeAuto): steady, the 1 second block levels (in/s) and, when the
  // machine ran only part of the time, the part the grade came from (used: [from, to] seconds from the start of the recording).
  function steadyOf(o) {
    if (!isObj(o)) return {};
    const blocks = Array.isArray(o.blocks) ? o.blocks.map(num).filter(v => v != null).slice(0, 600) : null;
    const u = Array.isArray(o.used) && o.used.length === 2 && num(o.used[0]) != null && num(o.used[1]) > num(o.used[0]) ? [num(o.used[0]), num(o.used[1])] : null;
    return { steady: o.steady === false ? false : o.steady === true ? true : null, blocks: blocks && blocks.length ? blocks : null, used: u };
  }
  // Why a reading was saved without a grade: not running, the phone's own mic, or two channels that didn't match the sensor.
  // A route item marked Not checked (status 'NC') is not graded either when its reading has no grade of its own (older routes kept
  // a reading on it): 'not running' when that was the reason, else 'marked not checked'. A reading graded while it ran (vib.level5,
  // as the route keeps it now) keeps its grade. A handheld meter reading with no sensor recording has no level.
  const UNGRADED = { notRunning: 'not running', mic: "phone mic, not the sensor", mismatch: "the two channels did not match the sensor",
    notChecked: 'marked not checked on the route', meter: 'handheld meter only, no sensor reading',
    incomplete: 'the sound dropped out during the recording', clip: 'too strong, cut off at the top',
    range: "under 600 RPM, below this check's range (needs 2 to 1000 Hz)", noSignal: 'no signal came in, 0.000 in/s; record it again', tap: "one channel, the tap test didn't confirm the sensor" };
  const ungradedOf = o => (!isObj(o) ? '' : o.notRunning ? 'notRunning' : UNGRADED[o.ungraded] && o.ungraded !== 'meter' && o.ungraded !== 'notChecked' ? o.ungraded : '');
  const ncReason = it => (/not running|stopped|shut ?down/i.test(String(it.ncReason || it.reason || '')) ? 'notRunning' : 'notChecked');
  // The machine status the tech set on the route for that walk (route rows only), and why it was not checked, so an analyst sees a
  // graded reading on a machine marked Not checked.
  const ROUTE_STATUS = { OK: 'GOOD', WATCH: 'WATCH IT', ALERT: 'CALL ACE', NC: 'Not checked' };
  const routeStatusOf = it => (isObj(it) && ROUTE_STATUS[it.status]) || '';
  const ncWhyOf = it => (isObj(it) && it.status === 'NC' ? str(it.ncReason || it.reason, 60) : '');
  // The tech's own words on the route item (Your take, app/shared/route-take.js), kept beside every reading of that item. The voice
  // note's audio goes in the ZIP once per item (Site/Machine/Tech_voice_note_<time>.<ext>); it never grades anything.
  let TKn = null; try { if (typeof module === 'object' && module.exports) TKn = require('./route-take.js'); } catch (e) { TKn = null; }
  const TK = () => TKn || (typeof self !== 'undefined' && self.AceTake) || null;
  // The one trend rule (app/shared/trend.js): temperatures and amps against the same machine's earlier walks (notes, never grades).
  let TRn = null; try { if (typeof module === 'object' && module.exports) TRn = require('./trend.js'); } catch (e) { TRn = null; }
  const TR = () => TRn || (typeof self !== 'undefined' && self.AceTrend) || null;
  const VOICE_KEY = /^take:[\w:.-]{1,200}$/, PIC_KEY = /^photo:[\w:.-]{1,200}$/;
  // With them, the quick checks at the motor on the same item: amps per phase against the nameplate FLA (notes, not grades),
  // grease, and where the temperature was taken (with the temperature as typed).
  const WHERE = ['Motor DE', 'Motor NDE', 'Bearing', 'Housing', 'Other'];
  function techOf(it, run, m, s) {
    if (!isObj(it)) return null;
    const tk0 = isObj(it.take) && !it.take.skipped ? it.take : null, tk = tk0 && (tk0.tag || str(tk0.text, 300) || tk0.voice) ? tk0 : null;
    const a = isObj(it.amps) ? it.amps : null, g = isObj(it.grease) && typeof it.grease.done === 'boolean' ? it.grease : null;
    const rd = isObj(it.readings) ? it.readings : {}, tc = (Array.isArray(run && run.checks) ? run.checks : []).find(c => isObj(c) && c.label === 'Temperature');
    const temp = rd.Temperature != null && rd.Temperature !== '' ? str(rd.Temperature, 20) + (tc && tc.unit ? ' ' + str(tc.unit, 8) : '') : '', where = WHERE.includes(it.tempWhere) ? it.tempWhere : '';
    const tr = TR() && s ? TR() : null;   // earlier walks on the same site, for "from usual" (a note)
    const x = a && TK() ? TK().amps(a, a.fla != null ? a.fla : m && m.fla, tr ? tr.ampsAt(s, it.machineId, { run }) : undefined) : null;
    // The thermal picture check (hottest spot typed from the camera's picture, where, and the note when it is over 25 °F hotter than
    // the last typed temperature at that spot) and the clamp meter's screenshot. Their pictures go in the ZIP once per item.
    const T = TK(), th0 = isObj(it.thermal) ? it.thermal : null, mp0 = isObj(it.meterPic) ? it.meterPic : null;
    const pk = k => (typeof k === 'string' && PIC_KEY.test(k) ? k : null), hot = th0 && T ? T.tempNum(th0.hot) : null;
    const thPast = th0 && tr && WHERE.includes(th0.where) ? tr.tempsAt(s, it.machineId, th0.where, { run }) : undefined;
    const thermal = th0 && (pk(th0.pic) || hot != null) ? { hot, where: WHERE.includes(th0.where) ? th0.where : '', rise: T ? T.thermalRise(th0, thPast) : 0, prev: T ? T.tempNum(th0.prev) : null,
      prevT: num(th0.prevT), pic: pk(th0.pic), orig: pk(th0.pic) ? pk(th0.orig) : null, type: str(th0.type, 40), t: num(th0.t), line: T ? T.thermalLine(th0, thPast) : '' } : null;
    const meterPic = mp0 && pk(mp0.pic) ? { pic: pk(mp0.pic), orig: pk(mp0.orig), type: str(mp0.type, 40), t: num(mp0.t) } : null;
    if (!tk && !(x && x.n) && !g && !where && !thermal && !meterPic) return null;
    return { take: tk, tag: tk && ['normal', 'off', 'unsure'].includes(tk.tag) ? tk.tag : '', text: tk ? str(tk.text, 300) : '', voice: tk && typeof tk.voice === 'string' && VOICE_KEY.test(tk.voice) ? tk.voice : null,
      voiceType: tk ? str(tk.voiceType, 60) : '', voiceSecs: tk ? num(tk.voiceSecs) : null, voiceMic: tk ? str(tk.voiceMic, 20) : '', voiceCheck: tk ? str(tk.voiceCheck, 20) : '', before: tk ? tk.before === true : null, t: tk ? num(tk.t) : null,
      amps: x && x.n ? { l1: num(a.l1), l2: num(a.l2), l3: num(a.l3), fla: x.fla, pct: x.pct != null ? Math.round(x.pct * 10) / 10 : null, imb: x.imb != null ? Math.round(x.imb * 10) / 10 : null, notes: x.notes } : null,
      grease: g ? { done: g.done, shots: g.done ? num(g.shots) : null, note: g.done ? str(g.note, 200) : '' } : null, temp, where, thermal, meterPic };
  }
  const TAG_SAY = { normal: 'Sounds normal', off: "Something's off", unsure: 'Not sure' };
  // The spot's bearing number (Build 3.4, spot.bearing) and its fault rates per 1x (spot.bearingF, or the table row for the number:
  // app/shared/bearings.js), as the spot holds them now. null for a spot with neither, so older rows and files stay as they were.
  let BRn = null; try { if (typeof module === 'object' && module.exports) BRn = require('./bearings.js'); } catch (e) { BRn = null; }
  const BR = () => BRn || (typeof self !== 'undefined' && self.AceBearings) || null;
  const FKEYS = ['bpfo', 'bpfi', 'bsf', 'ftf'];
  function bearingOf(spot) {
    if (!isObj(spot)) return null;
    const number = str(spot.bearing, 40), T = BR();
    let fac = T ? T.factorsOf(spot) : null;
    if (!T && isObj(spot.bearingF) && FKEYS.every(k => num(spot.bearingF[k]) > 0)) fac = { f: spot.bearingF, src: 'spot' };
    if (!number && !fac) return null;
    return { number, f: fac ? Object.fromEntries(FKEYS.map(k => [k, num(fac.f[k])])) : null, from: fac ? fac.src : '' };
  }
  // What the reading's early bearing check said about the bearing's own rates (Build 3.4, kept as data.bearing / vib.bearing): the
  // rate it named ('bpfo' | 'bpfi' | 'bsf' | 'ftf') and its multiple, a find on none of them (offRate), or the speed it needed (need).
  // null when the check kept none of these (older readings, no bearing number).
  const RATE_SAY = { bpfo: 'outer race (BPFO)', bpfi: 'inner race (BPFI)', bsf: 'rolling element (BSF)', ftf: 'cage (FTF)' };
  function checkOf(b) {
    if (!isObj(b)) return null;
    const rate = RATE_SAY[b.rate] ? b.rate : '', off = b.offRate === true, need = str(b.need, 20);
    if (!rate && !off && !need) return null;
    return { brg: str(b.brg, 40), rate, rateX: rate ? num(b.rateX) : null, offRate: off, need };
  }
  // The limits a reading was graded on, as stored with it: the size class key (route.js keeps vib.limits = 'small' | 'mid' | 'big')
  // and, when kept, the HP at grading. Readings that kept neither are graded and printed on the machine's HP now.
  const LIMIT_KEYS = { small: 0, mid: 100, big: 1000 };
  const limitsKeyOf = o => { if (!isObj(o)) return ''; const k = isObj(o.limits) ? o.limits.key : o.limits; return typeof k === 'string' && k in LIMIT_KEYS ? k : ''; };
  const gradedHpOf = o => (!isObj(o) ? null : num(o.limitsHp) > 0 ? num(o.limitsHp) : isObj(o.limits) && num(o.limits.hp) > 0 ? num(o.limits.hp) : num(o.hp) > 0 ? num(o.hp) : null);
  // Why the sensor scale could not be confirmed (AceVib.pickChannel's why), from what the reading kept.
  function scaleWhy(o, inp) {
    const w = str((isObj(o) && (o.scaleWhy || o.why)) || (isObj(inp) && inp.why), 20);
    if (w === 'one' || w === 'copies' || w === 'mismatch') return w;
    if (isObj(o) && o.ungraded === 'mismatch') return 'mismatch';
    if (isObj(inp) && num(inp.channels) === 1) return 'one';
    if (isObj(inp) && num(inp.channels) >= 2) return 'two';
    return '';
  }
  // A route item's sensor readings: one per spot in it.points (the per-spot route), else the item's one it.vib (older routes).
  // it.vib is kept as a copy of the worst spot in the per-spot shape, so it is not read again when points are there.
  // A spot with only a handheld meter reading (a Betavib number typed, no sensor recording) is a reading too: vib is null, the meter is filled.
  function routePoints(it) {
    if (!isObj(it)) return [];
    const all = Array.isArray(it.points) ? it.points.filter(isObj) : [];
    const pts = all.map((p, i) => ({ p, i })).filter(({ p }) => isObj(p.vib) || meterOf(p.meter));
    const out = pts.flatMap(({ p, i }) => {
      const spotId = str(p.spotId, 60) || 'main', spot = str(p.spot, 60) || 'Machine';
      // Earlier readings at this point (recorded again on the same run, Build 3.1.1), oldest first, then the one the route shows.
      const before = (Array.isArray(p.earlier) ? p.earlier : []).filter(isObj).map(v => ({ vib: v, meter: null, spotId, spot, pt: true, idx: i, earlier: true }));
      return before.concat([{ vib: isObj(p.vib) ? p.vib : null, meter: p.meter, spotId, spot, pt: true, idx: i }]);
    }).filter(q => q.vib || meterOf(q.meter));
    // Points with meter readings only, beside an older machine-level sensor reading (it.vib) that no point holds: that reading stays a row.
    if (isObj(it.vib) && !out.some(q => q.vib)) out.unshift({ vib: it.vib, meter: out.length ? null : it.meter, spotId: 'route', spot: 'Route', pt: false, idx: -1 });
    if (!out.length && meterOf(it.meter)) out.push({ vib: null, meter: it.meter, spotId: 'route', spot: 'Route', pt: false, idx: -1 });
    return out;
  }

  function collect(sites, opts) {
    opts = opts || {};
    const label = opts.label || (s => (s && s.name) || 'My machines'), out = [];
    const keep = r => (!opts.machineId || r.machineId === opts.machineId) && (!opts.runId || (r.source === 'route' && r.runId === opts.runId));
    // Made-up readings (the sample plant's own machines, or a reading the preview's made-up sensor took: data.sample / vib.sample) are
    // marked in the site column and the folder names, and left out of a file of several sites that holds real readings too.
    // A machine the person added in the sample plant is real.
    const all = (Array.isArray(sites) ? sites : []).filter(isObj), made = (s, m) => s.demo === true && !(m && m.id && m.demo !== true);
    const SAMPLE = ' (SAMPLE, made-up data)', nameFor = (s, fake) => label(s) + (fake ? SAMPLE : '');
    all.forEach(s => {
      const machines = (Array.isArray(s.machines) ? s.machines : []).filter(isObj), byId = new Map(machines.map(m => [m.id, m]));
      machines.forEach(m => {
        const base = { site: nameFor(s, made(s, m)), fake: made(s, m), siteId: s.id || '', machine: m.name || 'Machine', machineId: m.id || '', hp: num(m.hp) };
        const spots = (Array.isArray(m.spots) ? m.spots : []).filter(isObj), spotName = new Map(spots.map(x => [x.id, x.name || 'Spot']));
        const mine = [];
        // The vibration check's history lines: one per spot reading. Whole-machine summaries are not readings.
        (Array.isArray(m.log) ? m.log : []).filter(e => isObj(e) && e.tool === 'vib' && !(isObj(e.data) && e.data.summary)).forEach(e => {
          const d = isObj(e.data) ? e.data : {}, mode = d.mode === 'mic' ? 'mic' : 'sensor', inS = mode === 'sensor' && (d.unit == null || d.unit === 'in/s');
          const sp = spots.find(x => x.id === d.spot) || (spots.length === 1 ? spots[0] : null) || {};
          const fk = base.fake || d.sample === true;
          mine.push(reading(Object.assign({}, base, { site: nameFor(s, fk), fake: fk, spotId: d.spot || (spots.length === 1 ? spots[0].id || '' : ''), spot: d.spotName || spotName.get(d.spot) || (spots.length === 1 ? spots[0].name : '') || 'Spot',
            input: inputOf(d.input), dir: str(d.dir || sp.dir, 20), mount: str(d.mount || sp.mount, 20), meter: meterOf(d.meter),
            t: Number(e.t) || 0, mode, overall: inS ? num(d.value) : null, levelNum: Number(e.level) || 0, rpm: num(d.rpm), rpmSource: d.rpmSource || '',
            fsG: num(d.fsG), sr: num(d.sr), scale: d.scale || '', wav: recKey(d.wav), cleared: clearedAt(d), peakHz: num(d.peakHz), twoX: num(d.twoX), raw: recKey(d.raw), rawWarn: str(d.rawWarn), env: envOf(d.env),
            micValue: mode === 'mic' ? num(d.value) : null, micVs: mode === 'mic' ? d.vs || '' : '', ungraded: ungradedOf(d), why: scaleWhy(d, d.input),
            twoXInf: num(d.twoXInferred), limitsKey: limitsKeyOf(d), gradedHp: gradedHpOf(d), brg: bearingOf(spots.find(x => x.id === d.spot) || (spots.length === 1 ? spots[0] : null)), bcheck: checkOf(d.bearing) }, steadyOf(d))));
        });
        // Spot history points: the same readings seen from the spot. Add what the history lines don't have (the recording, or a reading the log let go).
        spots.forEach(x => (Array.isArray(x.hist) ? x.hist : x.last ? [x.last] : []).filter(isObj).forEach(h => {
          const t = Number(h.t) || 0, mode = h.mode === 'mic' ? 'mic' : 'sensor', wav = recKey(h.wav);
          const twin = mine.find(r => (wav && r.wav === wav) || (r.spotId === x.id && r.mode === mode && Math.abs(r.t - t) < 2000));
          if (twin) {
            if (!twin.wav && wav) { twin.wav = wav; twin.cleared = null; } if (!twin.wav && !twin.cleared) twin.cleared = clearedAt(h); if (twin.overall == null && mode === 'sensor') twin.overall = num(h.val);
            if (!twin.raw) twin.raw = recKey(h.raw); if (!twin.env) twin.env = envOf(h.env); if (!twin.input) twin.input = inputOf(h.input); if (!twin.dir) twin.dir = str(h.dir || x.dir, 20); if (!twin.mount) twin.mount = str(h.mount || x.mount, 20);
            if (!twin.bcheck) twin.bcheck = checkOf(h.bearing);
            return;
          }
          const fk = base.fake || h.sample === true;
          mine.push(reading(Object.assign({}, base, { site: nameFor(s, fk), fake: fk, spotId: x.id || '', spot: x.name || 'Spot', t, mode, overall: mode === 'sensor' ? num(h.val) : null, levelNum: Number(h.level) || 0, wav, cleared: clearedAt(h),
            limitsKey: limitsKeyOf(h), gradedHp: gradedHpOf(h), twoX: num(h.twoXoverOneX), scale: h.sc === 'A' || h.sc === 'B' ? h.sc : '',   // kept with the reading
            input: inputOf(h.input), dir: str(h.dir || x.dir, 20), mount: str(h.mount || x.mount, 20), raw: recKey(h.raw), rawWarn: str(h.rawWarn), env: envOf(h.env),
            brg: bearingOf(x), bcheck: checkOf(h.bearing) })));
        }));
        mine.forEach(r => { if (r.rpm == null && num(m.rpm) > 0) { r.rpm = num(m.rpm); r.rpmSource = r.rpmSource || 'record'; } });
        out.push(...mine);
      });
      // Route readings: one per machine per route run. A run is kept flat in site.routes, or under a route's runs.
      const runs = (Array.isArray(s.routes) ? s.routes : []).filter(isObj).flatMap(r => Array.isArray(r.items) ? [r] : (Array.isArray(r.runs) ? r.runs : []).filter(isObj).map(x => (x.name ? x : Object.assign({}, x, { name: r.name }))));
      // The reading's time is the recording's own (vib.t); the item's t moves when the status is changed later.
      // Rows keep the walk order: the run's items in order, then each item's points in order (ord), not names.
      runs.forEach((run, ri) => (Array.isArray(run.items) ? run.items : []).filter(isObj).forEach((it, ii) => routePoints(it).forEach((p, pi) => {
        const m = byId.get(it.machineId) || {}, nc = it.status === 'NC', fake = made(s, m) || !!(p.vib && p.vib.sample === true);   // vib.sample: the preview's made-up sensor
        const common = { site: nameFor(s, fake), fake, siteId: s.id || '', machine: m.name || 'Machine not on this site', machineId: it.machineId || '', hp: num(m.hp),
          spot: p.spot, spotId: p.spotId, source: 'route', route: run.name || '', runId: run.id || '', meter: meterOf(p.meter),
          routeStatus: routeStatusOf(it), ncWhy: ncWhyOf(it), tech: techOf(it, run, m, s),
          brg: bearingOf((Array.isArray(m.spots) ? m.spots : []).find(x => isObj(x) && x.id === p.spotId)),
          ord: [Number(run.started) || Number(run.finished) || 0, ri, ii, pi] };
        if (!p.vib) {   // a handheld meter reading alone: no overall, no level, the meter filled
          out.push(reading(Object.assign(common, { t: Number(it.t) || Number(run.started) || 0, mode: 'meter', ungraded: 'meter' })));
          return;
        }
        const v = p.vib;
        out.push(reading(Object.assign(common, { t: Number(v.t) || Number(it.t) || Number(run.started) || 0, mode: v.mode === 'mic' ? 'mic' : 'sensor',
          overall: num(v.overall), rpm: num(v.rpm), rpmSource: v.rpmSource || (num(v.rpm) ? 'record' : ''), fsG: num(v.fsG), sr: num(v.sr), scale: v.scale || '',
          wav: recKey(v.wav), cleared: clearedAt(v), peakHz: num(v.peakHz), twoX: num(v.twoXoverOneX), twoXInf: num(v.twoXInferred),
          input: inputOf(v.input), dir: str(v.dir, 20), mount: str(v.mount, 20), notRunning: !!v.notRunning,
          ungraded: ungradedOf(v) || (nc && !(num(v.level5) >= 1) ? ncReason(it) : ''), storedLevel: num(v.level5), why: scaleWhy(v, v.input),
          limitsKey: limitsKeyOf(v), gradedHp: gradedHpOf(v), raw: recKey(v.raw), rawWarn: str(v.rawWarn), env: envOf(v.env), earlier: !!p.earlier, bcheck: checkOf(v.bearing) }, steadyOf(v))));
      })));
    });
    // A file of several sites that holds real readings leaves the made-up ones out.
    const real = all.length > 1 && out.some(r => !r.fake);
    const kept = out.filter(r => keep(r) && !(real && r.fake));
    // The level is the one stored with the reading (route points keep vib.level5); older readings without one are graded here on the machine's limits.
    kept.forEach(r => {
      if (r.notRunning && !r.ungraded) r.ungraded = 'notRunning';
      if (r.ungraded === 'meter') { r.levelNum = 0; r.level = ''; return; }
      // A sensor reading an older version saved at exactly 0.000 (a dead input, Build 3.4.1; AceStore.deadSensor): not graded. Its
      // number stays in the row as saved. A meter value typed in is a 'meter' row, never this.
      if (!r.ungraded && r.mode === 'sensor' && r.overall === 0) r.ungraded = 'noSignal';
      if (r.ungraded) { r.levelNum = 0; r.level = 'Not graded (' + UNGRADED[r.ungraded] + ')'; return; }
      if (r.storedLevel >= 1 && r.storedLevel <= 5) r.levelNum = Math.round(r.storedLevel);
      if (!r.levelNum && r.mode === 'sensor' && r.overall != null && AceVib) r.levelNum = AceVib.level5(r.overall, r.twoX, limitsUsed(r).l);
      r.level = WORD[r.levelNum] || '';
    });
    // The tech's words against the readings of the same route item (its worst level): one line when they plainly disagree.
    const worst = new Map();
    kept.forEach(r => { if (r.tech) { const k = r.runId + '|' + r.machineId; worst.set(k, Math.max(worst.get(k) || 0, r.routeStatus === 'Not checked' ? 0 : r.levelNum || 0)); } });
    kept.forEach(r => { if (r.tech) r.tech = Object.assign({}, r.tech, { vs: TK() ? TK().disagree(r.tech.take, worst.get(r.runId + '|' + r.machineId) || 0) : '' }); });
    // Per site: vibration check readings by machine, spot and time; then PM route readings run by run, in walk order.
    const ordCmp = (a, b) => { for (let i = 0; i < 4; i++) { const d = a.ord[i] - b.ord[i]; if (d) return d; } return 0; };
    return kept.sort((a, b) => a.site.localeCompare(b.site) || String(a.siteId).localeCompare(String(b.siteId)) || (a.ord ? 1 : 0) - (b.ord ? 1 : 0)
      || (a.ord && b.ord ? ordCmp(a, b) : a.machine.localeCompare(b.machine) || a.spot.localeCompare(b.spot) || a.t - b.t));
  }
  const count = (sites, opts) => { const l = collect(sites, opts); return { readings: l.length, recordings: l.filter(r => r.wav).length, cleared: l.filter(r => r.cleared).length }; };

  // ---------- spectra ----------
  // Averaged spectrum (50% overlap), Hann unless win(P) gives another window. Returns the peak amplitude per line
  // (full-scale units, rms over the averages) and line spacing.
  function welch(x, sr, N, win) {
    const n = x.length; let P = 1; while (P * 2 <= Math.min(N, n)) P *= 2;
    let mean = 0; for (let i = 0; i < n; i++) mean += x[i]; mean /= n || 1;
    const w = win ? win(P) : hannW(P); let sw = 0; for (let i = 0; i < P; i++) sw += w[i];
    const half = P >> 1, pow = new Float64Array(half + 1), re = new Float64Array(P), im = new Float64Array(P), hop = P >> 1;
    let segs = 0;
    for (let s = 0; s + P <= n; s += hop) {
      for (let i = 0; i < P; i++) { re[i] = (x[s + i] - mean) * w[i]; im[i] = 0; }
      AceVib.fft(re, im);
      for (let k = 0; k <= half; k++) { const a = Math.hypot(re[k], im[k]) * 2 / sw; pow[k] += a * a; }
      segs++;
    }
    const amp = new Float64Array(half + 1); for (let k = 0; k <= half; k++) amp[k] = Math.sqrt(pow[k] / Math.max(1, segs));
    return { amp, df: sr / P, lines: P, segs };
  }
  const hannW = P => { const w = new Float64Array(P); for (let i = 0; i < P; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (P - 1)); return w; };
  // Flat-top window: a tone reads its true height wherever it falls between lines (the report's spectrum uses the same one).
  const FT = [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368];
  const flatTopW = P => { const w = new Float64Array(P); for (let i = 0; i < P; i++) { const z = 2 * Math.PI * i / (P - 1); w[i] = FT[0] - FT[1] * Math.cos(z) + FT[2] * Math.cos(2 * z) - FT[3] * Math.cos(3 * z) + FT[4] * Math.cos(4 * z); } return w; };
  // Fine lines for 0 to 1000 Hz: about 0.5 Hz or finer. Whole band: about 3 to 4 Hz lines with many averages.
  const fineN = sr => { let N = 1; while (sr / N > 0.5 && N < (1 << 18)) N *= 2; return N; };
  const fullN = sr => { let N = 1; while (N < sr / 4) N *= 2; return N; };
  const f6 = v => (v === 0 ? '0' : Number(v.toPrecision(6)).toString());
  const r4 = v => Math.round(v * 10000) / 10000;
  const VEL_FROM = 2, RATED_HZ = 8000;   // velocity is left blank below 2 Hz (below the sensor's range); the sensor is rated to 8 kHz
  const specNote = (sp, extra) => `${sp.win || 'Hann'} window; 50% overlap; ${sp.segs} averages; line spacing ${r4(sp.df)} Hz` + (extra ? '; ' + extra : '');

  // which: 'fine' (sensor 0 to 1000 Hz) or 'full' (whole band). Every file has a note column: its first row says the window and line
  // spacing; in the whole-band file, lines over 8 kHz say they are beyond the sensor's rated range.
  function spectrumCsv(x, sr, fsG, mode, which) {
    const sp = welch(x, sr, which === 'full' ? fullN(sr) : mode === 'mic' ? fullN(sr) * 2 : fineN(sr)), half = sp.amp.length - 1;
    const kMax = which === 'fine' && mode === 'sensor' ? Math.min(half, Math.floor(1000 / sp.df)) : half;
    const rows = [], chunks = [], sensor = mode === 'sensor';
    rows.push(sensor ? 'freq_hz,velocity_in_s_rms,accel_g_rms,note' : 'freq_hz,level_db,note');
    const first = specNote(sp, sensor ? `velocity blank below ${VEL_FROM} Hz (below the sensor's range)` + (which === 'fine' ? '; single lines can read up to 15% low between lines: use peaks_flat_top in reading.json for line heights' : '') : 'relative sound; not vibration');
    let pw = 0, best = -1, bestV = 0;
    const vel = new Float64Array(kMax + 1);
    for (let k = 0; k <= kMax; k++) {
      const f = k * sp.df, aRms = sp.amp[k] / Math.SQRT2;
      let note = k === 0 ? first : '';
      if (sensor) {
        const g = aRms * fsG, v = k ? g * G_IN / (2 * Math.PI * f) : 0; vel[k] = v;
        if (f >= 10 && f <= 1000) { pw += v * v; if (best < 0 || v > bestV) { best = k; bestV = v; } }
        if (which === 'full' && f > RATED_HZ) note = note || "beyond the sensor's rated range (over 8 kHz)";
        rows.push(`${f6(f)},${f >= VEL_FROM ? f6(v) : ''},${f6(g)},${csvCell(note)}`);
      } else rows.push(`${f6(f)},${(20 * Math.log10(Math.max(aRms, 1e-12))).toFixed(2)},${csvCell(note)}`);
      if (rows.length >= 4096) { chunks.push(enc.encode(rows.join('\n') + '\n')); rows.length = 0; }
    }
    if (rows.length) chunks.push(enc.encode(rows.join('\n') + '\n'));
    return { chunks, df: sp.df, segs: sp.segs, overall: sensor ? Math.sqrt(pw / 1.5) : null, peakHz: best >= 0 ? best * sp.df : null, vel, amp: sp.amp };
  }

  // Line heights a tone really has: the top velocity peaks from a flat-top spectrum (amplitude-correct), 10 to 1000 Hz.
  // Lines about 0.2 Hz apart (2^17 to 2^18 points), so a 2x at 119 Hz is not lost next to a 120 Hz line; peaks closer than about 1 Hz are one.
  // Peaks are found on the acceleration lines (where the flat top is level) and each is turned into velocity at its own
  // frequency, read between lines from the centre of the peak, so low lines (10 to 20 Hz) don't read high.
  const FT_MERGE_HZ = 0.9;
  const flatTopN = (n, sr) => { let nf = 256; while (nf * 2 <= Math.min(n, 1 << 18) && sr / nf > 0.2) nf *= 2; return nf; };
  function flatTopPeaks(x, sr, fsG, o) {
    o = o || {};
    const sp = welch(x, sr, flatTopN(x.length, sr), flatTopW), df = sp.df, a = sp.amp, n = Math.min(a.length - 2, Math.floor(1000 / df)), k0 = Math.max(1, Math.ceil(10 / df));
    const velAt = (k, f) => (f > 0 ? a[k] / Math.SQRT2 * fsG * G_IN / (2 * Math.PI * f) : 0);
    const idx = []; for (let k = k0; k <= n; k++) if (a[k] > 0 && a[k] >= a[k - 1] && a[k] > a[k + 1]) idx.push(k);
    idx.sort((p, q) => velAt(q, q * df) - velAt(p, p * df));
    const top = idx.length ? velAt(idx[0], idx[0] * df) : 0, out = [];
    for (const k of idx) { if (out.length >= (o.count || 5)) break; if (velAt(k, k * df) < top * 0.02) break; if (out.every(q => Math.abs(q - k) * df > FT_MERGE_HZ)) out.push(k); }
    const f1 = Number(o.rpm) > 0 ? Number(o.rpm) / 60 : 0;
    // The centre of the peak: power-weighted over four lines each side (the flat top's main lobe is symmetric about the tone).
    const centre = k => { let sw = 0, sf = 0; for (let j = Math.max(1, k - 4); j <= Math.min(a.length - 1, k + 4); j++) { const p = a[j] * a[j]; sw += p; sf += p * j; } return (sw > 0 ? sf / sw : k) * df; };
    return { line_hz: r4(df), averages: sp.segs, peaks: out.map(k => {
      const f = centre(k), vel = velAt(k, f);
      return { hz: Math.round(f * 100) / 100, velocity_in_s_rms: r4(vel), accel_g_rms: Number((a[k] / Math.SQRT2 * fsG).toPrecision(4)), times_running_speed: f1 ? Math.round(f / f1 * 100) / 100 : null };
    }) };
  }

  // Bearing data from the recording, for the export only (not used for the level):
  //  accel: acceleration overall over 1 to 8 kHz (or up to 45% of the sample rate), g rms.
  //  env:   envelope spectrum: band-pass 2 to 8 kHz (as the sample rate allows), envelope by Hilbert transform, Hann spectrum 0 to 500 Hz.
  function bearingData(x0, sr, fsG) {
    const N = Math.min(x0.length, 1 << 21), top = Math.min(RATED_HZ, Math.floor(sr * 0.45));
    if (N < sr || top <= 1500) return null;
    let mean = 0; for (let i = 0; i < N; i++) mean += x0[i]; mean /= N;
    let P = 1; while (P < N) P <<= 1;
    const re = new Float64Array(P), im = new Float64Array(P), df = sr / P, half = P >> 1;
    for (let i = 0; i < N; i++) re[i] = x0[i] - mean;
    AceVib.fft(re, im);
    // Acceleration overall, 1 kHz to the top: Parseval over the band (no window, whole recording).
    let pw = 0; for (let k = Math.ceil(1000 / df); k <= Math.min(half - 1, Math.floor(top / df)); k++) pw += re[k] * re[k] + im[k] * im[k];
    const accel = { g_rms: Number((Math.sqrt(2 * pw / (N * P)) * fsG).toPrecision(4)), lo: 1000, hi: top };
    // Envelope: keep the band (soft edges), positive frequencies doubled, back to time; the magnitude is the envelope.
    const hi = top, lo = Math.min(2000, hi - 1000);
    let env = null;
    if (lo >= 500) {
      const edge = Math.max(df, 0.1 * (hi - lo)), zr = new Float64Array(P), zi = new Float64Array(P);
      for (let k = Math.ceil(lo / df); k <= Math.min(half - 1, Math.floor(hi / df)); k++) {
        const f = k * df, m = f < lo + edge ? 0.5 - 0.5 * Math.cos(Math.PI * (f - lo) / edge) : f > hi - edge ? 0.5 - 0.5 * Math.cos(Math.PI * (hi - f) / edge) : 1;
        zr[k] = 2 * m * re[k]; zi[k] = -2 * m * im[k];   // conjugate, so a forward FFT gives the inverse
      }
      AceVib.fft(zr, zi);
      const e = new Float64Array(N); for (let i = 0; i < N; i++) e[i] = Math.hypot(zr[i], zi[i]) / P * fsG;
      const sp = welch(e, sr, fineN(sr)), kMax = Math.min(sp.amp.length - 1, Math.floor(500 / sp.df)), rows = ['freq_hz,envelope_g_rms,note'];
      const note = specNote(sp, `envelope of the ${lo} to ${hi} Hz band (Hilbert transform); for bearing and gear impacts; not used for the level`);
      for (let k = 0; k <= kMax; k++) rows.push(`${f6(k * sp.df)},${k ? f6(sp.amp[k] / Math.SQRT2) : ''},${k ? '' : csvCell(note)}`);
      env = { chunks: [enc.encode(rows.join('\n') + '\n')], df: sp.df, segs: sp.segs, lo, hi };
    }
    return { accel, env };
  }
  function waveformCsv(x, sr, fsG, mode) {
    const chunks = [], scale = mode === 'sensor' ? fsG : 1, dt = 1 / sr, B = 8192;
    chunks.push(enc.encode(mode === 'sensor' ? 'time_s,accel_g\n' : 'time_s,sample\n'));
    for (let s = 0; s < x.length; s += B) {
      let t = ''; const e = Math.min(x.length, s + B);
      for (let i = s; i < e; i++) t += (i * dt).toFixed(6) + ',' + f6(x[i] * scale) + '\n';
      chunks.push(enc.encode(t));
    }
    return chunks;
  }

  // ---------- the files ----------
  const csvCell = v => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) || /^[=+\-@\t]/.test(s) ? '"' + (/^[=+\-@\t]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"' : s; };
  const iso = t => (t ? new Date(t).toISOString() : '');
  const SCALE_NOTE = { A: 'Channel A, found from both channels', B: 'Channel B, found from both channels', none: 'Not confirmed', set: 'Set by hand on this device', file: 'Given with the WAV file', sent: 'As sent with the reading' };
  // Why the scale is not confirmed, in plain words (AceVib.pickChannel's why, or what the input details show).
  const WHY_SAY = { one: "the phone passed only one of the sensor's two channels", copies: 'the phone passed two copies of one channel',
    mismatch: "the two channels did not match the sensor's pattern (channel B about twice channel A)", two: 'the two channels could not be told apart', '': "the sensor's two channels could not be told apart" };
  const scaleNote = r => (r.mode !== 'sensor' ? '' : (r.scale || 'none') === 'none' ? 'Not confirmed: ' + (WHY_SAY[r.why] || WHY_SAY['']) : SCALE_NOTE[r.scale] || r.scale);
  const confirmed = r => r.scale === 'A' || r.scale === 'B';

  // The device's UTC offset at the reading's time (+hh:mm), and the local time with it.
  // utc_offset is written as UTC-08:00 (a cell starting with + or - would be taken as a formula by a spreadsheet).
  const hhmm = t => { const m = -new Date(t).getTimezoneOffset(), a = Math.abs(m); return (m < 0 ? '-' : '+') + pad(Math.floor(a / 60)) + ':' + pad(a % 60); };
  const offset = t => (t ? 'UTC' + hhmm(t) : '');
  const localIso = t => { if (!t) return ''; const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${hhmm(t)}`; };
  // The basis of the level: the machine's HP (as saved when exported), its size class and the cut points (in/s rms, 10 to 1000 Hz).
  // The limits a reading was graded on: the ones stored with it (route readings keep the size class, vib.limits), else the
  // machine's HP now (vibration check readings and older route readings keep no limits). from says which.
  function limitsUsed(r) {
    if (r.limitsKey && r.limitsKey in LIMIT_KEYS) return { l: AceVib.limitsFor({ hp: LIMIT_KEYS[r.limitsKey] }), from: 'reading' };   // the same cut points for every HP in a class
    if (r.gradedHp != null) return { l: AceVib.limitsFor({ hp: r.gradedHp }), from: 'reading' };
    return { l: AceVib.limitsFor({ hp: r.hp }), from: 'now' };
  }
  function limitsOf(r) {
    if (r.mode !== 'sensor' || !AceVib || typeof AceVib.limitsFor !== 'function') return null;
    const u = limitsUsed(r), l = u.l, c = l.cuts || [];
    return { hp: r.hp, hp_when_graded: r.gradedHp != null ? r.gradedHp : undefined, class: l.key, name: l.name, okay_from: c[0], watch_it_from: c[1], fix_soon_from: c[2], call_ace_over: c[3],
      from: u.from === 'reading' ? 'stored with the reading' : "the machine's HP now (this reading kept no limits)" };
  }
  const HEAD = ['site', 'machine', 'spot', 'time', 'mode', 'overall_10_1000hz_in_s_rms', 'level', 'rpm', 'scale_confirmed', 'recording', 'folder',
    'site_id', 'machine_id', 'spot_id', 'source', 'route', 'run_id', 'time_local', 'utc_offset', 'level_number',
    'hp', 'limit_class', 'limit_okay_from_in_s', 'limit_watch_it_from_in_s', 'limit_fix_soon_from_in_s', 'limit_call_ace_over_in_s', 'limits_from',
    'rpm_source', 'peak_hz', 'two_x_over_one_x', 'two_x_inferred', 'fsG', 'sensor_scale', 'sample_rate_hz', 'accel_1_8khz_g_rms',
    'direction', 'mount', 'input_device', 'input_channels', 'input_channel_used', 'input_echo_cancellation', 'input_noise_suppression', 'input_auto_gain',
    'input_sample_rate_hz', 'input_clipped_fraction', 'input_channel_match', 'meter_value', 'meter_unit', 'meter_tool', 'meter_point',
    'steady', 'used_from_s', 'used_to_s', 'block_levels_in_s', 'overall_from_recording_in_s_rms', 'sensor_scale_note', 'not_graded',
    'route_status', 'not_checked_reason', 'earlier_recording', 'all_channels_file', 'app_version',
    'tech_take_tag', 'tech_take_note', 'tech_voice_note', 'tech_take_before_grade', 'tech_take_vs_readings',
    'temperature_reading', 'temperature_where', 'amps_l1_a', 'amps_l2_a', 'amps_l3_a', 'amps_fla_a', 'amps_pct_of_fla', 'amps_imbalance_pct', 'amps_notes', 'greased_today', 'grease_shots', 'grease_note',
    'thermal_hottest_f', 'thermal_where', 'thermal_hotter_than_last_f', 'thermal_last_f', 'thermal_picture', 'thermal_picture_original', 'meter_screenshot',
    'bearing_number', 'bearing_bpfo_x', 'bearing_bpfi_x', 'bearing_bsf_x', 'bearing_ftf_x', 'bearing_factors_from',
    'bearing_check_number', 'bearing_check_rate', 'bearing_check_rate_x', 'bearing_check_off_rate', 'bearing_check_needs'];
  const LIMIT_RULE = 'GOOD under okay_from; OKAY from okay_from; WATCH IT from watch_it_from; FIX SOON from fix_soon_from up to call_ace_over; CALL ACE over call_ace_over. A 2x line over 3 times the 1x line makes it at least WATCH IT once the level is at or above okay_from. No HP on the machine uses the small-machine limits (the strictest).';
  const onOff = v => (v === true ? 'on' : v === false ? 'off' : '');

  function readingJson(r, extra) {
    const sensor = r.mode === 'sensor', lim = limitsOf(r), inp = r.input;
    const o = {
      note: 'Made by Ace Reliability. See README.txt at the top of the ZIP for what each file holds.',
      sample: r.fake ? 'SAMPLE, made-up data: not a real machine or reading.' : undefined,
      site: r.site, site_id: r.siteId || undefined, machine: r.machine, machine_id: r.machineId || undefined, spot: r.spot, spot_id: r.spotId || undefined,
      route: r.route || undefined, run_id: r.runId || undefined,
      time: iso(r.t), time_local: localIso(r.t), utc_offset: offset(r.t), source: r.source === 'route' ? 'PM route' : 'Vibration check',
      mode: r.mode, what_it_measures: sensor ? 'vibration (accelerometer)' : 'sound in the air (phone microphone), not vibration',
      sample_rate_hz: r.sr, seconds: extra.seconds, fsG: sensor ? r.fsG : null,
      sensor_scale: sensor ? r.scale || 'none' : null, sensor_scale_note: sensor ? scaleNote(r) : null, scale_confirmed: sensor ? confirmed(r) : null,
      direction: r.dir || undefined, mount: r.mount || undefined,
      input: inp ? { device_label: inp.label || null, channels_received: inp.channels, channel_used: inp.used, echo_cancellation: inp.ec, noise_suppression: inp.ns,
        auto_gain_control: inp.agc, sample_rate_hz: inp.sr, clipped_fraction: inp.clip, channel_match: inp.match } : undefined,
      rpm: r.rpm, rpm_source: r.rpmSource || 'none',
      overall_in_s_rms: sensor ? r.overall : null, overall_band: sensor ? '10 to 1000 Hz, rms velocity' : null,
      overall_from_recording_in_s_rms: extra.overall != null ? Math.round(extra.overall * 10000) / 10000 : null,
      overall_note: sensor && extra.overall != null && r.overall > 0 && Math.abs(extra.overall - r.overall) > 0.02 * r.overall
        ? 'overall_in_s_rms is the one stored with the reading (the level uses it). It may come from an older single-window method, so it differs from overall_from_recording_in_s_rms; steady signals agree.' : undefined,
      steady: sensor ? r.steady : undefined,
      block_levels_in_s: sensor && r.blocks ? r.blocks : undefined,
      used_s: sensor && r.used ? r.used : undefined,
      graded_on: sensor && r.used ? 'The machine ran only part of the recording, so the level, overall_from_recording_in_s_rms, the spectra and peaks_flat_top use the part from ' + r.used[0] + ' s to ' + r.used[1] + ' s. recording.wav and waveform.csv hold the whole recording.' : undefined,
      not_graded: r.ungraded ? UNGRADED[r.ungraded] : undefined,
      route_status: r.source === 'route' ? r.routeStatus || null : undefined,
      not_checked_reason: r.source === 'route' && r.ncWhy ? r.ncWhy : undefined,
      quick_checks: r.tech && (r.tech.amps || r.tech.grease || r.tech.where || r.tech.thermal || r.tech.meterPic) ? { temperature: r.tech.temp || undefined, temperature_where: r.tech.where || undefined,
        thermal: r.tech.thermal ? { hottest_f: r.tech.thermal.hot, where: r.tech.thermal.where || null, last_f: r.tech.thermal.prev, last_time: r.tech.thermal.prevT ? iso(r.tech.thermal.prevT) : undefined,
          hotter_than_last_f: r.tech.thermal.rise || undefined, picture: (extra.pics && extra.pics[r.tech.thermal.pic]) || (r.tech.thermal.pic ? 'kept on the phone, not found in this file' : null),
          picture_original: r.tech.thermal.orig ? (extra.pics && extra.pics[r.tech.thermal.orig]) || 'kept on the phone, not found in this file' : undefined,
          note: "The hottest spot the technician read off the thermal camera's picture, in °F. hotter_than_last_f: °F over the usual at the same spot (the median of up to the last 5 earlier walks there, from 20 °F up) when there are 2 or more earlier readings there, else over the last typed temperature there when more than 25 °F. A quick check: it never changes the level." } : undefined,
        meter_screenshot: r.tech.meterPic ? (extra.pics && extra.pics[r.tech.meterPic.pic]) || 'kept on the phone, not found in this file' : undefined,
        amps: r.tech.amps ? Object.assign({ note: 'Clamp-on quick check in A per phase. pct is the highest phase over the nameplate FLA; imb is the largest difference from the average over the average. The notes are for Ace to look at; they are not grades and never change the level.' }, r.tech.amps) : undefined,
        grease: r.tech.grease || undefined } : undefined,
      technician: r.tech && r.tech.take ? { quick_tag: TAG_SAY[r.tech.tag] || null, note: r.tech.text || null, voice_note: extra.voice || (r.tech.voice ? 'kept on the phone, not found in this file' : null),
        voice_note_seconds: r.tech.voice ? r.tech.voiceSecs : undefined, voice_note_input: r.tech.voice ? r.tech.voiceMic || 'unknown' : undefined, voice_note_check: r.tech.voice ? r.tech.voiceCheck || 'unknown' : undefined,
        given_before_grade: r.tech.before, vs_readings: r.tech.vs || undefined,
        note_on_it: "The technician's own words on the PM route for this machine. They add context; they never change the level." } : undefined,
      earlier_recording: r.earlier ? 'An earlier reading at this spot on the same route run: the spot was recorded again later, and the route shows the newest. Kept as it was.' : undefined,
      recording_all_channels: (extra.files || []).includes('recording_all_channels.wav') ? 'recording_all_channels.wav: every channel the phone passed, exactly as received, 24-bit PCM, channels interleaved (channel 1 first). recording.wav is the channel the reading was graded from (see input.channel_used); fsG applies to that channel. Digiducer 333D06: channel A is the 0 to 1 scale, channel B reads about 1.99 times higher.'
        : r.raw ? 'The all-channels recording was not found on this device.' : r.rawWarn ? r.rawWarn : undefined,
      made_with: r.env || undefined,
      level: r.level || null, level_number: r.levelNum || null,
      limits: lim ? Object.assign({ units: 'in/s rms, 10 to 1000 Hz', rule: LIMIT_RULE }, lim) : undefined,
      peak_hz: r.peakHz, two_x_over_one_x: r.twoX,
      two_x_inferred: r.twoXInf != null ? r.twoXInf : undefined,
      two_x_inferred_note: r.twoXInf != null ? '2x over 1x from a running speed found in the reading (no nameplate RPM); not used for the level.' : undefined,
      peaks_flat_top: extra.peaks ? Object.assign({ note: 'The biggest velocity lines, 10 to 1000 Hz, from a flat-top spectrum with lines about 0.2 Hz apart: each height is right within about 1% wherever the tone falls between lines, turned into velocity at the peak\'s own frequency. Peaks closer than about 1 Hz count as one. Use these for line heights; spectrum.csv lines can read up to 15% low.', window: 'flat top' }, extra.peaks) : undefined,
      accel_1_8khz_g_rms: extra.accel ? extra.accel.g_rms : undefined,
      accel_band_hz: extra.accel ? [extra.accel.lo, extra.accel.hi] : undefined,
      bearing: r.brg ? { number: r.brg.number || null, factors_per_1x: r.brg.f || null, factors_from: r.brg.from ? FROM_SAY[r.brg.from] || r.brg.from : null,
        note: "The bearing set on this spot, as the spot holds it now, and its fault rates as multiples of running speed (BPFO outer race, BPFI inner race, BSF ball spin, FTF cage). The early bearing check looks for envelope lines at these rates. It never changes the level." } : undefined,
      bearing_check: r.bcheck ? { bearing_number: r.bcheck.brg || null, rate: r.bcheck.rate ? RATE_SAY[r.bcheck.rate] : null, rate_x: r.bcheck.rateX,
        off_rate: r.bcheck.offRate || undefined, needs: r.bcheck.need ? NEED_SAY[r.bcheck.need] || r.bcheck.need : undefined,
        note: "What the reading's early bearing check said about that bearing's own rates when it was taken: the rate its impact lines sat on (rate_x, times running speed), off_rate when it found a pattern on none of them, needs when it could not check them. An early check, never part of the level." } : undefined,
      bearing_note: extra.accel ? 'For bearing and gear checks only; the level does not use these. accel_1_8khz_g_rms is the rms acceleration from ' + extra.accel.lo + ' to ' + extra.accel.hi + ' Hz' + (extra.accel.hi < 8000 ? ' (the sample rate allows no higher)' : '') + '. envelope.csv is the envelope spectrum.' : undefined,
      meter: r.meter ? { value: r.meter.val, unit: r.meter.unit || null, meter: r.meter.tool || null, point: r.meter.point || null, note: 'A handheld meter reading taken side by side with this one; the sensor never changes it.' } : undefined,
      sound_db: sensor ? undefined : r.micValue, sound_db_vs: sensor ? undefined : r.micVs || undefined,
      recording: extra.files ? 'recording.wav' : null,
      files: extra.files || undefined,
      units: sensor ? {
        'waveform.csv': { time_s: 'seconds from the start of the recording', accel_g: 'acceleration in g (WAV sample x fsG)' },
        'spectrum.csv': { freq_hz: 'line frequency in Hz', velocity_in_s_rms: 'velocity in inches per second rms, per line (blank below 2 Hz)', accel_g_rms: 'acceleration in g rms, per line', note: 'first row: window and line spacing' },
        'spectrum_full.csv': { freq_hz: 'line frequency in Hz', velocity_in_s_rms: 'velocity in inches per second rms, per line (blank below 2 Hz)', accel_g_rms: 'acceleration in g rms, per line', note: 'first row: window and line spacing; lines over 8 kHz are beyond the sensor\'s rated range' },
        'envelope.csv': { freq_hz: 'line frequency in Hz', envelope_g_rms: 'envelope of the band-passed acceleration, g rms per line', note: 'first row: band, window and line spacing' },
        'recording.wav': '24-bit PCM, mono, samples as a fraction of full scale; g = sample x fsG'
      } : {
        'waveform.csv': { time_s: 'seconds from the start of the recording', sample: 'microphone sample, fraction of full scale (relative, no unit)' },
        'spectrum.csv': { freq_hz: 'line frequency in Hz', level_db: 'sound level per line, dB relative to full scale (rms)', note: 'first row: window and line spacing' },
        'recording.wav': '24-bit PCM, mono, relative sound'
      },
      waveform_note: extra.waveform || !extra.files ? undefined : sensor ? 'The whole waveform is in recording.wav: acceleration in g = sample x fsG. waveform.csv was left out (it was not ticked).'
        : 'The whole recording is in recording.wav (relative sound). waveform.csv was left out (it was not ticked).',
      spectrum: extra.spectrum || undefined,
      recording_meta: extra.meta || undefined
    };
    if (!extra.waveform && o.units) delete o.units['waveform.csv'];
    if (o.units && !(extra.files || []).includes('envelope.csv')) delete o.units['envelope.csv'];
    return JSON.stringify(o, (k, v) => (v === undefined ? undefined : v), 2) + '\n';
  }

  const README = `ACE RELIABILITY VIBRATION DATA
==============================

This file holds every vibration reading that was asked for, with the raw recording
where the phone kept one. Ace Electric Motor & Pump Co., Stockton, California.

readings.csv
  One row per reading. A reading with no saved recording still has a row; its folder
  is empty. The first columns are: site, machine, spot, time, mode,
  overall_10_1000hz_in_s_rms, level, rpm, scale_confirmed, recording, folder.
  time is UTC (ISO form, ending in Z); time_local and utc_offset give the phone's own
  clock. site_id, machine_id and spot_id stay the same when names change.
  mode is "sensor" (vibration), "mic" (the phone's own microphone) or "meter" (a
  handheld meter's reading typed on the PM route with no sensor recording at that spot:
  the overall and level are blank and the meter_* columns hold the reading).
  recording says where the sound file is: "in folder"; "exported earlier and cleared from
  the device on <date>" (it went out in an earlier data file, then was cleared to free
  space; look in that file); "not found on this device"; "not saved"; or "none
  (handheld meter reading)".
  Also in each row, when known:
    hp: the machine's HP as saved when this file was made.
    limit_class, limit_okay_from_in_s, limit_watch_it_from_in_s, limit_fix_soon_from_in_s,
    limit_call_ace_over_in_s: the limits the level was graded on (see LEVELS).
    limits_from: "reading" when those limits were stored with the reading at the time it
      was graded (PM route readings); "hp now" when the reading kept none (vibration check
      readings and older route readings), so they come from hp. After an HP change such a
      level may not match these limits: the level is always the one the app showed.
    rpm_source, peak_hz, two_x_over_one_x, fsG, sensor_scale, sample_rate_hz.
    two_x_inferred: 2x over 1x when there was no nameplate RPM and the running speed was
      found in the reading itself. Not used for the level (two_x_over_one_x is then blank).
    accel_1_8khz_g_rms: acceleration overall, 1 to 8 kHz, g rms (bearing data; see below).
    direction (H, V or A) and mount (magnet, stud or hand).
    input_*: how the sound came in: the device's name, channels received, the channel
      used, the browser's echo cancellation, noise suppression and auto gain (on or off;
      all three should be off), the actual sample rate and the fraction of samples clipped.
    meter_value, meter_unit, meter_tool, meter_point: a handheld meter's reading taken
      side by side (for example a Betavib in in/s); the sensor never changes it.
    steady: yes when the level held steady over the recording (1 second blocks within
      a factor of 2); no when the machine started, stopped or changed part way.
      block_levels_in_s: the overall of each 1 second block, in/s rms, space separated.
    used_from_s, used_to_s: when the machine ran only part of the recording, the part
      the level came from (seconds from the start of recording.wav). The overall, the
      spectra, envelope.csv and peaks_flat_top use that same part, so they agree.
    overall_from_recording_in_s_rms: the overall worked out again from the recording,
      on that same part, with today's method (averaged half-second Hann segments). It
      matches the overall column for readings taken with that method. A reading saved by
      an older version of the app may differ a little: its stored overall may come from
      one window over the whole recording. Steady signals agree; a level that rose and
      fell during the reading can read differently. The level stays the stored one.
    sensor_scale_note: the scale in words, and why it is not confirmed when it is not.
    not_graded: why a reading has no level (not running, phone mic, two channels that
      did not match the sensor, a route machine marked not checked, a machine under 600 RPM,
      or a handheld meter reading alone). Such a reading keeps its numbers.
    route_status (PM route rows): the machine status the tech set on that walk (GOOD,
      WATCH IT, CALL ACE or Not checked; blank if none was set). It is the tech's call and
      can differ from the level, which is the sensor's grade.
    not_checked_reason (PM route rows marked Not checked): the reason given, for example
      Not running or No access. A reading on such a machine keeps its level only when it
      was graded while the machine ran.
    earlier_recording (PM route rows, Build 3.1.1 on): yes for a reading kept when the
      same spot was recorded again on the same walk. The route shows the newest; every
      recording keeps its own row and folder.
    tech_take_tag, tech_take_note (PM route rows): the technician's own take on the
      machine that day: a quick tag (Sounds normal, Something's off, Not sure) and/or a
      typed line, the same on every row of that machine on that walk.
    tech_voice_note: the technician's voice note, as a file in the ZIP
      (Site/Machine/Tech_voice_note_<date>_<time>.m4a or .webm), once per machine per
      walk. Kept as recorded; nothing turns it into text.
    tech_take_before_grade: yes when the take was given before the app showed a grade
      for that machine.
    tech_take_vs_readings: one line when the take plainly disagrees with the readings
      (for example Sounds normal against FIX SOON). The level is the readings' own and
      never changes for it.
    temperature_reading, temperature_where (PM route rows): the Temperature check as
      typed on that walk, and where it was taken (Motor DE, Motor NDE, Bearing, Housing,
      Other).
    amps_l1_a, amps_l2_a, amps_l3_a: clamp-on amps per phase (a quick check, not an
      electrical test). amps_fla_a: the nameplate full-load amps. amps_pct_of_fla: the
      highest phase over FLA, in %. amps_imbalance_pct: the largest difference from the
      average over the average, in % (two or more phases). amps_notes: Running above
      nameplate amps (over 100% of FLA), Phase currents uneven (imbalance over 10%).
      Notes for Ace to look at, not grades; the level never changes for them.
    greased_today, grease_shots, grease_note: the grease check on that walk.
    thermal_hottest_f, thermal_where: the hottest spot the technician read off a thermal
      camera's picture (in °F, typed; the app can't read the camera itself) and where it
      was. thermal_hotter_than_last_f: °F over the usual at the same spot, the median of
      up to the last 5 earlier walks there, filled from 20 °F up when there are 2 or more;
      with only one earlier walk, filled when more than 25 °F over that last typed
      temperature (thermal_last_f). A note for Ace to look at, never a grade; the level
      never changes for it. amps_notes may say "Highest phase up N% from usual": the
      highest phase 15% or more over the median of up to the last 5 earlier walks.
    thermal_picture, thermal_picture_original, meter_screenshot: the pictures, as files
      in the ZIP (Site/Machine/Thermal_picture_<date>_<time>.jpg, the camera's file as
      shared when it was 2 MB or less in Thermal_picture_as_shared_..., and the clamp
      meter app's screenshot in Meter_screenshot_...), once per machine per walk.
    all_channels_file: recording_all_channels.wav when the folder has every channel the
      phone passed (two channels came in), as received.
    app_version: the app version that took the reading (Build 3.1.1 on; blank before).
    bearing_number (Build 3.4 on): the bearing number set on the spot, as the spot holds
      it now. bearing_bpfo_x, bearing_bpfi_x, bearing_bsf_x, bearing_ftf_x: its fault rates
      as multiples of running speed (outer race, inner race, ball spin, cage), and
      bearing_factors_from where they came from (the NTN-SNR data sheet table, or typed
      from the bearing maker). Blank for a spot with no bearing set.
    bearing_check_number, bearing_check_rate, bearing_check_rate_x: the bearing the early
      bearing check used when the reading was taken, and the rate its impact lines sat on
      (outer race, inner race, rolling element or cage) with its multiple of running speed.
      bearing_check_off_rate: yes when it found an impact pattern on none of that bearing's
      rates. bearing_check_needs: what it needed to check them (running speed). An early
      check; the level never changes for it. Blank when the check kept none of these.
  A PM route walked spot by spot has one row per spot (spot is the spot's name); an
  older route reading has one row per machine, with spot "Route". Rows go site by site:
  vibration check readings first (by machine, spot and time), then each PM route run in
  the order it was walked (machine by machine, spot by spot).

Each folder: Site/Machine/Spot_YYYY-MM-DD_HHMM/ (local time of the device that exported)
  recording.wav       The recording exactly as the phone saved it: 24-bit PCM, mono, the
                      phone's own sample rate. This is the whole waveform: acceleration
                      in g = sample x fsG (fsG is in reading.json). It also carries a small
                      'acev' chunk with the reading's details; ordinary audio tools skip it.
  waveform.csv        Only when "Also include the waveform as a spreadsheet file" was
                      ticked: the recording as numbers, about 9 MB for a 10 second reading.
                      Sensor: time_s, accel_g. Phone mic: time_s, sample.
  spectrum.csv        Sensor: freq_hz, velocity_in_s_rms, accel_g_rms, note per line,
                      0 to 1000 Hz, fine lines (about 0.5 Hz or finer). Phone mic:
                      freq_hz, level_db, note over the whole band.
  spectrum_full.csv   Sensor only: the same columns over the whole band (0 Hz to half the
                      sample rate), coarser lines with more averages. Lines over 8 kHz say
                      "beyond the sensor's rated range" in the note column.
  envelope.csv        Sensor only: the envelope spectrum, 0 to 500 Hz (see BEARING DATA).
  recording_all_channels.wav
                      Only when the phone passed two channels (readings from Build 3.1.1
                      on): every channel exactly as received, 24-bit PCM, interleaved.
                      recording.wav stays the one channel the reading was graded from.
  reading.json        The reading's details: ids, machine, spot, time and UTC offset, mode,
                      sample rate, fsG, sensor scale and whether it is confirmed, direction
                      and mount, input details, RPM and where it came from, overall,
                      level and its limits, the biggest lines read with a flat-top window
                      (peaks_flat_top), bearing data, the meter reading, and the units of
                      every column. From Build 3.4 also bearing (the spot's bearing number
                      and its rates) and bearing_check (the rate the check named). From Build 3.1.1 also made_with: the app version, the
                      browser and the input settings the browser reported; and
                      earlier_recording when a route spot was recorded again (each
                      recording of a spot on a run gets its own folder; the route shows
                      the newest).
  The note column of every spectrum file: the first row says the window, overlap,
  number of averages and line spacing. Other rows are blank unless marked.
  When used_from_s and used_to_s are set, the spectrum files are of that part of the
  recording only (see readings.csv); recording.wav and waveform.csv are the whole of it.

PYTHON
  import json, numpy as np, pandas as pd
  from scipy.io import wavfile
  rate, data = wavfile.read('recording.wav')   # 24-bit comes back as int32, shifted 8 bits
  x = data / 2**31                             # fraction of full scale, -1 to 1
  # (or: import soundfile; data, rate = soundfile.read('recording.wav'); x = data)
  fsG = json.load(open('reading.json'))['fsG']
  g = x * fsG                                  # acceleration in g
  sp = pd.read_csv('spectrum.csv')
  band = sp[(sp.freq_hz >= 10) & (sp.freq_hz <= 1000)]
  overall = np.sqrt((band.velocity_in_s_rms ** 2).sum() / 1.5)   # in/s rms, as the app
  scipy may warn "Chunk (non-data) not understood, skipping it": that is the 'acev' chunk.
  Do not divide scipy's numbers by 8388608: scipy moves 24-bit samples into the top of a
  32-bit number, so that gives values 256 times too big.

UNITS
  g      Acceleration in g. A WAV sample is a fraction of full scale (-1 to 1):
         acceleration in g = sample x fsG. fsG is in reading.json (Digiducer 333D06:
         channel A about 115.6 g, channel B about 58.1 g).
  in/s   Velocity in inches per second, rms. 1 in/s = 25.4 mm/s. Velocity is left blank
         below 2 Hz, below the sensor's range.
  Overall: rms velocity from 10 to 1000 Hz, in/s, worked out the same way the app does.
         From spectrum.csv: square root of (sum of velocity_in_s_rms squared, 10 to
         1000 Hz) / 1.5. The 1.5 is the Hann window's noise bandwidth.
  Spectra: Hann window, 50 percent overlap, power averaged. Each line is the rms of a
         tone at that frequency when the tone sits on the line. A tone between two lines
         reads up to 15 percent low on its biggest line (the overall is still right). For
         the true height of the biggest lines use peaks_flat_top in reading.json (flat-top
         window, lines about 0.2 Hz apart, right within about 1 percent; peaks closer than
         about 1 Hz count as one; the report's spectrum uses the same window).
  level_db (mic): dB relative to the microphone's full scale. Relative only.

BEARING DATA (sensor readings with a recording; not used for the level)
  accel_1_8khz_g_rms: rms acceleration from 1 to 8 kHz (to 45 percent of the sample rate
         when that is lower). The sensor is rated to 8 kHz.
  envelope.csv: the acceleration band-passed to 2 to 8 kHz (as the sample rate allows),
         its envelope taken with a Hilbert transform, then a Hann spectrum of the envelope,
         0 to 500 Hz, in g rms per line. Bearing and gear impacts show as lines at their
         defect frequencies and multiples.

SCALE
  scale_confirmed = yes when the phone passed both sensor channels and the app told them
  apart (scale A or B). no = the app could not tell the channels apart: the phone passed
  only one channel, two copies of one, or two that did not match the sensor's pattern
  (sensor_scale_note says which). The g numbers then rest on the channel A full scale
  until Ace checks them side by side with another meter; the recording is kept, so the
  scale can be corrected later.

PHONE MIC READINGS
  Mode "mic" readings are sound in the air from the phone's own microphone, not
  vibration. They have no in/s number and no g. Use them to compare a spot with itself.

LEVELS
  GOOD, OKAY, WATCH IT, FIX SOON, CALL ACE, as the app showed them, on limits that follow
  machine size:
    up to 20 HP: ISO 10816-1 Class I; over 20 to 400 HP: ISO 10816-3 Group 2, rigid;
    over 400 HP: ISO 10816-3 Group 1, rigid. No HP: the up to 20 HP limits.
  The limit columns are the limits the reading was graded on. PM route readings keep their
  size class with the reading (limits_from "reading"). Vibration check readings and older
  route readings did not keep one, so their limit columns use the machine's HP as saved
  when this file was made (limits_from "hp now"); if the HP was changed after the reading,
  those columns may not match its level.
  GOOD under limit_okay_from; OKAY from limit_okay_from; WATCH IT from
  limit_watch_it_from; FIX SOON from limit_fix_soon_from up to limit_call_ace_over;
  CALL ACE over limit_call_ace_over (in/s rms, 10 to 1000 Hz). A 2x line over 3 times
  the 1x line makes a reading at least WATCH IT. Questions: Ace Electric, (209) 464-6428.
`;

  async function toBytes(b) {
    if (!b) return null;
    if (b instanceof ArrayBuffer) return b;
    if (ArrayBuffer.isView(b)) return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    if (typeof b.arrayBuffer === 'function') return b.arrayBuffer();
    // Older browsers (Safari before 14) have Blob without arrayBuffer(): read it the old way.
    if (typeof FileReader === 'function' && typeof Blob === 'function' && b instanceof Blob) return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsArrayBuffer(b); });
    return null;
  }

  // A used span [from, to] in seconds as sample indexes, the same way AceVib.analyzeAuto cut it (whole 1 second blocks; to the end when it ran to the end).
  function spanOf(u, n, sr) {
    const blk = Math.floor(sr), a = Math.max(0, Math.round(u[0]) * blk);
    let b = Math.round(u[1] * sr); if (Math.abs(b - n) < sr * 0.1 || b > n) b = n;
    return b - a >= sr ? [a, b] : null;
  }
  // The thermal check's cells in readings.csv: hottest spot, where, the note's rise, the last temperature it was set against, and
  // the pictures' names in the ZIP (or 'kept on the phone, not found' when the file is gone).
  function thermalCells(tech, pics) {
    const th = tech && tech.thermal, mp = tech && tech.meterPic, nm = k => (k ? pics.get(k) || 'kept on the phone, not found' : '');
    return [th && th.hot != null ? th.hot : '', th ? th.where : '', th && th.rise ? th.rise : '', th && th.prev != null ? th.prev : '', th ? nm(th.pic) : '', th ? nm(th.orig) : '', mp ? nm(mp.pic) : ''];
  }
  // The bearing columns: the spot's bearing number and rates per 1x, where they came from, and what the reading's check named.
  const FROM_SAY = { table: 'NTN-SNR data sheet (table)', typed: 'typed from the bearing maker', spot: 'as saved on the spot' };
  const NEED_SAY = { speed: 'running speed' };
  function bearingCells(r) {
    const g = r.brg, c = r.bcheck, f = g && g.f;
    return [g ? g.number : '', ...FKEYS.map(k => (f && f[k] != null ? f[k] : '')), g && g.from ? FROM_SAY[g.from] || g.from : '',
      c ? c.brg : '', c && c.rate ? RATE_SAY[c.rate] : '', c && c.rateX != null ? c.rateX : '', c && c.offRate ? 'yes' : '', c && c.need ? NEED_SAY[c.need] || c.need : ''];
  }
  async function build(readings, getBlob, opts) {
    opts = opts || {};
    const step = typeof opts.onStep === 'function' ? opts.onStep : () => {}, wantWave = opts.waveformCsv === true;
    const entries = [], rows = [], used = new Set();
    let recordings = 0, missing = 0, cleared = 0, i = 0;
    const keys = [];
    const now = new Date();
    const voices = new Map();   // voice key -> the file's name in the ZIP ('' when not found)
    const pics = new Map();     // picture key (thermal picture, meter screenshot) -> the file's name in the ZIP ('' when not found)
    for (const r0 of readings) {
      const r = Object.assign({}, r0);
      step(++i, readings.length);
      if (r.tech && r.tech.voice && !voices.has(r.tech.voice)) {
        let vb = null; try { vb = await toBytes(await getBlob(r.tech.voice)); } catch (e) { vb = null; }
        let vname = '';
        if (vb && vb.byteLength) {
          const ext = TK() ? TK().voiceExt(r.tech.voiceType) : 'audio', vt = r.tech.t || r.t || Date.now();
          let base = [clean(r.site) || 'Site', clean(r.machine) || 'Machine', 'Tech_voice_note_' + stamp(vt)].join('/'), nm = base, n = 2;
          while (used.has(nm)) nm = base + '_' + n++;
          used.add(nm); vname = nm + '.' + ext;
          entries.push({ name: vname, chunks: [new Uint8Array(vb)], date: new Date(vt) });
        }
        voices.set(r.tech.voice, vname);
      }
      // The thermal picture (and the file as shared, when kept) and the meter screenshot: once per item, beside the voice note.
      const tp = r.tech ? [[r.tech.thermal && r.tech.thermal.pic, 'Thermal_picture', r.tech.thermal && r.tech.thermal.t], [r.tech.thermal && r.tech.thermal.orig, 'Thermal_picture_as_shared', r.tech.thermal && r.tech.thermal.t, r.tech.thermal && r.tech.thermal.type],
        [r.tech.meterPic && r.tech.meterPic.pic, 'Meter_screenshot', r.tech.meterPic && r.tech.meterPic.t]] : [];
      for (const [k, what, t0, type] of tp) {
        if (!k || pics.has(k)) continue;
        let pb = null; try { pb = await toBytes(await getBlob(k)); } catch (e) { pb = null; }
        let pname = '';
        if (pb && pb.byteLength) {
          const head = new Uint8Array(pb, 0, Math.min(12, pb.byteLength)), pt = t0 || r.t || Date.now();
          const ext = head[0] === 0xFF && head[1] === 0xD8 ? 'jpg' : head[0] === 0x89 && head[1] === 0x50 ? 'png' : /webp/i.test(type || '') ? 'webp' : /hei[cf]/i.test(type || '') ? 'heic' : 'jpg';
          let base = [clean(r.site) || 'Site', clean(r.machine) || 'Machine', what + '_' + stamp(pt)].join('/'), nm = base, n = 2;
          while (used.has(nm)) nm = base + '_' + n++;
          used.add(nm); pname = nm + '.' + ext;
          entries.push({ name: pname, chunks: [new Uint8Array(pb)], date: new Date(pt) });
        }
        pics.set(k, pname);
      }
      let buf = null;
      if (r.wav) { try { buf = await toBytes(await getBlob(r.wav)); } catch (e) { buf = null; } }
      const w = buf ? AceVib.parseWav(buf) : null;
      let folder = '';
      if (w && w.x.length >= 64) {
        const meta = AceVib.readMeta(buf) || null;
        if (isObj(meta)) {   // what the phone wrote into the recording fills what the record lacks
          if (r.fsG == null && num(meta.fsG)) r.fsG = num(meta.fsG);
          if (!r.scale && meta.scale) r.scale = meta.scale;
          if (r.rpm == null && num(meta.rpm)) { r.rpm = num(meta.rpm); r.rpmSource = meta.rpmSource || 'record'; }
          if (meta.mode === 'mic' || meta.mode === 'sensor') r.mode = meta.mode;
          if (!r.t && num(meta.t)) r.t = num(meta.t);
          if (r.overall == null && r.mode === 'sensor' && num(meta.overall) != null) r.overall = num(meta.overall);
        }
        r.sr = w.sr;
        const sensor = r.mode === 'sensor', fsG = sensor ? (r.fsG || AceVib.FS.A) : null;
        if (sensor && r.fsG == null) { r.fsG = fsG; if (!r.scale) r.scale = 'none'; }
        let base = [clean(r.site) || 'Site', clean(r.machine) || 'Machine', (clean(r.spot, 40) || 'Spot') + '_' + stamp(r.t || Date.now())].join('/'), name = base, n = 2;
        while (used.has(name)) name = base + '_' + n++;
        used.add(name); folder = name + '/';
        // The part of the recording the grade came from: the part saved with the reading (used), else what AceVib.analyzeAuto finds
        // (the same rule the app grades with). The overall, spectra and peaks below use that part, so they match the level.
        let analyzed = null, xs = w.x;
        if (sensor) {
          const span = r.used ? spanOf(r.used, w.x.length, w.sr) : null;
          try {
            if (span) { xs = w.x.subarray(span[0], span[1]); analyzed = AceVib.analyze(xs, w.sr, { fsG, rpm: r.rpm || 1750 }); }
            else {
              analyzed = AceVib.analyzeAuto(w.x, w.sr, { fsG, rpm: r.rpm || undefined });
              if (r.steady == null && typeof analyzed.steady === 'boolean') r.steady = analyzed.steady;
              if (!r.blocks && Array.isArray(analyzed.blocks)) r.blocks = analyzed.blocks;
              const s2 = analyzed.used ? spanOf(analyzed.used, w.x.length, w.sr) : null;
              if (s2) { r.used = analyzed.used; xs = w.x.subarray(s2[0], s2[1]); }
            }
          } catch (e) { analyzed = null; xs = w.x; }
        }
        if (sensor && r.overall == null && analyzed) r.overall = analyzed.overall;
        const date = new Date(r.t || now), fine = spectrumCsv(xs, w.sr, fsG, r.mode, 'fine');
        const full = sensor ? spectrumCsv(xs, w.sr, fsG, r.mode, 'full') : null;
        let bd = null, peaks = null;
        if (sensor) {
          try { bd = bearingData(xs, w.sr, fsG); } catch (e) { bd = null; }
          try { peaks = flatTopPeaks(xs, w.sr, fsG, { rpm: r.rpm, fine }); } catch (e) { peaks = null; }
          if (bd) r.accel = bd.accel.g_rms;
        }
        r.overallRec = analyzed ? analyzed.overall : null;
        const env = bd && bd.env;
        // Every channel as it came in (Build 3.1.1), when the phone passed more than one: the file exactly as stored.
        let rawBuf = null; if (r.raw) { try { rawBuf = await toBytes(await getBlob(r.raw)); } catch (e) { rawBuf = null; } }
        if (r.raw && !rawBuf) r.rawMissing = true;
        const files = ['recording.wav'].concat(rawBuf ? ['recording_all_channels.wav'] : [], wantWave ? ['waveform.csv'] : [], ['spectrum.csv'], full ? ['spectrum_full.csv'] : [], env ? ['envelope.csv'] : [], ['reading.json']);
        entries.push({ name: folder + 'recording.wav', chunks: [new Uint8Array(buf)], date });
        if (rawBuf) { entries.push({ name: folder + 'recording_all_channels.wav', chunks: [new Uint8Array(rawBuf)], date }); keys.push(r.raw); }
        if (wantWave) entries.push({ name: folder + 'waveform.csv', chunks: waveformCsv(w.x, w.sr, fsG, r.mode), date, deflate: true });
        entries.push({ name: folder + 'spectrum.csv', chunks: fine.chunks, date, deflate: true });
        if (full) entries.push({ name: folder + 'spectrum_full.csv', chunks: full.chunks, date, deflate: true });
        if (env) entries.push({ name: folder + 'envelope.csv', chunks: env.chunks, date, deflate: true });
        const spectrum = { window: 'Hann', overlap: '50%', averages: fine.segs, line_hz: r4(fine.df), to_hz: sensor ? 1000 : Math.round(w.sr / 2),
          note: sensor ? 'Hann lines: a tone between two lines reads up to 15% low on its biggest line; the overall is right. See peaks_flat_top.' : undefined,
          from_s: sensor && r.used ? r.used[0] : undefined, to_s: sensor && r.used ? r.used[1] : undefined };
        if (full) spectrum.full_band = { averages: full.segs, line_hz: r4(full.df), to_hz: Math.round(w.sr / 2), rated_to_hz: RATED_HZ };
        if (env) spectrum.envelope = { file: 'envelope.csv', band_hz: [env.lo, env.hi], method: 'band-pass, Hilbert envelope, Hann spectrum of the envelope', averages: env.segs, line_hz: r4(env.df), to_hz: 500 };
        entries.push({ name: folder + 'reading.json', chunks: [enc.encode(readingJson(r, { seconds: Math.round(w.x.length / w.sr * 100) / 100, overall: analyzed ? analyzed.overall : null, files, spectrum, meta, waveform: wantWave,
          peaks, accel: bd ? bd.accel : null, voice: r.tech && r.tech.voice ? voices.get(r.tech.voice) || '' : '', pics: Object.fromEntries(pics) }))], date, deflate: true });
        recordings++; keys.push(r.wav);
      } else if (r.wav) missing++;
      else if (r.cleared) cleared++;
      const recSay = folder ? 'in folder' : r.mode === 'meter' ? 'none (handheld meter reading)' : r.wav ? 'not found on this device' : r.cleared ? 'exported earlier and cleared from the device on ' + iso(r.cleared).slice(0, 10) : 'not saved';
      const lim = limitsOf(r) || {}, inp = r.input || {}, mt = r.meter || {}, blank = v => (v == null ? '' : v), sensor = r.mode === 'sensor';
      rows.push([r.site, r.machine, r.spot, iso(r.t), r.mode, sensor && r.overall != null ? r.overall : '', r.level, r.rpm != null ? r.rpm : '',
        sensor ? (confirmed(r) ? 'yes' : 'no') : '', recSay, folder,
        r.siteId, r.machineId, r.spotId, r.source === 'route' ? 'PM route' : 'Vibration check', r.route, r.runId, localIso(r.t), offset(r.t), r.levelNum || '',
        blank(r.hp), blank(lim.name), blank(lim.okay_from), blank(lim.watch_it_from), blank(lim.fix_soon_from), blank(lim.call_ace_over), lim.from ? (/^stored/.test(lim.from) ? 'reading' : 'hp now') : '',
        r.rpmSource, blank(r.peakHz), blank(r.twoX), blank(r.twoXInf), sensor ? blank(r.fsG) : '', sensor ? r.scale : '', blank(r.sr), blank(r.accel),
        r.dir, r.mount, inp.label, blank(inp.channels), blank(inp.used), onOff(inp.ec), onOff(inp.ns), onOff(inp.agc), blank(inp.sr), blank(inp.clip), blank(inp.match),
        blank(mt.val), mt.unit, mt.tool, mt.point,
        sensor && r.steady != null ? (r.steady ? 'yes' : 'no') : '', sensor && r.used ? r.used[0] : '', sensor && r.used ? r.used[1] : '', sensor && r.blocks ? r.blocks.join(' ') : '',
        sensor && r.overallRec != null ? Math.round(r.overallRec * 10000) / 10000 : '', scaleNote(r), r.ungraded ? UNGRADED[r.ungraded] : '',
        r.source === 'route' ? r.routeStatus : '', r.source === 'route' ? r.ncWhy : '', r.earlier ? 'yes' : '', folder && (r.raw && !r.rawMissing) ? 'recording_all_channels.wav' : '', r.env && r.env.app ? r.env.app : '',
        r.tech ? TAG_SAY[r.tech.tag] || '' : '', r.tech ? r.tech.text : '', r.tech && r.tech.voice ? voices.get(r.tech.voice) || 'kept on the phone, not found' : '', r.tech && r.tech.take ? (r.tech.before ? 'yes' : 'no') : '', r.tech ? r.tech.vs || '' : '',
        r.tech ? r.tech.temp : '', r.tech ? r.tech.where : '', ...['l1', 'l2', 'l3', 'fla', 'pct', 'imb'].map(k => (r.tech && r.tech.amps && r.tech.amps[k] != null ? r.tech.amps[k] : '')), r.tech && r.tech.amps ? r.tech.amps.notes.join('; ') : '',
        r.tech && r.tech.grease ? (r.tech.grease.done ? 'yes' : 'no') : '', r.tech && r.tech.grease && r.tech.grease.shots != null ? r.tech.grease.shots : '', r.tech && r.tech.grease ? r.tech.grease.note : '',
        ...thermalCells(r.tech, pics), ...bearingCells(r)].map(csvCell).join(','));
    }
    const head = HEAD.join(',');
    entries.unshift({ name: 'README.txt', chunks: [enc.encode(README.replace(/\n/g, '\r\n'))], date: now, deflate: true });
    entries.unshift({ name: 'readings.csv', chunks: [enc.encode('\ufeff' + [head].concat(rows).join('\r\n') + '\r\n')], date: now, deflate: true });
    const z = await zip(entries, opts), B = opts.Blob || (typeof Blob !== 'undefined' ? Blob : null);
    return { blob: B ? new B(z.parts, { type: 'application/zip' }) : null, parts: z.parts, size: z.size, readings: readings.length, recordings, missing, cleared, keys, waveformCsv: wantWave, names: entries.map(e => e.name) };
  }

  // About how big the file will be, from the stored recordings' sizes alone (nothing is decoded).
  // Per recording: the WAV as stored, plus the spectra and details (about 120 KB deflated, 330 KB stored).
  // waveform.csv: about 19 bytes a sample (about 9 MB for 10 s at 48 kHz); deflate takes it to about a third.
  async function estimate(readings, getBlob) {
    const squeeze = canDeflate();
    let bytes = 4096 + readings.length * 120, wave = 0, recordings = 0;
    for (const r of readings) {
      if (!r.wav) continue;
      let b = null; try { b = await getBlob(r.wav); } catch (e) { b = null; }
      const n = b ? (typeof b.size === 'number' ? b.size : b.byteLength || 0) : 0;
      if (n < 256) continue;
      bytes += n + (squeeze ? 120000 : 330000); wave += Math.max(0, (n - 300) / 3) * 19; recordings++;
      if (r.raw) { let b2 = null; try { b2 = await getBlob(r.raw); } catch (e) { b2 = null; } bytes += b2 ? (typeof b2.size === 'number' ? b2.size : b2.byteLength || 0) : 0; }
    }
    return { bytes: Math.round(bytes), withWaveform: Math.round(bytes + wave * (squeeze ? 0.33 : 1)), recordings };
  }

  // Hand the file to the browser. Some viewers (an app's built-in browser, a sandboxed frame) won't save files:
  // that shows as an error here, or as nothing at all, so the page also says what to do when nothing arrives.
  function save(blob, name, win) {
    win = win || (typeof window !== 'undefined' ? window : null);
    try {
      const doc = win.document, U = win.URL;
      if (!blob || !U || typeof U.createObjectURL !== 'function') return 'refused';
      const a = doc.createElement('a');
      if (!('download' in a)) return 'refused';
      a.download = name; a.href = U.createObjectURL(blob); a.rel = 'noopener';
      doc.body.append(a); a.click(); a.remove();
      setTimeout(() => { try { U.revokeObjectURL(a.href); } catch (e) { /* gone already */ } }, 60000);
      return 'saved';
    } catch (e) { return 'refused'; }
  }
  // True inside a frame or an app's own viewer, where a download may be blocked without a word.
  function framed(win) { win = win || (typeof window !== 'undefined' ? window : null); try { return !!win && win.top !== win.self; } catch (e) { return true; } }
  const REFUSED = 'This viewer would not save the file. Open Ace Reliability in Safari or Chrome (not inside another app) and try again.';
  const NOTHING = 'Nothing downloaded? Some viewers block downloads. Open Ace Reliability in Safari or Chrome and try again.';

  const fileName = label => { const d = new Date(); return `Ace_vibration_data_${clean(label, 40).replace(/\s+/g, '_') || 'all_sites'}_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.zip`; };
  const mb = n => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB');

  // ---------- keep until exported ----------
  const EXPORTED = 'ace-vib-exported-v1';
  const lsOf = ls => { if (ls) return ls; try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };
  // The keys that went out in a saved data file, and when. Anything odd in the stored map (old data, a hand edit) is skipped.
  function exportedMap(ls) {
    ls = lsOf(ls); const out = {};
    try { const o = JSON.parse((ls && ls.getItem(EXPORTED)) || '{}'); if (isObj(o)) Object.keys(o).forEach(k => { if (recKey(k) && num(o[k]) > 0) out[k] = num(o[k]); }); } catch (e) { /* unreadable: nothing exported */ }
    return out;
  }
  function writeMap(map, ls) { ls = lsOf(ls); if (!ls) return false; try { ls.setItem(EXPORTED, JSON.stringify(map)); return true; } catch (e) { return false; } }
  // Call only once the save went to the browser ('saved'). Returns the keys noted (none when the note couldn't be written).
  function markExported(keys, t, ls) {
    const map = exportedMap(ls), list = [...new Set((Array.isArray(keys) ? keys : []).filter(recKey))];
    if (!list.length) return [];
    t = num(t) || Date.now(); list.forEach(k => { map[k] = t; });
    return writeMap(map, ls) ? list : [];
  }
  // Every place a recording is referenced: route items' vib, spot history points (and spot.last), and vib log entries' data.
  function eachRef(sites, fn) {
    (Array.isArray(sites) ? sites : []).filter(isObj).forEach(s => {
      (Array.isArray(s.machines) ? s.machines : []).filter(isObj).forEach(m => {
        (Array.isArray(m.spots) ? m.spots : []).filter(isObj).forEach(x => { (Array.isArray(x.hist) ? x.hist : []).filter(isObj).forEach(fn); if (isObj(x.last)) fn(x.last); });
        (Array.isArray(m.log) ? m.log : []).filter(e => isObj(e) && e.tool === 'vib' && isObj(e.data)).forEach(e => fn(e.data));
      });
      (Array.isArray(s.routes) ? s.routes : []).filter(isObj).forEach(r => [r].concat((Array.isArray(r.runs) ? r.runs : []).filter(isObj))
        .forEach(run => (Array.isArray(run.items) ? run.items : []).filter(isObj).forEach(it => {
          if (isObj(it.vib)) fn(it.vib);   // a copy of the worst spot in the per-spot shape: same key, marked the same way
          (Array.isArray(it.points) ? it.points : []).filter(isObj).forEach(q => { if (isObj(q.vib)) fn(q.vib); (Array.isArray(q.earlier) ? q.earlier : []).filter(isObj).forEach(fn); });
        })));
    });
  }
  function markCleared(sites, keys, t) {
    const set = keys instanceof Set ? keys : new Set(keys || []); let n = 0; t = num(t) || Date.now();
    eachRef(sites, o => { if (typeof o.wav === 'string' && set.has(o.wav)) { delete o.wav; o.wavCleared = t; n++; } if (typeof o.raw === 'string' && set.has(o.raw)) { delete o.raw; o.rawCleared = t; } });
    return n;
  }
  const sizeOf = b => (!b ? 0 : typeof b.size === 'number' ? b.size : typeof b.byteLength === 'number' ? b.byteLength : typeof b === 'string' ? b.length : 0);
  async function sizes(keys, store) { let bytes = 0; for (const k of keys) { try { bytes += sizeOf(await store.blobs.get(k)); } catch (e) { /* unreadable: count nothing */ } } return bytes; }
  // Clear recordings from this device. Only keys noted as exported are touched, whatever the caller passes (rule: never clear one not exported).
  async function clear(keys, store, opts) {
    opts = opts || {};
    const map = exportedMap(opts.ls), t = num(opts.t) || Date.now(), gone = [];
    const want = [...new Set((Array.isArray(keys) ? keys : []).filter(k => recKey(k) && map[k]))];
    let bytes = 0;
    for (const k of want) {
      let n = 0; try { n = sizeOf(await store.blobs.get(k)); } catch (e) { n = 0; }
      try { await store.blobs.del(k); gone.push(k); bytes += n; } catch (e) { /* left as it was; its reference keeps pointing at it */ }
    }
    if (gone.length) {
      markCleared(store.get().sites, new Set(gone), t);
      store.save();
      gone.forEach(k => { delete map[k]; }); writeMap(map, opts.ls);
    }
    return { cleared: gone.length, bytes, keys: gone };
  }
  // What is on this device: every stored recording, how many have not gone out in a saved data file, and their sizes.
  async function keepStatus(store, ls) {
    let all = []; try { all = ((await store.blobs.keys()) || []).filter(recKey); } catch (e) { all = []; }
    const map = exportedMap(ls), out = { count: all.length, bytes: 0, notExported: 0, notExportedBytes: 0, exported: [], exportedBytes: 0, samples: [], samplesBytes: 0 };
    // The sample plant's made-up recordings are noted as exported so nothing asks to save them, but they never went out in a file:
    // they are listed in samples (also in exported, so they can be cleared), and the words say so.
    const made = new Set(); try { eachRef(store.get().sites, o => { if (o.sample === true && typeof o.wav === 'string') made.add(o.wav); }); } catch (e) { /* none known */ }
    for (const k of all) {
      let n = 0; try { n = sizeOf(await store.blobs.get(k)); } catch (e) { n = 0; }
      out.bytes += n;
      const extra = /:all$/.test(k);   // an all-channels file (Build 3.1.1) goes with its reading: counted in bytes, not as a recording
      if (extra) out.count--;
      if (map[k]) { out.exported.push(k); out.exportedBytes += n; if (made.has(k)) { out.samples.push(k); out.samplesBytes += n; } } else { if (!extra) out.notExported++; out.notExportedBytes += n; }
    }
    return out;
  }
  const recWord = n => n + ' ' + (n === 1 ? 'recording' : 'recordings');
  // The report draws its charts from the recordings, so the person is told to make it before clearing.
  const REPORT_FIRST = 'Make the report first: its charts need the recordings.';
  const askText = (n, bytes) => `Did the file save? You can clear the ${recWord(n)} in it (${mb(bytes)}) from this device to free space. The readings, grades and charts history stay; only the sound files go. ${REPORT_FIRST}`;
  const CLEAR_SURE = 'Only if the file is in your downloads. The sound files go from this device for good; the copy in your file stays.';
  const STORAGE_FULL = "This phone's storage for this app is over 80% full. Download the data in Settings, then clear the exported recordings.";
  const clearedSay = r => `Cleared ${recWord(r.cleared)} (${mb(r.bytes)}) from this device.`;
  // After a saved export: ask, then clear only on the person's tap and a second yes. box: an element in the open sheet.
  // onDone('kept' | 'cleared' | 'none', result) lets the page close the sheet and say so.
  async function offerClear(box, keys, store, ui, opts) {
    opts = opts || {};
    const done = typeof opts.onDone === 'function' ? opts.onDone : () => {}, esc = store.esc;
    keys = [...new Set((Array.isArray(keys) ? keys : []).filter(recKey))];
    if (!keys.length) { done('none'); return 'none'; }
    const n = keys.length, bytes = await sizes(keys, store);
    box.innerHTML = `<p id="kAsk">${esc(askText(n, bytes))}</p><div class="stack"><button class="btn btn-primary btn-block" type="button" id="kKeep">Keep them</button>`
      + `<button class="btn btn-block" type="button" id="kClear">Clear ${esc(recWord(n))}</button></div>`;
    return new Promise(res => {
      box.querySelector('#kKeep').onclick = () => { res('kept'); done('kept'); };
      box.querySelector('#kClear').onclick = async () => {
        if (!await ui.confirm(`Clear ${recWord(n)}?`, CLEAR_SURE, 'Yes, clear ' + (n === 1 ? 'it' : 'them'))) return;
        const r = await clear(keys, store, opts);
        res('cleared'); done('cleared', r);
      };
      const k = box.querySelector('#kKeep'); if (k.focus) k.focus();
    });
  }

  return { EXPORTED, exportedMap, markExported, markCleared, clear, keepStatus, offerClear, askText, REPORT_FIRST, routePoints, scaleNote, WHY_SAY, CLEAR_SURE, STORAGE_FULL, clearedSay, recWord,
    collect, count, build, estimate, save, framed, REFUSED, NOTHING, zip, crc32, fileName, mb, welch, spectrumCsv, waveformCsv, readingJson, README, REC_KEY, WORD,
    HEAD, flatTopPeaks, bearingData, offset, localIso, limitsOf };
});
