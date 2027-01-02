/* Spanish: every text the app shows has a Spanish version, blanks match, and the main screens show no English.
 * A new T('Some text') without Spanish fails here with the file and the text. Add it to app/work/es.js.
 * Not translated on purpose: letters to Ace (the shop reads them), what people typed, machine, part and place names, names of manuals. */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session, SITE } = require('./lib/page');
const APP = path.join(SITE, 'app');
const read = f => fs.readFileSync(path.join(APP, f), 'utf8');

// ---------- the dictionary, read from es.js without a browser ----------
const ES = Object.create(null), twice = [], rules = [];
(function () {
  const AceWords = o => Object.keys(o).forEach(k => { if (k in ES && ES[k] !== o[k]) twice.push(k); ES[k] = o[k]; }); AceWords.rules = rules; AceWords.has = s => !!ES[s];
  const T = s => ES[s] || byRule(s) || s; const window = { AceT: T, AceWords, AceStore: { allMachines: () => [{ machine: { name: 'Pump 9' } }] } };
  new Function('window', 'AceWords', read('work/es.js'))(window, AceWords);
})();
function byRule(s) { for (const [re, fn] of rules) { const m = String(s).match(re), r = m && fn(...m.slice(1)); if (r) return r; } return ''; }
const SPANISH = new Set(Object.values(ES));
const plain = s => !/[A-Za-z]{2}/.test(s.replace(/\{\w+\}/g, '')) || /^(\{\w+\} )?(HP|RPM|Hz|kW|OK|Ace|psi|gpm|oz)$/.test(s);   // nothing to translate
const known = s => plain(s) || s in ES || !!byRule(s);

// ---------- every string handed to T(), te(), N() or AceT() ----------
function strings(src) {
  const out = [], call = /(?:^|[^\w$.])(?:App\.|window\.)?(?:T|te|N|AceT)\(/g; let m;
  while ((m = call.exec(src))) {
    let i = call.lastIndex, depth = 0, lits = [];
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "'" || c === '"') { let j = i + 1; while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1; lits.push({ at: i, end: j + 1, depth, raw: src.slice(i, j + 1) }); i = j; }
      else if (c === '`') { while (++i < src.length && src[i] !== '`') if (src[i] === '\\') i++; }
      else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (!depth) break; depth--; }
      else if (c === ',' && !depth) break;
    }
    lits.forEach(l => {
      const before = src.slice(call.lastIndex, l.at).trimEnd().slice(-3), after = src.slice(l.end, i).trimStart().slice(0, 3);
      if (/[=!]==?$/.test(before) || /^[=!]==?/.test(after) || /\+$/.test(before) || /^['"] /.test(l.raw) || /^[+[]/.test(after) || /^:/.test(after) && /[{,]$/.test(before)) return;   // compared, glued or a key
      if (l.depth && !/:$/.test(before)) return;   // inside another call
      out.push(new Function('return ' + l.raw)());
    });
  }
  return out;
}
const FILES = fs.readdirSync(path.join(APP, 'work')).filter(f => /\.js$/.test(f) && !/^(es|i18n|art|qr)\.js$/.test(f)).map(f => 'work/' + f).concat('shared/shell.js');

