/* Machines wall, the machine page, the nameplate reader and "Add a machine". */
'use strict';
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const s = new Session(); let p, w, S, C;
const open = async hash => { p = await s.open('app/work/#' + (hash || 'machines')); w = p.window; S = w.AceStore; C = w.AceCMMS; return p; };
const go = async (n, a) => { w.App.go(n, a); await p.settle(30); };
const type = (sel, v, ev) => { const i = p.$(sel); i.value = v; i.dispatchEvent(new w.Event(ev || 'input', { bubbles: true })); return i; };

// Each plate: what a phone gives back, and what must come out. A null must stay blank.
const PLATES = {
  'Baldor, printed grid': ['BALDOR-RELIANCE\nCAT.NO. EM4110T\nSPEC. 40F123X456\nHP 40\nVOLTS 230/460\nAMP 93/46.5\nR.P.M. 1775\nFRAME 324T HZ 60 PH 3\nSER.F. 1.15 CODE G DES B CLASS F\nNEMA-NOM-EFF 94.1 PF 85\nRATING 40C AMB-CONT\nCC 010A USABLE AT 208V 101\nDE BEARING 6312 ODE 6311\nENCL TEFC SN F1807234567',
    { maker: 'Baldor-Reliance', model: 'EM4110T', serial: 'F1807234567', hp: 40, volts: '230/460', amps: '93/46.5', rpm: 1775, frame: '324T', hz: 60, phase: 3, sf: 1.15, code: 'G', insulation: 'F', eff: 94.1, duty: 'Continuous', enclosure: 'TEFC', type: 'motor' }],
  'WEG, HP and kW': ['WEG\nMODEL 07518ET3E365T-W22\nHP 75 kW 55\nRPM 1780\nV 230/460\nFLA 172/86.0\nHz 60 PH 3\nFRAME 364/5T\nS.F. 1.25\nNEMA NOM EFF 95.4%\nINS.CL. F\nENCL TEFC\nDUTY CONT.\nCODE G\nSERIAL NO. 1034567890', { maker: 'WEG', model: '07518ET3E365T-W22', serial: '1034567890', hp: 75, kw: 55, rpm: 1780, amps: '172/86.0', frame: '364/5T', sf: 1.25, eff: 95.4, insulation: 'F' }],
  'dotted letters and a fraction': ['H.P. 7 1/2  R.P.M. 1760\nV 230/460 A 20.4/10.2\n60 HZ 3 PH', { hp: 7.5, rpm: 1760, volts: '230/460', amps: '20.4/10.2', hz: 60, phase: 3 }],
  'US Motors': ['US MOTORS\nID# B07A123R045F-1\nMODEL NO. FD30\nFR 286T TYPE FD ENCL TEFC\nHP 30 RPM 1770\nVOLTS 230/460\nAMPS 71.0/35.5\nHZ 60 PH 3 SF 1.15', { maker: 'US Motors', serial: 'B07A123R045F-1', model: 'FD30', frame: '286T', hp: 30, rpm: 1770, sf: 1.15 }],
  'label, value, label, value': ['HP\n75\nRPM\n3560\nVOLTS\n460\nAMPS\n84\nHZ\n60\nPH\n3\nFRAME\n365TS', { hp: 75, rpm: 3560, volts: 460, amps: 84, hz: 60, phase: 3, frame: '365TS' }],
  'value above its label': ['75\nHP\n1780\nRPM\n460\nVOLTS\n60\nHZ', { hp: 75, rpm: 1780, volts: 460, hz: 60 }],
  'all labels, then all values': ['HP\nRPM\nVOLTS\nAMPS\nHZ\nFRAME\n75\n3560\n460\n84\n60\n365TS', { hp: 75, rpm: 3560, volts: 460, amps: 84, hz: 60, frame: '365TS' }],
  'a header row over a number row': ['HP RPM VOLTS AMPS HZ PH\n75 1780 230/460 172/86 60 3', { hp: 75, rpm: 1780, volts: '230/460', amps: '172/86', hz: 60, phase: 3 }],
  'metric plate, 50 and 60 Hz rows': ['SIEMENS 3~ MOT. 1LE1001-1CB03\nIEC/EN 60034 132M IMB3 IP55\nV Hz A kW cosφ r/min IE-CL\n400 50 14.7 7.5 0.83 1465 IE3\n460 60 14.3 8.6 0.83 1765 IE3', { maker: 'Siemens', model: '1LE1001-1CB03', volts: 460, hz: 60, amps: 14.3, kw: 8.6, rpm: 1765, frame: '132M', enclosure: 'IP55', phase: 3 }],
  'metric plate with decimal commas': ['ABB Motors\n3~Motor M2AA 132 S-4\nNo 3GAA132001-ADA\nIns.cl. F IP 55\nV Hz kW r/min A\n400 D 50 5,5 1455 11,1', { maker: 'ABB', volts: 400, hz: 50, kw: 5.5, hp: 7.5, rpm: 1455, amps: 11.1, insulation: 'F', enclosure: 'IP55' }],
  'kW only': ['KW 55 RPM 1480 V 400/690 A 98/57 HZ 50\nFRAME 250M', { kw: 55, hp: 75, rpm: 1480, volts: '400/690', amps: '98/57', frame: '250M' }],
  'units stuck to numbers': ['460V/3PH/60HZ 5HP 1745RPM 6.6A FRAME 184TC', { volts: 460, phase: 3, hz: 60, hp: 5, rpm: 1745, amps: 6.6, frame: '184TC' }],
  'pump plate': ['GOULDS PUMPS\nMODEL 3196 MTX\nSIZE 3X4-10\nGPM 450 HEAD 120 FT\nS/N 265C1234\nIMP DIA 9.5\nRPM 1780', { maker: 'Goulds', model: '3196 MTX', serial: '265C1234', rpm: 1780, hp: null, volts: null, amps: null, frame: null, type: 'frame_pump' }],
  'compressor package, V/PH/HZ': ['V/PH/HZ: 460/3/60\nMOTOR HP 25\nMODEL SSR-EP25\nINGERSOLL RAND\nROTARY SCREW COMPRESSOR\nSERIAL NUMBER CK1234U05\nMAX PRESSURE 125 PSIG', { maker: 'Ingersoll Rand', model: 'SSR-EP25', serial: 'CK1234U05', hp: 25, volts: 460, phase: 3, hz: 60, type: 'comp' }],
  'close-coupled frame': ['BALDOR\nFRAME 215JM HP 15 RPM 3500 V 230/460 A 36/18 TEFC', { frame: '215JM', hp: 15, rpm: 3500, type: 'cc_pump', enclosure: 'TEFC' }],
  'small single phase, value first': ['1/2 HP 1725 RPM 115/230 V 8.8/4.4 A 1 PH 60 HZ FR 56C SF 1.25 DUTY CONT\nDAYTON MODEL 5K123', { hp: .5, rpm: 1725, volts: '115/230', amps: '8.8/4.4', phase: 1, frame: '56C', sf: 1.25, duty: 'Continuous', maker: 'Dayton', model: '5K123' }],
  'letters read as digits': ['46O V  178O RPM  1O HP 6O HZ', { volts: 460, rpm: 1780, hp: 10, hz: 60 }],
  'big frame, tag line of bearings': ['RELIANCE ELECTRIC DUTY MASTER A-C MOTOR\nFRAME L447T TYPE P DESIGN B\nIDENTIFICATION NO. P44G4951H\nHP 200 VOLTS 460\nRPM 1785 AMPS 226\nAMB 40 C DUTY CONT\nHZ 60 PH 3\nENCL. TEFC SERVICE FACTOR 1.15\nDRIVE END BEARING 90BC03J30X\nOPP. DR. END BEARING 80BC03J30X\nINS CL F', { maker: 'Reliance Electric', serial: 'P44G4951H', hp: 200, volts: 460, rpm: 1785, amps: 226, frame: 'L447T', sf: 1.15, insulation: 'F' }],
  'voltage, current, poles': ['TOSHIBA\n3 PHASE INDUCTION MOTOR\nHP 150 POLES 4 FRAME 445T\nVOLTAGE 460\nCURRENT 169\nRPM 1780 HZ 60\nEFFICIENCY 95.8 S.F. 1.15\nMODEL NO. B1504FLF4UMH\nSERIAL NO. 110901234', { maker: 'Toshiba', hp: 150, volts: 460, amps: 169, phase: 3, frame: '445T', eff: 95.8, model: 'B1504FLF4UMH', serial: '110901234' }],
  'slash lost in the scan': ['LINCOLN MOTORS\nVolts 230 460\nAmps 24.6 12.3\nHP 10', { volts: '230/460', amps: '24.6/12.3', hp: 10, maker: 'Lincoln' }],
  'FLA alone on its line': ['FLA\n62.5/31.2\nVOLTS\n230/460', { amps: '62.5/31.2', volts: '230/460', hp: null }],
  'three voltages, city is not a maker': ['MARATHON ELECTRIC WAUSAU, WISCONSIN\nMOD 5VC145TTDR14523\nHP 2 RPM 1745 V 208-230/460\nFLA 6.2-5.8/2.9 PH 3\nFR 145TC ENCL TEFC INS CL F3 MAX AMB 40C', { maker: 'Marathon', volts: '208-230/460', amps: '6.2-5.8/2.9', frame: '145TC', insulation: 'F', hp: 2 }],
  'vertical hollow shaft': ['VERTICAL HOLLOW SHAFT MOTOR\nU.S. ELECTRICAL MOTORS\nHP 100 RPM 1780 FRAME 404TP\nVOLTS 460 FL AMPS 118', { maker: 'US Motors', hp: 100, amps: 118, frame: '404TP', type: 'vert_pump' }],
  'medium voltage with thousands commas': ['4,160 V 3 PH 60 HZ\n1,250 HP 1,785 RPM\n155 A FRAME 5011L', { volts: 4160, hp: 1250, rpm: 1785, amps: 155, frame: '5011L' }],
  'gearbox: input speed, not output': ['FALK\nENCLOSED GEAR DRIVE\nMODEL 2080Y1-L\nRATIO 25.63\nHP 20 INPUT RPM 1750 OUTPUT RPM 68', { maker: 'Falk', model: '2080Y1-L', hp: 20, rpm: 1750, type: 'gear' }],
  'rated words and stuck r/min': ['RATED VOLTAGE 460V\nRATED CURRENT 27.5A\nOUTPUT 15KW\nSPEED 1765r/min\nFREQ 60Hz\nPHASE 3\nFRAME 160L', { volts: 460, amps: 27.5, kw: 15, hp: 20, rpm: 1765, hz: 60, phase: 3, frame: '160L' }],
  'model and serial under a header': ['MODEL NO. SERIAL NO.\nXJ2200 44-11873', { model: 'XJ2200', serial: '44-11873' }],
  '50 Hz rating on a line of its own': ['BALDOR-RELIANCE\nCAT.NO. EM3774T\nHP 10\nVOLTS 230/460\nAMP 24/12\nR.P.M. 1760\nFRAME 215T HZ 60 PH 3\n50HZ 10HP 190/380V 29.8/14.9A\nSER.F. 1.15 CODE H DES B CLASS F', { hp: 10, volts: '230/460', amps: '24/12', hz: 60, rpm: 1760, frame: '215T' }],
  'a true 50 Hz plate keeps its numbers': ['HP 10 RPM 1450 HZ 50 VOLTS 380 AMPS 15', { hp: 10, volts: 380, amps: 15, hz: 50, rpm: 1450 }],
  'HP(kW) in one label': ['WEG\nMODEL 02518ET3E284TS-W22\nHP(kW) 25(18.5)\nRPM 1770\nV 208-230/460\nHz 60 PH 3\nFRAME 284TS\nENCL TEFC', { hp: 25, kw: 18.5, type: 'motor', frame: '284TS', maker: 'WEG' }],
  'Allis-Chalmers': ['ALLIS-CHALMERS\nHP 500 VOLTS 2300\nRPM 1785 AMPS 113\nFRAME 587US HZ 60 PH 3', { maker: 'Allis-Chalmers', hp: 500, volts: 2300 }],
  'ammonia compressor, R-717': ['FRICK\nROTARY SCREW COMPRESSOR UNIT\nMODEL RWF 177\nREFRIGERANT R-717\nRPM 3550', { maker: 'Frick', type: 'nh3', rpm: 3550 }],
  'ammonia in words': ['VILTER\nAMMONIA COMPRESSOR\nMODEL VSS-451', { type: 'nh3', maker: 'Vilter' }],
  'an ammonia pump is a pump': ['R717 LIQUID PUMP\nMODEL HRP-5040', { type: 'frame_pump' }],
  'explosion proof': ['LEESON\nCLASS I GROUP D\nHP 5 RPM 1740 VOLTS 208-230/460\nFR 184T ENCL XPFC HZ 60 PH 3', { xp: true, hp: 5, enclosure: 'XPFC', insulation: null }],
  // ---- leave it blank ----
  'two speeds: no single HP or RPM': ['HP 25/6.2\nRPM 1760/875\nVOLTS 460', { hp: null, rpm: null, volts: 460 }],
  'two different HPs': ['HP 75\nHP 100', { hp: null }],
  'a label with nothing after it': ['HP\nRPM\nVOLTS', { hp: null, rpm: null, volts: null, type: null }],
  'warning sticker': ['DANGER HIGH VOLTAGE\nKEEP HANDS CLEAR\nDISCONNECT POWER BEFORE SERVICING\nUL LISTED E12345', { volts: null, model: null, serial: null, hp: null, maker: null, type: null }],
  'serial that looks like a voltage': ['S/N 460V123', { serial: '460V123', volts: null }],
  'max speed is not the speed': ['NEW YORK BLOWER COMPANY\nSERIAL K-12345-100\nMAX SAFE SPEED 1938\nCFM 12000', { maker: 'New York Blower', serial: 'K-12345-100', rpm: null, type: null }],
  'transformer kVA is not a code letter': ['KVA 75 VOLTS 480 PHASE 3', { code: null, volts: 480, phase: 3, hp: null }],
  'impossible numbers': ['HP 9999 RPM 12 HZ 90 PH 7 SF 9.5 EFF 12', { hp: null, rpm: null, hz: null, phase: null, sf: null, eff: null }],
  'no-load and locked rotor amps': ['NO LOAD AMPS 12\nLRA 290\nHP 20', { amps: null, hp: 20 }],
  'empty': ['', { hp: null, maker: null, type: null }]
};
test('nameplate reader: ' + Object.keys(PLATES).length + ' plates', async () => {
  await open(); const bad = [];
  Object.entries(PLATES).forEach(([n, [text, want]]) => { const r = w.AceNameplate.parse(text); Object.keys(want).forEach(k => { if (r[k] !== want[k]) bad.push(`${n}: ${k} wanted ${want[k]}, got ${r[k]}`); }); });
  assert.deepEqual(bad, []); assert.equal(w.AceNameplate.parse(PLATES['kW only'][0]).from.hp, 'kw'); [null, undefined, 42, 'x'.repeat(20000), 'HP '.repeat(5000)].forEach(x => w.AceNameplate.parse(x));
});

