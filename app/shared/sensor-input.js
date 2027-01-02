/* AceInput: the one set of rules for "can this sensor reading be graded?", used by the Vibration page and the PM route.
 * It decides which channel is read, whether the input is the sensor at all, and the reasons a reading is kept but not graded.
 * It holds no grading limit and no sensor scale: those stay in route/vib.js (AceVib), which must be loaded too.
 * Each page keeps its own words, questions and saving. Order of the checks, the same on both pages:
 *   1 mic       not two channels in the sensor's own ratio, and the input is named like something else
 *   2 tap       one channel, and the finger tap on the sensor didn't come through
 *   3 copies, mismatch   two channels that are not the sensor's two (not said on a machine that looks stopped: noise can't be told apart)
 *   4 range     running speed under 600 RPM
 *   5 ask       it looks stopped: ask. If it runs, settled() says whether what came in is enough to grade
 *   6 incomplete, clip, slow   (fit) from the samples and the level they would get */
(function () {
  'use strict';
  const LIM = { clipAt: 0.985, clipShare: 0.0005, quietRms: 1e-4, weakest: 0.0005, slowRpm: 600 };   // weakest: in/s, under it nothing real came in
  const V = () => window.AceVib;
  const otherName = l => !!l && !/digiducer|usb|333|sensor|accel/i.test(String(l));   // an empty name says nothing
  const rms = x => { const n = x.length || 1; let m = 0, q = 0; for (let i = 0; i < x.length; i++) m += x[i]; m /= n; for (let i = 0; i < x.length; i++) q += (x[i] - m) * (x[i] - m); return Math.sqrt(q / n); };
  const cutShare = x => { let c = 0; for (let i = 0; i < x.length; i++) if (x[i] >= LIM.clipAt || x[i] <= -LIM.clipAt) c++; return c / Math.max(1, x.length); };
  const isCut = x => cutShare(x) > LIM.clipShare;
  // AceVib.pickChannel, with two cases it can't see that say nothing about the plug:
  //  clipped: both channels cut off at the top, so they no longer keep their ratio. Read the smaller one on the smaller full scale:
  //           the number is then the least it can be (fit leaves only WATCH IT and up graded).
  //  quiet:   both channels almost silent: a stopped machine or the sensor off it.
  function pick(chs) {
    const p = V().pickChannel(chs);
    if (p.scale || chs.length < 2 || !chs.every(x => x && x.length)) return p;
    const r = chs.map(rms), lo = r[0] <= r[1] ? 0 : 1;
    if (chs.every(isCut)) return { x: chs[lo], fsG: V().FS.A, scale: null, chs: 2, why: 'clipped' };
    if (r.every(v => v < LIM.quietRms)) return Object.assign({}, p, { x: chs[lo], why: 'quiet' });
    return p;
  }
  // Two channels in the sensor's own ratio settle it, whatever the input is called (some tablets name it "Default").
  const wrongInput = (p, label) => p.scale ? '' : otherName(label) ? 'mic' : p.why === 'copies' || p.why === 'mismatch' ? p.why : '';
  const tapAsks = (label, chans) => chans === 1 && !otherName(label) && !!window.AceTapTest;
  // src: { live, label, sample, tap }. Never for two channels, the sample plant or a WAV file.
  const tapMissed = (chs, p, src) => !!src && !!src.live && !src.sample && !p.scale && tapAsks(src.label, chs.filter(c => c && c.length).length)
    && src.tap !== 'pass' && src.tap !== 'known' && !window.AceTapTest.known(src.label, 1);
  // Steps 1 to 5. o: { chs, pick, still, rpm, live, label, sample, tap }; still: AceVib.maybeStopped; rpm: the known running speed or 0.
  function before(o) {
    const w = wrongInput(o.pick, o.live ? o.label : '');
    if (w === 'mic') return 'mic';
    if (tapMissed(o.chs, o.pick, o)) return 'tap';
    if (w && !o.still) return w;
    if (o.rpm > 0 && o.rpm < LIM.slowRpm) return 'range';
    return o.still ? 'ask' : o.pick.why === 'quiet' ? 'quiet' : '';
  }
  // It looked stopped and the person says it runs: a clean pair (or one channel) with a real signal is graded. Silence, or two
  // channels that don't match, never is: GOOD on almost nothing would hide a loose sensor.
  const settled = (p, overall) => !(overall >= LIM.weakest) || p.why === 'quiet' || p.why === 'copies' || p.why === 'mismatch' ? 'quiet' : '';
  // Strong movement from 2 to 10 Hz (a slow fan, a rocking base) is outside the graded band. -> AceVib.slowBand's answer, or null.
  function slow(x, sr, fsG, overall, okayTop) {
    let lo = null; try { lo = V().slowBand(x, sr, fsG); } catch (e) { lo = null; }
    return lo && lo.v > okayTop && lo.v > 0.5 * overall ? lo : null;
  }
  // Step 6. level: 1 to 5 as it would be graded; okayTop: the OKAY limit for this machine. GOOD and OKAY can't be said on a signal
  // that was cut off or hides slow movement; WATCH IT and up still stand.
  function fit(x, sr, out, level, okayTop) {
    if (out.incomplete) return 'incomplete';
    if (level > 2) return '';
    return isCut(x) ? 'clip' : slow(x, sr, out.fsG, out.overall, okayTop) ? 'slow' : '';
  }
  window.AceInput = { LIM, otherName, rms, cutShare, isCut, pick, wrongInput, tapAsks, tapMissed, before, settled, slow, fit };
})();
