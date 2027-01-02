/* Parts the machines take: a short list, not a storeroom system. #parts = all, #parts-low = the order list.
 *   AceParts.edit(partId|null, { machineId, name })   add or change a part in a sheet; resolves to the part, or null when closed
 *   AceParts.pick({ machineId, picked })              choose used parts; resolves to [{ partId, name, qty }] (what was passed as `picked`,
 *       or [], when closed). Called while another sheet is open, it borrows that sheet and puts it back exactly as it was,
 *       so the job's close-out keeps what the tech already typed. Counts change when the job closes (AceCMMS.closeJob), not here. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, App = window.App, { T, ic } = App, esc = S.esc;
  const ICON = { minus: '<path d="M5 12h14"/>', cart: '<path d="M3 4h2.5l2 11h10l2-8H6.2"/><circle cx="9" cy="19" r="1.6"/><circle cx="16.5" cy="19" r="1.6"/>', in: '<path d="M12 3v11M7.5 10 12 14.5 16.5 10M4 15v5h16v-5"/>' };
  const pic = f => { try { return (window.AceArt && f()) || ''; } catch (e) { return ''; } };   // a list still works without its drawings
  const isLow = p => p.qty != null && p.min != null && p.qty <= p.min;
  const need = p => Math.max(1, (p.min || 0) + 1 - (p.qty || 0));   // enough to get back above the reorder point
  const machinesOf = p => (p.machineIds || []).map(id => S.machine(id)).filter(Boolean);
  const about = p => [p.no, p.maker].filter(Boolean).join(' · ');
  const hay = p => [p.name, p.no, p.maker, p.bin, p.note, ...machinesOf(p).flatMap(m => [m.name, m.tag])].join(' ').toLowerCase();
  const hit = (p, q) => q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay(p).includes(w));
  let q = '', order = {};   // search words and changed order amounts, kept while the app is open

  App.css('parts', `
  .pa-find { position: relative; margin-bottom: 12px; } .pa-find .ic { position: absolute; left: 14px; top: 15px; color: var(--muted); pointer-events: none; } .pa-find input { min-height: 52px; padding-left: 46px; border-radius: 16px; }
  .pa-tabs { display: grid; grid-template-columns: 1fr 1fr; padding: 4px; margin-bottom: 14px; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); } .pa-tabs a { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; border-radius: 12px; color: var(--ink-2); font-weight: 700; text-decoration: none; }
  .pa-tabs a[aria-current] { background: var(--ink); color: var(--surface); } .pa-tabs b { min-width: 26px; padding: 2px 7px; border-radius: 999px; background: var(--lv4); color: #fff; font-size: .85rem; text-align: center; }
  .pa-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .pa { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 14px; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); }
  .pa-name { display: block; width: 100%; min-height: 48px; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; } .pa-name b { display: block; font-size: 1.1rem; line-height: 1.25; overflow-wrap: anywhere; } .pa-name span { display: block; margin-top: 2px; color: var(--ink-2); font-size: .95rem; overflow-wrap: anywhere; }
  .pa-name .bin { display: inline-block; margin-top: 7px; padding: 3px 9px; border-radius: 5px; background: var(--ink); color: var(--surface); font-weight: 700; font-size: .88rem; letter-spacing: .01em; }
  .pa-m { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: -4px; cursor: pointer; } .pa-m span { display: inline-flex; align-items: center; gap: 7px; min-height: 30px; color: var(--ink-2); font-weight: 600; font-size: .92rem; } .pa-m svg { width: 30px; height: 30px; }
  .pa-c { display: grid; grid-template-columns: 52px minmax(64px, auto) 52px; align-items: center; text-align: center; } .pa-c button { width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); display: grid; place-items: center; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: transform .1s ease-out; } .pa-c button:active { transform: scale(.9); } .pa-c button .ic { stroke-width: 2.6; } .pa-c button[disabled] { opacity: .35; }
  .pa-c output { display: block; font-size: 1.75rem; line-height: 1; font-weight: 800; font-variant-numeric: tabular-nums; } .pa-c .st { display: block; margin-top: 3px; font-size: .82rem; font-weight: 700; color: var(--muted); } .pa.low .pa-c .st { color: var(--watch-ink); } .pa.out .pa-c output, .pa.out .pa-c .st { color: var(--alert-ink); }
  .pa-c output.bump { animation: pa-bump .18s ease-out; } @keyframes pa-bump { from { transform: translateY(var(--from, 8px)); opacity: .3; } }
  .pa-got { grid-column: 1 / -1; } .pa-list .empty .ace-row { margin-bottom: 0; } .pa-empty > svg { display: block; margin: 0 auto; }
  .pa-act { display: grid; gap: 10px; margin-top: 16px; } .pa-empty { text-align: center; padding: 30px 20px; } .pa-empty > svg { width: 160px; height: auto; } .pa-empty h2 { margin: 6px 0 6px; font-size: 1.35rem; } .pa-empty p { color: var(--ink-2); max-width: 26em; margin: 0 auto 18px; }
  .pa-used { display: flex; flex-wrap: wrap; gap: 8px; } .pa-used .chip { display: inline-flex; align-items: center; gap: 6px; height: auto; padding: 8px 16px 8px 10px; text-align: left; line-height: 1.2; }
  .pa-form .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .pa-form .field { margin-bottom: 14px; } .pa-form label, .pa-form .label { font-size: 1rem; color: var(--ink); } .pa-form details { margin: 0 0 14px; } .pa-form summary { min-height: 48px; display: flex; align-items: center; font-weight: 700; color: var(--ink-2); cursor: pointer; }
  .pa-form .pa-c { justify-content: start; } .pa-form .chips { margin-bottom: 8px; } .pa-form .chip .ic { width: 16px; height: 16px; margin: 0 -4px 0 4px; } .pa-form .chip { display: inline-flex; align-items: center; }
  .pa-pick .pa { box-shadow: none; } .pa-pick .pa.on { border-color: var(--ink); background: var(--surface-2); } .pa-pick h3 { margin: 16px 0 8px; } .pa-pick .pa-c { grid-template-columns: 48px 46px 48px; } .pa-pick .pa-c button { width: 48px; height: 48px; } .pa-other { display: flex; gap: 10px; margin-top: 14px; }
  .pa-pick .pa-done { position: sticky; bottom: 0; padding: 12px 0 2px; background: var(--surface); margin-top: 6px; }
  @media (max-width: 17em) { .pa { grid-template-columns: minmax(0, 1fr); } .pa-c { justify-content: start; } .pa-tabs a { padding: 6px 4px; text-align: center; flex-wrap: wrap; gap: 0 8px; } }
  @media (min-width: 900px) { .pa-list.wide2 { grid-template-columns: 1fr 1fr; align-items: start; } .pa-act { grid-template-columns: auto auto 1fr; } .pa-top { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 14px; } }
  `);

  const counter = (p, val, o) => `<div class="pa-c" data-c="${esc(p.id)}"><button type="button" data-d="-1" aria-label="${esc(T('One less {part}', { part: p.name }))}"${val == null || val <= (o.min || 0) ? ' disabled' : ''}>${ic(ICON.minus)}</button><div><output aria-live="polite">${val == null ? '?' : val}</output><span class="st">${esc(o.label)}</span></div><button type="button" data-d="1" aria-label="${esc(T('One more {part}', { part: p.name }))}">${ic('plus')}</button></div>`;
  const countLabel = p => p.qty == null ? T('Not counted') : p.qty === 0 && isLow(p) ? T('Out') : isLow(p) ? T('Low') : T('On hand');
  function bump(row, d) { const x = row && row.querySelector('output'); if (x) { x.style.setProperty('--from', d > 0 ? '10px' : '-10px'); x.classList.add('bump'); } }
  function row(p, list) {
    const ms = machinesOf(p);
    return `<li class="pa${isLow(p) ? ' low' : ''}${isLow(p) && !p.qty ? ' out' : ''}" data-id="${esc(p.id)}"><button type="button" class="pa-name" data-edit><b>${esc(p.name)}</b>${about(p) ? `<span>${esc(about(p))}</span>` : ''}${list ? `<span>${esc(T('Have {n}, reorder at {m}', { n: p.qty, m: p.min }))}</span>` : ''}${p.bin ? `<span class="bin">${esc(p.bin)}</span>` : ''}</button>
      ${list ? counter(p, order[p.id] || need(p), { min: 1, label: T('To order') }) : counter(p, p.qty, { label: countLabel(p) })}
      ${ms.length ? `<div class="pa-m" data-edit>${ms.slice(0, 3).map(m => `<span>${pic(() => window.AceArt.thumb(m.type || 'motor', { size: 30 }))}${esc(m.name)}</span>`).join('')}${ms.length > 3 ? `<span>${esc(T('{n} more', { n: ms.length - 3 }))}</span>` : ''}</div>` : ''}
      ${list ? `<button type="button" class="btn pa-got" data-got>${ic(ICON.in)}${esc(T('It came in'))}</button>` : ''}</li>`;
  }
  // Parts the crew wrote on finished jobs that are not on the list yet.
  function used(site) {
    const have = C.parts(site.id).map(p => p.name.trim().toLowerCase()), seen = new Map();
    C.jobs(site.id).forEach(w => (w.parts || []).forEach(u => { const n = String(u.name || '').trim(), k = n.toLowerCase(); if (!n || u.partId || have.includes(k)) return; const e = seen.get(k) || { name: n, machineId: w.machineId, n: 0 }; e.n++; seen.set(k, e); }));
    return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, 6);
  }
  const orderText = low => low.map(p => `${order[p.id] || need(p)} x ${p.name}${p.no ? ', part ' + p.no : ''}${p.maker ? ', ' + p.maker : ''}${machinesOf(p).length ? ' (for ' + machinesOf(p).slice(0, 2).map(m => m.name).join(' and ') + ')' : ''}`).join('\n');

  const offer = x => window.AceAsk && window.AceAsk.row ? window.AceAsk.row(x) : '';
  function render(el, arg) {
    const site = S.currentSite(), all = C.parts(site.id).slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), low = all.filter(isLow), list = arg === 'low';
    const add = `<button type="button" class="btn btn-primary" data-add>${ic('plus')}${esc(T('Add a part'))}</button>`, u = list ? [] : used(site);
    const usedHtml = u.length ? `<div class="sec"><h2>${esc(T('From your finished jobs'))}</h2></div><div class="pa-used">${u.map((x, i) => `<button type="button" class="chip" data-used="${i}">${ic('plus')}${esc(x.name)}</button>`).join('')}</div>` : '';
    const art = k => pic(() => window.AceArt.empty(k));
    if (!all.length) el.innerHTML = `${App.head(T('Parts'))}<div class="card pa-empty">${art('parts')}<h2>${esc(T('What do your machines take?'))}</h2><p>${esc(T('Belts, bearings, seals, filters. Write the number down once and nobody has to hunt for it again.'))}</p><button type="button" class="btn btn-primary big btn-block" data-add>${ic('plus')}${esc(T('Add a part'))}</button></div>${usedHtml}`;
    else el.innerHTML = `${App.head(T('Parts'), '', add)}<div class="pa-top"><nav class="pa-tabs" aria-label="${esc(T('Parts'))}"><a href="#parts"${list ? '' : ' aria-current="page"'}>${esc(T('All parts'))}</a><a href="#parts-low"${list ? ' aria-current="page"' : ''}>${esc(T('Order list'))}${low.length ? `<b>${low.length}</b>` : ''}</a></nav>${list ? '' : `<div class="pa-find">${ic('search')}<input type="search" aria-label="${esc(T('Search parts'))}" placeholder="${esc(T('Name, number, shelf or machine'))}" value="${esc(q)}"></div>`}</div>
      ${list && !low.length ? `<div class="card pa-empty">${art('done')}<h2>${esc(T('Nothing to order'))}</h2><p>${esc(T('A part shows up here when its count drops to the reorder point you set.'))}</p><a class="btn" href="#parts">${esc(T('See all parts'))}</a></div>` : '<ul class="pa-list wide2"></ul>'}
      ${list && low.length ? `<div class="pa-act"><button type="button" class="btn btn-primary big" data-ask>${ic('ace')}${esc(T('Ask Ace to source these'))}</button><button type="button" class="btn big" data-copy>${esc(T('Copy the list'))}</button></div>` : ''}${usedHtml}`;
    const ul = el.querySelector('.pa-list');
    const fill = () => { if (!ul) return; const rows = list ? low : all.filter(p => hit(p, q)); ul.innerHTML = rows.map(p => row(p, list)).join('') || `<li class="empty">${esc(T('No part matches that.'))}<div style="margin-top:12px"><button type="button" class="btn" data-addq>${ic('plus')}${esc(T('Add "{name}"', { name: q.trim() }))}</button></div>${offer({ find: q.trim() })}</li>`; };
    fill();
    const find = el.querySelector('.pa-find input'); if (find) find.oninput = () => { q = find.value; fill(); };
    const open = async (id, o) => { if (await edit(id, o)) App.refresh(); };
    el.querySelectorAll('[data-add]').forEach(b => b.onclick = () => open(null, {}));
    el.querySelectorAll('[data-used]').forEach(b => b.onclick = () => { const x = u[+b.dataset.used]; open(null, { name: x.name, machineId: x.machineId }); });
    if (ul) ul.onclick = e => {
      if (e.target.closest('a.ace-row')) { window.AceAsk.note = q.trim(); return; }
      const t = e.target.closest('button,[data-edit]'); if (!t) return; if (t.matches('[data-addq]')) return open(null, { name: q.trim() });
      const li = t.closest('[data-id]'), p = li && C.part(li.dataset.id); if (!p) return;
      if (t.matches('[data-edit]')) { e.preventDefault(); return open(p.id); }
      if (t.matches('[data-got]')) { const n = order[p.id] || need(p); C.updatePart(p.id, { qty: (p.qty || 0) + n }); delete order[p.id]; UI.toast(T('{part}: {n} on hand now', { part: p.name, n: C.part(p.id).qty })); return App.refresh(); }
      const d = Number(t.dataset.d); if (!d) return;
      if (list) order[p.id] = Math.max(1, (order[p.id] || need(p)) + d); else C.updatePart(p.id, { qty: Math.max(0, (p.qty || 0) + d) });
      li.outerHTML = row(C.part(p.id), list); const n = ul.querySelector(`[data-id="${CSS_ID(p.id)}"]`); bump(n, d); const b = n && n.querySelector(`[data-d="${d}"]`); if (b && !b.disabled) b.focus({ preventScroll: true });
      if (!list) { const c = all.filter(isLow).length, tab = el.querySelector('.pa-tabs a:last-child'); if (tab) tab.innerHTML = esc(T('Order list')) + (c ? `<b>${c}</b>` : ''); }
    };
    const cp = el.querySelector('[data-copy]'); if (cp) cp.onclick = () => window.AceAsk.copy(orderText(low));
    const ask = el.querySelector('[data-ask]'); if (ask) ask.onclick = () => window.AceAsk.sheet({ title: T('Ask Ace to source these'), subject: `Parts to source, ${low.length} item${low.length === 1 ? '' : 's'}, ${S.siteLabel(site)}`, body: `Can you source these parts for us?\n\n${orderText(low)}`,
      onSent: () => { window.AceAsk.record({ kind: 'parts', urgency: 'week', note: low.map(p => p.name).join(', ').slice(0, 200), siteId: site.id }); UI.toast(T('Noted in your asks to Ace')); } });
  }
  const CSS_ID = s => String(s).replace(/["\\]/g, '\\$&');

  // ---------- add or change one part ----------
  function edit(id, o) {
    o = o || {}; const p = id ? C.part(id) : null, m0 = o.machineId && S.find(o.machineId), site = (m0 && m0.site) || (p && S.sites().find(s => (s.parts || []).includes(p))) || S.currentSite();
    const v = p ? { name: p.name, no: p.no, bin: p.bin, maker: p.maker, note: p.note, qty: p.qty, min: p.min, ms: (p.machineIds || []).slice() } : { name: o.name || '', no: '', bin: '', maker: '', note: '', qty: null, min: null, ms: o.machineId ? [o.machineId] : [] };
    return new Promise(res => {
      const bins = [...new Set(C.parts(site.id).map(x => x.bin).filter(Boolean))].sort();
      const sh = UI.sheet(p ? T('Change this part') : T('Add a part'), `<form class="pa-form"><div class="field"><label for="paName">${esc(T('What is it?'))}</label><input id="paName" required maxlength="120" autocomplete="off" placeholder="${esc(T('V-belt, bearing, seal, filter'))}" value="${esc(v.name)}"></div>
        <div class="two"><div class="field"><label for="paNo">${esc(T('Part number'))}</label><input id="paNo" autocomplete="off" autocapitalize="characters" maxlength="80" value="${esc(v.no)}"></div><div class="field"><label for="paBin">${esc(T('Where it is kept'))}</label><input id="paBin" list="paBins" autocomplete="off" maxlength="60" value="${esc(v.bin)}"><datalist id="paBins">${bins.map(b => `<option value="${esc(b)}">`).join('')}</datalist></div></div>
        <div class="field"><div class="label">${esc(T('Machines that take it'))}</div><div class="chips" id="paMs"></div>${site.machines.length ? `<select id="paAdd" aria-label="${esc(T('Add a machine'))}"></select>` : ''}</div>
        <div class="two"><div class="field"><label for="paQty">${esc(T('On hand'))}</label><input id="paQty" type="number" inputmode="numeric" min="0" value="${v.qty == null ? '' : v.qty}"></div><div class="field"><label for="paMin">${esc(T('Reorder at'))}</label><input id="paMin" type="number" inputmode="numeric" min="0" value="${v.min == null ? '' : v.min}"></div></div><p class="hint" style="margin:-8px 0 14px">${esc(T('Leave the counts empty if you do not count this one.'))}</p>
        <details${v.maker || v.note ? ' open' : ''}><summary>${esc(T('Maker and notes'))}</summary><div class="field"><label for="paMaker">${esc(T('Maker'))}</label><input id="paMaker" autocomplete="off" maxlength="80" value="${esc(v.maker)}"></div><div class="field"><label for="paNote">${esc(T('Notes'))}</label><input id="paNote" autocomplete="off" maxlength="300" value="${esc(v.note)}"></div></details>
        <button class="btn btn-primary big btn-block" type="submit">${esc(T('Save the part'))}</button>${p && isLow(p) ? offer({ part: p }) : ''}${p ? `<button class="btn btn-ghost btn-block" type="button" data-del style="margin-top:8px">${esc(T('Take it off the list'))}</button>` : ''}</form>`);
      let done = false; const fin = x => { if (!done) { done = true; res(x); } }, $ = s => sh.querySelector(s);
      const paintMs = () => { $('#paMs').innerHTML = v.ms.map(i => S.machine(i)).filter(Boolean).map(m => `<button type="button" class="chip on" data-m="${esc(m.id)}" aria-label="${esc(T('Remove {machine}', { machine: m.name }))}">${esc(m.name)}${ic('x')}</button>`).join(''); const s = $('#paAdd'); if (s) s.innerHTML = `<option value="">${esc(v.ms.length ? T('Add another machine') : T('Pick a machine'))}</option>` + C.areas(site.id).map(a => { const x = a.machines.filter(m => !v.ms.includes(m.id)).map(m => `<option value="${esc(m.id)}">${esc(m.name + (m.tag ? ' (' + m.tag + ')' : ''))}</option>`).join(''); return a.name && x ? `<optgroup label="${esc(a.name)}">${x}</optgroup>` : x; }).join(''); };
      paintMs(); $('#paMs').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { v.ms = v.ms.filter(x => x !== b.dataset.m); paintMs(); } }; if ($('#paAdd')) $('#paAdd').onchange = e => { if (e.target.value) { v.ms.push(e.target.value); paintMs(); } };
      $('form').onsubmit = e => { e.preventDefault(); const f = { name: $('#paName').value.trim(), no: $('#paNo').value.trim(), bin: $('#paBin').value.trim(), maker: $('#paMaker').value.trim(), note: $('#paNote').value.trim(), qty: $('#paQty').value, min: $('#paMin').value, machineIds: v.ms }; if (!f.name) return $('#paName').focus(); const r = p ? C.updatePart(p.id, f) : C.addPart(Object.assign({ siteId: site.id }, f)); fin(r); UI.close(); UI.toast(T('Saved: {part}', { part: r.name })); };
      const del = $('[data-del]'); if (del) del.onclick = async () => { done = true; if (await UI.confirm(T('Take it off the list?'), T('{part} goes away. Finished jobs still show it.', { part: p.name }), T('Take it off'))) { C.removePart(p.id); res(p); } else res(null); };
      gone(sh, () => fin(null));
    });
  }
  function gone(sh, fn) { const ob = new MutationObserver(() => { if (!sh.isConnected) { ob.disconnect(); fn(); } }); ob.observe(document.body, { childList: true }); return ob; }

  // ---------- pick the parts used on a job ----------
  function pick(o) {
    o = o || {}; const start = (o.picked || []).map(x => Object.assign({}, x)), sel = new Map(), free = [], hostSheet = UI.isOpen() ? document.querySelector('.ace-sheet') : null;
    start.forEach(x => { if (x.partId && C.part(x.partId)) sel.set(x.partId, Number(x.qty) || 1); else free.push({ name: x.name, qty: Number(x.qty) || 1 }); });
    const site = (o.machineId && S.find(o.machineId).site) || S.currentSite(), all = C.parts(site.id).slice().sort((a, b) => a.name.localeCompare(b.name)), mine = o.machineId ? all.filter(p => (p.machineIds || []).includes(o.machineId)) : [];
    return new Promise(res => {
      const html = `<div class="pa-pick">${all.length > 5 ? `<div class="pa-find">${ic('search')}<input type="search" aria-label="${esc(T('Search parts'))}" placeholder="${esc(T('Name, number, shelf or machine'))}"></div>` : ''}<div data-rows></div>
        <form class="pa-other"><input class="grow" aria-label="${esc(T('Something else'))}" placeholder="${esc(T('Something else'))}" maxlength="120" autocomplete="off"><button class="btn" type="submit">${esc(T('Add'))}</button></form><div class="pa-done"><button type="button" class="btn btn-primary big btn-block" data-ok></button></div></div>`;
      let box, back = null, done = false, head, was;
      if (hostSheet) { const body = hostSheet.querySelector('.sheet-body'), kids = [...body.children].filter(x => !x.hidden); head = hostSheet.querySelector('.sheet-head h2'); was = head.textContent; kids.forEach(x => { x.hidden = true; x.style.setProperty('display', 'none', 'important'); }); head.textContent = T('Parts used'); box = document.createElement('div'); box.innerHTML = html; body.append(box); hostSheet.scrollTop = 0; const f = document.activeElement;
        back = () => { box.remove(); head.textContent = was; kids.forEach(x => { x.hidden = false; x.style.removeProperty('display'); }); if (f && f.isConnected && f.focus) f.focus(); }; }
      else box = UI.sheet(T('Parts used'), html);
      const fin = x => { if (done) return; done = true; if (back && hostSheet.isConnected) back(); res(x); }, $ = s => box.querySelector(s), find = $('.pa-find input');
      const line = (id, p, n) => `<li class="pa${n ? ' on' : ''}" data-id="${esc(id)}"><div class="pa-name"><b>${esc(p.name)}</b>${about(p) || p.bin ? `<span>${esc([about(p), p.bin].filter(Boolean).join(' · '))}</span>` : ''}${p.qty != null && p.id ? `<span>${esc(T('{n} on hand', { n: p.qty }))}</span>` : ''}</div>${counter({ id, name: p.name }, n, { label: T('Used') })}</li>`;
      const paint = () => {
        const w = find ? find.value : '', show = l => l.filter(p => !w || hit(p, w)), a = show(mine), b = show(all.filter(p => !mine.includes(p))), sec = (h, l) => l.length ? `${h ? `<h3>${esc(h)}</h3>` : ''}<ul class="pa-list">${l.map(p => line(p.id, p, sel.get(p.id) || 0)).join('')}</ul>` : '';
        $('[data-rows]').innerHTML = (free.length ? `<ul class="pa-list">${free.map((x, i) => line('free:' + i, { name: x.name }, x.qty)).join('')}</ul>` : '') + sec(a.length && b.length ? T('For this machine') : '', a) + sec(a.length ? T('Everything else') : '', b);
        const n = [...sel.values()].filter(Boolean).length + free.filter(x => x.qty).length; $('[data-ok]').textContent = n === 0 ? T('No parts used') : n === 1 ? T('Use 1 part') : T('Use {n} parts', { n });
      };
      paint(); if (find) find.oninput = paint;
      $('[data-rows]').onclick = e => { const b = e.target.closest('[data-d]'), li = e.target.closest('[data-id]'); if (!li) return; const id = li.dataset.id, d = b ? Number(b.dataset.d) : 0, fr = /^free:(\d+)$/.exec(id), cur = fr ? free[+fr[1]].qty : sel.get(id) || 0; if (!b && cur) return; const n = Math.max(0, cur + (b ? d : 1)); if (fr) free[+fr[1]].qty = n; else sel.set(id, n); paint(); const r = $(`[data-id="${CSS_ID(id)}"]`); bump(r, d || 1); const nb = r && r.querySelector(`[data-d="${d || 1}"]`); if (nb && !nb.disabled) nb.focus({ preventScroll: true }); };
      $('.pa-other').onsubmit = e => { e.preventDefault(); e.stopPropagation(); const i = $('.pa-other input'), n = i.value.trim(); if (!n) return; const known = all.find(p => p.name.toLowerCase() === n.toLowerCase()); if (known) sel.set(known.id, (sel.get(known.id) || 0) + 1); else free.push({ name: n, qty: 1 }); i.value = ''; paint(); };
      $('[data-ok]').onclick = () => { const i = $('.pa-other input'); if (i.value.trim()) free.push({ name: i.value.trim(), qty: 1 }); const out = [...sel].filter(x => x[1]).map(([id, n]) => ({ partId: id, name: C.part(id).name, qty: n })).concat(free.filter(x => x.qty).map(x => ({ partId: null, name: x.name, qty: x.qty }))); fin(out); if (!hostSheet) UI.close(); };
      gone(hostSheet || box, () => { if (!done) { done = true; res(start); } });
    });
  }

  App.view('parts', { tab: 'parts', wide: true, title: 'Parts', render });
  window.AceParts = { edit, pick };
})();
