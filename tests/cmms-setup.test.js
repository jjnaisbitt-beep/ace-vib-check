/* Setup (#setup) and spreadsheet import (AceImport): NODE_PATH=... node tests/cmms-setup.test.js */
'use strict';
const zlib = require('zlib');
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');

const streams = w => { w.DecompressionStream = DecompressionStream; };
const fresh = async (hash, storage) => { const s = new Session({ storage }); const p = await s.open('app/work/#' + (hash || 'setup'), { beforeParse: streams }); return { s, p, w: p.window, I: p.window.AceImport, K: p.window.AceImport && p.window.AceImport.core, S: p.window.AceStore, C: p.window.AceCMMS }; };
const plain = x => JSON.parse(JSON.stringify(x));
const go = (K, text, have) => { const rows = K.parse(text), det = K.detect(rows); return Object.assign({ rows, det, f: Object.fromEntries(det.cols.filter(c => c.field).map(c => [c.field, c.i])) }, K.build(rows, det, have || [])); };
const type = (p, sel, v) => { const e = p.$(sel); e.value = v; e.dispatchEvent(new p.window.Event('input', { bubbles: true })); };
const has = (w, k) => w.AceTypes.list.some(t => t.key === k);
let A;

// ---------- reading ----------
test('CSV: quoted commas, doubled quotes, line breaks inside a cell, BOM', async () => {
  A = await fresh('today'); const r = go(A.K, '\ufeffAsset Name,Asset #,Location,Notes\r\n"Pump, hot water",P-1,Boiler room,"Says ""do not grease""\nSee Sam"\r\nBoiler 1,B-1,Boiler room,\r\n');
  assert.equal(r.items.length, 2); assert.equal(r.items[0].name, 'Pump, hot water'); assert.equal(r.items[0].tag, 'P-1'); assert.equal(r.items[0].area, 'Boiler room'); assert.equal(r.items[0].notes, 'Says "do not grease" See Sam');
});
test('semicolons with decimal commas, tabs, pipes and a sep= line', () => {
  const s = go(A.K, 'Equipo;Área;HP;Marca\nBomba 1;Calderas;7,5;WEG\nBomba 2;Calderas;1.750,0;WEG\n'); assert.equal(s.items.length, 2); assert.equal(s.items[0].hp, 7.5); assert.equal(s.items[0].area, 'Calderas'); assert.equal(s.items[0].maker, 'WEG');
  assert.equal(go(A.K, 'Machine\tTag\tHP\nFan, roof\tF-1\t5\nFan, wall\tF-2\t3').items[0].name, 'Fan, roof'); assert.equal(go(A.K, 'Machine|Tag\nFan|F-1\nPump|P-1').items.length, 2);
  assert.equal(go(A.K, 'sep=;\nMachine;Tag\nFan;F-1').items[0].tag, 'F-1');
});
test('title rows above the header, blank rows, repeated headers and totals', () => {
  const r = go(A.K, 'Valley plant equipment list,,,\nPrinted 12/1/2026,,,\n,,,\nEquipment Description,Equip No.,Dept,Mfr\nAir compressor,AC-1,Utilities,Sullair\n,,,\nBoiler,B-1,Utilities,Cleaver\nEquipment Description,Equip No.,Dept,Mfr\nMain conveyor,CV-1,Packaging,\nTotal,3,,\n');
  assert.deepEqual(plain(r.items.map(x => [x.name, x.tag, x.area])), [['Air compressor', 'AC-1', 'Utilities'], ['Boiler', 'B-1', 'Utilities'], ['Main conveyor', 'CV-1', 'Packaging']]); assert.equal(r.skipped.length, 0);
});
test('merged-looking areas carry down, and can be turned off', () => {
  const t = 'Area,Machine,HP\nBoiler room,Boiler 1,\n,Feed pump 1,10\n,Feed pump 2,10\nYard,Well pump,50\n,Gate motor,1\n', rows = A.K.parse(t), det = A.K.detect(rows); assert.equal(det.fill, true);
  assert.deepEqual(plain(A.K.build(rows, det, []).items.map(x => x.area)), ['Boiler room', 'Boiler room', 'Boiler room', 'Yard', 'Yard']); det.fill = false; assert.equal(A.K.build(rows, det, []).items[1].area, '');
});
test('area names on their own row become the area for the rows under them', () => {
  const r = go(A.K, 'Tag,Machine,Make,HP\nBOILER ROOM,,,\nB-1,Boiler,Cleaver,\nP-1,Feed pump,Goulds,10\nPACKAGING,,,\nC-1,Conveyor,Hytrol,2\n'); assert.equal(r.sections, 2); assert.deepEqual(plain(r.items.map(x => x.area)), ['BOILER ROOM', 'BOILER ROOM', 'PACKAGING']);
});
test('a plain list of names works, with commas inside and no heading', () => {
  const r = go(A.K, 'Air compressor 1\nPump, hot water\nBoiler\n\nExhaust fan 3\n'); assert.deepEqual(plain(r.items.map(x => x.name)), ['Air compressor 1', 'Pump, hot water', 'Boiler', 'Exhaust fan 3']); assert.equal(go(A.K, 'Boiler 1').items.length, 1);
});
test('no heading: tag, name and area are told apart by what is in them', () => {
  const r = go(A.K, 'P-101\tHot water pump\tBoiler room\nP-102\tCold water pump\tBoiler room\nAC-1\tAir compressor\tShop\nAC-2\tAir compressor small\tShop\n'); assert.deepEqual(plain(r.items[0]).tag, 'P-101'); assert.equal(r.items[0].name, 'Hot water pump'); assert.equal(r.items[0].area, 'Boiler room');
});
test('Spanish headings and words', () => {
  const r = go(A.K, 'No. de equipo,Descripción,Ubicación,Marca,Modelo,No. de serie,Voltaje,Criticidad,Frecuencia,Último mantenimiento,Observaciones\nB-1,Bomba de agua caliente,Cuarto de calderas,Goulds,3196,X1,460,Alta,Trimestral,2026-12-01,ok\nC-1,Compresor de aire,Taller,Sullair,LS20,X2,230/460,Baja,Mensual,,\n');
  const a = r.items[0]; assert.deepEqual([a.tag, a.name, a.area, a.maker, a.model, a.serial, a.volts, a.crit, a.notes], ['B-1', 'Bomba de agua caliente', 'Cuarto de calderas', 'Goulds', '3196', 'X1', 460, 'A', 'ok']); assert.deepEqual(plain(a.pms[0].every), { n: 3, unit: 'month' }); assert.equal(a.pms[0].next, '2027-03-01');
  assert.equal(r.items[1].type, 'comp'); assert.equal(r.items[1].volts, '230/460'); assert.equal(r.items[1].crit, 'C');
});
test('code column plus description: the code is the tag', () => {
  const r = go(A.K, 'Equipment,Description,Location\nEQ-0001,Hot water pump,B1\nEQ-0002,Chiller,B1\n'); assert.deepEqual([r.items[0].tag, r.items[0].name], ['EQ-0001', 'Hot water pump']);
  const q = go(A.K, 'Equipment,Description\nHot water pump,Feeds the wash line\nChiller,Roof unit\n'); assert.deepEqual([q.items[0].name, q.items[0].notes], ['Hot water pump', 'Feeds the wash line']);
});
test('machine kinds are guessed from names', () => {
  const g = A.K.guessType, w = A.w; const want = { 'Air Compressor #2': 'comp', 'AHU-3 roof': 'hvac', 'Exhaust fan 4': 'belt_fan', 'Main conveyor': 'conveyor', 'Hot water pump': 'frame_pump', 'Cooling tower': 'tower', 'Caldera': 'boiler', 'Montacargas 2': 'lift', 'Gearbox line 3': 'gear', 'Sump pump': 'vert_pump', 'Dust collector': 'dust', 'Emergency generator': 'gen', 'MCC-1': 'panel', 'Bridge crane': 'hoist', 'Mixer 2': 'tank', 'Ammonia compressor': 'nh3', 'NH3-1': 'nh3', 'R-717 screw': 'nh3', 'Refrigeration screw 2': 'nh3', 'Ammonia pump': 'frame_pump', 'Refrigerated air dryer': 'comp', 'VFD fan 2': 'vfd', 'Boiler room exhaust fan': 'belt_fan', 'Compressor room heater fan': 'belt_fan' };
  const bad = Object.entries(want).filter(([n, k]) => has(w, k) && g('', n) !== k).map(([n, k]) => `${n}: ${g('', n)} not ${k}`); assert.deepEqual(bad, []); assert.equal(g('Pump', 'Line 3 unit'), 'frame_pump'); assert.equal(g('', 'Zebra'), null);
});
test('frequencies and dates in the ways people write them', () => {
  const e = (s, h) => { const r = A.K.every(s, h); return r && r.n + ' ' + r.unit; };
  const want = { Monthly: '1 month', M: '1 month', Quarterly: '3 month', '90 days': '3 month', '3 months': '3 month', 'Every 6 months': '6 month', 'Semi-annual': '6 month', Annual: '1 year', '12 months': '1 year', Yearly: '1 year', Weekly: '1 week', 'Every 2 weeks': '2 week', Biweekly: '2 week', Daily: '1 day', '6M': '6 month', '7': '1 week', '30': '1 month', '365': '1 year', 'cada 3 meses': '3 month', Semestral: '6 month', Diario: '1 day', '1W': '1 week' };
  assert.deepEqual(Object.keys(want).filter(k => e(k) !== want[k]).map(k => k + ' -> ' + e(k)), []); assert.equal(e('3', 'Freq (months)'), '3 month'); assert.equal(e('2000 hours'), null); assert.equal(e('as needed'), null);
  const d = A.K.date; assert.equal(d('12/3/2026'), '2026-12-03'); assert.equal(d('25/3/26'), '2026-03-25'); assert.equal(d('3-Dec-26'), '2026-12-03'); assert.equal(d('Dec 3, 2026'), '2026-12-03'); assert.equal(d('46359'), '2026-12-03'); assert.equal(d('2/30/2026'), ''); assert.equal(d('soon'), '');
});
test('duplicates: by tag, by name when there is no tag, against the plant; same name with another tag is kept; one tag on two machines keeps both and says so', () => {
  const have = [{ id: 'x', name: 'Old boiler', tag: 'B-1', type: 'boiler' }, { id: 'y', name: 'Main Fan', type: 'motor' }];
  const r = go(A.K, 'Name,Tag\nBoiler,b 1\nmain fan,\nExhaust fan,EF-1\nExhaust fan,EF-2\nExhaust fan again,EF-1\n', have); assert.deepEqual(plain(r.items.map(x => x.tag)), ['EF-1', 'EF-2', 'EF-1']); assert.deepEqual(plain(r.skipped.map(x => x.why)), ['have', 'have']); assert.equal(r.items[2].flag, 'tag'); assert.deepEqual(plain(r.shared), [{ tag: 'EF-1', names: ['Exhaust fan', 'Exhaust fan again'] }]);
});
test('a PM list with one machine on several rows becomes one machine with several PMs', () => {
  const d = new Date(Date.now() - 2 * 864e5), two = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; const r = go(A.K, 'Asset,Asset ID,PM Task,Frequency,Last Done\nBoiler,B-1,Check water,Weekly,' + two + '\nBoiler,B-1,Clean burner,Annual,1/5/2020\n,,Test relief valve,Quarterly,\nPump,P-1,Grease,3 months,\n'); assert.equal(r.items.length, 2); assert.equal(r.items[0].pms.length, 3); assert.equal(r.pms, 4); assert.equal(r.late, 1); assert.equal(r.items[0].pms[0].title, 'Check water');
});
test('formulas and markup stay plain text', async () => {
  const r = go(A.K, 'Name,Tag\n"=HYPERLINK(""http://x"")",T-1\n<img src=x onerror=alert(1)>,T-2\n\'=1+1,T-3\n'); assert.equal(r.items[0].name, '=HYPERLINK("http://x")'); assert.equal(r.items[2].name, '=1+1');
  const { p, I } = await fresh('today'); const sh = I.sheet(); sh.importer().fromText('Name,Tag\n<img src=x onerror=alert(1)>,T-2\n=1+1,T-3'); await p.settle(); assert.equal(p.$$('.ace-sheet img').length, 0); assert.ok(p.text().includes('<img src=x')); p.assertClean();
});

