/* The kinds of machine a plant has, and Ace's starter PM library for each.
 * AceTypes     { list:[{key, name, group}], name(key) (in the crew's language), groups:[group name, in order] }
 * AceTemplates { all, forType(type), get(id), starter(type, 'light'|'standard'), weekly(templates) -> minutes a week (pass the whole list, one entry per PM),
 *                apply(machineId, templates or ids, { start:'YYYY-MM-DD', spread:true }) -> [new PMs], fields(template, machine) -> what addPm() needs,
 *                greaseEvery({hp, rpm, hoursPerDay, daysPerWeek}) -> {n, unit}|null, words() -> every string here that a person sees (for es.js) }
 * Template     { id, type, title, every:{n, unit}, minutes, state:'run'|'off'|'lock', lockout, qualified, certified, core, extra, keep, steps, src:[{name, url, says}], note, care }
 *   core       in the 'light' starter: eyes, ears and hand tools, plus a check the law sets. 'standard' is core plus the lockout and electrical ones.
 *   extra      in neither starter, offered in the library: daily rounds and work only some sites need.
 *   keep       a safety check, or one the law, a permit or an insurer asks for. Never suggest doing it less often.
 *   allWeek    a daily check that is due on weekends too, because the machine does not stop for them. Other daily checks skip the weekend.
 *   state      run = machine running, guards on, hands off. off = stopped, no guard removed. lock = locked out, tagged and tried; a step says when to take the lock off to run it.
 *   certified  an outside specialist, licensed tech or appointed inspector does the work; minutes are then the plant crew's own time.
 *   steps      say what to do, so 'Problem' on one always reads right. danger:true = a problem there can hurt someone.
 *   says       'interval' only where the source itself gives this interval; else 'task only', and the note says the interval is ours.
 *   note       where the interval and limits come from (goes in the PM's src).  care = safety and how to, shown before the job starts.
 * Where it all comes from: research/pm-sources.md. A starting point: the maker's manual and the site's rules win. */
