/* One job on one screen, closed in three taps. Also the 15 second problem report.
 *   #job-ID     a repair or a PM being done
 *   #report     #report-MACHINEID   #report-other   report a problem
 *   AceJob.renderPmJob(el, pmId)    a due PM, drawn like a job. Looking creates nothing; the first tap starts the job.
 *   AceJob.closeSheet(jobId)        the close-out sheet, for any screen that wants it
 * All rules (dates, history, follow-up jobs) are in shared/cmms.js. This file only draws and asks. */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, { T, ic } = App, esc = S.esc;
  const TAGS = ['Adjusted', 'Cleaned', 'Greased', 'Tightened', 'Replaced a part', 'Reset', 'Other'];
  const MINUTES = [[15, '15 min'], [30, '30 min'], [60, '1 h'], [120, '2 h'], [240, '4 h']];
  const WAITS = [['Parts', 'Waiting on parts', 'parts'], ['A shutdown', 'Waiting on a shutdown', 'clock'], ['Ace', 'Waiting on Ace', 'ace'], ['Someone else', 'Waiting on someone else', 'user']];
  const DAY = 864e5;
  let closed = null;       // what the success screen shows: { id, followUp, next, was, prevLast, still }
  let carried = '';        // the #pm-ID address a started PM came from

  // ---------- words and small pieces ----------
  const loc = () => (window.AceLang() === 'es' ? 'es-MX' : undefined);
  const day = (d, long) => { d = typeof d === 'string' ? C.toDate(d) : new Date(d); return d ? d.toLocaleDateString(loc(), long ? { weekday: 'long', month: 'short', day: 'numeric' } : Object.assign({ month: 'short', day: 'numeric' }, d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {})) : ''; };
  const clock = t => new Date(t).toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' });
  function when(t) {
    if (!t) return ''; const m = (Date.now() - t) / 6e4, n = C.diffDays(C.today(), C.ymd(t));
    if (m < 2) return T('Just now'); if (m < 60) return T('{n} min ago', { n: Math.round(m) }); if (n === 0) return T('Today, {time}', { time: clock(t) });
    if (n === 1) return T('Yesterday, {time}', { time: clock(t) }); return n < 45 ? T('{n} days ago', { n }) : day(t);
  }
  const lv = n => App.condBadge(n), lampOf = m => App.lamp(m);
  const short = (s, n) => { s = String(s || '').trim(); if (s.length <= n) return s; const cut = s.slice(0, n), stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? ')); return stop > 40 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, '') + '...'; };
  const art = (m, level, size) => { try { return window.AceArt ? AceArt.hero((m && m.type) || 'motor', { level: level == null ? (m ? lampOf(m).n : 0) : level, size: size || 200 }) || '' : ''; } catch (e) { return ''; } };
  const buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} };
  const minText = App.minText;
  const pics = keys => (keys && keys.length ? `<div class="pics">${keys.map(k => `<button type="button" class="jb-pic" data-pic="${esc(k)}" aria-label="${esc(T('See photo'))}"><img data-blob="${esc(k)}" alt=""></button>`).join('')}</div>` : '');
  const num = v => { v = String(v == null ? '' : v).trim().replace(/\s/g, ''); return /^-?\d*,\d{1,2}$/.test(v) ? v.replace(',', '.') : v.replace(/,/g, ''); };
  const unit = s => (s.unit ? ' ' + T(s.unit) : '');
  const plainChecks = steps => steps.filter(s => s.kind === 'check' && !C.stepAnswered(s));
  const fresh = steps => steps.map(s => Object.assign({}, s));
  // A sheet opens under the finger that asked for it, so the second half of a double tap must not press what is in it.
  const sheet = (title, html) => { const sh = UI.sheet(title, html); sh.classList.add('jb-sheet'); UI.guard(400); return sh; };
  // Nothing may say "done" when this device had no room to keep it.
  const full = () => UI.toast(T('Not saved. This device is out of room. Save a backup in Settings, make some room, then try again.'), 9000);
  function seePhoto(key, onRemove) {
    const sh = UI.sheet(T('Photo'), `<div class="jb-big"><img data-blob="${esc(key)}" alt="${esc(T('Photo'))}"></div>${onRemove ? `<button type="button" class="btn btn-block" data-rm>${ic('trash')}${esc(T('Remove photo'))}</button>` : ''}`);
    App.photos(sh); const b = sh.querySelector('[data-rm]'); if (b) b.onclick = () => { UI.close(); onRemove(); };
  }
  // the number this same reading had the last time somebody took it
  function lastValue(machineId, pmId, step, notJob) {
    const w = C.jobsFor(machineId).find(x => x.status === 'done' && x.id !== notJob && (!pmId || x.pmId === pmId) && (x.steps || []).some(s => s.kind === 'reading' && (s.id === step.id || s.text === step.text) && s.value !== '' && s.value != null));
    return w ? w.steps.find(s => s.kind === 'reading' && (s.id === step.id || s.text === step.text)).value : null;
  }
  function limitText(s) {
    const n = s.warn != null ? s.warn : s.alert; if (n == null) return '';
    return s.dir === 'low' ? T('Should stay above {n}', { n: n + unit(s) }) : T('Should stay under {n}', { n: n + unit(s) });
  }
  function sayReading(s, last) {
    const l = C.readingLevel(s); if (!l) return s.value ? T('Type a number') : '';
    if (l === 4) return s.dir === 'low' ? T('Too low. Do not run it until someone has looked.') : T('Too high. Get someone to look today.');
    if (l === 3) return s.dir === 'low' ? T('Low. Worth a look.') : T('High. Worth a look.');
    const v = parseFloat(num(s.value)), was = parseFloat(num(last)), d = last == null || !isFinite(was) ? 0 : Math.round((v - was) * 100) / 100, open = s.warn == null && s.alert == null;
    if (open) {   // no limits on this one, so nobody can say it is good. Say how it moved.
      if (!d) return T('Got it.'); const big = Math.abs(d) >= Math.abs(was) * .2, n = Math.abs(d) + unit(s);
      return d > 0 ? T(big ? 'Got it. {n} higher than last time. That is a big change.' : 'Got it. {n} higher than last time.', { n }) : T(big ? 'Got it. {n} lower than last time. That is a big change.' : 'Got it. {n} lower than last time.', { n });
    }
    if (d && Math.abs(d) >= Math.abs(was) * .1) return d > 0 ? T('Good. {n} higher than last time.', { n: d + unit(s) }) : T('Good. {n} lower than last time.', { n: -d + unit(s) });
    return T('Good.');
  }

  // ---------- who is doing this ----------
  // Asked once per device, the first time it matters (App.who). Never guessed from who the job was meant for.
  const iam = () => { const p = App.who(); if (!C.me()) UI.guard(400); return p; };
  // One quiet line under the work: whose name goes on it, and a way to change it.
  function asLine(box) {
    const n = C.me(); box.innerHTML = n || S.settings().whoAsked ? `<p class="jb-as">${ic('user')}<span>${esc(n ? T('As {name}', { name: n }) : T('No name on this device'))}</span><button type="button" class="jb-link">${esc(T(n ? 'Change' : 'Add your name'))}</button></p>` : '';
    const b = box.querySelector('button'); if (b) b.onclick = async () => { await App.who({ ask: true }); if (box.isConnected) asLine(box); };
  }

  // ---------- quick words for what is wrong, picked from what the step is about ----------
  const DANGER = ['Smoke', 'Sparks', 'Burning smell', 'Ammonia smell', 'Gas smell', 'Alarm is on', 'Guard missing', 'Does not stop it', 'Brakes are weak', 'Hook is damaged'];
  const QUICK = [[/ammonia|nh3|refrigerant/i, ['Ammonia smell', 'Alarm is on', 'Dripping', 'Frost or oil spots']], [/fuel|gas\b.*(smell|leak)|flame|burner/i, ['Gas smell', 'Smoke', 'Dripping']],
    [/emergency stop|e-stop|pull cord|limit switch|auto reverse/i, ['Does not stop it', 'Damaged', 'Blocked']], [/brake|steering/i, ['Brakes are weak', 'Pulls to one side', 'Worn']], [/hook|rope|hoist|forks/i, ['Hook is damaged', 'Bent', 'Cracked', 'Worn']],
    [/guard|screen is on|overhead|bumper|cover/i, ['Guard missing', 'Guard loose', 'Guard damaged', 'Bolt missing']], [/leak|drip|seal|packing/i, ['Dripping', 'Steady leak', 'Puddle under it']], [/smell|burn/i, ['Burning smell', 'Smoke']],
    [/listen|noise|sound|hear/i, ['Grinding', 'Squealing', 'Knocking', 'Rattle']], [/shak|vibrat|wobble/i, ['Shaking', 'Loose bolts']], [/belt|chain|sprocket|pulley|sheave|align|line up/i, ['Loose', 'Worn', 'Cracked', 'Out of line']],
    [/oil|coolant|fluid|level|grease/i, ['Level is low', 'Dirty or milky', 'Leaking']], [/bolt|mount|feet|foot|support|anchor|loose|crack|rust/i, ['Loose bolts', 'Bolt missing', 'Cracked', 'Rusted']],
    [/wire|cable|terminal|electric|panel|battery|heat mark|connection/i, ['Sparks', 'Burning smell', 'Heat marks', 'Loose wire']], [/clean|filter|strainer|inlet|vent|drain|coil|fins|dust|dirt|screen/i, ['Plugged', 'Dirty', 'Damaged', 'Standing water']],
    [/light|lamp|display|fault|gauge|alarm/i, ['Alarm is on', 'Light is out', 'Fault on the screen']], [/door|dock|roller|track/i, ['Bent', 'Sticks', 'Broken']]];
  function quickFor(s) {
    const out = new Set(); QUICK.filter(q => q[0].test(s.text)).slice(0, 2).forEach(q => q[1].forEach(x => out.add(x))); if (out.size < 3) ['Worn', 'Loose', 'Broken', 'Missing'].forEach(x => out.add(x));
    const all = [...out], bad = all.filter(x => DANGER.includes(x)); return bad.concat(all.filter(x => !bad.includes(x))).slice(0, 7);
  }
  // The words tapped lead and the words typed follow: "Guard missing, by the gearbox". The job made from it is named by this.
  const told = s => (Array.isArray(s.words) ? s.words : []), typed = s => (told(s).length || s.said != null ? s.said || '' : s.note || '');
  const noteOf = (words, said) => [words.join(', '), said.trim()].filter(Boolean).join(', ').slice(0, 500);
  const WARN = '<path d="M12 4 2.8 19.5h18.4L12 4Z"/><path d="M12 10v4.5M12 17v.01"/>';
  const careLine = on => `<p class="rp-care"${on ? '' : ' hidden'}>${ic(WARN)}<span>${esc(T('If it feels unsafe, step away and tell someone in person first.'))}</span></p>`;

  // ---------- the band at the top ----------
  // What to know before starting: every line that applies, and the how-to note, in one fold. Open the first time, folded after that.
  const seenCare = k => !!(S.settings().careSeen || {})[k];
  function markCare(k) { if (!k || seenCare(k)) return; const o = Object.entries(S.settings().careSeen || {}).slice(-300); S.setSettings({ careSeen: Object.fromEntries(o.concat([[k, 1]])) }); }
  function safety(o) {
    const lines = [[o.lockout, 'lock', 'Lock it out and try the start button before you reach in.', 'Lock it out'], [o.qualified, 'bolt', 'Electrical work is for a qualified electrician.', 'Qualified electrician'], [o.certified, 'grad', 'Needs a certified specialist.', 'Certified specialist']].filter(x => x[0]), care = String(o.care || '').trim();
    if (!lines.length && !care) return ''; if (!care && lines.length === 1) return `<p class="jb-safe">${ic(lines[0][1])}<span>${esc(T(lines[0][2]))}</span></p>`;
    return `<details class="jb-safe jb-care" data-care="${esc(o.careKey || '')}"${seenCare(o.careKey) ? '' : ' open'}><summary>${ic(lines[0] ? lines[0][1] : 'list')}<span class="grow"><b>${esc(T('Before you start'))}</b><small>${esc(lines.map(x => T(x[3])).join(' · '))}</small></span>${ic('chev', 'chev')}</summary>
      ${lines.length ? `<ul>${lines.map(x => `<li>${ic(x[1])}<span>${esc(T(x[2]))}</span></li>`).join('')}</ul>` : ''}${care ? `<p>${esc(T(care))}</p>` : ''}</details>`;
  }
  const careOf = (w, pm) => ({ lockout: w.lockout, qualified: w.qualified, certified: w.certified || (pm && pm.certified), care: w.care || (pm && pm.care) || '', careKey: (pm && (pm.tpl || pm.id)) || w.id });
  function careWire(root) { const d = root.querySelector('.jb-care'); if (d) d.addEventListener('toggle', () => { if (!d.open) markCare(d.dataset.care); }); return d ? d.dataset.care : ''; }
  function band(o) {
    const m = o.machine;
    return `<header class="steel jb-band">
      <div class="jb-art" aria-hidden="true">${art(m)}</div>
      <div class="jb-top"><small>${esc(o.eyebrow)}</small><h1>${esc(o.title)}</h1>
        ${m ? `<a class="jb-mach" href="${App.link('machine', m.id)}"><i class="dot lv${lampOf(m).n}"></i><span>${esc(m.name)}</span>${ic('chev', 'chev')}</a>` : o.machineName ? `<span class="jb-mach off">${esc(o.machineName)}</span>` : ''}
        ${o.meta ? `<p>${esc(o.meta)}</p>` : ''}</div>
      ${safety(o)}
    </header>`;
  }
  // Two or three other ways out. When Ace is already offered on this screen, it is not offered twice.
  const others = noAce => `<div class="jb-tiles">
      <button type="button" data-act="wait">${ic('wait')}<span>${esc(T('Waiting on...'))}</span></button>
      ${noAce ? '' : `<button type="button" data-act="ace">${ic('ace')}<span>${esc(T("Get Ace's help"))}</span></button>`}
      ${window.AceHandoff && AceHandoff.sendJob ? `<button type="button" data-act="send">${ic('send')}<span>${esc(T('Pass it to someone'))}</span></button>` : ''}</div>`;
  const aceRow = w => { if (!window.AceAsk || !AceAsk.row || !w) return ''; if (w.down) return AceAsk.row({ job: w }, { tone: 'down' }); return (w.status === 'wait' && w.waitFor === 'Parts') || w.qualified || w.certified ? AceAsk.row({ job: w }, { tone: 'quiet' }) : ''; };
  function waitBar(w) {
    if (w.status !== 'wait') return ''; const x = WAITS.find(a => a[0] === w.waitFor);
    return `<div class="jb-wait">${ic(x ? x[2] : 'wait')}<div class="grow"><b>${esc(T(x ? x[1] : 'Waiting'))}</b>${w.waitFor === 'Ace' && !w.ace ? `<a href="${App.link('ace', w.id)}">${esc(T('Ask Ace now'))}</a>` : ''}</div><button type="button" class="btn btn-sm" data-act="unwait">${esc(T('Back to work'))}</button></div>`;
  }
  function waitSheet(start, done) {
    const sh = sheet(T('What is it waiting on?'), `<div class="jb-pick">${WAITS.map(a => `<button type="button" data-w="${esc(a[0])}">${ic(a[2])}<span>${esc(T(a[0]))}</span></button>`).join('')}</div>`);
    sh.querySelectorAll('[data-w]').forEach(b => { b.onclick = () => { UI.close(); done(b.dataset.w); }; });
  }

  // ---------- passing a job to someone: send the link, then write down who has it ----------
  // The app can't tell whether a message went out, so the record only says who it was passed on to.
  async function pass(id, after) {
    const sh = await AceHandoff.sendJob(id); if (!sh || !sh.isConnected) return; let used = false, asked = false;
    const ask = () => { if (asked || !C.job(id)) return; asked = true; whoHas(id, after); };
    sh.addEventListener('click', e => { const b = e.target.closest('[data-share],[data-sms],[data-mail],[data-copy],[data-qr]'); if (!b) return; used = true; if (!b.matches('[data-copy],[data-qr]')) setTimeout(() => { if (sh.isConnected) ask(); }, 900); });
    const o = new MutationObserver(() => { if (sh.isConnected) return; o.disconnect(); setTimeout(() => { if (used && !UI.isOpen()) ask(); }, 60); }); o.observe(document.body, { childList: true });
  }
  function whoHas(id, after) {
    const p = C.people().filter(n => n !== C.me()), sh = sheet(T('Who did you send it to?'), `${p.length ? `<div class="chips jb-tags">${p.slice(0, 10).map((n, i) => `<button type="button" class="chip" data-n="${i}">${esc(n)}</button>`).join('')}</div>` : ''}
      <form class="jb-say1 jb-whonew"><input maxlength="60" autocomplete="off" aria-label="${esc(T('Name'))}" placeholder="${esc(T(p.length ? 'Someone else' : 'Name'))}"><button class="btn btn-dark" type="submit">${esc(T('Save'))}</button></form><button type="button" class="btn btn-block" data-close>${esc(T('Nobody yet'))}</button>`);
    const fin = n => { n = C.addPerson(null, n); UI.close(); const w = C.job(id); if (!w || !n) return; C.updateJob(id, Object.assign({ who: n, passed: { to: n, by: C.me(), t: Date.now() } }, w.status === 'new' ? { status: 'open' } : {})); C.addNote(id, 'Passed on to ' + n); UI.toast(T('Passed on to {name}', { name: n })); if (after) after(); };
    sh.querySelectorAll('[data-n]').forEach(b => { b.onclick = () => fin(p[+b.dataset.n]); }); sh.querySelector('form').onsubmit = e => { e.preventDefault(); const i = sh.querySelector('input'); if (i.value.trim()) fin(i.value.trim()); else i.focus(); };
  }
  const saidT = t => { const x = /^Passed on to (.+)$/.exec(t); return x ? T('Passed on to {name}', { name: x[1] }) : T(t); };

  // =====================================================================================================
  // PM jobs: tap down the list, then finish
  // =====================================================================================================
  function stepHtml(s, cx) {
    const id = 'jbs' + s.id.replace(/\W/g, ''), prob = `<div class="jb-prob" hidden>${s.kind === 'reading' ? '' : `<b class="jb-what">${esc(T("What's wrong?"))}</b><div class="chips jb-words2" role="group" aria-label="${esc(T("What's wrong?"))}">${quickFor(s).map(x => `<button type="button" class="chip${DANGER.includes(x) ? ' hot' : ''}" data-word="${esc(x)}" aria-pressed="${told(s).includes(x)}">${esc(T(x))}</button>`).join('')}</div>`}${careLine(false)}
      <textarea rows="2" data-note aria-label="${esc(T('Say more, if you want'))}" placeholder="${esc(T(s.kind === 'reading' ? 'Anything else you noticed?' : 'Say more, if you want'))}">${esc(typed(s))}</textarea>
      <div class="row"><button type="button" class="btn btn-sm" data-sphoto>${ic('camera')}${esc(T('Add photo'))}</button><small class="grow">${esc(T('This goes on the job list when you finish.'))}</small></div><div data-spics>${pics(s.photos)}</div></div>`;
    if (s.kind === 'reading') {
      const last = lastValue(cx.machineId, cx.pmId, s, cx.notJob), hint = [last != null ? T('Last time {n}', { n: last + unit(s) }) : '', limitText(s)].filter(Boolean).join('. ');
      return `<li class="jb-step rd" data-step="${esc(s.id)}"><div class="jb-rd"><label for="${id}"><b>${esc(T(s.text))}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</label>
        <span class="jb-num"><input id="${id}" data-val inputmode="decimal" enterkeyhint="done" autocomplete="off" maxlength="12" value="${esc(s.value == null ? '' : s.value)}" placeholder="0">${s.unit ? `<i>${esc(T(s.unit))}</i>` : ''}</span></div>
        <div class="jb-say"><span aria-live="polite" data-say></span><button type="button" class="jb-link" data-skip>${esc(T("Can't read it"))}</button></div>${prob}</li>`;
    }
    const photo = s.kind === 'photo';
    return `<li class="jb-step${photo ? ' ph' : ''}" data-step="${esc(s.id)}"><div class="jb-row">
      <button type="button" class="jb-no" data-no aria-pressed="false" aria-label="${esc(T('Problem: {what}', { what: T(s.text) }))}">${ic(WARN)}<span>${esc(T('Problem'))}</span></button>
      <button type="button" class="jb-yes" data-yes aria-pressed="false"><b>${esc(T(s.text))}</b><i class="jb-key">${ic(photo ? 'camera' : 'check')}<em>${esc(T(photo ? 'Photo' : 'OK'))}</em></i></button></div>${photo ? `<div data-shot></div>` : ''}${prob}</li>`;
  }
  function paintStep(li, s, cx) {
    const bad = s.ok === false;
    li.classList.toggle('ok', s.ok === true && !s.skipped); li.classList.toggle('bad', bad); li.classList.toggle('skip', !!s.skipped);
    li.querySelector('.jb-prob').hidden = !bad; li.querySelector('.rp-care').hidden = !(bad && s.danger); li.querySelectorAll('[data-word]').forEach(b => b.setAttribute('aria-pressed', String(told(s).includes(b.dataset.word))));
    if (s.kind === 'reading') {
      const l = C.readingLevel(s); li.dataset.lv = l || 0; const last = lastValue(cx.machineId, cx.pmId, s, cx.notJob), i = li.querySelector('[data-val]'); if (i !== document.activeElement && num(i.value) !== String(s.value == null ? '' : s.value)) i.value = s.value == null ? '' : s.value;
      li.querySelector('[data-say]').textContent = s.skipped ? T('Skipped this time') : sayReading(s, last);
      const k = li.querySelector('[data-skip]'); k.hidden = !!(s.value !== '' && s.value != null); k.textContent = T(s.skipped ? 'Undo' : "Can't read it"); return;
    }
    li.querySelector('[data-yes]').setAttribute('aria-pressed', String(s.ok === true)); li.querySelector('[data-no]').setAttribute('aria-pressed', String(bad));
    const shot = li.querySelector('[data-shot]'); if (shot) { shot.innerHTML = s.ok === true && s.photos ? pics(s.photos) : ''; App.photos(shot); }
  }

  function drawPm(el, cx) {
    // The job is read fresh every time: another tab or phone may have changed it while this screen was open.
    const J = () => (cx.id ? C.job(cx.id) : null), steps = () => (J() || cx).steps || [], pm = cx.pmId ? C.pm(cx.pmId) : null, w0 = J() || pm;
    const gone = () => { const j = J(); if (!cx.id || (j && j.status !== 'done')) return false; UI.closeAll(); App.refresh(); UI.toast(T(j ? 'This was already finished somewhere else.' : 'This job was deleted somewhere else.')); return true; };
    const m = S.machine(cx.machineId), dueDay = cx.id ? w0.due : pm.next, late = dueDay ? C.diffDays(C.today(), dueDay) : 0, care = Object.assign({}, careOf(w0, pm)), look = () => ({ machineId: cx.machineId, pmId: cx.pmId, notJob: cx.id });
    const meta = [late > 0 ? App.lateText(late) : dueDay ? (late === 0 ? T('Due today') : T('Due {day}', { day: day(dueDay) })) : '', pm && pm.minutes ? T('About {n} min', { n: pm.minutes }) : '', w0.who ? T('For {name}', { name: w0.who }) : '', m && C.areaOf(m)].filter(Boolean).join(' · ');
    // first tap: make the job, and point the address at it without redrawing anything
    const start = () => {
      if (cx.id) return J(); const j = C.startPm(cx.pmId); cx.id = j.id; carried = location.hash;
      if (/^#pm-/.test(carried)) { try { history.replaceState(history.state, '', App.link('job', j.id)); } catch (e) {} }
      return j;
    };
    const step = id => steps().find(s => s.id === id), set = (id, patch, soft) => { start(); return setStep(cx.id, id, patch, soft); }, ace = () => aceRow(J()) || (window.AceAsk && AceAsk.row && pm && (pm.qualified || pm.certified) ? AceAsk.row({ pm }, { tone: 'quiet' }) : '');
    const offer = ace();
    el.innerHTML = `<div class="jb jb-pm">${App.backBtn('Work', '#work')}
      <div class="jb-cols"><div class="jb-side">${band(Object.assign({ machine: m, machineName: w0.machineName, eyebrow: pm ? T(C.everyLabel(pm.every)) : T('PM check'), title: T(w0.title), meta }, care))}<div data-wait role="status">${cx.id ? waitBar(w0) : ''}</div></div>
      <div class="jb-main">${(pm && pm.tpl) || (J() && J().tpl) ? window.AceWork.unchecked(true) : ''}<ol class="jb-steps">${steps().map(s => stepHtml(s, look())).join('')}</ol>
        ${steps().length ? `<button type="button" class="btn btn-block jb-all" data-act="allgood">${ic('check')}<span></span></button>` : `<p class="notice">${esc(T('No steps written for this one yet. Look it over, listen to it, then finish.'))}</p>`}
        <div data-offer>${offer}</div><div data-tiles>${others(!!offer)}</div><div data-as></div></div></div>
      <div class="jb-act"><div class="jb-lamps" aria-hidden="true">${steps().map(() => '<i></i>').join('')}</div><button type="button" class="btn btn-primary btn-block big" data-act="finish"><span>${esc(T('Finish check'))}</span><small></small></button></div></div>`;
    const root = el.firstElementChild, li = id => [...root.querySelectorAll('.jb-step')].find(x => x.dataset.step === id), careKey = careWire(root);
    const paint = () => {
      const st = steps(), lamps = root.querySelectorAll('.jb-lamps i'), left = st.filter(s => !C.stepAnswered(s)).length, plain = plainChecks(st).length;
      st.forEach((s, i) => { if (lamps[i]) lamps[i].className = s.ok === false ? (s.level === 3 ? 'warn' : 'bad') : s.skipped ? 'skip' : C.stepAnswered(s) ? 'ok' : ''; });
      root.querySelector('[data-act=finish] small').textContent = !st.length ? '' : left ? (left === 1 ? T('1 left') : T('{n} left', { n: left })) : T('All {n} done', { n: st.length });
      root.querySelector('.jb-act').classList.toggle('ready', !left);
      const a = root.querySelector('.jb-all'); if (a) { a.hidden = plain < 2; a.querySelector('span').textContent = plain === st.length ? T('All good') : T('The other {n} are all good', { n: plain }); }
    };
    // draw one step again; if the job changed elsewhere the whole list is painted, so the screen never argues with the record
    const show = id => { steps().forEach(s => { const r = li(s.id); if (r) paintStep(r, s, look()); }); paint(); return li(id); };
    show(); App.photos(root); asLine(root.querySelector('[data-as]')); keepInView(root);

    root.addEventListener('input', e => {
      const row = e.target.closest('.jb-step'); if (!row || gone()) return; const id = row.dataset.step, s = step(id);
      if (e.target.matches('[data-val]')) { const v = num(e.target.value); if (!cx.id && v === '') return; if (s.value === v) return; paintStep(row, set(id, { value: v, skipped: false }, true), look()); paint(); }
      else if (e.target.matches('[data-note]')) { const said = e.target.value.slice(0, 500); set(id, { said, note: noteOf(told(s), said) }, true); }
    });
    root.addEventListener('focusout', e => { if (e.target.matches('[data-val],[data-note]')) flush(); });
    root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-val]')) { e.preventDefault(); const all = [...root.querySelectorAll('[data-val]')], n = all[all.indexOf(e.target) + 1]; if (n && !n.value) n.focus(); else e.target.blur(); } });
    root.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.closest('[data-as]')) return; if (gone()) return; const row = b.closest('.jb-step'), id = row && row.dataset.step, s = id && step(id);
      if (b.dataset.pic) return seePhoto(b.dataset.pic);
      if (row) {
        const addPhoto = async () => { const key = await App.photo('pm'); if (!key) return null; const j = start(); if (!j || j.status === 'done') return null; C.updateJob(j.id, { photos: j.photos.concat(key) }); return key; };
        if ('word' in b.dataset) {
          const w = b.dataset.word, words = told(s).includes(w) ? told(s).filter(x => x !== w) : told(s).concat(w), own = pm && (pm.steps || []).find(x => x.id === id), said = typed(s);
          set(id, { words, said, note: noteOf(words, said), danger: !!(own && own.danger) || words.some(x => DANGER.includes(x)) }); buzz(8);
        } else if ('yes' in b.dataset) {
          if (s.kind === 'photo' && s.ok !== true) { const key = await addPhoto(); if (!key) return; set(id, { ok: true, photos: (step(id).photos || []).concat(key), skipped: false }); }
          else set(id, { ok: s.ok === true ? null : true, skipped: false });
          buzz(12); markCare(careKey);
        } else if ('no' in b.dataset) { const on = s.ok !== false; set(id, { ok: on ? false : null, skipped: false }); buzz(on ? [10, 40, 10] : 8); markCare(careKey); show(id); if (on && row.scrollIntoView) row.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
        else if ('skip' in b.dataset) set(id, { skipped: !s.skipped });
        else if ('sphoto' in b.dataset) { const key = await addPhoto(); if (!key) return; const x = set(id, { photos: (step(id).photos || []).concat(key) }), box = row.querySelector('[data-spics]'); box.innerHTML = pics(x.photos); App.photos(box); return; }
        show(id); return;
      }
      const act = b.dataset.act;
      if (act === 'allgood') {
        plainChecks(steps()).forEach((x, i) => { const s2 = set(x.id, { ok: true }), r = li(x.id); r.style.setProperty('--d', Math.min(i, 10) * 70 + 'ms'); paintStep(r, s2, look()); setTimeout(() => r.style.removeProperty('--d'), 1200); });
        buzz(20); markCare(careKey); paint(); const next = steps().find(x => !C.stepAnswered(x)), r = next && li(next.id); if (r && r.scrollIntoView) r.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else if (act === 'finish') finish();
      else if (act) common(act, start, () => { const w = J(), o = ace(); root.querySelector('[data-wait]').innerHTML = waitBar(w); root.querySelector('[data-offer]').innerHTML = o; root.querySelector('[data-tiles]').innerHTML = others(!!o); });
    });
    function finish() {
      const left = steps().filter(s => !C.stepAnswered(s));
      if (!left.length) return close();
      const sh = sheet(left.length === 1 ? T('1 step left') : T('{n} steps left', { n: left.length }), `<ul class="jb-left">${left.slice(0, 5).map(s => `<li>${esc(T(s.text))}</li>`).join('')}</ul>
        <button type="button" class="btn btn-primary btn-block big" data-goto>${esc(T('Take me there'))}</button><button type="button" class="btn btn-block jb-second" data-anyway>${esc(T('Finish without them'))}</button>`);
      sh.querySelector('[data-goto]').onclick = () => { UI.close(); const r = li(left[0].id); if (r.scrollIntoView) r.scrollIntoView({ block: 'center', behavior: 'smooth' }); const f = r.querySelector('[data-val],[data-yes]'); try { f.focus({ preventScroll: true }); } catch (e) {} };
      sh.querySelector('[data-anyway]').onclick = () => { UI.close(); if (gone()) return; steps().filter(s => !C.stepAnswered(s)).forEach(s => set(s.id, { skipped: true })); close(); };
    }
    let closing = false;
    async function close() {
      if (closing) return; closing = true;
      try {
        await iam(); if (!root.isConnected || gone()) return; flush();
        const j = start(), was = m ? lampOf(m).n : 0, prevLast = pm ? pm.last : null, r = C.closeJob(j.id, { by: C.me() }); if (!r) return;
        const res = { id: j.id, followUp: r.followUp && r.followUp.id, next: r.next, was, prevLast };
        if (S.saveError) { takeBack(res); App.refresh(); return full(); }
        if (r.followUp) { const keys = C.badSteps(j).flatMap(s => s.photos || []); if (keys.length) C.updateJob(r.followUp.id, { photos: [...new Set((r.followUp.photos || []).concat(keys))] }); }
        const l = el.parentElement && el.parentElement.querySelector('.pmx-link'); if (l) l.remove();   // the PM page's link has no business under the stamp
        win(el, res);
      } finally { closing = false; }
    }
  }
  // Typing shows at once and is written once per pause, so a big plant does not lag on every letter.
  const setStep = (jobId, stepId, patch, soft) => (soft && C.touchLater ? C.touchLater(jobId, patch, stepId) : C.setStep(jobId, stepId, patch));
  const flush = () => { if (C.flush) C.flush(); };
  // With the keyboard up, keep the box being typed in clear of the button bar.
  function keepInView(root) {
    const see = () => { const a = document.activeElement; if (root.isConnected && a && root.contains(a) && a.matches('input,textarea') && a.scrollIntoView) a.scrollIntoView({ block: 'center' }); else if (!root.isConnected && window.visualViewport) visualViewport.removeEventListener('resize', see); };
    if (window.visualViewport) visualViewport.addEventListener('resize', see);
  }
  function common(act, start, redraw) {
    if (act === 'wait') { waitSheet(start, v => { const j = start(); C.waitJob(j.id, v); redraw(); if (window.scrollTo) window.scrollTo({ top: 0, behavior: 'smooth' }); }); }
    else if (act === 'unwait') { C.updateJob(start().id, { status: 'open', waitFor: '' }); redraw(); }
    else if (act === 'ace') App.go('ace', start().id);
    else if (act === 'send' && window.AceHandoff) pass(start().id, () => App.refresh());
  }

  // =====================================================================================================
  // Repairs
  // =====================================================================================================
  function noteList(w, first) {
    const n = w.notes.filter(x => !first || x.t !== first.t || x.text !== first.text); if (!n.length) return '';
    return `<ul class="jb-thread">${n.map(x => `<li><p>${esc(saidT(x.text))}</p><small>${esc([x.who, when(x.t)].filter(Boolean).join(' · '))}</small></li>`).join('')}</ul>`;
  }
  const detailLine = w => [w.who ? T('For {name}', { name: w.who }) : T('For anyone'), T(C.PRIO[w.prio].label), w.due ? T('Due {day}', { day: day(w.due) }) : T('No due date')].join(' · ');
  function drawRepair(el, w0) {
    const id = w0.id, J = () => C.job(id), m = w0.machineId && S.machine(w0.machineId), first = w0.notes[0] && w0.notes[0].t - w0.created < 6e4 ? w0.notes[0] : null, late = w0.due ? C.diffDays(C.today(), w0.due) : 0, note = App.draft('note-' + id);
    const gone = () => { const j = J(); if (j && j.status !== 'done') return false; UI.closeAll(); App.refresh(); UI.toast(T(j ? 'This was already finished somewhere else.' : 'This job was deleted somewhere else.')); return true; };
    const reported = w0.from && !w0.by ? '' : [w0.by ? T('Reported by {name}', { name: w0.by }) : '', when(w0.created)].filter(Boolean).join(' · '), said = w0.from || first, cond = m ? C.lookAt(m) : { n: 0 }, about = C.linkFinding && w0.kind === 'fix' && !w0.from && C.needsLook(cond) && cond.text;
    const offer = aceRow(w0);
    el.innerHTML = `<div class="jb jb-fix">${App.backBtn('Work', '#work')}
      <div class="jb-cols"><div class="jb-side">${band(Object.assign({ machine: m, machineName: w0.machineName, eyebrow: T('Job {n}', { n: w0.no }), title: T(w0.title), meta: [late > 0 ? App.lateText(late) : '', m && C.areaOf(m), w0.who ? T('For {name}', { name: w0.who }) : '', said ? '' : reported].filter(Boolean).join(' · ') }, careOf(w0, null)))}
        <div data-wait role="status">${waitBar(w0)}</div>
        ${w0.status === 'new' ? `<div class="jb-new"><b>${esc(T('New request'))}</b><div class="row"><button type="button" class="btn grow" data-act="accept">${ic('check')}${esc(T('Accept it'))}</button><button type="button" class="btn" data-act="drop">${esc(T('Not needed'))}</button></div></div>` : ''}</div>
      <div class="jb-main">
        ${said ? `<section class="jb-said">${w0.from ? `<div class="jb-find">${lv({ n: w0.from.level, early: w0.from.early })}<small>${esc([T(S.TOOL_NAMES[w0.from.tool] || ''), when(w0.from.t)].filter(Boolean).join(' · '))}</small></div>${w0.from.text ? `<p class="jb-words">${esc(T(w0.from.text))}</p>` : ''}` : ''}
          ${first ? `<p class="jb-words">${esc(T(first.text))}</p>` : ''}${reported ? `<small>${esc(reported)}</small>` : ''}</section>` : ''}
        <div class="rp-stop jb-run"><b id="jbRun">${esc(T('Is it running?'))}</b><div role="group" aria-labelledby="jbRun"><button type="button" data-act="run">${esc(T('Running'))}</button><button type="button" data-act="down">${esc(T('Down'))}</button></div></div>
        <div data-offer>${offer}</div>
        ${about ? `<section class="jb-said jb-about"><div class="jb-find">${lv(cond)}<small>${esc(when(cond.t))}</small></div><p>${esc(short(T(cond.text), 130))}</p><button type="button" class="btn btn-block" data-act="link">${ic('check')}${esc(T('This job takes care of it too'))}</button></section>` : ''}
        <section class="jb-notes"><h2>${esc(T('Notes and photos'))}</h2><div data-pics>${pics(w0.photos)}</div><div data-thread>${noteList(w0, first)}</div>
          <form class="jb-say1"><button type="button" class="btn jb-cam" data-act="photo" aria-label="${esc(T('Add photo'))}">${ic('camera')}</button><input data-newnote maxlength="2000" enterkeyhint="send" autocomplete="off" aria-label="${esc(T('Add a note'))}" placeholder="${esc(T('Add a note'))}" value="${esc((note.get() || {}).text || '')}"><button class="btn btn-dark" type="submit">${esc(T('Add'))}</button></form></section>
        <details class="jb-more"><summary><span class="grow"><b>${esc(T('Details'))}</b><small data-dl>${esc(detailLine(w0))}</small></span>${ic('chev', 'chev')}</summary><div class="jb-dt"></div></details>
        <div data-tiles>${others(!!offer)}</div><div data-as></div></div></div>
      <div class="jb-act"><button type="button" class="btn btn-primary btn-block big" data-act="done">${ic('check')}<span>${esc(T("Done, it's fixed"))}</span></button></div></div>`;
    const root = el.firstElementChild, dt = root.querySelector('.jb-dt'); App.photos(root); asLine(root.querySelector('[data-as]')); careWire(root); keepInView(root);
    const redraw = () => {
      const w = J(), o = aceRow(w); root.querySelector('[data-act=run]').setAttribute('aria-pressed', String(!w.down)); root.querySelector('[data-act=down]').setAttribute('aria-pressed', String(!!w.down));
      root.querySelector('[data-wait]').innerHTML = waitBar(w); root.querySelector('[data-offer]').innerHTML = o; root.querySelector('[data-tiles]').innerHTML = others(!!o); const nw = root.querySelector('.jb-new'); if (nw && w.status !== 'new') nw.remove();
      if (m) { root.querySelector('.jb-art').innerHTML = art(m); root.querySelector('.jb-mach .dot').className = 'dot lv' + lampOf(m).n; }
    };
    const redrawPics = () => { const p = root.querySelector('[data-pics]'); p.innerHTML = pics(J().photos); App.photos(p); };
    // Working on a request accepts it. Nobody has to press a second button for that.
    const touched = () => { const w = J(), p = {}; if (!w.started) p.started = Date.now(); if (w.status === 'new') p.status = 'open'; if (Object.keys(p).length) C.updateJob(id, p); redraw(); };
    redraw(); root.querySelector('.jb-more').addEventListener('toggle', e => { if (e.target.open && !dt.firstChild) details(dt, id, () => { root.querySelector('[data-dl]').textContent = detailLine(J()); redraw(); }); });
    root.querySelector('[data-newnote]').oninput = e => { if (e.target.value) note.set({ text: e.target.value }); else note.clear(); };
    const addTyped = async () => {
      const i = root.querySelector('[data-newnote]'), text = i.value.trim(); if (!text) return false; await iam(); if (!root.isConnected || gone()) return false;
      const n = C.addNote(id, text); if (!n) return false; if (S.saveError) { const w = J(); w.notes = w.notes.filter(x => x !== n); full(); return false; }
      i.value = ''; note.clear(); touched(); root.querySelector('[data-thread]').innerHTML = noteList(J(), first); return true;
    };
    root.querySelector('.jb-say1').onsubmit = async e => { e.preventDefault(); const i = root.querySelector('[data-newnote]'); if (!i.value.trim()) return i.focus(); await addTyped(); };
    root.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.closest('[data-as]')) return; const act = b.dataset.act;
      if (b.dataset.pic) return seePhoto(b.dataset.pic, () => { const w = J(); if (!w) return; C.updateJob(id, { photos: w.photos.filter(k => k !== b.dataset.pic) }); S.blobs.del(b.dataset.pic).catch(() => {}); redrawPics(); });
      if (!act || gone()) return;
      if (act === 'photo') { const key = await App.photo('job'), w = J(); if (key && w) { C.updateJob(id, { photos: w.photos.concat(key) }); if (root.isConnected) { touched(); redrawPics(); } } }
      else if (act === 'down' || act === 'run') { C.updateJob(id, { down: act === 'down' }); buzz(12); redraw(); }
      else if (act === 'link') { C.linkFinding(id); App.refresh(); }
      else if (act === 'accept') { await iam(); if (!root.isConnected || gone()) return; C.updateJob(id, { status: 'open' }); redraw(); UI.toast(T('Job {n} is ready to do', { n: J().no })); }
      else if (act === 'drop') notNeeded(id);
      else if (act === 'done') { if (root.querySelector('[data-newnote]').value.trim() && !await addTyped()) return; closeSheet(id, el); }
      else common(act, J, redraw);
    });
  }
  // A request nobody will work on: it stays on record with the reason, and never counts as a repair.
  const NOT = ['Already fixed', 'Same as another job', 'Working as it should', 'Not our job'];
  function notNeeded(id) {
    const sh = sheet(T('Why is it not needed?'), `<p>${esc(T('The reason stays with the request.'))}</p><div class="jb-why">${NOT.map(x => `<button type="button" class="btn btn-block" data-r="${esc(x)}">${esc(T(x))}</button>`).join('')}</div>
      <form class="jb-say1 jb-whonew"><input maxlength="200" autocomplete="off" aria-label="${esc(T('Something else'))}" placeholder="${esc(T('Something else'))}"><button class="btn btn-dark" type="submit">${esc(T('Save'))}</button></form>`);
    const fin = async why => { await iam(); UI.closeAll(); C.declineJob(id, why); App.draft('note-' + id).clear(); App.refresh(); UI.toast(T('Closed as not needed')); };
    sh.querySelectorAll('[data-r]').forEach(b => { b.onclick = () => fin(b.dataset.r); }); sh.querySelector('form').onsubmit = e => { e.preventDefault(); const i = sh.querySelector('input'); if (i.value.trim()) fin(i.value.trim()); else i.focus(); };
  }
  // rarely changed things, drawn only when opened
  function details(box, id, changed) {
    const J = () => C.job(id) || {};
    const chips = (name, list, cur) => `<div class="chips" data-set="${name}">${list.map(([v, l]) => `<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="${String(v) === String(cur)}">${esc(l)}</button>`).join('')}</div>`;
    const save = p => { if (!C.job(id)) return App.refresh(); C.updateJob(id, p); changed(); };
    const draw = () => {
      const w = J();
      box.innerHTML = `<div class="field"><span class="label">${esc(T('Who is it for?'))}</span>${chips('who', [['', T('Anyone')]].concat([...new Set(C.people().concat(w.who || []))].filter(Boolean).map(n => [n, n]), [['+', T('Add a name')]]), w.who || '')}</div>
        <div class="field"><span class="label">${esc(T('How soon?'))}</span>${chips('prio', [1, 2, 3].map(n => [n, T(C.PRIO[n].label)]), w.prio)}</div>
        <div class="field"><label for="jbDue">${esc(T('Due date'))}</label><input id="jbDue" type="date" value="${esc(w.due || '')}"></div>
        <div class="field"><span class="label">${esc(T('Parts used'))}</span><div data-parts></div></div>
        <div class="field"><label for="jbTitle">${esc(T('Job name'))}</label><input id="jbTitle" maxlength="140" value="${esc(w.title)}"></div>
        <button type="button" class="btn btn-ghost btn-sm" data-del>${ic('trash')}${esc(T('Delete this job'))}</button>`;
      box.querySelector('[data-set=who]').onclick = async e => { const b = e.target.closest('[data-v]'); if (!b) return; let v = b.dataset.v; if (v === '+') { v = await UI.prompt(T('Add a name'), T('Name'), ''); if (!v || !v.trim()) return; v = C.addPerson(null, v); } save({ who: v }); draw(); };
      box.querySelector('[data-set=prio]').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { save({ prio: Number(b.dataset.v) }); draw(); } };
      box.querySelector('#jbDue').onchange = e => save({ due: C.isYmd(e.target.value) ? e.target.value : '' });
      box.querySelector('#jbTitle').onchange = e => { const v = e.target.value.trim(); if (v) { save({ title: v }); const h = document.querySelector('.jb-band h1'); if (h) h.textContent = v; } };
      partsPicker(box.querySelector('[data-parts]'), w, null, p => save({ parts: p }));
      box.querySelector('[data-del]').onclick = async () => { if (await UI.confirm(T('Delete this job?'), T('Job {n} will be deleted.', { n: w.no }), T('Delete it'))) { C.removeJob(w.id); App.go('work', null, true); } };
    }; draw();
  }
  // Parts this machine takes, one tap each. Anything else can be typed. set() gets [{partId, name, qty}].
  function partsPicker(box, w, start, set) {
    const used = (start || w.parts || []).map(p => Object.assign({}, p)), known = w.machineId ? C.partsFor(w.machineId) : [], all = C.parts((C.siteOfJob(w.id) || {}).id), lid = 'jbp' + w.id.replace(/\W/g, '');
    const draw = () => {
      const rows = known.map(p => ({ id: p.id, name: p.name, sub: [p.bin, p.qty != null ? T('{n} on the shelf', { n: p.qty }) : ''].filter(Boolean).join(' · ') })).concat(used.filter(u => !known.some(p => p.id === u.partId)).map(u => ({ id: u.partId, name: u.name, sub: '' })));
      box.innerHTML = `${rows.length ? `<ul class="jb-parts">${rows.map((r, i) => { const u = used.find(x => (r.id ? x.partId === r.id : x.name === r.name)), n = u ? u.qty : 0; return `<li class="${n ? 'on' : ''}"><span class="grow" data-row="${i}"><b>${esc(r.name)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span>${n ? `<button type="button" data-less="${i}" aria-label="${esc(T('One less'))}">${ic('<path d="M6 12h12"/>')}</button><output>${n}</output>` : ''}<button type="button" data-more="${i}" aria-label="${esc(T('Used one: {name}', { name: r.name }))}">${ic('plus')}</button></li>`; }).join('')}</ul>` : ''}
        <div class="jb-say1"><input data-pname list="${lid}" maxlength="120" autocomplete="off" aria-label="${esc(T('Part name'))}" placeholder="${esc(T(rows.length ? 'Another part' : 'Part name'))}"><datalist id="${lid}">${all.map(p => `<option value="${esc(p.name)}"></option>`).join('')}</datalist><button type="button" class="btn" data-padd>${esc(T('Add'))}</button></div>`;
      const bump = (r, d) => { let u = used.find(x => (r.id ? x.partId === r.id : x.name === r.name)); if (!u) used.push(u = { partId: r.id || null, name: r.name, qty: 0 }); u.qty += d; if (u.qty < 1) used.splice(used.indexOf(u), 1); set(used.map(x => Object.assign({}, x))); draw(); };
      box.querySelectorAll('[data-more]').forEach(b => { b.onclick = () => { const i = b.dataset.more; bump(rows[i], 1); box.querySelector(`[data-more="${i}"]`).focus(); }; }); box.querySelectorAll('[data-less]').forEach(b => { b.onclick = () => bump(rows[b.dataset.less], -1); });
      box.querySelectorAll('[data-row]').forEach(b => { b.onclick = () => { if (!b.closest('.on')) bump(rows[b.dataset.row], 1); }; });   // gloves: the name takes the first one too, the plus counts on
      const i = box.querySelector('[data-pname]'), add = () => { const v = i.value.trim(); if (!v) return i.focus(); const p = all.find(x => x.name.toLowerCase() === v.toLowerCase()); bump({ id: p ? p.id : null, name: p ? p.name : v }, 1); };
      box.querySelector('[data-padd]').onclick = add; i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
      box._typed = () => { if (i.value.trim()) add(); };   // a name typed but not added still counts
    }; draw();
  }

  // ---------- close-out: one sheet, nothing required ----------
  // What was tapped and typed is kept until the job is closed: a reload, a stray tap outside or the phone's Back loses nothing.
  function closeSheet(id, el) {
    const w = C.job(id); if (!w || w.status === 'done') return null; const m = w.machineId && S.machine(w.machineId), cond = m ? C.lookAt(m) : { n: 0 }, draft = App.draft('close-' + id), had = draft.get() || null, o = had || {};
    const ask = w.kind === 'fix' && !w.from && C.needsLook(cond), st = { tags: new Set(o.tags || w.tags || []), minutes: o.minutes || null, parts: o.parts || null, clears: o.clears || null, fix: o.fix != null ? o.fix : w.fix || '' };
    const keep = () => draft.set({ tags: [...st.tags], minutes: st.minutes, parts: st.parts, clears: st.clears, fix: st.fix, t: Date.now() }), showParts = () => st.tags.has('Replaced a part') || !!(st.parts || w.parts || []).length;
    const sh = sheet(T('What did you do?'), `${had ? `<p class="jb-again">${esc(T('Picked up where you left off.'))}</p>` : ''}<div class="chips jb-tags" data-tags>${TAGS.map(t => `<button type="button" class="chip" data-t="${esc(t)}" aria-pressed="${st.tags.has(t)}">${esc(T(t))}</button>`).join('')}</div>
      <div data-pbox ${showParts() ? '' : 'hidden'}><b class="jb-lab">${esc(T('Which part?'))}</b><div data-parts></div></div>
      <div class="jb-q"><input data-fix maxlength="2000" autocomplete="off" enterkeyhint="done" aria-label="${esc(T('A few words about the fix'))}" placeholder="${esc(T('A few words, if it helps next time'))}" value="${esc(st.fix)}"><small class="hint">${esc(T('Tap the mic on your keyboard to talk instead of type.'))}</small></div>
      <div class="jb-q"><b class="jb-lab">${esc(T('How long did it take?'))}</b><div class="chips jb-min" data-min>${MINUTES.map(([n, l]) => `<button type="button" class="chip" data-m="${n}" aria-pressed="${String(n) === String(st.minutes)}">${esc(T(l))}</button>`).join('')}</div></div>
      ${ask ? `<div class="jb-q jb-also"><b>${esc(T('Did this also take care of this?'))}</b><p>${lv(cond.n)} ${esc(short(T(cond.text), 130))}</p><div class="grid2" data-clears><button type="button" class="chip" data-c="1" aria-pressed="${st.clears === '1'}">${esc(T('Yes, that too'))}</button><button type="button" class="chip" data-c="0" aria-pressed="${st.clears === '0'}">${esc(T('No, still there'))}</button></div></div>` : ''}
      <div data-whobox></div><div class="jb-foot"><button type="button" class="btn btn-primary btn-block big" data-close-job>${ic('check')}${esc(T('Close job'))}</button></div>`);
    const x = sh.querySelector('[data-close]'); x.innerHTML = ic('x'); x.setAttribute('aria-label', T('Back to the job'));
    const pick = (box, attr, fn) => { const b = sh.querySelector(box); if (b) b.addEventListener('click', e => { const t = e.target.closest('button'); if (t && t.dataset[attr] != null) { fn(t.dataset[attr], t); keep(); buzz(8); } }); };
    const radio = (box, attr, v) => sh.querySelectorAll(box + ' button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset[attr] === v)));
    const pbox = sh.querySelector('[data-parts]');
    pick('[data-tags]', 't', (v, b) => { if (st.tags.has(v)) st.tags.delete(v); else st.tags.add(v); b.setAttribute('aria-pressed', String(st.tags.has(v))); if (v === 'Replaced a part') sh.querySelector('[data-pbox]').hidden = !st.tags.has(v); });
    pick('[data-min]', 'm', v => { st.minutes = st.minutes === v ? null : v; radio('[data-min]', 'm', st.minutes); });
    pick('[data-clears]', 'c', v => { st.clears = v; radio('[data-clears]', 'c', v); });
    sh.querySelector('[data-fix]').oninput = e => { st.fix = e.target.value; keep(); };
    partsPicker(pbox, w, st.parts, p => { st.parts = p; keep(); }); asLine(sh.querySelector('[data-whobox]'));
    let closing = false;
    sh.querySelector('[data-close-job]').onclick = async () => {
      if (closing) return; closing = true;
      if (!sh.querySelector('[data-pbox]').hidden) pbox._typed(); else st.parts = [];
      await iam(); if (!sh.isConnected) return; const now = C.job(id), was = m ? lampOf(m).n : cond.n; UI.closeAll();
      if (!now || now.status === 'done') { App.refresh(); return UI.toast(T(now ? 'This was already finished somewhere else.' : 'This job was deleted somewhere else.')); }
      const clears = ask && st.clears === '1', linked = clears && C.linkFinding ? { prio: now.prio } : null; if (linked) C.linkFinding(id);
      const r = C.closeJob(id, { fix: st.fix.trim(), tags: [...st.tags], minutes: st.minutes, parts: st.parts || now.parts, by: C.me(), clears }); if (!r) return;
      const res = { id, was, next: null, linked }; if (S.saveError) { takeBack(res); App.refresh(); return full(); }
      draft.clear(); const view = el && el.isConnected ? el : null; if (view) win(view, res); else { closed = res; App.go('job', id); }
    };
    return sh;
  }

  // =====================================================================================================
  // The moment it is done
  // =====================================================================================================
  function win(el, r) {
    closed = r; const w = C.job(r.id), m = w.machineId && S.machine(w.machineId), fu = r.followUp && C.job(r.followUp), now = m ? lampOf(m) : { n: 0 }, pm = w.kind === 'pm', drawn = Date.now();
    // green when nothing is left to do about this machine; otherwise the lamp shows what is still open
    const lampTo = fu ? now.n : now.n >= 3 ? now.n : 1, urgent = fu && fu.prio === 1, todo = C.todo(), next = (urgent && todo.find(x => x.job && x.job.id === fu.id)) || todo.find(x => x.status !== 'wait' && !(x.job && x.job.id === w.id) && !(fu && x.job && x.job.id === fu.id));
    const site = C.siteOfJob(w.id), low = (w.parts || []).map(u => u.partId && C.part(u.partId)).filter(p => p && p.qty != null && p.min != null && p.qty <= p.min), rep = !pm && m && C.repeats(site.id).find(x => x.machine.id === m.id);
    const today = C.jobs(site.id).filter(x => x.status === 'done' && !x.declined && C.ymd(x.done) === C.today()).length, lines = [], back = window.AceHandoff && AceHandoff.cameIn && AceHandoff.cameIn(w.id), from = back && w.via && w.via.from, found = pm ? C.badSteps(w).length : 0;
    if (w.lockout) lines.push(`<p class="jb-line">${ic('lock')}<span>${esc(T('Guards on, tools out, people clear, then take your lock off.'))}</span></p>`);
    if (r.next) lines.push(`<p class="jb-nextdate"><small>${esc(T('Next time'))}</small><b>${esc(day(r.next, true))}</b></p>`);
    if (fu) lines.push(`<a class="jb-fu" href="${App.link('job', fu.id)}"><span class="jb-no2">${esc(T('Job {n}', { n: fu.no }))}</span><span class="grow"><b>${esc(T(fu.title))}</b><small>${esc(T('On the list for what you found'))}</small></span>${ic('chev', 'chev')}</a>`);
    if (!pm && now.n < 3 && m && (w.from || r.was >= 3)) lines.push(`<p class="jb-line">${ic('gauge')}<span>${esc(T('Take a new reading once it has run a while, to see that it worked.'))}</span></p>`);
    if (!pm && now.n >= 3) lines.push(`<p class="jb-line">${lv(now)}<span>${esc(now.key === 'down' ? T('Another job still has it marked down.') : short(T(now.text), 90))}</span></p>`);
    low.forEach(p => lines.push(`<p class="jb-line">${ic('parts')}<span>${esc(T('{part}: {n} left. Time to order.', { part: p.name, n: p.qty }))} <a href="${App.link('parts', 'low')}">${esc(T('Order list'))}</a></span></p>`));
    const helpId = fu ? fu.id : rep ? w.id : ''; if (helpId) lines.push(`<p class="jb-line">${ic('ace')}<span>${esc(fu ? T('Want a second look at it?') : T('{n} repairs here in 90 days.', { n: rep.n }))} <a href="${App.link('ace', helpId)}">${esc(fu ? T('Ask Ace') : T('Have Ace find out why'))}</a></span></p>`);
    const nextHref = next ? (next.job ? App.link('job', next.job.id) : App.link('pm', next.pm.id)) : '#today';
    el.innerHTML = `<div class="jb jb-win${lampTo >= 3 ? ' still' : ''}${lines.length > 2 ? ' tight' : ''}"><section class="steel">
        <div class="jb-stage" aria-hidden="true"><div class="a">${art(m, r.was, 260)}</div><div class="b">${art(m, lampTo, 260)}</div></div>
        <div class="jb-stamp" aria-hidden="true"><b>${esc(T(pm ? 'Done' : 'Fixed'))}</b><small>${esc([w.doneBy, day(w.done)].filter(Boolean).join(' · '))}</small></div>
        <h1>${pm ? `<span class="sr-only">${esc(T('Done'))}: </span>${esc(T(w.title))}` : esc(T('Job {n} is closed', { n: w.no }))}</h1><p>${esc([w.machineName, found ? (found === 1 ? T('1 thing found') : T('{n} things found', { n: found })) : '', today > 1 ? T('{n} done today', { n: today }) : ''].filter(Boolean).join(' · '))}</p></section>
      <div class="jb-after">${lines.join('')}</div>
      <div class="jb-act">${back ? `<button type="button" class="btn btn-primary btn-block big" data-back>${ic('send')}<span>${esc(from ? T('Send it back to {name}', { name: from }) : T('Send it back'))}</span></button>` : `<a class="btn btn-primary btn-block big" href="${nextHref}" data-next>${next ? `<span>${esc(T('Next job'))}</span><small>${esc(T(next.title))}</small>` : `<span>${esc(T('All caught up'))}</span><small>${esc(T('Back to today'))}</small>`}</a>`}
        <div class="row">${back ? `<a class="btn grow" href="${nextHref}">${esc(next ? T('Next job') : T('Back to today'))}</a>` : m ? `<a class="btn grow" href="${App.link('machine', m.id)}">${ic('clock')}${esc(T('Machine history'))}</a>` : ''}<button type="button" class="btn${m || back ? '' : ' grow'}" data-undo>${esc(T('Undo'))}</button></div></div></div>`;
    UI.guard(600); el.querySelector('[data-undo]').onclick = () => { if (Date.now() - drawn > 600) undo(r, el); };   // the second half of a double tap on Finish must not open it again
    const b = el.querySelector('[data-back]'); if (b) b.onclick = () => AceHandoff.sendBack(w.id);
    if (window.scrollTo) window.scrollTo(0, 0); const h = el.querySelector('h1'); h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch (e) {} buzz([18, 60, 34]);
  }
  // Put everything back the way it was before the job was closed. A follow-up goes too, but only if closing made it and nobody touched it.
  function takeBack(r) {
    const fu = r.followUp && C.job(r.followUp), w = C.job(r.id);
    if (fu && fu.status !== 'done' && fu.created >= w.done && !fu.started && !fu.who && !fu.notes.length) { const m = S.machine(fu.machineId); if (m) m.log = m.log.filter(e => !(e.data && e.data.wo === fu.id)); C.removeJob(fu.id); }
    C.reopenJob(r.id); if (r.linked) C.updateJob(r.id, { from: null, prio: r.linked.prio }); closed = null; return C.job(r.id);
  }
  function undo(r, el) {
    const w = takeBack(r); if (location.hash === App.link('job', r.id)) App.refresh(); else drawJob(el, r.id); UI.toast(T('Job {n} is open again', { n: w.no }));
  }

  // a finished job, as a record
  function drawRecord(el, w) {
    const m = w.machineId && S.machine(w.machineId), pm = w.kind === 'pm', no = !!w.declined, why = no ? w.why || (typeof w.declined === 'string' ? w.declined : '') || w.fix : '', back = !no && window.AceHandoff && AceHandoff.cameIn && AceHandoff.cameIn(w.id), result = s => (s.kind === 'reading' && s.value !== '' && s.value != null ? s.value + unit(s) : s.skipped ? T('Skipped') : s.ok === false ? T('Problem') : s.ok ? T('OK') : T('Not answered'));
    el.innerHTML = `<div class="jb jb-rec">${App.backBtn('Work', '#work')}<div class="jb-cols"><div class="jb-side">${band({ machine: m, machineName: w.machineName, eyebrow: T('Job {n}', { n: w.no }), title: T(w.title), meta: m ? C.areaOf(m) : '' })}
        <div class="jb-closed">${no ? '' : `<span class="jb-stamp sm" aria-hidden="true"><b>${esc(T(pm ? 'Done' : 'Fixed'))}</b></span>`}<div><b>${esc(no ? T('Closed as not needed') : w.doneBy ? T('Closed by {name}', { name: w.doneBy }) : T('Closed'))}</b><small>${esc([no ? w.doneBy : '', day(w.done, true), clock(w.done), w.minutes ? minText(w.minutes) : ''].filter(Boolean).join(' · '))}</small></div></div></div>
      <div class="jb-main">${why ? `<section class="jb-said"><h2>${esc(T('Why it was not needed'))}</h2><p class="jb-words">${esc(T(why))}</p></section>` : ''}${no ? '' : w.fix || (w.tags || []).length || (w.parts || []).length ? `<section class="jb-said"><h2>${esc(T('What was done'))}</h2>${w.fix ? `<p class="jb-words">${esc(T(w.fix))}</p>` : ''}${(w.tags || []).length ? `<div class="chips">${w.tags.map(t => `<span class="tag">${esc(T(t))}</span>`).join('')}</div>` : ''}${(w.parts || []).length ? `<ul class="jb-plain">${w.parts.map(p => `<li>${ic('parts')}<span class="grow">${esc(p.name)}</span><b>${esc(p.qty || 1)}</b></li>`).join('')}</ul>` : ''}</section>` : ''}
        ${(w.steps || []).length ? `<ul class="jb-results">${w.steps.map(s => `<li class="${s.ok === false ? 'bad' : s.ok ? 'ok' : ''}"><span class="grow">${esc(T(s.text))}${s.note ? `<small>${esc(s.note)}</small>` : ''}</span><b>${esc(result(s))}</b></li>`).join('')}</ul>` : ''}
        ${w.from || w.notes.length || w.photos.length ? `<section class="jb-notes">${w.from ? `<div class="jb-find">${lv(w.from.level)}<small>${esc([T(S.TOOL_NAMES[w.from.tool] || ''), when(w.from.t)].filter(Boolean).join(' · '))}</small></div>${w.from.text ? `<p>${esc(T(w.from.text))}</p>` : ''}` : ''}${pics(w.photos)}${noteList(w, null)}</section>` : ''}
        ${back ? `<button type="button" class="btn btn-block big jb-backbtn" data-back>${ic('send')}${esc(w.via.from ? T('Send it back to {name}', { name: w.via.from }) : T('Send it back'))}</button>` : ''}
        <div class="row"><button type="button" class="btn grow" data-re>${ic('repeat')}${esc(T('Reopen'))}</button>${pm || no ? '' : `<a class="btn grow" href="${App.link('ace', w.id)}">${ic('ace')}${esc(T('Ask Ace about it'))}</a>`}</div></div></div></div>`;
    App.photos(el); el.querySelectorAll('[data-pic]').forEach(b => { b.onclick = () => seePhoto(b.dataset.pic); });
    const b = el.querySelector('[data-back]'); if (b) b.onclick = () => AceHandoff.sendBack(w.id);
    el.querySelector('[data-re]').onclick = () => { C.reopenJob(w.id); App.refresh(); UI.toast(T('Job {n} is open again', { n: w.no })); };
  }

  function drawJob(el, id) {
    const w = id && C.job(id);
    if (!w) { el.innerHTML = `<div class="jb">${App.backBtn('Work', '#work')}<div class="empty"><h1>${esc(T('This job is not on this device'))}</h1><p>${esc(T('It may have been deleted, or it was made on another phone.'))}</p><a class="btn btn-primary" href="#work">${esc(T('See all jobs'))}</a></div></div>`; return; }
    if (w.status === 'done') return closed && closed.id === id ? win(el, closed) : drawRecord(el, w);
    if (w.kind === 'pm' && (w.steps || []).length + (w.pmId ? 1 : 0)) return drawPm(el, { id: w.id, pmId: w.pmId, machineId: w.machineId });
    return drawRepair(el, w);
  }
  App.view('job', { tab: 'work', wide: true, title: id => { const w = id && C.job(id); return w && w.kind === 'pm' ? T('PM check') : w ? T('Job {n}', { n: w.no }) : T('Job'); }, render: drawJob, leave() { closed = null; flush(); } });
  function renderPmJob(el, pmId) {
    const p = C.pm(pmId); if (!p) return drawJob(el, null);
    const open = C.openJobForPm(pmId); closed = null;
    drawPm(el, { id: open && open.id, pmId, machineId: p.machineId, steps: fresh(p.steps || []) });
  }
  // A started PM swaps its address without a redraw, so the frame still remembers #pm-ID. If someone then goes back to that PM, draw it.
  window.addEventListener('hashchange', () => { if (closed && location.hash !== App.link('job', closed.id)) closed = null; if (carried && location.hash === carried) { carried = ''; App.refresh(); } });
  window.AceJob = { renderPmJob, closeSheet: id => closeSheet(id, (App.cur() || {}).name === 'job' ? document.getElementById('view') : null) };

  // =====================================================================================================
  // Report a problem: machine, what is wrong, send
  // =====================================================================================================
  const WRONG = {
    motor: ["Won't start", 'Tripped', 'Noise', 'Shaking', 'Hot', 'Smell', 'Leak'], pump: ["Won't start", 'Tripped', 'Leak', 'Low flow', 'Noise', 'Shaking', 'Hot', 'Smell'],
    dd_fan: ["Won't start", 'Tripped', 'Shaking', 'Noise', 'Weak air', 'Hot', 'Smell'], belt_fan: ["Won't start", 'Tripped', 'Belt', 'Shaking', 'Noise', 'Weak air', 'Hot', 'Smell'],
    gear: ["Won't start", 'Tripped', 'Jammed', 'Belt or chain', 'Noise', 'Leak', 'Hot', 'Smell'], comp: ["Won't start", 'Tripped', 'Low pressure', 'Leak', 'Noise', 'Hot', 'Shaking', 'Smell'],
    other: ["Won't start", 'Tripped', 'Noise', 'Shaking', 'Leak', 'Hot', 'Smell', 'Belt'] };
  const wrongFor = t => (WRONG[t] || (/pump/.test(t || '') ? WRONG.pump : WRONG.other)).concat('Other');
  // A half-filled report is kept on this device until it goes on the list, or for 7 days. Its photos too.
  const WEEK = 7 * DAY, listD = App.draft('reports'), oneD = a => App.draft('report-' + a);
  const kept = () => { const l = listD.get() || {}; let cut = false; Object.keys(l).forEach(a => { if (Date.now() - l[a] < WEEK) return; toss(a, l); cut = true; }); if (cut) listD.set(l); return l; };
  function toss(a, l, photos) { const o = oneD(a).get(); if (photos !== false) ((o && o.photos) || []).forEach(k => S.blobs.del(k).catch(() => {})); oneD(a).clear(); delete l[a]; }
  const drop = (a, photos) => { const l = listD.get() || {}; toss(a, l, photos); listD.set(l); };
  let rp = null;   // the report being filled in
  function keep() {
    if (!rp || rp.sent) return; const any = rp.what.size || rp.text.trim() || rp.name.trim() || rp.photos.length || rp.down != null; if (!any) return drop(rp.arg);
    oneD(rp.arg).set({ what: [...rp.what], text: rp.text, name: rp.name, photos: rp.photos, down: rp.down }); const l = listD.get() || {}; l[rp.arg] = Date.now(); listD.set(l);
  }
  App.view('report', { tab: 'plus', wide: true, title: 'Report a problem', render(el, arg) {
    const ms = S.currentSite().machines; if (!arg && !ms.length) arg = 'other'; const l = kept();
    if (rp && rp.arg === arg && rp.sent) return sent(el);
    const m = arg && arg !== 'other' ? S.machine(arg) : null;
    if (!arg || (arg !== 'other' && !m)) return pickMachine(el, arg && !m, l);
    if (!rp || rp.arg !== arg) { const o = l[arg] && oneD(arg).get(); rp = Object.assign({ arg, text: '', photos: [], down: null, name: '' }, o || {}, { what: new Set((o && o.what) || []), again: !!o }); }
    tell(el, m);
  }, leave() { rp = null; } });

  function pickMachine(el, missing, l) {
    const ms = S.currentSite().machines.slice(), last = m => Math.max(0, ...(m.log || []).filter(e => e.tool === 'work').map(e => e.t || 0));
    const recent = ms.filter(last).sort((a, b) => last(b) - last(a)).slice(0, 4), rest = ms.filter(m => !recent.includes(m)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const card = m => `<li data-q="${esc([m.name, m.tag, C.areaOf(m), m.location].filter(Boolean).join(' ').toLowerCase())}"><a class="rp-m" href="${App.link('report', m.id)}"><span class="rp-art">${App.thumb(m, 72)}</span><b>${esc(m.name)}</b><small>${esc([m.tag, C.areaOf(m)].filter(Boolean).join(' · '))}</small></a></li>`;
    const other = `<li class="rp-else"><a class="rp-m" href="#report-other"><span class="rp-art">${ic('more')}</span><b>${esc(T('Something else'))}</b><small>${esc(T('A door, a light, a leak in the floor'))}</small></a></li>`;
    el.innerHTML = `<div class="rp">${App.head(T('Which machine?'), missing ? T('That machine is not on this device. Pick it here.') : '')}
      ${Object.keys(l || {}).filter(a => a === 'other' || S.machine(a)).sort((a, b) => l[b] - l[a]).slice(0, 2).map(a => `<a class="rp-open" href="${App.link('report', a)}">${ic('edit')}<span class="grow">${esc(a === 'other' ? T('Finish the report you started') : T('Finish your report on {name}', { name: S.machine(a).name }))}</span>${ic('chev', 'chev')}</a>`).join('')}
      ${ms.length > 6 ? `<div class="rp-find">${ic('search')}<input type="search" autocomplete="off" enterkeyhint="search" aria-label="${esc(T('Find a machine'))}" placeholder="${esc(T('Name, tag or area'))}"></div>` : ''}
      <ul class="rp-grid">${recent.concat(rest).map(card).join('')}${other}</ul></div>`;
    const i = el.querySelector('input'); if (i) i.oninput = () => { const q = i.value.trim().toLowerCase().split(/\s+/).filter(Boolean); el.querySelectorAll('[data-q]').forEach(li => { li.hidden = !q.every(x => li.dataset.q.includes(x)); }); };
    if (i) i.onkeydown = e => { if (e.key === 'Enter') { const a = [...el.querySelectorAll('[data-q]')].filter(li => !li.hidden); if (a.length === 1) location.hash = a[0].querySelector('a').getAttribute('href'); } };
  }
  function tell(el, m) {
    const open = m ? C.jobsFor(m.id).filter(w => w.status !== 'done' && w.kind !== 'pm') : [];
    el.innerHTML = `<div class="rp rp-tell">${S.currentSite().machines.length ? App.backBtn('Pick another machine', '#report') : App.backBtn('Today', '#today')}
      <header class="steel jb-band rp-band"><div class="jb-art" aria-hidden="true">${m ? art(m) : ''}</div><div class="jb-top"><small>${esc(m ? [m.tag, C.areaOf(m)].filter(Boolean).join(' · ') || T('Report a problem') : T('Report a problem'))}</small><h1>${esc(m ? m.name : T('Something else'))}</h1></div></header>
      ${rp.again ? `<p class="rp-back"><span class="grow">${esc(T('Picked up where you left off.'))}</span><button type="button" class="jb-link" data-fresh>${esc(T('Start over'))}</button></p>` : ''}
      ${open.length ? `<div class="rp-dup">${open.slice(0, 2).map(w => `<a href="${App.link('job', w.id)}"><span class="grow"><small>${esc(T('Already on the list'))}</small>${esc(T(w.title))}</span>${ic('chev', 'chev')}</a>`).join('')}</div>` : ''}
      ${m ? '' : `<div class="field"><label for="rpWhere">${esc(T('What and where?'))}</label><input id="rpWhere" maxlength="80" autocomplete="off" placeholder="${esc(T('Dock door 3'))}" value="${esc(rp.name)}"></div>`}
      <h2 id="rpQ">${esc(T("What's wrong?"))}</h2><div class="rp-what" role="group" aria-labelledby="rpQ">${wrongFor(m ? m.type : 'other').map(x => `<button type="button" data-x="${esc(x)}" aria-pressed="${rp.what.has(x)}">${esc(T(x))}</button>`).join('')}</div>
      ${careLine(false)}
      <div class="rp-stop"><b id="rpS">${esc(T('Is it stopped?'))}</b><div role="group" aria-labelledby="rpS"><button type="button" data-d="1" aria-pressed="false">${esc(T('Yes'))}</button><button type="button" data-d="0" aria-pressed="false">${esc(T('No'))}</button></div></div>
      <div class="jb-say1 rp-more"><input data-text maxlength="500" autocomplete="off" enterkeyhint="done" aria-label="${esc(T('Say more, if you want'))}" placeholder="${esc(T('Say more, if you want'))}" value="${esc(rp.text)}"><button type="button" class="btn jb-cam" data-cam aria-label="${esc(T('Add photo'))}">${ic('camera')}<span>${esc(T('Photo'))}</span></button></div><div data-pics></div>
      <div data-as></div>
      <div class="jb-act rp-go"><button type="button" class="btn big" data-now>${ic('work')}<span>${esc(T("I'm fixing it now"))}</span></button><button type="button" class="btn btn-primary big" data-send><span>${esc(T('Put it on the list'))}</span></button></div></div>`;
    const $ = s => el.querySelector(s), paint = () => {
      el.querySelectorAll('[data-x]').forEach(b => b.setAttribute('aria-pressed', String(rp.what.has(b.dataset.x)))); el.querySelectorAll('[data-d]').forEach(b => b.setAttribute('aria-pressed', String(rp.down === (b.dataset.d === '1'))));
      $('.rp-care').hidden = !rp.what.has('Smell') && !(rp.what.has('Leak') && m && /comp|nh3/.test(m.type)); const p = $('[data-pics]'); p.innerHTML = pics(rp.photos); App.photos(p);
    }, mine = rp;
    el.firstElementChild.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.x) { if (rp.what.has(b.dataset.x)) rp.what.delete(b.dataset.x); else rp.what.add(b.dataset.x); keep(); buzz(10); paint(); }
      else if (b.dataset.d) { const v = b.dataset.d === '1'; rp.down = rp.down === v ? null : v; keep(); buzz(10); paint(); }
      else if (b.dataset.pic) seePhoto(b.dataset.pic, () => { rp.photos = rp.photos.filter(k => k !== b.dataset.pic); S.blobs.del(b.dataset.pic).catch(() => {}); keep(); paint(); });
      else if ('cam' in b.dataset) { const k = await App.photo('report'); if (k && rp === mine) { rp.photos.push(k); keep(); paint(); } }
      else if ('fresh' in b.dataset) { drop(rp.arg); rp = null; App.refresh(); }
      else if ('send' in b.dataset) send(false); else if ('now' in b.dataset) send(true);
    });
    $('[data-text]').oninput = e => { rp.text = e.target.value; keep(); }; if ($('#rpWhere')) $('#rpWhere').oninput = e => { rp.name = e.target.value; keep(); };
    asLine($('[data-as]')); keepInView(el.firstElementChild); paint(); let going = false;
    async function send(now) {
      if (going) return;
      const what = [...rp.what].filter(x => x !== 'Other'), text = rp.text.trim(), title = what.length ? what.join(', ') : text ? short(text, 60) : rp.down ? 'Stopped' : rp.photos.length ? 'See the photo' : rp.what.size ? 'Needs a look' : '';
      if (!title && !rp.name.trim()) { const q = $('.rp-what'); q.classList.remove('nudge'); void q.offsetWidth; q.classList.add('nudge'); if (q.scrollIntoView) q.scrollIntoView({ block: 'center', behavior: 'smooth' }); return UI.toast(T("Tap what's wrong first")); }
      going = true; const by = await iam(); if (rp !== mine) return;
      const w = C.addJob({ machineId: m ? m.id : null, machineName: m ? '' : rp.name.trim(), title: title || 'Needs a look', note: text && (what.length || text.length > title.length) ? text : '', photos: rp.photos.slice(), prio: rp.down ? 1 : 2, down: rp.down === true, by, status: now ? 'open' : 'new', started: now ? Date.now() : null, who: now ? by : '' });
      if (S.saveError) { C.removeJob(w.id); going = false; return full(); }
      drop(rp.arg, false);
      rp.sent = w.id; buzz([18, 60, 34]);
      if (now) { UI.toast(T('Job {n} started', { n: w.no })); App.go('job', w.id, true); } else sent(el);
    }
  }
  function sent(el) {
    const w = C.job(rp.sent), m = w && w.machineId && S.machine(w.machineId); const hand = window.AceHandoff && AceHandoff.sendJob; if (!w) { rp = null; return pickMachine(el); }
    el.innerHTML = `<div class="jb jb-win rp-sent"><section class="steel"><div class="jb-stage" aria-hidden="true"><div class="b on">${art(m, null, 260)}</div></div><div class="jb-stamp" aria-hidden="true"><b>${esc(T('Got it'))}</b></div>
        <h1>${esc(T('Job {n} is on the list', { n: w.no }))}</h1><p>${esc([T(w.title), w.machineName].filter(Boolean).join(' · '))}</p></section>
      <div class="jb-after"><p class="jb-line">${ic(w.passed ? 'user' : 'list')}<span>${esc(w.passed ? T('Passed on to {name}', { name: w.passed.to }) : hand ? T('Only on this device so far. Want someone else to know?') : T('Saved on this device, under Work.'))}</span></p>${w.down ? aceRow(w) : ''}</div>
      <div class="jb-act">${hand && !w.passed ? `<button type="button" class="btn btn-primary btn-block big" data-hand>${ic('send')}<span>${esc(T('Text it to someone'))}</span></button>` : `<a class="btn btn-primary btn-block big" href="#today">${esc(T('Back to today'))}</a>`}
        <div class="row"><a class="btn grow" href="${App.link('job', w.id)}">${esc(T('Open the job'))}</a><button type="button" class="btn grow" data-again>${esc(T('Report another'))}</button></div></div></div>`;
    UI.guard(600);
    const h = el.querySelector('h1'); h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch (e) {} if (window.scrollTo) window.scrollTo(0, 0);
    const s = el.querySelector('[data-hand]'); if (s) s.onclick = () => pass(w.id, () => { if (rp && rp.sent === w.id) sent(el); }); el.querySelector('[data-again]').onclick = () => { rp = null; App.go('report'); };
  }

  // =====================================================================================================
  App.css('job', `
.jb, .rp { display: flow-root; } .jb h2, .rp h2 { font-size: 1.1rem; margin: 0 0 10px; }
.jb-link { min-height: 48px; padding: 0 10px; margin: 0 -10px 0 0; border: 0; background: none; color: var(--ink-2); font: 700 .92rem var(--font); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
/* the band */
.jb-band { padding: 16px 18px; min-height: 148px; display: grid; align-content: center; box-shadow: inset 0 1px 0 rgba(255,255,255,.12), var(--shadow); }
.jb-top { position: relative; } .jb-top > small { display: block; margin-right: 138px; } .jb-band h1 { margin: 2px 138px 8px 0; font-size: 1.55rem; font-weight: 800; letter-spacing: -.02em; line-height: 1.12; overflow-wrap: anywhere; }
.jb-top > small { font-weight: 700; } .jb-top > p { margin: 6px 0 0; color: var(--steel-muted); font-weight: 600; font-size: .92rem; }
.jb-art { position: absolute; right: -14px; top: 12px; width: 172px; height: 100px; display: grid; place-items: center; } .jb-art svg { width: 100%; height: 100%; }
.jb-mach { display: inline-flex; align-items: center; gap: 8px; min-height: 48px; margin: -6px 0 -10px; color: #fff; font-weight: 700; text-decoration: none; } .jb-mach span { text-decoration: underline; text-underline-offset: 4px; text-decoration-color: rgba(255,255,255,.4); overflow-wrap: anywhere; } .jb-mach.off { color: var(--steel-muted); } .jb-mach .chev { color: var(--steel-muted); }
.jb-safe { display: flex; gap: 10px; align-items: center; margin: 14px -18px -16px; padding: 12px 18px; background: rgba(255,255,255,.08); font-weight: 600; font-size: .95rem; line-height: 1.3; position: relative; } .jb-safe .ic { color: var(--lv3); }
.jb-care { display: block; padding: 0 18px; } .jb-care summary { display: flex; align-items: center; gap: 10px; min-height: 56px; cursor: pointer; list-style: none; } .jb-care summary::-webkit-details-marker { display: none; } .jb-care summary b, .jb-care summary small { display: block; } .jb-care summary small { color: var(--steel-muted); font-weight: 600; } .jb-care .chev { color: var(--steel-muted); transform: rotate(90deg); transition: transform .15s; } .jb-care[open] .chev { transform: rotate(-90deg); } .jb-care[open] summary small { display: none; }
.jb-care ul { list-style: none; margin: 0 0 12px; padding: 0; display: grid; gap: 8px; } .jb-care li { display: flex; gap: 10px; align-items: flex-start; } .jb-care > p { margin: 0 0 14px; font-weight: 500; line-height: 1.42; overflow-wrap: anywhere; }
/* steps */
.jb-steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.jb-step { background: var(--surface); border-radius: 18px; box-shadow: var(--shadow), 0 0 0 1px var(--line); overflow: hidden; transition: background-color .18s var(--d, 0ms); }
.jb-row { display: flex; align-items: stretch; min-height: 84px; }
.jb-no, .jb-yes { border: 0; background: none; color: inherit; font: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
.jb-no { flex: none; width: 76px; display: grid; place-content: center; justify-items: center; gap: 3px; color: var(--ink-2); font-size: .78rem; font-weight: 700; border-right: 1px solid var(--line); } .jb-no .ic { width: 24px; height: 24px; }
.jb-yes { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 8px 10px 8px 14px; text-align: left; } .jb-yes b { flex: 1; font-size: 1.08rem; line-height: 1.25; font-weight: 700; overflow-wrap: anywhere; }
.jb-key { flex: none; width: 68px; height: 64px; border-radius: 15px; display: grid; place-content: center; justify-items: center; font-style: normal; color: var(--ink-2); background: linear-gradient(var(--surface), var(--surface-2)); border: 1px solid var(--control-line); box-shadow: 0 4px 0 var(--line-2), 0 6px 10px rgba(0,0,0,.08); transition: transform .09s cubic-bezier(.3,0,.2,1) var(--d, 0ms), box-shadow .09s var(--d, 0ms), background-color .09s var(--d, 0ms), color .09s var(--d, 0ms); }
.jb-key .ic { width: 26px; height: 26px; stroke-width: 3; } .jb-key em { font: 800 .8rem var(--font); letter-spacing: .02em; }
.jb-yes:active .jb-key, .jb-step.ok .jb-key { transform: translateY(4px); box-shadow: 0 0 0 var(--line-2), inset 0 2px 5px rgba(0,0,0,.25); } .jb-step.ok .jb-key { background: var(--ok); border-color: var(--ok); color: #fff; }
.jb-step.ok { background: color-mix(in srgb, var(--ok) 7%, var(--surface)); } .jb-step.ok .jb-key .ic path { stroke-dasharray: 26; animation: jbDraw .22s ease-out var(--d, 0ms) both; } .jb-step.ph.ok .jb-key .ic path { animation: none; stroke-dasharray: none; }
@keyframes jbDraw { from { stroke-dashoffset: 26; } to { stroke-dashoffset: 0; } }
.jb-step.bad .jb-no { background: var(--ace-red); color: #fff; } .jb-step.bad { box-shadow: var(--shadow), 0 0 0 2px var(--ace-red); } .jb-step.bad[data-lv="3"] { box-shadow: var(--shadow), 0 0 0 2px var(--lv3); }
.jb-prob { padding: 12px; display: grid; gap: 10px; border-top: 1px solid var(--line); } .jb-prob[hidden], .jb-prob [data-spics]:empty { display: none; } .jb-prob textarea { min-height: 64px; } .jb-prob .rp-care { margin: 0; } .jb-what { font-size: 1.02rem; } .jb-words2 .chip { min-height: 52px; font-size: 1rem; border-radius: 14px; } .jb-words2 .hot { border-color: var(--ace-red); color: var(--alert-ink); } .jb-words2 .chip[aria-pressed="true"].hot { background: var(--ace-red); border-color: var(--ace-red); color: #fff; } .jb-prob small { color: var(--muted); line-height: 1.3; }
.jb-rd { display: flex; align-items: center; gap: 12px; padding: 12px 12px 0 16px; } .jb-rd label { flex: 1; min-width: 0; margin: 0; color: var(--ink); } .jb-rd label b { display: block; font-size: 1.08rem; line-height: 1.25; } .jb-rd label small { display: block; margin-top: 3px; color: var(--muted); font-weight: 600; line-height: 1.35; }
.jb-num { flex: none; display: flex; align-items: center; width: 142px; height: 68px; border-radius: 15px; background: var(--surface-2); border: 1px solid var(--control-line); box-shadow: inset 0 2px 5px rgba(0,0,0,.1); overflow: hidden; }
.jb-num input { flex: 1; min-width: 0; height: 100%; padding: 0 2px 0 12px; border: 0; background: none; font: 800 1.75rem var(--font); letter-spacing: -.02em; font-variant-numeric: tabular-nums; } .jb-num input::placeholder { color: var(--line-2); } .jb-num input:focus { outline: none; } .jb-num:focus-within { outline: 3px solid var(--focus); outline-offset: 1px; } .jb-num i { flex: none; max-width: 62px; padding-right: 10px; font-style: normal; font-weight: 700; color: var(--ink-2); font-size: .9rem; overflow-wrap: anywhere; line-height: 1.05; }
.jb-say { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 48px; padding: 0 16px; font-weight: 700; } .jb-step.rd.ok .jb-say span { color: var(--ok-ink); } .jb-step.rd[data-lv="3"] .jb-say span { color: var(--watch-ink); } .jb-step.rd[data-lv="4"] .jb-say span { color: var(--alert-ink); }
.jb-step.rd.ok .jb-num { background: var(--ok); border-color: var(--ok); } .jb-step.rd.ok .jb-num *, .jb-step[data-lv="4"] .jb-num * { color: #fff; } .jb-step[data-lv="3"] .jb-num { background: var(--lv3); border-color: var(--lv3); } .jb-step[data-lv="3"] .jb-num * { color: #2b1d00; } .jb-step[data-lv="4"] .jb-num { background: var(--ace-red); border-color: var(--ace-red); }
.jb-step.skip { background: var(--surface-2); } .jb-step.skip b { color: var(--muted); }
[data-shot]:not(:empty) { padding: 0 12px 12px 88px; }
.jb-all { min-height: 60px; margin-top: 12px; border-radius: 16px; font-size: 1.05rem; font-weight: 700; } .jb-all[hidden] { display: none; } .jb-all .ic { color: var(--ok-ink); stroke-width: 3; }
/* photos */
.jb-pic { padding: 0; border: 0; background: none; border-radius: 12px; cursor: pointer; } .jb-pic img { display: block; } .jb-big { margin: 0 0 12px; } .jb-big img { display: block; width: 100%; border-radius: 14px; }
/* the other ways out */
.jb-tiles { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 10px; margin: 18px 0 4px; } .jb-tiles button { display: grid; justify-items: center; align-content: center; gap: 6px; min-height: 92px; padding: 10px 6px; border: 0; border-radius: 16px; background: color-mix(in srgb, var(--ink) 6%, transparent); color: var(--ink); font: 700 .88rem/1.2 var(--font); text-align: center; cursor: pointer; } .jb-tiles button:active { transform: scale(.98); } .jb-tiles .ic { width: 26px; height: 26px; }
.jb-wait { display: flex; align-items: center; gap: 12px; margin: 0 0 14px; padding: 12px 12px 12px 16px; border-radius: 16px; background: color-mix(in srgb, var(--lv3) 18%, var(--surface)); } .jb-wait b { display: block; } .jb-wait .ic { color: var(--watch-ink); } .jb-wait a { display: inline-block; padding: 6px 0; font-weight: 700; }
.jb-new { margin: 0 0 14px; padding: 14px 16px 16px; border-radius: 16px; background: var(--surface); box-shadow: var(--shadow), 0 0 0 1px var(--line); } .jb-new b { display: block; margin-bottom: 10px; }
.jb-pick { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .jb-pick button { min-height: 104px; display: grid; place-content: center; justify-items: center; gap: 8px; border: 1px solid var(--control-line); border-radius: 18px; background: var(--surface); color: var(--ink); font: 700 1.05rem var(--font); cursor: pointer; } .jb-pick .ic { width: 30px; height: 30px; }
/* repair body */
.jb-said, .jb-notes, .jb-more, .jb-results { background: var(--surface); border-radius: 18px; box-shadow: var(--shadow), 0 0 0 1px var(--line); margin: 0 0 14px; } .jb-said, .jb-notes { padding: 16px; } .jb-said small, .jb-notes small { color: var(--muted); }
.jb-find { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; } .jb-words { font-size: 1.08rem; line-height: 1.42; margin: 0 0 8px; overflow-wrap: anywhere; }
.jb-notes .pics { margin-bottom: 12px; } .jb-thread { list-style: none; margin: 0 0 12px; padding: 0; display: grid; gap: 12px; } .jb-thread p { margin: 0; overflow-wrap: anywhere; }
.jb-say1 { display: flex; gap: 8px; } .jb-say1 input { flex: 1; min-width: 0; min-height: 52px; } .jb-say1 .btn { min-height: 52px; flex: none; } .jb-cam { padding: 0 14px; }
.jb-more summary { display: flex; align-items: center; gap: 10px; min-height: 68px; padding: 10px 16px; cursor: pointer; list-style: none; border-radius: 18px; } .jb-more summary::-webkit-details-marker { display: none; } .jb-more summary b, .jb-more summary small { display: block; } .jb-more summary small { color: var(--muted); } .jb-more .chev { transition: transform .15s; } .jb-more[open] .chev { transform: rotate(90deg); } .jb-dt { padding: 4px 16px 12px; }
.jb-parts { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 8px; } .jb-parts li { display: flex; align-items: center; gap: 6px; min-height: 60px; padding: 4px 6px 4px 14px; border-radius: 14px; background: var(--surface-2); } .jb-parts li.on { box-shadow: inset 0 0 0 2px var(--ink); } .jb-parts [data-row] { align-self: stretch; display: grid; align-content: center; cursor: pointer; } .jb-parts b, .jb-parts small { display: block; line-height: 1.25; } .jb-parts small { color: var(--muted); } .jb-parts button { width: 48px; height: 48px; border: 0; border-radius: 12px; background: color-mix(in srgb, var(--ink) 9%, transparent); color: var(--ink); display: grid; place-items: center; cursor: pointer; } .jb-parts output { min-width: 26px; text-align: center; font-weight: 800; font-size: 1.15rem; }
/* main action, always under the thumb */
.jb-act { position: sticky; bottom: calc(var(--nav-h) + env(safe-area-inset-bottom)); z-index: 20; margin: 16px -16px -16px; padding: 14px 16px 36px; background: linear-gradient(transparent, var(--bg) 16px); } .jb-act .big { justify-content: center; gap: 10px; box-shadow: inset 0 1px 0 rgba(255,255,255,.25), 0 8px 18px rgba(0,0,0,.18); } .jb-act .big small { font-weight: 700; font-size: .92rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; } .jb-act .big span { flex: 0 1 auto; } .jb-act .big span:has(+ small) { flex: none; } .jb-act .row { margin-top: 10px; } .jb-act .row .btn { min-height: 52px; background: var(--surface); } .jb-second { min-height: 56px; margin-top: 10px; }
.jb-lamps { display: flex; gap: 5px; margin: 0 4px 10px; } .jb-lamps i { flex: 1; height: 7px; border-radius: 9px; background: var(--line-2); transition: background-color .15s; } .jb-lamps .ok { background: var(--ok); } .jb-lamps .bad { background: var(--ace-red); } .jb-lamps .warn { background: var(--lv3); } .jb-lamps .skip { background: var(--muted); }
.jb-act.ready .big { animation: jbReady .35s ease-out; } @keyframes jbReady { 40% { transform: scale(1.025); } }
/* sheets */
.jb-sheet .big { margin: 0; } .jb-q { margin: 16px 0 0; } .jb-q > b, .jb-lab { display: block; margin: 0 0 8px; font-size: .95rem; } .jb-q input { min-height: 54px; } .jb-q .chips + input { margin-top: 10px; } [data-pbox] { margin-top: 16px; } .jb-tags .chip { min-height: 54px; font-size: 1.02rem; padding: 0 18px; } .jb-min { flex-wrap: nowrap; gap: 6px; } .jb-min .chip { flex: 1; padding: 0 2px; white-space: nowrap; font-size: .92rem; border-radius: 14px; }
.jb-also { padding: 14px; border-radius: 16px; background: var(--surface-2); } .jb-also p { margin: 0 0 12px; line-height: 1.45; } .jb-also .chip { border-radius: 14px; min-height: 54px; padding: 0 8px; }
.jb-foot { position: sticky; bottom: calc(-18px - env(safe-area-inset-bottom)); margin: 14px -16px calc(-18px - env(safe-area-inset-bottom)); padding: 12px 16px calc(18px + env(safe-area-inset-bottom)); background: linear-gradient(transparent, var(--surface) 12px); }
.jb-as { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; min-height: 48px; color: var(--ink-2); font-weight: 600; } .jb-as .jb-link { margin: 0; } .jb-left { margin: 0 0 18px; padding: 0 0 0 20px; display: grid; gap: 6px; font-weight: 600; }
/* done */
.jb-win .steel { text-align: center; padding: 22px 18px 24px; min-height: 300px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; box-shadow: inset 0 1px 0 rgba(255,255,255,.12), var(--shadow); } .jb-win .steel::before { content: ""; position: absolute; left: 50%; top: 40px; width: 420px; height: 300px; transform: translateX(-50%); background: radial-gradient(closest-side, color-mix(in srgb, var(--ok) 60%, transparent), transparent); opacity: 0; animation: jbGlow .5s ease-out .18s forwards; } .jb-win.still .steel::before, .rp-sent .steel::before { background: radial-gradient(closest-side, rgba(255,255,255,.14), transparent); } @keyframes jbGlow { to { opacity: .75; } }
.jb-win h1 { position: relative; margin: 6px 0 4px; font-size: 1.6rem; font-weight: 800; letter-spacing: -.02em; } .jb-win h1:focus { outline: none; } .jb-win .steel > p { position: relative; margin: 0; color: var(--steel-muted); font-weight: 600; }
.jb-stage { position: relative; width: min(100%, 300px); height: 178px; } .jb-stage > div { position: absolute; inset: 0; display: grid; place-items: center; } .jb-stage svg { width: 100%; height: 100%; } .jb-stage .a { animation: jbOff .01s linear .24s forwards; } .jb-stage .b { opacity: 0; animation: jbOn .01s linear .24s forwards; } .jb-stage .b.on { opacity: 1; animation: none; } @keyframes jbOff { to { opacity: 0; } } @keyframes jbOn { to { opacity: 1; } }
.jb-stamp { position: relative; margin: -46px 0 6px; padding: 7px 20px 8px; border: 4px solid #fff; border-radius: 12px; background: var(--ok); color: #fff; transform: rotate(-5deg); box-shadow: 0 10px 24px rgba(0,0,0,.4); animation: jbStamp .26s cubic-bezier(.2,.9,.3,1) .3s backwards; } .jb-stamp b { display: block; font-size: 2rem; font-weight: 900; letter-spacing: .05em; line-height: 1; text-transform: uppercase; } .jb-stamp small { color: #fff; font-weight: 700; } .jb-win.still .jb-stamp, .rp-sent .jb-stamp { background: var(--steel); } @keyframes jbStamp { from { transform: rotate(-12deg) scale(2.1); opacity: 0; } 70% { transform: rotate(-5deg) scale(.95); opacity: 1; } }
.jb-win.tight .steel { min-height: 0; padding: 14px 18px 18px; } .jb-win.tight .jb-stage { height: 128px; } .jb-win.tight .jb-stamp { margin-top: -34px; } .jb-win.tight h1 { font-size: 1.4rem; } .jb-win.tight .jb-act { padding-top: 10px; } .jb-win.tight .jb-act .row .btn { min-height: 48px; }
.jb-after { display: grid; gap: 10px; } .jb-after p { margin: 0; } .jb-nextdate { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 14px 16px; border-radius: 16px; background: var(--surface); box-shadow: var(--shadow), 0 0 0 1px var(--line); } .jb-nextdate small { color: var(--muted); font-weight: 600; } .jb-nextdate b { font-size: 1.12rem; }
.jb-fu { display: flex; align-items: center; gap: 12px; min-height: 72px; padding: 12px 14px; border-radius: 16px; background: var(--surface); box-shadow: var(--shadow), 0 0 0 2px var(--lv3); color: inherit; text-decoration: none; } .jb-fu b, .jb-fu small { display: block; } .jb-fu small { color: var(--muted); } .jb-no2 { flex: none; padding: 6px 10px; border-radius: 10px; background: var(--ink); color: var(--surface); font-weight: 800; font-size: .88rem; }
.jb-line { display: flex; align-items: flex-start; gap: 10px; padding: 4px 4px; line-height: 1.4; } .jb-line .ic { color: var(--ink-2); } .jb-line a { font-weight: 700; display: inline-block; padding: 4px 0; }
/* the record */
.jb-closed { display: flex; align-items: center; gap: 18px; margin: 2px 6px 16px; } .jb-closed small { display: block; color: var(--muted); } .jb-stamp.sm { margin: 0; padding: 5px 12px; border-width: 3px; animation: none; box-shadow: none; background: none; border-color: var(--ok-ink); color: var(--ok-ink); } .jb-stamp.sm b { font-size: 1.05rem; }
.jb-plain { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 8px; } .jb-plain li { display: flex; gap: 10px; } .jb-results { list-style: none; padding: 4px 16px; } .jb-results li { display: flex; gap: 14px; align-items: center; min-height: 52px; padding: 8px 0; } .jb-results li + li { border-top: 1px solid var(--line); } .jb-results small { display: block; color: var(--muted); } .jb-results .ok b { color: var(--ok-ink); } .jb-results .bad b { color: var(--alert-ink); }
/* report */
.rp-find { position: relative; margin: 0 0 14px; } .rp-find .ic { position: absolute; left: 16px; top: 17px; color: var(--muted); } .rp-find input { min-height: 56px; padding-left: 48px; border-radius: 16px; }
.rp-grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; } .rp-grid li[hidden] { display: none; } .rp-grid li { content-visibility: auto; contain-intrinsic-size: auto 168px; }
.rp-m { display: flex; flex-direction: column; height: 100%; min-height: 160px; padding: 0 0 12px; border-radius: 18px; background: var(--surface); box-shadow: inset 0 0 0 1px var(--line); overflow: hidden; color: inherit; text-decoration: none; } .rp-m:active { transform: scale(.98); } .rp-m b, .rp-m small { padding: 0 12px; line-height: 1.25; overflow-wrap: anywhere; } .rp-m small { color: var(--muted); margin-top: 3px; } .rp-art { height: 94px; margin-bottom: 10px; display: grid; place-items: center; background: linear-gradient(160deg, var(--steel-2), var(--steel) 70%); color: #fff; } .rp-art svg { width: 84px; height: 84px; } .rp-art .ic { width: 34px; height: 34px; }
.rp-band { min-height: 104px; } .rp-open { display: flex; align-items: center; gap: 12px; min-height: 60px; margin: 0 0 12px; padding: 8px 14px; border-radius: 16px; background: var(--ink); color: var(--surface); font-weight: 700; text-decoration: none; } .rp-open .chev { color: inherit; } .rp-back { display: flex; align-items: center; gap: 10px; min-height: 48px; margin: -4px 0 8px; font-weight: 600; } .jb-again { margin: -4px 0 12px; color: var(--ink-2); font-weight: 600; }
.jb-about p { margin: 0 0 12px; } .jb-why { display: grid; gap: 10px; margin-bottom: 12px; } .jb-why .btn { min-height: 56px; } .jb-whonew { margin: 14px 0 8px; } .jb-backbtn { margin: 0 0 12px; }
.jb-run button { min-height: 56px; } .rp-stop [data-act="down"][aria-pressed="true"] { background: var(--ace-red); border-color: var(--ace-red); color: #fff; } .rp-stop.jb-run { margin: 0 0 14px; padding: 12px 12px 12px 16px; border-radius: 18px; background: var(--surface); box-shadow: var(--shadow), 0 0 0 1px var(--line); } .rp-band h1 { font-size: 1.36rem; } .rp-dup { margin: 0 0 12px; padding: 0 16px; border-radius: 16px; background: color-mix(in srgb, var(--lv3) 16%, var(--surface)); } .rp-dup a { display: flex; align-items: center; min-height: 58px; padding: 6px 0; color: var(--ink); font-weight: 600; line-height: 1.25; text-decoration: none; } .rp-dup small { display: block; font-weight: 600; color: var(--ink-2); }
.rp-tell h2 { margin-bottom: 8px; } .rp-what { display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px; margin-bottom: 12px; } .rp-what button, .rp-stop button { min-height: 56px; padding: 6px; border-radius: 16px; border: 1px solid var(--control-line); background: linear-gradient(var(--surface), var(--surface-2)); color: var(--ink); font: 700 1.02rem/1.15 var(--font); cursor: pointer; box-shadow: 0 3px 0 var(--line-2); transition: transform .08s, box-shadow .08s; -webkit-tap-highlight-color: transparent; touch-action: manipulation; } .rp-what button[aria-pressed="true"], .rp-stop button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--surface); transform: translateY(3px); box-shadow: inset 0 2px 5px rgba(0,0,0,.3); } .rp-stop button[data-d="1"][aria-pressed="true"] { background: var(--ace-red); border-color: var(--ace-red); color: #fff; }
.rp-what.nudge button { animation: jbNudge .3s; } @keyframes jbNudge { 25% { transform: translateX(-5px); } 75% { transform: translateX(5px); } }
.rp-go { display: flex; gap: 10px; } .rp-go .big { flex: 1; padding: 0 12px; } .rp-go .big { font-size: 1.1rem; line-height: 1.15; } .rp-go [data-now] { font-size: 1rem; line-height: 1.15; background: var(--surface); box-shadow: 0 8px 18px rgba(0,0,0,.14); text-align: left; }
.rp-care { display: flex; gap: 10px; align-items: center; margin: 0 0 12px; font-weight: 600; } .rp-care[hidden] { display: none; } .rp-care .ic { color: var(--watch-ink); } .rp-more { margin-bottom: 12px; } .rp-more .btn span { margin-left: 2px; } .rp [data-pics] .pics { margin-bottom: 12px; }
.rp-stop { display: flex; align-items: center; gap: 14px; margin: 14px 0 12px; } .rp-stop b { flex: 1; font-size: 1.08rem; } .rp-stop div { flex: 1.3; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } 
@media (min-width: 900px) {
  .jb-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 22px; align-items: start; } .jb-side { position: sticky; top: calc(var(--header-h) + 16px); } .jb-band { min-height: 190px; } .jb-band.steel .jb-art { width: 250px; height: 146px; } .jb-band h1, .jb-top > small { margin-right: 190px; }
  .jb-act { bottom: 0; margin: 16px 0 0; padding: 14px 0 20px; } .jb-act > * { width: calc((100% - 22px) * 1.25 / 2.25); margin-left: auto; margin-right: 0; } .jb-win, .rp-tell { max-width: 640px; margin: 0 auto; } .jb-win .jb-act > *, .rp-tell .jb-act > *, .view-pm .jb-act > * { width: 100%; } .rp-grid { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 16px; } .rp-find { max-width: 460px; }
  .jb-band.rp-band { min-height: 124px; } .jb-band.rp-band .jb-art { height: 112px; top: 6px; }
  .jb-fix .jb-band { min-height: 0; padding-top: 246px; } .jb-fix .jb-band.steel .jb-art { left: 0; right: 0; top: 14px; width: 100%; height: 226px; } .jb-fix .jb-band h1, .jb-fix .jb-top > small { margin-right: 0; } .jb-fix .jb-band h1 { font-size: 2rem; }
  .view-pm .jb-cols { display: block; } .view-pm .jb-side { position: static; }
}
@media (max-width: 350px) { .jb-band h1 { font-size: 1.3rem; margin-right: 112px; } .jb-top > small { margin-right: 112px; } .jb-art { width: 140px; } .rp-what { grid-template-columns: 1fr 1fr; } }
/* large text on a small phone: buttons go under each other, the drawing gives way to the words */
@media (max-width: 17em) { .jb-new .btn { flex: 1 0 auto; } .rp-stop { flex-wrap: wrap; } .rp-stop [role=group] { flex: 1 0 100%; } .jb-art { width: 96px; height: 72px; } .jb-band h1 { margin-right: 74px; overflow-wrap: break-word; } .jb-top > small { margin-right: 90px; } .rp-go { flex-direction: column; } .rp-go .big { flex: none; } .rp-go [data-now] { order: 2; min-height: 52px; text-align: center; } .rp-what, .jb-pick { grid-template-columns: 1fr; } }
@media (max-height: 640px) and (max-width: 899px) { .jb-win .jb-act { position: static; } }
@media (max-height: 480px) and (max-width: 899px) {
  .jb-band, .rp-band { min-height: 0; padding-top: 10px; padding-bottom: 10px; } .jb-art { height: 68px; top: 4px; } .jb-act { padding: 8px 16px 10px; } .jb-act .big { width: 60%; margin-left: auto; min-height: 52px; } .jb-act.rp-go .big, .jb-win .jb-act .big { width: auto; } .jb-lamps { margin-bottom: 6px; } .jb-win .jb-stage { height: 110px; } .jb-win .steel { min-height: 0; }
}
@media (prefers-reduced-motion: reduce) { .jb *, .jb *::before { animation-delay: 0s !important; transition-delay: 0s !important; } }
`);
})();
