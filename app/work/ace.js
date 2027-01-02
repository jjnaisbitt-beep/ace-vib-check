/* Ask Ace. #ace = Ace home, #ace-JOBID = ask about a job, #askace-MACHINEID = ask about a machine,
 * #askace = ask with no machine, #askace-kind-electrical = the same with the kind of help already picked.
 * #askace-part-PARTID = find this part, #askace-spare-MACHINEID = price a spare for it, #askace-pm-PMID = do this PM for us,
 * #askace-kind-pms = take some PMs off the crew, #askace-walkdown = walk the plant, tag the machines and check the list.
 *
 * window.AceAsk
 *   kinds, extras                 [{ id, label, sub, icon }]   kinds: repair | field | electrical | training | question   extras: spare | part | pms | walkdown
 *   row(what, opts)               one calm row that offers Ace where it fits, or '' (see its comment below)
 *   clean(text)                   a finding's words without "Send this to Ace now"
 *   suggest(job|null, machine)    { kind, why, second: { kind, why } | null, good }
 *   summary(jobOrMachine, opts)   the letter as plain text, under 1800 characters, most useful first
 *   payload(jobOrMachine, opts)   the same request as JSON
 *     opts: { kind, urgency: 'now'|'week'|'plan', note, who, phone, answers: {questionId: value|[values]}, off: {blockId: true}, part: partId, pms: [pmId] }
 *   sheet({ title, subject, body(contact), onSent })   a short letter in a sheet (the parts list uses it)
 *   asks(siteId)                  past asks, newest first
 *
 * WHERE A REPAIRSTACK INTAKE ADDRESS WOULD PLUG IN: nothing is posted anywhere today. The person's own email or phone carries the
 * request. payload() follows the customer request form's schema "ace-rfq/1" (same form ids, question ids, answers and urgency values), so
 * once an intake address exists: set AceAsk.endpoint to it and, in the click handler for [data-send="mail"], POST
 * JSON.stringify(AceAsk.payload(...)) there first, falling back to the email when it fails. Leave the endpoint empty until then. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, App = window.App, { T, ic } = App, esc = S.esc;
  const N = s => s;   // marks words that are translated later with T(variable)
  const PHONE = '(209) 464-6428', TEL = 'tel:+12094646428', MAX = 1790, DAY = 864e5;
  const ICON = {
    truck: '<path d="M2.5 6h11v10h-11zM13.5 9.5h4l3.5 3.5v3h-7.5"/><circle cx="7" cy="17.5" r="2"/><circle cx="17" cy="17.5" r="2"/>',
    ask: '<path d="M4 5h16v11h-8l-5 4v-4H4z"/><path d="M10 8.8a2 2 0 1 1 2.8 1.8c-.6.3-.8.6-.8 1.2M12 13.6h.01"/>',
    mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m4 7.5 8 6 8-6"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>' };
  const KINDS = [
    { id: 'repair', label: N('Repair a motor or pump'), sub: N('Rebuilt in our Stockton shop. Ask us to pick it up.'), icon: 'work' },
    { id: 'field', label: N('Send someone out'), sub: N('Vibration, alignment, balancing and installs at your plant.'), icon: ICON.truck },
    { id: 'electrical', label: N('Electrical work'), sub: N('Drives, starters, panels, breakers and wiring.'), icon: 'bolt' },
    { id: 'training', label: N('Train our crew'), sub: N('Hands-on classes at ProTech Institute, an Ace company, or at your plant.'), icon: 'grad' },
    { id: 'question', label: N('Just a question'), sub: N('Talk it over with someone who fixes these every day.'), icon: ICON.ask }];
  // Asked for where they come up (a part that ran out, a critical machine with no spare, a crew over its hours) and on the open question page.
  const EXTRAS = [
    { id: 'spare', label: N('Price a spare'), sub: N('A motor or pump on the shelf before you need it.'), icon: 'work' },
    { id: 'part', label: N('Find a part'), sub: N('Bearings, seals, belts, chain, drives. The number or a photo is enough.'), icon: 'search' },
    { id: 'pms', label: N('Take some PMs'), sub: N('Electrical tests, vibration, greasing: the ones your crew has no time or no gear for.'), icon: 'clock' },
    { id: 'walkdown', label: N('Walk the plant'), sub: N('We walk it with you, tag the machines and check the PM list.'), icon: 'list' }];
  const KIND = Object.fromEntries(KINDS.concat(EXTRAS).map(k => [k.id, k]));
  const typeName = k => ((((window.AceTypes || {}).list || []).find(t => t.key === k) || {}).name) || TYPES[k] || '';
  const LABEL = k => k === 'parts' ? N('Find parts') : (KIND[k] || KIND.question).label;
  const URG = [{ id: 'now', label: N('Now'), mail: 'We need help now.', form: 'now', level: 7 }, { id: 'week', label: N('This week'), mail: 'We need it this week.', form: 'week', level: 5 }, { id: 'plan', label: N('Plan it'), mail: 'No rush, we are planning ahead.', form: 'planning', level: 1 }];
  const urgOf = id => URG.find(u => u.id === id) || URG[2];
  const FORMS = { 'motor-repair': ['Motor Repair', 'shop-quote'], 'pump-repair': ['Pump Repair', 'shop-quote'], 'field-service': ['Field Service', 'field-service'], electrical: ['Electrical / VFD Project', 'electrical-estimating'], training: ['Training', 'protech'], other: ['Something Else', 'triage'] };
  const TYPES = { motor: 'Motor', cc_pump: 'Close-coupled pump', frame_pump: 'Frame-mounted pump', vert_pump: 'Vertical pump', dd_fan: 'Direct-drive fan', belt_fan: 'Belt-driven fan or blower', gear: 'Gearbox drive', comp: 'Air compressor', vfd: 'Variable speed drive', panel: 'Electrical panel' };

  // ---------- questions: only the ones that change the quote, in the request form's words ----------
  const o = (...a) => a.map(([v, t]) => ({ v, t }));
  const Q = {
    spareAvail: { id: 'spareAvail', label: N('Do you have a spare running in its place?'), short: 'Spare running in its place', options: o(['yes', N('Yes')], ['no', N('No')]) },
    transport: { id: 'transport', label: N('How will it get to our shop?'), short: 'Getting it to the shop', options: o(['pickup', N('Please pick it up')], ['dropoff', N("We'll drop it off")], ['onsite', N('Need it removed on site')]) },
    starting: { id: 'starting', label: N('How is it started?'), short: 'Started by', options: o(['vfd', N('VFD (variable speed drive)')], ['soft-start', N('Soft start')], ['across-the-line', N('Across the line (full voltage)')], ['unknown', N('Not sure')]) },
    services: { id: 'services', label: N('What do you need? (pick any)'), short: 'What we need', multi: true, options: o(['vibration', N('Vibration analysis')], ['alignment', N('Laser alignment')], ['balancing', N('Dynamic balancing')], ['troubleshooting', N('Troubleshooting')], ['install', N('Installation / removal')], ['unknown', N('Not sure, help me pick')]) },
    site: { id: 'site', label: N('Anything we should plan for? (pick any)'), short: 'Plan for', multi: true, options: o(['shutdown-only', N('Work only during a shutdown')], ['after-hours', N('Night or weekend work')], ['site-training', N('Site safety training required')]) },
    electricalWork: { id: 'electricalWork', label: N('What kind of electrical work? (pick any)'), short: 'Kind of work', multi: true, options: o(['power-troubleshooting', N('Power problem / troubleshooting')], ['vfd-starter', N('VFD or motor starter')], ['wiring', N('Wiring, conduit & wire')], ['panel-mcc', N('Panel or MCC')], ['disconnect', N('Disconnects & breakers')]) },
    voltage: { id: 'voltage', label: N('Service voltage'), short: 'Service voltage', options: o(['120-208', N('120/208')], ['277-480', N('277/480')], ['480', N('480')], ['mv', N('4160 or higher')], ['unknown', N('Not sure')]) },
    topics: { id: 'topics', label: N('Which topics? (pick any)'), short: 'Topics', multi: true, options: o(['vibration', N('Vibration analysis')], ['alignment', N('Laser alignment')], ['lubrication', N('Lubrication')], ['motors', N('Motor maintenance & testing')], ['pumps', N('Pumps')], ['vfd-controls', N('VFDs & controls')], ['unknown', N('Not sure, recommend a plan')]) },
    people: { id: 'people', label: N('How many people?'), short: 'People', options: o(['1-3', N('1 to 3')], ['4-8', N('4 to 8')], ['9+', N('9 or more')]) },
    where: { id: 'where', label: N('Where?'), short: 'Where', options: o(['protech', N('At ProTech Institute (Stockton)')], ['onsite', N('At our site')], ['unknown', N('Not sure')]) } };
  Object.assign(Q, {
    spareKind: { id: 'spareKind', label: N('What kind of spare?'), short: 'Kind of spare', options: o(['new', N('New')], ['rebuilt', N('Rebuilt')], ['either', N('Show me both')]) },
    otherMaker: { id: 'otherMaker', label: N('Is another maker okay if it fits?'), short: 'Another maker is okay if it fits', options: o(['yes', N('Yes')], ['no', N('No')]) },
    pmPick: { id: 'pmPick', label: N('Which PMs?'), short: '', multi: true, options: [] } });
  // PMs an outside motor and electrical shop is a natural fit for. Pressure, ammonia and lifting gear have their own inspectors.
  const NOT_OURS = /ammonia|refrig|boiler|crane|hoist|\blift truck|forklift|fire|eyewash/i, OURS = /vibrat|infrared|thermal|insulation|megohm|electrical|winding|align|balanc|motor|\bdrive\b|panel/i;
  const notOurs = p => { const m = S.machine(p.machineId) || {}; return NOT_OURS.test([p.title, m.name, m.type === 'nh3' ? 'ammonia' : ''].join(' ')); };
  const acePm = p => { return !notOurs(p) && !!(p.qualified || p.certified || OURS.test(p.title)); };
  const pmTime = p => (Number(p.minutes) || 10) / C.everyDays(p.every);
  // Best fits first, then the ones that take the most time.
  const pmList = site => C.pms(site.id).filter(p => !p.paused && S.machine(p.machineId) && !notOurs(p)).sort((a, b) => acePm(b) - acePm(a) || pmTime(b) - pmTime(a)).slice(0, 8);
  const pmName = p => `${T(p.title)}, ${(S.machine(p.machineId) || {}).name || ''}`;
  const pmQ = site => Object.assign({}, Q.pmPick, { options: pmList(site).map(p => ({ v: p.id, t: pmName(p) })) });
  const isPump = m => !!m && /pump/.test(m.type || '');
  const isMotorOrPump = m => !m || isPump(m) || !m.type || m.type === 'motor';
  const plate = m => m || {};   // plate facts sit on the machine itself; m.plate is the photo of the plate
  const questionsFor = (kind, m, site) => kind === 'pms' ? [pmQ(site || S.currentSite()), Q.site] : ({ spare: [Q.spareKind], part: [Q.otherMaker], walkdown: [Q.site], repair: [Q.spareAvail, Q.transport, Q.starting], field: [Q.services, Q.site], electrical: [Q.electricalWork].concat(m && plate(m).volts ? [] : [Q.voltage]), training: [Q.topics, Q.people, Q.where], question: [] }[kind] || []);

  // ---------- which kind of help fits ----------
  const RX = {
    elecGear: /\b(vfd|mcc|breaker|switchgear|panelboard|electrical panel|control panel|soft start(er)?|motor starter|transformer|disconnect|generator)\b/i,
    elec: /\btrip(s|ped|ping)?\b|\bbreakers?\b|\bfuses?\b|\bvfd\b|drive (fault|alarm|error)|fault code|no power|power loss|phase loss|single.?phas(e|ing)|\bwir(e|es|ing)\b|contactor|overload|\blights?\b|\bfloats?\b|\bsensors?\b|\bplc\b|\bhmi\b|hot (connection|lug|terminal)|\barc(ing)?\b/i,
    shop: /\bburn(t|ed|ing)?\b|smok(e|ing)|seized|locked up|won.?t (turn|start)|bearings? (is |are )?(bad|gone|shot|failed|failure|worn|noisy|noise)|(bad|failed|worn|noisy) bearing|\bseal\b.{0,20}(leak|drip|bad|fail|worn)|(leak|drip)\w*.{0,20}\bseal\b|(broke|snapped|cracked|bent).{0,14}(shaft|casing|housing|impeller)|(shaft|casing|housing|impeller).{0,14}(broke|snapped|cracked|bent)|grounded|to ground|insulation|megohm|low (flow|pressure)|cavitat/i,
    field: /vibrat|shak(e|es|ing|y)|\bbalanc|imbalance|misalign|\balign|loose|rattl|coupling|sheave|\bbelts?\b|in\/s|nois(e|y)|runs? (hot|rough)|running hot/i };
  const TOPICS = [
    ['lubrication', /\bgreas|\blub(e|ric)|\boil\b|dry bearing/i, N('{n} grease and oil repairs on this machine in six months. If it would help, we can show the crew the right amount and timing, hands on.')],
    ['alignment', /align|coupling/i, N('{n} alignment repairs on this machine in six months. If it would help, we can walk the crew through it, hands on.')],
    ['belts', /\bbelts?\b|\bchains?\b|sheave|sprocket/i, N('{n} belt and chain repairs on this machine in six months. If it would help, we can walk the crew through setup and tension, hands on.')]];
  const realFix = w => w.kind === 'fix' && !w.declined && w.status !== 'new';   // not a request nobody took yet, not one that was turned down
  function repeatTopic(m) {
    if (!m) return null; const fixes = C.jobsFor(m.id).filter(w => realFix(w) && Date.now() - w.created < 183 * DAY); let best = null;
    TOPICS.forEach(([id, rx, why]) => { const n = fixes.filter(w => rx.test(w.title + ' ' + (w.fix || ''))).length; if (n > 1 && (!best || n > best.n)) best = { id, n, why }; }); return best;
  }
  // The open job that says the most about a machine: down first, then the most urgent, then one that came from a finding.
  const openJobOn = m => m ? C.jobsFor(m.id).filter(w => w.status !== 'done' && w.kind !== 'pm').sort((a, b) => (b.down - a.down) || (a.prio - b.prio) || (!!b.from - !!a.from) || (b.created - a.created))[0] || null : null;
  const words = job => job ? [job.title, job.from && job.from.tool !== 'vib' ? job.from.text : '', ...(job.notes || []).map(x => x.text), ...(job.steps || []).filter(s => s.ok === false).map(s => s.text + ' ' + (s.note || ''))].join('. ') : '';
  function suggest(job, m) {
    if (!m && job && job.machineId) m = S.machine(job.machineId); const cond = m ? S.condition(m) : { n: 0 };
    if (!job && m) { const j = openJobOn(m); if (j && (j.down || j.prio === 1 || cond.n < 3)) job = j; }   // someone already wrote down what is wrong with it
    const trouble = cond.n >= 3, open = job && job.status !== 'done' && job.kind !== 'project';
    const text = words(job) + (trouble && cond.tool !== 'vib' ? '. ' + cond.text : ''), vib = (trouble && cond.tool === 'vib') || !!(job && job.from && job.from.tool === 'vib' && job.from.level >= 3);
    const rep = repeatTopic(m), lately = m ? fixes90(m) : [], often = lately.length; let kind, why, good = false;
    const gear = m && (/^(vfd|panel|mcc|breaker|starter|transformer|xfmr|switch|disconnect|elec|gen)/.test(m.type || '') || RX.elecGear.test(m.name || ''));
    if (open && job.status === 'wait' && job.waitFor === 'Parts') { kind = 'part'; why = T('This job is waiting on a part.'); }
    else if ((gear && (job || trouble)) || (RX.elec.test(text) && !/burnt|smok/i.test(text))) { kind = 'electrical'; why = gear ? T('This is electrical gear, so an Ace electrician fits best.') : T('This reads like an electrical problem, so an Ace electrician fits best.'); }
    else if (RX.shop.test(text) && isMotorOrPump(m)) { kind = 'repair'; why = T('This sounds like a job for the repair shop.'); }
    else if (vib) { kind = 'field'; why = T('The vibration check found it, so someone with an analyzer fits best.'); }
    else if (RX.field.test(text)) { kind = 'field'; why = T('This is best looked at while it runs, at your plant.'); }
    else if ((job && job.down) || (trouble && cond.n >= 4)) { kind = m && isMotorOrPump(m) ? 'repair' : 'field'; why = kind === 'repair' ? T('This sounds like a job for the repair shop.') : T('This is best looked at in place, at your plant.'); }
    else if (open || trouble) { kind = 'field'; why = T('This is best looked at in place, at your plant.'); }
    else if (often > 2) { kind = 'field'; why = repSay(lately) + '. ' + T('It is worth finding out why it keeps coming back.'); }
    else { kind = 'question'; good = true; why = !m ? '' : cond.n ? T('This machine looks fine. Nothing here needs Ace right now. Ask anything you like.') : T('Nothing is wrong on record here. Ask anything you like.'); }
    if (rep && good) { good = false; why = T('Pick what would help. The repairs on record go with it.'); }
    const noSpare = m && C.critOf(m) === 'A' && spareOf(m) === 'no' && (cond.n >= 4 || isDown(m));
    return { kind, why, good, second: rep ? { kind: 'training', topic: rep.id, why: T(rep.why, { n: rep.n }) } : noSpare ? { kind: 'spare', why: T('This machine is critical and has no spare. Ask us to price one too.') } : null };
  }

  // ---------- the letter ----------
  // Always in English: people at Ace read it.
  const day = t => { const d = new Date(t); return d.toLocaleDateString('en-US', Object.assign({ month: 'short', day: 'numeric' }, d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {})); };
  const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; const c = s.slice(0, n - 1), i = c.lastIndexOf(' '); return (i > n * .6 ? c.slice(0, i) : c).replace(/[.,;: ]+$/, '') + '…'; };
  const dot = s => (s = String(s || '').trim()) && !/[.!?…]$/.test(s) ? s + '.' : s;
  const fullName = m => m.name + (m.tag && !m.name.includes(m.tag) ? ' (' + m.tag + ')' : '');
  function plateLines(m) {
    const p = plate(m), get = (...k) => { for (const x of k) if (p[x] != null && typeof p[x] !== 'object' && String(p[x]).trim() !== '') return String(p[x]).trim(); return ''; }, unit = (v, u) => v && (/^[\d.,/\- ]+$/.test(v) ? v + ' ' + u : v);
    const a = [m.type === 'other' ? '' : typeName(m.type), unit(get('hp'), 'HP') || unit(get('kw'), 'kW'), unit(get('rpm'), 'RPM'), unit(get('volts', 'voltage'), 'V'), unit(get('amps', 'fla'), 'A'), get('phase', 'ph') && (/^\d$/.test(get('phase', 'ph')) ? get('phase', 'ph') + '-phase' : get('phase', 'ph')), get('frame') && 'frame ' + get('frame'), get('enclosure', 'encl')].filter(Boolean).join(', ');
    const b = [get('maker', 'mfr', 'manufacturer', 'make', 'brand'), get('model', 'cat', 'catalog') && 'model ' + get('model', 'cat', 'catalog'), get('serial', 'sn') && 'serial ' + get('serial', 'sn'), get('bearings') && 'bearings ' + get('bearings'), get('de') && 'drive end bearing ' + get('de'), get('ode') && 'other end bearing ' + get('ode')].filter(Boolean).join(', ');
    const spare = (m.route && m.route.spare) || m.spare, run = [Number(m.hoursPerDay) > 0 && `Runs ${m.hoursPerDay} h a day` + (Number(m.daysPerWeek) > 0 ? `, ${m.daysPerWeek} days a week` : ''), C.critOf(m) === 'A' && 'critical to the plant', spare === 'yes' ? 'we have a spare' : spare === 'no' ? 'no spare' : ''].filter(Boolean).join(', ');
    return [a, b, run && run[0].toUpperCase() + run.slice(1)].filter(Boolean);
  }
  // Findings end with advice to the crew ("Send this to Ace now."). It makes no sense in a letter to Ace, so only the facts stay.
  function clean(s) {
    s = String(s == null ? '' : s);
    const t = s.replace(/[,;]?\s*\b(?:and then|then|and)\s+(?:send|call)\b[^.;!?]*?\bAce\b[^.;!?]*/gi, '').replace(/(^|[.;!?]\s+|:\s+)(?:please\s+)?(?:send|call)\b[^.;!?]*?\bAce\b[^.;!?]*[.;!?]?/gi, '$1')
      .replace(/(^|[.:;]\s+)have Ace do\b/gi, '$1Do').replace(/\bhave Ace do\b/gi, 'do').replace(/ with Ace\b/g, '').replace(/\bCALL ACE\b/g, 'URGENT').replace(/\s+/g, ' ').replace(/ ([.,;])/g, '$1').trim();
    return t || s.trim();
  }
  const TOOL = { vib: 'vibration check', route: 'PM route', work: 'PM check' };
  const LV = n => ((S.LEVELS[n] || {}).label || '').replace('CALL ACE', 'URGENT');
  function foundLines(job, m) {
    const c = m ? S.condition(m) : { n: 0 }, f = job && job.from, out = [];
    if (f && f.text) out.push(`${f.level ? LV(f.level) + ', ' : ''}${TOOL[f.tool] || 'check'}${f.t ? ', ' + day(f.t) : ''}: ${clip(clean(f.text), 330)}`);
    if (c.n >= 3 && !(f && f.text && (f.t === c.t || f.text === c.text))) out.push(`${LV(c.n)}, ${TOOL[c.tool] || 'check'}, ${day(c.t)}: ${clip(clean(c.text), 330)}`);
    return out;
  }
  function readingLines(job, m) {
    const r = [], num = v => v !== '' && v != null && /\d/.test(String(v)), one = (l, v, u) => `${clip(l, 40)} ${v}${u ? ' ' + u : ''}`;
    if (job) { const s = (job.steps || []).filter(x => x.kind === 'reading' && num(x.value)); if (s.length) r.push({ t: job.done || Date.now(), s: 'This job: ' + s.map(x => one(x.text, x.value, x.unit)).join(', ') }); }
    if (!m) return r.map(x => x.s);
    const log = (m.log || []).slice().sort((a, b) => b.t - a.t), v = log.find(e => e.tool === 'vib' && e.data && (e.data.bySpot || num(e.data.value)));
    if (v) { const d = v.data; if (d.bySpot && d.bySpot.some(x => num(x.val))) r.push({ t: v.t, s: `Vibration, ${day(v.t)}: ` + d.bySpot.filter(x => num(x.val)).map(x => one(x.name, Number(x.val).toFixed(3), 'in/s')).join(', ') });
      else if (d.mode === 'mic') { if (d.vs === 'normal') r.push({ t: v.t, s: `Sound check, ${day(v.t)}: ${d.value} dB over its normal` }); } else r.push({ t: v.t, s: `Vibration, ${day(v.t)}: ${one(d.spotName || 'Motor', Number(d.value).toFixed(3), d.unit || 'in/s')}` }); }
    const site = S.find(m.id).site, runs = ((site && site.routes) || []).slice().sort((a, b) => (b.started || 0) - (a.started || 0));
    for (const run of runs) { const it = (run.items || []).find(x => x.machineId === m.id && x.readings && Object.values(x.readings).some(num)); if (!it) continue;
      r.push({ t: it.t || run.started, s: `PM route, ${day(it.t || run.started)}: ` + Object.keys(it.readings).filter(k => num(it.readings[k])).map(k => one(k, it.readings[k], ((run.checks || []).find(c => c.label === k) || {}).unit)).join(', ') }); break; }
    const w = log.find(e => e.tool === 'work' && e.data && e.data.wo !== (job && job.id) && e.data.readings && Object.keys(e.data.readings).length);
    if (w) r.push({ t: w.t, s: `PM check, ${day(w.t)}: ` + Object.entries(w.data.readings).map(([k, x]) => one(k, x.value, x.unit)).join(', ') });
    return r.sort((a, b) => b.t - a.t).map(x => clip(x.s, 230));
  }
  const repairLines = (job, m, n) => m ? C.jobsFor(m.id).filter(w => w.status === 'done' && w.kind !== 'pm' && !w.declined && w !== job).slice(0, n).map(w => clip(`${day(w.done)}: ${dot(w.title)} ${w.fix || ''}`, 200)) : [];
  function jobLines(job, m) {
    const j = job || openJobOn(m); if (!j) return [];
    return [clip(`Job ${j.no}: ${dot(j.title)} ${j.status === 'done' ? 'Done ' + day(j.done) : (j.status === 'new' ? 'Reported ' : 'Opened ') + day(j.created)}${j.status === 'done' ? '' : j.down ? ', machine is down' : j.prio === 1 ? ', urgent' : ''}${j.status === 'wait' && j.waitFor && j.waitFor !== 'Ace' ? ', waiting on ' + j.waitFor.toLowerCase() : ''}`, 220)].concat((j.notes || []).slice().sort((a, b) => b.t - a.t).slice(0, 4).map(x => clip(`${day(x.t)}: ${x.text}`, 260)));
  }
  const partLine = p => [p.name, p.no && 'part ' + p.no, p.maker].filter(Boolean).join(', ');
  function partLines(part, m) {
    if (!part) return m ? C.partsFor(m.id).map(p => partLine(p) + (p.qty != null ? `, ${p.qty} on hand` : '')).slice(0, 6) : [];
    const on = (part.machineIds || []).map(id => S.machine(id)).filter(Boolean);
    return [partLine(part), part.qty != null ? `${part.qty} on hand${part.min != null ? ', reorder at ' + part.min : ''}` : '', on.length ? 'Used on ' + on.slice(0, 5).map(fullName).join(', ') + (on.length > 5 ? ` and ${on.length - 5} more` : '') : '', part.note].filter(Boolean).map(x => clip(x, 220));
  }
  const pmLines = ids => ids.map(C.pm).filter(Boolean).map(p => clip([p.title, (S.machine(p.machineId) || {}).name, C.everyLabel(p.every).toLowerCase(), p.minutes && p.minutes + ' min', p.qualified && 'needs an electrician', p.certified && 'needs a specialist', p.lockout && 'lockout'].filter(Boolean).join(', '), 160));
  function plantLines(site) {
    const ms = site.machines, by = {}, live = C.pms(site.id).filter(p => !p.paused), has = new Set(live.map(p => p.machineId)), n = (k, one, many) => k ? `${k} ${k === 1 ? one : many}` : ''; ms.forEach(m => { const t = typeName(m.type) || 'Other'; by[t] = (by[t] || 0) + 1; });
    if (!ms.length) return [];
    return [`${n(ms.length, 'machine', 'machines')}: ` + Object.entries(by).sort((a, b) => b[1] - a[1]).map(([t, k]) => `${t.toLowerCase()}${k > 1 ? ` (${k})` : ''}`).join(', '), 'Areas: ' + (C.areas(site.id).map(a => a.name).filter(Boolean).join(', ') || 'not sorted yet'),
      [n(ms.filter(m => C.critOf(m) === 'A').length, 'critical', 'critical'), n(live.length, 'PM on the list', 'PMs on the list'), n(ms.filter(m => !has.has(m.id)).length, 'machine with no PM', 'machines with no PM'), n(ms.filter(m => !S.condition(m).n).length, 'never checked', 'never checked')].filter(Boolean).join(', ')].map(x => clip(x, 300));
  }
  const answerText = (q, v) => [].concat(v).map(x => (q.options.find(y => y.v === x) || {}).t).filter(Boolean).join(', ');
  const companyOf = site => String(S.settings().company || (site && (site.customer || site.name)) || '').trim();
  const isMachine = x => !!x && Array.isArray(x.log);
  // Everything the letter, the preview and the JSON are made from. x: a job, a machine or null.
  function draft(x, opt) {
    opt = opt || {}; const job = x && !isMachine(x) ? x : null, m = opt.kind === 'walkdown' ? null : isMachine(x) ? x : job && job.machineId ? S.machine(job.machineId) : null, site = (m && S.find(m.id).site) || (job && C.siteOfJob(job.id)) || S.currentSite(), st = S.settings();
    const kind = KIND[opt.kind] ? opt.kind : suggest(job, m).kind, u = urgOf(opt.urgency || defaultUrgency(job, m)), part = kind === 'part' && opt.part ? C.part(opt.part) : null, down = !!(job && job.down && job.status !== 'done') || (!job && isDown(m)), who = String(opt.who == null ? st.who || '' : opt.who).trim(), phone = String(opt.phone == null ? st.phone || '' : opt.phone).trim(), note = clip(opt.note, 300);
    const pmIds = [].concat((opt.answers || {}).pmPick || opt.pms || []).filter(id => C.pm(id)), answers = questionsFor(kind, m, site).filter(q => q.id !== 'pmPick').filter(q => { const v = (opt.answers || {})[q.id]; return Array.isArray(v) ? v.length : v; }).map(q => ({ id: q.id, label: q.label, short: q.short, value: opt.answers[q.id], display: answerText(q, opt.answers[q.id]) }));
    const what = { repair: isPump(m) ? 'We need a pump repaired.' : m && m.type === 'motor' ? 'We need a motor repaired.' : 'We need a motor or pump repaired.', field: 'We need someone out here.', electrical: 'We need electrical work.', training: 'We would like training for our crew.', question: 'We have a question.', spare: isPump(m) ? 'We would like a price on a spare pump.' : 'We would like a price on a spare motor.', part: part ? 'We need help finding this part.' : 'We need help finding a part.', pms: pmIds.length === 1 ? 'We would like Ace to do this PM for us.' : 'We would like Ace to take some of our PMs.', walkdown: 'We would like Ace to walk the plant with us, tag the machines and check our PM list.' }[kind];
    const name = m ? fullName(m) : job ? job.machineName : '', where = m ? C.areaOf(m) : '';
    const blocks = [{ id: 'part', title: part ? 'The part' : 'Parts on file for it', lines: kind === 'part' ? partLines(part, m) : [] }, { id: 'pms', title: 'PMs we would hand over', lines: kind === 'pms' ? pmLines(pmIds) : [] }, { id: 'plant', title: 'The plant', lines: kind === 'walkdown' ? plantLines(site) : [] }, { id: 'machine', title: 'Nameplate', lines: m ? plateLines(m) : [] }, { id: 'found', title: 'What we found', lines: foundLines(job, m) }, { id: 'job', title: 'Open job', lines: jobLines(job, m) },
      { id: 'readings', title: 'Last readings', lines: readingLines(job, m) }, { id: 'repairs', title: 'Last repairs', lines: repairLines(job, m, kind === 'training' ? 5 : 3) }].filter(b => b.lines.length);
    if (job && job.status === 'done') blocks.forEach(b => { if (b.id === 'job') b.title = 'The job'; });
    const off = Object.assign({}, { training: { machine: true, found: true, readings: true }, part: { found: true, readings: true, repairs: true }, spare: { readings: true, repairs: true }, pms: { found: true, readings: true, repairs: true, job: true } }[kind], opt.off || {}); blocks.forEach(b => { b.on = !off[b.id]; });
    const intro = [`${what} ${kind === 'question' && u.id === 'plan' ? '' : u.id === 'now' && down ? 'We are down now.' : u.mail}`.trim()]; if (name) intro.push(`Machine: ${name}${where && !name.includes(where) ? ', ' + where : ''}`); answers.forEach(a => intro.push(`${a.short}: ${a.display}`)); if (note) intro.push('', note);
    const sign = [[who, phone].filter(Boolean).join(', '), companyOf(site)].filter(Boolean);
    const subject = clip(`${u.id === 'now' ? (down ? 'Down now: ' : 'Urgent: ') : ''}${{ repair: 'Repair', field: 'Field service', electrical: 'Electrical work', training: 'Crew training', question: 'Question', spare: 'Price a spare', part: 'Find a part', pms: 'PMs for Ace', walkdown: 'Plant walk-down' }[kind]}${part ? ', ' + part.name : name ? ', ' + name : ''}${companyOf(site) ? ', ' + companyOf(site) : ''}`, 140);
    fit(intro, blocks, sign);
    return { job, m, site, kind, u, part, pmIds, who, phone, note, answers, blocks, intro, sign, subject };
  }
  const bodyOf = (intro, blocks, sign) => ['Hi Ace,', '', ...intro, ...blocks.filter(b => b.on).flatMap(b => ['', b.title.toUpperCase(), ...b.lines]), '', 'Thank you,', ...sign].join('\n').trim();
  // Email links break when they get long, so the least useful lines go first until it fits.
  function fit(intro, blocks, sign) {
    const by = id => blocks.find(b => b.id === id && b.on && b.lines.length), long = () => bodyOf(intro, blocks, sign).length > MAX;
    for (const [id, keep] of [['repairs', 1], ['readings', 2], ['job', 2], ['pms', 6], ['repairs', 0], ['readings', 0], ['job', 1], ['found', 1], ['machine', 1]]) { const b = by(id); while (b && long() && b.lines.length > keep) { b.lines.pop(); b.cut = true; } }
    blocks.forEach(b => { if (!b.lines.length) b.on = false; });
  }
  const summary = (x, opt) => { const d = draft(x, opt); return bodyOf(d.intro, d.blocks, d.sign); };
  function payload(x, opt) {
    const d = draft(x, opt), form = { repair: isPump(d.m) ? 'pump-repair' : 'motor-repair', field: 'field-service', electrical: 'electrical', training: 'training', question: 'other', spare: 'other', part: 'other', walkdown: 'field-service', pms: d.pmIds.length && d.pmIds.every(id => C.pm(id).qualified) ? 'electrical' : 'field-service' }[d.kind], openJob = d.job || openJobOn(d.m), on = id => { const b = d.blocks.find(y => y.id === id); return !!(b && b.on); }, p = d.m ? plate(d.m) : null;
    return { schema: 'ace-rfq/1', id: S.uid(), submittedAt: new Date().toISOString(), form: { id: form, title: FORMS[form][0], routeTo: FORMS[form][1], variant: null, note: null, alsoRouteTo: [] },
      contact: { name: d.who, company: companyOf(d.site), email: '', phone: d.phone, shipTo: '', prefer: '' }, urgency: d.u.form, urgencyLevel: d.u.level, source: { link: 'app', heard: null },
      ask: { kind: d.kind, down: !!(openJob && openJob.down), part: d.part ? (({ id, name, no, maker, qty, min }) => ({ id, name, no: no || '', maker: maker || '', qty, min }))(d.part) : null,
        pms: d.kind === 'pms' ? d.pmIds.map(C.pm).map(p => ({ id: p.id, title: p.title, machine: (S.machine(p.machineId) || {}).name || '', every: p.every, minutes: p.minutes, qualified: !!p.qualified, certified: !!p.certified, lockout: !!p.lockout })) : [], plant: d.kind === 'walkdown' ? plantLines(d.site) : [] },
      answers: d.answers.map(a => ({ id: a.id, label: a.label, value: a.value, display: a.display })).concat(d.note ? [{ id: 'goal', label: 'In your own words', value: d.note, display: d.note }] : []), priorities: [], addOns: [],
      equipment: d.m ? { id: d.m.id, name: d.m.name, tag: d.m.tag || '', type: d.m.type || '', location: C.areaOf(d.m), critical: C.critOf(d.m) === 'A', spare: spareOf(d.m) || 'unknown', nameplate: on('machine') ? { hp: p.hp || null, rpm: p.rpm || null, volts: p.volts || null, lines: plateLines(d.m) } : null } : null,
      history: { condition: on('found') && d.m ? (({ n, label, t, tool, text }) => ({ n, label, t, tool, text: clean(text) }))(S.condition(d.m)) : null, readings: on('readings') ? readingLines(d.job, d.m) : [], repairs: on('repairs') ? repairLines(d.job, d.m, 5) : [], job: openJob ? { id: openJob.id, no: openJob.no, title: openJob.title, status: openJob.status, prio: openJob.prio, down: !!openJob.down, notes: on('job') ? jobLines(openJob, d.m).slice(1) : [] } : null },
      photos: [], text: bodyOf(d.intro, d.blocks, d.sign) };
  }
  const mailTo = () => String(S.settings().mail || '').trim();
  const mailHref = (subject, body) => `mailto:${encodeURIComponent(mailTo()).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`;
  function defaultUrgency(job, m) { const j = job || openJobOn(m), open = j && j.status !== 'done'; if (open && (j.down || j.prio === 1)) return 'now'; if ((open && j.status === 'wait' && j.waitFor === 'Parts') || (m && S.condition(m).n >= 4)) return 'week'; return 'plan'; }
  async function copy(text) {
    let ok = false; try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { const a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; (document.querySelector('.ace-sheet') || document.body).append(a); a.select(); try { ok = document.execCommand('copy'); } catch (er) {} a.remove(); }
    UI.toast(ok ? T('Copied. Paste it in an email or a text.') : T('Could not copy. Press and hold the text to copy it.')); return ok;
  }

  // ---------- asks on record ----------
  /* One ask waits in settings.acePending until the person says whether it went, so the question is still there if the phone
   * closed the app while the email was open. */
  const setPending = p => S.setSettings({ acePending: p });
  const pending = () => { const p = S.settings().acePending; return p && Date.now() - p.t < 3 * DAY && S.site(p.siteId) ? p : null; };
  function record(p) {
    const t = Date.now(), a = Object.assign({ kind: p.kind, t, urgency: p.urgency, note: p.note || '' }, p.what ? { what: p.what } : {}), job = p.jobId && C.job(p.jobId), mid = p.machineId || (job && job.machineId);
    if (job) C.updateJob(job.id, { ace: a });
    if (mid && S.machine(mid)) S.log(mid, { tool: 'work', text: `Asked Ace: ${LABEL(p.kind)}${p.what ? ', ' + p.what : ''}. ${urgOf(p.urgency).label}.${p.note ? ' ' + dot(p.note) : ''}`, data: { event: 'ace', kind: p.kind, urgency: p.urgency, note: p.note || '', what: p.what || '', by: C.me(), wo: job ? job.id : null } });
    else if (!job) { const s = S.site(p.siteId) || S.currentSite(); S.updateSite(s.id, { aceAsks: (s.aceAsks || []).concat(Object.assign({ id: S.uid() }, a)).slice(-50) }); }
    setPending(null); return a;
  }
  function asks(siteId) {
    const s = (siteId && S.site(siteId)) || S.currentSite(), out = [];
    C.jobs(s.id).forEach(w => { if (w.ace) out.push({ t: w.ace.t, kind: w.ace.kind, note: w.ace.note, title: w.title, machine: S.machine(w.machineId), job: w, status: w.status === 'done' ? 'done' : w.status === 'wait' && w.waitFor === 'Ace' ? 'wait' : 'asked' }); });
    s.machines.forEach(m => (m.log || []).forEach(e => { if (e.data && e.data.event === 'ace' && !(e.data.wo && (C.job(e.data.wo) || {}).ace)) out.push({ t: e.t, kind: e.data.kind, note: e.data.note, what: e.data.what || '', title: '', machine: m, job: null, status: 'asked' }); }));
    (s.aceAsks || []).forEach(a => out.push({ t: a.t, kind: a.kind, note: a.note, what: a.what || '', title: '', machine: null, job: null, status: 'asked' }));
    return out.sort((a, b) => b.t - a.t);
  }

  // ---------- one calm row that offers Ace where it fits ----------
  /* AceAsk.row({ job | machine | part | pm | load | walkdown }, { tone, about }) -> HTML, or '' when there is nothing worth offering.
   *   job, machine, part, pm: the record or its id. find: words for a part that is not on the list (set AceAsk.note to them on the tap). load: anything truthy (the crew is over its hours). walkdown: true (end of setup).
   *   tone  'down' = call first, the ask beside it. 'quiet' = one link. Left out: a down machine gets 'down', everything else 'quiet'.
   *   about 'spare' | 'plan' | 'help' picks the words for a machine. Left out: the most useful one. Healthy machines always get ''. */
  App.css('ace-row', `
  .ace-row { display: flex; align-items: center; gap: 12px; min-height: 56px; margin: 12px 0; padding: 10px 14px; border-radius: 16px; background: color-mix(in srgb, var(--ink) 6%, var(--bg)); color: var(--ink); text-decoration: none; font: 700 1rem/1.3 var(--font); text-align: left; -webkit-tap-highlight-color: transparent; }
  a.ace-row:active { transform: scale(.99); } .ace-row > .ic { width: 26px; height: 26px; color: var(--ink-2); } .ace-row .chev { width: 18px; height: 18px; color: var(--muted); } .ace-row .grow { overflow-wrap: anywhere; } .ace-row small { display: block; margin-top: 2px; font-weight: 500; font-size: .92rem; line-height: 1.35; color: var(--ink-2); }
  .ace-row.down { flex-wrap: wrap; background: var(--surface); border: 1px solid var(--control-line); padding: 12px 14px; } .ace-row.down .grow { flex: 1 1 150px; } .ace-row.down .acts { display: flex; gap: 8px; flex: 1 1 240px; } .ace-row.down .btn { flex: 1; min-height: 52px; padding: 0 12px; } .ace-row.down .btn .ic { width: 20px; height: 20px; }
  @media (min-width: 900px) { .ace-row.down .acts { flex: 0 0 auto; } .ace-row.down .btn { min-width: 124px; } }
  @media print { .ace-row { display: none !important; } }`);
  const isDown = m => !!m && (C.isDown ? !!C.isDown(m) : C.jobsFor(m.id).some(w => w.status !== 'done' && w.down));
  const spareOf = m => (m && ((m.route && m.route.spare) || m.spare)) || '';
  const lastAsk = (job, m) => { if (job && job.ace) return job.ace; if (!m) return null; const e = (m.log || []).filter(x => x.data && x.data.event === 'ace' && Date.now() - x.t < 30 * DAY).sort((a, b) => b.t - a.t)[0]; return e && (!job || (e.data.wo || job.id) === job.id) ? { t: e.t, kind: e.data.kind } : null; };
  const rowLink = (href, icon, text, sub, about) => `<a class="ace-row" data-ace="${about}" href="${href}">${ic(icon)}<span class="grow">${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${ic('chev', 'chev')}</a>`;
  const rowCall = (text, sub, ask, askText, about) => `<div class="ace-row down" data-ace="${about}"><span class="grow">${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="acts"><a class="btn" href="${TEL}" aria-label="${esc(T('Call Ace {phone}', { phone: PHONE }))}">${ic('phone')}${esc(T('Call Ace'))}</a>${ask ? `<a class="btn" href="${ask}">${esc(askText)}</a>` : ''}</span></div>`;
  // How often a machine came back, in the board's words: finished repairs, and the open ones apart.
  const repSay = l => { const open = l.filter(w => w.status !== 'done').length, done = l.length - open; return !open ? T('{n} repairs in 90 days', { n: done }) : !done ? T('{n} repairs open at once', { n: open }) : done === 1 ? T('1 repair in 90 days, {m} more open', { m: open }) : T('{n} repairs in 90 days, {m} more open', { n: done, m: open }); };
  const fixes90 = m => C.jobsFor(m.id).filter(w => realFix(w) && w.status !== 'new' && Date.now() - w.created < 90 * DAY);
  function row(x, o) {
    try {
      x = x || {}; o = o || {}; const rec = (v, get) => v && typeof v === 'object' ? v : v ? get(v) : null, L = App.link;
      if (x.walkdown) return rowLink('#askace-walkdown', 'list', T('Want Ace to walk the plant, tag the machines and check this list?'), '', 'walkdown');
      if (x.load) return rowLink('#askace-kind-pms', 'work', T('Ace can take some of these'), T('Pick which ones. The list goes with the question.'), 'load');
      if (x.find != null) return rowLink('#askace-kind-part', 'search', T("Can't find it? Ace can look."), '', 'part');
      if (x.part) { const p = rec(x.part, C.part); return p ? rowLink(L('askace', 'part-' + p.id), 'search', T("Can't find it? Ace can look."), '', 'part') : ''; }
      const pm = x.pm ? rec(x.pm, C.pm) : null, job = x.job ? rec(x.job, C.job) : null, m = x.machine ? rec(x.machine, S.machine) : S.machine((job || pm || {}).machineId);
      if (job && job.status === 'done') return '';
      const down = o.tone === 'down' || (o.tone !== 'quiet' && (job ? job.down : !pm && isDown(m))), ask = job ? L('ace', job.id) : m ? L('askace', m.id) : '#askace';
      if (down) return rowCall(T('Need a hand?'), spareOf(m) === 'yes' ? T('You have a spare on the shelf.') : spareOf(m) === 'no' && m ? T('No spare on the shelf.') : '', ask, T('Ask Ace'), 'down');
      const a = lastAsk(job, m), days = a ? C.diffDays(C.today(), C.ymd(a.t)) : 0;
      if (a && !pm) return days >= 3 ? rowCall(T('Asked Ace {n} days ago. No news yet?', { n: days }), '', '', '', 'news') : '';
      if (job && job.status === 'wait' && job.waitFor === 'Parts') return rowLink(ask, 'search', T("Can't find it? Ace can look."), '', 'part');
      const f = pm || (job && (job.qualified || job.certified) ? job : null);
      if (f) return !(f.qualified || f.certified) || (f.qualified && !f.certified && notOurs(f)) ? '' : rowLink(pm ? L('askace', 'pm-' + pm.id) : ask, f.qualified ? 'bolt' : 'user', f.qualified ? T('No electrician on the crew? Ace can do this one.') : T('No specialist lined up? Ask Ace who can do it.'), '', 'pm');
      if (!m) return '';
      const c = S.condition(m), crit = C.critOf(m) === 'A', fixes = C.jobsFor(m.id).filter(realFix), lately = fixes90(m), often = lately.length, trouble = c.n >= 3 || often > 1 || fixes.some(w => w.status !== 'done' && w.prio === 1), about = o.about || (c.n === 3 && crit ? 'plan' : 'help'), bare = crit && spareOf(m) === 'no';
      if (!trouble) return '';
      if (about === 'spare') return rowLink(L('askace', 'spare-' + m.id), 'work', T('No spare on the shelf'), T('Ask Ace to price a spare before you need one.'), 'spare');
      if (about === 'plan') return rowLink(ask, 'clock', T('Plan the repair before it stops'), T('Ask Ace now and pick the day that suits you.'), 'plan');
      if (c.n < 4 && often < 2 && !o.about) return '';
      const sub = bare ? T('No spare on the shelf. Ace can price one too.') : '';
      if (c.n === 5) return rowCall(T('Want Ace to look at it?'), sub, ask, T('Ask Ace'), 'help');
      if (c.n === 4 && often < 2) return rowLink(ask, 'ace', T('Want Ace to look at it?'), sub, 'help');
      return often > 1 ? rowLink(ask, 'ace', T('Have Ace find out why it keeps coming back'), repSay(lately), 'help') : rowLink(ask, 'ace', T('Want a second look? Ask Ace.'), '', 'help');
    } catch (e) { console.error(e); return ''; }   // an offer never breaks the screen it sits on
  }

  // ---------- look ----------
  App.css('ace', `
  .aa-hero { display: flex; gap: 14px; align-items: center; }
  .aa-hero h1 { margin: 0; font-size: 1.45rem; font-weight: 800; letter-spacing: -.02em; overflow-wrap: anywhere; } .aa-hero h1:focus { outline: none; }
  .aa-hero p { margin: 4px 0 0; color: var(--steel-muted); }
  .aa-hero .art { width: 84px; height: 84px; flex: none; display: grid; place-items: center; } .aa-hero .art:empty { display: none; } .aa-hero .art svg { width: 100%; height: 100%; }
  .aa-hero .lv { margin-top: 8px; }
  .aa h2 { font-size: 1.15rem; margin: 26px 2px 10px; }
  .aa-kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .aa-kind { position: relative; display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; gap: 10px; min-height: 96px; padding: 14px; border-radius: 16px; border: 1px solid var(--line); background: var(--surface); box-shadow: var(--shadow); color: var(--ink); font: 800 1.02rem/1.2 var(--font); text-align: left; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: transform .12s ease-out; }
  .aa-kind:active { transform: scale(.97); } .aa-kind .ic { width: 28px; height: 28px; }
  .aa-kind small { display: block; margin-top: 4px; font-weight: 500; font-size: .92rem; line-height: 1.35; }
  .aa-kind.first { grid-column: 1 / -1; flex-direction: row; justify-content: flex-start; align-items: center; gap: 14px; font-size: 1.2rem; padding-right: 48px; } .aa-kind.first .ic { width: 36px; height: 36px; }
  .aa-kind[aria-pressed="true"] { background: var(--steel); border-color: var(--steel-3); color: #fff; } .aa-kind[aria-pressed="true"] small { color: var(--steel-muted); }
  .aa-kind .tick { position: absolute; top: 12px; right: 12px; width: 26px; height: 26px; border-radius: 50%; background: var(--ace-red); color: #fff; display: none; place-items: center; } .aa-kind .tick .ic { width: 16px; height: 16px; stroke-width: 3; }
  .aa-kind[aria-pressed="true"] .tick { display: grid; animation: aa-clunk .22s cubic-bezier(.3,1.6,.5,1); }
  @keyframes aa-clunk { from { transform: scale(.3); } }
  .aa-second { display: flex; align-items: center; gap: 12px; width: 100%; margin-top: 12px; padding: 12px 14px; border: 0; border-radius: 14px; background: color-mix(in srgb, var(--ink) 6%, var(--bg)); color: var(--ink-2); font: 500 .97rem/1.4 var(--font); text-align: left; cursor: pointer; } .aa-second .ic { width: 28px; height: 28px; }
  .aa-second[aria-pressed="true"] { background: var(--steel); color: #fff; }
  .aa-also { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; } .aa-also a { display: inline-flex; align-items: center; gap: 8px; min-height: 48px; padding: 8px 16px; border-radius: 999px; border: 1px solid var(--control-line); background: var(--surface); color: var(--ink); font-weight: 700; text-decoration: none; } .aa-also .ic { width: 20px; height: 20px; color: var(--ink-2); }
  .aa-second b { color: var(--ink); display: block; }
  .aa-soon { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); padding: 4px; }
  .aa-soon button { min-height: 56px; padding: 4px; border: 0; border-radius: 12px; background: none; color: var(--ink-2); font: 700 1rem var(--font); cursor: pointer; }
  .aa-soon button[aria-pressed="true"] { background: var(--ink); color: var(--surface); } .aa-soon button.now[aria-pressed="true"] { background: var(--ace-red); color: #fff; }
  .aa-q { margin-top: 18px; } .aa-q > .label { font-size: 1rem; color: var(--ink); } .aa-f { margin-top: 18px; } .aa-f label { font-size: 1rem; color: var(--ink); }
  .aa .chip { height: auto; padding: 8px 16px; line-height: 1.2; text-align: left; }
  .aa-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 18px; } .aa-two label { font-size: 1rem; color: var(--ink); }
  .aa-paper { position: relative; padding: 18px 16px 16px; border-radius: 4px 26px 4px 4px; background: var(--surface); border: 1px solid var(--line); box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 14px 30px -12px rgba(0,0,0,.28); font-size: .97rem; line-height: 1.45; overflow-wrap: anywhere; }
  .aa-paper::before { content: ''; position: absolute; top: -1px; right: -1px; width: 26px; height: 26px; border-radius: 0 0 0 6px; background: linear-gradient(225deg, var(--bg) 50%, var(--line-2) 50%); }
  .aa-paper .to { margin: 0 26px 12px 0; padding-bottom: 12px; border-bottom: 1px solid var(--line); color: var(--muted); } .aa-paper .to b { color: var(--ink); }
  .aa-paper p { margin: 0 0 10px; white-space: pre-line; }
  .aa-b { display: grid; grid-template-columns: 34px 1fr; margin: 0 -8px; padding: 8px; border-radius: 10px; font: inherit; color: var(--ink); cursor: pointer; min-height: 48px; } .aa-b + .aa-b { margin-top: 2px; }
  .aa-b b { display: block; font-size: 1rem; line-height: 24px; } .aa-b span { display: block; font-weight: 500; } .aa-b.off b { color: var(--muted); font-weight: 600; } .aa-b .out { color: var(--muted); }
  .aa-paper .sign { margin: 12px 0 0; white-space: pre-line; }
  .aa-actw { display: contents; } .aa-actw .btn-primary { box-shadow: 0 8px 22px -6px rgba(0,0,0,.45); }
  .aa-why { margin: 0 2px 12px; color: var(--ink-2); } .aa-act { margin-top: 20px; }
  .aa-more { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; } .aa-more > :only-child, .aa-more > :last-child:nth-child(odd) { grid-column: 1 / -1; }
  .aa-hint { margin: 12px 2px 0; color: var(--ink-2); font-size: .95rem; } .aa-hint a { font-weight: 700; }
  .aa-did { border-radius: 20px; padding: 18px; background: linear-gradient(160deg, var(--steel-2), var(--steel) 60%); color: #fff; } .aa-did h2 { margin: 0 0 4px; font-size: 1.35rem; color: #fff; } .aa-did p { color: var(--steel-muted); margin: 0 0 14px; } .aa-did .row > * { flex: 1; padding: 0 8px; }
  .aa-did .btn:not(.btn-primary) { background: rgba(255,255,255,.08); border-color: #8A8484; color: #fff; } .aa-did a:not(.btn) { color: #fff; } .aa-did .btn-link { background: none; border: 0; padding: 12px 0 0; min-height: 48px; color: #fff; font: 600 .95rem var(--font); text-decoration: underline; cursor: pointer; text-align: left; }
  .aa-done { text-align: center; padding: 30px 20px; } .aa-done .ok { width: 72px; height: 72px; margin: 0 auto 14px; border-radius: 50%; background: var(--ok); display: grid; place-items: center; animation: aa-clunk .3s cubic-bezier(.3,1.6,.5,1); } .aa-done .ok .ic { width: 38px; height: 38px; stroke-width: 3; } .aa-done h1 { font-size: 1.6rem; margin: 0 0 6px; } .aa-done h1:focus { outline: none; } .aa-done p { color: var(--steel-muted); max-width: 30em; margin: 0 auto 18px; } .aa-done .btn { width: 100%; margin-top: 10px; }
  .aa-pics { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 12px; } .aa-pics img { width: 76px; height: 76px; object-fit: cover; border-radius: 12px; border: 1px solid var(--line); }
  .aa-home { padding: 24px 20px; } .aa-home h1 { font-size: 2rem; line-height: 1.05; font-weight: 800; letter-spacing: -.03em; margin: 0 0 10px; } .aa-home h1:focus { outline: none; } .aa-home p { color: var(--steel-muted); font-size: 1.05rem; margin: 0 0 18px; max-width: 34em; } .aa-home .btn { width: 100%; }
  .aa-home .crew { display: flex; justify-content: space-between; margin: 0 -4px 14px; } .aa-home .crew:empty { display: none; } .aa-home .crew > * { width: 31%; } .aa-home .crew svg { width: 100%; height: auto; }
  .aa-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .aa-row { display: flex; align-items: center; gap: 14px; min-height: 76px; padding: 12px 14px; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); color: inherit; text-decoration: none; } .aa-row:active { transform: scale(.99); }
  .aa-row b { display: block; font-size: 1.08rem; line-height: 1.25; overflow-wrap: anywhere; } .aa-row small { display: block; margin-top: 3px; color: var(--ink-2); font-size: .93rem; line-height: 1.35; }
  .aa-row .medal { width: 52px; height: 52px; flex: none; border-radius: 14px; background: linear-gradient(160deg, var(--steel-3), var(--steel)); color: #fff; display: grid; place-items: center; box-shadow: inset 0 1px 0 rgba(255,255,255,.18); } .aa-row .medal .ic { width: 28px; height: 28px; }
  @media (min-width: 900px) {
    .aa-ask { display: grid; grid-template-columns: minmax(0, 1fr) 430px; gap: 0 32px; align-items: start; } .aa-ask > .aa-hero, .aa-ask > .backlink { grid-column: 1 / -1; justify-self: start; } .aa-ask > .aa-hero { width: 100%; }
    .aa-left { grid-column: 1; } .aa-mid { grid-column: 2; grid-row: 3 / span 6; position: sticky; top: 84px; } .aa-actw > * { grid-column: 1; } .aa-left > h2:first-child, .aa-mid > h2:first-child { margin-top: 10px; }
    .aa-home { display: grid; grid-template-columns: minmax(0, 1fr) 400px; gap: 32px; align-items: center; padding: 34px; } .aa-home h1 { font-size: 2.7rem; } .aa-home .btn { width: auto; } .aa-home .crew { order: 2; margin: 0; }
    .aa-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; align-items: start; } .aa-cols > :only-child { grid-column: 1 / -1; } .aa-cols > :only-child .aa-list { grid-template-columns: 1fr 1fr; }
    .aa-done { max-width: 560px; margin: 24px auto; }
  }`);

  // ---------- the ask screen ----------
  let st = null;   // the ask being written; kept while the person looks at another screen and comes back
  function begin(key, job, m, kind, more) {
    more = more || {};
    if (st && st.key === key) return st;
    const sg = suggest(job, m), sv = S.settings(), spare = m && ((m.route && m.route.spare) || m.spare);
    st = { key, jobId: job ? job.id : null, machineId: m ? m.id : null, sg, kind: kind || sg.kind, urgency: defaultUrgency(job, m), note: clip(window.AceAsk.note, 300), who: sv.who || '', phone: sv.phone || '', answers: {}, off: {}, partId: more.partId || null, pms: more.pms || null, photos: [m && m.plate].concat((job && job.photos) || []).filter(x => typeof x === 'string' && x), files: [], asked: null, done: null };
    window.AceAsk.note = '';
    if (spare === 'no') st.answers.spareAvail = 'no';
    st.answers.pmPick = st.pms || pmList((m && S.find(m.id).site) || S.currentSite()).filter(p => acePm(p) && (!m || p.machineId === m.id)).map(p => p.id);
    if (sg.kind === 'field') { const t = words(job) + ' ' + (m ? S.condition(m).text : ''), a = []; if (/vibrat|in\/s|shak/i.test(t)) a.push('vibration'); if (/align|sheave|coupling/i.test(t)) a.push('alignment'); if (/balanc/i.test(t)) a.push('balancing'); if (a.length) st.answers.services = a; }
    if (sg.second && { alignment: 1, lubrication: 1 }[sg.second.topic]) st.answers.topics = [sg.second.topic];
    const p = pending(); if (p && p.jobId === st.jobId && p.machineId === st.machineId && (st.jobId || st.machineId || !kind)) { Object.assign(st, { asked: p.how, kind: p.kind, urgency: p.urgency, note: p.note || '' }); }
    return st;
  }
  const subjectOf = () => st.jobId ? C.job(st.jobId) : st.machineId ? S.machine(st.machineId) : null;
  // A job whose machine was picked here still writes about that machine.
  const target = () => subjectOf();
  const optsOf = () => ({ kind: st.kind, urgency: st.urgency, note: st.note, who: st.who, phone: st.phone, answers: st.answers, off: st.off, part: st.partId });
  const letter = () => { const d = draft(target(), optsOf()); return { d, body: bodyOf(d.intro, d.blocks, d.sign) }; };
  let shareOk = null;
  const canShareFiles = () => { if (shareOk == null) try { shareOk = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] })); } catch (e) { shareOk = false; } return shareOk; };
  async function loadFiles(mine) { const out = []; for (const k of mine.photos.slice(0, 6)) { try { const b = await S.blobs.get(k); if (b) out.push(new File([b], `photo-${out.length + 1}.jpg`, { type: b.type || 'image/jpeg' })); } catch (e) {} } mine.files = out; if (st === mine && !mine.asked) paintActions(); }

  function renderAsk(el, job, m, kind, key, more) {
    begin(key, job, m, kind, more); if (st.done) return renderDone(el);
    const c = m ? S.condition(m) : null, general = !job && !(m && !/^(new|kind)/.test(key)), site = (m && S.find(m.id).site) || S.currentSite(), sg = st.sg, part = st.partId && C.part(st.partId), lead = kind || sg.kind;
    const title = job ? job.title : part ? part.name : lead === 'walkdown' ? N('Walk the plant with us') : m ? m.name : T('What can Ace help with?'), sub = job ? [m && m.name, T('Job {n}', { n: job.no })].filter(Boolean).join(' · ') : part ? [part.no, part.maker].filter(Boolean).join(' · ') : lead === 'walkdown' ? T('Ace walks it with you, tags the machines and checks this list.') : m ? [m.tag, C.areaOf(m)].filter(Boolean).join(' · ') : T('Pick one and send it from your own email or phone.');
    const order = [lead].concat(KINDS.concat(part || lead === 'walkdown' ? [] : general ? EXTRAS : EXTRAS.filter(k => k.id === 'part' || k.id === 'spare')).map(k => k.id).filter(id => id !== lead));
    const areas = general ? C.areas(site.id) : [];
    el.innerHTML = `<div class="aa aa-ask">${job ? App.backBtn('Back to the job', App.link('job', job.id)) : m && !general && !part ? App.backBtn('Back to the machine', App.link('machine', m.id)) : part ? App.backBtn('Parts', '#parts') : App.backBtn('Ace', '#ace')}
      <section class="steel aa-hero"><div class="grow"><h1>${esc((m && !job) || part ? title : T(title))}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}${c && c.n >= 3 ? badge(c) : ''}</div>${m ? `<div class="art">${App.thumb(m, 84)}</div>` : ''}</section>
      <div class="aa-left"><h2>${esc(T('How soon?'))}</h2><div class="aa-soon" role="group" aria-label="${esc(T('How soon?'))}">${URG.map(u => `<button type="button" class="${u.id}" data-soon="${u.id}">${esc(T(u.label))}</button>`).join('')}</div>
        <h2>${esc(T('What would help?'))}</h2>${sg.good && m && !kind ? `<p class="aa-why">${esc(sg.why)}</p>` : ''}
        <div class="aa-kinds" role="group" aria-label="${esc(T('What would help?'))}">${order.map((id, i) => { const k = KIND[id]; return `<button type="button" class="aa-kind${i ? '' : ' first'}" data-kind="${id}">${ic(k.icon)}<span>${esc(T(k.label))}${i ? '' : `<small>${esc(!sg.good && sg.why && !kind ? sg.why : T(k.sub))}</small>`}</span><i class="tick">${ic('check')}</i></button>`; }).join('')}</div>
        ${sg.second && lead !== sg.second.kind && !part && lead !== 'pms' ? `<button type="button" class="aa-second" data-kind-second="${sg.second.kind}">${ic(KIND[sg.second.kind].icon)}<span>${esc(sg.second.why)}</span></button>` : ''}
        ${general && site.machines.length && !part ? `<div class="aa-f" id="aaMf"><label for="aaM">${esc(T('Which machine? (optional)'))}</label><select id="aaM"><option value="">${esc(T('No machine in particular'))}</option>${areas.map(a => { const opts = a.machines.map(x => `<option value="${esc(x.id)}"${x.id === st.machineId ? ' selected' : ''}>${esc(fullName(x))}</option>`).join(''); return a.name ? `<optgroup label="${esc(a.name)}">${opts}</optgroup>` : opts; }).join('')}</select></div>` : ''}
        <div id="aaQ"></div>
        <div class="aa-f"><label for="aaNote">${esc(T('Anything else we should know? (optional)'))}</label><input id="aaNote" maxlength="300" autocomplete="off" value="${esc(st.note)}"></div>
        <div class="aa-two"><div><label for="aaWho">${esc(T('Your name'))}</label><input id="aaWho" autocomplete="name" maxlength="60" value="${esc(st.who)}"></div><div><label for="aaPhone">${esc(T('Best phone'))}</label><input id="aaPhone" type="tel" inputmode="tel" autocomplete="tel" maxlength="30" value="${esc(st.phone)}"></div></div></div>
      <div class="aa-mid"><h2>${esc(T('This is what Ace gets'))}</h2><p class="aa-why" id="aaPW"></p><div class="aa-paper" id="aaP"></div></div>
      <div class="aa-actw" id="aaA"></div></div>`;
    const $ = s => el.querySelector(s);
    el.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { st.kind = b.dataset.kind; paint(true); });
    if ($('[data-kind-second]')) $('[data-kind-second]').onclick = e => { st.kind = e.currentTarget.dataset.kindSecond; paint(true); };
    el.querySelectorAll('[data-soon]').forEach(b => b.onclick = () => { st.urgency = b.dataset.soon; paint(); });
    if ($('#aaM')) $('#aaM').onchange = e => { st.machineId = e.target.value || null; const x = S.machine(st.machineId), sp = x && x.route && x.route.spare; if (sp === 'no') st.answers.spareAvail = 'no'; paint(true); };
    $('#aaNote').oninput = e => { st.note = e.target.value; paint(); };
    $('#aaWho').oninput = e => { st.who = e.target.value; paint(); }; $('#aaPhone').oninput = e => { st.phone = e.target.value; paint(); };
    ['#aaWho', '#aaPhone'].forEach(s => { $(s).onchange = keepContact; });
    paint(true); if (st.photos.length && canShareFiles()) loadFiles(st);
  }
  function keepContact() { const v = S.settings(), who = st.who.trim(), phone = st.phone.trim(); if ((who && who !== v.who) || (phone && phone !== v.phone)) S.setSettings(Object.assign({}, who ? { who } : {}, phone ? { phone } : {})); }
  const badge = c => App.condBadge ? App.condBadge(c) : UI.level(Object.assign({}, c, { label: T(c.label) }));
  const $id = id => document.getElementById(id);
  function paint(qs) {
    if (!$id('aaP')) return;
    document.querySelectorAll('.aa-kind').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === st.kind))); document.querySelectorAll('[data-soon]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.soon === st.urgency)));
    { const f = $id('aaMf'); if (f) f.hidden = st.kind === 'walkdown' || st.kind === 'pms'; }
    if (qs) paintQuestions(); paintPaper(); paintActions();
  }
  function paintQuestions() {
    const m = st.machineId && S.machine(st.machineId);
    const qs = questionsFor(st.kind, m).filter(q => q.options.length);
    $id('aaQ').innerHTML = qs.map(q => `<div class="aa-q"><div class="label" id="aaq-${q.id}">${esc(T(q.label))}</div><div class="chips" role="group" aria-labelledby="aaq-${q.id}">${q.options.map(x => `<button type="button" class="chip" data-q="${q.id}" data-v="${esc(x.v)}" aria-pressed="${[].concat(st.answers[q.id] || []).includes(x.v)}">${esc(T(x.t))}</button>`).join('')}</div></div>`).join('') + (st.kind === 'repair' && m && String(m.phase) === '1' ? `<p class="aa-hint">${esc(T("We repair 3-phase and servo motors. For a single-phase motor we'll quote you a new replacement instead."))}</p>` : '');
    $id('aaQ').querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
      const q = qs.find(x => x.id === b.dataset.q), v = b.dataset.v, cur = st.answers[q.id];
      if (q.multi) { const a = [].concat(cur || []); st.answers[q.id] = a.includes(v) ? a.filter(x => x !== v) : a.concat(v); } else st.answers[q.id] = cur === v ? '' : v;
      b.parentNode.querySelectorAll('[data-q]').forEach(x => x.setAttribute('aria-pressed', String([].concat(st.answers[q.id] || []).includes(x.dataset.v)))); paintPaper(); paintActions();
    });
  }
  function paintPaper() {
    const { d } = letter(), p = $id('aaP'), some = d.blocks.length > 0;
    $id('aaPW').textContent = [some ? T('Untick anything you would rather leave out.') : '', window.AceLang && window.AceLang() === 'es' ? T('Ace gets it in English.') : ''].filter(Boolean).join(' '); $id('aaPW').hidden = !$id('aaPW').textContent;
    p.innerHTML = `<div class="to">${esc(T('To'))} <b>${esc(mailTo())}</b><br>${esc(T('Subject'))} <b>${esc(d.subject)}</b></div><p>Hi Ace,</p><p>${esc(d.intro.join('\n'))}</p>${d.blocks.map(b => `<label class="aa-b${b.on ? '' : ' off'}"><input type="checkbox" data-b="${b.id}"${b.on ? ' checked' : ''}><span><b>${esc(b.title)}</b>${b.on ? b.lines.map(l => `<span>${esc(l.replace(/(\d) (HP|RPM|V|A|in\/s|°F|psi)\b/g, '$1\u00a0$2'))}</span>`).join('') : `<span class="out">${esc(T('Left out'))}</span>`}</span></label>`).join('')}<p class="sign">${esc(['Thank you,', ...d.sign].join('\n'))}</p>`;
    p.querySelectorAll('[data-b]').forEach(c => c.onchange = () => { st.off[c.dataset.b] = !c.checked; paintPaper(); paintActions(); const n = $id('aaP').querySelector(`[data-b="${c.dataset.b}"]`); if (n) n.focus({ preventScroll: true }); });
  }
  const didBox = how => `<div class="aa-did" role="group" aria-label="${esc(T('Did you send it?'))}"><h2 tabindex="-1">${esc(how === 'call' ? T('Did you talk to Ace?') : T('Did you send it?'))}</h2><p>${esc(T('This app cannot tell, so it asks.'))}</p><div class="row"><button type="button" class="btn btn-primary big" data-yes>${esc(how === 'call' ? T('Yes, we talked') : T('Yes, I sent it'))}</button><button type="button" class="btn big" data-no>${esc(T('Not yet'))}</button></div>
      ${how === 'mail' ? `<button type="button" class="btn-link" data-copy>${esc(T('No email opened? Copy the text and send it to {mail}', { mail: mailTo() }))}</button>` : ''}</div>`;
  function paintActions() {
    const box = $id('aaA'); if (!box) return; const { d, body } = letter(), down = st.urgency === 'now', files = st.files.length;
    if (st.asked) {
      box.innerHTML = `<div class="aa-act">${didBox(st.asked)}</div>`;
      box.querySelector('[data-yes]').onclick = () => { finish(); }; box.querySelector('[data-no]').onclick = () => { st.asked = null; setPending(null); paintActions(); }; const c = box.querySelector('[data-copy]'); if (c) c.onclick = () => copy(body); return;
    }
    const call = big => `<a class="btn ${big ? 'btn-primary big btn-block' : ''}" href="${TEL}" data-send="call"${big ? '' : ` aria-label="${esc(T('Call Ace {phone}', { phone: PHONE }))}"`}>${ic('phone')}${esc(big ? T('Call Ace {phone}', { phone: PHONE }) : T('Call Ace'))}</a>`, mail = big => `<a class="btn ${big ? 'btn-primary big btn-block' : ''}" href="${esc(mailHref(d.subject, body))}" data-send="mail">${ic(ICON.mail)}${esc(big ? T('Email this to Ace') : T('Email it'))}</a>`;
    box.innerHTML = `<div class="aa-act sticky-act">${down ? call(true) : mail(true)}</div><div class="aa-more">${down ? mail() : call()}<button type="button" class="btn" data-send="copy">${ic(ICON.copy)}${esc(T('Copy the text'))}</button>${canShareFiles() ? (files ? `<button type="button" class="btn" data-send="share">${ic('share')}${esc(files === 1 ? T('Share with the photo') : T('Share with {n} photos', { n: files }))}</button>` : `<button type="button" class="btn" data-pic>${ic('camera')}${esc(T('Add a photo'))}</button>`) : ''}</div>
      <p class="aa-hint">${esc(down ? T('Keep this page open while you talk. The facts are right here.') : T('It opens in your own email, ready to send.'))} ${esc(canShareFiles() && files ? T('Photos only go along when you share.') : T('Add the photo from your phone. The nameplate helps most.'))}</p>${d.site.demo ? `<p class="aa-hint"><b>${esc(T('You are on the sample plant. Switch to your own site before you send a real request.'))}</b></p>` : ''}`;
    box.querySelectorAll('[data-send]').forEach(b => b.addEventListener('click', () => send(b.dataset.send, d, body)));
    const pic = box.querySelector('[data-pic]'); if (pic) pic.onclick = async () => { const mine = st, k = await App.photo('ace'); if (!k) return; mine.photos.push(k); const j = mine.jobId && C.job(mine.jobId); if (j) C.updateJob(j.id, { photos: (j.photos || []).concat(k) }); loadFiles(mine); };
  }
  const whatOf = x => x.kind === 'part' && x.partId && C.part(x.partId) ? clip(C.part(x.partId).name, 80) : x.kind === 'pms' ? (n => n === 1 ? C.pm(x.answers.pmPick[0]).title : n ? n + ' PMs' : '')([].concat(x.answers.pmPick || []).filter(id => C.pm(id)).length) : '';
  async function send(how, d, body) {
    keepContact(); const mine = st;
    if (how === 'copy' && !await copy(body)) return;
    if (how === 'share') try { await navigator.share({ title: d.subject, text: body, files: mine.files }); } catch (e) { if (!e || e.name !== 'AbortError') UI.toast(T('Sharing did not open. Email it and add the photo there.')); return; }
    setPending({ t: Date.now(), how, siteId: d.site.id, jobId: mine.jobId, machineId: mine.machineId, kind: mine.kind, urgency: mine.urgency, note: mine.note.trim(), what: whatOf(mine) });
    mine.asked = how; setTimeout(() => { if (st !== mine || !$id('aaA') || !mine.asked) return; paintActions(); const h = document.querySelector('.aa-did h2'); if (h) { h.focus({ preventScroll: true }); if (h.scrollIntoView) h.scrollIntoView({ block: 'center' }); } }, how === 'mail' || how === 'call' ? 450 : 0);   // let the mail or phone app open first
  }
  function finish() { const s = subjectOf(); st.done = { ace: record({ kind: st.kind, urgency: st.urgency, note: st.note.trim(), what: whatOf(st), jobId: st.jobId, machineId: st.machineId, siteId: ((s && !isMachine(s) ? C.siteOfJob(s.id) : null) || S.currentSite()).id }) }; App.refresh(); const h = document.querySelector('.aa-done h1'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } if (window.scrollTo) window.scrollTo(0, 0); }
  function renderDone(el) {
    const m = st.machineId && S.machine(st.machineId), oj = !st.jobId && !/^(spare|part|pms|training|question)$/.test(st.kind) && m && openJobOn(m), job = st.jobId ? C.job(st.jobId) : oj && (oj.down || oj.prio === 1) ? oj : null, offer = job ? job.status !== 'done' && !(job.status === 'wait' && job.waitFor === 'Ace') && !st.done.settled : m && !st.done.settled && !/^(question|training|walkdown)$/.test(st.kind);
    el.innerHTML = `<div class="aa"><section class="steel aa-done"><div class="ok">${ic('check')}</div><h1>${esc(T('Noted'))}</h1><p>${esc(m || (job && job.machineId) ? T("It is in the machine's history. Ace answers by phone or email, not in this app.") : T('It is in your list of asks. Ace answers by phone or email, not in this app.'))}</p>
      ${offer ? (job ? `<button type="button" class="btn btn-primary big" data-wait>${ic('wait')}${esc(T('Mark it waiting on Ace'))}</button>` : `<button type="button" class="btn btn-primary big" data-track>${ic('list')}${esc(T('Make a job to track it'))}</button>`) : ''}
      ${job ? `<a class="btn" href="${App.link('job', job.id)}">${esc(T('Back to the job'))}</a>` : m ? `<a class="btn" href="${App.link('machine', m.id)}">${esc(T('Back to the machine'))}</a>` : ''}<a class="btn" href="#ace">${esc(T('See all asks'))}</a></section></div>`;
    const w = el.querySelector('[data-wait]'), t = el.querySelector('[data-track]');
    if (w) w.onclick = () => { if (!job.ace) { C.updateJob(job.id, { ace: st.done.ace }); if (m) (m.log || []).forEach(e => { if (e.data && e.data.event === 'ace' && e.t >= st.done.ace.t - 5 && !e.data.wo) e.data.wo = job.id; }); } C.waitJob(job.id, 'Ace'); UI.toast(T('Waiting on Ace')); App.go('job', job.id); };
    if (t) t.onclick = () => { const j = S.condition(m).n >= 3 ? C.jobFromFinding(m.id, { ace: st.done.ace }) : C.addJob({ machineId: m.id, title: LABEL(st.kind), prio: st.urgency === 'plan' ? 3 : 2, ace: st.done.ace, note: st.note });
      (m.log || []).forEach(e => { if (e.data && e.data.event === 'ace' && e.t >= st.done.ace.t - 5 && !e.data.wo) e.data.wo = j.id; }); C.waitJob(j.id, 'Ace'); UI.toast(T('Job {n} is waiting on Ace', { n: j.no })); App.go('job', j.id); };
  }

  // ---------- a short letter in a sheet ----------
  function letterSheet(x) {
    const v = S.settings(), sh = UI.sheet(x.title, `<div class="aa"><div class="aa-two" style="margin-top:0"><div><label for="asWho">${esc(T('Your name'))}</label><input id="asWho" autocomplete="name" maxlength="60" value="${esc(v.who || '')}"></div><div><label for="asPhone">${esc(T('Best phone'))}</label><input id="asPhone" type="tel" autocomplete="tel" maxlength="30" value="${esc(v.phone || '')}"></div></div><div class="aa-f"><div class="aa-paper" id="asP"></div></div><div class="aa-act" id="asA"></div></div>`);
    const $ = s => sh.querySelector(s), who = () => $('#asWho').value.trim(), phone = () => $('#asPhone').value.trim(), full = () => ['Hi Ace,', '', x.body.trim(), '', 'Thank you,', [who(), phone()].filter(Boolean).join(', '), companyOf(S.currentSite())].filter((l, i) => i < 5 || l).join('\n').trim();
    const short = () => { let b = full(); if (b.length <= MAX) return b; const L = x.body.trim().split('\n'); let k = L.length; while (k > 1 && b.length > MAX) { k--; b = full().replace(x.body.trim(), () => L.slice(0, k).join('\n') + `\nand ${L.length - k} more. Call us for the rest.`); } return b; };
    const keep = () => S.setSettings(Object.assign({}, who() ? { who: who() } : {}, phone() ? { phone: phone() } : {}));
    const paper = () => { $('#asP').innerHTML = `<div class="to">${esc(T('To'))} <b>${esc(mailTo())}</b><br>${esc(T('Subject'))} <b>${esc(x.subject)}</b></div><p style="margin:0">${esc(full())}</p>`; const a = $('[data-m]'); if (a) a.href = mailHref(x.subject, short()); };
    const acts = () => { $('#asA').innerHTML = `<a class="btn btn-primary big btn-block" data-m href="${esc(mailHref(x.subject, short()))}">${ic(ICON.mail)}${esc(T('Email this to Ace'))}</a><div class="aa-more"><a class="btn" href="${TEL}" data-c>${ic('phone')}${esc(T('Call Ace'))}</a><button type="button" class="btn" data-k>${ic(ICON.copy)}${esc(T('Copy the text'))}</button></div>`;
      $('[data-m]').onclick = () => { keep(); setTimeout(() => ask('mail'), 450); }; $('[data-c]').onclick = () => { keep(); setTimeout(() => ask('call'), 450); }; $('[data-k]').onclick = async () => { keep(); if (await copy(full())) ask('copy'); }; };
    const ask = how => { if (!sh.isConnected) return; $('#asA').innerHTML = didBox(how); $('[data-yes]').onclick = () => { UI.close(); if (x.onSent) x.onSent(); }; $('[data-no]').onclick = acts; const c = $('[data-copy]'); if (c) c.onclick = () => copy(full()); $('.aa-did h2').focus(); };
    $('#asWho').oninput = $('#asPhone').oninput = paper; paper(); acts(); return sh;
  }

  // ---------- Ace home ----------
  function couldLook(site) {
    const rep = new Map(C.repeats(site.id).map(r => [r.machine.id, r]));
    return site.machines.map(m => ({ m, cond: S.condition(m), rep: rep.get(m.id), n: (rep.get(m.id) || {}).n || 0, down: isDown(m) })).filter(x => x.down || x.cond.n >= 4 || x.n).sort((a, b) => (b.down - a.down) || (b.cond.n - a.cond.n) || (b.n - a.n)).slice(0, 6);
  }
  function renderHome(el) {
    const site = S.currentSite(), look = couldLook(site), past = asks(site.id), p = pending(), art = window.AceArt ? ['frame_pump', 'motor', 'belt_fan'].map(t => `<span>${window.AceArt.thumb(t, { size: 120 })}</span>`).join('') : '';
    const asked = m => past.find(a => a.machine === m && a.status !== 'done' && Date.now() - a.t < 60 * DAY);
    const lookHtml = look.length ? `<section><h2>${esc(T('Ace could look at these now'))}</h2><ul class="aa-list">${look.map(x => { const a = asked(x.m), why = [x.down ? T('Down now') + '.' : '', x.cond.n >= 4 ? clip(String(clean(T(x.cond.text))).split(/\.\s/)[0], 120).replace(/([^.…])$/, '$1.') : '', x.rep ? repSay(x.rep.jobs) + '.' : ''].filter(Boolean).join(' ');
      return `<li><a class="aa-row" href="${a && a.job ? App.link('job', a.job.id) : App.link('askace', x.m.id)}"><span class="todo-art">${App.thumb(x.m)}</span><span class="grow"><b>${esc(x.m.name)}</b><small>${esc(why)}</small></span>${a ? `<span class="tag tag-wait">${esc(T('Asked'))}</span>` : ''}${ic('chev', 'chev')}</a></li>`; }).join('')}</ul></section>` : '';
    const ST = { done: N('Done'), wait: N('Waiting on Ace'), asked: N('Asked') };
    const pastHtml = past.length ? `<section><h2>${esc(T('What you asked Ace'))}</h2><ul class="aa-list">${past.slice(0, 20).map(a => { const href = a.job ? App.link('job', a.job.id) : a.machine ? App.link('machine', a.machine.id) : '', tag = href ? 'a' : 'div';
      return `<li><${tag} class="aa-row"${href ? ` href="${href}"` : ''}><span class="grow"><b>${esc(a.title ? T(a.title) : T(LABEL(a.kind)))}</b><small>${esc([a.title ? T(LABEL(a.kind)) : '', a.what || '', a.machine && a.machine.name, new Date(a.t).toLocaleDateString(window.AceLocale(), { month: 'short', day: 'numeric' })].filter(Boolean).join(' · '))}${a.note ? '<br>' + esc(T(a.note)) : ''}</small></span><span class="tag${a.status === 'wait' ? ' tag-wait' : ''}">${esc(T(ST[a.status]))}</span>${href ? ic('chev', 'chev') : ''}</${tag}></li>`; }).join('')}</ul></section>` : '';
    el.innerHTML = `<div class="aa"><section class="steel aa-home"><div class="crew" aria-hidden="true">${art}</div><div><h1>${esc(T('Your partner in reliability'))}</h1><p>${esc(T('Ace Electric Motor & Pump Co. is an EASA-accredited repair shop in Stockton, with field techs and electricians on the road.'))} ${esc(T("You keep the plant running. We take what's too big or too odd."))}</p><a class="btn btn-primary big" href="${TEL}">${ic('phone')}${esc(T('Call Ace {phone}', { phone: PHONE }))}</a></div></section>
      ${p && p.siteId === site.id ? `<div id="aaPend" style="margin-bottom:14px">${didBox(p.how === 'mail' ? 'sent' : p.how)}</div>` : ''}
      <div class="aa-cols">${lookHtml}<section><h2>${esc(T('What we can do'))}</h2><ul class="aa-list">${KINDS.map(k => `<li><a class="aa-row" href="${App.link('askace', 'kind-' + k.id)}"><span class="medal">${ic(k.icon)}</span><span class="grow"><b>${esc(T(k.label))}</b><small>${esc(T(k.sub))}</small></span>${ic('chev', 'chev')}</a></li>`).join('')}</ul><div class="aa-also">${EXTRAS.map(k => `<a href="${k.id === 'walkdown' ? '#askace-walkdown' : App.link('askace', 'kind-' + k.id)}">${ic(k.icon)}${esc(T(k.label))}</a>`).join('')}</div></section></div>${pastHtml}</div>`;
    const box = el.querySelector('#aaPend'); if (box) { const what = (C.job(p.jobId) || S.machine(p.machineId) || {}); box.querySelector('p').textContent = [T(LABEL(p.kind)), what.title || what.name].filter(Boolean).join(': ');
      box.querySelector('[data-yes]').onclick = () => { record(p); st = null; UI.toast(T('Noted')); App.refresh(); }; box.querySelector('[data-no]').onclick = () => { setPending(null); st = null; App.refresh(); }; }
  }
  const gone = el => { el.innerHTML = `<div class="card empty"><h2>${esc(T('That one is not on this device'))}</h2><a class="btn btn-primary" href="#ace">${esc(T('Go to Ace'))}</a></div>`; };
  const leave = () => { if (st && st.done) st = null; };
  App.view('ace', { tab: 'ace', wide: true, title: a => a ? N('Ask Ace') : N('Ace'), leave, render(el, arg) { if (!arg) return renderHome(el); const j = C.job(arg); if (!j) return gone(el); renderAsk(el, j, j.machineId ? S.machine(j.machineId) : null, null, 'job:' + j.id); } });
  App.view('askace', { tab: 'ace', wide: true, title: N('Ask Ace'), leave, render(el, arg) {
    arg = String(arg || ''); const own = S.machine(arg); if (own) return renderAsk(el, null, own, null, 'machine:' + own.id);
    const x = /^(kind|part|spare|pm)-(.+)$/.exec(arg), was = key => st && st.key === key && st.machineId ? S.machine(st.machineId) : null;   // a machine picked here stays picked
    if (!arg) return renderAsk(el, null, was('new:'), null, 'new:');
    if (arg === 'walkdown') return renderAsk(el, null, null, 'walkdown', 'new:walkdown');
    if (x && x[1] === 'kind') { const k = { parts: 'part', spares: 'spare', pm: 'pms' }[x[2]] || x[2]; if (KIND[k]) return renderAsk(el, null, was('new:' + k), k, 'new:' + k); }
    if (x && x[1] === 'part') { const p = C.part(x[2]), on = p ? (p.machineIds || []).map(id => S.machine(id)).filter(Boolean) : []; if (p) return renderAsk(el, null, on.length === 1 ? on[0] : null, 'part', 'part:' + p.id, { partId: p.id }); }
    if (x && x[1] === 'spare') { const m = S.machine(x[2]); if (m) return renderAsk(el, null, m, 'spare', 'spare:' + m.id); }
    if (x && x[1] === 'pm') { const p = C.pm(x[2]), m = p && S.machine(p.machineId); if (m) return renderAsk(el, null, m, 'pms', 'pm:' + p.id, { pms: [p.id] }); }
    gone(el); } });

  window.AceAsk = { endpoint: '', note: '', kinds: KINDS, extras: EXTRAS, row, clean, suggest, summary, payload, sheet: letterSheet, record, asks, copy };
})();