test('empty plant: one clear way in; a machine can be added with only a name', async () => {
  assert.ok(/Your machines go here/.test(p.text())); await p.click('.first [data-add]'); await p.click('[data-type="motor"]');
  await p.click('.npw [data-save]'); assert.equal(S.currentSite().machines.length, 0, 'no name, no machine'); assert.match(p.$('#npErr').textContent, /name first/); assert.equal(p.$('#npName').getAttribute('aria-invalid'), 'true'); type('#npName', 'Old Bess'); await p.click('.npw [data-save]');
  const m = S.currentSite().machines[0]; assert.equal(m.name, 'Old Bess'); assert.equal(m.type, 'motor'); assert.equal(C.pmsFor(m.id).length, 0); assert.ok(p.$('.npw-done')); w.AceUI.close();
});
test('the full path: type, area, name, scanned plate, criticality, starter PMs, then another like it', async () => {
  let told = null; w.AceNameplate.addSheet({ onDone: m => { told = m; } }); await p.click('[data-type="frame_pump"]'); type('#npArea', 'Boiler house');
  const sug = p.$('.np-sug button'); assert.equal(sug.textContent, 'Boiler feed pump 1'); await p.click(sug); type('#npTag', 'P-201'); await p.click('[data-next]');
  type('#np_scan', PLATES['Baldor, printed grid'][0], 'change'); assert.equal(p.$('#np_hp').value, '40'); assert.ok(p.$('[data-f="hp"]').classList.contains('read'), 'filled fields are marked for checking');
  type('#np_hp', '50'); assert.ok(!p.$('[data-f="hp"]').classList.contains('read')); await p.click('[data-next]'); await p.click('[data-crit="A"]'); await p.click('[data-spare="no"]'); await p.click('[data-next]');
  const n = p.$$('[data-pm]').length; assert.ok(n > 0); await p.click('[data-next]');
  assert.ok(told); const m = S.machine(told.id); assert.equal(m.area, 'Boiler house'); assert.equal(m.hp, 50); assert.equal(m.volts, '230/460'); assert.equal(m.serial, 'F1807234567'); assert.equal(m.crit, 'A'); assert.equal(m.spare, 'no'); assert.equal(C.pmsFor(m.id).length, n);
  await p.click('[data-like]'); assert.equal(p.$('.np-sug button').textContent, 'Boiler feed pump 2'); await p.click('.np-sug button'); await p.click('.npw [data-save]');
  const b = S.currentSite().machines.find(x => x.name === 'Boiler feed pump 2'); assert.equal(b.type, 'frame_pump'); assert.equal(b.area, 'Boiler house'); assert.equal(b.hp, 50); assert.ok(!b.serial); assert.ok(!b.tag); w.AceUI.close();
});
test('closing half way keeps what was typed', async () => {
  w.AceNameplate.addSheet({}); await p.click('[data-type="gear"]'); type('#npName', 'Line 3 drive'); w.AceUI.close(); w.AceNameplate.addSheet({});
  assert.equal(p.$('#npName').value, 'Line 3 drive'); await p.click('[data-next]'); type('#np_hp', '15'); type('#np_maker', 'Falk');
  await open('machines'); w.AceNameplate.addSheet({}); assert.equal(p.$('#np_hp').value, '15', 'a reload keeps it'); assert.equal(p.$('#np_maker').value, 'Falk'); await p.click('[data-back]'); assert.equal(p.$('#npName').value, 'Line 3 drive');
  w.AceUI.close(); w.AceNameplate.addSheet({}); await p.click('[data-over]'); assert.ok(p.$('[data-type]')); w.AceUI.close(); w.AceNameplate.addSheet({}); assert.ok(p.$('[data-type]') && !p.$('[data-over]'), 'start over means gone');
  await p.click('[data-type="gear"]'); type('#npName', 'Kept once'); await p.click('.npw [data-save]'); w.AceUI.close(); w.AceNameplate.addSheet({}); assert.ok(!p.$('[data-over]'), 'a saved machine leaves no draft'); assert.ok(p.$('[data-several]')); w.AceUI.close(); p.assertClean('add sheet');
});
test('an ammonia plate on an air compressor sets it right', async () => {
  const m = S.addMachine(S.currentSite().id, { name: 'Comp 1', type: 'comp' }); w.AceNameplate.plateSheet(m.id); type('#np_scan', PLATES['ammonia compressor, R-717'][0], 'change'); assert.match(p.$('.npw-scan p').textContent, /ammonia/);
  p.$('.npw').dispatchEvent(new w.Event('submit', { cancelable: true })); assert.equal(S.machine(m.id).type, 'nh3');
});
test('setup left half way: Machines says it is saved and how to go on', async () => {
  const s0 = S.currentSite(), keep = s0.machines; s0.machines = []; S.updateSite(s0.id, { setupDraft: { v: 1, name: 'Plant B', items: [{ type: 'motor' }, { type: 'comp' }] } }); w.App.refresh();
  assert.match(p.text(), /Plant B is half built/); assert.match(p.text(), /2 machines/); assert.ok(p.$('a[href="#setup"]')); s0.machines = keep; S.updateSite(s0.id, { setupDraft: null }); w.App.refresh();
});

