/* Ace machine rows and site health block. Presentation only: it never grades anything, it shows the level it is given.
 * AceCards.row(o) -> HTML string, AceCards.of(machine, extra) -> o, AceCards.list(rows, o) -> HTML string,
 * AceCards.health(counts, o) -> element. Needs ace-cards.css. Uses AceIcons when it is there, small built-in drawings when it is not. */
(function (W) {
  'use strict';
  const WORD = ['Not checked', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const DAY = 864e5;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lvl = v => { const n = Math.round(Number(v)); return n >= 1 && n <= 5 ? n : 0; };

  // ---------- drawings (fallbacks, same names as the icon set) ----------
  const LINE = {
    motor: '<rect x="3.5" y="7.5" width="13" height="9.5" rx="2"/><path d="M7.5 10.5v3.5M10 10.5v3.5M12.5 10.5v3.5M16.5 12.2H21M7.5 7.5V4.5h5v3M5 17v2.5M15 17v2.5"/>',
    pump: '<circle cx="10.5" cy="13" r="6"/><circle cx="10.5" cy="13" r="1.8"/><path d="M10.5 7H20M16.4 11.500H20M20 5.500V13M4.500 13H2.500M7 18.500 6 21h9l-1-2.500"/>',
    vpump: '<rect x="7.500" y="2.500" width="9" height="8.500" rx="1.800"/><path d="M10.500 5v3.500M13.500 5v3.500M12 11v3.500"/><path d="M7 14.500h10v5H7zM7 17H3M17 17h4M3 15v4M21 15v4"/>',
    fan: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.700"/><path d="M12 10.300C10.500 8 11 5.500 13 5.200c1.800-.2 2.300 2.600.5 5.500M13.500 12.900c2.700-.2 4.600 1.500 3.900 3.300-.7 1.700-3.400.8-5-2.300M10.500 12.900c-1.200 2.400-3.700 3-4.900 1.500-1.100-1.500 1-3.300 4.500-3.100"/>',
    beltfan: '<circle cx="6" cy="16" r="2.700"/><circle cx="15.500" cy="10" r="5.800"/><circle cx="15.500" cy="10" r="1.500"/><path d="M4.600 13.700 12.500 5M7 18.500l9.500-2.700"/>',
    gearbox: '<rect x="4" y="6" width="16" height="11.500" rx="2"/><circle cx="9.200" cy="11.800" r="2.300"/><circle cx="15" cy="11.800" r="1.500"/><path d="M4 11.800H1.500M20 11.800h2.500M6.500 17.500V20M17.500 17.500V20"/>',
    compressor: '<rect x="3" y="12.500" width="18" height="6" rx="3"/><path d="M7 18.500V21M17 18.500V21M6 12.500V6.500h5v6M7.500 9h2M11 8.500h4v4M17.500 12.500V9.500"/>',
    conveyor: '<rect x="2.500" y="11" width="19" height="6" rx="3"/><path d="M5.500 14h.01M12 14h.01M18.500 14h.01M6 17v3M18 17v3M8 11V6h7v5"/>'
  };
  const KIND = { motor: 'motor', cc_pump: 'pump', frame_pump: 'pump', vert_pump: 'vpump', dd_fan: 'fan', belt_fan: 'beltfan', gear: 'gearbox', comp: 'compressor', pump: 'pump', fan: 'fan', conveyor: 'conveyor' };
  // Level shapes: 1 disc with a check, 2 ring with a check, 3 triangle, 4 diamond, 5 stop sign, 0 dashed ring.
  const SHAPE = [
    '<circle cx="12" cy="12" r="8.800" fill="none" stroke="currentColor" stroke-width="2.200" stroke-dasharray="3.600 3.300"/>',
    '<circle cx="12" cy="12" r="10.500" fill="currentColor"/><path d="m7.300 12.400 3.200 3.200 6.200-6.700" class="mc-k"/>',
    '<circle cx="12" cy="12" r="9.300" fill="none" stroke="currentColor" stroke-width="2.400"/><path d="m8 12.300 2.800 2.800 5.300-5.700" fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M12 2.600 22.300 20.400H1.700z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 9v5M12 17.200v.1" class="mc-k"/>',
    '<path d="M12 1.200 22.800 12 12 22.800 1.200 12z" fill="currentColor" stroke="currentColor" stroke-width="1.600" stroke-linejoin="round"/><path d="M12 7v5.500M12 16.300v.1" class="mc-k"/>',
    '<path d="M7.700 1.500h8.600l6.200 6.200v8.600l-6.200 6.200H7.700l-6.200-6.200V7.700z" fill="currentColor"/><path d="M12 6.500v6.300M12 17v.1" class="mc-k"/>'
  ];
  const fromSet = (name, size) => { try { const A = W.AceIcons, h = A && A.svg && A.svg(name, { size }); return typeof h === 'string' && h.indexOf('<svg') >= 0 ? h : ''; } catch (e) { return ''; } };
  const kindIcon = (type, size) => { const k = KIND[type] || 'motor'; return fromSet(type || k, size) || `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LINE[k]}</svg>`; };
  const shape = (n, size) => `<span class="mc-shape mc-c${n}" aria-hidden="true">${fromSet('lv' + n, size) || `<svg width="${size}" height="${size}" viewBox="0 0 24 24">${SHAPE[n]}</svg>`}</span>`;

  // ---------- last check in plain words, by calendar day ----------
  function ago(t, now) {
    t = Number(t); now = now || Date.now(); if (!(t > 0)) return '';
    const s = (now - t) / 1000;
    if (s < -DAY / 1000) return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });   // the phone's clock was wrong
    if (s < 90) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    const d0 = x => { const d = new Date(x); d.setHours(12, 0, 0, 0); return d.getTime(); }, d = Math.round((d0(now) - d0(t)) / DAY);
    if (d <= 0) { const h = Math.max(1, Math.round(s / 3600)); return h === 1 ? '1 hour ago' : h + ' hours ago'; }
    if (d === 1) return 'yesterday'; if (d < 14) return d + ' days ago';
    if (d < 60) return Math.round(d / 7) + ' weeks ago'; if (d < 365) return Math.round(d / 30.4) + ' months ago';
    return 'over a year ago';
  }

  // ---------- trend: which way it is going, in one word ----------
  // Same lines as the report: up 25% or more is worse, down 20% or more is better. The latest reading is set against the
  // middle one of the three before it, so one odd reading does not flip the word. A machine still GOOD needs a doubling.
  function direction(v, isLevel, good) {
    v = (v || []).map(Number).filter(x => isFinite(x) && x > 0); if (v.length < 2) return '';
    const now = v[v.length - 1], b = v.slice(-4, -1).sort((x, y) => x - y), base = b[Math.floor(b.length / 2)];
    if (isLevel) return now > base ? 'worse' : now < base ? 'better' : 'same';
    return now >= base * (good ? 2 : 1.25) ? 'worse' : now <= base * .8 && !good ? 'better' : 'same';
  }
  const looksLikeLevels = v => v.every(x => Number.isInteger(x) && x >= 0 && x <= 5);
  // From a stored machine: each spot is compared only with itself, sensor with sensor. The worst direction wins.
  function trendOf(m) {
    let fixed = 0; (m && m.log || []).forEach(e => { if (e && e.fixed && e.t > fixed) fixed = e.t; });
    const lines = (m && Array.isArray(m.spots) ? m.spots : []).map(s => {
      const h = (s && W.AceStore && W.AceStore.spotHistory ? W.AceStore.spotHistory(m, s.id) : s && Array.isArray(s.hist) ? s.hist : []).filter(p => p && p.t > fixed); if (!h.length) return null;   // the PM route's readings too (S13)
      const last = h[h.length - 1], same = h.filter(p => p.mode === last.mode), val = last.mode === 'sensor' && same.every(p => p.val > 0);
      const v = same.slice(-7).map(p => val ? p.val : lvl(p.level)), lv = lvl(last.level);
      return { v, isLevel: !val, dir: direction(v, !val, lv === 1), lv };
    }).filter(x => x && x.dir);
    if (!lines.length) return null;
    const R = { worse: 2, same: 1, better: 0 };
    return lines.sort((a, b) => R[b.dir] - R[a.dir] || b.lv - a.lv || b.v[b.v.length - 1] - a.v[a.v.length - 1])[0];
  }
  const DIR = { worse: 'Worse', same: 'Steady', better: 'Better' }, SAY = { worse: 'worse than the checks before', same: 'steady', better: 'better than the checks before' };
  // Steady readings sit in the middle of the box, so a flat line looks flat and only a real climb reaches the top.
  function spark(tr, lv, w, h, r) {
    const v = tr.v.filter(x => x > 0), n = v.length; if (n < 2) return '';
    const mid = v.slice().sort((a, b) => a - b)[Math.floor(n / 2)], top = tr.isLevel ? 5.4 : Math.max(mid * 2, Math.max.apply(null, v) * 1.05), bot = tr.isLevel ? .6 : 0;
    const X = i => (r + 1 + (w - 2 * r - 2) * i / (n - 1)).toFixed(1), Y = x => (r + 1 + (h - 2 * r - 2) * (1 - (x - bot) / (top - bot))).toFixed(1);
    return `<svg class="mc-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="M${v.map((x, i) => X(i) + ' ' + Y(x)).join('L')}"/><circle class="mc-c${lv}" cx="${X(n - 1)}" cy="${Y(v[n - 1])}" r="${r}"/></svg>`;
  }
  const caption = tr => { const v = tr.v; return tr.isLevel ? '' : `${v[v.length - 1].toFixed(3)} in/s, was ${v[v.length - 2].toFixed(3)}`; };

  // ---------- one machine ----------
  // Build 3.5: where ace-art.js is on the page (Home, machine page, site status), the tile is a drawing of the machine with a lamp in its
  // level's color (AceArt.thumb). Everywhere else it stays the flat icon. The level word and shape beside it say the same, never color alone.
  const tile = (type, n) => { try { const A = W.AceArt, h = A && A.thumb && A.thumb(type || 'motor', { level: n, size: 52 }); if (typeof h === 'string' && h.indexOf('<svg') >= 0) return `<span class="mc-tile mc-art">${h}</span>`; } catch (e) { /* the icon below */ }
    return `<span class="mc-tile">${kindIcon(type, 38)}</span>`; };
  function row(o) {
    o = o || {}; const n = lvl(o.level), word = o.word || WORD[n], T = o.href ? 'a' : 'button';
    let tr = o.trend; if (Array.isArray(tr)) { const v = tr.map(Number).filter(isFinite), isLevel = looksLikeLevels(v); tr = { v, isLevel, dir: direction(v, isLevel, n === 1) }; }
    const dir = n && tr && DIR[tr.dir] ? tr.dir : '';
    const at = [o.tag, o.loc].filter(Boolean).map(esc).join(' · '), sub = (at ? `<span>${at}</span>` : '') + (o.extra ? ` <span class="mc-x">${esc(o.extra)}</span>` : '');
    const attrs = (o.href ? ` href="${esc(o.href)}"` : ' type="button"') + (o.id != null ? ` data-id="${esc(o.id)}"` : '') + Object.keys(o.data || {}).map(k => ` data-${k.replace(/[^a-z0-9-]/gi, '')}="${esc(o.data[k])}"`).join('');
    const cap = dir && caption(tr);
    return `<${T} class="mc-row mc-l${n}${o.cls ? ' ' + esc(o.cls) : ''}"${attrs}>` +
      tile(o.type, n) +
      `<span class="mc-head"><b class="mc-name">${esc(o.name || 'Machine')}</b><span class="mc-line"><span class="mc-word">${shape(n, 20)}${esc(word)}</span>${o.bearing ? '<span class="mc-bear">Bearing check</span>' : ''}${o.lastText ? `<span class="mc-when">${esc(o.lastText)}</span>` : ''}</span></span>` +
      (dir ? `<span class="mc-trend mc-t-${dir}"><span class="mc-s">${spark(tr, n, 56, 24, 3.6)}</span><span class="mc-m">${spark(tr, n, 150, 40, 4.5)}</span><span aria-hidden="true">${DIR[dir]}</span><span class="sr-only">Trend: ${SAY[dir]}.</span>${cap ? `<small class="mc-m">${esc(cap)}</small>` : ''}</span>` : '') +
      (o.note || sub ? `<span class="mc-more">${o.note ? `<span class="mc-note">${esc(o.note)}</span>` : ''}${sub ? `<span class="mc-sub">${sub}</span>` : ''}</span>` : '') + `</${T}>`;
  }
  // For pages that show one machine: the level as shape and word, and the same small trend a row has.
  const badge = (n, word) => `<span class="mc-l${lvl(n)}"><span class="mc-word">${shape(lvl(n), 20)}${esc(word || WORD[lvl(n)])}</span></span>`;
  function trend(m, n) { const tr = trendOf(m); n = lvl(n); return n && tr && DIR[tr.dir] ? `<span class="mc-l${n}"><span class="mc-trend mc-t-${tr.dir}">${spark(tr, n, 72, 28, 4)}<span aria-hidden="true">${DIR[tr.dir]}</span><span class="sr-only">Trend: ${SAY[tr.dir]}.</span></span></span>` : ''; }
  const first = s => { const m = String(s || '').replace(/\s+/g, ' ').trim().match(/^.*?[.!?](?=\s+[A-Z]|$)/); return m ? m[0] : String(s || '').trim(); };
  function of(m, x) {
    x = x || {}; const c = !('level' in x) && W.AceStore ? W.AceStore.condition(m) : null, n = lvl(c ? c.n : x.level), t = x.t || (c && c.t);
    // Build 3.3: an early bearing check that found a pattern shows beside the grade (the grade itself is unchanged).
    const bear = !!(W.AceBearing && W.AceBearing.flags(m).length);
    const out = Object.assign({ id: m.id, name: m.name || m.tag || 'Machine', tag: m.name ? m.tag : '', type: m.type || 'motor', loc: m.location, level: n, lastText: n && t ? ago(t) : '', trend: trendOf(m) }, bear ? { bearing: true } : {}, x);
    // Build 3.4.1: a spot whose newest reading is a dead input an older version saved at 0.000. It gives no level (the store skips
    // it); with no other reading the row says NO READING, and either way a short line says to record it again.
    const ns = W.AceStore && W.AceStore.noSignal ? W.AceStore.noSignal(m) : [];
    if (ns.length) { if (!lvl(out.level) && !x.word) { out.word = 'NO READING'; out.lastText = ago(ns[0].t); } if (!out.note) out.note = noSignalNote(ns, lvl(out.level)); }
    return out;
  }
  const noSignalNote = (ns, n) => (n ? 'Newest reading' + (ns[0].spotName ? ' at ' + ns[0].spotName : '') + ' had no signal (0.000 in/s), so it isn\'t graded. Record it again.' : W.AceStore.NO_SIGNAL_SAY);

  // ---------- a list with quiet headings ----------
  // A row with need:true belongs to Needs attention whatever its level (a reading says worse than the status someone tapped).
  // Rows keep the order they are given, except that Needs attention goes worst first. One group alone gets no heading.
  // o.after(rowOptions) may return trusted HTML for a second button beside a row (the route page uses it while changing the order).
  const GROUPS = [['Needs attention', x => x.need || lvl(x.level) >= 3], ['Not checked yet', x => !x.need && !lvl(x.level)], ['Fine', x => !x.need && (lvl(x.level) === 1 || lvl(x.level) === 2)]];
  function list(rows, o) {
    o = o || {}; const id = o.id ? ` id="${esc(o.id)}"` : '', H = o.heading === 'h3' ? 'h3' : 'h2';
    const ul = (r, at) => `<ul class="mc-list${o.after ? ' mc-moving' : ''}"${at || ''}>${r.map(x => { const a = o.after ? o.after(x) : ''; return `<li${a ? ' class="mc-two"' : ''}>${row(x)}${a || ''}</li>`; }).join('')}</ul>`;
    const g = o.group === false ? [] : GROUPS.map(([t, f]) => [t, rows.filter(f)]).filter(x => x[1].length);
    if (g.length < 2) return ul(rows, id);
    return `<div class="mc-groups"${id}>` + g.map(([t, r]) => `<section><${H} class="mc-gh">${t} <span>${r.length}</span></${H}>${ul(t === GROUPS[0][0] ? r.slice().sort((a, b) => lvl(b.level) - lvl(a.level)) : r)}</section>`).join('') + '</div>';
  }

  // ---------- site health: one number, then six windows like an alarm panel (lit when a machine is in it) ----------
  // o.need: how many need a look, when that is more than the levels show. o.heading 'h1' makes the sentence the page's title.
  // counts: { 5, 4, 3, 2, 1, nc, overdue } as Home already counts them. onFilter gets '5'..'1', 'nc', 'overdue' or 'all'.
  // One machine alone gets the sentence only: its row right below says the rest.
  function health(c, o) {
    c = c || {}; o = o || {}; const N = k => Math.max(0, Math.round(Number(c[k])) || 0), lit = N(5) + N(4) + N(3), checked = lit + N(2) + N(1), need = Math.max(lit, Number(o.need) || 0), H = /^h[12]$/.test(o.heading) ? o.heading : 'p', all = checked + N('nc');
    const el = document.createElement('div'); el.className = 'mc-health'; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Site health');
    const say = !all ? 'No machines yet' : !checked ? 'No machines checked yet' : need ? (need === 1 ? 'machine needs a look' : 'machines need a look') : 'Nothing needs a look';
    const sub = checked && !need && N('nc') ? `${checked} of ${all} checked` : '';
    const win = (k, n) => `<button type="button" class="mc-win mc-l${n}${N(k) ? '' : ' mc-zero'}${n >= 3 && N(k) ? ' mc-lit' : ''}" data-f="${k}" aria-label="${N(k)} ${WORD[n]}"><span class="mc-n">${shape(n, 18)}<b>${N(k)}</b></span><span>${WORD[n]}</span></button>`;
    el.innerHTML = `<div class="mc-top"><${H} class="mc-say">${need ? `<b class="mc-num">${need}</b> ` : ''}<span>${say}${sub ? `<small>${sub}</small>` : ''}</span></${H}>` +
      (all > 1 ? `<button type="button" class="mc-all" data-f="all" aria-label="Show all ${all} machines"><span>All</span> <b>${all}</b></button>` : '') + '</div>' +
      (o.bar && all > 1 ? `<div class="mc-bar" aria-hidden="true">${[5, 4, 3, 2, 1, 'nc'].map(k => N(k) ? `<i class="mc-b${k === 'nc' ? 0 : k}" style="flex-grow:${N(k)}"></i>` : '').join('')}</div>` : '') +
      (all > 1 ? `<div class="mc-wins">${[5, 4, 3, 2, 1].map(n => win(String(n), n)).join('')}${win('nc', 0)}</div>` : '') +
      (N('overdue') ? `<button type="button" class="mc-over" data-f="overdue" aria-label="${N('overdue')} overdue${o.overdueText ? ', ' + esc(o.overdueText) : ''}"><b>${N('overdue')}</b> <span>overdue${o.overdueText ? `<small>${esc(o.overdueText)}</small>` : ''}</span></button>` : '');
    el.addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b && el.contains(b) && o.onFilter) o.onFilter(b.dataset.f, b); });
    return el;
  }
  W.AceCards = { row, of, list, health, trendOf, trend, badge, ago, first, WORD, noSignalNote };
})(window);
