#!/usr/bin/env node
// Runs the app's own vibration code, unchanged, on public labelled bearing and motor recordings, and counts what it says.
// See README.md in this folder. The data never goes in this repo: it lives under the public-data folder given by --data.
//
//   node tools/eval-public/eval.js --inspect [--sets ottawa-tv]          list files, variables and lengths (to fill in sets.json)
//   node tools/eval-public/eval.js [--sets a,b] [--per-class N] [--win 10] [--native] [--report file.md]
//
// Options: --data <root> (default /mnt/project-files/ace-app-swarm/public-data), --config <sets.json>, --out <folder for
// windows.csv> (default <data>/_results), --cache <scratch folder> (default /tmp/evalpub-cache), --per-class N (at most N files
// per class and stage, for a quick run), --win seconds (default 10), --native (run at the set's own rate instead of 48 kHz),
// --report <md> (write the summary tables there), --allow-unverified (run a set whose sets.json entry still has items to verify).
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const REPO = path.resolve(__dirname, '..', '..');
const AceVib = require(path.join(REPO, 'app/route/vib.js'));             // exactly the file the phone loads
const AceBearings = require(path.join(REPO, 'app/shared/bearings.js'));

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const has = k => args.includes('--' + k);
const DATA = opt('data', '/mnt/project-files/ace-app-swarm/public-data');
const CONF = JSON.parse(fs.readFileSync(opt('config', path.join(__dirname, 'sets.json')), 'utf8'));
const OUT = opt('out', path.join(DATA, '_results'));
const CACHE = opt('cache', '/tmp/evalpub-cache');
const WIN = Number(opt('win', 10));
const PER = Number(opt('per-class', 0));
const SR_PHONE = 48000;                     // the Digiducer and the phone's recordings
const FSG = AceVib.FS.A;                    // channel A full scale (115.6 g): x = g / FSG, as the app keeps a reading (sample x fsG = g)
const only = opt('sets', '') ? opt('sets', '').split(',') : Object.keys(CONF.sets);

function listFiles(dir, re) {
  const out = [];
  const walk = d => { for (const n of fs.readdirSync(d).sort()) { const f = path.join(d, n), s = fs.statSync(f); if (s.isDirectory()) walk(f); else if (re.test(n)) out.push(f); } };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}
function labelOf(set, file) {
  const rel = path.relative(path.join(DATA, set.dir), file);
  for (const r of set.labels || []) {
    const m = new RegExp(r.re).exec(rel);
    if (m) return { cls: r.class, stage: r.stage || (m.groups && m.groups.stage ? (set.stages || {})[m.groups.stage] || m.groups.stage : ''), unit: m.groups && m.groups.unit ? m.groups.unit : '' };
  }
  return null;
}
const load = (set, f) => (set.format === 'csv' ? L.readCsv(f) : L.readMat(f, path.join(CACHE, set.key)));

function inspect(key, set) {
  const files = listFiles(path.join(DATA, set.dir), new RegExp(set.files || '.'));
  console.log(`\n== ${key}: ${files.length} files under ${path.join(DATA, set.dir)}`);
  files.slice(0, Number(opt('n', 6))).forEach(f => {
    try { const r = load(set, f); console.log(path.relative(DATA, f), '|', JSON.stringify(labelOf(set, f)), '|', r.meta.vars.map(v => `${v.name}[${v.n}] ${v.min != null ? `min ${v.min.toPrecision(3)} max ${v.max.toPrecision(3)} rms ${v.rms.toPrecision(3)}` : ''}`).join('; '), JSON.stringify(r.meta.scalars)); }
    catch (e) { console.log(path.relative(DATA, f), 'ERROR', e.message); }
  });
  const un = files.filter(f => !labelOf(set, f)); if (un.length) console.log(`  ${un.length} files match no label rule, e.g. ${path.relative(DATA, un[0])}`);
}

const r2 = v => (v == null || !isFinite(v) ? '' : Math.round(v * 100) / 100);
const r4 = v => (v == null || !isFinite(v) ? '' : Math.round(v * 10000) / 10000);

