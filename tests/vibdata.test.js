/* The vibration data export (app/shared/vib-data.js) and its button on Settings.
 *   NODE_PATH=/tmp/cv/node_modules node tests/vibdata.test.js
 * Every reading is made up (SAMPLE). The ZIP is read back with a small reader here (headers, CRC, inflate with zlib).
 */
'use strict';
const path = require('path');
const zlib = require('zlib');
const { test, run, assert } = require('./lib/harness');
const AceVib = require(path.join(__dirname, '..', 'app', 'route', 'vib.js'));
const D = require(path.join(__dirname, '..', 'app', 'shared', 'vib-data.js'));
const sample = require(path.join(__dirname, '..', 'tools', 'vib-data-sample.js'));

// ---------- a small ZIP reader that checks everything a ZIP tool would ----------
function readZip(buf) {
  buf = Buffer.from(buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf);
  const e = buf.length - 22; assert.equal(buf.readUInt32LE(e), 0x06054b50, 'end of central directory record at the end');
  const n = buf.readUInt16LE(e + 10), cdSize = buf.readUInt32LE(e + 12), cdOff = buf.readUInt32LE(e + 16);
  assert.equal(cdOff + cdSize, e, 'central directory runs up to the end record');
  const files = new Map(); let o = cdOff;
  for (let i = 0; i < n; i++) {
    assert.equal(buf.readUInt32LE(o), 0x02014b50, 'central header ' + i);
    const flags = buf.readUInt16LE(o + 8), method = buf.readUInt16LE(o + 10), crc = buf.readUInt32LE(o + 16), csize = buf.readUInt32LE(o + 20), size = buf.readUInt32LE(o + 24);
    const nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), lo = buf.readUInt32LE(o + 42), name = buf.slice(o + 46, o + 46 + nl).toString('utf8');
    assert.ok(flags & 0x800, 'UTF-8 flag on ' + name);
    assert.equal(buf.readUInt32LE(lo), 0x04034b50, 'local header for ' + name);
    assert.equal(buf.readUInt32LE(lo + 14), crc); assert.equal(buf.readUInt32LE(lo + 18), csize); assert.equal(buf.readUInt32LE(lo + 22), size); assert.equal(buf.readUInt16LE(lo + 8), method);
    const lnl = buf.readUInt16LE(lo + 26), lel = buf.readUInt16LE(lo + 28); assert.equal(buf.slice(lo + 30, lo + 30 + lnl).toString('utf8'), name);
    const raw = buf.slice(lo + 30 + lnl + lel, lo + 30 + lnl + lel + csize);
    assert.ok(method === 0 || method === 8, 'store or deflate');
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(data.length, size, 'size of ' + name);
    assert.equal(zlib.crc32(data), crc, 'CRC of ' + name);
    files.set(name, { data, method, crc });
    o += 46 + nl + el + cl;
  }
  return files;
}
function csv(b) {   // RFC 4180: quoted cells, doubled quotes, empty cells
  const t = b.toString('utf8').replace(/^\ufeff/, ''), rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  rows.forEach(r => assert.equal(r.length, rows[0].length, 'every row has every column'));
  return { head: rows[0], rows: rows.slice(1) };
}
const bytes = p => Buffer.concat(p.map(x => Buffer.from(x.buffer, x.byteOffset, x.byteLength)));

// ---------- the ZIP writer ----------
test('CRC-32 is the one ZIP uses', () => {
  assert.equal(D.crc32(Buffer.from('123456789')), 0xCBF43926);
  const a = Buffer.from('hello '), b = Buffer.from('world');
  assert.equal(D.crc32(b, D.crc32(a)), D.crc32(Buffer.from('hello world')), 'CRC carries across chunks');
  assert.equal(D.crc32(Buffer.alloc(0)), 0);
});

test('ZIP: stored and deflated entries, UTF-8 names, correct headers and CRC', async () => {
  const text = Buffer.from('freq_hz,level_db\n' + '1,2\n'.repeat(500)), wav = new Uint8Array(1000).map((_, i) => (i * 37) & 255);
  const entries = [{ name: 'Planta Señor/Bomba ñ/a.csv', chunks: [text.subarray(0, 100), text.subarray(100)], deflate: true, date: new Date(2026, 11, 20, 9, 30) },
    { name: 'x/recording.wav', chunks: [wav] }, { name: 'empty.txt', chunks: [] }];
  for (const compress of [false, true]) {
    const z = await D.zip(entries, { compress }), buf = bytes(z.parts);
    assert.equal(buf.length, z.size, 'size matches the parts');
    const f = readZip(buf);
    assert.deepEqual([...f.keys()], entries.map(e => e.name));
    assert.equal(f.get('Planta Señor/Bomba ñ/a.csv').data.toString(), text.toString());
    assert.equal(f.get('Planta Señor/Bomba ñ/a.csv').method, compress ? 8 : 0);
    assert.equal(f.get('x/recording.wav').method, 0, 'recordings are stored as they are');
    assert.deepEqual([...f.get('x/recording.wav').data], [...wav]);
    assert.equal(f.get('empty.txt').data.length, 0);
  }
});

// ---------- the sample: a 1780 RPM motor with unbalance ----------
let S1;
test('sample export: readings.csv columns, README and one folder per recording', async () => {
  S1 = await sample.main(null, { waveformCsv: true });
  const { z, buf } = S1, f = readZip(buf);
  S1.f = f;
  assert.equal(z.readings, 5); assert.equal(z.recordings, 4); assert.equal(z.missing, 0);
  const r = csv(f.get('readings.csv').data);
  assert.deepEqual(r.head.slice(0, 11), ['site', 'machine', 'spot', 'time', 'mode', 'overall_10_1000hz_in_s_rms', 'level', 'rpm', 'scale_confirmed', 'recording', 'folder'], 'the first 11 columns stay where they were');
  assert.deepEqual(r.head, D.HEAD);
  assert.equal(r.rows.length, 5);
  r.rows.filter(x => x[10]).forEach(x => ['recording.wav', 'waveform.csv', 'spectrum.csv', 'reading.json'].forEach(n => assert.ok(f.has(x[10] + n), x[10] + n)));
  assert.ok(r.rows.every(x => /^SAMPLE Plant \(made up\)\/SAMPLE Motor 1780 RPM \(unbalance\)\/(Motor (in|out)board|Route)_\d{4}-\d\d-\d\d_\d{4}\/$/.test(x[10]) || x[10] === ''));
  const rd = f.get('README.txt').data.toString();
  ['g = sample x fsG', '10 to 1000 Hz', 'not\r\n  vibration', 'readings.csv', 'waveform.csv', 'spectrum.csv', 'reading.json'].forEach(s => assert.ok(rd.includes(s), 'README says ' + s));
  assert.match(rd, /recording\.wav[\s\S]*whole waveform[\s\S]*g = sample x fsG/, 'README: the WAV is the whole waveform, g = sample x fsG');
  assert.match(rd, /waveform\.csv\s+Only when "Also include the waveform as a spreadsheet file"/, 'README: waveform.csv is optional');
});

test('waveform.csv is left out by default; the WAV, spectra, details, readings.csv and README always go in', async () => {
  const { z, buf } = await sample.main(null), f = readZip(buf), names = [...f.keys()];
  assert.equal(z.waveformCsv, false);
  assert.ok(!names.some(n => n.endsWith('waveform.csv')), 'no waveform.csv unless ticked');
  assert.ok(f.has('readings.csv') && f.has('README.txt'));
  const dirs = csv(f.get('readings.csv').data).rows.map(x => x[10]).filter(Boolean); assert.equal(dirs.length, 4);
  dirs.forEach(d => ['recording.wav', 'spectrum.csv', 'reading.json'].forEach(n => assert.ok(f.has(d + n), d + n)));
  const sensorDir = dirs.find(d => /Motor outboard/.test(d) && JSON.parse(f.get(d + 'reading.json').data).mode === 'sensor');
  const j = JSON.parse(f.get(sensorDir + 'reading.json').data);
  assert.ok(!j.files.includes('waveform.csv') && !('waveform.csv' in j.units), 'reading.json lists only the files that are there');
  assert.match(j.waveform_note, /recording\.wav.*g = sample x fsG/);
  assert.ok(z.size < S1.z.size / 2, `much smaller without it: ${D.mb(z.size)} vs ${D.mb(S1.z.size)}`);
  const est = await D.estimate(S1.readings, async k => S1.blobs.get(k) || null);
  assert.equal(est.recordings, 4);
  assert.ok(Math.abs(est.bytes - z.size) / z.size < 0.25, `estimate without waveform ${est.bytes} vs ${z.size}`);
  assert.ok(Math.abs(est.withWaveform - S1.z.size) / S1.z.size < 0.35, `estimate with waveform ${est.withWaveform} vs ${S1.z.size}`);
});

test('collect narrows to one machine or one route run, and reads runs kept under a route', () => {
  const { sites } = sample.sampleSet();
  assert.equal(D.collect(sites, { machineId: 'sample-motor' }).length, 5);
  assert.equal(D.collect(sites, { machineId: 'nobody' }).length, 0);
  const run = D.collect(sites, { runId: 'sample-run' }); assert.equal(run.length, 1); assert.equal(run[0].source, 'route'); assert.equal(run[0].runId, 'sample-run');
  const nested = JSON.parse(JSON.stringify(sites)); nested[0].routes = [{ id: 'rt', name: 'SAMPLE nested route', runs: [Object.assign({}, nested[0].routes[0], { name: '' })] }];
  const l = D.collect(nested, { runId: 'sample-run' }); assert.equal(l.length, 1); assert.equal(l[0].route, 'SAMPLE nested route', 'run takes its route name when it has none');
});