test('sample plant wall: groups, counts, search, filters, list', async () => {
  await p.session.open('app/demo/'); p = s.current; await p.window.AceDemo.load(); await open('machines');
  const tiles = () => p.$$('.areas .tile, .areas .rows li'); assert.equal(tiles().length, 12); assert.ok(p.$$('.areas h2').some(h => h.textContent === 'Boiler house')); assert.ok(/PM \d+ days? late/.test(p.text()));
  await p.click('[data-f="late"]'); assert.equal(tiles().length, Number(p.$('[data-f="late"] b').textContent)); await p.click('[data-f="late"]'); assert.equal(tiles().length, 12);
  type('#mq', 'nh3'); await p.settle(20); assert.equal(tiles().length, 1); type('#mq', 'zzz'); await p.settle(20); assert.ok(/Nothing matches/.test(p.text())); await p.click('[data-clear]'); assert.equal(tiles().length, 12);
  await p.click('[data-mode="list"]'); assert.equal(p.$$('.rows li').length, 12); await p.click('[data-mode="tiles"]');
  S.updateMachine('demo-m12', { parentId: 'demo-m04' }); w.App.refresh(); assert.equal(p.$$('.areas .wall > .tile').length, 11); assert.ok(p.$('.kids a[href="#machine-demo-m12"]')); p.assertClean('wall');
});
test('machine page: whole story in order, each finished job once, filters', async () => {
  await go('machine', 'demo-m10'); assert.ok(/repairs in 90 days/.test(p.text())); assert.equal(p.$$('.ace-row').length, 1, 'Ace shows up once'); assert.ok(p.$('a[href="#report-demo-m10"]')); assert.ok(p.$('a[href="#tags-demo-m10"]')); assert.ok(p.$('[data-trends]'));
  const st = w.AceMachines.story(S.machine('demo-m10')); for (let i = 1; i < st.length; i++) assert.ok(st[i - 1].t >= st[i].t); const ids = st.filter(e => e.wo).map(e => e.wo); assert.equal(new Set(ids).size, ids.length);
  await p.click('[data-h="fix"]'); assert.ok(p.$$('.tl .ev').every(e => e.dataset.k === 'fix')); assert.ok(/Took out/.test(p.$('.tl').textContent)); assert.ok(/Parts: Roller chain/.test(p.$('.tl').textContent));
  assert.equal(p.$$('.mk[href]').length, 3); const y = w.AceMachines.year(S.machine('demo-m10')); assert.equal(y.parts, 2); p.assertClean('machine');
});
test('condition through time ends where the store says it is now', () => {
  S.allMachines().forEach(({ machine: m }) => { const seg = w.AceMachines.condTrack(m, Date.now() - 365 * 864e5, Date.now()); assert.equal(seg[seg.length - 1].lv, S.condition(m).n, m.name); });
});
test('the main button is the next real step, and a finding does not tell people to do what the button does', async () => {
  await go('machine', 'demo-m03'); assert.ok(p.$('.acts .big[data-makejob]')); assert.ok(p.$('.acts a[href="#report-demo-m03"]')); assert.ok(/4 times harder/.test(p.$('.state').textContent)); assert.ok(!/send this to ace/i.test(p.text())); assert.ok(p.$$('.ace-row').length <= 1);
  const n = C.jobs().length; await p.click('[data-makejob]'); assert.equal(C.jobs().length, n + 1); assert.match(w.location.hash, /^#job-/); const j = C.jobsFor('demo-m03').find(x => x.status !== 'done'); assert.ok(j.from);
  await go('machine', 'demo-m03'); assert.ok(!p.$('[data-makejob]'), 'already a job'); assert.ok(p.$('.acts a.big[href="#report-demo-m03"]'));
  const f = w.AceMachines.finding; assert.equal(f('Bearing wear. Check the grease, and send this to Ace so we can take a look.'), 'Bearing wear. Check the grease.'); assert.equal(f('Desgaste. Revisar grasa, y mandar esto a Ace para que lo veamos.'), 'Desgaste. Revisar grasa.'); assert.equal(f('Send this to Ace now.'), ''); assert.equal(f('Sent to Ace last week.'), 'Sent to Ace last week.');
});
test('a machine that is down is never green: wall and page say Down and lead to the job', async () => {
  const j = C.addJob({ machineId: 'demo-m05', title: 'Seized, will not turn', down: true, prio: 1 }); await go('machines');
  const tile = p.$('.tile a[href="#machine-demo-m05"]'); assert.ok(tile.innerHTML.includes('--lv5')); assert.match(tile.textContent, /Down/); assert.ok(p.$('[data-lamp="demo-m05"]').classList.contains('l5'));
  await go('machine', 'demo-m05'); assert.equal(p.$('.state .lv').textContent, 'Down'); assert.ok(p.$('.mhero .pic').innerHTML.includes('--lv5')); assert.ok(p.$(`.acts a.big[href="#job-${j.id}"]`)); assert.match(p.$('.state').textContent, /Seized/); assert.ok(p.$('.ace-row a[href^="tel:"]'), 'a down machine offers a call'); assert.equal(p.$$('.ace-row').length, 1);
  C.updateJob(j.id, { down: false }); await go('machine', 'demo-m05'); assert.notEqual(p.$('.state .lv').textContent, 'Down');
});
test('no zeros and no empty lanes; a new machine gets the short version', async () => {
  for (const { machine: m } of S.allMachines()) { await go('machine', m.id); assert.ok(p.$$('.story .nums dd').every(d => d.textContent !== '0'), m.name); p.$$('.story .track').forEach(t => assert.ok(t.children.length, m.name + ' has an empty lane')); }
  const m = S.addMachine(S.currentSite().id, { name: 'Brand new', type: 'panel' }); await go('machine', m.id); assert.ok(p.$('.story.lean')); assert.ok(!p.$('.story .yr')); assert.ok(!/Check vibration/.test(p.$('.acts').textContent), 'nothing turns in a panel');
});
test('start next PM: a due one becomes a job, a later one opens its page', async () => {
  await go('machine', 'demo-m02'); const n = C.jobs().length; await p.click('[data-pm]'); assert.equal(C.jobs().length, n + 1); assert.match(w.location.hash, /^#job-/);
  await go('machine', 'demo-m01'); await p.click('[data-pm]'); assert.equal(C.jobs().length, n + 1); assert.match(w.location.hash, /^#pm-/);
});
test('add PM, note, nameplate edit, details edit, delete', async () => {
  await go('machine', 'demo-m10'); let n = C.pmsFor('demo-m10').length; await p.click('[data-addpm]'); await p.click('.msheet input'); p.$('.msheet input').checked = true; await p.click('[data-ok]'); assert.equal(C.pmsFor('demo-m10').length, n + 1);
  await p.click('[data-note]'); type('#ntT', 'Breaker 14, <b>panel</b> B'); p.$('.msheet').dispatchEvent(new w.Event('submit', { cancelable: true })); assert.ok(/Breaker 14, <b>panel<\/b> B/.test(p.$('.tl').textContent)); assert.ok(!p.$('.tl .bd b b'));
  await p.click('[data-plate]'); type('#np_maker', 'Falk'); p.$('.npw').dispatchEvent(new w.Event('submit', { cancelable: true })); assert.equal(S.machine('demo-m10').maker, 'Falk'); assert.equal(S.machine('demo-m10').hp, 7.5);
  await p.click('[data-edit]'); type('#edN', 'Conveyor 5'); type('#edS', 'yes', 'change'); type('#edP', 'demo-m09', 'change'); p.$('.msheet').dispatchEvent(new w.Event('submit', { cancelable: true })); let m = S.machine('demo-m10'); assert.equal(m.name, 'Conveyor 5'); assert.equal(m.parentId, 'demo-m09'); assert.equal(m.route.spare, 'yes');
  await go('machine', 'demo-m09'); assert.ok(p.$('.go a[href="#machine-demo-m10"]')); await p.click('[data-edit]'); assert.ok(![...p.$('#edP').options].some(o => o.value === 'demo-m10'), 'a child cannot become the parent'); w.AceUI.close();
  await go('machine', 'demo-m10'); await p.click('[data-edit]'); await p.click('[data-del]'); assert.ok(S.machine('demo-m10')); await p.click('[data-yes]', 400); assert.equal(S.machine('demo-m10'), null); assert.equal(w.location.hash, '#machines'); assert.ok(C.jobs().some(j => j.machineId === 'demo-m10'));
  await go('machine', 'demo-m10'); assert.ok(/not on this device/.test(p.text())); p.assertClean('edits');
});
test('300 machines: draws and filters quickly, and names are escaped', async () => {
  const site = S.currentSite(); for (let i = 0; i < 290; i++) site.machines.push({ id: 'x' + i, name: i ? 'M ' + i : '<img src=x onerror=alert(1)>', type: 'motor', area: 'A' + (i % 12), log: [{ t: Date.now(), tool: 'vib', level: 1 + i % 5, text: '' }] }); S.save();
  const t = Date.now(); await go('machines'); assert.ok(Date.now() - t < 6000); assert.equal(p.$$('.wall li').length, site.machines.length); assert.ok(!p.$('img[src="x"]')); p.assertClean('300'); s.close();
});
test('history says what was found in the tech\'s words, and long jobs in hours', async () => {
  await open('machines');
  const m = S.addMachine(S.currentSite().id, { name: 'Drive 9', type: 'gear' }), f = C.addPm({ machineId: m.id, title: 'Oil round', every: { n: 1, unit: 'week' }, next: C.today(), steps: [{ text: 'Look for fresh oil', kind: 'check' }] }), r = C.startPm(f.id); C.setStep(r.id, r.steps[0].id, { ok: false, note: 'Seal is weeping' }); C.closeJob(r.id, { by: 'Sam', minutes: 90 });
  await go('machine', m.id); const t = p.$('.tl').textContent; assert.match(t, /Seal is weeping \(Look for fresh oil\)/); assert.doesNotMatch(t, /Found Look for/); assert.match(t, /1 h 30 min/); p.assertClean();
});
run();
