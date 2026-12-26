#!/usr/bin/env node
// Builds the claude.ai artifact copy of the app. The normal site (app/) is not changed.
//   node tools/build-artifact.mjs [outDir]      (default /home/user/ace-app-preview)
//   ACE_ART_OUT=/tmp/my-preview node tools/build-artifact.mjs    (same as giving outDir; a folder outside /home/user is fine for tests)
// What the copy gets, on top of app/:
//   - shared/artifact-mode.js (from tools/artifact/) and demo/demo.js loaded first on every page (and shared/sample-signal.js on the
//     pages that record: the sample plant's own made-up readings): in-memory storage when the
//     viewer blocks it, no service worker, the sample plant on first open, a sample reading when the mic is refused, downloads
//     through the viewer, a soft note when print is off, folder links opened as index.html, a small SAMPLE tag.
//   - shell.js: service worker registration skipped (artifact-mode.js also stubs it, in case the pattern moves).
//   - folder links written out as index.html in the copied HTML and JS where they are plain strings.
//   - index.html: a claude:search line (the viewer asks for one on every page).
// Left out: sw.js, offline.html (service worker only), demo/build-demo.js (a node script), vendor/leaflet (the street map; the
// sample plant uses its own drawing, and the site map says the street map isn't available when the file isn't there).
// At the end it checks that every relative src/href in the copied HTML points at a file in the copy, and lists the files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const APP = path.join(REPO, 'app');
const OUT_ARG = process.argv[2] || process.env.ACE_ART_OUT || '';
const OUT = path.resolve(OUT_ARG || '/home/user/ace-app-preview');
const SKIP = new Set(['sw.js', 'offline.html', 'demo/build-demo.js']);
const SKIP_DIRS = ['vendor/leaflet/'];
const warn = [];

if (!fs.existsSync(path.join(APP, 'index.html'))) { console.error('No app/index.html under', REPO); process.exit(1); }
if (!OUT.startsWith('/home/user/') && !OUT.startsWith('/tmp/') && !process.env.ACE_ANY_OUT) { console.error('The publish folder must be under /home/user (got ' + OUT + ').'); process.exit(1); }

// fresh output folder (only our own build: refuse to wipe a folder that doesn't look like one)
if (fs.existsSync(OUT)) {
  const marker = path.join(OUT, 'shared', 'artifact-mode.js');
  const empty = fs.readdirSync(OUT).length === 0;
  if (!empty && !fs.existsSync(marker)) { console.error(OUT + ' exists and is not an earlier artifact build. Move it away or pick another folder.'); process.exit(1); }
  fs.rmSync(OUT, { recursive: true, force: true });
}
fs.mkdirSync(OUT, { recursive: true });

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const abs = path.join(dir, e.name), rel = path.relative(APP, abs).split(path.sep).join('/');
    if (e.isDirectory()) { walk(abs); continue; }
    if (SKIP.has(rel) || SKIP_DIRS.some(d => rel.startsWith(d)) || /\.(md|map|test\.js)$/.test(e.name)) continue;
    files.push(rel);
  }
})(APP);

const depthPrefix = rel => '../'.repeat(rel.split('/').length - 1);

// Folder links as plain strings: "route/" -> "route/index.html", "../" -> "../index.html", "machine/?id=" -> "machine/index.html?id=".
// Only relative ones that stay inside the app, in href attributes and in a few string forms the pages use.
const FOLDERS = new Set(files.filter(f => f.endsWith('/index.html')).map(f => f.slice(0, -'index.html'.length)));
function folderFix(text, rel) {
  const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel) + '/';
  const ok = u => { // u is relative like "../route/" or "" ; resolve against this file's folder
    const r = path.posix.normalize(dir + u);
    if (r.startsWith('..')) return false;
    const f = r === '.' || r === './' ? '' : r.endsWith('/') ? r : r + '/';
    return f === '' ? true : FOLDERS.has(f);
  };
  return text.replace(/(href=)(["'])((?:\.\.\/|[a-z][\w-]*\/)*)([?#][^"']*)?\2/g, (m, h, q, u, qs) => {
    if (u === '') return m;               // href="", "#x", "?x" stay: same page
    if (/^(https?|mailto|tel|data|blob)/.test(u)) return m;
    return ok(u) ? `${h}${q}${u}index.html${qs || ''}${q}` : m;
  });
}

