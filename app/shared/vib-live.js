/* Ace Reliability: live view while a vibration reading records (window.AceVibLive). Plain script, no modules, no dependencies.
 *
 *   const lv = AceVibLive.create(hostElement, { mode:'sensor'|'mic', seconds:10, fsG:115.6, rpm, label:'', onStop() {}, onSilence() {} });
 *   lv.push(ch0, ch1)   each chunk the capture loop receives (Float32Array; ch1 optional). Only copied here, never changed.
 *   lv.progress(f)      0 to 1, from the capture's own tick
 *   lv.setInput(label)  the input's track label, once the phone has opened it: in sensor mode, the phone's own microphone is called out
 *   lv.signal()         the signal check now: 'ok' | 'clip' | 'quiet' | 'none' (no chunk yet, or none for a second: unplugged)
 *   opts.onSilence()    optional, called once when no chunk has come for 1 second while recording (from the first chunk until
 *                       progress reaches 1). The signal line says "No signal: is the sensor plugged in?" at once, with or without it.
 *   lv.destroy()        removes the panel and lets go of its buffers
 *
 * What it shows, on a dark panel with white text and red traces: the signal check first and biggest (good, too strong, very weak,
 * or the phone's own microphone), a bar with the seconds left, a scrolling waveform (the last 2 seconds) and a live spectrum
 * (sensor: velocity in in/s rms, 0 to about 15x running speed, 500 Hz when the speed is unknown; phone mic: dB), a few times a second.
 * With opts.onStop it has one Stop button; the page decides what stopping means (it saves nothing).
 * It never shows a level, a colour grade or a result word: the reading is graded only once it is finished.
 * Kept cheap for an old tablet: at most 4 draws a second, fixed buffers reused, one 4096 or 8192 point FFT per draw.
 *
 *   AceVibLive.sampleSignal({ rpm, sr, seconds }) -> { sr, chs:[chA, chB] }   a made-up two-channel Digiducer-like signal
 *   AceVibLive.check(peak, rmsDb, mode) -> { key:'ok'|'clip'|'quiet', text }   the signal check words
 *   AceVibLive.viewTop(rpm, sr) -> Hz   the sensor spectrum's range (same rule as AceVibCharts.viewTop)
 *   AceVibLive.isPhoneMic(label) -> true when a track label names an input that isn't the sensor
 */
