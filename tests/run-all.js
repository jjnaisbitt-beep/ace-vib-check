#!/usr/bin/env node
/* Run every tests/*.test.js file, each in its own Node process with a timeout, and print a summary table.
 *   NODE_PATH=path/to/node_modules node tests/run-all.js            all files, 4 at a time
 *   node tests/run-all.js store links          only files whose name contains "store" or "links"
 *   node tests/run-all.js --verbose            print every file's full output, not just failing ones
 *   node tests/run-all.js --timeout=400 --jobs=2 --static
 * Needs jsdom (25 or 26) and Python 3. lib/canvas-standin.js stands in for the canvas package when it isn't installed; for one file:
 *   node -r ./tests/lib/canvas-standin.js tests/report.test.js
 * --static passes --static to links.test.js (skip loading pages with scripts). NODE_PATH defaults to the
 * node_modules next to the site folder if it isn't set. Exit code 1 if any file fails or times out.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const DIR = __dirname;
const args = process.argv.slice(2);
const flag = (name, def) => { const a = args.find(x => x.startsWith('--' + name + '=')); return a ? a.split('=')[1] : def; };
const VERBOSE = args.includes('--verbose') || args.includes('-v');
const TIMEOUT = Number(flag('timeout', 300)) * 1000;   // accuracy.test.js alone takes about 90 s
const JOBS = Math.max(1, Number(flag('jobs', Math.min(4, os.cpus().length || 2))));
const SHARD = flag('shard', '');                       // --shard=2/4: every fourth file, starting at the second
const filters = args.filter(a => !a.startsWith('-'));

const NODE_PATH = process.env.NODE_PATH || [path.resolve(DIR, '..', '..', 'node_modules'), path.resolve(DIR, '..', 'node_modules')].find(p => fs.existsSync(p)) || '';
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.test.js')).sort()
  .filter(f => !filters.length || filters.some(x => f.includes(x)))
  .filter((f, i) => { if (!SHARD) return true; const [n, of] = SHARD.split('/').map(Number); return i % of === n - 1; });

if (!files.length) { console.log('No test files match.'); process.exit(1); }

function runOne(file) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const extra = args.includes('--static') && file === 'links.test.js' ? ['--static'] : [];
    const child = spawn(process.execPath, ['-r', path.join(DIR, 'lib', 'canvas-standin.js'), path.join(DIR, file), ...extra], {
      cwd: path.resolve(DIR, '..'), env: Object.assign({}, process.env, { NODE_PATH, FORCE_COLOR: '0' }), stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '', timedOut = false;
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    const to = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, TIMEOUT);
    child.on('close', code => {
      clearTimeout(to);
      resolve(summarize(file, code, out, Date.now() - t0, timedOut));
    });
  });
}

function summarize(file, code, out, ms, timedOut) {
  const lines = out.split('\n');
  const count = re => lines.filter(l => re.test(l)).length;
  // counts: node:test summary (# pass N), else a final "N passed, M failed[, K skipped]" line, else count PASS/ok and FAIL/not ok lines
  let pass, fail, skip;
  const tapN = re => { const l = lines.find(x => re.test(x)); return l ? Number(l.match(re)[1]) : null; };
  const summary = lines.filter(l => /(\d+) passed,\s*(\d+) failed/.test(l)).pop();
  if (tapN(/^# pass (\d+)/) != null) { pass = tapN(/^# pass (\d+)/); fail = tapN(/^# fail (\d+)/) || 0; skip = (tapN(/^# skipped (\d+)/) || 0) + (tapN(/^# todo (\d+)/) || 0); }
  else if (summary) { const m = summary.match(/(\d+) passed,\s*(\d+) failed(?:,\s*(\d+) skipped)?/); pass = +m[1]; fail = +m[2]; skip = +(m[3] || count(/^\s*SKIP(PED)?\b/)); }
  else { pass = count(/^\s*(PASS|ok|✔)\b/); fail = count(/^\s*(FAIL|not ok|✖)\b/); skip = count(/^\s*SKIP(PED)?\b/); }
  const ok = !timedOut && code === 0;
  let firstErr = '';
  if (timedOut) firstErr = `timed out after ${TIMEOUT / 1000} s`;
  else if (!ok) {
    const l = lines.find(x => /^\s*(FAIL\b|not ok\b|✖)/.test(x)) || lines.find(x => /(Error|AssertionError|ERR_|Cannot find module|failed)/.test(x)) ||
      lines.filter(x => x.trim()).slice(-1)[0] || `exit code ${code}`;
    firstErr = l.trim();
  }
  if (!ok && fail === 0) fail = 1;
  return { file, ok, code, ms, pass, fail, skip, firstErr, out, timedOut };
}

async function main() {
  console.log(`Ace Reliability tests: ${files.length} file(s), ${JOBS} at a time, ${TIMEOUT / 1000} s timeout each\n`);
  const results = new Array(files.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(JOBS, files.length) }, async () => {
    while (next < files.length) {
      const i = next++;
      results[i] = await runOne(files[i]);
      const r = results[i];
      process.stdout.write(`${r.ok ? 'pass' : 'FAIL'}  ${r.file}  (${(r.ms / 1000).toFixed(1)} s)\n`);
    }
  }));

  for (const r of results) {
    if (VERBOSE || !r.ok) {
      console.log(`\n${'='.repeat(20)} ${r.file} ${r.ok ? '' : '(FAILED)'} ${'='.repeat(20)}`);
      const body = r.out.split('\n').filter(l => VERBOSE || !/^PASS\b/.test(l)).join('\n').trim();
      console.log(body.length > 20000 ? body.slice(0, 20000) + '\n... (output cut)' : body);
    }
  }

  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const w = Math.max(4, ...results.map(r => r.file.length));
  const rows = results.map(r => [r.file.padEnd(w), (r.ok ? 'pass' : r.timedOut ? 'TIMEOUT' : 'FAIL').padEnd(7),
    `${(r.ms / 1000).toFixed(1)}s`.padStart(6), String(r.pass).padStart(4), String(r.fail).padStart(4), String(r.skip).padStart(4), cut(r.firstErr, 90)]);
  console.log('\nSummary');
  console.log(['file'.padEnd(w), 'result ', '  time', 'pass', 'fail', 'skip', 'first error'].join('  '));
  console.log('-'.repeat(w + 45));
  rows.forEach(r => console.log(r.join('  ')));
  const bad = results.filter(r => !r.ok);
  const totals = results.reduce((a, r) => ({ pass: a.pass + r.pass, fail: a.fail + r.fail, skip: a.skip + r.skip }), { pass: 0, fail: 0, skip: 0 });
  console.log('-'.repeat(w + 45));
  console.log(`${results.length - bad.length}/${results.length} files passed; ${totals.pass} tests passed, ${totals.fail} failed, ${totals.skip} skipped.`);
  process.exit(bad.length ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