let patchedShell = false, patchedHub = false;
for (const rel of files) {
  const src = path.join(APP, rel), dst = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (!/\.(html|js)$/.test(rel) || rel.startsWith('vendor/')) { fs.copyFileSync(src, dst); continue; }
  let t = fs.readFileSync(src, 'utf8');
  if (rel.endsWith('.html')) {
    const pre = depthPrefix(rel);
    // sample-signal.js only where a reading is taken (it is 32 KB); it needs nothing else at load time.
    const records = /vib-live\.js|route\.js/.test(t) && !/sample-signal\.js/.test(t) && files.includes('shared/sample-signal.js');
    const inject = `<script src="${pre}shared/artifact-mode.js"></script><script src="${pre}demo/demo.js"></script>` + (records ? `<script src="${pre}shared/sample-signal.js"></script>` : '');
    if (/<meta charset[^>]*>/i.test(t)) t = t.replace(/<meta charset[^>]*>/i, m => m + '\n' + inject);
    else if (/<head[^>]*>/i.test(t)) t = t.replace(/<head[^>]*>/i, m => m + inject);
    else { warn.push(rel + ': no <head>, artifact mode not added'); }
    if (rel === 'demo/index.html') t = t.replace(/<script src="demo\.js"><\/script>\n?/, '');   // already loaded at the top
    t = folderFix(t, rel);
    if (rel === 'index.html' && !/name="claude:search"/.test(t)) {
      t = t.replace(/<\/title>/i, '</title>\n<meta name="claude:search" content="Ace Reliability is a phone app for a plant\'s machines: a PM route, a vibration check with live waveform and spectrum, a site map and running costs, with reports. It opens on a made-up sample plant. Dark screens with Ace red, big buttons and a bottom tab bar, like a field maintenance app.">');
    }
  }
  if (rel === 'shared/shell.js') {
    const re = /if \('serviceWorker' in navigator && location\.protocol === 'https:'\)/;
    if (re.test(t)) { t = t.replace(re, "if (!window.ACE_ARTIFACT && 'serviceWorker' in navigator && location.protocol === 'https:')"); patchedShell = true; }
  }
  if (rel === 'demo/index.html') {
    const re = /const HUB = '\.\.\/';/;
    if (re.test(t)) { t = t.replace(re, "const HUB = '../index.html';"); patchedHub = true; }
  }
  fs.writeFileSync(dst, t);
}
if (!patchedShell) warn.push('shell.js: service worker line not found (artifact-mode.js still stubs the service worker)');
if (!patchedHub && files.includes('demo/index.html')) warn.push('demo/index.html: HUB line not found (artifact-mode.js still fixes folder links)');

// artifact-mode.js
fs.copyFileSync(path.join(HERE, 'artifact', 'artifact-mode.js'), path.join(OUT, 'shared', 'artifact-mode.js'));
files.push('shared/artifact-mode.js');

// link check: every relative src/href in the copied HTML points at a file in the copy
const have = new Set(files);
const missing = [];
for (const rel of files.filter(f => f.endsWith('.html'))) {
  const t = fs.readFileSync(path.join(OUT, rel), 'utf8'), dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel) + '/';
  for (const m of t.matchAll(/\b(?:src|href)=["']([^"'#?]+)[^"']*["']/g)) {
    const u = m[1];
    if (/^[a-z]+:/i.test(u) || u.startsWith('//') || u.includes('${')) continue;
    const r = path.posix.normalize(dir + u);
    const target = r.endsWith('/') ? r + 'index.html' : r;
    if (target.startsWith('..')) { missing.push(`${rel}: ${u} (outside the app: the page shows a short note instead)`); continue; }
    if (!have.has(target)) missing.push(`${rel}: ${u}`);
  }
}

files.sort();
let bytes = 0; for (const f of files) bytes += fs.statSync(path.join(OUT, f)).size;
console.log(`Artifact build: ${files.length} files, ${(bytes / 1048576).toFixed(2)} MB in ${OUT}`);
if (warn.length) console.log('Warnings:\n  ' + warn.join('\n  '));
if (missing.length) console.log('Links that do not point at a file in the copy:\n  ' + missing.join('\n  '));
// the list publish_files wants: [{as, path}]
fs.writeFileSync(path.join(path.dirname(OUT), path.basename(OUT) + '.files.json'), JSON.stringify(files.map(f => ({ as: f, path: path.join(OUT, f) })), null, 1));
console.log(`File list for publishing: ${path.join(path.dirname(OUT), path.basename(OUT) + '.files.json')}`);
console.log('Declare capabilities: {"microphone": {}, "downloads": true}');
