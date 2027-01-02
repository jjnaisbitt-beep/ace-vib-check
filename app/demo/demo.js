/* Ace Reliability sample plant ("Valley Foods", made up). Lets a prospect try every tool in seconds.
 * window.AceDemo = { load(), remove(), reset(), mine(), isLoaded(), buildSite(now), SITE_ID, SVG }
 *   load()   adds the sample site next to the user's own sites (never replaces them), makes it the current site,
 *            and returns a Promise for the site. Loading twice does not add a second copy.
 *            A copy from an older version, or more than a week old, is made fresh again, unless someone took readings on it.
 *   remove() deletes the sample site only (and its stored map picture and sample recordings). A machine the person added while the sample was open is theirs:
 *            it moves to "My machines" first, with its readings, routes and recordings. Resolves to true, or false when there was no sample.
 *   reset()  remove() and load() in one step: a clean sample plant for the next person.
 *   mine()   { machines: [names], readings: n } the person added in the sample plant, for the question before it is removed.
 * The site is called "Valley Foods". That it is a sample is kept apart: site.demo is true, and site.customer says "Sample plant, made-up data",
 * which Home, the site list, the report, the spreadsheet and the emails already print.
 * Needs app/shared/store.js (AceStore) first. History is dated relative to today, so it always looks fresh.
 * The plant drawing is embedded below (same file as demo-plant.svg). It is stored in AceStore.blobs under
 * 'map:<siteId>' when IndexedDB works; site.map.src = 'demo/demo-plant.svg' (relative to the app root) is always set as a fallback.
 * After editing demo-plant.svg run: node app/demo/build-demo.js  (copies the drawing into this file).
 * Data shapes follow the tools that own them: machine.spots and vib log entries as the vibration check writes them,
 * site.routeSetup and site.routes (seven monthly runs, readings keyed by check label) as the PM route writes them,
 * machine.route {crit, spare, order, skip}, machine.cost exactly as app/cost saves it ({annual, monthly, kwh, kw, inputs, t}),
 * site.map and machine.map as the site map.
 *
 * GRADES. Every sensor reading keeps what it was graded with, as the newer app's route readings do: limits ('small' | 'mid' | 'big', the
 * AceVib.limitsFor key), hp, and sc, the sensor scale ('B', what a two-channel sensor reads as). The cut points are in LIMITS below.
 * Every reading lands on its grade by those printed limits alone, without the 2x rule, a little clear of each line (sample-signal.js clear()).
 * Boiler feed pump 2 (250 HP, Build 3.5) tells the marketing page's story on the 20 to 400 HP limits: 0.050 GOOD for three months, then
 * 0.063 and 0.088 OKAY, 0.124 WATCH IT and 0.214 CALL ACE. demo.test.js checks every grade with the app's own AceVib.level5.
 */
