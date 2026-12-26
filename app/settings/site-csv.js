/* Ace Reliability site spreadsheet (CSV): one row per machine with its condition, last check from each tool,
 * criticality, running cost and latest readings. Used by the hub (one site) and Settings (every site).
 *   AceCSV.build(sites, AceStore) -> CSV text      AceCSV.download(fileName, text)      AceCSV.cell(value)
 * Cells that start with = + - @ (or a tab or return) get a leading ' so a spreadsheet never runs them as a formula.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceCSV = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TYPES = { motor: 'Motor', cc_pump: 'Close-coupled pump', frame_pump: 'Frame-mounted pump', vert_pump: 'Vertical pump motor', dd_fan: 'Direct-drive fan',
    belt_fan: 'Belt-driven fan or blower', gear: 'Gearbox drive', comp: 'Air compressor' };
  const ROUTE_WORD = { OK: 'GOOD', WATCH: 'WATCH IT', ALERT: 'CALL ACE', NC: 'Not checked' };
  const TOOLS = [['vib', 'Last vibration check'], ['route', 'Last PM route'], ['cost', 'Last running cost'], ['map', 'Last site map'], ['hub', 'Last note']];
  const HEAD = ['Site', 'Customer', 'Machine', 'Tag', 'Type', 'Location', 'HP', 'RPM', 'Criticality', 'Condition', 'Condition from', 'Condition date', 'Finding']
    .concat(TOOLS.map(t => t[1])).concat(['Running cost a year ($)', 'Last vibration (in/s rms)', 'Last route readings']);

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
  function lastVib(m) {
    let best = null;
    (Array.isArray(m.spots) ? m.spots : []).forEach(s => { const l = s && s.last; if (l && num(l.val) != null && (!best || (l.t || 0) > best.t)) best = { t: l.t || 0, v: num(l.val) }; });
    (m.log || []).forEach(e => {
      if (!e || e.tool !== 'vib' || !e.data || e.data.mode === 'mic' || e.data.mode === 'accel') return;
      const v = num(e.data.overall) != null ? num(e.data.overall) : num(e.data.value);
      if (v != null && (!best || (e.t || 0) > best.t)) best = { t: e.t || 0, v };
    });
    return best ? best.v.toFixed(3) : '';
  }
  function lastRoute(m, site) {
    const runs = (Array.isArray(site.routes) ? site.routes : []).filter(r => r && Array.isArray(r.items)).sort((a, b) => (b.finished || b.started || 0) - (a.finished || a.started || 0));
    for (const r of runs) {
      const it = r.items.find(i => i && i.machineId === m.id);
      if (!it || !it.readings || typeof it.readings !== 'object' || Array.isArray(it.readings)) continue;
      const checks = Array.isArray(r.checks) ? r.checks : [];
      const parts = Object.keys(it.readings).filter(k => it.readings[k] !== '' && it.readings[k] != null && typeof it.readings[k] !== 'object').map(k => {
        const c = checks.find(x => x && x.label === k);
        return k + ' ' + it.readings[k] + (c && c.unit ? ' ' + c.unit : '');
      });
      if (it.vib && num(it.vib.overall) != null && !('Vibration' in it.readings)) parts.push('Vibration ' + num(it.vib.overall).toFixed(3) + ' in/s');
      if (parts.length) return (ROUTE_WORD[it.status] ? ROUTE_WORD[it.status] + ': ' : '') + parts.join('; ');
    }
    return '';
  }

  function build(sites, S) {
    const rows = [HEAD];
    // Made-up machines are marked in the site column, and left out of a file of several sites that holds real ones too.
    const made = (s, m) => !!(s.demo && m.demo), skip = (sites || []).length > 1 && sites.some(s => (s.machines || []).some(m => !made(s, m)));
    (sites || []).forEach(site => (site.machines || []).forEach(m => {
      if (skip && made(site, m)) return;
      const c = S.condition(m), last = {};
      (m.log || []).forEach(e => { if (e && e.tool && (!last[e.tool] || (e.t || 0) > last[e.tool])) last[e.tool] = e.t || 0; });
      const crit = m.route && /^[ABC]$/.test(m.route.crit) ? m.route.crit : '';
      rows.push([S.siteLabel(site) + (made(site, m) ? ' (SAMPLE, made-up data)' : ''), site.demo && !m.demo ? '' : site.customer || '', m.name || '', m.tag || '', TYPES[m.type] || m.type || '', m.location || '', num(m.hp) == null ? '' : num(m.hp), num(m.rpm) == null ? '' : num(m.rpm), crit,
        c.n ? c.label : 'Not checked', c.tool ? (S.TOOL_NAMES[c.tool] || '') : '', day(c.t), c.n >= 3 ? String(c.text || '').replace(/\s+/g, ' ') : '']
        .concat(TOOLS.map(([k]) => day(last[k]))).concat([annualCost(m), lastVib(m), lastRoute(m, site)]));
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
  return { build, download, cell, fileName, HEAD };
});
