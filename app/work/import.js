/* Bring in a machine list from a spreadsheet: paste from Excel, or pick .csv .tsv .txt .xlsx. Everything happens on this device.
 *   AceImport.sheet({ onDone })            opens it over any screen, adds to the current site, offers undo
 *   AceImport.mount(el, { existing, onAdd, cta })   the same screen inside a page (setup uses it; onAdd(items) gets the machines)
 *   AceImport.template()                   downloads a sample CSV
 *   AceImport.add(siteId, items) -> { siteId, machines:[id], pms:[id] }     AceImport.undo(thatResult) -> number removed
 * Pure pieces for tests: AceImport.core.{ parse, read, detect, build, guessType, every, date }
 * Nothing is dropped quietly: build() lists every row it left out in .skipped (looks like a machine) or .ignored (titles, totals, area names),
 * each with a reason and its row number. build(rows, det, existing, { force:Set of row numbers }) adds those rows anyway.
 * item: { name, tag, area, location, type, maker, model, serial, hp, rpm, volts, crit, notes, flag, pms:[{title, every, last, next, late, bare}] }
 *   bare: the list gave how often but not what. checksOf(item) -> the real checks for it, with steps from the starter library:
 *   [{ title, every, minutes, steps, lockout, qualified, certified, care, tpl, src, last, next, late }] */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, App = window.App, { T } = App, esc = S.esc;
  const MAX_ROWS = 5000, MAX_FILE = 20e6, MAX_XML = 80e6;
  class Kind extends Error {}   // an error whose message is meant for the person

  // ---------- text -> rows ----------
  const DELIMS = ['\t', ';', ',', '|'];
  function split(text, d, limit) {
    const rows = []; let row = [], cell = '', q = false, start = true; const n = text.length;
    for (let i = 0; i < n; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
      if (c === '"' && start) { q = true; start = false; continue; }
      if (c === d) { row.push(cell); cell = ''; start = true; continue; }
      if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; start = true; if (limit && rows.length >= limit) return rows; continue; }
      if (start && c === ' ') { cell += c; continue; }
      cell += c; start = false;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  // The separator is the one that cuts most lines into the same number of cells. None: every line is one machine.
  function delimiter(text) {
    let best = null, top = 0;
    DELIMS.forEach(d => {
      const rows = split(text, d, 40).filter(r => r.some(c => c.trim())), by = {}; rows.forEach(r => { by[r.length] = (by[r.length] || 0) + 1; });
      const [w, k] = Object.entries(by).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] || [1, 0]; if (Number(w) < 2) return;
      const score = k / rows.length + Math.min(Number(w), 10) / 50 + (d === '\t' ? .3 : 0);
      if (k / rows.length >= .5 && score > top) { top = score; best = d; }
    });
    return best;
  }
  const tidy = v => { let s = String(v == null ? '' : v).replace(/[\u00a0\u200b\ufeff]/g, ' ').replace(/\s+/g, ' ').trim(); if (/^'[=+\-@]/.test(s)) s = s.slice(1); return s; };
  function parse(text) {
    text = String(text || '').replace(/^\ufeff/, ''); const m = /^sep=(.)\r?\n/i.exec(text); if (m) text = text.slice(m[0].length);
    const d = m ? m[1] : delimiter(text), raw = d ? split(text, d, MAX_ROWS + 60) : text.split(/\r\n|\n|\r/).map(l => [l.replace(/^"(.*)"$/, '$1').replace(/""/g, '"')]);
    return trim(raw.map(r => r.map(tidy)));
  }
  function trim(rows) {   // drop blank rows and columns that are empty all the way down
    rows = rows.filter(r => r.some(c => c)); const w = rows.reduce((a, r) => Math.max(a, r.length), 0), keep = [];
    for (let i = 0; i < w && keep.length < 60; i++) if (rows.some(r => r[i])) keep.push(i);
    return rows.map(r => keep.map(i => r[i] || ''));
  }

  // ---------- files ----------
  const XLS = () => T('This file will not open here. In Excel, save it as CSV and try again.');
  async function read(file) {
    if (file.size > MAX_FILE) throw new Kind(T('That file is too big for a phone. Copy just the machine rows and paste them here.'));
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf[0] === 0x50 && buf[1] === 0x4b) { try { return await xlsx(buf); } catch (e) { if (!(e instanceof Kind)) console.warn('xlsx', e); throw new Kind(XLS()); } }
    if ((buf[0] === 0xd0 && buf[1] === 0xcf) || /\.(xls|xlsx|xlsm|xlsb|numbers|ods|pdf|docx?)$/i.test(file.name || '') || buf.subarray(0, 400).includes(0) && !(buf[0] === 0xff || buf[0] === 0xfe)) throw new Kind(XLS());
    return { sheets: [{ name: file.name || '', rows: () => parse(decode(buf)) }] };
  }
  function decode(b) {
    const D = window.TextDecoder; if (b[0] === 0xff && b[1] === 0xfe) return new D('utf-16le').decode(b); if (b[0] === 0xfe && b[1] === 0xff) return new D('utf-16be').decode(b);
    try { return new D('utf-8', { fatal: true }).decode(b); } catch (e) { return new D('windows-1252').decode(b); }   // Excel on Windows saves plain CSV this way
  }
  async function inflate(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Kind(XLS());
    const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(), r = ds.readable.getReader(), out = []; let n = 0;
    w.write(bytes).catch(() => {}); w.close().catch(() => {});
    for (;;) { const { value, done } = await r.read(); if (done) break; n += value.length; if (n > MAX_XML) throw new Kind(XLS()); out.push(value); }
    const all = new Uint8Array(n); let at = 0; out.forEach(c => { all.set(c, at); at += c.length; }); return all;
  }
  function unzip(b) {   // central directory -> { name: () => text }
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('no zip end');
    const files = {}; let p = v.getUint32(e + 16, true); const n = v.getUint16(e + 10, true), U = new window.TextDecoder();
    for (let i = 0; i < n && v.getUint32(p, true) === 0x02014b50; i++) {
      const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), at = v.getUint32(p + 42, true), name = U.decode(b.subarray(p + 46, p + 46 + nl));
      files[name.replace(/^\//, '')] = async () => { const s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), d = b.subarray(s, s + size); return U.decode(how === 0 ? d : await inflate(d)); };
      p += 46 + nl + xl + cl;
    }
    return files;
  }
  async function xlsx(b) {
    const z = unzip(b), doc = async n => { if (!z[n]) return null; const d = new DOMParser().parseFromString(await z[n](), 'application/xml'); if (d.getElementsByTagName('parsererror').length) throw new Error('bad xml ' + n); return d; };
    const all = (n, t) => n ? [...n.getElementsByTagNameNS('*', t)] : [], wb = await doc('xl/workbook.xml'), rel = await doc('xl/_rels/workbook.xml.rels'); if (!wb) throw new Error('no workbook');
    const to = {}; all(rel, 'Relationship').forEach(r => { const t = r.getAttribute('Target') || ''; to[r.getAttribute('Id')] = t[0] === '/' ? t.slice(1) : 'xl/' + t; });
    const shared = all(await doc('xl/sharedStrings.xml'), 'si').map(si => all(si, 't').filter(t => !(t.parentNode && t.parentNode.localName === 'rPh')).map(t => t.textContent).join(''));
    const st = await doc('xl/styles.xml'), fm = {}; all(st, 'numFmt').forEach(f => { fm[f.getAttribute('numFmtId')] = f.getAttribute('formatCode') || ''; });
    const isDate = all(all(st, 'cellXfs')[0], 'xf').map(x => { const id = Number(x.getAttribute('numFmtId')), c = (fm[id] || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''); return (id >= 14 && id <= 22) || /[dy]/i.test(c) && !/[#0]/.test(c); });
    const off = all(wb, 'workbookPr').some(x => /^(1|true)$/.test(x.getAttribute('date1904') || '')) ? 1462 : 0;
    const num = r => { let n = 0; for (const c of r) { const k = c.charCodeAt(0); if (k < 65 || k > 90) break; n = n * 26 + k - 64; } return n - 1; };
    const sheets = all(wb, 'sheet').filter(s => !/hidden/i.test(s.getAttribute('state') || '')).map(s => {
      const id = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      return { name: s.getAttribute('name') || '', path: to[id] };
    }).filter(s => z[s.path]);
    if (!sheets.length) throw new Error('no sheets');
    const load = async path => {
      const d = await doc(path), rows = [];
      for (const r of all(d, 'row')) {
        if (rows.length >= MAX_ROWS + 60) break; const out = []; let next = 0;
        for (const c of [...r.children]) {
          if (c.localName !== 'c') continue; const ref = c.getAttribute('r'), i = ref ? num(ref) : next; next = i + 1; if (i > 300) continue;
          const t = c.getAttribute('t'), kid = k => { for (const x of c.children) if (x.localName === k) return x; return null; }, v = kid('v'); let s = v ? v.textContent : '';
          if (t === 's') s = shared[Number(s)] || ''; else if (t === 'inlineStr') s = all(kid('is'), 't').map(x => x.textContent).join(''); else if (t === 'b') s = s === '1' ? 'Yes' : 'No'; else if (t === 'e') s = '';
          else if (!t || t === 'n') { if (s && isDate[Number(c.getAttribute('s')) || 0] && Number(s) > 59) s = serial(Number(s) + off); else if (/\d\.\d{8,}|e/i.test(s)) s = String(Number(Number(s).toPrecision(12))); }
          out[i] = tidy(s);
        }
        rows.push(Array.from(out, x => x || ''));
      }
      all(d, 'mergeCell').forEach(m => { m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(m.getAttribute('ref') || ''); if (!m || m[1] !== m[3]) return;   // tall merged cells: repeat the value on every row they cover
        const i = num(m[1]); const nos = rowNos(d); const a = nos.indexOf(Number(m[2])); if (a < 0 || !rows[a] || !rows[a][i]) return; for (let k = a + 1; k < rows.length && nos[k] <= Number(m[4]); k++) { while (rows[k].length <= i) rows[k].push(''); if (!rows[k][i]) rows[k][i] = rows[a][i]; } });
      return trim(rows);
    };
    let cache; const rowNos = d => cache && cache.d === d ? cache.n : (cache = { d, n: all(d, 'row').map((r, i) => Number(r.getAttribute('r')) || i + 1) }).n;
    // open on the first sheet that holds a table, not on a cover page
    let start = 0; for (let i = 0; i < Math.min(sheets.length, 6); i++) { sheets[i].cached = await load(sheets[i].path); if (sheets[i].cached.length > 1) { start = i; break; } }
    return { start, sheets: sheets.map(s => ({ name: s.name, rows: () => s.cached || load(s.path).then(r => (s.cached = r)) })) };
  }
  const iso = (y, m, d) => { const x = new Date(y, m - 1, d); return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d ? C.ymd(x) : ''; };
  const serial = n => { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); };

  // ---------- what a cell means ----------
  const plain = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const norm = s => plain(s).replace(/#|№|º/g, ' no ').replace(/[^a-z0-9]+/g, ' ').trim();
  const key = s => norm(s).replace(/ /g, '');
  const FIELDS = [['', 'Skip it'], ['name', 'Machine name'], ['tag', 'Tag number'], ['area', 'Area'], ['location', 'Exact spot'], ['type', 'Machine type'], ['maker', 'Maker'], ['model', 'Model'], ['serial', 'Serial number'],
    ['hp', 'Horsepower'], ['rpm', 'RPM'], ['volts', 'Volts'], ['crit', 'Importance'], ['task', 'PM: name'], ['freq', 'PM: how often'], ['last', 'PM: last done'], ['next', 'PM: next due'], ['notes', 'Notes']];
  const THING = '(?:asset|equip(?:ment)?|machine|unit|item|eq|mach|activo|equipo|maquina)';
  const HEADS = [   // [field, weight, pattern on the plain heading]; first hit wins
    ['serial', 9, /^(serial|serie|sn|s n|ser)( (no|number|num|numero))?$|(numero|no|num) de serie/],
    ['last', 9, /\blast\b.*\b(pm|service[d]?|done|maint\w*|performed|completed|inspect\w*|date|lube\w*)\b|^last$|\bultim[oa]\b/], ['next', 9, /\bnext\b|^due( date)?$|\bproxim[oa]\b|\bpm due\b/],
    ['freq', 9, /\bfreq\w*|\binterval\w*|\bfrecuencia\b|how often|^every$|periodicidad|^pm (schedule|cycle)$/],
    ['tag', 10, new RegExp('^' + THING + ' (id|no|num|number|code|tag|id no|tag no|tag number)$|^(tag|etiqueta)( (no|number|num|id))?$|^(id|code|codigo|clave)( (de|del) \\w+)?$|^(no|num|numero|id) (de |del )?(equipo|activo|maquina|unidad|asset|equipment)$')],
    ['name', 10, new RegExp('^(name|nombre)( de(l| la)? \\w+)?$|^' + THING + ' name$')], ['name', 7, new RegExp('^' + THING + 's?$|^machinery$')], ['name', 5, new RegExp('^(' + THING + ' )?desc(ription)?$|^descripcion( .*)?$|^' + THING + ' description$')],
    ['task', 8, /^(pm|task|tarea|activity|actividad|procedure|procedimiento|service|servicio)( (task|name|description|title|type))?$|^maintenance task$|^mantenimiento$/],
    ['type', 8, new RegExp('^(' + THING + ' )?(type|category|class|kind)$|^(tipo|categoria|clase)( .*)?$')],
    ['area', 10, /^(area|plant area)( name)?$/], ['area', 9, /^(department|dept|departamento|depto)$/], ['area', 8, /^(room|zone|zona|cuarto|sala|seccion|section|sector)$/], ['area', 7, /^(line|linea|production line|process|proceso)$/], ['area', 6, /^(location|loc|ubicacion|localizacion|where|lugar)( .*)?$/], ['area', 5, /^(building|bldg|edificio|plant|planta|site|floor|piso)( .*)?$/],
    ['maker', 9, /^(make|maker|manufacturer|manuf|mfr|mfg|brand|marca|fabricante|oem|vendor)( name)?$/], ['model', 9, /^(model|modelo|mod)( (no|number|num))?$/],
    ['hp', 9, /\bhp\b|horsepower|\bkw\b|^(potencia|caballos)/], ['rpm', 9, /\brpm\b|^speed$|^velocidad$/], ['volts', 9, /\bvolt(s|age|aje|ios)?\b|^v$/],
    ['crit', 9, /critical|criticidad|^crit$|^(priority|prioridad|importance|importancia|rank|ranking)$/], ['notes', 6, /\bnotes?\b|comment|remark|\bnotas?\b|comentario|observaci/]];
  const headOf = c => { if (!c || c.length > 45 || /^[\d.,/ -]+$/.test(c)) return null; const h = norm(c); for (const [f, w, re] of HEADS) if (re.test(h)) return { f, w }; return null; };
  const PLACE = /\b(room|area|line|shop|yard|floor|building|bldg|dept|roof|house|cellar|plant|warehouse|dock|storage|cuarto|taller|linea|patio|techo|edificio|planta|almacen|bodega)\b/;
  const codeish = v => /\d/.test(v) && v.length <= 16 && !/[a-z]{5,}/i.test(v) && !(/\s/.test(v) && /[a-z]{4,}/i.test(v));
  const most = (vals, fn) => { vals = vals.filter(Boolean); return vals.length > 0 && vals.filter(fn).length / vals.length >= .7; };

  const NH3 = /\bammonia\b|\bamoniac\w*|\bnh ?-?3\b|\br ?-? ?717\b/, NH3_MAKER = /\b(frick|vilter|mycom|howden)\b/;
  const TYPE_WORDS = [   // the first pattern that fits decides; each lists machine types best first
    [/cooling tower|\bct cell|torre de (enfriamiento|refrig)/, 'tower'], [/(\bammonia\b|\bamoniac\w*|\bnh ?-?3\b|\br ?-? ?717\b).*(comp|screw|booster|tornillo)|(comp\w*|screw|booster|tornillo)\b.*(\bammonia\b|\bamoniac\w*|\bnh ?-?3\b|\br ?-? ?717\b)|refrig\w* screw|screw refrig|tornillo de refrig/, 'nh3 other'],
    [/refrig\w* comp|compresor de refrig|chiller|enfriador/, 'chiller comp'], [/evaporative cond|cond\w* evaporativ/, 'tower'], [/condensing unit|unidad condensadora/, 'chiller hvac'], [/condens(er|ador)|evaporat|evaporador|\bevap\b/, 'dd_fan chiller'],
    [/\b(vfd|vsd|variador|soft ?start|drive panel|variable (speed|freq))/, 'vfd'], [/\b(mcc|switchgear|panel ?board|breaker|electrical panel|control panel|tablero|transform\w*|transfer switch|\bats\b|disconnect)/, 'panel'], [/generator|genset|generador|planta de emergencia/, 'gen'], [/lift ?truck|forklift|montacargas|pallet jack|scissor lift/, 'lift'],
    [/dock (door|leveler|plate)|roll ?up|overhead door|\bpuerta|\bdock\b/, 'dock'], [/\b(crane|hoist|grua|polipasto)/, 'hoist'], [/dust coll|baghouse|colector de polvo/, 'dust'], [/vacuum pump|bomba de vacio/, 'cc_pump frame_pump'],
    [/\b(submers|sump|lift station|sumergible|sewage|carcamo|well pump|vertical turbine|turbine pump|pozo|vertical pump|bomba vertical)/, 'vert_pump'], [/close.?coupled|monobloc/, 'cc_pump'], [/\bpump|bomba/, 'frame_pump cc_pump'],
    [/air dryer|secador de aire/, 'comp'], [/compres|\bcomp\b|\b(quincy|kaeser|sullair)\b/, 'comp'], [/boiler|caldera|steam gen|water heater|calentador/, 'boiler'], [/\b(ahu|air handl\w*|manejadora|roof ?top|rtu|hvac|make ?up air|mau|package unit|a\/?c unit|fan coil|swamp cooler|evaporative)/, 'hvac'],
    [/\bconv\b|\b(convey|transportador|banda|bucket elev|elevador de cang|auger|screw feeder|palletizer|paletiz)/, 'conveyor gear'], [/\bblower|soplador/, 'belt_fan'], [/direct.?drive fan|axial fan/, 'dd_fan'], [/(\bfan\b|extractor|ventilador|abanico)/, 'belt_fan dd_fan'],
    [/\b(mixer|blender|agitator|mezclador|agitador|tank|tanque|silo|vessel|hopper|tolva)/, 'tank'], [/gear ?bo?x|gear ?motor|reducer|reductor|gear drive/, 'gear'], [/\b(valve|valvula|actuator|actuador)/, 'valve'], [/^(nh ?-?3|ammonia|amoniac\w*)[\s#-]*\d*$/, 'nh3 other'], [/\bmotor|\bmtr\b/, 'motor'],
    [/packag|filler|carton|capper|label|wrapper|sealer|erector|case pack|llenadora|empacad|etiquet|\bcnc\b|lathe|\bmill\b|grinder|torno|fresadora|\bpress\b|prensa|\bsaw\b|sierra|oven|furnace|horno|dryer|secador|\bhpu\b|hydraulic|hidraulic|slicer|cutter|washer|robot|scale|bascula/, 'other']];
  const typeList = () => (window.AceTypes && Array.isArray(window.AceTypes.list) && window.AceTypes.list.length ? window.AceTypes.list : window.AceSetup ? window.AceSetup.types() : [{ key: 'motor', name: 'Motor' }]);
  let keysFor = null, keySet = null;
  function guessType(kind, name) {
    const l = typeList(); if (keysFor !== l) { keysFor = l; keySet = new Map(); l.forEach(t => { keySet.set(t.key, t.key); keySet.set(plain(t.name), t.key); keySet.set(plain(T(t.name)), t.key); }); }
    for (const src of [kind, name]) {
      const s = plain(src); if (!s) continue; const hit = keySet.get(s) || keySet.get(s.replace(/s$/, '')); if (hit) return hit;
      const out = s.replace(/\b(cuarto|sala|area) de \w+|\b\w+ (room|area|house|shop|line)\b/g, ' ');   // "Boiler room exhaust fan" is a fan
      for (const t of out.trim() && out !== s ? [out, s] : [s]) for (const [re, keys] of TYPE_WORDS) if (re.test(t)) { const k = keys.split(' ').find(x => keySet.has(x)); if (k) return k; }
    }
    return null;
  }
  // An ammonia machine must never get the checks of an air compressor, so the whole row gets a say, not only the name.
  const ammonia = (type, text) => ((type === 'comp' || type === 'chiller') && (NH3.test(plain(text)) || (type === 'comp' && NH3_MAKER.test(plain(text)))) ? (typeList().some(t => t.key === 'nh3') ? 'nh3' : 'other') : type);
  // "25hp", "18.5 kW", "460V", "1750 rpm": a number with its unit is a rating, never a tag.
  const UNITS = [['hp', /^\d[\d.,\/ -]*(hp|h\.p\.|horse\w*|kw|cv)\.?$/i], ['volts', /^\d[\d.,\/ -]*(v|vac|volts?)$/i], ['rpm', /^\d[\d.,]*\s*rpm$/i], ['', /^\d[\d.,\/ -]*(a|amps?|psi|cfm|gpm|hz|tons?|tr|lbs?|kg|gal|ft|in|mm|btu\w*)$/i]];
  const isUnit = v => UNITS.some(u => u[1].test(v));
  function number(v) { let s = String(v || '').trim(); const m = /^(\d+)?[ -]?(\d+)\/(\d+)/.exec(s); if (m && Number(m[3]) && Number(m[3]) <= 16 && Number(m[2]) < Number(m[3])) return Number(m[1] || 0) + m[2] / m[3];
    const n = /-?\d[\d.,]*/.exec(s); if (!n) return null; s = n[0]; s = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : /^\d+,\d+$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, ''); const x = Number(s); return isFinite(x) ? x : null; }
  const UNIT = [[/^(d|day|dia)/, 'day', 1], [/^(w|wk|week|sem(?!e)|semana)/, 'week', 1], [/^(q|quarter|trimest)/, 'month', 3], [/^(m|mo|mth|month|mes)/, 'month', 1], [/^(y|yr|year|ano|annual)/, 'year', 1]];
  const WORDS = [[/bi ?annual|semi ?annual|semiannual|semestral|twice (a|per) year|2x ?(a|per)? ?y|half ?year/, 6, 'month'], [/bi ?week|fortnight|quincenal|every other week/, 2, 'week'], [/bi ?month|bimestral|every other month/, 2, 'month'], [/quarter|trimestral|4x ?(a|per)? ?y/, 3, 'month'], [/twice (a|per) month|semi ?month/, 2, 'week'], [/annual|yearly|anual/, 1, 'year'], [/week(ly)?$|^semanal|once a week/, 1, 'week'], [/month(ly)?$|^mensual|once a month/, 1, 'month'], [/dail|^diari[oa]|every shift|each shift/, 1, 'day']];
  function every(v, head) {   // "Quarterly", "90 days", "6M", "cada 3 meses" -> { n, unit }; null when it can't be read
    const s = norm(v); if (!s || /hour|\bhrs?\b|hora/.test(s)) return null;
    const m = /(\d+) ?([a-z]+)?/.exec(s); let n = m ? Number(m[1]) : 1, w = m ? m[2] || '' : '';
    if (!m || (m && /year|yr/.test(s) && /\dx/.test(s))) { for (const [re, a, u] of WORDS) if (re.test(s)) return { n: a, unit: u }; if (!m) w = /^(d|w|m|q|y|a|sa|s a)$/.test(s) ? { a: 'year', sa: 'semi', 's a': 'semi' }[s] || s : ''; if (w === 'semi') return { n: 6, unit: 'month' }; if (!w && !m) { const h = /(day|week|month|year|dia|semana|mes)/.exec(s); if (!h) return null; w = h[1]; } }
    if (!w && /[a-z]{2}/.test(s.replace(/\b(every|each|cada|pm|once|ea)\b/g, ''))) return null;   // "Goulds 3196" is not a timing
    if (!w) { const h = norm(head); w = /week|sem/.test(h) ? 'week' : /month|mes/.test(h) ? 'month' : /year|ano\b/.test(h) ? 'year' : 'day'; if (!(n > 0)) return null; }
    const u = UNIT.find(x => x[0].test(w)); if (!u || !(n > 0) || n > 3650) return null; n *= u[2]; let unit = u[1];
    if (unit === 'day') { if (n >= 360 && n % 365 < 6 || n === 360) { n = Math.max(1, Math.round(n / 365)); unit = 'year'; } else if (n >= 28 && (n % 30 <= 1 || n === 28 || n === 91 || n === 182 || n === 183)) { n = Math.max(1, Math.round(n / 30.4)); unit = 'month'; } else if (n % 7 === 0) { n /= 7; unit = 'week'; } }
    if (unit === 'month' && n % 12 === 0) { n /= 12; unit = 'year'; }
    return { n, unit };
  }
  // "Oil change every 6 mo" holds both: what is left after the timing is the task.
  const leftover = v => { const s = String(v || '').replace(/\b(every|each|cada|once|twice|a|per)?\s*\d*\s*x?\s*(other\s+)?(days?|dail(y)?|weeks?|wks?|weekly|biweekly|months?|mos?|mths?|monthly|bimonthly|quarters?|qtr|quarterly|years?|yrs?|yearly|annual(ly)?|semi-?annual(ly)?|dias?|diari[oa]|semanas?|semanal|quincenal|meses|mes|mensual|trimestral|semestral|anual|anos?|años?)\b\.?/gi, ' ').replace(/\b(every|each|cada)\s*$/i, '').replace(/^[\s,;:.\-()]+|[\s,;:.\-()]+$/g, '').replace(/\s+/g, ' '); return /[a-zñáéíóú]{4}/i.test(s) && !/^(every|each|cada|schedule|frequency)$/i.test(s) ? s[0].toUpperCase() + s.slice(1) : ''; };
  const TIME = /\bda(y|ys|ily)\b|week|\bwks?\b|month|\bmos?\b|quarter|\bqtr|year|\byrs?\b|annual|\bdias?\b|diari[oa]|seman|\bmes(es)?\b|mensual|trimes|semestr|anual|\banos?\b/;
  const MON = { jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7, aug: 8, ago: 8, sep: 9, oct: 10, nov: 11, dec: 12, dic: 12 };
  function date(v, dayFirst) {
    const s = plain(v).trim(); if (!s) return ''; let m;
    const yr = y => (y = Number(y)) < 100 ? 2000 + y : y;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s))) return iso(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(s))) { let a = +m[1], b = +m[2]; if (a > 12 || (dayFirst && b <= 12)) [a, b] = [b, a]; return iso(yr(m[3]), a, b); }
    if ((m = /^(\d{1,2})[ \-/]+(?:de )?([a-z]{3})[a-z]*\.?[ \-/,]+(?:de )?(\d{2,4})/.exec(s)) && MON[m[2]]) return iso(yr(m[3]), MON[m[2]], +m[1]);
    if ((m = /^([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{2,4})/.exec(s)) && MON[m[1]]) return iso(yr(m[3]), MON[m[1]], +m[2]);
    if (/^\d{5}(\.\d+)?$/.test(s) && +s > 36000 && +s < 60000) return serial(+s);
    return '';
  }
  function crit(v, numeric) { const s = norm(v); if (!s) return ''; if (numeric) return { 1: 'A', 2: 'B', 3: 'C' }[s] || ''; if (/^(a|high|critical|crit|yes|y|x|alta|alto|critico|critica|si|very high|muy alta)$/.test(s)) return 'A'; if (/^(b|med|medium|media|medio|moderate|normal|important)$/.test(s)) return 'B'; if (/^(c|d|low|baja|bajo|no|n|non critical|minor)$/.test(s)) return 'C'; return ''; }

  // ---------- find the table ----------
  function detect(rows) {
    let head = -1, top = 0;
    rows.slice(0, 30).forEach((r, i) => { const f = new Set(r.map(headOf).filter(Boolean).map(x => x.f)), filled = r.filter(Boolean).length, hits = r.map(headOf).filter(Boolean).length, s = f.size + hits / 20; if ((hits >= 2 && hits / filled >= .4 || f.size === 1 && filled === 1 && rows.length > 1 && r.length === 1) && s > top) { top = s; head = i; } });
    const width = rows.reduce((a, r) => Math.max(a, r.length), 0), body = rows.slice(head + 1), sample = body.slice(0, 200);
    const cols = []; for (let i = 0; i < width; i++) { const vals = sample.map(r => r[i] || ''); cols.push({ i, title: head >= 0 ? rows[head][i] || '' : '', vals, field: '', hit: head >= 0 ? headOf(rows[head][i]) : null }); }
    const free = f => !cols.some(c => c.field === f), take = (f, c) => { if (c && free(f) && !c.field) c.field = f; };
    if (head >= 0) {
      ['serial', 'tag', 'last', 'next', 'freq', 'task', 'type', 'area', 'maker', 'model', 'hp', 'rpm', 'volts', 'crit', 'notes'].forEach(f => take(f, cols.filter(c => c.hit && c.hit.f === f).sort((a, b) => b.hit.w - a.hit.w)[0]));
      take('location', cols.filter(c => c.hit && c.hit.f === 'area' && !c.field).sort((a, b) => b.hit.w - a.hit.w)[0]);
      const names = cols.filter(c => c.hit && c.hit.f === 'name').sort((a, b) => b.hit.w - a.hit.w);
      if (names.length > 1 && names[0].hit.w < 10 && most(names[0].vals, codeish) && !most(names[1].vals, codeish)) { const n = names.shift(); take('tag', n); }
      if (names.length === 1 && free('tag') && most(names[0].vals, codeish) && !free('type')) { /* only codes and a type: the code is the tag, build() names it from the type */ take('tag', names.shift()); }
      take('name', names.shift()); names.forEach(c => { if (most(c.vals, codeish)) take('tag', c); else take('notes', c); });
    }
    // Ratings first: a column of numbers with units can only be a rating.
    cols.forEach(c => { if (c.field || c.hit) return; const u = UNITS.find(x => most(c.vals, v => x[1].test(v))); if (u && u[0]) take(u[0], c); if (u) c.unit = true; });
    if (head < 0) { const cad = c => { const v = c.vals.filter(Boolean); return !c.field && !c.unit && v.length > 1 && v.filter(x => TIME.test(plain(x)) && every(x)).length / v.length >= .5 && !most(v, x => /^\d+$/.test(x)); }; take('freq', cols.find(cad)); }
    if (free('name') && !(head >= 0 && !free('tag') && !free('type'))) {
      const open = cols.filter(c => !c.field && !c.hit && !c.unit && c.vals.some(Boolean)), score = c => { const v = c.vals.filter(Boolean); return v.length / Math.max(1, sample.length) + v.filter(x => guessType('', x)).length / Math.max(1, v.length) * 2 + Math.min(1, new Set(v).size / Math.max(1, v.length)) + (most(v, codeish) ? -1.5 : 0) + (most(v, x => /^[\d.,/ -]+$/.test(x)) ? -3 : 0); };
      const best = open.sort((a, b) => score(b) - score(a))[0]; if (best && score(best) > .5) best.field = 'name'; else if (best && free('tag')) best.field = 'tag';
      if (head < 0) { take('tag', cols.find(c => { const v = c.vals.filter(Boolean); return !c.field && !c.unit && most(v, codeish) && new Set(v.map(key)).size >= v.length * .9 && !most(v, x => !!date(x)) && !most(v, x => /^\d{1,4}$/.test(x)); })); const often = c => { const v = c.vals.filter(Boolean); return !c.field && v.length > 2 && new Set(v).size <= v.length * .6 && most(v, x => /[a-z]{3}/i.test(x) && !every(x)); };
        take('model', cols.find(c => !c.field && !c.unit && !most(c.vals, v => PLACE.test(plain(v))) && most(c.vals, v => /\d/.test(v) && /[a-z]{2}/i.test(v) && !guessType('', v) && !date(v) && !every(v))));
        take('area', cols.find(c => often(c) && most(c.vals, x => PLACE.test(plain(x)) || !guessType('', x)))); take('type', cols.find(c => often(c) && most(c.vals, x => !!guessType('', x)))); }
    }
    const a = cols.find(c => c.field === 'area'), named = cols.find(c => c.field === 'name') || cols.find(c => c.field === 'tag');
    // "looks merged": the first row has an area, then gaps under it
    const inBody = a && named ? sample.filter(r => r[named.i]) : [], gaps = inBody.filter(r => !r[a.i]).length, looksMerged = !!(a && inBody.length > 2 && inBody[0][a.i] && gaps / inBody.length > .25);
    return { head, cols: cols.map(({ i, title, vals, field }) => ({ i, title, field, samples: [...new Set(vals.filter(Boolean))].slice(0, 3) })), fill: looksMerged, looksMerged };
  }

  // ---------- rows -> machines ----------
  const TITLE = /\b(list|lista|inventory|inventario|register|registro|equipment|equipos|assets?|activos|schedule|printed|revised|do not|copy)\b/;
  const wordsOf = s => new Set(norm(s).split(' ').filter(w => w.length > 2 && !/^\d+$/.test(w)));
  const alike = (a, b) => { const x = wordsOf(a), y = wordsOf(b); return key(a) === key(b) || [...x].some(w => y.has(w)); };
  function build(rows, det, existing, o) {
    const force = (o && o.force) || new Set(), at = {}; det.cols.forEach(c => { if (c.field) at[c.field] = c.i; }); const get = (r, f) => at[f] == null ? '' : r[at[f]] || '';
    const headKey = det.head >= 0 ? rows[det.head].join('\u0001') : null, top = det.head + 1, body = rows.slice(top).slice(0, MAX_ROWS), title = f => { const c = det.cols.find(x => x.field === f); return c ? c.title : ''; };
    const tags = new Map(), names = new Map(), items = [], skipped = [], ignored = [], shared = []; let sections = 0, section = '', lastArea = '', unread = 0, lastOnly = 0, noType = 0, late = 0;
    (existing || []).forEach(m => { if (m.tag) tags.set(key(m.tag), { old: m }); names.set(key(m.name) + '|' + key(C.areaOf(m)), { old: m, tag: key(m.tag) }); });
    const oldNames = new Map((existing || []).filter(m => m.name).map(m => [key(m.name), m]));
    const count = r => r.reduce((a, c) => a + (c ? 1 : 0), 0), filled = body.map(count), mid = filled.slice().sort((a, b) => a - b)[filled.length >> 1] || 0;
    const critVals = body.map(r => get(r, 'crit')).filter(Boolean), critNum = critVals.length > 0 && critVals.every(v => /^[123]$/.test(v));
    const dayFirst = ['last', 'next'].some(f => body.some(r => { const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(get(r, f)); return m && +m[1] > 12; })), today = C.today();
    const both = /hp|horse|caballo/i.test(title('hp')), firstReal = filled.findIndex(n => n > 1);   // "HP/kW" over a column of plain numbers: they are horsepower
    const aside = (list, n, r, why, extra) => list.push(Object.assign({ row: n, name: r.find(Boolean), why }, extra));
    const line = (r, n) => {
      const text = r.find(Boolean), forced = force.has(n);
      if (!forced) {
        if (n < 0) { if (count(r)) aside(ignored, n, r, 'above'); return; }
        if (headKey && r.join('\u0001') === headKey) return aside(ignored, n, r, 'head');
        if ((filled[n] === 1 && /^(grand )?total|^page \d|^pagina \d|^end of/i.test(text)) || (/^(grand |sub ?)?total\b[^a-z]*$/i.test(text || '') && (get(r, 'tag') === text || !/[a-z]/i.test(get(r, 'tag'))))) return aside(ignored, n, r, 'total');
        const alone = filled[n] === 1, titled = alone && TITLE.test(plain(text)), place = !titled && alone && (PLACE.test(plain(text)) || /:$/.test(text)), machine = alone && !place && !['other', null].includes(guessType('', text)) && !(text === text.toUpperCase() && !/\d/.test(text)) && !/^[a-z ]+s$/i.test(text);
        // the first line of a sheet, with nothing beside it and a table under it, is the sheet's title
        if (alone && det.head < 0 && mid >= 2 && n < firstReal && !place && !machine && (titled || n < firstReal - 1 || !filled.some((c, i) => c === 1 && i > n))) return aside(ignored, n, r, 'title');
        if (alone && mid >= 2 && filled[n + 1] > 1 && !machine && (mid >= 3 || place || det.head < 0) && !(at.tag != null && r[at.tag] && codeish(r[at.tag]))) { section = text.replace(/:$/, '').slice(0, 60); sections++; lastArea = ''; return aside(ignored, n, r, 'area'); }
      }
      let name = get(r, 'name').slice(0, 80), tag = get(r, 'tag').slice(0, 40), area = get(r, 'area').slice(0, 60); const kind = get(r, 'type');
      if (area) lastArea = area; else if (det.fill && lastArea) area = lastArea; if (!area) area = section;
      // PM list with blanks under the machine: the row belongs to the machine above
      const rawFreq = get(r, 'freq'), ev = every(rawFreq, title('freq')), task = (get(r, 'task') || (at.task == null ? leftover(rawFreq) : '')).slice(0, 120); if (rawFreq && !ev) unread++;
      let pm = null;
      if (ev) {
        const last = date(get(r, 'last'), dayFirst); let next = date(get(r, 'next'), dayFirst); if (!next && last) next = C.addEvery(last, ev);
        pm = { title: task || T('Regular PM'), every: ev, last: last && last <= today ? last : '', next: next || '', late: !!(next && next < today) }; if (!task) pm.bare = true;
      }
      // A date with no timing next to it can't start a PM. Keep it where the crew will see it.
      const lone = ev ? '' : date(get(r, 'last'), dayFirst); let keptLast = ''; if (lone && lone <= today) keptLast = T('Last PM on your list: {day}', { day: C.toDate(lone).toLocaleDateString(window.AceLocale ? window.AceLocale() : undefined, { month: 'short', day: 'numeric', year: 'numeric' }) });
      if (!name && !tag) { const prev = items[items.length - 1]; if (!forced && pm && task && prev) return void prev.pms.push(pm); if (!forced) { if (r.some(Boolean)) aside(skipped, n, r, 'noname'); return; } name = text.slice(0, 80); }
      const type = ammonia(guessType(kind, name || get(r, 'notes')), r.join(' '));
      if (!name) name = type && kind ? kind + ' ' + tag : tag;
      const hpRaw = get(r, 'hp'); let hp = number(hpRaw); if (hp != null && (/kw/i.test(hpRaw) || (/kw/i.test(title('hp')) && !both && !/hp/i.test(hpRaw)))) hp = Math.round(hp * 1.341 * 10) / 10;
      const vr = get(r, 'volts'), notes = [get(r, 'notes'), rawFreq && !ev ? rawFreq : '', keptLast].filter(Boolean).join('. ').slice(0, 1000), it = { name, tag, area, location: get(r, 'location').slice(0, 80), type: type || 'motor', guess: !!type, maker: get(r, 'maker').slice(0, 60), model: get(r, 'model').slice(0, 60), serial: get(r, 'serial').slice(0, 60),
        hp: hp > 0 && hp < 50000 ? hp : null, rpm: (v => v > 0 && v < 40000 ? v : null)(number(get(r, 'rpm'))), volts: /^\s*[\d.,]+\s*(v\w*)?\s*$/i.test(vr) ? number(vr) : vr.slice(0, 30) || null, crit: crit(get(r, 'crit'), critNum), notes, pms: pm ? [pm] : [] };
      const tk = key(tag), nk = key(name) + '|' + key(area), byTag = tk ? tags.get(tk) : null, byName = !tk || (names.has(nk) && !names.get(nk).tag) ? names.get(nk) || (!tk && oldNames.has(key(name)) && !area ? { old: oldNames.get(key(name)) } : null) : null;
      const hit = byTag || byName, who = hit && (hit.old || hit.item);
      if (hit && !forced) {
        // One tag on two different machines, or two lines that differ on the plate, are two machines. Both come in and the second is flagged.
        const wrote = get(r, 'name'), twin = who => !['serial', 'model', 'hp', 'location'].some(k => it[k] && who[k] && key(String(it[k])) !== key(String(who[k]))), same = byTag ? !wrote || (hit.old ? alike(wrote, who.name) || key(who.tag) === key(who.name) : key(wrote) === key(who.name)) : twin(who) || (hit.more || []).some(twin);
        if (same) {
          if (hit.item && pm && !hit.item.pms.some(p => p.title === pm.title && C.everyLabel(p.every) === C.everyLabel(pm.every))) return void hit.item.pms.push(pm);
          return aside(skipped, n, r, hit.old ? 'have' : 'twice', { name: tag && tag !== name ? name + ' (' + tag + ')' : name });
        }
        if (byTag) { it.flag = 'tag'; shared.push({ tag, names: [who.name, name] }); } else { it.flag = 'name'; (hit.more = hit.more || []).push(it); }
      }
      if (it.location && key(it.location) === key(it.area)) it.location = '';
      items.push(it); if (keptLast) lastOnly++; if (tk && !tags.has(tk)) tags.set(tk, { item: it }); if (!names.has(nk)) names.set(nk, { item: it, tag: tk }); if (!type) noType++;
    };
    rows.slice(0, Math.max(0, det.head)).forEach((r, i) => line(r, i - top)); body.forEach(line);
    // "Pkg line 1" and "PKG LINE 1" are one room. The plant's own spelling wins, then the one used most.
    const spell = new Map(), vote = (a, n) => { const k = key(a); if (!k) return; const m = spell.get(k) || new Map(); m.set(a, (m.get(a) || 0) + n); spell.set(k, m); }; (existing || []).forEach(m => vote(C.areaOf(m), 1e6)); items.forEach(x => vote(x.area, 1));
    items.forEach(x => { const m = spell.get(key(x.area)); if (m) x.area = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]; });
    const pms = items.reduce((a, x) => a + x.pms.length, 0); items.forEach(x => x.pms.forEach(p => { if (p.late) late++; }));
    return { items, skipped, ignored, shared, sections, unread, lastOnly, noType, late, pms, bare: items.reduce((a, x) => a + x.pms.filter(p => p.bare).length, 0), areas: new Set(items.map(x => key(x.area)).filter(Boolean)).size, cut: rows.length - det.head - 1 > MAX_ROWS };
  }

  // ---------- what a line like "Monthly" really means: the starter check for that kind of machine, on the list's own timing ----------
  const DAILY = /^(hoist|lift)-daily$/, LAW = /^(hoist|lift|boiler|gen|nh3)$/;   // for these, never stretch a check past its own timing
  const careOf = t => t.care || t.note || '';
  const srcOf = t => ((t.src || []).length ? t.src.map(s => `${s.name} (${s.says}): ${s.url}`).join('\n') : "Ace's starting point");
  const fromTpl = (t, m) => (window.AceTemplates.fields ? window.AceTemplates.fields(t, m) : { title: t.title, every: t.every, minutes: t.minutes, steps: t.steps, lockout: t.lockout, qualified: t.qualified, certified: t.certified, care: careOf(t), tpl: t.id, src: srcOf(t) });
  function checksOf(it) {
    const L = window.AceTemplates, all = L && L.forType ? L.forType(it.type) : [], used = new Set(), out = [];
    (it.pms || []).forEach(p => {
      const days = C.everyDays(p.every), base = { every: p.every, last: p.last || '', next: p.next || '', late: !!p.late, sheet: true, named: !p.bare }; let t = null;
      const pool = all.filter(x => !used.has(x.id) && (days < 5 || !x.extra));
      if (p.bare) {
        const off = x => Math.abs(Math.log(C.everyDays(x.every) / days)) + ((x.lockout || x.certified) && C.everyDays(x.every) > days * 1.5 ? .7 : 0), ok = LAW.test(it.type) ? pool.filter(x => C.everyDays(x.every) >= days * .9) : pool;
        t = (ok.length ? ok : LAW.test(it.type) ? [] : pool).slice().sort((a, b) => off(a) - off(b) || !!b.core - !!a.core)[0] || null;
        if (!t && pool.length) { t = pool.slice().sort((a, b) => C.everyDays(b.every) - C.everyDays(a.every))[0]; base.every = t.every; }
        if (t) { used.add(t.id); out.push(Object.assign(fromTpl(t, it), base)); return; }
      }
      // They named the task: keep their words. Borrow the steps when one of ours is plainly the same job, else the task itself is the step.
      const w = [...wordsOf(p.title)].filter(x => !/^(check|inspect|look|the|and|for|service|revisar)$/.test(x)), like = x => { const y = wordsOf(x.title); return w.filter(k => y.has(k)).length; };
      if (!p.bare && w.length) t = pool.filter(x => like(x) >= Math.min(2, w.length)).sort((a, b) => like(b) - like(a))[0] || null;
      if (t) used.add(t.id);
      out.push(Object.assign(t ? fromTpl(t, it) : { minutes: 10, steps: p.bare ? [] : [p.title], src: 'sheet' }, { title: p.title }, base));
    });
    return out;
  }

  // ---------- add and undo ----------
  const workday = (from, n) => { let d = from; for (let i = 0; i < n; ) { d = C.addEvery(d, { n: 1, unit: 'day' }); if (C.toDate(d).getDay() % 6) i++; } return d; };
  const record = it => { const m = { id: S.uid(), name: it.name || it.tag || 'Machine', type: it.type || 'motor', log: [], created: Date.now() }; ['tag', 'area', 'location', 'maker', 'model', 'serial', 'hp', 'rpm', 'volts', 'crit', 'notes'].forEach(k => { if (it[k] != null && it[k] !== '') m[k] = it[k]; }); return m; };
  // One real PM from a check. paused+wait: made now so nothing from the list is lost, but off until the crew has room (see AceSetup.cover).
  function makePm(machineId, c, next, wait) {
    const last = c.last && C.toDate(c.last); if (last) last.setHours(12);
    const p = C.addPm({ machineId, title: c.title, every: c.every, next, last: last ? +last : null, minutes: c.minutes, steps: c.steps, lockout: c.lockout, qualified: c.qualified, certified: c.certified, care: c.care, tpl: c.tpl, src: c.src, weekdays: c.weekdays && c.every.unit === 'day', paused: !!wait }, { save: false });
    if (p) { if (c.certified) p.certified = true; if (c.care != null) p.care = c.care; if (c.sheet) p.sheet = true; if (c.named) p.named = true; if (wait) p.wait = true; } return p;
  }
  function add(siteId, items) {
    const site = S.site(siteId) || S.currentSite(), out = { siteId: site.id, machines: [], pms: [] }, list = [];
    items.forEach(it => { const m = record(it); site.machines.push(m); out.machines.push(m.id); checksOf(it).forEach(c => list.push({ id: m.id, c, every: c.every, wd: !!(c.weekdays && c.every.unit === 'day'), minutes: c.minutes || 10, area: it.area || '', crit: it.crit === 'A', start: !c.late && c.next ? c.next : '' })); });
    if (window.AceSetup) window.AceSetup.schedule(list, { site }); else { let n = 0; list.forEach(x => { x.start = x.start || workday(C.today(), 1 + (n++ % 10)); }); }
    list.forEach(x => { const p = makePm(x.id, x.c, x.start); if (p) out.pms.push(p.id); });
    S.save(); return out;
  }
  function undo(r) {
    const site = r && S.site(r.siteId); if (!site) return 0; const ids = new Set(r.machines), pm = new Set(r.pms), t = Date.now(), n = site.machines.length;
    // a machine someone already worked on stays
    (site.wos || []).forEach(w => ids.delete(w.machineId)); site.machines.forEach(m => { if (ids.has(m.id) && (m.log || []).length) ids.delete(m.id); });
    site.machines = site.machines.filter(m => !ids.has(m.id)); site.machines.forEach(m => { if (ids.has(m.parentId)) delete m.parentId; });
    if (site.pms) { site.gone = site.gone || {}; site.pms = site.pms.filter(p => { const go = ids.has(p.machineId) || (pm.has(p.id) && !p.last && !(site.wos || []).some(w => w.pmId === p.id)); if (go) site.gone[p.id] = t; return !go; }); }
    S.save(); return n - site.machines.length;
  }
  function template() {
    const rows = [['Machine', 'Tag', 'Area', 'Type', 'Make', 'Model', 'Serial', 'HP', 'RPM', 'Volts', 'Criticality', 'PM frequency', 'Last PM', 'Notes'], ['Air compressor 1', 'AC-1', 'Compressor room', 'Air compressor', '', '', '', '50', '1780', '460', 'A', 'Monthly', '', 'Runs all day'],
      ['Hot water pump 1', 'P-101', 'Boiler room', 'Pump', '', '', '', '15', '3500', '460', 'A', 'Every 3 months', '', ''], ['Exhaust fan 2', 'EF-2', 'Roof', 'Belt-driven fan', '', '', '', '7.5', '1750', '460', 'C', '', '', 'Belt size is on the guard']];
    save('machine-list.csv', '\ufeff' + rows.map(r => r.map(c => /[",]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join(',')).join('\r\n') + '\r\n'); return rows;
  }
  function save(name, text) { const b = new Blob([text], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a'); a.download = name; a.href = URL.createObjectURL(b); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

  // ---------- the screen ----------
  App.css('import', `
    .imp h2:focus { outline: none; } .imp [hidden] { display: none; }
    .view-setup .imp-act { margin: 0 -16px; padding: 26px 16px calc(12px + env(safe-area-inset-bottom)); bottom: 0; background: linear-gradient(180deg, transparent, var(--bg) 24px); pointer-events: none; } .view-setup .imp-act > * { pointer-events: auto; } @media (min-width: 900px) { .view-setup .imp-act .big { width: 340px; margin-left: auto; } }
    .imp-drop { display: grid; gap: 12px; } .imp-drop textarea { min-height: 132px; border-radius: 16px; border: 2px dashed var(--control-line); background: var(--surface-2); padding: 16px; line-height: 1.4; }
    .imp-over textarea { border-color: var(--ace-red); background: color-mix(in srgb, var(--ace-red) 6%, var(--surface)); }
    .imp-or { display: flex; align-items: center; gap: 12px; color: var(--muted); font-weight: 700; } .imp-or::before, .imp-or::after { content: ''; flex: 1; height: 1px; background: var(--line-2); }
    .imp-say { margin: 0 0 14px; color: var(--ink-2); }
    .imp-found { padding: 16px 18px 18px; } .imp-found h2 { font-size: 1.5rem; font-weight: 800; letter-spacing: -.02em; margin: 0 0 2px; } .imp-found p { margin: 0 0 12px; color: var(--steel-muted); }
    .imp-prev { list-style: none; margin: 0; padding: 0; display: grid; gap: 1px; border-radius: 14px; overflow: hidden; }
    .imp-prev li { display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 6px 12px; background: rgba(255,255,255,.07); } .imp-art { width: 46px; height: 46px; flex: none; display: grid; place-items: center; } .imp-art svg { width: 100%; height: 100%; }
    .imp-prev b { display: block; overflow-wrap: anywhere; line-height: 1.25; } .imp-prev small { display: block; color: var(--steel-muted); overflow-wrap: anywhere; } .imp-prev .imp-pm { flex: none; max-width: 34%; text-align: right; font-weight: 700; font-size: .82rem; color: #fff; }
    .imp-facts { list-style: none; margin: 14px 2px 6px; padding: 0; display: grid; gap: 8px; } .imp-facts li { display: flex; gap: 10px; align-items: flex-start; } .imp-facts .ic { width: 20px; height: 20px; margin-top: 2px; color: var(--ok-ink); } .imp-facts .no .ic { color: var(--muted); } .imp-facts details { flex: 1; } .imp-facts summary { cursor: pointer; font-weight: 600; min-height: 28px; } .imp-facts ul { margin: 6px 0 0; padding-left: 18px; color: var(--ink-2); }
    .imp-out { margin: 14px 0 6px; padding: 14px 16px 16px; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); } .imp-out + .imp-out { margin-top: 12px; } .imp-out h3 { margin: 0 0 4px; font-size: 1.08rem; font-weight: 800; } .imp-out p { margin: 0 0 6px; color: var(--ink-2); } .imp-out ul { list-style: none; margin: 0; padding: 0; } .imp-out li { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 6px 0; } .imp-out li + li { border-top: 1px solid var(--line); } .imp-out li b { display: block; overflow-wrap: anywhere; line-height: 1.25; } .imp-out small { color: var(--muted); } .imp-out li .btn { flex: none; min-height: 48px; } .imp-out summary { min-height: 48px; display: flex; align-items: center; font-weight: 700; cursor: pointer; } .imp-out > .btn { margin-top: 10px; }
    .imp-cols { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow); overflow: hidden; }
    .imp-cols li { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 12px; align-items: center; padding: 10px 14px; } .imp-cols li + li { border-top: 1px solid var(--line); }
    .imp-cols b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .imp-cols small { display: block; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .imp-cols select { font-weight: 600; }
    .imp-more { margin: 10px 0 0; } .imp-more > summary { min-height: 48px; display: flex; align-items: center; font-weight: 700; cursor: pointer; padding: 0 4px; }
    .imp-tog { display: flex; align-items: center; gap: 12px; min-height: 56px; margin: 10px 0 0; padding: 6px 4px; font-size: 1rem; color: var(--ink); }
    .imp-bad { margin: 0 0 12px; } .imp-done { text-align: center; padding: 8px 0; } .imp-done h2 { font-size: 1.6rem; font-weight: 800; letter-spacing: -.02em; }
    .imp-act { margin-top: 16px; } .ace-sheet .imp-act { position: sticky; bottom: calc(-18px - env(safe-area-inset-bottom)); margin: 16px -16px calc(-18px - env(safe-area-inset-bottom)); padding: 12px 16px calc(14px + env(safe-area-inset-bottom)); background: var(--surface); z-index: 3; }
    @media (min-width: 900px) { .view .imp-map { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 24px; align-items: start; } }`);
  const typeName = k => { const t = typeList().find(x => x.key === k); return t ? T(t.name) : ''; };
  const art = k => { try { return window.AceArt.thumb(k, { size: 46 }) || ''; } catch (e) { return ''; } };
  const n1 = (n, one, many) => n === 1 ? T(one) : T(many, { n: n.toLocaleString(window.AceLocale()) });
  const WHY = { have: 'Already in your plant', twice: 'In your list twice', noname: 'No name or tag', above: 'Above the headings', head: 'The headings again', total: 'A total or page line', title: 'The title of the list', area: 'Used as an area name' };

  function mount(el, o) {
    o = o || {}; let src = null, sheetNo = 0, rows = [], det = null, res = null, openSkip = false, force = new Set();
    const existing = () => (o.existing ? o.existing() : S.currentSite().machines);
    const box = document.createElement('div'); box.className = 'imp'; el.append(box);
    function start(err, text) {
      box.innerHTML = `${err ? `<p class="notice warn imp-bad" role="alert">${esc(err)}</p>` : ''}<p class="imp-say">${esc(T('Copy the rows in Excel or Google Sheets and paste them here. Any layout works. A plain list of names works too.'))}</p>
        <div class="imp-drop"><label class="sr-only" for="impText">${esc(T('Paste your list'))}</label><textarea id="impText" spellcheck="false" autocapitalize="off" placeholder="${esc(T('Paste your list here'))}"></textarea>
        <button class="btn btn-primary btn-block big" data-go hidden>${esc(T('Read my list'))}</button><div class="imp-or"><span>${esc(T('or'))}</span></div>
        <button class="btn btn-block btn-lg" data-file>${App.ic('sheet')}${esc(T('Pick a file'))}</button><input type="file" hidden accept=".csv,.tsv,.txt,.xlsx,.xlsm,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
        <button class="btn btn-ghost" data-tpl>${esc(T('Get a sample file to fill in'))}</button></div><p class="hint">${esc(T('Your list stays on this device.'))}</p>`;
      const ta = box.querySelector('textarea'), go = box.querySelector('[data-go]'), inp = box.querySelector('input[type=file]'), drop = box.querySelector('.imp-drop'); if (text) { ta.value = text; go.hidden = false; }
      ta.addEventListener('paste', e => { const t = e.clipboardData && e.clipboardData.getData('text/plain'); if (t && !ta.value.trim() && /\S\s*[\r\n]\s*\S/.test(t)) { e.preventDefault(); fromText(t); } });
      ta.oninput = () => { go.hidden = !ta.value.trim(); }; go.onclick = () => fromText(ta.value);
      box.querySelector('[data-file]').onclick = () => inp.click(); inp.onchange = () => { if (inp.files && inp.files[0]) fromFile(inp.files[0]); }; box.querySelector('[data-tpl]').onclick = () => { template(); UI.toast(T('Sample file saved. Fill it in, then pick it here.')); };
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('imp-over'); }; drop.ondragleave = () => drop.classList.remove('imp-over'); drop.ondrop = e => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) { e.preventDefault(); fromFile(f); } drop.classList.remove('imp-over'); };
    }
    function fromText(t) { src = { sheets: [{ name: '', rows: () => parse(t) }] }; return use(0, t); }
    async function fromFile(f) { box.innerHTML = `<div class="empty" role="status">${esc(T('Reading your list...'))}</div>`; try { src = await read(f); await use(src.start || 0); } catch (e) { if (!(e instanceof Kind)) console.warn('import', e); start(e instanceof Kind ? e.message : XLS()); } }
    async function use(i, text) {
      sheetNo = i; force = new Set(); let r = src.sheets[i].rows(); if (r && r.then) r = await r; rows = r; det = detect(rows); res = build(rows, det, existing());
      if (!res.items.length && !res.skipped.length) return start(T('No machines found in that. Copy the rows with the machine names and paste them here.'), text && text.length < 5000 ? text : ''); map(true);
    }
    function map(first) {
      const it = res.items, sel = c => `<li><span><b>${esc(c.title || T('Column {n}', { n: c.i + 1 }))}</b><small>${esc(c.samples.join(', '))}</small></span><select data-col="${c.i}" aria-label="${esc(T('What is in {c}', { c: c.title || T('Column {n}', { n: c.i + 1 }) }))}">${FIELDS.map(([k, l]) => `<option value="${k}"${k === c.field ? ' selected' : ''}>${esc(T(l))}</option>`).join('')}</select></li>`;
      const used = det.cols.filter(c => c.field), rest = det.cols.filter(c => !c.field && c.samples.length), sk = res.skipped, wasOpen = (box.querySelector('.imp-more') || {}).open;
      const fact = (ok, h) => `<li class="${ok ? '' : 'no'}">${App.ic(ok ? 'check' : 'x')}${h}</li>`, f = [];
      if (res.areas) f.push(fact(1, `<span>${esc(n1(res.areas, 'Adds 1 area', 'Adds {n} areas'))}</span>`)); if (res.pms) f.push(fact(1, `<span>${esc(n1(res.pms, 'Adds 1 PM with its schedule', 'Adds {n} PMs with their schedules'))}</span>`));
      if (res.late) f.push(fact(1, `<span>${esc(n1(res.late, '1 PM is past due by the dates in your list. It gets a new date soon.', '{n} PMs are past due by the dates in your list. They get new dates, spread out so no week is buried.'))}</span>`));
      if (res.unread) f.push(fact(0, `<span>${esc(n1(res.unread, '1 PM timing could not be read. It is in the notes of that machine.', '{n} PM timings could not be read. They are in the notes of those machines.'))}</span>`)); if (res.noType && it.length) f.push(fact(0, `<span>${esc(n1(res.noType, '1 machine gets the plain motor drawing until you pick its kind', '{n} machines get the plain motor drawing until you pick their kind'))}</span>`));
      if (res.lastOnly) f.push(fact(1, `<span>${esc(T('Your list says when PMs were last done but not how often. The dates go in the notes of each machine.'))}</span>`));
      if (res.bare) f.push(fact(1, `<span>${esc(T('Where your list says how often but not what, the steps come from our checks for that kind of machine.'))}</span>`));
      // Two machines on one tag, and every row that is not coming in: said in the open, with the names and a way to add it.
      const outs = sk.concat(res.ignored.filter(x => x.why !== 'head')), row = x => `<li><span class="grow"><b>${esc(x.name)}</b><small>${esc(T(WHY[x.why]))}</small></span><button class="btn btn-sm" type="button" data-force="${x.row}" aria-label="${esc(T('Add {x}', { x: x.name }))}">${esc(T('Add it'))}</button></li>`, few = sk.slice(0, 5), more = sk.slice(5, 200).concat(outs.slice(sk.length, sk.length + 60));
      const left = `${res.shared.length ? `<div class="imp-out"><h3>${esc(n1(res.shared.length, '2 machines share a tag', '{n} tags are on more than one machine'))}</h3><p>${esc(T('Both come in. Fix the tag when you are standing there.'))}</p><ul>${res.shared.slice(0, 5).map(x => `<li><span class="grow"><b>${esc(x.tag)}</b><small>${esc(T('{a} and {b}', { a: x.names[0], b: x.names[1] }))}</small></span></li>`).join('')}</ul></div>` : ''}
        ${outs.length ? `<div class="imp-out" data-left>${sk.length ? `<h3>${esc(n1(sk.length, '1 row is left out', '{n} rows are left out'))}</h3><ul>${few.map(row).join('')}</ul>` : ''}
          ${more.length ? `<details${openSkip ? ' open' : ''} data-skip><summary>${esc(sk.length > 5 ? T('See all of them') : n1(more.length, 'See 1 row that is not a machine', 'See {n} rows that are not machines'))}</summary><ul>${more.map(row).join('')}</ul></details>` : ''}
          ${sk.length > 1 ? `<button class="btn btn-block" type="button" data-forceall>${esc(T('Add these anyway'))}</button>` : ''}</div>` : ''}`;
      if (res.cut) f.push(fact(0, `<span>${esc(T('Only the first {n} rows were read', { n: MAX_ROWS.toLocaleString(window.AceLocale()) }))}</span>`));
      box.innerHTML = `${src.sheets.length > 1 ? `<div class="field"><label for="impSheet">${esc(T('Sheet'))}</label><select id="impSheet">${src.sheets.map((s, i) => `<option value="${i}"${i === sheetNo ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>` : ''}
        <div class="imp-map"><div><div class="steel imp-found"><h2 tabindex="-1">${esc(it.length ? n1(it.length, '1 machine to add', '{n} machines to add') : T('Nothing new to add'))}</h2><p>${esc(it.length ? it.length > 5 ? T('Here are the first few. Look right?') : T('Look right?') : T('Every row is already in your plant, or has no name. Check the columns below.'))}</p>
          ${it.length ? `<ul class="imp-prev">${it.slice(0, 5).map(m => `<li><span class="imp-art">${art(m.type)}</span><span class="grow"><b>${esc(m.name)}</b><small>${esc([m.tag, m.area || (m.guess ? typeName(m.type) : ''), m.hp && T('{n} HP', { n: m.hp })].filter(Boolean).join(' · '))}</small></span>${m.pms.length ? `<span class="imp-pm">${esc(m.pms.length > 1 ? T('{n} PMs', { n: m.pms.length }) : T(C.everyLabel(m.pms[0].every)))}</span>` : ''}</li>`).join('')}</ul>` : ''}</div>${left}${f.length ? `<ul class="imp-facts">${f.join('')}</ul>` : ''}</div>
        <div><div class="sec" style="margin-top:14px"><h2>${esc(T('What each column is'))}</h2></div><ul class="imp-cols">${used.map(sel).join('')}</ul>
          ${det.cols.some(c => c.field === 'area') && det.looksMerged ? `<label class="imp-tog"><input type="checkbox" data-fill${det.fill ? ' checked' : ''}><span>${esc(T('Blank areas use the one above'))}</span></label>` : ''}
          ${rest.length ? `<details class="imp-more"${wasOpen || !used.some(c => c.field === 'name') ? ' open' : ''}><summary>${esc(n1(rest.length, '1 column is skipped', '{n} columns are skipped'))}</summary><ul class="imp-cols">${rest.map(sel).join('')}</ul></details>` : ''}</div></div>
        <div class="imp-act${o.page ? ' sticky-act' : ''}">${it.length ? `<button class="btn btn-primary btn-block big" data-add>${esc(n1(it.length, 'Add 1 machine', 'Add {n} machines'))}</button>` : ''}${o.page && it.length ? '' : `<button class="btn ${it.length ? 'btn-ghost' : 'btn-lg'} btn-block" data-again>${esc(T('Try another list'))}</button>`}</div>${o.page && it.length ? `<button class="btn btn-ghost btn-block" data-again>${esc(T('Try another list'))}</button>` : ''}`;
      box.querySelectorAll('[data-col]').forEach(s => { s.onchange = () => { const c = det.cols.find(x => x.i === +s.dataset.col); det.cols.forEach(x => { if (x !== c && s.value && x.field === s.value) x.field = ''; }); c.field = s.value; if (s.value === 'area') det.looksMerged = det.looksMerged || rows.slice(det.head + 1, det.head + 60).some(r => !r[c.i]); again(`[data-col="${c.i}"]`); }; });
      const fill = box.querySelector('[data-fill]'); if (fill) fill.onchange = () => { det.fill = fill.checked; again('[data-fill]'); };
      const sh = box.querySelector('#impSheet'); if (sh) sh.onchange = () => use(+sh.value).catch(() => start(XLS()));
      box.querySelectorAll('[data-force]').forEach(b => { b.onclick = () => { force.add(+b.dataset.force); again('.imp-found h2'); UI.toast(T('Added to the list')); }; });
      const fa = box.querySelector('[data-forceall]'); if (fa) fa.onclick = () => { const n = res.skipped.length; res.skipped.forEach(x => force.add(x.row)); again('.imp-found h2'); UI.toast(n1(n, '1 row added to the list', '{n} rows added to the list')); };
      const sd = box.querySelector('[data-skip]'); if (sd) sd.ontoggle = () => { openSkip = sd.open; };
      box.querySelectorAll('[data-again]').forEach(b => { b.onclick = () => { src = null; openSkip = false; start(); box.querySelector('textarea').focus(); }; });
      const ab = box.querySelector('[data-add]'); if (ab) ab.onclick = () => { ab.disabled = true; o.onAdd(res.items, box); };
      if (first) { const h = box.querySelector('h2'); try { h.focus({ preventScroll: true }); } catch (e) {} if (o.page && window.scrollTo) window.scrollTo(0, 0); }
    }
    const again = focus => { const y = window.scrollY, p = box.closest('.ace-sheet'), py = p && p.scrollTop; res = build(rows, det, existing(), { force }); map(); if (p) p.scrollTop = py; else window.scrollTo(0, y); const e = box.querySelector(focus); if (e) e.focus({ preventScroll: true }); };
    start(); return { fromText, fromFile, get result() { return res; } };
  }
  function sheet(o) {
    o = o || {}; const siteId = S.currentSite().id, sh = UI.sheet(T('Bring in a list'), ''), el = sh.querySelector('.sheet-body'); let api;
    const run = () => { el.innerHTML = ''; api = mount(el, { onAdd(items) {
      const r = add(siteId, items); el.innerHTML = `<div class="imp-done"><h2 tabindex="-1">${esc(n1(r.machines.length, '1 machine added', '{n} machines added'))}</h2><p class="muted">${esc(r.pms.length ? n1(r.pms.length, '1 PM is on the schedule.', '{n} PMs are on the schedule.') : T('Next, pick the PMs they need.'))}</p>
        ${r.machines.some(id => !C.pmsFor(id).length) ? `<button class="btn btn-primary btn-block big" data-pms>${esc(T('Pick PMs for them'))}</button>` : `<button class="btn btn-primary btn-block big" type="button" data-close>${esc(T('Done'))}</button>`}<div class="row" style="margin-top:10px"><a class="btn grow" href="#machines" data-close>${esc(T('See machines'))}</a><button class="btn grow" data-undo>${esc(T('Undo'))}</button></div></div>`;
      sh.scrollTop = 0; el.querySelector('h2').focus(); App.refresh && UI.isOpen() && refreshBehind();
      const pb = el.querySelector('[data-pms]'); if (pb) pb.onclick = () => { UI.close(); if (window.AceSetup) window.AceSetup.cover(r.machines.filter(id => !C.pmsFor(id).length)); };
      el.querySelector('[data-undo]').onclick = () => { const n = undo(r); refreshBehind(); run(); UI.toast(n1(n, '1 machine taken back out', '{n} machines taken back out')); };
      if (o.onDone) o.onDone(r);
    } }); };
    const refreshBehind = () => { const v = App.cur(); if (v && v.name !== 'setup') App.refresh(); };
    run(); return Object.assign(sh, { importer: () => api });
  }
  window.AceImport = { sheet, mount, template, add, undo, record, makePm, checksOf, fromTpl, workday, DAILY, core: { parse, read, detect, build, guessType, every, date, number } };
})();
