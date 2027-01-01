/* Ace Reliability: the technician's own words and the quick motor checks on the PM route (route, report and data export share it).
 *   AceTake.TAGS                          the three optional quick tags: normal | off | unsure
 *   AceTake.pickVoiceMic(devices)         which input a voice note should use: the phone's own microphone, never the plugged-in sensor
 *   AceTake.trackKind(label)              'sensor' | 'phone' | '' from an input's name
 *   AceTake.speechCheck(frames)           'speech' | 'quiet' | 'not-speech' | 'unknown' from level frames taken while recording
 *   AceTake.frameOf(freqDb, sr, timeData) one level frame from an AnalyserNode (dB per bin, and the waveform)
 *   AceTake.saysOf(take)                  'fine' | 'problem' | '' what the tech's tag or typed words lean to
 *   AceTake.disagree(take, lv, who)       "Your take says X; the readings say Y." or '' (lv: the readings' own 1 to 5 grade, 0 none;
 *                                         who: whose take, 'Your take' on the phone, "The technician's take" on paper)
 *   AceTake.takeLine(take)                the note in one line for the report ("Sounds normal. Bearing a bit warm.", "voice note kept on the phone")
 *   AceTake.amps(a, fla, past)            { vals, n, avg, max, pct, imb, usual, notes[] } from L1/L2/L3 readings and the nameplate FLA;
 *                                         past: the highest phase on earlier walks (AceTrend.ampsAt), for "Highest phase up N% from usual"
 *   AceTake.ampsLine(a, fla, past) / greaseLine(g) / whereOk(w)
 *   AceTake.tempNum(v)                    a typed temperature as a number (°F), or null
 *   AceTake.thermalOf(it) / meterPicOf(it) the item's thermal picture check / meter screenshot, or null
 *   AceTake.thermalRise(th, past)         whole °F over usual at that spot (past: earlier temperatures there, AceTrend.tempsAt; 2 or more:
 *                                         the median, from 20 °F up), else over the last typed temperature there when over THERMAL_RISE; else 0
 *   AceTake.hotterLine(th, past)          "Up N °F from usual at Motor DE", "Hotter than last time (+N °F)" or '' (a note, never a grade)
 *   AceTake.thermalLine(th, past)         "142 °F hottest at Motor DE. Up 30 °F from usual at Motor DE." for the report and the exports
 *   AceTake.picKeys(it)                   the stored pictures of the thermal check and the meter screenshot (AceStore.blobs keys)
 * The tech's words add context only: nothing here ever changes a grade or a status. The amps notes are notes for Ace, not grades.
 * Data (route run items, app/route/route.js):
 *   it.take   = { tag:'normal'|'off'|'unsure'|'', text, voice:'take:<run>:<machine>:<t>', voiceType, voiceSecs, voiceMic:'phone'|'sensor'|'unknown',
 *                 voiceCheck:'speech'|'quiet'|'not-speech'|'unknown', before: true when given before the app showed a grade, t } or { skipped:true, t }
 *   it.amps   = { l1, l2, l3, fla, t }   amps in A (clamp-on), fla: the machine's nameplate FLA when they were typed
 *   it.grease = { done: true|false, shots, note, t }
 *   it.tempWhere = 'Motor DE' | 'Motor NDE' | 'Bearing' | 'Housing' | 'Other'   where the Temperature reading was taken
 *   it.thermal = { pic, orig, type, hot, where, prev, prevT, t }   a thermal camera's picture (shared from its own app, e.g. FLIR ONE, or
 *                 taken with the phone) and the hottest spot typed from it. pic: 'photo:<run>:<machine>:thermal-<t>' (JPEG, at most
 *                 1600 px); orig: '<pic>-orig', the file as shared when it was 2 MB or less (a radiometric JPG keeps its data);
 *                 hot: °F as typed; where: one of WHERE; prev / prevT: the last typed temperature at the same spot on an earlier walk
 *                 (°F, and that walk's time), kept when hot or where was typed.
 *   it.meterPic = { pic, orig, type, t }   a screenshot of the clamp meter's own app beside the amps ('photo:<run>:<machine>:meter-<t>').
 * Pictures live in AceStore.blobs like route photos: removed with the route, in a backup with photos, never cleared after a data export.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceTake = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // The one trend rule (app/shared/trend.js): a reading against its own usual, the median of the last few earlier ones.
  let TRn = null; try { if (typeof module === 'object' && module.exports) TRn = require('./trend.js'); } catch (e) { TRn = null; }
  const TR = () => TRn || (typeof self !== 'undefined' && self.AceTrend) || null;
  const TAGS = [['normal', 'Sounds normal'], ['off', "Something's off"], ['unsure', 'Not sure']];
  const TAG_WORD = { normal: 'Sounds normal', off: "Something's off", unsure: 'Not sure' };
  const WHERE = ['Motor DE', 'Motor NDE', 'Bearing', 'Housing', 'Other'];
  const WORD = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const SENSOR_WARN = 'The sensor is plugged in, so this may record the sensor, not your voice. Unplug it for a voice note, or type instead.';
  const NOT_VOICE = "That didn't sound like a voice, so it may have come from the sensor. Unplug the sensor and record again, or type instead.";
  const TOO_QUIET = 'Almost nothing came through. If the sensor is plugged in it may have recorded that instead. Unplug it and record again, or type instead.';

  // ---------- which microphone ----------
  // The sensor shows up as an audio input too. Named like the Digiducer (or USB / accelerometer): the sensor. Named like the phone: the phone.
  const SENSOR_RE = /digiducer|333d|333 ?d|usb|accel|sensor/i;
  const PHONE_RE = /iphone|ipad|built-?in|internal|phone mic|default microphone|microphone array|mikrofon/i;
  const trackKind = label => { const l = String(label || ''); return !l ? '' : SENSOR_RE.test(l) ? 'sensor' : PHONE_RE.test(l) ? 'phone' : ''; };
  // devices: navigator.mediaDevices.enumerateDevices(). Labels are empty until the page has been allowed to listen once.
  //   { deviceId: the phone mic's id or null (let the phone choose), how, sensor: true | false | null (null: can't tell), warn: the line to show or '' }
  //   how: 'phone' (the phone's own mic found by name), 'sensor-only' (only the sensor is named), 'unknown' (no names yet), 'default' (nothing to choose)
  function pickVoiceMic(devices) {
    const ins = (Array.isArray(devices) ? devices : []).filter(d => d && d.kind === 'audioinput');
    // 'default' and 'communications' are the same inputs again under another id (Chrome); they never decide on their own.
    const real = ins.filter(d => !/^(default|communications)$/i.test(String(d.deviceId || '')));
    const named = ins.some(d => d.label);
    if (!ins.length) return { deviceId: null, how: 'default', sensor: false, warn: '' };
    if (!named) return { deviceId: null, how: 'unknown', sensor: null, warn: real.length > 1 ? SENSOR_WARN : '' };
    const phones = real.filter(d => trackKind(d.label) === 'phone'), sensors = real.filter(d => trackKind(d.label) === 'sensor');
    if (phones.length) return { deviceId: phones[0].deviceId || null, how: 'phone', sensor: sensors.length > 0, warn: '' };
    if (sensors.length) return { deviceId: null, how: 'sensor-only', sensor: true, warn: SENSOR_WARN };
    return { deviceId: null, how: 'default', sensor: false, warn: '' };
  }

  // ---------- does it sound like a voice ----------
  // One frame (about every 100 ms while recording): rms of the waveform (full scale 1) and the share of the power from 250 to 4000 Hz,
  // where speech carries its words. A machine heard through the sensor is mostly steady and low (running speed and its harmonics).
  function frameOf(freqDb, sr, timeData) {
    let rms = 0;
    if (timeData && timeData.length) { let s = 0; for (let i = 0; i < timeData.length; i++) s += timeData[i] * timeData[i]; rms = Math.sqrt(s / timeData.length); }
    let all = 0, band = 0;
    if (freqDb && freqDb.length && sr > 0) {
      const df = sr / 2 / freqDb.length;
      for (let k = 1; k < freqDb.length; k++) { const db = freqDb[k]; if (!isFinite(db)) continue; const p = Math.pow(10, db / 10), f = k * df; all += p; if (f >= 250 && f <= 4000) band += p; }
    }
    return { rms, share: all > 0 ? band / all : 0 };
  }
  // Speech: loud enough, most of its power in the speech band, and it comes and goes (syllables). frames: [{ rms, share }].
  function speechCheck(frames) {
    const f = (Array.isArray(frames) ? frames : []).filter(x => x && isFinite(x.rms));
    if (f.length < 5) return 'unknown';
    const lv = f.map(x => x.rms).sort((a, b) => a - b), med = lv[Math.floor(lv.length / 2)], p90 = lv[Math.floor(lv.length * 0.9)];
    if (p90 < 0.004) return 'quiet';   // under about -48 dB of full scale almost all the time
    const loud = f.filter(x => x.rms >= Math.max(0.004, med));
    const share = loud.reduce((a, x) => a + x.share, 0) / Math.max(1, loud.length);
    const mean = f.reduce((a, x) => a + x.rms, 0) / f.length, sd = Math.sqrt(f.reduce((a, x) => a + (x.rms - mean) * (x.rms - mean), 0) / f.length), cv = mean > 0 ? sd / mean : 0;
    return share >= 0.4 && cv >= 0.3 ? 'speech' : 'not-speech';
  }
  const checkSay = c => (c === 'not-speech' ? NOT_VOICE : c === 'quiet' ? TOO_QUIET : '');

  // ---------- what the words lean to ----------
  // A tag says it plainly. Typed words only count when they plainly say fine or plainly name a problem ("no noise" is not a problem).
  const PROBLEM = /\b(nois[ey]|loud|grind\w*|squeal\w*|squeak\w*|rattl\w*|knock\w*|hot|overheat\w*|smell\w*|burn\w*|leak\w*|vibrat\w*|shak\w*|rough|worse|bad|wrong|problem\w*|issue\w*|loose|wobbl\w*|growl\w*|whin\w*|humm?ing)\b|\b(something['’]?s|sounds?|feels?|looks?|seems?) (a bit |a little )?(off|weird|different|funny|strange)\b|\bnot (right|good|normal|fine|ok(ay)?)\b/i;
  const NEG = /\b(no|not|nothing|without|never|none)\s+(\w+\s+){0,2}$/i;
  const FINE = /\b(sounds? (normal|good|fine|ok(ay)?)|runs? (fine|good|smooth(ly)?|normal(ly)?)|running (fine|good|smooth(ly)?|normal(ly)?)|all good|no (issues?|problems?|concerns?)|nothing (unusual|wrong|off)|looks? (good|fine|normal)|normal|fine|good|ok(ay)?|smooth)\b/i;
  function wordsLean(text) {
    const t = String(text || '').trim(); if (!t) return '';
    const re = new RegExp(PROBLEM.source, 'gi'); let m;
    while ((m = re.exec(t))) { if (!NEG.test(t.slice(0, m.index))) return 'problem'; }
    return FINE.test(t) ? 'fine' : '';
  }
  function saysOf(take) {
    if (!take || typeof take !== 'object' || take.skipped) return '';
    if (take.tag === 'normal') return 'fine';
    if (take.tag === 'off') return 'problem';
    if (take.tag === 'unsure') return '';
    return wordsLean(take.text);
  }
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
  // What the note says, as quoted in the disagreement line: the tag's words, else the typed words (short).
  const saidWords = take => (take && TAG_WORD[take.tag]) || clip(take && take.text, 40);
  // lv: the readings' own grade (1 GOOD ... 5 CALL ACE; 0 or nothing when no reading grades it). Only a clear split says anything:
  // "fine" against FIX SOON or CALL ACE, or "a problem" against GOOD or OKAY. The readings' grade stands either way.
  // "Your take", the same words as the row on the route (it used to say "Your note", which is the separate Add note box).
  function disagree(take, lv, who) {
    const say = saysOf(take), n = Number(lv) || 0; if (!say || !(n >= 1 && n <= 5)) return '';
    if ((say === 'fine' && n >= 4) || (say === 'problem' && n <= 2)) return (who || 'Your take') + ' says “' + saidWords(take) + '”; the readings say ' + WORD[n] + '.';
    return '';
  }
  const has = v => v !== '' && v != null;
  const given = take => !!(take && typeof take === 'object' && !take.skipped && (take.tag || String(take.text || '').trim() || take.voice));
  // One line for the report and the data export. A voice note with nothing typed says it is kept on the phone (nothing leaves it).
  function takeLine(take) {
    if (!given(take)) return '';
    const bits = [];
    if (TAG_WORD[take.tag]) bits.push(TAG_WORD[take.tag] + '.');
    const txt = String(take.text || '').trim(); if (txt) bits.push(/[.!?]$/.test(txt) ? txt : txt + '.');
    if (take.voice && !txt) bits.push('Voice note kept on the phone' + (Number(take.voiceSecs) > 0 ? ' (' + Math.round(Number(take.voiceSecs)) + ' s)' : '') + '.');
    else if (take.voice) bits.push('Voice note too.');
    return bits.join(' ');
  }
  const voiceExt = type => (/mp4|m4a|aac/i.test(String(type || '')) ? 'm4a' : /webm/i.test(String(type || '')) ? 'webm' : /ogg/i.test(String(type || '')) ? 'ogg' : /wav/i.test(String(type || '')) ? 'wav' : 'audio');

  // ---------- amps (clamp-on, quick check) ----------
  // Percent of nameplate FLA: the highest phase over FLA. Imbalance: the largest difference from the average over the average
  // (the NEMA MG 1 way of stating unbalance), from two or more phases. Notes for Ace to look at, never a grade.
  const numOk = v => { if (!has(v)) return null; const n = Number(String(v).replace(',', '.')); return isFinite(n) && n > 0 && n < 100000 ? n : null; };
  // past: the highest phase on earlier walks of this machine, oldest first (numbers or { v }). With 2 or more, the highest phase today
  // against their median (AceTrend.amps): at least 15% over gets "Highest phase up N% from usual (about X A)". A note, never a grade.
  function amps(a, fla, past) {
    const o = a && typeof a === 'object' ? a : {}, vals = ['l1', 'l2', 'l3'].map(k => numOk(o[k])).filter(v => v != null), F = numOk(fla != null ? fla : o.fla);
    const out = { vals, n: vals.length, avg: null, max: null, pct: null, imb: null, fla: F, usual: null, notes: [] };
    if (!vals.length) return out;
    out.avg = vals.reduce((x, y) => x + y, 0) / vals.length; out.max = Math.max(...vals);
    if (F) out.pct = out.max / F * 100;
    if (vals.length >= 2) out.imb = Math.max(...vals.map(v => Math.abs(v - out.avg))) / out.avg * 100;
    if (out.pct != null && out.pct > 100) out.notes.push('Running above nameplate amps');
    if (out.imb != null && out.imb > 10) out.notes.push('Phase currents uneven');
    if (Array.isArray(past) && TR()) { out.usual = TR().amps(out.max, past); if (out.usual.state === 'up') out.notes.push(out.usual.words); }
    return out;
  }
  const r1 = v => (Math.round(v * 10) / 10).toString();
  function ampsLine(a, fla, past) {
    const x = amps(a, fla, past); if (!x.n) return '';
    const o = a || {}, ph = ['l1', 'l2', 'l3'].filter(k => numOk(o[k]) != null).map(k => k.toUpperCase() + ' ' + r1(numOk(o[k])) + ' A');
    return [ph.join(', '), x.pct != null ? r1(x.pct) + '% of FLA ' + r1(x.fla) + ' A' : 'no nameplate FLA set', x.imb != null ? 'imbalance ' + r1(x.imb) + '%' : '']
      .filter(Boolean).join('; ') + (x.notes.length ? '. ' + x.notes.join('. ') : '') + '.';
  }
  function greaseLine(g) {
    if (!g || typeof g !== 'object' || (g.done !== true && g.done !== false)) return '';
    if (!g.done) return 'Not greased today.';
    const n = numOk(g.shots), note = String(g.note || '').trim();
    return 'Greased today' + (n ? ', ' + r1(n) + ' shot' + (n === 1 ? '' : 's') : '') + '.' + (note ? ' ' + (/[.!?]$/.test(note) ? note : note + '.') : '');
  }
  const whereOk = w => (WHERE.includes(w) ? w : '');

  // ---------- thermal picture (quick check) ----------
  // The hottest spot the tech read off the thermal camera's picture, in °F, and where. past: the earlier temperatures at the same spot
  // (AceTrend.tempsAt). With 2 or more, the one trend rule: at least 20 °F over their median gets "Up N °F from usual at Motor DE".
  // With fewer, the last typed temperature at the same spot on an earlier walk (th.prev): more than THERMAL_RISE °F hotter gets
  // "Hotter than last time". A plain note for Ace, never a grade.
  const THERMAL_RISE = 25;
  const tempNum = v => { if (!has(v)) return null; const t = String(v).trim().replace(',', '.'); if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(t)) return null; const n = Number(t); return n > -100 && n < 3000 ? n : null; };
  const PIC_KEY = /^photo:[\w:.-]{1,200}$/;
  const picOk = k => (typeof k === 'string' && PIC_KEY.test(k) ? k : null);
  const thermalOf = it => (it && it.thermal && typeof it.thermal === 'object' && !Array.isArray(it.thermal) ? it.thermal : null);
  const meterPicOf = it => (it && it.meterPic && typeof it.meterPic === 'object' && !Array.isArray(it.meterPic) ? it.meterPic : null);
  const usualOf = (th, past) => { const h = th ? tempNum(th.hot) : null; if (h == null || !Array.isArray(past) || !TR()) return null;
    const u = TR().temp(h, past, whereOk(th.where)); return u.state === 'few' || u.state === 'none' ? null : u; };
  function thermalRise(th, past) {
    if (!th) return 0;
    const u = usualOf(th, past); if (u) return u.state === 'up' ? u.rise : 0;
    const h = tempNum(th.hot), p = tempNum(th.prev);
    if (h == null || p == null) return 0;
    const d = h - p; return d > THERMAL_RISE ? Math.round(d) : 0;
  }
  const hotterLine = (th, past) => { const u = usualOf(th, past); if (u) return u.state === 'up' ? u.words : '';
    const n = thermalRise(th); return n ? 'Hotter than last time (+' + n + ' °F)' : ''; };
  function thermalLine(th, past) {
    if (!th) return '';
    const h = tempNum(th.hot), w = whereOk(th.where), hot = hotterLine(th, past);
    if (h == null) return picOk(th.pic) ? 'Thermal picture' + (w ? ' at ' + w : '') + ', no temperature typed.' : '';
    return r1(h) + ' °F hottest' + (w ? ' at ' + w : '') + '.' + (hot ? ' ' + hot + '.' : '');
  }
  const picKeys = it => { const th = thermalOf(it), mp = meterPicOf(it); return [th && th.pic, th && th.orig, mp && mp.pic, mp && mp.orig].map(picOk).filter(Boolean); };

  return { TAGS, TAG_WORD, WHERE, SENSOR_WARN, NOT_VOICE, TOO_QUIET, trackKind, pickVoiceMic, frameOf, speechCheck, checkSay, wordsLean, saysOf, disagree, given, takeLine, voiceExt,
    amps, ampsLine, greaseLine, whereOk, numOk, THERMAL_RISE, tempNum, picOk, thermalOf, meterPicOf, thermalRise, hotterLine, thermalLine, picKeys };
});
