/* Ace Reliability: the early bearing check and the running speed, in plain words (window.AceBearing). Plain script, works offline.
 *
 * A vibration reading's grade is its velocity level and nothing else. Beside it, Build 3.3 keeps an early bearing check (from the
 * envelope of the 2 to 8 kHz band: a family of evenly spaced impact lines that are not whole multiples of running speed) and the
 * running speed found in the recording. Readings saved before Build 3.3 get both from their own saved recording (enrich), once;
 * nothing new is measured and the recording itself is only read.
 *
 *   AceBearing.say(b, level)       -> plain words for a log entry's data.bearing, or '' when there is nothing to say
 *   AceBearing.machineSay(m)       -> [{ spot, spotName, text }]: a machine's finds, a family shared by two spots named once
 *   AceBearing.short(b)            -> 'Bearing check' when found, else ''
 *   AceBearing.speedSay(d)         -> plain words for the running speed a reading used (found, typed, unclear), or ''
 *   AceBearing.flags(m)            -> [{ spot, spotName, t, b }] latest sensor reading per spot (check or route) whose bearing check found a pattern
 *   AceBearing.todo(sites)         -> readings with a recording and no bearing check yet: [{ m, e, key }]
 *   AceBearing.enrich(sites, get, onStep) -> Promise<n>: fills data.bearing and data.speed from each recording; get(key) -> blob
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.AceBearing = factory(root);
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const V = () => root.AceVib;
  const isObj = o => o && typeof o === 'object';
  const r1 = v => Math.round(v * 10) / 10;
  const ms = f => (f > 0 ? (1000 / f >= 10 ? Math.round(1000 / f) : r1(1000 / f)) : null);

  // level: the reading's own grade (1 to 5). "The vibration level doesn't show it yet" is said only on GOOD or OKAY.
  function say(b, level) {
    if (!isObj(b) || !b.found || !(b.top > 0)) return '';
    const hz = Math.round(b.top), every = ms(b.top), ord = b.order >= 1 ? `, ${r1(b.order)} times running speed` : '';
    return `Possible bearing problem (early check): repeating impacts about every ${every} ms (${hz} Hz${ord}), the pattern a damaged bearing makes.` +
      (level >= 1 && level <= 2 ? " The vibration level doesn't show it yet." : '') + ' Have Ace check this bearing.';
  }
  // Two finds share a family when one's lines sit on whole multiples of the other's (136.4 Hz is 4 times 34.1 Hz).
  function sameFamily(a, b) {
    const f = [a.top, a.f0, b.top, b.f0].map(Number); if (!(f[0] > 0 && f[2] > 0)) return false;
    return [[f[0], f[2]], [f[0], f[3]], [f[1], f[2]], [f[1], f[3]]].some(([x, y]) => { if (!(x > 0 && y > 0)) return false; const r = Math.max(x, y) / Math.min(x, y), k = Math.round(r);
      return k >= 1 && k <= 8 && Math.abs(r - k) < 0.012 * k; });
  }
  // A machine's finds, one sentence each: the strongest spot of a shared family is named as the likely source, the others as the
  // same pattern, weaker. [{ spot, spotName, text }]
  function machineSay(m) {
    const F = flags(m).slice().sort((a, b) => (Number(b.b.prom) || 0) - (Number(a.b.prom) || 0)), out = [], done = new Set();
    F.forEach(f => {
      if (done.has(f)) return; done.add(f);
      const kin = F.filter(g => !done.has(g) && sameFamily(f.b, g.b));
      out.push({ spot: f.spot, spotName: f.spotName, text: say(f.b, f.level) + (kin.length ? ' This spot shows it most clearly, so it is the likely source.' : '') });
      kin.forEach(g => { done.add(g); out.push({ spot: g.spot, spotName: g.spotName, text: `The same impact pattern as ${f.spotName}, weaker here, so it likely comes from the ${f.spotName} bearing. Early check, not part of the grade.` }); });
    });
    return out;
  }
  const short = b => (isObj(b) && b.found ? 'Bearing check' : '');
  function speedSay(d) {
    if (!isObj(d)) return '';
    const sp = isObj(d.speed) ? d.speed : null, np = Number(d.nameplateRpm) || Number(d.rpm) || null;
    if (d.rpmSource === 'typed' && sp && sp.hz) return `Running speed ${r1(sp.hz)} Hz (${Math.round(sp.hz * 60)} RPM), as typed.`;
    if (sp && sp.how === 'found' && sp.hz) return `Running speed found in the recording: ${r1(sp.hz)} Hz (${Math.round(sp.hz * 60)} RPM)` + (np && d.rpmSource !== 'reading' && Number(d.nameplateRpm) ? `; nameplate ${Math.round(Number(d.nameplateRpm))} RPM.` : '.');
    if (sp && sp.how === 'unclear') return 'Running speed not clear from the recording, so it was not guessed.';
    return '';
  }
  // The latest sensor reading of each spot (vibration check log lines), with its bearing check.
  // Vibration check lines and PM route lines (one per spot point) both count; the latest at each spot wins.
  function latestBySpot(m) {
    const out = {}, put = (id, x) => { if (!out[id] || (x.t || 0) >= (out[id].t || 0)) out[id] = x; };
    (isObj(m) && Array.isArray(m.log) ? m.log : []).forEach(e => {
      if (!isObj(e) || !isObj(e.data)) return;
      if (e.tool === 'vib' && !e.data.summary && e.data.mode !== 'mic') put(e.data.spot || 'main', { t: e.t, spot: e.data.spot || 'main', spotName: e.data.spotName || '', b: e.data.bearing, level: e.level, e });
      if (e.tool === 'route' && e.data.vib) {
        if (Array.isArray(e.data.points)) e.data.points.forEach(p => { if (isObj(p)) put(p.spotId || 'main', { t: e.t, spot: p.spotId || 'main', spotName: p.spot || '', b: p.bearing, level: p.level5, e }); });
        else put('main', { t: e.t, spot: 'main', spotName: '', b: e.data.bearing, level: e.level, e });
      }
    });
    // A spot's own history point that carries its own check (the sample plant keeps its readings as round summaries).
    (isObj(m) && Array.isArray(m.spots) ? m.spots : []).forEach(sp => { if (!isObj(sp) || !Array.isArray(sp.hist)) return;
      const h = sp.hist.filter(x => isObj(x) && x.mode !== 'mic').sort((a, b) => (a.t || 0) - (b.t || 0)).pop();
      if (h && h.bearing !== undefined && (!out[sp.id] || (h.t || 0) > (out[sp.id].t || 0) || out[sp.id].b === undefined)) out[sp.id] = { t: h.t, spot: sp.id, spotName: sp.name || '', b: h.bearing, level: h.level };
    });
    return Object.values(out);
  }
  const flags = m => latestBySpot(m).filter(x => isObj(x.b) && x.b.found).map(x => ({ spot: x.spot, spotName: x.spotName || 'Motor', t: x.t, b: x.b, level: Number(x.level) || 0 }));

  // Readings with a saved recording that have no bearing check yet (taken before Build 3.3). Only graded or gradable sensor lines.
  function todo(sites) {
    const out = [];
    (Array.isArray(sites) ? sites : []).forEach(s => (isObj(s) && Array.isArray(s.machines) ? s.machines : []).forEach(m => {
      (Array.isArray(m.log) ? m.log : []).forEach(e => {
        if (!isObj(e) || e.tool !== 'vib' || !isObj(e.data) || e.data.summary) return;
        const d = e.data;
        if (d.mode === 'mic' || (d.unit && d.unit !== 'in/s') || d.bearing !== undefined || typeof d.wav !== 'string' || !d.wav) return;
        if (d.strong || d.ungraded === 'clip' || (isObj(d.input) && Number(d.input.clip) > 0.0005)) return;   // cut off at the top: the cutting makes its own sharp edges
        out.push({ m, e, key: d.wav });
      });
      // The latest point of each spot with a recording that no history line points at (the sample plant's readings).
      (Array.isArray(m.spots) ? m.spots : []).forEach(sp => { if (!isObj(sp) || !Array.isArray(sp.hist)) return;
        const h = sp.hist.filter(x => isObj(x) && x.mode !== 'mic').sort((a, b) => (a.t || 0) - (b.t || 0)).pop();
        if (!h || h.ungraded || h.bearing !== undefined || typeof h.wav !== 'string' || !h.wav || (m.log || []).some(e => isObj(e) && isObj(e.data) && e.data.wav === h.wav)) return;
        out.push({ m, e: { t: h.t, data: { wav: h.wav, spot: sp.id, spotName: sp.name, fsG: h.fsG, rpm: h.rpm }, point: h }, key: h.wav });
      });
    }));
    return out;
  }
  function toBuf(v) {
    if (!v) return Promise.resolve(null);
    if (Object.prototype.toString.call(v) === '[object ArrayBuffer]') return Promise.resolve(v);
    if (ArrayBuffer.isView(v)) return Promise.resolve(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
    const B = typeof Blob !== 'undefined' ? Blob : null, blob = B && v instanceof B ? v : B && v && v.blob instanceof B ? v.blob : null;
    if (blob) return blob.arrayBuffer ? blob.arrayBuffer() : new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsArrayBuffer(blob); });
    return Promise.resolve(null);
  }
  // One reading: read its recording (never written), find the running speed and the bearing check, keep them on the log line.
  async function one(m, e, get) {
    const d = e.data, A = V();
    let buf = await toBuf(await get(d.wav));
    if (!buf) { if (e.point) e.point.bearing = null; else d.bearing = null; return false; }   // no recording on this phone: checked, nothing to say (null, not undefined, so it is not tried again)
    const w = A.parseWav(buf), meta = (() => { try { return A.readMeta(buf) || {}; } catch (er) { return {}; } })(); buf = null;
    if (!w || !(w.sr > 0) || w.x.length < w.sr) { if (e.point) e.point.bearing = null; else d.bearing = null; return false; }
    const fsG = Number(d.fsG) > 0 ? Number(d.fsG) : Number(meta.fsG) > 0 ? Number(meta.fsG) : 115.6;
    const spot = (Array.isArray(m.spots) ? m.spots : []).find(x => x && x.id === d.spot) || { name: d.spotName || '' };
    const shaft = A.shaftOf(m, spot), typed = A.typedRpmOf(m, spot), np = Number(m.rpm) > 0 && shaft !== 'driven' ? Number(m.rpm) : null;
    let sp = null;
    if (typed) sp = { hz: Math.round(typed / 60 * 100) / 100, how: 'typed' };
    else sp = A.findSpeed(w.x, w.sr, { nameplateHz: np ? np / 60 : null });
    const b = A.bearingCheck(w.x, w.sr, fsG, sp && sp.hz);
    const keep = { v: 1, found: !!b.found, ...(b.f0 ? { f0: b.f0, top: b.top, n: (b.lines || []).length, prom: b.topP } : {}), ...(b.order ? { order: b.order } : {}), g: b.g, from: 'recording' };
    if (e.point) { e.point.bearing = keep; e.point.speed = { hz: sp.hz, how: sp.how }; return true; }
    d.bearing = { v: 1, found: !!b.found, ...(b.f0 ? { f0: b.f0, top: b.top, n: (b.lines || []).length, prom: b.topP } : {}), ...(b.order ? { order: b.order } : {}), g: b.g, from: 'recording' };
    if (!isObj(d.speed)) { d.speed = { hz: sp.hz, how: sp.how }; if (np && sp.how !== 'agrees' && !d.nameplateRpm) d.nameplateRpm = np; }
    return true;
  }
  // Every reading still to check, one at a time (a phone's memory), saving as it goes. onStep(i, n) for a progress line.
  async function enrich(sites, get, onStep, save) {
    const list = todo(sites); let n = 0;
    for (let i = 0; i < list.length; i++) {
      if (onStep) try { onStep(i + 1, list.length); } catch (er) { /* only a progress line */ }
      try { if (await one(list[i].m, list[i].e, get)) n++; } catch (er) { /* left to try again next time */ }
      await new Promise(r => setTimeout(r, 0));
    }
    if (list.length && save) try { save(); } catch (er) { /* the next visit tries again */ }
    return n;
  }
  return { say, short, speedSay, flags, machineSay, sameFamily, latestBySpot, todo, enrich, one };
});