// ---------- files ----------
function zip(files, store) {
  const loc = [], cen = []; let at = 0;
  Object.entries(files).forEach(([n, t]) => { const nb = Buffer.from(n), raw = Buffer.from(t), b = store ? raw : zlib.deflateRawSync(raw), h = Buffer.alloc(30), c = Buffer.alloc(46); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(store ? 0 : 8, 8); h.writeUInt32LE(b.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nb.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(store ? 0 : 8, 10); c.writeUInt32LE(b.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(at, 42); loc.push(h, nb, b); cen.push(c, nb); at += 30 + nb.length + b.length; });
  const cd = Buffer.concat(cen), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cen.length / 2, 8); e.writeUInt16LE(cen.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...loc, cd, e]);
}
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const book = () => ({ 'xl/workbook.xml': `<workbook ${NS}><sheets><sheet name="Cover" sheetId="1" r:id="rId1"/><sheet name="Equipment" sheetId="2" r:id="rId2"/></sheets></workbook>`, 'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': `<sst ${NS}><si><t>Area</t></si><si><t>Machine</t></si><si><t>Last PM</t></si><si><t>Frequency</t></si><si><r><t>Boiler </t></r><r><t>room</t></r></si><si><t>Boiler &amp; feed</t></si></sst>`, 'xl/styles.xml': `<styleSheet ${NS}><numFmts><numFmt numFmtId="170" formatCode="mm/dd/yy;@"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/></cellXfs></styleSheet>`,
  'xl/worksheets/sheet1.xml': `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Plant list</t></is></c></row></sheetData></worksheet>`,
  'xl/worksheets/sheet2.xml': `<worksheet ${NS}><sheetData><row r="3"><c r="B3" t="s"><v>0</v></c><c r="C3" t="s"><v>1</v></c><c r="D3" t="s"><v>2</v></c><c r="E3" t="s"><v>3</v></c></row><row r="4"><c r="B4" t="s"><v>4</v></c><c r="C4" t="s"><v>5</v></c><c r="D4" s="1"><v>46359</v></c><c r="E4" t="str"><f>A1</f><v>Monthly</v></c></row><row r="5"><c r="C5" t="inlineStr"><is><t>Feed pump</t></is></c></row></sheetData><mergeCells><mergeCell ref="B4:B5"/></mergeCells></worksheet>` });
