/* Ace Reliability: move one site between devices without a server (JJ, Dec 28: "i dont need the data shared across devices
 * just the site map and machines"; "im fine with having a file to transfer. i just need that to be simple.").
 *
 *  - Site link (no readings): the site, its machines, spots, the aerial map view and every pin, in the part of the address after
 *    the # (never sent to the web server). Opening a newer link moves pins and adds machines; it never removes or renames anything.
 *  - Site file (with readings): one site as a JSON file (schema ace-sitefile/1): machines, spots with their readings and history,
 *    the map (with its picture), pins, PM routes and history. Opening it shows what it adds first. Opening it twice adds nothing twice.
 *    Vibration recordings are not in it (Settings, Download the data, keeps those).
 *  - Pins: each machine's m.map (lat/lon on the aerial photo, x/y from 0 to 1 on a site picture; at and pat are when each was placed).
 *    A pin this device lacks always comes in; one placed later on the other device moves the one here. A site with the same name
 *    (set up on each device by hand) takes the file's pins and readings, and machines with the same name are matched too.
 *    A file or link with no pins at all says so ("This file has no pin positions; place them on the map").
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
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const NO_PINS = 'This file has no pin positions; place them on the map.';
  const NO_PINS_LINK = 'This link has no pin positions; place them on the map.';
  // One machine's pin from the other device (AceStore.mergePin): a pin this device lacks comes in; one placed later there moves it here.
  const mergePin = (cur, inc) => S().mergePin ? S().mergePin(cur, inc) : (cur == null && isObj(inc) ? { map: inc, added: pinOf({ map: inc }) ? 1 : 0, moved: 0 } : { map: cur, added: 0, moved: 0 });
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
    // Its site scan (app/sitemap/scan.js, kept per site id on this phone) moves with it too.
    for (const k of ['', ':meta']) { try { const v = await s.blobs.get('scan:' + site.id + k); if (v) { await s.blobs.put('scan:' + nid + k, v); s.blobs.del('scan:' + site.id + k).catch(() => {}); } } catch (e) { /* no scan */ } }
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
      if (okLat(p.la) && okLon(p.lo) && (!hasLL || newer) && (cur.lat !== p.la || cur.lon !== p.lo)) { nx.lat = p.la; nx.lon = p.lo; if (at) nx.at = at; else delete nx.at; ch = true; }
      if (num(p.x) != null && num(p.y) != null && (!hasXY || newer) && (cur.x !== p.x || cur.y !== p.y)) { nx.x = p.x; nx.y = p.y; if (at) nx.pat = at; else delete nx.pat; ch = true; }
      if (ch) { m.map = nx; pins++; }
    });
    // A site picture is too big for a link: the pins wait on this device until the picture is added (the Site map asks for it).
    let note = '';
    if (lm && lm.k === 'p' && !isObj(site.map)) { site.map = { kind: 'picture' }; mapSet = true; note = 'The site picture is not in links. Add it on the Site map, or open the site file from the other device.'; }
    // An older link, or one made before any pin was placed: say so, instead of a map with no pins and no word why.
    const js = (Array.isArray(j && j.machines) ? j.machines : []).filter(isObj);
    if (js.length && !js.some(x => isObj(x.pin)) && !(site.machines || []).some(m => pinOf(m))) note = NO_PINS_LINK;
    if (newer) site.linkAt = at;
    return { pins, mapSet, note };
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
  // Which site on this device the file belongs to: the same id, except a "main" that is clearly another site. When no site here
  // has that id, the one site with the same name (a site set up on each device by hand, or from a setup link): its pins and
  // readings land on the site that is already in use here, not on a second copy of it.
  function target(inc) {
    const s = S(), here = s.site(inc.id);
    if (here && !(inc.id === 'main' && (here.name || '') !== (inc.name || ''))) return { site: here, byName: false };
    const nm = norm(inc.name); if (!nm) return { site: null, byName: false };
    const same = s.sites().filter(x => x && !x.demo && x !== here && norm(x.name) === nm);
    return same.length === 1 ? { site: same[0], byName: true } : { site: null, byName: false };
  }
  // The file's machines paired with this device's: by id, then by name (only when the name is unique on both sides and the tags
  // don't disagree), so the same machine made on two devices gets one pin, not a twin.
  function pairUp(site, list) {
    const out = new Map(), used = new Set(), locals = (site && Array.isArray(site.machines) ? site.machines : []).filter(isObj), key = m => norm(m.name);
    list.forEach(im => { const m = locals.find(x => x.id === im.id); if (m) { out.set(im, m); used.add(m); } });
    list.forEach(im => {
      const k = key(im); if (out.has(im) || !k || list.filter(x => key(x) === k).length !== 1) return;
      const c = locals.filter(x => key(x) === k); if (c.length !== 1 || used.has(c[0])) return;
      if (c[0].tag && im.tag && norm(c[0].tag) !== norm(im.tag)) return;
      out.set(im, c[0]); used.add(c[0]);
    });
    return out;
  }
  // What a file would add to this device, without changing anything.
  function preview(obj) {
    const inc = obj && obj.site;
    if (!obj || obj.schema !== SCHEMA || !isObj(inc) || !Array.isArray(inc.machines)) throw new Error("That isn't a site file.");
    const t = target(inc), here = t.site, list = inc.machines.filter(isObj), pairs = here ? pairUp(here, list) : new Map();
    const res = { name: inc.name || 'Site', newSite: !here, byName: t.byName, here: here ? (S().siteLabel ? S().siteLabel(here) : here.name) : '', machines: 0, readings: 0, routes: 0,
      pins: 0, moved: 0, filePins: 0, noPins: false, map: false, picture: !!obj.mapPicture };
    list.forEach(im => {
      if (pinOf(im)) res.filePins++;
      const m = pairs.get(im);
      if (!m) { res.machines++; res.readings += (Array.isArray(im.log) ? im.log : []).filter(isObj).length; if (pinOf(im)) res.pins++; return; }
      const seen = new Set((m.log || []).map(logKey)); res.readings += (Array.isArray(im.log) ? im.log : []).filter(e => isObj(e) && !seen.has(logKey(e))).length;
      if (isObj(im.map)) { const r = mergePin(m.map, im.map); res.pins += r.added; res.moved += r.moved; }
    });
    (inc.routes || []).forEach(r => { if (isObj(r) && !(here && (here.routes || []).some(x => x.id === r.id))) res.routes++; });
    res.map = !!(inc.map && (!here || !here.map));
    // A file made before any pin was placed (or by an older app): say so, rather than show a map with no pins and no word why.
    res.noPins = list.length > 0 && !res.filePins && !(here && (here.machines || []).some(m => pinOf(m)));
    return res;
  }
  // Spots by id, then by name (a twin made on the other device). Returns the file's spot ids that became one of this machine's.
  function mergeSpots(m, im) {
    const ids = new Map();
    if (!Array.isArray(im.spots)) return ids;
    if (!Array.isArray(m.spots)) m.spots = [];
    const inc = im.spots.filter(isObj);
    inc.forEach(is => {
      let x = m.spots.find(y => y && y.id === is.id);
      if (!x && m.id !== im.id && norm(is.name)) { const c = m.spots.filter(y => y && norm(y.name) === norm(is.name)); if (c.length === 1 && inc.filter(z => norm(z.name) === norm(is.name)).length === 1) { x = c[0]; ids.set(is.id, x.id); } }
      if (!x) { m.spots.push(is); return; }
      const hs = new Map(); (Array.isArray(x.hist) ? x.hist : []).concat(Array.isArray(is.hist) ? is.hist : []).filter(isObj).forEach(h => { if (!hs.has(histKey(h))) hs.set(histKey(h), h); });
      if (hs.size) x.hist = [...hs.values()].sort((a, b) => (a.t || 0) - (b.t || 0)).slice(-60);
      if (isObj(is.last) && (!isObj(x.last) || (num(is.last.t) || 0) > (num(x.last.t) || 0))) x.last = is.last;
      Object.keys(is).forEach(k => { if (k !== 'hist' && k !== 'last' && k !== 'id' && x[k] == null) x[k] = is[k]; });
    });
    return ids;
  }
  // Brings the file in. Nothing on this device is removed; what it lacks is added, and a pin placed later on the other device
  // moves here. Returns the preview's counts.
  async function apply(obj) {
    const s = S(), counts = preview(obj), d = s.get();
    const inc = clone(obj.site);
    inc.machines = (inc.machines || []).filter(isObj);
    inc.machines.forEach(m => { if (!Array.isArray(m.log)) m.log = []; m.log = m.log.filter(e => isObj(e) && num(e.t) != null); });
    let site = target(inc).site;
    if (!site) {
      if (s.site(inc.id)) inc.id = s.uid();   // a different "main": keep both
      const empty = d.sites.length === 1 && d.sites[0].id === 'main' && !d.sites[0].machines.length && !d.sites[0].name;
      if (empty && inc.id !== 'main') d.sites = [];
      d.sites.push(inc); site = inc;
    } else {
      Object.keys(inc).forEach(k => { if (k !== 'machines' && k !== 'routes' && site[k] == null) site[k] = inc[k]; });
      const pairs = pairUp(site, inc.machines), idMap = {};
      inc.machines.forEach(im => {
        const m = pairs.get(im);
        if (!m) { site.machines.push(im); return; }
        idMap[im.id] = m.id;
        Object.keys(im).forEach(k => { if (k !== 'log' && k !== 'spots' && k !== 'map' && k !== 'id' && m[k] == null) m[k] = im[k]; });
        if (isObj(im.map)) m.map = mergePin(m.map, im.map).map;
        const spotIds = mergeSpots(m, im);
        if (!Array.isArray(m.log)) m.log = [];
        const seen = new Set(m.log.map(logKey));
        im.log.forEach(e => {
          if (seen.has(logKey(e))) return;
          if (spotIds.size && isObj(e.data) && spotIds.has(e.data.spot)) e = Object.assign({}, e, { data: Object.assign({}, e.data, { spot: spotIds.get(e.data.spot) }) });
          m.log.push(e); seen.add(logKey(e));
        });
        m.log.sort((a, b) => a.t - b.t);
      });
      if (Array.isArray(inc.routes)) {
        site.routes = Array.isArray(site.routes) ? site.routes : [];
        inc.routes.forEach(r => { if (!isObj(r) || site.routes.some(x => x.id === r.id)) return;
          if (Array.isArray(r.items)) r.items.forEach(it => { if (isObj(it) && idMap[it.machineId]) it.machineId = idMap[it.machineId]; });
          site.routes.push(r); });
      }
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
    const nothing = !bits.length && !p.moved, into = p.newSite ? 'this device' : p.byName ? p.here : p.name;
    const moves = p.moved ? ` It moves ${plural(p.moved, 'map pin')} to where ${p.moved === 1 ? 'it was' : 'they were'} placed later on the other device.` : '';
    const where = p.byName ? ` It goes into ${p.here}, the site here with the same name.` : '';
    const say = (nothing ? `Everything in this file for ${p.name} is already on this device.` : (bits.length ? `This adds ${bits.join(', ')} to ${into}.` : '') + moves + where + ` Nothing here is removed${p.moved ? '' : ' or changed'}.`).trim()
      + (p.noPins ? ' ' + NO_PINS : '');
    if (ui && ui.confirm) {
      if (nothing) { ui.toast(say, p.noPins ? 7000 : 4500); return p; }
      if (!await ui.confirm('Open site file?', say + ' Vibration recordings are not in site files.', 'Add')) return null;
    } else if (nothing) return p;
    const r = await apply(j);
    if (ui) ui.toast(`Added to ${into === 'this device' ? p.name : into}.` + (p.noPins ? ' ' + NO_PINS : p.pins + p.moved ? ` ${plural(p.pins + p.moved, 'pin')} on the map.` : ''), p.noPins ? 7000 : 3500);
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

  root.AceSiteFile = { SCHEMA, NO_PINS, NO_PINS_LINK, ownId, link, linkData, applyLinkMap, linkHash, build, preview, apply, send, open, pick, dropZone, parse };
})(typeof window !== 'undefined' ? window : globalThis);