test('a reading with no recording is in readings.csv with its folder empty', () => {
  const r = csv(S1.f.get('readings.csv').data), old = r.rows.find(x => x[5] === '0.09');
  assert.ok(old, 'old reading listed'); assert.equal(old[10], ''); assert.equal(old[4], 'sensor'); assert.equal(old[6], 'OKAY');
});

test('sensor folder: WAV as stored, waveform in g, spectrum in in/s and g, overall matches', () => {
  const { f, blobs, expect } = S1, r = csv(f.get('readings.csv').data), row = r.rows.find(x => x[2] === 'Motor outboard' && x[4] === 'sensor' && x[10]);
  const dir = row[10], wav = f.get(dir + 'recording.wav').data;
  assert.deepEqual([...wav], [...blobs.get([...blobs.keys()].find(k => k.includes(':ob:') && !k.endsWith('120000')))], 'WAV is byte for byte the stored one');
  const w = AceVib.parseWav(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.length)); assert.equal(w.sr, 48000);
  assert.equal(new DataView(wav.buffer, wav.byteOffset).getUint16(34, true), 24, '24-bit');
  assert.equal(AceVib.readMeta(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.length)).spot, 'Motor outboard', 'metadata chunk kept');
  const j = JSON.parse(f.get(dir + 'reading.json').data);
  ['machine', 'spot', 'time', 'mode', 'sample_rate_hz', 'fsG', 'sensor_scale', 'scale_confirmed', 'rpm', 'rpm_source', 'overall_in_s_rms', 'level', 'units'].forEach(k => assert.ok(k in j, 'reading.json has ' + k));
  assert.equal(j.mode, 'sensor'); assert.equal(j.fsG, AceVib.FS.B); assert.equal(j.sensor_scale, 'B'); assert.equal(j.scale_confirmed, true); assert.equal(j.rpm, 1780); assert.equal(j.rpm_source, 'record');
  assert.equal(j.overall_in_s_rms, expect.ob.overall); assert.equal(Number(row[5]), j.overall_in_s_rms); assert.equal(j.level, row[6]); assert.equal(row[8], 'yes');
  assert.match(j.units['waveform.csv'].accel_g, /g/); assert.match(j.units['spectrum.csv'].velocity_in_s_rms, /inches per second rms/);
  const wf = csv(f.get(dir + 'waveform.csv').data); assert.deepEqual(wf.head, ['time_s', 'accel_g']); assert.equal(wf.rows.length, w.x.length);
  for (const i of [0, 1, 12345, w.x.length - 1]) { assert.ok(Math.abs(Number(wf.rows[i][0]) - i / 48000) < 1e-6); assert.ok(Math.abs(Number(wf.rows[i][1]) - w.x[i] * AceVib.FS.B) < 1e-5); }
  const sp = csv(f.get(dir + 'spectrum.csv').data); assert.deepEqual(sp.head, ['freq_hz', 'velocity_in_s_rms', 'accel_g_rms', 'note']);
  const L = sp.rows.map(x => x.slice(0, 3).map(Number)); assert.ok(L[L.length - 1][0] <= 1000 && L[L.length - 1][0] > 999);
  const top = L.reduce((a, b) => (b[1] > a[1] ? b : a)); assert.ok(Math.abs(top[0] - expect.F1) < 0.5, 'peak at 1x: ' + top[0]);
  assert.ok(Math.abs(top[2] - top[1] * 2 * Math.PI * top[0] / 386.09) < 1e-4 * top[2] + 1e-6, 'g and in/s agree on a line');
  const ov = Math.sqrt(L.filter(x => x[0] >= 10 && x[0] <= 1000).reduce((a, x) => a + x[1] * x[1], 0) / 1.5);
  assert.ok(Math.abs(ov - j.overall_in_s_rms) / j.overall_in_s_rms < 0.03, `overall from spectrum ${ov} vs ${j.overall_in_s_rms}`);
  const full = csv(f.get(dir + 'spectrum_full.csv').data); assert.ok(Math.abs(Number(full.rows[full.rows.length - 1][0]) - 24000) < 5, 'full band to half the sample rate');
  assert.deepEqual(full.head, ['freq_hz', 'velocity_in_s_rms', 'accel_g_rms', 'note']);
});

test('mic folder: sample and dB columns, no in/s, says it is sound', () => {
  const { f } = S1, row = csv(f.get('readings.csv').data).rows.find(x => x[4] === 'mic'), dir = row[10];
  assert.equal(row[5], ''); assert.equal(row[8], '');
  assert.deepEqual(csv(f.get(dir + 'waveform.csv').data).head, ['time_s', 'sample']);
  assert.deepEqual(csv(f.get(dir + 'spectrum.csv').data).head, ['freq_hz', 'level_db', 'note']);
  assert.ok(!f.has(dir + 'envelope.csv'), 'no envelope for a phone mic reading');
  assert.ok(!f.has(dir + 'spectrum_full.csv'));
  const j = JSON.parse(f.get(dir + 'reading.json').data); assert.equal(j.mode, 'mic'); assert.equal(j.fsG, null); assert.equal(j.overall_in_s_rms, null); assert.match(j.what_it_measures, /not vibration/);
  assert.equal(j.sound_db, -1.2); assert.equal(j.sound_db_vs, 'normal');
});

test('route reading: one channel, so the scale is not confirmed', () => {
  const { f } = S1, row = csv(f.get('readings.csv').data).rows.find(x => x[2] === 'Route'), j = JSON.parse(f.get(row[10] + 'reading.json').data);
  assert.equal(row[8], 'no'); assert.equal(j.scale_confirmed, false); assert.equal(j.sensor_scale, 'none'); assert.equal(j.route, 'SAMPLE monthly route'); assert.equal(j.source, 'PM route');
});

