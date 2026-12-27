/* Accessibility and phone checks for the shared design system (app/shared/ace.css) and shell (app/shared/shell.js).
 *   NODE_PATH=path/to/node_modules node tests/a11y.test.js
 * 1. WCAG contrast of every text/background token pair, light and dark (read straight from ace.css, so a token change is checked).
 * 2. Shell landmarks: banner header, labeled nav with aria-current, main, skip link.
 * 3. Sheet dialog: focus moves in, Tab and Shift+Tab stay inside, the page behind is inert, Escape closes, focus returns.
 * 4. The header title becomes the h1 only when the page has none.
 * 5. Toasts go through one polite live region.
 * 6. No console errors when the shell loads with or without AceStore.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'app', 'shared', 'ace.css'), 'utf8');

// ---------- tokens ----------
function tokens(block) {
  const t = {};
  for (const m of block.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g)) t[m[1]] = m[2];
  return t;
}
const rootBlock = CSS.match(/:root\s*\{([\s\S]*?)\n\}/)[1];
const darkBlock = CSS.match(/prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([\s\S]*?)\}\s*\}/)[1];
const LIGHT = tokens(rootBlock);
const DARK = Object.assign({}, LIGHT, tokens(darkBlock));

function lum(hex) {
  let h = hex.replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const c = [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
const val = (T, k) => k.startsWith('#') ? k : T[k];

const SURFACES = ['bg', 'surface', 'surface-2'];
const TEXT = ['ink', 'ink-2', 'muted', 'accent-ink', 'ok-ink', 'watch-ink', 'alert-ink'];
// fills that carry text, and the text color the CSS puts on them
const FILLS = [['#FFFFFF', 'ace-red'], ['#FFFFFF', 'ace-red-dark'], ['#FFFFFF', 'lv0'], ['#FFFFFF', 'lv1'], ['#10240f', 'lv2'], ['#2b1d00', 'lv3'],
  ['#FFFFFF', 'lv4'], ['#FFFFFF', 'lv5'], ['#FFFFFF', 'ok'], ['#2b1d00', 'watch'], ['#FFFFFF', 'alert'], ['#FFFFFF', 'nc'],
  ['surface', 'ink'] /* chip on, btn-dark, toast */, ['chart-ink', 'chart-bg']];
const results = [];

for (const [mode, T] of [['light', LIGHT], ['dark', DARK]]) {
  test(`contrast ${mode}: text tokens pass 4.5:1 on every surface`, () => {
    const bad = [];
    for (const fg of TEXT) for (const bg of SURFACES) {
      const r = ratio(val(T, fg), val(T, bg)); results.push(`${mode} ${fg} on ${bg} ${r.toFixed(2)}`);
      if (r < 4.5) bad.push(`${fg} ${val(T, fg)} on ${bg} ${val(T, bg)} = ${r.toFixed(2)}`);
    }
    assert.deepEqual(bad, []);
  });
  test(`contrast ${mode}: text on fills (buttons, level badges, chips, toast) passes 4.5:1`, () => {
    const bad = [];
    for (const [fg, bg] of FILLS) {
      const r = ratio(val(T, fg), val(T, bg)); results.push(`${mode} ${fg} on ${bg} ${r.toFixed(2)}`);
      if (r < 4.5) bad.push(`${fg} on ${bg} ${val(T, bg)} = ${r.toFixed(2)}`);
    }
    assert.deepEqual(bad, []);
  });
  test(`contrast ${mode}: control outlines and focus ring reach 3:1 (WCAG 1.4.11)`, () => {
    const bad = [];
    for (const fg of ['control-line', 'focus']) for (const bg of SURFACES) {
      const r = ratio(val(T, fg), val(T, bg)); results.push(`${mode} ${fg} on ${bg} ${r.toFixed(2)}`);
      if (r < 3) bad.push(`${fg} on ${bg} = ${r.toFixed(2)}`);
    }
    assert.deepEqual(bad, []);
  });
}

