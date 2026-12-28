/* AceStates: every "nothing to show" or "something went wrong" moment, in one place.
 *   AceStates.panel(kind, opts) -> element      full screen version, or { inline:true } for inside a panel
 *   AceStates.html(kind, opts)  -> the same as a string, with { act:'name' } in place of a handler
 *   AceStates.kinds             -> every kind   AceStates.fromMicError(err, o) / fromSignal(key) -> a kind
 *   AceStates.micReason(goBtn, o) / micReady()  the one-line reason above START, until the microphone has worked once
 * Drawings: gray is what is fine, white (or black) is where to look, red is the one thing to do.
 * It only shows and words things. It never measures, grades or saves anything. */
(function () {
  'use strict';
  const D = document, N = navigator, UA = N.userAgent || '';

  // ---------- which device and browser, only to pick the right steps ----------
  const ios = ua => /iPhone|iPod|iPad/.test(ua) || (/Macintosh/.test(ua) && N.maxTouchPoints > 1);
  function where(ua) {
    ua = ua || UA;
    const i = ios(ua), a = /Android/.test(ua), v = i && /OS (\d+)_/.exec(ua);
    const alone = N.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches);
    const inApp = /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Line\/|Snapchat|MicroMessenger|GSA\/|Teams|Slack|Outlook/i.test(ua) || (a && /; wv\)/.test(ua)) ||
      (i && !alone && /iPhone|iPod|iPad/.test(ua) && !/Safari\//.test(ua));
    const browser = /CriOS|EdgA?iOS|FxiOS/.test(ua) ? (/CriOS/.test(ua) ? 'chrome' : 'other') : /SamsungBrowser/.test(ua) ? 'samsung' : /Firefox|EdgA|OPR\//.test(ua) ? 'other' : i ? 'safari' : a ? 'chrome' : 'other';
    const dev = i ? (/iPhone|iPod/.test(ua) ? 'phone' : 'tablet') : a ? (/Mobile/.test(ua) ? 'phone' : 'tablet') : 'computer';
    return { os: i ? 'ios' : a ? 'android' : 'other', ver: v ? +v[1] : 0, browser, inApp, alone, dev };
  }
  // Turning the microphone back on, three short steps at most. Sources and what is unverified: README.
  function micSteps(w, go, sys) {
    const last = 'Come back and ' + go + '.';
    if (w.os === 'ios') {
      const app = w.browser === 'chrome' ? 'Chrome' : w.browser === 'safari' ? 'Safari' : 'your browser', deep = !w.ver || w.ver >= 18;
      return ['Open **Settings**, ' + (deep ? 'tap **Apps**, then ' : 'then tap ') + '**' + app + '**.', app === 'Safari' ? 'Tap **Microphone** and choose **Ask**.' : 'Turn on **Microphone**.', last];
    }
    if (w.os === 'android') {
      const app = w.browser === 'samsung' ? 'Samsung Internet' : w.browser === 'chrome' ? 'Chrome' : 'your browser';
      if (sys) return ['Open **Settings**, tap **Apps**, then **' + app + '**.', 'Tap **Permissions**, then **Microphone**, and allow it.', last];
      if (w.browser === 'samsung') return ['Tap the menu lines, then **Settings**, then **Sites and downloads**.', 'Tap **Site permissions**, then **Microphone**, and turn this site on.', last];
      if (w.browser === 'chrome') return [(w.alone ? 'Open Chrome and tap' : 'Tap') + ' the three dots, then **Settings**, then **Site settings**.', 'Tap **Microphone**. Under **Blocked**, tap this site and choose **Allow**.', last];
    }
    return ["Open your browser's settings for this site.", 'Allow the **microphone**.', last];
  }

  // ---------- drawings: 320 x 128, one scene language (machine, sensor, cable, phone, answer) ----------
  const p = (d, c) => `<path class="${c || 'k'}" d="${d}"/>`, r = (x, y, w, h, rx, c) => `<rect class="${c || 'k'}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
  const o = (x, y, a, c) => `<circle class="${c || 'k'}" cx="${x}" cy="${y}" r="${a}"/>`, g = (x, y, s) => `<g transform="translate(${x} ${y})">${s}</g>`;
  // one smooth wave from x0 to x1: h = height, n = half waves
  const wave = (x0, x1, y, h, n) => { const w = (x1 - x0) / n, k = w * .364; let d = `M${x0} ${y}`; for (let i = 0; i < n; i++) { const s = i % 2 ? 1 : -1, a = x0 + i * w; d += `C${(a + k).toFixed(1)} ${y + s * h * 1.33} ${(a + w - k).toFixed(1)} ${y + s * h * 1.33} ${(a + w).toFixed(1)} ${y}`; } return d; };
  const floor = p('M-400 114H720', 'q');
  const motor = c => r(40, 68, 70, 38, 6, c) + r(30, 74, 10, 26, 3, c) + r(110, 72, 13, 30, 3, c) + p('M123 83h13v8h-13M47 106v8h15v-8M88 106v8h15v-8M59 68v-9h22v9', c) + p('M50 78h50M50 87h50M50 96h50', c === 'k' ? 'q' : c);
  const puck = c => r(109, 58, 15, 14, 3, (c || 'k') + ' f') + p('M116.5 58v-6', c);
  const cable = c => p('M116.5 52C116.5 18 156 20 168 54S190 108 220 108S252 106 252 92', c || 'q') + r(247, 82, 10, 9, 2, (c || 'q') + ' f');
  const phone = (c, x) => r((x || 226), 8, 52, 74, 9, (c || 'k') + ' f') + p(`M${(x || 226) + 21} 14.5h10`, 'q');
  const chain = floor + motor('q') + puck('q') + cable('q');
  const loose = floor + motor('q') + puck('q') + p('M116.5 52C116.5 18 154 20 164 58S172 108 196 108', 'k') + r(196, 103.5, 10, 9, 2, 'k f') + p('M213 108C240 108 252 104 252 90', 'r d') + p('M246 95.5l6-6.5 6 6.5', 'r');
  const mic = (x, y, c) => r(x - 6, y - 16, 12, 20, 6, c) + p(`M${x - 11} ${y - 2}a11 11 0 0 0 22 0M${x} ${y + 9}v6M${x - 6} ${y + 15}h12`, c);
  const sheet = (x, y, c, inner) => p(`M${x} ${y + 6}a6 6 0 0 1 6-6h28l14 14v46a6 6 0 0 1-6 6h-36a6 6 0 0 1-6-6zM${x + 34} ${y}v14h14`, c + ' f') + (inner || '');
  const tick = (x, y, c) => p(`M${x - 6} ${y}l4.5 5 8-10`, c);
  const stops = (c, done) => floor + p('M44 92C80 92 78 56 114 56S150 92 184 92S216 66 244 66', c) + [[44, 92], [114, 56], [184, 92]].map(([x, y]) => o(x, y, 12, c + ' f') + (done ? tick(x, y, c) : '')).join('');
  const chart = p('M176 22v78h114', 'q'), map = c => p('M92 30l44-14 48 14 44-14v72l-44 14-48-14-44 14zM136 16v72M184 30v72', c + ' f');
  const pin = (x, y, c) => p(`M${x} ${y}s-13-11-13-21a13 13 0 0 1 26 0c0 10-13 21-13 21z`, c + ' f') + o(x, y - 21, 4, c);
  const P = '204 -2 96 96', C = '108 4 104 104';   // the square the small version shows: the phone, or the middle
  const ART = {
    blocked: [chain + phone() + mic(252, 46) + p('M235 26l34 42', 'cut') + p('M235 26l34 42', 'r'), P],
    ask: [chain + phone() + r(208, 24, 88, 42, 8, 'k f') + g(224, 41, '<g transform="scale(.62)">' + mic(0, 0) + '</g>') + p('M240 36h44M240 44h28', 'q') + r(258, 51, 30, 9, 4.5, 'rf'), '200 -4 104 104'],
    inapp: [chain + phone() + r(234, 24, 36, 46, 5, 'q') + p('M234 34h36', 'q') + p('M252 52l38-34M276 17h15v15', 'cut') + p('M252 52l38-34M276 17h15v15', 'r'), '208 -4 96 96'],
    insecure: [chain + phone() + r(239, 42, 26, 21, 4, 'r') + p('M245 42v-8a8 8 0 0 1 15.5-2.5', 'r'), P],
    file: [floor + phone('q') + mic(252, 46, 'q') + sheet(122, 34, 'k', p(wave(130, 162, 74, 8, 4), 'k')) + p('M184 66h30M204 56l10 10-10 10', 'r'), '104 24 104 104', '112 0 176 122'],
    busy: [chain + phone() + mic(252, 46) + r(264, 2, 32, 32, 9, 'k f') + o(280, 18, 6, 'rf'), '206 -8 100 100'],
    missing: [loose + phone() + p('M236 46h32', 'q d'), '186 0 116 116', '104 -4 184 124'],
    unplugged: [loose + phone() + p(wave(234, 252, 46, 9, 3), 'k') + p('M255 46h15', 'q d'), '186 0 116 116', '104 -4 184 124'],
    phonemic: [loose + phone() + mic(252, 44), '186 0 116 116', '104 -4 184 124'],
    strong: [floor + motor('q') + puck() + cable('k') + phone() + p('M233 32h38M233 60h38', 'q') + p('M234 46l3.5-14h7l3.5 28h7l3.5-28h7l4 14', 'r') + p('M96 52l-6-6M136 52l6-6', 'k'), P],
    weak: [floor + motor('q') + puck('r') + cable('k') + phone() + p('M234 46h10l3-3 4 6 3-3h16', 'k') + p('M98 48l-7-7M135 48l7-7', 'r'), '66 30 88 88'],
    off: [floor + motor('k') + puck('q') + cable('q') + phone('q') + p('M234 46h36', 'q') + p('M75 18v13', 'r') + p('M66.5 23a13 13 0 1 0 17 0', 'r'), '30 8 108 108'],
    nosound: [floor + motor('q') + g(-60, 14, phone() + p('M234 44h36', 'k') + p('M246 74h12', 'r')) , '150 14 84 90', '24 4 212 118'],
    screenoff: [chain + r(226, 8, 52, 74, 9, 'k dark') + p('M259 46a11 11 0 1 1-10-15 9 9 0 0 0 10 15z', 'k') + p('M282 28v16', 'r'), P],
    stopped: [chain + phone() + o(252, 45, 17, 'q') + p('M252 28a17 17 0 0 1 14 27', 'k') + r(245.5, 38.5, 13, 13, 2.5, 'rf'), P],
    full: [floor + phone('k', 134) .replace('height="74"', 'height="106"') + [0, 1, 2, 3, 4].map(i => r(142, 100 - i * 14, 36, 8, 2.5, 'qf')).join('') + r(196, 20, 36, 10, 3, 'r') + p('M214 38v18M207 50l7 7 7-7', 'q'), '118 0 116 116'],
    nosave: [floor + phone('k', 96) .replace('height="74"', 'height="106"') + tick(122, 58, 'k') + sheet(174, 36, 'r d', p(wave(182, 214, 76, 8, 4), 'r')), '92 0 134 134'],
    badfile: [floor + sheet(136, 36, 'k', p(wave(143, 157, 74, 8, 2), 'k') + p('M166 74h11', 'q d')) + p('M164 56l-7 13h10l-7 14', 'r'), '102 14 112 112'],
    offline: [floor + p('M84 114L98 52l14 62M89 92h18M93 74h10M98 52V40', 'q') + o(98, 36, 4, 'q') + p('M80 24a24 24 0 0 0 0 26M116 24a24 24 0 0 1 0 26M70 16a38 38 0 0 0 0 42M126 16a38 38 0 0 1 0 42', 'q d') + p('M140 30l16 16M156 30l-16 16', 'r') + phone('k', 190) .replace('height="74"', 'height="106"') + tick(216, 58, 'k'), '42 -2 118 118', '54 -4 194 124'],
    map: [floor + map('k d') + p('M100 66l28-9M144 54l32 9M192 62l28-9', 'q') + pin(160, 66, 'r'), C],
    pic: [floor + map('q d') + p('M160 84V38M143 54l17-17 17 17', 'r'), C],
    add: [floor + g(76, 0, motor('k d')) + o(214, 48, 17, 'r') + p('M214 40v16M206 48h16', 'r'), '96 14 146 110'],
    first: [floor + motor('k') + puck() + chart + p('M190 84C214 78 232 70 280 44', 'q d') + o(192, 83, 6, 'rf'), '166 8 120 104', '24 2 272 118'],
    report: [floor + p('M134 22a6 6 0 0 1 6-6h28l18 18v74a6 6 0 0 1-6 6h-40a6 6 0 0 1-6-6zM168 16v18h18', 'k f') + p('M145 42h22M145 52h30M145 92h30M145 102h18', 'q') + p(wave(143, 177, 72, 8, 4), 'r'), C],
    done: [stops('k', 1) + p('M244 114V32', 'k') + p('M244 34h32l-8 10 8 10h-32', 'r rf2'), '176 14 112 112', '24 20 264 104'],
    route: [stops('q d') + o(250, 60, 17, 'r f') + p('M250 52v16M242 60h16', 'r'), '176 14 112 112', '24 20 254 104'],
    clear: [stops('k', 1) + o(256, 66, 12, 'k f') + tick(256, 66, 'k'), '62 14 112 112', '20 20 270 110'],
    search: [r(76, 14, 168, 34, 17, 'k f') + o(97, 30, 6.5) + p('M102 35l5 5M118 31h52', 'k') + p('M219 25l12 12M231 25l-12 12', 'r') + r(76, 60, 168, 20, 7, 'q d') + r(76, 90, 168, 20, 7, 'q d'), '68 -22 184 184'],
    tag: [floor + r(100, 30, 120, 62, 8, 'k d') + [[110, 40], [210, 40], [110, 82], [210, 82]].map(([x, y]) => o(x, y, 2.5, 'q')).join('') + p('M126 52h68M126 64h40', 'q'), '98 0 124 124'],
    meter: [floor + p('M126 112V92M194 112V92', 'q') + o(160, 58, 42, 'k f') + r(138, 66, 44, 15, 3, 'q') + p('M153 66v15M167 66v15', 'q') + p('M134 52a28 28 0 0 1 52 0', 'q') + p('M160 52l14-14', 'r'), C],
    again: [floor + phone('q', 134) .replace('height="74"', 'height="106"') + p('M174 50a15 15 0 1 0 1.5 12', 'r') + p('M176 40v11h-11', 'r'), '108 8 104 104'],
    waves: ['<g class="st-w w1">' + p(wave(-160, 480, 64, 26, 8), 'q') + '</g><g class="st-w w3">' + p(wave(-106.667, 533.333, 64, 26, 8), 'k') + '</g><g class="st-w w2">' + p(wave(-133.333, 506.667, 64, 26, 8), 'r') + '</g>', '80 -16 160 160']
  };
  const art = (name, small) => { const a = ART[name] || ART.waves; return `<svg viewBox="${small === 'fill' ? a[2] || a[1] : small ? a[1] : '0 0 320 128'}" aria-hidden="true" focusable="false" class="st-svg${name === 'waves' ? ' st-waves' : ''}">${a[0]}</svg>`; };

  // ---------- words: [drawing, title, sentence, main button, quiet button, tone] ----------
  // tone: bad = said at once by a screen reader (it just happened), '' = said politely. {then} is a full stop, or ", then tap START." when the panel has no button of its own.
  const K = {
    'mic-blocked': ['blocked', 'The microphone is off for this page', 'The sensor comes in through it, so it has to be on.', 'Try again', 'Use a saved recording', 'bad'],
    'mic-system': ['blocked', "Your browser can't use the microphone", 'The sensor comes in through it, so it has to be on.', 'Try again', 'Use a saved recording', 'bad'],
    'mic-dismissed': ['ask', 'Allow the microphone to start', 'The question closed without an answer. It comes back when you {go}. Choose **Allow**.', 'Try again', '', 'bad'],
    'mic-inapp': ['inapp', 'Open this in {browser}', 'This page is open inside another app, and the microphone may not work here. Copy the link and paste it in {browser}.', 'Copy the link', 'Use a saved recording', 'bad'],
    'mic-insecure': ['insecure', 'This link needs the secure address', "Browsers only allow the microphone on an address that starts with https.", 'Open the secure page', '', 'bad'],
    'mic-unsupported': ['file', "This browser can't listen to the sensor", 'Pick a recording you already have, or open this page in {browser}.', 'Pick a recording', 'Copy the link', ''],
    'mic-busy': ['busy', 'Something else is using the microphone', 'End any call and close other recording apps{then}', 'Try again', '', 'bad'],
    'mic-missing': ['nosound', 'No microphone found', "This {dev} has no microphone it can use. The Ace sensor plugs in and works without one.", 'Use the sensor', '', 'bad'],
    'mic-failed': ['missing', "The sensor didn't start", 'Push the plug in all the way{then}', 'Try again', 'Use a saved recording', 'bad'],
    'sensor-missing': ['missing', 'No sensor found', 'Push the plug all the way into the {dev}{then}', 'Try again', 'Use a saved recording', 'bad'],
    'sensor-phone-mic': ['phonemic', "That was the {dev}'s own microphone", "It hears sound, not vibration, so there is no grade. Push the sensor's plug in all the way{then}", 'Try again', 'Use the phone mic', 'bad'],
    'sensor-mismatch': ['unplugged', "This doesn't look like the sensor", "Its two channels don't match the sensor's, so there would be no grade. Push the sensor's plug in all the way{then}", 'Try again', '', 'bad'],
    'sensor-unplugged': ['unplugged', 'The sensor stopped partway', 'Nothing was saved. Check the plug at the {dev} and at the sensor{then}', 'Try again', '', 'bad'],
    'signal-strong': ['strong', 'The signal is too strong', 'The top of it is cut off, so the number is rough. Check that the sensor sits flat and tight{then}', 'Check again', '', 'bad'],
    'signal-weak': ['weak', 'Almost no signal', 'Check that the sensor is stuck on the spot and the plug is all the way in{then}', 'Check again', '', 'bad'],
    'machine-off': ['off', 'Check it when it is running', 'A stopped machine has nothing to read, so nothing was saved.', 'Check again', 'Back to machines', ''],
    'mic-no-sound': ['nosound', 'No sound came in', 'Nothing was saved. Keep the bottom edge of the {dev} clear{then}', 'Try again', '', 'bad'],
    'screen-off': ['screenoff', 'The screen went off partway', 'Nothing was saved. Keep this page open for the whole reading{then}', 'Try again', '', 'bad'],
    'reading-stopped': ['stopped', 'Stopped early', 'Nothing was saved. The last reading here has not changed.', 'Start again', '', ''],
    'storage-full': ['full', 'This {dev} is out of room', "New work isn't being kept. Save a backup first, then clear old recordings.", 'Make room', 'Save a backup', 'bad'],
    'recording-not-saved': ['nosave', "The result is saved, the recording isn't", 'Send it now if you want Ace to look at it. It is gone once you leave this page.', 'Send to Ace', '', 'bad'],
    'not-kept': ['nosave', "This browser isn't keeping your work", 'It is gone when you close this page. Save a backup, or open the app in a normal browser window.', 'Save a backup', '', 'bad'],
    'file-unreadable': ['badfile', "That file didn't open", 'Pick a WAV recording. Other sound files may not work here.', 'Pick another file', '', 'bad'],
    'offline': ['offline', 'No signal right now', 'Your machines and readings are on this {dev}. The tools saved here still work, and sending can wait for signal.', 'Try again', '', ''],
    'map-offline': ['map', 'The aerial photo needs signal', 'Pins stay saved. Try again once this {dev} is back online.', 'Try again', 'Use a plant drawing', ''],
    'map-unreadable': ['pic', "The site picture didn't open", 'Your pins are saved. Add the same picture again and they line up.', 'Add the picture', '', 'bad'],
    'map-elsewhere': ['pic', 'Add the site picture here', 'The pins for {site} came over. The picture stayed on the device it was added on.', 'Add the picture', '', ''],
    'no-machines': ['add', 'No machines yet', 'Add the first one at {site}. A name and a type is enough to start.', 'Add a machine', '', ''],
    'no-readings': ['first', 'No readings yet', 'The first check takes about ten seconds and starts the trend for this machine.', 'Check it now', '', ''],
    'no-site-readings': ['first', 'Nothing checked here yet', 'Check one machine and anything that needs a look shows up here.', 'Check a machine', 'Start the route', ''],
    'no-reports': ['report', 'No reports yet', 'Finish a route and its report is ready here to print or send.', 'Go to the route', '', ''],
    'route-done': ['done', 'That was the last one', 'All {count} machines are marked. Look it over and finish.', 'Review and finish', '', ''],
    'route-empty': ['route', 'Every machine is left off this route', 'Put back the ones you want to walk.', 'Choose machines', '', ''],
    'nothing-flagged': ['clear', 'Nothing flagged so far', 'Machines you mark WATCH IT or worse show up here.', 'Show all', '', ''],
    'search-empty': ['search', 'No match for \u201c{query}\u201d', 'Try the tag number, or part of the name.', 'Clear the search', 'Add a machine', ''],
    'filter-empty': ['search', 'No machines in this group', 'The others are still here.', 'Show all machines', '', ''],
    'no-cost': ['meter', 'Running cost not worked out yet', 'Horsepower and hours a day are all it needs.', 'Work it out', '', ''],
    'not-found': ['tag', "This machine isn't on this {dev}", 'It may have been deleted, or the link came from another device.', 'See all machines', '', ''],
    'page-failed': ['again', "This page didn't open right", 'Opening it again usually fixes it.', 'Open it again', '', 'bad'],
    'loading': ['waves', 'Loading {what}', '', '', '', '']
  };
  const kinds = Object.keys(K);

  // ---------- which kind fits ----------
  /* err: what getUserMedia (or the app's own listen()) threw; null when it did open. o: { mode:'sensor'|'mic', label: the input's name,
     hidden: the page was hidden during the reading, stopped: the person tapped Stop }. The last four are for tests: ua, secure, hasMic. */
  function fromMicError(err, o) {
    o = o || {}; const n = (err && err.name) || '', msg = String((err && err.message) || ''), w = where(o.ua), sensor = o.mode !== 'mic';
    const secure = o.secure != null ? o.secure : window.isSecureContext !== false, has = o.hasMic != null ? o.hasMic : !!(N.mediaDevices && N.mediaDevices.getUserMedia);
    if (o.stopped || (n === 'AbortError' && /^stopped/i.test(msg))) return 'reading-stopped';
    if (n === 'HiddenError' || (n && o.hidden)) return 'screen-off';
    if (n === 'StalledError') return sensor ? 'sensor-unplugged' : 'mic-no-sound';
    if (!secure) return 'mic-insecure';
    if (!has) return w.inApp ? 'mic-inapp' : 'mic-unsupported';
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return w.inApp ? 'mic-inapp' : /dismiss/i.test(msg) ? 'mic-dismissed' : /system/i.test(msg) ? 'mic-system' : 'mic-blocked';
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return sensor ? 'sensor-missing' : 'mic-missing';
    if (n === 'NotReadableError' || n === 'TrackStartError') return 'mic-busy';
    if (!n && sensor && o.label && !/digiducer|usb|333|sensor|accel/i.test(o.label)) return 'sensor-phone-mic';   // same test the app uses
    return 'mic-failed';
  }
  // AceVibLive's own signal word ('clip' | 'quiet' | 'none') to a kind, or '' when the signal is fine.
  const fromSignal = k => ({ clip: 'signal-strong', quiet: 'signal-weak', none: 'sensor-unplugged' }[k] || '');

  // ---------- the panel ----------
  const el = (tag, cls, txt) => { const e = D.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
  const rich = (e, s) => { String(s).split('**').forEach((t, i) => { if (t) e.append(i % 2 ? el('b', '', t) : t); }); return e; };   // **bold** only, never HTML
  const seen = {};
  async function copyLink(btn, url) {
    let ok = false;
    try { await N.clipboard.writeText(url); ok = true; } catch (e) {
      const t = el('textarea'); t.value = url; t.style.cssText = 'position:fixed;top:0;opacity:0'; D.body.append(t); t.select(); try { ok = D.execCommand('copy'); } catch (x) { ok = false; } t.remove(); }
    if (ok) { btn.textContent = 'Link copied'; return; }
    if (!btn.nextElementSibling || !btn.nextElementSibling.matches('.st-url')) btn.after(el('p', 'st-url', url));   // could not copy: show it to press and hold
  }
  function panel(kind, opts) {
    const q = Object.assign({}, opts), k = K[kind] || K['page-failed'], w = where(q.ua), inline = !!q.inline, url = q.url || location.href.split('#')[0] + (q.url ? '' : location.hash);
    const was = seen[kind] || (seen[kind] = { n: 0 }); if (q.error && was.err !== q.error) { was.n++; was.err = q.error; }   // drawing the same error again is not a second time
    // The second time the microphone is still off, a fresh page is what helps: some browsers only look at the setting again on load.
    const reload = () => { if (q.reloadUrl) location.href = q.reloadUrl; else location.reload(); };
    const again = (kind === 'mic-blocked' || kind === 'mic-system') && was.n > 1 && q.primary !== false;
    const own = { 'mic-inapp': b => copyLink(b, url), 'page-failed': reload, offline: reload, 'mic-insecure': location.protocol === 'http:' ? () => { location.href = 'https:' + url.replace(/^\w+:/, ''); } : null };
    const own2 = { 'mic-unsupported': b => copyLink(b, url) };
    const act1 = again ? (q.onReload || reload) : q.onPrimary || own[kind], act2 = q.onSecondary || own2[kind];
    const lab1 = q.primary === false || !(act1 || q.act) ? '' : again ? 'Reload and try again' : q.primary || k[3], lab2 = q.secondary === false || !(act2 || q.act2) ? '' : q.secondary || k[4];
    const go = 'tap **' + (lab1 || q.startLabel || 'START') + '**';
    const V = { go, then: lab1 ? '.' : ', then ' + go + '.', dev: w.dev === 'computer' ? 'device' : w.dev, browser: w.os === 'ios' ? 'Safari' : 'Chrome', site: q.site || 'this site', count: q.count, query: q.query, what: q.what || 'your machines', machine: q.machine };
    const fill = s => String(s).replace(/\{(\w+)\}/g, (a, x) => (V[x] == null ? '' : V[x])).replace(/  +/g, ' ');
    const Tr = s => (window.AceT ? window.AceT(s) : s);

    const root = el(inline ? 'div' : 'section', 'st-panel ' + (inline ? 'st-inline' : 'st-full' + (q.fill && kind !== 'loading' ? ' st-fill' : '')) + (kind === 'loading' ? ' st-loading' : '')); root.dataset.kind = kind;
    root.setAttribute('role', k[5] === 'bad' ? 'alert' : 'status');
    const a = el('div', 'st-art'); a.innerHTML = art(k[0], inline || (q.fill && kind !== 'loading' ? 'fill' : '')); root.append(a);
    const body = el('div', 'st-body'); root.append(body);
    const h = el(inline ? 'p' : q.heading || 'h2', 'st-title', fill(Tr(q.title || k[1]))); body.append(h);
    const text = q.text != null ? q.text : k[2], sub = rich(el('p', 'st-text'), text ? fill(Tr(text)) : ''); if (text) body.append(sub);
    if (q.note) body.append(el('p', 'st-note', fill(q.note)));
    if (kind === 'mic-blocked' || kind === 'mic-system') { const ol = el('ol', 'st-steps'); micSteps(w, go, kind === 'mic-system').forEach(s => { const li = el('li'); li.append(rich(el('span'), s)); ol.append(li); }); root.append(ol); }
    if (lab1 || lab2) {
      const ac = el('div', 'st-acts' + (lab1 ? '' : ' st-only'));
      if (lab1) { const b = el('button', 'btn btn-primary btn-lg btn-block st-go', Tr(lab1)); b.type = 'button'; if (q.act) b.dataset.act = q.act; else b.onclick = () => act1(b); ac.append(b); }
      if (lab2) { const b = el('button', 'st-quiet', Tr(lab2)); b.type = 'button'; if (q.act2) b.dataset.act = q.act2; else b.onclick = () => act2(b); ac.append(b); }
      root.append(ac);
    }
    const tech = q.details || (q.error && [(q.error.name || 'Error'), q.error.message].filter(Boolean).join(': '));
    if (tech) { const d = el('details', 'st-ace'); d.append(el('summary', '', 'Details for Ace'), el('p', '', [tech, kind, new Date().toLocaleString(), q.ua || UA].join('\n'))); (inline && !lab1 && lab2 ? root.querySelector('.st-acts') : root).append(d); }

    // show: after a failed tap, bring the panel into view (it may sit above the button that was tapped).
    if (q.show) requestAnimationFrame(() => { if (root.isConnected) root.scrollIntoView({ block: 'nearest' }); });
    // Loading waits a moment before it shows (no flash on a fast phone), and says so when it takes long.
    if (kind === 'loading') setTimeout(() => { if (root.isConnected && !text) { sub.textContent = 'Still working. Weak signal can slow it down.'; body.append(sub); } }, q.slowMs || 8000);
    // When the microphone gets turned on in settings, say so without waiting for a tap.
    if ((kind === 'mic-blocked' || kind === 'mic-system') && q.onAllowed && N.permissions && N.permissions.query) Promise.resolve().then(() => N.permissions.query({ name: 'microphone' })).then(s => {
      const f = () => { if (!root.isConnected) { s.removeEventListener('change', f); return; } if (s.state === 'granted') { s.removeEventListener('change', f); q.onAllowed(); } }; s.addEventListener('change', f); }).catch(() => {});
    return root;
  }

  // For pages that build HTML strings and listen for data-act (route.js): give act / act2 in place of onPrimary / onSecondary.
  const html = (kind, opts) => panel(kind, opts).outerHTML;

  // ---------- before the phone asks: one line above START, never its own screen ----------
  const HEARD = 'ace-mic-ok';
  const micReady = () => { try { localStorage.setItem(HEARD, '1'); } catch (e) { /* private window */ } D.querySelectorAll('.st-reason').forEach(x => x.remove()); };
  function micReason(btn, q) {
    q = q || {}; D.querySelectorAll('.st-reason').forEach(x => x.remove());
    let ok = false; try { ok = localStorage.getItem(HEARD) === '1'; } catch (e) { /* show it */ }
    if (ok || !(N.mediaDevices && N.mediaDevices.getUserMedia)) return null;
    const e = el('p', 'st-reason'); e.innerHTML = window.AceIcons ? window.AceIcons.svg('mic', { size: '1.35em' }) : `<svg viewBox="0 0 24 24" aria-hidden="true">${p('M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7')}</svg>`;
    e.append(el('span', '', q.mode === 'mic' ? 'If asked, tap Allow so it can listen.' : 'If asked, tap Allow. The sensor needs it.'));
    if (btn) btn.before(e); return e;
  }
  window.AceStates = { kinds, panel, html, fromMicError, fromSignal, micReason, micReady, art: name => art(name), words: K, where };
})();
