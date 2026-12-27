/* The PM route walk shows one step of a machine at a time (spot, meter, checks, status: app/route/route.js renderWalk).
 * The route tests were written when every control sat on one long card. This finder keeps their selectors: when a selector that
 * belongs to one step isn't on screen, it taps the rail (or the step's own link) to that step first, as a tech would, then looks
 * again. Only walk hooks are mapped; anything else (sheets, toasts, other pages) is looked up as it is. It never moves while a
 * recording runs.
 *   stepFind(w, sel)  -> Element | null
 *   startWalk(w)      taps Start route, and fills the start sheet when one opens (no name saved on this phone)
 */
'use strict';
const STEP_OF = [
  [/data-act="status"|data-act="next"|\.rt-bar \[data-act="review"\]|\[data-hint\]|#rtNc|\[data-nc\]|#rtNotes|#rtAction|data-act="photo"|\[data-thumbs\]|data-act="record-it"/, 'status'],
  [/data-rd=|data-act="pf"|\.rt-readings|data-last=/, 'checks'],
  [/#rtMeter|for="rtMeter|\.rt-meter|data-side|data-act="meter-save"/, 'meter'],
  [/data-act="rec10"/, 'spot'],
  [/\.rt-vib|data-act="vib"\]|data-act="nc-ask"|data-act="meter-only"/, 'reading'],
  [/data-act="prev"/, 'first'],
  [/\.rt-mrow|\.rt-cond/, 'about']
];
const ev = (w, el) => { if (el) el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); return !!el; };
function stepFind(w, sel) {
  // A sheet that just closed can still be fading out as ace-motion's ghost copy (.mo-ghost): never look inside it.
  const d = w.document, here = () => { if (typeof sel !== 'string') return null; for (const e of d.querySelectorAll(sel)) if (!e.closest('.mo-ghost')) return e; return null; };
  if (typeof sel !== 'string') return d.querySelector(sel);
  let e = here(); if (e) return e;
  const mach = d.querySelector('.rt-machine'); if (!mach || d.querySelector('.rt-step.is-rec')) return null;
  const want = (STEP_OF.find(([re]) => re.test(sel)) || [])[1]; if (!want) return null;
  const R = w.AceRoute && w.AceRoute.st, step = () => (d.querySelector('.rt-machine') || { dataset: {} }).dataset.step;
  const spotPill = () => d.querySelector(`.rt-rail .rt-spot[data-spot="${R && R.spot}"]`) || d.querySelector('.rt-rail .rt-spot');
  if (want === 'status') ev(w, d.querySelector('.rt-rail [data-step="status"]'));
  else if (want === 'checks') { ev(w, d.querySelector('.rt-rail [data-step="checks"]')); if (!here()) ev(w, d.querySelector('.rt-rail [data-step="status"]')); }
  else if (want === 'first') ev(w, d.querySelector('.rt-rail .rt-pill'));
  else if (want === 'about') {
    // the machine's Edit / Add HP: on arrival and on Status; on a spot's result, the Add HP on the reading
    if (step() === 'meter' && /edit-machine/.test(sel) && d.querySelector('.rt-vib [data-act="edit-machine"]')) return d.querySelector('.rt-vib [data-act="edit-machine"]');
    ev(w, d.querySelector('.rt-rail [data-step="status"]'));
  }
  else if (want === 'reading') { if (step() === 'status' || step() === 'checks') ev(w, spotPill()); if (!here() && step() === 'spot' && /data-act/.test(sel)) ev(w, d.querySelector('.rt-bar [data-act="more"]')); }   // WAV file, not running and meter only are under More
  else if (want === 'meter') {
    if (step() === 'status' || step() === 'checks') ev(w, spotPill());
    if (!here() && step() === 'spot') { ev(w, d.querySelector('.rt-bar [data-act="more"]')); ev(w, [...d.querySelectorAll('.ace-sheet [data-act="meter-only"]')].find(e => !e.closest('.mo-ghost'))); }
    if (!here() && step() === 'meter') ev(w, d.querySelector('.rt-machine [data-act="meter-open"]'));   // the keypad opens only when asked for
  } else if (want === 'spot') {
    // Record 10 s: on a spot's result step it moves on to the next spot with no reading (Skip), or records this one again.
    if (step() === 'status' || step() === 'checks') ev(w, spotPill());
    if (!here() && step() === 'meter') {
      // Right after a reading there (the walk waiting for its meter) and with a spot left, that is Skip; otherwise this spot again
      // (Record on a spot with only a meter value, Record again on a recorded one).
      const skip = d.querySelector('.rt-bar [data-act="meter-save"]'), sub = (d.querySelector('.rt-bar [data-act="meter-save"]') || { dataset: {} }).dataset.next || '';
      const after = R && R.after && R.after.spotId === R.spot;
      if (after && skip && !/Next: (checks|status)$/.test(sub)) ev(w, skip);
      else return d.querySelector('.rt-machine [data-act="rec-again"]');
    }
  }
  return here();
}
function startWalk(w) {
  const d = w.document;
  ev(w, d.querySelector('[data-act="start"]'));
  const f = [...d.querySelectorAll('.ace-sheet form')].find(e => !e.closest('.mo-ghost'));
  if (f) f.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
}
module.exports = { stepFind, startWalk };