test('every text in the code has Spanish', ctx => {
  let n = 0; const miss = [];
  FILES.forEach(f => { const l = strings(read(f)); n += l.length; l.forEach(s => { if (s && !known(s)) miss.push(f + ': ' + s); }); });
  assert.ok(n > 1200, 'the scan found only ' + n + ' texts, so it is not reading the files right');
  assert.deepEqual([...new Set(miss)], [], 'add these to app/work/es.js'); ctx.note(n + ' uses checked against ' + Object.keys(ES).length + ' translations and ' + rules.length + ' patterns');
});
// Texts that reach T() through a list, a map or n1(one, many): anything with a {blank}, both forms of n1(), the quick words, the headline.
test('texts that reach T() by another road have Spanish', () => {
  const miss = new Set(), lit = src => (src.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g) || []).map(x => { try { return new Function('return ' + x)(); } catch (e) { return ''; } });
  FILES.forEach(f => {
    const src = read(f), want = s => { if (s && !known(s)) miss.add(f + ': ' + s); };
    lit(src).filter(s => /^[A-Z0-9"{]/.test(s) && /\{[a-z]+\}/.test(s) && / /.test(s) && !/[<>$=;]/.test(s)).forEach(want);
    (src.match(/\bn1\([^()]*(?:\([^()]*\))?[^()]*?, *('(?:[^'\\]|\\.)*'), *('(?:[^'\\]|\\.)*')/g) || []).forEach(c => lit(c).forEach(want));
  });
  const job = read('work/job.js'); lit(job.slice(job.indexOf('const DANGER = ['), job.indexOf('function quickFor'))).concat(lit((job.match(/\['Worn', 'Loose'[^\]]*\]/) || [''])[0])).forEach(s => { if (!(s in ES)) miss.add('quick word: ' + s); });
  assert.deepEqual([...miss], [], 'add these to app/work/es.js');
});
test('a pattern never leaves half a sentence in English', () => {
  const half = new Set(); FILES.forEach(f => strings(read(f)).forEach(s => { const r = !plain(s) && !(s in ES) && byRule(s); if (r && EN.test(r.replace(/\{\w+\}/g, ''))) half.add(s + ' => ' + r); })); assert.deepEqual([...half], []);
});
test('blanks like {n} are the same on both sides, and no text is translated two ways', () => {
  const b = s => (s.match(/\{\w+\}/g) || []).sort().join(' ');
  assert.deepEqual(Object.keys(ES).filter(k => b(k) !== b(ES[k])), []); assert.deepEqual(twice, []);
  assert.deepEqual(Object.keys(ES).filter(k => !ES[k].trim()), []);
});
test('one voice: no tu or tus', () => assert.deepEqual(Object.values(ES).filter(s => /(^|[^\p{L}])(tu|tus|tú)(?!\p{L})/iu.test(s)), []));
test('condition words', () => {
  const W = { GOOD: 'BIEN', OKAY: 'ACEPTABLE', 'WATCH IT': 'VIGILAR', 'FIX SOON': 'REPARAR PRONTO', 'CALL ACE': 'LLAMAR A ACE', 'NOT CHECKED': 'SIN REVISAR' };
  Object.keys(W).forEach(k => assert.equal(ES[k], W[k])); ['Good', 'Okay', 'Watch it', 'Fix soon', 'Call Ace', 'Not checked'].forEach(k => assert.equal(ES[k].toUpperCase(), W[k.toUpperCase()]));
});
test('texts the engine builds', () => {
  const T = { 'Every 2 weeks': 'Cada 2 semanas', 'Every 3 months': 'Cada 3 meses', 'Every 5 years': 'Cada 5 años', '12 days late': '12 días tarde', '1 day late': '1 día tarde', '1 PM overdue': '1 preventivo atrasado', '3 PMs overdue': '3 preventivos atrasados', '4 repairs in 90 days': '4 reparaciones en 90 días',
    'Look into: Oil level': 'Ver hallazgo: nivel de aceite', 'Check Pump 9': 'Revisar Pump 9', 'Waiting: Ace': 'Espera: Ace', 'Leak, Noise': 'Fuga, ruido', 'Job 7: Seal dripping': 'Trabajo 7: Gotea el sello', 'Oil level: low again': 'Nivel de aceite: low again',
    'Problem: Oil level': 'Problema: Nivel de aceite', 'Problem: Bearing temperature 167 °F': 'Problema: Temperatura del balero 167 °F', 'Problem: Oil level and 2 more': 'Problema: Nivel de aceite y 2 más', 'Belt is torn and 1 more': 'Belt is torn y 1 más',
    'Guard missing, by the gearbox': 'Falta la guarda, by the gearbox', 'Reported urgent': 'Se reportó urgente', 'Urgent job open': 'Trabajo urgente abierto', 'Follow up: Oil level': 'Dar seguimiento: nivel de aceite',
    'Fixed: Leak. New seal, runs dry now.': 'Reparado: Fuga. New seal, runs dry now.', 'Never test through a drive. Do not run it dry.': 'Nunca hacer la prueba a través de un variador. No dejarla trabajar seca.' };
  Object.keys(T).forEach(k => assert.equal(ES[k] || byRule(k), T[k], k));
  ['the pump: it broke', 'Do not run it dry. Sam said so.', 'Ask Sam, then Luis', 'Check the roof', '5 bolts'].forEach(k => assert.equal(byRule(k), '', 'a person\'s own words stay as typed: ' + k));
});

// ---------- the real app in Spanish ----------
const EN = new RegExp('(?<![\\p{L}\\d-])(' + 'the and of for with is are your this that from every due done late check look open close add find see week weeks month months day days hours machine machines pump fan belt bearing by all new out or it job jobs part parts start save cancel delete name area type tag photo note yes size step steps work show back next pick pms report send last now today tomorrow waiting'.split(' ').join('|') + ')(?![\\p{L}\\d-])', 'iu');
test('the whole PM library has Spanish: titles, steps, units, notes and safety', async () => {
  await boot(); const w = p.window, W = [...w.AceTemplates.words()], num = x => (x.match(/\d[\d,.]*\d|\d/g) || []).sort().join(' ');
  assert.ok(W.length > 500); assert.deepEqual(W.filter(x => !known(x)), []);
  assert.deepEqual(W.filter(x => EN.test(w.AceT(x).replace(/U\.S\. Motors|[Oo]-ring|OFF/g, ''))), [], 'half English');
  // a number in a limit, an interval or a rule must not get lost on the way
  assert.deepEqual(W.filter(x => { const have = ' ' + num(w.AceT(x)) + ' '; return num(x).split(' ').filter(Boolean).some(n => !have.includes(' ' + n + ' ')); }), [], 'a number is missing in Spanish');
});
let s, p;
async function boot() {
  if (p) return; s = new Session(); p = await s.open('app/demo/'); await p.window.AceDemo.load(); p.window.AceStore.setSettings({ lang: 'es', who: 'Luis' }); await p.settle(100);
  p = await s.open('app/work/', { beforeParse(w) {   // write down every text asked for that has no Spanish
    let real; w.__miss = new Set(); Object.defineProperty(w, 'AceT', { configurable: true, get: () => real, set(f) { real = (k, v) => { w.__miss.add(String(k == null ? '' : k)); return f(k, v); }; } });
  } });
}
const data = w => { const S = w.AceStore, out = ['Ace Electric Motor & Pump Co.', 'Ace Electric Motor & Pump']; S.sites().forEach(x => { out.push(S.siteLabel(x), x.name, ...(x.people || []), 'Night shift', 'Sample tech'); x.machines.forEach(m => out.push(m.name, m.location, w.AceCMMS.areaOf(m), m.notes)); (x.parts || []).forEach(q => out.push(q.name, q.bin)); (x.wos || []).forEach(j => { (j.parts || []).forEach(q => out.push(q.name)); (j.notes || []).forEach(q => out.push(q.text)); }); });
  Object.values(w.AceTemplates.all).forEach(t => (t.src || []).forEach(q => out.push(q.name))); return [...new Set(out.filter(Boolean))].sort((a, b) => b.length - a.length); };
function visible(w) {
  const d = w.document, out = [], it = d.createTreeWalker(d.body, 4); let n;
  while ((n = it.nextNode())) { if (!n.parentElement.closest('script,style,#aaP')) out.push(n.textContent.replace(/\s+/g, ' ').trim()); }
  d.querySelectorAll('[aria-label],[placeholder],[title],[alt]').forEach(e => { if (!e.closest('#aaP')) ['aria-label', 'placeholder', 'title', 'alt'].forEach(a => out.push(e.getAttribute(a) || '')); });
  return out.filter(Boolean);
}
const SCREENS = { today: ['today'], machines: ['machines'], machine: ['machine-demo-m01', 'machine-demo-m02', 'machine-demo-m09'], job: ['job-dwo-53', 'job-dwo-54', 'job-dwo-55', 'job-dwo-1', 'pm-dpm-ct1m', 'pm-dpm-nh3w', 'pm-dpm-p202w', 'pm-dpm-wp1y'], report: ['report', 'report-demo-m02'],
  work: ['work', 'work-new', 'work-wait', 'work-done'], pms: ['pms', 'pms-machines', 'templates', 'templates-demo-m02'], board: ['board'], setup: ['setup'], ace: ['ace', 'askace-demo-m02', 'ace-dwo-53'], parts: ['parts', 'parts-order'], more: ['more', 'tags'] };
Object.keys(SCREENS).forEach(k => test('in Spanish: ' + k, async () => {
  await boot(); const w = p.window, names = data(w), left = new Set(); w.__miss.clear();
  for (const h of SCREENS[k]) {
    w.location.hash = '#' + h; await p.settle(90);
    visible(w).forEach(t => { let u = t; names.forEach(n => { u = u.split(n).join(' '); }); if (EN.test(u)) left.add(h + ': ' + t.slice(0, 140)); });
  }
  const miss = [...w.__miss].filter(t => !known(t) && !SPANISH.has(t) && !names.includes(t) && !/\d/.test(t) && !/^(lunes|martes|miércoles|jueves|viernes|sábado|domingo)$/.test(t));
  assert.deepEqual([...left], [], 'English still on the screen'); assert.deepEqual(miss, [], 'texts with no Spanish'); p.assertClean(k);
}, { timeout: 60000 }));
test('dates follow the language, and English is untouched', async () => {
  await boot(); const w = p.window, C = w.AceCMMS, d = C.addEvery(C.today(), { n: 40, unit: 'day' });
  assert.equal(w.AceLocale(), 'es-MX'); assert.equal(C.dueLabel(d), C.toDate(d).toLocaleDateString('es-MX', Object.assign({ month: 'short', day: 'numeric' }, C.toDate(d).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {})));
  w.AceLang('en'); assert.equal(w.AceLocale(), undefined); assert.equal(w.AceT('Machines'), 'Machines'); assert.equal(w.AceT('Every 5 weeks'), 'Every 5 weeks'); assert.equal(w.AceT('{n} days late', { n: 3 }), '3 days late'); s.close();
});
run();
