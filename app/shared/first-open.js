/* AceFirstOpen: the first thing a stranger sees on Home, and the sample plant's front page. See README.md.
 *   AceFirstOpen.render(host, { hasMachines, hasReading, isSample, topMachine, onCheck, onSample })
 *   returns the view shown: 'first' | 'unread' | 'sample' | '' (normal Home, host emptied and hidden).
 * It never grades anything: topMachine.level comes from AceStore.condition(). */
(function (root) {
  'use strict';
  const LV = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // level marks come from the icon set (AceIcons lv1..lv5); without it: circle, square, triangle, diamond, octagon with the number
  const SHAPE = { 1: '<circle cx="17" cy="17" r="15"/>', 2: '<rect x="3" y="3" width="28" height="28" rx="8"/>', 3: '<path d="M17 3.5 32 30.5H2Z" stroke-width="3" stroke-linejoin="round"/>',
    4: '<path d="M17 2 32 17 17 32 2 17Z" stroke-width="2" stroke-linejoin="round"/>', 5: '<path d="M11 2h12l9 9v12l-9 9H11l-9-9V11Z"/>' };
  function icon(name, size) { try { return root.AceIcons ? root.AceIcons.svg(name, { size }) || '' : ''; } catch (e) { return ''; } }
  function mark(n, size) {
    const own = icon('lv' + n, size) || `<svg viewBox="0 0 34 34" aria-hidden="true"><g fill="currentColor" stroke="currentColor" stroke-width="0">${SHAPE[n]}</g><text x="17" y="${n === 3 ? 27 : 23}" text-anchor="middle" font-size="16" font-weight="800" fill="${n === 2 ? '#10240f' : n === 3 ? '#2b1d00' : '#fff'}">${n}</text></svg>`;
    return `<span class="fo-mk" style="color:var(--lv${n})">${own}</span>`;
  }
  const GEAR = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>';
  // three calm waves, a third of a turn apart
  const wave = ph => { let d = ''; for (let i = 0; i <= 28; i++) d += (i ? 'L' : 'M') + (248 + 48 * i / 28).toFixed(1) + ' ' + (72 - 15 * Math.sin(ph + i / 28 * Math.PI * 2.5)).toFixed(1); return d; };
  // motor with the sensor on its bearing end, wired to the phone (drawn here, decorative line art)
  const ART = () => `<svg viewBox="4 0 304 146" role="img" aria-label="A sensor on a motor, plugged into a phone"><g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="M8 134h204" stroke="var(--line-2)" stroke-width="2"/>
      <g fill="var(--surface)" stroke="var(--muted)" stroke-width="2.5"><path d="M46 120h28l5 14H41zM116 120h28l5 14h-38z"/><rect x="66" y="38" width="38" height="20" rx="4"/>
        <path d="M30 58h-7a11 11 0 0 0-11 11v40a11 11 0 0 0 11 11h7z"/><rect x="30" y="54" width="126" height="70" rx="9"/><path d="M156 62h6a9 9 0 0 1 9 9v36a9 9 0 0 1-9 9h-6z"/><rect x="171" y="82" width="24" height="14" rx="2"/></g>
      <path d="M43 68h100M43 78.5h100M43 89h100M43 99.5h100M43 110h100" stroke="var(--line-2)" stroke-width="2.5"/>
      <path d="M145 26C145 2 212-4 214 60s10 84 48 82q10-1 10-9" stroke="var(--ink)" stroke-width="2.5"/>
      <rect x="132" y="26" width="26" height="27" rx="6" fill="var(--ink)"/>
      <rect x="240" y="8" width="64" height="124" rx="13" fill="var(--surface)" stroke="var(--ink)" stroke-width="2.5"/>
      <g stroke-width="3"><path d="${wave(4.2)}" stroke="var(--control-line)"/><path d="${wave(2.1)}" stroke="var(--ink-2)"/><path d="${wave(0)}" stroke="var(--accent-ink)"/></g></g></svg>`;
  const scale = () => `<ol class="fo-scale" aria-label="The five answers, best to worst">${[1, 2, 3, 4, 5].map(n => `<li>${mark(n)}<span>${LV[n].replace(' ', '<br>')}</span></li>`).join('')}</ol><p class="fo-ends"><span>Nothing to do</span><span>Get help now</span></p>`;
  const NOTE = '<p class="fo-note">No sensor? The phone\'s mic works too, with a rougher answer.</p>';

  // nothing saved yet
  const first = o => `<div class="fo fo-first"><div class="fo-art">${ART()}</div>
      <div class="fo-body"><div class="fo-say"><h1>Check a motor, pump or fan in 10 seconds</h1><p class="fo-sub">Hold the sensor on it. Get one answer:</p></div>
      <div class="fo-get">${scale()}</div>
      <div class="fo-do"><a class="btn btn-primary btn-block fo-go" href="vibration/" data-fo="check">Check a machine</a>
        ${o.onSample ? '<a class="btn btn-block fo-alt" href="demo/" id="tryDemo" data-fo="sample">Look at a sample plant</a>' : ''}${NOTE}</div></div></div>`;

  // machines are saved, none has a reading yet. o.route (a site walked as a route): the route leads, one machine is the second choice.
  const unread = o => o.route ? `<div class="fo fo-body fo-unread"><div class="fo-say"><h2>Walk the route</h2><p class="fo-sub">Every machine, spot by spot, in order. Each gets one answer:</p></div>
      <div class="fo-get">${scale()}</div>
      <div class="fo-do"><a class="btn btn-primary btn-block fo-go" href="${esc(o.route.href)}" data-fo="route">${esc(o.route.label)}${o.route.sub ? `<small class="fo-rsub">${esc(o.route.sub)}</small>` : ''}</a>
        <a class="btn btn-block fo-alt" href="vibration/" data-fo="check">Check one machine</a></div></div>`
    : `<div class="fo fo-body fo-unread"><div class="fo-say"><h2>Check one in 10 seconds</h2><p class="fo-sub">Hold the sensor on it. Get one answer:</p></div>
      <div class="fo-get">${scale()}</div>
      <div class="fo-do"><a class="btn btn-primary btn-block fo-go" href="vibration/" data-fo="check">Check ${esc(o.topMachine && o.topMachine.name || 'a machine')}</a>${NOTE}</div></div>`;

  // the sample plant is on screen
  function sample(o) {
    const m = o.topMachine, n = m ? m.level || 0 : 0;
    return `<div class="fo fo-sample"><div class="fo-top"><a class="fo-mark" href="${esc(o.sampleHref || 'demo/')}">Sample plant, made-up readings</a>
        <a class="btn btn-sm fo-gear" href="${esc(o.settingsHref || 'settings/')}" aria-label="Settings">${icon('settings', 22) || GEAR}</a></div>
      <div class="fo-say"><h1 tabindex="-1">Every machine gets one answer</h1>${n >= 3 ? '<p class="fo-sub">This one needs help first:</p>' : ''}</div>
      ${m ? `<a class="fo-card" href="${esc(m.href)}"><span class="fo-ans">${n ? mark(n, 56) : ''}<span><b class="fo-word">${esc(n ? LV[n] : 'Not checked')}</b><b class="fo-name">${esc(m.name)}</b>${[].concat(m.sub || []).filter(Boolean).map(x => `<small>${esc(x)}</small>`).join(' ')}</span></span>
        <span class="btn btn-primary btn-block fo-go">${n >= 3 ? 'See what is wrong' : 'Open this machine'}</span></a>` : ''}
      <a class="btn btn-block fo-alt" href="vibration/" data-fo="check">Check a real machine</a></div>`;
  }

  // Which view fits: 'first', 'unread', 'sample' or '' (normal Home).
  const modeFor = o => o.isSample ? 'sample' : o.hasReading ? '' : o.hasMachines ? 'unread' : 'first';

  function render(host, o) {
    o = o || {};
    const main = host.closest('main'), mode = modeFor(o), quiet = mode === 'sample' && o.quietSample;
    host.classList.add('fo-host');
    if (main) { if (mode && !quiet) main.dataset.fo = mode; else delete main.dataset.fo; }
    host.hidden = !mode || !!quiet;   // o.quietSample: Home shows its own small Sample mark and stays as it is
    host.innerHTML = mode && !quiet ? { first, unread, sample }[mode](o) : '';
    host.onclick = e => {                       // one handler, replaced on every render, so nothing piles up
      const b = e.target.closest('a[data-fo]'), f = b && (b.dataset.fo === 'sample' ? o.onSample : o.onCheck);
      if (!f || e.ctrlKey || e.metaKey || e.shiftKey) return;            // no callback: the plain link still works
      e.preventDefault();
      if (b.getAttribute('aria-busy')) return;
      const r = f(mode === 'unread' && !o.route ? o.topMachine || null : null);
      if (r && r.then) { b.setAttribute('aria-busy', 'true'); const free = () => b.removeAttribute('aria-busy'); r.then(free, free); }
    };
    return mode;
  }
  root.AceFirstOpen = { render, modeFor };
})(window);
