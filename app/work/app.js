/* Main app frame: one page, screens behind plain #hashes. Loads after store.js, cmms.js, i18n.js and shell.js.
 *   App.view('machines', { tab:'machines', title:'Machines', render(el, arg) {...}, leave() {...} })
 *     #machines        -> render(el, null)
 *     #machine-abc123  -> the view named 'machine' with arg 'abc123' (everything after the first dash)
 *   render() may return nothing. It is called again whenever data changes from another tab, and after App.refresh().
 *   App.go('job', id)  App.back()  App.refresh()  App.link('job', id) -> '#job-id'
 *   App.cond(c) / App.condBadge(c)  App.lamp(machine)  App.who() -> Promise<name>  App.draft(key) -> {get,set,clear}  App.guard(ms)
 * Hashes stay plain letters, digits and dashes so the app also works inside viewers that pass only simple hashes. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, esc = S.esc, T = window.AceT;
  const views = {}, el = document.getElementById('view'); let cur = null, lastHash = '', depth = 0;
  window.__aceHandlesSite = true;
  const HOME = 'today';
  function parse() {
    let h = location.hash.replace(/^#/, ''); try { h = decodeURIComponent(h); } catch (e) { h = ''; } if (!h) return { name: HOME, arg: null };
    const i = h.indexOf('-'), name = i < 0 ? h : h.slice(0, i), arg = i < 0 ? null : h.slice(i + 1);
    return views[name] ? { name, arg } : { name: HOME, arg: null, unknown: h };
  }
  function show(opts) {
    const r = parse(), v = views[r.name]; if (!v) return;
    const same = cur && cur.name === r.name && cur.arg === r.arg;
    if (cur && !same && views[cur.name].leave) try { views[cur.name].leave(); } catch (e) { console.error(e); }
    if (!same) { UI.closeAll(); if (!(opts && opts.first)) UI.guard(); }
    const y = window.scrollY; cur = r; document.body.dataset.view = r.name;
    UI.setTab(v.tab || r.name); const ttl = typeof v.title === 'function' ? v.title(r.arg) : v.title || ''; UI.setTitle(r.name === 'machine' && S.machine(r.arg) ? ttl : T(ttl));
    el.className = 'view view-' + r.name + (v.wide ? ' wide' : '');
    document.querySelector('.ace-main').classList.toggle('wide', !!v.wide);
    el.innerHTML = '';
    try { v.render(el, r.arg); }
    catch (e) { console.error(e); el.innerHTML = `<div class="card"><h2>${esc(T('This screen hit a problem'))}</h2><p>${esc(T('Your records are safe on this device.'))}</p><a class="btn btn-primary" href="#today">${esc(T('Back to today'))}</a></div>`; }
    if (window.scrollTo) window.scrollTo(0, same ? y : 0);
    if (!same && !(opts && opts.first)) { const h = el.querySelector('h1,h2'); if (h) { h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch (e) {} } }
  }
  const link = (name, arg) => '#' + name + (arg == null || arg === '' ? '' : '-' + encodeURIComponent(arg));
  function go(name, arg, replace) { const h = link(name, arg); if (location.hash === h) return show(); if (replace) UI.offMark(() => { history.replaceState(null, '', h); lastHash = h; show(); }); else { depth++; location.hash = h; } }
  function back(fallback) { UI.closeAll(); if (depth > 0) { depth--; history.back(); } else go(fallback || HOME); }
  window.addEventListener('hashchange', () => { if (location.hash === lastHash) return; lastHash = location.hash; show(); });
  window.addEventListener('pageshow', e => { if (e.persisted && cur && !UI.isOpen()) show(); });   // Safari can bring back a page as it was an hour ago; the store has caught up by now
  window.addEventListener('ace:site', () => { if (cur && cur.arg && !/^(report|setup)$/.test(cur.name)) go(HOME); else show(); });
  S.on((d, src) => { if (src === 'remote' && cur && !UI.isOpen() && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) show(); });

  window.addEventListener('ace:history', () => { if (cur && cur.name === 'machine' && !UI.isOpen()) show(); });   // older jobs finished loading

  // ---------- small shared pieces ----------
  const ic = (p, cls) => `<svg class="${cls || 'ic'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI.icons[p] || ICONS[p] || p}</svg>`;
  const ICONS = { chev: '<path d="m9 5 7 7-7 7"/>', back: '<path d="m15 5-7 7 7 7"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', bolt: '<path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', wait: '<path d="M7 4h10M7 20h10M8 4c0 5 8 5 8 8s-8 3-8 8M16 4c0 5-8 5-8 8s8 3 8 8"/>',
    phone: '<path d="M6 3h3l1.5 5-2 1.5a12 12 0 0 0 6 6l1.5-2 5 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2Z"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c1-4 4-5.5 7.5-5.5s6.5 1.5 7.5 5.5"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>', gauge: '<path d="M4 17a8.5 8.5 0 1 1 16 0"/><path d="m12 14 4-5"/>',
    qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v6h-4v-2M14 20v-2"/>', edit: '<path d="M12 20h8"/><path d="M16 4.5a2 2 0 0 1 3 3L8 18.5 4 20l1.5-4Z"/>', trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>', send: '<path d="m4 12 16-8-6 16-3-7-7-1Z"/>', share: '<path d="M12 15V4M8 7.5 12 4l4 3.5M5 12v8h14v-8"/>', list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', grad: '<path d="m2 9 10-5 10 5-10 5L2 9Z"/><path d="M6 11.5V16c3 2.5 9 2.5 12 0v-4.5M22 9v5"/>', sheet: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9.5h16M4 15h16M10 4v16"/>', repeat: '<path d="M4 11a7 7 0 0 1 12-4l3 3M20 13a7 7 0 0 1-12 4l-3-3M19 5v5h-5M5 19v-5h5"/>' };
  Object.keys(ICONS).forEach(k => { ICONS[k] = ICONS[k].replace(/(\d)\.(\d)00/g, '$1.$2'); });
  // ---------- condition words: one set for the whole app ----------
  const WORDS = ['Not checked', 'Good', 'Okay', 'Watch it', 'Fix soon', 'Call Ace'];
  const lamp = m => (C.lamp ? C.lamp(m) : S.condition(m)), level = c => (c && typeof c === 'object' ? c : { n: Number(c) || 0 });
  // App.cond(4), App.cond(S.condition(m)) or App.cond(C.lamp(m)) -> 'Fix soon'; App.condBadge(same) -> the one badge
  const cond = x => { const c = level(x); return T(c.key === 'down' ? 'Down' : WORDS[c.n] || WORDS[0]); };
  const condBadge = x => { const c = level(x); return `<span class="lv lv${WORDS[c.n] ? c.n : 0}${c.key === 'down' ? ' lv-down' : ''}">${esc(cond(c))}</span>${c.early ? `<span class="tag tag-early">${esc(T(c.early === 'over' ? 'Readings say worse' : 'Bearing check'))}</span>` : ''}`; };

  // ---------- who is using this device: asked once, the first time it matters ----------
  // App.who() -> Promise<name or ''>. Opens over an open sheet and leaves it as it was. App.who({ ask: true }) asks again (a Change link).
  let asking = null;
  function who(o) {
    const has = C.me(); if (!(o && o.ask) && (has || S.settings().whoAsked)) return Promise.resolve(has); if (asking) return asking;
    return asking = new Promise(res => {
      const crew = C.people().filter(n => n !== has), fin = n => { if (!asking) return; asking = null; if (n) { C.addPerson(null, n); S.setSettings({ who: n, whoAsked: true }); } else S.setSettings({ whoAsked: true }); UI.close(); res(n || has); };
      const sh = UI.sheet(T('Who are you?'), `<p class="muted">${esc(T('So the record shows who did the work. This device remembers it.'))}</p>${crew.length ? `<div class="chips who-chips">${crew.map((n, i) => `<button class="chip" type="button" data-n="${i}">${esc(n)}</button>`).join('')}</div>` : ''}
        <form><div class="field"><label for="aceWho">${esc(T(crew.length ? 'Someone else' : 'Your name'))}</label><input id="aceWho" autocomplete="name" autocapitalize="words" maxlength="60" value="${esc(has)}"></div>
        <button class="btn btn-dark btn-block big" type="submit">${esc(T('That\'s me'))}</button></form><button class="btn btn-ghost btn-block" type="button" data-skip>${esc(T(has ? 'Keep {name}' : 'Skip', { name: has }))}</button>`, { over: true, onClose: () => { if (asking) { asking = null; S.setSettings({ whoAsked: true }); res(has); } } });
      sh.querySelectorAll('[data-n]').forEach(b => { b.onclick = () => fin(crew[+b.dataset.n]); });
      sh.querySelector('[data-skip]').onclick = () => fin('');
      sh.querySelector('form').onsubmit = e => { e.preventDefault(); const i = sh.querySelector('input'), n = i.value.trim(); if (n) fin(n); else i.focus(); };
    });
  }

  // ---------- drafts: what someone typed but has not sent. App.draft('close-' + id).set({...}) / .get() / .clear() ----------
  // Kept next to the records, not in them, so typing never saves the whole plant. Survives reload, tab change and Back.
  const held = {};
  const draft = key => { const k = 'ace-draft:' + key; return {
    get() { if (k in held) return held[k] && JSON.parse(held[k]); try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(o) { const s = JSON.stringify(o); try { localStorage.setItem(k, s); delete held[k]; } catch (e) { held[k] = s; } return o; },
    clear() { delete held[k]; try { localStorage.removeItem(k); } catch (e) {} } }; };

  // ---------- make room: App.room() ----------
  const OLD_PHOTOS = 183 * 864e5, isPhoto = v => typeof v === 'string' && v.startsWith('photo:');
  const holders = w => [w].concat((Array.isArray(w.steps) ? w.steps : []).filter(Boolean)), photoKeys = w => holders(w).flatMap(x => (Array.isArray(x.photos) ? x.photos : []).filter(isPhoto));
  async function dropPhotos() {   // photos of jobs finished over 6 months ago, packed-away jobs too
    let n = 0; const del = async w => { for (const k of photoKeys(w)) { try { if (await S.blobs.get(k)) { await S.blobs.del(k); n++; } } catch (e) {} } }, old = w => w.status === 'done' && w.done && Date.now() - w.done > OLD_PHOTOS;
    for (const s of S.sites().slice()) {
      for (const w of (s.wos || []).filter(old)) if (photoKeys(w).length) { await del(w); holders(w).forEach(x => { if (Array.isArray(x.photos)) x.photos = x.photos.filter(k => !isPhoto(k)); }); w.updated = Math.max(Date.now(), (w.updated || 0) + 1); }
      if (C.archive) for (const w of (await C.archive(s.id)).filter(old)) await del(w);
    }
    S.save(); return n;
  }
  function room() {
    const u = S.usage ? S.usage() : null, line = (t, d, k, b, main) => `<li><div class="grow"><b>${esc(t)}</b><small>${esc(d)}</small></div><button class="btn${main ? ' btn-dark' : ''}" type="button" data-r="${k}">${esc(b)}</button></li>`;
    const sh = UI.sheet(T('Make room'), `${u ? `<p>${esc(T('{n}% of the space for records is used.', { n: Math.min(100, Math.round(u.pct)) }))}</p>` : ''}<ul class="room">
      ${line(T('Save a backup'), T('Do this first. It holds every record, not the photos.'), 'bk', T('Save'), true)}
      ${C.tidyUp ? line(T('Pack away finished jobs'), T('Nothing is lost. You can still open them.'), 'jobs', T('Pack')) : ''}
      ${line(T('Delete old photos'), T('Only from jobs finished over 6 months ago. Helps when the phone itself is full.'), 'photos', T('Delete'))}
      </ul><a class="btn btn-ghost btn-block" style="color:var(--ink-2)" href="${UI.APP}#sites">${esc(T('Remove a plant you no longer need'))}</a>`);
    sh.onclick = async e => {
      const b = e.target.closest('[data-r]'); if (!b) return; const k = b.dataset.r; if (k === 'bk') return UI.saveBackup();
      if (k === 'photos') { if (!await UI.confirm(T('Delete old photos?'), T('Photos on jobs finished over 6 months ago are deleted from this device. This can\'t be undone.'), T('Delete'))) return room(); const n = await dropPhotos(); UI.toast(n ? T(n === 1 ? '1 photo deleted' : '{n} photos deleted', { n }) : T('No photos that old on this device.')); return room(); }
      b.disabled = true; const n = await C.tidyUp(14).catch(() => 0); if (S.saveError) S.save(); UI.toast(n ? T(n === 1 ? '1 job packed away' : '{n} jobs packed away', { n }) : T('Nothing left to pack away.')); if (b.isConnected) room();
    };
  }
  const thumb = (m, size) => { try { return window.AceArt ? window.AceArt.thumb((m && m.type) || 'motor', { level: m ? lamp(m).n : 0, size: size || 56 }) : ''; } catch (e) { console.error(e); return ''; } };
  /* One row for one thing to do; used on Today, Work, the machine page and the board. x is an item from C.todo(). */
  function todoRow(x, o) {
    o = o || {}; const late = x.late > 0, href = x.job ? link('job', x.job.id) : link('pm', x.pm.id);
    const st = C.STATUS[x.status] ? x.status : 'open', badge = st === 'new' ? `<span class="tag tag-new">${esc(T('New request'))}</span>` : x.down ? `<span class="tag tag-down">${esc(T('Down'))}</span>` : st === 'wait' ? `<span class="tag tag-wait">${esc(T(x.job && x.job.waitFor ? 'Waiting: ' + x.job.waitFor : 'Waiting'))}</span>`
      : late ? `<span class="tag tag-late">${esc(lateText(x.late))}</span>` : x.due ? `<span class="tag">${esc(T(C.dueLabel(x.due)))}</span>` : x.prio === 1 ? `<span class="tag tag-down">${esc(T('Now'))}</span>` : '';
    return `<li><a class="todo p${Number(x.prio) || 2}${late ? ' late' : ''}${x.down ? ' down' : ''} st-${st}" href="${href}">${o.noThumb ? '' : `<span class="todo-art">${thumb(x.machine)}</span>`}
      <span class="grow"><b>${esc(T(x.title))}</b><small>${esc([o.noMachine ? '' : x.machineName, o.noMachine && x.pm ? T(C.everyLabel(x.pm.every)) : '', x.who].filter(Boolean).join(' · '))}</small></span>${badge}${ic('chev', 'chev')}</a></li>`;
  }
  const lateText = n => n === 1 ? T('1 day late') : T('{n} days late', { n });
  // Take or pick a photo, shrink it and store it. Resolves to a blob key, or null when nothing was picked.
  function photo(prefix) {
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.hidden = true; document.body.append(i); let done = false; const fin = v => { if (!done) { done = true; i.remove(); res(v); } };
      i.onchange = async () => { const f = i.files && i.files[0]; if (!f) return fin(null); try { const b = await shrink(f, 1280), key = 'photo:' + (prefix || 'job') + ':' + S.uid(); await S.blobs.put(key, b); fin(key); } catch (e) { UI.toast(T('Could not save that photo on this device.')); fin(null); } };
      i.addEventListener('cancel', () => fin(null)); i.click();
    });
  }
  async function shrink(file, max) {
    try { const url = URL.createObjectURL(file), img = new Image(); await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = url; }); const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      return await new Promise((r, j) => c.toBlob(b => b ? r(b) : j(new Error('no blob')), 'image/jpeg', .8)); } catch (e) { return file; }
  }
  // Fill <img data-blob="key"> inside root from the photo store.
  function photos(root) { root.querySelectorAll('img[data-blob]').forEach(async i => { try { const b = await S.blobs.get(i.dataset.blob); if (b) { i.src = URL.createObjectURL(b); i.onload = () => URL.revokeObjectURL(i.src); } else i.replaceWith(Object.assign(document.createElement('span'), { className: 'nophoto', textContent: T('This photo is not on this device') })); } catch (e) {} }); }
  const minText = n => (n < 60 ? T('{n} min', { n }) : n % 60 ? T('{h} h {n} min', { h: Math.floor(n / 60), n: n % 60 }) : T('{h} h', { h: n / 60 }));   // 45 min, 2 h, 1 h 20 min
  const head = (title, sub, right) => `<div class="vhead"><div class="grow"><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${right || ''}</div>`;
  const backBtn = (label, href) => `<a class="backlink" href="${href}">${ic('back')}${esc(T(label))}</a>`;
  const toolHref = (tool, id) => window.ACE_PRIVATE ? '#tool-' + tool : UI.toolUrl(tool, id);

  const cssDone = {};
  const css = (name, text) => { if (cssDone[name]) return; cssDone[name] = 1; const e = document.createElement('style'); e.dataset.css = name; e.textContent = text; document.head.append(e); };

  /* The sample plant. Its machines and readings come from demo/demo.js; its PMs, jobs and parts are added here, once, when these screens first open on it. */
  const script = (name, path) => window[name] ? Promise.resolve() : new Promise((ok, no) => { const x = document.createElement('script'); x.src = UI.APP + path; x.onload = ok; x.onerror = () => no(new Error(path)); document.head.append(x); });
  const bareSample = () => { const s = S.currentSite(); return s.demo && !s.pms && s.id === 'demo-valley-foods' ? s : null; };
  async function dressSample() { let s = bareSample(); if (!s) return false; await script('AceDemoWork', 'demo/demo-work.js'); s = bareSample(); if (!s) return false; window.AceDemoWork(s, Date.now()); s.updated = Date.now(); S.save(); return true; }
  async function sample() { await script('AceDemo', 'demo/demo.js'); await window.AceDemo.load(); await dressSample(); show(); }
  window.addEventListener('ace:site', () => { if (bareSample()) dressSample().then(ok => { if (ok) show(); }, () => {}); });

  window.App = { sample, css, view: (n, v) => { views[n] = v; }, views, go, back, link, refresh: () => show(), cur: () => cur, T, ic, thumb, lamp, cond, condBadge, who, draft, room, guard: UI && UI.guard, todoRow, lateText, minText, photo, photos, head, backBtn, toolHref,
    start() {
      const run = () => {
        // Right after an update a phone can hold one old shared file for a few seconds. Say so and reload instead of breaking.
        if (!UI || !UI.closeAll || !C) { let n = 0; try { n = Number(sessionStorage.getItem('ace-updating')) || 0; sessionStorage.setItem('ace-updating', n + 1); } catch (e) { n = 9; } el.innerHTML = `<div class="card"><h2>${T('Getting the new version')}</h2><p>${T('Your records are safe on this device.')} ${T('This takes a few seconds.')}</p><button class="btn btn-primary" type="button" onclick="location.reload()">${T('Reload')}</button></div>`; if (n < 4) setTimeout(() => location.reload(), 2500); return; }
        try { sessionStorage.removeItem('ace-updating'); } catch (e) {}
        // PM route readings graded on an older HP or type (changed where they couldn't be graded) are graded again before any condition shows.
        try { if (window.AceRouteGrade) window.AceRouteGrade.freshen(); } catch (e) { /* never stops the app */ }
        const open = () => { lastHash = location.hash; show({ first: true }); document.body.classList.add('ready'); };
        if (bareSample()) dressSample().then(open, open); else open();
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();   // after shell.js has built the header
    } };
})();
