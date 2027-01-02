/* Comparing saved data. missing(was, now): what of `was` is no longer in `now`, value for value (extra fields are fine; records match by id,
 * history by time and tool). shape(data): every field a saved record holds, as "sites[].machines[].log[].t: number". */
'use strict';
function missing(was, now, at) {
  at = at || 'data'; const out = [];
  if (Array.isArray(was)) {
    if (!Array.isArray(now)) return [`${at}: list is gone`];
    was.forEach((x, i) => {
      let y = now[i];
      if (x && typeof x === 'object' && x.id != null) y = now.find(z => z && z.id === x.id);
      else if (x && typeof x === 'object' && x.t != null && x.tool) y = now.find(z => z && z.t === x.t && z.tool === x.tool && z.text === x.text);
      out.push(...(y === undefined ? [`${at}[${x && x.id != null ? x.id : i}] is gone`] : missing(x, y, `${at}[${x && x.id != null ? x.id : i}]`)));
    });
  } else if (was && typeof was === 'object') {
    if (!now || typeof now !== 'object') return [`${at}: object is gone`];
    Object.keys(was).forEach(k => { if (k !== 'savedAt' && k !== 'saw') out.push(...missing(was[k], now[k], at + '.' + k)); });
  } else if (was !== now && !(was === undefined)) out.push(`${at}: ${JSON.stringify(was)} became ${JSON.stringify(now)}`);
  return out;
}
// Objects used as lists (keyed by an id, a time or a label someone typed) count as one field.
const KEYED = /(^|\.)(gone|arch|saw|readings|captions|notes|spotR|regraded)$/;
function shape(x, at, out) {
  at = at || ''; out = out || new Map();
  const add = t => { if (!out.has(at)) out.set(at, new Set()); out.get(at).add(t); };
  if (Array.isArray(x)) { add('list'); x.forEach(v => shape(v, at + '[]', out)); }
  else if (x && typeof x === 'object') { if (at) add('record'); Object.keys(x).forEach(k => shape(x[k], KEYED.test(at) ? at + '.*' : (at ? at + '.' : '') + k, out)); }
  else if (x !== null && x !== undefined) add(typeof x);
  return out;
}
module.exports = { missing, shape };
