/* Ace Reliability: live view while a vibration reading records (window.AceVibLive). Plain script, no modules, no dependencies.
 * Showcase version (design prototype, Dec 26). Same API as before, three optional additions (opts.cuts, opts.theme, lv.reveal).
 *
 *   const lv = AceVibLive.create(hostElement, { mode:'sensor'|'mic', seconds:10, fsG:115.6, rpm, sr, label:'',
 *                                               cuts:[0.03,0.07,0.11,0.18], theme:'auto'|'dark'|'light', onStop() {}, onSilence() {} });
 *   lv.push(ch0, ch1)   each chunk the capture loop receives (Float32Array; ch1 optional). Only copied here, never changed.
 *   lv.progress(f)      0 to 1, from the capture's own tick. progress(0) means "not counting yet" (the capture's 0.5 s settle):
 *                       the running level starts at the first progress above 0, like the saved recording does.
 *   lv.setSr(sr)        the capture's sample rate (call before or with the first chunk)
 *   lv.setInput(label)  the input's track label, once the phone has opened it: in sensor mode, the phone's own microphone is called out
 *   lv.signal()         the signal check now: 'ok' | 'clip' | 'quiet' | 'none' (no chunk yet, or none for a second: unplugged)
 *   opts.onSilence()    optional, called once when no chunk has come for 1 second while recording (from the first chunk until
 *                       progress reaches 1). The signal line says "No signal: is the sensor plugged in?" at once, with or without it.
 *   lv.level()          { value, now, unit, segments }: the running level so far (sensor in/s rms 10-1000 Hz, Welch-style
 *                       average of 50%-overlap Hann segments; mic dB relative), and the level of the last ~0.3 s. Not a grade.
 *   lv.reveal(r)        NEW, optional. After the page has graded the reading (AceVib.analyzeAuto + level5, unchanged), show it:
 *                       r = { level:0..5, word:'OKAY', value:0.094, unit:'in/s rms' }. The traces freeze, the number counts to
 *                       r.value, the scale colours in and the word drops in. Returns a Promise that settles when the motion is
 *                       done (about 1.3 s; at once with reduced motion). The page then shows its result screen as today.
 *   lv.stats()          { frames, msAvg, msMax, msP95, lagMs } drawing cost per frame and the age of the newest sample drawn
 *   lv.destroy()        removes the panel and lets go of its buffers
 *
 * What it shows (dark: Ace red and white on near-black like the report charts; light: the same on white):
 *   a thin progress line and "7 s left" (no countdown wheel), the running level in big numbers with a five-zone scale that stays
 *   grey while it records (a filled bar = the level so far, a white needle = the level right now), a scope-style waveform of the
 *   last few shaft turns (triggered on running speed so the shape holds still, with a short afterglow), a live spectrum (sensor:
 *   velocity in/s rms per line to about 15x running speed, 1x 2x 3x marked; phone mic: dB, relative) with a peak readout, and a
 *   small signal line (good, sensor found, too strong, very weak, no signal, phone mic). No level word or grade colour is shown
 *   until reveal(): the reading is graded only once it is finished, by the page, with AceVib.
 * Cost: drawing runs on requestAnimationFrame at no more than 30 frames a second; the FFT (4096 or 8192 points, Hann) runs once per
 * half window of new samples (about 12 a second at 48 kHz) on fixed buffers; nothing is allocated per frame. Without
 * requestAnimationFrame (or when it stalls, e.g. a hidden tab) it falls back to drawing from push() at most 4 times a second.
 *
 *   AceVibLive.sampleSignal({ rpm, sr, seconds }) -> { sr, chs:[chA, chB] }   a made-up two-channel Digiducer-like signal
 *   AceVibLive.check(peak, rmsDb, mode) -> { key:'ok'|'clip'|'quiet', text }   the signal check words (one peak)
 *   AceVibLive.judge(clipShare, rmsDb, mode) -> the same, on the share of samples cut off: the rule the result uses too
 *   AceVibLive.SIG { clipAt, clipShare, quietDb }   the numbers of that rule
 *   AceVibLive.viewTop(rpm, sr) -> Hz   the sensor spectrum's range (same rule as AceVibCharts.viewTop)
 *   AceVibLive.isPhoneMic(label) -> true when a track label names an input that isn't the sensor
 *   AceVibLive.meterPos(value, cuts) -> 0..1   where a level sits on the five equal zones of the scale
 */
