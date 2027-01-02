/* Machine tags and moving work between two devices. Each Session is one phone with its own storage; the pages are the real app. */
'use strict';
const { test, run, assert } = require('./lib/harness'); const { Session } = require('./lib/page'); const zlib = require('zlib');
const A = new Session(), B = new Session(), wait = ms => new Promise(r => setTimeout(r, ms)); let a, b, aw, bw, cool, job;
const b64 = buf => Buffer.from(buf).toString('base64url'), P = o => 'p' + b64(JSON.stringify(o)) + '0', Z = o => 'z' + b64(zlib.deflateRawSync(typeof o === 'string' ? o : JSON.stringify(o))) + '0';
const code = f => { try { f(); return 'ok'; } catch (e) { return e.code || 'CRASH ' + e.message; } };
const goto = async (w, h) => { w.location.hash = h; await wait(40); };
const click = async (w, q) => { const e = w.document.querySelector(q); assert.ok(e, 'no ' + q); e.click(); await wait(60); };
const base = o => Object.assign({ v: 1, k: 'job', j: { id: 'j1', title: 'Look' } }, o);

test('two phones start: one with a plant, one empty', async () => {
  a = await A.open('app/work/'); b = await B.open('app/work/'); aw = a.window; bw = b.window; const S = aw.AceStore;
  S.setSettings({ who: 'Rosa' }); bw.AceStore.setSettings({ who: 'Luis' }); const s = S.addSite({ name: 'Valley Foods', machines: [] });
  cool = S.addMachine(s.id, { name: 'Cooling tower fan', tag: 'CT-1', type: 'belt_fan', hp: 40, area: 'Cooling tower' }); S.addMachine(s.id, { name: 'Boiler feed pump', tag: 'P-202', type: 'frame_pump' });
  for (let i = 1; i < 6; i++) S.log(cool.id, { t: Date.now() - i * 864e5, tool: 'vib', level: i === 1 ? 4 : 2, text: 'Reading ' + i });
  job = aw.AceCMMS.addJob({ machineId: cool.id, title: 'Belt squeal', note: 'Loud at start <b>x</b>', prio: 1, down: true, from: { tool: 'vib', t: 5e12, level: 4, text: 'Belt slapping' }, photos: ['photo:job:1'], steps: ['Check tension'] });
  assert.equal(bw.AceStore.allMachines().length, 0);
});

