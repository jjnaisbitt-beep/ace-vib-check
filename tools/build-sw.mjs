#!/usr/bin/env node
// Rebuilds the precache block at the top of app/sw.js from the files that exist under app/.
// Usage: node tools/build-sw.mjs [siteRoot] [--check]
//   siteRoot  defaults to the folder above tools/
//   --check   change nothing; exit 1 if sw.js is out of date (for a pre-publish check)
// Safe to run any number of times: the version only changes when an app file (or sw.js outside the block) changes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 1.5 * 1024 * 1024;              // skip big binaries; they load on demand instead
const SKIP_DIRS = new Set(['tests', 'test', '__tests__', 'node_modules', 'start']);   // start: iPhone start screens (icons/start/), big and only read once
const SKIP_FILES = [/^\./, /\.test\.[cm]?js$/, /\.spec\.[cm]?js$/, /\.map$/, /\.(stl|py|psd|ai|zip|mov|mp4)$/i, /^Thumbs\.db$/i];
const START = '// <ace-precache>', END = '// </ace-precache>';

const args = process.argv.slice(2);
const check = args.includes('--check');
const root = resolve(args.find(a => !a.startsWith('--')) || join(dirname(fileURLToPath(import.meta.url)), '..'));
const appDir = join(root, 'app');
const swPath = join(appDir, 'sw.js');

const sha = buf => createHash('sha256').update(buf).digest('hex');

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name), st = statSync(full);
    if (st.isDirectory()) { if (!SKIP_DIRS.has(name) && !name.startsWith('.')) walk(full, out); continue; }
    if (SKIP_FILES.some(re => re.test(name))) continue;
    const rel = relative(appDir, full).split(sep).join('/');
    if (rel === 'sw.js') continue;
    if (st.size > MAX_BYTES) { console.log(`  skipped (over 1.5 MB): app/${rel}`); continue; }
    out.push(rel);
  }
  return out;
}

const src = readFileSync(swPath, 'utf8');
const a = src.indexOf(START), b = src.indexOf(END);
if (a < 0 || b < a) { console.error('build-sw: precache markers not found in app/sw.js'); process.exit(2); }
const lineEnd = src.indexOf('\n', a);
const before = src.slice(0, lineEnd + 1), after = src.slice(b);

const files = walk(appDir).sort();
const entries = files.map(rel => [rel, sha(readFileSync(join(appDir, rel))).slice(0, 12)]);
const version = sha(before + after + '\n' + entries.map(e => e.join(':')).join('\n')).slice(0, 12);
const bytes = files.reduce((n, rel) => n + statSync(join(appDir, rel)).size, 0);

const block = `const VERSION = '${version}';\nconst PRECACHE = [\n${entries.map(e => `  ${JSON.stringify(e)}`).join(',\n')}\n];\n`;
const next = before + block + after;

if (next === src) {
  console.log(`build-sw: up to date. version ${version}, ${files.length} files, ${(bytes / 1024).toFixed(0)} KB`);
} else if (check) {
  console.error(`build-sw: app/sw.js is out of date (run node tools/build-sw.mjs). would be version ${version}, ${files.length} files`);
  process.exit(1);
} else {
  writeFileSync(swPath, next);
  console.log(`build-sw: wrote app/sw.js. version ${version}, ${files.length} files, ${(bytes / 1024).toFixed(0)} KB`);
}