(function (root) {
  'use strict';
  const PAL = {
    dark: { bg: '#121212', text: '#ffffff', dim: '#bdbdbd', grid: '#555555', faint: '#262626', red: '#ff2d4f', fill: 'rgba(255,45,79,0.22)', hold: 'rgba(255,255,255,0.30)' },
    light: { bg: '#ffffff', text: '#17181a', dim: '#5f6166', grid: '#bfc1c5', faint: '#eceef0', red: '#bf1e2e', fill: 'rgba(191,30,46,0.13)', hold: 'rgba(23,24,26,0.28)' }
  };
  const CH = PAL.dark;
  const LVC = [['#6B6D70', '#fff'], ['#2E7D32', '#fff'], ['#7CB342', '#10240f'], ['#E8A100', '#2b1d00'], ['#C64500', '#fff'], ['#BF1E2E', '#fff']];   // ace.css --lv0..--lv5
  const FS = { A: 115.6, B: 58.1 }, RATIO = FS.A / FS.B, G_IN = 386.09;
  const FRAME_MS = 33, FALLBACK_MS = 250, MIC_TOP = 4000, SILENT_MS = 1000, TURNS = 4, MIC_DB0 = -80;
  const SMALL_CUTS = [0.03, 0.07, 0.11, 0.18];
  const NO_SIGNAL = { key: 'none', text: 'No signal: is the sensor plugged in?' };
  // Waveform full scales, g: 1-1.5-2-3-5-7 steps, so a strong signal still fills most of the chart (116 g shows on ±150, not ±200).
  // The sensor's floor is ±0.02 g: a flat or unplugged input stays a thin line instead of noise blown up to fill the chart
  // (a healthy GOOD machine, about 0.014 g peak at running speed, still fills most of it). Phone mic: relative, 1/100 of these.
  const G_STEPS = [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.03, 0.05, 0.07, 0.1, 0.15, 0.2, 0.3, 0.5, 0.7, 1, 1.5, 2, 3, 5, 7, 10, 15, 20, 30, 50, 70, 100, 150, 200];
  const G_FLOOR = { sensor: 0.02, mic: 0.0002 };
  // Sensor spectrum range: about 15 times running speed, rounded up to 50 Hz, 200 to 1000 Hz; 500 Hz when the speed is unknown.
  function viewTop(rpm, sr) {
    const f1 = Number(rpm) > 0 ? Number(rpm) / 60 : 0, top = f1 ? Math.min(1000, Math.max(200, Math.ceil(15 * f1 / 50) * 50)) : 500;
    return Number(sr) > 0 ? Math.min(top, sr / 2) : top;
  }
  // A track label that names something other than the USB sensor (e.g. "iPhone Microphone"). An empty label says nothing.
  const isPhoneMic = label => !!label && !/digiducer|usb|333|sensor|accel/i.test(String(label));
  // Five equal zones; inside a zone the level is placed in proportion. Past the last cut, the fifth zone runs to 1.6x it.
  function meterPos(v, cuts) {
    const c = cuts && cuts.length === 4 ? cuts : SMALL_CUTS, e = [0, c[0], c[1], c[2], c[3], c[3] * 1.6];
    v = Number(v); if (!(v > 0)) return 0;
    for (let i = 0; i < 5; i++) if (v < e[i + 1]) return (i + (v - e[i]) / (e[i + 1] - e[i])) / 5;
    return 1;
  }

  const CSS = '.acevl{--bg:#121212;--tx:#fff;--dim:#bdbdbd;--trk:#2c2c30;--ln:rgba(255,255,255,.10);--red:#ff2d4f;--warn:#ffcf5c;' +
      'display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"top top" "bar bar" "warn warn" "num sig" "meter meter" "mcap mcap" "wvh wvh" "wv wv" "sph sph" "sp sp" "stop stop";' +
      'container-type:inline-size;column-gap:10px;background:var(--bg);color:var(--tx);border:1px solid var(--ln);border-radius:18px;padding:12px 14px 12px;margin:10px 0;' +
      '--ff:var(--font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif);font-family:var(--ff);transition:box-shadow .5s ease,border-color .5s ease;-webkit-user-select:none;user-select:none}' +
    '.acevl.lt{--bg:#fff;--tx:#17181a;--dim:#5f6166;--trk:#e4e5e8;--ln:rgba(0,0,0,.10);--red:#bf1e2e;--warn:#8a5a00;box-shadow:0 1px 2px rgba(0,0,0,.06),0 4px 14px rgba(0,0,0,.06)}' +
    '.acevl-top{grid-area:top;display:flex;align-items:center;gap:8px;font:600 .9rem/1.3 var(--ff);min-height:24px;min-width:0}' +
    '.acevl-tag{flex:1;min-width:0;display:flex;align-items:center;gap:0;font-weight:700;overflow:hidden;white-space:nowrap}'+
    '.acevl-tag b{font:inherit;min-width:0;overflow:hidden;text-overflow:ellipsis}.acevl-verb{flex:none}' +
    '.acevl-tag::before{content:"";flex:none;width:10px;height:10px;margin-right:8px;border-radius:5px;background:var(--red);box-shadow:0 0 0 0 var(--red);animation:acevl-rec 1.6s ease-out infinite}' +
    '.acevl.idle .acevl-tag::before,.acevl.done .acevl-tag::before{animation:none;background:var(--dim)}' +
    '.acevl-left{flex:none;color:var(--dim);font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}' +
    '.acevl-bar{grid-area:bar;height:3px;border-radius:2px;background:var(--trk);overflow:hidden;margin:8px 0 10px}' +
    '.acevl-bar i{display:block;height:100%;width:100%;background:var(--red);transform-origin:0 50%;transform:scaleX(0);transition:transform .25s linear}' +
    '.acevl.idle .acevl-bar i{width:30%;animation:acevl-wait 1.2s ease-in-out infinite;transform:none}' +
    '.acevl-sig{grid-area:sig;align-self:start;justify-self:end;display:flex;align-items:center;gap:6px;margin:8px 0 0;font:600 .8rem/1.25 var(--ff);color:var(--dim);white-space:nowrap;text-align:right}'+
    '.acevl-vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.acevl.done .acevl-verb{display:none}.acevl-sig .l2{display:block;font-weight:500}.acevl-sig .l1{display:block}' +
    '.acevl-sig::before{content:"";flex:none;width:8px;height:8px;border-radius:4px;background:var(--dim);opacity:.7}' +
    '.acevl-sig.ok::before{background:var(--tx);opacity:1}' +
    '.acevl-sig.bad{grid-area:warn;justify-self:stretch;white-space:normal;text-align:left;font-size:.95rem;font-weight:700;color:var(--warn);background:rgba(255,207,92,.10);border:1px solid rgba(255,207,92,.35);border-radius:12px;padding:8px 10px;margin:0 0 8px}' +
    '.acevl.lt .acevl-sig.bad{background:#fff6e0;border-color:#e8c26b}' +
    '.acevl-sig.bad::before{width:10px;height:10px;border-radius:5px;background:var(--warn);opacity:1}' +
    '.acevl-num{grid-area:num;display:flex;flex-direction:column;align-items:flex-start;min-width:0}' +
    '.acevl-val{font:800 2.6rem/1.05 var(--ff);letter-spacing:-.01em;font-variant-numeric:tabular-nums}' +
    '.acevl-unit{font:600 .85rem/1.2 var(--ff);color:var(--dim);white-space:nowrap}'+
    '@container (max-width:330px){.acevl-rng{display:none}}@container (max-width:300px){.acevl-val{font-size:2.25rem}.acevl-top{font-size:.85rem}}@container (max-width:250px){.acevl-sig::before{display:none}}' +
    '.acevl-meter{grid-area:meter;position:relative;height:30px;margin:6px 0 0;overflow:hidden;overflow:clip}' +
    '.acevl-zones{position:absolute;left:0;right:0;top:9px;height:12px;display:grid;grid-template-columns:repeat(5,1fr);gap:3px}' +
    '.acevl-zones i{border-radius:3px;background:var(--trk);transition:background-color .35s ease,opacity .4s ease}' +
    '.acevl-meter.one .acevl-zones{grid-template-columns:1fr}' +
    '.acevl-fill{position:absolute;left:0;top:9px;height:12px;width:100%;border-radius:3px;background:linear-gradient(90deg,rgba(255,255,255,.10),rgba(255,255,255,.55));transform-origin:0 50%;transform:scaleX(0);transition:transform .2s linear,opacity .3s ease}' +
    '.acevl.lt .acevl-fill{background:linear-gradient(90deg,rgba(23,24,26,.08),rgba(23,24,26,.45))}' +
    '.acevl-ndl{position:absolute;left:2px;top:0;bottom:0;width:calc(100% - 4px);transform:translateX(0);transition:transform .15s linear;pointer-events:none}' +
    '.acevl-ndl::after{content:"";position:absolute;left:-2px;top:3px;bottom:3px;width:4px;border-radius:2px;background:var(--tx);box-shadow:0 0 0 2px var(--bg)}' +
    '.acevl-mcap{grid-area:mcap;display:flex;justify-content:space-between;font:500 .75rem/1.2 var(--ff);color:var(--dim);margin:0;pointer-events:none}' +
    '.acevl-h{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin:14px 0 4px;font:700 .85rem/1.2 var(--ff);color:var(--dim);white-space:nowrap}' +
    '.acevl-h>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis}.acevl-h>span:last-child{flex:none}' +
    '.acevl-h span:last-child{font-weight:600;color:var(--tx);font-variant-numeric:tabular-nums}' +
    '.acevl-h.w{grid-area:wvh}.acevl-h.s{grid-area:sph;margin-top:12px}' +
    '.acevl-wbox{grid-area:wv;position:relative;height:clamp(92px,24vw,170px);border-radius:10px;overflow:hidden;background:var(--bg)}' +
    '.acevl-wbox canvas{position:absolute;inset:0;width:100%;height:100%;display:block}' +
    '.acevl canvas.acevl-sp{grid-area:sp;display:block;width:100%;height:clamp(132px,34vw,240px);border-radius:10px;background:var(--bg)}' +
    '.acevl canvas{transition:opacity .4s ease}.acevl.done canvas{opacity:.45}' +
    '.acevl-stop{grid-area:stop;display:block;width:100%;min-height:52px;margin:14px 0 0;border:2px solid var(--tx);border-radius:14px;background:transparent;color:var(--tx);font:800 1.1rem var(--ff);cursor:pointer;-webkit-tap-highlight-color:transparent}' +
    '.acevl-stop:active{background:rgba(127,127,127,.2)}' +
    '.acevl.nolv .acevl-num,.acevl.nolv .acevl-meter,.acevl.nolv .acevl-mcap{display:none}.acevl.done .acevl-stop,.acevl.done .acevl-sig,.acevl.done .acevl-fill{display:none}' +
    '.acevl-word{grid-area:sig;align-self:center;justify-self:end;padding:9px 18px;border-radius:999px;font:900 1.35rem/1.1 var(--ff);letter-spacing:.02em;white-space:nowrap;animation:acevl-pop .45s cubic-bezier(.2,1.4,.4,1) .55s both}' +
    '.acevl.done .acevl-ndl{transition:transform .75s cubic-bezier(.3,1.45,.5,1)}' +
    '@keyframes acevl-rec{0%{box-shadow:0 0 0 0 rgba(255,45,79,.6)}80%,100%{box-shadow:0 0 0 7px rgba(255,45,79,0)}}' +
    '@keyframes acevl-wait{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}' +
    '@keyframes acevl-pop{0%{opacity:0;transform:scale(.6) translateY(6px)}100%{opacity:1;transform:none}}' +
    '@media (prefers-reduced-motion:reduce){.acevl *,.acevl{animation:none!important;transition:none!important}}';

  function css(doc) {
    if (doc.getElementById('acevl-css')) return;
    const s = doc.createElement('style'); s.id = 'acevl-css'; s.textContent = CSS; (doc.head || doc.documentElement).appendChild(s);
  }
  // In-place radix-2 FFT (same method as AceVib.fft).
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
  // The one rule for "cut off" and "too quiet", shared by the live views (here and lm-live-moment.js) and the result
  // (vibration/index.html signalQuality): a sample at or past clipAt of full scale is cut off; a recording with more than
  // clipShare of its samples cut off is too loud (mic) or too strong (sensor) to grade; a raw, full-band rms under quietDb is too quiet.
  // The live views count every raw sample of the channel in use since the count started, so what they say at the end is
  // what the result says.
  const SIG = Object.freeze({ clipAt: 0.985, clipShare: 0.0005, quietDb: -80 });
  const WORD = { clip: ['Too loud: the sound is being cut off', 'Too strong: the signal is being cut off'],
    quiet: ['Very quiet: check nothing covers the mic', 'Very weak: check the sensor is plugged in and on the machine'] };
  function judge(clipShare, rmsDb, mode) {
    const mic = mode === 'mic' ? 0 : 1;
    if (clipShare > SIG.clipShare) return { key: 'clip', text: WORD.clip[mic] };
    if (rmsDb < SIG.quietDb) return { key: 'quiet', text: WORD.quiet[mic] };
    return { key: 'ok', text: 'Signal good' };
  }
  // older call: one peak instead of a share (a peak at full scale counts as cut off)
  function check(peak, rmsDb, mode) { return judge(peak >= SIG.clipAt ? 1 : 0, rmsDb, mode); }
  const niceStep = (max, n) => { const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p; return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p; };
  const fmt = v => { const a = Math.abs(v); return a >= 10 ? v.toFixed(0) : a >= 1 ? v.toFixed(1) : a >= 0.1 ? v.toFixed(2) : a >= 0.01 ? v.toFixed(3) : v.toPrecision(2); };
  const fmtDb = v => (v < 0 ? '\u2212' : '') + Math.abs(v).toFixed(1);
  const fmtLevel = v => !(v >= 0) ? '–' : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3);
  const perfNow = () => (root.performance && root.performance.now ? root.performance.now() : Date.now());
  function themeOf(doc, o) {
    if (o.theme === 'dark' || o.theme === 'light') return o.theme;
    const h = doc.documentElement;
    if (h && h.classList && h.classList.contains('bright')) return 'light';
    if (h && h.classList && h.classList.contains('dark')) return 'dark';
    try { const w = doc.defaultView || root; if (w.matchMedia) return w.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch (e) { /* no media queries */ }
    return 'dark';
  }

  function create(host, o) {
    o = o || {};
    const doc = host.ownerDocument || document, win0 = doc.defaultView || root, mode = o.mode === 'mic' ? 'mic' : 'sensor', seconds = Number(o.seconds) || 10;
    const cuts = Array.isArray(o.cuts) && o.cuts.length === 4 ? o.cuts.map(Number) : SMALL_CUTS;
    css(doc);
    const showLevel = o.level !== false;
    const theme = themeOf(doc, o), C = PAL[theme];
    const el = doc.createElement('div'); el.className = 'acevl idle' + (theme === 'light' ? ' lt' : '') + (showLevel ? '' : ' nolv'); el.dataset.mo = 'off';
    el.innerHTML = '<p class="acevl-sig" role="status">Checking the signal</p>' +
      '<div class="acevl-top"><span class="acevl-tag"></span><span class="acevl-left">Getting ready</span></div>' +
      '<div class="acevl-bar" role="progressbar" aria-label="Recording" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>' +
      '<div class="acevl-num"><b class="acevl-val">–</b><span class="acevl-unit"></span></div>' +
      '<div class="acevl-meter' + (mode === 'mic' ? ' one' : '') + '" aria-hidden="true"><div class="acevl-zones">' + (mode === 'mic' ? '<i></i>' : '<i></i><i></i><i></i><i></i><i></i>') +
        '</div><div class="acevl-fill"></div><div class="acevl-ndl"></div></div>' +
      '<div class="acevl-mcap" aria-hidden="true"><span></span><span></span></div>' +
      '<div class="acevl-h w"><span></span><span class="acevl-wr"></span></div>' +
      '<div class="acevl-wbox"><canvas class="acevl-wvg" aria-hidden="true"></canvas><canvas class="acevl-wv" aria-hidden="true"></canvas></div>' +
      '<div class="acevl-h s"><span></span><span class="acevl-sr"></span></div>' +
      '<canvas class="acevl-sp" aria-hidden="true"></canvas>' +
      (typeof o.onStop === 'function' ? '<button type="button" class="acevl-stop">Stop</button>' : '');
    host.appendChild(el);
    const q = s => el.querySelector(s);
    const sigEl = q('.acevl-sig'), leftEl = q('.acevl-left'), barI = q('.acevl-bar i'), barEl = q('.acevl-bar'), valEl = q('.acevl-val'),
      fillEl = q('.acevl-fill'), ndlEl = q('.acevl-ndl'), wrEl = q('.acevl-wr'), srEl = q('.acevl-sr'), mcap = q('.acevl-mcap').children;
    // The label's leading "Recording" / "Listening" is its own part: a narrow card (a 360 phone, the route's inner card) drops it,
    // since the pulsing dot already says so, and the machine and spot keep the room. Never wraps; a very long name ends in "...".
    (function setTag(label) { const tag = q('.acevl-tag'), m0 = /^(Recording|Listening)(\s*\u00b7\s*|\s+)(.+)$/.exec(label);
      tag.textContent = '';
      if (m0) { const v = doc.createElement('span'); v.className = 'acevl-verb'; v.textContent = m0[1] + (m0[2].trim() ? ' \u00b7\u00a0' : '\u00a0'); tag.appendChild(v); }   // a no-break space: kept at the end of the part, one space wide
      const b = doc.createElement('b'); b.textContent = m0 ? m0[3] : label; tag.appendChild(b); tag.title = label;
    })(o.label || (mode === 'mic' ? 'Listening' : 'Recording'));
    // drop the verb only when the name would otherwise be cut (checked again when the card changes size)
    function fitTag() { const v = q('.acevl-verb'), b = q('.acevl-tag b'); if (!v || !b) return; v.style.display = '';
      if (b.scrollWidth > b.clientWidth + 1) v.style.display = 'none'; }
    if (showLevel) { q('.acevl-unit').textContent = mode === 'mic' ? 'dB sound, so far' : 'in/s rms, so far';
      mcap[0].textContent = mode === 'mic' ? 'Sound, not vibration' : 'Level so far'; mcap[1].textContent = mode === 'mic' ? '' : 'Graded at the end'; }
    let fTopSensor = viewTop(o.rpm, o.sr);
    const f1 = Number(o.rpm) > 0 ? Number(o.rpm) / 60 : 0;
    q('.acevl-h.w span').textContent = mode === 'mic' ? 'Sound wave' : 'Waveform in g';
    // the heading's range part steps aside on a narrow card (the axis under the chart already says it), so the peak readout never wraps
    const specHead = () => { const h = q('.acevl-h.s span'), r = doc.createElement('span'); r.className = 'acevl-rng';
      h.textContent = mode === 'mic' ? 'Spectrum in dB' : 'Spectrum in/s'; r.textContent = mode === 'mic' ? ', to ' + MIC_TOP + ' Hz' : ', 0 to ' + Math.round(fTopSensor) + ' Hz'; h.appendChild(r); };
    specHead();
    if (q('.acevl-stop')) q('.acevl-stop').onclick = () => { if (!dead && !done) o.onStop(); };
    // The phone's own microphone in sensor mode: said during the recording, and it stays the signal line.
    let micIn = false;
    function setInput(label) { if (dead || mode === 'mic' || !isPhoneMic(label)) return; micIn = true;
      sigEl.textContent = "This is the phone's own microphone, not the sensor. Plug the sensor in and start again."; sigEl.className = 'acevl-sig bad';
      if (showLevel) { valEl.textContent = '\u2013'; q('.acevl-unit').textContent = 'not measured: phone mic'; fillEl.style.transform = 'scaleX(0)'; ndlEl.style.opacity = '0'; mcap[0].textContent = ''; mcap[1].textContent = ''; } }
    const wvg = q('.acevl-wvg'), wv = q('.acevl-wv'), sp = q('.acevl-sp');

    // ---------- buffers: made on the first chunk, when the sample rate is known, then reused ----------
    let sr = Number(o.sr) || 0, ring0 = null, ring1 = null, len = 0, m = 0, total = 0, two = false, dead = false, done = false;
    let fView = 0, kDraw = 0, N = 0, HOP = 0, re = null, im = null, win = null, wsum = 0, avg = null, disp = null, hold = null, kTop = 0, df = 0;
    let nextEnd = 0, specMax = 0, dispTop = 0, specReady = false, found = false;
    // level: running sum of segment powers (sensor: velocity^2 10-1000 Hz; mic: mean square) from countFrom on
    let pre = false, countFrom = 0, sumP = 0, nSeg = 0, nowP = 0, lastLevel = -1, lastNow = -1;
    // cut-off samples per raw channel and the loudest sample, counted like the saved recording (from the end of the settle)
    let cut0 = 0, cut1 = 0, cutN = 0, top0 = 0, top1 = 0;
    function alloc() {
      N = sr > 32000 ? 16384 : sr > 12000 ? 8192 : 4096; HOP = N >> 1;
      len = 1; while (len < Math.max(4 * N, Math.ceil(sr * 2.5))) len <<= 1; m = len - 1;
      ring0 = new Float32Array(len); ring1 = new Float32Array(len);
      re = new Float64Array(N); im = new Float64Array(N); win = new Float64Array(N); wsum = 0;
      for (let i = 0; i < N; i++) { win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)); wsum += win[i]; }
      df = sr / N; fView = Math.min(mode === 'mic' ? MIC_TOP : fTopSensor, sr / 2); kDraw = Math.min(N >> 1, Math.floor(fView / df)); kTop = Math.min(N >> 1, kDraw + 3);   // a few lines past the edge, so a line on it reads true
      avg = new Float64Array(kTop + 1); disp = new Float64Array(kTop + 1); hold = new Float64Array(kTop + 1);
      nextEnd = Math.max(N, total); specReady = false;
    }
    function setSr(v) { if (v > 0 && v !== sr) { sr = v; ring0 = null; lastRing = null; total = 0; countFrom = 0; sumP = 0; nSeg = 0; nowP = 0; cut0 = cut1 = cutN = 0; top0 = top1 = 0; fTopSensor = viewTop(o.rpm, sr); specHead(); } }

    // ---------- silence watch: armed by the first chunk, one timer at a time, ended at progress 1 or destroy ----------
    let lastChunk = 0, silent = false, silenceT = null, watching = true, silenceSaid = false;
    function watch() {
      silenceT = null;
      if (dead || !watching) return;
      const gap = Date.now() - lastChunk;
      if (gap < SILENT_MS) { silenceT = setTimeout(watch, SILENT_MS - gap + 20); return; }
      silent = true;
      if (!micIn) { sigEl.textContent = NO_SIGNAL.text; sigEl.className = 'acevl-sig bad'; }
      if (!silenceSaid && typeof o.onSilence === 'function') { silenceSaid = true; try { o.onSilence(); } catch (e) { /* the page decides; never breaks the view */ } }
    }
    // arrival time of the newest sample (for the lag figure)
    let lastPushT = 0, lagSum = 0, lagN = 0, lagMax = 0;
    function push(d, d2) {
      if (dead || done || !d || !d.length) return;
      const now = Date.now();
      lastChunk = now; silent = false; lastPushT = perfNow();
      if (watching && !silenceT) silenceT = setTimeout(watch, SILENT_MS + 20);
      if (!sr) sr = 48000;
      if (!ring0) alloc();
      if (d2 && d2 !== d) two = true;
      let p = total & m; const ca = SIG.clipAt;
      if (d2) for (let i = 0; i < d.length; i++, p = (p + 1) & m) { const a = d[i], b = d2[i]; ring0[p] = a; ring1[p] = b; const x = a < 0 ? -a : a, y = b < 0 ? -b : b; if (x >= ca) cut0++; if (y >= ca) cut1++; if (x > top0) top0 = x; if (y > top1) top1 = y; }
      else for (let i = 0; i < d.length; i++, p = (p + 1) & m) { const a = d[i]; ring0[p] = a; ring1[p] = a; const x = a < 0 ? -a : a; if (x >= ca) cut0++; if (x > top0) top0 = x; }
      if (!d2) { cut1 = cut0; top1 = top0; }
      total += d.length; cutN += d.length;
      if (el.classList.contains('idle') && total >= N) el.classList.remove('idle');
      // Backlog guard: never let unprocessed samples be overwritten (e.g. the tab was hidden and frames stopped).
      if (total - nextEnd > len - 2 * N) hops(64);
      // No frame for a while (no requestAnimationFrame, or it is paused): draw from here, at most 4 times a second.
      if (now - lastFrameAt >= FALLBACK_MS) { lastFrameAt = now; try { frame(false); } catch (e) { /* a drawing problem never stops the recording */ } }
    }
    function progress(f) {
      if (dead || done) return;
      f = Math.max(0, Math.min(1, Number(f) || 0));
      if (f <= 0) { if (!pre) { pre = true; sumP = 0; nSeg = 0; } }
      else if (pre) { pre = false; countFrom = total; sumP = 0; nSeg = 0; cut0 = cut1 = cutN = 0; top0 = top1 = 0; }
      if (f >= 1) { watching = false; clearTimeout(silenceT); silenceT = null; }
      barI.style.transform = 'scaleX(' + f.toFixed(3) + ')'; barEl.setAttribute('aria-valuenow', String(Math.round(f * 100)));
      const was = leftEl.textContent;
      leftEl.textContent = f <= 0 ? 'Getting ready' : f >= 1 ? 'Working it out' : Math.max(1, Math.ceil(seconds * (1 - f))) + ' s left';
      if (was.length !== leftEl.textContent.length) try { fitTag(); } catch (e) { /* words only */ }   // "Getting ready" is wider than "7 s left"
    }
    // Plain loops over n samples of a ring ending at absolute index end: no closures, so an old tablet keeps up.
    const ST = { pk: 0, rms: 0, mean: 0 };
    function stats(ring, end, n, out) {
      const s = end - n; let mean = 0, pk = 0, s2 = 0;
      for (let i = 0; i < n; i++) mean += ring[(s + i) & m]; mean /= n || 1;
      for (let i = 0; i < n; i++) { const v = ring[(s + i) & m], a = v < 0 ? -v : v; if (a > pk) pk = a; s2 += (v - mean) * (v - mean); }
      out.pk = pk; out.rms = Math.sqrt(s2 / (n || 1)); out.mean = mean; return out;
    }
    // Which ring is the sensor channel in use, and its scale: B (finer) unless it clips, as AceVib.pickChannel does on the whole recording.
    const SA = { pk: 0, rms: 0, mean: 0 }, SB = { pk: 0, rms: 0, mean: 0 }, P = { ring: null, fsG: 0, peak: -1 };
    function pick(end, n) {
      const base = Number(o.fsG) || FS.A; P.peak = -1;
      if (mode === 'mic' || !two) { P.ring = ring0; P.fsG = mode === 'mic' ? 0 : base; return P; }
      stats(ring0, end, n, SA); stats(ring1, end, n, SB);
      P.ring = ring0; P.fsG = base;
      if (!(SA.rms > 0 && SB.rms > 0)) return P;
      const r = SB.rms / SA.rms, near = (x, y) => Math.abs(x / y - 1) < 0.12;
      let rA, rB, sa, sb;
      if (near(r, RATIO)) { rA = ring0; rB = ring1; sa = SA; sb = SB; } else if (near(r, 1 / RATIO)) { rA = ring1; rB = ring0; sa = SB; sb = SA; } else return P;
      found = true;
      if (sb.pk < 0.98 && (rB === ring1 ? top1 : top0) < 0.98) { P.ring = rB; P.fsG = FS.B; } else { P.ring = rA; P.fsG = FS.A; P.peak = sa.pk; }
      return P;
    }

    // ---------- analysis: one Hann FFT per half window of new samples, in order, so every sample counts once in the level ----------
    function hops(max) {
      if (!ring0) return 0;
      if (total - nextEnd > len - N) nextEnd = total - ((total - N) % HOP);   // fell too far behind: skip ahead, aligned
      let did = 0;
      while (nextEnd <= total && did < max) { seg(nextEnd); nextEnd += HOP; did++; }
      return did;
    }
    function seg(end) {
      const Pk = pick(end, N), ring = Pk.ring, s = end - N;
      let mean = 0; for (let i = 0; i < N; i++) mean += ring[(s + i) & m]; mean /= N;
      if (mode === 'mic') {   // level: mean square of the plain samples (as the page's mic level), on the new half window only
        let s2 = 0; for (let i = N - HOP; i < N; i++) { const v = ring[(s + i) & m]; s2 += v * v; }
        const p = s2 / HOP; nowP = nowP ? 0.5 * nowP + 0.5 * p : p;
        if (!pre && end - HOP >= countFrom) { sumP += p; nSeg++; }
      }
      for (let i = 0; i < N; i++) { re[i] = (ring[(s + i) & m] - mean) * win[i]; im[i] = 0; }
      fft(re, im);
      if (mode === 'mic') {
        const k0 = Math.max(1, Math.ceil(20 / df)); let top = -1e9;
        for (let k = k0; k <= kTop; k++) { const pw = re[k] * re[k] + im[k] * im[k]; avg[k] = avg[k] ? 0.6 * avg[k] + 0.4 * pw : pw;
          const v = 10 * Math.log10(Math.max(avg[k] * 4 / (wsum * wsum) / 2, 1e-20)); if (v > top) top = v; }
        specMax = specReady ? Math.max(top, specMax - 0.6) : top;
      } else {
        // velocity per line, in/s: peak amplitude |X| * 2 / sum(w) in g, divided by 2 pi f
        const G = (Pk.fsG || FS.A) * G_IN, kv0 = Math.max(1, Math.ceil(10 / df)), kv1 = Math.min(N >> 1, Math.floor(Math.min(1000, sr / 2) / df));
        let pw = 0, top = 1e-9;
        for (let k = kv0; k <= kv1; k++) { const v = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * 2 / wsum * G / (2 * Math.PI * k * df); pw += v * v / 2; }
        pw /= 1.5;   // Hann: noise power bandwidth 1.5 lines (as AceVib's block levels)
        nowP = nowP ? 0.5 * nowP + 0.5 * pw : pw;
        if (!pre && s >= countFrom) { sumP += pw; nSeg++; }
        const k0 = Math.max(1, Math.ceil(2 / df));
        for (let k = k0; k <= kTop; k++) { const p = re[k] * re[k] + im[k] * im[k]; avg[k] = avg[k] ? 0.6 * avg[k] + 0.4 * p : p;   // a little averaging steadies the lines
          const v = Math.sqrt(avg[k]) * 2 / wsum * G / (2 * Math.PI * k * df) / Math.SQRT2; if (v > top) top = v; }
        specMax = specReady ? Math.max(top, specMax * 0.96) : top;
      }
      lastFs = Pk.fsG; lastRing = ring; lastPeak = Pk.peak;
      specReady = true;
    }
    let lastFs = 0, lastRing = null, lastPeak = -1;
    function level() {
      const unit = mode === 'mic' ? 'dB' : 'in/s rms';
      if (!nSeg) return { value: null, now: null, unit, segments: 0 };
      const v = mode === 'mic' ? 10 * Math.log10(Math.max(sumP / nSeg, 1e-20)) : Math.sqrt(sumP / nSeg);
      const nw = mode === 'mic' ? 10 * Math.log10(Math.max(nowP, 1e-20)) : Math.sqrt(nowP);
      return { value: v, now: nw, unit, segments: nSeg };
    }

    // ---------- drawing ----------
    function size(c, defW, defH) {
      const W = c.clientWidth || defW, H = c.clientHeight || defH, r = Math.min(root.devicePixelRatio || 1, 2.5);
      const w = Math.round(W * r), h = Math.round(H * r), changed = c.width !== w || c.height !== h;
      if (changed) { c.width = w; c.height = h; }
      return { W, H, r, changed };
    }
    function ctx2(c) { const g = c.getContext && c.getContext('2d'); return g || null; }
    let gW = null, gS = null, gG = null;
    let waveFull = 0, waveLow = 0, gridKey = '', framesSinceSize = 99, szW = null, szG = null, szS = null;
    // period and window of the waveform: TURNS shaft turns when the speed is known, else 150 ms
    function waveWin() { const s = f1 ? TURNS / f1 : 0.15; return Math.max(64, Math.min(Math.round(sr * Math.min(0.3, Math.max(0.04, s))), len >> 1)); }
    function drawGrid() {
      const z = szG, g = gG || (gG = ctx2(wvg)); if (!g || !z) return;
      if (g.setTransform) g.setTransform(z.r, 0, 0, z.r, 0, 0);
      const W = z.W, H = z.H, mid = H / 2, amp = H / 2 - 10;
      g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
      g.strokeStyle = C.faint; g.lineWidth = 1; g.beginPath();
      g.moveTo(0, mid - amp); g.lineTo(W, mid - amp); g.moveTo(0, mid + amp); g.lineTo(W, mid + amp); g.stroke();
      g.strokeStyle = C.grid; g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();
      g.font = '11px ' + 'system-ui, -apple-system, Arial, sans-serif'; g.textBaseline = 'alphabetic';
      if (f1 && sr) {   // one faint line per shaft turn
        const nW = waveWin(), per = sr / f1; g.strokeStyle = C.faint; if (g.setLineDash) g.setLineDash([3, 4]); g.beginPath();
        for (let t = 1; t * per < nW; t++) { const x = Math.round(W * t * per / nW) + .5; g.moveTo(x, 4); g.lineTo(x, H - 4); }
        g.stroke(); if (g.setLineDash) g.setLineDash([]);
      }
      g.fillStyle = C.dim; g.textAlign = 'left';
      g.fillText(mode === 'mic' ? 'sound, relative' : (waveFull ? '±' + fmt(waveFull) + ' g' : 'g'), 6, 13);
      g.textAlign = 'right';
      if (sr) g.fillText(f1 ? TURNS + ' turns' : Math.round(waveWin() / sr * 1000) + ' ms', W - 6, H - 6);
    }
    let trigLast = -1;
    function drawWave(ring, fsG) {
      const z = szW, g = gW || (gW = ctx2(wv)); if (!g || !z) return;
      if (g.setTransform) g.setTransform(z.r, 0, 0, z.r, 0, 0);
      const W = z.W, H = z.H, mid = H / 2, amp = H / 2 - 10, nW = waveWin(), k = mode === 'mic' ? 1 : (fsG || FS.A);
      // afterglow: fade what is there instead of clearing it
      g.globalCompositeOperation = 'destination-out'; g.fillStyle = 'rgba(0,0,0,0.42)'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over';
      if (total < nW + 8) return;
      // trigger: a rising crossing of the lightly smoothed signal, so the shape holds still (like a scope); free-running if none
      const per = f1 ? sr / f1 : sr / 30, span = Math.min(Math.round(per * 1.5), total - nW - 4), sEnd = total - nW;
      const b = Math.max(1, Math.round(per / 16));
      let a = sEnd - span, mean = 0, pk = 0, s2 = 0;
      for (let i = sEnd - span; i < total; i++) { const v = ring[i & m]; mean += v; } mean /= (total - sEnd + span);
      for (let i = sEnd; i < total; i++) { const v = ring[i & m] - mean, av = v < 0 ? -v : v; if (av > pk) pk = av; s2 += v * v; }
      const h = 0.25 * Math.sqrt(s2 / nW);
      let sum = 0; for (let i = a - b; i < a; i++) sum += ring[i & m] - mean;
      let armed = false, trig = -1;
      for (let i = a; i <= sEnd; i++) {
        sum += ring[i & m] - ring[(i - b) & m]; const sm = sum / b;
        if (sm < -h) armed = true; else if (armed && sm >= 0) { trig = i - (b >> 1); armed = false; }
      }
      const s0 = trig > 0 ? Math.min(trig, sEnd) : sEnd; trigLast = trig;
      // scale: nice steps, up at once, down only when well under for a while
      const pkG = pk * k;
      // scale: up at once; down after about a third of a second well under it, so it settles fast after a knock or the first second
      const gk = mode === 'mic' ? 0.01 : 1, floor = G_FLOOR[mode === 'mic' ? 'mic' : 'sensor'];
      const fit = v => { const want = Math.max(v * 1.08, floor); for (let i = 0; i < G_STEPS.length; i++) if (G_STEPS[i] * gk >= want) return G_STEPS[i] * gk; return G_STEPS[G_STEPS.length - 1] * gk; };
      if (!waveFull || pkG > waveFull) { waveFull = fit(pkG); waveLow = 0; g.clearRect(0, 0, W, H); }
      else if (pkG < waveFull * 0.45 && fit(pkG) < waveFull) { if (++waveLow > 10) { waveFull = fit(pkG); waveLow = 0; g.clearRect(0, 0, W, H); } } else waveLow = 0;
      const key = waveFull + '|' + W + 'x' + H + '|' + nW; if (key !== gridKey) { gridKey = key; drawGrid(); }
      if (!(framesN % 6)) wrEl.textContent = mode === 'mic' ? '' : 'peak ' + fmt(pkG) + ' g';
      const yk = amp / (waveFull / k), cols = Math.max(2, Math.floor(W)), per2 = nW / cols;
      g.strokeStyle = C.red; g.lineWidth = 1.75; g.lineJoin = 'round'; g.beginPath();
      if (per2 <= 1.5) {   // fewer samples than columns: a plain line
        for (let i = 0; i < nW; i++) { const x = i / (nW - 1) * W, y = mid - (ring[(s0 + i) & m] - mean) * yk; i ? g.lineTo(x, y) : g.moveTo(x, y); }
      } else {             // one min-max pair per column
        for (let c = 0; c < cols; c++) {
          const i0 = s0 + Math.floor(c * per2), i1 = s0 + Math.floor((c + 1) * per2);
          let lo = 1e9, hi = -1e9; for (let i = i0; i < i1; i++) { const v = ring[i & m]; if (v < lo) lo = v; if (v > hi) hi = v; }
          const x = c + .5, y1 = mid - (hi - mean) * yk, y2 = mid - (lo - mean) * yk;
          if (c) g.lineTo(x, y1); else g.moveTo(x, y1); g.lineTo(x, y2);
        }
      }
      g.stroke();
      wavePk = pkG; waveClip = mode !== 'mic' && pk + (mean < 0 ? -mean : mean) >= 0.98;
    }
    let wavePk = 0, waveClip = false;
    const clipped = () => waveClip;
    function drawSpec(ease) {
      const z = szS, g = gS || (gS = ctx2(sp)); if (!g || !z || !specReady) return;
      if (g.setTransform) g.setTransform(z.r, 0, 0, z.r, 0, 0);
      const W = z.W, H = z.H, L = 6, R = 6, T = 18, B = 18, fTop = fView, X = f => L + (W - L - R) * f / fTop;
      g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
      g.font = '11px system-ui, -apple-system, Arial, sans-serif'; g.textBaseline = 'alphabetic'; g.lineWidth = 1;
      const e = ease ? 0.35 : 1, kLo = Math.max(1, Math.ceil((mode === 'mic' ? 20 : 2) / df));
      // grid
      g.strokeStyle = C.faint; g.beginPath();
      for (let i = 1; i <= 3; i++) { const y = Math.round(T + (H - B - T) * i / 4) + .5; g.moveTo(L, y); g.lineTo(W - R, y); }
      g.stroke(); g.strokeStyle = C.grid; g.beginPath(); g.moveTo(L, H - B + .5); g.lineTo(W - R, H - B + .5); g.stroke();
      let pkK = -1, pkV = -1e9;
      if (mode === 'mic') {
        dispTop = dispTop ? dispTop + (specMax - dispTop) * e : specMax; const top = dispTop, bot = top - 70;
        const Y = v => T + (H - B - T) * (1 - (Math.max(v, bot) - bot) / (top - bot));
        for (let k = kLo; k <= kTop; k++) { const v = 10 * Math.log10(Math.max(avg[k] * 4 / (wsum * wsum) / 2, 1e-20)); disp[k] = disp[k] ? disp[k] + (v - disp[k]) * e : v;
          hold[k] = Math.max(disp[k], (hold[k] || -200) - 0.4); if (k <= kDraw && disp[k] > pkV) { pkV = disp[k]; pkK = k; } }
        g.fillStyle = C.fill; g.beginPath(); g.moveTo(X(kLo * df), H - B); for (let k = kLo; k <= kDraw; k++) g.lineTo(X(k * df), Y(disp[k])); g.lineTo(X(kDraw * df), H - B); g.closePath(); g.fill();
        g.strokeStyle = C.hold; g.beginPath(); for (let k = kLo; k <= kDraw; k++) { const x = X(k * df), y = Y(hold[k]); k === kLo ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke();
        g.strokeStyle = C.red; g.lineWidth = 1.75; g.beginPath(); for (let k = kLo; k <= kDraw; k++) { const x = X(k * df), y = Y(disp[k]); k === kLo ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke(); g.lineWidth = 1;
        g.fillStyle = C.dim; g.textAlign = 'right'; g.fillText('dB, relative', W - R, 12);
        if (pkK > 0 && !(framesN % 6)) srEl.textContent = 'loudest ' + Math.round(pkK * df) + ' Hz';
      } else {
        const G = (lastFs || FS.A) * G_IN, target = specMax * 1.1;
        dispTop = dispTop ? dispTop + (target - dispTop) * e : target; const top = dispTop;
        const Y = v => T + (H - B - T) * (1 - Math.min(1, v / top));
        for (let k = kLo; k <= kTop; k++) { const v = Math.sqrt(avg[k]) * 2 / wsum * G / (2 * Math.PI * k * df) / Math.SQRT2; disp[k] = disp[k] + (v - disp[k]) * e;
          hold[k] = Math.max(disp[k], hold[k] * 0.985); if (k <= kDraw && disp[k] > pkV) { pkV = disp[k]; pkK = k; } }
        // 1x, 2x, 3x: dashed, labelled at the foot
        if (f1) { g.strokeStyle = C.grid; if (g.setLineDash) g.setLineDash([3, 4]); g.fillStyle = C.dim; g.textAlign = 'center';
          for (let h = 1; h <= 3; h++) { const f = h * f1; if (f >= fTop) break; const x = Math.round(X(f)) + .5; g.beginPath(); g.moveTo(x, T); g.lineTo(x, H - B); g.stroke(); g.fillText(h + 'x', x, T - 5); }
          if (g.setLineDash) g.setLineDash([]); }
        g.fillStyle = C.fill; g.beginPath(); g.moveTo(X(kLo * df), H - B); for (let k = kLo; k <= kDraw; k++) g.lineTo(X(k * df), Y(disp[k])); g.lineTo(X(kDraw * df), H - B); g.closePath(); g.fill();
        g.strokeStyle = C.hold; g.beginPath(); for (let k = kLo; k <= kDraw; k++) { const x = X(k * df), y = Y(hold[k]); k === kLo ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke();
        g.strokeStyle = C.red; g.lineWidth = 1.75; g.lineJoin = 'round'; g.beginPath(); for (let k = kLo; k <= kDraw; k++) { const x = X(k * df), y = Y(disp[k]); k === kLo ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke(); g.lineWidth = 1;
        if (pkK > 0) { const x = X(pkK * df), y = Y(disp[pkK]); g.fillStyle = C.text; g.beginPath(); g.arc(x, y, 3, 0, 6.2832); g.fill(); }
        if (pkK > 1 && pkK < kTop && !(framesN % 6)) {   // the biggest line's frequency, read between lines (parabola); no level here
          const a0 = Math.log(disp[pkK - 1] + 1e-12), b0 = Math.log(disp[pkK] + 1e-12), c0 = Math.log(disp[pkK + 1] + 1e-12), dn = a0 - 2 * b0 + c0, f = (pkK + (dn < 0 ? 0.5 * (a0 - c0) / dn : 0)) * df;
          const h = f1 ? Math.round(f / f1) : 0, near = h >= 1 && h <= 3 && Math.abs(f / f1 - h) < 0.06;
          srEl.textContent = (near ? h + 'x · ' : 'top ') + f.toFixed(1) + ' Hz'; }
        // the chart's top, not the reading; a signal cut off at full scale has no true size, so the label says that instead of a big number
        g.fillStyle = C.dim; g.textAlign = 'right'; g.fillText(clipped() ? 'cut off: too strong' : 'scale ' + fmt(top) + ' in/s', W - R, 12);
      }
      g.fillStyle = C.dim; g.textAlign = 'center'; const step = niceStep(fTop, W < 400 ? 4 : 6);
      for (let f = 0; f <= fTop + 1e-9; f += step) { const last = f + step > fTop; g.textAlign = f === 0 ? 'left' : last ? 'right' : 'center';
        g.fillText(String(Math.round(f)) + (last ? ' Hz' : ''), f === 0 ? L : last ? W - R : X(f), H - 4); }
    }
    function drawLevel() {
      if (!showLevel || micIn) return;
      const lv = level(); if (lv.value == null) return;
      const v = lv.value, nw = lv.now;
      if (v !== lastLevel) { lastLevel = v;
        valEl.textContent = mode === 'mic' ? fmtDb(v) : fmtLevel(v);
        fillEl.style.transform = 'scaleX(' + (mode === 'mic' ? micPos(v) : meterPos(v, cuts)).toFixed(4) + ')'; }
      if (nw !== lastNow) { lastNow = nw; ndlEl.style.transform = 'translateX(' + ((mode === 'mic' ? micPos(nw) : meterPos(nw, cuts)) * 100).toFixed(2) + '%)'; }
    }
    const micPos = db => Math.max(0, Math.min(1, (db - MIC_DB0) / -MIC_DB0));
    let lastSig = '';
    function sigLine() {
      if (micIn) return;
      const c0 = silent ? NO_SIGNAL : sigCheck();
      const t = c0.key === 'ok' && found ? 'Signal good · sensor found' : c0.text, cl = 'acevl-sig ' + (c0.key === 'ok' ? 'ok' : 'bad');
      if (t !== lastSig || sigEl.className !== cl) { lastSig = t; sigEl.className = cl;
        // "Signal good · sensor found" sits as two short lines beside the number, so it never wraps or pushes the number
        const parts = c0.key === 'ok' ? t.split(' · ') : [t];
        if (parts.length === 2) { sigEl.textContent = ''; const box = doc.createElement('span'); parts.forEach((x, i) => { const sp2 = doc.createElement('span'); sp2.className = 'l' + (i + 1); if (i) { const sep = doc.createElement('span'); sep.className = 'acevl-vh'; sep.textContent = ' · '; sp2.appendChild(sep); } sp2.appendChild(doc.createTextNode(x.charAt(0).toUpperCase() + x.slice(1))); box.appendChild(sp2); }); sigEl.appendChild(box); }
        else sigEl.textContent = t; }
    }
    // signal check, the result's rule (judge): the share of cut-off samples so far on the channel in use, and the raw level of its last half second
    function sigCheck() {
      const sn = Math.min(total, Math.round(sr / 2), len >> 1), ring = lastRing || ring0, s = stats(ring, total, sn, ST);
      return judge((ring === ring1 ? cut1 : cut0) / Math.max(1, cutN), 20 * Math.log10(Math.max(s.rms, 1e-10)), mode);
    }
    function signal() {
      if (dead || silent || !ring0 || !total) return 'none';
      try { if (!lastRing && total >= Math.min(N, len)) pick(total, Math.min(total, N)); return sigCheck().key; } catch (e) { return 'none'; }
    }
    // ---------- frame loop ----------
    let raf = 0, budget = 0, lastTs = 0, lastFrameAt = 0, framesN = 0, msSum = 0, msMax = 0, drawnTotal = -1, sizeCheck = 0;
    const msHist = new Float32Array(512); let msHi = 0;
    const rAF = win0.requestAnimationFrame ? win0.requestAnimationFrame.bind(win0) : null, cAF = win0.cancelAnimationFrame ? win0.cancelAnimationFrame.bind(win0) : null;
    function measure(force) {
      if (!force && --sizeCheck > 0 && szW) return;
      sizeCheck = 30;
      szW = size(wv, 340, 110); const g2 = size(wvg, 340, 110); szG = g2; szS = size(sp, 340, 150);
      if (szW.changed || g2.changed) { gridKey = ''; try { fitTag(); } catch (e) { /* words only */ } }
    }
    function frame(eased) {
      if (dead || done) return;
      const t0 = perfNow(); lastFrameAt = Date.now();
      measure(false);
      if (!ring0) { if (!gridKey) { gridKey = 'idle'; drawGrid(); } return; }
      hops(eased ? 8 : 64);
      if (total === drawnTotal) return;
      drawnTotal = total;
      if (total < Math.min(N, len)) return;
      if (!lastRing) pick(total, N);
      try { drawWave(lastRing || ring0, lastFs); } catch (e) { /* never stops the recording */ }
      try { drawSpec(eased); } catch (e) { /* never stops the recording */ }
      drawLevel(); sigLine();
      const ms = perfNow() - t0; framesN++; msSum += ms; if (ms > msMax) msMax = ms; msHist[msHi++ & 511] = ms;
      const lag = perfNow() - lastPushT; lagSum += lag; lagN++; if (lag > lagMax) lagMax = lag;
      if (typeof o.onFrame === 'function') try { o.onFrame({ t: perfNow(), total, wavePk, level: level(), ms }); } catch (e) { /* test hook */ }
    }
    function loop(ts) {
      raf = 0; if (dead || done) return;
      raf = rAF(loop);
      // at most 30 frames a second whatever the screen's rate (60, 90, 120 Hz, or an uneven one): a small time budget
      const now = perfNow(), dt = lastTs ? Math.min(100, now - lastTs) : FRAME_MS; lastTs = now; budget += dt;   // real elapsed time, not the frame stamp
      if (budget < FRAME_MS - 4) return;
      budget = Math.min(FRAME_MS, budget - FRAME_MS); if (budget < 0) budget = 0;
      frame(true);
    }
    if (rAF) raf = rAF(loop);
    function stats2() {
      const n = Math.min(msHi, 512), a = Array.from(msHist.subarray(0, n)).sort((x, y) => x - y);
      return { frames: framesN, msAvg: framesN ? msSum / framesN : 0, msMax, msP95: n ? a[Math.floor(n * 0.95)] : 0, lagMs: lagN ? lagSum / lagN : 0, lagMaxMs: lagMax };
    }
    // ---------- the reveal: the page's graded result (AceVib, unchanged) lands on the scale ----------
    let revealT = [];
    function reveal(r) {
      r = r || {};
      if (dead) return Promise.resolve();
      try { frame(false); } catch (e) { /* last draw */ }
      done = true; watching = false; clearTimeout(silenceT); silenceT = null; if (raf && cAF) cAF(raf); raf = 0;
      el.classList.remove('idle'); el.classList.add('done');
      const lvN = Math.max(0, Math.min(5, Math.round(Number(r.level) || 0))), col = LVC[lvN];
      const reduce = !!(win0.matchMedia && win0.matchMedia('(prefers-reduced-motion: reduce)').matches);
      leftEl.textContent = 'Done'; barI.style.transform = 'scaleX(1)';
      if (r.unit) q('.acevl-unit').textContent = r.unit;
      mcap[0].textContent = ''; mcap[1].textContent = '';
      const zones = el.querySelectorAll('.acevl-zones i'), target = Number(r.value);
      const pos = isFinite(target) ? (mode === 'mic' ? micPos(target) : meterPos(target, cuts)) : 0;
      zones.forEach((z, i) => {
        z.style.transitionDelay = reduce ? '0s' : (i * 0.07) + 's';
        z.style.backgroundColor = zones.length === 1 ? (lvN ? 'var(--lv' + lvN + ',' + col[0] + ')' : 'var(--dim)') : 'var(--lv' + (i + 1) + ',' + LVC[i + 1][0] + ')';
      });
      ndlEl.style.transform = 'translateX(' + (pos * 100).toFixed(2) + '%)';
      if (zones.length === 5 && lvN) revealT.push(setTimeout(() => zones.forEach((z, i) => { z.style.transitionDelay = '0s'; if (i + 1 !== lvN) z.style.opacity = '0.3'; }), reduce ? 0 : 900));
      // count the number to the graded value
      const from = lastLevel !== -1 ? lastLevel : target, fmtV = v => mode === 'mic' ? fmtDb(v) : fmtLevel(v);
      if (isFinite(target)) {
        if (reduce || !rAF || !isFinite(from)) valEl.textContent = fmtV(target);
        else { const t0 = perfNow(), D = 700; const step = () => { if (dead) return; const u = Math.min(1, (perfNow() - t0) / D), k = 1 - Math.pow(1 - u, 3);
          valEl.textContent = fmtV(from + (target - from) * k); if (u < 1) rAF(step); }; rAF(step); }
      }
      if (r.word) {
        const w = doc.createElement('div'); w.className = 'acevl-word'; w.setAttribute('role', 'status'); w.textContent = r.word;
        w.style.background = lvN ? 'var(--lv' + lvN + ',' + col[0] + ')' : col[0]; w.style.color = col[1];
        if (reduce) w.style.animation = 'none';
        el.appendChild(w);
        el.style.borderColor = lvN ? 'var(--lv' + lvN + ',' + col[0] + ')' : '';
      }
      return new Promise(res => { revealT.push(setTimeout(res, reduce ? 0 : 1300)); });
    }
    function destroy() {
      dead = true; clearTimeout(silenceT); silenceT = null; revealT.forEach(clearTimeout); revealT = [];
      if (raf && cAF) cAF(raf); raf = 0;
      if (el.parentNode) el.parentNode.removeChild(el);
      ring0 = ring1 = re = im = win = avg = disp = hold = lastRing = P.ring = null;
    }
    return { el, push, progress, setSr, setInput, signal, level, reveal, stats: stats2, destroy,
      draw: () => { try { frame(false); } catch (e) { /* ignore */ } }, get mode() { return mode; } };
  }

  // A made-up Digiducer-like reading: both channels (B about 1.99 times A), a motor at rpm with some unbalance (1x),
  // a little 2x, a touch of 120 Hz and broadband noise. Velocity targets in in/s rms; samples are fractions of full scale.
  function sampleSignal(o) {
    o = o || {};
    const sr = Number(o.sr) || 48000, sec = Number(o.seconds) || 10, n = Math.round(sr * sec), rpm = Number(o.rpm) > 0 ? Number(o.rpm) : 1780, f1 = rpm / 60;
    const parts = [[f1, 0.085, 0.3], [2 * f1, 0.022, 1.1], [3 * f1, 0.006, 2.0], [120, 0.004, 0.5]];   // [Hz, in/s rms, phase]
    const amp = parts.map(([f, v, ph]) => [2 * Math.PI * f / sr, v * Math.SQRT2 * 2 * Math.PI * f / G_IN, ph]);   // acceleration peak in g
    const a = new Float64Array(n), b = new Float64Array(n);
    let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
    for (let i = 0; i < n; i++) {
      let g = 0.004 * rnd(); for (let j = 0; j < amp.length; j++) g += amp[j][1] * Math.sin(amp[j][0] * i + amp[j][2]);
      g *= 1 + 0.03 * Math.sin(2 * Math.PI * 0.7 * i / sr);   // a slow wobble, as a real machine has
      a[i] = g / FS.A; b[i] = g / FS.B;
    }
    return { sr, chs: [a, b], rpm };
  }

  root.AceVibLive = { create, check, judge, SIG, viewTop, isPhoneMic, sampleSignal, fft, meterPos };
})(typeof self !== 'undefined' ? self : this);