(function () {
  'use strict';
  const T = s => (window.AceT ? window.AceT(s) : s);

  // ---------- machine types ----------
  const G = { m: 'Motors and pumps', f: 'Fans, gearboxes and conveyors', a: 'Air, cooling and heat', e: 'Electrical', l: 'Lifting and dock', o: 'Tanks, valves and the rest' };
  const list = [
    ['motor', 'Motor', G.m], ['cc_pump', 'Close-coupled pump', G.m], ['frame_pump', 'Frame-mounted pump', G.m], ['vert_pump', 'Vertical pump motor', G.m],
    ['dd_fan', 'Direct-drive fan', G.f], ['belt_fan', 'Belt-driven fan or blower', G.f], ['gear', 'Gearbox drive', G.f], ['comp', 'Air compressor', G.a],
    ['nh3', 'Ammonia compressor', G.a], ['conveyor', 'Conveyor', G.f], ['chiller', 'Chiller', G.a], ['vfd', 'Variable speed drive', G.e], ['panel', 'Electrical panel or MCC', G.e], ['gen', 'Standby generator', G.e],
    ['tower', 'Cooling tower', G.a], ['boiler', 'Boiler and feed system', G.a], ['dust', 'Dust collector', G.a], ['hvac', 'Rooftop unit or air handler', G.a],
    ['hoist', 'Crane or hoist', G.l], ['lift', 'Lift truck', G.l], ['dock', 'Dock leveler or door', G.l], ['tank', 'Tank or mixer', G.o], ['valve', 'Valve or actuator', G.o], ['other', 'Something else', G.o]
  ].map(([key, name, group]) => ({ key, name, group }));
  const byKey = Object.fromEntries(list.map(t => [t.key, t])), typeOf = k => (Object.prototype.hasOwnProperty.call(byKey, k) ? k : 'other');
  window.AceTypes = { list, groups: Object.values(G), name: k => T(byKey[typeOf(k)].name) };

  // ---------- sources that were opened and read (no link: only ever 'task only', shown as plain text) ----------
  const SRC = {
    BALDOR: ['Baldor-Reliance motor manual MN416', 'https://www.baldor.com/mvc/downloadcenter/files/MN416'],
    USM: ['U.S. Motors vertical motor manual', 'https://www.mitchellewis.com/wp-content/uploads/2021/05/Vertical-US-Motors-Manual.pdf'],
    DOE: ['US DOE motor and drive sourcebook', 'https://www1.eere.energy.gov/manufacturing/tech_assistance/pdfs/motor.pdf'],
    G3196: ['Goulds 3196 pump manual', 'https://www.manualsdir.com/manuals/461625/goulds-pumps-3196-i-frame-iom.html?page=63'],
    AGFLO: ['Goulds Ag-Flo pump manual', 'https://prod.xylem.com/siteassets/brand/goulds-water-technology/resources/manual/im190.pdf'],
    GREEN: ['Greenheck centrifugal fan manual', 'https://archive.org/download/manualsonline-id-5d2489e4-d1d5-4d37-927c-2cd170f2566b/5d2489e4-d1d5-4d37-927c-2cd170f2566b.pdf'],
    TCF995: ['Twin City centrifugal fan manual IM-995', 'https://tcf.com/wp-content/uploads/2018/06/Centrifugal-Fans-IM-995.pdf'],
    TCF191: ['Twin City axial and duct fan manual IM-191', 'https://tcf.com/wp-content/uploads/2022/12/Tubeaxial-Vaneaxial-Duct-Fans-IM-191.pdf'],
    SEW: ['SEW-EURODRIVE gear unit intervals, X series', 'https://download.sew-eurodrive.com/download/html/31981496/en-EN/743401227.html'],
    LS12: ['Sullair LS-12 compressor manual', 'https://www.manualslib.com/manual/1391145/Sullair-Ls-12.html?page=27'],
    LS20: ['Sullair LS-20 compressor manual', 'https://www.manualslib.com/manual/2550140/Sullair-Ls-20.html?page=35'],
    CASB: ['US DOE compressed air sourcebook', 'https://www1.eere.energy.gov/manufacturing/tech_assistance/pdfs/compressed_air_sourcebook.pdf'],
    CA3: ['US DOE compressed air leak tip sheet', 'https://www.energy.gov/sites/prod/files/2014/05/f16/compressed_air3.pdf'],
    CISCO: ['Cisco-Eagle conveyor checklist', 'https://www.cisco-eagle.com/category/8236/conveyor-maintenance-checklist'],
    HYTROL: ['Hytrol conveyor manual, Model TH', 'https://cdn.shopify.com/s/files/1/0948/8586/files/TH.pdf'],
    CVGF: ['Trane CVGF chiller manual', 'https://www.manualslib.com/manual/1532645/Trane-Cvgf500.html?page=116'],
    RTHC: ['Trane RTHC chiller manual', 'https://www.manualslib.com/manual/1584729/Trane-Rthc.html?page=115'],
    RTHY: ['Trane RTHC chiller manual, yearly work', 'https://www.manualslib.com/manual/1584729/Trane-Rthc.html?page=116'],
    ABBS: ['ABB ACS580 drive maintenance schedule', 'https://cdn.shopify.com/s/files/1/0288/8554/files/Maintenance_schedule_ACS580_and_ACH580_drives_rev_C.pdf'],
    ABB07: ['ABB ACS580-07 cabinet drive manual', 'https://www.manualslib.com/manual/1411461/Abb-Acs580-07.html?page=114'],
    PVSD: ['PNNL variable speed drive guide', 'https://www.pnnl.gov/projects/om-best-practices/variable-speed-drives'],
    PHVAC: ['PNNL unitary HVAC guide', 'https://www.pnnl.gov/projects/om-best-practices/unitary-hvac-equipment'],
    PGEN: ['PNNL standby generator guide', 'https://www.pnnl.gov/projects/om-best-practices/standby-generators'],
    ERS: ['NFPA 70B chart as copied by Electrical Reliability Services', 'https://www.electricalreliabilityservices.com/globalassets/documents/ers-website-documents/ers-nfpa-maintenance-chart-en-na-gr-00026-web.pdf'],
    CUM: ['Cummins webinar on NFPA 110 testing', 'https://www.cummins.com/sites/default/files/2021-02/External%20(Final)%20NFPA%20110%20Testing%20and%20service%20requirements%20for%20Standby%20Power%20Systems_12.15.2020.pdf'],
    MNC: ['Marley NC cooling tower schedule', 'https://spxcooling.com/wp-content/uploads/NC-Maintenance-Schedule.pdf'],
    M93: ["Marley cooling tower owner's manual 93-1289", 'https://spxcooling.com/wp-content/uploads/M93-1289.pdf'],
    BG: ['Bell & Gossett boiler feed unit manual', 'https://prod.xylem.com/siteassets/brand/bell-amp-gossett/resources/manual/dn0132f.pdf'],
    CB: ['Cleaver-Brooks boiler feed system maintenance procedure', ''],
    FEMP: ['US DOE FEMP maintenance guide, chapter 9', 'https://www1.eere.energy.gov/femp/pdfs/OM_9.pdf'],
    DFP: ['Donaldson DFPRE dust collector manual', 'https://www.donaldson.com/content/dam/donaldson/dust-fume-mist/literature/australasia/dust-collectors/cartridge/IOM-DFPRE2.pdf'],
    DFO: ['Donaldson Torit Downflo Oval manual', 'https://www.westermans.com/downloads/downflo-oval-dfo-2-8-to-4-128-eng-iom.pdf'],
    O179: ['OSHA 1910.179, overhead and gantry cranes', 'https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.179'],
    O178: ['OSHA 1910.178, powered industrial trucks', 'https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.178'],
    OPIT: ['OSHA sample daily truck checklists', 'https://www.osha.gov/training/library/powered-industrial-trucks/checklist'],
    CAL5031: ['Cal/OSHA Title 8 section 5031, crane inspections', 'https://www.dir.ca.gov/Title8/5031.html'],
    CAL461: ['Cal/OSHA Title 8 section 461, air tank permits', 'https://www.dir.ca.gov/Title8/461.html'],
    NB: ['National Board suggested boiler maintenance log', 'https://www.nationalboard.org/PrintPage.aspx?pageID=240'],
    LOTO: ['OSHA 1910.147, lockout and tagout', 'https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.147'],
    POWER: ['Poweramp VH dock leveler manual', 'https://cdn.shopify.com/s/files/1/0551/6866/3704/files/Poweramp_-Hydraulic-VH-Owners-Manual-4111-0002-2012-01.pdf'],
    RITE: ['Rite-Hite dock leveler maintenance checklist', 'https://arbon.ritehite.com/en/am/products/loading-dock-levelers/planned-maintenance'],
    CHEM: ['Chemineer 3RBTN agitator manual', 'https://assets.nov.com/NCP4N68N/at/g6rt45qxqxrwtgfhx63fgc2q/Manual_530_3RBTN_Style_Agitator.pdf'],
    ROT: ['Rotork actuator manual', 'https://rotork.com/uploads/documents-versions/47748/1/pub002-039-00-0824.pdf'],
    BET: ['Bettis electric actuator checklist', 'https://emerson.com/documents/automation/manuals-bettis-rts-checklist-maintenance-bettis-en-en-7889378.pdf']
  };

  // ---------- small builders ----------
  const all = [], OWN = "Interval is Ace's starting point.";
  const num = (text, unit, lim) => Object.assign({ text, kind: 'reading', unit }, lim || {});
  const pic = text => ({ text, kind: 'photo' });
  const bad = text => ({ text, kind: 'check', danger: true });                         // a problem here can hurt someone, so its follow-up job goes to the top of the list
  const HOT = { warn: 160, alert: 180, dir: 'high' };                                 // bearing housing: every note that uses it says where the numbers come from
  const HOTN = " 160 °F is the top housing temperature in Greenheck's grease table; 180 °F is Ace's, to give you time.";
  // who: op | tech | qe (qualified electrician) | cert (outside specialist or appointed inspector) | qe+cert.  src: 'DOE' = task only, 'DOE*' = the source gives this interval
  // note: where the interval and the limits come from.  care: how to do it safely and well, shown to whoever does the job.
  function add(type, key, title, every, minutes, state, who, steps, src, note, care, opt) {
    const [n, unit] = every.split(' ');
    all.push(Object.assign({ id: type + '-' + key, type, title, every: { n: Number(n), unit }, minutes, state, lockout: state === 'lock', qualified: who.includes('qe'), certified: who.includes('cert'), core: false, extra: false, keep: false,
      steps: steps.map(s => (typeof s === 'string' ? { text: s, kind: 'check' } : s)),
      src: src.split(' ').filter(Boolean).map(k => { const s = SRC[k.replace('*', '')]; return { name: s[0], url: s[1], says: k.endsWith('*') ? 'interval' : 'task only' }; }), note, care: care || '' }, opt || {}));
  }
  const core = { core: true }, extra = { extra: true }, keep = { keep: true }, coreKeep = { core: true, keep: true }, always = { core: true, keep: true, allWeek: true }, extraKeep = { extra: true, keep: true };
  // motor: true lets apply() set the first interval from HP, RPM and hours, see greaseEvery()
  const greaseMotor = (type, src) => add(type, 'grease', 'Grease the motor bearings', '1 year', 30, 'lock', 'tech', [
    'Check for grease fittings; sealed bearings get none', 'Match the grease to the nameplate, never mix types', 'Wipe the fitting clean and open the drain plug', 'Add the measured shot, not until it feels full',
    num('Grease added at each bearing', 'oz'), 'Guards on, people clear, take your lock off, run 15 min', 'Lock out again and refit the drain plug'
  ], src, 'US DOE says yearly for most motors. With the HP, RPM and hours on file, the first interval comes from the table in the Baldor manual.', "Fast, large, hot, dirty or around the clock motors need it sooner. Go by the maker's table for the amount.", { byLoad: true });
  const megger = (type, src, block) => add(type, 'electrical', 'Yearly motor electrical test', '1 year', 45, 'lock', 'qe', [].concat(block ? ['Block the shaft so water cannot spin it backward'] : [], [
    bad('Prove it is dead before you touch the leads'), 'Look for heat marks and loose leads in the motor box', 'Take the motor leads off the drive or starter', num('Insulation to ground, 1 minute', 'megohms', { alert: 5, dir: 'low' }), 'Discharge the windings after the test', 'Compare the reading with last time'
  ], block ? ['Take the shaft block out before your lock comes off'] : []),
  src, OWN + " US DOE's table says every 6 months. U.S. Motors gives 5 megohms as the least for motors under 1000 volts, and 100 megohms at 1000 volts and up.",
  (block ? 'Water spinning the motor also makes voltage at the leads. ' : '') + 'Never test through a drive. Under 5 megohms, do not run it until someone has looked. Over 600 volts, book a testing company.');

  // ---------- motors and pumps ----------
  add('motor', 'weekly', 'Weekly look and listen', '1 week', 3, 'run', 'op', [
    'Listen for new grinding, squeal or hum', 'Look for new shaking', bad('Smell for burning'), 'Look for oil leaks and blocked air', bad('Check the guards are on and tight'), num('Bearing housing temperature', '°F', HOT)
  ], 'DOE', OWN + HOTN, 'Reset the limits once you know what is normal for this motor.', core);
  greaseMotor('motor', 'DOE* BALDOR');
  add('motor', 'mounts', 'Clean it and check the feet', '6 month', 25, 'lock', 'tech', [
    'Clean the air inlets, fan cover and fins', 'Check the hold-down bolts are tight', 'Look for a foot that is not sitting flat', 'Look for loose shims and cracked grout'
  ], 'DOE*', "US DOE checks the foundation every 6 months. Cleaning on the same visit is Ace's idea.", 'Loosen a foot only if it looks loose or the motor shakes, one bolt at a time, and check the alignment after. Blow dirt out at 30 psi or less, eye protection on.');
  megger('motor', 'DOE USM BALDOR');

  add('cc_pump', 'weekly', 'Weekly look and listen', '1 week', 4, 'run', 'op', [
    'Check the seal for drips', 'Listen for new noise or a rattle like gravel', num('Motor bearing housing temperature', '°F', HOT), num('Discharge pressure', 'psi')
  ], 'G3196 AGFLO', OWN + HOTN, 'A rattle like gravel can mean the pump is starved at the inlet.', core);
  add('cc_pump', 'mounts', 'Check bolts and pipe supports', '3 month', 15, 'lock', 'tech', [
    'Check the motor feet and pump bolts are tight', 'Check the supports carry the pipe, not the pump', 'Look for leaks at the flanges and casing', 'Look for rust and cracks in the base'
  ], 'G3196', OWN + ' Goulds gives 3 months for the bolts on a frame mounted pump.', 'Any time the pump is opened, fit a new seal and casing O-ring.');
  greaseMotor('cc_pump', 'DOE* BALDOR AGFLO');
  const curve = (type, note) => add(type, 'curve', 'Yearly pump checkup', '1 year', 30, 'run', 'tech', [
    num('Suction pressure', 'psi'), num('Discharge pressure', 'psi'), num('Flow, if there is a meter', 'gpm'), num('Motor amps on the drive or panel display', 'A'), 'Compare the numbers with the pump curve'
  ], 'G3196*', note, 'A drop from last year can mean wear inside, a plugged suction, a valve that moved or the pump turning backward. Check those first, then plan the repair. No display? Reading amps with a meter is for a qualified electrician.');
  curve('cc_pump', 'Goulds gives this yearly for its 3196, a frame mounted pump.');

  add('frame_pump', 'weekly', 'Weekly look and listen', '1 week', 5, 'run', 'op', [
    'Check the seal or packing for leaks', 'Listen for new noise or a rattle like gravel', 'Check oil level and color in the sight glass', bad('Check the coupling guard is on and tight'), num('Pump bearing housing temperature', '°F', HOT), num('Discharge pressure', 'psi')
  ], 'G3196 AGFLO', OWN + HOTN, 'Packing should drip about 40 to 60 drops a minute. Do not run it dry. Only a trained mechanic adjusts it: small even turns with the pump running, guard on, hands and sleeves clear.', core);
  add('frame_pump', 'service', 'Bearing oil, bolts and alignment', '3 month', 60, 'lock', 'tech', [
    'Drain the old oil and look for water or metal', 'Change the bearing oil to the center of the sight glass', 'If it has grease fittings, add the measured shot', 'Check the foundation and hold-down bolts', 'Check the shaft alignment', 'Put the coupling guard back on and tighten it'
  ], 'G3196* AGFLO*', 'Every 3 months or 2,000 running hours, whichever comes first.', 'Too much oil runs hot, just like too little. Go sooner if the liquid is gritty or eats metal.');
  greaseMotor('frame_pump', 'DOE* BALDOR');
  curve('frame_pump', 'Goulds gives this yearly for its 3196.');

  add('vert_pump', 'weekly', 'Weekly look and listen', '1 week', 4, 'run', 'op', [
    'Listen for new noise', 'Look for new shaking', 'Look for oil on the housing', 'Check the oil shows in the sight glass', num('Top bearing housing temperature', '°F', HOT)
  ], 'USM', OWN + HOTN, 'Read the MIN and MAX level with the motor stopped. Never add oil while it runs.', core);
  add('vert_pump', 'grease', 'Grease the lower bearing, clear screens', '6 month', 60, 'lock', 'tech', [
    'Block the shaft so water cannot spin it backward', 'Clear the air inlets and screens', 'Match the grease to the nameplate, never mix types', 'Open the drain and add the measured shot', num('Grease added at the lower bearing', 'oz'),
    'Take the shaft block out before your lock comes off', 'Run it 15 to 30 minutes with the drain open', 'Lock out again and refit the drain plug'
  ], 'USM*', 'U.S. Motors gives 6 months for bearing sizes 6312 to 6315 at 1800 rpm and under, 3 months above that. Look up yours.', 'Never start it with the shaft blocked. Water in the column can spin the shaft after the power is off.');
  add('vert_pump', 'oil', 'Change the thrust bearing oil', '1 year', 90, 'lock', 'tech', [
    'Block the shaft so water cannot spin it backward', 'Drain the oil and look for water or metal', 'Refill to between the MIN and MAX marks', 'Check the anti-reverse ratchet', 'Check the shaft end play', 'Take the shaft block out before your lock comes off'
  ], 'USM*', "Yearly is U.S. Motors' number for the oil. Checking the ratchet and end play at the same time is Ace's idea.", 'Go sooner if the oil is wet, dirty or the motor starts often. The ratchet and end play take someone who knows vertical motors.');
  megger('vert_pump', 'USM DOE', true);

  // ---------- fans, gearboxes and conveyors ----------
  const UNBLOCK = 'Take the block out, guards on, tools clear';
  add('dd_fan', 'weekly', 'Weekly look and listen', '1 week', 3, 'run', 'op', [
    'Look for new shaking', 'Listen for rubbing or new noise', bad('Check the guard or screen is on and tight'), 'Look for dirt or ice building up'
  ], 'TCF191', OWN, '', core);
  const SHAKE = { warn: 0.07, alert: 0.11, dir: 'high' };                              // the vibration check's WATCH IT and FIX SOON, so one machine never gets two answers
  const vibes = (type, src) => add(type, 'vibration', 'Monthly vibration reading', '1 month', 8, 'run', 'tech', [
    num('Vibration, side to side', 'in/s rms', SHAKE), num('Vibration, up and down', 'in/s rms', SHAKE), num('Vibration, along the shaft', 'in/s rms', SHAKE), 'Compare with last month at the same spots'
  ], src, OWN + " The limits match Ace's vibration check. Twin City's own alarm for a BV-3 fan on a rigid base is 0.40 in/s peak, and fans on springs run higher.", 'Set your meter to in/s rms. A climb matters more than one number.');
  vibes('dd_fan', 'TCF995');
  add('dd_fan', 'clean', 'Clean the wheel, check hub and bolts', '6 month', 45, 'lock', 'tech', [
    'Block the wheel so moving air cannot turn it', 'Clean the buildup off the wheel or blades', 'Check the hub and wheel set screws', 'Check the mounting bolts are tight', 'Look for cracks and rust on the supports', UNBLOCK
  ], 'TCF191 TCF995', OWN, 'Clean it sooner if it gets dirty fast. On a new fan, check the set screws and bolts after 1 week.');
  add('dd_fan', 'grease', 'Grease the fan motor', '1 year', 20, 'lock', 'tech', [
    'Block the wheel so moving air cannot turn it', 'Check for grease fittings; sealed bearings get none', 'Match the grease to the nameplate, never mix types', 'Add the measured shot, not until it feels full', num('Grease added at each bearing', 'oz'), UNBLOCK
  ], 'TCF191*', 'Twin City gives yearly for 50 to 150 HP, 3 years for 15 to 50 HP and 5 years under 10 HP. Cut that in half for dusty or around the clock work.', 'If the motor has a drain plug, open it first, run the fan 15 minutes after, then lock out again and refit it.');

  add('belt_fan', 'weekly', 'Weekly look and listen', '1 week', 4, 'run', 'op', [
    'Listen for belt squeal or a rumble', 'Look for new shaking', bad('Check the belt guard is on and tight'), num('Fan bearing housing temperature', '°F', HOT)
  ], 'GREEN', OWN + HOTN, 'Take the temperature from outside the guard.', core);
  vibes('belt_fan', 'TCF995');
  add('belt_fan', 'belts', 'Check the belts, grease the bearings', '3 month', 40, 'lock', 'tech', [
    'Block the wheel so moving air cannot turn it', 'Check the belts for cracks, glaze and wear', 'Check the belt tension', 'Check the pulleys line up and are not worn', 'Take the block out and keep hands off the belts', 'Turn the shaft by hand while you add the measured shot', 'Put the belt guard back on and tighten it'
  ], 'GREEN TCF995 SEW', OWN + " Greenheck sets fan bearing grease by shaft size and speed, so look up yours. Its table assumes 12 hours a day; around the clock, cut it in half.", 'Check new belts after 24 hours and again at 1 week. Change belts as a matched set, and never use belt dressing.');
  add('belt_fan', 'clean', 'Clean the wheel, check bolts', '6 month', 45, 'lock', 'tech', [
    'Block the wheel so moving air cannot turn it', 'Clean the wheel and the inside of the housing', 'Look for cracks and rust', 'Check the set screws and collars', 'Check the mounting bolts are tight', UNBLOCK
  ], 'GREEN', OWN, 'Clean it sooner if it gets dirty fast.');

  add('gear', 'weekly', 'Weekly look and listen', '1 week', 3, 'run', 'op', [
    'Listen for a new whine or knock', 'Look for oil at the shaft seals', bad('Check the guards are on and tight'), num('Gearbox housing temperature', '°F', { warn: 180, alert: 194, dir: 'high' })
  ], 'SEW', OWN + " SEW asks for a daily look on its big industrial units. The 194 °F limit is SEW's for mineral oil; 180 °F is ours, to give you time.", '', core);
  add('gear', 'level', 'Check the gearbox oil level', '1 month', 5, 'off', 'op', [
    'Stop the drive and let the oil settle', 'Check the oil level', 'Look for foam or milky oil', 'Look under the box for fresh drips'
  ], 'SEW*', '', 'Look from outside the guards. If the level plug is behind a guard, lock it out first.', core);
  add('gear', 'oil', 'Check the oil for water and metal', '6 month', 20, 'lock', 'tech', [
    'Draw a little oil from the box', 'Check the color against new oil', 'Look for water and metal', 'Send a sample to a lab if you are not sure', 'Top up with the same oil'
  ], 'SEW*', 'SEW says every 3,000 running hours, and at least every 6 months.', "Change the oil by the maker's oil type and temperature chart. A new box may want its first change at 500 hours.");
  add('gear', 'yearly', 'Breather, bolts and alignment', '1 year', 60, 'lock', 'tech', [
    'Clean or replace the breather', 'Clean the housing so it can shed heat', 'Check the mounting bolts are tight', 'Check the shaft alignment', 'Put the guards back on and tighten them'
  ], 'SEW*', '', 'A plugged breather builds pressure and pushes oil out past the seals.');

  add('conveyor', 'weekly', 'Test the stops, look and listen', '1 week', 8, 'run', 'op', [
    bad('Test every emergency stop'), 'Listen to the motor and gearbox', 'Listen for noisy rollers', 'Watch the belt run; it should stay centered', bad('Check guards are on at pulleys and pinch points')
  ], 'CISCO*', '', 'Clear the line and tell the crew before you test a stop. If a stop does not work, keep the conveyor off until it is fixed.', coreKeep);
  add('conveyor', 'monthly', 'Tighten and adjust', '1 month', 40, 'lock', 'tech', [
    'Check the belt lacing for wear', 'Check belt and drive chain tension', 'Check the bearing bolts, set screws and keys', 'Check the frame bolts', 'Oil the drive chain', 'Put the guards back on and tighten them'
  ], 'CISCO* HYTROL', 'Cisco-Eagle checks tension weekly, so do that on a hard run line. Chain oil depends on the maker: Hytrol says about every 40 running hours, Cisco-Eagle every 3 months.');
  add('conveyor', 'quarterly', 'Gearbox, sprockets and rollers', '3 month', 30, 'lock', 'tech', [
    'Check the gearbox oil level', 'Check the sprocket teeth for hooks and wear', 'Spin the rollers by hand and feel for rough ones', 'Clean off spilled product and old grease', 'Put the guards back on and tighten them'
  ], 'CISCO*', '', 'Mark a bad roller with paint so you can find it again.');

  // ---------- air, cooling and heat ----------
  add('comp', 'weekly', 'Weekly compressor round', '1 week', 8, 'run', 'op', [
    'Check the oil level the way the manual says', 'Check the drains open and pass water', 'Drain the water from the air tank', 'Check the filter gauges are not in the red', 'Walk the room and listen for air leaks', num('Discharge temperature', '°F'), num('Discharge pressure', 'psi')
  ], 'CASB LS12 LS20', OWN + " Sullair's manuals ask for the oil level and a gauge log every day.", 'Open the tank drain slowly and stand to the side. Add the daily log if someone can do it.', core);
  add('comp', 'daily', 'Daily compressor log', '1 day', 3, 'run', 'op', [
    'Check the oil level before you start it', num('Discharge temperature, once warm', '°F'), num('Discharge pressure', 'psi'), num('Hour meter', 'hours')
  ], 'LS12* LS20*', '', 'The hour meter tells you when filters and oil are due.', extra);
  add('comp', 'leaks', 'Hunt for air leaks', '3 month', 60, 'run', 'tech', [
    'Walk the air lines with an ultrasonic leak detector', 'Tag every leak you find', num('Leaks found', 'leaks'), 'Report the big ones so they get fixed first', 'Recheck the leaks fixed last time'
  ], 'CA3 CASB', OWN, 'This PM only finds leaks. Fix them with the line locked out and bled down.');
  const AIR = 'Shut and lock the valve to the plant air line', BLEED = bad('Bleed the pressure and see the gauge read zero'), REOPEN = 'Put the covers back, open the valve, check for leaks';
  add('comp', 'filter', 'Change the oil filter', '6 month', 45, 'lock', 'tech', [
    AIR, BLEED, 'Change the oil filter', 'Look at the air filter, change it if it is dirty', 'Look for oil leaks and worn hoses', 'Write the hours on the new filter', REOPEN
  ], 'LS12*', 'Sullair says every 1,000 running hours or 6 months, or when the gauge calls for it. Around the clock, 1,000 hours is about 6 weeks.', 'Due at 1,000 hours or 6 months, whichever is first, so go by the hour meter. Another compressor on the same line can feed pressure back into this one.');
  add('comp', 'yearly', 'Yearly compressor service', '1 year', 120, 'lock', 'tech', [
    AIR, BLEED, 'Change the separator element, never clean it', 'Change the air filter', 'Change the fluid if it is at its rated hours', 'Clean the oil return strainer', REOPEN
  ], 'LS12* CASB*', 'Fluid is by hours: 4,000 on the Sullair LS-12, which is under 6 months around the clock.', "Use your fluid's own rated hours. Another compressor on the same line can feed pressure back into this one. Many plants have the dealer do this one.");
  add('comp', 'tank', 'Air tank and relief valve check', '1 year', 20, 'off', 'cert', [
    'Check the permit is posted and in date', bad('Look for rust, dents and leaks on the tank'), bad('Have the relief valve tested or changed'), 'File the report'
  ], 'CAL461', OWN + ' In California most air tanks need a state permit to operate. It is good for up to 5 years, 3 for a portable tank.', "Repairs to the tank are for a certified shop. The time shown is your crew's own part.", keep);

  add('nh3', 'round', 'Engine room round', '1 day', 10, 'run', 'op', [
    bad('Check the ammonia alarm panel is clear before you go in'), num('Suction pressure', 'psi'), num('Discharge pressure', 'psi'), num('Oil pressure', 'psi'), 'Check the oil level in the sight glass', 'Listen for new noise and look for shaking', bad('Smell for ammonia, look for leaks'), 'Check the eyewash and shower are clear'
  ], '', OWN + ' There is no outside source behind it. Your ammonia safety program sets the real one.', 'For trained refrigeration operators. If the alarm is on or you smell ammonia, stay out, leave upwind and call.', always);
  add('nh3', 'service', 'Yearly refrigeration service', '1 year', 60, 'off', 'cert', [
    'Book your ammonia refrigeration company', 'Have them do the oil, filters and safety cutouts', bad('Have the relief valves and detectors checked'), 'Have the shaft seal and coupling checked', 'File the report with your ammonia safety program'
  ], '', OWN + ' There is no outside source behind it. Your ammonia safety program and the maker set the real dates.', "Only trained refrigeration people open this machine. The time shown is your crew's own part.", keep);

  const LEAK = 'If a leak alarm goes off, or you smell ammonia, get out and call.';
  add('chiller', 'weekly', 'Weekly chiller log', '1 week', 10, 'run', 'op', [
    num('Evaporator pressure', 'psi'), num('Condenser pressure', 'psi'), num('Compressor amps on the display', 'A'), 'Check the oil level in the sight glass', 'Listen for new noise and look for shaking', 'Compare the numbers with last week'
  ], 'CVGF* RTHC*', 'Trane logs the pressures every day, so add the daily log if someone can. For water cooled chillers.', 'Let it run 30 minutes first. ' + LEAK + ' An ammonia system needs its own program and trained, licensed people.', core);
  add('chiller', 'daily', 'Daily chiller log', '1 day', 4, 'run', 'op', [
    num('Evaporator pressure', 'psi'), num('Condenser pressure', 'psi'), 'Check the oil level in the sight glass'
  ], 'CVGF*', 'Not for ammonia systems. They need their own program and trained, licensed people.', LEAK, extra);
  add('chiller', 'strainer', 'Clean the water strainers', '1 month', 45, 'lock', 'tech', [
    'Shut the valves on both sides and drain it', 'Pull the strainer and clean it', 'Look at the gasket, change it if it is worn', 'Open the valves slowly and look for drips'
  ], 'RTHC*', '', 'Water side only. Leave the refrigerant side to a licensed refrigeration tech.');
  add('chiller', 'yearly', 'Yearly chiller service', '1 year', 60, 'lock', 'qe+cert', [
    'Book a licensed refrigeration company', bad('Have them check for refrigerant leaks'), 'Have them test the oil and safety controls', 'Have the starter and motor windings tested', 'Have the condenser tubes inspected and cleaned', 'File the report'
  ], 'RTHY* CVGF*', 'Trane also asks for a tube test every 3 years.', "Refrigerant work is for licensed people only. The time shown is your crew's own part.");

  add('tower', 'weekly', 'Weekly look and listen', '1 week', 8, 'run', 'op', [
    'Listen to the fan and drive', 'Look for new shaking', 'Look for leaks', 'Check the water level in the basin', 'Check the make-up valve and blowdown are working'
  ], 'MNC*', '', 'Look from outside the tower. The mist can carry Legionella, so stay out of it.', core);
  add('tower', 'monthly', 'Clean the screen, check the drive', '1 month', 40, 'lock', 'tech', [
    'Clean the sump screen', 'Check the gearbox oil level, or the belt tension', 'Look for oil leaks or worn belts', 'Look for scale and slime, tell the water company'
  ], 'MNC M93', OWN + ' Marley asks for the screen weekly, so do it more often if it plugs.', "Warm tower water can grow Legionella. Keep from making spray or mist. Respirators only under your site's respirator program.");
  add('tower', 'grease', 'Grease the fan shaft bearing', '3 month', 20, 'lock', 'tech', [
    'Block the fan so wind cannot turn it', 'Wipe the fittings clean', 'Add the measured shot of the right grease', 'Look for rust, leaks and loose bolts', UNBLOCK
  ], 'MNC*', 'For belt drive towers. On a gearbox tower, delete this one.');
  add('tower', 'clean', 'Drain, clean and disinfect', '6 month', 240, 'lock', 'tech+cert', [
    bad('Decide if the basin is a permit space before entry'), 'Book your water treatment company', 'Drain and clean the basin', 'Clean the nozzles and fill', 'Have the water company disinfect it', 'Check the fan blade bolts and tip clearance', 'Change the gearbox oil if the manual calls for it'
  ], 'M93* MNC', 'Marley says at least twice a year. The 6 months for blade bolts comes from a chart that did not read clearly, so check your manual.', "Warm tower water can grow Legionella. Follow a written water management plan. Respirators only under your site's respirator program.");

  add('boiler', 'weekly', 'Weekly look and listen', '1 week', 6, 'run', 'op', [
    'Look at the feed pump seals for drips', 'Check the feed tank level', 'Listen for pumps starting too often', 'Look for steam and water leaks', bad('Look for fault lights on the boiler panel'), bad('Smell for gas around the burner')
  ], 'BG', OWN, 'Look only. Low water or a fault light: call your boiler tech now. Gas smell: get out and call the gas company.', core);
  add('boiler', 'cutoff', 'Test the low water cutoff', '1 day', 5, 'run', 'tech', [
    bad('Blow down the gauge glass; the level should come back'), bad('Blow down the low water cutoff; burner should stop'), 'Check the water level and the pressure', 'Write it in the boiler log'
  ], 'NB*', 'The National Board log says daily for steam boilers, and once a shift at high pressure. Hot water boilers are tested monthly.', 'For steam boilers, by someone your boiler tech has trained. Wear face and hand protection. If the burner does not stop, shut the boiler down and call your boiler tech.', always);
  add('boiler', 'water', 'Daily boiler water log', '1 day', 5, 'run', 'op', [
    'Test the water the way your water company showed you', 'Write down the results', 'Call the water company if a number is off'
  ], 'FEMP*', '', 'Your water treatment company sets the targets.', extraKeep);
  add('boiler', 'strainer', 'Clean the feed strainer', '1 month', 30, 'lock', 'tech', [
    'Shut the valves and let it cool down', bad('Bleed off the pressure and drain it'), 'Pull the strainer and clean it', 'Look at the gasket, change it if it is worn', 'Open the valves slowly and look for drips'
  ], 'CB', OWN + ' If it keeps coming out clean, go to once or twice a year.', 'Hot water and steam burn. Let it cool before you open it.');
  add('boiler', 'traps', 'Test the floats and steam traps', '3 month', 45, 'run', 'tech', [
    'Work the feed tank floats and watch the pumps start', 'Check the two pumps take turns', 'Test the feed tank low water cutoff', 'Test the process steam traps, hot surfaces', 'Tag the bad traps'
  ], 'FEMP* BG', "The steam trap interval is US DOE's: process traps every 3 months, the rest every 6. The float test interval is Ace's starting point.", "This is the feed tank's cutoff, not the boiler's own. Steam traps and pipes burn.");
  add('boiler', 'inspection', 'Yearly boiler inspection', '1 year', 60, 'off', 'cert', [
    'Book the boiler inspector and your boiler tech', bad('Have the safety controls and relief valves tested'), 'Log each safety valve test', bad('Have the slow drain test done on the cutoff'), 'Have the burner tuned', 'Post the new permit and file the report'
  ], 'NB*', 'The National Board log has a yearly inspection by a commissioned inspector, and the slow drain test twice a year. Your state, your insurer and the maker set the real dates.', "Only licensed people work on the boiler itself. The time shown is your crew's own part.", keep);

  const DUST = 'If the dust can burn (wood, grain, sugar, flour, metal), stop: follow your dust hazard analysis, no compressed air, no sparks.';
  add('dust', 'weekly', 'Weekly look and listen', '1 week', 5, 'run', 'op', [
    num('Filter pressure drop', 'in. of water'), 'Drain the moisture trap on the air line', 'Listen for the pulse valves firing', 'Look for dust leaking out', 'Check the bin is less than two-thirds full'
  ], 'DFP*', '', DUST, core);
  add('dust', 'bin', 'Check the dust bin', '1 day', 3, 'off', 'op', [
    'Shut the slide gate', 'Empty the bin if it is two-thirds full', 'Seat the bin back tight and open the gate'
  ], 'DFP* DFO*', '', DUST, extra);
  add('dust', 'clean-side', 'Check the clean side and door seals', '1 month', 30, 'lock', 'tech', [
    'Bleed the compressed air and see it read zero', 'Look for dust on the clean side of the filters', 'Check the door seals', 'Look at the pulse valves and air hoses', 'Shut and latch every door'
  ], 'DFP*', 'Donaldson gives monthly for the seals and valves, and every 2 weeks for the clean side.', DUST + ' Dust on the clean side means a filter is leaking.');
  add('dust', 'casing', 'Check the ducts, casing and fan', '6 month', 25, 'run', 'tech', [
    'Walk the ducts and look for leaks', 'Look for rust and damage on the casing', bad('Check the ground straps are tight'), 'Look at the supports and anchor bolts', 'Look and listen for new fan shaking'
  ], 'DFP*', 'Donaldson checks the ducts every 2 months, so go sooner if yours leak.', DUST);
  add('dust', 'filters', 'Change the filters', '2 year', 180, 'lock', 'tech', [
    'Bleed the compressed air and see it read zero', 'Pull the old filters and bag them', 'Clean the seal faces', 'Fit the new filters and seat them tight', 'Write the date on the door'
  ], 'DFP*', 'Go sooner if the pressure drop stays high after a cleaning cycle.', DUST + " Respirators only under your site's respirator program.");

  add('hvac', 'monthly', 'Monthly look and listen', '1 month', 10, 'run', 'op', [
    'Listen for squeal, rumble or a rattle', 'Clear leaves and trash off the air intake', 'Check the condensate drain is running clear', 'Look for rust, oil spots and loose panels', num('Supply air temperature', '°F')
  ], 'PHVAC', OWN, 'Follow the site rules for roof access.', core);
  add('hvac', 'filters', 'Clean the coil and change filters', '3 month', 45, 'lock', 'tech', [
    'Change the filters', 'Clean the coils', 'Flush the condensate drain', 'Check the belt for wear and tension', 'Check the fan and motor bearings for play', 'Put the panels and guards back on'
  ], 'PHVAC', OWN, 'Change filters sooner if they load up fast.');
  add('hvac', 'electrical', 'Yearly electrical check', '1 year', 45, 'lock', 'qe', [
    bad('Prove it is dead before you touch anything'), 'Check the electrical connections are tight', 'Look for heat marks and pitted contacts', bad('Look for rubbed or cracked wires'), 'Check the disconnect works'
  ], 'PHVAC', OWN, 'Compressor amps and phase balance are read live. Have your electrician do that as its own job.');
  add('hvac', 'season', 'Before heating season', '1 year', 30, 'lock', 'cert', [
    'Book a licensed heating and cooling company', bad('Have the burner, heat exchanger and flue inspected'), 'Have the refrigerant lines leak checked', 'File the report'
  ], 'PHVAC', OWN + ' Set the date for early fall.', "Gas and refrigerant work is for licensed people only. The time shown is your crew's own part.");

  // ---------- electrical ----------
  add('vfd', 'monthly', 'Look at the drive, door shut', '1 month', 5, 'run', 'op', [
    'Check the display for faults or warnings', 'Listen for a noisy cooling fan', 'Check the vents and outside filters are clear', bad('Look for water, dust or heat around it'), num('Output amps on the display', 'A')
  ], 'PVSD', OWN, 'Keep the door shut. Anything inside is for a qualified electrician.', core);
  add('vfd', 'yearly', 'Clean and check inside the drive', '1 year', 60, 'lock', 'qe', [
    bad('Wait for the capacitors, then prove it is dead'), 'Clean the heat sink with an antistatic vacuum', 'Check the terminals are tight', 'Look for dust, rust and heat marks', 'Change the cabinet filters', "Check the fan age against the maker's chart"
  ], 'ABBS* ABB07*', "Cooling fans wear out on a set number of years, so look up your model's chart.", 'A drive holds a charge after the power is off. Wait the time in its manual.');

  add('panel', 'monthly', 'Look from outside, doors shut', '1 month', 4, 'run', 'op', [
    bad('Look for water, rust or damage'), bad('Listen for buzzing and smell for burning'), bad('Check the doors are shut and latched'), 'Check nothing is stored in front of it', 'Check the labels are readable'
  ], '', OWN + ' There is no outside source behind it.', 'Never open the doors. Heat, a buzz or a burning smell means call an electrician now.', core);
  add('panel', 'infrared', 'Infrared scan under load', '1 year', 60, 'run', 'qe', [
    'Pick a time when the load is high, and write it down', bad('Set up for live work: permit, gear and a second person'), 'Scan the breakers, fuses, lugs and bus', pic('Take a photo of each hot spot'), 'Report every hot spot so it gets fixed'
  ], 'ERS*', 'Every 6 months if it is critical or in poor shape. The number is from a testing company\'s copy of NFPA 70B, so check the standard itself.', 'Live work: shock and arc flash rules apply.');
  add('panel', 'inside', 'Clean and inspect inside', '3 year', 240, 'lock', 'qe', [
    bad('Prove it is dead before you touch anything'), 'Vacuum out the dust', 'Look for heat marks and rust', "Check connections to the maker's torque, do not guess", 'Work the breakers and switches by hand', 'Lubricate only where the maker calls for it', 'Book a testing firm for the breaker tests'
  ], 'ERS*', "Three years is for a panel in fair shape: 5 if good, 1 if poor. The number is from a testing company's copy of NFPA 70B, so check the standard itself.");

  const GENCARE = 'Tell the plant first. There is no backup power while it is locked out. The charger stays live and the controller can fault if you only pull the battery.';
  const GENOFF = 'Turn it to OFF, shut the charger off, then the battery', GENON = 'Battery on, charger on, back in AUTO';
  add('gen', 'weekly', 'Weekly walk around', '1 week', 8, 'off', 'op', [
    'Check it is in AUTO with the breaker closed', bad('Look and smell for fuel leaks'), 'Look for oil and coolant leaks', 'Look at the belts and hoses', 'Check the block heater is warm', 'Look at the batteries and cables', num('Fuel level', '%')
  ], 'PGEN* CUM*', '', 'It can start by itself at any time. Keep hands and sleeves clear.', core);
  add('gen', 'run', 'Monthly run under load', '1 month', 45, 'run', 'tech', [
    'Tell the plant before you work the transfer switch', 'Start it through the transfer switch', num('Load after 30 minutes', '% of rating', { warn: 29, dir: 'low' }), num('Oil pressure', 'psi'), num('Coolant temperature', '°F'), num('Hour meter', 'hours'), 'Put it back in AUTO'
  ], 'CUM*', 'If it backs up emergency or life safety loads, the fire code sets the test, so check with your fire authority.', 'Run it 30 minutes at 30% load or more. Write down why it ran. Your air permit may limit test hours.', keep);
  add('gen', 'monthly', 'Check the oil, coolant and air filter', '1 month', 20, 'lock', 'tech', [
    GENOFF, 'Check the oil and coolant levels', 'Look at the air filter', 'Check the breather is clear', bad('Look for soot and loose joints in the exhaust'), GENON
  ], 'PGEN*', 'PNNL checks the oil every week.', GENCARE);
  add('gen', 'samples', 'Sample the oil and fuel', '6 month', 40, 'lock', 'tech', [
    GENOFF, 'Take an oil sample for the lab', 'Take a diesel sample for the lab', 'Squeeze the coolant hoses, change soft or cracked ones', GENON
  ], 'PGEN* CUM*', '', GENCARE + ' Skip the fuel sample on a gas unit.');
  add('gen', 'loadbank', 'Load bank test', '1 year', 60, 'run', 'cert', [
    'Book your generator service company', 'Have them run 30 minutes at 50% load', 'Have them run 1 more hour at 75% load', 'File the report'
  ], 'CUM*', 'Only needed if the monthly run cannot reach 30% load.', "The time shown is your crew's own part.", extra);

  // ---------- lifting and dock ----------
  const TAGOUT = 'Anything unsafe: tag it out and do not lift.';
  add('hoist', 'daily', 'Look before use', '1 day', 3, 'run', 'op', [
    bad('Test the controls and limit switch with no load'), bad('Look at the hook and latch'), bad('Look at the chain or rope'), bad('Check the brake holds with no load'), 'Look for oil or air leaks'
  ], 'O179* CAL5031*', 'OSHA and Cal/OSHA both ask for a look each day of use.', TAGOUT, coreKeep);
  add('hoist', 'quarterly', 'Signed crane inspection', '3 month', 45, 'lock', 'cert', [
    'Have a qualified inspector go over the whole crane', bad('Have them check the hook, chain, rope, brakes and controls'), 'Count the hours: never over 750 between inspections', bad('Fix anything unsafe before it goes back to work'), 'Get the record signed and dated'
  ], 'CAL5031*', "California asks for at least 4 a year, never more than 750 hours apart, with a signed record. The state's crane rules start above 2,000 pounds for most equipment, so ask your inspector which fit yours.", TAGOUT + " The time shown is your crew's own part.", coreKeep);
  add('hoist', 'weekly', 'Weekly look, no load', '1 week', 5, 'run', 'op', [
    bad('Test every button and direction'), bad('Run it slowly into the upper limit switch'), bad('Look at the hook for cracks, twist and a bad latch'), bad('Look at the chain or rope for wear and kinks'), 'Look for oil or air leaks'
  ], 'O179', OWN + ' It does not replace the look before each day of use, or the signed monthly, 3 month and yearly inspections.', 'Anything unsafe: tag it out.', extraKeep);
  add('hoist', 'monthly', 'Signed hook, chain and rope check', '1 month', 30, 'lock', 'cert', [
    bad('Have your appointed inspector check the hook'), bad('Have them check the hoist chain'), bad('Have them check the running rope'), 'Get the record signed and dated', pic('Take a photo of the signed record')
  ], 'O179*', 'Only the person your company has appointed can sign.', 'A hook is scrap if it is cracked, opened more than 15% or twisted more than 10 degrees.', keep);
  add('hoist', 'yearly', 'Full crane inspection', '1 year', 60, 'lock', 'cert', [
    'Book a certified crane inspector', 'Have a rigger or operator ready to help', 'Lock out and post a sign at the main switch', bad('Fix anything unsafe before it goes back to work'), 'File the signed report'
  ], 'O179* CAL5031*', 'In California the yearly exam is by a qualified person, and over 3 tons by a licensed certifying agency, with a proof load test every 4 years. Keep the records 48 months. Ask your inspector which rules fit your crane.', TAGOUT + " The time shown is your crew's own part.", keep);

  const PARK = 'A truck with a fault is tagged and parked until an authorized mechanic fixes it.';
  add('lift', 'weekly', 'Weekly truck look, key off', '1 week', 6, 'off', 'op', [
    'Check the daily checks are being done', bad('Look at the tires, forks and mast chains'), 'Look under it for fresh leaks', bad('Check the seat belt and overhead guard'), 'Check the capacity plate is readable', bad('Look at the battery, or the LPG tank, for damage')
  ], 'O178 OPIT', OWN + ' It does not replace the look OSHA wants before each day of use.', 'Forks down, key out. ' + PARK, core);
  add('lift', 'daily', 'Look before use', '1 day', 5, 'run', 'op', [
    bad('Key off: tires, forks, chains, leaks and guards'), bad('Check the battery water or the LPG tank'), bad('Key on: brakes and steering'), bad('Work the lift and tilt'), 'Test the horn and lights'
  ], 'O178* OPIT*', 'After every shift if the truck runs around the clock.', PARK + ' Gloves and a face shield for battery water.', coreKeep);
  add('lift', 'service', 'Scheduled truck service', '3 month', 20, 'off', 'cert', [
    'Read the hour meter and check the manual', 'Book the dealer or an authorized mechanic', 'Give them the list of faults the drivers found', 'File the service report'
  ], 'O178', OWN + " Go by the hours in the truck's manual.", "The time shown is your crew's own part.");

  add('dock', 'weekly', 'Run it through a full cycle', '1 week', 4, 'run', 'op', [
    'Run the leveler up, lip out and back down', 'Look for trash packed in the hinges', 'Look for oil leaks', bad('Check the truck restraint and lights work'), 'Watch the door open and close; it should run smooth'
  ], 'POWER*', "The leveler cycle is Poweramp's; the door, restraint and light checks are Ace's addition.", 'Never reach or go under a leveler that is held up only by its hydraulics. Set the prop and lock it out first.', core);
  add('dock', 'service', 'Oil the pins, check the hydraulics', '3 month', 45, 'lock', 'tech', [
    bad('Hold RAISE to full height and set the maintenance prop'), 'Lower it onto the prop, then lock the power off', 'Lock and tag the prop, block off the dock both sides', 'Oil the hinge and cylinder pins, grease fittings', 'Check the hydraulic fluid level', 'Look at the hoses and cylinders', bad('Check the toe guards and bumpers'), 'Check the safety labels are there and readable'
  ], 'POWER* RITE', "Oil, fluid and labels are on Poweramp's schedule. Doing the hoses, toe guards and bumpers with them is Ace's idea.", 'Never go under a leveler that is held up only by its hydraulics.');
  add('dock', 'door', 'Dock door check', '6 month', 20, 'off', 'cert', [
    bad('Look at the cables, springs and rollers, hands off'), 'Look for bent track and loose brackets', 'Book the door company for springs and cables', bad('Have them test the auto reverse'), 'File the service report'
  ], '', OWN + ' There is no outside source behind it.', 'Door springs are under heavy load, so only a door company touches the springs and cables.');

  // ---------- tanks, valves and the rest ----------
  add('tank', 'weekly', 'Weekly look and listen', '1 week', 5, 'run', 'op', [
    'Listen for new noise from the mixer', 'Look for a wobble in the shaft', 'Look for leaks at the seal', 'Look for leaks on the tank and fittings', num('Mixer gearbox temperature', '°F')
  ], 'CHEM', OWN, 'No mixer on this tank? Skip those steps.', core);
  add('tank', 'monthly', 'Grease the seal, check gearbox oil', '1 month', 20, 'lock', 'tech', [
    'Wipe the fittings clean', 'Grease the mechanical seal bearing', 'Check the gearbox oil level', 'Look for oil leaks at the gearbox'
  ], 'CHEM* SEW*', 'For tanks with a mixer. Monthly seal grease is from one Chemineer model, so check your manual.', 'In food plants, use food grade grease.');
  add('tank', 'bolts', 'Check the bolts and tank supports', '6 month', 60, 'lock', 'tech', [
    'Check the drive and coupling bolts to torque', 'Grease the mixer motor if it has fittings', 'Look for rust and leaks outside the tank', 'Check the legs, supports and anchor bolts', 'Check the vent is clear'
  ], 'CHEM', OWN + ' The tank steps have no outside source behind them.', 'Outside work only. Going in the tank to check the impeller takes a confined space permit, and a tank inspector checks the inside.');

  add('valve', 'stroke', 'Stroke it and look for leaks', '3 month', 5, 'run', 'op', [
    'Get the OK from operations', 'Run it full open, then full shut', 'Watch that it moves smoothly', 'Look for leaks at the stem and flanges', 'Put it back where it was'
  ], 'BET* ROT', '', 'Not for fire, relief or safety shutdown valves. Those need their own certified test program.', core);
  add('valve', 'lube', 'Clean and grease the stem', '6 month', 20, 'lock', 'tech', [
    'Shut off and bleed the line', 'Clean the stem and drive nut', 'Grease the stem and drive nut', 'Check for loose bolts and damaged covers'
  ], 'BET* ROT', "Six months is Bettis's number for its actuators. For other valves it is Ace's starting point.");
  add('valve', 'electrical', 'Yearly actuator check', '1 year', 20, 'lock', 'qe', [
    bad('Prove it is dead before you touch anything'), 'Check the cable glands are tight', 'Look for water inside the wiring cover', 'Check the battery date; change it by 5 years', 'Check the covers are sealed'
  ], 'BET* ROT', 'For powered valves only.', 'In a hazardous area, get a permit before you open a cover.');

  add('other', 'weekly', 'Weekly look and listen', '1 week', 4, 'run', 'op', [
    'Listen for new noise', 'Look for new shaking and leaks', bad('Smell for burning'), bad('Check the guards are on and tight')
  ], '', OWN + ' There is no outside source behind it.', '', core);
  add('other', 'monthly', 'Wipe it down, check the labels', '1 month', 10, 'off', 'op', [
    'Wipe it down so you can see new problems', 'Look for cracks, rust and loose parts', 'Check the labels and signs are readable', bad('Check the emergency stop is easy to reach')
  ], 'CISCO', OWN, 'Keep clear of moving parts. If you have to reach past a guard, lock it out first.', core);
  add('other', 'service', 'Tighten the bolts and grease it', '6 month', 30, 'lock', 'tech', [
    'Check the mounting bolts are tight', 'Check the supports for cracks', 'Grease and oil it by the manual', 'Put the guards back on and tighten them'
  ], '', OWN + ' There is no outside source behind it.', "The maker's manual sets the grease and the amount.");
  add('other', 'lockout', 'Yearly lockout review', '1 year', 15, 'off', 'tech', [
    'Read the lockout steps for this machine', 'Check every shutoff is listed and labeled', 'Watch someone do it, step by step', bad('Fix the steps if anything changed'), 'Write the machine, date, people and who checked it'
  ], 'LOTO*', 'OSHA wants this every year for every machine with a lockout procedure.', 'Have it done by someone authorized who does not use that procedure.', keep);

  // ---------- how often to grease a motor ----------
  /* First grease interval for a horizontal motor with ball bearings, from the hours table in Baldor manual MN416.
   * greaseEvery({ hp, rpm, hoursPerDay, daysPerWeek (7 if left out), vertical }) -> { n, unit } or null when size, speed or hours are not known or are off the table.
   * Baldor goes by frame; frames here are the usual ones for that HP and speed. Hours x 0.5 at 16 hours a day or more. Rounded down to a plain number.
   * The 2 year cap is Ace's own rule, not Baldor's. */
  const GREASE = { 3600: [[15, 5500], [40, 3600], [Infinity, 2200]], 1800: [[10, 12000], [30, 9500], [75, 7400], [Infinity, 3500]],
    1200: [[5, 18000], [20, 15000], [50, 12000], [Infinity, 7400]], 900: [[3, 22000], [15, 18000], [40, 15000], [Infinity, 10500]] };
  function greaseEvery(f) {
    f = f || {}; const hp = Number(f.hp), rpm = Number(f.rpm), h = Number(f.hoursPerDay), days = Number(f.daysPerWeek) || 7;
    if (!(hp > 0 && rpm > 0 && h > 0 && h <= 24 && days <= 7) || hp > 1500) return null;
    const sync = [900, 1200, 1800, 3600].find(s => rpm <= s && rpm >= s * 0.93); if (!sync) return null;      // a running motor turns a little under its synchronous speed
    const months = GREASE[sync].find(r => hp <= r[0])[1] * (h >= 16 ? 0.5 : 1) * (f.vertical ? 0.5 : 1) / (h * days * 365 / 7 / 12);
    if (months < 2) return { n: Math.max(1, Math.floor(months * 365 / 12 / 7)), unit: 'week' };
    const n = [24, 18, 12, 10, 8, 6, 5, 4, 3, 2].find(x => months >= x); return n % 12 ? { n, unit: 'month' } : { n: n / 12, unit: 'year' };
  }
  const BYLOAD = "This interval is from the hours table in Baldor manual MN416, for this motor's size, speed and hours. The maker's own table wins.";
  // How often this template should come round on this machine, and where that came from.
  function everyFor(t, m) { const e = t.byLoad && m ? greaseEvery(m) : null; return e ? { every: e, why: BYLOAD } : { every: t.every, why: t.note }; }

  // ---------- the library ----------
  const get = id => all.find(t => t.id === id) || null;
  const forType = type => all.filter(t => t.type === typeOf(type));
  const starter = (type, level) => forType(type).filter(t => (level === 'standard' ? !t.extra : t.core));
  const weekly = ts => { const m = (ts || []).reduce((a, t) => a + t.minutes * 7 / window.AceCMMS.everyDays(t.every), 0); return m ? Math.max(1, Math.round(m)) : 0; };
  const srcLine = s => `${s.name} (${s.says})` + (s.url ? ': ' + s.url : '');            // no link: the name shows as plain text
  const srcText = (t, why) => [why === undefined ? t.note : why].concat(t.src.length ? t.src.map(srcLine) : "Ace's starting point").filter(Boolean).join('\n');
  const words = () => [...new Set([].concat(list.map(t => t.name), Object.values(G), BYLOAD, ...all.map(t => [t.title, t.note, t.care].concat(t.steps.map(s => s.text), t.steps.map(s => s.unit)))).filter(Boolean))];

  // ---------- put PMs on a machine ----------
  // Which workdays, counted from the start day, a first due date may land on: [from, to). Weekly work in the first 5, monthly in the first 4 weeks, longer work after that.
  const windowFor = d => (d < 7 ? [0, 1] : d < 28 ? [0, 5] : d < 62 ? [0, 20] : d < 150 ? [20, 60] : d < 300 ? [40, 120] : [60, 240]);
  function workdays(start, n) { const d = window.AceCMMS.toDate(start), out = []; while (out.length < n) { if (d.getDay() % 6) out.push(window.AceCMMS.ymd(d)); d.setDate(d.getDate() + 1); } return out; }
  // Everything addPm() needs from a template, for this machine. Every place that makes a PM from the library should use it, so nothing gets lost on the way.
  function fields(t, m) {
    const e = everyFor(t, m);
    return { title: t.title, every: e.every, minutes: t.minutes, steps: t.steps, lockout: t.lockout, qualified: t.qualified, certified: t.certified, weekdays: t.every.unit === 'day' && !t.allWeek, tpl: t.id, src: srcText(t, e.why), care: t.care };
  }
  function apply(machineId, templates, opt) {
    const C = window.AceCMMS, S = window.AceStore, { machine, site } = S.find(machineId); if (!machine) return [];
    opt = opt || {}; const start = C.isYmd(opt.start) ? opt.start : C.today(), have = new Set(C.pmsFor(machineId).map(p => p.tpl).filter(Boolean)), made = [];
    const todo = (templates || []).map(t => (typeof t === 'string' ? get(t) : t)).filter(t => t && !have.has(t.id) && have.add(t.id)); if (!todo.length) return [];
    // Minutes already on each day, so each new PM goes on the lightest day it may use. Weekly and daily work comes back, so it counts on every week.
    const day = {}, dow = [0, 0, 0, 0, 0, 0, 0];
    const count = p => { const m = Number(p.minutes) || 10, d = C.everyDays(p.every); if (p.paused || !C.isYmd(p.next)) return; if (d < 7) dow.forEach((x, i) => { dow[i] += m; }); else if (d < 14) dow[C.toDate(p.next).getDay()] += m; else day[p.next] = (day[p.next] || 0) + m; };
    C.pms(site.id).forEach(count);
    const days = workdays(start, Math.max(...todo.map(t => windowFor(C.everyDays(everyFor(t, machine).every))[1])));
    todo.forEach(t => {
      const f = fields(t, machine), [a, b] = opt.spread === false ? [0, 1] : windowFor(C.everyDays(f.every)), weeklyJob = C.everyDays(f.every) < 14,
        busy = d => (weeklyJob ? 0 : day[d] || 0) + dow[C.toDate(d).getDay()];   // weekly work only has to balance the weekdays
      const next = days.slice(a, b).reduce((best, d) => (busy(d) < busy(best) ? d : best));
      const p = C.addPm(Object.assign({ machineId, next }, f), { save: false });
      p.care = f.care; count(p); made.push(p);
    });
    S.save(); return made;
  }
  window.AceTemplates = { all, forType, get, starter, weekly, apply, words, fields, greaseEvery };
})();
