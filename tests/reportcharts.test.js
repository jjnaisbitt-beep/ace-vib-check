// Tests for the recorded-data charts on the printed report (app/report + app/shared/vib-charts.js).
// Run: NODE_PATH=path/to/node_modules node tests/reportcharts.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
const AceVib = require('../app/route/vib.js');
const Charts = require('../app/shared/vib-charts.js');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'http://localhost/ace/';
const KEY = 'ace-reliability-v1';
const DAY = 864e5, NOW = Date.now();

class Loader extends ResourceLoader {
  fetch(url) {
    if (!url.startsWith(BASE)) return Promise.resolve(Buffer.from(''));
    const p = path.join(ROOT, decodeURIComponent(new URL(url).pathname.slice('/ace/'.length)));
    if (/\.(png|jpg|webmanifest)$/.test(p)) return Promise.resolve(Buffer.from(''));
    return fs.promises.readFile(p);
  }
}

// Made-up recordings: a sensor reading with a strong 1x line, written the way the pages write them (toWav with meta).
const SR = 8000;
function tone(parts, secs, fsG) {
  const n = SR * secs, x = new Float64Array(n);
  for (let i = 0; i < n; i++) { const t = i / SR; let v = 0; parts.forEach(([f, ips]) => { v += ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * t); }); x[i] = v / fsG + 1e-4 * Math.sin(i * 1.7); }
  return x;
}
function wav(x, meta) { return AceVib.toWav(x, SR, meta); }
const sensorRec = (meta) => wav(tone([[29.67, 0.3], [59.3, 0.04]], 3, 115.6), Object.assign({ app: 'ace-reliability', v: 2, kind: 'vib-check', mode: 'sensor', sr: SR, fsG: 115.6, scale: 'A', rpm: 1780 }, meta || {}));
const micRec = () => { const x = new Float64Array(SR * 2); for (let i = 0; i < x.length; i++) x[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / SR) + 0.01 * Math.sin(i * 0.37); return wav(x, { app: 'ace-reliability', v: 2, kind: 'vib-check', mode: 'mic', sr: SR, fsG: null, scale: 'none' }); };
const BLOBS = {
  'vibrec:m-unb:de:1': sensorRec(), 'vibrec:m-good:de:1': sensorRec({ rpm: 1780 }), 'vibrec:m-mic:main:1': micRec(),
  'vibrec:m-none:main:1': wav(tone([[59.5, 0.1]], 2, 115.6), null), 'vib:run1:m-unb': sensorRec({ kind: 'route' }), 'vib:run1:m-good': sensorRec({ kind: 'route' }),
  'vibrec:bad:1': new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer
};

