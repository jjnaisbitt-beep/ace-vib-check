// Landing page tests. Run: NODE_PATH=path/to/node_modules node tests/landing.test.js
const fs = require('fs'), path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const BASE = 'https://example.github.io/ace-vib-check/';
let pass = 0, fail = 0;
function ok(cond, name, extra) { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra || ''); } }

function load(url, opts = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', e => errors.push('console.error: ' + e));
  vc.on('jsdomError', e => errors.push('jsdomError: ' + (e && e.message)));
  const nav = [];
  const dom = new JSDOM(HTML, { url, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) { w.__aceNav = u => nav.push(u); if (opts.before) opts.before(w); } });
  return { dom, doc: dom.window.document, errors, nav };
}

(async () => {
  // 1. loads cleanly
  const { dom, doc, errors, nav } = load(BASE);
  ok(errors.length === 0, 'page loads without console errors', errors.join('\n'));
  ok(nav.length === 0, 'no forward without #site=');
  ok(doc.title === 'Ace Reliability | Maintenance tools backed by Ace Electric', 'title');
  const meta = n => (doc.querySelector(`meta[name="${n}"],meta[property="${n}"]`) || {}).content || '';
  ok(meta('description').length > 80, 'meta description');
  ok(meta('og:title') === doc.title && meta('og:description') && meta('og:type') === 'website', 'Open Graph tags');
  ok(meta('viewport').includes('width=device-width'), 'viewport meta');
  ok(doc.documentElement.lang === 'en', 'lang attribute');

  // 2. relative links point to planned paths, and files that exist already are there
  const planned = new Set(['', 'app/', 'app/route/', 'app/vibration/', 'app/sitemap/', 'app/cost/', 'app/settings/', 'app/report/',
    'app/demo/', 'plans/', 'accuracy/', 'app/icons/icon-180.png', 'app/icons/icon-192.png', 'app/shared/ace.css', 'assets/landing/landing.css']);
  const mustExist = ['app/icons/icon-180.png', 'app/icons/icon-192.png', 'app/shared/ace.css', 'assets/landing/landing.css'];
  const bad = [];
  doc.querySelectorAll('[href],[src]').forEach(el => {
    const raw = el.getAttribute('href') || el.getAttribute('src');
    if (/^(tel:|mailto:|https:\/\/)/.test(raw)) { if (/^https:/.test(raw) && !/^https:\/\/aceelectricmotor\.com/.test(raw)) bad.push('external ' + raw); return; }
    if (raw.startsWith('#')) { if (!doc.getElementById(raw.slice(1))) bad.push('missing anchor ' + raw); return; }
    if (/^\/|^\w+:/.test(raw)) { bad.push('not relative ' + raw); return; }
    const u = new URL(raw, BASE); const rel = u.pathname.replace('/ace-vib-check/', '');
    if (!planned.has(rel)) bad.push('unplanned ' + raw);
  });
  ok(bad.length === 0, 'all links relative and to planned paths', bad.join(', '));
  const missing = mustExist.filter(p => !fs.existsSync(path.join(ROOT, p)));
  ok(missing.length === 0, 'linked assets exist', missing.join(', '));
  ok(doc.querySelector('a[href="app/"]') && /Open the tools/.test(doc.querySelector('a.btn-primary[href="app/"]').textContent), 'Open the tools button');
  ok(doc.querySelector('a[href="tel:+12094646428"]') && /Talk to Ace/.test(doc.body.textContent), 'Talk to Ace tel link');
  ok([...doc.querySelectorAll('a[href="app/vibration/"]')].some(a => /Start a vibration check/.test(a.textContent)), 'Start a vibration check link');
  ok(doc.querySelector('a[href="plans/"]') && doc.querySelector('a[href="accuracy/"]'), 'links to plans and accuracy');
  const heroCta = doc.querySelector('.hero .cta');
  ok(heroCta && heroCta.querySelector('a.btn-primary[href="app/"]') && [...heroCta.querySelectorAll('a[href="app/demo/"]')].some(a => /Try the sample plant/.test(a.textContent)), 'hero: Open the tools plus Try the sample plant');
  ok(heroCta && heroCta.querySelectorAll('.btn-primary').length === 1, 'hero has one primary action');
  ok(fs.existsSync(path.join(ROOT, 'app/demo/index.html')), 'sample plant page exists');
  ok(doc.querySelector('a[href="app/report/"]') && /PDF/.test(doc.querySelector('#tools').textContent), 'report and PDF mentioned with a link');
  const send = doc.getElementById('send');
  ok(send && /What happens when you send to Ace/.test(send.textContent) && send.querySelectorAll('.sendflow li').length === 3 && send.querySelector('a[href="tel:+12094646428"]'), 'send to Ace explainer with a call option');
  ok(!/business day|within \d+ hours?|same day/i.test(doc.body.textContent), 'no response time promise');

  // 3. #site= forwards to the vibration check with the same hash
  const f = load(BASE + '#site=abc123&m=xyz');
  ok(f.nav.length === 1 && f.nav[0] === 'app/vibration/#site=abc123&m=xyz', 'forwards #site= to app/vibration/ with hash', JSON.stringify(f.nav));
  ok(new URL(f.nav[0], BASE + 'index.html').pathname === '/ace-vib-check/app/vibration/', 'forward resolves inside the site (index.html URL too)');
  const f2 = load(BASE + '?x=1#site=s1');
  ok(f2.nav[0] === 'app/vibration/?x=1#site=s1', 'forward keeps query string');
  const f3 = load(BASE + '#faq');
  ok(f3.nav.length === 0, 'plain anchors do not forward');

  // 4. headings in order
  const hs = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(h => +h.tagName[1]);
  let jump = null; hs.forEach((l, i) => { if (i && l > hs[i - 1] + 1) jump = `h${hs[i - 1]} then h${l} at #${i}`; });
  ok(hs.filter(l => l === 1).length === 1 && hs[0] === 1, 'exactly one h1, first');
  ok(!jump, 'heading levels never skip', jump);

  // 5. every image and svg has a text alternative
  const noAlt = [];
  doc.querySelectorAll('img').forEach(i => { if (!(i.getAttribute('alt') || '').trim()) noAlt.push('img ' + i.src); });
  doc.querySelectorAll('svg').forEach(s => {
    const hidden = s.closest('[aria-hidden="true"]');
    const labelled = s.closest('[role="img"][aria-label]');
    const titled = s.querySelector('title');
    if (!hidden && !labelled && !titled) noAlt.push('svg ' + s.outerHTML.slice(0, 60));
  });
  doc.querySelectorAll('[role="img"]').forEach(r => { if ((r.getAttribute('aria-label') || '').length < 20) noAlt.push('role=img without a real label'); });
  ok(noAlt.length === 0, 'every img and svg has a text alternative or is decorative', noAlt.join('\n'));

  // 6. copy rules: no dashes as punctuation, no hype, no AI tool names
  const text = doc.body.textContent + ' ' + [...doc.querySelectorAll('[aria-label],meta[content]')].map(e => e.getAttribute('aria-label') || e.content).join(' ');
  ok(!/[\u2013\u2014]| - | -- /.test(text), 'no dashes as punctuation in copy', (text.match(/.{20}(?:[\u2013\u2014]| - ).{20}/) || [])[0]);
  ok(!/revolutionary|game.?chang|cutting.?edge|AI-powered|\bAI\b|ChatGPT|Claude|GPT/i.test(text), 'no hype words or AI tool names');
  ok(/data stays on your phone|saved on your phone/i.test(text) && /no sign up|No\. There is no sign up/i.test(text), 'FAQ states no account and data on phone');
  ok(doc.querySelectorAll('.faq details').length >= 5, 'FAQ has at least 5 questions');
  ok(doc.querySelector('#tools') && doc.querySelectorAll('.tool').length === 4, 'four tools shown');
  ok(doc.querySelectorAll('.steps li').length === 5, 'five step how it works');

  // 6b. fact checks against the real app
  ok(!/motion sensor|accelerometer mode|phone.s accelerometer/i.test(doc.body.textContent), 'no phone motion sensor mode claimed');
  ok(!/testimonial|trusted by|\d+,?\d*\+? (plants|customers)/i.test(doc.body.textContent), 'no invented testimonials or customer counts');
  ok(/1952/.test(text) && /EASA accredited service center/.test(text) && /Stockton/.test(text), 'proof block: since 1952, EASA, Stockton');
  ok(/offline/i.test(doc.querySelector('.trust').textContent), 'works offline stated up front');
  ok(/aerial/i.test(doc.querySelector('#tools').textContent) && /whole site total/i.test(doc.querySelector('#tools').textContent), 'site map aerial and cost whole site total named');
  // Every in/s figure in a mockup carries the level the app would give it (vibration/index.html sensorLevel).
  const lvOf = v => v < 0.03 ? 1 : v < 0.07 ? 2 : v < 0.11 ? 3 : v <= 0.18 ? 4 : 5;
  const mis = [];
  doc.querySelectorAll('.s-row').forEach(r => { const m = /(\d*\.\d+) in\/s/.exec((r.querySelector("small") || r).textContent); const lv = r.querySelector('.lv'); if (m && lv && !lv.classList.contains('lv' + lvOf(+m[1]))) mis.push(r.textContent.trim()); });
  const vm = doc.querySelector('.mini.dark'); const big = vm && parseFloat(vm.querySelector('.big').textContent);
  if (vm && !vm.querySelector('.lv.lv' + lvOf(big))) mis.push('vibration mockup ' + big);
  ok(mis.length === 0, 'mockup levels match the app thresholds', mis.join(' | '));
  // Plan teaser names match the plans page data object exactly.
  const plansHtml = fs.readFileSync(path.join(ROOT, 'plans/index.html'), 'utf8');
  const pdom = new JSDOM(plansHtml, { url: BASE + 'plans/', runScripts: 'dangerously' });
  const planNames = pdom.window.AcePlans.data.plans.map(p => p.name);
  const teaser = [...doc.querySelectorAll('#plans .tier h3')].map(h => h.textContent.trim());
  ok(JSON.stringify(teaser) === JSON.stringify(planNames), 'plan teaser names match plans page', JSON.stringify(teaser) + ' vs ' + JSON.stringify(planNames));
  ok(JSON.stringify(planNames) === JSON.stringify(['Tool access', 'Ace Monitor', 'Ace Reliability Guard', 'Partner']), 'plan names as agreed');
  ok(!/\$\s?[1-9]/.test(doc.querySelector('#plans').textContent), 'teaser quotes no paid price');
  { const t = doc.body.textContent.replace(/Free USGS imagery|free space|hands-free/gi, ''); ok(!/\bfree\b|\$0(?![.\d])|no cost|cost nothing|for nothing/i.test(t) && !/\bfree\b/i.test(doc.querySelector('meta[name=description]').content + doc.querySelector('meta[property="og:description"]').content), 'nothing on the home page says the tools are free'); }

  // 6c. new tool features listed lightly, outside the hero
  const also = doc.getElementById('alsoTools');
  const alsoText = also ? also.textContent : '';
  ok(also && also.closest('#tools') && !doc.querySelector('.hero').contains(also), 'Also in the tools list sits in the tools section, not the hero');
  ok(['Mark a machine as fixed', 'Photo notes', 'Route schedule with due dates', 'Live sensor', 'spreadsheet', 'Trend lines'].every(w => alsoText.includes(w)), 'Also in the tools names the six new features', alsoText);
  ok(!/fixed|photo notes|due dates|trend lines/i.test(doc.querySelector('.hero').textContent), 'hero does not mention the new features');

  // 6d. stylesheet rules from the accessibility review
  const CSS = fs.readFileSync(path.join(ROOT, 'assets/landing/landing.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  ok((CSS.match(/\{/g) || []).length === (CSS.match(/\}/g) || []).length, 'landing.css braces balance (no unclosed @media block)');
  const pm = /@media print\s*\{([^{}]*\{[^{}]*\})*[^{}]*\}/.exec(CSS);
  ok(pm && !/sendflow|urgent|\.report/.test(pm[0]), 'screen styles are not trapped inside @media print');
  ok(!/(^|[;{\s])color:\s*var\(--(ace-red|alert|ok|lv\d)\)/.test(CSS), 'colored text uses the -ink tokens, not fill tokens');
  ok(!/min-height:\s*4[0-6]px/.test(CSS), 'no touch targets under 48 px');
  ok(/\.top[^{]*\{[^}]*safe-area-inset-left/.test(CSS) || /\.top \.wrap\s*\{[^}]*safe-area-inset-left/.test(CSS), 'top bar pads the landscape safe areas');
  ok(!/font[^;]*\.(6\d|7[0-4])rem/.test(CSS), 'no text under .75rem outside the mockups', (CSS.match(/[^\n]*\.(6\d|7[0-4])rem[^\n]*/) || [])[0]);
  ok(!doc.querySelector('[aria-live]:not(.ace-live)') || [...doc.querySelectorAll('[aria-live]')].every(e => e.children.length === 0), 'no big aria-live regions');

  // 7. returning user banner
  const r = load(BASE, { before: w => w.localStorage.setItem('ace-vib-check-v1', '{"x":1}') });
  ok(r.doc.getElementById('moved').classList.contains('back') && /Welcome back/.test(r.doc.getElementById('movedText').textContent), 'returning user sees welcome back banner');
  ok(r.errors.length === 0, 'returning user load has no errors', r.errors.join('\n'));

  // 8. page weight
  const kb = (fs.statSync(path.join(ROOT, 'index.html')).size + fs.statSync(path.join(ROOT, 'assets/landing/landing.css')).size) / 1024;
  ok(kb < 80, `page HTML+CSS under 80 KB (${kb.toFixed(1)} KB)`);
  ok(!/fonts\.googleapis|@import|<link[^>]+https?:/i.test(HTML), 'no external fonts or stylesheets');

  // 9. stylesheets parse in jsdom (loaded from disk)
  const cssErr = [];
  const vc = new VirtualConsole(); vc.on('jsdomError', e => cssErr.push(e.message)); vc.on('error', e => cssErr.push(String(e)));
  const fdom = await JSDOM.fromFile(path.join(ROOT, 'index.html'), { resources: 'usable', runScripts: 'dangerously', virtualConsole: vc });
  await new Promise(res => fdom.window.addEventListener('load', res));
  ok(fdom.window.document.styleSheets.length >= 2, 'both stylesheets load from disk');
  ok(cssErr.length === 0, 'no CSS or script errors loading from disk', cssErr.join('\n'));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