(function (root) {
  'use strict';
  const CH = { text: '#ffffff', dim: '#bdbdbd', grid: '#555555', red: '#ff2d4f', bg: '#121212' };
  const FS = { A: 115.6, B: 58.1 }, RATIO = FS.A / FS.B, G_IN = 386.09;
  const WAVE_S = 2, DRAW_MS = 250, MIC_TOP = 4000, SILENT_MS = 1000;
  const NO_SIGNAL = { key: 'none', text: 'No signal: is the sensor plugged in?' };
  // Sensor spectrum range: about 15 times running speed, rounded up to 50 Hz, 200 to 1000 Hz; 500 Hz when the speed is unknown.
  function viewTop(rpm, sr) {
    const f1 = Number(rpm) > 0 ? Number(rpm) / 60 : 0, top = f1 ? Math.min(1000, Math.max(200, Math.ceil(15 * f1 / 50) * 50)) : 500;
    return Number(sr) > 0 ? Math.min(top, sr / 2) : top;
  }
  // A track label that names something other than the USB sensor (e.g. "iPhone Microphone"). An empty label says nothing.
  const isPhoneMic = label => !!label && !/digiducer|usb|333|sensor|accel/i.test(String(label));
  const CSS = '.acevl{background:' + CH.bg + ';color:' + CH.text + ';border-radius:14px;padding:12px 12px 10px;margin:10px 0}' +
    '.acevl-top{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font:700 1rem/1.3 system-ui,Arial,sans-serif}' +
    '.acevl-tag{color:' + CH.red + ';font-weight:800}' +
    '.acevl-bar{height:8px;border-radius:4px;background:#333;overflow:hidden;margin:8px 0 10px}.acevl-bar i{display:block;height:100%;width:0;background:' + CH.red + ';transition:width .2s linear}' +
    '.acevl canvas{display:block;width:100%;height:96px;background:' + CH.bg + '}.acevl canvas.acevl-sp{height:140px}' +
    '.acevl-cap{font:.8rem/1.3 system-ui,Arial,sans-serif;color:' + CH.dim + ';margin:2px 0 8px}' +
    '.acevl-sig{display:flex;align-items:center;gap:10px;font:800 1.2rem/1.3 system-ui,Arial,sans-serif;margin:0 0 6px;min-height:1.6em}' +
    '.acevl-sig::before{content:"";flex:none;width:14px;height:14px;border-radius:7px;background:#8a8a8a}' +
    '.acevl-sig.ok::before{background:#7CB342}.acevl-sig.bad{color:#ffd0d8}.acevl-sig.bad::before{background:' + CH.red + '}' +
    '.acevl-stop{display:block;width:100%;min-height:52px;margin:6px 0 2px;border:2px solid #fff;border-radius:14px;background:transparent;color:#fff;font:800 1.1rem system-ui,Arial,sans-serif;cursor:pointer}' +
    '.acevl-stop:active{background:#ffffff22}';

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
  function check(peak, rmsDb, mode) {
    const mic = mode === 'mic';
    if (peak >= 0.985) return { key: 'clip', text: mic ? 'Too loud: the sound is being cut off' : 'Too strong: the signal is being cut off' };
    if (rmsDb < -80) return { key: 'quiet', text: mic ? 'Very quiet: check nothing covers the mic' : 'Very weak: check the sensor is plugged in and on the machine' };
    return { key: 'ok', text: 'Signal good' };
  }
  const niceStep = (max, n) => { const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p; return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p; };
  const fmt = v => { const a = Math.abs(v); return a >= 10 ? v.toFixed(0) : a >= 1 ? v.toFixed(1) : a >= 0.1 ? v.toFixed(2) : a >= 0.01 ? v.toFixed(3) : v.toPrecision(2); };

  function create(host, o) {
    o = o || {};
    const doc = host.ownerDocument || document, mode = o.mode === 'mic' ? 'mic' : 'sensor', seconds = Number(o.seconds) || 10;
    css(doc);
    const el = doc.createElement('div'); el.className = 'acevl';
    el.innerHTML = '<p class="acevl-sig" role="status">Checking the signal</p>' +
      '<div class="acevl-top"><span class="acevl-tag"></span><span class="acevl-left">Getting ready</span></div>' +
      '<div class="acevl-bar" role="progressbar" aria-label="Recording" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>' +
      '<canvas class="acevl-wv" aria-hidden="true"></canvas><p class="acevl-cap"></p>' +
      '<canvas class="acevl-sp" aria-hidden="true"></canvas><p class="acevl-cap"></p>' +
      (typeof o.onStop === 'function' ? '<button type="button" class="acevl-stop">Stop</button>' : '');
    host.appendChild(el);
    const q = s => el.querySelector(s), caps = el.querySelectorAll('.acevl-cap');
    q('.acevl-tag').textContent = o.label || (mode === 'mic' ? 'Listening' : 'Recording');
    let fTopSensor = viewTop(o.rpm, o.sr);
    const capSpec = () => mode === 'mic' ? 'Live spectrum in dB, to ' + MIC_TOP + ' Hz' : 'Live spectrum in in/s, 0 to ' + Math.round(fTopSensor) + ' Hz';
    caps[0].textContent = mode === 'mic' ? 'Sound, the last 2 seconds' : 'Waveform in g, the last 2 seconds';
    caps[1].textContent = capSpec();
    if (q('.acevl-stop')) q('.acevl-stop').onclick = () => { if (!dead) o.onStop(); };
    // The phone's own microphone in sensor mode: said during the recording, and it stays the signal line.
    let micIn = false;
    function setInput(label) { if (dead || mode === 'mic' || !isPhoneMic(label)) return; micIn = true;
      const sig = q('.acevl-sig'); sig.textContent = "This is the phone's own microphone, not the sensor. Plug the sensor in and start again."; sig.className = 'acevl-sig bad'; }
    const wv = q('.acevl-wv'), sp = q('.acevl-sp');
    // Buffers are made on the first chunk, when the sample rate is known, and reused for every draw.
    let sr = Number(o.sr) || 0, ring0 = null, ring1 = null, len = 0, wpos = 0, total = 0, two = false;
    let N = 0, re = null, im = null, win = null, wsum = 0, avg = null, lastDraw = 0, waveMax = 0, specMax = 0, dead = false;
    function alloc() {
      N = sr > 32000 ? 8192 : 4096;
      len = 1; while (len < Math.max(N, Math.ceil(sr * WAVE_S))) len <<= 1;
      ring0 = new Float32Array(len); ring1 = new Float32Array(len);
      re = new Float64Array(N); im = new Float64Array(N); win = new Float64Array(N); wsum = 0; avg = new Float64Array((N >> 1) + 1);
      for (let i = 0; i < N; i++) { win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)); wsum += win[i]; }
    }
    function setSr(v) { if (v > 0 && v !== sr) { sr = v; ring0 = null; const t = viewTop(o.rpm, sr); if (t !== fTopSensor) { fTopSensor = t; caps[1].textContent = capSpec(); } } }
    // Silence watch: armed by the first chunk, one timer at a time, ended when the recording is done (progress 1) or the panel goes.
    let lastChunk = 0, silent = false, silenceT = null, watching = true, silenceSaid = false;
    function watch() {
      silenceT = null;
      if (dead || !watching) return;
      const gap = Date.now() - lastChunk;
      if (gap < SILENT_MS) { silenceT = setTimeout(watch, SILENT_MS - gap + 20); return; }
      silent = true;
      if (!micIn) { const sig = q('.acevl-sig'); sig.textContent = NO_SIGNAL.text; sig.className = 'acevl-sig bad'; }
      if (!silenceSaid && typeof o.onSilence === 'function') { silenceSaid = true; try { o.onSilence(); } catch (e) { /* the page decides; never breaks the view */ } }
    }
    function push(d, d2) {
      if (dead || !d || !d.length) return;
      const now = Date.now();
      lastChunk = now; silent = false;
      if (watching && !silenceT) silenceT = setTimeout(watch, SILENT_MS + 20);
      if (!sr) sr = 48000;
      if (!ring0) alloc();
      if (d2 && d2 !== d) two = true;
      const m = len - 1;
      for (let i = 0; i < d.length; i++) { const p = (wpos + i) & m; ring0[p] = d[i]; ring1[p] = d2 ? d2[i] : d[i]; }
      wpos = (wpos + d.length) & m; total += d.length;
      if (now - lastDraw >= DRAW_MS) { lastDraw = now; try { draw(); } catch (e) { /* a drawing problem never stops the recording */ } }
    }
    function progress(f) {
      if (dead) return;
      f = Math.max(0, Math.min(1, Number(f) || 0));
      if (f >= 1) { watching = false; clearTimeout(silenceT); silenceT = null; }
      q('.acevl-bar i').style.width = Math.round(f * 100) + '%'; q('.acevl-bar').setAttribute('aria-valuenow', String(Math.round(f * 100)));
      q('.acevl-left').textContent = f <= 0 ? 'Getting ready' : f >= 1 ? 'Working it out' : Math.max(1, Math.ceil(seconds * (1 - f))) + ' s left';
    }
    // Plain loops over the last n samples of a ring (start index s = (wpos - n) & (len - 1)): no closures, so an old tablet keeps up.
    function stats(ring, n) {
      const m = len - 1, s = (wpos - n) & m; let mean = 0, pk = 0, s2 = 0;
      for (let i = 0; i < n; i++) mean += ring[(s + i) & m]; mean /= n || 1;
      for (let i = 0; i < n; i++) { const v = ring[(s + i) & m], a = v < 0 ? -v : v; if (a > pk) pk = a; s2 += (v - mean) * (v - mean); }
      return { pk, rms: Math.sqrt(s2 / (n || 1)), mean };
    }
    // Which ring is the sensor channel in use, and its scale: B (finer) unless it clips, as AceVib.pickChannel does on the whole recording.
    function pick(n) {
      if (mode === 'mic' || !two) return { ring: ring0, fsG: mode === 'mic' ? null : (Number(o.fsG) || FS.A) };
      const a = stats(ring0, n), b = stats(ring1, n), near = (x, y) => Math.abs(x / y - 1) < 0.12;
      if (!(a.rms > 0 && b.rms > 0)) return { ring: ring0, fsG: Number(o.fsG) || FS.A };
      const r = b.rms / a.rms;
      let A = null, B = null, sa = a, sb = b;
      if (near(r, RATIO)) { A = ring0; B = ring1; } else if (near(r, 1 / RATIO)) { A = ring1; B = ring0; sa = b; sb = a; } else return { ring: ring0, fsG: Number(o.fsG) || FS.A };
      return sb.pk < 0.98 ? { ring: B, fsG: FS.B } : { ring: A, fsG: FS.A, peak: sa.pk };
    }
    function ctx(c) {
      const W = c.clientWidth || 340, H = c.clientHeight || (c === sp ? 140 : 96), r = (root.devicePixelRatio || 1);
      if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
      const g = c.getContext && c.getContext('2d'); if (!g) return null;
      if (g.setTransform) g.setTransform(r, 0, 0, r, 0, 0);
      g.fillStyle = CH.bg; g.fillRect(0, 0, W, H); g.font = '11px Arial'; g.textBaseline = 'alphabetic';
      return { g, W, H };
    }
    function draw() {
      if (dead || !ring0 || total < Math.min(N, sr / 4)) return;
      const n = Math.min(total, N), P = pick(n);
      const c0 = silent ? NO_SIGNAL : sigCheck(P);
      const sig = q('.acevl-sig'); if (!micIn) { sig.textContent = c0.text; sig.className = 'acevl-sig ' + (c0.key === 'ok' ? 'ok' : 'bad'); }
      drawWave(P); drawSpec(P, n);
    }
    // signal check on the last half second of the channel in use
    function sigCheck(P) {
      const sn = Math.min(total, Math.round(sr / 2)), s = stats(P.ring, sn);
      return check(P.peak != null ? P.peak : s.pk, 20 * Math.log10(Math.max(s.rms, 1e-10)), mode);
    }
    function signal() {
      if (dead || silent || !ring0 || !total) return 'none';
      try { return sigCheck(pick(Math.min(total, N))).key; } catch (e) { return 'none'; }
    }
    function drawWave(P) {
      const c = ctx(wv); if (!c) return; const { g, W, H } = c;
      const n = Math.min(total, Math.round(sr * WAVE_S)), k = P.fsG || 1, mid = (H - 4) / 2;
      const ring = P.ring, m = len - 1, s = (wpos - n) & m;
      let pk = 1e-12; for (let i = 0; i < n; i++) { const v = ring[(s + i) & m], a = v < 0 ? -v : v; if (a > pk) pk = a; }
      waveMax = Math.max(pk, waveMax * 0.85);   // scale follows the signal, without jumping on every draw
      g.strokeStyle = CH.grid; g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();
      g.strokeStyle = CH.red; g.lineWidth = 1; g.beginPath();
      // empty on the left until 2 seconds have come in, so the trace scrolls in from the right
      const full = Math.round(sr * WAVE_S), off = W * (1 - n / full), per = n / Math.max(1, W - off);
      const yk = mid * .92 / waveMax, x0 = Math.floor(off), cols = Math.max(0, Math.floor(W) - x0);
      for (let c = 0; c < cols; c++) {   // one min-max stroke per screen column
        const i0 = Math.floor(c * per), i1 = Math.min(n, Math.floor((c + 1) * per)); if (i1 <= i0) continue;
        let lo = 1e9, hi = -1e9; for (let i = i0; i < i1; i++) { const v = ring[(s + i) & m]; if (v < lo) lo = v; if (v > hi) hi = v; }
        g.moveTo(x0 + c + .5, mid - hi * yk); g.lineTo(x0 + c + .5, mid - lo * yk + 1);
      }
      g.stroke();
      g.fillStyle = CH.text; g.textAlign = 'left';
      g.fillText(mode === 'mic' ? 'sound' : '±' + fmt(waveMax * k) + ' g', 4, 12);
    }
    function drawSpec(P, n) {
      const c = ctx(sp); if (!c) return; const { g, W, H } = c, L = 4, B = 16, T = 14;
      // newest N samples, mean removed, Hann window
      const ring = P.ring, m = len - 1, s = (wpos - n) & m; let mean = 0;
      for (let i = 0; i < n; i++) mean += ring[(s + i) & m]; mean /= n;
      re.fill(0); im.fill(0); const s0 = N - n; for (let i = 0; i < n; i++) re[s0 + i] = (ring[(s + i) & m] - mean) * win[s0 + i];
      fft(re, im);
      const df = sr / N, fTop = Math.min(mode === 'mic' ? MIC_TOP : fTopSensor, sr / 2), k1 = Math.floor(fTop / df), half = N >> 1;
      const ws = wsum * n / N || 1;
      for (let k = 1; k <= Math.min(half, k1); k++) { const p = (re[k] * re[k] + im[k] * im[k]); avg[k] = avg[k] ? 0.6 * avg[k] + 0.4 * p : p; }   // a little averaging steadies the lines
      const X = f => L + (W - L - 4) * f / fTop, kLo = Math.max(1, Math.ceil((mode === 'mic' ? 20 : 2) / df));
      let ys = [];
      if (mode === 'mic') {
        let top = -1e9; for (let k = kLo; k <= k1; k++) { const v = 10 * Math.log10(Math.max(avg[k] * 4 / (ws * ws) / 2, 1e-20)); ys[k] = v; if (v > top) top = v; }
        specMax = Math.max(top, specMax - 1.5); const bot = specMax - 70;
        const Y = v => T + (H - B - T) * (1 - (Math.max(v, bot) - bot) / (specMax - bot));
        g.strokeStyle = CH.red; g.lineWidth = 1.5; g.beginPath(); for (let k = kLo; k <= k1; k++) { const x = X(k * df), y = Y(ys[k]); k === kLo ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke(); g.lineWidth = 1;
        g.fillStyle = CH.text; g.textAlign = 'left'; g.fillText('dB, relative', L, 11);
      } else {
        const G = (P.fsG || FS.A) * G_IN; let top = 1e-9;
        for (let k = kLo; k <= k1; k++) { const amp = Math.sqrt(avg[k]) * 2 / ws, v = amp * G / (2 * Math.PI * k * df) / Math.SQRT2; ys[k] = v; if (v > top) top = v; }   // in/s rms per line
        specMax = Math.max(top, specMax * 0.9);
        const Y = v => T + (H - B - T) * (1 - Math.min(1, v / (specMax * 1.1)));
        g.fillStyle = 'rgba(255,45,79,.25)'; g.strokeStyle = CH.red; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(X(kLo * df), H - B); for (let k = kLo; k <= k1; k++) g.lineTo(X(k * df), Y(ys[k])); g.lineTo(X(k1 * df), H - B); g.closePath(); g.fill();
        g.beginPath(); for (let k = kLo; k <= k1; k++) { const x = X(k * df), y = Y(ys[k]); k === kLo ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke(); g.lineWidth = 1;
        g.fillStyle = CH.text; g.textAlign = 'left'; g.fillText('scale ' + fmt(specMax * 1.1) + ' in/s', L, 11);   // the chart's top, not the reading
        // 1x and 2x: dashed lines, labelled just above the frequency axis (the top left holds the scale)
        if (o.rpm > 0) { const f1 = o.rpm / 60; g.strokeStyle = CH.grid; if (g.setLineDash) g.setLineDash([4, 4]); [1, 2].forEach(m => { const f = m * f1; if (f < fTop) { g.beginPath(); g.moveTo(X(f), T); g.lineTo(X(f), H - B); g.stroke(); g.fillStyle = CH.dim; g.fillText(m + 'x', X(f) + 3, H - B - 4); } }); if (g.setLineDash) g.setLineDash([]); }
      }
      g.fillStyle = CH.text; g.textAlign = 'center'; const step = niceStep(fTop, W < 400 ? 4 : 5);
      for (let f = 0; f <= fTop + 1e-9; f += step) g.fillText(String(Math.round(f)) + (f + step > fTop ? ' Hz' : ''), Math.min(Math.max(X(f), 8), W - 22), H - 3);
    }
    function destroy() { dead = true; clearTimeout(silenceT); silenceT = null; if (el.parentNode) el.parentNode.removeChild(el); ring0 = ring1 = re = im = win = avg = null; }
    return { el, push, progress, setSr, setInput, signal, destroy, draw: () => { try { draw(); } catch (e) { /* ignore */ } }, get mode() { return mode; } };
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

  root.AceVibLive = { create, check, viewTop, isPhoneMic, sampleSignal, fft };
})(typeof self !== 'undefined' ? self : this);