function data() {
  const T = NOW - DAY;
  return {
    v: 1, current: { site: 'plant' }, settings: { who: 'Pat Tech' },
    sites: [{
      id: 'plant', name: 'Sample Plant', customer: 'Made-up Co.',
      machines: [
        { id: 'm-unb', name: 'Fan motor', type: 'motor', hp: 30, rpm: 1780,
          spots: [{ id: 'de', name: 'Motor drive end', hist: [{ t: T - 30 * DAY, level: 1, mode: 'sensor', val: 0.03 }, { t: T, level: 5, mode: 'sensor', val: 0.3, wav: 'vibrec:m-unb:de:1' }], last: { t: T, level: 5, mode: 'sensor', val: 0.3 } }],
          log: [{ t: T, tool: 'vib', level: 5, text: '91% of the shaking is at running speed (29.7 Hz).', data: { spot: 'de', spotName: 'Motor drive end', mode: 'sensor', value: 0.3, wav: 'vibrec:m-unb:de:1', fsG: 115.6, sr: SR, scale: 'A', rpm: 1780, rpmSource: 'record' } }] },
        { id: 'm-nowav', name: 'Pump without recording', type: 'cc_pump',
          spots: [{ id: 'main', name: 'Pump', hist: [{ t: T, level: 4, mode: 'sensor', val: 0.2 }], last: { t: T, level: 4, mode: 'sensor', val: 0.2 } }],
          log: [{ t: T, tool: 'vib', level: 4, text: 'High reading.', data: { spot: 'main', mode: 'sensor', value: 0.2 } }] },
        { id: 'm-mic', name: 'Gearbox heard by phone', type: 'gear',
          spots: [{ id: 'main', name: 'Gearbox', hist: [{ t: T, level: 3, mode: 'mic', wav: 'vibrec:m-mic:main:1' }], last: { t: T, level: 3, mode: 'mic' } }],
          log: [{ t: T, tool: 'vib', level: 3, text: 'Louder than normal.', data: { spot: 'main', mode: 'mic', value: 6, wav: 'vibrec:m-mic:main:1', fsG: null, sr: SR, scale: 'none' } }] },
        { id: 'm-none', name: 'Blower one channel', type: 'dd_fan',
          log: [{ t: T, tool: 'vib', level: 4, text: 'High 2x.', data: { spot: 'main', spotName: 'Blower', mode: 'sensor', value: 0.15, wav: 'vibrec:m-none:main:1', fsG: 115.6, sr: SR, scale: 'none' } }] },
        { id: 'm-missing', name: 'Conveyor missing file', type: 'motor',
          spots: [{ id: 'a', name: 'Motor', hist: [{ t: T, level: 5, mode: 'sensor', val: 0.4, wav: 'vibrec:gone:1' }] }, { id: 'b', name: 'Gear', hist: [{ t: T, level: 4, mode: 'sensor', val: 0.2, wav: 'vibrec:bad:1' }] }],
          log: [{ t: T, tool: 'vib', level: 5, text: 'Very high.', data: { spot: 'a', mode: 'sensor', value: 0.4 } }] },
        { id: 'm-good', name: 'Supply fan', type: 'dd_fan', rpm: 1780,
          spots: [{ id: 'de', name: 'Fan bearing', hist: [{ t: T, level: 1, mode: 'sensor', val: 0.02, wav: 'vibrec:m-good:de:1' }], last: { t: T, level: 1, mode: 'sensor', val: 0.02 } }],
          log: [{ t: T, tool: 'vib', level: 1, text: 'Strong 2x points to misalignment (should not print)', data: { spot: 'de', mode: 'sensor', value: 0.02, wav: 'vibrec:m-good:de:1', fsG: 115.6, scale: 'A' } }] },
        { id: 'm-old', name: 'Old record pump', type: 'cc_pump', spots: [{ id: 'main', name: 'Motor', last: { t: T, level: 2, mode: 'sensor', val: 0.05 } }],
          log: [{ t: T, tool: 'vib', level: 2, text: 'Possible looseness (should not print)', data: { overall: 0.05 } }] }
      ],
      routes: [{ id: 'r1', name: 'Monthly walk', runs: [{ id: 'run1', name: 'Monthly walk', started: NOW - 2 * DAY, finished: NOW - 2 * DAY + 3600e3,
        items: [
          { machineId: 'm-unb', status: 'ALERT', notes: 'Shaking.', t: NOW - 2 * DAY, vib: { overall: 0.3, peakHz: 29.7, fsG: 115.6, sr: SR, scale: 'A', rpm: 1780, wav: 'vib:run1:m-unb' } },
          { machineId: 'm-good', status: 'OK', notes: 'Belt could be misaligned later (should not print)', t: NOW - 2 * DAY, vib: { overall: 0.02, fsG: 115.6, sr: SR, scale: 'A', wav: 'vib:run1:m-good' } },
          { machineId: 'm-old', status: 'WATCH', notes: 'Warm.', t: NOW - 2 * DAY }
        ] }] }]
    }]
  };
}

let failures = 0, passes = 0;
function ok(cond, msg) { if (cond) { passes++; console.log('  ok  ' + msg); } else { failures++; console.log('  FAIL ' + msg); } }

async function open(query, opts) {
  opts = opts || {};
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', e => errors.push(String(e && e.stack || e)));
  vc.on('jsdomError', e => {
    if (/Could not parse CSS/.test(e.message) && /@bottom-right/.test(String(e.detail || ''))) return;
    if (!/Could not load img|Not implemented: (navigation|window\.print)/.test(e.message)) errors.push('jsdom: ' + e.message);
  });
  const html = fs.readFileSync(path.join(ROOT, 'app/report/index.html'), 'utf8');
  const blobs = opts.blobs || BLOBS;
  const dom = new JSDOM(html, {
    url: BASE + 'app/report/index.html' + (query || ''), runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem(KEY, JSON.stringify(opts.data || data()));
      if (opts.cap != null) {   // a cap on the pixels of canvases still holding memory, as iPhone Safari has (a 0 x 0 canvas holds none)
        const live = new Set(), real = w.HTMLCanvasElement.prototype.getContext; w.__peak = 0; w.__refused = 0;
        w.HTMLCanvasElement.prototype.getContext = function (...a) { live.add(this); let px = 0; live.forEach(c => { px += c.width * c.height; });
          if (px > opts.cap) { w.__refused++; return null; } w.__peak = Math.max(w.__peak, px); return real.apply(this, a); };
      }
      w.URL.createObjectURL = () => 'blob:fake'; w.URL.revokeObjectURL = () => {};
      let real;
      Object.defineProperty(w, 'AceStore', { configurable: true, get: () => real, set: v => {
        real = v; v.blobs = { get: k => Promise.resolve(blobs[k] ? new w.Blob([blobs[k]], { type: 'audio/wav' }) : undefined), put: () => Promise.resolve(), del: () => Promise.resolve() };
      } });
    }
  });
  await new Promise(r => dom.window.addEventListener('load', r));
  await new Promise(r => setTimeout(r, 20));
  await dom.window.AceReportPage.charts();
  return { dom, w: dom.window, d: dom.window.document, errors };
}
const txt = el => el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
const card = (d, name) => [...d.querySelectorAll('#detailSec .rp-m')].find(c => txt(c.querySelector('h3')) === name);

