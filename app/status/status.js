/* Site status (Build 3.5): the whole site at a glance, for a tablet on the wall or a phone in a pocket. JJ, Jan 1 2027: "I'm going to
 * start using this on my tablet again too so maybe even design a custom widget with the site status."
 * A true Android (or iPhone) home-screen widget needs a native app; this page is the next best thing: it reads only what is saved on
 * this device, works with no signal, refreshes itself every minute, can keep the screen on (Screen Wake Lock, where the browser has it),
 * and can be added to the home screen as a shortcut (browser menu, Add to Home screen).
 *
 * window.AceStatus = {
 *   model(site, now)  -> { site, total, counts: {1..5, nc}, need: [{ machine, cond, last, why }], top, say, act: { label, href }, areas, grouped }
 *   render(main, now) draws the page for the current site into main (string HTML, everything escaped)
 *   areaOf(machine)   the machine's area: machine.area, else its location up to the first comma ("Cooling tower, cell 1" -> "Cooling tower")
 *   start()           first draw, then a fresh read of saved data every minute, on another tab's save, and when the page comes back
 *   refreshMs         60000
 * }
 * Grades are never worked out here: it shows AceStore.condition() and Home's "needs a look" rule (CALL ACE, FIX SOON, WATCH IT, a reading
 * over what the tech tapped, or an early bearing pattern). Level words stay in capitals with their shapes, never color alone. */
