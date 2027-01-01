#!/usr/bin/env node
// Self-test of the harness on made-up recordings (make-synthetic.py): checks that MAT reading, scaling, the encoder speed,
// resampling, windows and the app's checks all connect. Says nothing about real machines. About 20 s.
//   node tools/eval-public/selftest.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const assert = require('assert');

const tmp = fs.mkdtempSync('/tmp/evalpub-selftest-');
const data = path.join(tmp, 'data'), out = path.join(tmp, 'out');
execFileSync('python3', ['-I', path.join(__dirname, 'make-synthetic.py'), path.join(data, 'ottawa-tv')], { stdio: 'inherit' });
execFileSync('node', [path.join(__dirname, 'eval.js'), '--data', data, '--sets', 'ottawa-tv', '--allow-unverified', '--out', out, '--cache', path.join(tmp, 'cache')], { stdio: ['ignore', 'ignore', 'inherit'] });
const lines = fs.readFileSync(path.join(out, 'windows.csv'), 'utf8').trim().split('\n');
const head = lines[0].split(','), rows = lines.slice(1).map(l => Object.fromEntries(l.split(',').map((v, i) => [head[i], v])));
const typed = rows.filter(r => r.mode === 'typed');
assert.strictEqual(rows.length, 16, '8 files x 2 runs');
typed.forEach(r => assert(Math.abs(Number(r.trueHz) - (r.stage === 'speed up' ? 24.1 : 25.9)) < 0.05, 'encoder speed ' + r.file + ' ' + r.trueHz));
rows.filter(r => r.cls === 'healthy').forEach(r => assert.notStrictEqual(r.blind, 'false-alarm', 'healthy flagged: ' + r.file));
typed.filter(r => r.cls === 'outer' || r.cls === 'inner').forEach(r => {
  assert.strictEqual(r.blind, 'flag', 'blind missed ' + r.file);
  assert.strictEqual(r.kRateOk, 'right', 'known rate not named right ' + r.file + ' ' + r.kRate);
});
fs.rmSync(tmp, { recursive: true, force: true });
console.log('selftest ok: 16 runs; encoder speed, healthy quiet, inner and outer flagged and named on made-up signals');