const file = (w, buf, name) => new w.File([new w.Uint8Array(buf)], name);
test('xlsx: shared and rich text, dates, formulas, merged cells, a cover sheet first', async () => {
  for (const store of [false, true]) { const b = await A.K.read(file(A.w, zip(book(), store), 'list.xlsx')); assert.equal(b.sheets[b.start].name, 'Equipment'); const rows = await b.sheets[b.start].rows(), r = A.K.build(rows, A.K.detect(rows), []); assert.deepEqual(plain(r.items.map(x => [x.name, x.area])), [['Boiler & feed', 'Boiler room'], ['Feed pump', 'Boiler room']]); assert.equal(r.items[0].pms[0].next, '2027-01-03'); }
});
test('files it cannot read say what to do; old Windows and UTF-16 text files open', async () => {
  const want = /save it as CSV and try again/i, no = async (b, n) => assert.rejects(() => A.K.read(file(A.w, b, n)), e => want.test(e.message));
  await no(Buffer.from('PK\u0003\u0004broken'), 'a.xlsx'); await no(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), 'a.xls'); await no(Buffer.from('%PDF-1.4'), 'a.pdf'); await no(zip({ 'a.txt': 'x' }), 'a.xlsx');
  const keep = A.w.DecompressionStream; delete A.w.DecompressionStream; await no(zip(book()), 'a.xlsx'); A.w.DecompressionStream = keep;
  const l = await A.K.read(file(A.w, Buffer.from('M\xe1quina,\xc1rea\nBomba,Ca\xf1er\xeda\n', 'latin1'), 'a.csv')); assert.equal(A.K.build(l.sheets[0].rows(), A.K.detect(l.sheets[0].rows()), []).items[0].area, 'Cañería');
  const u = await A.K.read(file(A.w, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Machine\tTag\nFan\tF-1', 'utf16le')]), 'a.txt')); assert.equal(A.K.parse('x') && u.sheets[0].rows()[1][1], 'F-1');
});

// ---------- the import screen ----------
test('sheet(): preview, fix a column, add, undo', async () => {
  const { p, I, S, C } = await fresh('today'); const n0 = S.currentSite().machines.length; const sh = I.sheet(); sh.importer().fromText('Unit,Thing,Freq\nB-1,Boiler,Monthly\nP-1,Pump,Weekly\n'); await p.settle();
  const col = p.$$('.ace-sheet select[data-col]').find(s => s.dataset.col === '1'); col.value = 'notes'; col.dispatchEvent(new p.window.Event('change', { bubbles: true })); assert.ok(sh.importer().result.items[0].name !== 'Boiler');
  const c2 = p.$('.ace-sheet select[data-col="1"]'); c2.value = 'name'; c2.dispatchEvent(new p.window.Event('change', { bubbles: true })); assert.equal(sh.importer().result.items[0].name, 'Boiler');
  await p.click('.ace-sheet [data-add]'); assert.equal(S.currentSite().machines.length, n0 + 2); assert.equal(C.pms().length, 2); assert.ok(C.pms().every(x => x.next > C.today())); await p.click('.ace-sheet [data-undo]'); assert.equal(S.currentSite().machines.length, n0); assert.equal(C.pms().length, 0); p.assertClean();
});
test('undo keeps a machine somebody already worked on', async () => {
  const { I, S, C, p } = await fresh('today'); const r = I.add(S.currentSite().id, go(I.core, 'Boiler\nPump\nFan').items); C.addJob({ machineId: r.machines[1], title: 'Leak' }); assert.equal(I.undo(r), 2); assert.equal(S.currentSite().machines[0].name, 'Pump'); p.assertClean();
});
test('2,000 rows: read, matched and added fast, saved once', async () => {
  const { I, S, w, p } = await fresh('today'); const K = I.core; const lines = ['Name,Tag,Area,HP,Frequency']; for (let i = 0; i < 2000; i++) lines.push(`"${['Pump', 'Fan', 'Conveyor', 'Air compressor'][i % 4]} ${i}",T-${i},Area ${i % 12},${i % 50},Monthly`); let saves = 0; S.on(() => saves++);
  const t = Date.now(), r = go(K, lines.join('\r\n')), ms = Date.now() - t; const t2 = Date.now(); const a = I.add(S.currentSite().id, r.items); const ms2 = Date.now() - t2; assert.equal(a.machines.length, 2000); assert.equal(a.pms.length, 2000); assert.equal(saves, 1); assert.ok(ms < 1500, 'read ' + ms); assert.ok(ms2 < 3000, 'add ' + ms2); w.AceUI.close(); p.assertClean();
});
test('the sample file reads back cleanly', async () => { const rows = A.I.template(), r = go(A.K, rows.map(x => x.join('\t')).join('\n')); assert.equal(r.items.length, 3); assert.equal(r.items[2].type, 'belt_fan'); assert.equal(r.pms, 2); assert.equal(r.noType, 0); });

// ---------- setup ----------
const tap = async (p, k, n) => { for (let i = 0; i < n; i++) await p.click(`[data-t="${k}"] .su-tap`, 2); };
let B;
test('setup from nothing: name, tap machines, areas, critical, plan, reveal', async () => {
  B = await fresh('setup'); const { p, S, C } = B; type(p, '#suName', 'Test Plant'); type(p, '#suWho', 'Chris'); await p.click('[data-go]'); assert.equal(S.currentSite().name, 'Test Plant'); assert.equal(S.settings().who, 'Chris'); assert.equal(p.window.location.hash, '#setup-machines');
  await tap(p, 'comp', 3); await tap(p, 'boiler', 1); await tap(p, 'frame_pump', 2); await tap(p, 'cc_pump', 1); await p.click('[data-t="comp"] [data-minus]'); assert.equal(p.$('[data-t="comp"] b').textContent, '2'); assert.equal(S.currentSite().machines.length, 0, 'nothing real yet'); await p.settle(300);
});
test('a reload picks up at the same step with nothing lost', async () => {
  const p = await B.s.open('app/work/#setup', { beforeParse: streams }); B.p = p; assert.equal(p.$('[data-t="comp"] b').textContent, '2'); await p.click('[data-next] [data-go]'); await p.click('[data-area="Compressor room"]'); await p.click('[data-allof="comp"]'); await p.click('[data-next] [data-go]'); await p.click('[data-auto]'); await p.click('[data-next] [data-go]'); assert.equal(p.window.location.hash, '#setup-critical');
  assert.ok(p.text().includes('Pump 3'), 'pumps of two kinds share one count'); await p.click(p.$$('.su-mc').find(b => /Boiler 1/.test(b.textContent))); await p.click('[data-next] [data-go]');
});
test('the plan: counts are live, too much gets a kind warning, turning it on makes exactly that', async () => {
  const { p } = B, S = p.window.AceStore, C = p.window.AceCMMS; for (let i = 0; i < 6; i++) if (!p.$('[data-c="hours"] [data-d="-1"]').disabled) await p.click('[data-c="hours"] [data-d="-1"]', 2); await p.click('[data-c="people"] [data-d="-1"]', 2); await p.click('[data-plan="full"]'); assert.match(p.$('.su-fit').textContent, /more than the time you have/); await p.click('[data-best]');
  for (let i = 0; i < 4; i++) await p.click('[data-c="hours"] [data-d="1"]', 2); await p.click('[data-plan="light"]'); const n = parseInt(p.$('.su-num').textContent, 10); assert.ok(n > 5); await p.click('[data-next] [data-go]', 200);
  const site = S.currentSite(); assert.equal(p.window.location.hash, '#setup-done'); assert.equal(site.machines.length, 6); assert.equal(site.pms.length, n); assert.equal(site.setupDraft, undefined); assert.deepEqual(plain(site.machines.filter(m => m.crit === 'A').map(m => m.name)), ['Boiler 1']); assert.deepEqual(plain(site.machines.filter(m => m.type === 'comp').map(m => m.area)), ['Compressor room', 'Compressor room']);
  const next = site.pms.map(x => x.next).sort(); assert.ok(next[0] > C.today()); assert.ok(next.every(d => C.toDate(d).getDay() % 6), 'work days only'); assert.ok(new Set(next).size > 4, 'spread out'); const w1 = next.filter(d => C.diffDays(d, C.today()) <= 7).length; assert.ok(w1 <= n / 2, 'week one is light: ' + w1 + ' of ' + n);
  const boiler = site.machines.find(m => m.type === 'boiler'); assert.equal(C.pmsFor(boiler.id).length, p.window.AceTemplates.starter('boiler', 'standard').length); const made = C.pmsFor(boiler.id)[0]; assert.ok(made.steps.length && made.tpl && made.src); p.assertClean();
});
test('PMs made by setup match the ones the library makes', () => {
  const w = B.p.window, S = w.AceStore, C = w.AceCMMS, t = w.AceTemplates.starter('boiler', 'standard'), b = S.currentSite().machines.find(m => m.type === 'boiler'), tmp = S.addMachine(S.currentSite().id, { name: 'tmp', type: 'boiler' }); w.AceTemplates.apply(tmp.id, t, { start: C.today() });
  const strip = id => plain(C.pmsFor(id)).map(({ id: a, machineId, next, created, updated, steps, ...r }) => Object.assign(r, { steps: steps.map(({ id: i, ...s }) => s) })).sort((x, y) => x.tpl < y.tpl ? -1 : 1); assert.deepEqual(strip(b.id), strip(tmp.id)); S.removeMachine(tmp.id);
});
test('rename on the last screen, run it again to add more, numbering carries on, then undo', async () => {
  const { p } = B, S = p.window.AceStore, C = p.window.AceCMMS; const d = p.$('.su-ren'); d.open = true; d.dispatchEvent(new p.window.Event('toggle')); const i = p.$('.su-ren input'); i.value = 'Big Blue'; i.dispatchEvent(new p.window.Event('change', { bubbles: true })); assert.ok(S.currentSite().machines.some(m => m.name === 'Big Blue'));
  p.window.App.go('setup', 'name'); await p.settle(); assert.match(p.text(), /already has 6 machines/); await p.click('[data-go]'); await tap(p, 'frame_pump', 1); await p.click('[data-next] [data-go]'); await p.click('[data-next] [data-go]'); await p.click('[data-next] [data-go]'); const pm0 = C.pms().length; await p.click('[data-next] [data-go]', 200);
  assert.equal(S.currentSite().machines.length, 7); assert.ok(S.currentSite().machines.some(m => m.name === 'Pump 4')); assert.ok(C.pms().length > pm0); await p.click('[data-undo]'); await p.click('.ace-sheet [data-yes]'); await p.settle(); assert.equal(S.currentSite().machines.length, 6); assert.equal(C.pms().length, pm0); p.assertClean();
});
test('a spreadsheet inside setup fills the plant; how often comes from the list, the steps from the starter checks', async () => {
  const { p, S, C } = await fresh('setup-import'); p.$('.su')._import.fromText('Name,Tag,Area,Criticality,Frequency\nBoiler,B-1,Boiler room,A,Monthly\nFeed pump,P-1,Boiler room,B,\nAir compressor,AC-1,Shop,High,\n'); await p.settle(); await p.click('[data-add]'); assert.equal(p.window.location.hash, '#setup-critical', 'areas are known, so that step is skipped'); assert.equal(p.$$('.su-mc[aria-pressed="true"]').length, 2);
  await p.click('[data-next] [data-go]'); await p.click('[data-next] [data-go]', 200); const s = S.currentSite(), by = t => s.machines.find(m => m.tag === t); assert.equal(s.machines.length, 3); const b1 = C.pmsFor(by('B-1').id); assert.ok(b1.length > 3, 'the other checks stay on'); assert.ok(b1.every(x => x.steps.length)); assert.equal(b1.filter(x => x.sheet).length, 1); assert.deepEqual(plain(b1.find(x => x.sheet).every), { n: 1, unit: 'month' }); assert.equal(new Set(b1.map(x => x.tpl)).size, b1.length, 'none doubled'); assert.ok(C.pmsFor(by('AC-1').id).length > 1); assert.equal(by('P-1').crit, 'B'); p.assertClean();
});
test('Pick PMs for them: machines already in the plant get PMs without being added twice', async () => {
  const { p, S, C, I, w } = await fresh('today'); const r = I.add(S.currentSite().id, go(I.core, 'Boiler\nPump').items); w.AceSetup.cover(r.machines); await p.settle(); await p.click('[data-next] [data-go]'); await p.click('.su-mc'); await p.click('[data-next] [data-go]'); await p.click('[data-next] [data-go]', 200); assert.equal(S.currentSite().machines.length, 2); assert.ok(r.machines.every(id => C.pmsFor(id).length > 0)); assert.equal(S.machine(r.machines[0]).crit, 'A'); assert.match(p.text(), /Your plan is ready/); p.assertClean();
});
test('works while the PM library is missing', async () => {
  const { p, S, w } = await fresh('setup'); delete w.AceTemplates; await p.click('[data-go]'); await tap(p, 'motor', 2); for (let i = 0; i < 4; i++) await p.click('[data-next] [data-go]', 100); assert.equal(S.currentSite().machines.length, 2); assert.match(p.text(), /Your plant is ready/); p.assertClean();
});
test('ten critical at most, and steps without machines go back to picking', async () => {
  const { p, w } = await fresh('setup-critical'); assert.match(p.text(), /What do you have/); await tap(p, 'motor', 12); w.App.go('setup', 'critical'); await p.settle(); for (const b of p.$$('.su-mc')) await p.click(b, 1); assert.equal(p.$$('.su-mc[aria-pressed="true"]').length, 10); p.assertClean();
});
test('a list with more than ten critical machines asks which ten, and the others keep their mark', async () => {
  const { p, S } = await fresh('setup-import'); p.$('.su')._import.fromText('Name,Area,Criticality\n' + Array.from({ length: 14 }, (_, i) => `Pump ${i},Shop,High`).join('\n')); await p.settle(); await p.click('[data-add]'); assert.match(p.text(), /marks 14 as critical/); await p.click('.su-mc'); for (let i = 0; i < 2; i++) await p.click('[data-next] [data-go]', 150);
  assert.equal(S.currentSite().machines.filter(m => m.crit === 'A').length, 14); assert.match(p.text(), /Your plan is ready/); p.assertClean();
});
test('on the sample plant, setup starts a new plant and leaves the sample alone', async () => {
  const { p, S } = await fresh('today'); S.addSite({ id: 'demo-x', name: 'Valley Foods', demo: true, machines: [{ id: 'm1', name: 'Pump 1', type: 'motor', log: [] }] }); p.window.App.go('setup'); await p.settle(); type(p, '#suName', 'Mine'); await p.click('[data-go]'); assert.equal(S.currentSite().name, 'Mine'); await tap(p, 'motor', 1); await p.settle(300); assert.equal(S.site('demo-x').machines.length, 1); assert.equal(S.site('demo-x').setupDraft, undefined); assert.ok(S.currentSite().setupDraft); p.assertClean();
});

// ---------- the first-time review ----------
const weekLoad = (w, n) => { const C = w.AceCMMS, o = Array(n).fill(0), t = C.today(); C.pms().filter(p => !p.paused).forEach(p => { let d = p.next, g = 0; while (g++ < 500) { const i = Math.max(0, Math.floor((C.diffDays(d, t) - 1) / 7)); if (i >= n) break; if (C.everyDays(p.every) > 1 || C.toDate(d).getDay() % 6) o[i] += p.minutes || 10; d = C.addEvery(d, p.every); } }); return o; };
const through = async (p, n) => { for (let i = 0; i < n; i++) await p.click('[data-next] [data-go]', 60); };
test('no headings: "25hp" is a rating and never a tag, the title is not a machine, and no pump goes missing', () => {
  const r = go(A.K, 'My equipment list - DO NOT DELETE\t\t\nFeed pump A\tGoulds 3196\t25hp\nFeed pump B\tGoulds 3196\t25hp\nMain conveyor\t\t5hp\nQuincy 1\tQSI-245\t50hp\nQuincy 2\tQSI-245\t50hp\nCarton erector\tABB\t2hp');
  assert.deepEqual(plain(r.items.map(x => [x.name, x.hp, x.tag])), [['Feed pump A', 25, ''], ['Feed pump B', 25, ''], ['Main conveyor', 5, ''], ['Quincy 1', 50, ''], ['Quincy 2', 50, ''], ['Carton erector', 2, '']]); assert.deepEqual(plain(r.ignored.map(x => x.why)), ['title']); assert.equal(r.items[0].model, 'Goulds 3196');
});
test('every row is either a machine, part of one, or listed with a reason; any of them can be added anyway', () => {
  const t = 'Plant list,,,\nTag,Machine,Make,HP\nBOILER ROOM,,,\nB-1,Boiler,Cleaver,\n,Cooling tower,,\nP-1,Feed pump,Goulds,10\nP-1,Feed pump,Goulds,10\n,,Acme,5\nTotal,5,,\n', r = go(A.K, t);
  assert.deepEqual(plain(r.items.map(x => x.name)), ['Boiler', 'Cooling tower', 'Feed pump'], 'a machine alone on its row is not an area'); assert.deepEqual(plain(r.skipped.map(x => x.why)), ['twice', 'noname']); assert.deepEqual(plain(r.ignored.map(x => x.why)), ['above', 'area', 'total']); assert.equal(r.items.length + r.skipped.length + r.ignored.length + 1, 9);
  const f = A.K.build(r.rows, r.det, [], { force: new Set(r.skipped.map(x => x.row)) }); assert.equal(f.items.length, 5); assert.equal(f.skipped.length, 0);
});
test('one tag typed on two machines: both come in, each with its own PM', () => {
  const r = go(A.K, 'Asset\tDescription\tPM Freq\n100\tBoiler\tmonthly\n100\tCooling tower fan\tweekly\n101\tPump\tyearly'); assert.deepEqual(plain(r.items.map(x => [x.name, x.pms.length])), [['Boiler', 1], ['Cooling tower fan', 1], ['Pump', 1]]); assert.equal(r.shared.length, 1);
});
test('HP/kW headings read plain numbers as HP, kW alone is converted, and one room has one spelling', () => {
  assert.equal(go(A.K, 'Name\tHP/kW\nPump 1\t25\nPump 2\t30').items[0].hp, 25); assert.equal(go(A.K, 'Name\tkW\nPump 1\t11\nPump 2\t30').items[0].hp, 14.8); assert.equal(go(A.K, 'Name\tHP/kW\nPump 1\t11 kW\nPump 2\t30').items[0].hp, 14.8);
  const r = go(A.K, 'Machine\tArea\nPump\tPkg Line 1\nFan\tpkg line 1\nMixer\tPKG LINE 1\nPress\tPkg Line 1'); assert.equal(r.areas, 1); assert.ok(r.items.every(x => x.area === 'Pkg Line 1'));
});
test('an ammonia machine never gets air compressor checks, even when only the plate says so', () => {
  const r = go(A.K, 'Name\tMake\tNotes\nCompressor 1\tFrick\tR-717\nCompressor 2\tSullair\t\n'); assert.equal(r.items[0].type, 'nh3'); assert.equal(r.items[1].type, 'comp');
});
test('the import screen shows what is left out in the open and adds it on a tap', async () => {
  const { p, I } = await fresh('today'); const sh = I.sheet(); sh.importer().fromText('Name,Tag\nPump,P-1\nPump,P-1\nFan,F-1\nBoiler,F-1\n'); await p.settle(); assert.match(p.text(), /1 row is left out/); assert.match(p.text(), /In your list twice/); assert.match(p.text(), /2 machines share a tag/); assert.match(p.text(), /Fan and Boiler/); assert.equal(sh.importer().result.items.length, 3);
  await p.click('.ace-sheet [data-force]'); assert.equal(sh.importer().result.items.length, 4); assert.doesNotMatch(p.text(), /left out/); p.assertClean();
});
test('crew hours are people times hours, saved once; an old one-person number is put right', async () => {
  const { p, S, s } = await fresh('setup'); type(p, '#suName', 'Two of us'); await p.click('[data-go]'); await tap(p, 'motor', 2); await through(p, 4); await p.settle(100); assert.deepEqual(plain(S.currentSite().crew), { people: 2, hours: 2, total: 4 }); assert.equal(S.currentSite().crewHours, 4); p.assertClean();
  S.updateSite(S.currentSite().id, { crew: { people: 3, hours: 2 }, crewHours: 2 }); const q = await s.open('app/work/#board', { beforeParse: streams }); assert.equal(q.window.AceStore.currentSite().crewHours, 6);
});
test('a long list starts with ten that fit the crew, the rest wait and say when, and turning them on loses nothing', async () => {
  const { p, S, C, w } = await fresh('setup-import'), kinds = ['Pump', 'Boiler', 'Exhaust fan', 'Air compressor', 'Conveyor']; p.$('.su')._import.fromText('Name,Tag,Area,Frequency\n' + Array.from({ length: 120 }, (_, i) => `${kinds[i % 5]} ${i},T-${i},Area ${i % 6},${i % 3 ? 'Monthly' : ''}`).join('\n')); await p.settle(); await p.click('[data-add]', 400); await p.click('[data-next] [data-go]');
  assert.equal(p.$('[data-plan][aria-checked="true"]').dataset.plan, 'first'); assert.match(p.$('.su-sum').textContent, /machines wait/); await p.click('[data-next] [data-go]', 300);
  const s = S.currentSite(), on = C.pms().filter(x => !x.paused); assert.equal(s.machines.length, 120); assert.ok(C.load() <= s.crewHours * 60 * 1.02, 'fits: ' + C.load()); assert.ok(on.length && on.every(x => x.steps.length)); const q = w.AceSetup.waiting(); assert.ok(q.n >= 110 && q.n < 120); assert.ok(q.when > C.today()); assert.match(p.text(), /Add checks to more machines/); assert.ok(C.pms().filter(x => x.wait).length >= 70, 'their timing is kept');
  const held = q.next.filter(m => C.pmsFor(m.id).some(x => x.wait)); S.updateSite(s.id, { crewHours: 40 }); w.App.go('setup', 'more'); await p.settle(400); assert.equal(w.location.hash, '#setup-plan'); await p.click('[data-next] [data-go]', 300); assert.equal(w.AceSetup.waiting().n, q.n - 10); assert.ok(held.length && held.every(m => C.pmsFor(m.id).every(x => !x.paused && !x.wait) && C.pmsFor(m.id).length > 1)); assert.equal(s.machines.length, 120);
  await p.click('[data-undo]'); await p.click('.ace-sheet [data-yes]'); await p.settle(); assert.equal(w.AceSetup.waiting().n, q.n, 'undo puts them back to waiting'); assert.ok(held.every(m => C.pmsFor(m.id).length === 1)); p.assertClean();
});
test('the first 12 weeks stay close to the average, and a second round fills around the first', async () => {
  const { p, S, C, w } = await fresh('setup'); type(p, '#suName', 'Even'); await p.click('[data-go]'); await tap(p, 'frame_pump', 4); await tap(p, 'belt_fan', 3); await tap(p, 'comp', 2); await tap(p, 'boiler', 1); await through(p, 2); for (const i of [0, 7, 9]) await p.click(p.$$('.su-mc')[i], 2); await through(p, 2); await p.settle(200);
  const even = () => { const l = weekLoad(w, 12), avg = C.load(); assert.ok(Math.max(...l) <= Math.max(avg * 1.4, avg + 45), 'avg ' + avg + ' weeks ' + l); assert.ok(l[0] <= avg, 'week one is easy: ' + l[0] + ' of ' + avg); }; even(); const a = C.load();
  w.App.go('setup'); await p.settle(); assert.match(p.text(), /What do you have/, 'adding more starts at the pictures'); await tap(p, 'motor', 6); await tap(p, 'conveyor', 3); await through(p, 3); assert.match(p.$('.su-sum').textContent, /PMs you run now/); assert.ok(p.$('.su-weeks u'), 'what runs already is in the chart'); await through(p, 1); await p.settle(200); assert.ok(C.load() > a); const l = weekLoad(w, 12); assert.ok(Math.max(...l) <= Math.max(C.load() * 1.4, C.load() + 45), 'avg ' + C.load() + ' weeks ' + l); p.assertClean();
});
test('Finish later says it is saved, with how far you got', async () => {
  const { p, S, w } = await fresh('setup'); type(p, '#suName', 'Plant B'); await p.click('[data-go]'); await tap(p, 'motor', 4); await p.click('[data-later]'); w.location.hash = '#today'; await p.settle(100); assert.match(p.text(), /4 machines so far/); assert.equal(w.AceSetup.progress().n, 4); assert.equal(S.currentSite().setupDraft.items.length, 4); w.App.go('more'); await p.settle(); assert.match(p.text(), /Keep building Plant B/); p.assertClean();
});
test('the ending: a real check today, a one-tap backup, and one quiet Ace line', async () => {
  const { p, S, C, w } = await fresh('setup'); type(p, '#suName', 'Hook'); type(p, '#suWho', 'Ana'); await p.click('[data-go]'); await tap(p, 'frame_pump', 2); await through(p, 2); await p.click('.su-mc'); await through(p, 2); await p.settle(200);
  assert.equal(p.$$('.su-ace').length, 1); assert.ok(p.$('a[href="#askace-walkdown"]')); assert.equal(S.get().lastBackup, undefined); await p.click('[data-copy]', 200); assert.ok(S.get().lastBackup > 0); assert.match(p.text(), /You have a copy/);
  await p.click('[data-try]', 200); assert.match(w.location.hash, /^#job-/); const j = C.job(w.location.hash.slice(5)); assert.equal(j.kind, 'pm'); assert.ok(!j.lockout && !j.qualified && j.steps.length); assert.equal(S.machine(j.machineId).crit, 'A'); C.closeJob(j.id, { ok: true, by: 'Ana' }); w.App.go('setup', 'done'); await p.settle(); assert.equal(p.$('[data-try]'), null, 'done once is done'); p.assertClean();
});
test('lift trucks and hoists: the daily look is a switch, and it counts', async () => {
  const { p, C } = await fresh('setup'); await p.click('[data-go]'); await tap(p, 'lift', 2); await through(p, 3); const n = () => parseInt(p.$('.su-num').textContent, 10), a = n(), b = p.$('[data-daily]'); assert.ok(b.checked); b.checked = false; b.dispatchEvent(new p.window.Event('change', { bubbles: true })); assert.equal(n(), a - 2); await through(p, 1); await p.settle(150); assert.ok(C.pms().length && C.pms().every(x => x.every.unit !== 'day')); p.assertClean();
});

// ---------- restore and hand-off ----------
const bak = S => JSON.stringify(S.exportJSON());
const pickBackup = async (p, text) => { const i = p.$('#importFile'), f = new p.window.File([text], 'b.json', { type: 'application/json' }); Object.defineProperty(i, 'files', { value: [f], configurable: true }); i.dispatchEvent(new p.window.Event('change')); await p.settle(120); };
test('restoring on a wiped phone keeps the plant name and asks no needless question', async () => {
  const x = new Session(), a = await x.open('app/work/#today'), S = a.window.AceStore; S.updateSite('main', { name: 'Tulare Canning' }); S.addMachine('main', { name: 'Boiler' }); a.window.AceCMMS.addPm({ machineId: S.currentSite().machines[0].id, title: 'Look' }); const text = bak(S);
  const y = new Session(), b = await y.open('app/settings/#backup'); await pickBackup(b, text); assert.equal(b.$('#rReplace'), null); await b.click('#rMerge', 120); const T = b.window.AceStore; assert.equal(T.sites().length, 1); assert.equal(T.currentSite().name, 'Tulare Canning'); assert.equal(T.currentSite().pms.length, 1); b.assertClean();
});
test('two plants are never mixed, and the same backup twice does not double', async () => {
  const x = new Session(), a = await x.open('app/work/#today'), S = a.window.AceStore; S.updateSite('main', { name: 'Tulare Canning' }); S.addMachine('main', { name: 'Boiler' }); const text = bak(S);
  const y = new Session(), b = await y.open('app/settings/'), T = b.window.AceStore; T.updateSite('main', { name: 'Plant B' }); T.addMachine('main', { name: 'Fan' }); for (let i = 0; i < 2; i++) { await pickBackup(b, text); assert.match(b.text(), i ? /Keeps everything here/ : /Tulare Canning comes in as its own site/); await b.click('#rMerge', 120); }
  assert.deepEqual(plain(T.sites().map(s => [s.name, s.machines.length])), [['Plant B', 1], ['Tulare Canning', 1]]); b.assertClean();
});
test('what was deleted here stays deleted, says so, and comes back when asked', async () => {
  const x = new Session(), a = await x.open('app/work/#today'), S = a.window.AceStore, C = a.window.AceCMMS; S.updateSite('main', { name: 'One' }); const m = S.addMachine('main', { name: 'Pump' }), pm = C.addPm({ machineId: m.id, title: 'Look' }), text = bak(S); await p10(); C.removePm(pm.id);
  let b = await x.open('app/settings/'); await pickBackup(b, text); await b.click('#rMerge', 120); assert.equal((b.window.AceStore.currentSite().pms || []).length, 0); assert.match(b.text(), /1 PM in this file was deleted on this phone, so it stays deleted/); await b.click('#rBack', 120); assert.equal(b.window.AceStore.currentSite().pms.length, 1); b.assertClean();
});
const p10 = () => new Promise(r => setTimeout(r, 10));
test('a result sent back carries the right name, never the name on this device', async () => {
  const x = new Session(), a = await x.open('app/work/#today'), S = a.window.AceStore, C = a.window.AceCMMS, H = a.window.AceHandoff._; S.setSettings({ who: 'Rosa' }); const m = S.addMachine('main', { name: 'Pump' });
  const back = (from, by) => { const j = C.addJob({ machineId: m.id, title: 'Leak', certified: true, care: 'Mind the belt' }), p = H.pack(j, 'back'); assert.equal(p.j.care, 'Mind the belt'); assert.equal(p.j.certified, true); Object.assign(p.j, { status: 'done', done: Date.now(), updated: Date.now() + 1, doneBy: by }); p.f = from; H.apply(H.shape(plain(p))); return C.job(j.id); };
  assert.equal(back('Beto', '').doneBy, 'Beto'); assert.equal(back('Beto', 'Luis').doneBy, 'Luis'); assert.equal(back('', '').doneBy, ''); assert.equal(C.history(m.id).filter(h => h.event === 'done').map(h => h.by).sort().join(), ',Beto,Luis'); a.assertClean();
});
test('More: send this plant, open a link or file, space used, and a nudge after 14 days of new work', async () => {
  const { p, S, w } = await fresh('today'); S.updateSite('main', { name: 'P' }); S.addMachine('main', { name: 'Pump', created: Date.now() - 20 * 864e5 }); w.App.go('more'); await p.settle(); assert.ok(p.$('a[href="#in"]')); assert.match(p.text(), /Storage used/); assert.match(p.text(), /20 days of work are on this device only/); await p.click('#mNudge', 150); assert.equal(p.$('#mNudge'), null); assert.match(p.text(), /Last backup/); await p.click('#mPlant', 100); assert.match(p.text(), /1 machine, 0 PMs, 0 jobs/); p.assertClean();
});
test('last PM dates with no timing are kept in the notes and said out loud, never dropped', async () => {
  const x = await fresh('setup-import'); const r = go(x.K, 'Name,Tag,Last PM\nBoiler,B-1,2025-10-03\nFeed pump,P-1,'); assert.equal(r.lastOnly, 1); assert.match(r.items[0].notes, /Last PM on your list: Oct 3, 2025/); assert.equal(r.items[1].notes, ''); assert.equal(r.items[0].pms.length, 0);
  x.p.$('.su')._import.fromText('Name,Tag,Last PM\nBoiler,B-1,2025-10-03\nFeed pump,P-1,\n'); await x.p.settle(); assert.match(x.p.$('#view').textContent, /but not how often/); assert.equal(go(x.K, 'Name,Frequency,Last PM\nBoiler,Monthly,2025-10-03').lastOnly, 0); x.p.assertClean(); x.s.close();
});
test('a machine moves from one area to another in one tap', async () => {
  const { s, p } = await fresh('setup'); type(p, '#suName', 'Move Co'); await p.click('[data-go]'); await p.click(p.$$('.su-tap')[0]); await p.click(p.$$('.su-tap')[1]); await p.click('[data-go]'); await p.click('[data-auto]');
  await p.click(p.$$('[data-area]').find(b => b.textContent === 'Packaging')); assert.ok(p.$$('[data-move]').length >= 2); const who = p.$('[data-move]').textContent; await p.click('[data-move]');
  assert.ok(p.$$('[data-out]').some(b => b.textContent === who)); assert.ok(!p.$$('[data-move]').some(b => b.textContent === who)); p.assertClean(); s.close();
});
run({ title: 'Setup and spreadsheet import' });
