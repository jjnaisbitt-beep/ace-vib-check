#!/usr/bin/env node
/* Build a SAMPLE vibration data ZIP from made-up readings, with the app's own export code (app/shared/vib-data.js).
 *   node tools/vib-data-sample.js [out.zip] [--waveform]
 * --waveform adds waveform.csv to each folder (off by default, as in the app; the WAV always holds the whole waveform).
 * The sample: a made-up 1780 RPM motor with unbalance (strong 1x at 29.67 Hz), two spots from the vibration check, one route
 * reading, one phone-mic reading and one old reading with no recording. The ZIP also holds a PM route walked spot by spot
 * (pointsSet, --no-points leaves it out). Nothing here is customer data.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const AceVib = require('../app/route/vib.js');
const D = require('../app/shared/vib-data.js');

const SR = 48000, SEC = 10, RPM = 1780, F1 = RPM / 60, FS_B = AceVib.FS.B;
// Seeded noise, so the sample is the same every time.
let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

// tones: [freq Hz, velocity in/s rms]. Acceleration g rms = v * 2 pi f / 386.09. Samples = g / fsG.
function signal(tones, noiseG, fsG) {
  const n = SR * SEC, x = new Float64Array(n);
  for (const [f, v] of tones) { const gPk = v * 2 * Math.PI * f / 386.09 * Math.SQRT2, ph = rnd() * 6.283; for (let i = 0; i < n; i++) x[i] += gPk * Math.sin(2 * Math.PI * f * i / SR + ph) / fsG; }
  for (let i = 0; i < n; i++) x[i] += noiseG * gauss() / fsG;
  return x;
}
function sampleSet() {
  const t0 = Date.UTC(2026, 11, 20, 17, 30, 0), siteId = 'sample-site', mId = 'sample-motor', blobs = new Map();
  const rec = (key, x, meta) => { blobs.set(key, new Uint8Array(AceVib.toWav(x, SR, Object.assign({ app: 'ace-reliability', v: 2, sr: SR, units: 'sample x fsG = acceleration in g' }, meta)))); return key; };
  const ob = signal([[F1, 0.24], [2 * F1, 0.04], [3 * F1, 0.015], [147.3, 0.01]], 0.01, FS_B);
  const ib = signal([[F1, 0.16], [2 * F1, 0.03]], 0.01, FS_B);
  const rt = signal([[F1, 0.22], [2 * F1, 0.04]], 0.01, AceVib.FS.A);
  const mic = signal([[F1, 0.05], [1200, 0.02]], 0.02, 1);
  const a = AceVib.analyzeAuto(ob, SR, { rpm: RPM, fsG: FS_B }), b = AceVib.analyzeAuto(ib, SR, { rpm: RPM, fsG: FS_B }), c = AceVib.analyzeAuto(rt, SR, { rpm: RPM, fsG: AceVib.FS.A });
  const lim = AceVib.limitsFor({ hp: 25 });
  const k1 = `vibrec:${mId}:ob:${t0}`, k2 = `vibrec:${mId}:ib:${t0 + 60000}`, k3 = `vib:sample-run:${mId}`, k4 = `vibrec:${mId}:ob:${t0 + 120000}`;
  const common = { siteId, machineId: mId, machine: 'SAMPLE Motor 1780 RPM (unbalance)', rpm: RPM, rpmSource: 'record' };
  rec(k1, ob, Object.assign({ kind: 'vib-check', t: t0, spotId: 'ob', spot: 'Motor outboard', mode: 'sensor', fsG: FS_B, scale: 'B', overall: a.overall }, common));
  rec(k2, ib, Object.assign({ kind: 'vib-check', t: t0 + 60000, spotId: 'ib', spot: 'Motor inboard', mode: 'sensor', fsG: FS_B, scale: 'B', overall: b.overall }, common));
  rec(k3, rt, Object.assign({ kind: 'route', t: t0 + 86400000, spotId: 'route', spot: 'Route', mode: 'sensor', fsG: AceVib.FS.A, scale: 'none', overall: c.overall }, common));
  rec(k4, mic, Object.assign({ kind: 'vib-check', t: t0 + 120000, spotId: 'ob', spot: 'Motor outboard', mode: 'mic', fsG: null, scale: 'none', overall: null }, common));
  const lv = r => AceVib.level5(r.overall, r.twoXoverOneX, lim);
  // How the sound came in, as the capture page keeps it (made up: a USB sensor with both channels, voice processing off).
  const input = { label: 'SAMPLE USB sensor', channels: 2, used: 'B', ec: false, ns: false, agc: false, sr: SR, clip: 0 };
  const site = { id: siteId, name: 'SAMPLE Plant (made up)', machines: [{ id: mId, name: 'SAMPLE Motor 1780 RPM (unbalance)', type: 'motor', hp: 25, rpm: RPM,
    spots: [{ id: 'ob', name: 'Motor outboard', dir: 'H', mount: 'magnet', hist: [{ t: t0 - 30 * 864e5, level: 2, mode: 'sensor', val: 0.09 }, { t: t0, level: lv(a), mode: 'sensor', val: a.overall, wav: k1 }, { t: t0 + 120000, level: 2, mode: 'mic', wav: k4 }] },
      { id: 'ib', name: 'Motor inboard', dir: 'V', mount: 'magnet', hist: [{ t: t0 + 60000, level: lv(b), mode: 'sensor', val: b.overall, wav: k2 }] }],
    log: [
      { t: t0 - 30 * 864e5, tool: 'vib', level: 2, text: 'Motor outboard: old reading, no recording.', data: { spot: 'ob', spotName: 'Motor outboard', value: 0.09, unit: 'in/s', mode: 'sensor' } },
      { t: t0, tool: 'vib', level: lv(a), text: 'Motor outboard: strong 1x.', data: { spot: 'ob', spotName: 'Motor outboard', value: a.overall, unit: 'in/s', mode: 'sensor', peakHz: a.peakHz, twoX: a.twoXoverOneX, wav: k1, fsG: FS_B, sr: SR, scale: 'B', rpm: RPM, rpmSource: 'record', input } },
      { t: t0 + 60000, tool: 'vib', level: lv(b), text: 'Motor inboard: strong 1x.', data: { spot: 'ib', spotName: 'Motor inboard', value: b.overall, unit: 'in/s', mode: 'sensor', peakHz: b.peakHz, twoX: b.twoXoverOneX, wav: k2, fsG: FS_B, sr: SR, scale: 'B', rpm: RPM, rpmSource: 'record', input } },
      { t: t0 + 60001, tool: 'vib', level: lv(a), text: 'Whole machine.', data: { summary: true, spots: 2 } },
      { t: t0 + 120000, tool: 'vib', level: 2, text: 'Motor outboard: sounds normal.', data: { spot: 'ob', spotName: 'Motor outboard', value: -1.2, unit: 'dB', vs: 'normal', mode: 'mic', wav: k4, sr: SR } }] }],
    routes: [{ id: 'sample-run', name: 'SAMPLE monthly route', started: t0 + 86400000, finished: t0 + 86400000 + 3600000,
      items: [{ machineId: mId, status: 'WATCH', t: t0 + 86400000, readings: { Vibration: c.overall.toFixed(3) },
        meter: { val: 0.21, unit: 'in/s', tool: 'SAMPLE handheld meter', point: 'Motor outboard H' },
        vib: Object.assign({ file: 'Live, 10 s', wav: k3, scale: 'none', rpmSource: 'record', dir: 'H', mount: 'hand',
          input: { label: 'SAMPLE USB sensor', channels: 1, used: 'A', ec: false, ns: false, agc: false, sr: SR, clip: 0 } }, c) }] }] };
  return { sites: [site], blobs, expect: { ob: a, ib: b, route: c, F1 } };
}

// A PM route walked spot by spot (the per-spot route shape: it.points = [{ spotId, spot, vib, meter }], vib.level5 the stored grade,
// it.vib a copy of the worst graded spot). Two runs a month apart on a made-up 40 HP fan, three spots each, a Betavib-style meter
// reading beside each spot (on the first run the fan bearing has the meter reading only, no recording); on the second run the fan bearing was heard through the phone's own mic (saved, not graded), and the
// drive end recording started before the motor did (graded on the running part only). A made-up standby pump was not running.
// Every overall comes from its recording (AceVib.analyzeAuto) and every grade from the machine's limits (AceVib.level5): nothing typed.
function pointsSet() {
  const t1 = Date.UTC(2026, 10, 20, 16, 0, 0), t2 = t1 + 30 * 864e5, siteId = 'sample-site-2', mId = 'sample-fan', pId = 'sample-standby', blobs = new Map(), RPMF = 1780, F = RPMF / 60;
  const fan = { id: mId, name: 'SAMPLE Fan 40 HP (route by spot)', type: 'belt_fan', hp: 40, rpm: RPMF, spots: [{ id: 'de', name: 'Motor DE' }, { id: 'nde', name: 'Motor NDE' }, { id: 'fan', name: 'Fan bearing' }], log: [] };
  const pump = { id: pId, name: 'SAMPLE Standby pump', type: 'cc_pump', hp: 10, rpm: 3550, log: [] };
  const lim = AceVib.limitsFor(fan), input2 = { label: 'SAMPLE USB sensor', channels: 2, used: 'B', ec: false, ns: false, agc: false, sr: SR, clip: 0 };
  const point = (runId, m, sp, t, x, fsG, extra) => {
    const key = `vib:${runId}:${m.id}:${sp.id}:${t}`, mic = extra && extra.ungraded === 'mic', r = AceVib.analyzeAuto(x, SR, { rpm: m.rpm, fsG });
    const vib = Object.assign({ wav: key, t, sr: SR, fsG, scale: fsG === FS_B ? 'B' : 'none', rpmSource: 'record', input: input2, dir: 'H', mount: 'magnet' }, r,
      { level5: mic || (extra && extra.notRunning) ? 0 : AceVib.level5(r.overall, r.twoXoverOneX, AceVib.limitsFor(m)), limits: AceVib.limitsFor(m).key }, extra || {});
    blobs.set(key, new Uint8Array(AceVib.toWav(x, SR, { app: 'ace-reliability', v: 2, kind: 'route', t, siteId, machineId: m.id, machine: m.name, spotId: sp.id, spot: sp.name,
      mode: 'sensor', sr: SR, fsG, scale: vib.scale, rpm: r.rpm || null, rpmSource: vib.rpmSource, overall: r.overall, units: 'sample x fsG = acceleration in g' })));
    return vib;
  };
  const late = (x, sec) => { for (let i = 0; i < sec * SR; i++) x[i] *= 0.02; return x; };   // the motor started part way into the recording
  const worst = pts => pts.filter(q => q.vib && q.vib.level5 > 0).sort((a, b) => b.vib.level5 - a.vib.level5 || b.vib.overall - a.vib.overall)[0];
  const item = (m, status, t, pts) => { const w = worst(pts); return Object.assign({ machineId: m.id, status, t, points: pts, readings: w ? { Vibration: w.vib.overall.toFixed(3) } : {} }, w ? { vib: Object.assign({}, w.vib), meter: w.meter } : {}); };
  const meter = (v, pt) => ({ val: v, unit: 'in/s', tool: 'SAMPLE handheld meter', point: pt });
  const [de, nde, fb] = fan.spots;
  const run1 = { id: 'sample-run-a', name: 'SAMPLE glass plant route', started: t1, finished: t1 + 3600e3, by: 'Sample Tech', items: [
    item(fan, 'OK', t1 + 60e3, [
      { spotId: 'de', spot: de.name, vib: point('sample-run-a', fan, de, t1 + 60e3, signal([[F, 0.07], [2 * F, 0.012]], 0.004, FS_B), FS_B), meter: meter(0.07, 'Motor DE H') },
      { spotId: 'nde', spot: nde.name, vib: point('sample-run-a', fan, nde, t1 + 120e3, signal([[F, 0.05], [2 * F, 0.01]], 0.004, FS_B), FS_B), meter: meter(0.05, 'Motor NDE H') },
      { spotId: 'fan', spot: fb.name, meter: meter(0.03, 'Fan bearing H') }])] };   // the meter alone at the fan bearing: no sensor recording there
  const pDe = point('sample-run-b', fan, de, t2 + 60e3, late(signal([[F, 0.15], [2 * F, 0.02], [3 * F, 0.008]], 0.004, FS_B), 3), FS_B);
  const pNde = point('sample-run-b', fan, nde, t2 + 120e3, signal([[F, 0.09], [2 * F, 0.015]], 0.004, FS_B), FS_B);
  const pFan = point('sample-run-b', fan, fb, t2 + 180e3, signal([[F, 0.03], [1200, 0.02]], 0.02, AceVib.FS.A), AceVib.FS.A, { ungraded: 'mic', input: { label: 'Phone microphone', channels: 1, used: 'mono', ec: true, ns: true, agc: true, sr: SR, clip: 0 } });
  const pStop = point('sample-run-b', pump, { id: 'main', name: 'Machine' }, t2 + 300e3, signal([[60, 0.002]], 0.0005, FS_B), FS_B, { notRunning: true });
  const fanItem = item(fan, pDe.level5 >= 5 ? 'ALERT' : pDe.level5 >= 3 ? 'WATCH' : 'OK', t2 + 240e3, [
    { spotId: 'de', spot: de.name, vib: pDe, meter: meter(0.16, 'Motor DE H') }, { spotId: 'nde', spot: nde.name, vib: pNde, meter: meter(0.09, 'Motor NDE H') },
    { spotId: 'fan', spot: fb.name, vib: pFan, meter: meter(0.04, 'Fan bearing H') }]);
  const run2 = { id: 'sample-run-b', name: 'SAMPLE glass plant route', started: t2, finished: t2 + 3600e3, by: 'Sample Tech', items: [fanItem,
    { machineId: pId, status: 'NC', ncReason: 'Not running', t: t2 + 300e3, points: [{ spotId: 'main', spot: 'Machine', vib: pStop, meter: null }], readings: {} }] };
  const site = { id: siteId, name: 'SAMPLE Plant 2 (made up)', machines: [fan, pump], routes: [run1, run2] };
  return { sites: [site], blobs, expect: { de: pDe, nde: pNde, fan: pFan, stop: pStop, lim, F } };
}

async function main(out, opts) {
  opts = opts || {};
  const set = sampleSet(), sites = set.sites.slice(), blobs = new Map(set.blobs), expect = set.expect;
  if (opts.points) { const p = pointsSet(); sites.push(...p.sites); p.blobs.forEach((v, k) => blobs.set(k, v)); expect.points = p.expect; }
  const readings = D.collect(sites);
  const z = await D.build(readings, async k => blobs.get(k) || null, { waveformCsv: !!opts.waveformCsv });
  const buf = Buffer.concat(z.parts.map(p => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf); }
  return { z, buf, readings, expect, sites, blobs };
}
module.exports = { sampleSet, pointsSet, main };
if (require.main === module) {
  const args = process.argv.slice(2), out = path.resolve(args.find(a => !a.startsWith('--')) || 'Ace_vibration_data_SAMPLE.zip');
  main(out, { waveformCsv: args.includes('--waveform'), points: !args.includes('--no-points') }).then(({ z, expect }) => {
    console.log(`Saved ${out}: ${z.readings} readings, ${z.recordings} recordings, ${D.mb(z.size)} (${z.size} bytes)`);
    console.log(`Expected: outboard overall ${expect.ob.overall} in/s, inboard ${expect.ib.overall}, route ${expect.route.overall}; 1x = ${expect.F1.toFixed(3)} Hz`);
    if (expect.points) console.log(`Route by spot: DE ${expect.points.de.overall} (${D.WORD[expect.points.de.level5]}, graded on ${expect.points.de.used ? expect.points.de.used.join('-') + ' s' : 'the whole recording'}), NDE ${expect.points.nde.overall} (${D.WORD[expect.points.nde.level5]}), fan bearing not graded (phone mic)`);
  }).catch(e => { console.error(e); process.exit(1); });
}