function runSet(key, set, rows, notes) {
  const files = listFiles(path.join(DATA, set.dir), new RegExp(set.files || '.'));
  if (!files.length) { notes.push(`${key}: no files under ${path.join(DATA, set.dir)}`); return; }
  const f = set.bearing ? AceBearings.fromGeometry(set.bearing.z, set.bearing.d, set.bearing.D, set.bearing.deg || 0) : null;
  const seen = {};
  let skipped = 0;
  for (const file of files) {
    const lab = labelOf(set, file); if (!lab) { skipped++; continue; }
    const g = lab.cls + '|' + lab.stage; seen[g] = (seen[g] || 0) + 1; if (PER && seen[g] > PER) continue;
    let rec; try { rec = load(set, file); } catch (e) { notes.push(`${key}: ${path.relative(DATA, file)} not read: ${e.message}`); continue; }
    const raw = rec.get(set.accel.var);
    if (!raw) { notes.push(`${key}: ${path.relative(DATA, file)} has no ${set.accel.var}`); continue; }
    // To g, as the set documents: volts over sensitivity, or already in g.
    const k = set.accel.unit === 'V' ? 1 / set.accel.vPerG : set.accel.unit === 'm/s2' ? 1 / 9.80665 : 1;
    const fs0 = Number(rec.meta.scalars[set.fsVar]) > 0 ? Number(rec.meta.scalars[set.fsVar]) : set.fs;
    const gSig = raw.map(v => v * k);
    const sr = has('native') ? fs0 : SR_PHONE;
    const xs = L.resample(gSig, fs0, sr).map(v => v / FSG);
    const enc = set.speed && set.speed.kind === 'encoder' ? rec.get(set.speed.var) : null;
    const nWin = Math.max(1, Math.floor(xs.length / (WIN * sr) + 1e-9));
    for (let w = 0; w < nWin; w++) {
      const a = Math.floor(w * WIN * sr), b = nWin === 1 ? xs.length : Math.min(xs.length, Math.floor((w + 1) * WIN * sr));
      const x = xs.subarray(a, b);
      // The documented shaft speed: the encoder over this window, or the set's stated constant speed.
      let sp = null;
      if (enc) sp = L.encoderSpeed(enc, fs0, Math.floor(a / sr * fs0), Math.min(enc.length, Math.floor(b / sr * fs0)), set.speed.ppr);
      else if (set.speed && set.speed.hz > 0) sp = { hz: set.speed.hz, min: set.speed.hz, max: set.speed.hz };
      let clip = 0, pk = 0; for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > pk) pk = v; if (v >= 0.985) clip++; }
      const base = { set: key, file: path.relative(DATA, file), cls: lab.cls, stage: lab.stage, unit: lab.unit, win: w, seconds: r2(x.length / sr), short: x.length < WIN * sr - 1 ? 1 : 0, sr,
        trueHz: sp ? r2(sp.hz) : '', trueMin: sp ? r2(sp.min) : '', trueMax: sp ? r2(sp.max) : '', peakG: r2(pk * FSG), clipShare: r4(clip / x.length) };
      for (const mode of ['typed', 'none']) {
        if (mode === 'typed' && !sp) continue;
        const row = Object.assign({ mode }, base);
        try {
          const o = mode === 'typed' ? { fsG: FSG, typedRpm: Math.round(sp.hz * 60 * 10) / 10 } : { fsG: FSG };
          const out = AceVib.analyzeAuto(x, sr, o);
          row.rpmSource = out.rpmSource; row.oneXHz = r2(out.oneXHz); row.overall = out.overall; row.steady = out.steady ? 1 : 0; row.incomplete = out.incomplete ? 1 : 0;
          row.level5 = AceVib.level5(out.overall, out.twoXoverOneX, AceVib.limitsFor({ hp: set.hp }));
          row.twoX = out.twoXoverOneX == null ? r2(out.twoXInferred) : out.twoXoverOneX;
          row.stopped = AceVib.maybeStopped(x, sr, out) ? 1 : 0;
          row.knock = r2(AceVib.knock(x, sr).score);
          // Speed found in the reading (no speed given): right within 2% of the documented speed (or 2x/3x of it: called wrong).
          row.speed = mode === 'typed' ? 'typed' : !(out.oneXHz > 0) ? 'unclear' : !sp ? 'no-truth' : Math.abs(out.oneXHz - sp.hz) <= 0.02 * sp.hz ? 'right' : 'wrong';
          const blind = AceVib.bearingCheck(x, sr, FSG, AceVib.bearingRef(out));
          row.blind = L.outcome(lab.cls, blind, false); row.bFound = blind.found ? 1 : 0; row.bF0 = blind.f0 || ''; row.bOrder = blind.order || ''; row.bTopP = blind.topP || ''; row.bN = (blind.lines || []).length; row.bG = blind.g;
          row.bOn = blind.found && sp && f ? L.orderMatch(blind.top / sp.hz, f) : '';
          if (f) {
            const kb = AceVib.bearingCheck(x, sr, FSG, AceVib.bearingRef(out), { f, q: 0.0005, id: set.bearing.id, r: out });
            row.known = L.outcome(lab.cls, kb, true); row.kFound = kb.found ? 1 : 0; row.kRate = kb.rate || (kb.offRate ? 'off-rate' : ''); row.kNeed = kb.need || '';
            row.kRateOk = L.rateVerdict(lab.cls, kb.rate);
            row.kTell = kb.rates ? Object.entries(kb.rates).filter(([, r]) => r.tell).map(([n]) => n).join(' ') : '';
            row.kP = kb.rates ? Object.entries(kb.rates).map(([n, r]) => `${n}:${r.tell ? (r.p || 0) + (r.found ? '*' : '') : r.why}`).join(' ') : '';
          }
        } catch (e) { row.error = String(e.message).slice(0, 120); }
        rows.push(row);
      }
    }
  }
  if (skipped) notes.push(`${key}: ${skipped} files matched no label rule and were left out`);
}

