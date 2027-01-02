/* Nameplate reader and "Add a machine".
 *   AceNameplate.parse(text) -> { maker, model, serial, hp, kw, rpm, volts, amps, hz, phase, frame, enclosure, sf, eff, insulation, duty, code,
 *                                 type, found:[keys], from:{ hp:'kw' } }     a key it can't read for sure is null, never a guess
 *     volts and amps are numbers, or text like '230/460' when the plate carries more than one.
 *     xp is true for an explosion-proof (hazardous location) motor.
 *     from.hp === 'kw' means the plate only had kW and the HP was worked out from it.
 *   AceNameplate.addSheet({ siteId, onDone(machine), like:machineId })        add a machine in a few taps
 *   AceNameplate.fields  the plate fields in the order people read them: [key, label, input mode]
 *   AceNameplate.fieldValue(key, text) -> what to store on the machine for that field
 * How the reader works: scanned text comes back with broken lines, whole columns of labels followed by whole columns of numbers, or numbers on
 * either side of their label. Every line is cut into labels and the text between them; each field knows what a believable value looks like;
 * the reading direction that makes the most sense for the whole line wins. */
(function () {
  'use strict';
  // ---------- makers people have on their floor ----------
  const MAKERS = ['Allis-Chalmers|ALLIS[ \\-]*CHALMERS', 'Baldor-Reliance|BALDOR[ .\\-]*RELIANCE', 'Baldor|BALDOR', 'Reliance Electric|RELIANCE', 'US Motors|U\\.? ?S\\.? (?:ELECTRICAL )?MOTORS?|NIDEC', 'WEG|WEG', 'ABB|ABB', 'Siemens|SIEMENS(?:[ \\-]ALLIS)?', 'Marathon|MARATHON', 'Leeson|LEESON',
    'TECO-Westinghouse|TECO[ \\-]*WESTINGHOUSE|TECO', 'Westinghouse|WESTINGHOUSE', 'Toshiba|TOSHIBA', 'GE|GENERAL ELECTRIC|GE MOTORS|GE INDUSTRIAL', 'Lincoln|LINCOLN(?: ELECTRIC| MOTORS)', 'Worldwide Electric|WORLD ?WIDE ELECTRIC', 'Hyundai|HYUNDAI', 'Century|CENTURY', 'A.O. Smith|A\\.? ?O\\.? SMITH',
    'Emerson|EMERSON', 'Franklin Electric|FRANKLIN ELECTRIC', 'Techtop|TECHTOP', 'North American Electric|NORTH AMERICAN ELECTRIC', 'Lafert|LAFERT', 'Brook Crompton|BROOK(?: CROMPTON| HANSEN)', 'Elektrim|ELEKTRIM', 'Sterling Electric|STERLING ELECTRIC', 'MagneTek|MAGNETEK', 'Louis Allis|LOUIS ALLIS', 'Mitsubishi|MITSUBISHI', 'Hitachi|HITACHI', 'Yaskawa|YASKAWA', 'Dayton|DAYTON',
    'Goulds|GOULDS', 'Grundfos|GRUNDFOS', 'Bell & Gossett|BELL ?(?:&|AND) ?GOSSETT|B ?& ?G', 'Flowserve|FLOWSERVE|DURCO', 'PACO|PACO', 'Peerless|PEERLESS', 'Armstrong|ARMSTRONG', 'Taco|TACO', 'Aurora|AURORA', 'Berkeley|BERKELEY', 'Cornell|CORNELL', 'Gorman-Rupp|GORMAN[ \\-]*RUPP', 'Flygt|FLYGT', 'Ebara|EBARA', 'KSB|KSB', 'Sulzer|SULZER', 'Viking|VIKING', 'Waukesha|WAUKESHA', 'Fristam|FRISTAM', 'Alfa Laval|ALFA[ \\-]?LAVAL', 'Moyno|MOYNO', 'Seepex|SEEPEX', 'Netzsch|NETZSCH', 'Myers|MYERS', 'Zoeller|ZOELLER', 'Wilo|WILO', 'Fairbanks|FAIRBANKS', 'Tsurumi|TSURUMI', 'Ampco|AMPCO', 'Wilden|WILDEN', 'Xylem|XYLEM',
    'Ingersoll Rand|INGERSOLL[ \\-]*RAND', 'Atlas Copco|ATLAS COPCO', 'Kaeser|KAESER', 'Sullair|SULLAIR', 'Gardner Denver|GARDNER[ \\-]*DENVER', 'Quincy|QUINCY', 'Vilter|VILTER', 'Frick|FRICK', 'Mycom|MYCOM', 'Copeland|COPELAND', 'Bitzer|BITZER', 'Trane|TRANE', 'Carrier|CARRIER',
    'New York Blower|NEW YORK BLOWER', 'Twin City Fan|TWIN CITY FAN', 'Greenheck|GREENHECK', 'Cincinnati Fan|CINCINNATI FAN', 'Chicago Blower|CHICAGO BLOWER', 'Howden|HOWDEN',
    'SEW-Eurodrive|SEW[ \\-]*EURODRIVE', 'Nord|NORD(?: GEAR| DRIVESYSTEMS)', 'Falk|FALK', 'Dodge|DODGE', 'Rexnord|REXNORD', 'Boston Gear|BOSTON GEAR', 'Bonfiglioli|BONFIGLIOLI', 'Sumitomo|SUMITOMO', 'Browning|BROWNING']
    .map(s => { const i = s.indexOf('|'); return [s.slice(0, i), new RegExp('(^|[^A-Z0-9])(?:' + s.slice(i + 1) + ')(?![A-Z0-9])')]; });

  // ---------- labels. '-' fields are read so their numbers don't end up somewhere else, then dropped ----------
  const LABELS = [
    ['-', 'SERVICE FACTOR AMPS?|S ?F AMPS?|SFA|S ?F ?A|NO LOAD AMPS?|N ?L AMPS?|LOCKED ROTOR AMPS?|LOCKED ROTOR|LRA|MAX(?:IMUM)? AMPS|HEATER AMPS|MAX(?:IMUM)?\\.?(?: SAFE)? ?(?:RPM|SPEED|KVAR|AMB(?:IENT)?|TEMP|CASE PRESS(?:URE)?|WP|WORKING PRESS(?:URE)?|PRESS(?:URE)?)|OUTPUT (?:RPM|SPEED)|RPM OUT(?:PUT)?|OVERSPEED|MIN(?:IMUM)? RPM'],
    ['-', '(?:GUARANTEED|GUAR\\.?|MIN(?:IMUM)?) EFF(?:ICIENCY)?|3/4 LOAD EFF|1/2 LOAD EFF|POWER FACTOR|P ?F|COS ?(?:PHI|Φ|φ|Ф)|KVAR|IE[ \\-]?(?:CL(?:ASS)?|CODE)'],
    ['-', 'NEMA DESIGN|DESIGN|DES|AMBIENT TEMP(?:ERATURE)?|AMBIENT|AMB|TEMP(?:ERATURE)? RISE|RISE|TEMP CODE|T ?CODE|DATE CODE|MF[GR] CODE|MFG DATE|DATE(?: OF MFG)?|YEAR|C ?C ?NO|CC|ROTOR|THERMALLY PROTECTED|THERMAL PROTECT(?:OR|ION)'],
    ['-', '(?:DRIVE|OPP(?:OSITE)?(?: DRIVE)?|DE|ODE|NDE|D ?E|O ?D ?E|SHAFT|PULLEY|FRONT|REAR|EXT|LOWER|UPPER)?[ .]*END? ?(?:BEARING|BRG)S?|(?:DE|ODE|NDE|OPP|SHAFT|PULLEY) (?:BEARING|BRG)S?|BEARINGS?|BRGS?|DE|ODE|NDE|LUB(?:E|RICANT|RICATION)?|GREASE'],
    ['-', 'GPM|CAPACITY|FLOW|T ?D ?H|TOTAL HEAD|HEAD(?: FT)?|FT|FEET|IMP(?:ELLER)?\\.? ?(?:DIA(?:METER)?)?|SIZE|STAGES?|PSIG?|DISCHARGE PRESS(?:URE)?|CFM|A?CFM|S ?P|RATIO|TORQUE|SPEC(?:IFICATION)?(?: NO)?|WEIGHT|WT|LBS?|KG|P/?N|PART NO|ORDER NO|P\\.? ?O\\.? NO|STYLE|SHIP|CONN(?:ECTION)?S?|WIRING|DIAGRAM|ROTATION|ENG(?:INEERING)? NO|CERT(?:IFICATION)?|PLANT|NEMA'],
    ['sf', 'SERVICE FACTOR|SER(?:V|VICE)?\\.? ?F(?:ACTOR)?|SVC FACTOR|S ?F|S/F'],
    ['serial', 'SERIAL ?(?:NUMBER|NUM|NO|NR|#)?|SER ?(?:NUMBER|NO|NR|#)|SER|S/N|S ?N|N[O°] ?(?:DE )?SERIE|SERIE|(?:ID|IDENTIFICATION) ?(?:NUMBER|NO|#)|I/D NO|MOTOR (?:NO|NR|#)'],
    ['model', 'MODEL ?(?:NUMBER|NUM|NO|NR|#)?|MOD ?(?:NO|#)|MOD|MDL ?(?:NO|#)?|M/N|MODELO'],
    ['cat', 'CATALOG(?:UE)? ?(?:NUMBER|NO|#)?|CAT ?(?:NUMBER|NO|#)|CAT|C/N'],
    ['hp', 'RATED HP|HORSE ?POWER|BHP|HP|H P'],
    ['kw', 'KILOWATTS?|KW|K W'],
    ['rpm', 'FULL LOAD (?:RPM|SPEED)|F ?L ?(?:RPM|SPEED)|RATED (?:RPM|SPEED)|RPM|R P M|R/MIN|REV/MIN|T/MIN|U/MIN|1/MIN|MIN-1|MIN -1|SPEED'],
    ['volts', 'RATED VOLT(?:S|AGE)|VOLTAGE|VOLTS?|VAC|VDC|V'],
    ['amps', 'FULL LOAD AMP(?:S|ERES)?|FULL LOAD CURRENT|RATED (?:AMPS|CURRENT)|F ?L ?A(?:MPS?)?|FL AMPS?|AMPERES?|AMPERAGE|AMPS?|CURRENT|A'],
    ['hz', 'HERTZ|HZ|FREQ(?:UENCY)?|CYCLES?|CYC|CY'],
    ['phase', 'PHASES?|PH|Ø|FASES?'],
    ['frame', 'FRAME ?(?:SIZE|NO)?|FRM|FR'],
    ['enclosure', 'ENCLOSURE|ENCL|ENC'],
    ['eff', '(?:NEMA )?NOM(?:INAL)?\\.? EFF(?:ICIENCY)?|FULL LOAD EFF(?:ICIENCY)?|F ?L ?EFF(?:ICIENCY)?|EFF(?:ICIENCY)?'],
    ['insulation', 'INSULATION ?(?:SYSTEM)? ?(?:CLASS|CL)?|INSUL ?(?:CLASS|CL)?|INS ?(?:SYS)? ?(?:CLASS|CL)?|ISOL ?(?:CLASS|CL)?|I CL|IN CL|THERMAL CLASS|TH ?\\.?CL'],
    ['duty', 'TIME RATING|DUTY(?: CYCLE)?|TIME'],
    ['code', 'KVA[ \\-]CODE|CODE LETTER|LR KVA|KVA|CODE'],
    ['typ', 'PUMP TYPE|TYPE|TYP|TIPO']
  ];
  const ANY = new RegExp('(^|[^A-Z0-9/\\-])(' + LABELS.map(l => '(' + l[1] + ')').join('|') + ')(?![A-Z0-9])', 'g');
  // each label's own capture groups are all non-capturing, so group k+3 is label k
  const KEY = LABELS.map(l => l[0]);

  // ---------- believable values ----------
  const HPS = [0.05, 0.08, 0.1, 0.12, 0.125, 0.17, 0.25, 0.33, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 5.5, 7.5, 10, 12.5, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 175, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 3000, 3500, 4000, 4500, 5000];
  const VOLT = [90, 100, 110, 115, 120, 127, 180, 190, 200, 208, 220, 230, 240, 277, 380, 400, 415, 440, 460, 480, 500, 525, 550, 575, 600, 660, 690, 2300, 2400, 3300, 4000, 4160, 6600, 6900, 11000, 13200, 13800];
  const SYNC = [3600, 1800, 1200, 900, 720, 600, 514, 450, 400, 360, 3000, 1500, 1000, 750, 500];
  const FRAMES = /^(?:42|48|56|66|14[0-9]|16[0-9]|18[24]|21[35]|25[46]|28[46]|32[46]|36[45]|40[45]|44[4579]|50[0-9]{1,2}|58[0-9]{1,2}|68[0-9]{1,2})(?:$|[A-Z])/;
  const IEC = /^(?:IEC)?(?:63|71|80|90|100|112|132|160|180|200|225|250|280|315|355|400|450)(?:[SML][A-Z]?)(?:[\-\/]?\d)?$/;
  const NUMISH = /^[\dOIL.,/\-]+$/;
  const deO = s => s.replace(/O/g, '0').replace(/[IL]/g, '1');
  function one(s, thousands) {           // '1,780' -> 1780 when thousands fit the field, '62,5' -> 62.5
    s = String(s).replace(/^[.,\-]+(?=\d*$)|[.,\-]+$/g, m => /^\./.test(m) && m.length === 1 && s[0] === '.' ? '.' : '');
    if (/^\d{1,3},\d{3}$/.test(s)) s = thousands ? s.replace(',', '') : s.replace(',', '.'); else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    return /^(?:\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
  }
  const words = s => String(s).split(/\s+/).filter(Boolean);
  const pack = l => (l.length === 1 ? l[0] : l.join('/'));
  // Take the value for a field from the start (dir 1) or the end (dir -1) of a piece of text. Returns { v, score, used } (used = number of words) or null.
  function take(k, text, dir) {
    let w = words(text); const strip = x => x.replace(/^[:;=#|~_*"'()\[\]]+|[:;=|~_*"'()\[\]]+$/g, '');
    w = w.map(strip); let skip = 0; while (w.length && !w[dir > 0 ? 0 : w.length - 1]) { dir > 0 ? w.shift() : w.pop(); skip++; }
    if (dir > 0 && /^(NO|IS|#|\.|-|NR)\.?$/.test(w[0] || '') && w.length > 1) { w.shift(); skip++; }
    if (!w.length) return null; const at = i => (dir > 0 ? w[i] : w[w.length - 1 - i]) || '', ok = (v, score, used) => ({ v, score, used: used + skip });
    const x = at(0), y = at(1), n = NUMISH.test(x) && /\d/.test(x) ? deO(x) : null;
    switch (k) {
      case 'hp': {
        const frac = s => { const m = /^(\d{1,2})\/(\d{1,2})$/.exec(s || ''); return m && +m[1] < +m[2] && [2, 3, 4, 6, 8, 10, 12, 15, 20].includes(+m[2]) ? m[1] / m[2] : null; };
        const mixed = n && /^(\d{1,2})-(\d)\/(\d)$/.exec(n); if (mixed && frac(mixed[2] + '/' + mixed[3])) return ok(+mixed[1] + mixed[2] / mixed[3], 2, 1);
        const a = dir > 0 ? x : y, b = dir > 0 ? y : x;
        if (/^\d{1,2}$/.test(a) && frac(b) != null) return ok(+a + frac(b), 2, 2);
        if (frac(n) != null) return ok(Math.round(frac(n) * 1000) / 1000, 2, 1);
        const v = n && one(n, true); if (v == null || !(v > 0) || v > 20000) return null; const std = HPS.some(h => Math.abs(h - v) <= h * 0.011); return std ? ok(v, 2, 1) : v < 400 ? ok(v, 1, 1) : null;
      }
      case 'kw': { const v = n && one(n, true); return v > 0 && v < 20000 ? ok(v, v < 700 ? 2 : 1, 1) : null; }
      case 'rpm': {
        const list = n && n.split(/[\/\-]/).map(s => one(s, true)); if (!list || !list.length || list.some(v => v == null || v < 300 || v > 7500)) return null;
        if (list.length > 1) return ok({ many: list }, 1, 1); const v = list[0]; return ok(v, SYNC.some(s => v <= s && v >= s * 0.93) || v >= 3400 && v <= 3600 ? 2 : 1, 1);
      }
      case 'volts': {
        let list = n && n.split(/[\/\-]/).map(s => one(s, true)), used = 1; if (!list) { const m = /^(\d{2,5})(?:Y{1,2}|D|[ΔΥ])?(?:\/(\d{2,5})(?:Y{1,2}|D|[ΔΥ])?)?$/.exec(x); if (!m) return null; return take(k, m[2] ? m[1] + '/' + m[2] : m[1], 1) && ok(m[2] ? m[1] + '/' + m[2] : +m[1], 2, 1); }
        if (list.some(v => v == null || v < 12 || v > 15000)) return null;
        if (list.length === 1) { const z = NUMISH.test(y) ? one(deO(y), true) : null, lo = dir > 0 ? list[0] : z, hi = dir > 0 ? z : list[0]; if (lo && hi === 2 * lo && VOLT.includes(lo)) return ok(lo + '/' + hi, 2, 2); const v = list[0]; return ok(v, VOLT.includes(v) ? 2 : v < 100 || v % 5 ? 0.5 : 1, used); }
        return list.some(v => VOLT.includes(v)) ? ok(deO(x).replace(/,/g, ''), 2, 1) : null;
      }
      case 'amps': {
        const list = n && n.split(/[\/\-]/).map(s => one(s, false)); if (!list || list.some(v => v == null || !(v > 0) || v > 3000) || Math.max(...list) > 4.2 * Math.min(...list)) return null;
        if (list.length === 2 && Math.abs(list[0] / list[1] - 2) < 0.06) return ok(n.replace(/,/g, '.'), 1.5, 1);
        if (list.length === 1) { const z = NUMISH.test(y) ? one(deO(y), false) : null, hi = dir > 0 ? list[0] : z, lo = dir > 0 ? z : list[0]; if (z && hi && lo && Math.abs(hi / lo - 2) < 0.06) return ok(hi + '/' + lo, 1.5, 2); }
        return list.length > 4 ? null : ok(list.length === 1 ? list[0] : n.replace(/,/g, '.'), 1, 1);
      }
      case 'hz': return /^[56]0$/.test(n || '') ? ok(+n, 2, 1) : /^(?:50\/60|60\/50|50-60)$/.test(n || '') ? ok(n.replace('-', '/'), 2, 1) : null;
      case 'phase': return /^[13]$/.test(x) ? ok(+x, 2, 1) : /^(THREE|TRI)$/.test(x) ? ok(3, 2, 1) : /^SINGLE$/.test(x) ? ok(1, 2, 1) : null;
      case 'sf': { const v = n && one(n, false); return v >= 1 && v <= 1.6 ? ok(v, /[.,]/.test(n) ? 2 : 0.5, 1) : null; }
      case 'eff': { const v = one(x.replace(/^IE\d[\-:]?/, '').replace(/%$/, ''), false); return v >= 50 && v < 100 ? ok(v, /[.,]/.test(x) ? 2 : 1, 1) : null; }
      case 'frame': {
        const j = x + (/^(?:TS?C?|TSC?|TC|TCZ|JMV?|JPV?|HP|VP|U|Z|T|C|S|[SML][A-Z]?(?:-?\d)?)$/.test(y) && dir > 0 ? y : ''), two = j !== x, f = (two ? j : x).replace(/^IEC-?/, '');
        const back = dir < 0 && /^[A-Z]{1,3}$/.test(x) && /^\d{2,4}$/.test(y) ? y + x : ''; const t = back || f; const u = back || two ? 2 : 1;
        if (FRAMES.test(t) && /^\d{2,4}[A-Z]{0,5}\d?$/.test(t)) return ok(t, /[A-Z]/.test(t) ? 2 : 1, u); if (IEC.test(t)) return ok(t, 2, u); if (dir > 0 && /^\d{3}\/\d[A-Z]{0,3}$/.test(x) && FRAMES.test(x.replace(/\/.*/, ''))) return ok(x, 2, 1); if (two && (FRAMES.test(x) || IEC.test(x))) return ok(x, 1, 1);
        if (/^(?:IEC)?(?:63|71|80|90|100|112|132|160|180|200|225|250|280|315|355|400)$/.test(x)) return ok(x, 1, 1);
        return dir > 0 && /^[A-Z]{0,2}\d{2,4}[A-Z]{0,5}(?:-\d{1,2})?$/.test(x) && /[A-Z]/.test(x) ? ok(x, 1, 1) : null;
      }
      case 'enclosure': { const j = dir > 0 ? w.join(' ') : w.join(' '), e = encl(j); return e ? ok(e, 2, w.length) : null; }
      case 'insulation': { const i = /^(CLASS|CL)$/.test(x) ? 1 : 0, c = at(i); return /^[ABEFH]$/.test(c) || (dir > 0 && /^[BFH]\d$/.test(c)) ? ok(c[0], 2, i + 1) : null; }
      case 'duty': return /^(CONT|CONTINUOUS|CONTIN)$/.test(x) ? ok('Continuous', 2, 1) : /^S[1-9]$/.test(x) ? ok(x, 2, 1) : /^(INT|INTER|INTERMITTENT)$/.test(x) ? ok('Intermittent', 2, 1) : /^\d{1,2}$/.test(x) && /^MIN/.test(y) ? ok(x + ' min', 2, 2) : /^\d{1,2}MIN$/.test(x) ? ok(parseInt(x, 10) + ' min', 2, 1) : null;
      case 'code': return /^[A-HJ-NPR-V]$/.test(x) ? ok(x, 1.5, 1) : null;
      case 'model': case 'cat': case 'typ': case 'serial': {
        if (dir < 0) return null; const out = []; const max = k === 'serial' ? 3 : 4;
        for (const p of w) { if (out.length >= max || !/^[A-Z0-9][A-Z0-9.\-/_+*]*$/.test(p)) break; if (k === 'serial' && out.length && !/\d/.test(p)) break; out.push(p); }
        while (out.length > 1 && !/\d/.test(out[out.length - 1]) && out[out.length - 1].length > 3) out.pop();
        const v = out.join(' ').replace(/[.\-/]+$/, ''); if (!/\d/.test(v) || v.length < (k === 'typ' ? 3 : 2) || v.length > 40) return null; return ok(v, k === 'typ' ? 0.6 : 1, out.length);
      }
    }
    return null;
  }
  const encl = s => { const m = /(?:^|[^A-Z0-9])(TEFC|TENV|TEBC|TEAO|TEXP|TEWAC|TEAAC|ODP|DPFG|DP|WP ?I{1,2}|WP ?[12]|XPFC|XPNV|XP|IP ?\d{2}|(?:OPEN )?DRIP ?-?PROOF|OPEN|EXPLOSION ?-?PROOF)(?![A-Z0-9])/.exec(s); if (!m) return null; const e = m[1]; if (/DRIP/.test(e) || e === 'DP') return 'ODP'; if (/EXPLOSION/.test(e)) return 'XP'; if (/^WP/.test(e)) return 'WP' + (/II|2/.test(e) ? 'II' : 'I'); return e.replace(/^IP (\d)/, 'IP$1'); };
  const ENC_WORD = /(?:^|[^A-Z0-9])(TEFC|TENV|TEBC|TEAO|TEXP|TEWAC|TEAAC|ODP|DPFG|WP ?I{1,2}|XPFC|XPNV|IP ?[2-6]\d|(?:OPEN )?DRIP ?-?PROOF|EXPLOSION ?-?PROOF)(?![A-Z0-9])/;

  // ---------- tidy the scan ----------
  function tidy(text) {
    let s = String(text == null ? '' : text).slice(0, 6000).toUpperCase().replace(/\r\n?/g, '\n').replace(/[‐-―−]/g, '-').replace(/[⁄∕]/g, '/').replace(/[“”]/g, '"').replace(/[‘’´`]/g, "'").replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4').replace(/[ \t\u00a0]+/g, ' ')
      .replace(/MIN(?:⁻¹|\^-1|-¹)/g, 'MIN-1').replace(/[⌀ⲪΦφ](?=\s|$)(?!\s*0?[.,]\d)/g, m => m === 'Φ' || m === 'φ' ? m : 'Ø');
    s = s.replace(/\b([A-Z])\.\s?(?=(?:[A-Z]\.\s?)*[A-Z]\b(?:\.|\s|:|$))/g, (m, a) => a).replace(/\b(HP|KW|RPM|SF|FLA|PH|HZ|VOLTS?|AMPS?|FR|FRM|INS|CL|ENCL|EFF|NOM|SER|MOD|CAT|NO|ENC|INSUL|DES|MFG|MAX|GUAR|CONT|MIN|V|A)\./g, '$1 ');
    s = s.replace(/\bNEMA-NOM(?:INAL)?-EFF/g, 'NEMA NOM EFF').replace(/\bNOM-EFF/g, 'NOM EFF').replace(/\bF ?\/ ?L\b/g, 'FL').replace(/AMB-(?=CONT)/g, 'AMB ');
    s = s.replace(/\bUSABLE (?:AT|ON|@)[^\n]*/g, ' ');
    s = s.replace(/\bTHREE[ \-]PHASE\b/g, '3 PH').replace(/\b(?:SINGLE|ONE)[ \-]PHASE\b/g, '1 PH').replace(/(^|[^\d.\/])([13]) ?(?:~|∼|Ø)/gm, '$1$2 PH ').replace(/\b([13])[ \-]?(?:PHASE|PH)\b/g, '$1 PH');
    // HP(kW) 25(18.5): one label holding two units
    s = s.replace(/\bHP ?\(KW\)[ :]*([\d.,]+) ?\(([\d.,]+)\)/g, 'HP $1 KW $2').replace(/\bKW ?\(HP\)[ :]*([\d.,]+) ?\(([\d.,]+)\)/g, 'KW $1 HP $2');
    // Many US plates carry a second rating for 50 Hz on one line of its own. Drop it when the plate has a 60 Hz rating too.
    if (/\b(?:HZ|HERTZ|CYCLES?)[ :.\n]*60\b|\b60 ?(?:HZ|HERTZ|CYCLES?)\b/.test(s.replace(/^.*\b50 ?HZ\b.*$/gm, ' '))) s = s.replace(/^.*\b50 ?HZ\b.*\b(?:190\/380|220\/380|380|400|415)(?!\d).*$/gm, ' ');
    // V/PH/HZ 460/3/60, in any order, with or without the label
    s = s.replace(/\b(V(?:OLTS?|AC)?|PH(?:ASE)?|HZ|HERTZ) ?[\/\-] ?(V(?:OLTS?|AC)?|PH(?:ASE)?|HZ|HERTZ) ?[\/\-] ?(V(?:OLTS?|AC)?|PH(?:ASE)?|HZ|HERTZ) ?:?\s*(\d+) ?[\/\-] ?(\d+) ?[\/\-] ?(\d+)\b/g, (m, a, b, c, x, y, z) => `\n${a} ${x}\n${b} ${y}\n${c} ${z}\n`)
      .replace(/(^|[^\d\/.\-])(\d{3}(?:[\/\-]\d{3})?) ?\/ ?([13]) ?\/ ?([56]0)(?![\d\/])/gm, '$1\nVOLTS $2\nPH $3\nHZ $4\n').replace(/(^|[^\d\/.\-])(\d{3}) ?\/ ?([56]0) ?\/ ?([13])(?![\d\/.])/gm, '$1\nVOLTS $2\nHZ $3\nPH $4\n');
    s = s.replace(/(\d) ?\/ ?(?=\d)/g, '$1/').replace(/(\d) - (?=\d)/g, '$1-').replace(/(\d) \.(?=\d)/g, '$1.');
    s = s.split('\n').map(line => {      // 460V/3PH/60HZ and 75HP: put a space between a number and its unit, but leave serials and models alone
      if (/(^|[^A-Z])(S ?\/ ?N|SER|SERIAL|MODEL|MOD|CAT|TYPE|ID)\b/.test(line) && !/\d(HP|KW|RPM|HZ)\b/.test(line)) return line;
      return line.replace(/(^|[\s:;,(\/])([\dOIL][\dOIL.,\/\-]*?)(HP|KW|RPM|R\/MIN|MIN-1|HZ|PH|VAC|VDC|VOLTS?|V|AMPS?|A)(?![A-Z0-9])\/?/g, (m, p, n, u) => (/\d/.test(n) && !/^[OIL]|^0\d/.test(n) ? (p === '/' ? ' ' : p) + n + ' ' + u + ' ' : m));
    }).join('\n');
    return s;
  }

  // One line -> { labels:[key], gaps:[text before the first label, between, ..., after the last] }
  function cut(line) {
    const labels = [], gaps = []; let from = 0, m; ANY.lastIndex = 0;
    while ((m = ANY.exec(line))) {
      const start = m.index + m[1].length, end = start + m[2].length; let k = '-'; for (let i = 0; i < KEY.length; i++) if (m[i + 3] != null) { k = KEY[i]; break; }
      const word = m[2], before = line.slice(from, start), after = line.slice(end);
      const near = /^[\s:.=#]*[\dOIL]*\d/.test(after) || /\d[\s]*$/.test(before);
      const inId = labels.length && /^(serial|model|cat|typ)$/.test(labels[labels.length - 1]) && !/\d\s*$/.test(before);
      const alone = !line.replace(ANY_LOOSE, '').replace(/[^A-Z0-9]/g, '');
      // single letters and short words only count as labels next to a number, or on a line that is all labels
      if ((/^(V|A|FT|CC|DE|NEMA|PLANT|SHIP|TIME|YEAR|CY|S ?P)$/.test(word) && !alone && (!near || inId)) || (inId && /^(DE|FT|A|V|CC|PF|SN|SF|FR|S ?P)$/.test(word))) { ANY.lastIndex = end; continue; }
      gaps.push(before); labels.push(k); from = end; ANY.lastIndex = end;
    }
    gaps.push(line.slice(from)); return { labels, gaps };
  }
  const ANY_LOOSE = new RegExp('(?:' + LABELS.map(l => l[1]).join('|') + ')(?![A-Z0-9])', 'g');
  const bare = s => !String(s).replace(/[^A-Z0-9]/g, '');

  function parse(text) {
    const out = { maker: null, model: null, serial: null, hp: null, kw: null, rpm: null, volts: null, amps: null, hz: null, phase: null, frame: null, enclosure: null, sf: null, eff: null, insulation: null, duty: null, code: null, type: null };
    const T0 = tidy(text), lines = T0.split('\n').map(x => x.trim()).filter(x => /[A-Z0-9]/.test(x)).slice(0, 200), got = {};
    const put = (k, r) => { if (!r || k === '-') return; (got[k] = got[k] || []).push(r); };
    const L = lines.map(l => Object.assign(cut(l), { line: l }));
    L.forEach(x => { x.only = x.labels.length > 0 && x.gaps.every(bare); x.plain = !x.labels.length; });

    // lines that carry both labels and values
    L.forEach((x, li) => {
      if (x.only || x.plain) return; const n = x.labels.length;
      const read = dir => { const r = [], left = x.gaps.slice(); let score = 0; for (let i = 0; i < n; i++) { const g = dir > 0 ? i + 1 : i, k = x.labels[i]; const v = k === '-' ? null : take(k, left[g], dir); r.push(v ? Object.assign(v, { g }) : null); if (v) { score += v.score; } } return { r, score }; };
      const a = read(1), b = read(-1), dir = a.score === b.score ? (bare(x.gaps[0]) ? 1 : -1) : a.score > b.score ? 1 : -1, best = dir > 0 ? a : b, left = x.gaps.slice();
      const eat = (g, used, d) => { const w = words(left[g]); left[g] = (d > 0 ? w.slice(used) : w.slice(0, w.length - used)).join(' '); };
      // the numbers a dropped label owns are not up for grabs
      x.labels.forEach((k, i) => { if (k === '-') { const g = dir > 0 ? i + 1 : i, w = words(left[g]); const j = dir > 0 ? 0 : w.length - 1; if (w.length && /\d/.test(w[j])) eat(g, 1, dir); } });
      best.r.forEach((v, i) => { if (v) { put(x.labels[i], v); eat(v.g, v.used, dir); } });
      best.r.forEach((v, i) => { if (v || x.labels[i] === '-') return; const g = dir > 0 ? i : i + 1, id = /^(model|cat|serial|typ|frame)$/.test(x.labels[i]);
        const o = (id && dir < 0) || (!id && x.gaps.length > 1) ? take(x.labels[i], left[g], -dir) : null; if (o && (id || o.score >= 2 || words(left[g]).length === o.used)) { put(x.labels[i], o); eat(g, o.used, -dir); return; }
        // the value wrapped to the next line
        if (i === n - 1 && bare(x.gaps[n]) && L[li + 1] && L[li + 1].plain && !L[li + 1].used) { const q = take(x.labels[i], L[li + 1].line, 1); if (q) { put(x.labels[i], q); L[li + 1].used = true; } } });
    });

    // blocks: label-only lines and value-only lines
    for (let i = 0; i < L.length; i++) {
      if (!L[i].only || L[i].used) continue;
      let j = i; const labs = []; while (j < L.length && L[j].only) { labs.push(...L[j].labels); j++; }
      const vals = []; let e = j; while (e < L.length && L[e].plain && !L[e].used) { vals.push(L[e].line); e++; }
      const cells = v => { const w = words(v); return w.length === labs.length ? w : w.filter(c => !/^(?:[DY]|YY|Δ|Υ|-)$/.test(c)); }, rowsOf = v => cells(v).length;
      if (labs.length === 1) {           // label, value, label, value ... or value, label, value, label
        const run = []; let p = i; while (p < L.length && L[p].only && L[p].labels.length === 1) { run.push(p); if (L[p + 1] && L[p + 1].plain && L[p + 2] && L[p + 2].only && L[p + 2].labels.length === 1) p += 2; else break; }
        const at = q => (L[q] && L[q].plain && !L[q].used ? L[q].line : ''), side = d => run.map(q => (L[q].labels[0] === '-' ? null : take(L[q].labels[0], at(q + d), 1)));
        const a = side(1), b = side(-1), sum = r => r.reduce((t, v) => t + (v ? v.score : 0), 0), best = sum(b) > sum(a) ? b : a, d = best === a ? 1 : -1;
        run.forEach((q, z) => { L[q].used = true; if (best[z]) { put(L[q].labels[0], best[z]); L[q + d].used = true; } }); i = run[run.length - 1]; continue;
      }
      if (!vals.length) { i = j - 1; continue; }
      const rows = vals.filter(v => rowsOf(v) === labs.length), flat = vals.length >= labs.length && !rows.length;
      if (rows.length) {                 // a header row over one or more rows of numbers
        const read = rows.map(v => { const w = cells(v); return labs.map((k, z) => (k === '-' ? null : take(k, w[z], 1))); }), hzAt = labs.indexOf('hz'); let use = read;
        if (read.length > 1 && hzAt >= 0) { const us = read.filter(r => r[hzAt] && r[hzAt].v === 60); if (us.length) use = us; }
        use.forEach(r => r.forEach((v, z) => put(labs[z], v)));
      } else {
        const straight = flat && vals.length === labs.length ? labs.map((k, z) => (k === '-' ? { score: 0 } : take(k, vals[z], 1))) : null;
        if (straight && straight.every(Boolean)) straight.forEach((v, z) => { if (labs[z] !== '-') put(labs[z], v); });
        else { const pool = flat ? vals : vals.flatMap(words); labs.forEach(k => { if (k === '-' || /^(serial|model|cat|typ|amps|code)$/.test(k)) return; const fit = pool.map(v => take(k, v, 1)).filter(v => v && v.score >= 2); if (fit.length === 1) put(k, fit[0]); }); }   // out of step: only keep what can't be anything else
      }
      i = j - 1;
    }

    // ---------- settle each field ----------
    const same = (a, b) => String(a) === String(b);
    const pick = k => { const g = (got[k] || []).slice().sort((a, b) => b.score - a.score); if (!g.length) return null; const top = g.filter(x => x.score === g[0].score); return top.every(x => same(x.v, top[0].v)) ? top[0].v : undefined; };   // two equally good, different answers: leave it for a person
    ['serial', 'hp', 'kw', 'rpm', 'volts', 'amps', 'hz', 'phase', 'frame', 'enclosure', 'sf', 'eff', 'insulation', 'duty', 'code'].forEach(k => { const v = pick(k); if (v != null) out[k] = v; });
    if (out.rpm && out.rpm.many) { const z = String(out.hz || '').split('/').indexOf('60'); out.rpm = z >= 0 && String(out.hz).includes('/') && out.rpm.many.length === 2 ? out.rpm.many[z] : null; }
    const first = k => { const g = got[k]; return g && g.length ? g[0].v : null; };
    out.model = first('model') || first('cat') || (first('typ') && !encl(first('typ')) ? first('typ') : null);
    if (out.model && out.serial && out.model === out.serial) out.serial = null;
    if (out.volts == null && !got.volts) { const m = /(?:^|\s)((?:208-)?230\/460|460|230\/460|115\/230|208-230\/460)(?:\s|$)/m.exec(lines.filter((l, i) => L[i].plain && !L[i].used).join('\n')); if (m && /\//.test(m[1])) out.volts = m[1]; }
    if (!out.enclosure) { const m = ENC_WORD.exec(' ' + T0.replace(/\n/g, ' ')); if (m) out.enclosure = encl(m[0]); }
    if (!out.insulation) { const m = /\b(?:CLASS|CL) ?([ABFH]) (?:INSULATION|INSUL|INS)\b/.exec(T0) || /\b(?:INSULATION|INSUL|INS)[ .:]*(?:CLASS|CL)?[ .:]*([ABFH])(?![A-Z0-9])/.exec(T0); if (m) out.insulation = m[1]; }
    if (!out.insulation) { const m = T0.match(/(?:^|[^A-Z0-9])(?:[A-Z]+ )?CLASS [ABFH](?![A-Z0-9])(?! ?(?:RISE|TEMP))/g) || [], c = m.filter(x => !/RISE|TEMP|DESIGN|NEMA/.test(x)).map(x => x.slice(-1)); if (c.length && c.every(x => x === c[0])) out.insulation = c[0]; }
    if (!out.duty && /(^|\s)(CONT|CONTINUOUS)(\s|$)/.test(T0)) out.duty = 'Continuous';
    if (!out.frame) { const m = /(?:^|\s)((?:14[35]|18[24]|21[35]|25[46]|28[46]|32[46]|36[45]|40[45]|44[4579])(?:T|TS|TC|TSC|JM|JP|JMV|TCZ|U))(?=\s|$)/.exec(T0); if (m) out.frame = m[1]; }
    if (!out.frame && (out.kw != null || /\bIEC\b/.test(T0))) { const m = /(?:^|\s)(63|71|80|90|100|112|132|160|180|200|225|250|280|315|355) ?([SML][ABCX]?)(?:-\d)?(?=\s|$)/m.exec(T0); if (m) out.frame = m[1] + m[2]; }
    if (!out.model) { const m = /(?:^|\s)(1L[A-Z]\d{4}-[A-Z0-9\-]{4,}|M[23][A-Z]{2}(?= ?\d))/m.exec(T0); if (m) out.model = m[1]; }
    const flatTxt = T0.replace(/\s+/g, ' '); let at = 1e9;
    MAKERS.forEach(([name, re]) => { const m = re.exec(flatTxt); if (!m) return; const p = m.index + m[1].length, rest = flatTxt.slice(m.index + m[0].length); if (/^ ?, ?[A-Z]{2,}/.test(rest)) return; if (p < at) { at = p; out.maker = name; } });
    if (!out.maker) { const m = /(?:MANUFACTURED BY|MFD BY|MADE BY|MFG BY)[ :]+([A-Z][A-Z&.\- ]{2,40}?)(?= \d|\s{2}|,|\n|$)/.exec(T0) || /^([A-Z][A-Z&.\- ]{1,40}(?:PUMPS?|MOTORS?|ELECTRIC|BLOWERS?|FANS?|COMPRESSORS?|MACHINERY|MFG|MANUFACTURING)(?: (?:CO|INC|CORP|COMPANY|LLC|LTD))\.?)$/m.exec(T0); if (m) out.maker = nice(m[1]); }
    const from = {};
    if (out.hp == null && out.kw != null && got.hp === undefined) { out.hp = hpFromKw(out.kw); from.hp = 'kw'; }
    out.type = guessType(T0, out); out.xp = /^XP/.test(out.enclosure || '') || /\bCLASS I{1,3}\b[^\n]{0,20}\b(?:GROUPS?|GR|DIV)\b/.test(T0);
    out.found = Object.keys(out).filter(k => out[k] != null && k !== 'type' && k !== 'xp' && k !== 'found' && !from[k]); out.from = from; return out;
  }
  const nice = s => s.trim().replace(/\s+/g, ' ').split(' ').map(w => (w.length > 3 ? w[0] + w.slice(1).toLowerCase() : /^(AND|OF|CO|INC|LTD)$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join(' ');
  const KWHP = { 0.37: 0.5, 0.55: 0.75, 0.75: 1, 1.1: 1.5, 1.5: 2, 2.2: 3, 3: 4, 3.7: 5, 4: 5.5, 5.5: 7.5, 7.5: 10, 9.3: 12.5, 11: 15, 15: 20, 18.5: 25, 22: 30, 30: 40, 37: 50, 45: 60, 55: 75, 75: 100, 90: 125, 110: 150, 132: 175, 150: 200, 160: 215, 185: 250, 200: 270, 220: 300, 250: 335, 260: 350, 300: 400, 315: 420, 355: 475, 375: 500 };
  const hpFromKw = kw => KWHP[kw] || Number((kw * 1.34102).toPrecision(3));
  // Only the drawings every plant has. Left blank when the plate doesn't say.
  function guessType(t, o) {
    if (/\b(?:AMMONIA|NH ?-?3|R ?-? ?717)\b/.test(t)) { if (/\b(?:COMPRESSORS?|SCREW|BOOSTER)\b/.test(t) || !/\b(?:PUMPS?|FANS?|EVAPORATOR|CONDENSER|VALVE|TANK|RECEIVER)\b/.test(t)) return 'nh3'; }   // never an air compressor
    if (/\b(COMPRESSOR|AIR END|AIREND)\b/.test(t)) return 'comp'; if (/\b(GEAR ?(?:BOX|MOTOR|REDUCER|UNIT|DRIVE)?|REDUCER|SPEED REDUCER)\b/.test(t) && /\b(RATIO|REDUCER|GEAR ?MOTOR|GEAR ?BOX)\b/.test(t)) return 'gear';
    if (/\b(VHS|VERTICAL HOLLOW|HOLLOW SHAFT|TURBINE PUMP|SUBMERSIBLE)\b/.test(t) || /^\d+(?:HP|HPH|VP|LP|TP)$/.test(o.frame || '')) return 'vert_pump';
    if (/J[MP]V?$/.test(o.frame || '') || /CLOSE[ \-]?COUPLED/.test(t)) return 'cc_pump'; if (/\b(PUMPS?|GPM|T ?D ?H|IMPELLER|IMP DIA)\b/.test(t)) return 'frame_pump';
    if (/\b(FANS?|BLOWERS?|CFM)\b/.test(t)) return /\b(BELT|SHEAVE)\b/.test(t) ? 'belt_fan' : /DIRECT DRIVE/.test(t) ? 'dd_fan' : null;
    return (o.hp || o.kw) && (o.frame || o.sf || o.amps || o.rpm) ? 'motor' : null;
  }

  // ================= screens: the nameplate form and the add sheet =================
  const App = window.App, S = window.AceStore, C = window.AceCMMS, UI = window.AceUI;
  const FIELDS = [['maker', 'Maker'], ['model', 'Model'], ['serial', 'Serial number'], ['hp', 'HP', 'decimal'], ['kw', 'kW', 'decimal'], ['rpm', 'RPM', 'numeric'], ['volts', 'Volts'], ['amps', 'Amps at full load'], ['phase', 'Phase', 'numeric'], ['hz', 'Hz', 'numeric'],
    ['frame', 'Frame'], ['enclosure', 'Enclosure'], ['sf', 'Service factor', 'decimal'], ['eff', 'Efficiency %', 'decimal'], ['insulation', 'Insulation class'], ['duty', 'Duty'], ['code', 'Code letter']];
  const FIRST = ['maker', 'model', 'serial', 'hp', 'rpm', 'volts', 'amps', 'frame'];     // the rest sit behind "More from the plate"
  const NUM = ['hp', 'kw', 'rpm', 'phase', 'hz', 'sf', 'eff', 'volts', 'amps'];
  // '460' -> 460, '230/460' stays text, '' -> null
  function fieldValue(k, v) { v = String(v == null ? '' : v).trim(); if (!v) return null; if (NUM.includes(k)) { const n = v.replace(/^(\d{1,3}),(\d{3})$/, '$1$2').replace(/%$/, ''); if (/^\d*\.?\d+$/.test(n)) return Number(n); } return v.slice(0, 80); }
  const api = window.AceNameplate = { parse, fields: FIELDS, fieldValue, addSheet: () => {}, plateSheet: () => {}, types: () => [], typeName: k => k };
  if (!App || !UI) return;
  const { T } = App, esc = S.esc;
  const BASIC = [['motor', 'Motor'], ['frame_pump', 'Frame-mounted pump'], ['cc_pump', 'Close-coupled pump'], ['vert_pump', 'Vertical pump'], ['dd_fan', 'Direct-drive fan'], ['belt_fan', 'Belt-driven fan'], ['gear', 'Gearbox drive'], ['comp', 'Air compressor'], ['nh3', 'Ammonia compressor']];
  const types = api.types = () => (window.AceTypes && Array.isArray(window.AceTypes.list) && window.AceTypes.list.length ? window.AceTypes.list : BASIC.map(([key, name]) => ({ key, name, group: '' })));
  const typeName = api.typeName = k => { const t = types().find(x => x.key === k); if (t) return t.name; try { const n = window.AceTypes && window.AceTypes.name && window.AceTypes.name(k); if (n) return n; } catch (e) {} const b = BASIC.find(x => x[0] === k); return b ? b[1] : 'Machine'; };
  const art = (type, size) => (window.AceArt ? window.AceArt.thumb(type, { size: size || 72 }) : '');
  const CRIT = api.crit = [['A', 'The plant stops', 'We drop everything and fix it.'], ['B', 'We lose some production', 'It hurts, but the rest keeps running.'], ['C', 'We can wait', 'There is time to plan the repair.']];
  const starter = type => { try { const l = window.AceTemplates && window.AceTemplates.starter && window.AceTemplates.starter(type, 'light'); return Array.isArray(l) ? l : []; } catch (e) { console.error(e); return []; } };
  const weekly = l => Math.max(1, Math.round(l.reduce((a, p) => a + (Number(p.minutes) || 10) * 7 / C.everyDays(p.every), 0)));

  App.css('nameplate', `
.npw { display: block; } .npw h3 { font-size: 1.3rem; font-weight: 800; letter-spacing: -.01em; margin: 0 0 4px; } .npw h3:focus { outline: none; } .npw h4 { margin: 18px 0 8px; font-size: 1rem; } .npw .lead { color: var(--muted); margin: 0 0 14px; }
.npw-steps { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; margin: 0 0 16px; } .npw-steps i { height: 6px; border-radius: 3px; background: var(--line-2); } .npw-steps i.on { background: var(--ink); } .npw-steps i.now { background: var(--ink); box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--line-2); }
.npw-types { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
.npw-types button { display: flex; flex-direction: column; align-items: center; justify-content: flex-start; gap: 4px; min-height: 128px; padding: 10px 6px; border-radius: 16px; border: 2px solid transparent; background: linear-gradient(160deg, var(--surface-2), color-mix(in srgb, var(--steel) 9%, var(--surface))); color: var(--ink); font: 700 .88rem/1.2 var(--font); text-align: center; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: transform .12s; }
.npw-types button svg { width: 76px; height: 76px; } .npw-types button:active { transform: scale(.96); } .npw-types button[aria-pressed="true"] { border-color: var(--ink); }
.npw .chips { margin-bottom: 10px; }
.npw-shot { position: relative; margin: 0 0 14px; border-radius: 16px; overflow: hidden; background: var(--steel); } .npw-shot img { display: block; width: 100%; max-height: 46vh; min-height: 120px; object-fit: contain; } .npw-shot .btn { position: absolute; right: 10px; bottom: 10px; }
.npw-snap { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 84px; padding: 12px 16px; border-radius: 16px; border: 2px dashed var(--control-line); background: var(--surface-2); color: var(--ink); font: inherit; text-align: left; cursor: pointer; margin-bottom: 14px; } .npw-snap .ic { width: 34px; height: 34px; } .npw-snap b { display: block; font-size: 1.05rem; } .npw-snap small { color: var(--muted); }
.npw-scan { margin-bottom: 14px; } .npw-scan textarea { min-height: 76px; } .npw-scan p { margin: 6px 0 0; font-size: .92rem; color: var(--ink-2); } .npw-scan p.got { color: var(--ok-ink); font-weight: 700; }
.npw-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 10px; } .npw-grid .field { margin: 0; min-width: 0; } .npw-grid .wide { grid-column: 1 / -1; }
.npw-grid .read input { border: 2px solid var(--watch); background: color-mix(in srgb, var(--watch) 14%, var(--surface)); font-weight: 700; } .npw-grid .read label::after { content: attr(data-check); float: right; font-weight: 700; color: var(--watch-ink); font-size: .8rem; }
.npw details { margin-top: 14px; } .npw summary { min-height: 48px; display: flex; align-items: center; font-weight: 700; cursor: pointer; color: var(--ink-2); } .npw summary::before { content: '+'; width: 26px; font-size: 1.4rem; line-height: 1; } .npw details[open] summary::before { content: '−'; }
.npw-pick { display: grid; gap: 10px; margin: 0; padding: 0; border: 0; } .npw-pick button { display: flex; align-items: center; gap: 14px; min-height: 72px; padding: 10px 16px; border-radius: 16px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font: inherit; text-align: left; cursor: pointer; } .npw-pick button b { display: block; font-size: 1.08rem; } .npw-pick button small { color: var(--muted); }
.npw-pick button::before { content: ''; flex: none; width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--control-line); } .npw-pick button[aria-pressed="true"] { border-color: var(--ink); box-shadow: inset 0 0 0 1px var(--ink); } .npw-pick button[aria-pressed="true"]::before { border: 8px solid var(--ink); }
.npw-pms { list-style: none; margin: 0; padding: 0; } .npw-pms label { display: flex; align-items: center; gap: 14px; min-height: 64px; margin: 0; padding: 8px 2px; border-top: 1px solid var(--line); font: inherit; color: var(--ink); cursor: pointer; } .npw-pms li:first-child label { border-top: 0; } .npw-pms b { display: block; } .npw-pms small { color: var(--muted); } .npw-pms input { flex: none; }
.npw-foot { position: sticky; bottom: calc(-18px - env(safe-area-inset-bottom)); margin: 18px -16px calc(-18px - env(safe-area-inset-bottom)); padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); background: var(--surface); border-top: 1px solid var(--line); display: flex; gap: 10px; flex-wrap: wrap; z-index: 2; } .npw-foot .big { flex: 1 1 60%; } .npw-foot .btn-ghost { flex-basis: 100%; color: var(--ink); } .npw-foot [data-back] { min-height: 64px; border-radius: 18px; }
.npw-done { text-align: center; } .npw-done .steel { padding: 22px 18px; } .npw-done .steel svg { width: 132px; height: 132px; margin: 0 auto 6px; display: block; } .npw-done .steel h3 { color: #fff; } .npw-done .steel p { color: var(--steel-muted); margin: 0; } .npw-done .btn { margin-top: 10px; }
.npw-err { margin: 6px 0 0; color: var(--alert-ink); font-weight: 700; } .npw-err:empty { display: none; } .npw input[aria-invalid="true"] { border-color: var(--ace-red); box-shadow: 0 0 0 1px var(--ace-red); }
.npw-many { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9em), 1fr)); gap: 10px; margin: 18px 0 0; padding: 16px 0 0; border-top: 1px solid var(--line); } .npw-many p { grid-column: 1 / -1; margin: 0; font-weight: 700; } .npw-many .btn { min-height: 52px; }
.npw-resume { display: flex; align-items: center; gap: 10px; margin: 0 0 14px; } .npw-resume span { flex: 1; }
@media (prefers-reduced-motion: no-preference) { .npw-done .steel svg { animation: npwIn .42s cubic-bezier(.2,1.5,.4,1); } @keyframes npwIn { from { transform: translateY(-26px) scale(.92); opacity: 0; } } }
`);

  /* The nameplate form: photo, scan box and fields. v is a plain object that is kept up to date while the person types. */
  function plateForm(el, v) {
    const read = new Set(), val = k => (v[k] == null ? '' : v[k]);
    const fld = ([k, label, mode]) => `<div class="field${read.has(k) ? ' read' : ''}${k === 'maker' || k === 'model' || k === 'serial' ? ' wide' : ''}" data-f="${k}"><label for="np_${k}" data-check="${esc(T('Check'))}">${esc(T(label))}</label><input id="np_${k}" data-k="${k}" value="${esc(val(k))}" autocomplete="off" autocapitalize="characters" spellcheck="false"${mode ? ` inputmode="${mode}"` : ''}></div>`;
    el.innerHTML = `<div class="np-shot"></div>
      <div class="npw-scan"><label for="np_scan">${esc(T('Scan or paste the nameplate text'))}</label><textarea id="np_scan" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
        <p role="status">${esc(T('On an iPhone: tap the box, tap it again, then Scan Text. Point at the plate and the fields below fill themselves.'))}</p></div>
      <div class="np-fields"></div>`;
    const shot = el.querySelector('.np-shot'), box = el.querySelector('.np-fields'), ta = el.querySelector('textarea'), msg = el.querySelector('.npw-scan p');
    const paintShot = () => {
      shot.innerHTML = v.plate ? `<div class="npw-shot"><img data-blob="${esc(v.plate)}" alt="${esc(T('Photo of the nameplate'))}"><button class="btn btn-sm" type="button">${App.ic('camera')}${esc(T('Retake'))}</button></div>`
        : `<button class="npw-snap" type="button">${App.ic('camera')}<span><b>${esc(T('Take a photo of the nameplate'))}</b><small>${esc(T('It stays on screen while you fill in the numbers.'))}</small></span></button>`;
      App.photos(shot); shot.querySelector('button').onclick = async () => { const k = await App.photo('plate'); if (!k) return; const old = v.plate; v.plate = k; if (v.onPhoto) v.onPhoto(k, old); if (el.isConnected) paintShot(); };
    };
    const paint = () => {
      const rest = FIELDS.filter(f => !FIRST.includes(f[0])), open = rest.some(f => read.has(f[0])) || box.querySelector('details[open]');
      box.innerHTML = `<div class="npw-grid">${FIELDS.filter(f => FIRST.includes(f[0])).map(fld).join('')}</div><details${open ? ' open' : ''}><summary>${esc(T('More from the plate'))}</summary><div class="npw-grid">${rest.map(fld).join('')}</div></details>`;
      box.querySelectorAll('input').forEach(i => { i.oninput = () => { v[i.dataset.k] = fieldValue(i.dataset.k, i.value); read.delete(i.dataset.k); i.closest('.field').classList.remove('read'); }; });
    };
    let tm; const scan = () => {
      if (!ta.value.trim()) return; const r = parse(ta.value), keys = FIELDS.map(f => f[0]).filter(k => r[k] != null);
      keys.forEach(k => { v[k] = r[k]; read.add(k); }); if (keys.length) paint();
      const nh3 = r.type === 'nh3' && v.type === 'comp'; if (nh3) v.type = 'nh3';   // its checks are nothing like an air compressor's
      msg.className = keys.length ? 'got' : ''; msg.textContent = !keys.length ? T('No nameplate numbers found in that text. Try again closer to the plate, or type them in below.') : (keys.length === 1 ? T('1 field filled in. Check it against the plate.') : T('{n} fields filled in. Check them against the plate.', { n: keys.length })) + (r.from.hp ? ' ' + T('HP was worked out from the kW.') : '') + (r.xp ? ' ' + T('Explosion-proof motor. Repairs need a shop approved for them.') : '') + (nh3 ? ' ' + T('It runs on ammonia, so it is now set as an ammonia compressor.') : '');
    };
    ta.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(scan, 350); }); ta.addEventListener('change', () => { clearTimeout(tm); scan(); });
    paintShot(); paint();
  }
  const plateOf = v => Object.fromEntries(FIELDS.map(f => f[0]).filter(k => v[k] != null && v[k] !== '').map(k => [k, v[k]]));
  api.plateSheet = function (id, onDone) {
    const m = S.machine(id); if (!m) return; const v = Object.fromEntries(FIELDS.map(f => [f[0], m[f[0]] == null ? null : m[f[0]]])); v.plate = m.plate || null; v.type = m.type;
    v.onPhoto = (k, old) => { S.updateMachine(id, { plate: k }); if (old) S.blobs.del(old).catch(() => {}); };
    const sh = UI.sheet(T('Nameplate'), `<form class="npw"><div class="pf"></div><div class="npw-foot"><button class="btn btn-primary big" type="submit">${esc(T('Save'))}</button></div></form>`);
    plateForm(sh.querySelector('.pf'), v);
    const b1 = sh.querySelector('.np-shot button'); if (b1) b1.focus({ preventScroll: true });
    sh.querySelector('form').onsubmit = e => { e.preventDefault(); const patch = Object.fromEntries(FIELDS.map(f => [f[0], v[f[0]]])); Object.keys(patch).forEach(k => { if (patch[k] == null && m[k] == null) delete patch[k]; }); if (v.type !== m.type) patch.type = v.type; S.updateMachine(id, patch); UI.close(); UI.toast(T('Nameplate saved')); if (onDone) onDone(m); else App.refresh(); };
  };

  // ---------- names people actually use ----------
  const NAMES = { frame_pump: ['Process pump', 'Transfer pump', 'Boiler feed pump'], cc_pump: ['Chilled water pump', 'Hot water pump', 'Booster pump'], vert_pump: ['Well pump', 'Lift pump', 'Cooling tower pump'], dd_fan: ['Exhaust fan', 'Supply fan', 'Evaporator fan'], belt_fan: ['Exhaust fan', 'Blower', 'Cooling tower fan'], gear: ['Conveyor drive', 'Mixer drive', 'Agitator drive'], comp: ['Plant air compressor', 'Air compressor'], nh3: ['Ammonia compressor', 'Booster compressor'], motor: ['Drive motor', 'Main motor'] };
  const BY_AREA = [[/boiler/i, { frame_pump: 'Boiler feed pump', cc_pump: 'Condensate pump', dd_fan: 'Boiler fan', belt_fan: 'Boiler fan' }], [/engine|refrig|ammonia|chill|cold/i, { nh3: 'Ammonia compressor', frame_pump: 'Chilled water pump', cc_pump: 'Chilled water pump', dd_fan: 'Evaporator fan' }], [/tower/i, { belt_fan: 'Cooling tower fan', dd_fan: 'Cooling tower fan', gear: 'Cooling tower fan', frame_pump: 'Cooling tower pump', cc_pump: 'Cooling tower pump', vert_pump: 'Cooling tower pump' }],
    [/pack|line|ware/i, { gear: 'Conveyor drive', motor: 'Conveyor motor' }], [/mix|batch|blend/i, { gear: 'Mixer drive', motor: 'Mixer motor' }], [/yard|well|waste|lift/i, { vert_pump: 'Well pump', cc_pump: 'Sump pump', frame_pump: 'Wastewater pump' }]];
  function suggest(type, area, site) {
    const low = types().find(t => t.key === type), base = []; BY_AREA.forEach(([re, by]) => { if (area && re.test(area) && by[type]) base.push(by[type]); }); base.push(...(NAMES[type] || [low ? low.name : typeName(type)]));
    const have = site.machines.map(m => m.name.toLowerCase());
    return [...new Set(base)].slice(0, 4).map(b => nextName(T(b), have));
  }
  function nextName(base, have) { const b = base.replace(/\s*\d+$/, ''); let n = 1, low = b.toLowerCase(); have.forEach(h => { if (h === low) n = Math.max(n, 2); else if (h.startsWith(low + ' ')) { const k = /^(\d+)$/.exec(h.slice(low.length + 1)); if (k) n = Math.max(n, +k[1] + 1); } }); return b + ' ' + n; }

  // ---------- add a machine ----------
  // What was typed stays on the device (App.draft) until the machine is saved or the person starts over: Back, a reload or a dead battery loses nothing.
  api.addSheet = function (o) {
    o = o || {}; const site = (o.siteId && S.site(o.siteId)) || S.currentSite(), box = App.draft('add-machine-' + site.id); let resumed = false;
    const like = o.like && S.machine(o.like), blank = () => ({ siteId: site.id, step: 0, type: '', name: '', area: o.area || '', tag: '', crit: '', spare: '', off: {} });
    const copy = m => Object.assign(blank(), { step: 1, type: m.type, area: C.areaOf(m), crit: m.crit || '', spare: m.spare || '' }, plateOf(m), { serial: null, likeName: m.name });
    let d = null; const was = box.get(), good = was && was.siteId === site.id && Date.now() - (was.t || 0) < 14 * 864e5;
    if (like) d = copy(like); else if (good) { d = Object.assign(blank(), was); if (typeof d.off !== 'object' || !d.off) d.off = {}; ['name', 'area', 'tag', 'type', 'crit', 'spare'].forEach(k => { d[k] = String(d[k] || ''); }); resumed = true; } else d = blank();
    const keep = () => { if (d.dirty || d.step > 1) box.set(Object.assign({}, d, { t: Date.now() })); };
    const sh = UI.sheet(T('Add a machine'), '<div class="npw"></div>'), el = sh.querySelector('.npw');
    const list = () => starter(d.type || 'motor'), steps = () => (list().length ? 5 : 4);
    d.step = Math.max(0, Math.min(steps() - 1, Math.round(+d.step) || 0));
    el.addEventListener('input', () => { d.dirty = true; keep(); }); el.addEventListener('click', e => { if (e.target.closest('.chip, [data-crit], [data-pm]')) d.dirty = true; if (d.done) return; keep(); });
    const go = n => { d.step = n; resumed = false; keep(); paint(true); };
    const press = (root, attr, get, set) => root.querySelectorAll(`[${attr}]`).forEach(b => { b.onclick = () => { const x = b.getAttribute(attr); set(get() === x ? '' : x); root.querySelectorAll(`[${attr}]`).forEach(y => y.setAttribute('aria-pressed', y.getAttribute(attr) === get())); }; });
    function foot(main, opt) { return `<div class="npw-foot">${d.step ? `<button class="btn" type="button" data-back>${esc(T('Back'))}</button>` : ''}<button class="btn btn-primary big" type="button" data-next>${esc(main)}</button>${opt ? `<button class="btn btn-ghost" type="button" data-save>${esc(opt)}</button>` : ''}</div>`; }
    function paint(focus) {
      const n = steps(), bar = `<div class="npw-steps" role="img" aria-label="${esc(T('Step {n} of {of}', { n: d.step + 1, of: n }))}">${Array.from({ length: n }, (_, i) => `<i class="${i < d.step ? 'on' : i === d.step ? 'now' : ''}"></i>`).join('')}</div>`;
      const again = resumed ? `<div class="notice npw-resume"><span>${esc(T('Picking up where you left off.'))}</span><button class="btn btn-sm" type="button" data-over>${esc(T('Start over'))}</button></div>` : '';
      let h = '';
      if (d.step === 0) {
        const all = types(), groups = [...new Set(((window.AceTypes && window.AceTypes.groups) || []).concat(all.map(t => t.group || '')))].filter(g => all.some(t => (t.group || '') === g));
        h = `<h3>${esc(T('What kind of machine is it?'))}</h3><p class="lead">${esc(T('Tap the one that looks the most like it.'))}</p>${groups.map(g => `${g && groups.length > 1 ? `<h4>${esc(T(g))}</h4>` : ''}<div class="npw-types">${all.filter(t => (t.group || '') === g).map(t => `<button type="button" data-type="${esc(t.key)}" aria-pressed="${d.type === t.key}">${art(t.key, 76)}<span>${esc(T(t.name))}</span></button>`).join('')}</div>`).join('')}${o.onDone ? '' : `<div class="npw-many"><p>${esc(T('Got more than a few?'))}</p><button class="btn" type="button" data-several>${esc(T('Add several at once'))}</button>${window.AceImport && window.AceImport.sheet ? `<button class="btn" type="button" data-file>${App.ic('sheet')}${esc(T('I have a list'))}</button>` : ''}</div>`}`;
      } else if (d.step === 1) {
        const areas = C.areas(site.id).map(a => a.name).filter(Boolean), other = d.area && !areas.includes(d.area);
        h = `<h3>${esc(T('Where is it, and what do you call it?'))}</h3><p class="lead">${esc(d.likeName ? T('Same kind of machine as {name}. The nameplate is copied, so check the serial number.', { name: d.likeName }) : T('Use the name people say on the radio.'))}</p>
          <div class="field"><span class="label" id="npAreaL">${esc(T('Area'))}</span>${areas.length ? `<div class="chips" role="group" aria-labelledby="npAreaL">${areas.map(a => `<button class="chip" type="button" data-area="${esc(a)}" aria-pressed="${d.area === a}">${esc(a)}</button>`).join('')}</div>` : ''}<input id="npArea" aria-labelledby="npAreaL" placeholder="${esc(T(areas.length ? 'Or type a new area' : 'Boiler house, packaging, yard'))}" value="${esc(other || !areas.length ? d.area : '')}" autocomplete="off"></div>
          <div class="field"><label for="npName">${esc(T('Name'))}</label><input id="npName" value="${esc(d.name)}" maxlength="80" autocomplete="off" required aria-describedby="npErr"><p class="npw-err" id="npErr" role="alert"></p><div class="chips np-sug" style="margin-top:10px"></div></div>
          <div class="field"><label for="npTag">${esc(T('Tag or asset number, if it has one'))}</label><input id="npTag" value="${esc(d.tag)}" maxlength="40" autocomplete="off" autocapitalize="characters"></div>${foot(T('Next: nameplate'), T('That is enough, save it now'))}`;
      } else if (d.step === 2) h = `<h3>${esc(T('What does the nameplate say?'))}</h3><p class="lead">${esc(T('Good to have when something fails at 2 in the morning. Skip it if you are not at the machine.'))}</p><div class="pf"></div>${foot(T('Next'), T('Save without the rest'))}`;
      else if (d.step === 3) {
        h = `<h3>${esc(T('If it stops, what happens?'))}</h3><p class="lead">${esc(T('This decides what goes to the top of the list.'))}</p><div class="npw-pick" role="group">${CRIT.map(([k, a, b]) => `<button type="button" data-crit="${k}" aria-pressed="${d.crit === k}"><span><b>${esc(T(a))}</b><small>${esc(T(b))}</small></span></button>`).join('')}</div>
          <h4 id="npSp">${esc(T('Is there a spare on the shelf?'))}</h4><div class="chips" role="group" aria-labelledby="npSp">${[['yes', 'Yes'], ['no', 'No']].map(([k, l]) => `<button class="chip" type="button" data-spare="${k}" aria-pressed="${d.spare === k}">${esc(T(l))}</button>`).join('')}</div>${n > 4 ? foot(T('Next: upkeep'), T('Save without PMs')) : foot(T('Add {name}', { name: d.name }))}`;
      } else {
        const l = list(), on = l.filter((p, i) => !d.off[i]);
        h = `<h3>${esc(T('Start with these PMs?'))}</h3><p class="lead">${esc(T('A light start for this kind of machine. Change anything later. The maker\'s manual and your site\'s rules win.'))}</p>
          <ul class="npw-pms">${l.map((p, i) => `<li><label><input type="checkbox" data-pm="${i}"${d.off[i] ? '' : ' checked'}><span class="grow"><b>${esc(T(p.title))}</b><small>${esc([T(C.everyLabel(p.every)), p.minutes ? T('{n} min', { n: p.minutes }) : '', p.lockout ? T('Locked out') : '', p.steps && p.steps.length ? (p.steps.length === 1 ? T('1 check') : T('{n} checks', { n: p.steps.length })) : ''].filter(Boolean).join(' · '))}</small></span></label></li>`).join('')}</ul>
          <p class="np-sum lead" role="status" style="margin:12px 0 0"></p>${foot('', T('Add it without PMs'))}`;
        el._on = on;
      }
      el.innerHTML = bar + again + h; sh.scrollTop = 0; wire(); if (focus) { const t = el.querySelector('h3'); t.tabIndex = -1; t.focus({ preventScroll: true }); }
    }
    function wire() {
      const q = s => el.querySelector(s);
      if (q('[data-over]')) q('[data-over]').onclick = () => { if (d.plate) S.blobs.del(d.plate).catch(() => {}); box.clear(); d = blank(); resumed = false; paint(true); };
      if (q('[data-several]')) q('[data-several]').onclick = () => { UI.close(); App.go('setup'); };
      if (q('[data-file]')) q('[data-file]').onclick = () => window.AceImport.sheet();
      if (q('[data-back]')) q('[data-back]').onclick = () => go(d.step - 1);
      el.querySelectorAll('[data-type]').forEach(b => { b.onclick = () => { if (d.type !== b.dataset.type) d.off = {}; d.type = b.dataset.type; go(1); }; });
      const need = () => { if (d.name.trim()) return true; const i = q('#npName'); if (i) { i.setAttribute('aria-invalid', 'true'); q('#npErr').textContent = T('Give it a name first'); i.focus(); if (i.scrollIntoView) i.scrollIntoView({ block: 'center' }); } else go(1); return false; };
      const named = () => { const i = q('#npName'); if (i && d.name.trim()) { i.removeAttribute('aria-invalid'); q('#npErr').textContent = ''; } };
      if (d.step === 1) {
        const nm = q('#npName'), ar = q('#npArea'), sug = q('.np-sug');
        const paintSug = () => { const l = d.likeName ? [nextName(d.likeName, site.machines.map(m => m.name.toLowerCase()))] : suggest(d.type || 'motor', d.area, site); sug.innerHTML = l.map(x => `<button class="chip" type="button">${esc(x)}</button>`).join(''); sug.querySelectorAll('button').forEach(b => { b.onclick = () => { nm.value = d.name = b.textContent; named(); }; }); };
        nm.oninput = () => { d.name = nm.value; named(); }; q('#npTag').oninput = e => { d.tag = e.target.value; };
        ar.oninput = () => { d.area = ar.value.trim(); el.querySelectorAll('[data-area]').forEach(b => b.setAttribute('aria-pressed', b.dataset.area === d.area)); paintSug(); };
        el.querySelectorAll('[data-area]').forEach(b => { b.onclick = () => { d.area = d.area === b.dataset.area ? '' : b.dataset.area; ar.value = ''; el.querySelectorAll('[data-area]').forEach(x => x.setAttribute('aria-pressed', x.dataset.area === d.area)); paintSug(); }; });
        paintSug(); nm.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (need()) go(2); } };
      }
      if (d.step === 2) { d.onPhoto = () => { d.dirty = true; keep(); }; plateForm(q('.pf'), d); }
      if (d.step === 3) { press(el, 'data-crit', () => d.crit, v => { d.crit = v; }); press(el, 'data-spare', () => d.spare, v => { d.spare = v; }); }
      const next = q('[data-next]'), save = q('[data-save]'), last = d.step === steps() - 1;
      if (d.step === 4) { const l = list(), sum = () => { const on = l.filter((p, i) => !d.off[i]), k = on.length; q('.np-sum').textContent = k ? T('About {n} minutes a week in all.', { n: weekly(on) }) : T('No PMs picked. You can add them any time.'); next.textContent = !k ? T('Add without PMs') : k === 1 ? T('Add it with 1 PM') : T('Add it with {n} PMs', { n: k }); };
        el.querySelectorAll('[data-pm]').forEach(c => { c.onchange = () => { if (c.checked) delete d.off[c.dataset.pm]; else d.off[c.dataset.pm] = 1; sum(); }; }); sum(); }
      if (next) next.onclick = () => { if (d.step === 1 && !need()) return; if (last) finish(true); else go(d.step + 1); };
      if (save) save.onclick = () => { if (need()) finish(false); };
    }
    function finish(withPms) {
      const f = Object.assign({ name: d.name.trim().slice(0, 80), type: d.type || 'motor', tag: d.tag.trim(), area: d.area.trim() }, plateOf(d)); if (d.crit) f.crit = d.crit; if (d.spare) f.spare = d.spare; if (d.plate) f.plate = d.plate;
      const m = S.addMachine(site.id, f); let k = 0;
      if (withPms) { const on = list().filter((p, i) => !d.off[i]); if (on.length) try { window.AceTemplates.apply(m.id, on); k = C.pmsFor(m.id).length; } catch (e) { console.error(e); UI.toast(T('The machine is saved. Its PMs could not be added, so add them on its page.')); } }
      d.done = true; box.clear(); if (o.onDone) try { o.onDone(m); } catch (e) { console.error(e); } else App.refresh();
      el.innerHTML = `<div class="npw-done"><div class="steel">${art(m.type, 132)}<h3 tabindex="-1">${esc(T('{name} is in', { name: m.name }))}</h3><p>${esc([m.area, m.tag, k ? (k === 1 ? T('1 PM set up') : T('{n} PMs set up', { n: k })) : ''].filter(Boolean).join(' · ') || T('Everything done to it from now on is kept here.'))}</p></div>
        <button class="btn btn-primary btn-block big" type="button" data-like>${esc(T('Add another like this'))}</button><button class="btn btn-block" type="button" data-new>${esc(T('Add a different machine'))}</button><a class="btn btn-block" href="${App.link('machine', m.id)}" data-see>${esc(T('See this machine'))}</a></div>`;
      sh.scrollTop = 0; el.querySelector('h3').focus({ preventScroll: true });
      el.querySelector('[data-like]').onclick = () => { d = copy(m); paint(true); }; el.querySelector('[data-new]').onclick = () => { d = Object.assign(blank(), { area: m.area || '' }); paint(true); };
      el.querySelector('[data-see]').onclick = e => { e.preventDefault(); UI.close(); App.go('machine', m.id); };
    }
    paint(); return sh;
  };
})();
