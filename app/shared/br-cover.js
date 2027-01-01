/* AceReportCover: the first page of a printed report.
   AceReportCover.render(host, data) puts one <section class="br-cover"> at the top of host (and replaces an earlier one).
   It only shows what it is given: every level, count, finding and next step comes from the report page. Needs br-cover.css.
   facts: [[label, value]] adds lines beside the date; dateLabel renames it; say: { calmHead, calm, noneHead, none, left } replaces the calm wording.
   Level shapes come from window.AceIcons when it is loaded; plain built-in shapes stand in when it is not. */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LV = { 5: 'CALL ACE', 4: 'FIX SOON', 3: 'WATCH IT', 2: 'OKAY', 1: 'GOOD', 0: 'Not checked' };
  const F = 'fill="currentColor" stroke="none"', DOT = '<path d="M12 6.5v6.5M12 17.2v.1" stroke="#fff" stroke-width="2.8"/>';
  const PLAIN = {
    0: '<circle cx="12" cy="12" r="9.5" stroke-dasharray="5 3.5"/>', 1: `<circle cx="12" cy="12" r="11" ${F}/><path d="m7 12.4 3.4 3.4L17 8.6" stroke="#fff" stroke-width="2.8"/>`,
    2: '<path d="M3.5 12.8 9.3 18.5 20.5 6" stroke-width="4.6"/>', 3: `<path d="M12 1 23.5 22H.5Z" ${F}/>${DOT}`,
    4: `<path d="M12 0 24 12 12 24 0 12Z" ${F}/>${DOT}`, 5: `<rect x="1" y="1" width="22" height="22" rx="4" ${F}/>${DOT}`
  };
  const shape = (n, size) => window.AceIcons && window.AceIcons.svg ? window.AceIcons.svg('lv' + n, { size })
    : `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PLAIN[n]}</svg>`;
  // Our own three phase line, drawn as the rule under the logo.
  function waves() {
    const one = (p, cls) => { let d = ''; for (let i = 0; i <= 120; i++) { const x = i * 6; d += (i ? 'L' : 'M') + x + ' ' + (15 - 12 * Math.sin(2 * Math.PI * (x / 180) - p * 2 * Math.PI / 3)).toFixed(1); } return `<path class="${cls}" d="${d}"/>`; };
    return `<svg class="br-cover-wave" viewBox="0 0 720 30" preserveAspectRatio="none" aria-hidden="true">${one(2, 'g2')}${one(0, 'g1')}${one(1, 'r')}</svg>`;
  }
  const fact = (k, v, attr) => v ? `<div${attr || ''}><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>` : '';
  const tel = t => esc(t).replace(/\(\d{3}\) \d{3}-\d{4}/g, '<span class="tel">$&</span>');   // a phone number never breaks across lines
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  // Paper is one page for the cover (Letter, 0.65 + 0.7 in margins leave 9.65 in). When the print layout still comes out taller
  // (long findings, a phone's own print margins), the closer lines of .tight are used for that print, so the caveat under the list
  // never lands on a page of its own. Measured only while print styles apply; the screen view is untouched.
  let fitOn = false;
  function fitCover() {
    const c = document.querySelector('.br-cover'); if (!c || c.classList.contains('tight')) return;
    if (c.getBoundingClientRect().height > 9.45 * 96) c.classList.add('tight', 'fit-tight');
  }
  function fitWatch() {
    if (fitOn || !window.matchMedia) return; fitOn = true;
    const mq = matchMedia('print'), go = () => { if (mq.matches) fitCover(); };
    if (mq.addEventListener) mq.addEventListener('change', go); else if (mq.addListener) mq.addListener(go);
    window.addEventListener('beforeprint', go);
  }
  const tight = d => d.more > 0 || String(d.site || '').length > 40 || (d.first || []).some(x => String(x.name).length > 60);   // long content: closer lines, so it stays one page
  // The cover carries the finding's first sentences, never a sentence cut in half. The whole finding is inside the report.
  function short(t, max) {
    t = String(t || '').trim(); if (t.length <= max) return t;
    const parts = t.split(/(?<=[.!?])\s+/); let out = parts[0];
    for (let i = 1; i < parts.length && (out + ' ' + parts[i]).length <= max; i++) out += ' ' + parts[i];
    return out;
  }

  function html(d) {
    const counts = d.counts || {}, first = (d.first || []).slice(0, 3), more = Math.max(0, d.more || 0);
    const total = d.total != null ? d.total : [0, 1, 2, 3, 4, 5].reduce((a, n) => a + (counts[n] || 0), 0);
    const checked = d.checked != null ? d.checked : total - (counts[0] || 0), ace = d.ace || {}, say = Object.assign({ calmHead: 'Nothing needs someone right now', calm: 'Every machine checked is GOOD or OKAY. Keep checking on the normal schedule.',
      noneHead: 'No machine has been checked yet', none: 'Check the machines, then open this report again.', left: 'no recent check' }, d.say);
    const cell = n => `<li class="br-lv${n}${counts[n] ? '' : ' none'}">${shape(n, 26)}<b>${counts[n] || 0}</b><span>${LV[n]}</span></li>`;
    const row = x => `<li class="br-lv${x.level}"><div class="br-cover-lv">${shape(x.level, 40)}<span>${LV[x.level] || LV[0]}</span></div>
      <div class="br-cover-what"><h3>${esc(x.name)}</h3>${x.sub ? `<p class="sub">${esc(x.sub)}</p>` : ''}${x.found ? `<p class="found">${tel(short(x.found, tight(d) ? 170 : 230))}</p>` : ''}${x.next ? `<p class="next"><b>Next step:</b> ${tel(x.next)}</p>` : ''}</div></li>`;
    const head = first.length ? (more ? `Start with these ${first.length === 3 ? 'three' : 'two'} machines` : first.length === 1 ? 'This machine needs someone' : `These ${first.length === 2 ? 'two' : 'three'} machines need someone`)
      : esc(checked ? say.calmHead : say.noneHead);
    return `<div class="br-cover-top"><img src="${esc(d.logo || '../shared/ace-logo-trim.png')}" alt="Ace Electric Motor and Pump, since 1952" width="1052" height="619">
        <div><h1>${esc(d.title || 'Machine Condition Report')}</h1><p class="br-cover-site">${esc(d.site)}</p></div></div>${waves()}
      <dl class="br-cover-facts">${fact(d.dateLabel || 'Date', d.date)}${(d.facts || []).map(x => fact(x[0], x[1])).join('')}${fact('Prepared by', d.preparedBy)}${d.customer && d.customer !== d.site ? fact('Prepared for', d.customer) : ''}
        <div data-br-job${d.job ? '' : ' hidden'}><dt>Job number</dt><dd>${esc(d.job)}</dd></div>${fact('Questions', ace.phone)}</dl>
      <h2>${plural(total, 'machine')} <small>${checked === total ? 'all checked' : checked + ' checked'}${d.period ? ' ' + esc(d.period) : ''}</small></h2>
      <ul class="br-cover-counts">${[5, 4, 3, 2, 1, 0].map(cell).join('')}</ul>
      <h2>${head}</h2>
      ${first.length ? `<ol class="br-cover-first">${first.map(row).join('')}</ol>` : `<p class="br-cover-calm">${esc(checked ? say.calm + (total > checked ? ' ' + plural(total - checked, 'machine') + (total - checked === 1 ? ' has ' : ' have ') + say.left + '.' : '') : say.none)}</p>`}
      ${more ? `<p class="br-cover-more">${plural(more, 'more machine')} ${more === 1 ? 'needs' : 'need'} attention. The full list is inside.</p>` : ''}
      ${d.note ? `<p class="br-cover-note">${esc(d.note)}</p>` : ''}`;
  }
  window.AceReportCover = {
    // Copies each column's heading onto its cells, so br-report.css can stack the tables on a phone with their labels. Paper is untouched.
    label(host) {
      const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT), hit = [], re = /\(\d{3}\) \d{3}-\d{4}/; let n;   // phone numbers stay on one line
      while ((n = w.nextNode())) if (re.test(n.nodeValue) && !n.parentNode.closest('.tel')) hit.push(n);
      hit.forEach(t => { const i = t.nodeValue.search(re), p = t.splitText(i); p.splitText(14); const e = document.createElement('span'); e.className = 'tel'; p.replaceWith(e); e.append(p); });
      host.querySelectorAll('table.rp-table').forEach(t => { const h = t.tHead && t.tHead.rows[0]; if (!h) return; t.classList.add('rp-stack');
        [...t.tBodies].forEach(b => [...b.rows].forEach(r => [...r.cells].forEach((c, i) => { if (h.cells[i]) c.dataset.h = h.cells[i].textContent.trim(); if (!c.textContent.trim()) c.dataset.none = ''; }))); });
    },
    render(host, data) {
      const old = host.querySelector(':scope > .br-cover'); if (old) old.remove();
      const s = document.createElement('section'); s.className = 'br-cover' + (tight(data || {}) ? ' tight' : ''); s.setAttribute('aria-label', 'Report cover'); s.innerHTML = html(data || {});
      host.prepend(s); fitWatch(); return s;
    },
    // The job number is typed on the page after the report is drawn.
    setJob(host, job) { const j = host.querySelector('[data-br-job]'); if (j) { j.hidden = !job; j.querySelector('dd').textContent = job || ''; } }
  };
})();
