/* Tiny test runner for the Ace Reliability tests (no npm needed).
 *   const { test, skip, run, assert } = require('./lib/harness');
 *   test('name', async () => { assert.equal(1, 1); });
 *   test('later', ctx => { if (!ready) return ctx.skip('page not built yet'); ... });
 *   run();   // prints PASS / FAIL / SKIPPED lines and a summary, exits 1 on any failure
 * Tests run in order (so a test can build on the one before it).
 */
'use strict';
const assert = require('node:assert/strict');
const tests = [];
const SKIP = Symbol('skip');

// ONLY=<regex> runs only the tests whose name matches (while working on one).
// SLOW=3 gives every test three times as long (GitHub's computers).
const SLOW = Number(process.env.SLOW) || 1;
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
function test(name, fn, opts) { if (ONLY && !ONLY.test(name)) return; tests.push({ name, fn, opts: opts || {} }); }
function skip(name, reason) { tests.push({ name, fn: c => c.skip(reason || 'skipped'), opts: {} }); }

async function run(opts) {
  opts = opts || {};
  const title = opts.title || require('path').basename(require.main ? require.main.filename : 'tests');
  let pass = 0, fail = 0, skipped = 0;
  const t0 = Date.now();
  console.log(`# ${title}`);
  for (const t of tests) {
    const ctx = { skip(reason) { const e = new Error(reason); e[SKIP] = true; throw e; }, notes: [], note(s) { this.notes.push(s); } };
    const s = Date.now();
    try {
      await withTimeout(Promise.resolve().then(() => t.fn(ctx)), (t.opts.timeout || 30000) * SLOW, t.name);
      pass++; console.log(`PASS     ${t.name}  (${Date.now() - s} ms)`);
      ctx.notes.forEach(n => console.log(`         note: ${n}`));
    } catch (e) {
      if (e && e[SKIP]) { skipped++; console.log(`SKIPPED  ${t.name}: ${e.message}`); continue; }
      fail++;
      console.log(`FAIL     ${t.name}: ${firstLine(e)}`);
      const detail = (e && e.stack ? e.stack : String(e)).split('\n').slice(1, 8).map(l => '         ' + l.trim()).join('\n');
      if (detail.trim()) console.log(detail);
      ctx.notes.forEach(n => console.log(`         note: ${n}`));
    }
  }
  console.log(`# ${pass} passed, ${fail} failed, ${skipped} skipped in ${Date.now() - t0} ms`);
  process.exitCode = fail ? 1 : 0;
  if (opts.exit !== false) setTimeout(() => process.exit(process.exitCode), 20).unref();
  return { pass, fail, skipped };
}
function firstLine(e) {
  if (!e) return String(e);
  const m = (e.message || String(e)).split('\n').filter(Boolean);
  return m.length ? m[0].slice(0, 300) : (e.name || 'Error');
}
function withTimeout(p, ms, name) {
  let to; const t = new Promise((_, rej) => { to = setTimeout(() => rej(new Error(`timed out after ${ms} ms: ${name}`)), ms); });
  return Promise.race([p, t]).finally(() => clearTimeout(to));
}

module.exports = { test, skip, run, assert };