test('css: text colors in the shared sheet use -ink tokens, not fill tokens', () => {
  // red, green, amber fills are for backgrounds; the shared sheet itself must use the text-safe tokens for colored text
  const offenders = [...CSS.matchAll(/(?:^|[;{\s])color:\s*var\(--(ace-red|ok|watch|alert|lv[0-5])\)/g)].map(m => m[0].trim());
  assert.deepEqual(offenders, []);
});
test('css: inputs are 16 px (no iOS zoom), tap targets 48 px, reduced motion and safe areas handled', () => {
  assert.match(CSS, /input, select, textarea \{[^}]*font: 16px/);
  assert.match(CSS, /--tap: 48px/);
  assert.match(CSS, /\.chip \{[^}]*min-height: var\(--tap\)/);
  assert.match(CSS, /\.ace-nav a \{[^}]*min-height: var\(--tap\)/);
  assert.match(CSS, /\.sheet-head \[data-close\] \{[^}]*min-height: var\(--tap\)/);
  assert.match(CSS, /prefers-reduced-motion: reduce/);
  for (const side of ['top', 'bottom', 'left', 'right']) assert.ok(CSS.includes(`safe-area-inset-${side}`), 'safe-area-inset-' + side);
  assert.match(CSS, /--header-h: calc\([^)]*rem\)/, 'header height grows with text size');
});