// ---------- analyst items (Dec 25 findings) ----------
const col = (r, name) => r.head.indexOf(name);
test('readings.csv: ids, UTC offset, local time and the basis of the level (HP, class, cut points)', () => {
  const r = csv(S1.f.get('readings.csv').data), row = r.rows.find(x => x[2] === 'Motor outboard' && x[4] === 'sensor' && x[10]), get = n => row[col(r, n)];
  assert.equal(get('site_id'), 'sample-site'); assert.equal(get('machine_id'), 'sample-motor'); assert.equal(get('spot_id'), 'ob');
  assert.match(get('utc_offset'), /^UTC[+-]\d\d:\d\d$/, 'offset written so a spreadsheet does not take it as a formula');
  assert.equal(get('time_local').slice(-6), get('utc_offset').slice(3), 'local time carries the same offset');
  assert.equal(new Date(get('time_local')).getTime(), new Date(get('time')).getTime(), 'local time and UTC time are the same moment');
  const lim = AceVib.limitsFor({ hp: 25 });
  assert.equal(get('hp'), '25'); assert.equal(get('limit_class'), lim.name);
  assert.deepEqual(['limit_okay_from_in_s', 'limit_watch_it_from_in_s', 'limit_fix_soon_from_in_s', 'limit_call_ace_over_in_s'].map(n => Number(get(n))), lim.cuts);
  assert.equal(Number(get('level_number')), AceVib.level5(Number(get('overall_10_1000hz_in_s_rms')), Number(get('two_x_over_one_x')), lim), 'level follows from the overall and the cut points shown');
  const mic = r.rows.find(x => x[4] === 'mic'); assert.equal(mic[col(r, 'limit_class')], '', 'no vibration limits on a phone mic row');
  const route = r.rows.find(x => x[2] === 'Route'); assert.equal(route[col(r, 'run_id')], 'sample-run'); assert.equal(route[col(r, 'source')], 'PM route'); assert.equal(route[col(r, 'spot_id')], 'route');
});
test('readings.csv and reading.json: input details, direction, mount and the side-by-side meter reading', () => {
  const r = csv(S1.f.get('readings.csv').data), ob = r.rows.find(x => x[2] === 'Motor outboard' && x[4] === 'sensor' && x[10]), rt = r.rows.find(x => x[2] === 'Route');
  const g = (row, n) => row[col(r, n)];
  assert.deepEqual(['direction', 'mount', 'input_device', 'input_channels', 'input_channel_used', 'input_echo_cancellation', 'input_noise_suppression', 'input_auto_gain', 'input_sample_rate_hz', 'input_clipped_fraction'].map(n => g(ob, n)),
    ['H', 'magnet', 'SAMPLE USB sensor', '2', 'B', 'off', 'off', 'off', '48000', '0']);
  assert.deepEqual(['meter_value', 'meter_unit', 'meter_tool', 'meter_point'].map(n => g(rt, n)), ['0.21', 'in/s', 'SAMPLE handheld meter', 'Motor outboard H']);
  assert.equal(g(rt, 'mount'), 'hand'); assert.equal(g(rt, 'input_channels'), '1');
  assert.equal(g(ob, 'meter_value'), '', 'no meter column filled where none was taken');
  const j = JSON.parse(S1.f.get(rt[10] + 'reading.json').data);
  assert.deepEqual(j.meter, { value: 0.21, unit: 'in/s', meter: 'SAMPLE handheld meter', point: 'Motor outboard H', note: j.meter.note });
  assert.equal(j.input.channels_received, 1); assert.equal(j.input.echo_cancellation, false); assert.equal(j.direction, 'H'); assert.equal(j.mount, 'hand');
  assert.equal(j.limits.call_ace_over, AceVib.limitsFor({ hp: 25 }).cuts[3]); assert.equal(j.limits.hp, 25); assert.match(j.limits.rule, /2x/);
  assert.ok(j.run_id === 'sample-run' && j.machine_id === 'sample-motor' && /^UTC[+-]/.test(j.utc_offset));
});
test('fields the capture page may not save yet are simply blank (old records, odd values)', () => {
  const site = { id: 's', name: 'SAMPLE', machines: [{ id: 'm', name: 'M', spots: [{ id: 'a', name: 'A', hist: [{ t: 1.7e12, level: 2, mode: 'sensor', val: 0.05, input: 'junk' }] }],
    log: [{ t: 1.7e12, tool: 'vib', level: 2, data: { spot: 'a', value: 0.05, unit: 'in/s', mode: 'sensor', input: { channels: 'x' }, meter: { val: '' } } }] }],
    routes: [{ id: 'r', items: [{ machineId: 'm', t: 1.7e12, vib: { overall: 0.06 }, meter: 7 }] }] };
  const l = D.collect([site]); assert.equal(l.length, 2);
  l.forEach(x => { assert.equal(x.input, null); assert.equal(x.meter, null); assert.equal(x.dir, ''); assert.equal(x.mount, ''); });
});
test('reading.json: flat-top peaks read a tone between lines within 2%; spectrum files state window and line spacing', async () => {
  // A 0.20 in/s tone placed half way between two Hann lines (the worst case for spectrum.csv) plus a 0.05 tone.
  const sr = 48000, n = sr * 10, fsG = AceVib.FS.A, fine = 48000 / (1 << 17), f0 = fine * 81.5, x = new Float64Array(n);
  for (const [f, v] of [[f0, 0.2], [150, 0.05]]) { const a = v * Math.SQRT2 * 2 * Math.PI * f / 386.09 / fsG; for (let i = 0; i < n; i++) x[i] += a * Math.sin(2 * Math.PI * f * i / sr + 0.3); }
  const sp = D.spectrumCsv(x, sr, fsG, 'sensor', 'fine'), pk = D.flatTopPeaks(x, sr, fsG, { rpm: f0 * 60, fine: sp });
  assert.ok(Math.abs(pk.peaks[0].velocity_in_s_rms - 0.2) < 0.004, 'flat-top height ' + pk.peaks[0].velocity_in_s_rms);
  assert.ok(Math.abs(pk.peaks[0].hz - f0) < 0.1, 'frequency read between lines: ' + pk.peaks[0].hz + ' vs ' + f0);
  assert.equal(pk.peaks[0].times_running_speed, 1); assert.ok(Math.abs(pk.peaks[1].velocity_in_s_rms - 0.05) < 0.002);
  const hann = Math.max(...sp.vel); assert.ok(hann < 0.19, 'the Hann line reads low here (' + hann.toFixed(4) + '), which is why reading.json has the flat-top value');
  const rows = Buffer.concat(sp.chunks.map(c => Buffer.from(c))).toString().split('\n');
  assert.match(rows[1], /^0,,[^,]*,Hann window; 50% overlap; \d+ averages; line spacing 0\.3662 Hz;/, 'first row says window and line spacing: ' + rows[1]);
  assert.ok(rows.slice(1, 7).every(l => l.split(',')[1] === ''), 'velocity blank below 2 Hz');
  assert.ok(rows[7].split(',')[1] !== '' && Number(rows[7].split(',')[0]) >= 2, 'velocity from 2 Hz');
  const full = Buffer.concat(D.spectrumCsv(x, sr, fsG, 'sensor', 'full').chunks.map(c => Buffer.from(c))).toString().split('\n').filter(Boolean);
  assert.match(full[1], /Hann window; 50% overlap; \d+ averages; line spacing 2\.9297 Hz/);
  const beyond = full.slice(1).filter(l => /beyond the sensor's rated range/.test(l)).map(l => Number(l.split(',')[0]));
  assert.ok(beyond.length && Math.min(...beyond) > 8000 && full.slice(1).filter(l => Number(l.split(',')[0]) > 8000).length === beyond.length, 'every line over 8 kHz and only those are marked');
});
test('bearing data: 1 to 8 kHz acceleration overall and an envelope spectrum that finds the impact rate', () => {
  const sr = 48000, n = sr * 10, fsG = AceVib.FS.A, rate = 87.3, x = new Float64Array(n);
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  for (let i = 0; i < n; i++) { const t = i / sr, tt = t % (1 / rate); x[i] = (0.5 * Math.exp(-tt * 900) * Math.sin(2 * Math.PI * 4000 * tt) + 0.2 * Math.sin(2 * Math.PI * 29.6 * t) + 0.01 * rnd()) / fsG; }
  const b = D.bearingData(x, sr, fsG);
  // The impacts alone (the 29.6 Hz line is outside the band): rms of the same burst train worked out directly.
  let ss = 0; for (let i = 0; i < n; i++) { const tt = (i / sr) % (1 / rate); const v = 0.5 * Math.exp(-tt * 900) * Math.sin(2 * Math.PI * 4000 * tt); ss += v * v; }
  assert.ok(Math.abs(b.accel.g_rms - Math.sqrt(ss / n)) / Math.sqrt(ss / n) < 0.1, `1-8 kHz overall ${b.accel.g_rms} vs ${Math.sqrt(ss / n).toFixed(4)}`);
  assert.deepEqual([b.accel.lo, b.accel.hi, b.env.lo, b.env.hi], [1000, 8000, 2000, 8000]);
  const rows = Buffer.concat(b.env.chunks.map(c => Buffer.from(c))).toString().trim().split('\n').slice(1).map(l => l.split(','));
  assert.match(rows[0][2], /envelope of the 2000 to 8000 Hz band/); assert.ok(Number(rows[rows.length - 1][0]) <= 500);
  const L = rows.slice(1).map(r => [Number(r[0]), Number(r[1])]).filter(r => r[0] > 5), top = L.reduce((a, c) => (c[1] > a[1] ? c : a));
  assert.ok(Math.abs(top[0] - rate) < 1, 'envelope peak at the impact rate: ' + top[0]);
  const at = f => Math.max(...L.filter(r => Math.abs(r[0] - f) < 1).map(r => r[1]));
  assert.ok(at(2 * rate) > 5 * at(29.6), 'the shaft line outside the band does not show; the impact harmonic does');
  // A phone at 8 kHz: the band shrinks to what the rate allows; at 2 kHz there is no bearing band at all.
  const lo = D.bearingData(x.filter((_, i) => i % 6 === 0), 8000, fsG); assert.deepEqual([lo.accel.hi, lo.env.lo, lo.env.hi], [3600, 2000, 3600]);
  assert.equal(D.bearingData(x.filter((_, i) => i % 24 === 0), 2000, fsG), null);
});
test('sample export: envelope.csv in each sensor folder, accel column filled, README explains them', () => {
  const r = csv(S1.f.get('readings.csv').data);
  r.rows.filter(x => x[10] && x[4] === 'sensor').forEach(x => { assert.ok(S1.f.has(x[10] + 'envelope.csv'), x[10]); assert.ok(Number(x[col(r, 'accel_1_8khz_g_rms')]) > 0); });
  const rd = S1.f.get('README.txt').data.toString();
  ['envelope.csv', 'accel_1_8khz_g_rms', 'peaks_flat_top', 'beyond the sensor\'s rated range', 'utc_offset', 'limit_call_ace_over_in_s', 'meter_value', 'blank\r\n         below 2 Hz', '2**31', 'soundfile'].forEach(t => assert.ok(rd.includes(t), 'README says ' + t));
  assert.ok(!/divide by 8388608/.test(rd.replace(/\r?\n\s*/g, ' ')) && /Do not divide scipy's numbers by 8388608/.test(rd), 'README no longer tells scipy users to divide by 8388608');
});
test('README PYTHON block, run literally in a sample folder, gives the app\'s overall and g', () => {
  const fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acevd-')), r = csv(S1.f.get('readings.csv').data), row = r.rows.find(x => x[2] === 'Motor outboard' && x[4] === 'sensor' && x[10]);
  ['recording.wav', 'reading.json', 'spectrum.csv'].forEach(n => fs.writeFileSync(path.join(dir, n), S1.f.get(row[10] + n).data));
  const rd = S1.f.get('README.txt').data.toString().replace(/\r\n/g, '\n'), block = rd.split('\nPYTHON\n')[1].split('\nUNITS\n')[0].split('\n').filter(l => /^  \S/.test(l) && !/^  (scipy may|Do not|32-bit)/.test(l)).map(l => l.slice(2)).join('\n');
  const py = 'import warnings\nwarnings.simplefilter("ignore")\n' + block + '\nprint(round(float(overall), 4), round(float(abs(g).max()), 5), round(float(abs(x).max()), 6), data.dtype)\n';
  let out; try { out = execFileSync('python3', ['-I', '-c', py], { cwd: dir }).toString().trim().split(' '); } catch (e) { if (/No module named/.test(String(e.stderr))) return; throw e; }
  const wb = S1.f.get(row[10] + 'recording.wav').data, w = AceVib.parseWav(wb.buffer.slice(wb.byteOffset, wb.byteOffset + wb.length)); let mx = 0; for (const v of w.x) mx = Math.max(mx, Math.abs(v));
  assert.ok(Math.abs(Number(out[0]) - Number(row[5])) < 0.002, 'overall ' + out[0] + ' vs ' + row[5]);
  assert.ok(Math.abs(Number(out[2]) - mx) < 1e-6, 'x is the fraction of full scale (' + out[2] + ' vs ' + mx + ')');
  assert.ok(Math.abs(Number(out[1]) - mx * AceVib.FS.B) < 1e-4, 'g = x * fsG');
});

// ---------- old records and edge cases ----------
test('old records with no wav fields still export: readings listed, no folders', async () => {
  const site = { id: 'old', name: 'SAMPLE Old Plant', machines: [
    { id: 'm1', name: 'Fan 1', hp: 10, spots: [{ id: 'main', name: 'Motor', last: { t: 1.7e12, level: 3, mode: 'sensor', val: 0.09 } }],
      log: [{ t: 1.7e12, tool: 'vib', level: 3, text: 'Last vibration check.', data: { migrated: true } }, { t: 1.7e12 + 5, tool: 'vib', level: 3, text: 'x', data: { summary: true } }, { t: 5, tool: 'work', text: 'not a reading' }] },
    { id: 'm2', name: 'Pump/2', log: 'garbage', spots: 'garbage' }],
    routes: [{ id: 'r', name: 'Old route', started: 1.71e12, items: [{ machineId: 'm2', vib: { overall: 0.05, file: 'a.wav', fsG: 115.6 } }, { machineId: 'm1', readings: { Vibration: '0.1' } }, null] }, 'junk'] };
  const l = D.collect([site, null, { id: 'e' }]);
  assert.equal(l.length, 2, 'the spot reading once (log and spot point are the same reading) and the route reading');
  const fan = l.find(r => r.machine === 'Fan 1'); assert.equal(fan.overall, 0.09); assert.equal(fan.level, 'WATCH IT'); assert.equal(fan.wav, null);
  const rt = l.find(r => r.source === 'route'); assert.equal(rt.machine, 'Pump/2'); assert.equal(rt.level, 'OKAY', 'no HP: the small-machine limits');
  const z = await D.build(l, async () => { throw new Error('should not be asked'); }), f = readZip(bytes(z.parts)), r = csv(f.get('readings.csv').data);
  assert.equal(z.recordings, 0); assert.equal(r.rows.length, 2); assert.ok(r.rows.every(x => x[10] === '')); assert.equal(f.size, 2, 'readings.csv and README.txt only');
  assert.deepEqual(D.count([site]), { readings: 2, recordings: 0, cleared: 0 });
  const none = await D.build([], async () => null); assert.equal(csv(readZip(bytes(none.parts)).get('readings.csv').data).rows.length, 0);
});

test('a recording that is gone, a broken one, and two readings in the same minute', async () => {
  const x = new Float64Array(8000 * 2).map((_, i) => 0.01 * Math.sin(2 * Math.PI * 30 * i / 8000)), good = new Uint8Array(AceVib.toWav(x, 8000));
  const base = { site: 'SAMPLE', machine: 'Fan: "A"/B', spot: 'Spot', mode: 'sensor', t: Date.UTC(2026, 0, 2, 3, 4, 5), overall: 0.03, fsG: 115.6, scale: 'A' };
  const l = [Object.assign({}, base, { wav: 'vibrec:a:b:1' }), Object.assign({}, base, { wav: 'vibrec:a:b:2' }), Object.assign({}, base, { wav: 'vibrec:a:b:3' }), Object.assign({}, base, { wav: 'vibrec:a:b:4' })];
  const blobs = { 'vibrec:a:b:1': good, 'vibrec:a:b:2': good, 'vibrec:a:b:4': new Uint8Array([1, 2, 3]) };
  const z = await D.build(l, async k => blobs[k] || null), f = readZip(bytes(z.parts)), r = csv(f.get('readings.csv').data);
  assert.equal(z.recordings, 2); assert.equal(z.missing, 2);
  const dirs = r.rows.map(x => x[10]).filter(Boolean); assert.equal(dirs.length, 2); assert.notEqual(dirs[0], dirs[1]); assert.match(dirs[1], /_2\/$/);
  assert.ok(dirs.every(d => d.split('/').length === 4), 'a slash in a name never makes an extra folder: ' + dirs[0]);
  assert.equal(r.rows[0][1], 'Fan: "A"/B', 'readings.csv keeps the real name, quoted');
});

test('the reading the vibration check page keeps: log line and spot point with the same recording count once', () => {
  const t = 1.75e12, site = { id: 's', name: 'SAMPLE', machines: [{ id: 'm', name: 'M', rpm: 1780, spots: [{ id: 'a', name: 'A', hist: [{ t, level: 2, mode: 'sensor', val: 0.05, wav: 'vibrec:m:a:' + t }] }],
    log: [{ t: t + 1, tool: 'vib', level: 2, data: { spot: 'a', spotName: 'A', value: 0.05, unit: 'in/s', mode: 'sensor', wav: 'vibrec:m:a:' + t, fsG: 58.1, sr: 48000, scale: 'B', rpm: 1780, rpmSource: 'record' } }] }] };
  const l = D.collect([site]); assert.equal(l.length, 1); assert.equal(l[0].wav, 'vibrec:m:a:' + t); assert.equal(l[0].scale, 'B'); assert.equal(l[0].level, 'OKAY');
  site.machines[0].log = []; const l2 = D.collect([site]); assert.equal(l2.length, 1); assert.equal(l2[0].wav, 'vibrec:m:a:' + t, 'spot point alone still brings its recording'); assert.equal(l2[0].rpm, 1780);
  site.machines[0].spots[0].hist[0].wav = 'photo:x'; assert.equal(D.collect([site])[0].wav, null, 'only recording keys are followed');
});

// ---------- the Settings page ----------
const { Session } = require('./lib/page');
const seed = (sites, cur) => ({ 'ace-reliability-v1': JSON.stringify({ v: 1, sites, current: { site: cur || sites[0].id }, settings: { mail: 'x@example.com' }, migratedVib: true }) });
async function settings(sites, opts) {
  const s = new Session({ storage: seed(sites) });
  const p = await s.open('app/settings/', { beforeParse: w => {
    if (opts && opts.deflate) w.CompressionStream = CompressionStream;
    w.__saved = []; const make = w.URL.createObjectURL; w.URL.createObjectURL = b => { w.__saved.push({ blob: b }); return make(b); };
    w.HTMLAnchorElement.prototype.click = function () { if (this.download) w.__saved[w.__saved.length - 1].name = this.download; };
  } });
  return { s, p, w: p.window };
}
test('Settings: no readings yet says so plainly', async () => {
  const { s, p } = await settings([{ id: 'main', name: 'SAMPLE Plant', machines: [{ id: 'm', name: 'Fan', log: [] }] }]);
  assert.match(p.$('#dataBtn').textContent, /Download the data/);
  assert.match(p.$('#dataHint').textContent, /No vibration readings on this device yet/);
  await p.click('#dataBtn'); assert.match(p.text(), /No vibration readings on this device yet/); assert.equal(p.window.__saved.length, 0);
  p.assertClean(); s.close();
});

test('Settings: Download the data builds the ZIP, shows counts and size, then saves it', async () => {
  const { sites, blobs } = sample.sampleSet();
  for (const deflate of [false, true]) {
    const { s, p, w } = await settings(sites, { deflate });
    for (const [k, v] of blobs) await w.AceStore.blobs.put(k, new w.Blob([v], { type: 'audio/wav' }));
    assert.match(p.$('#dataHint').textContent, /5 readings, 4 recordings/);
    await p.click('#dataBtn', 50);
    for (let i = 0; i < 200 && !p.$('#dSave'); i++) await p.settle(100);
    const say = p.$('#dSay').textContent; assert.match(say, /5 readings, 4 recordings, [\d.]+ MB\./, say);
    assert.doesNotMatch(say, /waveform as a spreadsheet/, 'no waveform spreadsheet unless ticked');
    assert.equal(w.__saved.length, 0, 'nothing saved before the person taps Save');
    await p.click('#dSave');
    assert.equal(w.__saved.length, 1); const sv = w.__saved[0];
    assert.match(sv.name, /^Ace_vibration_data_SAMPLE_Plant_\(made_up\)_\d{4}-\d\d-\d\d\.zip$/);
    assert.equal(sv.blob.type, 'application/zip');
    const f = readZip(Buffer.from(await sv.blob.arrayBuffer()));
    assert.equal(csv(f.get('readings.csv').data).rows.length, 5);
    assert.ok(![...f.keys()].some(n => n.endsWith('waveform.csv')), 'waveform.csv off by default');
    assert.equal([...f.values()].some(x => x.method === 8), deflate, deflate ? 'spreadsheets deflated where the browser can' : 'stored when it cannot');
    assert.match(p.text(), /Data sent to your downloads/);
    assert.match(p.$('#kAsk').textContent, /^Did the file save\? You can clear the 4 recordings in it \([\d.]+ MB\) from this device/, 'asks before anything is cleared');
    p.assertClean(); s.close();
  }
});

test('Settings: with two sites it asks which, and a missing recording is named', async () => {
  const { sites, blobs } = sample.sampleSet();
  const other = { id: 'b', name: 'SAMPLE Second Plant', machines: [{ id: 'm9', name: 'Pump', log: [{ t: 1.75e12, tool: 'vib', level: 1, data: { spot: 'x', spotName: 'Pump end', value: 0.02, unit: 'in/s', mode: 'sensor', wav: 'vibrec:m9:x:1' } }] }] };
  const { s, p, w } = await settings([sites[0], other]);
  const k1 = [...blobs.keys()][0]; await w.AceStore.blobs.put(k1, new w.Blob([blobs.get(k1)]));
  assert.match(p.$('#dataHint').textContent, /This site: 5 readings, 4 recordings\. All sites: 6 readings, 5 recordings\./);
  await p.click('#dataBtn'); assert.ok(p.$('#dHere') && p.$('#dAll')); assert.match(p.$('#dAll').textContent, /All sites: 6 readings/);
  await p.click('#dAll', 50); for (let i = 0; i < 200 && !p.$('#dSave'); i++) await p.settle(100);
  assert.match(p.$('#dSay').textContent, /6 readings, 1 recording, /); assert.match(p.$('#dSay').textContent, /4 recordings were not found on this device/);
  await p.click('#dSave'); assert.match(w.__saved[0].name, /^Ace_vibration_data_all_sites_/);
  p.assertClean(); s.close();
});

test('the backup is left as it was: recordings are not in it, and the page says so beside the button', async () => {
  const { sites, blobs } = sample.sampleSet(), { s, p, w } = await settings(sites);
  for (const [k, v] of blobs) await w.AceStore.blobs.put(k, new w.Blob([v], { type: 'audio/wav' }));
  w.AceSettings.fill();   // the recordings arrived after the page opened
  const keys = w.AceSettings.blobKeys(w.AceStore.get()); assert.ok(!keys.some(k => /^vib/.test(k)), 'backup picture keys only');
  const { files } = await w.AceSettings.collectFiles(); assert.deepEqual(Object.keys(files), [], 'no recordings among the backup files');
  const note = p.$('#bkRec'); assert.ok(note, 'note beside the backup button');
  assert.equal(note.previousElementSibling.id, 'exportBtn', 'right under Download a backup');
  assert.equal(note.textContent, 'The backup keeps readings and pictures. Vibration recordings are bigger, so they go in a file of their own.');
  assert.doesNotMatch(p.$('#bkMeta').textContent, /holds all of it/); assert.match(p.$('#bkMeta').textContent, /the vibration recordings go in a file of their own/);
  // Download the data has its own card now, with a line on what it holds
  const card = p.$('#dataBtn').closest('section'); assert.equal(card.id, 'vibdata'); assert.notEqual(card, p.$('#exportBtn').closest('section'));
  assert.equal(card.querySelector('h2').textContent, 'Vibration data');
  assert.match(p.$('#vdMeta').textContent, /recording, spectra and details.*Excel, Python or vibration software that reads WAV or CSV/);
  assert.ok(card.contains(p.$('#dataWave')) && !p.$('#dataWave').checked, 'waveform spreadsheet tick box, off');
  assert.match(p.$('#dataWave').closest('label').textContent, /Also include the waveform as a spreadsheet file \(large\)/);
  for (let i = 0; i < 50 && !/About/.test(p.$('#dataSize').textContent); i++) await p.settle(40);
  assert.match(p.$('#dataSize').textContent, /About [\d.]+ MB for everything on this device, or about [\d.]+ MB with the waveform spreadsheet/);
  p.assertClean(); s.close();
});

test('Settings: ticking the waveform box puts waveform.csv in every folder', async () => {
  const { sites, blobs } = sample.sampleSet(), { s, p, w } = await settings(sites);
  for (const [k, v] of blobs) await w.AceStore.blobs.put(k, new w.Blob([v], { type: 'audio/wav' }));
  const box = p.$('#dataWave'); box.checked = true; box.dispatchEvent(new w.Event('change'));
  for (let i = 0; i < 50 && !/About/.test(p.$('#dataSize').textContent); i++) await p.settle(40);
  assert.match(p.$('#dataSize').textContent, /Adds waveform\.csv.*About [\d.]+ MB/);
  await p.click('#dataBtn', 50); for (let i = 0; i < 200 && !p.$('#dSave'); i++) await p.settle(100);
  assert.match(p.$('#dSay').textContent, /its waveform as a spreadsheet/);
  await p.click('#dSave');
  const f = readZip(Buffer.from(await w.__saved[0].blob.arrayBuffer()));
  const dirs = csv(f.get('readings.csv').data).rows.map(x => x[10]).filter(Boolean); assert.equal(dirs.length, 4);
  dirs.forEach(d => assert.ok(f.has(d + 'waveform.csv'), d + 'waveform.csv'));
  p.assertClean(); s.close();
});

test('Settings: a save the viewer refuses says so plainly and keeps the file ready', async () => {
  const { sites, blobs } = sample.sampleSet(), { s, p, w } = await settings(sites);
  for (const [k, v] of blobs) await w.AceStore.blobs.put(k, new w.Blob([v], { type: 'audio/wav' }));
  await p.click('#dataBtn', 50); for (let i = 0; i < 200 && !p.$('#dSave'); i++) await p.settle(100);
  w.URL.createObjectURL = () => { throw new Error('Downloads are blocked in this frame'); };
  await p.click('#dSave');
  assert.match(p.$('#dSay').textContent, /would not save the file\. Open Ace Reliability in Safari or Chrome/);
  assert.equal(p.$('#dSay').getAttribute('role'), 'alert'); assert.ok(p.$('#dSave'), 'Save stays, to try again');
  assert.doesNotMatch(p.text(), /Data (saved|sent) to your downloads/); assert.ok(!p.$('#kAsk'), 'no clear question when nothing saved');
  p.assertClean(); s.close();
});

// ---------- round 4: the per-spot route, the part of the recording behind the grade, finer flat-top lines, scale wording ----------
test('per-spot route (it.points): one reading per spot with its own name, recording, meter and time; the stored grade is the level; it.vib copy not counted twice', () => {
  const { sites, expect } = sample.pointsSet(), l = D.collect(sites), fan = l.filter(r => r.machineId === 'sample-fan');
  assert.equal(l.length, 7, 'five fan spot readings over two runs, the fan bearing meter alone on run 1, and the stopped pump; the item copies (it.vib) are not extra rows');
  assert.deepEqual([...new Set(fan.map(r => r.spot))].sort(), ['Fan bearing', 'Motor DE', 'Motor NDE']);
  const de = fan.find(r => r.spot === 'Motor DE' && r.runId === 'sample-run-b');
  assert.equal(de.spotId, 'de'); assert.equal(de.wav, expect.de.wav); assert.equal(de.t, expect.de.t, 'the reading time is vib.t');
  assert.equal(de.levelNum, expect.de.level5); assert.equal(de.level, D.WORD[expect.de.level5]); assert.equal(de.meter.val, 0.16);
  assert.deepEqual(de.used, [3, 10], 'the part it was graded on comes along'); assert.equal(de.steady, false); assert.ok(de.blocks.length >= 10);
  const mic = fan.find(r => r.spot === 'Fan bearing' && r.runId === 'sample-run-b');
  assert.equal(mic.levelNum, 0); assert.equal(mic.level, 'Not graded (phone mic, not the sensor)'); assert.equal(mic.why, 'one');
  const stop = l.find(r => r.machineId === 'sample-standby');
  assert.equal(stop.levelNum, 0); assert.equal(stop.level, 'Not graded (not running)');
  // A stored grade wins over working it out again (the route grades at the time of the reading, on that day's HP).
  const s2 = JSON.parse(JSON.stringify(sites)); s2[0].routes[1].items[0].points[1].vib.level5 = 3;
  assert.equal(D.collect(s2).find(r => r.spot === 'Motor NDE' && r.runId === 'sample-run-b').level, 'WATCH IT');
  assert.equal(D.collect(sites, { runId: 'sample-run-b' }).length, 4);
  assert.deepEqual(D.count(sites), { readings: 7, recordings: 6, cleared: 0 });
});
test('export of a part-way recording: readings.csv and reading.json carry steady, the used span and the overall from the recording on that same span', async () => {
  const { sites, blobs, expect } = sample.pointsSet(), z = await D.build(D.collect(sites), async k => blobs.get(k) || null), f = readZip(bytes(z.parts));
  const r = csv(f.get('readings.csv').data), get = (row, n) => row[col(r, n)];
  ['steady', 'used_from_s', 'used_to_s', 'block_levels_in_s', 'overall_from_recording_in_s_rms', 'sensor_scale_note', 'not_graded'].forEach(h => assert.ok(col(r, h) > 0, h));
  const de = r.rows.find(x => x[2] === 'Motor DE' && get(x, 'run_id') === 'sample-run-b');
  assert.equal(get(de, 'steady'), 'no'); assert.equal(get(de, 'used_from_s'), '3'); assert.equal(get(de, 'used_to_s'), '10');
  assert.equal(get(de, 'level'), 'FIX SOON'); assert.equal(Number(get(de, 'overall_10_1000hz_in_s_rms')), expect.de.overall);
  assert.ok(Math.abs(Number(get(de, 'overall_from_recording_in_s_rms')) - expect.de.overall) < 0.0006, 'the overall from the recording, on the same part, matches the stored one: ' + get(de, 'overall_from_recording_in_s_rms'));
  const j = JSON.parse(f.get(de[10] + 'reading.json').data);
  assert.deepEqual(j.used_s, [3, 10]); assert.equal(j.steady, false); assert.match(j.graded_on, /from 3 s to 10 s/); assert.equal(j.spectrum.from_s, 3);
  // The README's own way of getting the overall from spectrum.csv gives the same number, because the spectrum is of the same part.
  const sp = csv(f.get(de[10] + 'spectrum.csv').data), band = sp.rows.filter(x => +x[0] >= 10 && +x[0] <= 1000), ov = Math.sqrt(band.reduce((a, x) => a + (+x[1]) ** 2, 0) / 1.5);
  assert.ok(Math.abs(ov - expect.de.overall) < 0.003, 'overall from spectrum.csv ' + ov.toFixed(4) + ' vs ' + expect.de.overall);
  const mic = r.rows.find(x => x[2] === 'Fan bearing' && get(x, 'run_id') === 'sample-run-b');
  assert.equal(get(mic, 'not_graded'), 'phone mic, not the sensor'); assert.match(get(mic, 'sensor_scale_note'), /^Not confirmed: the phone passed only one of the sensor's two channels$/);
  const steadyRow = r.rows.find(x => x[2] === 'Motor NDE' && get(x, 'run_id') === 'sample-run-b'); assert.equal(get(steadyRow, 'steady'), 'yes'); assert.equal(get(steadyRow, 'used_from_s'), '');
  const rd = f.get('README.txt').data.toString();
  ['used_from_s', 'overall_from_recording_in_s_rms', 'not_graded', 'sensor_scale_note', 'two that did not match'].forEach(t => assert.ok(rd.includes(t), 'README says ' + t));
});
test('scale note says why the scale is not confirmed, from what the reading kept (A9)', () => {
  const r = (why, input, ungraded) => D.collect([{ id: 's', machines: [{ id: 'm', name: 'M', log: [{ t: 1.7e12, tool: 'vib', level: 2, data: { spot: 'a', value: 0.05, unit: 'in/s', mode: 'sensor', scale: 'none', input, scaleWhy: why, ungraded } }] }] }])[0];
  assert.equal(D.scaleNote(r(null, { channels: 1, used: 'mono' })), "Not confirmed: the phone passed only one of the sensor's two channels");
  assert.equal(D.scaleNote(r('copies', { channels: 2, used: 'mono' })), 'Not confirmed: the phone passed two copies of one channel');
  assert.equal(D.scaleNote(r(null, { channels: 2, used: 'mono' })), 'Not confirmed: the two channels could not be told apart');
  assert.match(D.scaleNote(r(null, { channels: 2 }, 'mismatch')), /did not match the sensor's pattern/);
  assert.equal(D.scaleNote(r(null, null)), "Not confirmed: the sensor's two channels could not be told apart");
});
test('flat-top peaks: lines about 0.2 Hz apart keep a 119 Hz 2x apart from a 120 Hz line; low lines read their true height (A4, A6)', () => {
  const fsG = AceVib.FS.A;
  for (const sr of [16000, 48000]) {
    const n = sr * 10, x = new Float64Array(n), f2 = 2 * 3560 / 60;   // 118.67 Hz
    for (const [f, v] of [[f2, 0.08], [120, 0.06], [12.37, 0.05]]) { const a = v * Math.SQRT2 * 2 * Math.PI * f / 386.09 / fsG; for (let i = 0; i < n; i++) x[i] += a * Math.sin(2 * Math.PI * f * i / sr + 0.7); }
    const pk = D.flatTopPeaks(x, sr, fsG, {}), by = f => pk.peaks.find(q => Math.abs(q.hz - f) < 0.3);
    assert.ok(pk.line_hz <= 0.25, sr + ': line spacing ' + pk.line_hz);
    assert.ok(by(f2) && by(120), sr + ': both 118.7 and 120 Hz found: ' + JSON.stringify(pk.peaks));
    assert.ok(Math.abs(by(f2).velocity_in_s_rms - 0.08) < 0.0016 && Math.abs(by(120).velocity_in_s_rms - 0.06) < 0.0012, sr + ': heights within 2%');
    const lo = by(12.37); assert.ok(lo && Math.abs(lo.velocity_in_s_rms - 0.05) / 0.05 < 0.01, sr + ': 12.4 Hz line within 1%: ' + (lo && lo.velocity_in_s_rms));
  }
});

// ---------- round 5 (E1 to E6) ----------
const T5 = Date.UTC(2026, 10, 2, 16, 0, 0);
const site5 = (items, extra) => [Object.assign({ id: 's5', name: 'SAMPLE five', machines: [{ id: 'm5', name: 'SAMPLE fan', hp: 15, spots: [{ id: 'de', name: 'Motor DE' }, { id: 'nde', name: 'Motor NDE' }], log: [] },
  { id: 'p5', name: 'SAMPLE pump', hp: 10, log: [] }], routes: [{ id: 'r5', name: 'SAMPLE walk', started: T5, finished: T5 + 3600e3, items }] }, extra || {})];
test('E1: a spot with only a handheld meter reading (no sensor recording) is a row: overall and level blank, meter filled; older items with it.meter alone too', async () => {
  const items = [{ machineId: 'm5', status: 'OK', t: T5 + 60e3, readings: {}, points: [
    { spotId: 'de', spot: 'Motor DE', meter: { val: 0.2, unit: 'in/s', tool: 'Betavib LT', point: 'Motor DE H' } },
    { spotId: 'nde', spot: 'Motor NDE', vib: { overall: 0.02, level5: 1, t: T5 + 5e3, limits: 'small' } },
    { spotId: 'x', spot: 'Empty', meter: { val: null, unit: 'in/s', tool: 'Betavib LT', point: '' } }],
    vib: { overall: 0.02, level5: 1, spotId: 'nde' }, meter: { val: 0.2, unit: 'in/s', tool: 'Betavib LT', point: 'Motor DE H' } },
    { machineId: 'p5', status: 'OK', t: T5 + 120e3, readings: {}, meter: { val: '0.11', unit: 'in/s', tool: 'Betavib LT', point: 'Pump' } }];
  const l = D.collect(site5(items));
  assert.deepEqual(l.map(r => [r.machine, r.spot, r.mode, r.overall, r.level]), [['SAMPLE fan', 'Motor DE', 'meter', null, ''], ['SAMPLE fan', 'Motor NDE', 'sensor', 0.02, 'GOOD'], ['SAMPLE pump', 'Route', 'meter', null, '']],
    'walk order; the meter alone is kept; a point with nothing in it is not a row');
  assert.equal(l[0].meter.val, 0.2); assert.equal(l[0].t, T5 + 60e3, 'its time is the item time'); assert.equal(l[2].meter.val, 0.11);
  const z = await D.build(l, async () => null), f = readZip(bytes(z.parts)), r = csv(f.get('readings.csv').data), get = (row, n) => row[col(r, n)];
  const de = r.rows.find(x => x[2] === 'Motor DE');
  assert.equal(get(de, 'mode'), 'meter'); assert.equal(get(de, 'overall_10_1000hz_in_s_rms'), ''); assert.equal(get(de, 'level'), '');
  assert.equal(get(de, 'meter_value'), '0.2'); assert.equal(get(de, 'meter_tool'), 'Betavib LT'); assert.equal(get(de, 'meter_point'), 'Motor DE H');
  assert.equal(get(de, 'recording'), 'none (handheld meter reading)'); assert.equal(get(de, 'limit_class'), ''); assert.equal(get(de, 'scale_confirmed'), '');
  assert.equal(get(de, 'not_graded'), 'handheld meter only, no sensor reading');
  assert.match(f.get('README.txt').data.toString(), /"meter" \(a\s+handheld meter's reading/);
});
test('E2: the limit columns are the limits the reading was graded on (stored with it), not the HP now; old readings fall back to the HP now and say so', async () => {
  // Graded at 15 HP (small class): OKAY at 0.05. HP changed to 150 since: the class now is mid, but the stored grade and limits stand.
  const items = [{ machineId: 'm5', status: 'OK', t: T5 + 60e3, readings: {}, points: [
    { spotId: 'de', spot: 'Motor DE', vib: { overall: 0.05, level5: 2, t: T5 + 5e3, limits: 'small' } },
    { spotId: 'nde', spot: 'Motor NDE', vib: { overall: 0.05, level5: 2, t: T5 + 6e3 } }] }];
  const s = site5(items); s[0].machines[0].hp = 150;
  s[0].machines[0].log.push({ t: T5 - 864e5, tool: 'vib', level: 2, data: { spot: 'de', spotName: 'Motor DE', value: 0.05, unit: 'in/s', mode: 'sensor' } });
  const l = D.collect(s), z = await D.build(l, async () => null), f = readZip(bytes(z.parts)), r = csv(f.get('readings.csv').data), get = (row, n) => row[col(r, n)];
  const small = AceVib.limitsFor({ hp: 15 }), mid = AceVib.limitsFor({ hp: 150 });
  const de = r.rows.find(x => x[2] === 'Motor DE' && get(x, 'source') === 'PM route'), nde = r.rows.find(x => x[2] === 'Motor NDE'), chk = r.rows.find(x => get(x, 'source') === 'Vibration check');
  assert.equal(get(de, 'level'), 'OKAY', 'the stored grade'); assert.equal(get(de, 'hp'), '150', 'hp is the machine HP now');
  assert.equal(get(de, 'limit_class'), small.name); assert.equal(Number(get(de, 'limit_okay_from_in_s')), small.cuts[0]); assert.equal(Number(get(de, 'limit_call_ace_over_in_s')), small.cuts[3]);
  assert.equal(get(de, 'limits_from'), 'reading');
  assert.equal(get(nde, 'limit_class'), mid.name, 'no stored limits: the HP now'); assert.equal(get(nde, 'limits_from'), 'hp now'); assert.equal(get(nde, 'level'), 'OKAY', 'still the stored grade');
  assert.equal(get(chk, 'limits_from'), 'hp now', 'vibration check readings keep no limits');
  // The level printed is between the printed limits whenever the limits came with the reading.
  const v = 0.05; assert.ok(v >= Number(get(de, 'limit_okay_from_in_s')) && v < Number(get(de, 'limit_watch_it_from_in_s')));
  // reading.json carries the same basis (a reading with a recording).
  const x = new Float64Array(48000 * 2); for (let i = 0; i < x.length; i++) x[i] = 0.0005 * Math.sin(2 * Math.PI * 29.6 * i / 48000);
  const wav = new Uint8Array(AceVib.toWav(x, 48000, { app: 'ace-reliability', v: 2, kind: 'route' }));
  s[0].routes[0].items[0].points[0].vib.wav = 'vib:r5:m5:de:1'; s[0].routes[0].items[0].points[0].vib.fsG = 58.1; s[0].routes[0].items[0].points[0].vib.limitsHp = 15;
  const z2 = await D.build(D.collect(s), async k => (k === 'vib:r5:m5:de:1' ? wav : null)), f2 = readZip(bytes(z2.parts)), r2 = csv(f2.get('readings.csv').data);
  const row = r2.rows.find(y => y[10]), j = JSON.parse(f2.get(row[10] + 'reading.json').data);
  assert.equal(j.limits.class, 'small'); assert.equal(j.limits.hp, 150); assert.equal(j.limits.hp_when_graded, 15); assert.match(j.limits.from, /^stored with the reading/);
  const rd = f.get('README.txt').data.toString();
  assert.match(rd, /limits_from/); assert.match(rd, /Vibration check readings and older\s+route readings did not keep one/);
});
test('Build 3.4 bearing: each spot\'s bearing number and rates, and the check\'s named rate, in readings.csv and reading.json; rows without them stay blank', async () => {
  const T = require(path.join(__dirname, '..', 'app', 'shared', 'bearings.js'));
  const x = new Float64Array(48000 * 2); for (let i = 0; i < x.length; i++) x[i] = 0.0005 * Math.sin(2 * Math.PI * 29.6 * i / 48000);
  const wav = new Uint8Array(AceVib.toWav(x, 48000, { app: 'ace-reliability', v: 2, kind: 'check' }));
  const items = [{ machineId: 'm5', status: 'OK', t: T5 + 60e3, readings: {}, points: [
    { spotId: 'de', spot: 'Motor DE', vib: { overall: 0.05, level5: 1, t: T5 + 90e3, limits: 'small', bearing: { v: 1, found: false, g: 0.2, brg: '6309', need: 'speed' } } },
    { spotId: 'nde', spot: 'Motor NDE', vib: { overall: 0.04, level5: 1, t: T5 + 95e3, limits: 'small', bearing: { v: 1, found: false, g: 0.1 } } }] }];
  const s = site5(items), m = s[0].machines[0];
  m.spots[0].bearing = '6309-2Z/C3'; m.spots[0].bearingF = Object.assign({}, T.find('6309').f);
  m.spots[1].bearing = 'NU 210 ECP'; m.spots[1].bearingF = { bpfo: 6.2, bpfi: 8.8, bsf: 2.6, ftf: 0.41 };
  m.log.push({ t: T5 - 864e5, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', value: 0.02, unit: 'in/s', mode: 'sensor', fsG: 58.1, wav: 'vib:c:m5:de:1',
    bearing: { v: 1, found: true, f0: 11.25, top: 11.25, n: 4, prom: 29.1, order: 0.38, g: 0.4, brg: '6309', rate: 'ftf', rateX: 0.38, rates: {} } } });
  m.log.push({ t: T5 - 2 * 864e5, tool: 'vib', level: 1, data: { spot: 'nde', spotName: 'Motor NDE', value: 0.02, unit: 'in/s', mode: 'sensor', bearing: { v: 1, found: true, f0: 34.1, top: 136.4, brg: 'NU 210 ECP', offRate: true } } });
  s[0].machines[1].log.push({ t: T5 - 864e5, tool: 'vib', level: 1, data: { spot: 'main', value: 0.02, unit: 'in/s', mode: 'sensor', bearing: { v: 1, found: false, g: 0.1 } } });
  const before = JSON.stringify(s);
  const z = await D.build(D.collect(s), async k => (k === 'vib:c:m5:de:1' ? wav : null)), f = readZip(bytes(z.parts)), r = csv(f.get('readings.csv').data), get = (row, n) => row[col(r, n)];
  assert.equal(JSON.stringify(s), before, 'nothing written to the saved readings');
  assert.deepEqual(r.head.slice(-11), ['bearing_number', 'bearing_bpfo_x', 'bearing_bpfi_x', 'bearing_bsf_x', 'bearing_ftf_x', 'bearing_factors_from',
    'bearing_check_number', 'bearing_check_rate', 'bearing_check_rate_x', 'bearing_check_off_rate', 'bearing_check_needs'], 'at the end');
  const chk = r.rows.find(y => get(y, 'source') === 'Vibration check' && y[2] === 'Motor DE'), off = r.rows.find(y => get(y, 'source') === 'Vibration check' && y[2] === 'Motor NDE');
  const rde = r.rows.find(y => get(y, 'source') === 'PM route' && y[2] === 'Motor DE'), rnde = r.rows.find(y => get(y, 'source') === 'PM route' && y[2] === 'Motor NDE'), pump = r.rows.find(y => y[1] === 'SAMPLE pump');
  assert.deepEqual(['bearing_number', 'bearing_bpfo_x', 'bearing_bpfi_x', 'bearing_bsf_x', 'bearing_ftf_x', 'bearing_factors_from', 'bearing_check_number', 'bearing_check_rate', 'bearing_check_rate_x', 'bearing_check_off_rate', 'bearing_check_needs'].map(n => get(chk, n)),
    ['6309-2Z/C3', '3.037', '4.963', '1.9555', '0.38', 'NTN-SNR data sheet (table)', '6309', 'cage (FTF)', '0.38', '', '']);
  assert.deepEqual(['bearing_number', 'bearing_bpfo_x', 'bearing_ftf_x', 'bearing_factors_from', 'bearing_check_number', 'bearing_check_rate', 'bearing_check_off_rate'].map(n => get(off, n)),
    ['NU 210 ECP', '6.2', '0.41', 'typed from the bearing maker', 'NU 210 ECP', '', 'yes']);
  assert.equal(get(rde, 'bearing_number'), '6309-2Z/C3'); assert.equal(get(rde, 'bearing_check_needs'), 'running speed'); assert.equal(get(rde, 'bearing_check_rate'), '');
  assert.equal(get(rnde, 'bearing_number'), 'NU 210 ECP'); assert.equal(get(rnde, 'bearing_check_number'), '', 'a check with no bearing rates kept: blank');
  assert.ok(r.head.slice(-11).every(n => get(pump, n) === ''), 'a spot with no bearing and a check without rates: every bearing cell blank');
  const j = JSON.parse(f.get(chk[10] + 'reading.json').data);
  assert.deepEqual(j.bearing.factors_per_1x, { bpfo: 3.037, bpfi: 4.963, bsf: 1.9555, ftf: 0.38 }); assert.equal(j.bearing.number, '6309-2Z/C3'); assert.equal(j.bearing.factors_from, 'NTN-SNR data sheet (table)');
  assert.equal(j.bearing_check.rate, 'cage (FTF)'); assert.equal(j.bearing_check.rate_x, 0.38); assert.equal(j.bearing_check.bearing_number, '6309'); assert.match(j.bearing_check.note, /never part of the level/);
  assert.match(f.get('README.txt').data.toString(), /bearing_check_rate/);
  // An older file's reading with no bearing anywhere: no bearing keys in reading.json.
  const old = site5([]); old[0].machines[0].log.push({ t: T5, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', value: 0.02, unit: 'in/s', mode: 'sensor', fsG: 58.1, wav: 'vib:c:m5:de:1' } });
  const z2 = await D.build(D.collect(old), async () => wav), f2 = readZip(bytes(z2.parts)), r2 = csv(f2.get('readings.csv').data), j2 = JSON.parse(f2.get(r2.rows[0][10] + 'reading.json').data);
  assert.ok(!('bearing' in j2) && !('bearing_check' in j2), Object.keys(j2).join(',')); assert.ok(r2.head.slice(-11).every(n => r2.rows[0][col(r2, n)] === ''));
});
test('E3: an older route item marked Not checked (status NC) with no grade of its own is not graded; one graded while it ran keeps its grade', () => {
  const items = [{ machineId: 'm5', status: 'NC', ncReason: 'Not running', t: T5 + 50, readings: { Vibration: '0.050' }, vib: { overall: 0.05, peakHz: 29.6, t: T5 + 10, scale: 'B' } },
    { machineId: 'p5', status: 'NC', ncReason: 'No access', t: T5 + 60, points: [{ spotId: 'main', spot: 'Machine', vib: { overall: 0.3, t: T5 + 20 } }] },
    { machineId: 'p5', status: 'NC', ncReason: 'No access', t: T5 + 70, points: [{ spotId: 'main', spot: 'Machine', vib: { overall: 0.3, level5: 5, t: T5 + 30 } }] },
    { machineId: 'p5', status: 'NC', ncReason: 'Not running', t: T5 + 80, points: [{ spotId: 'main', spot: 'Machine', vib: { overall: 0.3, level5: 0, notRunning: true, ungraded: 'notRunning', t: T5 + 40 } }] }];
  const l = D.collect(site5(items));
  assert.deepEqual(l.map(r => [r.levelNum, r.level, r.ungraded]), [[0, 'Not graded (not running)', 'notRunning'], [0, 'Not graded (marked not checked on the route)', 'notChecked'],
    [5, 'CALL ACE', ''], [0, 'Not graded (not running)', 'notRunning']]);
  assert.equal(l[1].overall, 0.3, 'it keeps its numbers');
});
test('E4: two_x_inferred is in readings.csv and reading.json', async () => {
  const items = [{ machineId: 'm5', status: 'OK', t: T5 + 60e3, readings: {}, points: [{ spotId: 'de', spot: 'Motor DE', vib: { overall: 0.02, level5: 1, t: T5 + 5e3, twoXoverOneX: null, twoXInferred: 4.2, rpmSource: 'reading' } }] }];
  const l = D.collect(site5(items)); assert.equal(l[0].twoXInf, 4.2); assert.equal(l[0].level, 'GOOD', 'an inferred 2x never raises the grade');
  const z = await D.build(l, async () => null), r = csv(readZip(bytes(z.parts)).get('readings.csv').data);
  assert.equal(r.rows[0][col(r, 'two_x_inferred')], '4.2'); assert.equal(r.rows[0][col(r, 'two_x_over_one_x')], '');
  assert.equal(col(r, 'two_x_inferred'), col(r, 'two_x_over_one_x') + 1);
  const { sites, blobs } = sample.pointsSet(); sites[0].routes[1].items[0].points[1].vib.twoXInferred = 3.3;
  const z2 = await D.build(D.collect(sites, { runId: 'sample-run-b' }), async k => blobs.get(k) || null), f2 = readZip(bytes(z2.parts)), r2 = csv(f2.get('readings.csv').data);
  const nde = r2.rows.find(x => x[2] === 'Motor NDE'), j = JSON.parse(f2.get(nde[10] + 'reading.json').data);
  assert.equal(j.two_x_inferred, 3.3); assert.match(j.two_x_inferred_note, /not used for the level/);
  assert.match(f2.get('README.txt').data.toString(), /two_x_inferred: 2x over 1x when there was no nameplate RPM/);
});
test('E5: README says the stored overall of an older recording can differ from overall_from_recording; reading.json notes it when it does', async () => {
  const { sites, blobs } = sample.pointsSet(); const v = sites[0].routes[1].items[0].points[1].vib; v.overall = Math.round(v.overall * 1.2 * 1000) / 1000;
  const z = await D.build(D.collect(sites, { runId: 'sample-run-b' }), async k => blobs.get(k) || null), f = readZip(bytes(z.parts)), r = csv(f.get('readings.csv').data);
  const nde = r.rows.find(x => x[2] === 'Motor NDE'), de = r.rows.find(x => x[2] === 'Motor DE');
  assert.match(JSON.parse(f.get(nde[10] + 'reading.json').data).overall_note, /older single-window method/);
  assert.equal(JSON.parse(f.get(de[10] + 'reading.json').data).overall_note, undefined, 'no note when they agree');
  assert.match(f.get('README.txt').data.toString(), /older version of the app may differ a little/);
});
test('E6: route rows follow the walk (run item order, then point order), not spot names; vibration check rows come first', () => {
  const items = [{ machineId: 'p5', status: 'OK', t: T5 + 10e3, points: [{ spotId: 'main', spot: 'Machine', vib: { overall: 0.02, level5: 1, t: T5 + 10e3 } }] },
    { machineId: 'm5', status: 'OK', t: T5 + 60e3, points: [{ spotId: 'nde', spot: 'Motor NDE', vib: { overall: 0.02, level5: 1, t: T5 + 20e3 } }, { spotId: 'de', spot: 'Motor DE', vib: { overall: 0.02, level5: 1, t: T5 + 30e3 } }] }];
  const s = site5(items); s[0].machines[0].log.push({ t: T5 + 99e3, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', value: 0.02, unit: 'in/s', mode: 'sensor' } });
  s[0].routes.unshift({ id: 'r4', name: 'SAMPLE older walk', started: T5 - 30 * 864e5, finished: T5 - 30 * 864e5 + 3600e3, items: [{ machineId: 'm5', status: 'OK', t: T5 - 30 * 864e5, points: [{ spotId: 'de', spot: 'Motor DE', vib: { overall: 0.02, level5: 1, t: T5 - 30 * 864e5 } }] }] });
  s[0].routes.reverse();   // stored newest first: rows still go by run date
  assert.deepEqual(D.collect(s).map(r => (r.source === 'route' ? r.runId + ' ' : 'check ') + r.machine + ' ' + r.spot),
    ['check SAMPLE fan Motor DE', 'r4 SAMPLE fan Motor DE', 'r5 SAMPLE pump Machine', 'r5 SAMPLE fan Motor NDE', 'r5 SAMPLE fan Motor DE']);
});

// ---------- round 8 ----------
test('R8: route rows carry the route status the tech set and the Not-checked reason (readings.csv and reading.json); check rows leave them blank', async () => {
  const items = [{ machineId: 'm5', status: 'NC', ncReason: 'No access', t: T5 + 60e3, readings: {}, points: [
    { spotId: 'de', spot: 'Motor DE', vib: { overall: 0.6, level5: 5, t: T5 + 90e3, limits: 'small' } },
    { spotId: 'nde', spot: 'Motor NDE', vib: { overall: 0.015, level5: 0, notRunning: true, ungraded: 'notRunning', t: T5 + 95e3 } }] },
    { machineId: 'p5', status: 'WATCH', t: T5 + 120e3, readings: {}, points: [{ spotId: 'main', spot: 'Machine', vib: { overall: 0.02, level5: 1, t: T5 + 110e3 } }] }];
  const s = site5(items); s[0].machines[0].log.push({ t: T5 - 864e5, tool: 'vib', level: 1, data: { spot: 'de', spotName: 'Motor DE', value: 0.02, unit: 'in/s', mode: 'sensor' } });
  const l = D.collect(s);
  assert.deepEqual(l.map(r => [r.spot, r.routeStatus, r.ncWhy, r.level]), [['Motor DE', '', '', 'GOOD'], ['Motor DE', 'Not checked', 'No access', 'CALL ACE'],
    ['Motor NDE', 'Not checked', 'No access', 'Not graded (not running)'], ['Machine', 'WATCH IT', '', 'GOOD']]);
  const z = await D.build(l, async () => null), f = readZip(bytes(z.parts)), r = csv(f.get('readings.csv').data), get = (row, n) => row[col(r, n)];
  // Later columns (the tech's take, Build 3.4) come after app_version; these keep their places.
  const av = col(r, 'app_version');
  assert.deepEqual(r.head.slice(av - 4, av + 1), ['route_status', 'not_checked_reason', 'earlier_recording', 'all_channels_file', 'app_version'], 'new columns at the end, older columns stay where they were');
  assert.ok(r.head.slice(av + 1).every(h => /^(tech_|amps_|grease|temperature_|thermal_|meter_screenshot$|bearing_)/.test(h)), 'only the newer route and bearing columns after app_version');
  assert.equal(col(r, 'not_graded'), av - 5);
  const de = r.rows.find(x => x[2] === 'Motor DE' && get(x, 'source') === 'PM route'), chk = r.rows.find(x => get(x, 'source') === 'Vibration check'), pump = r.rows.find(x => x[1] === 'SAMPLE pump');
  assert.equal(get(de, 'route_status'), 'Not checked'); assert.equal(get(de, 'not_checked_reason'), 'No access'); assert.equal(get(de, 'level'), 'CALL ACE');
  assert.equal(get(chk, 'route_status'), ''); assert.equal(get(chk, 'not_checked_reason'), '');
  assert.equal(get(pump, 'route_status'), 'WATCH IT'); assert.equal(get(pump, 'not_checked_reason'), '');
  assert.match(f.get('README.txt').data.toString(), /route_status \(PM route rows\)/);
  assert.match(f.get('README.txt').data.toString(), /not_checked_reason/);
  // reading.json (a recording is needed for a folder)
  const { sites, blobs } = sample.pointsSet(), it = sites[0].routes[1].items[0]; it.status = 'NC'; it.ncReason = 'Locked out';
  const z2 = await D.build(D.collect(sites, { runId: 'sample-run-b' }), async k => blobs.get(k) || null), f2 = readZip(bytes(z2.parts)), r2 = csv(f2.get('readings.csv').data);
  const nde = r2.rows.find(x => x[2] === 'Motor NDE' && x[10]), j = JSON.parse(f2.get(nde[10] + 'reading.json').data);
  assert.equal(j.route_status, 'Not checked'); assert.equal(j.not_checked_reason, 'Locked out');
  // old data with no status: blank, nothing breaks
  const l3 = D.collect(site5([{ machineId: 'm5', t: T5, points: [{ spotId: 'de', spot: 'Motor DE', vib: { overall: 0.02, t: T5 } }] }]));
  assert.equal(l3[0].routeStatus, ''); assert.equal(l3[0].ncWhy, '');
});

run();
