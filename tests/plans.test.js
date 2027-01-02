// Tests for /plans/ and /accuracy/. Run: NODE_PATH=path/to/node_modules node tests/plans.test.js
'use strict';
const path = require('path');
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? ' :: ' + extra : '')); } };

// Paths the site plan (CONTRACT.md) defines, relative to the site root.
const PLANNED = new Set(['', 'plans/', 'accuracy/', 'probe/', 'app/', 'app/demo/', 'app/machine/', 'app/settings/', 'app/vibration/', 'app/route/',
  'app/sitemap/', 'app/cost/', 'app/report/', 'motor-cost/', 'app/shared/ace.css', 'app/shared/ace-logo.png',
  'app/icons/icon-180.png', 'app/icons/icon-192.png']);
const EXTERNAL_OK = [/^https:\/\/aceelectricmotor\.com\/?$/, /^https:\/\/easa\.com\//];
const EMAIL = 'j.naisbitt@aceelectricmotor.com';

function load(rel) {
  const file = path.join(ROOT, rel);
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e && (e.stack || e.message) || e)));
  vc.on('error', e => errors.push('console.error: ' + e));
  const html = fs.readFileSync(file, 'utf8');
  const dom = new JSDOM(html, { url: 'https://example.github.io/ace-vib-check/' + rel.replace(/index\.html$/, ''), runScripts: 'dangerously', virtualConsole: vc, pretendToBeVisual: true });
  return { dom, win: dom.window, doc: dom.window.document, errors, html };
}

function headingOrder(doc) {
  const hs = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(h => +h.tagName[1]);
  const h1s = hs.filter(n => n === 1).length;
  let prev = 0, skip = null;
  hs.forEach((n, i) => { if (i === 0 && n !== 1) skip = 'first heading is h' + n; if (n > prev + 1 && prev) skip = skip || ('h' + prev + ' then h' + n); prev = n; });
  return { h1s, skip, count: hs.length };
}

function checkLinks(doc, win, label) {
  const base = new URL('https://example.github.io/ace-vib-check/');
  const bad = [];
  doc.querySelectorAll('a[href], link[href], img[src]').forEach(el => {
    const raw = el.getAttribute('href') || el.getAttribute('src');
    if (/^(mailto:|tel:)/.test(raw)) return;
    if (raw.startsWith('#')) { if (!doc.getElementById(raw.slice(1))) bad.push(raw + ' (missing anchor)'); return; }
    if (/^https?:/.test(raw)) { if (!EXTERNAL_OK.some(r => r.test(raw))) bad.push(raw); return; }
    const abs = new URL(raw, win.location.href);
    if (!abs.href.startsWith(base.href)) { bad.push(raw + ' (outside site)'); return; }
    const rel = abs.pathname.slice(base.pathname.length);
    if (!PLANNED.has(rel)) bad.push(raw + ' -> ' + rel);
  });
  ok(bad.length === 0, label + ': every link points to a planned path', bad.join(', '));
}

function noDashes(doc, label) {
  const c = doc.body.cloneNode(true); c.querySelectorAll('script,style,noscript').forEach(n => n.remove());
  const text = c.textContent;
  const hits = text.match(/[\u2013\u2014]|\s-\s/g);
  ok(!hits, label + ': no dashes used as punctuation in copy', hits && hits.slice(0, 3).join('|'));
}

function noToolNames(doc, label) {
  const hits = doc.documentElement.outerHTML.match(/\b(ChatGPT|OpenAI|Claude|Anthropic|Gemini|Grok|Copilot|GPT-\d)\b/gi);
  ok(!hits, label + ': no AI tool names', hits && hits.join(','));
}

function parseMailto(href) {
  const m = /^mailto:([^?]+)\?(.*)$/.exec(href);
  if (!m) return null;
  const q = {};
  m[2].split('&').forEach(kv => { const i = kv.indexOf('='); q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); });
  return { to: decodeURIComponent(m[1]), subject: q.subject, body: q.body, raw: m[2] };
}

