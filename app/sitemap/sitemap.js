/* Ace Reliability, site map page.
 * Two map kinds per site: an aerial photo (USGS imagery through Leaflet, needs a signal) or a picture the user uploads
 * (plant drawing, photo, screenshot; works with no signal). Pins are colored by the shared condition scale.
 * The overview panel shows counts per level, machines with no recent reading, a monthly trend and a worst-first list.
 * Pure logic lives in core.js (AceMapCore) so it can be tested without a browser.
 */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceMapCore;
  const UI = () => window.AceUI;
  window.__aceHandlesSite = true;

  const $ = id => document.getElementById(id);
  const esc = S.esc;
  const LEAFLET = {
    js: '../vendor/leaflet/leaflet.js', jsSri: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
    css: '../vendor/leaflet/leaflet.css', cssSri: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='
  };
  if (window.__smLeafletPaths) Object.assign(LEAFLET, window.__smLeafletPaths);   // tests: point at a file that fails to load
  const TILE_URL = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
  const CREDIT = 'Aerial: USGS The National Map';
  // The newer photo inside California: the state's NAIP 2022 (60 cm, CDFW, CC BY). It is an image service with no tile cache,
  // so each 256 px tile is asked for by its own box. Outside California, or when it fails, the USGS layer stays.
  const NAIP = 'https://gis.wildlife.ca.gov/images/rest/services/Base_Remote_Sensing/NAIP_2022/ImageServer/exportImage';
  const NAIP_CREDIT = 'Aerial: NAIP 2022 (60 cm), California Department of Fish and Wildlife';
  const inCA = m => m && m.lat > 32.5 && m.lat < 42.01 && m.lon > -124.45 && m.lon < -114.1;
  const photoOf = m => (m && m.photo === 'usgs') || !inCA(m) ? 'usgs' : 'naip';
  function naipLayer(L, opts) {
    const E = 20037508.342789244;
    const T = L.TileLayer.extend({ getTileUrl(c) { const n = Math.pow(2, c.z), w = 2 * E / n, x0 = -E + c.x * w, y1 = E - c.y * w;
      return NAIP + '?bbox=' + [x0, y1 - w, x0 + w, y1].map(v => v.toFixed(2)).join(',') + '&bboxSR=3857&imageSR=3857&size=256,256&format=jpg&f=image'; } });
    return new T('', opts);
  }
  const LABEL = ['NOT CHECKED', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const SHORT = ['Not checked', 'GOOD', 'OKAY', 'WATCH IT', 'FIX SOON', 'CALL ACE'];
  const TYPE_LABEL = { motor: 'Motor', cc_pump: 'Close-coupled pump', frame_pump: 'Frame-mounted pump', vert_pump: 'Vertical pump motor',
    dd_fan: 'Direct-drive fan', belt_fan: 'Belt-driven fan or blower', gear: 'Gearbox drive', comp: 'Air compressor' };
  const DESKTOP = () => window.matchMedia && window.matchMedia('(min-width: 900px), (min-width: 600px) and (max-height: 540px) and (orientation: landscape)').matches;   // the overview stands beside the map (sitemap.css)

  const st = {
    site: null, filter: null, edit: false, placing: null, sel: null, panel: 'peek',
    walk: null, undo: null, lastDrop: 0,   // Place pins: the machines still to place, one at a time; the last pin change, for Undo
    kind: null, gl: undefined, why: '', key: '', lmap: null, layer: null, markers: new Map(),
    pic: null, view: null, fit: null, deep: null, failed: false, gen: 0
  };

  // ------------------------------------------------------------------ helpers
  const machines = () => (st.site && st.site.machines) || [];
  const cond = m => S.condition(m);
  const PIC_KINDS = { picture: 1, drawing: 1, photo: 1 };
  const kindOf = s => { const m = s && s.map; if (!m) return null; if (m.kind === 'aerial') return isFinite(m.lat) && isFinite(m.lon) && m.lat != null && m.lon != null ? 'aerial' : null; return PIC_KINDS[m.kind] ? 'picture' : null; };
  const isPlaced = m => !!st.kind && C.placed(m, st.kind);
  const labelOf = m => { const t = String(m.tag || m.name || 'Machine'); return t.length > 18 ? t.slice(0, 17) + '…' : t; };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  const lastRow = () => C.overview(machines(), cond);
  function matches(m, ov) {
    if (st.filter == null) return true;
    if (st.filter === 'due') { const r = rowOf(ov, m); return !!(r && r.due); }
    return (cond(m).n || 0) === +st.filter;
  }
  function svgIcon(p) { return `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`; }
  function peek() { if (DESKTOP()) return 0; const p = $('panel'); return st.panel === 'peek' ? parseFloat(document.body.style.getPropertyValue('--sm-peek')) || (p && p.offsetHeight) || 150 : Math.round(((p && p.offsetHeight) || 300) * 0.4); }

  // ------------------------------------------------------------------ top-level render
  function render() {
    st.site = S.currentSite();
    const k = kindOf(st.site);
    $('smTitle').textContent = 'Site map: ' + S.siteLabel(st.site);
    document.body.classList.toggle('sm-editing', st.edit);
    renderMap(k);
    renderTop();
    renderPanel();
    renderWhy();
  }
  function refresh() { renderTop(); renderPanel(); refreshPins(); renderWhy(); }

  // ------------------------------------------------------------------ top bar (filters, edit bar)
  function renderTop() {
    const top = $('top'), ms = machines();
    $('fEdit').setAttribute('aria-pressed', String(st.edit));
    ['fEdit', 'fIn', 'fOut', 'fFit'].forEach(id => { $(id).hidden = !st.kind || st.failed; });
    if ($('f3d')) { $('f3d').hidden = !st.kind || st.edit || !!st.placing || st.gl === false; $('f3d').onclick = () => prefSet('3d'); }
    $('canvas').classList.toggle('placing', !!st.placing);
    document.body.classList.toggle('sm-walking', !!st.placing);
    if (st.lmap && st.lmap.doubleClickZoom) { try { st.placing ? st.lmap.doubleClickZoom.disable() : st.lmap.doubleClickZoom.enable(); } catch (e) {} }   // a double tap must not drop two pins
    const undoBtn = st.undo ? `<button class="btn btn-sm" type="button" data-undo>Undo</button>` : '';
    if (st.walk && st.placing) {
      const w = st.walk, m = S.machine(st.placing.id);
      top.innerHTML = `<div class="sm-bar sm-walkbar" role="status"><div class="msg">Tap where <b>${esc(m ? m.name || 'it' : 'it')}</b> is<small>${w.i + 1} of ${w.ids.length}. Drag to move the map, pinch to zoom.</small></div>
        ${undoBtn}<button class="btn btn-sm" type="button" data-skip>Skip</button><button class="btn btn-sm btn-primary" type="button" data-done>Done</button></div>`;
      top.querySelector('[data-skip]').onclick = () => { w.skipped++; nextInWalk(); };
      top.querySelector('[data-done]').onclick = () => endWalk(true);
      bindUndo(top); return;
    }
    if (st.placing) {
      const m = st.placing.id && S.machine(st.placing.id);
      top.innerHTML = `<div class="sm-bar" role="status"><div class="msg">${st.placing.isNew ? 'Tap the spot for the new machine' : 'Tap the spot where ' + esc(m ? m.name : 'it') + ' stands'}<small>Zoom in first for a close spot.</small></div>
        <button class="btn btn-sm" type="button" data-cancel>Cancel</button></div>`;
      top.querySelector('[data-cancel]').onclick = () => { st.placing = null; renderTop(); };
      return;
    }
    if (st.edit) {
      const un = ms.filter(m => !isPlaced(m));
      top.innerHTML = `<div class="sm-bar"><div class="msg">Editing pins<small>${un.length ? 'Tap Place pins, or a machine below. Drag a pin to move it.' : 'Drag a pin to move it. Tap a pin to change it.'}</small></div>
        ${undoBtn}${un.length ? '<button class="btn btn-sm" type="button" data-walk>Place pins</button>' : ''}<button class="btn btn-sm" type="button" data-new>+ New machine</button><button class="btn btn-sm btn-primary" type="button" data-done>Done</button></div>
        ${un.length ? `<div class="sm-tray" role="list" aria-label="Machines not on the map yet">${un.map(m => `<button type="button" role="listitem" data-place="${esc(m.id)}"><span class="dot lv${cond(m).n || 0}"></span>${esc(m.name || 'Machine')}</button>`).join('')}</div>` : ''}`;
      top.querySelector('[data-done]').onclick = () => setEdit(false);
      top.querySelector('[data-new]').onclick = () => { st.placing = { isNew: true }; renderTop(); };
      if (top.querySelector('[data-walk]')) top.querySelector('[data-walk]').onclick = () => startWalk();
      top.querySelectorAll('[data-place]').forEach(b => b.onclick = () => { st.placing = { id: b.dataset.place }; renderTop(); });
      bindUndo(top); return;
    }
    if (!ms.length || !st.kind) { top.innerHTML = ''; return; }
    const ov = lastRow(), c = ov.counts;
    // Filter chips name a pin colour, no counts: the counts are on Home.
    const chip = (f, label, n, dot) => `<button class="sm-chip" type="button" data-f="${f}" aria-pressed="${String(st.filter === f || (f === 'all' && st.filter == null))}">${dot != null ? `<span class="dot lv${dot}"></span>` : ''}${label}</button>`;
    const un = st.failed ? 0 : ms.filter(m => !isPlaced(m)).length;
    let h = un ? `<button class="sm-chip sm-go" type="button" data-walk>${svgIcon('<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11Z"/><circle cx="12" cy="10" r="2.2"/>')}Place pins</button>` : '';
    h += chip('all', 'All', ov.total);
    [5, 4, 3, 2, 1, 0].forEach(n => { if (c[n]) h += chip(String(n), SHORT[n], c[n], n); });
    if (ov.due) h += chip('due', 'Due for a check', ov.due);
    top.innerHTML = `<div class="sm-chips" role="toolbar" aria-label="Show pins by condition">${h}</div>`;
    top.querySelectorAll('[data-f]').forEach(b => b.onclick = () => setFilter(b.dataset.f === 'all' ? null : b.dataset.f));
    const go = top.querySelector('[data-walk]'); if (go) go.onclick = () => startWalk();
  }
  function bindUndo(top) { const b = top.querySelector('[data-undo]'); if (b) b.onclick = undo; }

  // ------------------------------------------------------------------ Place pins: the unplaced machines one at a time
  // One tap on Place pins, then "Tap where <machine> is" with Skip; a short tap drops the pin and the next machine follows.
  // A drag still moves the map and a pinch zooms, so panning never drops a pin.
  function startWalk(ids) {
    const list = ids || machines().filter(m => !isPlaced(m)).sort((a, b) => String(a.name || a.tag || '').localeCompare(String(b.name || b.tag || ''), undefined, { numeric: true })).map(m => m.id);
    if (!list.length || !st.kind || st.failed) { UI().toast('Every machine is on the map. Drag a pin in Edit to move it.'); return; }
    st.walk = { ids: list, i: 0, placed: 0, skipped: 0 }; st.edit = false; st.sel = null; st.filter = null;
    st.placing = { id: list[0], walk: true };
    if (!DESKTOP() && st.panel !== 'peek') setPanel('peek');
    refresh();
  }
  function nextInWalk() {
    const w = st.walk; if (!w) return;
    w.i++;
    while (w.i < w.ids.length && (!S.machine(w.ids[w.i]) || isPlaced(S.machine(w.ids[w.i])))) w.i++;   // placed some other way meanwhile
    if (w.i >= w.ids.length) { endWalk(false); return; }
    st.placing = { id: w.ids[w.i], walk: true }; renderTop();
  }
  function endWalk(early) {
    const w = st.walk; st.walk = null; st.placing = null;
    if (w) {
      const left = machines().filter(m => !isPlaced(m)).length;
      UI().toast(w.placed ? `Placed ${plural(w.placed, 'pin')}.` + (left ? ` ${left} still not on the map; they are marked in the list.` : ' Every machine is on the map.') : early ? 'No pins placed.' : left ? `${plural(left, 'machine')} still not on the map.` : 'Every machine is on the map.', 4200);
    }
    refresh();
  }
  // Undo the last pin placed or moved (one step).
  function undo() {
    const u = st.undo; if (!u) return; st.undo = null;
    const m = S.machine(u.id); if (!m) { renderTop(); return; }
    if (u.prev) m.map = u.prev; else delete m.map;
    S.save();
    if (st.walk && u.walkAt != null) { st.walk.i = u.walkAt; st.walk.placed = Math.max(0, st.walk.placed - 1); st.placing = { id: u.id, walk: true }; }
    UI().toast((u.moved ? 'Moved back: ' : 'Taken off the map: ') + (m.name || 'machine') + '.');
    refresh();
  }
  function keepUndo(id, prev, extra) { st.undo = Object.assign({ id, prev: prev ? JSON.parse(JSON.stringify(prev)) : null }, extra || {}); }
  function setFilter(f) { st.filter = st.filter === f ? null : f; refresh(); }
  function setEdit(on) {
    st.edit = on; st.placing = null; st.walk = null; if (!on) st.undo = null;
    document.body.classList.toggle('sm-editing', on);
    if (on) { const un = machines().filter(m => !isPlaced(m)).length; UI().toast(un ? plural(un, 'machine') + ' to place. Tap one, then tap the map.' : 'Drag pins to move them.'); }
    refresh();
  }

  // ------------------------------------------------------------------ the panel under the map
  // Site map = where is it? The map fills the screen; this panel is one slim line (the site's name, no counts) and, pulled up, a
  // plain A to Z list to find a machine: names and places only (the pins carry the colour). Counts, grades and the problem list
  // live on Home only; a machine's grade and history are one tap from a pin or a row.
  function renderPanel() {
    // "Valley Foods (sample plant)" reads "Valley Foods" here; the header chip already marks the sample
    const full = S.siteLabel(st.site), name = full.replace(/\s*\([^)]*\)\s*$/, '').trim() || full;
    const body = $('panelBody'), ms = machines();
    if (!ms.length) {
      body.innerHTML = `<div class="sm-sum" data-toggle><div class="grow"><b>${esc(name)}</b><small>No machines at this site yet.</small></div></div>
        <div class="empty"><p>Add the machines you look after, then drop them on the map.</p><button class="btn btn-primary" type="button" data-add>Add a machine</button></div>
        ${st.kind ? dataButtons() : ''}`;   // with no map yet, the map card above already offers "Open a map file"
      bindPanel(body); sizePeek(); return;
    }
    const ov = lastRow();
    const rows = ms.filter(m => matches(m, ov)).sort((a, b) => String(a.name || a.tag || '').localeCompare(String(b.name || b.tag || ''), undefined, { numeric: true }));
    const fl = st.filter == null ? '' : st.filter === 'due' ? 'Due for a check' : SHORT[+st.filter];
    body.innerHTML = `
      <div class="sm-sum" data-toggle><div class="grow"><b>${esc(name)}</b><small>${esc(pinNote() || (st.kind ? 'Tap a pin to open its machine' : 'Pick a map above to place the machines'))}</small></div>
        <span class="sm-find">Find a machine</span></div>
      <div class="sm-h"><h2>${fl ? esc(fl) : 'Machines'}</h2>${fl ? '<button class="btn btn-sm btn-ghost" type="button" data-f="clear">Show all</button>' : ''}</div>
      ${rows.length ? `<ul class="list sm-list">${rows.map(rowHTML).join('')}</ul>` : '<p class="muted">No machines in this group.</p>'}
      <div class="sm-h"><h2>More</h2></div>
      <div class="sm-actions"><button class="btn" type="button" data-add>Add a machine</button><a class="btn" href="../report/?site=${encodeURIComponent(AceStore.currentSite().id)}">Site report</a>${dataButtons(true)}</div>
      <p class="small muted" style="margin-top:14px">Readings are screening checks, not a diagnosis. For anything at FIX SOON or CALL ACE, Ace can send a tech: <a href="tel:+12094646428">(209) 464-6428</a>.</p>`;
    bindPanel(body); sizePeek();
  }
  // Pins set on the other kind of map (a site picture, when this site shows the aerial photo, or the other way round) don't show
  // here. Say so, so a missing pin is never a mystery.
  function pinNote() {
    if (!st.kind || st.failed) return '';
    const other = st.kind === 'aerial' ? 'picture' : 'aerial', n = machines().filter(m => !isPlaced(m) && C.placed(m, other)).length;
    return n ? `${plural(n, 'machine has', 'machines have')} a pin on ${other === 'picture' ? 'a site picture' : 'the aerial photo'}, not on this map.` : '';
  }
  function dataButtons(inline) {
    const b = `<button class="btn" type="button" data-import>Open a map file</button><button class="btn" type="button" data-export>Download map file</button>`;
    return inline ? b : `<div class="sm-actions" style="margin-top:10px">${b}</div>`;
  }
  // A row says where the machine is: its name, tag and place, or that it isn't on the map yet. No grade: the pin's colour carries it.
  function rowHTML(m) {
    const onMap = !st.kind || C.placed(m, st.kind);
    return `<li><button class="item" type="button" data-m="${esc(m.id)}"><span class="grow"><b>${esc(m.name || 'Machine')}</b>
      <small>${esc([m.tag, m.location || (TYPE_LABEL[m.type] || (window.AceTypes && m.type ? AceTypes.label(m.type) : ''))].filter(Boolean).join(' · '))}</small>${onMap ? '' : '<span class="tags"><span class="sm-tag">Not on the map</span></span>'}</span>
      <span class="chev" aria-hidden="true">›</span></button></li>`;
  }
  function bindPanel(body) {
    body.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { const f = b.dataset.f; if (f === 'clear') { st.filter = null; refresh(); } else setFilter(f); });
    body.querySelectorAll('[data-m]').forEach(b => b.onclick = () => focusMachine(b.dataset.m, true));
    body.querySelectorAll('[data-add]').forEach(b => b.onclick = addMachineFlow);
    body.querySelectorAll('[data-import]').forEach(b => b.onclick = () => $('fileJson').click());
    body.querySelectorAll('[data-export]').forEach(b => b.onclick = exportMap);
    const t = body.querySelector('[data-toggle]'); if (t) t.onclick = () => setPanel(st.panel === 'peek' ? 'half' : 'peek');
  }
  // Under the map only the one summary line shows, so the drawing gets the screen. Measured, so large text never cuts it.
  function sizePeek() {
    const root = document.body, p = $('panel'), body = $('panelBody'), sum = body.querySelector('.sm-sum');
    if (DESKTOP() || !p.offsetHeight || !sum) { root.style.removeProperty('--sm-peek'); return; }
    root.style.setProperty('--sm-peek', Math.round(sum.offsetTop + sum.offsetHeight + 12) + 'px');
  }
  function setPanel(state) {
    st.panel = state; const p = $('panel'); p.dataset.state = state;
    $('handle').setAttribute('aria-expanded', String(state !== 'peek'));
  }

  // ------------------------------------------------------------------ map: build, pins, interactions
  function renderMap(k) {
    const s = st.site, m = s.map || {};
    const key = k ? [s.id, k, k === 'aerial' ? m.lat + ',' + m.lon : (m.src || 'blob') + ':' + (m.updated || m.w)].join('|') : s.id + '|none';
    if (key === st.key && !st.failed) { refreshPins(); return; }
    teardown(); st.key = key; st.kind = k;
    $('credit').hidden = true;
    if (!k) { showSetup(); renderTop(); return; }
    if (k === 'aerial') buildAerial(); else buildPicture();
    renderTop();
  }
  function teardown() {
    st.gen++;   // anything still loading for the old map sees a new generation and stops
    if (st.lmap) { try { st.lmap.remove(); } catch (e) {} }
    st.lmap = null; st.layer = null; st.markers.clear();
    if (st.pic && st.pic.revoke) URL.revokeObjectURL(st.pic.url);
    st.pic = null; st.view = null; st.fit = null; st.failed = false;
    const cv = $('canvas'); cv.innerHTML = ''; cv.onpointerdown = cv.onpointermove = cv.onpointerup = cv.onpointercancel = cv.onwheel = cv.ondblclick = null;
    const old = $('stage').querySelector('.sm-setup'); if (old) old.remove();
  }

  function showSetup() {
    const name = S.siteLabel(st.site);
    const div = document.createElement('div'); div.className = 'sm-setup';
    div.innerHTML = `<div class="card"><h2>Put ${esc(name)} on a map</h2>
      <p class="muted">See every machine where it stands, colored by its last check. Pick one to start. You can change it later.</p>
      <p class="sm-why-in">${esc(C.VIEW_WHY.nomap)}</p>
      ${waiting() ? `<p class="sm-note">${esc(plural(waiting(), 'machine already has', 'machines already have'))} a pin. Pick Aerial photo and ${waiting() === 1 ? 'it shows' : 'they show'} where ${waiting() === 1 ? 'it was' : 'they were'} placed.</p>` : ''}
      <button class="sm-choice" type="button" data-aerial>${svgIcon('<path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Z"/><path d="M9 4v13M15 6.5v13"/>')}<span><b>Aerial photo</b><small>Paste a Google Maps link or the plant's coordinates. Free USGS imagery for US sites. Needs a signal.</small></span></button>
      <button class="sm-choice" type="button" data-picture>${svgIcon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h4v4H7zM13 9h4M13 13h4M7 17h10"/>')}<span><b>Plant drawing or photo</b><small>Upload a site plan, a photo of the floor plan, or a screenshot. Works with no signal.</small></span></button>
      <button class="sm-choice" type="button" data-sv>${svgIcon('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/>')}<span><b>Open a map file</b><small>A map file saved from this app or from Ace. Machines come in with their pins.</small></span></button></div>`;
    $('stage').append(div);
    div.querySelector('[data-aerial]').onclick = aerialSetup;
    div.querySelector('[data-picture]').onclick = () => $('fileImg').click();
    div.querySelector('[data-sv]').onclick = () => $('fileJson').click();
  }
  const waiting = () => machines().filter(m => C.placed(m, 'aerial')).length;
  function showFallback(kind) {
    st.failed = true;
    const div = document.createElement('div'); div.className = 'sm-setup';
    div.append(AceStates.panel(kind, { site: S.siteLabel(st.site),
      onPrimary: kind === 'map-offline' ? () => { st.key = ''; render(); } : () => $('fileImg').click(),
      onSecondary: kind === 'map-offline' ? () => $('fileImg').click() : null }));
    $('stage').append(div); renderTop();
  }

  // ---------- aerial (Leaflet + USGS tiles)
  let leafletP = null;
  function ensureLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L);
    if (leafletP) return leafletP;
    leafletP = new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('timeout')), window.__smLeafletTimeout || 12000);
      if (!document.querySelector('link[data-leaflet]')) {
        const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = LEAFLET.css; l.integrity = LEAFLET.cssSri; l.crossOrigin = ''; l.dataset.leaflet = '1'; document.head.append(l);
      }
      const sc = document.createElement('script'); sc.src = LEAFLET.js; sc.integrity = LEAFLET.jsSri; sc.crossOrigin = ''; sc.async = true;
      sc.onload = () => { clearTimeout(to); window.L && window.L.map ? res(window.L) : rej(new Error('no Leaflet')); };
      sc.onerror = () => { clearTimeout(to); rej(new Error('load failed')); };
      document.head.append(sc);
    }).catch(e => { leafletP = null; throw e; });
    return leafletP;
  }
  function buildAerial() {
    const key = st.key, gen = st.gen, m = st.site.map;
    if (navigator.onLine === false) { showFallback('map-offline'); return; }
    ensureLeaflet().then(L => {
      if (key !== st.key || gen !== st.gen) return;
      const map = L.map($('canvas'), { zoomControl: false, attributionControl: false, maxZoom: 21, minZoom: 3, tapTolerance: 20, worldCopyJump: false });
      st.lmap = map;
      const native = C.clamp(Math.round(+m.maxNative || 19), 14, 20);
      // Some areas stop short of zoom 19 or 20 in the USGS photo. When most tiles at a zoom fail, step the detail down one level and remember it.
      const stepDown = layer => { const fails = {}, oks = {};
        layer.on('tileload', e => { const z = e.coords && e.coords.z; oks[z] = (oks[z] || 0) + 1; });
        layer.on('tileerror', e => {
          const z = e.coords && e.coords.z; fails[z] = (fails[z] || 0) + 1;
          if (navigator.onLine === false) { UI().toast('Offline: the aerial photo needs a signal.'); return; }
          if (z > 15 && fails[z] >= 4 && fails[z] > (oks[z] || 0) * 2 && layer.options.maxNativeZoom >= z) {
            layer.options.maxNativeZoom = z - 1; st.site.map.maxNative = z - 1; S.save(); layer.redraw && layer.redraw();
          }
        });
        return layer; };
      const which = photoOf(m);
      const layer = which === 'naip' ? naipLayer(L, { maxZoom: 21, maxNativeZoom: 18, detectRetina: false }) : stepDown(L.tileLayer(TILE_URL, { maxZoom: 21, maxNativeZoom: native, detectRetina: false }));
      // If the 2022 photo won't load here, fall back to the USGS photo for this visit and say so.
      if (which === 'naip') { let bad = 0, good = 0; layer.on('tileload', () => good++); layer.on('tileerror', () => { bad++; if (navigator.onLine === false) { UI().toast('Offline: the aerial photo needs a signal.'); return; } if (bad >= 6 && good === 0 && navigator.onLine !== false && st.layer === layer) {
        map.removeLayer(layer); const u = stepDown(L.tileLayer(TILE_URL, { maxZoom: 21, maxNativeZoom: native, detectRetina: false })).addTo(map); st.layer = u; $('credit').textContent = CREDIT; UI().toast("The 2022 photo didn't load, so this is the older USGS photo."); } }); }
      layer.addTo(map); st.layer = layer;
      map.on('click', e => { if (st.placing) placeAt({ lat: e.latlng.lat, lon: e.latlng.lng }); });
      map.on('zoomend', () => refreshPins());
      map.setView([m.lat, m.lon], C.clamp(+m.zoom || 18, 3, 21));
      const cr = $('credit'); cr.textContent = which === 'naip' ? NAIP_CREDIT : CREDIT; cr.hidden = false;
      refreshPins();
      fitPins(true);
      afterMapReady();
    }).catch(() => {
      if (key !== st.key || gen !== st.gen) return;
      showFallback('map-offline');
      afterMapReady();
    });
  }

  // ---------- picture (own pan and pinch zoom, no internet needed)
  // The picture lives in IndexedDB (key map:<siteId>); a site may also name a file shipped with the app (site.map.src, from the app root).
  // site.map.src names a file that ships with the app (like demo/demo-plant.svg). Anything on another site is ignored,
  // so a backup or shared file can't make this page load a picture from the internet.
  function appFile(src) {
    if (typeof src !== 'string' || !src.trim()) return null;
    try { const u = new URL(src, UI().APP); return u.origin === location.origin && /^https?:$/.test(u.protocol) ? u.href : null; } catch (e) { return null; }
  }
  function picSource() {
    const m = st.site.map, fromSrc = () => { const u = appFile(m.src); if (!u) throw new Error('missing'); return { url: u, revoke: false, stored: false }; };
    return Promise.resolve().then(() => S.blobs.get(typeof m.blob === 'string' && m.blob ? m.blob : 'map:' + st.site.id)).then(b => {
      if (!b || (typeof b === 'string' && !/^data:image\//i.test(b))) return fromSrc();
      return { url: typeof b === 'string' ? b : URL.createObjectURL(b), revoke: typeof b !== 'string', stored: true };
    }, fromSrc);
  }
  function buildPicture() {
    const key = st.key, gen = st.gen, m = st.site.map;
    picSource().then(src => {
      if (key !== st.key || gen !== st.gen) { if (src.revoke) URL.revokeObjectURL(src.url); return; }
      const img = new Image(); img.className = 'sm-pic'; img.alt = 'Site picture for ' + S.siteLabel(st.site); img.draggable = false;
      const pins = document.createElement('div'); pins.className = 'sm-pins';
      const cv = $('canvas'); cv.append(img, pins);
      st.pic = { img, pins, url: src.url, revoke: src.revoke, w: +m.w || 1000, h: +m.h || 750 };
      let laid = false;
      const layout = () => {
        img.style.width = st.pic.w + 'px'; img.style.height = st.pic.h + 'px';
        fitPicture(); refreshPins();
        if (!laid) { laid = true; bindPicture(); afterMapReady(); }
      };
      // Size known from the saved map: lay out pins right away; the picture fills in when it arrives.
      if (+m.w > 0 && +m.h > 0) layout();
      const ready = () => {
        if (key !== st.key || gen !== st.gen) return;
        const nw = img.naturalWidth, nh = img.naturalHeight, changed = nw && nh && (nw !== st.pic.w || nh !== st.pic.h);
        if (changed) { st.pic.w = nw; st.pic.h = nh; }
        if (changed || !laid) layout();
      };
      img.onload = ready;
      let retried = false;
      img.onerror = () => {
        if (key !== st.key || gen !== st.gen) return;
        // A stored copy that won't open: use the file that ships with the app, when the site names one.
        if (src.stored && appFile(m.src) && !retried) { retried = true; if (src.revoke) URL.revokeObjectURL(src.url); st.pic.revoke = false; img.src = st.pic.url = appFile(m.src); return; }
        teardown(); st.key = key; st.kind = 'picture'; showFallback('map-unreadable'); afterMapReady();
      };
      img.src = src.url;
      if (img.complete && img.naturalWidth) ready();
    }).catch(() => {
      if (key !== st.key || gen !== st.gen) return;
      st.failed = true;
      const div = document.createElement('div'); div.className = 'sm-setup';
      div.append(AceStates.panel('map-elsewhere', { site: S.siteLabel(st.site), onPrimary: () => $('fileImg').click() }));
      $('stage').append(div);
      renderTop(); afterMapReady();
    });
  }
  function stageSize() { const r = $('canvas').getBoundingClientRect(); return { w: r.width || window.innerWidth || 390, h: r.height || (window.innerHeight - 120) || 600 }; }
  function fitPicture() {
    const z = stageSize(), i = insets();
    const v = C.fitView(Math.max(160, z.w - i.right), Math.max(120, z.h - i.top - i.bottom), st.pic.w, st.pic.h, 12);
    v.ty += i.top; st.fit = v; st.view = Object.assign({}, v); applyView();
  }
  // What lies over the map: the level buttons on top, the overview and the map buttons (a row, or a column on the side).
  // "Show all pins" fits the drawing between them, so no button ever covers a machine there.
  function insets() {
    const s = $('stage').getBoundingClientRect(), t = $('top').getBoundingClientRect(), f = $('fabs').getBoundingClientRect(), row = f.width > f.height;
    return { top: t.height > 20 ? t.height : 0, right: f.width && !row ? s.right - f.left : 0, bottom: (DESKTOP() ? 0 : parseFloat(document.body.style.getPropertyValue('--sm-peek')) || 150) + (f.width && row ? f.height + 18 : 0) };   // from the numbers, not the screen: the panel may still be moving
  }
  function limits() { const f = st.fit ? st.fit.s : 1; return { min: f * 0.5, max: Math.max(f * 14, 3) }; }
  function applyView() {
    if (!st.pic || !st.view) return; const v = st.view;
    st.pic.img.style.transform = `translate(${v.tx.toFixed(2)}px,${v.ty.toFixed(2)}px) scale(${v.s.toFixed(5)})`;
    positionPins();
  }
  function positionPins() {
    if (!st.pic || !st.view) return; const showLabels = st.pic.w * st.view.s > 600;
    $('canvas').classList.toggle('small', !showLabels);
    st.pic.pins.querySelectorAll('.sm-pin').forEach(el => {
      const m = S.machine(el.dataset.id); if (!m || !m.map) return;
      const p = C.picToScreen(m.map.x, m.map.y, st.view, st.pic.w, st.pic.h);
      el.style.transform = `translate(${p.px.toFixed(1)}px,${p.py.toFixed(1)}px)`;
      el.classList.toggle('nolabel', !showLabels && (cond(m).n || 0) < 3 && st.sel !== m.id);
    });
    placeLabels();
  }
  // A name tag goes where it covers no other machine: right of its pin, else left, under or over it, else it is left off.
  // Worked out again only when the zoom, the size of the map or the pins change, not while the map is dragged.
  function placeLabels() {
    const z = stageSize(), els = [...st.pic.pins.querySelectorAll('.sm-pin')], key = [st.view.s.toFixed(4), Math.round(z.w), els.map(e => e.dataset.id + (e.classList.contains('nolabel') ? '-' : '')).join()].join('|');
    if (st.pic.pins.dataset.key === key) return; st.pic.pins.dataset.key = key;
    els.forEach(e => e.classList.remove('lb-l', 'lb-b', 'lb-t', 'lb-off'));
    const at = els.map(e => { const m = S.machine(e.dataset.id), p = m && m.map ? C.picToScreen(m.map.x, m.map.y, st.view, st.pic.w, st.pic.h) : { px: -999, py: -999 }, s = e.lastElementChild; return { e, id: e.dataset.id, x: p.px, y: p.py, w: s.offsetWidth, h: s.offsetHeight, n: m ? cond(m).n || 0 : 0 }; });
    const R = els[0] ? els[0].firstElementChild.offsetWidth / 2 - 1 : 17, taken = [], hit = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t, L = st.view.tx - 8, W = st.view.tx + st.pic.w * st.view.s + 8;
    at.filter(o => o.w).sort((a, b) => b.n - a.n).forEach(o => {
      const spots = [['', o.x + 22, o.y - 13], ['lb-l', o.x - 22 - o.w, o.y - 13], ['lb-b', o.x - o.w / 2, o.y + 21], ['lb-t', o.x - o.w / 2, o.y - 21 - o.h]];
      const ok = spots.find(([, l, t]) => { const r = { l, t, r: l + o.w, b: t + o.h }; return r.l >= L && r.r <= W && !taken.some(k => hit(r, k)) && !at.some(k => k !== o && hit(r, { l: k.x - R, r: k.x + R, t: k.y - R, b: k.y + R })); });
      if (ok) { if (ok[0]) o.e.classList.add(ok[0]); taken.push({ l: ok[1], t: ok[2], r: ok[1] + o.w, b: ok[2] + o.h }); }
      else if (st.sel !== o.id) o.e.classList.add('lb-off');
    });
  }
  function zoomBy(f, cx, cy) {
    if (st.lmap) { f > 1 ? st.lmap.zoomIn() : st.lmap.zoomOut(); return; }
    if (!st.view) return; const z = stageSize(), lim = limits();
    st.view = C.zoomAt(st.view, f, cx == null ? z.w / 2 : cx, cy == null ? (z.h - peek()) / 2 : cy, lim.min, lim.max); applyView();
  }
  function bindPicture() {
    const cv = $('canvas'), P = new Map(); let g = null;
    const local = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.onpointerdown = e => {
      if (e.target.closest && e.target.closest('.sm-pin')) return;
      try { cv.setPointerCapture(e.pointerId); } catch (er) {}
      P.set(e.pointerId, local(e));
      const pts = [...P.values()];
      if (pts.length === 1) g = { mode: 'pan', start: pts[0], v: Object.assign({}, st.view), moved: 0, t: Date.now() };
      else if (pts.length === 2) { const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }; g = { mode: 'pinch', d: d || 1, mid, v: Object.assign({}, st.view), moved: 99 }; }
    };
    cv.onpointermove = e => {
      if (!P.has(e.pointerId) || !g) return; P.set(e.pointerId, local(e)); const pts = [...P.values()];
      if (g.mode === 'pan' && pts.length === 1) {
        const dx = pts[0].x - g.start.x, dy = pts[0].y - g.start.y; g.moved = Math.max(g.moved, Math.hypot(dx, dy));
        st.view = { s: g.v.s, tx: g.v.tx + dx, ty: g.v.ty + dy }; applyView();
      } else if (g.mode === 'pinch' && pts.length >= 2) {
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }, lim = limits();
        const z = C.zoomAt(g.v, d / g.d, g.mid.x, g.mid.y, lim.min, lim.max);
        st.view = { s: z.s, tx: z.tx + mid.x - g.mid.x, ty: z.ty + mid.y - g.mid.y }; applyView();
      }
    };
    const end = e => {
      if (!P.has(e.pointerId)) return; const pt = P.get(e.pointerId); P.delete(e.pointerId);
      if (g && g.mode === 'pan' && g.moved < 8 && Date.now() - g.t < 600 && e.type === 'pointerup') tapPicture(pt);
      if (P.size === 1 && g && g.mode === 'pinch') { const q = [...P.values()][0]; g = { mode: 'pan', start: q, v: Object.assign({}, st.view), moved: 99, t: 0 }; }
      else if (!P.size) g = null;
    };
    cv.onpointerup = end; cv.onpointercancel = end;
    cv.onwheel = e => { e.preventDefault(); const p = local(e); zoomBy(Math.exp(-e.deltaY * 0.0015), p.x, p.y); };
    cv.ondblclick = e => { if (e.target.closest && e.target.closest('.sm-pin')) return; const p = local(e); zoomBy(2, p.x, p.y); };
  }
  function tapPicture(pt) {
    if (!st.placing) { if (st.sel) { st.sel = null; refreshPins(); } return; }
    const p = C.screenToPic(pt.x, pt.y, st.view, st.pic.w, st.pic.h);
    if (!C.inPic(p)) { UI().toast('Tap inside the picture.'); return; }
    placeAt(C.clampPic(p));
  }

  // ---------- pins
  // Row lookup per overview, so pins and filters stay linear with hundreds of machines.
  const rowMaps = new WeakMap();
  function rowOf(ov, m) { let mp = rowMaps.get(ov); if (!mp) { mp = new Map(ov.rows.map(r => [r.machine, r])); rowMaps.set(ov, mp); } return mp.get(m); }
  function pinClass(m, ov) {
    const n = cond(m).n || 0, r = rowOf(ov, m);
    return `sm-pin lv${n}${r && r.due ? ' due' : ''}${st.sel === m.id ? ' sel' : ''}`;
  }
  function refreshPins() {
    if (!st.kind) return;
    const ov = lastRow(), list = machines().filter(m => C.placed(m, st.kind) && matches(m, ov));
    if (st.lmap && window.L) {
      const L = window.L, map = st.lmap, labels = (map.getZoom ? map.getZoom() : 18) >= 17;
      st.markers.forEach(mk => map.removeLayer(mk)); st.markers.clear();
      list.forEach(m => {
        const n = cond(m).n || 0;
        const icon = L.divIcon({ className: 'sm-licon', iconSize: [36, 36], iconAnchor: [18, 18],
          html: `<div class="${pinClass(m, ov)}${labels || n >= 3 || st.sel === m.id ? '' : ' nolabel'}"><b class="k">${n || '?'}</b><span>${esc(labelOf(m))}</span></div>` });
        const mk = L.marker([m.map.lat, m.map.lon], { icon, draggable: st.edit, keyboard: true, title: (m.name || 'Machine') + ', ' + LABEL[n], alt: m.name || 'Machine', riseOnHover: true, zIndexOffset: n * 100 });
        mk.on('click', () => { if (mk._smHeld) { mk._smHeld = false; return; } if (!st.placing && !justDropped()) onPin(m.id); });
        let before = null;
        mk.on('dragstart', () => { before = m.map ? JSON.parse(JSON.stringify(m.map)) : null; });
        mk.on('dragend', () => { const p = mk.getLatLng(); keepUndo(m.id, before || m.map, { moved: true }); setPos(m.id, { lat: p.lat, lon: p.lng }); UI().toast('Moved ' + (m.name || 'machine') + '. Undo is at the top.'); renderTop(); });
        mk.addTo(map); st.markers.set(m.id, mk);
        holdToMove(mk.getElement && mk.getElement(), m.id, () => { mk._smHeld = true; });
      });
      return;
    }
    if (st.pic) {
      const box = st.pic.pins;
      box.innerHTML = list.map(m => { const n = cond(m).n || 0; return `<div class="${pinClass(m, ov)}" data-id="${esc(m.id)}"><button class="k" type="button" aria-label="${esc((m.name || 'Machine') + ', ' + LABEL[n])}">${n || '?'}</button><span>${esc(labelOf(m))}</span></div>`; }).join('');
      box.querySelectorAll('.sm-pin').forEach(bindPicPin);
      positionPins();
    }
  }
  function bindPicPin(el) {
    const id = el.dataset.id, btn = el.querySelector('.k'); let d = null, hold = 0;
    btn.addEventListener('pointerdown', e => {
      e.stopPropagation(); if (st.placing) return;
      const m0 = S.machine(id);
      d = { x: e.clientX, y: e.clientY, moved: 0, on: st.edit, prev: m0 && m0.map ? JSON.parse(JSON.stringify(m0.map)) : null }; try { btn.setPointerCapture(e.pointerId); } catch (er) {}
      // Not editing: press and hold the pin to pick it up, then drag it (no need to lift the finger).
      if (!st.edit) { clearTimeout(hold); hold = setTimeout(() => { if (!d || d.moved >= 8) return; d.on = true; el.dataset.dragged = '1'; liftPin(id); el.classList.add('sel', 'drag'); }, HOLD_MS); }
    });
    btn.addEventListener('pointermove', e => {
      if (!d) return; d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y)); if (!d.on) { if (d.moved >= 8) clearTimeout(hold); return; } if (d.moved < 6) return;
      el.classList.add('drag'); const r = $('canvas').getBoundingClientRect();
      const p = C.clampPic(C.screenToPic(e.clientX - r.left, e.clientY - r.top, st.view, st.pic.w, st.pic.h));
      const m = S.machine(id); if (!m) return; m.map = Object.assign({}, m.map, p); positionPins();
    });
    const up = () => { clearTimeout(hold); if (!d) return; const moved = d.on && d.moved >= 6, prev = d.prev; d = null; el.classList.remove('drag');
      if (moved) { const m = S.machine(id); keepUndo(id, prev, { moved: true }); if (m && m.map) m.map.pat = Date.now(); S.save(); el.dataset.dragged = '1'; UI().toast('Moved. Undo is at the top.'); renderTop(); setTimeout(() => { if (!st.placing) refreshPins(); }, 350); } };   // name tags laid out again once the finger is off
    btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up);
    btn.addEventListener('click', e => { e.stopPropagation(); if (el.dataset.dragged) { delete el.dataset.dragged; return; } if (!st.placing && !justDropped()) onPin(id); });
  }
  // The click a phone sends after the tap that dropped a pin lands on that new pin: it must not open the machine's sheet.
  // The same for the click after a press and hold that picked a pin up (st.eatClick, cleared by the next touch).
  const justDropped = () => { if (st.eatClick) { st.eatClick = 0; return true; } return Date.now() - st.lastDrop < 700; };
  // Press and hold a pin (about half a second, without moving) to move it: edit mode comes on with that pin picked.
  const HOLD_MS = 500;
  function liftPin(id) {
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) {} }
    st.sel = id; st.eatClick = Date.now();
    if (!st.edit) { st.edit = true; document.body.classList.add('sm-editing'); renderTop(); }
    const m = S.machine(id); UI().toast('Drag ' + (m && m.name || 'the pin') + ' to its spot. Done when finished.');
  }
  function holdToMove(el, id, held) {
    if (!el || !el.addEventListener) return; let t = 0, at = null;
    el.addEventListener('pointerdown', e => { if (st.edit || st.placing) return; at = { x: e.clientX, y: e.clientY }; clearTimeout(t);
      t = setTimeout(() => { at = null; held(); liftPin(id); refreshPins(); }, HOLD_MS); });
    el.addEventListener('pointermove', e => { if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 8) { clearTimeout(t); at = null; } });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(k => el.addEventListener(k, () => { clearTimeout(t); at = null; }));
    el.addEventListener('contextmenu', e => e.preventDefault());
  }
  function setPos(id, p) {
    const m = S.machine(id); if (!m) return;
    const pos = Object.assign({}, m.map || {}), now = Date.now();
    if (p.lat != null) { pos.lat = +(+p.lat).toFixed(7); pos.lon = +(+p.lon).toFixed(7); pos.at = now; }   // at, pat: when it was placed, so the newer pin wins on another device
    if (p.x != null) { pos.x = p.x; pos.y = p.y; pos.pat = now; }
    m.map = pos; S.save();
  }
  async function placeAt(p) {
    if (Date.now() - st.lastDrop < 450) return;   // the second tap of a double tap
    const pl = st.placing;
    if (pl && pl.walk) {
      const m = S.machine(pl.id); if (!m) { nextInWalk(); return; }
      st.lastDrop = Date.now(); keepUndo(m.id, m.map, { walkAt: st.walk ? st.walk.i : null, moved: isPlaced(m) });
      setPos(m.id, p); if (st.walk) st.walk.placed++;
      refreshPins(); nextInWalk(); return;
    }
    st.placing = null;
    if (pl && pl.id) { const m0 = S.machine(pl.id); if (m0) keepUndo(m0.id, m0.map, { moved: isPlaced(m0) }); st.lastDrop = Date.now(); }
    if (pl && pl.isNew) {
      const name = await UI().prompt('New machine', 'Machine name or tag', '');
      if (!name || !name.trim()) { renderTop(); return; }
      const m = S.addMachine(st.site.id, { name: name.trim().slice(0, 80) });
      setPos(m.id, p); UI().toast('Added ' + m.name + '. Open it to fill in HP and speed.');
    } else if (pl && pl.id) { setPos(pl.id, p); const m = S.machine(pl.id); UI().toast('Placed ' + (m ? m.name : 'machine') + '.'); }
    refresh();
  }
  function fitPins(initial) {
    const ms = machines().filter(m => isPlaced(m));
    if (st.lmap && window.L) {
      const m = st.site.map;
      if (!ms.length) { if (!initial) st.lmap.setView([m.lat, m.lon], C.clamp(+m.zoom || 18, 3, 21)); return; }
      if (initial && m.view === 'saved') return;
      const b = window.L.latLngBounds(ms.map(x => [x.map.lat, x.map.lon]));
      if (ms.length === 1) st.lmap.setView(b.getCenter(), Math.max(st.lmap.getZoom ? st.lmap.getZoom() : 18, 18));
      else st.lmap.fitBounds(b, { paddingTopLeft: [24, 70], paddingBottomRight: [72, peek() + 16], maxZoom: 19 });
      return;
    }
    if (st.pic) fitPicture();
  }

  // Center the map on a machine and open its sheet.
  function focusMachine(id, openSheet) {
    const m = S.machine(id); if (!m) return;
    st.sel = id;
    if (isPlaced(m)) {
      if (!DESKTOP() && st.panel !== 'peek') setPanel('peek');
      if (st.lmap) st.lmap.setView([m.map.lat, m.map.lon], Math.max(st.lmap.getZoom ? st.lmap.getZoom() : 18, 18));
      else if (st.pic && st.view) {
        const z = stageSize(), lim = limits(), s = C.clamp(Math.max(st.view.s, st.fit.s * 2), lim.min, lim.max);
        st.view = { s, tx: z.w / 2 - m.map.x * st.pic.w * s, ty: (z.h - peek()) / 2 - m.map.y * st.pic.h * s }; applyView();
      }
    }
    refreshPins();
    if (openSheet) machineSheet(id);
  }
  function onPin(id) { focusMachine(id, true); }

  // ------------------------------------------------------------------ machine sheet
  function machineSheet(id) {
    const m = S.machine(id); if (!m) return;
    const c = cond(m), last = C.lastReading(m), ov = lastRow(), r = rowOf(ov, m) || {};
    const latest0 = c.n ? c : (m.log || []).slice().reverse().find(e => e.text) || null;
    // a dead sensor reading an older version saved at 0.000 says why it has no level, never its stored words (Build 3.4.1)
    const latest = latest0 && !c.n && S.deadSensor && S.deadSensor(latest0) ? Object.assign({}, latest0, { text: S.NO_SIGNAL_SAY }) : latest0;
    const find = latest && latest.text ? `<div class="sm-finding"><b>Latest finding</b>${latest.tool ? ` <small class="muted">${esc(S.TOOL_NAMES[latest.tool] || '')}${latest.t ? ', ' + esc(S.ago(latest.t)) : ''}</small>` : ''}<br>${esc(latest.text)}</div>` : '';
    const placed = isPlaced(m), aerialPos = st.kind === 'aerial' && placed;
    const u = encodeURIComponent(m.id);
    const html = `<div class="row" style="margin-bottom:6px">${UI().level(c)}${r.never ? '<span class="sm-tag warn">Never checked</span>' : r.overdue ? '<span class="sm-tag warn">No reading in 90 days</span>' : ''}</div>
      <p class="muted" style="margin-bottom:4px">${esc([m.tag, (TYPE_LABEL[m.type] || (window.AceTypes && m.type ? AceTypes.label(m.type) : '')), m.hp ? m.hp + ' HP' : '', m.location].filter(Boolean).join(' · ')) || 'Machine'}</p>
      <p style="margin:0">Last checked: <b>${esc(S.ago(last))}</b></p>
      ${find}
      <div class="sm-actions" style="margin-top:12px">
        <a class="btn btn-primary" href="../vibration/?m=${u}">Check vibration</a>
        <a class="btn" href="../route/?m=${u}">Check on PM route</a>
        <a class="btn" href="../cost/?m=${u}">Running cost</a>
        <a class="btn" href="${esc(UI().machineUrl(m.id))}">Machine page</a>
      </div>
      ${aerialPos ? `<p class="small" style="margin:14px 0 6px"><span class="muted">Location</span> ${esc(C.fmtLatLon(m.map))}</p><a class="btn btn-block" href="${esc(C.googleMapsUrl(m.map))}" target="_blank" rel="noopener">Open in Google Maps</a>` : ''}
      ${st.kind ? `<div class="sm-actions" style="margin-top:10px">${placed ? '<button class="btn" type="button" data-move>Move pin</button><button class="btn" type="button" data-unplace>Take off the map</button>' : '<button class="btn wide" type="button" data-move>Place on the map</button>'}
        ${st.kind === 'aerial' ? '<button class="btn wide btn-ghost" type="button" data-coords>Type exact coordinates</button>' : ''}</div>` : ''}`;
    const sh = UI().sheet(m.name || 'Machine', html);
    const mv = sh.querySelector('[data-move]');
    if (mv) mv.onclick = () => { UI().close(); if (!st.edit) { st.edit = true; document.body.classList.add('sm-editing'); } st.placing = { id: m.id }; refresh(); };
    const un = sh.querySelector('[data-unplace]');
    if (un) un.onclick = () => { const p = Object.assign({}, m.map); if (st.kind === 'aerial') { delete p.lat; delete p.lon; } else { delete p.x; delete p.y; } m.map = p; S.save(); UI().close(); st.sel = null; refresh(); UI().toast('Taken off the map. It stays in the machine list.'); };
    const co = sh.querySelector('[data-coords]');
    if (co) co.onclick = async () => {
      const v = await UI().prompt('Exact spot for ' + (m.name || 'machine'), 'Coordinates or a Google Maps link', placed ? C.fmtLatLon(m.map) : '');
      if (v == null) return; const p = C.parseLocation(v);
      if (!p || p.error) { UI().toast(p && p.error ? 'Short links need opening first. Paste the coordinates instead.' : 'Those coordinates didn\'t read. Try 37.9577, -121.2908'); return; }
      if (C.distanceM(st.site.map, p) > 20000) UI().toast('That spot is far from this site. Placed anyway.');
      setPos(m.id, p); refresh(); focusMachine(m.id, false);
    };
    watchClose(sh);
  }
  function watchClose(sh) {
    const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); if (st.sel && !st.placing) { st.sel = null; refreshPins(); } } });
    obs.observe(document.body, { childList: true });
  }

  // ------------------------------------------------------------------ setup and settings sheets
  function aerialSetup() {
    const m = st.site.map || {}, pins = machines().filter(x => C.placed(x, 'aerial')).map(x => x.map);
    const mid = pins.length ? { lat: pins.reduce((a, p) => a + p.lat, 0) / pins.length, lon: pins.reduce((a, p) => a + p.lon, 0) / pins.length } : null;
    const cur = m.lat != null ? C.fmtLatLon(m) : (st.site.lat != null && st.site.lon != null ? st.site.lat + ', ' + st.site.lon : mid ? C.fmtLatLon(mid) : '');
    const sh = UI().sheet('Aerial photo', `<form>
      <div class="field"><label for="smLoc">Google Maps link or coordinates</label><input id="smLoc" value="${esc(cur)}" placeholder="37.9577, -121.2908" autocomplete="off" inputmode="text">
      <div class="hint">In Google Maps, press and hold on the plant and copy the numbers that show up. A shared link works too.</div></div>
      <p id="smLocOut" class="small" aria-live="polite"></p>
      ${navigator.geolocation ? '<button class="btn btn-block" type="button" data-here>Use where I\'m standing</button><div class="hint" style="margin-bottom:12px">Stand in the middle of the plant for the best start.</div>' : ''}
      <button class="btn btn-primary btn-block" type="submit" data-save disabled>Show the aerial photo</button>
      <p class="hint" style="margin-top:10px">${esc(CREDIT)}. Public imagery covering the United States. Your pins stay on this phone.</p></form>`);
    const inp = sh.querySelector('#smLoc'), out = sh.querySelector('#smLocOut'), save = sh.querySelector('[data-save]');
    let got = null;
    const check = () => {
      got = C.parseLocation(inp.value);
      if (got && got.error) { out.textContent = 'That is a short share link, which only opens on the phone. Open it in Google Maps, then copy the coordinates.'; got = null; }
      else if (got) out.innerHTML = `Found <b>${esc(C.fmtLatLon(got))}</b>`;
      else out.textContent = inp.value.trim() ? 'No coordinates found yet.' : '';
      save.disabled = !got;
    };
    inp.oninput = check; check();
    const here = sh.querySelector('[data-here]');
    if (here) here.onclick = () => {
      here.disabled = true; here.textContent = 'Finding you…';
      navigator.geolocation.getCurrentPosition(pos => { inp.value = pos.coords.latitude.toFixed(6) + ', ' + pos.coords.longitude.toFixed(6); here.disabled = false; here.textContent = 'Use where I\'m standing'; check(); },
        () => { here.disabled = false; here.textContent = 'Use where I\'m standing'; UI().toast('Location is off or blocked. Paste coordinates instead.'); }, { enableHighAccuracy: true, timeout: 15000 });
    };
    sh.querySelector('form').onsubmit = e => {
      e.preventDefault(); if (!got) return;
      const prev = st.site.map || {};
      st.site.map = Object.assign({}, prev, { kind: 'aerial', lat: +got.lat.toFixed(7), lon: +got.lon.toFixed(7), zoom: got.zoom || prev.zoom || 18 });
      delete st.site.map.view;
      if (st.site.lat == null && st.site.lon == null) { st.site.lat = st.site.map.lat; st.site.lon = st.site.map.lon; }
      S.save(); UI().close(); st.key = ''; render();
      const un = machines().filter(x => !C.placed(x, 'aerial')).length;
      if (un) setTimeout(() => setEdit(true), 50);
    };
  }

  function prepareImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const w = img.naturalWidth, h = img.naturalHeight, MAX = 3000;
        if (!w || !h) { URL.revokeObjectURL(url); rej(new Error('size')); return; }
        // SVG and other drawings are always redrawn as a plain picture, so nothing in the file can run later.
        const raster = /^image\/(jpeg|png|webp)$/i.test(file.type || '');
        if (raster && Math.max(w, h) <= MAX) { URL.revokeObjectURL(url); res({ blob: file, w, h }); return; }
        const k = Math.min(1, MAX / Math.max(w, h)), cw = Math.round(w * k), ch = Math.round(h * k), c = document.createElement('canvas');
        c.width = cw; c.height = ch; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); g.drawImage(img, 0, 0, cw, ch); URL.revokeObjectURL(url);
        c.toBlob(b => b ? res({ blob: b, w: cw, h: ch }) : rej(new Error('encode')), 'image/jpeg', 0.86);
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('read')); };
      img.src = url;
    });
  }
  async function usePicture(file) {
    if (!file) return;
    if (!/^image\//.test(file.type || '')) { UI().toast('Pick a picture file. For a PDF drawing, take a screenshot of it first.'); return; }
    try {
      const p = await prepareImage(file);
      await S.blobs.put('map:' + st.site.id, p.blob);
      st.site.map = Object.assign({}, st.site.map || {}, { kind: 'picture', w: p.w, h: p.h, updated: Date.now() });
      delete st.site.map.src; delete st.site.map.blob;
      S.save(); st.key = ''; render();
      UI().toast('Picture saved on this phone.');
      if (machines().some(x => !C.placed(x, 'picture'))) setTimeout(() => setEdit(true), 50);
    } catch (e) { UI().toast('That picture could not be opened or saved here.'); }
  }

  function moreSheet() {
    const k = st.kind, ms = machines(), on = k ? ms.filter(m => C.placed(m, k)).length : 0;
    const sh = UI().sheet('Map settings', `
      ${k ? `<p class="muted">${on} of ${plural(ms.length, 'machine')} on the ${k === 'aerial' ? 'aerial photo' : 'site picture'}.</p>` : ''}
      <div class="stack">
        ${k === 'aerial' && inCA(st.site.map) ? `<button class="btn btn-block" type="button" data-photo>${photoOf(st.site.map) === 'naip' ? 'Use the older USGS photo' : 'Use the 2022 California photo'}</button>` : ''}
        ${k === 'aerial' ? '<button class="btn btn-block" type="button" data-saveview>Start the map at this view</button><button class="btn btn-block" type="button" data-aerial>Change the location</button><button class="btn btn-block" type="button" data-pic>Use a picture instead</button>' : ''}
        ${k === 'picture' ? '<button class="btn btn-block" type="button" data-pic>Replace the picture</button><button class="btn btn-block" type="button" data-aerial>Use an aerial photo instead</button>' : ''}
        ${!k ? '<button class="btn btn-block" type="button" data-aerial>Use an aerial photo</button><button class="btn btn-block" type="button" data-pic>Use a picture</button>' : ''}
      </div>
      <hr class="divider">
      <div class="stack"><button class="btn btn-primary btn-block" type="button" data-sfsend>Send site file</button><button class="btn btn-block" type="button" data-sfopen>Open site file</button>
        <p class="hint">The site file holds this site with its readings, map and pins. Open it on your other device to bring it all across.</p></div>
      <hr class="divider">
      <div class="stack"><button class="btn btn-block" type="button" data-import>Open a map file</button><button class="btn btn-block" type="button" data-export>Download map file</button>
        <p class="hint">The map file holds this site's map and pins only, and opens in Ace Site View too.</p></div>
      ${k ? '<hr class="divider"><button class="btn btn-block btn-ghost" type="button" data-remove>Remove the map from this site</button>' : ''}`);
    const b = sel => sh.querySelector(sel);
    if (b('[data-saveview]')) b('[data-saveview]').onclick = () => { const c = st.lmap.getCenter(); Object.assign(st.site.map, { lat: +c.lat.toFixed(7), lon: +c.lng.toFixed(7), zoom: st.lmap.getZoom(), view: 'saved' }); st.key = [st.site.id, 'aerial', st.site.map.lat + ',' + st.site.map.lon].join('|'); S.save(); UI().close(); UI().toast('The map opens here from now on.'); };
    if (b('[data-aerial]')) b('[data-aerial]').onclick = () => { UI().close(); aerialSetup(); };
    if (b('[data-photo]')) b('[data-photo]').onclick = () => { UI().close(); st.site.map.photo = photoOf(st.site.map) === 'naip' ? 'usgs' : 'naip'; S.save(); st.key = ''; render(); UI().toast(st.site.map.photo === 'naip' ? 'Showing the 2022 California photo.' : 'Showing the older USGS photo.'); };
    if (b('[data-pic]')) b('[data-pic]').onclick = () => { UI().close(); $('fileImg').click(); };
    b('[data-import]').onclick = () => { UI().close(); $('fileJson').click(); };
    b('[data-sfsend]').onclick = () => { UI().close(); window.AceSiteFile.send(st.site).catch(e => UI().toast("The site file couldn't be made: " + e.message)); };
    b('[data-sfopen]').onclick = () => { UI().close(); window.AceSiteFile.pick().then(r => { if (r) { st.key = ''; render(); } }); };
    b('[data-export]').onclick = () => { UI().close(); exportMap(); };
    if (b('[data-remove]')) b('[data-remove]').onclick = async () => {
      UI().close();
      if (!await UI().confirm('Remove the map?', 'Machines, readings and pin spots stay. Only the map is taken off this site.', 'Remove map')) return;
      if (kindOf(st.site) === 'picture') S.blobs.del(st.site.map.blob || 'map:' + st.site.id).catch(() => {});
      delete st.site.map; S.save(); st.edit = false; st.placing = null; st.key = ''; render();
    };
  }

  async function addMachineFlow() {
    const name = await UI().prompt('Add a machine', 'Machine name or tag', '');
    if (!name || !name.trim()) return;
    const m = S.addMachine(st.site.id, { name: name.trim().slice(0, 80) });
    if (st.kind && !st.failed) { st.edit = true; st.placing = { id: m.id }; document.body.classList.add('sm-editing'); if (!DESKTOP()) setPanel('peek'); }
    else UI().toast('Added ' + m.name + '.');
    refresh();
  }

  // ------------------------------------------------------------------ files
  function download(name, text) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const blobToDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
  async function exportMap() {
    const j = C.exportSiteMap(st.site, S);
    if (st.kind === 'picture') {
      try { const b = await S.blobs.get(st.site.map.blob || 'map:' + st.site.id); if (b) j.aceMap.picture = typeof b === 'string' ? b : await blobToDataURL(b); } catch (e) {}
    }
    const name = 'site-map-' + String(S.siteLabel(st.site) || 'site').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() + '.json';
    download(name, JSON.stringify(j));
    UI().toast('Saved ' + name + '.');
    return j;
  }
  async function importFile(text) {
    let j; try { j = JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype') ? undefined : v); } catch (e) { UI().toast('That file isn\'t readable.'); return null; }
    if (!j || j.schema !== 'ace-site/1') { UI().toast(j && j.schema === 'ace-reliability/1' ? 'That is a full backup. Bring it in from Settings.' : 'That isn\'t a map file.'); return null; }
    let res;
    try { res = C.importSiteView(j, S, st.site.id); } catch (e) { UI().toast(e.message); return null; }
    const am = j.aceMap;
    if (am && am.kind === 'picture' && typeof am.picture === 'string' && /^data:image\/(png|jpeg|webp);base64,/i.test(am.picture) && (!st.site.map || kindOf(st.site) === 'picture')) {
      try {
        const blob = await (await fetch(am.picture)).blob();
        await S.blobs.put('map:' + st.site.id, blob);
        st.site.map = { kind: 'picture', w: +am.w || 0, h: +am.h || 0, updated: Date.now() }; S.save(); res.mapSet = true;
      } catch (e) {}
    }
    const parts = [];
    if (res.added) parts.push('added ' + plural(res.added, 'machine'));
    if (res.updated) parts.push('updated ' + res.updated);
    let msg = (parts.join(', ') || 'Nothing new') + '.';
    msg = msg[0].toUpperCase() + msg.slice(1);
    if (res.placed) msg += ' ' + res.placed + ' on the map.';
    if (res.noGeo && !(am && am.kind === 'picture')) msg += ' The file had no location, so place them by hand.';
    else if (!res.placed && (res.added + res.updated) && !machines().some(m => isPlaced(m) || C.placed(m, 'aerial') || C.placed(m, 'picture'))) msg += ' This file has no pin positions; place them on the map.';
    st.key = ''; render(); UI().toast(msg, 4200);
    return res;
  }

  // ------------------------------------------------------------------ wiring
  function afterMapReady() {
    if (!st.deep) return;
    const id = st.deep; st.deep = null;
    const m = S.machine(id); if (!m) return;
    if (isPlaced(m) || !st.kind || st.failed) focusMachine(id, true);
    else { machineSheet(id); }
  }
  function init() {
    $('fEdit').onclick = () => setEdit(!st.edit);
    $('fIn').onclick = () => zoomBy(1.6);
    $('fOut').onclick = () => zoomBy(1 / 1.6);
    $('fFit').onclick = () => fitPins(false);
    $('fMore').onclick = moreSheet;
    const h = $('handle'); let y0 = null;
    h.onpointerdown = e => { y0 = e.clientY; try { h.setPointerCapture(e.pointerId); } catch (er) {} };
    h.onpointerup = e => {
      const order = ['peek', 'half', 'full'], i = order.indexOf(st.panel), dy = y0 == null ? 0 : e.clientY - y0; y0 = null;
      if (dy < -30) setPanel(order[Math.min(2, i + 1)]); else if (dy > 30) setPanel(order[Math.max(0, i - 1)]); else setPanel(order[(i + 1) % 3]);
    };
    h.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const o = ['peek', 'half', 'full']; setPanel(o[(o.indexOf(st.panel) + 1) % 3]); } };
    $('fileJson').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if (f.size > 50 * 1024 * 1024) { UI().toast('That file is too big to be a map file.'); return; } f.text().then(t => { const sf = window.AceSiteFile && window.AceSiteFile.parse(t); if (sf) return window.AceSiteFile.open(sf).then(r => { if (r) { st.key = ''; render(); } }); return importFile(t); }); };
    if (window.AceSiteFile) window.AceSiteFile.dropZone(() => { st.key = ''; render(); });
    $('fileImg').onchange = e => { const f = e.target.files[0]; e.target.value = ''; usePicture(f); };
    document.addEventListener('pointerdown', () => { if (st.eatClick && Date.now() - st.eatClick > 50) st.eatClick = 0; }, true);
    window.addEventListener('ace:site', () => { st.edit = false; st.placing = null; st.walk = null; st.undo = null; st.sel = null; st.filter = null; st.key = ''; render(); });
    S.on((d, src) => { if (src === 'remote') { st.key = ''; render(); } });
    let rt = 0;
    // Turned, split or larger text: a map that showed the whole drawing goes on showing the whole drawing.
    const again = () => { clearTimeout(rt); rt = setTimeout(() => {
      const whole = !!(st.view && st.fit) && Math.abs(st.view.s - st.fit.s) < 1e-6 && Math.abs(st.view.tx - st.fit.tx) + Math.abs(st.view.ty - st.fit.ty) < 1; sizePeek();
      if (st.lmap && st.lmap.invalidateSize) st.lmap.invalidateSize(); else if (st.pic && st.view) { if (whole) fitPicture(); else applyView(); } }, 120); };
    window.addEventListener('resize', again); if (window.ResizeObserver) new ResizeObserver(again).observe($('stage'));
    window.addEventListener('online', () => { if (st.failed && st.kind === 'aerial') { st.key = ''; render(); } });

    const qs = new URLSearchParams(location.search), q = qs.get('m');
    if (q) { const f = S.find(q); if (f.site) { if (f.site.id !== S.currentSite().id) S.setCurrentSite(f.site.id); st.deep = q; } }
    const v = chooseView(qs);
    if (v.open3d) {
      // Opens the 3D view in place of this page (replace, so Back from 3D goes where the person came from, never back here and round again).
      const url = '3d.html' + (st.deep ? '?m=' + encodeURIComponent(st.deep) : '');
      st.to3d = url; document.body.classList.add('sm-to3d');
      try { (window.__smGo || (u => location.replace(u)))(url); } catch (e) { /* stays on the flat map below */ }
      // If the browser stays here (it shouldn't), the flat map shows after a moment.
      setTimeout(() => { if (!document.hidden && st.to3d) { st.to3d = null; document.body.classList.remove('sm-to3d'); render(); if (!st.kind && st.deep) afterMapReady(); } }, 2500);
      return;
    }
    render();
    if (!st.kind && st.deep) afterMapReady();
  }

  // ------------------------------------------------------------------ 3D or flat (core.js mapView)
  function prefGet() { try { return localStorage.getItem(C.VIEW_KEY) || ''; } catch (e) { return ''; } }
  function prefSet(v) { try { localStorage.setItem(C.VIEW_KEY, v); } catch (e) {} }
  // Can this device draw 3D? A throwaway WebGL context, released at once. (Tests set window.__smWebGL.)
  function webgl() {
    if (st.gl != null) return st.gl;
    if (typeof window.__smWebGL === 'boolean') return (st.gl = window.__smWebGL);
    let ok = false;
    try { const c = document.createElement('canvas'), g = c.getContext('webgl') || c.getContext('experimental-webgl'); ok = !!g;
      if (g) { const x = g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } } catch (e) { ok = false; }
    return (st.gl = ok);
  }
  function arrivedBack() {
    try { const n = performance.getEntriesByType && performance.getEntriesByType('navigation')[0]; if (n && n.type === 'back_forward') return true; } catch (e) {}
    try { return !!(performance.navigation && performance.navigation.type === 2); } catch (e) { return false; }
  }
  function from3d() { try { const r = document.referrer && new URL(document.referrer); return !!r && r.origin === location.origin && /\/sitemap\/3d\.html$/.test(r.pathname); } catch (e) { return false; } }
  function chooseView(qs) {
    const site = S.currentSite(), k = kindOf(site), ms = (site && site.machines) || [];
    const placed = k ? ms.filter(m => C.placed(m, k)).length : 0;
    const deepM = st.deep && S.machine(st.deep);
    const o = { kind: k, placed, pref: prefGet(), flat: qs.has('flat'), back: arrivedBack(), from3d: from3d(), deepUnplaced: !!(deepM && k && !C.placed(deepM, k)) };
    o.webgl = k && placed ? webgl() : false;
    const v = C.mapView(o); st.why = v.why; return v;
  }
  // One short line on the flat map when 3D can't open here (no pins, or no 3D on this device); the setup card has its own.
  function renderWhy() {
    let el = $('smWhy'); const k = kindOf(st.site), placed = k ? machines().filter(m => C.placed(m, k)).length : 0;
    if (k && placed && st.gl === undefined) webgl();
    const why = !k ? '' : !placed ? 'nopins' : st.gl === false ? 'nogl' : '';
    if (!why || st.whyClosed === why || st.edit || st.placing) { if (el) el.hidden = true; return; }
    if (!el) { el = document.createElement('p'); el.id = 'smWhy'; el.className = 'sm-why'; el.setAttribute('role', 'status'); $('stage').append(el); }
    el.innerHTML = `<span>${esc(C.VIEW_WHY[why])}</span><button type="button" class="sm-why-x" aria-label="Hide this note">&times;</button>`;
    el.querySelector('button').onclick = () => { st.whyClosed = why; el.hidden = true; };
    el.hidden = false;
  }

  // Exposed for tests and for other pages that want to reuse the logic.
  window.AceSiteMap = { state: st, render, refresh, importFile, exportMap, focusMachine, placeAt, setEdit, setFilter, machineSheet, startWalk, undo };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
