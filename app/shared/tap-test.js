/* Ace Reliability: the quick tap test (window.AceTapTest, Build 3.5). Plain script, no modules, no dependencies.
 *
 * Why: one channel from the sensor and one channel from anything else (a USB headset, a USB sound card, an input with no name)
 * can't be told apart from the data. Two channels in the sensor's own ratio settle it (AceVib.pickChannel); one channel never does.
 * So the first time a device hands the app a one-channel input that isn't confirmed that way, before its first reading is graded,
 * the tech taps the sensor with a finger. A finger tap on an accelerometer is a short, sharp, broadband spike; room noise, a phone
 * or headset mic hearing a machine, and a steady hum are not. A pass is remembered for that input name on this device.
 *
 *   AceTapTest.known(label, chans)      true when this input (name + channel count) passed a tap test on this device
 *   AceTapTest.remember(label, chans)   keep a pass (localStorage 'ace-input-tap-v1'; a new name asks again)
 *   AceTapTest.detector(sr)             -> { push(chunk), hits, level() }: finds taps in a live signal (see the rule below)
 *   AceTapTest.start({ sr, seed, label, chans }) -> { feed(chunk), done: Promise<'pass'|'fail'|'skip'>, cancel() }
 *       shows the one-step prompt ("Tap the sensor twice with your finger"), listens to every chunk it is fed, and settles:
 *       'pass' (a tap came through; remembered), 'fail' (none within TAP_SECS and the tech chose Skip on "didn't come through"),
 *       or 'skip' (Skip before any tap). It counts time in samples, so it keeps pace with the sound, not the clock.
 *   AceTapTest.RULE                     the numbers below, for the tests
 *
 * Nothing here changes a grade, a limit or the sensor scale: it only decides whether a one-channel reading may be graded at all.
 */
