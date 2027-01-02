/* Tests for app/route (PM route walk-around).
 * Run: NODE_PATH=path/to/node_modules node tests/route.test.js
 * jsdom has no IndexedDB, Web Crypto subtle or TextEncoder in the page, so the test stubs AceStore.blobs with a Map
 * and gives the page Node's webcrypto and TextEncoder (real browsers have all of these).
 */
'use strict';
const fs = require('fs'), path = require('path'), util = require('util');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'https://ace.test/';
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('  ok  ' + msg); } else { fail++; console.log('  FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Loader extends ResourceLoader {
  fetch(url) {
    if (url.startsWith(ORIGIN)) {
      const p = path.join(ROOT, decodeURIComponent(new URL(url).pathname));
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return Promise.resolve(fs.readFileSync(p));
      return Promise.reject(new Error('404 ' + url));
    }
    return Promise.reject(new Error('blocked ' + url));
  }
}

function seed() {
  const m = (id, name, tag, rpm, crit, spare) => ({ id, name, tag, type: 'motor', hp: 15, rpm, location: 'Building 2', log: [], route: { crit, spare } });
  return { v: 1, sites: [{ id: 's1', name: 'Demo Plant', machines: [m('m1', 'Supply fan motor', 'MTR-01', 1780, 'A', 'no'), m('m2', 'Cooling water pump', 'PMP-02', 3550, 'B', 'yes'), m('m3', 'Exhaust fan', 'FAN-03', null, 'C', 'unknown')] }],
    current: { site: 's1' }, settings: { mail: 'x@example.com', who: 'Demo Tech', company: '', phone: '' } };
}

const errors = [];
async function open(query, store, blobMap, opts) {
  opts = opts || {};
  const vc = new VirtualConsole();
  vc.on('error', e => errors.push(String(e && e.stack || e)));
  vc.on('jsdomError', e => errors.push('jsdom: ' + (e && e.message || e)));
  vc.on('warn', e => errors.push('warn: ' + e));
  const html = fs.readFileSync(path.join(ROOT, 'app/route/index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: ORIGIN + 'app/route/' + (query || ''), runScripts: 'dangerously', resources: new Loader(), virtualConsole: vc, pretendToBeVisual: true,
    beforeParse(w) {
      Object.defineProperty(w, 'crypto', { value: require('crypto').webcrypto, configurable: true });
      w.TextEncoder = util.TextEncoder; w.TextDecoder = util.TextDecoder;
      w.scrollTo = () => {};   // not implemented in jsdom
      if (opts.deny) w.AudioContext = class { close() { return Promise.resolve(); } };
      if (opts.deny) Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { const e = new Error('Permission denied'); e.name = opts.deny; throw e; } } });
      if (opts.signal) {
        // A plugged-in USB sensor: getUserMedia gives a track named like the Digiducer, the fake AudioContext plays opts.signal.
        Object.defineProperty(w.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async c => { w.__gumAsk = c; return {
          getAudioTracks: () => [{ label: opts.label || 'Digiducer 333D06 USB', getSettings: () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }) }],
          getTracks: () => [{ stop() {} }] }; } } });
        const sig = opts.signal;
        w.AudioContext = class { constructor() { this.sampleRate = sig.sr; this.destination = {}; } resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
          createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
          createScriptProcessor(size) { return { size, onaudioprocess: null, connect() {}, disconnect() {} }; }
          createMediaStreamSource() { return { connect(node) { setTimeout(() => { let o = 0; while (node.onaudioprocess && o < sig.x.length) { const c = Float32Array.from(sig.x.subarray(o, o + node.size)); o += node.size; const c2 = sig.x2 ? Float32Array.from(sig.x2.subarray(o - node.size, o)) : null; node.onaudioprocess({ inputBuffer: { numberOfChannels: c2 ? 2 : 1, getChannelData: i => i && c2 ? c2 : c } }); } }, 0); }, disconnect() {} }; } };
      }
      if (store) w.localStorage.setItem('ace-reliability-v1', typeof store === 'string' ? store : JSON.stringify(store));
      // Build 3.5: this phone's sensor input passed the quick tap test before (tests/tap-test.test.js covers the test itself), so its
      // one-channel readings are graded as before.
      w.localStorage.setItem('ace-input-tap-v1', JSON.stringify({ [(opts.label || 'Digiducer 333D06 USB') + '|1']: 1 }));
      // Stub file store: installed as soon as store.js defines AceStore.
      let real;
      Object.defineProperty(w, 'AceStore', { configurable: true, get: () => real, set: v => {
        real = v; const map = blobMap || new Map();
        v.blobs = { put: async (k, b) => { map.set(k, b); }, get: async k => map.get(k), del: async k => { map.delete(k); }, map };
      } });
    }
  });
  await new Promise(r => dom.window.addEventListener('load', r));
  await sleep(30);
  return dom.window;
}
// Seeded white noise (mulberry32), so a "stopped machine" reading is the same every run.
const noise = (seed, amp) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return amp * ((((t ^ (t >>> 14)) >>> 0) / 4294967296) - 0.5); }; };
const { stepFind, startWalk } = require('./lib/route-steps');
const $ = (w, sel) => stepFind(w, sel);
const click = (w, sel) => { const e = typeof sel === 'string' ? $(w, sel) : sel; if (!e) throw new Error('no element ' + sel); e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
const setVal = (w, sel, v) => { const e = $(w, sel); if (!e) throw new Error('no field ' + sel); e.value = v; e.dispatchEvent(new w.Event('input', { bubbles: true })); e.dispatchEvent(new w.Event('change', { bubbles: true })); };
const submit = (w, sel) => { const f = $(w, sel); f.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); };
const machineOnScreen = w => ($(w, '.rt-machine') || {}).dataset && $(w, '.rt-machine').dataset.mid;
const dataOf = w => JSON.parse(w.localStorage.getItem('ace-reliability-v1'));

// Synthetic vibration WAV: 16-bit PCM mono, 8 kHz, 12 s, 1x at 1780 RPM plus a 2x component and noise.
function makeWav() {
  const sr = 8000, n = sr * 12, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const f1 = 1780 / 60;
  for (let i = 0; i < n; i++) {
    const t = i / sr, x = 0.00025 * Math.sin(2 * Math.PI * f1 * t) + 0.0001 * Math.sin(2 * Math.PI * 2 * f1 * t + 0.3) + 0.00005 * Math.sin(2 * Math.PI * 120 * t) + 0.00005 * rnd();
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x * 32768))), 44 + i * 2);
  }
  return buf;
}