(function (root) {
  'use strict';
  const SITE_ID = 'demo-valley-foods', REV = 6, FRESH_DAYS = 7;   // REV: raise it when the plant below changes, so older copies are replaced
  const SVG = /*SVG*/"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1200 800\" width=\"1200\" height=\"800\" font-family=\"system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif\">\n  <title>Valley Foods sample plant, top-down layout (made-up demo, not to scale)</title>\n  <style>\n    .g{fill:#DFE5DA}.t{fill:#C6D2BD}.r{fill:#C3C6CB}.m{stroke:#F6F7F8;stroke-width:3;stroke-dasharray:18 16;fill:none}\n    .s{fill:#000;opacity:.13}.b{fill:#F7F7F5;stroke:#6F737A;stroke-width:3}.k{fill:#E6EFF5;stroke:#6A8799;stroke-width:3}.w{fill:#E4ECDF;stroke:#6F8767;stroke-width:3}\n    .i{stroke:#C5C8CC;stroke-width:2.5;fill:none}.e{fill:#E3E5E8;stroke:#A3A7AD;stroke-width:2.5}.l{fill:#C9DEEA;stroke:#6A8799;stroke-width:3}.p{fill:none;stroke:#98A094;stroke-width:2.5;stroke-dasharray:12 8}\n    text{fill:#24272B;font-weight:700;font-size:28px}.n{font-size:22px;font-weight:600;fill:#4A4E55}.h{fill:#B31B2A;font-weight:800;font-size:30px}.d{fill:#8B9098}.c{fill:#fff;stroke:#6F737A;stroke-width:2.5}\n    @media (prefers-color-scheme:dark){\n      .g{fill:#23292A}.t{fill:#2F3A35}.r{fill:#3A3F46}.m{stroke:#6B717A}.s{opacity:.35}\n      .b{fill:#4A4F57;stroke:#8E949D}.k{fill:#3C4E5B;stroke:#7F9FB3}.w{fill:#3E4B40;stroke:#7F9A7B}\n      .i{stroke:#666C75}.e{fill:#5B616A;stroke:#8E949D}.l{fill:#47667A;stroke:#8DB0C6}.p{stroke:#59625F}\n      text{fill:#F4F5F6}.n{fill:#D3D7DC}.h{fill:#F2F2F3}.d{fill:#A0A6AF}.c{fill:#2B2F35;stroke:#8E949D}\n    }\n  </style>\n  <rect class=\"g\" width=\"1200\" height=\"800\"/>\n  <rect class=\"p\" x=\"20\" y=\"20\" width=\"1160\" height=\"760\" rx=\"14\"/>\n  <!-- planting -->\n  <g class=\"t\"><circle cx=\"46\" cy=\"110\" r=\"13\"/><circle cx=\"46\" cy=\"230\" r=\"13\"/><circle cx=\"46\" cy=\"350\" r=\"13\"/><circle cx=\"46\" cy=\"560\" r=\"13\"/><circle cx=\"46\" cy=\"660\" r=\"13\"/><circle cx=\"1144\" cy=\"110\" r=\"13\"/><circle cx=\"1144\" cy=\"190\" r=\"13\"/><circle cx=\"1144\" cy=\"700\" r=\"13\"/><circle cx=\"910\" cy=\"700\" r=\"13\"/></g>\n  <!-- roads -->\n  <g class=\"r\"><rect x=\"40\" y=\"410\" width=\"1120\" height=\"44\" rx=\"6\"/><rect x=\"540\" y=\"40\" width=\"30\" height=\"724\" rx=\"6\"/><rect x=\"860\" y=\"40\" width=\"26\" height=\"724\" rx=\"6\"/><rect x=\"40\" y=\"736\" width=\"1120\" height=\"28\" rx=\"6\"/></g>\n  <path class=\"m\" d=\"M52 432H534M576 432H854M892 432H1148\"/>\n  <!-- processing building -->\n  <rect class=\"s\" x=\"78\" y=\"78\" width=\"450\" height=\"320\" rx=\"8\"/><rect class=\"b\" x=\"70\" y=\"70\" width=\"450\" height=\"320\" rx=\"8\"/>\n  <path class=\"i\" d=\"M72 230H518M322 72V230\"/>\n  <g class=\"e\"><circle cx=\"122\" cy=\"176\" r=\"22\"/><circle cx=\"220\" cy=\"160\" r=\"26\"/><rect x=\"350\" y=\"138\" width=\"60\" height=\"62\" rx=\"8\"/><rect x=\"426\" y=\"138\" width=\"60\" height=\"62\" rx=\"8\"/><rect x=\"96\" y=\"307\" width=\"400\" height=\"18\" rx=\"9\"/><rect x=\"404\" y=\"262\" width=\"56\" height=\"45\" rx=\"6\"/></g>\n  <text x=\"90\" y=\"112\">Mixing</text><text x=\"342\" y=\"112\">Cooking</text><text x=\"90\" y=\"272\">Packaging</text><text class=\"n\" x=\"90\" y=\"374\">Processing</text>\n  <!-- boiler house and fan pad -->\n  <rect class=\"s\" x=\"598\" y=\"78\" width=\"240\" height=\"180\" rx=\"8\"/><rect class=\"b\" x=\"590\" y=\"70\" width=\"240\" height=\"180\" rx=\"8\"/>\n  <rect class=\"e\" x=\"816\" y=\"86\" width=\"42\" height=\"36\" rx=\"6\"/>\n  <g class=\"e\"><rect x=\"608\" y=\"130\" width=\"64\" height=\"98\" rx=\"26\"/><rect x=\"684\" y=\"178\" width=\"38\" height=\"28\" rx=\"5\"/></g><circle class=\"d\" cx=\"800\" cy=\"222\" r=\"13\"/>\n  <text x=\"606\" y=\"108\" style=\"font-size:26px\">Boiler house</text>\n  <!-- engine room -->\n  <rect class=\"s\" x=\"598\" y=\"274\" width=\"250\" height=\"134\" rx=\"8\"/><rect class=\"b\" x=\"590\" y=\"266\" width=\"250\" height=\"134\" rx=\"8\"/>\n  <g class=\"e\"><rect x=\"612\" y=\"308\" width=\"72\" height=\"38\" rx=\"8\"/><rect x=\"774\" y=\"312\" width=\"48\" height=\"30\" rx=\"6\"/></g>\n  <text x=\"715\" y=\"393\" text-anchor=\"middle\" style=\"font-size:22px\">Engine room</text>\n  <!-- cooling tower -->\n  <rect class=\"s\" x=\"918\" y=\"88\" width=\"200\" height=\"140\" rx=\"8\"/><rect class=\"k\" x=\"910\" y=\"80\" width=\"200\" height=\"140\" rx=\"8\"/>\n  <g class=\"c\"><circle cx=\"960\" cy=\"152\" r=\"38\"/><circle cx=\"1060\" cy=\"152\" r=\"38\"/></g><path class=\"i\" d=\"M960 120V184M928 152H992M1060 120V184M1028 152H1092\"/>\n  <text x=\"1010\" y=\"254\" text-anchor=\"middle\">Cooling tower</text>\n  <!-- cold storage and docks -->\n  <rect class=\"s\" x=\"78\" y=\"483\" width=\"450\" height=\"245\" rx=\"8\"/><rect class=\"k\" x=\"70\" y=\"475\" width=\"450\" height=\"245\" rx=\"8\"/>\n  <g class=\"e\"><rect x=\"110\" y=\"518\" width=\"62\" height=\"28\" rx=\"6\"/><rect x=\"230\" y=\"518\" width=\"62\" height=\"28\" rx=\"6\"/><rect x=\"349\" y=\"518\" width=\"62\" height=\"28\" rx=\"6\"/></g>\n  <text x=\"90\" y=\"628\">Cold storage</text><text class=\"n\" x=\"90\" y=\"700\">Shipping docks</text>\n  <g class=\"d\"><rect x=\"290\" y=\"712\" width=\"34\" height=\"10\" rx=\"2\"/><rect x=\"348\" y=\"712\" width=\"34\" height=\"10\" rx=\"2\"/><rect x=\"406\" y=\"712\" width=\"34\" height=\"10\" rx=\"2\"/><rect x=\"464\" y=\"712\" width=\"34\" height=\"10\" rx=\"2\"/></g>\n  <g class=\"c\"><rect x=\"350\" y=\"722\" width=\"30\" height=\"36\" rx=\"4\"/><rect x=\"408\" y=\"722\" width=\"30\" height=\"36\" rx=\"4\"/></g>\n  <!-- compressor room -->\n  <rect class=\"s\" x=\"608\" y=\"483\" width=\"200\" height=\"110\" rx=\"8\"/><rect class=\"b\" x=\"600\" y=\"475\" width=\"200\" height=\"110\" rx=\"8\"/>\n  <g class=\"e\"><rect x=\"664\" y=\"482\" width=\"72\" height=\"38\" rx=\"8\"/><circle cx=\"772\" cy=\"502\" r=\"15\"/></g>\n  <text x=\"700\" y=\"579\" text-anchor=\"middle\" style=\"font-size:22px\">Compressor room</text>\n  <!-- wastewater lift station -->\n  <rect class=\"w\" x=\"620\" y=\"622\" width=\"160\" height=\"102\" rx=\"8\"/><circle class=\"l\" cx=\"700\" cy=\"680\" r=\"28\"/>\n  <text x=\"700\" y=\"614\" text-anchor=\"middle\" style=\"font-size:22px\">Lift station</text>\n  <!-- tank farm -->\n  <rect class=\"p\" x=\"910\" y=\"475\" width=\"240\" height=\"180\" rx=\"10\"/>\n  <g class=\"s\"><circle cx=\"974\" cy=\"535\" r=\"40\"/><circle cx=\"1086\" cy=\"535\" r=\"40\"/><circle cx=\"958\" cy=\"620\" r=\"25\"/></g>\n  <g class=\"c\"><circle cx=\"968\" cy=\"529\" r=\"40\"/><circle cx=\"1080\" cy=\"529\" r=\"40\"/><circle cx=\"953\" cy=\"615\" r=\"25\"/></g>\n  <text x=\"1138\" y=\"634\" text-anchor=\"end\">Tank farm</text>\n  <!-- well -->\n  <circle class=\"l\" cx=\"1010\" cy=\"710\" r=\"17\"/><text x=\"1076\" y=\"686\">Well 1</text>\n  <!-- title block -->\n  <rect class=\"c\" x=\"904\" y=\"292\" width=\"256\" height=\"100\" rx=\"10\"/>\n  <text class=\"h\" x=\"922\" y=\"328\">Valley Foods</text><text class=\"n\" x=\"922\" y=\"355\" style=\"font-size:19px\">Made-up sample</text><text class=\"n\" x=\"922\" y=\"379\" style=\"font-size:19px\">Not to scale</text>\n  <g transform=\"translate(1134 326)\"><path d=\"M0-16 9 12 0 6-9 12Z\" class=\"d\"/><text class=\"n\" y=\"31\" text-anchor=\"middle\" style=\"font-size:17px\">N</text></g>\n</svg>\n"/*END SVG*/;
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
  // Exactly what app/cost saves: m.cost = { annual, monthly, kwh, kw, inputs:{ hp, rpm, hoursPerDay, daysPerWeek, hoursSet, load, eff, effAuto, rate }, t }.
  // Same math: input kW = hp x 0.746 x load / eff; hours a year = h/day x days/week x 365/7; cost = kWh x rate.
  function cost(m, t) {
    const rpm = syncSpeed(m.rpm), eff = premium(m.hp, m.rpm), hours = m.hoursPerDay * m.daysPerWeek * 365 / 7;
    const kw = m.hp * 0.746 * (LOAD / 100) / (eff / 100), kwh = kw * hours, yr = kwh * RATE;
    return { annual: Math.round(yr), monthly: Math.round(yr / 12), kwh: Math.round(kwh), kw: r2(kw, 2),
      inputs: { hp: m.hp, rpm, hoursPerDay: m.hoursPerDay, daysPerWeek: m.daysPerWeek, hoursSet: true, load: LOAD, eff, effAuto: true, rate: RATE }, t };
  }
  // Sensor limits by size, in/s rms, 10 to 1000 Hz: OKAY from, WATCH IT from, FIX SOON from, CALL ACE over. The same numbers AceVib.limitsFor gives.
  const LIMITS = { small: [0.03, 0.07, 0.11, 0.18], mid: [0.055, 0.11, 0.14, 0.177], big: [0.091, 0.177, 0.223, 0.28] };
  const sizeKey = hp => !(hp > 20) ? 'small' : hp <= 400 ? 'mid' : 'big';
  // A strong 2x (over 3 times 1x) is at least WATCH IT once the level has left GOOD (at or above c[0]), as AceVib.level5 does.
  // No reading here needs that rule: each one lands on its grade by the printed limits alone.
  const sensorLevel = (v, x2, c) => Math.max(v < c[0] ? 1 : v < c[1] ? 2 : v < c[2] ? 3 : v <= c[3] ? 4 : 5, x2 > 3 && v >= c[0] ? 3 : 1);
  const money = v => '$' + Math.round(v).toLocaleString('en-US');
  const FT = 'Send readings to Ace if it gets worse.';
  // How texts are written: Home shows only the first sentence, so that one stands alone, stays under 75 characters and says how much worse
  // (or better) in a number a person can feel. Nothing here asks anyone to work on a running machine: stop, lock out, qualified people.

  // The plant. One value per monthly visit, oldest first (7 visits).
  //   vib: a row of in/s rms for each spot, x2: 2x over 1x for each spot (one number when it holds steady),
  //   knock: the check's knock score for the worst spot (a smooth machine is about 3), said: what the check wrote on a visit worth a line,
  //   temp: °F at the warmest bearing the route touches, pf: power factor near 75% load, drift: how far amps moved over six months,
  //   route: status per run, map: position on the drawing (0 to 1).
  // The spot the story is about comes first: the check opens on it, so START gives the same answer Home shows.
  const PLANT = [
    // Boiler feed pump 2 comes first (Build 3.5), so the route, the 3D tour and the check's list open on the marketing page's pump.
    // Story 1, CALL ACE (Build 3.5: the marketing page's pump). A 250 HP motor coupled to the pump drifts out of line: about 0.050 for
    // three months at the motor bearing, coupling end, then up every month to 0.214, mostly at twice running speed (2x).
    { key: 'm03', crit: 'A', spare: 'yes', name: 'Boiler feed pump 2', tag: 'P-202', type: 'frame_pump', hp: 250, rpm: 1785, h: 24, d: 7, loc: 'Boiler house', map: [0.585, 0.24],
      spots: ['Motor, coupling end', 'Pump, coupling end', { name: 'Pump, along the shaft', dir: 'A' }],
      vib: [[.050, .049, .051, .063, .088, .124, .214], [.040, .041, .040, .049, .066, .094, .158], [.021, .022, .021, .026, .038, .061, .118]],
      x2: [[0.8, 0.9, 0.9, 1.6, 2.4, 3.2, 3.9], [0.7, 0.8, 0.8, 1.4, 2.1, 2.9, 3.4], [0.6, 0.7, 0.7, 1.2, 1.9, 2.6, 2.8]],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'WATCH', 'ALERT'], temp: [138, 139, 141, 143, 149, 157, 168], pf: 0.88, drift: 0.01,
      notes: { 5: ['Motor bearing at the coupling end at 157 °F, 8 degrees warmer than last month.', 'Check it again next route. ' + FT],
        6: ['Motor bearing at the coupling end at 168 °F, 30 degrees warmer than six months ago. Rubber dust on the floor under the coupling guard.', 'Switch to the other feed pump if it is ready, then stop this one, lock it out and call Ace to check the feet and coupling and laser align it'] },
      said: { 3: 'The motor shakes a little harder than last month, at the coupling end. It went from 0.051 to 0.063 in/s, which is still in the normal range.',
        4: 'The motor shakes almost twice as hard as three months ago. It is up to 0.088 in/s at the coupling end, still in the normal range, with 2x running speed growing.',
        5: 'The motor shakes more than twice as hard as three months ago. It is up to 0.124 in/s at the coupling end, with strong 2x running speed. Have the feet and coupling checked at the next stop, with the power locked out.',
        6: 'The motor shakes more than 4 times harder than six months ago. It went from 0.050 to 0.214 in/s at the coupling end, mostly at twice running speed (2x). That often points to misalignment or a loose or uneven motor foot. Switch to the other feed pump if it is ready, then stop this one, lock it out and call Ace.' } },
    // Story 3, WATCH IT (Build 3.5, as on the marketing page). Quiet for months, then ice on the blades: all of it at 1x running speed.
    { key: 'm01', crit: 'A', spare: 'no', name: 'Evaporator fan 4', tag: 'EF-104', type: 'dd_fan', hp: 7.5, rpm: 1760, h: 24, d: 7, loc: 'Cold storage, north wall', map: [0.317, 0.665],
      spots: ['Fan end', 'Motor'], vib: [[.028, .027, .026, .028, .027, .028, .084], [.019, .021, .020, .022, .021, .023, .046]], x2: [[0.3, 0.3, 0.4, 0.3, 0.3, 0.3, 0.1], 0.4],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'WATCH'], temp: [62, 61, 62, 63, 61, 62, 71], pf: 0.78, drift: 0.06,
      notes: { 6: ['Fan shaking, with ice on the blades. Frost on the coil too. Told the supervisor.', 'Stop it and lock it out before anyone clears the ice, check the blades, then find out why it did not defrost'] },
      said: { 6: 'Shaking 3 times harder than last month. The fan end went from 0.028 to 0.084 in/s. Most of the shaking is at running speed (1x), which often points to ice or buildup on the blades. Stop it and lock it out before anyone clears the ice, then check it again.' } },
    // Story 2, FIX SOON. The motor base works loose on a belt drive: 2x climbs on the motor, the belts go slack and squeal.
    { key: 'm02', crit: 'B', spare: 'no', name: 'Cooling tower fan', tag: 'CT-1', type: 'belt_fan', hp: 20, rpm: 1780, h: 16, d: 7, loc: 'Cooling tower, cell 1', map: [0.80, 0.19],
      spots: ['Motor', 'Fan bearing'], vib: [[.028, .027, .029, .058, .066, .098, .142], [.024, .025, .024, .027, .029, .058, .062]], x2: [[0.8, 0.9, 1.0, 1.8, 2.6, 3.1, 3.4], [0.7, 0.7, 0.8, 0.9, 1.1, 1.4, 1.6]],
      route: ['OK', 'OK', 'OK', 'OK', 'WATCH', 'WATCH', 'WATCH'], temp: [116, 118, 117, 119, 122, 125, 129], pf: 0.82, drift: -0.02,
      // 8 in motor sheave, 32 in fan sheave, 50 in centers, so a belt about 166 in long: 1780 x 8 / 32 = 445, pi x 8 x 1780 / 166 = about 270.
      about: 'Belt drive: at 1780 RPM on the motor the fan turns about 445 RPM and the belts about 270 RPM, slower than both shafts.',
      notes: { 4: ['Belts squealed on start.', 'At the next stop, lock it out and check belt tension, belts and sheaves'], 5: ['Belts squealing longer on start. Black dust under the guard.', 'At the next stop, lock it out and check belt tension and sheave wear'],
        6: ['Belts squeal on every start. Fresh rub marks around one motor foot.', 'Stop it and lock it out, check the base bolts first, then belt tension and sheave alignment'] },
      said: { 3: 'The motor shakes twice as hard as last month. It went from 0.029 to 0.058 in/s, which is still in the normal range.',
        4: 'The motor shakes more than twice as hard as four months ago. It is at 0.066 in/s and still climbing, but still in the normal range.',
        5: 'The motor shakes more than 3 times harder than at the first check. It is up to 0.098 in/s, with strong 2x running speed. At the next stop, lock it out and check the base bolts.',
        6: 'The motor shakes 5 times harder than six months ago. It is now 0.142 in/s, with strong 2x running speed. That often points to a loose motor base. Stop it and lock it out, then check the base bolts first, and belt tension and sheave alignment after that.' } },
    { key: 'm04', crit: 'A', spare: 'no', name: 'Ammonia compressor 1', tag: 'NH3-1', type: 'nh3', hp: 300, rpm: 1785, h: 24, d: 7, loc: 'Engine room', map: [0.54, 0.41],
      spots: ['Motor', 'Compressor'], vib: [[.026, .028, .027, .026, .028, .027, .027], [.060, .063, .059, .062, .061, .063, .060]], x2: [0.8, 1.1],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [128, 131, 129, 130, 127, 129, 128], pf: 0.86 },
    { key: 'm05', crit: 'C', spare: 'yes', name: 'Chilled water pump 1', tag: 'P-110', type: 'cc_pump', hp: 30, rpm: 1770, h: 24, d: 7, loc: 'Engine room', map: [0.665, 0.41],
      spots: ['Motor', 'Pump end'], vib: [[.021, .022, .020, .022, .021, .022, .021], [.026, .027, .025, .028, .026, .027, .026]], x2: [0.7, 0.8],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [112, 114, 113, 112, 115, 113, 113], pf: 0.80 },
    { key: 'm06', crit: 'C', spare: 'unknown', name: 'Bottle washer motor', tag: 'M-310', type: 'motor', hp: 10, rpm: 1760, h: 16, d: 5, loc: 'Packaging line', map: [0.36, 0.36],
      spots: ['Motor'], mic: true,
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [104, 107, 105, 106, 108, 105, 106], pf: 0.78 },
    { key: 'm07', crit: 'B', spare: 'no', name: 'Well pump 1', tag: 'WP-1', type: 'vert_pump', hp: 100, rpm: 1780, h: 12, d: 7, loc: 'Well 1', map: [0.842, 0.888],
      spots: ['Motor top', 'Motor bottom'], vib: [[.028, .027, .029, .028, .027, .028, .027], [.019, .018, .020, .019, .019, .020, .018]], x2: [0.5, 0.6],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [111, 113, 110, 112, 111, 109, 110], pf: 0.85 },
    // A standby that is stopped every time the route comes by, so nobody knows its condition.
    { key: 'm08', crit: 'C', spare: 'unknown', name: 'Wastewater lift pump 2', tag: 'LS-2', type: 'vert_pump', hp: 25, rpm: 1770, h: 1, d: 1, loc: 'Wastewater lift station', map: [0.583, 0.85],
      spots: ['Motor top', 'Motor bottom'], route: ['NC', 'NC', 'NC', 'NC', 'NC', 'NC', 'NC'], ncNote: 'Standby pump, not running. Lift pump 1 had the load.', ncAct: 'Ask the operator to run it during the next route, so it can be checked',
      about: 'Standby. It runs about an hour a week to test it.' },
    { key: 'm09', crit: 'C', spare: 'yes', name: 'Mixer drive 2', tag: 'MX-2', type: 'gear', hp: 20, rpm: 1760, h: 16, d: 5, loc: 'Mixing room', map: [0.183, 0.20],
      spots: ['Motor', 'Gearbox'], vib: [[.036, .038, .037, .039, .038, .037, .038], [.052, .055, .053, .056, .054, .057, .055]], x2: [1.2, 1.4],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [139, 142, 140, 143, 141, 140, 142], pf: 0.79 },
    // On the list, never checked.
    { key: 'm10', crit: 'C', spare: 'unknown', name: 'Conveyor drive 5', tag: 'CV-5', type: 'gear', hp: 7.5, rpm: 1745, h: 16, d: 5, loc: 'Packaging line', map: [0.25, 0.395],
      spots: ['Motor', 'Gearbox'], fresh: true, about: 'Added last week. Not on the route yet.' },
    // Story 4, the win. Knocks first while the overall is still low, in/s only near the end, a planned repair, back to GOOD.
    { key: 'm11', crit: 'C', spare: 'yes', name: 'Boiler forced draft fan', tag: 'FD-1', type: 'dd_fan', hp: 50, rpm: 1780, h: 24, d: 7, loc: 'Boiler house', map: [0.70, 0.13],
      spots: ['Fan end', 'Motor'], vib: [[.023, .024, .024, .026, .061, .149, .022], [.021, .022, .021, .022, .023, .029, .021]], x2: [[0.4, 0.4, 0.4, 0.5, 0.6, 0.9, 0.4], 0.5], knock: [3.1, 3.2, 4.6, 6.8, 8.9, 10.4, 3.1],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'WATCH', 'OK'], temp: [115, 116, 115, 118, 127, 146, 114], pf: 0.83,
      notes: { 5: ['Growling at the fan end, and it runs 19 degrees warmer than last month.', 'Line up the parts and pick a down day'], 6: ['Smooth and quiet since the repair.', ''] },
      said: { 2: 'Light knocks at the fan end, for the first time in 3 checks. The overall is low at 0.024 in/s. Knock score 4.6, and smooth is about 3.',
        3: 'Knocks at the fan end are now twice as sharp as on a smooth fan. The overall is still low at 0.026 in/s. Knock score 6.8, and smooth is about 3. Listen again next month.',
        4: 'The fan end shakes more than twice as hard as last month. It went from 0.026 to 0.061 in/s, and the knocks are sharper too (score 8.9). Make sure the spare parts are on the shelf.',
        5: 'The fan end shakes almost 6 times harder than two months ago. It is up to 0.149 in/s with sharp knocks (score 10.4), which often points to a worn bearing. Plan the repair for the next down day.',
        6: 'Shaking almost 7 times less since the repair. The fan end went from 0.149 to 0.022 in/s, and the knocks are gone.' },
      fix: { after: 5, daysAgo: 17, what: 'Changed the fan end bearing on a planned down day. The old one had damage on the outer ring', who: 'Plant maintenance' },
      about: 'Knocks showed up about ten weeks before the repair, while the overall still read GOOD.' },
    { key: 'm12', crit: 'C', spare: 'yes', name: 'Plant air compressor 2', tag: 'AC-2', type: 'comp', hp: 100, rpm: 1780, h: 16, d: 6, loc: 'Compressor room', map: [0.583, 0.625],
      spots: ['Motor', 'Compressor'], vib: [[.027, .028, .026, .028, .027, .029, .028], [.058, .061, .057, .062, .060, .061, .059]], x2: [0.6, 1.0],
      route: ['OK', 'OK', 'OK', 'OK', 'OK', 'OK', 'OK'], temp: [133, 137, 134, 136, 135, 133, 134], pf: 0.85 }
  ];
  const ROUTE_NAME = 'Monthly PM walk-around';
  const TECH = 'Sample tech';

  // Seven monthly visits. The walk falls on a Monday to Thursday and the sensor check is the next morning.
  const VISITS = [175, 146, 118, 89, 61, 32, 3];
  const dow = (now, ago) => { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - ago); return d.getDay(); };
  const walkDays = now => VISITS.map(a => { while (dow(now, a) < 1 || dow(now, a) > 4) a++; return a; });
  const saturday = (now, ago) => { while (dow(now, ago) !== 6) ago++; return ago; };
  // Time of day for a reading: calendar days ago at a morning hour, in the phone's own time zone.
  function at(now, daysAgo, minutes) { const d = new Date(now); d.setHours(7, 0, 0, 0); d.setDate(d.getDate() - daysAgo); return Math.min(d.getTime() + minutes * 6e4, now - 6e4); }
  const fmt = v => v.toFixed(3);
  const pick = (a, k) => Array.isArray(a) ? a[k] : a;

  // Running speed: the nameplate RPM is at full load; at about 75% load a motor slips about three quarters as much.
  const runRpm = p => { const s = syncSpeed(p.rpm); return s - (s - p.rpm) * LOAD / 100; };
  // Amps at 460 V for the same 75% load the cost page uses: kW / (1.732 x 0.46 kV x power factor), with a little day to day change.
  const AMP_WOBBLE = [0, .008, -.006, .004, .010, -.004, .003];
  const ampsOf = (p, k) => r2(p.hp * 0.746 * (LOAD / 100) / (premium(p.hp, p.rpm) / 100) / (Math.sqrt(3) * 0.46 * p.pf) * (1 + AMP_WOBBLE[k] + (k === 6 || p.key !== 'm01' ? (p.drift || 0) * k / 6 : 0)), 1);

  // PM route check points, the same shape as the PM route page's setup (app/route/route.js).
  const VIB_CHECK = { id: 'demo-ck-vib', label: 'Vibration', unit: 'in/s', type: 'number', warn: '0.07', alert: '0.18', dir: 'high' };
  const RUN_CHECKS = [
    { id: 'demo-ck-temp', label: 'Temperature', unit: '°F', type: 'number', warn: '160', alert: '190', dir: 'high' },
    { id: 'demo-ck-amps', label: 'Amps', unit: 'A', type: 'number', warn: '', alert: '', dir: 'high' },
    { id: 'demo-ck-look', label: 'Visual check', unit: '', type: 'pass', warn: '', alert: '', dir: 'high' }];
  const LAST_SUMMARY = 'Boiler feed pump 2 shakes hard at the motor coupling end, runs 30 degrees warmer, and there is rubber dust under the coupling guard. ' +
    'The cooling tower fan belts squeal and one motor foot looks loose. Evaporator fan 4 has ice on the blades. The boiler forced draft fan is smooth after its repair. Wastewater lift pump 2 was on standby, so it was not checked.';
  const runId = k => 'demo-run-' + (k + 1);
  // One machine's entry in run k: { machineId, status, ncReason, notes, action, readings, photos, captions, t, auto, picked }.
  // picked: the tech tapped the status, so the newer route page never changes it from the readings.
  function routeItem(p, m, idx, k, now, days) {
    const st = p.route[k], n = (p.notes || {})[k] || ['', ''];
    const it = { machineId: m.id, status: st, ncReason: '', notes: n[0], action: n[1], readings: {}, photos: [], captions: {}, t: at(now, days[k], 10 + idx * 9), auto: false, picked: true };
    if (st === 'NC') { it.ncReason = 'Not running'; it.notes = p.ncNote; it.action = p.ncAct; return it; }
    it.readings.Temperature = String(p.temp[k]);
    it.readings.Amps = String(ampsOf(p, k));
    it.readings['Visual check'] = st === 'OK' ? 'pass' : 'fail';
    return it;
  }
  function routeText(it, n) {   // n: how many walks so far, this one included
    if (it.status === 'NC') return (n > 1 ? `Stopped on all ${n} visits, so nobody has checked it. ` : 'Stopped, so it was not checked. ') + it.notes;
    return (it.notes || 'Looked and sounded normal.') + ' ' + it.readings.Temperature + '\u00a0°F, ' + it.readings.Amps + '\u00a0A.';
  }

  // The app that knows ammonia compressors (its store keeps history lines) gets that type; the older one would only print "Machine".
  const knowsNh3 = () => !!(root.AceTypes && root.AceTypes.label('nh3') === 'Ammonia compressor') || !!(root.AceStore && root.AceStore.lineOf);

  // What else the check keeps with a sensor reading, made up to match the story (for the 3D view's Reading motion): the running speed it
  // used (the nameplate agreed), the 1x and 2x lines in in/s rms, the biggest peak, and the way the sensor was held (H, V or A) where the
  // made-up tech set one. Mixer drive 2's motor and the whole of Plant air compressor 2 have no direction set, as happens on a real route.
  // Ammonia compressor 1's compressor end is mostly above running speed (made up: 5 times running speed, near 149 Hz).
  const DEMO_DIR = { m01: ['H', 'H'], m02: ['V', 'H'], m03: ['H', 'H', 'A'], m04: ['H', 'V'], m05: ['H', 'H'], m07: ['H', 'H'], m09: ['', 'H'], m11: ['H', 'H'] };
  const OFF_SPEED = { m04: { 1: 5 } };
  function lines(p, i, val, ratio, oneXHz) {
    const belt = p.type === 'belt_fan' && i > 0, hz = belt ? r2(oneXHz * 8 / 32, 2) : oneXHz, off = (OFF_SPEED[p.key] || {})[i];
    const share = off ? 0.3 : 0.85, r = Number(ratio) || 0, v1 = share * val / Math.sqrt(1 + r * r), dir = (DEMO_DIR[p.key] || [])[i];
    return { rpmSource: 'record', rpm: p.rpm, oneXHz: hz, v1x: r2(v1, 4), v2x: r2(v1 * r, 4), peakHz: off ? r2(hz * off, 1) : r2(r > 1 ? 2 * hz : hz, 1), ...(dir ? { dir } : {}) };
  }

  // The 3D view's buildings, tanks and pads, traced from demo-plant.svg (metres on the 3D page's 200 m wide drawing: 1 px = 1/6 m, centre
  // of the drawing at 0,0). Heights are made up. Locked so a drag doesn't move them by accident; Draw buildings can still change them.
  const D3 = [
    ['Processing', 'building', -50.8, -28.3, 75, 53.3, 8],
    ['Boiler house', 'building', 18.3, -40, 40, 30, 10],
    ['Engine room', 'building', 19.2, -11.2, 41.7, 22.3, 7],
    ['Cooling tower', 'building', 68.3, -41.7, 33.3, 23.3, 6],
    ['Cold storage', 'building', -50.8, 32.9, 75, 40.8, 9],
    ['Compressor room', 'building', 16.7, 21.7, 33.3, 18.3, 6],
    ['Lift station', 'pad', 16.7, 45.5, 26.7, 17, 0.3],
    ['Tank farm', 'pad', 71.7, 27.5, 40, 30, 0.3],
    ['Tank 1', 'tank', 61.3, 21.5, 13.3, 13.3, 11],
    ['Tank 2', 'tank', 80, 21.5, 13.3, 13.3, 11],
    ['Tank 3', 'tank', 58.8, 35.8, 8.3, 8.3, 7],
    ['Boiler stack', 'tank', 33.3, -29.7, 4.3, 4.3, 18]
  ].map(([name, kind, x, z, w, d, h], i) => ({ id: 'vf3d' + (i + 1), name, kind, x, z, w, d, h, rot: 0, lock: true }));

  function buildMachine(p, idx, now, days) {
    const m = { id: 'demo-' + p.key, name: p.name, tag: p.tag, type: p.type === 'nh3' && !knowsNh3() ? 'comp' : p.type, hp: p.hp, rpm: p.rpm, volts: 460,
      hoursPerDay: p.h, daysPerWeek: p.d, location: p.loc, notes: p.about || '', created: at(now, p.fresh ? 8 : 185, 0), demo: true,
      map: { x: p.map[0], y: p.map[1] }, log: [],
      route: { crit: p.crit, spare: p.spare, order: idx, skip: !p.route } };
    m.spots = p.spots.map((n, i) => Object.assign({ id: i ? 's' + i : 'main', name: n.name || n, last: null, base: null, hist: [] }, n.dir ? { dir: n.dir } : {}));
    const oneXHz = r2(runRpm(p) / 60, 1);
    // Vibration history (USB sensor, true in/s), one log entry per check with the worst spot as the level.
    if (p.vib) {
      const graded = { limits: sizeKey(p.hp), hp: p.hp, sc: 'B' };   // the limits it was graded with, and the sensor scale it was read on
      days.forEach((dd, k) => {
        const t = at(now, dd - 1, 30 + idx * 6);
        const spots = m.spots.map((s, i) => {
          const val = p.vib[i][k], ratio = pick(p.x2[i], k), level = sensorLevel(val, ratio, LIMITS[graded.limits]);
          s.hist.push({ t, level, mode: 'sensor', val, ...graded, twoXoverOneX: ratio, ...lines(p, i, val, ratio, oneXHz) }); s.last = { t, level, mode: 'sensor', val, ...graded };
          return { id: s.id, name: s.name, level, val, oneXHz, twoXoverOneX: ratio, ...graded };
        });
        const worst = spots.reduce((a, b) => (b.level > a.level || (b.level === a.level && b.val > a.val)) ? b : a);
        const text = (p.said || {})[k] || (k ? `No real change ${k > 1 ? `in ${k} months` : 'since last month'}. ` : 'First check, saved as the starting point. ') + spots.map(s => `${s.name} ${fmt(s.val)} in/s`).join(', ') + '.';
        m.log.push({ t, tool: 'vib', level: worst.level, text,
          data: { mode: 'sensor', overall: worst.val, value: worst.val, unit: 'in/s', vs: 'rms 10-1000 Hz', spot: worst.id, spotName: worst.name, rpm: p.rpm,
            oneXHz: worst.oneXHz, twoXoverOneX: worst.twoXoverOneX, peakHz: r2(worst.twoXoverOneX > 1 ? 2 * runRpm(p) / 60 : oneXHz, 1), knock: p.knock ? p.knock[k] : 3.1,
            // twoX is what the newer report reads to name a pattern. It says "misalignment" for any strong 2x, which is right for a coupled pump, not for a loose belt drive base.
            ...(p.type === 'frame_pump' ? { twoX: worst.twoXoverOneX } : {}), ...graded, summary: spots.length > 1, spots: spots.length, bySpot: spots } });
      });
    }
    // Phone mic checks: sound compared with the spot's own normal (the first healthy check).
    if (p.mic) {
      const bands = [24.8, 33.9, 31.2, 29.5, 27.4, 24.1, 20.3, 15.8], s = m.spots[0];
      days.forEach((dd, k) => {
        const t = at(now, dd - 1, 30 + idx * 6), lift = [0, 0.4, 0.8, 0.3, 1.1, 0.6, 0.9][k], level = 1;
        if (!s.base) s.base = { level: -36.2, bands, t, probe: false };
        s.hist.push({ t, level, mode: 'mic' }); s.last = { t, level, mode: 'mic' };
        m.log.push({ t, tool: 'vib', level, text: k ? `Sounds the same as it did ${k > 1 ? k + ' months ago' : 'last month'}. ${lift.toFixed(1)} dB louder than its normal, too little to hear.` : 'First check, saved as this motor\'s normal sound.',
          data: { mode: 'mic', level: r2(-36.2 + lift, 1), change: lift, value: lift, unit: 'dB', vs: k ? 'normal' : 'relative', knock: 3.0, spot: s.id, spotName: s.name } });
      });
    }
    // A repair, as "Mark as fixed" writes it. summary: it is not a reading, so data exports skip it.
    if (p.fix) m.log.push({ t: at(now, saturday(now, p.fix.daysAgo), 420), tool: 'vib', fixed: true, text: `Marked fixed: ${p.fix.what}. By ${p.fix.who}.`, data: { what: p.fix.what, who: p.fix.who, job: '', summary: true } });
    // PM route history: one entry per monthly run, the same shape the PM route page writes (data.runId links to site.routes).
    (p.route || []).forEach((st, k) => {
      const it = routeItem(p, m, idx, k, now, days);
      const e = { t: it.t, tool: 'route', status: st, text: routeText(it, k + 1), data: { runId: runId(k), route: ROUTE_NAME, by: TECH } };
      const lv = { OK: 1, WATCH: 3, ALERT: 5 }[st]; if (lv) e.level = lv;
      m.log.push(e);
    });
    // Running cost on every motor, so the Cost tab and the report add up to the same total. Figured a few months back;
    // the one added last week got its cost when it was added.
    {
      m.cost = cost(m, p.fresh ? at(now, 6, 300 + idx * 2) : at(now, 115, 200 + idx * 2));
      m.log.push({ t: m.cost.t, tool: 'cost', text: `Runs about ${money(m.cost.annual)} a year (${m.cost.kw} kW, ${p.h} h a day, ${p.d} days a week).`, data: { annual: m.cost.annual } });
    }
    m.log.sort((a, b) => a.t - b.t);
    return m;
  }

  function buildSite(now) {
    now = now || Date.now();
    const days = walkDays(now), machines = PLANT.map((p, i) => buildMachine(p, i, now, days));
    // Every monthly run, oldest first, in the PM route page's own shape (checks snapshot, readings keyed by check label).
    const routes = days.map((dd, k) => {
      const items = [];
      PLANT.forEach((p, i) => { if (p.route) items.push(routeItem(p, machines[i], i, k, now, days)); });
      return { id: runId(k), name: ROUTE_NAME, started: at(now, dd, 0), finished: Math.max.apply(null, items.map(x => x.t)) + 6 * 6e4, by: TECH,
        summary: k === days.length - 1 ? LAST_SUMMARY : '', checks: RUN_CHECKS.map(c => Object.assign({}, c)), items, at: null, demo: true };
    });
    const site = {
      id: SITE_ID, name: 'Valley Foods', customer: 'Sample plant, made-up data', address: 'Not a real place',
      notes: 'Made-up sample plant for trying the tools. Remove it any time in Settings or on the sample plant page.',
      demo: true, demoRev: REV, created: now,
      map: { kind: 'drawing', name: 'Plant layout (sample)', src: 'demo/demo-plant.svg', w: 1200, h: 800, type: 'image/svg+xml', blob: null, added: now },
      view3d: { structures: D3.map(x => Object.assign({}, x)) },
      routeSetup: { checks: [VIB_CHECK].concat(RUN_CHECKS).map(c => Object.assign({}, c)), vibFsG: 115.6, everyDays: 30 },
      routes,
      machines
    };
    return site;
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

  // ---------- short sample recordings, so the report and the data file show waveform, spectrum and time-frequency ----------
  // The machines that need a look (WATCH IT and worse) get a 4 second made-up recording at each spot's latest reading, stored the way
  // the vibration check keeps one (AceStore.blobs 'vibrec:<machine>:<spot>:<t>', a WAV whose samples x fsG are g). Every one is marked
  // sample. They are noted as exported, so the app never asks to save made-up data before clearing it. Quietly skipped where the
  // browser has no file store (the data then simply has no recordings), and never on a real site.
  const REC_SR = 16000, REC_S = 4, FS_B = 58.1;
  const HERE = (() => { try { const c = root.document && root.document.currentScript; return c && c.src ? new URL('../', c.src).href : ''; } catch (e) { return ''; } })();
  function need(name, path) {
    if (root[name]) return Promise.resolve(true);
    if (!HERE || !root.document) return Promise.resolve(false);
    return new Promise(ok => { const sc = root.document.createElement('script'); sc.src = HERE + path; sc.onload = () => ok(!!root[name]); sc.onerror = () => ok(false); root.document.head.append(sc); });
  }
  const recKey = (m, sp, t) => `vibrec:${m.id}:${sp.id}:${t}`;
  function noteExported(keys) {
    try { const ls = root.localStorage; if (!ls) return; const k = 'ace-vib-exported-v1', map = JSON.parse(ls.getItem(k) || '{}') || {}, t = Date.now();
      keys.forEach(x => { map[x] = t; }); ls.setItem(k, JSON.stringify(map)); } catch (e) { /* no note: they only count as not exported */ }
  }
  function storeRecordings(siteId) {
    const st = S(); if (!st || !st.blobs || !st.blobs.ok || typeof root.Blob !== 'function') return Promise.resolve(0);
    return Promise.all([need('AceSampleSignal', 'shared/sample-signal.js'), need('AceVib', 'route/vib.js')]).then(([a, b]) => {
      const SS = root.AceSampleSignal, V = root.AceVib, s = st.site(siteId);
      if (!a || !b || !SS || !V || typeof SS.forMachine !== 'function' || typeof V.toWav !== 'function' || !s || !s.demo) return 0;
      const jobs = [];
      // Mixer drive 2 (Build 3.3) is in range but its gearbox has an outer race starting to knock: a full 10 s recording, so the early
      // bearing check has a believable made-up signal to find, on the sample plant only.
      const BEAR = { m09: { sr: 48000, seconds: 10, race: 'outer' } }, keyOf = m => String(m.key || m.id || '').replace(/^demo-/, '');
      s.machines.filter(m => m && m.demo && (BEAR[keyOf(m)] || (m.spots || []).some(x => x && x.last && x.last.mode === 'sensor' && x.last.level >= 3))).forEach(m => {
        (m.spots || []).forEach(sp => {
          const h = sp && Array.isArray(sp.hist) && sp.hist[sp.hist.length - 1]; if (!h || h.mode !== 'sensor' || h.wav) return;
          const bo = BEAR[keyOf(m)]; let sig = null; try { sig = SS.forMachine(m, sp, Object.assign({ site: s, mode: 'sensor', sr: REC_SR, seconds: REC_S }, bo || {})); } catch (e) { sig = null; }
          if (!sig || !sig.chs || !sig.chs[1]) return;
          const key = recKey(m, sp, h.t), meta = { app: 'ace-reliability', v: 2, kind: 'vib-check', t: h.t, siteId: s.id, machineId: m.id, machine: m.name || '', spotId: sp.id, spot: sp.name || '',
            mode: 'sensor', sr: sig.sr, fsG: FS_B, scale: 'B', rpm: m.rpm, rpmSource: 'record', overall: h.val, units: 'sample x fsG = acceleration in g', sample: true };
          let wav; try { wav = new root.Blob([V.toWav(sig.chs[1], sig.sr, meta)], { type: 'audio/wav' }); } catch (e) { return; }
          jobs.push(Promise.resolve().then(() => st.blobs.put(key, wav)).then(() => {
            const mm = st.machine(m.id), ss = mm && (mm.spots || []).find(x => x.id === sp.id); if (!ss) return null;
            const mark = o => { if (o && o.t === h.t) Object.assign(o, { wav: key, fsG: FS_B, scale: 'B', sr: sig.sr, rpm: m.rpm, sample: true }); };
            (ss.hist || []).forEach(mark); mark(ss.last);
            (mm.log || []).forEach(e => { if (e && e.tool === 'vib' && e.data && !e.data.summary && e.data.spot === sp.id && e.t === h.t && !e.data.wav) Object.assign(e.data, { wav: key, fsG: FS_B, scale: 'B', sr: sig.sr }); });
            return key;
          }, () => null));
        });
      });
      return Promise.all(jobs).then(keys => { keys = keys.filter(Boolean); if (keys.length) { noteExported(keys); st.save(); } return keys.length; });
    }).catch(() => 0);
  }
  // The sample's recordings, for remove(): every recording a sample machine refers to.
  function sampleRecKeys(s) {
    const keys = new Set();
    (s && s.machines || []).filter(m => m && m.demo).forEach(m => (m.spots || []).forEach(sp => (sp && sp.hist || []).concat(sp && sp.last ? [sp.last] : []).forEach(h => { if (h && h.sample && typeof h.wav === 'string' && h.wav.startsWith('vibrec:')) keys.add(h.wav); })));
    return [...keys];
  }

  // ---------- what belongs to the person ----------
  // The sample's own machines and runs carry demo:true. Anything else in the sample site was put there by the person.
  const notOurs = s => s.machines.filter(m => m && !m.demo);
  // "My machines": the unnamed site every fresh phone starts with. addSite() drops it when the sample is loaded on an empty app, so it is put back.
  function myPlace(st) {
    const has = st.sites().find(x => x.id !== SITE_ID && !x.demo && !x.name); if (has) return has;
    const now = st.currentSite().id, s = st.addSite({ id: st.site('main') ? st.uid() : 'main', name: '', machines: [] });
    st.setCurrentSite(now); return st.site(s.id);
  }
  // Moves the person's machines out of the sample, each with its own history, spots, photos and recordings (those are kept by machine),
  // and the route runs they were walked on. Returns their names.
  function moveMine(st) {
    const from = st.site(SITE_ID), list = notOurs(from); if (!list.length) return [];
    const to = myPlace(st), ids = new Set(list.map(m => m.id));
    list.forEach(m => { delete m.map; });   // its place on the sample drawing means nothing anywhere else
    const runs = (Array.isArray(from.routes) ? from.routes : []).filter(r => r && !r.demo && Array.isArray(r.items) && r.items.some(i => i && ids.has(i.machineId)))
      .map(r => Object.assign({}, r, { items: r.items.filter(i => i && ids.has(i.machineId)) }));
    if (runs.length) to.routes = (Array.isArray(to.routes) ? to.routes : []).concat(runs);
    list.forEach(m => st.moveMachine(m.id, to.id));
    return list.map(m => m.name || 'Machine');
  }
  function mine() {
    const st = S(), s = st && st.site(SITE_ID); if (!s) return { machines: [], readings: 0 };
    const own = m => (m.log || []).filter(e => e && e.tool === 'vib' && !e.fixed && e.t > s.created && !(e.data && (e.data.summary || e.data.sample))).length;
    return { machines: notOurs(s).map(m => m.name || 'Machine'), readings: s.machines.filter(m => m && m.demo).reduce((n, m) => n + own(m), 0) };
  }

  function load(opts) {
    const st = S(); if (!st) return Promise.reject(new Error('AceStore is not loaded.'));
    let s = st.site(SITE_ID);
    if (s) {
      const old = s.demoRev !== REV || Date.now() - (s.created || 0) > FRESH_DAYS * 864e5;
      if (old && !mine().readings) return remove().then(() => load(opts));
      st.setCurrentSite(SITE_ID); return Promise.resolve(s);
    }
    s = st.addSite(buildSite(opts && opts.now));   // addSite keeps every other site and makes this one current
    if (!st.sites().some(x => x.id !== SITE_ID && !x.demo)) myPlace(st);   // there is always a place for the person's own machines
    st.setCurrentSite(SITE_ID);
    return storeMap(s).then(() => storeRecordings(SITE_ID)).then(() => st.site(SITE_ID), () => st.site(SITE_ID));
  }

  function remove() {
    const st = S(); if (!st || !st.site(SITE_ID)) return Promise.resolve(false);
    const recs = sampleRecKeys(st.site(SITE_ID));
    const was = st.currentSite().id, moved = moveMine(st), place = moved.length ? myPlace(st).id : '';
    st.removeSite(SITE_ID);
    if (place && was === SITE_ID) st.setCurrentSite(place);
    // An unnamed site that never got a machine is only in the way once there is a real one.
    const spare = st.sites().find(x => x.id === 'main' && !x.name && !x.machines.length && !x.map && !(x.routes || []).length);
    if (spare && st.sites().length > 1) st.removeSite(spare.id);
    let p = Promise.resolve();
    try { if (st.blobs) p = Promise.all(['map:' + SITE_ID].concat(recs).map(k => Promise.resolve(st.blobs.del(k)).catch(() => {}))); } catch (e) {}
    return p.then(() => true);
  }
  const reset = () => remove().then(() => load());

  root.AceDemo = { SITE_ID, SVG, load, remove, reset, mine, isLoaded, buildSite };
})(typeof self !== 'undefined' ? self : this);
