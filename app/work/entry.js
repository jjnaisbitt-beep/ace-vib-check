/* The way in from Home and from a machine's page to its maintenance (PMs, jobs, history). One card, drawn from the saved records.
 * Home: just below the steel panel with the big buttons. Machine page: before its history. Needs shared/store.js and shared/ace-icons.js; draws nothing if either is missing. */
(function () {
  'use strict';
  const S = window.AceStore, me = document.currentScript; if (!S || !me) return;
  const WORK = new URL('./', me.src).href, esc = S.esc, main = document.querySelector('main'), pad = n => String(n).padStart(2, '0');
  const INDEX = window.ACE_ARTIFACT ? 'index.html' : '';
  // A machine tag opens the app's own short address (a shorter code scans better). Pass it on to the machine's maintenance page.
  if (/^#tag-/.test(location.hash)) { (window.__aceNav || (u => location.replace(u)))(WORK + INDEX + location.hash); return; }
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const ic = k => window.AceIcons ? window.AceIcons.svg(k, { size: 24 }) : '', arr = x => Array.isArray(x) ? x : [], n1 = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const dayText = s => new Date(s + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  // What is due and what is open, for the whole site or one machine. A PM that already has an open job counts once, as the job.
  function count(site, m) {
    const mine = x => x && (!m || x.machineId === m.id), t = ymd(new Date()), jobs = arr(site.wos).filter(w => mine(w) && w.status !== 'done'), on = new Set(jobs.map(w => w.pmId).filter(Boolean)), ids = new Set(arr(site.machines).map(x => x.id));
    const pms = arr(site.pms).filter(p => mine(p) && !p.paused && /^\d{4}-\d\d-\d\d$/.test(p.next || '') && ids.has(p.machineId)), open = pms.filter(p => !on.has(p.id)), fix = jobs.filter(w => w.kind !== 'pm');
    return { pms, jobs, fix, today: open.filter(p => p.next === t).length + jobs.filter(w => w.due === t).length, late: open.filter(p => p.next < t).length + jobs.filter(w => w.due && w.due < t).length,
      down: jobs.some(w => w.down), fresh: jobs.filter(w => w.status === 'new').length, next: pms.map(p => p.next).sort()[0] || '' };
  }
  function card(site, m) {
    const c = count(site, m), has = c.pms.length || c.jobs.length; let say, hot = false;
    if (c.down) { say = m ? 'Down. Job open.' : 'A machine is down'; hot = true; }
    else if (c.late) { say = n1(c.late, 'thing late', 'things late') + (c.today ? ', ' + c.today + ' due today' : ''); hot = true; }
    else if (c.today) say = n1(c.today, 'thing due today', 'things due today');
    else if (c.fix.length) say = n1(c.fix.length, 'job open', 'jobs open') + (c.next ? ', next PM ' + dayText(c.next) : '');
    else if (c.next) say = 'Nothing due. Next PM ' + dayText(c.next);
    else say = site.demo && !site.pms ? 'PMs, jobs and parts for this plant' : m ? 'Add a PM or a job' : 'Set up PMs and jobs';
    if (!m && c.fresh && !c.down) say = n1(c.fresh, 'new request', 'new requests') + (c.late ? ', ' + c.late + ' late' : c.today ? ', ' + c.today + ' due today' : '');
    const href = WORK + INDEX + (m ? '#machine-' + encodeURIComponent(m.id) : has || !site.machines.length || site.demo ? '#today' : '#setup-more');
    return `<a class="wk-in${hot ? ' hot' : ''}" href="${esc(href)}"><i>${ic('wrench')}</i><span class="grow"><b>${m ? 'PMs, jobs and history' : 'Maintenance'}</b><small>${esc(say)}</small></span><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></a>`;
  }
  const css = document.createElement('style');
  css.textContent = `.wk-in { display: flex; align-items: center; gap: 12px; min-height: 64px; margin: 0 0 20px; padding: 10px 14px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); box-shadow: var(--shadow); color: var(--ink) !important; text-decoration: none !important; }
.wk-in:active { transform: scale(.985); } .wk-in i { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: #201D1D; color: #fff; } .wk-in i svg { width: 24px; height: 24px; }
.wk-in .grow { flex: 1; min-width: 0; } .wk-in b { display: block; font-size: 1.0625rem; font-weight: 750; line-height: 1.25; } .wk-in small { display: block; margin-top: 1px; font-size: .9375rem; line-height: 1.3; color: var(--ink-2); } .wk-in.hot small { color: var(--lv4-ink, #B23C00); font-weight: 700; } .wk-in > svg { flex: none; color: var(--muted); }`;
  document.head.append(css);
  let last = '';
  function draw() {
    const page = document.body.contains(document.getElementById('tools')) ? 'home' : 'machine'; let box = document.getElementById('wkIn'), html = '', put = null;
    if (page === 'home') { const site = S.currentSite(), t = document.getElementById('tools'); html = site.machines.length ? card(site) : ''; put = b => (t.closest('#hero') || t).after(b); }   // below the steel panel (Build 3.5), above All tools
    else { const f = S.find(new URLSearchParams(location.search).get('id') || ''), at = f.machine && document.getElementById('acts'); if (!at) return; html = card(f.site, f.machine); put = b => at.after(b); }
    if (box && box.isConnected && last === html) return; if (!box || !box.isConnected) { box = document.createElement('div'); box.id = 'wkIn'; put(box); } last = html; box.innerHTML = html;
  }
  const run = () => { draw(); if (main && window.MutationObserver) new MutationObserver(draw).observe(main, { childList: true }); S.on(draw); window.addEventListener('ace:site', draw); window.addEventListener('pageshow', draw); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
  window.AceWorkEntry = { count, card };
})();
