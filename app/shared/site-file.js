/* Ace Reliability: move one site between devices without a server (JJ, Dec 28: "i dont need the data shared across devices
 * just the site map and machines"; "im fine with having a file to transfer. i just need that to be simple.").
 *
 *  - Site link (no readings): the site, its machines, spots, the aerial map view and every pin, in the part of the address after
 *    the # (never sent to the web server). Opening a newer link moves pins and adds machines; it never removes or renames anything.
 *  - Site file (with readings): one site as a JSON file (schema ace-sitefile/1): machines, spots with their readings and history,
 *    the map (with its picture), pins, PM routes and history. Opening it shows what it adds first. Opening it twice adds nothing twice.
 *    Vibration recordings are not in it (Settings, Download the data, keeps those).
 * Needs AceStore (store.js). AceUI (shell.js) for the sheets, when there is one.
 */
(function (root) {
  'use strict';
  const S = () => root.AceStore, UI = () => root.AceUI;
  const SCHEMA = 'ace-sitefile/1';
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const clone = x => JSON.parse(JSON.stringify(x == null ? null : x, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype') ? undefined : v));
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  const r6 = v => Math.round(v * 1e6) / 1e6;
  const okLat = v => num(v) != null && Math.abs(v) <= 90, okLon = v => num(v) != null && Math.abs(v) <= 180;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  // Where the app lives (this file is app/shared/site-file.js), so a link works from any page.
  const HERE = (root.document && root.document.currentScript && root.document.currentScript.src) || '';
  const appUrl = p => { try { return new URL('../' + p, HERE || root.location.href).href; } catch (e) { return p; } };

  // A site that is still the first one ("main") gets its own id before it leaves this device, so two devices never mix
  // two different "main" sites. Its map picture moves with it.
  async function ownId(site) {
    const s = S(), d = s.get();
    if (!site || site.id !== 'main') return site;
    const nid = s.uid(), old = 'map:' + site.id;
    if (site.map && !site.map.blob) { try { const b = await s.blobs.get(old); if (b) { await s.blobs.put('map:' + nid, b); s.blobs.del(old).catch(() => {}); } } catch (e) { /* no picture */ } }
    site.id = nid; if (d.current && d.current.site === 'main') d.current.site = nid; s.save();
    return site;
  }

  // ---------------------------------------------------------------- link
  const b64e = str => btoa(String.fromCharCode(...new TextEncoder().encode(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hpOf = v => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return n > 0 && n < 100000 ? Math.round(n * 100) / 100 : null; };
  function pinOf(m) {
    const p = m && m.map; if (!isObj(p)) return null; const o = {};
    if (okLat(p.lat) && okLon(p.lon)) { o.la = r6(p.lat); o.lo = r6(p.lon); }
    if (num(p.x) != null && num(p.y) != null && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) { o.x = Math.round(p.x * 1e5) / 1e5; o.y = Math.round(p.y * 1e5) / 1e5; }
    return Object.keys(o).length ? o : null;
  }
  function linkData(site, mail) {
    const mp = site.map, j = { v: 2, at: Date.now(), id: site.id, name: site.name, machines: (site.machines || []).map(m => {
      const o = { id: m.id, name: m.name, type: m.type || 'motor', rpm: m.rpm || null };
      const hp = hpOf(m.hp); if (hp) o.hp = hp; if (m.tag) o.tag = String(m.tag); if (m.loc) o.loc = String(m.loc).slice(0, 80);
      o.spots = (Array.isArray(m.spots) ? m.spots : []).map(x => ({ id: x.id, name: x.name, ...(/^[HVA]$/.test(x.dir || '') ? { dir: x.dir } : {}), ...(/^(magnet|stud|hand)$/.test(x.mount || '') ? { mount: x.mount } : {}) }));
      const p = pinOf(m); if (p) o.pin = p;
      return o; }) };
    if (mail) j.mail = mail;
    // The aerial map's place and zoom travel in the link. A picture map is too big for a link: the site file carries it.
    if (isObj(mp) && mp.kind === 'aerial' && okLat(mp.lat) && okLon(mp.lon)) j.map = { k: 'a', la: r6(mp.lat), lo: r6(mp.lon), z: Math.round(num(mp.zoom) || 18) };
    else if (isObj(mp) && mp.kind) j.map = { k: 'p' };
    return j;
  }
  function link(site, mail) { return appUrl('vibration/') + '#site=' + b64e(JSON.stringify(linkData(site, mail))); }
  // The map and pins of a link, put on a site the link has just added or updated (called by the vibration page's link import).
  // A newer link than the one opened before moves pins and sets the aerial view; an old one (or one without a map) only fills gaps.
  function applyLinkMap(site, j) {
    const at = num(j && j.at) || 0, newer = at > (num(site.linkAt) || 0);
    let pins = 0, mapSet = false;
    const lm = isObj(j && j.map) ? j.map : null;
    if (lm && lm.k === 'a' && okLat(lm.la) && okLon(lm.lo)) {
      const mine = isObj(site.map) ? site.map : null;
      if (!mine || (newer && mine.kind === 'aerial')) { site.map = Object.assign({}, mine || {}, { kind: 'aerial', lat: lm.la, lon: lm.lo, zoom: Math.max(3, Math.min(20, Math.round(num(lm.z) || 18))) }); mapSet = true; }
    }
    (Array.isArray(j && j.machines) ? j.machines : []).forEach(jm => {
      if (!isObj(jm) || !isObj(jm.pin)) return;
      const m = (site.machines || []).find(x => x.id === String(jm.id)); if (!m) return;
      const p = jm.pin, cur = isObj(m.map) ? m.map : {}, nx = Object.assign({}, cur); let ch = false;
      const hasLL = okLat(cur.lat) && okLon(cur.lon), hasXY = num(cur.x) != null && num(cur.y) != null;
      if (okLat(p.la) && okLon(p.lo) && (!hasLL || newer) && (cur.lat !== p.la || cur.lon !== p.lo)) { nx.lat = p.la; nx.lon = p.lo; ch = true; }
      if (num(p.x) != null && num(p.y) != null && (!hasXY || newer) && (cur.x !== p.x || cur.y !== p.y)) { nx.x = p.x; nx.y = p.y; ch = true; }
      if (ch) { m.map = nx; pins++; }
    });
    if (newer) site.linkAt = at;
    return { pins, mapSet };
  }
  // Settings' paste box: any text that holds a site link (the whole address, or only the part from #site=).
  function linkHash(text) { const m = String(text || '').match(/[#&]?site=([\w-]{8,})/); return m ? '#site=' + m[1] : ''; }

  // ---------------------------------------------------------------- file
  const blobToDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
  async function build(site) {
    const s = S(); site = await ownId(site);
    const out = { schema: SCHEMA, exported: new Date().toISOString(), app: 'Ace Reliability', site: clone(site) };
    // The map picture, when the site uses one (it lives in the file store, not in the record).
    if (isObj(site.map) && site.map.kind && site.map.kind !== 'aerial') {
      try { const b = await s.blobs.get(site.map.blob || 'map:' + site.id); if (b) out.mapPicture = typeof b === 'string' ? b : await blobToDataURL(b); } catch (e) { /* no picture */ }
    }
    return out;
  }
  const fileName = site => 'ace-site-' + String(S().siteLabel ? S().siteLabel(site) : site.name || 'site').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40) + '-' + new Date().toISOString().slice(0, 10) + '.json';

  const logKey = e => e.t + '|' + e.tool;
  const histKey = h => String(h && h.t) + '|' + String(h && h.mode);
  // What a file would add to this device, without changing anything.
  function preview(obj) {
    const s = S(), inc = obj && obj.site;
    if (!obj || obj.schema !== SCHEMA || !isObj(inc) || !Array.isArray(inc.machines)) throw new Error("That isn't a site file.");
    const here = target(inc), res = { name: inc.name || 'Site', newSite: !here, machines: 0, readings: 0, routes: 0, pins: 0, map: false, picture: !!obj.mapPicture };
    (inc.machines || []).filter(isObj).forEach(im => {
      const m = here && (here.machines || []).find(x => x.id === im.id);
      if (!m) { res.machines++; res.readings += (im.log || []).length; if (pinOf(im)) res.pins++; return; }
      const seen = new Set((m.log || []).map(logKey)); res.readings += (im.log || []).filter(e => isObj(e) && !seen.has(logKey(e))).length;
      if (!pinOf(m) && pinOf(im)) res.pins++;
    });
    (inc.routes || []).forEach(r => { if (isObj(r) && !(here && (here.routes || []).some(x => x.id === r.id))) res.routes++; });
    res.map = !!(inc.map && (!here || !here.map));
    return res;
  }
  // Which site on this device the file belongs to: the same id, except a "main" that is clearly another site.
  function target(inc) {
    const s = S(), here = s.site(inc.id);
    if (!here) return null;
    if (inc.id === 'main' && (here.name || '') !== (inc.name || '')) return null;
    return here;
  }
  function mergeSpots(m, im) {
    if (!Array.isArray(im.spots)) return;
    if (!Array.isArray(m.spots)) m.spots = [];
    im.spots.filter(isObj).forEach(is => {
      const x = m.spots.find(y => y.id === is.id);
      if (!x) { m.spots.push(is); return; }
      const hs = new Map(); (Array.isArray(x.hist) ? x.hist : []).concat(Array.isArray(is.hist) ? is.hist : []).filter(isObj).forEach(h => { if (!hs.has(histKey(h))) hs.set(histKey(h), h); });
      if (hs.size) x.hist = [...hs.values()].sort((a, b) => (a.t || 0) - (b.t || 0)).slice(-60);
      if (isObj(is.last) && (!isObj(x.last) || (num(is.last.t) || 0) > (num(x.last.t) || 0))) x.last = is.last;
      Object.keys(is).forEach(k => { if (k !== 'hist' && k !== 'last' && x[k] == null) x[k] = is[k]; });
    });
  }
  // Brings the file in. Nothing on this device is removed or overwritten; what it lacks is added. Returns the preview's counts.
  async function apply(obj) {
    const s = S(), counts = preview(obj), d = s.get();
    const inc = clone(obj.site);
    inc.machines = (inc.machines || []).filter(isObj);
    inc.machines.forEach(m => { if (!Array.isArray(m.log)) m.log = []; m.log = m.log.filter(e => isObj(e) && num(e.t) != null); });
    let site = target(inc);
    if (!site) {
      if (s.site(inc.id)) inc.id = s.uid();   // a different "main": keep both
      const empty = d.sites.length === 1 && d.sites[0].id === 'main' && !d.sites[0].machines.length && !d.sites[0].name;
      if (empty && inc.id !== 'main') d.sites = [];
      d.sites.push(inc); site = inc;
    } else {
      Object.keys(inc).forEach(k => { if (k !== 'machines' && k !== 'routes' && site[k] == null) site[k] = inc[k]; });
      if (Array.isArray(inc.routes)) { site.routes = Array.isArray(site.routes) ? site.routes : []; inc.routes.forEach(r => { if (isObj(r) && !site.routes.some(x => x.id === r.id)) site.routes.push(r); }); }
      inc.machines.forEach(im => {
        const m = site.machines.find(x => x.id === im.id);
        if (!m) { site.machines.push(im); return; }
        Object.keys(im).forEach(k => { if (k !== 'log' && k !== 'spots' && m[k] == null) m[k] = im[k]; });
        if (!Array.isArray(m.log)) m.log = [];
        const seen = new Set(m.log.map(logKey));
        im.log.forEach(e => { if (!seen.has(logKey(e))) { m.log.push(e); seen.add(logKey(e)); } });
        m.log.sort((a, b) => a.t - b.t);
        mergeSpots(m, im);
      });
    }
    const pic = typeof obj.mapPicture === 'string' && /^data:image\/(png|jpeg|webp);base64,/i.test(obj.mapPicture) ? obj.mapPicture : '';
    if (pic && site.map && site.map.kind !== 'aerial') {
      const key = site.map.blob || 'map:' + site.id;
      try { const have = await s.blobs.get(key); if (!have) await s.blobs.put(key, await (await fetch(pic)).blob()); } catch (e) { /* the record still comes in */ }
    }
    s.save();
    if (s.setCurrentSite) s.setCurrentSite(site.id);
    return Object.assign(counts, { id: site.id });
  }

  // ---------------------------------------------------------------- buttons
  // "Send site file": the phone's own share menu (AirDrop, mail, messages) when it can share files, a download otherwise.
  async function send(site) {
    const s = S(); site = site || s.currentSite();
    const obj = await build(site), name = fileName(site), text = JSON.stringify(obj);
    const file = typeof root.File === 'function' ? new root.File([text], name, { type: 'application/json' }) : null;
    const nav = root.navigator;
    if (file && nav && nav.canShare && nav.share && nav.canShare({ files: [file] })) {
      try { await nav.share({ files: [file], title: 'Ace site: ' + (site.name || 'site') }); return { shared: true, name }; }
      catch (e) { if (e && e.name === 'AbortError') return { shared: false, name }; }
    }
    const a = root.document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name;
    root.document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    if (UI()) UI().toast('Saved ' + name + '. Send it to the other device.', 4500);
    return { shared: false, downloaded: true, name };
  }
  function parse(text) {
    let j; try { j = JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype') ? undefined : v); } catch (e) { return null; }
    return j && j.schema === SCHEMA ? j : null;
  }
  // Shows what the file adds, then adds it on Add. Resolves with the counts, or null.
  async function open(text) {
    const j = typeof text === 'string' ? parse(text) : text, ui = UI();
    if (!j) { if (ui) ui.toast("That isn't a site file. Site files are made with Send site file."); return null; }
    let p; try { p = preview(j); } catch (e) { if (ui) ui.toast(e.message); return null; }
    const bits = [];
    if (p.newSite) bits.push('the site ' + p.name);
    if (p.machines) bits.push(plural(p.machines, 'machine'));
    if (p.readings) bits.push(plural(p.readings, 'reading'));
    if (p.routes) bits.push(plural(p.routes, 'PM route'));
    if (p.pins) bits.push(plural(p.pins, 'map pin'));
    if (p.map) bits.push('the map');
    const nothing = !bits.length;
    const say = nothing ? `Everything in this file for ${p.name} is already on this device.` : `This adds ${bits.join(', ')} to ${p.newSite ? 'this device' : p.name}. Nothing here is removed or changed.`;
    if (ui && ui.confirm) {
      if (nothing) { ui.toast(say, 4500); return p; }
      if (!await ui.confirm('Open site file?', say + ' Vibration recordings are not in site files.', 'Add')) return null;
    } else if (nothing) return p;
    const r = await apply(j);
    if (ui) ui.toast(`Added to ${p.name}.`, 3500);
    return r;
  }
  // "Open site file" button: a file picker that takes the site file.
  function pick() {
    return new Promise(res => {
      const i = root.document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.hidden = true;
      i.onchange = async () => { const f = i.files && i.files[0]; i.remove(); if (!f) return res(null); res(await open(await f.text())); };
      root.document.body.append(i); i.click();
    });
  }
  // Drop a site file anywhere on a page that loads this file.
  function dropZone(after) {
    const doc = root.document; if (!doc || dropZone.on) return; dropZone.on = true;
    const isFile = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    doc.addEventListener('dragover', e => { if (isFile(e)) { e.preventDefault(); doc.body.classList.add('ace-drop'); } });
    doc.addEventListener('dragleave', e => { if (e.target === doc.documentElement || e.target === doc.body) doc.body.classList.remove('ace-drop'); });
    doc.addEventListener('drop', async e => {
      if (!isFile(e)) return; doc.body.classList.remove('ace-drop');
      const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (!f || !/\.json$/i.test(f.name) && f.type !== 'application/json') return;
      e.preventDefault(); const text = await f.text(), j = parse(text);
      if (!j) { if (UI()) UI().toast("That isn't a site file. Site files are made with Send site file."); return; }
      const r = await open(j); if (r && after) after(r);
    });
  }

  root.AceSiteFile = { SCHEMA, ownId, link, linkData, applyLinkMap, linkHash, build, preview, apply, send, open, pick, dropZone, parse };
})(typeof window !== 'undefined' ? window : globalThis);
