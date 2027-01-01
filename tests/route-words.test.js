/* PM route: the tech's own words on the walk ("Your take", app/shared/route-take.js and app/route/route.js).
 *   1 The take is asked on the machine's first step, before any grade shows; it goes once a reading shows a grade.
 *   2 Skip is one tap, and recording right away skips it too; nothing is required.
 *   3 A typed note and a quick tag are kept with the machine's route item and shown in the report and the data exports.
 *   4 A voice note is kept on the phone (AceStore.blobs 'take:...'), listed in the spreadsheet and put in the data ZIP once.
 *   5 Which microphone: fake device lists (sensor only, built-in and sensor, no names yet), and the one line the sheet shows.
 *   6 Words against readings: one plain line; the grade and the status never move for it.
 *   7 Old runs without a take still load (route, report, data export).
 * Run: NODE_PATH=path/to/node_modules node tests/route-words.test.js
 * Signals are made up (AceVibLive.sampleSignal); machines are SAMPLE ones, no customer data.
 */
'use strict';
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { load, sig, txt, typeTake, sheetRows, openPage, readZip, csvRows, sleep, waitFor, SEED, SENSOR, PHONE, SITE } = require('./lib/route-page');
const TK = require(path.join(SITE, 'app/shared/route-take.js'));
const VD = require(path.join(SITE, 'app/shared/vib-data.js'));

// ---------- the pure parts ----------
test('mic choice: sensor only, built-in and sensor, and no names yet', () => {
  const sensorOnly = TK.pickVoiceMic([SENSOR]);
  assert.equal(sensorOnly.deviceId, null, 'never asks for the sensor by id'); assert.equal(sensorOnly.how, 'sensor-only'); assert.equal(sensorOnly.warn, TK.SENSOR_WARN);
  const both = TK.pickVoiceMic([{ kind: 'audioinput', deviceId: 'default', label: 'Default - Digiducer 333D06 USB' }, SENSOR, PHONE, { kind: 'videoinput', deviceId: 'cam', label: 'Back Camera' }]);
  assert.equal(both.deviceId, 'phone1', "picks the phone's own microphone"); assert.equal(both.how, 'phone'); assert.equal(both.sensor, true); assert.equal(both.warn, '');
  const built = TK.pickVoiceMic([{ kind: 'audioinput', deviceId: 'x9', label: 'Built-in Microphone' }, { kind: 'audioinput', deviceId: 'u2', label: 'USB Audio Device' }]);
  assert.equal(built.deviceId, 'x9');
  const noNames = TK.pickVoiceMic([{ kind: 'audioinput', deviceId: 'a', label: '' }, { kind: 'audioinput', deviceId: 'b', label: '' }]);
  assert.equal(noNames.deviceId, null); assert.equal(noNames.how, 'unknown'); assert.equal(noNames.sensor, null); assert.equal(noNames.warn, TK.SENSOR_WARN, 'two inputs, no names: says the sensor may answer');
  const one = TK.pickVoiceMic([{ kind: 'audioinput', deviceId: 'a', label: '' }]);
  assert.equal(one.warn, '', 'one input with no name: nothing to say yet');
  assert.equal(TK.pickVoiceMic([]).how, 'default');
  assert.equal(TK.trackKind('iPhone Microphone'), 'phone'); assert.equal(TK.trackKind('Digiducer 333D06'), 'sensor'); assert.equal(TK.trackKind(''), '');
});

test('speech check: a voice comes and goes in the speech band; a machine through the sensor is steady and low', () => {
  const voice = Array.from({ length: 40 }, (_, i) => ({ rms: i % 4 < 2 ? 0.08 : 0.01, share: i % 4 < 2 ? 0.7 : 0.4 }));
  const machine = Array.from({ length: 40 }, () => ({ rms: 0.05, share: 0.05 }));
  const silent = Array.from({ length: 40 }, () => ({ rms: 0.0005, share: 0.3 }));
  assert.equal(TK.speechCheck(voice), 'speech'); assert.equal(TK.speechCheck(machine), 'not-speech'); assert.equal(TK.speechCheck(silent), 'quiet'); assert.equal(TK.speechCheck([]), 'unknown');
  // frames from an analyser: a 1 kHz tone puts its power in the band
  const db = new Float32Array(1024).fill(-120); db[Math.round(1000 / (48000 / 2 / 1024))] = -20;
  const f = TK.frameOf(db, 48000, new Float32Array(2048).fill(0.1));
  assert.ok(f.share > 0.9 && Math.abs(f.rms - 0.1) < 1e-6);
});

