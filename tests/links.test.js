/* Crawl every .html page in the site and check links and basic page structure.
 *  - every relative href/src (a, link, script, img, source, iframe, video, audio, srcset, form action) points to a file,
 *    or to a folder with index.html; root-relative URLs ("/app/") are flagged because the site lives under /ace-vib-check/
 *  - #anchors point to an id on the page (same page, or the linked page)
 *  - <html lang>, viewport meta, a title, exactly one h1, no duplicate ids, alt on every img
 * Pass 1 reads the HTML as written. Pass 2 loads each page with its scripts (jsdom, offline) and checks the links and
 * structure of the rendered page too (the shell's header and nav, links pages build at runtime).
 * Usage: node tests/links.test.js [--static]   (--static skips pass 2)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { test, run, assert } = require('./lib/harness');
const { Session, SITE, BASE, ORIGIN, BASE_PATH, urlToFile } = require('./lib/page');

const STATIC_ONLY = process.argv.includes('--static');
const SKIP_DIRS = new Set(['tests', 'node_modules', '.git', '.github']);
const IGNORE = /^(mailto:|tel:|sms:|https?:|data:|javascript:|blob:|\/\/|about:|geo:|maps:|webcal:|whatsapp:|intent:)/i;

function htmlFiles(dir, out) {
  out = out || [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') && e.name !== '.well-known') continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) htmlFiles(f, out); }
    else if (e.name.endsWith('.html')) out.push(f);
  }
  return out;
}
const rel = f => path.relative(SITE, f).split(path.sep).join('/');
const pageUrl = f => BASE + rel(f).replace(/(^|\/)index\.html$/, '$1');

const idCache = new Map();
function idsOf(file) {
  if (!idCache.has(file)) {
    const doc = new JSDOM(fs.readFileSync(file, 'utf8'), { virtualConsole: new VirtualConsole() }).window.document;
    idCache.set(file, new Set([...doc.querySelectorAll('[id]')].map(e => e.id).concat([...doc.querySelectorAll('a[name]')].map(e => e.getAttribute('name')))));
  }
  return idCache.get(file);
}

/** Collect [attr value, where] pairs from a document. */
function refs(doc) {
  const out = [];
  const add = (el, attr) => { const v = el.getAttribute(attr); if (v != null) out.push({ v: v.trim(), where: `<${el.tagName.toLowerCase()} ${attr}>` }); };
  doc.querySelectorAll('a[href], area[href], link[href]').forEach(el => add(el, 'href'));
  doc.querySelectorAll('script[src], img[src], source[src], iframe[src], video[src], audio[src], track[src], embed[src], input[type=image][src]').forEach(el => add(el, 'src'));
  doc.querySelectorAll('video[poster]').forEach(el => add(el, 'poster'));
  doc.querySelectorAll('form[action]').forEach(el => add(el, 'action'));
  doc.querySelectorAll('img[srcset], source[srcset]').forEach(el => el.getAttribute('srcset').split(',').forEach(part => {
    const u = part.trim().split(/\s+/)[0]; if (u) out.push({ v: u, where: `<${el.tagName.toLowerCase()} srcset>` });
  }));
  return out;
}

/** Check one reference from a page. Returns an error string or null. */
function checkRef(v, base, ownFile, ownIds) {
  if (!v) return null;
  if (v.startsWith('#')) {
    if (v === '#' || v === '#top' || v.length < 2) return null;
    const id = decodeURIComponent(v.slice(1));
    return ownIds.has(id) ? null : `anchor ${v} has no matching id on this page`;
  }
  const sameOrigin = /^https?:/i.test(v) && (() => { try { return new URL(v).origin === ORIGIN; } catch (e) { return false; } })();
  if (!sameOrigin && IGNORE.test(v)) return null;
  if (v.startsWith('/') && !v.startsWith('//')) return `root-relative URL "${v}" breaks when the site is served from ${BASE_PATH}; use a relative path`;
  let u;
  try { u = new URL(v, base); } catch (e) { return `bad URL "${v}"`; }
  if (u.origin !== ORIGIN) return null;
  if (!u.pathname.startsWith(BASE_PATH)) return `"${v}" climbs above the site root`;
  const f = urlToFile(u.href);
  if (!f || !fs.existsSync(f)) {
    const p = decodeURIComponent(u.pathname.slice(BASE_PATH.length));
    return `"${v}" -> ${p || '(root)'}${p.endsWith('/') || !p ? 'index.html' : ''} does not exist`;
  }
  if (u.hash && u.hash.length > 1 && f.endsWith('.html') && f !== ownFile) {
    const id = decodeURIComponent(u.hash.slice(1));
    // app/work/ draws its screens from the address (#today, #pms, #board): a screen it has, not a place on the page
    const WORK_VIEWS = ['ace', 'askace', 'board', 'machine', 'machines', 'more', 'parts', 'pms', 'report', 'setup', 'tags', 'templates', 'today', 'work'];
    if (rel(f) === 'app/work/index.html' && WORK_VIEWS.includes(id.split('-')[0])) return null;
    if (!idsOf(f).has(id)) return `"${v}": ${rel(f)} has no id "${id}"`;
  }
  return null;
}