// ---------- summary ----------
function tables(rows) {
  const md = [];
  const groups = {};
  rows.forEach(r => { const g = [r.set, r.cls, r.stage, r.mode].join('|'); (groups[g] = groups[g] || []).push(r); });
  const count = (list, k, v) => list.filter(r => r[k] === v).length;
  md.push('| Set | Class | Stage | Speed given | Windows | Blind: flagged | missed | false alarm | can\'t tell | Known rates: flagged | missed | false alarm | can\'t tell | named right | named wrong | Speed found right / wrong / unclear | Grade 1/2/3/4/5 |');
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  Object.keys(groups).sort().forEach(g => {
    const l = groups[g], [set, cls, stage, mode] = g.split('|');
    const hasK = l.some(r => r.known);
    const flag = k => count(l, k, 'flag') + count(l, k, 'flag-other');
    md.push(`| ${set} | ${cls} | ${stage || '-'} | ${mode} | ${l.length} | ${flag('blind')} | ${count(l, 'blind', 'miss')} | ${count(l, 'blind', 'false-alarm')} | ${count(l, 'blind', 'cant')} | `
      + (hasK ? `${flag('known')} | ${count(l, 'known', 'miss')} | ${count(l, 'known', 'false-alarm')} | ${count(l, 'known', 'cant')} | ${count(l, 'kRateOk', 'right')} | ${count(l, 'kRateOk', 'wrong') + count(l, 'kRateOk', 'named-on-non-bearing')} | ` : '- | - | - | - | - | - | ')
      + (mode === 'none' ? `${count(l, 'speed', 'right')} / ${count(l, 'speed', 'wrong')} / ${count(l, 'speed', 'unclear')}` : '-') + ` | ${[1, 2, 3, 4, 5].map(n => count(l, 'level5', n)).join('/')} |`);
  });
  const errs = rows.filter(r => r.error);
  if (errs.length) md.push('', `${errs.length} windows could not be run: ` + [...new Set(errs.map(r => r.error))].slice(0, 5).join('; '));
  return md.join('\n');
}

function main() {
  const rows = [], notes = [];
  for (const key of only) {
    const set = Object.assign({ key }, CONF.sets[key]);
    if (!CONF.sets[key]) { console.error('unknown set', key); continue; }
    if (has('inspect')) { inspect(key, set); continue; }
    if (!set.accel || !set.accel.var || !(set.labels || []).length) { notes.push(`${key}: not run: sets.json has no channel or label rules yet (run --inspect and fill them from the set's own README)`); continue; }
    if ((set.verify || []).length && !has('allow-unverified')) { notes.push(`${key}: not run: sets.json still lists items to verify (${set.verify.join('; ')}). Check them against the set's README, empty "verify", or pass --allow-unverified.`); continue; }
    const t0 = Date.now(); runSet(key, set, rows, notes); console.error(`${key}: ${rows.filter(r => r.set === key).length} runs in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  if (has('inspect')) return;
  fs.mkdirSync(OUT, { recursive: true });
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
  fs.writeFileSync(path.join(OUT, 'windows.csv'), [cols.join(',')].concat(rows.map(r => cols.map(c => { const v = r[c] == null ? '' : String(r[c]); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','))).join('\n') + '\n');
  const md = tables(rows) + (notes.length ? '\n\nNotes:\n' + notes.map(n => '- ' + n).join('\n') : '');
  if (opt('report')) fs.writeFileSync(opt('report'), md + '\n');
  console.log(md);
}
main();