// ---------------------------------------------------------------- plans
console.log('plans/index.html');
{
  const { win, doc, errors, html } = load('plans/index.html');
  ok(errors.length === 0, 'loads without script errors', errors.join(' | '));
  ok(!doc.querySelector('[data-billing], #saveTag'), 'no monthly or annual switch');
  ok(doc.querySelector('[data-plan="free"] a[href="../app/demo/"]'), 'free plan offers the sample plant');
  const banner = doc.getElementById('proposalBanner');
  ok(banner && !banner.hidden && /priced per machine\. Ace gives the price/.test(banner.textContent), 'pricing banner says per machine, priced by Ace');
  const A = win.AcePlans;
  ok(A && A.data && Array.isArray(A.data.plans), 'single data object is exposed');
  const D = A.data;
  ok(D.plans.length === 4 && D.plans[0].id === 'free' && D.plans[0].monthly == null && D.plans[0].paid && D.plans[0].name === 'Tool access', 'four plans, paid tool access first (no price set)');

  const cards = [...doc.querySelectorAll('#plans [data-plan]')];
  ok(cards.length === 4, 'four plan cards rendered');
  ok(doc.querySelectorAll('#compare tbody tr').length === D.compare.length && doc.querySelectorAll('#compare thead th').length === 5, 'comparison table rendered from data');

  // Paid plan buttons build a valid mailto
  D.plans.filter(p => p.paid).forEach(p => {
    const a = doc.querySelector('[data-plan="' + p.id + '"] [data-plan-cta]');
    ok(a && a.textContent.trim() === 'Talk to Ace about this plan', p.name + ': button label');
    const m = a && parseMailto(a.getAttribute('href'));
    ok(m && m.to === EMAIL, p.name + ': mailto goes to ' + EMAIL, a && a.getAttribute('href').slice(0, 60));
    ok(m && m.subject && m.subject.includes(p.name) && m.subject.length < 80, p.name + ': short subject names the plan', m && m.subject);
    ok(m && m.body && m.body.includes(p.name) && m.body.length < 400, p.name + ': prefilled body names the plan');
    ok(m && !/[ \n<>"]/.test(m.raw) && !/\+/.test(m.raw), p.name + ': subject and body are percent encoded (no raw spaces, no plus signs)');
    ok(m && !/\$/.test(m.body), p.name + ': body does not quote a price');
    const tel = doc.querySelector('[data-plan="' + p.id + '"] a[href^="tel:"]');
    ok(tel && tel.getAttribute('href') === 'tel:+12094646428', p.name + ': tel link');
  });
  ok(!/\bfree\b|\$0\b|no cost|cost nothing/i.test(doc.querySelector('main').textContent), 'nothing on the plans page says the tools are free');
  ok(!doc.querySelector('form, input[type="password"], input[type="email"]'), 'no checkout, account or sign up form');
  const general = parseMailto(doc.getElementById('talkGeneral').getAttribute('href'));
  ok(general && general.to === EMAIL && general.subject, 'general Email Ace link is a valid mailto');

  // Prices come from the single data object
  const priceText = id => doc.querySelector('[data-plan="' + id + '"] [data-price]').textContent;
  const fmt = n => '$' + Math.round(n).toLocaleString('en-US');
  ok(['free', 'monitor', 'guard'].every(id => priceText(id) === 'Per machine') && priceText('partner') === 'Custom', 'every level shows per machine, Partner custom; no amounts');
  ok(!/\$\s?\d/.test(doc.querySelector('main').textContent), 'no dollar amounts anywhere on the plans page');
  ok(D.plans.every(p => p.monthly == null), 'no monthly amounts in the data');
  ok(/per machine/i.test(doc.getElementById('compare').textContent), 'comparison table says per machine');
  D.repairDiscount.guard = 12; A.render();
  ok(doc.querySelector('[data-plan="guard"]').textContent.includes('12% off Ace repair labor'), 'feature tokens fill from the data object');
  const mail = parseMailto(doc.querySelector('[data-plan="monitor"] [data-plan-cta]').getAttribute('href'));
  ok(/per machine price/.test(mail.body) && !/billing/.test(mail.body), 'mailto asks for a per machine price');

  // No dollar amounts hard coded in the page markup (outside the data script)
  const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
  ok(!/\$\s?\d/.test(markup), 'no prices hard coded outside the data object');
  const dataScript = [...doc.querySelectorAll('script')].find(s => s.textContent.includes('const ACE_PLANS'));
  ok(dataScript && dataScript === doc.querySelectorAll('script')[0] && dataScript.textContent.indexOf('EDIT PRICES') < 400, 'data object is at the top of the first script');

  const h = headingOrder(doc);
  ok(h.h1s === 1 && !h.skip, 'headings in order, one h1', h.skip);
  ok(/Talk to Ace/.test(doc.body.textContent) && /How a trial works/.test(doc.body.textContent) && /30 days/.test(doc.body.textContent), 'trial section present');
  const faq = [...doc.querySelectorAll('.faq summary')].map(s => s.textContent);
  ok(faq.some(t => /contract/i.test(t)) && faq.some(t => /vibration program/i.test(t)) && faq.some(t => /repairs/i.test(t)), 'FAQ covers contract length, existing program, repairs');
  ok([...doc.querySelectorAll('.faq details')].some(d => /Do we have to use Ace for repairs/.test(d.textContent) && /\bNo\./.test(d.textContent)), 'repairs answer is No');
  ok(doc.querySelector('link[rel="stylesheet"]').getAttribute('href') === '../app/shared/ace.css', 'uses shared ace.css');
  ok(!doc.getElementById('plans').hasAttribute('aria-live') && !doc.querySelector('[aria-live]'), 'plan cards are not a live region');
  ok([...doc.querySelectorAll('#compare .no')].every(n => n.getAttribute('aria-hidden') === 'true' && n.nextElementSibling && n.nextElementSibling.textContent === 'Not included'), 'not included marks carry screen reader text');
  const pcss = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
  ok(/\.no\s*\{\s*color:\s*var\(--muted\)/.test(pcss), 'not included mark uses --muted (readable in sun)');
  ok(!/(^|[;{\s])color:\s*(var\(--(ace-red|alert|ok|watch)\)|#8a5f00)/.test(pcss), 'plans: colored text uses the -ink tokens');
  ok(!/min-height:\s*4[0-6]px/.test(pcss), 'plans: no touch targets under 48 px');
  ok(/safe-area-inset-left/.test(pcss), 'plans: top bar pads the landscape safe areas');
  const also = doc.getElementById('alsoTools');
  ok(also && ['Mark a machine as fixed', 'Photo notes', 'Route schedule with due dates', 'Live sensor', 'spreadsheet', 'Trend lines'].every(w => also.textContent.includes(w)), 'Also in the tools list on the plans page');
  checkLinks(doc, win, 'plans');
  noDashes(doc, 'plans');
  noToolNames(doc, 'plans');
  ok([...doc.querySelectorAll('.btn, .billing button, .faq summary')].every(b => !/btn-sm/.test(b.className) || b.closest('.mk-top')), 'small buttons only in the top bar');
}

// ---------------------------------------------------------------- accuracy
console.log('accuracy/index.html');
{
  const { win, doc, errors } = load('accuracy/index.html');
  ok(errors.length === 0, 'loads without errors', errors.join(' | '));
  const h = headingOrder(doc);
  ok(h.h1s === 1 && !h.skip, 'headings in order, one h1', h.skip);
  ok(/What a phone can and can.t measure/.test(doc.querySelector('h1').textContent), 'title heading');
  const t = doc.body.textContent.replace(/\s+/g, ' ');
  ['0.03', '0.07', '0.11', '0.18'].forEach(v => ok(t.includes(v), 'level split ' + v + ' in/s shown'));
  ok(/ISO 10816-1/.test(t), 'cites ISO 10816-1');
  ok(/zone edges of ISO 10816-1 for small machines, as carried into ISO 20816-1/.test(t) && /ISO 20816-1:2026 \(published 2026-10-28\), has not been checked against these limits yet/.test(t) && !/Since revised/.test(t),
    'edition wording: limits on the 10816-1 zone edges as carried into 20816-1; the 2026 edition not checked yet');
  ok(/2 Hz to 8,000 Hz/.test(t) && /per|maker/i.test(t), 'USB sensor range attributed to its maker');
  ok(/in\/s rms/.test(t), 'USB sensor gives in/s rms');
  ok(/can't/.test(t) && /Give a vibration number in in\/s/.test(t), 'mic gives no in/s number');
  ok(/room/i.test(t) && doc.querySelector('a[href="../probe/"]'), 'room noise and the mic probe link');
  ok(!doc.getElementById('motion') && !/Phone motion sensor/.test(t) && /doesn't use it/.test(t), 'no phone motion sensor mode, and says the check does not use it');
  ok(doc.querySelectorAll('.glance .card').length === 2, 'two ways to check at a glance');
  ok(!/120 Hz electrical marked/.test(t) && /\(1x\) and 2x marked/.test(t), 'spectrum claim matches the app (1x and 2x marked)');
  ok(/screening/i.test(t) && /not a diagnosis/i.test(t) && /Ace confirms/.test(t), 'screening, not a diagnosis, Ace confirms');
  ok(/bearing defect frequencies/i.test(t) && /motor electrical testing/i.test(t) && /Not a safety device/.test(t), 'what it does not do');
  ok(/All analysis runs on the phone/.test(t), 'privacy section');
  ['GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'].forEach((w, i) => ok(doc.querySelector('.lv.lv' + (i + 1)) && doc.querySelector('.lv.lv' + (i + 1)).textContent.includes(w), 'level ' + (i + 1) + ' ' + w + ' uses the shared badge'));
  ok(doc.querySelectorAll('#sources li').length >= 5, 'sources listed by name');
  ok(!/Recommended Practice for the Repair of Rotating Electrical Apparatus\.\s*\d/.test(t), 'no EASA body text copied');
  ok(doc.querySelectorAll('script').length === 0, 'static page, no scripts needed');
  const acss = [...doc.querySelectorAll('style')].map(s => s.textContent).join('\n');
  ok(!/(^|[;{\s])color:\s*var\(--(ace-red|alert|ok|watch)\)/.test(acss), 'accuracy: colored text uses the -ink tokens');
  ok(!/min-height:\s*4[0-6]px/.test(acss) && !/\.toc a[^}]*var\(--line-2\)/.test(acss), 'accuracy: 48 px targets and 3:1 outlines');
  ok(/safe-area-inset-left/.test(acss), 'accuracy: top bar pads the landscape safe areas');
  checkLinks(doc, win, 'accuracy');
  noDashes(doc, 'accuracy');
  noToolNames(doc, 'accuracy');
}

// ---------------------------------------------------------------- plans is one tap away (Jan 1: the owner had to follow a long chain of taps to find it)
// tests/browser/plans-one-tap.js checks the same thing on a 390 x 844 touch phone in a real browser.
{
  const fdoc = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')).window.document;
  const top = fdoc.querySelector('header.top');
  const hp = top && [...top.querySelectorAll('a[href="plans/"]')].filter(a => !a.closest('nav'));
  ok(hp && hp.length === 1 && /^Plans$/.test(hp[0].textContent.trim()), 'front page: the header has a Plans link outside the section menu (the menu is hidden on phones)');
  const css = fs.readFileSync(path.join(ROOT, 'assets/landing/landing.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const cls = hp && hp[0] && hp[0].className.split(/\s+/)[0];
  const base = cls && new RegExp('(^|\\n)\\.' + cls + '\\s*\\{([^}]*)\\}').exec(css);
  ok(base && /display:\s*inline-flex/.test(base[2]) && /min-height:\s*var\(--tap\)/.test(base[2]), 'front page: the header Plans link shows by default, 48 px tall');
  const hides = [...css.matchAll(new RegExp('@media\\s*\\(([^)]*)\\)\\s*\\{[^@]*\\.' + cls + '\\s*\\{\\s*display:\\s*none', 'g'))].map(m => m[1]);
  ok(hides.length === 1 && /min-width:\s*900px/.test(hides[0]), 'front page: the header Plans link is hidden only where the full menu shows (900 px and wider)', hides.join(' | '));
  ok(/@media\s*\(min-width:\s*900px\)\s*\{\s*\.top nav\s*\{\s*display:\s*flex/.test(css), 'front page: the full menu still shows from 900 px');

  const ahtml = fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
  const adoc = new JSDOM(ahtml).window.document;
  // Build 3.6: Home's All tools list (closed until tapped) has Plans too; apart from it, one quiet footer link
  const al = [...adoc.querySelectorAll('main a[href^="../plans/"]')].filter(a => !a.closest('#allTools'));
  ok(adoc.querySelectorAll('#allTools a[href="../plans/?from=app"]').length === 1, 'app Home: All tools has one Plans entry');
  ok(al.length === 1 && al[0].closest('.foot') && !al[0].closest('.fo-only'), "app Home: one quiet Plans link in the footer, shown to new and returning users");
  ok(al[0] && new URL(al[0].getAttribute('href'), 'https://example.github.io/ace-vib-check/app/').pathname === '/ace-vib-check/plans/' && !al[0].hasAttribute('target'), 'app Home: the link opens plans/ in the same tab');
  ok(al[0] && /from=app/.test(al[0].getAttribute('href')), 'app Home: the link tells the plans page it came from the app');
  const shell = fs.readFileSync(path.join(ROOT, 'app/shared/shell.js'), 'utf8');
  ok(!/plans/i.test(shell), 'app: the bottom bar is untouched (no Plans tab)');

  const pl = u => new JSDOM(fs.readFileSync(path.join(ROOT, 'plans/index.html'), 'utf8'), { url: u, runScripts: 'dangerously', virtualConsole: new VirtualConsole() }).window.document;
  const fromApp = pl('https://example.github.io/ace-vib-check/plans/?from=app').getElementById('toolsBtn');
  const direct = pl('https://example.github.io/ace-vib-check/plans/').getElementById('toolsBtn');
  ok(fromApp && fromApp.textContent === 'Back to the tools' && fromApp.getAttribute('href') === '../app/' && fromApp.closest('header'), 'plans page opened from the app: header button reads Back to the tools and goes to the app');
  ok(direct && direct.textContent === 'Open tools', 'plans page opened directly: header button still reads Open tools');
  const ld = fdoc.querySelector('script[type="application/ld+json"]');
  ok(ld && !/"price"\s*:\s*"?0"?/.test(ld.textContent), 'front page: search data does not list the tools at a price of 0');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