(async () => {
  console.log('PM route tests');
  // ---------- 1. vib.js matches the original ----------
  const ORIG_VIB = path.join(ROOT, '../sources/pm-route/report/vib.js');
  const mine = require(path.join(ROOT, 'app/route/vib.js'));
  const wav = makeWav(), ab = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
  const wm0 = mine.parseWav(ab), ro = mine.analyze(wm0.x, wm0.sr, { rpm: 1780, fsG: 115.6 });
  if (!fs.existsSync(ORIG_VIB)) console.log('SKIPPED  vib.js comparison with the original (original not here; runs in the build workspace)');
  else {
  const orig = require(ORIG_VIB);
  const wo = orig.parseWav(ab), wm = mine.parseWav(ab);
  const roO = orig.analyze(wo.x, wo.sr, { rpm: 1780, fsG: 115.6 }), rm = mine.analyze(wm.x, wm.sr, { rpm: 1780, fsG: 115.6 });
  ok(JSON.stringify(roO) === JSON.stringify(rm), 'vib.js gives the same result as the original on a synthetic WAV: ' + JSON.stringify(rm));
  const rB = mine.analyze(wm.x, wm.sr, { rpm: 1780, fsG: 58.1 }), rBo = orig.analyze(wo.x, wo.sr, { rpm: 1780, fsG: 58.1 });
  ok(JSON.stringify(rB) === JSON.stringify(rBo), 'channel B scale matches the original too');
  ok(orig.hint(roO) === mine.hint(rm), 'hint text matches');
  }

  // ---------- 2. walk a route through the page ----------
  const blobs1 = new Map();
  let w = await open('', seed(), blobs1);
  ok(/Start route/.test($(w, '#routeMain').textContent), 'home shows Start route for a site with machines');
  ok($(w, '.ace-header') && $(w, '.ace-nav a[aria-current="page"]') && /Route/.test($(w, '.ace-nav a[aria-current="page"]').textContent), 'shared shell header and nav with Route active');
  ok(!fs.existsSync(path.join(ROOT, 'app/route/sw.js')) && !fs.existsSync(path.join(ROOT, 'app/route/manifest.webmanifest')), 'no service worker or manifest in app/route');
  click(w, '[data-act="start"]');
  ok(!$(w, '.ace-sheet') && machineOnScreen(w) === 'm1', 'a phone that knows who walks it starts at once, on the first machine');
  // the route's name is set on Review (it defaults to today's date)
  click(w, '.rt-top [data-act="review"]'); setVal(w, '#rtName', 'December walk'); click(w, '.rt-top [data-act="resume"]');
  ok(machineOnScreen(w) === 'm1', 'walk opens on the first machine');
  ok(/Machine 1 of 3/.test($(w, '.rt-top').textContent), 'progress shows Machine 1 of 3');
  click(w, '[data-act="status"][data-s="OK"]');
  ok($(w, '[data-act="status"][data-s="OK"]').getAttribute('aria-pressed') === 'true', 'OK button shows pressed');
  setVal(w, '[data-rd="Temperature"]', '150');
  setVal(w, '#rtNotes', 'Runs quiet.');
  // vibration recording through the page (channel A, RPM from the machine record)
  click(w, '[data-act="vib"]');
  ok($(w, '.ace-sheet h2').textContent === 'Vibration: Supply fan motor' && !$(w, '[data-fs]') && /works out the sensor's scale by itself/.test($(w, '.ace-sheet').textContent), 'vibration sheet is titled with the machine and has no sensor channel to pick');
  click(w, '[data-pick]');
  const wavIn = $(w, '#rtWav');
  Object.defineProperty(wavIn, 'files', { value: [new w.File([new Uint8Array(wav)], 'mtr01.wav', { type: 'audio/wav' })], configurable: true });
  wavIn.dispatchEvent(new w.Event('change'));
  await sleep(400);
  let d = dataOf(w), run = d.sites[0].routes[0], it1 = run.items.find(i => i.machineId === 'm1');
  ok(it1.vib && it1.vib.overall === ro.overall && it1.vib.peakHz === ro.peakHz && it1.vib.rpm === 1780, 'page vibration result equals the original analysis (' + (it1.vib && it1.vib.overall) + ' in/s)');
  ok(it1.readings.Vibration === ro.overall.toFixed(3), 'vibration reading stored with the route item');
  ok(ro.level === 'OK' && it1.status === 'OK', 'a calm recording keeps the OK status (' + ro.level + ')');
  ok(!/check balance|soft foot|ISO/i.test($(w, '.rt-vib').textContent) && /Nothing stands out/.test($(w, '.rt-vib').textContent), 'calm reading shows no causes or standards');
  const fakeRun = { checks: [{ label: 'Vibration', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' }] };
  ok(w.AceRoute.autoStatus(fakeRun, { readings: { Vibration: '0.25' } }) === 'ALERT' && w.AceRoute.autoStatus(fakeRun, { readings: { Vibration: '0.1' } }) === 'WATCH', 'readings past the limits flag WATCH and ALERT');
  // a photo (jsdom has no canvas, so the original file is kept)
  click(w, '[data-act="photo"]');
  const pIn = $(w, '#rtPhoto');
  Object.defineProperty(pIn, 'files', { value: [new w.File([new Uint8Array([255, 216, 255, 217])], 'p.jpg', { type: 'image/jpeg' })], configurable: true });
  pIn.dispatchEvent(new w.Event('change'));
  await sleep(100);
  d = dataOf(w); run = d.sites[0].routes[0]; it1 = run.items.find(i => i.machineId === 'm1');
  ok(it1.photos.length === 1 && it1.photos[0] === `photo:${run.id}:m1:1` && blobs1.has(it1.photos[0]), 'photo saved in AceStore.blobs under photo:<run>:<machine>:1');
  click(w, '[data-act="next"]');
  ok(machineOnScreen(w) === 'm2', 'Next machine goes to machine 2');
  click(w, '[data-act="status"][data-s="WATCH"]');
  setVal(w, '#rtNotes', 'Seal weeping.');
  setVal(w, '#rtAction', 'Replace the mechanical seal.');
  await sleep(500);
  const midWalk = w.localStorage.getItem('ace-reliability-v1');   // saved for the resume test

  // ---------- 3. reopen after reload ----------
  let w2 = await open('', midWalk, new Map(blobs1));
  ok(machineOnScreen(w2) === 'm2' && /2 done/.test($(w2, '.rt-top').textContent), 'after reload the open route opens straight on the machine you were at (machine 2), 2 done');
  ok(/Back on December walk: machine 2 of 3/.test(w2.document.querySelector('.ace-live').textContent), 'and says so');
  ok($(w2, '#rtNotes').value === 'Seal weeping.', 'notes kept after reload');
  click(w2, '[data-act="next"]');
  ok(machineOnScreen(w2) === 'm3', 'then machine 3');
  w2.close();

  // ---------- 4. finish ----------
  click(w, '[data-act="next"]');
  click(w, '[data-act="status"][data-s="NC"]');
  ok(!$(w, '[data-nc]').hidden, 'Not checked shows the reason picker');
  setVal(w, '#rtNc', 'No access');
  click(w, '.rt-bar [data-act="review"]');
  ok(/Finish route/.test($(w, '.rt-bar [data-act="finish"]').textContent), 'review screen shows Finish route');
  setVal(w, '#rtSummary', 'One machine on WATCH.');
  click(w, '[data-act="finish"]');
  await sleep(50);
  d = dataOf(w); const site = d.sites[0]; run = site.routes[0];
  ok(Array.isArray(site.routes) && site.routes.length === 1 && run.finished && run.name === 'December walk' && run.by === 'Demo Tech' && run.summary === 'One machine on WATCH.', 'site.routes has the finished run with name, by and summary');
  const byM = id => run.items.find(i => i.machineId === id);
  ok(byM('m1').status === 'OK', 'item m1 marked OK');
  ok(byM('m1').readings.Temperature === '150' && byM('m1').notes === 'Runs quiet.', 'm1 readings and notes stored');
  ok(byM('m2').status === 'WATCH' && byM('m2').action === 'Replace the mechanical seal.', 'm2 WATCH with action');
  ok(byM('m3').status === 'NC' && byM('m3').ncReason === 'No access', 'm3 NC with reason');
  ok(run.items.every(i => i.t > 0), 'every item has a time');
  const logs = id => site.machines.find(m => m.id === id).log.filter(e => e.tool === 'route');
  ok(logs('m1').length === 1 && logs('m2').length === 1 && logs('m3').length === 1, 'one route log entry per machine');
  ok(logs('m2')[0].status === 'WATCH' && logs('m2')[0].level === 3 && logs('m2')[0].data.runId === run.id, 'm2 log: WATCH, level 3, runId');
  ok(logs('m3')[0].status === 'NC' && logs('m3')[0].level == null, 'm3 log: NC with no level');
  const S = w.AceStore;
  const cond = id => S.condition(S.machine(id));
  ok(cond('m2').n === 3 && cond('m2').label === 'WATCH IT', 'AceStore.condition(m2) is WATCH IT');
  ok(cond('m3').n === 0, 'AceStore.condition(m3) is NOT CHECKED');
  const m1lv = w.AceRoute.vibLevel(ro.overall, ro.twoXoverOneX);
  ok(cond('m1').n === 1 && logs('m1')[0].level === 1 && m1lv >= 1 && /\(OKAY\)|\(GOOD\)/.test(logs('m1')[0].text), 'm1 tapped GOOD: the history level is the tech\'s GOOD, the vibration grade stays in the text as data (' + S.LEVELS[m1lv].label + ' at ' + ro.overall + ' in/s)');
  const rep = $(w, '[data-report]');
  ok(rep && rep.getAttribute('href') === `../report/?site=s1&run=${encodeURIComponent(run.id)}`, 'finished run links to ../report/?site=&run=');
  ok(!/\bdocx\b|\bWord\b/.test($(w, '#routeMain').textContent), 'no Word export offered');

  // ---------- 5. encrypted export, then import ----------
  let saved = null;
  w.__aceRouteSaveFile = (blob, name) => { saved = { blob, name }; };
  click(w, '[data-act="export"]');
  setVal(w, '#pw1', 'short'); setVal(w, '#pw2', 'short'); submit(w, '.ace-sheet form');
  ok(/at least 8/.test($(w, '[data-err]').textContent), 'export refuses a password under 8 characters');
  setVal(w, '#pw1', 'correct horse'); setVal(w, '#pw2', 'correct horse'); submit(w, '.ace-sheet form');
  for (let i = 0; i < 100 && !saved; i++) await sleep(50);
  ok(saved && /\.ace-route\.json$/.test(saved.name), 'protected route file saved (' + (saved && saved.name) + ')');
  const text = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(saved.blob); });
  const file = JSON.parse(text);
  ok(file.schema === 'pm-route-encrypted/1' && file.cipher === 'AES-256-GCM' && !/Supply fan|Seal weeping/.test(text), 'file is encrypted, no readable route data');
  const w3 = await open('', null, new Map());
  let wrong = null; try { await w3.AceRoute.importObject(file, async () => 'wrong password'); } catch (e) { wrong = e.message; }
  ok(/Wrong password/.test(wrong || ''), 'wrong password is refused');
  let slow = null; try { await w3.AceRoute.importObject(Object.assign({}, file, { kdf: Object.assign({}, file.kdf, { iterations: 2e9 }) }), async () => 'correct horse'); } catch (e) { slow = e.message; }
  ok(/does not accept/.test(slow || ''), 'a file asking for 2 billion key rounds is refused, not run');
  const imp = await w3.AceRoute.importObject(file, async () => 'correct horse');
  const d3 = dataOf(w3), s3 = d3.sites.find(s => s.id === 's1');
  ok(s3 && s3.machines.length === 3 && s3.routes.length === 1 && s3.routes[0].id === run.id, 'import brings back the site, its 3 machines and the run');
  ok(JSON.stringify(s3.routes[0].items) === JSON.stringify(run.items), 'imported items match exactly');
  ok(s3.machines.find(m => m.id === 'm2').log.some(e => e.tool === 'route' && e.data.runId === run.id && e.level === 3), 'import adds the route log entries');
  ok(w3.AceStore.blobs.map.has(`photo:${run.id}:m1:1`), 'import restores the photo into the file store');
  ok(imp && imp.id === run.id, 'importObject returns the run');
  w3.close();

  // old PM Route app files (pm-route/1), encrypted
  const w7 = await open('', null, new Map());
  const legacy = { schema: 'pm-route/1', route: { customer: 'DEMO', site: 'Old Plant', date: '2026-11-20', tech: 'Tech', runLabel: 'November route' },
    checks: [{ id: 'c1', label: 'Temperature', type: 'number', unit: '°F', warn: '160', alert: '185', dir: 'high' }],
    assets: [{ id: 'a1', tag: 'MTR-9', name: 'Old motor', type: 'Motor', criticality: 'A', spare: 'no', nameplate: { rpm: '1780', hp: '40' }, result: { status: 'WATCH', values: { c1: '165' }, notes: 'Hot', photos: [] } },
      { id: 'a2', tag: 'PMP-9', name: 'Old pump', type: 'Pump', criticality: 'C', result: { status: '', values: {} } }], summary: 'Old summary' };
  const encLegacy = await w7.RouteCrypto.encryptFile(legacy, 'old password 1');
  const lr = await w7.AceRoute.importObject(encLegacy, async () => 'old password 1');
  const d7 = dataOf(w7), s7 = d7.sites.find(s => s.name === 'Old Plant'), m9 = s7 && s7.machines.find(m => m.tag === 'MTR-9');
  ok(s7 && s7.machines.length === 2 && m9.rpm === 1780 && m9.route.crit === 'A' && lr.items.length === 1 && lr.items[0].readings.Temperature === '165' && lr.items[0].status === 'WATCH'
    && m9.log.some(e => e.tool === 'route' && e.level === 3), 'old PM Route file (encrypted) imports as machines, a run and logs');
  w7.close();

  // ---------- 6. ?m= jumps to a machine ----------
  const w4 = await open('?m=m3', w.localStorage.getItem('ace-reliability-v1'), new Map());
  ok(!dataOf(w4).sites[0].routes.some(r => !r.finished) && !machineOnScreen(w4), '?m=m3 with no open route starts nothing on its own');
  ok($(w4, '.ace-sheet') && /Start today's route at Exhaust fan\?/.test($(w4, '.ace-sheet h2').textContent) && $(w4, '[data-start-here]') && /Just show the route/.test($(w4, '[data-just-show]').textContent), 'it asks: Start today\'s route at Exhaust fan? with Start route and Just show the route');
  click(w4, '[data-just-show]'); await sleep(10);
  ok(!$(w4, '.ace-sheet') && !dataOf(w4).sites[0].routes.some(r => !r.finished) && /Start route/.test($(w4, '#routeMain').textContent), 'Just show the route closes the question and leaves no open route');
  w4.close();
  const w4b = await open('?m=m3', w.localStorage.getItem('ace-reliability-v1'), new Map());
  click(w4b, '[data-start-here]'); await sleep(10);
  const open4 = dataOf(w4b).sites[0].routes.find(r => !r.finished);
  ok(open4 && machineOnScreen(w4b) === 'm3', 'Start route opens a new run on machine 3');
  w4b.close();
  const w5 = await open('?m=m3', midWalk, new Map());
  const d5 = dataOf(w5);
  ok(d5.sites[0].routes.length === 1 && machineOnScreen(w5) === 'm3' && d5.sites[0].routes[0].items.find(i => i.machineId === 'm2').status === 'WATCH', '?m=m3 with an open run jumps inside that same run');
  w5.close();

  // ---------- 7. add a machine from the route ----------
  const w6 = await open('', seed(), new Map());
  click(w6, '[data-act="add-machine"]');
  setVal(w6, '#mfName', 'Air compressor 1'); setVal(w6, '#mfTag', 'CMP-04'); setVal(w6, '#mfType', 'comp'); setVal(w6, '#mfHp', '50'); setVal(w6, '#mfRpm', '1775'); setVal(w6, '#mfLoc', 'Compressor room'); setVal(w6, '#mfCrit', 'A');
  submit(w6, '.ace-sheet form');
  const nm = dataOf(w6).sites[0].machines.find(m => m.tag === 'CMP-04');
  await sleep(30);
  ok(nm && nm.type === 'comp' && nm.hp === 50 && nm.rpm === 1775 && nm.location === 'Compressor room' && nm.route.crit === 'A' && Array.isArray(nm.log), 'Add a machine creates a shared machine with route fields');
  w6.close();

  // ---------- 8. first visit, all four statuses, an ALERT recording, site switch and a deleted machine ----------
  const w8 = await open('', null, new Map());
  ok(/No machines here yet/.test($(w8, '#routeMain').textContent) && $(w8, '[data-act="add-machine"]'), 'first visit with no data offers Add a machine');
  for (const [n, tag, rpm] of [['Fan A', 'FA-1', '1780'], ['Pump B', 'PB-1', '3550'], ['Comp C', 'CC-1', ''], ['Mixer D', 'MD-1', '1750']]) {
    click(w8, '[data-act="add-machine"]'); setVal(w8, '#mfName', n); setVal(w8, '#mfTag', tag); setVal(w8, '#mfRpm', rpm); submit(w8, '.ace-sheet form'); await sleep(10);
  }
  startWalk(w8);
  ok(w8.document.querySelector('main + .rt-bar'), 'Back / Next bar sits right after the machine card in the focus order');
  const css8 = fs.readFileSync(path.join(ROOT, 'app/route/index.html'), 'utf8');
  ok(/#routeMain \.btn-sm, \.ace-sheet \.btn-sm \{ min-height: var\(--tap, 48px\); \}/.test(css8) && /\.thumb \.x \{[^}]*width: 48px; height: 48px/.test(css8), 'small buttons keep 48 px touch targets');
  ok([...w8.document.querySelectorAll('.rt-readings input')].every(i => i.getAttribute('inputmode') === 'decimal' && w8.document.querySelector(`label[for="${i.id}"]`)), 'number readings use the decimal keypad and have labels');
  const sts = ['OK', 'WATCH', 'ALERT', 'NC'];
  for (let i = 0; i < 4; i++) {
    click(w8, `[data-act="status"][data-s="${sts[i]}"]`);
    if (i === 2) {
      click(w8, '[data-act="vib"]'); click(w8, '[data-pick]');
      const big = makeWav(); for (let k = 44; k < big.length; k += 2) big.writeInt16LE(Math.max(-32768, Math.min(32767, big.readInt16LE(k) * 12)), k);
      const inp = $(w8, '#rtWav'); Object.defineProperty(inp, 'files', { value: [new w8.File([new Uint8Array(big)], 'cc1.wav', { type: 'audio/wav' })], configurable: true });
      inp.dispatchEvent(new w8.Event('change')); await sleep(400);
      ok(/CALL ACE/.test($(w8, '.rt-vib').textContent) && /check/i.test($(w8, '.rt-vib .hint').textContent) && !/Nothing stands out/.test($(w8, '.rt-vib').textContent), 'an ALERT recording shows what to check (causes start at WATCH)');
    }
    if (i < 3) click(w8, '.rt-bar [data-act="next"]');
  }
  let d8 = dataOf(w8), s8 = d8.sites[0], r8 = s8.routes[0];
  ok(sts.every(x => r8.items.some(i => i.status === x)), 'all four statuses saved on the run');
  // switch site in the header mid-route, then back: the run is kept
  const S8 = w8.AceStore, other = S8.addSite({ name: 'Second plant' });
  S8.setCurrentSite(other.id); w8.dispatchEvent(new w8.Event('ace:site')); await sleep(20);
  ok(!w8.document.querySelector('.rt-bar') && /Second plant/.test($(w8, '#routeMain').textContent), 'switching site mid-route shows the other site, with no walk bar left over');
  S8.setCurrentSite(s8.id); w8.dispatchEvent(new w8.Event('ace:site')); await sleep(20);
  ok(/Resume route/.test($(w8, '#routeMain').textContent) && /4 of 4 machines done/.test($(w8, '#routeMain').textContent), 'switching back offers Resume with nothing lost');
  // a machine deleted in the hub while the run references it
  const gone = s8.machines[1].id; S8.removeMachine(gone);
  const w9 = await open('', w8.localStorage.getItem('ace-reliability-v1'), new Map());
  ok(machineOnScreen(w9) && machineOnScreen(w9) !== gone && /of 3/.test($(w9, '.rt-top').textContent) && /3 done/.test($(w9, '.rt-top').textContent), 'deleted machine drops off the walk without a crash; the reopened walk skips it');
  click(w9, '.rt-top [data-act="review"]');
  ok(/no longer saved/.test($(w9, '#routeMain').textContent), 'review notes the entry for a deleted machine');
  click(w9, '[data-act="finish"]'); await sleep(30);
  ok($(w9, '[data-report]') && dataOf(w9).sites.find(x => x.id === s8.id).routes[0].finished, 'the run still finishes and links to the report');
  w9.close(); w8.close();

  // ---------- 9. the sample plant's runs open in the route page ----------
  {
    const bare = new JSDOM('<!doctype html><body></body>', { url: ORIGIN + 'app/demo/', runScripts: 'dangerously' });
    bare.window.eval(fs.readFileSync(path.join(ROOT, 'app/shared/store.js'), 'utf8'));
    bare.window.eval(fs.readFileSync(path.join(ROOT, 'app/route/vib.js'), 'utf8')); bare.window.eval(fs.readFileSync(path.join(ROOT, 'app/demo/demo.js'), 'utf8'));
    const demoSite = bare.window.AceDemo.buildSite();
    const w10 = await open('', { v: 1, sites: [JSON.parse(JSON.stringify(demoSite))], current: { site: demoSite.id }, settings: {} }, new Map());
    const past = w10.document.querySelectorAll('[data-act="open-run"]');
    ok(past.length === 7 && /11 machines on this route/.test($(w10, '#routeMain').textContent), 'sample plant: 7 past runs listed, 11 machines on the route');
    click(w10, past[0]);
    const txt = $(w10, '#routeMain').textContent;
    ok(/1\s*CALL ACE/.test(txt) && /Flagged \(\d+\)/.test(txt) && /Cooling tower fan/.test(txt) && /Not running/.test(txt), 'sample plant: the latest run opens with counts, critical machines and the not checked reason');
    ok($(w10, '[data-report]').getAttribute('href') === '../report/?site=demo-valley-foods&run=demo-run-7', 'sample plant: report link for the latest run');
    click(w10, '[data-act="home"]'); startWalk(w10);
    // b34 walk: the plain Amps check is asked on the Amps step (per phase), not twice, so its last reading shows there
    const onChecks = $(w10, '.rt-machine').textContent; click(w10, '.rt-rail [data-step="amps"]');
    // Build 3.5: the walk opens on Boiler feed pump 2 (168 °F and 210.1 A on the last sample run).
    ok(/Last: 168 °F/.test(onChecks) && !/Amps \(A\)/.test(onChecks) && /Last: 210\.1 A/.test($(w10, '.rt-machine').textContent), 'sample plant: a new run shows last readings from the sample runs');
    w10.close();
  }

  // ---------- 10. third round: words, grading, taps, walk screen, schedule, Ace step, live sensor ----------
  {
    const R = w.AceRoute;
    // the vibration check's own cut points
    const cuts = [[0.029, null, 1], [0.03, null, 2], [0.069, null, 2], [0.07, null, 3], [0.109, null, 3], [0.11, null, 4], [0.18, null, 4], [0.181, null, 5], [0.05, 3.5, 3], [0.2, 3.5, 5], ['', null, 0], ['abc', null, 0]];
    ok(cuts.every(([v, r, n]) => R.vibLevel(v, r) === n), 'route grades in/s with the vibration check cut points (0.03, 0.07, 0.11, 0.18; strong 2x at least WATCH IT)');
    // limits follow machine size: 20 to 400 HP on ISO 10816-3 Group 2 rigid, over 400 HP on Group 1 rigid
    ok(R.vibLevel(0.15, null, { hp: 15 }) === 4 && R.vibLevel(0.15, null, { hp: 100 }) === 4 && R.vibLevel(0.15, null, { hp: 600 }) === 2, '0.15 in/s: FIX SOON up to 400 HP, OKAY on a 600 HP machine');
    ok(R.vibLevel(0.2, null, { hp: 100 }) === 5 && R.vibLevel(0.2, null, { hp: 600 }) === 3 && R.vibLevel(0.3, null, { hp: 600 }) === 5, '0.2 in/s: CALL ACE on 100 HP, WATCH IT on 600 HP; 0.3 is CALL ACE on both');
    ok(R.vibLevel(0.05, null, { hp: 100 }) === 1 && R.vibLevel(0.05, null, {}) === 2, '0.05 in/s: GOOD on 100 HP, OKAY with no HP (small-machine limits)');
    // no RPM on the record: running speed comes from the reading when it sits where a 60 Hz motor runs, and is never guessed otherwise
    { const V = mine, sr2 = 8000, tone = (f, amp) => Float64Array.from({ length: 12 * sr2 }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / sr2) + 0.002 * Math.sin(i * 1.7) * Math.cos(i * 0.31));
      const g5 = V.analyzeAuto(tone(59.1, 0.01), sr2, { fsG: 115.6 }), g3a = V.analyzeAuto(tone(62, 0.01), sr2, { fsG: 115.6 }), rec = V.analyzeAuto(tone(59.1, 0.01), sr2, { fsG: 115.6, rpm: 3545 });
      ok(g5.rpmSource === 'reading' && Math.abs(g5.oneXHz - 59.1) < 0.3 && g5.twoXoverOneX == null && g5.twoXInferred != null && g5.twoXInferred < 1, 'no RPM, 59.1 Hz peak: read as 1x of a two-pole motor, not as 2x; 2x/1x from a speed found in the reading is kept as twoXInferred so it never raises a grade (' + g5.rpm + ' RPM)');
      ok(g3a.rpmSource === 'none' && g3a.oneXHz == null && g3a.twoXoverOneX == null, 'no RPM, 62 Hz peak: running speed left unknown, no 2x call');
      ok(rec.rpmSource === 'record' && rec.rpm === 3545, 'RPM on the record is used as is');
      const still = Float64Array.from({ length: 12 * sr2 }, noise(7, 0.0006));
      ok(V.maybeStopped(still, sr2, V.analyzeAuto(still, sr2, { fsG: 115.6 })) && !V.maybeStopped(tone(29.4, 0.0005), sr2, V.analyzeAuto(tone(29.4, 0.0005), sr2, { fsG: 115.6 })), 'a still, featureless reading looks stopped; a quiet one with a running-speed line does not'); }
    // same cut points as the vibration page's sensorLevel, read from its source
    const vsrc = fs.readFileSync(path.join(ROOT, 'app/vibration/index.html'), 'utf8');
    const lib = t => t.slice(t.indexOf('const FS = {'), t.indexOf('return { parseWav'));
    ok(/AceVib\.level5\(r\.overall, r\.twoXoverOneX, AceVib\.limitsFor\(m\)\)/.test(vsrc) && lib(vsrc) === lib(fs.readFileSync(path.join(ROOT, 'app/route/vib.js'), 'utf8')) && lib(vsrc).length > 500, 'the vibration page grades with the same size limits and channel finder as the route');
    ok(R.LABEL.OK === 'GOOD' && R.LABEL.WATCH === 'WATCH IT' && R.LABEL.ALERT === 'CALL ACE' && R.LABEL.NC === 'Not checked', 'route words: GOOD, WATCH IT, CALL ACE, Not checked');

    const wa = await open('', seed(), new Map());
    ok(!$(wa, '#routeMain').hasAttribute('aria-live'), 'the page is not one big live region');
    startWalk(wa);
    ok(wa.document.body.classList.contains('rt-walking'), 'walking marks the body so the bottom nav hides');
    const css = fs.readFileSync(path.join(ROOT, 'app/route/route-steps.css'), 'utf8');
    ok(/body:is\(\.rt-walking, \.rt-review\) \.ace-nav \{ display: none; \}/.test(css), 'walk CSS hides the nav');
    const list = wa.document.querySelector('.rt-top [data-act="list"]'), rev = wa.document.querySelector('.rt-top [data-act="review"]');
    ok(list && rev && /All machines/.test(list.getAttribute('aria-label')) && /Review/.test(rev.textContent) && /\.rt-ibtn \{ width: 52px; height: 52px;/.test(css) && /\.rt-rev \{ flex: none; min-height: 52px;/.test(css), 'List and Review are 48 px buttons or bigger');
    click(wa, '.rt-rail [data-step="status"]');
    const words = [...wa.document.querySelectorAll('[data-act="status"]')].map(b => b.textContent.replace(/\s+/g, ' ').trim());
    ok(JSON.stringify(words) === JSON.stringify(['GOOD', 'WATCH IT', 'CALL ACE', 'Notchecked']) || JSON.stringify(words) === JSON.stringify(['GOOD', 'WATCH IT', 'CALL ACE', 'Not checked']), 'status buttons read GOOD, WATCH IT, CALL ACE, Not checked (' + words.join(' / ') + ')');
    click(wa, '[data-act="status"][data-s="OK"]'); click(wa, '[data-act="status"][data-s="OK"]');
    let da = dataOf(wa), ra = da.sites[0].routes[0];
    ok(ra.items.find(i => i.machineId === 'm1').status === 'OK' && $(wa, '[data-act="status"][data-s="OK"]').getAttribute('aria-pressed') === 'true' && /GOOD/.test($(wa, '[data-tag]').textContent), 'a double tap on GOOD keeps it set (stored as OK)');
    click(wa, '[data-act="status"][data-s="NC"]');
    ok(dataOf(wa).sites[0].routes[0].items.find(i => i.machineId === 'm1').status === 'NC', 'tapping another status changes it');
    click(wa, '[data-act="status"][data-s="OK"]');
    // typed sensor reading 0.12 in/s: FIX SOON in the vibration check, so FIX SOON here too
    setVal(wa, '[data-rd="Vibration"]', '0.12');
    await sleep(20);
    da = dataOf(wa); ra = da.sites[0].routes[0];
    const ita = ra.items.find(i => i.machineId === 'm1'), la = da.sites[0].machines[0].log.find(e => e.tool === 'route');
    ok(ita.status === 'OK' && ita.picked && la.level === 1 && /FIX SOON/.test(la.text) && /FIX SOON/.test($(wa, '[data-last="Vibration"]').textContent), 'the tech tapped GOOD: 0.12 in/s keeps GOOD (history level 1), shows FIX SOON and logs it as data (' + la.text + ')');
    ok(!$(wa, '[data-hint]').hidden && /The readings point to WATCH IT/.test($(wa, '[data-hint]').textContent), 'and the walk says the readings point to WATCH IT');
    click(wa, '[data-act="status"][data-s="WATCH"]');
    ok(dataOf(wa).sites[0].routes[0].items.find(i => i.machineId === 'm1').status === 'WATCH' && $(wa, '[data-hint]').hidden, 'the tech takes the hint: WATCH IT, hint gone');
    ok(wa.AceStore.condition(wa.AceStore.machine('m1')).label === 'WATCH IT', 'machine condition is the tech\'s WATCH IT (the tapped status is the history level)');
    setVal(wa, '[data-rd="Vibration"]', '0.05'); await sleep(20);
    ok(/OKAY/.test($(wa, '[data-last="Vibration"]').textContent), '0.05 in/s reads OKAY, as in the vibration check');
    // a machine the vibration check flagged shows that on the walk card
    wa.AceStore.log('m2', { tool: 'vib', level: 4, text: 'Motor at 0.142 in/s with strong 2x.' });
    click(wa, '.rt-bar [data-act="next"]');
    ok($(wa, '.rt-cond') && /Vibration check/.test($(wa, '.rt-cond').textContent) && /FIX SOON/.test($(wa, '.rt-cond .lv').textContent) && /0\.142/.test($(wa, '.rt-cond').textContent), 'walk card shows "Vibration check, ...: FIX SOON" from the other tool');
    click(wa, '.rt-bar [data-act="next"]');
    ok(!$(wa, '.rt-cond'), 'no condition note on a machine with nothing from other tools');
    // finish with a WATCH IT and a CALL ACE, then the Ace step
    click(wa, '[data-act="status"][data-s="ALERT"]'); setVal(wa, '#rtNotes', 'Bearing screaming.'); setVal(wa, '#rtAction', 'Shut it down and call Ace');
    click(wa, '.rt-bar [data-act="review"]'); click(wa, '[data-act="finish"]'); await sleep(10);
    if ($(wa, '.ace-sheet [data-yes]')) { click(wa, '.ace-sheet [data-yes]'); await sleep(30); }
    const mail = $(wa, '[data-ace-mail]'), call = $(wa, '[data-ace-call]');
    const href = mail && decodeURIComponent(mail.getAttribute('href'));
    ok(mail && /^mailto:x@example\.com\?subject=/.test(mail.getAttribute('href')) && /Send \d+ flagged machines? to Ace/.test(mail.textContent), 'finished route offers Send flagged machines to Ace, to the Send to Ace address');
    ok(href && /Supply fan motor \(MTR-01\), Building 2: WATCH IT\./.test(href) && /Exhaust fan \(FAN-03\), Building 2: CALL ACE\./.test(href) && /Notes: Bearing screaming\./.test(href) && /Recommended action: Shut it down and call Ace\./.test(href) && !/Cooling water pump/.test(href), 'the email lists each flagged machine with status, notes and action, and nothing else');
    ok(href.indexOf('Exhaust fan') < href.indexOf('Supply fan motor'), 'CALL ACE machines come first');
    ok(call && call.getAttribute('href') === 'tel:+12094646428' && /Call Ace/.test(call.textContent), 'Call Ace shows when anything is CALL ACE');
    ok($(wa, '[data-report]').classList.contains('btn-primary') && !mail.classList.contains('btn-primary') && ($(wa, '[data-report]').compareDocumentPosition(mail) & 4), 'the report leads; Send to Ace comes right after it');
    // CSV words
    let csv = null; wa.__aceRouteSaveFile = async b => { csv = await new Promise(r => { const fr = new wa.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(b); }); };
    click(wa, '[data-act="csv"]'); await sleep(10); click(wa, '.ace-sheet [data-yes]'); await sleep(60);
    ok(csv && /,WATCH IT,/.test(csv) && /,CALL ACE,/.test(csv) && /,Not checked,Not reached,/.test(csv) && !/,(WATCH|ALERT|OK),/.test(csv), 'spreadsheet uses WATCH IT, CALL ACE and Not checked, not the stored keys');
    // schedule
    click(wa, '[data-act="home"]');
    const sel = $(wa, '#rtEvery');
    ok(sel && [...sel.options].map(o => o.value).join(',') === ',7,14,30,60,90,182,365' && !/Next route due/.test($(wa, '#routeMain').textContent), 'schedule picker on the route home, no due date until one is set');
    setVal(wa, '#rtEvery', '30'); await sleep(10);
    da = dataOf(wa); const fin = da.sites[0].routes[0].finished, due = new Date(fin + 30 * 864e5).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    ok(da.sites[0].routeSetup.everyDays === 30 && $(wa, '.rt-due') && $(wa, '.rt-due').textContent === 'Next route due ' + due, 'every month stores routeSetup.everyDays = 30 and shows "Next route due ' + due + '"');
    ok(wa.AceRoute.nextDue(wa.AceStore.currentSite()).t === fin + 30 * 864e5, 'nextDue counts from the last finished route');
    setVal(wa, '#rtEvery', ''); await sleep(10);
    ok(dataOf(wa).sites[0].routeSetup.everyDays == null && !$(wa, '.rt-due'), 'No set schedule clears it');
    wa.close();

    // an old route on a weekly schedule is overdue
    const old = seed(); old.sites[0].routeSetup = { checks: [], everyDays: 7 }; old.sites[0].routes = [{ id: 'old1', name: 'Old', started: Date.now() - 20 * 864e5, finished: Date.now() - 20 * 864e5, by: '', summary: '', checks: [], items: [] }];
    const wo = await open('', old, new Map());
    ok(/overdue/.test($(wo, '.rt-due').textContent) && $(wo, '.rt-due').classList.contains('late'), 'a weekly route last walked 20 days ago shows as overdue');
    wo.close();

    // live sensor: 10 seconds from the plugged-in sensor, same analysis as vib.js
    const sr = 8000, n = Math.round(10.5 * sr), x = new Float64Array(n), f1 = 1780 / 60;
    for (let i = 0; i < n; i++) x[i] = 0.004 * Math.sin(2 * Math.PI * f1 * i / sr) + 0.0012 * Math.sin(2 * Math.PI * 2 * f1 * i / sr);
    const wl = await open('', seed(), new Map(), { signal: { sr, x } });
    startWalk(wl);
    click(wl, '[data-act="vib"]');
    ok($(wl, '[data-rec]') && /Record 10 seconds/.test($(wl, '[data-rec]').textContent) && $(wl, '[data-pick]'), 'vibration sheet offers Record 10 seconds, with Pick a WAV file kept');
    click(wl, '[data-rec]');
    for (let i = 0; i < 100 && !(dataOf(wl).sites[0].routes[0].items[0] || {}).vib; i++) await sleep(30);
    const ask = wl.__gumAsk && wl.__gumAsk.audio;
    ok(ask && ask.echoCancellation === false && ask.noiseSuppression === false && ask.autoGainControl === false, 'the sensor is opened with voice processing off');
    const iv = (dataOf(wl).sites[0].routes[0].items[0] || {}).vib, want = mine.analyze(x.subarray(Math.round(0.5 * sr)), sr, { rpm: 1780, fsG: 115.6 });
    ok(iv && iv.live && iv.overall === want.overall && iv.peakHz === want.peakHz && iv.twoXoverOneX === want.twoXoverOneX, 'live reading equals vib.js on the same 10 seconds (' + (iv && iv.overall) + ' in/s)');
    ok(/Live from the sensor/.test($(wl, '.rt-vib').textContent) && $(wl, '.rt-vib .lv') && $(wl, '.rt-vib .lv').textContent === wl.AceStore.LEVELS[mine && wl.AceRoute.vibLevel(want.overall, want.twoXoverOneX)].label, 'the walk shows the live reading and its grade');
    ok(/scale not confirmed/.test($(wl, '.rt-vib').textContent) && /only one sensor channel/.test($(wl, '.rt-vib').textContent), 'one channel only: the reading says the scale is not confirmed');
    ok(iv && new RegExp('^vib:' + dataOf(wl).sites[0].routes[0].id + ':m1:main:\\d+$').test(iv.wav) && iv.wav.endsWith(':' + iv.t) && wl.AceStore.blobs.map.get(iv.wav) && wl.AceStore.blobs.map.get(iv.wav).size > 44 + 3 * 10 * sr, 'the 10 second recording is kept with the reading (24-bit WAV)');
    { const blob = wl.AceStore.blobs.map.get(iv.wav), ab2 = await new Promise(r => { const fr = new wl.FileReader(); fr.onload = () => r(fr.result); fr.readAsArrayBuffer(blob); }), meta = mine.readMeta(ab2), pw = mine.parseWav(ab2);
      ok(meta && meta.app === 'ace-reliability' && meta.v === 2 && meta.kind === 'route' && meta.machineId === 'm1' && meta.siteId === 's1' && meta.mode === 'sensor' && meta.sr === sr && meta.fsG === iv.fsG && meta.scale === iv.scale && meta.overall === iv.overall && meta.rpm === 1780 && meta.rpmSource === 'record' && /fsG/.test(meta.units), 'the route recording carries the reading details (acev chunk): ' + JSON.stringify(meta));
      ok(pw && pw.sr === sr && pw.x.length === 10 * sr, 'the recording still reads as a plain WAV, 10 seconds long'); }
    ok(!$(wl, '[data-live]') || $(wl, '[data-live]').hidden, 'the live view is gone once the reading is done');
    const bun = await wl.AceRoute.bundleRun(wl.AceStore.currentSite(), dataOf(wl).sites[0].routes[0]);
    ok(bun.recordings && /^data:audio\/wav;base64,/.test(bun.recordings[iv.wav] || ''), 'the route file carries the recording');
    wl.close();
    // both sensor channels: the page tells A from B by size and uses B, so nothing needs picking
    const xB = Float64Array.from(x, v => v * (115.6 / 58.1));
    const ws = await open('', seed(), new Map(), { signal: { sr, x, x2: xB } });
    startWalk(ws); click(ws, '[data-act="vib"]'); click(ws, '[data-rec]');
    for (let i = 0; i < 100 && !(dataOf(ws).sites[0].routes[0].items[0] || {}).vib; i++) await sleep(30);
    const vs = (dataOf(ws).sites[0].routes[0].items[0] || {}).vib, wantB = mine.analyze(xB.subarray(Math.round(0.5 * sr)), sr, { rpm: 1780, fsG: 58.1 });
    ok(vs && vs.scale === 'B' && vs.fsG === 58.1 && vs.overall === wantB.overall && Math.abs(vs.overall - want.overall) <= 0.001, 'two channels: channel B found by itself, same in/s as channel A (' + (vs && vs.overall) + ' vs ' + want.overall + ')');
    ok(/channel B, found automatically/.test($(ws, '.rt-vib').textContent) && !/not confirmed/.test($(ws, '.rt-vib').textContent), 'the walk says the channel was found automatically');
    const ask2 = ws.__gumAsk && ws.__gumAsk.audio;
    ok(ask2 && ask2.channelCount && ask2.channelCount.ideal === 2, 'the sensor is opened asking for both channels');
    ws.close();
    // swapped order (B first): still found
    const ws2 = await open('', seed(), new Map(), { signal: { sr, x: xB, x2: x } });
    startWalk(ws2); click(ws2, '[data-act="vib"]'); click(ws2, '[data-rec]');
    for (let i = 0; i < 100 && !(dataOf(ws2).sites[0].routes[0].items[0] || {}).vib; i++) await sleep(30);
    const vs2 = (dataOf(ws2).sites[0].routes[0].items[0] || {}).vib;
    ok(vs2 && vs2.scale === 'B' && vs2.overall === wantB.overall, 'two channels in the other order: channel B still found');
    ws2.close();
    // a stopped machine: asked first, and marked Not checked (Not running) instead of GOOD
    const sx = Float64Array.from({ length: Math.round(10.5 * sr) }, noise(11, 0.0005));
    const wst = await open('', seed(), new Map(), { signal: { sr, x: sx } });
    startWalk(wst); click(wst, '[data-act="vib"]'); click(wst, '[data-rec]');
    for (let i = 0; i < 100 && !/Is the machine running/.test(($(wst, '.ace-sheet') || {}).textContent || ''); i++) await sleep(30);
    ok(/Is the machine running/.test(($(wst, '.ace-sheet') || {}).textContent || ''), 'a reading with no running-speed peak asks whether the machine is running');
    ok($(wst, '.ace-sheet [data-no]').textContent === "It's stopped" && $(wst, '.ace-sheet [data-yes]').textContent === "It's running" && /Almost no vibration and no running-speed peak/.test($(wst, '.ace-sheet').textContent), 'stopped question: "It\'s stopped" / "It\'s running", in plain words');
    // closing the question (Close, Back, a tap outside) asks again; nothing is decided or lost
    click(wst, '.ace-sheet [data-close]'); await sleep(80);
    ok(/Is the machine running/.test(($(wst, '.ace-sheet') || {}).textContent || '') && !(dataOf(wst).sites[0].routes[0].items[0] || {}).status, 'closing the stopped question asks again, nothing saved yet');
    wst.history.back(); await sleep(120);
    ok(/Is the machine running/.test(($(wst, '.ace-sheet') || {}).textContent || ''), 'the phone\'s Back asks again too');
    click(wst, '.ace-sheet [data-no]'); await sleep(80);
    const stIt = dataOf(wst).sites[0].routes[0].items[0] || {};
    ok(stIt.status === 'NC' && stIt.ncReason === 'Not running' && stIt.picked && !stIt.readings.Vibration, 'answered not running: marked Not checked, Not running, no graded reading');
    ok(stIt.vib && stIt.vib.notRunning && stIt.vib.overall >= 0 && stIt.vib.level == null && stIt.vib.wav && wst.AceStore.blobs.map.get(stIt.vib.wav), 'the recording and its numbers are kept, marked not running and not graded');
    ok(/not graded/.test($(wst, '.rt-vib').textContent) && !$(wst, '.rt-vib .lv') && /Machine not running/.test($(wst, '.rt-vib .rt-warn').textContent), 'the walk shows the number as not graded, in a banner');
    ok(wst.AceRoute.entryLevel(stIt) === 0, 'a not-running reading never raises the machine level');
    wst.close();
    // a phone mic instead of the sensor gets a warning
    const wm2 = await open('', seed(), new Map(), { signal: { sr, x }, label: 'iPhone Microphone' });
    startWalk(wm2); click(wm2, '[data-act="vib"]'); click(wm2, '[data-rec]');
    // b4 (S5): it stops about a second in and says so on the sheet; nothing is saved
    for (let i = 0; i < 200 && !/Nothing was saved/.test(($(wm2, '.ace-sheet [data-recmsg]') || {}).textContent || ''); i++) await sleep(30);
    ok(/phone's own microphone[^]*Nothing was saved/.test(($(wm2, '.ace-sheet [data-recmsg]') || {}).textContent || '') && !(dataOf(wm2).sites[0].routes[0].items[0] || {}).vib, 'a reading from the phone microphone is flagged as not the sensor');
    wm2.close();
    // microphone denied: a clear message, the WAV pick still works, the walk goes on
    const wd = await open('', seed(), new Map(), { deny: 'NotAllowedError' });
    startWalk(wd); click(wd, '.rt-bar [data-act="rec10"]'); await sleep(50);
    ok(/Microphone access is off/.test($(wd, '.rt-step [data-recmsg]').textContent) && !$(wd, '.rt-bar [data-act="rec10"]').disabled && $(wd, '.rt-step [data-act="vib"]'), 'mic denied on the walk: says why, Record and the WAV file stay usable');
    click(wd, '[data-act="vib"]'); click(wd, '.ace-sheet [data-rec]'); await sleep(50);
    ok(/Microphone access is off/.test($(wd, '.ace-sheet [data-recmsg]').textContent) && !$(wd, '[data-pick]').disabled && !$(wd, '.ace-sheet [data-rec]').disabled, 'mic denied: says why, Record and Pick stay usable');
    wd.AceUI.close(); click(wd, '[data-act="status"][data-s="OK"]'); click(wd, '.rt-bar [data-act="next"]');
    ok(machineOnScreen(wd) === 'm2', 'the walk carries on after a denied microphone');
    wd.close();
    // no microphone API at all: only the WAV pick, as the main button
    const wn = await open('', seed(), new Map());
    startWalk(wn); click(wn, '[data-act="vib"]');
    ok(!$(wn, '[data-rec]') && $(wn, '[data-pick]').classList.contains('btn-primary'), 'no microphone in this browser: Pick a WAV file is the main button');
    wn.close();
  }

  console.log('Walking the site: Start route in one tap, today\'s Vibration tab readings count on the walk (never copied), HP before the first reading');
  {
    const now = Date.now(), sd = seed(), ms = sd.sites[0].machines;
    ms.forEach(m => { m.spots = [{ id: 'main', name: 'Motor outboard', last: null, base: null }, { id: 's1', name: 'Motor inboard', last: null, base: null }]; });
    ms[2].hp = null;
    // Readings as the Vibration tab saves them: the spot's own history point and a history line. m1: both spots today; m2: one spot yesterday.
    const tab = (m, spot, t, val, level) => { const sp = m.spots.find(x => x.id === spot); sp.hist = [{ t, level, mode: 'sensor', val }]; sp.last = sp.hist[0];
      m.log.push({ t, tool: 'vib', level, text: 'Vibration check.', data: { mode: 'sensor', spot, spotName: sp.name, value: val, overall: val, unit: 'in/s' } }); };
    const d0 = new Date(now); d0.setHours(0, 0, 0, 0); const today = (ago, k) => Math.max(d0.getTime() + k * 1000, now - ago);   // today, even just after midnight
    tab(ms[0], 'main', today(3 * 3600e3, 1), 0.021, 1); tab(ms[0], 's1', today(60e3, 3), 0.052, 2); tab(ms[1], 'main', now - 1.5 * 864e5, 0.03, 2);
    const kept = d => JSON.stringify(d.sites[0].machines.map(m => ({ log: m.log, spots: m.spots })));
    // What the readings said when saved (time, value, grade), and the stored records once the page has opened (opening stamps each
    // reading with the limits it is graded on, as before): walking the route must leave both exactly as they are.
    const said = d => JSON.stringify(d.sites[0].machines.map(m => m.log.map(e => [e.t, e.level, e.data && e.data.value]).concat(m.spots.map(x => (x.hist || []).map(h => [h.t, h.level, h.val])))));
    const said0 = said(sd);
    const wg = await open('?go=1', sd, new Map());
    const before = kept(dataOf(wg));
    const runsG = dataOf(wg).sites[0].routes || [];
    ok(runsG.length === 1 && !runsG[0].finished && machineOnScreen(wg) === 'm1' && !/go=1/.test(wg.location.search), 'route/?go=1 starts the route in one tap (the name is on the phone) and opens the first machine');
    const pills = () => [...wg.document.querySelectorAll('.rt-rail .rt-spot')];
    ok(pills().length === 2 && pills().every(x => x.classList.contains('done')) && /Vibration tab/.test(pills()[1].textContent) && /0\.052 OKAY/.test(pills()[1].textContent),
      'm1: both spots read today on the Vibration tab show done on the walk, each with that reading');
    ok(['checks', 'status'].includes(wg.document.querySelector('.rt-machine').dataset.step), 'the walk goes straight past those spots, to ' + wg.document.querySelector('.rt-machine').dataset.step);
    click(wg, pills()[1]);
    const stepTxt = () => (wg.document.querySelector('.rt-step') || {}).textContent || '';
    ok(/Vibration tab/.test(stepTxt()) && /0\.052 in\/s/.test(stepTxt()) && /counts on this route/.test(stepTxt()) && wg.document.querySelector('[data-act="tab-next"]') && /again|WAV file/.test(wg.document.querySelector('.rt-bar [data-act="rec10"]').textContent),
      'the spot shows the Vibration tab reading, Keep it, and Record again to retake it on the walk');
    click(wg, '[data-act="tab-next"]');
    ok(['checks', 'status'].includes(wg.document.querySelector('.rt-machine').dataset.step), 'Keep it moves on past the spots');
    click(wg, '.rt-rail [data-step="status"]');
    ok(/From the Vibration tab today: Motor outboard GOOD 0\.021, Motor inboard OKAY 0\.052 in\/s/.test(stepTxt()) && /Pick a status/.test(stepTxt()), 'Status lists those readings and leaves the call to the tech');
    const itG = (dataOf(wg).sites[0].routes[0].items || []).find(i => i.machineId === 'm1');
    ok(!itG || (!(itG.points || []).length && !itG.vib), 'nothing is copied into the route: m1 has no route reading');
    ok(kept(dataOf(wg)) === before && said(dataOf(wg)) === said0, 'the Vibration tab readings and spot histories are exactly as they were (times, values, grades)');
    click(wg, '[data-act="status"][data-s="OK"]'); click(wg, '.rt-bar [data-act="next"]');
    ok(machineOnScreen(wg) === 'm2' && pills().length === 2 && !pills().some(x => x.classList.contains('done')), 'm2: a reading from yesterday does not count; its spots still need one');
    // HP first: m3 has none. Record asks once ("Motor HP? It sets the limits."), Save keeps it through the store, then the recording goes on.
    click(wg, '.rt-bar [data-act="prev"]'); await sleep(10);
    wg.AceRoute.st.mId = 'm3'; wg.AceRoute.st.step = null; wg.AceRoute.st.spot = null; wg.AceRoute.render();
    click(wg, '.rt-bar [data-act="rec10"]'); await sleep(10);
    const hpSh = () => [...wg.document.querySelectorAll('.ace-sheet')].filter(x => !x.closest('.mo-ghost')).pop();
    ok(hpSh() && /Motor HP\?/.test(hpSh().querySelector('h2').textContent) && /It sets the limits/.test(hpSh().textContent) && hpSh().querySelector('[data-skip]'), 'm3 has no HP: Record asks for it first, with Skip');
    hpSh().querySelector('#aceHp').value = '40'; hpSh().querySelector('form').dispatchEvent(new wg.Event('submit', { bubbles: true, cancelable: true })); await sleep(20);
    ok(dataOf(wg).sites[0].machines.find(m => m.id === 'm3').hp === 40 && hpSh() && /Vibration/.test(hpSh().querySelector('h2').textContent), 'Save keeps 40 HP on the machine and goes straight on to the reading (here the WAV sheet: no mic in this test)');
    wg.AceUI.close(); dataOf(wg);
    const m3 = wg.AceStore.machine('m3'); delete m3.hp; wg.AceStore.save(); wg.AceRoute.render();
    click(wg, '.rt-bar [data-act="rec10"]'); await sleep(10);
    ok(!hpSh() || !/Motor HP/.test(hpSh().querySelector('h2').textContent), 'asked once a machine a visit: not again on the next Record');
    wg.AceUI.close(); wg.close();
    // no name on the phone yet: ?go=1 asks it once, as Start route does; an open route resumes and never starts a second one
    const sd2 = seed(); sd2.settings.who = '';
    const wn2 = await open('?go=1', sd2, new Map());
    ok(/Who is walking\?/.test(((wn2.document.querySelector('.ace-sheet h2')) || {}).textContent || '') && !(dataOf(wn2).sites[0].routes || []).length, 'no name on the phone: ?go=1 asks who is walking first');
    wn2.close();
    const sd3 = seed(); sd3.sites[0].routes = [{ id: 'open1', name: 'PM route', started: now - 3600e3, finished: null, by: 'Demo Tech', summary: '', checks: [], items: [{ machineId: 'm1', status: 'OK', readings: {}, photos: [] }], at: 'm2' }];
    const wr3 = await open('?go=1', sd3, new Map());
    ok(dataOf(wr3).sites[0].routes.length === 1 && machineOnScreen(wr3) === 'm2', 'an open route: ?go=1 resumes it where the tech was, no second route');
    wr3.close();
  }

  w.close();
  await sleep(50);
  const real = errors;
  ok(real.length === 0, 'no console errors' + (real.length ? ':\n' + real.join('\n') : ''));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
