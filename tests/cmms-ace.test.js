/* Ask Ace and the parts list: what it suggests, what goes in the letter, what is written down afterwards. */
'use strict';
const { test, run, assert } = require('./lib/harness'); const { Session } = require('./lib/page');
const s = new Session(); let p, w, S, C, A, P, site; const ids = {}; const DAY = 864e5;
const at = async (h, ms) => { w.location.hash = h; await p.settle(ms || 40); };
const mk = (name, type, o) => S.addMachine(site.id, Object.assign({ name, type }, o || {}));
const body = () => { const a = p.$('#aaA [data-send="mail"]'); return decodeURIComponent(a.getAttribute('href').split('&body=')[1]); };
const button = t => p.$$('button,a').find(b => b.textContent.trim().startsWith(t) && !b.closest('[hidden]'));
const noNav = () => p.document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href^="mailto:"],a[href^="tel:"]'); if (a) e.preventDefault(); });

test('opens clean with no data', async () => {
  p = await s.open('app/work/#ace'); w = p.window; S = w.AceStore; C = w.AceCMMS; A = w.AceAsk; P = w.AceParts; noNav(); p.assertClean('ace home');
  assert.match(p.text(), /partner in reliability/); assert.match(p.text(), /What we can do/); assert.doesNotMatch(p.text(), /could look at these|What you asked/);
  await at('#parts'); assert.match(p.text(), /What do your machines take/); await at('#parts-low'); await at('#askace'); await at('#ace-nope'); assert.match(p.text(), /not on this device/); p.assertClean('empty');
  site = S.currentSite(); S.updateSite(site.id, { name: 'Valley Foods' });
});
test('suggests the right kind of help', () => {
  const pump = mk('Feed pump', 'frame_pump', { hp: 75, rpm: 3560, volts: 460, frame: '365TS', serial: 'X9', plate: 'photo:plate:1', tag: 'P-1' }), motor = mk('Washer motor', 'motor'), fan = mk('Roof fan', 'belt_fan'), vfd = mk('Line 2 VFD', 'vfd'); Object.assign(ids, { pump: pump.id, motor: motor.id, fan: fan.id });
  const k = (m, title, o) => A.suggest(Object.assign({ title, status: 'open', kind: 'fix', notes: [], steps: [], machineId: m.id }, o), m).kind;
  assert.equal(k(motor, 'Trips the breaker'), 'electrical'); assert.equal(k(vfd, 'Check it'), 'electrical'); assert.equal(k(motor, 'Burnt smell and it trips'), 'repair');
  assert.equal(k(pump, 'Seal is leaking'), 'repair'); assert.equal(k(pump, 'It seized', { down: true }), 'repair'); assert.equal(k(fan, 'Shaking badly'), 'field'); assert.equal(k(pump, 'Something odd'), 'field');
  const g = A.suggest(null, pump); assert.equal(g.kind, 'question'); assert.equal(g.good, true); assert.equal(g.second, null); assert.equal(A.suggest(null, null).kind, 'question');
  S.log(fan.id, { tool: 'vib', level: 4, text: 'Early bearing wear' }); assert.equal(A.suggest(null, fan).kind, 'field');
});
test('two belt repairs bring up training as a second idea only', () => {
  const m = mk('Mixer', 'gear'); ['Belt slipping', 'Belt squeals again'].forEach(t => C.closeJob(C.addJob({ machineId: m.id, title: t }).id, { fix: 'Adjusted' }));
  const g = A.suggest(null, m); assert.notEqual(g.kind, 'training'); assert.equal(g.second.kind, 'training'); assert.match(g.second.why, /^2 belt/); ids.mixer = m.id;
});
test('the letter carries the facts, drops what is unticked and stays short', () => {
  const m = S.machine(ids.pump); S.log(m.id, { tool: 'vib', level: 4, text: 'Pump end is rough', data: { bySpot: [{ name: 'Motor', val: .02 }, { name: 'Pump', val: .21 }] } });
  const old = C.addJob({ machineId: m.id, title: 'Seal dripping' }); C.closeJob(old.id, { fix: 'New seal' });
  const j = C.addJob({ machineId: m.id, title: 'Bearing is noisy', note: 'Louder since Monday', prio: 1 }); ids.job = j.id;
  const t = A.summary(j, { who: 'Pat', phone: '555 0100', answers: { spareAvail: 'no', transport: 'pickup' }, note: 'Loading dock is on 3rd' });
  ['We need a pump repaired. We need help now.', 'Feed pump (P-1)', '75 HP, 3560 RPM, 460 V, frame 365TS', 'serial X9', 'Pump end is rough', 'Pump 0.210 in/s', 'New seal', 'Louder since Monday', 'Spare running in its place: No', 'Please pick it up', 'Loading dock', 'Pat, 555 0100', 'Valley Foods'].forEach(x => assert.ok(t.includes(x), x + '\n' + t));
  const cut = A.summary(j, { off: { found: true, repairs: true } }); assert.doesNotMatch(cut, /Pump end is rough|New seal/); assert.match(cut, /75 HP/);
  for (let i = 0; i < 6; i++) C.addNote(j.id, 'word '.repeat(80)); const long = A.summary(j, { note: 'x '.repeat(400) }); assert.ok(long.length <= 1800, String(long.length)); assert.match(long, /75 HP/); assert.match(long, /Pump end is rough/); assert.match(long, /Valley Foods$/);
  assert.match(A.summary(S.machine(ids.motor), {}), /We have a question/);
});
test('the JSON follows the request form', () => {
  const x = A.payload(C.job(ids.job), { kind: 'repair', urgency: 'now', answers: { spareAvail: 'no' }, who: 'Pat', off: { repairs: true } });
  assert.equal(x.schema, 'ace-rfq/1'); assert.equal(x.form.id, 'pump-repair'); assert.equal(x.urgency, 'now'); assert.equal(x.urgencyLevel, 7); assert.equal(x.answers[0].id, 'spareAvail'); assert.equal(x.equipment.nameplate.hp, 75); assert.equal(x.history.repairs.length, 0); assert.equal(x.contact.name, 'Pat'); assert.equal(A.endpoint, ''); JSON.stringify(x);
});
test('ask about a job: preselected, preview is what goes, Down now puts the call first', async () => {
  await at('#ace-' + ids.job); assert.equal(p.$('.aa-kind[aria-pressed="true"]').dataset.kind, 'repair'); assert.equal(p.$('[data-soon][aria-pressed="true"]').dataset.soon, 'now', 'starts from the job\'s own urgency'); assert.equal(p.$('.aa-act .btn-primary').dataset.send, 'call'); await p.click('[data-soon="week"]'); assert.equal(p.$('.aa-act .btn-primary').dataset.send, 'mail');
  await p.click('[data-q="transport"][data-v="dropoff"]'); const n = p.$('#aaNote'); n.value = 'Gate 2 & ring'; n.dispatchEvent(new w.Event('input', { bubbles: true })); assert.match(body(), /We'll drop it off/); assert.match(body(), /Gate 2 & ring/); assert.match(p.$('#aaP').textContent, /Gate 2 & ring/);
  const c = p.$('[data-b="machine"]'); c.checked = false; c.dispatchEvent(new w.Event('change', { bubbles: true })); assert.doesNotMatch(body(), /75 HP/); assert.match(p.$('#aaP').textContent, /Left out/);
  await p.click('[data-soon="now"]'); const b = p.$('.aa-act .btn-primary'); assert.equal(b.dataset.send, 'call'); assert.equal(b.getAttribute('href'), 'tel:+12094646428'); assert.match(body(), /We need help now/); C.updateJob(ids.job, { down: true }); w.App.refresh(); assert.match(body(), /We are down now/); C.updateJob(ids.job, { down: false }); w.App.refresh(); p.assertClean('ask');
});
test('nothing is written until the person says it went', async () => {
  await p.click('[data-send="mail"]', 600); for (let i = 0; i < 50 && !/Did you send it/.test(p.text()); i++) await new Promise(r => setTimeout(r, 100)); assert.match(p.text(), /Did you send it\?/); assert.equal(C.job(ids.job).ace, null); assert.ok(S.settings().acePending);
  await p.click('[data-no]'); assert.equal(S.settings().acePending, null); assert.equal(C.job(ids.job).ace, null);
  await p.click('[data-send="copy"]', 400); for (let i = 0; i < 50 && !/Did you send it/.test(p.text()); i++) await new Promise(r => setTimeout(r, 100)); assert.ok(p.calls.includes('clipboard')); assert.match(p.text(), /Did you send it\?/);
});
test('the question survives closing the app, and Yes records the ask', async () => {
  p = await s.open('app/work/#ace-' + ids.job); w = p.window; S = w.AceStore; C = w.AceCMMS; A = w.AceAsk; P = w.AceParts; site = S.currentSite(); noNav();
  assert.match(p.text(), /Did you send it\?/); await p.click('[data-yes]', 60); const j = C.job(ids.job);
  assert.equal(j.ace.kind, 'repair'); assert.equal(j.ace.urgency, 'now'); assert.equal(j.ace.note, 'Gate 2 & ring'); assert.equal(j.status, 'open', 'waiting is only offered'); assert.equal(C.history(ids.pump)[0].text, 'Asked Ace: Repair a motor or pump. Now. Gate 2 & ring.'); assert.match(p.text(), /Noted/); assert.doesNotMatch(p.text(), /received/i);
  await p.click('[data-wait]', 60); assert.equal(C.job(ids.job).status, 'wait'); assert.equal(C.job(ids.job).waitFor, 'Ace'); assert.equal(w.location.hash, '#job-' + ids.job); assert.equal(S.settings().acePending, null);
});
test('ask about a machine, then track it as a job', async () => {
  await at('#askace-' + ids.fan); await p.click('[data-send="call"]', 600); assert.match(p.text(), /Did you talk to Ace/); await p.click('[data-yes]', 60); await p.click('[data-track]', 60);
  const j = C.jobs().find(x => x.machineId === ids.fan); assert.equal(j.status, 'wait'); assert.equal(j.ace.kind, 'field'); assert.equal(A.asks().filter(a => a.machine && a.machine.id === ids.fan).length, 1, 'one ask, not two');
});
test('ask with no machine, and Ace home lists it all', async () => {
  await at('#askace-kind-training'); assert.equal(p.$('.aa-kind.first').dataset.kind, 'training'); const sel = p.$('#aaM'); assert.ok(sel);
  sel.value = ids.mixer; sel.dispatchEvent(new w.Event('change', { bubbles: true })); assert.match(body(), /Machine: Mixer/); sel.value = ''; sel.dispatchEvent(new w.Event('change', { bubbles: true })); assert.doesNotMatch(body(), /Machine:/);
  await p.click('[data-send="copy"]', 80); await p.click('[data-yes]', 60); await at('#ace'); const t = p.text(); assert.match(t, /What you asked Ace/); assert.match(t, /Waiting on Ace/); assert.match(t, /Train our crew/); assert.match(t, /Ace could look at these now/); assert.equal(A.asks().length, 3); p.assertClean('ace home full');
});
test('a good machine gets no push', async () => { await at('#askace-' + ids.motor); assert.equal(p.$('.aa-kind[aria-pressed="true"]').dataset.kind, 'question'); assert.equal(p.$('.aa-second'), null); });

test('parts: add from a machine, count, search, order list, came in', async () => {
  await at('#parts'); const r = P.edit(null, { machineId: ids.pump }); p.$('#paName').value = 'Bearing 6309'; p.$('#paNo').value = '6309-2RS'; p.$('#paBin').value = 'Drawer 1'; p.$('#paQty').value = '2'; p.$('#paMin').value = '1'; p.$('.pa-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  const part = await r; assert.equal(part.machineIds[0], ids.pump); assert.equal(part.qty, 2); const x = C.addPart({ name: 'V-belt B75' }); assert.equal(x.qty, null); ids.part = part.id; w.App.refresh();
  assert.equal(p.$$('.pa').length, 2); await p.click(`[data-id="${part.id}"] [data-d="-1"]`); assert.equal(C.part(part.id).qty, 1); assert.match(p.$('.pa-tabs').textContent, /1/);
  const f = p.$('.pa-find input'); f.value = 'feed 6309'; f.dispatchEvent(new w.Event('input', { bubbles: true })); assert.equal(p.$$('.pa').length, 1); f.value = ''; f.dispatchEvent(new w.Event('input', { bubbles: true }));
  f.value = 'odd seal 88'; f.dispatchEvent(new w.Event('input', { bubbles: true })); await p.click('.pa-list a.ace-row', 60); assert.equal(w.location.hash, '#askace-kind-part'); assert.match(body(), /odd seal 88/); await at('#parts'); const f2 = p.$('.pa-find input'); f2.value = ''; f2.dispatchEvent(new w.Event('input', { bubbles: true }));
  await at('#parts-low'); assert.equal(p.$$('.pa').length, 1); await p.click('[data-d="1"]'); assert.equal(C.part(part.id).qty, 1, 'order amount is not the count'); assert.equal(p.$('.pa output').textContent, '2');
  await p.click('[data-ask]'); const href = decodeURIComponent(p.$('[data-m]').getAttribute('href')); assert.match(href, /2 x Bearing 6309, part 6309-2RS \(for Feed pump\)/); await p.click('[data-k]', 60); await p.click('.ace-sheet [data-yes]', 60); assert.equal(A.asks()[0].kind, 'parts');
  await p.click('[data-got]', 60); assert.equal(C.part(part.id).qty, 3); assert.match(p.text(), /Nothing to order/); p.assertClean('parts');
});
test('pick inside an open sheet keeps that sheet as it was', async () => {
  const sh = w.AceUI.sheet('Close the job', '<textarea id="keep"></textarea><button id="b">Done</button>'); p.$('#keep').value = 'typed already'; const r = P.pick({ machineId: ids.pump });
  assert.ok(p.$('#keep').hidden); await p.click(`.pa-pick [data-id="${ids.part}"] [data-d="1"]`); const o = p.$('.pa-other input'); o.value = 'Shim stock'; p.$('.pa-other').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); await p.click('[data-ok]');
  const got = JSON.parse(JSON.stringify(await r)); assert.deepEqual(got, [{ partId: ids.part, name: 'Bearing 6309', qty: 1 }, { partId: null, name: 'Shim stock', qty: 1 }]); assert.ok(sh.isConnected); assert.equal(p.$('#keep').value, 'typed already'); assert.equal(p.$('#keep').hidden, false); assert.equal(sh.querySelector('h2').textContent, 'Close the job');
  const again = P.pick({ picked: got }); w.AceUI.close(); await p.settle(); assert.equal((await again).length, 2, 'closing keeps what was picked before'); assert.equal(C.part(ids.part).qty, 3); p.assertClean('pick');
});
test('a machine with an open or urgent job: the ask carries that job, never "nothing is wrong"', async () => {
  const m = mk('Lift pump', 'vert_pump'), low = C.addJob({ machineId: m.id, title: 'Paint is chipped', prio: 3 }), j = C.addJob({ machineId: m.id, title: 'High level light stays on', prio: 1, status: 'new', note: 'Pump runs but the light never goes off' });
  const g = A.suggest(null, m); assert.equal(g.kind, 'electrical'); assert.equal(g.good, false); const t = A.summary(m, {}); assert.match(t, /High level light stays on\. Reported .*urgent/); assert.match(t, /never goes off/); assert.doesNotMatch(t, /Paint/); assert.equal(A.payload(m, {}).history.job.no, j.no); assert.equal(A.payload(m, {}).urgency, 'now');
  await at('#askace-' + m.id); assert.doesNotMatch(p.text(), /Nothing is wrong/); assert.match(p.text(), /High level light/); C.removeJob(low.id); ids.lift = m.id; ids.light = j.id;
});
test('advice meant for the crew never reaches Ace', () => {
  const m = mk('Cold fan', 'dd_fan'); S.log(m.id, { tool: 'vib', level: 5, text: 'Fan end 0.224 in/s. Strong 1x points to imbalance. Check for ice, then send the vibration readings to Ace. Send this to Ace now.' }); ids.cold = m.id;
  const t = A.summary(m, {}); assert.match(t, /Strong 1x points to imbalance\. Check for ice\./); assert.doesNotMatch(t, /to Ace now|readings to Ace/); assert.doesNotMatch(A.payload(m, {}).history.condition.text, /to Ace/);
  assert.equal(A.clean('Check the bearings and grease, and send this to Ace so we can take a look.'), 'Check the bearings and grease.'); assert.equal(A.clean('Recommendation: have Ace do a bump test, and check the bolts.'), 'Recommendation: Do a bump test, and check the bolts.'); assert.equal(A.clean('Bearing is rough'), 'Bearing is rough');
});
test('a request that was turned down is not a repair', () => {
  const m = mk('Press', 'motor'); for (let i = 0; i < 3; i++) { const j = C.addJob({ machineId: m.id, title: 'Belt squeal ' + i }); C.updateJob(j.id, { status: 'done', done: Date.now(), declined: true, why: 'x' }); }
  const g = A.suggest(null, m); assert.equal(g.good, true); assert.equal(g.second, null); assert.doesNotMatch(A.summary(m, {}), /LAST REPAIRS|Belt squeal/);
});
test('the offer row: right words, right place, silent on healthy machines', () => {
  const el = h => { const d = p.document.createElement('div'); d.innerHTML = h; return d; }, href = h => el(h).querySelector('a.ace-row') && el(h).querySelector('a.ace-row').getAttribute('href');
  assert.equal(A.row({ machine: ids.motor }), ''); assert.equal(A.row({}), ''); assert.equal(A.row({ machine: ids.motor }, { about: 'spare' }), '', 'healthy machine, no spare offer');
  const m = mk('Main fan', 'dd_fan', { crit: 'A', spare: 'no' }); const j = C.addJob({ machineId: m.id, title: 'Shaft broke', down: true, prio: 1 });
  let d = el(A.row({ job: j })); assert.equal(d.querySelector('a[href^="tel:"]').getAttribute('href'), 'tel:+12094646428'); assert.ok(d.querySelector(`a[href="#ace-${j.id}"]`)); assert.match(d.textContent, /Need a hand/); assert.match(d.textContent, /No spare/);
  d = el(A.row({ machine: m })); assert.ok(d.querySelector(`a[href="#askace-${m.id}"]`)); C.closeJob(j.id, { fix: 'New shaft' }); assert.equal(A.row({ job: j }), '', 'nothing on a finished job'); assert.equal(A.row({ machine: m }), '');
  S.log(m.id, { tool: 'vib', level: 3, text: 'Climbing' }); assert.match(A.row({ machine: m }), /Plan the repair before it stops/); S.log(m.id, { tool: 'vib', level: 4, text: 'Bad', t: Date.now() + 5 }); assert.equal(href(A.row({ machine: m })), '#askace-' + m.id, 'the trouble first'); assert.match(A.row({ machine: m }), /No spare on the shelf\. Ace can price one too/);
  S.log(m.id, { tool: 'vib', level: 5, text: 'Worse', t: Date.now() + 9 }); d = el(A.row({ machine: m })); assert.ok(d.querySelector('a[href^="tel:"]'), 'a machine at Call Ace has a call button'); assert.ok(d.querySelector(`a[href="#askace-${m.id}"]`));
  const wj = C.addJob({ machineId: ids.motor, title: 'Sprocket' }); assert.equal(A.row({ job: wj }), ''); C.waitJob(wj.id, 'Parts'); assert.match(el(A.row({ job: C.job(wj.id) })).textContent, /Can't find it\? Ace can look/); assert.equal(A.suggest(C.job(wj.id)).kind, 'part'); C.removeJob(wj.id);
  assert.equal(href(A.row({ part: ids.part })), '#askace-part-' + ids.part); const pm = C.addPm({ machineId: ids.motor, title: 'Yearly motor test', every: { n: 1, unit: 'year' }, qualified: true }), plain = C.addPm({ machineId: ids.motor, title: 'Look and listen' }); ids.pm = pm.id; ids.plain = plain.id;
  assert.match(A.row({ pm }), /No electrician on the crew/); assert.equal(A.row({ pm: plain }), ''); assert.equal(href(A.row({ load: true })), '#askace-kind-pms'); assert.equal(href(A.row({ walkdown: true })), '#askace-walkdown'); p.assertClean('row');
});
test('an open job is not counted as a finished repair', () => {
  const m = mk('Chain drive', 'gear'); for (let i = 0; i < 3; i++) { const j = C.addJob({ machineId: m.id, title: 'Chain ' + i }); C.closeJob(j.id, { fix: 'New chain' }); } C.addJob({ machineId: m.id, title: 'Sprocket' });
  assert.match(A.row({ machine: m }), /3 repairs in 90 days, 1 more open/); assert.doesNotMatch(A.row({ machine: m }), /4 repairs/); C.jobsFor(m.id).forEach(w => C.removeJob(w.id));
});
test('asks for a part, a spare, a PM and a walk through the plant', async () => {
  await at('#askace-part-' + ids.part); assert.equal(p.$('.aa-kind[aria-pressed="true"]').dataset.kind, 'part'); assert.match(body(), /We need help finding this part/); assert.match(body(), /Bearing 6309, part 6309-2RS/); assert.match(body(), /Used on Feed pump/);
  await p.click('[data-send="copy"]', 80); await p.click('[data-yes]', 60); assert.match(p.text(), /Noted/); assert.equal(A.asks()[0].what, 'Bearing 6309');
  await at('#askace-spare-' + ids.pump); assert.equal(p.$('.aa-kind[aria-pressed="true"]').dataset.kind, 'spare'); assert.match(body(), /price on a spare pump/); assert.match(body(), /75 HP/);
  await at('#askace-pm-' + ids.pm); assert.match(body(), /We would like Ace to do this PM for us/); assert.match(body(), /Yearly motor test, Washer motor, every year/); assert.doesNotMatch(body(), /Look and listen/);
  await at('#askace-kind-pms'); assert.ok(p.$(`[data-q="pmPick"][data-v="${ids.pm}"][aria-pressed="true"]`)); assert.equal(p.$(`[data-q="pmPick"][data-v="${ids.plain}"]`).getAttribute('aria-pressed'), 'false'); await p.click(`[data-q="pmPick"][data-v="${ids.plain}"]`); assert.match(body(), /Look and listen/);
  const pay = A.payload(null, { kind: 'pms', pms: [ids.pm] }); assert.equal(pay.ask.pms[0].title, 'Yearly motor test'); assert.equal(pay.form.id, 'electrical');
  await at('#askace-walkdown'); assert.match(body(), /walk the plant with us/); assert.match(body(), /machines: /); assert.match(body(), /machines with no PM/); await at('#askace-part-nope'); assert.match(p.text(), /not on this device/); p.assertClean('new asks');
});
test('markup in names stays text', async () => {
  const m = mk('<img src=x onerror=alert(1)>', 'motor'); C.addPart({ name: '<b id=evil>x</b>', bin: '"><i id=evil>', machineIds: [m.id] }); S.log(m.id, { tool: 'vib', level: 5, text: '<b id=evil>bad</b>' });
  for (const h of ['#ace', '#askace-' + m.id, '#parts']) { await at(h); assert.equal(p.$('#evil,#view img[src="x"]'), null, h); } p.assertClean('markup');
});
run().then(() => s.close());