(function (W) {
  'use strict';
  const S = W.AceStore, esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAY = 864e5, REFRESH = 60000;
  const WORD = ['Not checked', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const APP = (() => { try { return new URL('../', document.currentScript.src).href; } catch (e) { return '../'; } })();
  const machineUrl = id => (W.AceUI && W.AceUI.machineUrl) ? W.AceUI.machineUrl(id) : APP + 'machine/?id=' + encodeURIComponent(id);
  const shortName = n => { const t = String(n || '').replace(/\s*\([^)]*\)\s*$/, '').trim(); return t || String(n || '').trim(); };
  const bearOn = m => !!(m && W.AceBearing && W.AceBearing.flags(m).length);
  const needs = (c, m) => c.n >= 3 || !!c.over || bearOn(m);   // Home's rule (index.html needs())
  const ago = t => t ? (W.AceCards ? W.AceCards.ago(t) : S.ago(t)) : '';
  const first = s => W.AceCards ? W.AceCards.first(s) : String(s || '');
  const toMs = t => typeof t === 'number' ? t : (t && !isNaN(Date.parse(t)) ? Date.parse(t) : 0);

  function areaOf(m) {
    const a = String((m && m.area) || '').trim(); if (a) return a;
    return String((m && m.location) || '').split(',')[0].trim();
  }
  // The route schedule, the same way Home reads it (index.html routeInfo): every N days from the last finished run.
  function routeDue(site, now) {
    const every = Number(site && site.routeSetup && site.routeSetup.everyDays); if (!(every >= 1 && every <= 400)) return null;
    const last = Math.max(0, ...(Array.isArray(site.routes) ? site.routes : []).filter(r => r && r.finished).map(r => toMs(r.finished)));
    const due = last ? last + every * DAY : null, today = new Date(now); today.setHours(0, 0, 0, 0);
    return { due, late: !last || due < today.getTime() };
  }
  const dateWord = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  function model(site, now) {
    now = now || Date.now(); site = site || S.currentSite();
    const ms = Array.isArray(site && site.machines) ? site.machines : [];
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, nc: 0 };
    const rows = S.attention(site.id).map(x => ({ machine: x.machine, cond: x.cond, last: S.lastChecked(x.machine) }));
    rows.forEach(r => { if (r.cond.n) counts[r.cond.n]++; else counts.nc++; });
    const need = rows.filter(r => needs(r.cond, r.machine)).map(r => Object.assign(r, {
      why: r.cond.over && r.cond.n < 3 ? 'Readings say ' + r.cond.over.label + '.' : bearOn(r.machine) && r.cond.n < 3 ? 'Early bearing check: repeating impacts. Have Ace check it.' : first(r.cond.text || '')
    }));
    // worst first: the level, or what the readings say over it; then the newest
    const rank = r => Math.max(r.cond.n, r.cond.over ? r.cond.over.n || 0 : 0, bearOn(r.machine) ? 3 : 0);
    need.sort((a, b) => rank(b) - rank(a) || (b.cond.t || 0) - (a.cond.t || 0));
    const top = need[0] || null, checked = counts[1] + counts[2] + counts[3] + counts[4] + counts[5];
    const rs = S.routeState(site), rd = routeDue(site, now);
    const routeAct = rs ? { label: rs.run ? 'Resume route' : 'Start route', href: APP + 'route/?go=1' } : { label: 'Check a machine', href: APP + 'vibration/' };
    let say, act;
    if (!ms.length) { say = 'No machines at ' + shortName(S.siteLabel(site)) + ' yet.'; act = { label: 'Add a machine', href: APP }; }
    else if (top) {
      const lv = rank(top), more = need.length - 1;
      const at = top.cond.n >= 3 ? 'is at ' + WORD[top.cond.n] : top.cond.over ? 'reads ' + top.cond.over.label : 'shows repeating bearing impacts';
      say = `${top.machine.name} ${at}` + (more ? `, and ${more} more ${more === 1 ? 'machine needs' : 'machines need'} a look.` : '.');
      act = { label: 'Open ' + top.machine.name, href: machineUrl(top.machine.id), level: lv };
    } else if (!checked) { say = 'No machines checked yet at ' + shortName(S.siteLabel(site)) + '.'; act = routeAct; }
    else if (rs && rs.run) { say = `Nothing needs a look. The route is open, ${rs.done} of ${rs.walk} done.`; act = routeAct; }
    else if (rd && rd.late) { say = 'Nothing needs a look. ' + (rd.due ? 'The route was due ' + dateWord(rd.due) + '.' : 'The route is due now.'); act = routeAct; }
    else { say = 'Nothing needs a look right now.' + (counts.nc ? ` ${counts.nc} not checked yet.` : ''); act = routeAct; }
    // the plant as blocks: by area when the machines have areas, else one block per machine in one group
    const named = ms.filter(m => areaOf(m)).length, grouped = named >= 2;
    const areas = []; const byName = new Map();
    rows.slice().sort((a, b) => String(a.machine.name).localeCompare(String(b.machine.name), undefined, { numeric: true })).forEach(r => {
      const k = grouped ? (areaOf(r.machine) || 'Other') : 'Machines';
      if (!byName.has(k)) { const g = { name: k, rows: [] }; byName.set(k, g); areas.push(g); }
      byName.get(k).rows.push(r);
    });
    const worst = g => Math.max(...g.rows.map(r => r.cond.n));
    if (grouped) areas.sort((a, b) => worst(b) - worst(a) || a.name.localeCompare(b.name));
    return { site, now, total: ms.length, counts, need, top, say, act, areas, grouped };
  }

  // ---------- drawing ----------
  const badge = n => W.AceCards ? W.AceCards.badge(n) : `<span class="mc-l${n}"><span class="mc-word">${esc(WORD[n])}</span></span>`;
  const thumb = (m, n) => { try { return W.AceArt ? W.AceArt.thumb(m.type || 'motor', { level: n, size: 56 }) : ''; } catch (e) { return ''; } };
  const lastSay = t => t ? 'Last checked ' + ago(t) : 'Never checked';
  function countTile(k, n, v) { return `<li class="ss-count ss-l${n}${v ? '' : ' ss-zero'}${v && n >= 3 ? ' ss-lit' : ''}"><b>${v}</b>${badge(n)}</li>`; }
  function render(main, now) {
    const m = model(S.currentSite(), now), c = m.counts, site = m.site;
    const clock = new Date(m.now).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const hero = `<section class="steel ss-hero" aria-labelledby="ssSay">
      <div class="ss-lead"><p class="ss-where"><b>${esc(shortName(S.siteLabel(site)))}</b><span>${m.total} ${m.total === 1 ? 'machine' : 'machines'}</span><span id="ssClock">Updated ${esc(clock)}</span></p>
        <h1 id="ssSay">${esc(m.say)}</h1>
        <a class="btn btn-primary ss-go" id="ssGo" href="${esc(m.act.href)}">${esc(m.act.label)}</a></div>
      ${m.total ? `<ul class="ss-counts" aria-label="Machines by condition">${[5, 4, 3, 2, 1].map(n => countTile(String(n), n, c[n])).join('')}${countTile('nc', 0, c.nc)}</ul>` : ''}
    </section>`;
    const needList = !m.total ? '' : `<section class="ss-need" aria-labelledby="ssNeedH"><h2 id="ssNeedH">Needs someone <span>${m.need.length}</span></h2>` +
      (m.need.length ? `<ul class="ss-rows">${m.need.map(r => `<li><a class="ss-row" href="${esc(machineUrl(r.machine.id))}" data-id="${esc(r.machine.id)}"><span class="ss-pic" aria-hidden="true">${thumb(r.machine, r.cond.n)}</span>
          <span class="ss-txt"><b>${esc(r.machine.name)}</b>${badge(r.cond.n)}${r.why ? `<span class="ss-why">${esc(r.why)}</span>` : ''}<small class="ss-last">${esc(lastSay(r.last))}${r.last ? ' · ' + esc(dateWord(r.last)) : ''}</small></span></a></li>`).join('')}</ul>`
        : `<p class="ss-none">Nobody needs to go anywhere right now.</p>`) + '</section>';
    const plant = !m.total ? '' : `<section class="ss-plant" aria-labelledby="ssPlantH"><h2 id="ssPlantH">${m.grouped ? 'The plant by area' : 'The plant'}</h2>${m.grouped ? '<div class="ss-areas">' : ''}` +
      m.areas.map(g => `<div class="ss-area">${m.grouped ? `<h3>${esc(g.name)}</h3>` : ''}<ul class="ss-blocks">${g.rows.map(r => `<li><a class="ss-b ss-l${r.cond.n}" href="${esc(machineUrl(r.machine.id))}" data-id="${esc(r.machine.id)}"><b>${esc(r.machine.name)}</b>${badge(r.cond.n)}</a></li>`).join('')}</ul></div>`).join('') + (m.grouped ? '</div>' : '') + '</section>';
    const wake = ('wakeLock' in navigator) ? `<button class="btn ss-wake" type="button" id="ssWake" aria-pressed="${lock ? 'true' : 'false'}">${lock ? 'Screen stays on' : 'Keep screen on'}</button>` : '';
    main.innerHTML = hero + `<div class="ss-cols">${needList}${plant}</div>` +
      `<p class="ss-foot">${wake}<span>Reads only what is saved on this device and refreshes every minute. To keep it one tap away, add this page to the home screen from the browser menu.</span></p>`;
    const w = main.querySelector('#ssWake'); if (w) w.onclick = toggleWake;
    return m;
  }

  // ---------- keep the screen on (Screen Wake Lock API; the browser lets it go when the page is hidden, so it is asked again on return) ----------
  let lock = null, wantLock = false;
  async function takeLock() {
    try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener && lock.addEventListener('release', () => { lock = null; paintWake(); }); }
    catch (e) { lock = null; wantLock = false; if (W.AceUI) W.AceUI.toast('This browser would not keep the screen on. Check the battery saver.'); }
    paintWake();
  }
  function paintWake() { const b = document.getElementById('ssWake'); if (b) { b.setAttribute('aria-pressed', lock ? 'true' : 'false'); b.textContent = lock ? 'Screen stays on' : 'Keep screen on'; } }
  async function toggleWake() {
    if (lock) { wantLock = false; const l = lock; lock = null; try { await l.release(); } catch (e) { /* already gone */ } paintWake(); return; }
    wantLock = true; await takeLock();
  }

  let timer = null, mainEl = null;
  function refresh() { try { S.load(); } catch (e) { /* keep what is in memory */ } render(mainEl); }
  function start() {
    mainEl = document.getElementById('main'); render(mainEl);
    timer = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH);
    S.on((d, src) => { if (src === 'remote') render(mainEl); });
    W.addEventListener('ace:site', () => render(mainEl));
    document.addEventListener('visibilitychange', () => { if (document.hidden) return; refresh(); if (wantLock && !lock && 'wakeLock' in navigator) takeLock(); });
  }
  W.AceStatus = { model, render, areaOf, start, refreshMs: REFRESH, stop: () => clearInterval(timer) };
})(window);