// ---------- tags ----------
test('a tag address is short, plain, and finds its machine again', () => {
  const T = aw.AceTags, u = T.url(cool); assert.match(u, /\/app\/#tag-[\w-]+~CT-1~Cooling_tower_fan$/); assert.ok(u.length <= 106, u);
  const odd = aw.AceStore.addMachine(null, { name: 'Bomba de agua #3 / Ñandú "x" <b>', tag: '#3/A' }), v = T.url(odd); assert.match(v.split('#')[1], /^[\w~-]+$/); assert.equal(T.read(decodeURIComponent(v.split('#tag-')[1])).machine.id, odd.id); aw.AceStore.removeMachine(odd.id);
  assert.equal(T.read('gone~CT-1~Cooling_tower_fan').machine.id, cool.id, 'same number and name after a new setup'); assert.equal(T.read('gone~CT-1~Something_else').machine, null);
  const m = aw.AceQR.matrix(u); assert.ok(m.length <= 41, 'QR stays coarse enough for a small label: ' + m.length);
});
test('the address on tags can point at a permanent home', () => {
  const m = aw.AceStore.allMachines()[0].machine, here = aw.AceTags.url(m); aw.ACE_TAG_BASE = 'https://tags.example.com/'; const u = aw.AceTags.url(m); aw.ACE_TAG_BASE = undefined;
  assert.ok(u.startsWith('https://tags.example.com/#tag-' + m.id + '~')); assert.ok(u.length <= 84); assert.equal(aw.AceTags.url(m), here); assert.equal(aw.AceTags.read(u.split('#tag-')[1]).machine.id, m.id);
});
test('sheets: 6 large or 30 small, by area, one machine, picked from a list', async () => {
  const S = aw.AceStore, d = aw.document, made = []; for (let i = 0; i < 30; i++) made.push(S.addMachine(null, { name: 'Conveyor ' + i, tag: 'CV-' + i, area: 'Packing' }).id);
  await goto(aw, 'tags'); assert.equal(d.querySelectorAll('.tg-pages .tg').length, 32); assert.equal(d.querySelectorAll('.tg-page').length, 6); await click(aw, '[data-size=small]'); assert.equal(d.querySelectorAll('.tg-page').length, 2);
  await click(aw, '[data-g="a:Cooling tower"]'); assert.equal(d.querySelectorAll('.tg-pages .tg').length, 1); assert.match(d.querySelector('.tg-pages').textContent, /Cooling tower fan.*CT-1.*\(209\) 464-6428/s);
  await click(aw, '[data-list]'); d.querySelectorAll('.tg-pick input').forEach((x, i) => { x.checked = i < 3; }); await click(aw, '[data-ok]'); assert.equal(d.querySelectorAll('.tg-pages .tg').length, 3); const n = (a.calls.print || []).length || 0; await click(aw, '[data-print]'); assert.ok(JSON.stringify(a.calls).includes('print') || (a.calls.print || []).length > n);
  await goto(aw, 'today'); assert.ok(![...d.querySelectorAll('style')].some(s => /8.5in 11in/.test(s.textContent)), 'page rules leave with the screen'); await goto(aw, 'tags-' + cool.id); assert.equal(d.querySelectorAll('.tg-pages .tg').length, 1); made.forEach(i => S.removeMachine(i)); await goto(aw, 'today');
});
test('in the private preview, printing is off and says why', async () => { aw.ACE_PRIVATE = true; await goto(aw, 'tags'); assert.ok(aw.document.querySelector('[data-print]').disabled); assert.match(a.text(), /Printing works on the real site/); await goto(aw, 'today'); delete aw.ACE_PRIVATE; });
test('scanning goes straight to the machine, or to a page that still helps', async () => {
  const h = aw.AceTags.url(cool).split('#')[1]; await goto(aw, h); await wait(40); assert.equal(aw.location.hash, '#machine-' + cool.id);
  await goto(bw, h); assert.match(b.text(), /Cooling tower fan/); assert.match(b.text(), /doesn't have this plant's records/); assert.ok(bw.document.querySelector('a[href="tel:+12094646428"]')); assert.match(b.text(), /home screen/);
  await goto(bw, 'tag-x~<img src=x onerror=alert(1)>~<script>1</script>'); assert.equal(bw.document.querySelectorAll('#view img, #view script').length, 0);
});

// ---------- one job, there and back ----------
let link;
test('a job goes to an empty phone: job, machine, last 3 lines, no photos', async () => {
  const H = aw.AceHandoff, mm = aw.matchMedia; aw.matchMedia = q => /coarse/.test(q) ? { matches: true } : mm(q); await H.sendJob(job.id); const d = aw.document; assert.match(d.querySelector('.ace-sheet').textContent, /Photos stay on this device/);
  const sms = decodeURIComponent(d.querySelector('[data-sms]').href); assert.match(sms, /Belt squeal, Cooling tower fan CT-1/); assert.match(sms, /From Rosa/); link = H._.linkIn(sms); assert.ok(d.querySelector('[data-mail]').href.startsWith('mailto:')); assert.ok(sms.length < 2000); aw.AceUI.close();
  assert.ok(!Buffer.from(JSON.stringify(H._.decode(link))).includes('photo:'));
  await goto(bw, 'in-' + link); const t = b.text(); assert.match(t, /from Rosa/); assert.match(t, /Belt squeal/); assert.match(t, /not on this device yet/); assert.match(t, /Loud at start <b>x<\/b>/); assert.equal(bw.AceCMMS.jobs().length, 0, 'nothing is added before the tap');
  await click(bw, '[data-add]'); const w = bw.AceCMMS.job(job.id), m = bw.AceStore.machine(cool.id); assert.equal(bw.location.hash, '#job-' + job.id); assert.equal(w.no, job.no); assert.equal(w.steps.length, 1); assert.deepEqual([...w.photos], []); assert.equal(w.down, true); assert.ok(w.from.t <= Date.now());
  assert.equal(m.hp, 40); assert.equal(m.log.filter(e => e.tool === 'vib').length, 3); assert.equal(bw.AceStore.siteLabel(bw.AceStore.currentSite()), 'Valley Foods'); assert.equal(bw.AceStore.sites().length, 1); assert.ok(bw.AceHandoff.cameIn(job.id)); assert.ok(!aw.AceHandoff.cameIn(job.id));
});
test('opening the same link twice adds nothing', async () => { await goto(bw, 'in-' + link); assert.match(b.text(), /already on this device/); assert.equal(bw.document.querySelector('[data-add]'), null); assert.equal(bw.AceCMMS.jobs().length, 1); });
test('the result comes back and closes the job on the first phone', async () => {
  const C = bw.AceCMMS, w = C.job(job.id), part = aw.AceCMMS.addPart({ name: 'B62 belt', qty: 4, min: 1 }); aw.AceCMMS.addNote(job.id, 'Written here meanwhile'); await wait(5);
  C.setStep(w.id, w.steps[0].id, { ok: true }); C.closeJob(w.id, { ok: true, fix: 'New belt, set tension', minutes: 25, parts: [{ partId: part.id, name: 'B62 belt', qty: 2 }] });
  await bw.AceHandoff.sendBack(w.id); const back = bw.AceHandoff._.linkIn(decodeURIComponent(bw.document.querySelector('[data-mail]').href)); bw.AceUI.close();
  await goto(aw, 'in-' + back); assert.match(a.text(), /Luis finished job/); assert.match(a.text(), /New belt, set tension/); await click(aw, '[data-add]');
  const x = aw.AceCMMS.job(job.id); assert.equal(x.status, 'done'); assert.equal(x.doneBy, 'Luis'); assert.equal(x.minutes, 25); assert.equal(x.steps[0].ok, true); assert.deepEqual([...x.photos], ['photo:job:1']); assert.ok(x.notes.some(n => n.text === 'Written here meanwhile')); assert.equal(aw.AceCMMS.part(part.id).qty, 2);
  assert.equal(aw.AceStore.condition(cool).n, 0, 'the repair cleared the finding'); assert.match(aw.AceCMMS.history(cool.id)[0].text, /^Fixed: Belt squeal/);
  await goto(aw, 'in-' + back); assert.match(a.text(), /already closed/); await goto(aw, 'in-' + link); assert.match(a.text(), /already closed/); assert.equal(aw.AceCMMS.part(part.id).qty, 2);
});
test('older never beats newer, and an open link never reopens a closed job', async () => {
  const H = aw.AceHandoff._, C = aw.AceCMMS, w = C.addJob({ machineId: cool.id, title: 'Guard loose' }), old = await H.encode(H.pack(w, 'job')); C.updateJob(w.id, { title: 'Guard loose, north side' });
  assert.equal(H.apply(H.decode(old)).state, 'have'); assert.equal(C.job(w.id).title, 'Guard loose, north side');
  const p = H.pack(C.job(w.id), 'job'); p.j.title = 'From the future'; p.j.updated = 9e15; const r = H.shape(p); assert.ok(r.job.updated <= Date.now()); C.closeJob(w.id, {}); assert.equal(H.plan(H.shape(p)).state, 'done');
});
test('a PM result rolls the schedule on the first phone and opens one follow-up', async () => {
  const C = aw.AceCMMS, H = aw.AceHandoff._, G = bw.AceHandoff._, D = bw.AceCMMS, pm = C.addPm({ machineId: cool.id, title: 'Belt check', every: { n: 1, unit: 'week' }, next: C.today(), steps: ['Belt', { text: 'Temp', kind: 'reading', warn: 160, alert: 180 }] }), w = C.startPm(pm.id);
  G.apply(G.decode(await H.encode(H.pack(w, 'job')))); const o = D.job(w.id); D.setStep(o.id, o.steps[0].id, { ok: true }); D.setStep(o.id, o.steps[1].id, { value: '185' }); const f = D.closeJob(o.id, {}).followUp; assert.ok(f);
  const r = H.apply(H.decode(await G.encode(G.pack(D.job(o.id), 'back')))); assert.equal(C.job(w.id).status, 'done'); assert.equal(C.pm(pm.id).next, C.addEvery(C.today(), { n: 1, unit: 'week' })); assert.equal(r.followUp.prio, 1);
  const n = C.jobs().length; D.closeJob(f.id, { fix: 'New bearing' }); H.apply(H.decode(await G.encode(G.pack(D.job(f.id), 'back')))); assert.equal(C.jobs().length, n, 'the follow-up both phones made is one job'); assert.equal(C.job(r.followUp.id).fix, 'New bearing');
});
test('an old PM result does not turn back a schedule done again since', async () => {
  const C = aw.AceCMMS, H = aw.AceHandoff._, pm = C.addPm({ machineId: cool.id, title: 'Oil', every: { n: 1, unit: 'week' }, next: C.today() }), w = C.startPm(pm.id), p = H.pack(w, 'back'); Object.assign(p.j, { status: 'done', done: Date.now() - 1000, updated: Date.now() }); C.updatePm(pm.id, { last: Date.now() + 5, next: '2099-01-01' }); H.apply(H.shape(p)); assert.equal(C.pm(pm.id).next, '2099-01-01');
});
test('a report from a scanned tag lands on the right machine as a new request', async () => {
  const d = bw.document; bw.AceStore.setSettings({ who: '' }); await goto(bw, 'tag-' + cool.id + 'zz~CT-1~Other_name'); await click(bw, '[data-report]'); d.querySelector('form').dispatchEvent(new bw.Event('submit', { cancelable: true, bubbles: true })); assert.match(d.querySelector('#tgMsg').textContent, /Say what is wrong/);
  await click(bw, '[data-sign="Leaking"]'); await click(bw, '[data-down="1"]'); d.querySelector('#tgWho').value = 'Sam'; const n = bw.AceCMMS.jobs().length; d.querySelector('form').dispatchEvent(new bw.Event('submit', { cancelable: true, bubbles: true })); await wait(80);
  const l = aw.AceHandoff._.linkIn(decodeURIComponent(d.querySelector('[data-mail]').href)); assert.equal(bw.AceCMMS.jobs().length, n); await goto(aw, 'in-' + l); assert.match(a.text(), /Sam reported a problem/); await click(aw, '[data-add]');
  const w = aw.AceCMMS.jobs().find(x => x.title === 'Leaking'); assert.equal(w.machineId, cool.id); assert.equal(w.status, 'new'); assert.equal(w.prio, 1); assert.equal(w.by, 'Sam'); bw.AceUI.close();
});
test('two different plants that both use the first site id stay apart; same name joins', () => {
  const H = bw.AceHandoff._, S = bw.AceStore, n = S.sites().length, mk = (sid, name, mid, id) => H.shape(base({ s: { id: sid, name }, m: { id: mid, name: 'Fan', tag: 'F-1' }, j: { id, title: 'Look' } }));
  S.addSite({ id: 'main', name: 'North plant', machines: [] }); H.apply(mk('main', 'South plant', 'q1', 'jj1')); assert.equal(S.sites().length, n + 2); H.apply(mk('main', 'south PLANT', 'q2', 'jj2')); assert.equal(S.sites().length, n + 2); assert.equal(bw.AceCMMS.job('jj2').machineId, 'q1', 'same tag, same machine');
});

// ---------- hostile and broken links ----------
test('junk is refused, never thrown at the person', () => {
  const D = x => code(() => aw.AceHandoff._.decode(x)), bomb = Z('{"v":1,"x":"' + 'A'.repeat(5e6) + '"}');
  ['', 'p', 'z0', 'p!!0', 'q' + 'a'.repeat(20) + '0', 'pAAAA0', 'zAAAA0', 'z____0', link.slice(0, -1), link.slice(0, 200), link.slice(0, 200) + '0'].forEach(x => assert.equal(D(x), 'cut', x.slice(0, 20)));
  assert.ok(bomb.length < 24000); assert.equal(D(bomb), 'big'); assert.equal(D('p' + 'a'.repeat(30000) + '0'), 'big'); assert.equal(D(null), 'big');
  [null, [], 5, 'x', {}, { v: 2 }, { v: 1 }, { v: 1, j: [] }, { v: 1, j: { id: 'a' } }, { v: 1, j: { id: {}, title: 'x' } }, { v: 1, j: { id: '__proto__', title: 'x' } }, { v: 1, j: { id: 'constructor', title: 'x' } }, { v: 1, j: { id: 'a"><img>', title: 'x' } }, { v: 1, j: { id: 'a', title: { x: 1 } } }].forEach(x => assert.equal(D(P(x)), 'bad', JSON.stringify(x)));
  for (let i = 0; i < 3000; i++) { const u = Buffer.from(link.slice(1, -1), 'base64url'); u[i % u.length] ^= 1 + (i * 37) % 255; const r = D('z' + b64(u) + '0'); assert.ok(['ok', 'cut', 'bad', 'big'].includes(r), r); }
});
test('unpacking matches zlib on all block types', () => {
  const I = aw.AceHandoff._.inflate; [['a'.repeat(9000), 9], ['{"é":"ü"}', 9], [require('crypto').randomBytes(4000).toString('hex'), 6], ['stored '.repeat(300), 0]].forEach(([s, level]) => assert.equal(Buffer.from(I(new aw.Uint8Array(zlib.deflateRawSync(s, { level })), 1e5)).toString(), s));
  const s = 'fixed codes abcabcabc'; assert.equal(Buffer.from(I(new aw.Uint8Array(zlib.deflateRawSync(s, { strategy: zlib.constants.Z_FIXED })), 1e5)).toString(), s);
});
test('wrong types, prototype keys and extra fields do not get through', () => {
  const raw = '{"v":1,"k":"evil","f":{"a":1},"t":"x","__proto__":{"polluted":1},"s":{"id":"constructor","name":["x"]},"m":{"id":"__proto__","name":"Fan","tag":{"toString":1},"type":"<svg>","hp":"NaN","log":[1],"spots":5,"__proto__":{"polluted":1}},"l":[{"t":9e99,"tool":"evil","level":99,"text":"hi","data":{"wo":"x"}},7],"j":{"id":"ok1","title":"T\\u202e\\u0000x","no":-4,"status":"hacked","prio":"1","down":"yes","steps":"x","notes":[{"text":{"a":1}},{"text":"n","t":-1}],"tags":[{},"t"],"parts":[{"qty":-5,"name":"p"}],"photos":["k"],"ace":{"kind":"x"},"machineId":"' + cool.id + '","via":1,"constructor":{"x":1},"pmId":"toString","due":"2026-99"}}';
  const p = aw.AceHandoff._.decode(Z(raw)), j = p.job; assert.equal(({}).polluted, undefined); assert.equal(new aw.Object().polluted, undefined); assert.equal(p.kind, 'job'); assert.equal(p.from, ''); assert.equal(p.site.id, ''); assert.equal(p.machine.id, ''); assert.equal(p.machine.type, undefined); assert.equal(p.log[0].level, undefined); assert.equal(p.log[0].tool, 'work'); assert.ok(p.log[0].t <= Date.now() && !p.log[0].data);
  assert.equal(j.status, 'open'); assert.equal(j.prio, 2); assert.equal(j.down, false); assert.equal(j.steps.length, 0); assert.equal(j.notes.length, 1); assert.equal(j.parts[0].qty, 1); assert.equal(j.pmId, null); assert.ok(!/[\u202e\u0000]/.test(j.title)); ['photos', 'ace', 'machineId', 'via'].forEach(k => assert.ok(!(k in j), k)); assert.ok(!Object.prototype.hasOwnProperty.call(j, 'constructor'));
});
test('HTML in every field shows as text, on arrival and in the sheet', async () => {
  const x = '"><img src=x onerror="window.pwned=1"><script>window.pwned=1</script>\'', evil = base({ f: x, s: { id: 's9', name: x }, m: { id: 'm9', name: x, tag: x, area: x }, l: [{ t: Date.now(), tool: 'vib', level: 5, text: x }], j: { id: 'evil1', title: x, by: x, who: x, status: 'done', done: Date.now(), doneBy: x, fix: x, notes: [{ t: Date.now(), who: x, text: x }], parts: [{ name: x, qty: 2 }], steps: [{ id: 'e1', text: x, ok: false, note: x }], from: { text: x, level: 5 } } });
  for (const done of [true, false]) { if (!done) { evil.j.status = 'open'; evil.j.id = 'evil2'; } await goto(bw, 'in-' + Z(evil)); assert.match(b.text(), /onerror/); assert.equal(bw.document.querySelectorAll('#view img, #view script').length, 0); await click(bw, '[data-add]'); assert.ok(bw.AceCMMS.job(evil.j.id)); }
  bw.AceStore.setSettings({ who: x }); await bw.AceHandoff.sendJob('evil2'); assert.equal(bw.document.querySelectorAll('.ace-sheet img, .ace-sheet script').length, 0); bw.AceUI.close(); await goto(bw, 'tags-m9'); assert.equal(bw.document.querySelectorAll('#view img, #view script').length, 0); assert.equal(bw.pwned, undefined); await goto(bw, 'today');
});
test('a broken link explains itself and offers another way in; pasting a whole message works', async () => {
  await goto(bw, 'in-' + link.slice(0, 80)); assert.match(b.text(), /may have been cut off/); const d = bw.document, ta = d.querySelector('textarea'), sub = () => d.querySelector('form').dispatchEvent(new bw.Event('submit', { cancelable: true, bubbles: true }));
  ta.value = 'hello'; sub(); assert.match(d.querySelector('#hoMsg').textContent, /no Ace link/); ta.value = 'Job 1: x\nFrom Rosa\nhttps://x.test/app/#in-' + link + ' thanks'; sub(); await wait(50); assert.match(b.text(), /Belt squeal/); await goto(bw, 'today');
});
test('if the device is full, nothing is half added', () => {
  const H = bw.AceHandoff._, n = bw.AceCMMS.jobs().length, keep = bw.AceStore.backend.write; bw.AceStore.backend.write = () => { throw new Error('full'); }; const r = code(() => H.apply(H.shape(base({ j: { id: 'full1', title: 'x' }, s: { id: 'zz', name: 'Zed' } })))); bw.AceStore.backend.write = keep; assert.equal(r, 'save'); assert.equal(bw.AceCMMS.job('full1'), null); assert.ok(!bw.AceStore.site('zz')); assert.equal(bw.AceCMMS.jobs().length, n);
});

// ---------- the whole plant ----------
test('a plant file moves everything, merges both ways, and leaves settings behind', async () => {
  const F = new Session(), f = await F.open('app/work/'), fw = f.window, H = aw.AceHandoff._, G = fw.AceHandoff._, C = aw.AceCMMS, text = JSON.stringify(H.plantFile().obj); assert.ok(!text.includes('"settings"')); assert.ok(!text.includes('"via"'));
  G.addPlant(G.readPlant(text)); const s = fw.AceStore.currentSite(); assert.equal(s.name, 'Valley Foods'); assert.equal(s.wos.length, C.jobs().length); assert.equal(s.pms.length, C.pms().length); assert.equal(fw.AceStore.sites().length, 1); assert.equal(fw.AceTags.read(cool.id + '~x~y').machine.id, cool.id, 'tags open here now');
  const w = fw.AceCMMS.addJob({ machineId: cool.id, title: 'Found on phone two' }), del = C.pms()[0].id; C.removePm(del); await wait(3); const x = H.readPlant(JSON.stringify(G.plantFile().obj)); assert.ok(x.mine); H.addPlant(x); assert.ok(C.job(w.id)); assert.equal(C.pm(del), null, 'a delete is not undone'); F.close();
});
test('a plant entered by hand on both devices lines up by tag, with no doubles', async () => {
  const F = new Session(), f = await F.open('app/work/'), S = f.window.AceStore, G = f.window.AceHandoff._; S.addSite({ name: 'valley foods', machines: [{ id: 'own1', name: 'CT fan', tag: 'ct-1', log: [] }] }); G.addPlant(G.readPlant(JSON.stringify(aw.AceHandoff._.plantFile().obj)));
  const s = S.currentSite(); assert.equal(S.sites().length, 1); assert.equal(s.machines.length, 2); assert.ok(s.wos.length && s.wos.filter(w => /Belt squeal/.test(w.title)).every(w => w.machineId === 'own1')); F.close();
});
test('junk plant files are refused or repaired, and every screen still opens', async () => {
  const F = new Session(), f = await F.open('app/work/'), w = f.window, G = w.AceHandoff._; ['', '{', '[]', '5', '{"schema":"ace-reliability/1"}', '{"schema":"ace-reliability/1","data":{"sites":5}}', '{"schema":"ace-reliability/1","data":{"sites":[]}}', '{"sites":[{"id":"x"}]}'].forEach(t => assert.equal(code(() => G.readPlant(t)), 'file', t));
  const bad = { id: { a: 1 }, name: { x: 1 }, gone: { a: 9e99, b: 'x' }, woSeq: 'x', people: [{}, 'Al'], machines: [{ id: 'bm', name: { a: 1 }, tag: [], type: {}, log: [{ t: 9e15, text: {}, level: 4 }, 3] }, 'x', { id: '<b>' }], pms: [{ id: 'bp', machineId: 'bm', title: [], every: 'x', next: 5, steps: { a: 1 } }], wos: [{ id: 'bw', machineId: 'bm', title: null, status: 'x', steps: 'zz', notes: 5, parts: {}, tags: 4, photos: 'k', from: 3, due: {} }, { id: '__proto__' }], parts: [{ id: 'bq', name: 4, qty: 'x', machineIds: 3 }] };
  G.addPlant(G.readPlant(JSON.stringify({ schema: 'ace-reliability/1', data: { sites: [bad] } }))); const s = w.AceStore.currentSite(); assert.equal(s.machines.length, 1); assert.equal(s.wos.length, 1); assert.ok(s.machines[0].log[0].t <= Date.now()); w.AceCMMS.todo(); w.AceCMMS.stats(); w.AceCMMS.risk(); await goto(w, 'tags'); assert.equal(w.document.querySelectorAll('.tg-pages .tg').length, 1); f.assertClean('repaired plant'); F.close();
});
test('no console errors anywhere', () => { a.assertClean('first phone'); b.assertClean('second phone'); A.close(); B.close(); });
run();