(async () => {
  console.log('Chart library');
  {
    const { createCanvas } = require('canvas');
    const x = new Float64Array(SR * 4); const f = 29.67, ips = 0.25;
    for (let i = 0; i < x.length; i++) x[i] = ips * Math.SQRT2 * 2 * Math.PI * f / 386.09 * Math.sin(2 * Math.PI * f * i / SR) / 115.6;
    const sp = Charts.velSpectrum(x, SR, 115.6); let k = 1; for (let j = 1; j <= sp.n; j++) if (sp.v[j] > sp.v[k]) k = j;
    ok(Math.abs(k * sp.df - f) < 1 && Math.abs(sp.v[k] - ips) / ips < 0.05, `velocity spectrum puts ${ips} in/s rms at ${f} Hz (got ${sp.v[k].toFixed(3)} at ${(k * sp.df).toFixed(1)} Hz)`);
    ok(sp.fmax === 1000 && sp.n * sp.df <= 1000, 'sensor spectrum runs to 1000 Hz');
    const c = createCanvas(300, 200), g = c.getContext('2d');
    const s = Charts.spectrum(g, 300, 200, x, SR, 115.6, { rpm: 1780 });
    ok(s.units === 'in/s rms' && s.peaks[0] && s.peaks[0].order === 1, 'sensor spectrum is in/s rms and its biggest peak is marked 1x');
    ok(Charts.spectrum(g, 300, 200, x, SR, null).units === 'dB', 'phone mic spectrum (fsG null) draws in dB');
    // C13: a peak on 1x is labelled with the running-speed value, not the line it landed on; lines are about 0.2 Hz apart (A4).
    const x2 = new Float64Array(SR * 10); for (let i = 0; i < x2.length; i++) x2[i] = 0.25 * Math.SQRT2 * 2 * Math.PI * 29.5 / 386.09 * Math.sin(2 * Math.PI * 29.5 * i / SR) / 115.6;
    const s2 = Charts.spectrum(g, 300, 200, x2, SR, 115.6, { rpm: 1782 });
    ok(s2.peaks[0].order === 1 && s2.peaks[0].label === '29.7 Hz (1x)', '1x label shows running speed (29.7 Hz), not the nearest line: ' + s2.peaks[0].label);
    ok(Charts.velSpectrum(x2, SR, 115.6).df <= 0.25 && Charts.flatN(480000, 48000) === 1 << 18 && Charts.flatN(16000 * 10, 16000) === 1 << 17 && Charts.flatN(4000, 48000) === 2048, 'flat-top lines about 0.2 Hz apart, never longer than the recording');
    const s3 = Charts.spectrum(g, 300, 200, x2, SR, 115.6, {}); ok(s3.peaks[0].label === '29.5 Hz', 'no running speed: the peak keeps its own frequency: ' + s3.peaks[0].label);
    const wv = Charts.waveform(g, 300, 200, x, SR, 115.6, { rpm: 1780 });
    ok(Math.abs(wv.peak - ips * Math.SQRT2 * 2 * Math.PI * f / 386.09) < 0.01, 'waveform is acceleration in g (peak ' + wv.peak.toFixed(3) + ' g)');
    const tf = Charts.timeFreq(g, 300, 200, x, SR, 115.6, {});
    ok(tf.cols > 10 && tf.fTop === 500 && !tf.mic, 'time-frequency for the sensor, speed unknown: 0 to 500 Hz, ' + tf.cols + ' columns');
    ok(Charts.timeFreq(g, 300, 200, x, SR, 115.6, { rpm: 3600 }).fTop === 900 && Charts.timeFreq(g, 300, 200, x, SR, 115.6, { fmax: 1000 }).fTop === 1000, 'time-frequency follows running speed (3600 RPM: 900 Hz) and takes fmax');
    ok(s.fTop === 450 && Charts.spectrum(g, 300, 200, x, SR, 115.6, {}).fTop === 500, 'sensor spectrum chart: about 15x running speed (1780 RPM: 450 Hz), 500 Hz when unknown');
    ok([Charts.viewTop(1780), Charts.viewTop(3600), Charts.viewTop(null), Charts.viewTop(300), Charts.viewTop(7200)].join() === '450,900,500,200,1000', 'viewTop: 15x running speed, 200 to 1000 Hz');
    const only = Charts.render(x, SR, { fsG: 115.6, rpm: 1780, W: 300, H: 150, only: ['spec'], mk: (w, h) => createCanvas(w, h) });
    ok(/^data:image\/png/.test(only.spec) && !only.wave && !only.tf && only.info.spec.units === 'in/s rms', 'render with only: [\'spec\'] draws just the spectrum (the card\'s small chart)');
    const cm = [0, 0.62, 1].map(Charts.colorMap);
    ok(cm[0].every(v => v < 30) && cm[1][0] === 255 && cm[1][1] < 60 && cm[2].every(v => v === 255), 'colour map runs dark to red to white');
  }

  console.log('Site report charts');
  {
    const { d, errors } = await open('?site=plant');
    const det = d.getElementById('detailSec');
    const unb = card(d, 'Fan motor');
    const imgs = unb ? unb.querySelectorAll('.rp-vc img') : [];
    ok(unb && unb.querySelectorAll('.rp-vc').length === 2 && /PM route, Monthly walk/.test(txt(unb.querySelectorAll('.rp-vc')[1])), 'latest spot reading and latest route reading each get a small spectrum, newest first');
    ok(imgs.length === 2 && [...imgs].every(i => /^data:image\/png;base64,/.test(i.getAttribute('src')) && /Spectrum in in\/s rms/.test(i.alt)), 'the card has one small spectrum per reading, no waveform or time-frequency (data URLs that print)');
    ok(unb && unb.querySelector('.rp-sps .rp-vc.rp-sp[data-kind="spec"] .rp-vc-row.one'), 'small spectra sit in the card\'s spectrum grid');
    const cap = unb ? txt(unb.querySelector('.rp-vc figcaption')) : '';
    ok(/Motor drive end/.test(cap) && /0\.300 in\/s rms/.test(cap) && !/not confirmed/.test(cap), 'small caption: spot, date, overall: ' + cap);
    ok(det && /The small charts show how much vibration each spot's latest reading has at each frequency/.test(txt(det)) && !/Recorded data, left to right|10 to 1000 Hz/.test(txt(det)), 'detail section explains the small spectra once, with no units note (that is in the appendix)');
    // Every reading's full row (waveform, spectrum, time-frequency) is in the appendix, flagged machines too.
    const dsAll = d.getElementById('dataSec'), unbRows = dsAll ? [...dsAll.querySelectorAll('.rp-vc')].filter(f => /^Fan motor/.test(txt(f.querySelector('figcaption')))) : [];
    const rowImgs = unbRows[0] ? unbRows[0].querySelectorAll('img') : [];
    ok(unbRows.length === 2 && rowImgs.length === 3 && /Waveform/.test(rowImgs[0].alt) && /Spectrum in in\/s rms/.test(rowImgs[1].alt) && /Time-frequency/.test(rowImgs[2].alt), 'appendix: the flagged machine\'s readings with waveform, spectrum, time-frequency in order');
    const acap = unbRows[0] ? txt(unbRows[0].querySelector('figcaption')) : '';
    ok(/Motor drive end/.test(acap) && /0\.300 in\/s rms overall/.test(acap) && /8 kHz/.test(acap), 'appendix caption: machine, spot, date, overall, sample rate: ' + acap);
    ok(dsAll && /Recorded data, left to right/.test(txt(dsAll)), 'appendix explains the three charts');
    const nowav = card(d, 'Pump without recording');
    ok(nowav && !nowav.querySelector('.rp-vc') && !nowav.querySelector('.rp-vcs'), 'machine without a recording has no charts and no empty block');
    const mic = card(d, 'Gearbox heard by phone');
    const micFig = mic && mic.querySelector('.rp-vc');
    ok(micFig && micFig.dataset.mode === 'mic' && /Spectrum in dB/.test(micFig.querySelectorAll('img')[0].alt) && /Phone mic \(sound, not vibration\)/.test(txt(micFig)), 'phone mic recording draws in dB and says it is sound');
    const none = card(d, 'Blower one channel');
    ok(none && /sensor scale not confirmed/.test(txt(none.querySelector('figcaption'))), 'scale none says "sensor scale not confirmed" (recording from a log entry only)');
    const miss = card(d, 'Conveyor missing file');
    ok(miss && !miss.querySelector('.rp-vc') && !/Loading the recording/.test(txt(miss)), 'missing and unreadable recordings are left out cleanly');
    ok(!/Loading the recording/.test(txt(d.getElementById('report'))), 'no loading placeholders left');
    // GOOD / OKAY: appendix only, no causes
    const ds = d.getElementById('dataSec');
    const calmRows = ds ? [...ds.querySelectorAll('.rp-vc')].filter(f => /^Supply fan/.test(txt(f.querySelector('figcaption')))) : [];
    ok(ds && !ds.classList.contains('pb') && /Data for every reading/.test(txt(ds)) && calmRows.length === 2, 'GOOD machine data goes to the appendix (spot and route readings)');
    const capsT = ds ? [...ds.querySelectorAll('figcaption')].map(txt).join(' ') : '';
    ok(/Supply fan · Fan bearing/.test(capsT) && !/misalign|should not print|CALL ACE|GOOD|OKAY|looseness|FIX SOON|WATCH IT/i.test(capsT) && !/misalign|should not print|looseness/i.test(txt(ds)), 'appendix captions are calm: no causes, no levels');
    ok(ds && ds.querySelector('#limTable') && /Limits behind the grades/.test(txt(ds)), 'appendix starts with the limits behind the grades');
    ok(!/should not print/.test(txt(d.getElementById('report'))), 'no GOOD/OKAY cause text anywhere');
    ok(!det.textContent.includes('Supply fan') && !det.textContent.includes('Old record pump'), 'calm machines get no charts in the attention section');
    ok(d.querySelector('#report .rp-sec:last-of-type') === ds, 'appendix is at the end');
    const nums = [...d.querySelectorAll('#report .rp-sec:not([hidden]) h2 .n')].map(txt);
    ok(nums.join(',') === nums.map((_, i) => i + 1).join(','), 'sections numbered in order: ' + nums.join(','));
    ok(d.getElementById('chartStatus').hidden, 'drawing status hidden when done');
    const css = [...d.querySelectorAll('style')].map(s => s.textContent).join('');
    ok(/@media print \{[^@]*\.rp-vc\b[^}]*break-inside: avoid/.test(css), 'chart rows do not split across printed pages');
    ok(!errors.length, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  }

  console.log('Old records with no recording fields');
  {
    const dd = data();
    dd.sites[0].machines.forEach(m => { (m.spots || []).forEach(s => { (s.hist || []).forEach(p => { delete p.wav; }); }); (m.log || []).forEach(e => { if (e.data) delete e.data.wav; }); });
    dd.sites[0].routes[0].runs[0].items.forEach(it => { if (it.vib) delete it.vib.wav; });
    const { d, errors } = await open('?site=plant', { data: dd });
    const ds0 = d.getElementById('dataSec');
    ok(d.querySelectorAll('#report .rp-vc').length === 0 && !/Recorded data/.test(txt(d.getElementById('report'))) && (!ds0 || (ds0.querySelector('#limTable') && !ds0.querySelector('figure'))) && (!ds0 || !ds0.querySelector('#noRec') || /No recording kept on this phone/.test(txt(ds0.querySelector('#noRec')))), 'no charts and no chart key; the appendix keeps the limits and names the readings with no recording (Build 3.1.3)');
    ok(d.querySelectorAll('#condTable tbody tr').length === 7, 'every machine still listed');
    ok(!errors.length, 'old records: no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    const r = await open('?site=plant&run=run1', { data: dd });
    ok(r.d.querySelectorAll('#runTable tbody tr').length === 3 && !r.d.querySelector('.rp-vc') && !r.errors.length, 'old route run renders without charts');
  }

  console.log('Route run report charts');
  {
    const { d, errors } = await open('?site=plant&run=run1');
    const det = d.getElementById('detailSec'), cards = [...det.querySelectorAll('.rp-m')];
    const unb = cards.find(c => /Fan motor/.test(txt(c.querySelector('h3'))));
    ok(unb && unb.querySelectorAll('.rp-vc img').length === 1 && /PM route reading/.test(txt(unb.querySelector('figcaption'))), 'flagged route item with a recording gets one small spectrum');
    const watch = cards.find(c => /Old record pump/.test(txt(c.querySelector('h3'))));
    ok(watch && !watch.querySelector('.rp-vc'), 'route item without a recording has none');
    const ds = d.getElementById('dataSec');
    ok(ds && [...ds.querySelectorAll('.rp-vc')].some(f => /Supply fan/.test(txt(f))) && [...ds.querySelectorAll('.rp-vc')].some(f => /Fan motor/.test(txt(f)) && f.querySelectorAll('img').length === 3) && !/misalign|should not print/i.test(txt(ds)), 'every route reading with a recording is in the appendix (flagged and GOOD), no note text');
    ok(!errors.length, 'run: no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  }

  console.log('Machine report charts');
  {
    const a = await open('?m=m-unb');
    const fs1 = a.d.querySelectorAll('#report .rp-vc');
    const ads = a.d.getElementById('dataSec');
    ok(fs1.length === 4 && ads && ads.querySelectorAll('.rp-vc').length === 2, 'CALL ACE machine: small spectra in Findings, full rows in the appendix (' + fs1.length + ')');
    ok(fs1[0].closest('.rp-sec') && /Findings/.test(txt(fs1[0].closest('.rp-sec').querySelector('h2'))) && fs1[0].querySelectorAll('img').length === 1, 'small spectra sit in Findings');
    const g = await open('?m=m-good');
    const ds = g.d.getElementById('dataSec');
    ok(ds && ds.querySelectorAll('.rp-vc').length === 2 && !g.d.getElementById('detailSec') && !/misalign|should not print/i.test(txt(g.d.getElementById('report'))), 'GOOD machine: appendix only, calm');
    const o = await open('?m=m-old');
    ok(!o.d.querySelector('.rp-vc') && !(o.d.getElementById('dataSec') && o.d.getElementById('dataSec').querySelector('figure')), 'machine with old records: no charts');
    ok(!a.errors.length && !g.errors.length && !o.errors.length, 'machine reports: no console errors');
  }

  console.log('Many machines: a cap, and a note');
  {
    const dd = data(), base = dd.sites[0].machines[0];
    dd.sites[0].machines = Array.from({ length: 20 }, (_, i) => Object.assign(JSON.parse(JSON.stringify(base)), { id: 'mm' + i, name: 'Motor ' + (i + 1) }));
    dd.sites[0].routes = [];
    const t0 = Date.now();
    const { d, errors } = await open('?site=plant', { data: dd });
    ok(d.querySelectorAll('#detailSec .rp-vc').length === 18 && /Charts for 2 more readings were left out/.test(txt(d.getElementById('detailSec'))), 'small spectra capped at 18 with a note for the rest');
    ok(d.querySelectorAll('#dataSec .rp-vc').length === 20, 'every machine\'s full row in the appendix (under its cap of 24)');
    ok(Date.now() - t0 < 120000, 'drew 18 small spectra and 20 chart rows in ' + (Date.now() - t0) + ' ms');
    ok(!errors.length, 'cap: no console errors');
  }

  console.log('Switching report while charts draw');
  {
    const { d, w, errors } = await open('?m=m-unb');
    w.AceReportPage.render(); w.AceReportPage.render();
    await w.AceReportPage.charts();
    ok(d.querySelectorAll('#report .rp-vc img').length === 8 && !/Loading the recording/.test(txt(d.getElementById('report'))), 'drawing again replaces the charts cleanly');
    ok(!errors.length, 'redraw: no console errors');
  }

  console.log('Print waits for the charts');
  {
    const { d, w, errors } = await open('?site=plant');
    const pb = d.getElementById('print');
    ok(!pb.disabled && pb.textContent === 'Print or save as PDF', 'Print is on once every chart is drawn');
    let printed = 0; w.print = () => { printed++; };
    w.AceReportPage.render();
    ok(pb.disabled && pb.textContent === 'Drawing charts...' && pb.getAttribute('aria-busy') === 'true', 'Print is off and says "Drawing charts..." while the charts draw');
    pb.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise(r => setTimeout(r, 0));
    ok(printed === 0, 'a tap while drawing does not print');
    await w.AceReportPage.charts();
    ok(!pb.disabled && pb.textContent === 'Print or save as PDF' && !d.querySelector('#report .rp-vc-wait'), 'Print comes back when the last chart is drawn, with no loading boxes left');
    pb.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise(r => setTimeout(r, 10));
    ok(printed === 1, 'then Print prints');
    const dd = data(); dd.sites[0].machines.forEach(m => (m.log || []).forEach(e => { if (e.data) delete e.data.wav; })); dd.sites[0].machines.forEach(m => (m.spots || []).forEach(sp => (sp.hist || []).forEach(h => delete h.wav)));
    dd.sites[0].routes[0].runs[0].items.forEach(it => { if (it.vib) delete it.vib.wav; });
    const o = await open('?site=plant', { data: dd });
    ok(!o.d.getElementById('print').disabled, 'with no charts to draw Print is on straight away');
    ok(!errors.length && !o.errors.length, 'print wait: no console errors');
  }

  console.log('Download the data from the report');
  {
    const zlib = require('zlib');
    function readZip(buf) {
      const e = buf.length - 22, n = buf.readUInt16LE(e + 10), files = new Map(); let o = buf.readUInt32LE(e + 16);
      for (let i = 0; i < n; i++) {
        const method = buf.readUInt16LE(o + 10), crc = buf.readUInt32LE(o + 16), csize = buf.readUInt32LE(o + 20), nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), lo = buf.readUInt32LE(o + 42);
        const name = buf.slice(o + 46, o + 46 + nl).toString('utf8'), start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), raw = buf.slice(start, start + csize);
        const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
        if (zlib.crc32 && zlib.crc32(data) !== crc) throw new Error('bad CRC for ' + name);
        files.set(name, data); o += 46 + nl + el + cl;
      }
      return files;
    }
    // readings.csv rows (cells may be quoted: "20 to 400 HP, rigid ..."). Column 11 (index 10) is the folder.
    const cells = l => { const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o.slice(0, 11); };
    const rows = f => f.get('readings.csv').toString('utf8').replace(/^\ufeff/, '').trim().split(/\r\n/).slice(1).map(cells);
    async function download(query, opts) {
      opts = opts || {};
      const r = await open(query);
      const { w, d } = r, saved = [];
      w.URL.createObjectURL = b => { if (opts.refuse) throw new Error('blocked'); saved.push({ blob: b }); return 'blob:fake'; };
      w.HTMLAnchorElement.prototype.click = function () { if (this.download && saved.length) saved[saved.length - 1].name = this.download; };
      const btn = d.getElementById('data');
      r.visible = !btn.hidden && btn.closest('.rp-tools') === d.getElementById('print').closest('.rp-tools');
      if (btn.hidden) return r;
      btn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      await new Promise(x => setTimeout(x, 20));
      r.intro = txt(d.getElementById('dSay')); r.wave = d.getElementById('dWave');
      r.waveOff = !!r.wave && !r.wave.checked;
      if (opts.wave && r.wave) { r.wave.checked = true; r.wave.dispatchEvent(new w.Event('change')); }
      for (let i = 0; i < 50 && r.wave && !/About/.test(txt(d.getElementById('dSize'))); i++) await new Promise(x => setTimeout(x, 20));
      r.size = txt(d.getElementById('dSize'));
      d.getElementById('dMake').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      for (let i = 0; i < 400 && !d.getElementById('dSave'); i++) await new Promise(x => setTimeout(x, 25));
      r.ready = txt(d.getElementById('dSay'));
      d.getElementById('dSave').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      await new Promise(x => setTimeout(x, 10));
      r.after = txt(d.getElementById('dSay'));
      r.saved = saved;
      if (saved[0]) { const b = saved[0].blob; r.zip = readZip(Buffer.from(b.arrayBuffer ? await b.arrayBuffer() : require('jsdom/lib/jsdom/living/generated/utils').implForWrapper(b)._buffer)); r.name = saved[0].name; }
      return r;
    }
    const site = await download('?site=plant');
    ok(site.visible, 'Download the data sits beside Print and Share');
    ok(/every vibration reading at Sample Plant/.test(site.intro) && site.waveOff, 'the sheet says what the ZIP holds; the waveform spreadsheet is off: ' + site.intro);
    ok(/The recording \(WAV\) always holds the whole waveform\. About [\d.]+ (KB|MB)\./.test(site.size), 'expected size shown before building: ' + site.size);
    const want = site.w.AceReportPage.dataScope().list;
    const sr = site.zip ? rows(site.zip) : [];
    ok(site.zip && sr.length === want.length && want.length >= 8, `site ZIP lists every reading at the site (${sr.length} of ${want.length})`);
    const dirs = sr.map(x => x[x.length - 1]).filter(Boolean);
    ok(dirs.length === 6 && dirs.every(dd => site.zip.has(dd + 'recording.wav') && site.zip.has(dd + 'spectrum.csv') && site.zip.has(dd + 'reading.json') && !site.zip.has(dd + 'waveform.csv')),
      'a folder per readable recording (missing and broken ones left out), no waveform.csv: ' + dirs.length);
    ok(/^Ace_vibration_data_Sample_Plant_\d{4}-\d\d-\d\d\.zip$/.test(site.name) && /Data sent to your downloads/.test(site.after) && /^Did the file save\? You can clear the 6 recordings in it/.test(txt(site.d.getElementById('kAsk'))), 'saved as ' + site.name + ', then asks before clearing anything');

    const run = await download('?site=plant&run=run1', { wave: true });
    const rr = run.zip ? rows(run.zip) : [];
    ok(/the readings from this route run: 2 readings, 2 recordings/.test(run.intro), 'route run report: the run\'s readings: ' + run.intro);
    ok(/Adds waveform\.csv .* About [\d.]+ MB\./.test(run.size), 'ticking the box shows the bigger size: ' + run.size);
    ok(rr.length === 2 && rr.every(x => x[2] === 'Route'), 'run ZIP holds only that run\'s two readings');
    ok(rr.every(x => run.zip.has(x[x.length - 1] + 'waveform.csv')), 'ticked: waveform.csv in each folder');
    ok(/^Ace_vibration_data_Sample_Plant_Monthly_walk_/.test(run.name || ''), 'run file name: ' + run.name);

    const mach = await download('?m=m-unb');
    const mr = mach.zip ? rows(mach.zip) : [];
    ok(mr.length === 3 && mr.every(x => x[1] === 'Fan motor') && mr.filter(x => x[x.length - 1]).length === 2, 'machine report ZIP holds that machine\'s readings only (spot history and route): ' + mr.length);

    // One machine at a time (a whole site's ZIP can be too big to send from a phone): each machine with readings has its own row and size.
    {
      const r = await open('?site=plant');
      const { w, d } = r, saved = [];
      w.URL.createObjectURL = b => { saved.push({ blob: b }); return 'blob:fake'; };
      w.HTMLAnchorElement.prototype.click = function () { if (this.download && saved.length) saved[saved.length - 1].name = this.download; };
      d.getElementById('data').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await new Promise(x => setTimeout(x, 20));
      const rowsOne = [...d.querySelectorAll('#dOneList [data-one]')], groups = {};
      w.AceReportPage.dataScope().list.forEach(x => { groups[x.machine] = (groups[x.machine] || 0) + 1; });
      ok(/Make one file for the whole site/.test(txt(d.getElementById('dMake'))) && /Or one machine at a time/.test(txt(d.getElementById('dOne'))) && rowsOne.length === Object.keys(groups).length && rowsOne.length >= 4,
        'site report download: the whole site, or one machine at a time (' + rowsOne.length + ' machines)');
      for (let i = 0; i < 100 && !/about [\d.]+ (KB|MB)/.test(txt(rowsOne[0])); i++) await new Promise(x => setTimeout(x, 20));
      const fan = rowsOne.find(b => /Fan motor/.test(b.textContent));
      ok(fan && /\d+ readings?, \d+ recordings?, about [\d.]+ (KB|MB)/.test(txt(fan)), 'each machine shows its readings, recordings and size: ' + (fan && txt(fan)));
      fan.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      for (let i = 0; i < 400 && !d.getElementById('dSave'); i++) await new Promise(x => setTimeout(x, 25));
      d.getElementById('dSave').dispatchEvent(new w.MouseEvent('click', { bubbles: true })); await new Promise(x => setTimeout(x, 10));
      const b = saved[0] && saved[0].blob, z = b ? readZip(Buffer.from(b.arrayBuffer ? await b.arrayBuffer() : require('jsdom/lib/jsdom/living/generated/utils').implForWrapper(b)._buffer)) : null, zr = z ? rows(z) : [];
      ok(zr.length === groups['Fan motor'] && zr.every(x => x[1] === 'Fan motor') && /^Ace_vibration_data_Sample_Plant_Fan_motor_\d{4}-\d\d-\d\d\.zip$/.test(saved[0].name || ''), 'one machine\'s file holds only that machine\'s readings, named for it: ' + (saved[0] && saved[0].name) + ', ' + zr.length + ' rows');
      ok(!r.errors.length, 'one machine at a time: no console errors ' + r.errors.join(' | '));
      const mach1 = await open('?m=m-unb'); mach1.d.getElementById('data').dispatchEvent(new mach1.w.MouseEvent('click', { bubbles: true })); await new Promise(x => setTimeout(x, 20));
      ok(!mach1.d.getElementById('dOne') && /Make the file/.test(txt(mach1.d.getElementById('dMake'))), 'a machine report keeps its single file');
    }

    const refused = await download('?site=plant', { refuse: true });
    ok(!refused.saved.length && /would not save the file\. Open Ace Reliability in Safari or Chrome/.test(refused.after) && refused.d.getElementById('dSave'), 'a refused save says so plainly and leaves Save to try again');
    ok(![...refused.d.querySelectorAll('.ace-toast')].some(t => /Data (saved|sent)/.test(t.textContent)) && !refused.d.getElementById('kAsk'), 'no "saved" toast when the save was refused');

    const gone = await open('?site=nowhere');
    ok(gone.d.getElementById('data').hidden, 'no Download the data on a "not found" page');
    ok(![site, run, mach, refused, gone].some(x => x.errors.length), 'download: no console errors' + [site, run, mach, refused, gone].map(x => x.errors.join(' | ')).join(''));
  }

  console.log('Canvas memory (Build 3.1.3: iPhone Safari drew 11 of 18 appendix charts)');
  {
    // A cap of about two appendix rows of pictures: every canvas is emptied once its picture is taken, so all charts still draw.
    const q = await open('?site=plant', { cap: 2 * 3 * 600 * 300 });
    const figs = [...q.d.querySelectorAll('#report figure[data-vrec]')], none = figs.filter(f => f.dataset.none);
    ok(figs.length >= 5 && none.every(f => f.dataset.none !== 'draw') && q.w.__refused === 0, `under a canvas memory cap every chart draws (${figs.length - none.length} drawn, peak ${q.w.__peak} px, none refused)`);
    ok(q.w.__peak <= 3 * 600 * 300, 'no more than one reading\'s canvases hold memory at a time');
    // A phone that can't draw at all: the appendix says the phone could not draw it, not that the recording is missing.
    const z = await open('?site=plant', { cap: 300 * 150 });   // room for the page's first check only
    const zf = [...z.d.querySelectorAll('#dataSec figure[data-none]')];
    ok(zf.length >= 3 && zf.filter(f => f.dataset.none === 'draw').every(f => /could not draw it/.test(f.textContent) && f.dataset.err) && zf.some(f => f.dataset.none === 'draw'), 'a chart the phone could not draw says so, after its retries: ' + zf.map(f => f.dataset.none).join(','));
    ok(zf.some(f => f.dataset.none === 'missing' && /was not found/.test(f.textContent)) && zf.some(f => f.dataset.none === 'unreadable' && /could not be read/.test(f.textContent)), 'a missing recording and a broken one keep their own notes');
    ok(![q, z].some(x => x.errors.length), 'canvas cap: no console errors ' + [q, z].map(x => x.errors.join(' | ')).join(''));
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