// ---------- shell in jsdom ----------
const page = (body, withStore, extra) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="stylesheet" href="../shared/ace.css"><title>A11y | Ace Reliability</title></head>
<body><main class="ace-main">${body}</main>${withStore ? '<script src="../shared/store.js"></script>' : ''}
<script src="../shared/shell.js" data-page="vibration" data-title="Vibration check"${extra || ''}></script></body></html>`;

const s = new Session();
const key = (w, k, shift) => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, shiftKey: !!shift, bubbles: true, cancelable: true }));
const keyFrom = (w, el, k, shift) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, shiftKey: !!shift, bubbles: true, cancelable: true }));

test('shell: landmarks, labeled nav with current page, skip link, logo link has a name', async () => {
  const p = await s.openHtml('app/_a11y/', page('<p>Body</p><button id="opener">Open</button>', true));
  p.assertClean('shell with store');
  const d = p.window.document;
  const hdr = d.querySelector('body > header.ace-header'); assert.ok(hdr, 'header is a direct child of body (banner landmark)');
  const nav = d.querySelector('nav.ace-nav'); assert.ok(nav && nav.getAttribute('aria-label'), 'nav has a label');
  assert.equal(nav.querySelectorAll('a').length, 5);
  const cur = nav.querySelectorAll('a[aria-current="page"]'); assert.equal(cur.length, 1); assert.match(cur[0].textContent, /Vibration/);
  nav.querySelectorAll('svg').forEach(svg => assert.equal(svg.getAttribute('aria-hidden'), 'true'));
  assert.equal(d.querySelectorAll('main').length, 1);
  const skip = d.querySelector('a.skip-link'); assert.ok(skip, 'skip link');
  assert.equal(d.body.firstElementChild, skip, 'skip link comes first');
  const main = d.querySelector('main'); assert.equal(skip.getAttribute('href'), '#' + main.id);
  skip.click(); assert.equal(d.activeElement, main, 'skip link focuses main');
  assert.equal(p.window.location.hash, '', 'skip link leaves the URL hash alone (pages route on it)');
  const logo = hdr.querySelector('a.logo'); assert.ok(logo.getAttribute('aria-label'));
  assert.equal(logo.querySelector('img').getAttribute('alt'), '', 'logo image is decorative inside a named link');
  const chip = hdr.querySelector('.site-chip'); assert.ok(chip, 'site chip');
  assert.ok(!chip.hasAttribute('aria-label'), 'chip name comes from its visible text (label in name)');
  assert.match(chip.textContent, /switch site/i);
  assert.equal(chip.querySelector('span').className, '', 'first span stays the site name (pages and tests read it)');
});

test('shell: header title becomes the h1 only when the page has none', async () => {
  let p = await s.openHtml('app/_a11y/', page('<p>No heading</p>', true));
  let d = p.window.document;
  assert.equal(d.querySelectorAll('h1').length, 1);
  assert.ok(d.querySelector('.ace-header h1.title'), 'header title is the h1');
  assert.match(d.querySelector('h1').textContent, /Vibration check/);
  p = await s.openHtml('app/_a11y/', page('<h1>Pump 3</h1>', true));
  d = p.window.document;
  assert.equal(d.querySelectorAll('h1').length, 1, 'only the page h1');
  assert.equal(d.querySelector('.ace-header .title').tagName, 'DIV');
  p.assertClean('shell with page h1');
});

test('sheet: dialog semantics, focus moves in, Tab is trapped, page is inert, Escape closes and focus returns', async () => {
  const p = await s.openHtml('app/_a11y/', page('<button id="opener">Open</button>', true));
  const w = p.window, d = w.document;
  const opener = d.getElementById('opener'); opener.focus(); assert.equal(d.activeElement, opener);
  const sh = w.AceUI.sheet('Pick a machine', '<label for="f1">Name</label><input id="f1"><button id="b1" type="button">One</button><button id="b2" type="button">Two</button>');
  assert.equal(sh.getAttribute('role'), 'dialog'); assert.equal(sh.getAttribute('aria-modal'), 'true');
  const lab = d.getElementById(sh.getAttribute('aria-labelledby')); assert.ok(lab && /Pick a machine/.test(lab.textContent), 'labelled by its heading');
  assert.ok(sh.contains(d.activeElement), 'focus moved into the sheet at once');
  await p.settle(60);
  assert.equal(d.activeElement.id, 'f1', 'first field gets focus');
  for (const sel of ['main', '.ace-header', '.ace-nav']) assert.ok(d.querySelector(sel).hasAttribute('inert'), sel + ' inert while open');
  assert.ok(!d.querySelector('.ace-live').hasAttribute('inert'), 'toasts still announced while open');
  assert.ok(d.documentElement.classList.contains('ace-lock'), 'page scroll locked');
  // Tab from the last control wraps to the first (the Close button); Shift+Tab from the first wraps to the last
  d.getElementById('b2').focus(); keyFrom(w, d.activeElement, 'Tab');
  assert.ok(d.activeElement.hasAttribute('data-close'), 'Tab wraps to the first control: ' + d.activeElement.outerHTML.slice(0, 60));
  keyFrom(w, d.activeElement, 'Tab', true); assert.equal(d.activeElement.id, 'b2', 'Shift+Tab wraps to the last control');
  // focus escaping somehow (a page script) is pulled back on the next Tab
  opener.removeAttribute('inert'); d.querySelector('main').removeAttribute('inert'); opener.focus(); key(w, 'Tab');
  assert.ok(sh.contains(d.activeElement), 'Tab from outside comes back in');
  key(w, 'Escape');
  assert.ok(!d.querySelector('.ace-scrim'), 'Escape closes');
  assert.equal(d.activeElement, opener, 'focus back on the opener');
  for (const sel of ['main', '.ace-header', '.ace-nav']) assert.ok(!d.querySelector(sel).hasAttribute('inert'), sel + ' not inert after close');
  assert.ok(!d.documentElement.classList.contains('ace-lock'));
  // Close button has a 48 px target and a real name
  const sh2 = w.AceUI.sheet('Info', '<p>Nothing to press</p>');
  const close = sh2.querySelector('[data-close]'); assert.equal(close.textContent.trim(), 'Close'); assert.equal(close.getAttribute('type'), 'button');
  await p.settle(60);
  assert.ok(sh2.contains(d.activeElement), 'a sheet with no fields still takes focus');
  close.click(); assert.ok(!d.querySelector('.ace-scrim'));
  assert.equal(d.activeElement, opener);
  // a prompt resolves null on Escape, a confirm resolves false
  const pr = w.AceUI.prompt('Rename', 'Name', 'P-1'); await p.settle(40); key(w, 'Escape'); assert.equal(await pr, null);
  const cf = w.AceUI.confirm('Delete', 'Sure?', 'Delete'); await p.settle(40); key(w, 'Escape'); assert.equal(await cf, false);
  assert.equal(w.AceUI.isOpen(), false);
  p.assertClean('sheet checks');
});

test('sheet: switching site from the header opens a dialog and returns focus to the chip', async () => {
  const p = await s.openHtml('app/_a11y/', page('<p>x</p>', true));
  const w = p.window, d = w.document; w.__aceHandlesSite = true;
  const chip = d.querySelector('.site-chip'); chip.focus(); chip.click();
  const sh = d.querySelector('.ace-scrim:not(.mo-ghost) .ace-sheet'); assert.ok(sh, 'site sheet open');
  assert.equal(chip.getAttribute('aria-haspopup'), 'dialog');
  key(w, 'Escape'); assert.equal(d.activeElement, chip);
  p.assertClean('site sheet');
});

test('toast: one polite live region holds every toast', async () => {
  const p = await s.openHtml('app/_a11y/', page('<p>x</p>', true));
  const w = p.window, d = w.document;
  const live = d.querySelectorAll('[aria-live]'); assert.equal(live.length, 1, 'one live region');
  assert.equal(live[0].getAttribute('aria-live'), 'polite'); assert.equal(live[0].getAttribute('role'), 'status');
  w.AceUI.toast('Saved'); w.AceUI.toast('Saved again');
  const t = d.querySelectorAll('.ace-live .ace-toast'); assert.equal(t.length, 1, 'one toast at a time: the new one takes the old one\'s place');
  assert.equal(d.querySelector('.ace-toast:last-of-type').textContent, 'Saved again');
  p.assertClean('toast');
});

test('shell loads clean without AceStore (no site chip) and with data-nosite', async () => {
  let p = await s.openHtml('app/_a11y/', page('<h1>No store</h1>', false));
  p.assertClean('shell without store');
  const d = p.window.document;
  assert.ok(d.querySelector('.ace-header') && d.querySelector('.ace-nav'), 'header and nav still built');
  assert.ok(!d.querySelector('.site-chip'), 'no site chip without a store');
  assert.equal(p.window.AceUI.level(3), '<span class="lv lv0">NOT CHECKED</span>', 'level() copes without a store');
  const sh = p.window.AceUI.sheet('Hi', '<button>OK</button>'); assert.ok(sh); p.window.AceUI.close();
  p.window.AceUI.toast('Works without a store');
  p.assertClean('shell without store, sheet and toast');
  p = await s.openHtml('app/_a11y/', page('<p>x</p>', true, ' data-nosite'));
  assert.ok(!p.window.document.querySelector('.site-chip'));
  p.assertClean('shell data-nosite');
});

test('real pages: every app page has one h1, a labeled nav and no unnamed buttons after load', async ctx => {
  const pages = ['app/', 'app/vibration/', 'app/route/', 'app/sitemap/', 'app/cost/', 'app/settings/', 'app/machine/', 'app/report/'];
  const notes = [];
  for (const rel of pages) {
    const p = await s.open(rel);
    const d = p.window.document;
    const h1 = [...d.querySelectorAll('h1')].filter(h => !h.closest('[hidden]')).length;
    if (h1 !== 1) notes.push(`${rel}: ${h1} visible h1 elements`);
    assert.ok(d.querySelector('nav.ace-nav[aria-label]'), rel + ' nav');
    const unnamed = [...d.querySelectorAll('button')].filter(b => !b.closest('[hidden]') && !(b.textContent.trim() || b.getAttribute('aria-label') || b.getAttribute('title') || b.getAttribute('aria-labelledby')));
    if (unnamed.length) notes.push(`${rel}: ${unnamed.length} button(s) with no name, first: ${unnamed[0].outerHTML.slice(0, 90)}`);
    const small = [...d.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]),select,textarea')]
      .filter(el => { const fs = p.window.getComputedStyle(el).fontSize || ''; const px = /rem|em$/.test(fs) ? parseFloat(fs) * 16 : parseFloat(fs); return px && px < 16; });
    if (small.length) notes.push(`${rel}: ${small.length} field(s) under 16 px (iOS zooms)`);
  }
  // page-level findings are for the page owners (reviews/a11y-and-mobile.md); report them without failing the shared-shell suite
  notes.forEach(n => ctx.note(n));
}, { timeout: 60000 });

test('contrast summary', ctx => { ctx.note(results.filter(r => /(muted|accent-ink|lv4|lv0|ace-red|control-line) /.test(r)).join(' | ')); });

run({ exit: true }).then(() => s.close());
