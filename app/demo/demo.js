/* Ace Reliability sample plant ("Valley Foods", made up). Lets a prospect try every tool in seconds.
 * window.AceDemo = { load(), remove(), isLoaded(), SITE_ID, SVG }
 *   load()   adds the sample site next to the user's own sites (never replaces them), makes it the current site,
 *            and returns a Promise for the site. Loading twice does not add a second copy.
 *   remove() deletes the sample site only (and its stored map picture).
 * Needs app/shared/store.js (AceStore) first. History is dated relative to today, so it always looks fresh.
 * The plant drawing is embedded below (same file as demo-plant.svg). It is stored in AceStore.blobs under
 * 'map:<siteId>' when IndexedDB works; site.map.src = 'demo/demo-plant.svg' (relative to the app root) is always set as a fallback.
 * After editing demo-plant.svg run: node app/demo/build-demo.js  (copies the drawing into this file).
 * Data shapes follow the tools that own them: machine.spots and vib log entries as the vibration check writes them,
 * site.routeSetup and site.routes (seven monthly runs, readings keyed by check label) as the PM route writes them,
 * machine.route {crit, spare, order, skip}, machine.cost exactly as app/cost saves it ({annual, monthly, kwh, kw, inputs, t}),
 * site.map and machine.map as the site map.
 */
