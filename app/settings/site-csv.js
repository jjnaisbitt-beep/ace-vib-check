/* Ace Reliability site spreadsheet (CSV): one row per machine with its condition, last check from each tool,
 * criticality, running cost and latest readings. Used by the hub (one site) and Settings (every site).
 *   AceCSV.build(sites, AceStore) -> CSV text      AceCSV.download(fileName, text)      AceCSV.cell(value)
 * Vibration: the spot whose latest sensor reading sets the machine's vibration grade (worst level, then newest), its in/s, level and
 * date, and every spot's latest reading ("Motor 0.051 GOOD; Fan end 0.620 CALL ACE"), from the vibration check and the PM route alike.
 * Phone-mic readings are sound, not in/s, so they are not in these columns.
 * Cells that start with = + - @ (or a tab or return) get a leading ' so a spreadsheet never runs them as a formula.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.AceCSV = factory(root);
})(typeof self !== 'undefined' ? self : this, function (G0) {
  'use strict';
  const typeName = k => (k ? (G && G.AceTypes ? G.AceTypes.label(k) : String(k)) : '');
  const ROUTE_WORD = { OK: 'GOOD', WATCH: 'WATCH IT', ALERT: 'CALL ACE', NC: 'Not checked' };
  const TOOLS = [['vib', 'Last vibration check'], ['route', 'Last PM route'], ['cost', 'Last running cost'], ['map', 'Last site map'], ['hub', 'Last note'], ['work', 'Last job or PM']];
  const HEAD = ['Site', 'Customer', 'Machine', 'Tag', 'Type', 'Location', 'HP', 'RPM', 'Criticality', 'Condition', 'Condition from', 'Condition date', 'Finding']
    .concat(TOOLS.map(t => t[1])).concat(['Running cost a year ($)', 'Vibration spot', 'Vibration (in/s rms)', 'Vibration level', 'Vibration date', 'Each spot (in/s rms)', 'Last route readings', 'Open jobs', 'Next PM due']);

  const isNum = v => typeof v === 'number' && isFinite(v);
  const num = v => { const x = typeof v === 'string' && v.trim() ? Number(v.replace(/[$,]/g, '')) : v; return isNum(x) ? x : null; };
  function cell(v) {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const day = t => { if (!t) return ''; const d = new Date(t); return isNaN(d) ? '' : new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

  function annualCost(m) {
    const c = m.cost && typeof m.cost === 'object' ? m.cost : null;
    for (const k of ['annual', 'yearly', 'perYear', 'cost']) { const v = c && num(c[k]); if (v > 0) return Math.round(v); }
    const e = (m.log || []).filter(x => x && x.tool === 'cost' && x.data && typeof x.data === 'object').sort((a, b) => (b.t || 0) - (a.t || 0))[0];
    const v = e && (num(e.data.annual) || num(e.data.yearly));
    return v > 0 ? Math.round(v) : '';
  }
  // Each spot's latest graded sensor reading, from the vibration check (log lines, spot history) and the PM route (spot points, or an
  // older whole-machine reading). Readings before "Mark as fixed" don't count. -> [{ spot, v, n, t }] in the machine's spot order.
  const WORD = [null, 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const lvOf = v => typeof v === 'number' ? Math.max(0, Math.min(5, Math.round(v))) : ({ OK: 1, BASE: 1, WATCH: 3, ALERT: 5 })[v] || 0;
  // A sensor reading an older version saved at exactly 0.000 (a dead input) is no reading (AceStore.deadSensor, Build 3.4.1): left out.
  // S: the store (build passes it); else the page's window.AceStore.
  const G = typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : (G0 || {});
  const deadIn = S => { const St = S && S.deadSensor ? S : G.AceStore; return x => !!(St && St.deadSensor && St.deadSensor(x)); };
  function spotVib(m, site, S) {
    const dead = deadIn(S);
    const spots = (Array.isArray(m.spots) ? m.spots : []).filter(x => x && typeof x === 'object'), name = id => { const x = spots.find(s => s.id === id); return x ? x.name || 'Spot' : ''; };
    let fixedAt = 0; (m.log || []).forEach(e => { if (e && e.fixed && (e.t || 0) > fixedAt) fixedAt = e.t || 0; });
    const by = new Map(), put = (id, nm, v, n, t) => { if (v == null || !(t >= fixedAt)) return; const k = String(id == null || id === '' ? 'main' : id), o = by.get(k);
      if (!o || t >= o.t) by.set(k, { id: k, spot: name(k) || nm || (k === 'main' ? 'Machine' : 'Spot'), v, n: lvOf(n), t }); };
    spots.forEach(x => (Array.isArray(x.hist) ? x.hist : x.last ? [x.last] : []).forEach(h => {
      if (h && typeof h === 'object' && h.mode !== 'mic' && h.mode !== 'accel' && !h.ungraded && !h.notRunning && !dead(h)) put(x.id, x.name, num(h.val), h.level, h.t || 0); }));
    (m.log || []).forEach(e => {
      if (!e || e.tool !== 'vib' || !e.data || e.data.summary || e.data.ungraded || e.data.mode === 'mic' || e.data.mode === 'accel' || (e.data.unit && e.data.unit !== 'in/s') || dead(e)) return;
      put(e.data.spot, e.data.spotName, num(e.data.overall) != null ? num(e.data.overall) : num(e.data.value), e.level, e.t || 0);
    });
    const ok = v => v && typeof v === 'object' && !v.notRunning && !v.ungraded && v.mode !== 'mic' && num(v.overall) != null && !dead(v);
    (site && Array.isArray(site.routes) ? site.routes : []).forEach(r => (r && Array.isArray(r.items) ? r.items : []).forEach(it => {
      if (!it || it.machineId !== m.id) return;
      if (Array.isArray(it.points) && it.points.length) it.points.forEach(p => { if (p && ok(p.vib)) put(p.spotId, p.spot, num(p.vib.overall), p.vib.level5, num(p.vib.t) || it.t || r.started || 0); });
      else if (ok(it.vib)) put(spots.length === 1 ? spots[0].id : 'route', spots.length === 1 ? spots[0].name : 'Machine (older reading)', num(it.vib.overall), it.vib.level5, num(it.vib.t) || it.t || r.started || 0);
    }));
    const order = k => { const i = spots.findIndex(x => String(x.id) === k); return i < 0 ? 1e6 : i; };
    return [...by.values()].sort((a, b) => order(a.id) - order(b.id) || a.t - b.t);
  }
  // The reading that sets the grade: worst level, then newest.
  const gradeSpot = list => list.slice().sort((a, b) => b.n - a.n || b.t - a.t)[0] || null;
  const fmtV = v => v.toFixed(3);
  function lastRoute(m, site, S) {
    const dead = deadIn(S);
    const runs = (Array.isArray(site.routes) ? site.routes : []).filter(r => r && Array.isArray(r.items)).sort((a, b) => (b.finished || b.started || 0) - (a.finished || a.started || 0));
    for (const r of runs) {
      const it = r.items.find(i => i && i.machineId === m.id);
      if (!it || !it.readings || typeof it.readings !== 'object' || Array.isArray(it.readings)) continue;
      const checks = Array.isArray(r.checks) ? r.checks : [];
      // the route copies its sensor reading into the Vibration box: a dead one (0.000) is no reading; a typed meter value stays
      const deadVib = !!(it.vib && dead(it.vib));
      const parts = Object.keys(it.readings).filter(k => it.readings[k] !== '' && it.readings[k] != null && typeof it.readings[k] !== 'object' && !(deadVib && k === 'Vibration' && num(it.readings[k]) === 0)).map(k => {
        const c = checks.find(x => x && x.label === k);
        return k + ' ' + it.readings[k] + (c && c.unit ? ' ' + c.unit : '');
      });
      if (it.vib && !deadVib && num(it.vib.overall) != null && !('Vibration' in it.readings)) parts.push('Vibration ' + num(it.vib.overall).toFixed(3) + ' in/s');
      if (parts.length) return (ROUTE_WORD[it.status] ? ROUTE_WORD[it.status] + ': ' : '') + parts.join('; ');
    }
    return '';
  }

  function vibCols(m, site, S) {
    const list = spotVib(m, site, S), g = gradeSpot(list);
    if (!g) return ['', '', '', '', ''];
    return [g.spot, fmtV(g.v), WORD[g.n] || '', day(g.t), list.map(x => x.spot + ' ' + fmtV(x.v) + (WORD[x.n] ? ' ' + WORD[x.n] : '') + ' (' + day(x.t) + ')').join('; ')];
  }

  function build(sites, S) {
    const rows = [HEAD];
    // Made-up machines are marked in the site column, and left out of a file of several sites that holds real ones too.
    const made = (s, m) => !!(s.demo && m.demo), skip = (sites || []).length > 1 && sites.some(s => (s.machines || []).some(m => !made(s, m)));
    (sites || []).forEach(site => (site.machines || []).forEach(m => {
      if (skip && made(site, m)) return;
      const c = S.condition(m), last = {};
      (m.log || []).forEach(e => { if (e && e.tool && (!last[e.tool] || (e.t || 0) > last[e.tool])) last[e.tool] = e.t || 0; });
      const crit = [m.crit, m.route && m.route.crit].find(x => /^[ABC]$/.test(x)) || '';
      const open = (Array.isArray(site.wos) ? site.wos : []).filter(w => w && w.machineId === m.id && w.status !== 'done').length;
      const due = (Array.isArray(site.pms) ? site.pms : []).filter(p => p && p.machineId === m.id && !p.paused && /^\d{4}-\d{2}-\d{2}$/.test(p.next)).map(p => p.next).sort()[0] || '';
      rows.push([S.siteLabel(site) + (made(site, m) ? ' (SAMPLE, made-up data)' : ''), site.demo && !m.demo ? '' : site.customer || '', m.name || '', m.tag || '', typeName(m.type), m.location || '', num(m.hp) == null ? '' : num(m.hp), num(m.rpm) == null ? '' : num(m.rpm), crit,
        c.n ? c.label : 'Not checked', c.tool ? (S.TOOL_NAMES[c.tool] || '') : '', day(c.t), c.n >= 3 ? String(c.text || '').replace(/\s+/g, ' ') : '']
        .concat(TOOLS.map(([k]) => day(last[k]))).concat([annualCost(m)]).concat(vibCols(m, site, S)).concat([lastRoute(m, site, S), open || '', due]));
    }));
    return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }
  function download(name, text) {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a');
    const useUrl = window.URL && URL.createObjectURL;
    a.download = name; a.href = useUrl ? URL.createObjectURL(blob) : 'data:text/csv;charset=utf-8,' + encodeURIComponent(text);
    document.body.append(a); a.click(); a.remove();
    if (useUrl) setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const fileName = label => 'ace-' + (String(label || 'machines').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'machines') + '-' + day(Date.now()) + '.csv';
  return { build, download, cell, fileName, HEAD, spotVib };
});