test('words against readings: only a plain split says anything, and never a grade', () => {
  // b34 walk: "Your take", the row's own name (it said "Your note", which is the separate Add note box); the report passes its own who.
  assert.equal(TK.disagree({ tag: 'normal' }, 4, "The technician's take"), "The technician's take says “Sounds normal”; the readings say FIX SOON.");
  assert.equal(TK.disagree({ tag: 'normal' }, 4), 'Your take says “Sounds normal”; the readings say FIX SOON.');
  assert.equal(TK.disagree({ tag: 'off' }, 1), 'Your take says “Something\'s off”; the readings say GOOD.');
  assert.equal(TK.disagree({ text: 'runs smooth, no noise' }, 5), 'Your take says “runs smooth, no noise”; the readings say CALL ACE.');
  assert.equal(TK.disagree({ text: 'grinding at the fan end' }, 2), 'Your take says “grinding at the fan end”; the readings say OKAY.');
  assert.equal(TK.disagree({ tag: 'normal' }, 3), '', 'WATCH IT against Sounds normal is not a plain split');
  assert.equal(TK.disagree({ tag: 'unsure' }, 5), ''); assert.equal(TK.disagree({ tag: 'normal' }, 0), '', 'no readings: nothing to compare');
  assert.equal(TK.disagree({ skipped: true }, 5), ''); assert.equal(TK.disagree({ text: 'nothing wrong' }, 1), '');
  assert.equal(TK.takeLine({ voice: 'take:r:m:1', voiceSecs: 7.6 }), 'Voice note kept on the phone (8 s).');
  assert.equal(TK.takeLine({ tag: 'off', text: 'Belt squeal at start' }), "Something's off. Belt squeal at start.");
  assert.equal(TK.takeLine({ skipped: true }), '');
});

