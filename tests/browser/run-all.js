#!/usr/bin/env node
/* Runs the browser checks in a real Chrome, one file after another, and says which passed. GitHub runs this on every push (.github/workflows/tests.yml).
 *   CHROME=/path/to/chrome NODE_PATH=<playwright-core> node tests/browser/run-all.js [name ...] [--shard=1/3] [--shots=folder]
 * Serves the repository itself, with no caching. A check fails when it exits with an error, prints a FAIL or ERROR line, or takes over 6 minutes. */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..'), args = process.argv.slice(2), flag = n => { const a = args.find(x => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : ''; };
const SHOTS = path.resolve(flag('shots') || '/tmp/ace-shots'), names = args.filter(a => !a.startsWith('-')), TYPE = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webmanifest: 'application/manifest+json' };
function serve(root, port) {
  return new Promise(res => http.createServer((q, r) => {
    if (/favicon\.ico$/.test(q.url)) { r.writeHead(204); return r.end(); }      // Chrome asks for one by itself
    let f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!f.startsWith(root)) { r.writeHead(403); return r.end(); }
    try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); const b = fs.readFileSync(f); r.writeHead(200, { 'content-type': TYPE[f.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); } catch (e) { r.writeHead(404); r.end(); }
  }).listen(port, '127.0.0.1', res));
}
// What each older check was written to be given: the repository's port, or the app folder's own port. The rest take ACE_BASE.
const SITE = 8790, APP = 8771, GIVE = { 'place-pins.js': d => [`http://127.0.0.1:${SITE}/`, d], 'plans-one-tap.js': () => [`http://127.0.0.1:${SITE}/`], 'route-thermal.js': d => [String(SITE), d], 'route-words.js': d => [String(SITE), d], 'start-on-screen.js': d => [String(APP), d] };
(async () => {
  await serve(ROOT, SITE); await serve(path.join(ROOT, 'app'), APP); fs.mkdirSync('/tmp/sl', { recursive: true });
  let files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && f !== 'run-all.js' && (!names.length || names.some(n => f.includes(n)))).sort();
  if (flag('shard')) { const [n, of] = flag('shard').split('/').map(Number); files = files.filter((f, i) => i % of === n - 1); }
  let bad = 0;
  for (const f of files) {
    const dir = path.join(SHOTS, f.replace(/\.js$/, '')); fs.mkdirSync(dir, { recursive: true }); const t0 = Date.now();
    const env = Object.assign({}, process.env, { ACE_BASE: `http://127.0.0.1:${SITE}/app/`, ACE_SITE: `http://127.0.0.1:${SITE}/` }); if (!env.PW) env.PW = ROOT;
    const r = await new Promise(res => { const c = spawn(process.execPath, ['-r', path.join(__dirname, '..', 'lib', 'chrome.js'), path.join(__dirname, f), ...(GIVE[f] ? GIVE[f](dir) : [dir])], { env, cwd: dir }); let out = '', late = false;
      c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); const t = setTimeout(() => { late = true; c.kill('SIGKILL'); }, 360000); c.on('close', code => { clearTimeout(t); res({ code, out, late }); }); });
    const fails = r.out.split('\n').filter(l => /^(FAIL|ERROR|PAGEERROR)/.test(l)), ok = r.code === 0 && !fails.length && !r.late; if (!ok) bad++;
    console.log(`${ok ? 'pass' : 'FAIL'}  ${f}  (${((Date.now() - t0) / 1000).toFixed(0)} s)${r.late ? '  took too long' : ''}`); if (!ok || process.env.SHOW) console.log(r.out.split('\n').map(l => '      ' + l.slice(0, 600)).join('\n'));
  }
  console.log(`\n${files.length - bad} of ${files.length} browser checks passed. Pictures: ${SHOTS}`); process.exit(bad ? 1 : 0);
})();
