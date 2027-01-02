/* Words in the crew's language. AceT('To do') returns the Spanish when the device is set to Spanish in the app, else the text as is.
 * AceT('{n} days late', {n: 3}) fills the blanks. Spanish strings are added with AceWords({ 'To do': 'Por hacer', ... }) in es.js.
 * AceWords.rules: [pattern, fn(...groups) -> Spanish or null] for texts the engine builds, like 'Every 5 weeks'.
 * AceLocale(): what to hand toLocaleDateString and friends ('es-MX' in Spanish, else the device's own). */
(function () {
  'use strict';
  const es = Object.create(null), rules = []; const S = window.AceStore;
  const lang = () => (S.settings().lang === 'es' ? 'es' : 'en');
  const byRule = s => { for (const [re, fn] of rules) { const m = typeof s === 'string' && s.match(re), r = m && fn(...m.slice(1)); if (r) return r; } return ''; };
  window.AceT = (s, v) => { let r = (lang() === 'es' && (es[s] || byRule(s))) || String(s == null ? '' : s); if (v) Object.keys(v).forEach(k => { r = r.split('{' + k + '}').join(v[k]); }); return r; };
  window.AceWords = o => Object.assign(es, o);
  window.AceLang = l => { if (l) { S.setSettings({ lang: l }); document.documentElement.lang = l; } return lang(); };
  window.AceWords.rules = rules; window.AceWords.byRule = byRule;
  window.AceWords.has = s => !!es[s];
  window.AceLocale = () => (lang() === 'es' ? 'es-MX' : undefined);
  document.documentElement.lang = lang();
})();