function structure(doc, { dynamic } = {}) {
  const probs = [];
  const html = doc.documentElement;
  if (!html.getAttribute('lang')) probs.push('<html> has no lang attribute');
  const vp = doc.querySelector('meta[name="viewport"]');
  if (!vp) probs.push('no <meta name="viewport">');
  else if (!/width=device-width/.test(vp.getAttribute('content') || '')) probs.push('viewport meta lacks width=device-width');
  const t = doc.querySelector('title');
  if (!t || !t.textContent.trim()) probs.push('no <title> (or it is empty)');
  const isRedirect = /http-equiv=["']?refresh/i.test(html.outerHTML);
  // count h1s a person can see: not inside [hidden], aria-hidden, a closed dialog, or display:none
  const win = doc.defaultView;
  const shown = el => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
    if (e.hidden || e.getAttribute('aria-hidden') === 'true' || (e.tagName === 'DIALOG' && !e.open)) return false;
    if (win && win.getComputedStyle && win.getComputedStyle(e).display === 'none') return false; } return true; };
  const all = [...doc.querySelectorAll('h1')], h1s = all.filter(shown).length;
  if (!isRedirect && h1s !== 1 && !(dynamic === 'skip-h1')) probs.push(`${h1s} visible <h1> element(s) (want exactly 1${all.length !== h1s ? `; ${all.length} in the page counting hidden ones` : ''})`);
  const seen = new Map();
  doc.querySelectorAll('[id]').forEach(e => seen.set(e.id, (seen.get(e.id) || 0) + 1));
  const dup = [...seen].filter(([, n]) => n > 1).map(([id, n]) => `${id} x${n}`);
  if (dup.length) probs.push('duplicate ids: ' + dup.slice(0, 10).join(', '));
  const noAlt = [...doc.querySelectorAll('img')].filter(i => !i.hasAttribute('alt')).map(i => i.getAttribute('src') || '(no src)');
  if (noAlt.length) probs.push('img without alt: ' + noAlt.slice(0, 5).join(', '));
  return probs;
}

const files = htmlFiles(SITE).sort();

test('found the site pages', ctx => {
  if (!files.length) return ctx.skip('no .html files in the site yet');
  ctx.note(files.length + ' pages: ' + files.map(rel).join(', '));
});

for (const f of files) {
  test(`static: ${rel(f)}`, () => {
    const src = fs.readFileSync(f, 'utf8');
    const doc = new JSDOM(src, { virtualConsole: new VirtualConsole() }).window.document;
    const ids = idsOf(f);
    const base = pageUrl(f);
    const probs = [];
    for (const r of refs(doc)) { const e = checkRef(r.v, base, f, ids); if (e) probs.push(`${r.where} ${e}`); }
    // Pages with scripts may add their h1 at runtime, so their h1 count is judged on the rendered page (pass 2).
    const hasScripts = !!doc.querySelector('script');
    probs.push(...structure(doc, { dynamic: hasScripts ? 'skip-h1' : undefined }));
    { const u = [...new Set(probs)]; assert.ok(!u.length, `${u.length} problem(s):\n  - ` + u.join('\n  - ')); }
  });
}

if (!STATIC_ONLY) {
  for (const f of files) {
    const r = rel(f);
    test(`rendered: ${r}`, async () => {
      const s = new Session({ settle: 120 });
      const page = r.replace(/(^|\/)index\.html$/, '$1');
      const p = await s.open(page);
      try {
        const doc = p.document;
        const probs = [];
        const ids = new Set([...doc.querySelectorAll('[id]')].map(e => e.id));
        for (const ref of refs(doc)) {
          const v = ref.v;
          // links built at runtime are often absolute same-origin URLs; checkRef judges those against the site folder too
          // app/work/ draws its screens from the address: '#work' is a screen there, not a place on the page
          const scr = p.window.App && p.window.App.views && /^#([a-z]+)/.exec(v); if (scr && p.window.App.views[scr[1]]) continue;
          const e = checkRef(v, p.url, f, ids);
          if (e) probs.push(`${ref.where} ${e}`);
        }
        probs.push(...structure(doc));
        if (p.errors.length) probs.push(...p.errors.slice(0, 5).map(x => 'script error: ' + x));
        { const u = [...new Set(probs)]; assert.ok(!u.length, `${u.length} problem(s):\n  - ` + u.join('\n  - ')); }
      } finally { s.close(); }
    }, { timeout: 30000 });
  }
}

run({ title: 'links.test.js: links and page structure' + (STATIC_ONLY ? ' (static only)' : '') });