(function (root) {
  'use strict';
  const SITE_ID = 'demo-valley-foods';
  const SVG = /*SVG*/"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1200 800\" width=\"1200\" height=\"800\" font-family=\"Helvetica, Arial, sans-serif\">\n  <title>Valley Foods sample plant, top-down layout (made-up demo, not to scale)</title>\n  <defs>\n    <pattern id=\"grass\" width=\"16\" height=\"16\" patternUnits=\"userSpaceOnUse\"><rect width=\"16\" height=\"16\" fill=\"#E4EBDD\"/><circle cx=\"4\" cy=\"5\" r=\"1\" fill=\"#D2DCC8\"/><circle cx=\"12\" cy=\"12\" r=\"1\" fill=\"#D2DCC8\"/></pattern>\n    <pattern id=\"roof\" width=\"12\" height=\"12\" patternUnits=\"userSpaceOnUse\"><rect width=\"12\" height=\"12\" fill=\"#D9DBDF\"/><path d=\"M0 12 12 0\" stroke=\"#CDD0D5\" stroke-width=\"1\"/></pattern>\n  </defs>\n  <rect width=\"1200\" height=\"800\" fill=\"url(#grass)\"/>\n  <!-- property line -->\n  <rect x=\"20\" y=\"20\" width=\"1160\" height=\"760\" fill=\"none\" stroke=\"#9AA39A\" stroke-width=\"2\" stroke-dasharray=\"10 6\"/>\n  <!-- roads and parking -->\n  <g fill=\"#B9BCC1\">\n    <rect x=\"40\" y=\"410\" width=\"1120\" height=\"44\"/>\n    <rect x=\"540\" y=\"40\" width=\"30\" height=\"720\"/>\n    <rect x=\"860\" y=\"40\" width=\"26\" height=\"720\"/>\n    <rect x=\"40\" y=\"740\" width=\"1120\" height=\"24\"/>\n  </g>\n  <g stroke=\"#FFFFFF\" stroke-width=\"2\" stroke-dasharray=\"14 12\" fill=\"none\">\n    <path d=\"M40 432H1160\"/><path d=\"M555 40V410M555 454V740\"/>\n  </g>\n  <rect x=\"80\" y=\"725\" width=\"440\" height=\"12\" fill=\"#A5A8AD\"/>\n  <!-- processing building -->\n  <g>\n    <rect x=\"70\" y=\"70\" width=\"450\" height=\"320\" rx=\"4\" fill=\"url(#roof)\" stroke=\"#6E7076\" stroke-width=\"3\"/>\n    <path d=\"M70 230H520M300 70V230\" stroke=\"#9A9CA1\" stroke-width=\"2\"/>\n    <text x=\"185\" y=\"110\" font-size=\"22\" font-weight=\"700\" fill=\"#2E3033\" text-anchor=\"middle\">Mixing</text>\n    <text x=\"410\" y=\"110\" font-size=\"22\" font-weight=\"700\" fill=\"#2E3033\" text-anchor=\"middle\">Cooking</text>\n    <text x=\"295\" y=\"270\" font-size=\"22\" font-weight=\"700\" fill=\"#2E3033\" text-anchor=\"middle\">Packaging line</text>\n    <text x=\"295\" y=\"372\" font-size=\"15\" fill=\"#45474B\" text-anchor=\"middle\">PROCESSING BUILDING</text>\n    <g fill=\"#FFFFFF\" stroke=\"#818285\" stroke-width=\"2\">\n      <circle cx=\"140\" cy=\"160\" r=\"22\"/><circle cx=\"220\" cy=\"160\" r=\"22\"/>\n      <rect x=\"100\" y=\"300\" width=\"380\" height=\"16\" rx=\"8\"/>\n    </g>\n  </g>\n  <!-- boiler house -->\n  <g>\n    <rect x=\"590\" y=\"70\" width=\"240\" height=\"180\" rx=\"4\" fill=\"url(#roof)\" stroke=\"#6E7076\" stroke-width=\"3\"/>\n    <rect x=\"610\" y=\"95\" width=\"70\" height=\"40\" rx=\"18\" fill=\"#FFFFFF\" stroke=\"#818285\" stroke-width=\"2\"/>\n    <circle cx=\"790\" cy=\"100\" r=\"14\" fill=\"#6E7076\"/>\n    <text x=\"710\" y=\"232\" font-size=\"15\" fill=\"#45474B\" text-anchor=\"middle\">BOILER HOUSE</text>\n  </g>\n  <!-- engine room -->\n  <g>\n    <rect x=\"590\" y=\"270\" width=\"250\" height=\"120\" rx=\"4\" fill=\"url(#roof)\" stroke=\"#6E7076\" stroke-width=\"3\"/>\n    <text x=\"715\" y=\"378\" font-size=\"15\" fill=\"#45474B\" text-anchor=\"middle\">ENGINE ROOM (REFRIGERATION)</text>\n  </g>\n  <!-- cooling tower -->\n  <g>\n    <rect x=\"910\" y=\"80\" width=\"200\" height=\"140\" rx=\"6\" fill=\"#CFE3EE\" stroke=\"#4F7F99\" stroke-width=\"3\"/>\n    <g fill=\"#FFFFFF\" stroke=\"#4F7F99\" stroke-width=\"2\"><circle cx=\"960\" cy=\"150\" r=\"34\"/><circle cx=\"1060\" cy=\"150\" r=\"34\"/></g>\n    <g stroke=\"#4F7F99\" stroke-width=\"2\"><path d=\"M960 120V180M930 150H990M1060 120V180M1030 150H1090\"/></g>\n    <text x=\"1010\" y=\"245\" font-size=\"15\" fill=\"#45474B\" text-anchor=\"middle\">COOLING TOWER</text>\n  </g>\n  <!-- cold storage -->\n  <g>\n    <rect x=\"70\" y=\"475\" width=\"450\" height=\"245\" rx=\"4\" fill=\"#E2ECF3\" stroke=\"#6E7076\" stroke-width=\"3\"/>\n    <g fill=\"#FFFFFF\" stroke=\"#818285\" stroke-width=\"2\">\n      <rect x=\"110\" y=\"505\" width=\"60\" height=\"26\" rx=\"4\"/><rect x=\"230\" y=\"505\" width=\"60\" height=\"26\" rx=\"4\"/><rect x=\"350\" y=\"505\" width=\"60\" height=\"26\" rx=\"4\"/>\n    </g>\n    <text x=\"295\" y=\"610\" font-size=\"22\" font-weight=\"700\" fill=\"#2E3033\" text-anchor=\"middle\">Cold storage</text>\n    <text x=\"295\" y=\"700\" font-size=\"15\" fill=\"#45474B\" text-anchor=\"middle\">SHIPPING DOCKS</text>\n    <g fill=\"#6E7076\"><rect x=\"110\" y=\"716\" width=\"34\" height=\"8\"/><rect x=\"190\" y=\"716\" width=\"34\" height=\"8\"/><rect x=\"270\" y=\"716\" width=\"34\" height=\"8\"/><rect x=\"350\" y=\"716\" width=\"34\" height=\"8\"/><rect x=\"430\" y=\"716\" width=\"34\" height=\"8\"/></g>\n  </g>\n  <!-- compressor room -->\n  <g>\n    <rect x=\"600\" y=\"475\" width=\"200\" height=\"110\" rx=\"4\" fill=\"url(#roof)\" stroke=\"#6E7076\" stroke-width=\"3\"/>\n    <text x=\"700\" y=\"570\" font-size=\"15\" fill=\"#45474B\" text-anchor=\"middle\">COMPRESSOR ROOM</text>\n  </g>\n  <!-- wastewater lift station -->\n  <g>\n    <rect x=\"620\" y=\"615\" width=\"160\" height=\"100\" rx=\"6\" fill=\"#DCE5D6\" stroke=\"#5F7F55\" stroke-width=\"3\"/>\n    <circle cx=\"700\" cy=\"660\" r=\"26\" fill=\"#C3D6BB\" stroke=\"#5F7F55\" stroke-width=\"2\"/>\n    <text x=\"700\" y=\"706\" font-size=\"13\" fill=\"#45474B\" text-anchor=\"middle\">WASTEWATER LIFT</text>\n  </g>\n  <!-- tank farm -->\n  <g>\n    <rect x=\"910\" y=\"475\" width=\"240\" height=\"180\" rx=\"6\" fill=\"#ECEDEF\" stroke=\"#818285\" stroke-width=\"2\" stroke-dasharray=\"6 4\"/>\n    <g fill=\"#FFFFFF\" stroke=\"#58585A\" stroke-width=\"3\"><circle cx=\"970\" cy=\"540\" r=\"40\"/><circle cx=\"1080\" cy=\"540\" r=\"40\"/><circle cx=\"1025\" cy=\"610\" r=\"30\"/></g>\n    <g font-size=\"12\" fill=\"#45474B\" text-anchor=\"middle\"><text x=\"970\" y=\"545\">Raw water</text><text x=\"1080\" y=\"545\">Hot water</text><text x=\"1025\" y=\"614\">CIP</text></g>\n    <text x=\"1030\" y=\"675\" font-size=\"15\" fill=\"#45474B\" text-anchor=\"middle\">TANK FARM</text>\n  </g>\n  <!-- well -->\n  <g>\n    <circle cx=\"1010\" cy=\"710\" r=\"16\" fill=\"#CFE3EE\" stroke=\"#4F7F99\" stroke-width=\"3\"/>\n    <text x=\"1040\" y=\"715\" font-size=\"15\" fill=\"#45474B\">WELL 1</text>\n  </g>\n  <!-- title block and north arrow -->\n  <g>\n    <rect x=\"890\" y=\"300\" width=\"270\" height=\"88\" rx=\"6\" fill=\"#FFFFFF\" stroke=\"#58585A\" stroke-width=\"2\"/>\n    <text x=\"905\" y=\"330\" font-size=\"18\" font-weight=\"700\" fill=\"#BF1E2E\">Valley Foods</text>\n    <text x=\"905\" y=\"354\" font-size=\"13\" fill=\"#45474B\">Sample plant layout</text>\n    <text x=\"905\" y=\"374\" font-size=\"12\" fill=\"#6E7076\">Made-up demo. Not to scale.</text>\n    <g transform=\"translate(1125 345)\"><path d=\"M0 -26 10 10 0 3 -10 10Z\" fill=\"#2E3033\"/><text x=\"0\" y=\"28\" font-size=\"13\" font-weight=\"700\" fill=\"#2E3033\" text-anchor=\"middle\">N</text></g>\n  </g>\n</svg>\n"/*END SVG*/;
  const DAY = 864e5;
  const RATE = 0.2148, LOAD = 75;

  // NEMA Premium minimum full-load efficiency, enclosed (10 CFR 431.25), same table as the cost calculator.
  const PREMIUM = {
    3600: [[1,77.0],[1.5,84.0],[2,85.5],[3,86.5],[5,88.5],[7.5,89.5],[10,90.2],[15,91.0],[20,91.0],[25,91.7],[30,91.7],[40,92.4],[50,93.0],[60,93.6],[75,93.6],[100,94.1],[125,95.0],[150,95.0],[200,95.4],[250,95.8],[300,95.8]],
    1800: [[1,85.5],[1.5,86.5],[2,86.5],[3,89.5],[5,89.5],[7.5,91.7],[10,91.7],[15,92.4],[20,93.0],[25,93.6],[30,93.6],[40,94.1],[50,94.5],[60,95.0],[75,95.4],[100,95.4],[125,95.4],[150,95.8],[200,96.2],[250,96.2],[300,96.2]],
    1200: [[1,82.5],[1.5,87.5],[2,88.5],[3,89.5],[5,89.5],[7.5,91.0],[10,91.0],[15,91.7],[20,91.7],[25,93.0],[30,93.0],[40,94.1],[50,94.1],[60,94.5],[75,94.5],[100,95.0],[125,95.0],[150,95.8],[200,95.8],[250,95.8],[300,95.8]]
  };
  // Nearest synchronous speed, as the cost calculator's nearestRpm (1800 when unknown).
  const syncSpeed = rpm => { let best = 1800; [3600, 1800, 1200].forEach(r => { if (Math.abs(rpm - r) < Math.abs(rpm - best)) best = r; }); return rpm > 0 ? best : 1800; };
  // 10 CFR 431.25(b), as the cost calculator's lookup(): between two listed sizes, round up at or above the midpoint.
  function premium(hp, rpm) {
    const t = PREMIUM[syncSpeed(rpm)];
    if (hp <= t[0][0]) return t[0][1];
    for (let i = 0; i < t.length - 1; i++) { const a = t[i], b = t[i + 1]; if (hp === a[0]) return a[1]; if (hp < b[0]) return hp >= (a[0] + b[0]) / 2 ? b[1] : a[1]; }
    return t[t.length - 1][1];
  }
  const r2 = (v, n) => { const p = Math.pow(10, n); return Math.round(v * p) / p; };
  // Exactly what app/cost saves: m.cost = { annual, monthly, kwh, kw, inputs:{ hp, rpm, hoursPerDay, daysPerWeek, load, eff, effAuto, rate }, t }.
  // Same math: input kW = hp x 0.746 x load / eff; hours a year = h/day x days/week x 365/7; cost = kWh x rate.
  function cost(m, t) {
    const rpm = syncSpeed(m.rpm), eff = premium(m.hp, m.rpm), hours = m.hoursPerDay * m.daysPerWeek * 365 / 7;
    const kw = m.hp * 0.746 * (LOAD / 100) / (eff / 100), kwh = kw * hours, yr = kwh * RATE;
    return { annual: Math.round(yr), monthly: Math.round(yr / 12), kwh: Math.round(kwh), kw: r2(kw, 2),
      inputs: { hp: m.hp, rpm, hoursPerDay: m.hoursPerDay, daysPerWeek: m.daysPerWeek, load: LOAD, eff, effAuto: true, rate: RATE }, t };
  }
  // Vibration check sensor scale (in/s rms): under 0.03 GOOD, 0.07 OKAY, 0.11 WATCH IT, 0.18 FIX SOON, above CALL ACE; strong 2x (over 3 times 1x) is at least WATCH IT.
  const sensorLevel = (v, r2) => Math.max(v < 0.03 ? 1 : v < 0.07 ? 2 : v < 0.11 ? 3 : v <= 0.18 ? 4 : 5, r2 > 3 ? 3 : 1);
  const money = v => '$' + Math.round(v).toLocaleString('en-US');

  // The plant. vib: one row per check (days ago), one value per spot in in/s; r2 = 2x over 1x ratio per spot.
  // route: status per monthly route run, oldest first (7 runs). map: position on the drawing (0 to 1).
  const VIB_DAYS = [174, 146, 117, 88, 60, 31, 3];
  const ROUTE_DAYS = [176, 148, 119, 90, 62, 34, 6];
  const PLANT = [
    { key: 'm01', crit: 'A', spare: 'no', name: 'Evaporator fan 4', tag: 'EF-104', type: 'dd_fan', hp: 15, rpm: 1770, h: 24, d: 7, loc: 'Cold storage, north wall', map: [0.317, 0.665],
      spots: ['Motor', 'Fan end'], vib: [[.021, .026], [.022, .028], [.024, .031], [.023, .036], [.026, .049], [.028, .062], [.051, .224]], r2: [0.4, 0.3],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'ALERT'], temp: [96, 98], amps: [17.8, 19.6],
      note: 'Fan shaking hard at the end of the route. Heavy frost on the blades. Told the supervisor.', action: 'Stop the fan, clear the ice and check the blades and balance',
      hot: 'Shaking at 1x running speed jumped to 0.224 in/s at the fan end. That points to imbalance, such as ice or buildup on the blades or a lost balance weight. Send this to Ace now.' },
    { key: 'm02', crit: 'B', spare: 'no', name: 'Cooling tower fan', tag: 'CT-1', type: 'belt_fan', hp: 40, rpm: 1780, h: 16, d: 7, loc: 'Cooling tower, cell 1', map: [0.80, 0.19],
      spots: ['Motor', 'Fan bearing'], vib: [[.031, .029], [.038, .033], [.047, .041], [.061, .052], [.083, .066], [.108, .081], [.142, .096]], r2: [3.4, 1.6],
      route: ['OK', 'OK', 'OK', 'OK', 'WATCH', 'WATCH', 'WATCH'], temp: [118, 131], amps: [41.2, 44.8],
      note: 'Belt squeal on start. Motor sheave looks out of line with the fan sheave.', action: 'Align the sheaves and check belt tension and base bolts',
      hot: 'Motor up to 0.142 in/s with strong 2x running speed (3.4 times 1x), climbing every month since summer. On a belt drive that points to sheave misalignment or a loose motor base. Plan a repair: check sheave alignment, base bolts and belt tension.' },
    { key: 'm03', crit: 'A', spare: 'yes', name: 'Boiler feed pump 2', tag: 'P-202', type: 'frame_pump', hp: 75, rpm: 3560, h: 24, d: 7, loc: 'Boiler house', map: [0.585, 0.24],
      spots: ['Motor', 'Pump'], vib: [[.024, .033], [.025, .038], [.024, .046], [.026, .055], [.025, .063], [.027, .071], [.026, .084]], r2: [0.6, 0.9],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'WATCH', 'WATCH'], temp: [142, 168], amps: [78.5, 80.1],
      note: 'Pump outboard bearing warmer than last month (168 F). Grease looked dark.', action: 'Check and grease the pump bearings, then send the vibration readings to Ace',
      hot: 'Pump end up to 0.084 in/s and rising a little every month. Early sign of bearing wear or a lube problem. Check the pump bearings and grease, and send this to Ace so we can take a look.' },
    { key: 'm04', crit: 'A', spare: 'no', name: 'Ammonia compressor 1', tag: 'NH3-1', type: 'comp', hp: 300, rpm: 1785, h: 24, d: 7, loc: 'Engine room', map: [0.54, 0.41],
      spots: ['Motor', 'Compressor'], vib: [[.034, .048], [.036, .051], [.033, .047], [.035, .052], [.034, .049], [.036, .050], [.035, .048]], r2: [0.8, 1.1],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [128, 134], amps: [318, 324] },
    { key: 'm05', crit: 'C', spare: 'yes', name: 'Chilled water pump 1', tag: 'P-110', type: 'cc_pump', hp: 30, rpm: 1770, h: 24, d: 7, loc: 'Engine room', map: [0.665, 0.41],
      spots: ['Motor', 'Pump end'], vib: [[.021, .026], [.022, .027], [.020, .025], [.022, .028], [.021, .026], [.022, .027], [.021, .026]], r2: [0.7, 0.8],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [112, 117], amps: [33.6, 34.1] },
    { key: 'm06', crit: 'C', spare: 'unknown', name: 'Bottle washer motor', tag: 'M-310', type: 'motor', hp: 10, rpm: 1760, h: 16, d: 5, loc: 'Packaging line', map: [0.36, 0.36],
      spots: ['Motor'], mic: true,
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [104, 108], amps: [11.9, 12.2] },
    { key: 'm07', crit: 'B', spare: 'no', name: 'Well pump 1', tag: 'WP-1', type: 'vert_pump', hp: 100, rpm: 1780, h: 12, d: 7, loc: 'Well 1', map: [0.842, 0.888],
      spots: ['Motor top', 'Motor bottom'], vib: [[.022, .027], [.021, .025], [.023, .028], [.022, .026], [.024, .027], [.023, .028], [.022, .026]], r2: [0.5, 0.6],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [109, 113], amps: [104, 107] },
    { key: 'm08', crit: 'C', spare: 'unknown', name: 'Wastewater lift pump', tag: 'LS-2', type: 'vert_pump', hp: 25, rpm: 1770, h: 8, d: 7, loc: 'Wastewater lift station', map: [0.583, 0.85],
      spots: ['Motor top', 'Motor bottom'],
      route: ['NC', 'NC', 'NC', 'NC', 'NC', 'NC', 'NC'], ncNote: 'No safe access. Hatch needs a confined space permit.' },
    { key: 'm09', crit: 'C', spare: 'yes', name: 'Mixer drive 2', tag: 'MX-2', type: 'gear', hp: 20, rpm: 1760, h: 16, d: 5, loc: 'Mixing room', map: [0.183, 0.20],
      spots: ['Motor', 'Gearbox'], vib: [[.036, .052], [.038, .055], [.037, .053], [.039, .056], [.038, .054], [.040, .057], [.039, .055]], r2: [1.2, 1.4],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [121, 146], amps: [22.4, 23.0] },
    { key: 'm10', crit: 'C', spare: 'unknown', name: 'Conveyor drive 5', tag: 'CV-5', type: 'gear', hp: 7.5, rpm: 1745, h: 16, d: 5, loc: 'Packaging line', map: [0.25, 0.395],
      spots: ['Motor', 'Gearbox'], fresh: true },
    { key: 'm11', crit: 'C', spare: 'yes', name: 'Boiler forced draft fan', tag: 'FD-1', type: 'dd_fan', hp: 50, rpm: 1780, h: 24, d: 7, loc: 'Boiler house', map: [0.70, 0.13],
      spots: ['Motor', 'Fan end'], vib: [[.025, .029], [.024, .028], [.026, .027], [.025, .029], [.024, .028], [.026, .029], [.025, .027]], r2: [0.5, 0.4],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [115, 119], amps: [52.7, 53.3] },
    { key: 'm12', crit: 'C', spare: 'yes', name: 'Plant air compressor 2', tag: 'AC-2', type: 'comp', hp: 100, rpm: 1780, h: 16, d: 6, loc: 'Compressor room', map: [0.583, 0.625],
      spots: ['Motor', 'Compressor'], vib: [[.027, .045], [.028, .047], [.026, .044], [.028, .048], [.027, .046], [.029, .047], [.028, .045]], r2: [0.6, 1.0],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [131, 138], amps: [109, 112] }
  ];
  const ROUTE_NAME = 'Monthly PM walk-around';
  const TECH = 'Sample tech';

  // Time of day for a reading: days ago at a morning hour, in the phone's own time zone.
  function at(now, daysAgo, minutes) { const d = new Date(now - daysAgo * DAY); d.setHours(7, 0, 0, 0); return Math.min(d.getTime() + minutes * 6e4, now - 6e4); }
  const fmt = v => v.toFixed(3);

  // PM route check points, the same shape as the PM route page's setup (app/route/route.js).
  const VIB_CHECK = { id: 'demo-ck-vib', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' };
  const RUN_CHECKS = [
    { id: 'demo-ck-temp', label: 'Temperature', unit: '°F', type: 'number', warn: '160', alert: '190', dir: 'high' },
    { id: 'demo-ck-amps', label: 'Amps', unit: 'A', type: 'number', warn: '', alert: '', dir: 'high' },
    { id: 'demo-ck-look', label: 'Visual check', unit: '', type: 'pass', warn: '', alert: '', dir: 'high' }];
  const LAST_SUMMARY = 'Evaporator fan 4 is shaking hard with frost on the blades. The cooling tower fan sheaves look out of line and the ' +
    'boiler feed pump 2 bearing is running warm. The wastewater lift pump was not checked: the hatch needs a confined space permit.';
  const runId = k => 'demo-run-' + (k + 1);
  // One machine's entry in run k: { machineId, status, ncReason, notes, action, readings, photos, captions, t, auto }.
  function routeItem(p, m, idx, k, now) {
    const st = p.route[k], last = k === ROUTE_DAYS.length - 1, t = at(now, ROUTE_DAYS[k], 10 + idx * 9);
    const it = { machineId: m.id, status: st, ncReason: '', notes: '', action: '', readings: {}, photos: [], captions: {}, t, auto: false };
    if (st === 'NC') { it.ncReason = 'No access'; it.notes = p.ncNote || ''; return it; }
    if (p.temp) it.readings.Temperature = String(Math.round(p.temp[0] + (p.temp[1] - p.temp[0]) * (st === 'OK' ? k / 12 : k / 6)));
    if (p.amps) it.readings.Amps = String(Math.round((p.amps[0] + (p.amps[1] - p.amps[0]) * k / 6) * 10) / 10);
    it.readings['Visual check'] = st === 'OK' ? 'pass' : 'fail';
    if (st !== 'OK') { it.notes = last && p.note ? p.note : 'Sounded a little rough. Keep an eye on it.'; it.action = last && p.action ? p.action : 'Check it again on the next route and send readings to Ace if it gets worse'; }
    return it;
  }
  function routeText(p, it, k) {
    if (it.status === 'NC') return ('Not checked. ' + (p.ncNote || '')).trim();
    const rd = [it.readings.Temperature && it.readings.Temperature + ' F', it.readings.Amps && it.readings.Amps + ' A'].filter(Boolean).join(', ');
    return (it.status === 'OK' ? 'Looked and sounded normal.' : it.notes) + (rd ? ' ' + rd + '.' : '');
  }

  function buildMachine(p, idx, now) {
    const m = { id: 'demo-' + p.key, name: p.name, tag: p.tag, type: p.type, hp: p.hp, rpm: p.rpm, volts: 460,
      hoursPerDay: p.h, daysPerWeek: p.d, location: p.loc, notes: '', created: at(now, 180, 0), demo: true,
      map: { x: p.map[0], y: p.map[1] }, log: [],
      route: { crit: p.crit, spare: p.spare, order: idx, skip: !p.route } };
    m.spots = p.spots.map((n, i) => ({ id: i ? 's' + i : 'main', name: n, last: null, base: null, hist: [] }));
    // Vibration history (USB sensor, true in/s), one log entry per check with the worst spot as the level.
    if (p.vib) {
      VIB_DAYS.forEach((dd, k) => {
        const t = at(now, dd, 30 + idx * 6), row = p.vib[k], ratios = p.r2;
        const spots = m.spots.map((s, i) => {
          // the 2x pattern on the trending belt fan builds with the vibration; others stay steady
          const ratio = p.type === 'belt_fan' && i === 0 ? Math.round((1.1 + (ratios[i] - 1.1) * k / 6) * 10) / 10 : ratios[i];
          const level = sensorLevel(row[i], ratio), pt = { t, level, mode: 'sensor', val: row[i] };
          s.hist.push(pt); s.last = { t, level, mode: 'sensor', val: row[i] };
          return { id: s.id, name: s.name, level, val: row[i], oneXHz: Math.round(p.rpm / 60 * 10) / 10, twoXoverOneX: ratio };
        });
        const worst = spots.reduce((a, b) => (b.level > a.level || (b.level === a.level && b.val > a.val)) ? b : a);
        const last = k === VIB_DAYS.length - 1;
        const text = worst.level >= 3 && last && p.hot ? p.hot
          : worst.level >= 3 ? `${worst.name} at ${fmt(worst.val)} in/s` + (worst.twoXoverOneX > 3 ? `, strong 2x running speed (${worst.twoXoverOneX} times 1x).` : ', up from last time.')
          : spots.map(s => `${s.name} ${fmt(s.val)} in/s`).join(', ') + '.';
        m.log.push({ t, tool: 'vib', level: worst.level, text,
          data: { mode: 'sensor', overall: worst.val, value: worst.val, unit: 'in/s', vs: 'rms 10-1000 Hz', spot: worst.id, spotName: worst.name,
            oneXHz: worst.oneXHz, twoXoverOneX: worst.twoXoverOneX, summary: spots.length > 1, spots: spots.length, bySpot: spots } });
      });
    }
    // Phone mic checks: sound compared with the spot's own normal (the first healthy check).
    if (p.mic) {
      const bands = [24.8, 33.9, 31.2, 29.5, 27.4, 24.1, 20.3, 15.8], s = m.spots[0];
      VIB_DAYS.forEach((dd, k) => {
        const t = at(now, dd, 20), lift = [0, 0.4, 0.8, 0.3, 1.1, 0.6, 1.4][k], level = lift < 2 ? 1 : 2;
        if (!s.base) s.base = { level: -36.2, bands, t, probe: false };
        s.hist.push({ t, level, mode: 'mic' }); s.last = { t, level, mode: 'mic' };
        m.log.push({ t, tool: 'vib', level, text: k ? `Sounds about the same as its normal (${lift.toFixed(1)} dB louder).` : 'First check. Saved as this spot\'s normal sound.',
          data: { mode: 'mic', level: Math.round((-36.2 + lift) * 10) / 10, change: lift, value: lift, unit: 'dB', vs: k ? 'normal' : 'relative', spot: s.id, spotName: s.name } });
      });
    }
    // PM route history: one entry per monthly run, the same shape the PM route page writes (data.runId links to site.routes).
    (p.route || []).forEach((st, k) => {
      const it = routeItem(p, m, idx, k, now);
      const e = { t: it.t, tool: 'route', status: st, text: routeText(p, it, k), data: { runId: runId(k), route: ROUTE_NAME, by: TECH } };
      const lv = { OK: 1, WATCH: 3, ALERT: 5 }[st]; if (lv) e.level = lv;
      m.log.push(e);
    });
    // Running cost, figured once a few months back.
    if (!p.fresh) {
      m.cost = cost(m, at(now, 120, 45 + idx));
      m.log.push({ t: m.cost.t, tool: 'cost', text: `Runs about ${money(m.cost.annual)} a year (${m.cost.kw} kW, ${p.h} h a day, ${p.d} days a week).`, data: { annual: m.cost.annual } });
    }
    if (p.fresh) m.notes = 'Added last week. Not on the route yet.';
    m.log.sort((a, b) => a.t - b.t);
    return m;
  }

  function buildSite(now) {
    now = now || Date.now();
    const machines = PLANT.map((p, i) => buildMachine(p, i, now));
    // Every monthly run, oldest first, in the PM route page's own shape (checks snapshot, readings keyed by check label).
    const routes = ROUTE_DAYS.map((dd, k) => {
      const items = [];
      PLANT.forEach((p, i) => { if (p.route) items.push(routeItem(p, machines[i], i, k, now)); });
      const last = k === ROUTE_DAYS.length - 1;
      return { id: runId(k), name: ROUTE_NAME, started: at(now, dd, 0), finished: Math.max.apply(null, items.map(x => x.t)) + 6 * 6e4, by: TECH,
        summary: last ? LAST_SUMMARY : '', checks: RUN_CHECKS.map(c => Object.assign({}, c)), items, at: null, demo: true };
    });
    return {
      id: SITE_ID, name: 'Valley Foods (sample plant)', customer: 'Valley Foods (sample)', address: 'Sample plant, Central Valley, CA',
      notes: 'Made-up sample plant for trying the tools. Remove it any time in Settings or on the sample plant page.',
      demo: true, created: now,
      map: { kind: 'drawing', name: 'Plant layout (sample)', src: 'demo/demo-plant.svg', w: 1200, h: 800, type: 'image/svg+xml', blob: null, added: now },
      routeSetup: { checks: [VIB_CHECK].concat(RUN_CHECKS).map(c => Object.assign({}, c)), vibFsG: 115.6 },
      routes,
      machines
    };
  }

  const S = () => root.AceStore;
  const isLoaded = () => !!(S() && S().site(SITE_ID));

  // Store the drawing as a Blob so the site map works the same as for an uploaded picture. Falls back to map.src.
  function storeMap(site) {
    const st = S();
    if (!st || !st.blobs || typeof root.Blob !== 'function') return Promise.resolve(false);
    const key = 'map:' + SITE_ID;
    let p; try { p = st.blobs.put(key, new root.Blob([SVG], { type: 'image/svg+xml' })); } catch (e) { return Promise.resolve(false); }
    return Promise.resolve(p).then(() => {
      const s = st.site(SITE_ID); if (s && s.map) { s.map.blob = key; st.save(); } return true;
    }, () => false);
  }

  function load(opts) {
    const st = S(); if (!st) return Promise.reject(new Error('AceStore is not loaded.'));
    let s = st.site(SITE_ID);
    if (s) { st.setCurrentSite(SITE_ID); return Promise.resolve(s); }
    s = st.addSite(buildSite(opts && opts.now));   // addSite keeps every other site and makes this one current
    st.setCurrentSite(SITE_ID);
    return storeMap(s).then(() => st.site(SITE_ID));
  }

  function remove() {
    const st = S(); if (!st || !st.site(SITE_ID)) return Promise.resolve(false);
    st.removeSite(SITE_ID);
    let p = Promise.resolve();
    try { if (st.blobs) p = Promise.resolve(st.blobs.del('map:' + SITE_ID)).catch(() => {}); } catch (e) {}
    return p.then(() => true);
  }

  root.AceDemo = { SITE_ID, SVG, load, remove, isLoaded, buildSite };
})(typeof self !== 'undefined' ? self : this);