// ---------- on the walk ----------
test('1: the take is asked on the first step before any grade, and leaves the spot once a grade shows', async () => {
  const P = await load(); await P.start(); await sleep(30);
  assert.equal(P.step(), 'spot');
  const row = P.q('.rt-step [data-take]');
  assert.ok(row, 'Your take on the first step'); assert.match(txt(row), /Your take.*How does it seem today\?/);
  assert.ok(row.querySelector('[data-act="take-skip"]'), 'Skip beside it');
  assert.ok(!P.w.document.querySelector('.rt-res:not(.none)'), 'no grade on screen yet');
  // it sits above the picture: read before the rest of the step
  const kids = [...P.w.document.querySelector('.rt-step').children];
  assert.ok(kids.indexOf(row) < kids.indexOf(P.w.document.querySelector('.rt-step .rt-vib')), 'above the picture');
  await P.record(sig(0.3), 'm1', 'a');
  assert.ok(P.w.document.querySelector('.rt-res.g1'), 'the grade now shows');
  P.click('.rt-rail .rt-spot[data-spot="b"]'); await sleep(30);
  assert.equal(P.step(), 'spot');
  assert.ok(!P.q('.rt-step [data-take]'), 'not asked again on the next spot once a grade has shown');
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  const st = P.q('[data-step="status"] [data-take]');
  assert.ok(st && /Optional/.test(txt(st)), 'still one tap away on Status');
  assert.ok(!P.itemOf('m1').take, 'nothing stored by itself');
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('2: Skip is one tap; recording right away needs no answer either', async () => {
  const P = await load(); await P.start(); await sleep(30);
  P.click('.rt-step [data-act="take-skip"]'); await sleep(30);
  assert.equal(P.itemOf('m1').take.skipped, true, 'skipped is kept (not asked again on this walk)');
  assert.ok(!P.q('.rt-step [data-take]'), 'the row is gone'); assert.equal(P.step(), 'spot', 'the walk stays on the spot');
  const p = await P.record(sig(1), 'm1', 'a'); assert.ok(p.vib.level5 >= 1, 'Record works as before');
  // the next machine: record straight away, no question in the way
  P.click('.rt-rail [data-step="status"]'); await sleep(20); P.click('.rt-bar [data-act="next"]'); await sleep(40);
  assert.equal(P.w.AceRoute.st.mId, 'm2'); assert.ok(P.q('.rt-step [data-take]'), 'asked on the next machine');
  await P.record(sig(1), 'm2', 'main');
  assert.ok(!P.itemOf('m2').take, 'recording first leaves the take untouched, not required');
  assert.ok(P.itemOf('m2').status, 'the readings set the status as before');
  assert.deepEqual(P.errors, []);
  P.w.close();
});

let walked = null;   // the store after test 3, for the report and export tests
test('3: a typed note and tag are kept with the machine and shown in the report and the exports', async () => {
  const P = await load(); await P.start(); await sleep(30);
  await typeTake(P, 'normal', 'Bearing a bit warm at the fan end');
  const tk = P.itemOf('m1').take;
  assert.equal(tk.tag, 'normal'); assert.equal(tk.text, 'Bearing a bit warm at the fan end'); assert.equal(tk.before, true, 'given before any grade'); assert.ok(!tk.voice);
  assert.ok(!P.itemOf('m1').status, 'the take sets no status');
  const row = P.q('.rt-step [data-take]'); assert.ok(row && row.classList.contains('on'), 'the row now shows the take'); assert.match(txt(row), /Sounds normal · typed note/);
  await P.record(sig(0.3), 'm1', 'a'); await P.record(sig(0.3), 'm1', 'b');
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  assert.match(txt(P.q('[data-step="status"] [data-take]')), /Your take.*Sounds normal · “Bearing a bit warm at the fan end”/);
  assert.ok(!P.q('[data-disagree]'), 'GOOD readings and Sounds normal agree: no line');
  // the spreadsheet
  const rows = await sheetRows(P);
  const r1 = rows.find(r => r.Machine === 'SAMPLE Supply fan');
  assert.equal(r1["Tech's take (quick tag)"], 'Sounds normal'); assert.equal(r1["Tech's take (typed)"], 'Bearing a bit warm at the fan end'); assert.equal(r1["Tech's take vs the readings"], '');
  walked = P.data();
  P.w.close();
});

test('3b: the report prints the technician\'s note; the data ZIP carries it beside the readings', async () => {
  assert.ok(walked, 'needs test 3');
  const runId = walked.sites[0].routes[0].id;
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, walked);
  const body = txt(R.d.getElementById('runTable') || R.d.body);
  assert.match(body, /Technician's take: Sounds normal\. Bearing a bit warm at the fan end\./);
  assert.deepEqual(R.errors, []);
  R.w.close();
  const list = VD.collect(walked.sites, { runId });
  assert.ok(list.length >= 2, 'two spot readings');
  list.forEach(r => { assert.equal(r.tech.tag, 'normal'); assert.equal(r.tech.text, 'Bearing a bit warm at the fan end'); assert.equal(r.tech.vs, ''); });
  const z = await VD.build(list, async () => null, { compress: false });
  const f = readZip(z.parts), rows = csvRows(f.get('readings.csv'));
  assert.equal(rows[0].tech_take_tag, 'Sounds normal'); assert.equal(rows[0].tech_take_note, 'Bearing a bit warm at the fan end'); assert.equal(rows[0].tech_take_before_grade, 'yes');
  assert.match(f.get('README.txt').toString(), /tech_take_tag/);
});

test('4: a voice note is kept on the phone, listed in the spreadsheet and put in the data ZIP once', async () => {
  const P = await load(); await P.start(); await sleep(30);
  P.click('[data-take] [data-act="take"]'); await sleep(30);
  P.sheet('[data-tk-rec]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => P.sheet('[data-tk-stop]') && P.gum.length, 4000, 'recording'); await sleep(20);
  assert.match(txt(P.sheet('.rw-tk-rec')), /Recording/);
  const voiceAsk = P.gum.filter(c => c.audio && c.audio.echoCancellation === true);
  assert.equal(voiceAsk[0].audio.deviceId.exact, 'phone1', "asked for the phone's own microphone by id, not the sensor");
  P.sheet('[data-tk-stop]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => P.sheet('[data-tk-play]'), 4000, 'the voice note');
  assert.match(txt(P.sheet('.rw-tk-have')), /Voice note.*Saved when you tap Save/);
  assert.equal((await P.w.AceStore.blobs.keys()).filter(k => /^take:/.test(k)).length, 0, 'nothing stored before Save');
  P.sheet('[data-tk-save]').dispatchEvent(new P.w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => !P.sheet('[data-tk-save]'), 4000, 'saved'); await sleep(40);
  const tk = P.itemOf('m1').take;
  assert.match(tk.voice, /^take:[^:]+:m1:\d+$/); assert.equal(tk.voiceType, 'audio/mp4'); assert.equal(tk.voiceMic, 'phone');
  const keys = await P.w.AceStore.blobs.keys(); assert.ok(keys.includes(tk.voice), 'the audio is in the phone\'s file store');
  assert.match(txt(P.q('.rt-step [data-take]')), /voice 0:0\d/);
  // the recording keeps the readings' recordings apart: a reading after it still comes from the sensor
  const p = await P.record(sig(1), 'm1', 'a'); assert.match(p.vib.wav, /^vib:/);
  const vibAsk = P.gum.filter(c => c.audio && c.audio.echoCancellation === false).pop();
  assert.equal(vibAsk.audio.deviceId.ideal, 'usb1', 'after a voice note the reading asks for the sensor by name');
  // spreadsheet and data ZIP
  const sr = (await sheetRows(P)).find(r => r.Machine === 'SAMPLE Supply fan');
  assert.match(sr['Voice note (kept on the phone)'], /^Tech_voice_note_\d{4}-\d\d-\d\d_\d{4}\.m4a( \(\d+ s\))?$/, 'the spreadsheet lists the voice note by name');
  const d = P.data(), runId = d.sites[0].routes[0].id;
  const list = VD.collect(d.sites, { runId });
  const blobs = new Map(); for (const k of await P.w.AceStore.blobs.keys()) blobs.set(k, await P.w.AceStore.blobs.get(k));
  const bytes = b => new Promise(res => { const fr = new P.w.FileReader(); fr.onload = () => res(new Uint8Array(fr.result)); fr.readAsArrayBuffer(b); });
  const z = await VD.build(list, async k => { const b = blobs.get(k); return b ? bytes(b) : null; }, { compress: false });
  const f = readZip(z.parts), voice = [...f.keys()].filter(n => /Tech_voice_note_.*\.m4a$/.test(n));
  assert.equal(voice.length, 1, 'one voice file for the machine'); assert.equal(f.get(voice[0]).length, 2400, 'as recorded');
  const rr = csvRows(f.get('readings.csv')); assert.equal(rr[0].tech_voice_note, voice[0]);
  assert.ok(voice[0].endsWith('/' + sr['Voice note (kept on the phone)'].split(' ')[0]), 'the same name in the spreadsheet and the ZIP');
  const rj = JSON.parse(f.get([...f.keys()].find(n => /reading\.json$/.test(n))).toString());
  assert.equal(rj.technician.voice_note, voice[0]); assert.equal(rj.technician.voice_note_input, 'phone');
  assert.ok(!z.keys.includes(tk.voice), 'a voice note never joins the recordings that can be cleared after an export');
  // the protected route file carries it, and it comes back under this phone's own key
  const b = await P.w.AceRoute.bundleRun(P.w.AceStore.currentSite(), P.w.AceStore.currentSite().routes[0]);
  assert.match(b.voices[tk.voice], /^data:audio\/mp4;base64,/);
  const Q = await load(); const got = await Q.w.AceRoute.importObject(JSON.parse(JSON.stringify(b)));
  const qt = got.items.find(i => i.machineId === 'm1').take;
  assert.match(qt.voice, new RegExp('^take:' + got.id + ':m1:\\d+$')); assert.equal(qt.tag, tk.tag);
  assert.ok((await Q.w.AceStore.blobs.keys()).includes(qt.voice), 'the audio came with it');
  Q.w.close();
  // the report: a voice note with nothing typed says it is kept on the phone
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, d);
  assert.match(txt(R.d.getElementById('runTable')), /Technician's take: Voice note kept on the phone/);
  R.w.close();
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('5: the sheet says so when the sensor may answer instead of the voice', async () => {
  // only the sensor is named: the phone can't be asked for its own mic
  const P = await load('', { devices: [SENSOR] }); await P.start(); await sleep(30);
  P.click('[data-take] [data-act="take"]'); await sleep(40);
  const warn = P.sheet('[data-tk-warn]');
  assert.ok(warn && !warn.hidden, 'a line shows'); assert.equal(txt(warn), TK.SENSOR_WARN);
  P.w.AceUI.close(); P.w.close();
  // both named: it asks for the phone mic and says nothing
  const Q = await load(); await Q.start(); await sleep(30);
  Q.click('[data-take] [data-act="take"]'); await sleep(40);
  assert.ok(Q.sheet('[data-tk-warn]').hidden, 'nothing to say when the phone mic can be picked');
  Q.w.AceUI.close(); Q.w.close();
  // no names until listening is allowed, the phone routes to the sensor: after recording it says so
  const R = await load('', { devices: [SENSOR, PHONE] }); R.state.noLabels = true; await R.start(); await sleep(30);
  R.click('[data-take] [data-act="take"]'); await sleep(40);
  assert.ok(!R.sheet('[data-tk-warn]').hidden, 'two inputs, no names: says so before recording');
  R.sheet('[data-tk-rec]').dispatchEvent(new R.w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => R.gum.length >= 2, 4000, 'recording'); await sleep(20);
  const asks = R.gum.filter(c => c.audio && c.audio.echoCancellation === true);
  assert.equal(asks.length, 2, 'asked again, by id, once the names showed'); assert.equal(asks[1].audio.deviceId.exact, 'phone1');
  R.sheet('[data-tk-stop]').dispatchEvent(new R.w.MouseEvent('click', { bubbles: true }));
  await waitFor(() => R.sheet('[data-tk-play]'), 4000, 'the voice note');
  R.w.AceUI.close(); R.w.close();
  // no recorder in this browser: type instead
  const N = await load('', { noRecorder: true }); await N.start(); await sleep(30);
  N.click('[data-take] [data-act="take"]'); await sleep(40);
  assert.match(txt(N.sheet('[data-tk-voice]')), /can't record a voice note here\. Type a line instead/);
  N.w.AceUI.close(); N.w.close();
});

test('6: words against readings show one line; the grade and the status never move for it', async () => {
  const P = await load(); await P.start(); await sleep(30);
  await typeTake(P, 'normal', '');
  const p = await P.record(sig(4), 'm1', 'a');
  assert.equal(p.vib.level5, 5, 'CALL ACE reading');
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  assert.equal(txt(P.q('[data-disagree]')), 'Your take says “Sounds normal”; the readings say CALL ACE.');
  const it = P.itemOf('m1'); assert.equal(it.status, 'ALERT', 'the readings set CALL ACE, the note leaves it'); assert.equal(it.points[0].vib.level5, 5);
  // the other way: Something's off over a GOOD reading
  P.click('.rt-bar [data-act="next"]'); await sleep(40);
  await typeTake(P, 'off', 'Rattle at start up');
  const q = await P.record(sig(0.3), 'm2', 'main'); const lv = q.vib.level5;
  assert.ok(lv <= 2, 'GOOD or OKAY');
  P.click('.rt-rail [data-step="status"]'); await sleep(30);
  assert.match(txt(P.q('[data-disagree]')), /^Your take says “Something's off”; the readings say (GOOD|OKAY)\.$/);
  assert.equal(P.itemOf('m2').status, 'OK', 'still GOOD: the words never raise or lower it'); assert.equal(P.itemOf('m2').points[0].vib.level5, lv);
  const d = P.data(), runId = d.sites[0].routes[0].id;
  const R = await openPage('app/report/index.html', `?site=s1&run=${runId}`, d);
  assert.match(txt(R.d.getElementById('runTable')), /The technician's take says “Sounds normal”; the readings say CALL ACE\./   /* b34: the report names whose take */);
  R.w.close();
  const list = VD.collect(d.sites, { runId }); const m1 = list.find(r => r.machineId === 'm1');
  assert.equal(m1.tech.vs, 'Your take says “Sounds normal”; the readings say CALL ACE.'); assert.equal(m1.levelNum, 5);
  assert.deepEqual(P.errors, []);
  P.w.close();
});

test('7: old runs without a take load as before (route, report, data export)', async () => {
  const seed = SEED();
  seed.sites[0].routes = [{ id: 'r-old', name: 'PM route Nov 2', started: Date.now() - 9e8, finished: Date.now() - 8.9e8, by: 'Tech', summary: '', checks: [{ id: 'c1', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.3', alert: '0.45', dir: 'high' }],
    items: [{ machineId: 'm2', status: 'OK', ncReason: '', notes: 'Old note', action: '', readings: { Vibration: '0.08' }, photos: [], t: Date.now() - 8.95e8 }] }];
  const P = await load('', { store: seed });
  assert.match(txt(P.w.document.getElementById('routeMain')), /PM route Nov 2/);
  const before = JSON.stringify(P.data().sites[0].routes[0]);
  await P.start(); await sleep(40);
  assert.equal(JSON.stringify(P.data().sites[0].routes.find(r => r.id === 'r-old')), before, 'the old run is left as it was');
  const R = await openPage('app/report/index.html', '?site=s1&run=r-old', seed);
  const body = txt(R.d.getElementById('runTable'));
  assert.ok(/SAMPLE Chiller pump/.test(body) && !/Technician's take/.test(body), 'no note line on an old run');
  assert.deepEqual(R.errors, []); R.w.close();
  assert.doesNotThrow(() => VD.collect(seed.sites, { runId: 'r-old' }));
  assert.deepEqual(P.errors, []);
  P.w.close();
});

run();
