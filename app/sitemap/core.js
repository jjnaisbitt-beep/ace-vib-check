/* Ace Reliability, site map: pure logic with no DOM, shared by the page and the tests.
 * Coordinates and links, overview counts, the monthly trend, picture pin math, and the Site View (ace-site/1) file format.
 * Browser: window.AceMapCore. Node: require('./core.js').
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AceMapCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 864e5;
  const OVERDUE_DAYS = 90;
  const MLAT = 111320;                                  // metres per degree of latitude (flat map, good across a plant)
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d) => { v = +v; return isFinite(v) ? v : (d === undefined ? 0 : d); };
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const okLat = v => isFinite(v) && Math.abs(v) <= 90;
  const okLon = v => isFinite(v) && Math.abs(v) <= 180;
  const round = (v, d) => { const k = Math.pow(10, d); return Math.round(v * k) / k; };

  // ---------------------------------------------------------------- coordinates and Google Maps links
  // Returns { lat, lon, zoom? } or { error:'short' } for a short share link that can't be opened offline, or null.
  function parseLocation(text) {
    let s = String(text == null ? '' : text).trim();
    if (!s) return null;
    try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { s = s.replace(/\+/g, ' '); }
    const F = '(-?\\d{1,3}(?:\\.\\d+)?)';
    const pair = (a, b, z) => {
      const lat = +a, lon = +b;
      if (!okLat(lat) || !okLon(lon)) return null;
      const r = { lat, lon };
      if (z != null && isFinite(+z)) r.zoom = clamp(Math.round(+z), 1, 21);
      return r;
    };
    let m;
    // A dropped pin or place in a long Google Maps link: !3dLAT!4dLON (the pin itself, better than the view centre)
    if ((m = s.match(new RegExp('!3d' + F + '!4d' + F)))) {
      const z = s.match(/@-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,(\d+(?:\.\d+)?)z/);
      return pair(m[1], m[2], z && z[1]);
    }
    // ?q=, ?query=, ?ll=, ?center=, destination=, daddr=
    if ((m = s.match(new RegExp('[?&](?:q|query|ll|sll|center|destination|daddr)=(?:loc:)?\\s*' + F + '\\s*,\\s*' + F)))) {
      const z = s.match(/[?&]z(?:oom)?=(\d+)/);
      return pair(m[1], m[2], z && z[1]);
    }
    // @LAT,LON,17z (map view centre)
    if ((m = s.match(new RegExp('@' + F + ',' + F + '(?:,(\\d+(?:\\.\\d+)?)z)?')))) return pair(m[1], m[2], m[3]);
    // geo:LAT,LON
    if ((m = s.match(new RegExp('geo:' + F + ',' + F)))) return pair(m[1], m[2]);
    // Short share links need the phone to open them first
    if (/(?:goo\.gl|maps\.app\.goo\.gl|g\.co)\//i.test(s)) return { error: 'short' };
    // Degrees, minutes, seconds: 37°56'49.8"N 121°19'36.1"W
    const dms = /(\d{1,3})\s*°\s*(\d{1,2})\s*['′’]\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')?)?\s*([NSEW])/gi;
    const parts = []; let d;
    while ((d = dms.exec(s))) {
      let v = +d[1] + (+d[2]) / 60 + (d[3] ? +d[3] : 0) / 3600; const h = d[4].toUpperCase();
      if (h === 'S' || h === 'W') v = -v; parts.push({ v, h });
    }
    if (parts.length >= 2) {
      const la = parts.find(p => /[NS]/.test(p.h)), lo = parts.find(p => /[EW]/.test(p.h));
      if (la && lo) return pair(la.v, lo.v);
    }
    // Decimal with hemisphere letters: 37.9577° N, 121.2908° W
    if ((m = s.match(/(\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])[\s,;]+(\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])/i))) {
      return pair((m[2].toUpperCase() === 'S' ? -1 : 1) * m[1], (m[4].toUpperCase() === 'W' ? -1 : 1) * m[3]);
    }
    // Plain pair of decimals: "37.957712, -121.290812" or "37.957712 -121.290812"
    if ((m = s.match(/(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)/))) return pair(m[1], m[2]);
    // Plain pair in a /search/ or /place/ path
    if ((m = s.match(new RegExp('/(?:search|place|dir)/' + F + ',\\s*' + F)))) return pair(m[1], m[2]);
    return null;
  }
  const fmtLatLon = p => num(p.lat).toFixed(6) + ', ' + num(p.lon).toFixed(6);
  const googleMapsUrl = p => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(num(p.lat).toFixed(6) + ',' + num(p.lon).toFixed(6));

  // Site View stores spots as metres from a geo anchor: x runs east, z runs south.
  const mPerLon = lat => MLAT * Math.cos(lat * Math.PI / 180);
  const xzToLatLon = (geo, x, z) => ({ lat: geo.lat - num(z) / MLAT, lon: geo.lon + num(x) / mPerLon(geo.lat) });
  const latLonToXZ = (geo, p) => ({ x: (p.lon - geo.lon) * mPerLon(geo.lat), z: (geo.lat - p.lat) * MLAT });
  const distanceM = (a, b) => { const g = { lat: a.lat, lon: a.lon }, d = latLonToXZ(g, b); return Math.hypot(d.x, d.z); };

  // ---------------------------------------------------------------- reading history helpers
  // A sensor reading an older version saved at exactly 0.000 (a dead input, Build 3.4.1) has no level (AceStore.deadSensor; this file
  // also runs alone in Node, where the same rule is kept here for a spot point and a vibration history line).
  const G = typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : {};
  function dead(x) {
    if (G.AceStore && G.AceStore.deadSensor) return G.AceStore.deadSensor(x);
    if (!x || typeof x !== 'object') return false;
    const d = typeof x.tool === 'string' ? (x.tool === 'vib' && x.data && typeof x.data === 'object' ? x.data : null) : x; if (!d) return false;
    if ((d.mode != null && d.mode !== 'sensor') || d.ungraded === 'mic' || (d.unit != null ? d.unit !== 'in/s' : x.tool && d.mode == null)) return false;
    const v = d.overall != null && d.overall !== '' ? d.overall : d.value != null && d.value !== '' ? d.value : d.val;
    return typeof v === 'number' && v === 0;
  }
  const leveled = m => ((m && m.log) || []).filter(e => e && e.level >= 1 && e.level <= 5 && isFinite(e.t) && !dead(e));
  const lastReading = m => { let t = 0; leveled(m).forEach(e => { if (e.t > t) t = e.t; }); return t || null; };

  // Same rule as AceStore.condition, evaluated at time `at`: worst of each tool's latest reading in the year before.
  function levelAt(m, at, maxAgeDays) {
    const cutoff = at - (maxAgeDays || 365) * DAY, latest = {};
    leveled(m).forEach(e => { if (e.t <= at && e.t >= cutoff && (!latest[e.tool] || e.t >= latest[e.tool].t)) latest[e.tool] = e; });
    let worst = 0; Object.values(latest).forEach(e => { if (e.level > worst) worst = e.level; });
    return worst;
  }

  // ---------------------------------------------------------------- site overview
  // machines: array of machine records. cond: function(machine) -> { n } (AceStore.condition).
  function overview(machines, cond, now) {
    now = now || Date.now();
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const rows = (machines || []).map(m => {
      const c = cond(m) || { n: 0 }, last = lastReading(m);
      const never = !last, overdue = !!last && now - last > OVERDUE_DAYS * DAY;
      counts[c.n || 0]++;
      return { machine: m, cond: c, last, never, overdue, due: never || overdue };
    });
    rows.sort((a, b) => (b.cond.n || 0) - (a.cond.n || 0) || (a.last || 0) - (b.last || 0) || String(a.machine.name || '').localeCompare(String(b.machine.name || '')));
    return {
      total: rows.length, counts, rows,
      attention: rows.filter(r => r.cond.n >= 3).length,
      notChecked: rows.filter(r => r.never).length,
      overdue: rows.filter(r => r.overdue).length,
      due: rows.filter(r => r.due).length
    };
  }

  // ---------------------------------------------------------------- monthly trend
  // One bucket per calendar month, oldest first, ending with the month of `now`. Each bucket counts machines by their
  // level at the end of that month (or now, for the current month), plus the average and worst level and how many readings came in.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function trend(machines, now, months) {
    now = now || Date.now(); months = months || 12;
    const d = new Date(now), out = [];
    for (let i = months - 1; i >= 0; i--) {
      const y = d.getFullYear(), mo = d.getMonth() - i;
      const start = new Date(y, mo, 1).getTime(), endNext = new Date(y, mo + 1, 1).getTime();
      const at = Math.min(now, endNext - 1), sd = new Date(start);
      const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }; let sum = 0, n = 0, worst = 0, readings = 0;
      (machines || []).forEach(m => {
        const created = num(m.created, 0);
        if (created && created > at && !leveled(m).some(e => e.t <= at)) return;   // machine not on the books yet
        const lv = levelAt(m, at);
        counts[lv]++; if (lv) { sum += lv; n++; if (lv > worst) worst = lv; }
        readings += leveled(m).filter(e => e.t >= start && e.t < endNext).length;
      });
      out.push({ key: sd.getFullYear() + '-' + String(sd.getMonth() + 1).padStart(2, '0'), label: MONTHS[sd.getMonth()], year: sd.getFullYear(),
        start, end: at, counts, checked: n, avg: n ? round(sum / n, 2) : null, worst, readings });
    }
    return out;
  }
  // Short plain-words caption for the trend.
  function trendCaption(b) {
    const have = b.filter(x => x.avg != null);
    if (!have.length) return 'No readings yet. Check a few machines and the trend fills in month by month.';
    const last = have[have.length - 1];
    if (have.length < 2) return `Average level ${last.avg.toFixed(1)} in ${last.label}. The trend builds as readings come in.`;
    const first = have.length > 3 ? have[have.length - 4] : have[0], diff = last.avg - first.avg;
    const word = Math.abs(diff) < 0.15 ? 'steady' : diff > 0 ? 'getting worse' : 'getting better';
    return `Average level ${last.avg.toFixed(1)} in ${last.label}, ${word} since ${first.label} (${first.avg.toFixed(1)}).`;
  }

  // ---------------------------------------------------------------- picture map math (pins in 0-1 picture coordinates)
  // view = { s: screen px per picture px, tx, ty: screen position of the picture's top left }
  function fitView(cw, ch, iw, ih, pad) {
    pad = pad == null ? 16 : pad;
    const s = Math.max(1e-4, Math.min((cw - pad * 2) / iw, (ch - pad * 2) / ih));
    return { s, tx: (cw - iw * s) / 2, ty: (ch - ih * s) / 2 };
  }
  const screenToPic = (px, py, v, iw, ih) => ({ x: (px - v.tx) / (v.s * iw), y: (py - v.ty) / (v.s * ih) });
  const picToScreen = (x, y, v, iw, ih) => ({ px: v.tx + x * iw * v.s, py: v.ty + y * ih * v.s });
  function zoomAt(v, f, cx, cy, minS, maxS) {
    const s = clamp(v.s * f, minS || 1e-4, maxS || 1e4), k = s / v.s;
    return { s, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k };
  }
  const inPic = p => p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  const clampPic = p => ({ x: round(clamp(p.x, 0, 1), 5), y: round(clamp(p.y, 0, 1), 5) });

  // Is this machine placed on this kind of map?
  function placed(m, kind) {
    const p = m && m.map; if (!p) return false;
    return kind === 'picture' ? isFinite(p.x) && isFinite(p.y) && p.x != null && p.y != null : okLat(p.lat) && okLon(p.lon) && p.lat != null && p.lon != null;
  }

  // ---------------------------------------------------------------- Site View files (schema ace-site/1)
  const SV_TO_TYPE = { Motor: 'motor', Pump: 'frame_pump', Fan: 'dd_fan', Blower: 'belt_fan', Compressor: 'comp', Gearbox: 'gear', Other: 'motor' };
  const TYPE_TO_SV = { motor: 'Motor', cc_pump: 'Pump', frame_pump: 'Pump', vert_pump: 'Pump', dd_fan: 'Fan', belt_fan: 'Blower', gear: 'Gearbox', comp: 'Compressor' };
  const ROUTE_LV = { OK: 1, WATCH: 3, ALERT: 5 };
  const validGeo = g => g && g.lat != null && g.lon != null && okLat(+g.lat) && Math.abs(+g.lat) < 85 && okLon(+g.lon) ? { lat: +g.lat, lon: +g.lon } : null;

  // History entries for one Site View asset: vibration levels from its reading, and its PM route status.
  function svLogs(a) {
    const out = [], r = a && a.reading, pm = a && a.pm;
    if (r && typeof r === 'object') {
      const seen = new Set();
      const add = (t, level, text) => { t = num(t); level = Math.round(num(level)); if (!t || level < 1 || level > 5 || seen.has(t)) return; seen.add(t); out.push({ t, tool: 'vib', level, text: text || 'Vibration check (from Site View)' }); };
      (Array.isArray(r.spots) ? r.spots : []).forEach(sp => {
        // a dead sensor reading (0.000) brings no level in
        (Array.isArray(sp && sp.hist) ? sp.hist : []).slice(-30).forEach(p => { if (!dead(p)) add(p && p.t, p && p.level); });
        const l = sp && sp.last; if (l && !dead(l)) add(l.t, l.level, [sp.name, l.hear].filter(Boolean).join(': ').slice(0, 300));
      });
      add(r.t, r.level);
    }
    if (pm && typeof pm === 'object' && ROUTE_LV[pm.status]) {
      const t = Date.parse(pm.date || '') || 0;
      if (t) out.push({ t: t + 12 * 3600e3, tool: 'route', status: pm.status, level: ROUTE_LV[pm.status], text: [pm.notes, pm.action && 'Action: ' + pm.action].filter(Boolean).join(' ').slice(0, 300) || 'PM route (from Site View)' });
    }
    return out.sort((x, y) => x.t - y.t);
  }

  // Brings a Site View file into one AceStore site. Adds or updates machines and their map spots; leaves everything else alone.
  // store: AceStore (uses site, uid, save). Returns a summary.
  function importSiteView(j, store, siteId) {
    if (!j || typeof j !== 'object' || j.schema !== 'ace-site/1') throw new Error('This is not a Site View file.');
    const site = store.site(siteId); if (!site) throw new Error('No site to bring it into.');
    const geo = validGeo(j.geo), am = j.aceMap && typeof j.aceMap === 'object' ? j.aceMap : null;
    const res = { added: 0, updated: 0, placed: 0, unplaced: 0, noGeo: !geo, mapSet: false, name: String(j.name || '').slice(0, 80) };
    if (!site.map && geo) {
      site.map = { kind: 'aerial', lat: round(geo.lat, 7), lon: round(geo.lon, 7), zoom: clamp(Math.round(num(am && am.zoom != null ? am.zoom : 18, 18)), 3, 20) };
      res.mapSet = true;
    }
    (Array.isArray(j.assets) ? j.assets : []).slice(0, 1000).forEach(a => {
      if (!a || typeof a !== 'object') return;
      const svId = String(a.id || '').slice(0, 40), name = String(a.name || '').slice(0, 80) || 'Machine';
      let m = (a.aceId && site.machines.find(x => x.id === a.aceId)) || (svId && site.machines.find(x => x.map && x.map.svId === svId)) || site.machines.find(x => norm(x.name) && norm(x.name) === norm(name));
      const mine = !!(m && a.aceId && m.id === a.aceId);           // our own export coming back: positions only
      if (m) res.updated++;
      else {
        m = { id: store.uid(), name, type: SV_TO_TYPE[a.type] || 'motor', log: [], created: Date.now() };
        const tag = a.tag || (a.pm && a.pm.tag); if (tag) m.tag = String(tag).slice(0, 40);
        site.machines.push(m); res.added++;
      }
      const pos = Object.assign({}, m.map || {});
      if (svId) pos.svId = svId;
      let got = false;
      if (geo && !a.unplaced) { const p = xzToLatLon(geo, a.x, a.z); pos.lat = round(p.lat, 7); pos.lon = round(p.lon, 7); got = true; }
      if (a.pic && isFinite(a.pic.x) && isFinite(a.pic.y) && a.pic.x != null && !a.unplaced) { const p = clampPic(a.pic); pos.x = p.x; pos.y = p.y; got = true; }
      m.map = pos;
      got ? res.placed++ : res.unplaced++;
      if (!mine) {
        if (!Array.isArray(m.log)) m.log = [];
        const seen = new Set(m.log.map(e => e.t + '|' + e.tool));
        svLogs(a).forEach(e => { if (!seen.has(e.t + '|' + e.tool)) { m.log.push(e); seen.add(e.t + '|' + e.tool); } });
        m.log.sort((x, y) => x.t - y.t);
      }
    });
    store.save();
    return res;
  }

  // The current site's map and pins as a Site View compatible file (opens in Site View too), with extras so it comes back whole here.
  function exportSiteMap(site, store, now) {
    const map = site.map || {}, aerial = map.kind === 'aerial' && okLat(map.lat) && okLon(map.lon), pic = /^(picture|drawing|photo)$/.test(map.kind || '');
    const geo = aerial ? { lat: map.lat, lon: map.lon } : null;
    let reach = 60;
    const assets = (site.machines || []).map(m => {
      const c = store.condition(m), p = m.map || {}, a = { id: String(m.id).slice(0, 20), aceId: m.id, name: m.name || 'Machine', type: TYPE_TO_SV[m.type] || 'Other', x: 0, z: 0, y: 0, rot: 0, unplaced: true, reading: null, pm: null };
      if (m.tag) a.tag = m.tag;
      if (geo && placed(m, 'aerial')) { const xz = latLonToXZ(geo, p); a.x = round(xz.x, 2); a.z = round(xz.z, 2); a.unplaced = false; reach = Math.max(reach, Math.abs(a.x), Math.abs(a.z)); }
      if (placed(m, 'picture')) { a.pic = { x: p.x, y: p.y }; if (pic) a.unplaced = false; }
      if (c && c.n) a.reading = { id: m.id, name: m.name || '', site: site.name || '', level: c.n, t: c.t, spots: [] };
      return a;
    });
    const aceMap = Object.assign({}, map); delete aceMap.picture; delete aceMap.blob;
    if (pic) aceMap.kind = 'picture';
    return {
      schema: 'ace-site/1', rev: 1, sid: ('ace' + String(site.id)).slice(0, 20), name: site.name || 'My site', geo,
      credit: aerial ? 'Aerial: USGS The National Map' : '', updated: now || Date.now(),
      ground: { size: clamp(Math.ceil(reach * 2 + 40), 40, 2000) }, structures: [], assets,
      aceMap, exportedBy: 'Ace Reliability site map'
    };
  }

  // ---------------------------------------------------------------- which view the Site map tab opens (Jan 2027)
  // The tab opens the 3D view when the site has a map, at least one machine is on it, and the device can draw 3D, unless the person
  // chose the flat map on this device (pref 'flat'), asked for it in the link (?flat=1), came back to the flat map with Back, or came
  // from the 3D view itself; a link to one machine that is not on the map yet stays flat so it can be placed.
  // o: { kind, placed (machines on the map), webgl, pref ('3d'|'flat'|''), flat, back, from3d, deepUnplaced }
  // -> { open3d, why }  why: 'nomap' | 'nopins' | 'nogl' | 'chosen' | ''
  const VIEW_KEY = 'ace-map-view-v1';
  function mapView(o) {
    o = o || {};
    if (!o.kind) return { open3d: false, why: 'nomap' };
    if (!(o.placed > 0)) return { open3d: false, why: 'nopins' };
    if (!o.webgl) return { open3d: false, why: 'nogl' };
    if (o.pref === 'flat' || o.flat || o.back || o.from3d || o.deepUnplaced) return { open3d: false, why: 'chosen' };
    return { open3d: true, why: '' };
  }
  const VIEW_WHY = {
    nomap: 'No site photo or drawing yet, so there is no 3D view. Pick one below and the map opens in 3D.',
    nopins: 'No machines on this map yet, so it is flat. Place them with Edit, then the map opens in 3D.',
    nogl: 'This device can\'t draw 3D, so the map is flat.'
  };

  return { DAY, OVERDUE_DAYS, MLAT, clamp, norm, parseLocation, fmtLatLon, googleMapsUrl, xzToLatLon, latLonToXZ, distanceM,
    lastReading, levelAt, overview, trend, trendCaption, fitView, screenToPic, picToScreen, zoomAt, inPic, clampPic, placed,
    SV_TO_TYPE, TYPE_TO_SV, svLogs, importSiteView, exportSiteMap, validGeo, mapView, VIEW_KEY, VIEW_WHY };
});