(function (root) {
  'use strict';
  const KEY = 'ace-input-tap-v1';
  // The rule, and why:
  //  - High-pass at 200 Hz (two one-pole stages, 12 dB per octave): running speed and its first harmonics (10 to 120 Hz on the
  //    machines this app grades) and mains hum are pushed down, so a running machine's own vibration doesn't hide the tap. A finger
  //    tap is broadband (a 1 to 3 ms knock rings the sensor's mount in the kHz range), so most of it passes.
  //  - Level in 5 ms frames (rms of the filtered signal). A tap rings for a few ms, so it fills one or two frames.
  //  - Quiet level: the median frame of the half second before (frames inside a burst left out), so earlier taps and the odd click
  //    don't raise it. Floored at 1e-6 of full scale so a dead-silent input isn't "infinitely" quiet.
  //  - A tap: a frame at least 20 dB (10x) over the quiet level and at least MIN_FS of full scale, that falls back under +10 dB within
  //    100 ms. Why 20 dB: broadband noise (a room, a machine heard through a mic) has 5 ms frames that wander only a few dB around
  //    their median (measured on the probe signals: under 8 dB), and a steady hum is flat; a finger tap on the sensor is 25 to 40 dB
  //    over a running machine's high-frequency floor (an accelerometer on a steel housing hears the knock directly, a mic hears it
  //    through the air, much weaker). Why it must fall back fast: a sound that gets loud and stays loud (someone talks, a grinder
  //    starts) is not a tap. A level that stays up for half a second becomes the new quiet level.
  //  - MIN_FS 3e-4 of full scale: about 0.035 g on the sensor's channel A (0.017 g on B). A finger tap is well over that; it keeps a
  //    near-silent input's digital noise from ever counting.
  //  - One tap is enough (the tech is asked for two, so one missed tap doesn't fail it). TAP_SECS: 6 s to tap once the prompt shows
  //    (about 5 s to reach the sensor, plus the buffer's lag). After a pass the reading starts only once the sensor has been quiet for
  //    SETTLE_SECS (the second tap must not land in the recording), at most MAX_SETTLE_SECS.
  const RULE = { HP_HZ: 200, FRAME_S: 0.005, QUIET_S: 0.5, OVER_DB: 20, BACK_DB: 10, SHORT_S: 0.1, MIN_FS: 3e-4, FLOOR: 1e-6,
    TAP_SECS: 6, SETTLE_SECS: 1, MAX_SETTLE_SECS: 3 };
  const keyOf = (label, chans) => String(label || '').trim() + '|' + (Number(chans) || 1);
  const read = () => { try { const o = JSON.parse(root.localStorage.getItem(KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } };
  function known(label, chans) { return !!read()[keyOf(label, chans)]; }
  function remember(label, chans) { try { const o = read(); o[keyOf(label, chans)] = Date.now(); root.localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) { /* no storage: asked again next time */ } }

  function detector(sr) {
    sr = Number(sr) > 0 ? Number(sr) : 48000;
    const F = Math.max(8, Math.round(sr * RULE.FRAME_S)), QN = Math.round(RULE.QUIET_S / RULE.FRAME_S), SHORT = Math.round(RULE.SHORT_S / RULE.FRAME_S);
    const a = Math.exp(-2 * Math.PI * RULE.HP_HZ / sr), over = Math.pow(10, RULE.OVER_DB / 20), back = Math.pow(10, RULE.BACK_DB / 20);
    let x1 = 0, y1 = 0, y2p = 0, y2 = 0, acc = 0, cnt = 0, fi = 0, burst = null, last = 0, lastQ = RULE.FLOOR, started = false;
    const ring = [], hits = [];
    const quiet = () => { if (ring.length < 20) return null; const s = ring.slice().sort((p, q) => p - q); return Math.max(RULE.FLOOR, s[s.length >> 1]); };
    function frame(L) {
      fi++; last = L;
      const q = quiet(); if (q != null) lastQ = q;
      if (burst) {
        burst.levels.push(L); if (L > burst.peak) burst.peak = L;
        if (L <= burst.q * back) {
          if (fi - burst.i <= SHORT) hits.push({ at: burst.i * F, db: Math.round(20 * Math.log10(burst.peak / burst.q) * 10) / 10 });
          burst = null;
        } else if (burst.levels.length > QN) { ring.length = 0; ring.push(...burst.levels.slice(-QN)); burst = null; }   // loud and staying loud: the new quiet
        return;
      }
      if (q != null && L >= q * over && L >= RULE.MIN_FS) { burst = { i: fi, q, peak: L, levels: [L] }; return; }
      ring.push(L); if (ring.length > QN) ring.shift();
    }
    return {
      hits,
      push(d) {
        if (!d) return;
        for (let i = 0; i < d.length; i++) {
          const x = Number(d[i]) || 0;
          if (!started) { started = true; x1 = x; }
          const h1 = a * (y1 + x - x1); x1 = x; y1 = h1;
          const h2 = a * (y2 + h1 - y2p); y2p = h1; y2 = h2;
          acc += h2 * h2; if (++cnt === F) { frame(Math.sqrt(acc / F)); acc = 0; cnt = 0; }
        }
      },
      // The level now against the quiet level, in dB (for the prompt's bar), and whether the quiet level is known yet.
      level() { return { db: 20 * Math.log10(Math.max(last, RULE.FLOOR) / lastQ), ready: ring.length >= 20 || !!burst }; },
      frames: () => fi, frameLen: F,
      clearHits() { hits.length = 0; burst = null; }
    };
  }

  // ---------- the one step on screen ----------
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const WORDS = {
    ask: ['Tap the sensor twice with your finger', "New check: so the app knows this input is the sensor. Asked once for each input. Skip saves the reading without a grade."],
    pass: ['Got the tap', 'Hands off the sensor. The reading starts in a moment.'],
    fail: ["The tap didn't come through", 'Check the plug, then tap the sensor again.']
  };
  function panel(h) {
    const doc = root.document; if (!doc || !doc.body) return null;
    const el = doc.createElement('div');
    el.className = 'tap-test'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'tapTestH');
    el.innerHTML = `<div class="tap-card"><div class="tap-icon" aria-hidden="true"><span></span><span></span></div>
      <h2 id="tapTestH" class="tap-h"></h2><p class="tap-p" role="status" aria-live="polite"></p>
      <div class="tap-meter" aria-hidden="true"><i></i><b title="Tap line"></b></div>
      <button type="button" class="btn btn-primary btn-lg btn-block tap-go" data-tap-go></button>
      <button type="button" class="btn btn-ghost btn-block tap-skip" data-tap-skip></button></div>`;
    doc.body.appendChild(el);
    const H = el.querySelector('.tap-h'), P = el.querySelector('.tap-p'), go = el.querySelector('[data-tap-go]'), skip = el.querySelector('[data-tap-skip]'), bar = el.querySelector('.tap-meter i');
    go.onclick = () => h.onGo(); skip.onclick = () => h.onSkip();
    const api = {
      el,
      show(state) {
        el.dataset.state = state; const w = WORDS[state];
        H.textContent = w[0]; P.textContent = w[1];
        go.hidden = state === 'pass'; skip.hidden = state === 'pass';
        go.textContent = state === 'fail' ? 'Try again' : 'I tapped it';
        skip.textContent = state === 'fail' ? 'Skip (no grade)' : 'Skip';
        if (state !== 'pass') { try { go.focus({ preventScroll: true }); } catch (e) { /* old browsers */ } }
      },
      // 0 dB (the quiet level) at the left, the tap line (+20 dB) at two thirds.
      level(db) { const f = Math.max(0, Math.min(1, db / (RULE.OVER_DB * 1.5))); bar.style.width = Math.round(f * 100) + '%'; el.classList.toggle('tap-hot', db >= RULE.OVER_DB); },
      destroy() { if (el.parentNode) el.parentNode.removeChild(el); }
    };
    return api;
  }

  function start(o) {
    o = o || {};
    const sr = Number(o.sr) > 0 ? Number(o.sr) : 48000, det = detector(sr);
    if (o.seed && o.seed.length) { det.push(o.seed.length > sr ? o.seed.subarray(o.seed.length - Math.round(sr * 0.5)) : o.seed); det.clearHits(); }
    let state = 'ask', heard = 0, waited = 0, settleQuiet = 0, settled = 0, grace = -1, fin = null, ended = false;
    const done = new Promise(res => { fin = res; });
    const end = v => { if (ended) return; ended = true; if (ui) ui.destroy(); fin(v); };
    const pass = () => { if (state === 'pass') return; state = 'pass'; remember(o.label, o.chans || 1); settled = 0; settleQuiet = 0; if (ui) ui.show('pass'); else end('pass'); };
    const fail = () => { state = 'fail'; grace = -1; waited = 0; if (ui) ui.show('fail'); else end('fail'); };
    const ui = panel({
      onGo: () => { if (ended) return; if (state === 'ask') { if (det.hits.length) pass(); else grace = Math.round(sr * 0.4); }   // a tap still on its way gets 0.4 s
        else if (state === 'fail') { state = 'ask'; det.clearHits(); heard = 0; ui.show('ask'); } },
      onSkip: () => { if (ended) return; end(state === 'fail' ? 'fail' : 'skip'); }
    });
    if (ui) ui.show('ask');
    return {
      done,
      feed(d) {
        if (ended || !d) return;
        const n0 = det.hits.length; det.push(d);
        if (ui) { const l = det.level(); if (l.ready) ui.level(l.db); }
        if (state === 'ask') {
          heard += d.length;
          if (det.hits.length > n0 || (det.hits.length && grace >= 0)) { pass(); return; }
          if (grace >= 0) { grace -= d.length; if (grace < 0) fail(); return; }
          if (heard >= RULE.TAP_SECS * sr) fail();
        } else if (state === 'pass') {
          // The reading starts once the sensor has been still for SETTLE_SECS (the tech's second tap is over), at most MAX_SETTLE_SECS.
          settled += d.length; settleQuiet = det.hits.length > n0 ? 0 : settleQuiet + d.length;
          if (settleQuiet >= RULE.SETTLE_SECS * sr || settled >= RULE.MAX_SETTLE_SECS * sr) end('pass');
        } else if (state === 'fail') {
          // Nobody answers "didn't come through" for half a minute: the reading goes on, not graded, rather than waiting forever.
          waited += d.length; if (waited >= 30 * sr) end('fail');
        }
      },
      cancel() { end('cancel'); }
    };
  }

  const api = { KEY, RULE, known, remember, detector, start, keyOf };
  root.AceTapTest = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
