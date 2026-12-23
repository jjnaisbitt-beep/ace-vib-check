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
  ok(/^Proposed/.test(doc.getElementById('saveTag').textContent), 'annual saving labeled as proposed');
  ok(doc.querySelector('[data-plan="free"] a[href="../app/demo/"]'), 'free plan offers the sample plant');
  const banner = doc.getElementById('proposalBanner');
  ok(banner && !banner.hidden && /Proposed pricing, for discussion\. Final pricing comes from Ace\./.test(banner.textContent), 'proposal banner is present and visible');
  const A = win.AcePlans;
  ok(A && A.data && Array.isArray(A.data.plans), 'single data object is exposed');
  const D = A.data;
  ok(D.plans.length === 4 && D.plans[0].id === 'free' && D.plans[0].monthly === 0, 'four plans, free first');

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
  const freeCta = doc.querySelector('[data-plan="free"] [data-plan-cta]');
  ok(freeCta && freeCta.getAttribute('href') === '../app/', 'free plan opens the tools, no sign up');
  ok(!doc.querySelector('form, input[type="password"], input[type="email"]'), 'no checkout, account or sign up form');
  const general = parseMailto(doc.getElementById('talkGeneral').getAttribute('href'));
  ok(general && general.to === EMAIL && general.subject, 'general Email Ace link is a valid mailto');

  // Prices come from the single data object
  const priceText = id => doc.querySelector('[data-plan="' + id + '"] [data-price]').textContent;
  const fmt = n => '$' + Math.round(n).toLocaleString('en-US');
  ok(priceText('monitor') === fmt(D.plans[1].monthly), 'Monitor price shows the data amount', priceText('monitor'));
  ok(priceText('guard') === fmt(D.plans[2].monthly), 'Guard price shows the data amount', priceText('guard'));
  ok(priceText('partner') === 'Custom', 'Partner shows Custom');
  D.plans[1].monthly = 444; D.plans[2].monthly = 1888; A.render();
  ok(priceText('monitor') === '$444' && priceText('guard') === '$1,888', 'changing the data object changes the cards');
  ok(doc.getElementById('compare').textContent.includes('$1,888'), 'changing the data object changes the table');
  D.repairDiscount.guard = 12; A.render();
  ok(doc.querySelector('[data-plan="guard"]').textContent.includes('12% off Ace repair labor'), 'feature tokens fill from the data object');
  A.setBilling('annual');
  ok(priceText('monitor') === fmt(444 * (1 - D.annualDiscount)), 'annual billing applies the discount from the data object', priceText('monitor'));
  ok(doc.querySelector('[data-billing="annual"]').getAttribute('aria-pressed') === 'true', 'billing switch state is announced');
  const annualMail = parseMailto(doc.querySelector('[data-plan="monitor"] [data-plan-cta]').getAttribute('href'));
  ok(annualMail.body.includes('annual billing'), 'mailto body follows the billing choice');
  doc.querySelector('[data-billing="monthly"]').click();
  ok(priceText('monitor') === '$444', 'clicking Monthly switches back');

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
  ok(doc.getElementById('billingStatus') && doc.getElementById('billingStatus').getAttribute('role') === 'status', 'billing change has a small status message');
  doc.querySelector('[data-billing="annual"]').click();
  ok(/yearly/.test(doc.getElementById('billingStatus').textContent), 'status says which prices show');
  doc.querySelector('[data-billing="monthly"]').click();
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

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
