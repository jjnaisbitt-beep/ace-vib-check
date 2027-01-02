// Ace customer request forms – ALL the wording, questions and add-ons live here.
// Change a question, add an add-on or a whole new form in this file only; the pages read it.
// No customer data belongs in this file.
(function (root) {
  'use strict';

  const CONFIG = {
    // ===================== THE TWO GO-LIVE SETTINGS =====================
    // 1. The one inbox every request goes to (RepairStack monitors it). Change to requests@aceelectricmotor.com when ready.
    inbox: 'j.naisbitt@aceelectricmotor.com',
    // 2. How a request reaches that inbox.
    //    ''           = visitor's own email app opens with the request filled in (works today, but some people won't hit Send)
    //    'https://…'  = the form sends it straight to the inbox, no email app: a Power Automate flow, RepairStack intake,
    //                   or any address that accepts one JSON POST (docs/RFQ-INTAKE-SPEC.md). The recommended setup.
    deliver: '',
    // ====================================================================
    // Change this date whenever the questions change, so RepairStack can compare results before and after (form.version).
    formVersion: '2027-01-02 app',
    phone: '209-464-6428',
    publicFormsUrl: '',   // only if staff open send.html on an internal address: the public address of this form, e.g. https://www.aceelectricmotor.com/request-a-quote
    company: 'Ace Electric Motor & Pump Co.',
    address: '529 North Orange Street, Stockton, CA 95203',
    links: { ace: 'https://www.aceelectricmotor.com', protech: 'https://protechinstitute.org' },
    // Optional, asked after sending. Never required.
    heardFrom: [['customer', 'Already a customer'], ['google', 'Google search'], ['rep', 'An Ace salesperson'], ['referral', 'Referral / word of mouth'],
      ['tag', 'Tag or sticker on equipment'], ['paperwork', 'Invoice or paperwork'], ['linkedin', 'LinkedIn'], ['event', 'Trade show or event'], ['other', 'Other']],
    bestQuestion: 'Which machine would hurt you most if it went down next?',
  };

  // ---------- building blocks shared by several forms ----------
  const opt = (...labels) => labels.map(l => Array.isArray(l) ? { v: l[0], t: l[1] } : { v: l.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), t: l });
  const F = {
    replacing: { id: 'replacing', label: 'Is this replacing equipment you have now?', type: 'chips', options: opt(['yes', 'Yes, replacing'], ['no', 'No, new application']) },
    hp: { id: 'hp', label: 'Horsepower (HP)', type: 'number', placeholder: 'e.g. 50', unit: 'HP' },
    rpm: { id: 'rpm', label: 'Speed (RPM)', type: 'chips', options: opt('3600', '1800', '1200', '900', ['unknown', "Not sure"]) },
    volts: { id: 'volts', label: 'Voltage', type: 'chips', options: opt('230/460', '460', '575', '208-230', ['mv', '2300 / 4160'], ['unknown', 'Not sure']) },
    phase: { id: 'phase', label: 'Phase', type: 'chips', options: opt(['3', '3-phase'], ['1', 'Single-phase']) },
    enclosure: { id: 'enclosure', label: 'Enclosure', type: 'chips', options: opt(['tefc', 'TEFC (totally enclosed)'], ['odp', 'ODP (open drip-proof)'], ['xp', 'Explosion-proof'], ['washdown', 'Washdown / food grade'], ['unknown', 'Not sure']) },
    mounting: { id: 'mounting', label: 'Mounting', type: 'chips', options: opt(['foot', 'Foot mount'], ['c-face', 'C-face'], ['flange', 'Flange'], ['vertical', 'Vertical'], ['unknown', 'Not sure']) },
    frame: { id: 'frame', label: 'Frame size (if you know it)', type: 'text', placeholder: 'e.g. 326T', optional: true },
    application: { id: 'application', label: 'What does it drive?', type: 'chips', options: opt('Pump', ['fan', 'Fan / blower'], 'Conveyor', 'Compressor', 'Gearbox', 'Other') },
    starting: { id: 'starting', label: 'How is it started?', type: 'chips', options: opt(['vfd', 'VFD (variable speed drive)'], ['soft-start', 'Soft start'], ['across-the-line', 'Across the line (full voltage)'], ['unknown', 'Not sure']) },
    qty: { id: 'qty', label: 'How many?', type: 'number', placeholder: '1', unit: 'qty', optional: true },
    down: { id: 'down', label: 'Is your equipment down right now?', type: 'chips', options: opt(['down', "Yes, it's down"], ['running', 'Running, but needs attention'], ['spare', "It's a spare on the shelf"]) },
    spareAvail: { id: 'spareAvail', label: 'Do you have a spare running in its place?', type: 'chips', options: opt(['yes', 'Yes'], ['no', 'No']) },
    transport: { id: 'transport', label: 'How will it get to our shop?', type: 'chips', options: opt(['pickup', 'Please pick it up'], ['dropoff', "We'll drop it off"], ['onsite', 'Need it removed on site']) },
    pumpType: { id: 'pumpType', label: 'Pump type', type: 'chips', options: opt(['centrifugal', 'Centrifugal / end-suction'], ['vertical', 'Vertical turbine'], ['submersible', 'Submersible'], ['pd', 'Positive displacement'], ['unknown', 'Not sure']) },
    fluid: { id: 'fluid', label: 'What does it pump?', type: 'text', placeholder: 'e.g. water, glycol, chemical, slurry' },
    history: { id: 'history', label: 'Anything else we should know?', type: 'textarea', placeholder: 'What happened, how long it has been in service, past repairs…', optional: true },
    drawings: { id: 'drawings', label: 'Do you have drawings or a spec?', type: 'chips', options: opt(['attach', "Yes, I'll add them in Photos & files"], ['later', 'Not yet'], ['design', 'Need help with design']) },
    when: { id: 'when', label: 'When would you like the work done?', type: 'chips', options: opt(['asap', 'As soon as possible'], ['shutdown', 'During a planned shutdown'], ['flexible', "We're flexible"]) },
  };

  // ---------- "what matters most" questions (2–3 per form) ----------
  // Each has three answers, left to right. ends[] labels the two ends of the scale.
  const P = {
    costSpeed: { id: 'cost_vs_speed', q: "If we can't have it all, which matters more?", ends: ['Lowest price', 'Fastest delivery'], options: opt(['price', 'Lowest price'], ['balanced', 'A balance of both'], ['speed', 'Fastest delivery']) },
    efficiency: { id: 'energy_efficiency', q: 'How important is energy efficiency?', ends: ['Not a factor', 'A main goal'], options: opt(['standard', 'Standard is fine'], ['premium', 'Premium efficiency'], ['best', 'Best available – show me the savings']) },
    fit: { id: 'exact_vs_upgrade', q: 'Exact replacement, or open to a better option?', ends: ['Exact match', 'Upgrade'], options: opt(['exact', 'Exact drop-in match'], ['options', 'Show me options'], ['upgrade', 'Open to an upgrade']) },
    repairReplace: { id: 'repair_vs_replace', q: 'Repair or replace?', ends: ['Repair', 'Replace'], options: opt(['repair', 'Repair it if it makes sense'], ['both', 'Quote me both'], ['replace', 'Lean toward replacing']) },
    turnaround: { id: 'turnaround', q: 'How fast do you need it back?', ends: ['Lowest cost', 'Fastest'], options: opt(['cost', 'Lowest cost'], ['standard', 'Standard turnaround'], ['rush', 'Rush – expedite it']) },
    rootCause: { id: 'root_cause', q: 'Do you want to know why it failed?', ends: ['Just fix it', 'Full report'], options: opt(['fix', 'Just fix it'], ['short', 'A short explanation'], ['full', 'A full root-cause report']) },
    lifecycle: { id: 'upfront_vs_lifecycle', q: 'Lowest price today, or lowest cost to own?', ends: ['Upfront price', 'Cost to own'], options: opt(['upfront', 'Lowest upfront price'], ['balanced', 'Balanced'], ['lifecycle', 'Lowest energy & upkeep']) },
    materials: { id: 'same_vs_upgrade', q: 'Same parts, or upgrade for longer life?', ends: ['Same as original', 'Longer life'], options: opt(['same', 'Same as original'], ['options', 'Show me options'], ['upgrade', 'Upgrade seals & materials']) },
    scope: { id: 'fix_vs_prevent', q: 'Fix one problem, or prevent the next one?', ends: ['This problem', 'Plant-wide'], options: opt(['fix', 'Fix this one problem'], ['both', 'Both'], ['prevent', 'Prevent problems plant-wide']) },
    deliverable: { id: 'deliverable', q: 'What do you need from us at the end?', ends: ['Quick answer', 'Full report'], options: opt(['quick', 'A quick answer on site'], ['summary', 'A short summary'], ['report', 'A full report with recommendations']) },
    budgetSchedule: { id: 'budget_vs_schedule', q: 'Which is tighter: budget or schedule?', ends: ['Budget', 'Schedule'], options: opt(['budget', 'Budget'], ['both', 'Both equally'], ['schedule', 'Schedule']) },
    innovation: { id: 'proven_vs_latest', q: 'Proven and simple, or the latest technology?', ends: ['Proven', 'Latest'], options: opt(['proven', 'Proven & simple'], ['balanced', 'Balanced'], ['latest', 'Latest technology & smart monitoring']) },
    energyGoal: { id: 'energy_savings', q: 'How much do energy savings matter?', ends: ['Not a factor', 'A main goal'], options: opt(['no', 'Not a factor'], ['nice', 'Nice to have'], ['main', 'A main goal']) },
    support: { id: 'support_level', q: 'Once it is running, how much help do you want?', ends: ['Hand it over', 'Ongoing'], options: opt(['handover', "We'll take it from there"], ['startup', 'Help with startup'], ['ongoing', 'Ongoing support & training']) },
    format: { id: 'training_format', q: 'Classroom or hands-on?', ends: ['Classroom', 'Hands-on'], options: opt(['classroom', 'Mostly classroom'], ['mix', 'A mix of both'], ['hands-on', 'Mostly hands-on']) },
    program: { id: 'class_vs_program', q: 'One class, or a plan for the team?', ends: ['One class', 'Full program'], options: opt(['one', 'One class'], ['few', 'A few classes'], ['program', 'A full program for the team']) },
  };

  // ---------- add-ons ("would you like more info on…") ----------
  // owner = who follows up; tag = nurture sequence / interest tag for RepairStack.
  const A = {
    install: { id: 'installation', t: 'Installation', d: 'Removal of the old unit and install of the new one', owner: 'field-service' },
    spare: { id: 'spare', t: 'A spare to keep on the shelf', d: 'So the next failure is a swap, not a shutdown', owner: 'sales' },
    inspectOld: { id: 'inspect-old', t: 'Inspect the old one for repair', d: 'It may be worth rebuilding as your spare', owner: 'shop' },
    training: { id: 'training', t: 'Training for your team', d: 'Hands-on classes at ProTech Institute or your site', owner: 'protech' },
    vfdCheck: { id: 'vfd-controls-check', t: 'VFD / controls inspection', d: 'Make sure the drive is not shortening motor life', owner: 'electrical' },
    alignment: { id: 'alignment', t: 'Laser alignment', d: 'Most bearing and seal failures start with misalignment', owner: 'field-service' },
    vibration: { id: 'vibration', t: 'Vibration analysis', d: 'A baseline now, so problems show up early', owner: 'field-service' },
    monitoring: { id: 'condition-monitoring', t: 'Condition monitoring', d: 'Ongoing checks, including wireless sensors', owner: 'reliability' },
    lubrication: { id: 'lubrication', t: 'Lubrication management', d: 'The right grease, amount and interval', owner: 'reliability' },
    newQuote: { id: 'replacement-quote', t: 'Quote on a new replacement', d: 'Compare repair against new, side by side', owner: 'sales' },
    rg360: { id: 'reliabilityguard-360', t: 'ReliabilityGuard 360 PM program', d: 'Scheduled routes, reports and a critical-path list', owner: 'reliability' },
    motorCheck: { id: 'motor-test', t: 'Test the motor too', d: 'Electrical test of the motor on this equipment', owner: 'shop' },
    vfdFlow: { id: 'vfd-flow-control', t: 'VFD for flow control', d: 'Often the biggest energy saving on a pump', owner: 'electrical' },
    bearingProtect: { id: 'vfd-bearing-protection', t: 'VFD bearing protection', d: 'Stops drive currents from pitting motor bearings', owner: 'field-service' },
    thermal: { id: 'thermal-imaging', t: 'Thermal imaging', d: 'Find hot spots in panels and connections', owner: 'field-service' },
    controls: { id: 'automation-controls', t: 'Automation / PLC controls', d: 'Controls, HMI and integration', owner: 'electrical' },
    panel: { id: 'ul508a-panel', t: 'Custom UL508A control panel', d: 'Built and labeled in our panel shop', owner: 'electrical' },
    startup: { id: 'startup-commissioning', t: 'Startup & commissioning', d: 'We bring it online and verify it', owner: 'electrical' },
    electrical: { id: 'electrical-work', t: 'Related electrical work', d: 'Power, conduit & wire, disconnects', owner: 'electrical' },
    maintenance: { id: 'electrical-maintenance', t: 'Ongoing electrical maintenance', d: 'Scheduled inspections and testing', owner: 'reliability' },
    spareReview: { id: 'critical-spares-review', t: 'Critical spares review', d: 'Know what to keep on hand before you need it', owner: 'sales' },
    tools: { id: 'tools', t: 'Alignment & vibration tools', d: 'Equipment for your own team to use', owner: 'sales' },
    assessment: { id: 'reliability-assessment', t: 'On-site reliability assessment', d: 'A walk-through of your critical equipment', owner: 'reliability' },
    fieldVisit: { id: 'field-service-visit', t: 'A field service visit', d: 'A technician on site to look at it', owner: 'field-service' },
  };

  // ---------- photo prompts ----------
  const PH = {
    nameplate: { id: 'nameplate', t: 'Nameplate', d: 'Get close and make sure every number is readable.', art: 'nameplate' },
    asset: { id: 'asset', t: 'The whole machine', d: 'Step back so we can see the mounting, the coupling and what it drives.', art: 'machine' },
    damage: { id: 'damage', t: 'Anything burnt, broken or leaking', d: 'Optional, but it helps us quote.', art: 'damage', optional: true },
    area: { id: 'area', t: 'The equipment or work area', d: 'A wide shot of what we will be working on.', art: 'machine' },
    panel: { id: 'panel', t: 'Existing panel or gear', d: 'Door open if it is safe to do so, plus any labels.', art: 'panel', optional: true },
    files: { id: 'files', t: 'Drawings, specs or other files', d: 'Photos or PDFs.', art: 'file', optional: true, files: true },
  };

  // ---------- the forms (the order here = the order of the buttons on the send page) ----------
  const FORMS = [
    { id: 'new-motor', title: 'New Motor', short: 'Quote on a new motor', icon: 'motor', routeTo: 'procurement',
      fields: [F.replacing, F.hp, F.rpm, F.volts, F.phase, F.enclosure, F.mounting, F.frame, F.application, F.starting, F.qty],
      photos: [PH.nameplate, PH.asset],
      priorities: [P.costSpeed, P.efficiency, P.fit],
      addOns: [A.install, A.spare, A.inspectOld, A.vfdCheck, A.alignment, A.vibration, A.monitoring, A.lubrication, A.training] },
    { id: 'motor-repair', title: 'Motor Repair', short: 'Get a motor repaired', icon: 'wrench', routeTo: 'shop-quote',
      fields: [{ id: 'phase', label: 'What type of motor?', type: 'chips', options: opt(['3', '3-phase AC'], ['servo', 'Servo motor'], ['1', 'Single-phase'], ['unknown', 'Not sure']),
          notices: [{ when: '1', text: "We repair 3-phase and servo motors. For a single-phase motor we'll quote you a new replacement instead. Keep going and we'll take care of it." },
                    { when: 'servo', text: 'Yes, we repair servo motors. A clear photo of the nameplate with the part number helps us most.' }] },
        { id: 'servoBrand', label: 'Servo brand', type: 'chips', showIf: { phase: ['servo'] }, options: opt('Fanuc', ['allen-bradley', 'Allen-Bradley / Rockwell'], 'Siemens', 'Yaskawa', 'Mitsubishi', 'Other', ['unknown', 'Not sure']) },
        { id: 'servoPart', label: 'Part / model number (from the nameplate)', type: 'text', showIf: { phase: ['servo'] }, placeholder: 'e.g. A06B-0235-B605', optional: true },
        { id: 'driveFault', label: 'Fault code on the drive (if any)', type: 'text', showIf: { phase: ['servo'] }, placeholder: 'e.g. SV0436 or "overcurrent"', optional: true },
        { id: 'symptoms', label: 'What is it doing? (pick any)', type: 'multi', options: opt(["won't-start", "Won't start"], ['tripping', 'Trips the breaker'], ['drive-fault', 'Drive shows a fault'], ['encoder', 'Encoder / feedback problem'], ['noise', 'Noisy or vibrating'], ['hot', 'Running hot'], ['burnt', 'Burnt smell'], ['water', 'Water or contamination'], ['bearing', 'Bearing failure'], ['unknown', 'Not sure, it just quit']) },
        F.down, F.spareAvail, F.transport,
        { ...F.hp, hideIf: { phase: ['servo'] } }, { ...F.rpm, hideIf: { phase: ['servo'] } }, { ...F.volts, hideIf: { phase: ['servo'] } }, { ...F.starting, hideIf: { phase: ['servo'] } }, F.history],
      // Ace repairs 3-phase and servo motors; a single-phase motor becomes a replacement quote
      variants: [{ when: { phase: '1' }, id: 'single-phase-replacement', routeTo: 'procurement', note: 'Single-phase motor: replacement only (Ace repairs 3-phase and servo)', hidePriorities: ['repair_vs_replace'] },
                 { when: { phase: 'servo' }, id: 'servo-repair', routeTo: 'shop-quote', note: 'Servo motor repair' }],
      photos: [PH.nameplate, PH.asset, PH.damage],
      priorities: [P.repairReplace, P.turnaround, P.rootCause],
      addOns: [A.newQuote, A.spare, A.install, A.alignment, A.vibration, A.vfdCheck, A.rg360, A.lubrication, A.training] },
    { id: 'new-pump', title: 'New Pump', short: 'Quote on a new pump', icon: 'pump', routeTo: 'procurement',
      fields: [F.replacing, F.pumpType, F.fluid, { id: 'flow', label: 'Flow (GPM)', type: 'number', placeholder: 'e.g. 300', unit: 'GPM', optional: true },
        { id: 'head', label: 'Head (ft) or pressure (psi)', type: 'text', placeholder: 'e.g. 120 ft', optional: true },
        { id: 'temp', label: 'Fluid temperature (°F)', type: 'number', placeholder: 'e.g. 70', unit: '°F', optional: true },
        { id: 'withMotor', label: 'Do you need the motor too?', type: 'chips', options: opt(['yes', 'Pump + motor'], ['no', 'Pump only'], ['unknown', 'Not sure']) }, F.starting, F.qty],
      photos: [PH.nameplate, PH.asset],
      priorities: [P.costSpeed, P.lifecycle, P.fit],
      addOns: [A.install, A.spare, A.inspectOld, A.alignment, A.vibration, A.vfdFlow, A.monitoring, A.training] },
    { id: 'pump-repair', title: 'Pump Repair', short: 'Get a pump rebuilt', icon: 'drop', routeTo: 'shop-quote',
      fields: [{ id: 'symptoms', label: 'What is it doing? (pick any)', type: 'multi', options: opt(['seal-leak', 'Leaking seal'], ['low-flow', 'Low flow or pressure'], ['cavitation', 'Noisy / cavitation'], ['vibration', 'Vibration'], ['hot', 'Running hot'], ['seized', "Seized / won't turn"], ['unknown', 'Not sure']) },
        F.down, F.pumpType, F.fluid, F.transport, F.history],
      photos: [PH.nameplate, PH.asset, PH.damage],
      priorities: [P.repairReplace, P.turnaround, P.materials],
      addOns: [A.motorCheck, A.newQuote, A.spare, A.install, A.alignment, A.vibration, A.rg360, A.training] },
    { id: 'field-service', title: 'Field Service', short: 'Installs, swap-outs, removals', icon: 'wrench', routeTo: 'field-service',
      fields: [{ id: 'services', label: 'What do you need? (pick any)', type: 'multi', options: opt(['install', 'Install new equipment'], ['swap', 'Swap out a motor or pump'], ['remove-reinstall', 'Remove and reinstall (for shop repair)'], ['troubleshooting', 'Mechanical troubleshooting'], ['electrical', 'Electrical work too'], ['unknown', 'Not sure, help me pick']) },
        { id: 'electricalWork', label: 'What kind of electrical work? (pick any)', type: 'multi', showIf: { services: ['electrical'] },
          options: opt(['power-troubleshooting', 'Power problem / troubleshooting'], ['vfd-starter', 'VFD or motor starter'], ['wiring', 'Wiring, conduit & wire'], ['panel-mcc', 'Panel or MCC'], ['disconnect', 'Disconnects & breakers'], ['generator', 'Generator hook-up'], ['lighting', 'Lighting'], ['other', 'Other']) },
        { id: 'fsVoltage', label: 'Voltage', type: 'chips', showIf: { services: ['electrical'] }, options: opt('120/208', '277/480', '480', ['mv', '4160 or higher'], ['unknown', 'Not sure']) },
        { id: 'goal', label: 'In your own words, what do you want to achieve?', type: 'textarea', optional: true, placeholder: 'e.g. Swap the 50 HP motor on the cooling tower fan during our shutdown on the 15th.' },
        { id: 'machines', label: 'How many machines?', type: 'number', placeholder: 'e.g. 3', unit: 'machines', optional: true },
        { id: 'site', label: 'Anything we should plan for? (pick any)', type: 'multi', options: opt(['shutdown-only', 'Work only during a shutdown'], ['loto', 'Confined space / lockout'], ['after-hours', 'Night or weekend work'], ['no-internet', 'No internet-connected devices allowed'], ['site-training', 'Site safety training required']) }, F.when],
      photos: [PH.area, PH.nameplate],
      // electrical work on a field service call: field service owns it, electrical estimating is told too
      variants: [{ when: { services: 'electrical' }, id: 'field-electrical', routeTo: 'field-service', alsoRouteTo: ['electrical-estimating'], note: 'Field service includes electrical work' }],
      priorities: [P.costSpeed, P.budgetSchedule],
      addOns: [A.alignment, A.vibration, A.inspectOld, A.spareReview, A.rg360, A.training] },
    { id: 'reliability', title: 'Reliability & PM', short: 'Vibration, alignment, PM programs', icon: 'pulse', routeTo: 'reliability',
      fields: [{ id: 'services', label: 'What are you looking for? (pick any)', type: 'multi', options: opt(['vibration', 'Vibration analysis'], ['alignment', 'Laser alignment'], ['balancing', 'Dynamic balancing'], ['motor-testing', 'Motor testing'], ['thermal', 'Thermal imaging'], ['ultrasonic', 'Ultrasonic / air leaks'], ['motion-amplification', 'Motion amplification video'], ['lubrication', 'Lubrication program'], ['pm-program', 'Preventive maintenance program (ReliabilityGuard 360)'], ['unknown', 'Not sure, help me plan it']) },
        { id: 'frequency', label: 'One visit or ongoing?', type: 'chips', options: opt(['once', 'One-time visit'], ['program', 'Ongoing (monthly, quarterly…)'], ['unknown', 'Not sure yet']) },
        { id: 'goal', label: 'In your own words, what do you want to achieve?', type: 'textarea', optional: true, placeholder: 'e.g. The fan on line 2 shakes at high speed. We want to know why before our shutdown on the 15th.' },
        { id: 'machines', label: 'How many machines?', type: 'number', placeholder: 'e.g. 3', unit: 'machines', optional: true },
        { id: 'site', label: 'Anything we should plan for? (pick any)', type: 'multi', options: opt(['shutdown-only', 'Work only during a shutdown'], ['loto', 'Confined space / lockout'], ['after-hours', 'Night or weekend work'], ['no-internet', 'No internet-connected devices allowed'], ['site-training', 'Site safety training required']) }, F.when],
      photos: [PH.area, PH.nameplate],
      priorities: [P.scope, P.deliverable],
      addOns: [A.monitoring, A.lubrication, A.bearingProtect, A.spareReview, A.tools, A.training] },
    { id: 'electrical', title: 'Electrical', short: 'Installs, troubleshooting, VFDs, power', icon: 'bolt', routeTo: 'electrical-estimating',
      fields: [{ id: 'projectType', label: 'What kind of work? (pick any)', type: 'multi', options: opt(['troubleshooting', 'Troubleshooting / repair'], ['equipment', 'Hook up new equipment'], ['vfd', 'VFD install or replacement'], ['mcc', 'MCC / switchgear'], ['circuits', 'New circuits, conduit & wire'], ['generator', 'Generator hook-up'], ['lighting', 'Lighting'], ['panel-upgrade', 'Panel upgrade'], ['other', 'Other']) },
        { id: 'goal', label: 'What are you trying to accomplish?', type: 'textarea', optional: true, placeholder: 'e.g. Replace three old drives on the cooling tower fans and add remote monitoring.' },
        { id: 'voltage', label: 'Service voltage', type: 'chips', options: opt('120/208', '277/480', '480', ['mv', '4160 or higher'], ['unknown', 'Not sure']) },
        F.drawings, { id: 'publicWork', label: 'Is this a public agency / prevailing wage project?', type: 'chips', options: opt(['yes', 'Yes'], ['no', 'No'], ['unknown', 'Not sure']) }, F.when],
      photos: [PH.area, PH.panel, PH.files],
      priorities: [P.budgetSchedule, P.innovation, P.energyGoal],
      addOns: [A.controls, A.panel, A.thermal, A.motorCheck, A.bearingProtect, A.maintenance, A.training] },
    { id: 'controls', title: 'Controls & Panels', short: 'PLC, HMI, UL508A panels', icon: 'panel', routeTo: 'electrical-estimating',
      fields: [{ id: 'kind', label: 'What do you need? (pick any)', type: 'multi', options: opt(['new-panel', 'New UL508A control panel'], ['plc-hmi', 'PLC / HMI programming'], ['retrofit', 'Upgrade an existing panel'], ['troubleshooting', 'Troubleshooting'], ['other', 'Other']) },
        { id: 'goal', label: 'What should the system do?', type: 'textarea', optional: true, placeholder: 'e.g. Start/stop two pumps on tank level, alarm on high level, show status on a screen.' },
        { id: 'ul', label: 'UL label required?', type: 'chips', options: opt(['yes', 'Yes'], ['no', 'No'], ['unknown', 'Not sure']) },
        { id: 'existing', label: 'Existing PLC or system brand (if any)', type: 'text', placeholder: 'e.g. Allen-Bradley CompactLogix', optional: true }, F.drawings, F.qty],
      photos: [PH.panel, PH.area, PH.files],
      priorities: [P.costSpeed, P.innovation, P.support],
      addOns: [A.install, A.startup, A.electrical, A.vfdCheck, A.motorCheck, A.training] },
    { id: 'training', title: 'Training', short: 'Classes for your team', icon: 'cap', routeTo: 'protech',
      fields: [{ id: 'topics', label: 'Which topics? (pick any)', type: 'multi', options: opt(['vibration', 'Vibration analysis'], ['alignment', 'Laser alignment'], ['lubrication', 'Lubrication'], ['motors', 'Motor maintenance & testing'], ['pumps', 'Pumps'], ['vfd-controls', 'VFDs & controls'], ['electrical-safety', 'Electrical safety'], ['unknown', 'Not sure, recommend a plan']) },
        { id: 'people', label: 'How many people?', type: 'number', placeholder: 'e.g. 6', unit: 'people' },
        { id: 'where', label: 'Where?', type: 'chips', options: opt(['protech', 'At ProTech Institute (Stockton)'], ['onsite', 'At our site'], ['unknown', 'Not sure']) },
        { id: 'level', label: "Your team's experience", type: 'chips', options: opt(['new', 'New to it'], ['some', 'Some experience'], ['advanced', 'Advanced']) },
        { id: 'goal', label: 'What should your team be able to do afterward?', type: 'textarea', placeholder: 'e.g. Align our own pumps and catch bearing problems early.', optional: true }],
      photos: [],
      priorities: [P.format, P.program],
      addOns: [A.assessment, A.rg360, A.tools, A.fieldVisit] },
    { id: 'other', title: 'Something Else', short: 'Not sure? Start here', icon: 'question', routeTo: 'triage',
      fields: [{ id: 'goal', label: 'Tell us what you need', type: 'textarea', required: true, placeholder: 'A few sentences is plenty. We will call you if we have questions.' },
        { id: 'equipment', label: 'What equipment is it about?', type: 'text', placeholder: 'e.g. 75 HP motor on a chiller pump', optional: true }],
      photos: [PH.nameplate, PH.asset, PH.files],
      priorities: [P.costSpeed, P.scope],
      addOns: [A.fieldVisit, A.rg360, A.spareReview, A.training] },
  ];

  // Fields that apply to these answers (showIf / hideIf on another field's value).
  // A condition matches when the answer is one of the listed values (or, for pick-any questions, includes one of them).
  const matches = (cond, fields) => Object.entries(cond).every(([k, vals]) => { const v = (fields || {})[k], want = [].concat(vals);
    return Array.isArray(v) ? v.some(x => want.includes(x)) : want.includes(v); });
  const visibleFields = (form, fields) => form.fields.filter(f => (!f.showIf || matches(f.showIf, fields)) && (!f.hideIf || !matches(f.hideIf, fields)));

  // The variant that applies to these answers (e.g. single-phase motor repair = replacement), or null.
  const variantOf = (form, fields) => (form.variants || []).find(v => matches(v.when, fields)) || null;

  const api = { CONFIG, FORMS, variantOf, visibleFields, serviceOf: id => FORMS.find(f => f.id === id && f.id !== 'other') || null, byId: id => FORMS.find(f => f.id === id) || null };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.AceForms = api;
})(typeof self !== 'undefined' ? self : this);
