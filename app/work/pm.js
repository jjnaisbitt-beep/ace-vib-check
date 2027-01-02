/* PMs: the calendar, the list by machine, one PM's page, the editor and the library of ready-made PMs.
 *   #pms  #pms-machines     every PM: calendar (default) or by machine
 *   #pm-ID                  due today, late or "Do it now": the job itself (AceJob.renderPmJob). Otherwise the PM's page.
 *   #pmplan-ID              always the PM's page, also when it is due (used for links from planning screens)
 *   #templates  #templates-MACHINEID  #templates-TYPE     the PM library (underscores in a type are written as dashes)
 * window.AcePm, for other screens:
 *   AcePm.edit(pmId | null, { machineId }) -> Promise(pm | null)     AcePm.move(pmId) -> Promise(pm | null)
 *   AcePm.skip(pmId) -> Promise(pm | null)     AcePm.setDay(pmId, 'YYYY-MM-DD')     AcePm.doNow(pmId)
 *   AcePm.trend(pmId) -> [{ text, unit, warn, alert, dir, points:[{ t, v }] }]     AcePm.fit(siteId) -> hours a week against the crew
 *   AcePm.weekLoad(siteId) -> 12 weeks of [{ from, to, n, min }]     AcePm.crewHours(site) -> PM hours a week, whole crew     AcePm.often(pm) -> 'Every weekday' */
(function () {
  'use strict';
  const S = window.AceStore, C = window.AceCMMS, UI = window.AceUI, W = window.AceWork, esc = S.esc, { T, ic } = App, { mins, art } = W;
  const DAY1 = { n: 1, unit: 'day' }, plus = (d, n) => C.addEvery(d, DAY1, n), minus = (d, n) => { const x = C.toDate(d); x.setDate(x.getDate() - n); return C.ymd(x); };
  const daily = p => !!(p.every && p.every.unit === 'day'), wkdays = p => daily(p) && !!p.weekdays, wk = p => (Number(p.minutes) || 10) * 7 / C.everyDays(p.every) * (wkdays(p) ? 5 / 7 : 1), pmMin = p => Number(p.minutes) || 10;
  const often = p => (wkdays(p) && (Number(p.every.n) || 1) === 1 ? T('Every weekday') : T(C.everyLabel(p.every)));
  const nextOn = (d, p) => { let x = C.addEvery(d, p.every); if (wkdays(p)) while ([0, 6].includes(C.toDate(x).getDay())) x = plus(x, 1); return x; };   // same rule as the engine: a weekday check skips the weekend
  /* Checks nobody should be told to thin out: anything a law, permit, insurer or safety rule may ask for. Wide on purpose. */
  const guarded = p => !!(p.certified || ((window.AceTemplates && p.tpl && window.AceTemplates.get && window.AceTemplates.get(p.tpl)) || {}).keep || (p.steps || []).some(s => s.danger) || /boiler|hoist|crane|\blift|elevator|cutoff|relief|safety|guard|e-?stop|emergency|fire|sprinkler|extinguish|eyewash|alarm|gen-run|generator|lockout|loto|permit|insur|inspect|conveyor-weekly|ammonia|gas leak|legionella|tower-/i.test([p.tpl, p.title].concat((p.steps || []).map(s => s.text)).join(' ')));
  const fmt = (d, o) => C.toDate(d).toLocaleDateString(W.loc(), o);

  App.css('pm', `
.pmx-hero { padding: 16px; } .pmx-hero h1, .pmx-hero h2 { margin: 0; }
.pmx-load { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; } .pmx-load strong { font-size: 1.05rem; } .pmx-load p { flex: 1 0 100%; } .pmx-load b { font-size: 1.9rem; font-weight: 800; letter-spacing: -.02em; line-height: 1.05; white-space: nowrap; } .pmx-load p { margin: 0; color: var(--steel-muted); font-size: .92rem; line-height: 1.35; }
.pmx-wn { display: flex; align-items: center; gap: 4px; margin: 10px -8px 4px; } .pmx-wn button { flex: none; display: grid; place-items: center; width: 48px; height: 48px; border: 0; border-radius: 12px; background: none; color: #fff; cursor: pointer; } .pmx-wn button[disabled] { opacity: .3; } .pmx-wn div { flex: 1; text-align: center; } .pmx-wn b { display: block; } .pmx-wn small { color: var(--steel-muted); }
.pmx-strip { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; margin: 0 -8px; overscroll-behavior-x: contain; } .pmx-strip::-webkit-scrollbar { display: none; }
.pmx-week { flex: 0 0 100%; display: grid; grid-template-columns: repeat(7, 1fr); scroll-snap-align: start; padding: 0 2px; }
.pmx-d { display: flex; flex-direction: column; align-items: center; gap: 3px; min-height: 124px; padding: 8px 0; border: 0; border-radius: 14px; background: none; color: #fff; font: 700 1.05rem var(--font); cursor: pointer; -webkit-tap-highlight-color: transparent; }
.pmx-d small { font-size: .74rem; font-weight: 600; } .pmx-d .bar { flex: 1; width: 14px; display: flex; align-items: flex-end; } .pmx-d .bar i { width: 100%; min-height: 4px; border-radius: 5px; background: #8A8484; } .pmx-d .bar.zero i { visibility: hidden; } .pmx-d .n { font-size: .8rem; font-weight: 700; min-height: 1.2em; color: var(--steel-muted); }
.pmx-d.today u { text-decoration: none; display: grid; place-items: center; min-width: 30px; height: 26px; border-radius: 9px; background: var(--steel-3); } .pmx-d u { text-decoration: none; display: grid; place-items: center; height: 26px; } .pmx-d.late .bar i { background: var(--lv3); }
.pmx-d[aria-pressed="true"] { background: #fff; color: #17181A; } .pmx-d[aria-pressed="true"] small, .pmx-d[aria-pressed="true"] .n { color: #45474B; } .pmx-d[aria-pressed="true"] .bar i { background: #17181A; } .pmx-d[aria-pressed="true"].today u { background: #E1E2E5; } .pmx-d.past { opacity: .62; } .pmx-d.past .n svg { width: 14px; height: 14px; vertical-align: -2px; }
.pmx-list { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); overflow: hidden; } .pmx-list > li[hidden] { display: none !important; } .pmx-list > li { display: flex; align-items: center; gap: 4px; padding-right: 8px; } .pmx-list a:focus-visible, .pmx-m a:focus-visible, .pmx-lib summary:focus-visible { outline-offset: -4px; border-radius: 14px; } .pmx-list > li + li { border-top: 1px solid var(--line); }
.pmx-list a.go { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; min-height: 72px; padding: 10px 4px 10px 12px; color: inherit; text-decoration: none; } .pmx-list b { display: block; line-height: 1.25; overflow-wrap: anywhere; } .pmx-list small { display: block; margin-top: 2px; color: var(--muted); overflow-wrap: anywhere; } .pmx-list .btn { flex: none; padding: 0 12px; } .pmx-list .tag { margin-top: 5px; display: inline-block; max-width: 100%; }
.pmx-tip { display: flex; gap: 12px; align-items: flex-start; margin: 0 0 14px; padding: 14px; border-radius: 16px; background: color-mix(in srgb, var(--watch) 14%, var(--surface)); border: 1px solid color-mix(in srgb, var(--watch) 45%, var(--line)); } .pmx-tip p { margin: 2px 0 0; color: var(--ink-2); } .pmx-tip .ic { margin-top: 1px; } .pmx-tip.calm { background: var(--surface); border-color: var(--line); } .pmx-tip a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 700; }
@media (min-width: 900px) { .vhead .pmx-seg { margin: 0; padding: 3px; box-shadow: none; } .vhead .pmx-seg a { padding: 0 18px; } .view-pms .vhead { align-items: center; } }

.pmx-bar { display: grid; grid-template-columns: 1fr auto; gap: 6px 24px; align-items: center; } .pmx-bar .pmx-wn { margin: 0; } .pmx-bar .pmx-wn div { min-width: 190px; } .pmx-ev a[hidden] { display: none !important; } .pmx-ev small { display: block; font-weight: 500; font-size: .85rem; line-height: 1.25; color: var(--ink-2); } .pmx-ev { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0 0 12px; font-weight: 700; } .pmx-ev a { display: inline-flex; align-items: center; gap: 8px; min-height: 48px; padding: 0 14px 0 8px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line-2); color: inherit; text-decoration: none; --wk-a: 34px; font-weight: 600; }
.pmx-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border: 1px solid var(--line-2); border-radius: 18px; overflow: hidden; background: var(--line); gap: 1px; box-shadow: var(--shadow); }
.pmx-grid .hd { background: var(--surface-2); padding: 10px 12px; font-weight: 700; font-size: .88rem; color: var(--ink-2); }
.pmx-c { background: var(--surface); min-height: 124px; padding: 6px; display: flex; flex-direction: column; gap: 5px; min-width: 0; } .pmx-c.we { background: var(--surface-2); } .pmx-c.past { background: var(--surface-2); color: var(--muted); } .pmx-c.over { box-shadow: inset 0 0 0 3px var(--ink); }
.pmx-c .dh { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; min-height: 32px; padding: 0 6px; border: 0; border-radius: 8px; background: none; color: inherit; font: 800 1rem var(--font); text-align: left; cursor: pointer; } .pmx-c .dh:hover { background: var(--surface-2); } .pmx-c .dh small { font-weight: 600; color: var(--muted); font-size: .8rem; } .pmx-c.today .dh > span { background: var(--ink); color: var(--surface); padding: 2px 9px; border-radius: 8px; } .pmx-c div.dh { cursor: default; background: none; }
.pmx-p { display: flex; align-items: center; gap: 7px; min-height: 44px; padding: 3px 6px; border-radius: 10px; border: 1px solid var(--line-2); background: var(--surface); color: inherit; text-decoration: none; --wk-a: 32px; min-width: 0; } .pmx-p span.tx { min-width: 0; flex: 1; } .pmx-p b, .pmx-p small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .82rem; line-height: 1.2; } .pmx-p b { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; } .pmx-p small { color: var(--muted); font-size: .76rem; }
.pmx-p[draggable="true"] { cursor: grab; box-shadow: 0 1px 2px rgba(0,0,0,.12); } .pmx-p.drag { opacity: .4; } .pmx-p.rep { border-style: dashed; background: none; } .pmx-p.late { border-color: var(--lv4); background: color-mix(in srgb, var(--lv4) 10%, var(--surface)); } .pmx-p.late small { color: var(--ink-2); font-weight: 700; }
.pmx-c .mo { min-height: 32px; border: 0; background: none; color: var(--ink-2); font: 700 .82rem var(--font); cursor: pointer; text-align: left; padding: 0 6px; border-radius: 8px; } .pmx-c .mo:hover { background: var(--surface-2); } .pmx-c .dn { display: flex; align-items: center; gap: 6px; padding: 0 6px; font-weight: 600; font-size: .85rem; } .pmx-c .dn .ic { width: 16px; height: 16px; color: var(--ok-ink); }
.pmx-key { margin: 10px 4px 0; color: var(--muted); font-size: .88rem; }

.pmx-ms { display: grid; gap: 14px; } .pmx-m { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); overflow: hidden; } .pmx-m > header { display: flex; align-items: center; gap: 12px; padding: 12px; } .pmx-m > header a.nm { flex: 1; min-width: 0; color: inherit; text-decoration: none; min-height: 48px; display: flex; flex-direction: column; justify-content: center; } .pmx-m header b { font-size: 1.08rem; overflow-wrap: anywhere; } .pmx-m header small { color: var(--muted); }
.pmx-m .r { display: flex; align-items: center; gap: 10px; min-height: 60px; padding: 8px 12px 8px 16px; border-top: 1px solid var(--line); color: inherit; text-decoration: none; } .pmx-m .r b { display: block; overflow-wrap: anywhere; line-height: 1.25; } .pmx-m .r small { color: var(--muted); } .pmx-m .r.off { color: var(--muted); }
.pmx-bare { display: grid; gap: 10px; }
@media (min-width: 900px) { .pmx-ms { grid-template-columns: 1fr 1fr; align-items: start; } .pmx-bare { grid-template-columns: 1fr 1fr 1fr; } }

.pmx-pg { display: grid; gap: 0 22px; } .pmx-top { display: flex; gap: 14px; align-items: center; --wk-a: 104px; } .pmx-top .wk-art { color: #fff; } .pmx-top h1 { font-size: 1.5rem; margin: 0 0 4px; overflow-wrap: anywhere; } .pmx-top h1:focus { outline: none; } .pmx-top a { color: #fff; font-weight: 600; display: inline-flex; align-items: center; min-height: 32px; }
.pmx-facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 16px 0 0; } .pmx-facts dt { color: var(--steel-muted); font-size: .82rem; font-weight: 600; } .pmx-facts dd { margin: 2px 0 0; font-weight: 800; font-size: 1.08rem; line-height: 1.2; }
.pmx-safe { display: flex; align-items: center; gap: 10px; margin: 0 2px 10px; font-weight: 600; } .pmx-safe .ic { width: 20px; height: 20px; flex: none; }
.pmx-care { margin: 4px 0 16px; padding: 14px; border-radius: 18px; background: var(--surface); box-shadow: var(--shadow); } .pmx-care h2 { margin: 0 0 4px; font-size: 1.05rem; } .pmx-care p { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
.pmx-wk { margin: 18px 0 0; padding: 16px; border-radius: 18px; background: var(--surface); box-shadow: var(--shadow); } .pmx-wk h2 { margin: 0 0 2px; font-size: 1.15rem; } .pmx-wk p { margin: 0 0 8px; color: var(--ink-2); } .pmx-wk ol { position: relative; list-style: none; margin: 0; padding: 0; height: 180px; display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 4px; }
.pmx-wk li:not(.line) { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; min-width: 0; height: 100%; } .pmx-wk em { font-style: normal; font-weight: 750; font-size: .84rem; line-height: 20px; font-variant-numeric: tabular-nums; } .pmx-wk i { flex: none; width: min(34px, 76%); min-height: 2px; border-radius: 4px 4px 0 0; background: var(--ink-2); } .pmx-wk .over i { background: var(--lv4); } .pmx-wk small { flex: none; height: 24px; padding-top: 4px; white-space: nowrap; font-size: .78rem; color: var(--ink-2); }
.pmx-wk .line { position: absolute; left: 0; right: 0; height: 0; border-top: 2px dashed var(--ink); } .pmx-wk .line span { position: absolute; right: 0; bottom: 3px; padding: 1px 6px; border-radius: 6px; background: var(--ink); color: var(--surface); font-size: .8rem; font-weight: 700; }
.pmx-steps { list-style: none; margin: 0; padding: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); } .pmx-steps li { display: grid; grid-template-columns: 30px 1fr; gap: 0 12px; padding: 13px 14px; } .pmx-steps li + li { border-top: 1px solid var(--line); } .pmx-steps .num { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; background: var(--ink); color: var(--surface); font-weight: 800; font-size: .92rem; } .pmx-steps .num .ic { width: 18px; height: 18px; } .pmx-steps b { display: block; font-weight: 600; padding-top: 3px; overflow-wrap: anywhere; } .pmx-steps small { color: var(--muted); display: block; margin-top: 2px; }
.pmx-src { color: var(--ink-2); font-size: .94rem; } .pmx-src p { margin: 0 0 6px; overflow-wrap: anywhere; } .pmx-src a { display: flex; align-items: center; min-height: 40px; font-weight: 600; } .pmx-src small { color: var(--muted); display: block; margin-top: -4px; }
.pmx-tr { margin: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); padding: 14px; } .pmx-tr + .pmx-tr { margin-top: 12px; } .pmx-tr .h { display: flex; align-items: baseline; gap: 10px; } .pmx-tr .h span { flex: 1; font-weight: 700; } .pmx-tr .h b { font-size: 1.5rem; font-weight: 800; letter-spacing: -.01em; white-space: nowrap; } .pmx-tr .h b small { font-size: .85rem; font-weight: 600; color: var(--muted); } .pmx-tr svg { display: block; width: 100%; height: auto; margin: 8px 0 4px; touch-action: pan-y; } .pmx-tr figcaption { color: var(--muted); font-size: .88rem; min-height: 1.4em; }
.pmx-acts { display: flex; gap: 8px; margin: 0 0 16px; } .pmx-acts button { flex: 1; min-width: 0; min-height: 66px; padding: 8px 4px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; border: 1px solid var(--line-2); border-radius: 16px; background: var(--surface); color: var(--ink); font: 700 .82rem/1.15 var(--font); cursor: pointer; box-shadow: var(--shadow); } .pmx-acts button:active { transform: scale(.97); }
.pmx-link { display: flex; align-items: center; justify-content: center; min-height: 56px; margin-top: 10px; font-weight: 700; color: var(--ink-2); }
@media (min-width: 900px) { .pmx-pg { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); } .pmx-pg > .full { grid-column: 1 / -1; } .pmx-top { --wk-a: 128px; } .pmx-top h1 { font-size: 1.9rem; } .pmx-herow { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(260px, 1fr) 200px; gap: 24px; align-items: center; } .pmx-herow .pmx-facts { margin: 0; } .pmx-acts button { flex: 0 1 auto; flex-direction: row; min-height: 48px; padding: 0 18px; font-size: .95rem; gap: 8px; } }

.pmx-days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; } .pmx-days span { text-align: center; font-size: .78rem; font-weight: 700; color: var(--muted); } .pmx-days button { min-height: 58px; padding: 4px 0; border: 1px solid var(--line-2); border-radius: 12px; background: var(--surface); color: var(--ink); font: 800 1rem var(--font); cursor: pointer; } .pmx-days button small { display: block; font-size: .7rem; font-weight: 600; color: var(--muted); white-space: nowrap; overflow: hidden; } .pmx-days button.cur { background: var(--ink); border-color: var(--ink); color: var(--surface); } .pmx-days button.cur small { color: inherit; } .pmx-days button[disabled] { opacity: .3; border-color: transparent; }
.pmx-ed .chip { padding: 0 13px; } .pmx-es { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 14px; } .pmx-es li { padding: 0 0 14px; border-bottom: 1px solid var(--line); } .pmx-es .l1 { display: grid; grid-template-columns: 26px 1fr; gap: 8px; align-items: center; } .pmx-es .l1 > b { text-align: center; } .pmx-es .l2 { display: flex; gap: 6px; margin: 8px 0 0 34px; } .pmx-es select { flex: 1; min-width: 0; padding: 0 8px; } .pmx-es .l2 .btn { flex: none; width: 48px; padding: 0; } .pmx-es .lim { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 10px 0 0 34px; } .pmx-es .lim label { font-size: .82rem; margin-bottom: 4px; }
.pmx-sw { display: flex; align-items: center; gap: 12px; min-height: 56px; margin: 0; padding: 6px 0; font-size: 1rem; cursor: pointer; } .pmx-sw input { flex: none; } .pmx-sw + .pmx-sw { border-top: 1px solid var(--line); } .pmx-cust { display: grid; grid-template-columns: 96px 1fr; gap: 10px; margin-top: 10px; }

.pmx-types { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; } .pmx-types a { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 8px; min-height: 142px; padding: 12px 8px; text-align: center; border-radius: 18px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); color: inherit; text-decoration: none; font-weight: 700; line-height: 1.2; --wk-a: 78px; } .pmx-types a small { display: block; margin-top: 2px; font-weight: 500; color: var(--muted); }
.pmx-lib { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; } @media (min-width: 900px) { .pmx-lib { grid-template-columns: 1fr 1fr; align-items: start; } }
.pmx-lib > li { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; box-shadow: var(--shadow); overflow: hidden; } .pmx-lib label { display: flex; align-items: flex-start; gap: 12px; margin: 0; padding: 14px; cursor: pointer; color: var(--ink); min-height: 72px; } .pmx-lib input { width: 28px; height: 28px; flex: none; margin: 0; } .pmx-lib label b { display: block; font-size: 1.05rem; line-height: 1.25; } .pmx-lib label small { color: var(--muted); font-weight: 500; display: block; margin-top: 3px; } .pmx-lib label .ok-ink { font-weight: 700; }
.pmx-lib summary { display: flex; align-items: center; min-height: 48px; padding: 0 14px 0 54px; font-weight: 700; cursor: pointer; color: var(--ink-2); } .pmx-lib details { border-top: 1px solid var(--line); } .pmx-lib ol { margin: 0; padding: 0 16px 6px 74px; } .pmx-lib ol li { margin: 0 0 8px; } .pmx-lib ol small { color: var(--muted); display: block; } .pmx-lib .pmx-src { padding: 0 16px 10px 54px; }
.pmx-foot { display: flex; align-items: center; gap: 14px; background: none; border: 0; box-shadow: none; padding: 0; } .pmx-foot .btn { flex: 1; } .pmx-foot span { display: none; } @media (min-width: 900px) { .pmx-foot span { display: block; flex: 1; padding-left: 10px; font-weight: 700; } .pmx-foot .btn { flex: 0 0 340px; } }
`);

  // ---------- numbers ----------
  const Q = { days: 28 };
  // PM hours a week for the whole crew. An older setup saved one person's hours here; its own crew answer puts that right.
  const crewHours = site => { const h = Number(site.crewHours) || 0, c = site.crew; if (c && c.total) return h || c.total; return c && c.people > 1 && h === Number(c.hours) ? c.people * h : h; };
  /* Hours a week the schedule asks for, against the hours the crew has for PMs (from setup or the board). Nobody gave hours: PM work past a
   * third of everyone's 40 hours leaves little room for repairs, which is our own rule of thumb. level: 0 cannot say, 1 fits, 2 getting full, 3 a lot.
   * big: the PM that takes the most, leaving out checks nobody should thin out. */
  function fit(siteId) {
    const site = (siteId && S.site(siteId)) || S.currentSite(), load = C.load(site.id), have = crewHours(site) * 60, crew = C.people(site.id).length, each = crew ? load / crew : null, share = have ? load / have : each == null ? null : each / 2400;
    const big = C.pms(site.id).filter(p => !p.paused && !guarded(p) && S.machine(p.machineId)).sort((a, b) => wk(b) - wk(a))[0] || null, lim = have ? [1, .8] : [.35, .2];
    return { load, crew, have, each, level: share == null ? 0 : share > lim[0] ? 3 : share > lim[1] ? 2 : 1, big, bigWeek: big ? wk(big) : 0 };
  }
  function fitLine(f) {
    if (!f.load) return T('Nothing planned yet.');
    if (f.have) { const v = { have: mins(f.have), over: mins(f.load - f.have) }; return f.level === 3 ? T('The crew has {have} a week for PMs. That is {over} short.', v) : f.level === 2 ? T('The crew has {have} a week for PMs. It just fits.', v) : T('The crew has {have} a week for PMs. It fits.', v); }
    if (!f.crew) return T('Put names on the PMs and this shows if it fits the crew.');
    const each = mins(f.each);
    if (f.level === 3) return f.crew === 1 ? T('That is a lot for 1 person.') : T('That is a lot for {n} people: about {each} each.', { n: f.crew, each });
    if (f.level === 2) return f.crew === 1 ? T('It fits 1 person, with less room for repairs.') : T('About {each} each for {n} people. It fits, with less room for repairs.', { n: f.crew, each });
    return f.crew === 1 ? T('That fits 1 person, with room for repairs.') : T('About {each} each for {n} people. That leaves room for repairs.', { n: f.crew, each });
  }
  function tip(f, days) {
    if (f.level === 3) { const m = f.big && S.machine(f.big.machineId), row = window.AceAsk && window.AceAsk.row ? window.AceAsk.row({ load: true }, { tone: 'quiet' }) || '' : '';
      return `<div class="pmx-tip" data-tip="load">${ic('clock')}<div><b>${esc(T('This is a lot for the crew you have'))}</b><p>${esc((f.big ? T('"{pm}" on {machine} takes the most: {t} a week. If it keeps finding nothing, do it less often, or pause it on a machine you can live without for a day.', { pm: T(f.big.title), machine: m ? m.name : '', t: mins(f.bigWeek) }) + ' ' : '') + T('Never cut back a safety check or one the law, your permit or your insurer asks for.'))}</p>${f.big ? `<a href="${App.link('pmplan', f.big.id)}">${esc(T('Open that PM'))}</a>` : ''}</div></div>${row}`; }
    const work = days.slice(0, Q.days).map(d => ({ d, m: sum(d.items) })).filter(x => x.m), avg = work.reduce((a, x) => a + x.m, 0) / (work.length || 1), top = work.slice().sort((a, b) => b.m - a.m)[0];
    if (!top || top.m < Math.max(90, 60 * f.crew) || top.m < 2.5 * avg) return '';
    return `<div class="pmx-tip calm" data-tip="day">${ic('clock')}<div><b>${esc(T('{day} is a heavy day: {t}', { day: W.dayName(top.d.date), t: mins(top.m) }))}</b><p>${esc(T('Most days have about {t}. Move a PM or two to a lighter day.', { t: mins(avg) }))}</p></div></div>`;
  }
  // The next 12 weeks, every PM counted each time it comes back: daily, weekly and the yearly ones that land in between.
  function weekLoad(siteId) {
    const cal = C.calendar(siteId, 84), out = []; for (let i = 0; i < 12; i++) { const d = cal.slice(i * 7, i * 7 + 7), items = d.flatMap(x => x.items); out.push({ from: d[0].date, to: d[6].date, n: items.length, min: sum(items) }); } return out;
  }
  function weekChart(f) {
    const L = weekLoad(), max = Math.max(60, f.have * 1.1, ...L.map(x => x.min)), over = f.have ? L.filter(x => x.min > f.have) : [], top = L.slice().sort((a, b) => b.min - a.min)[0]; if (!top.min) return '';
    const say = f.have ? (over.length ? over.length === 1 ? T('The week of {d} asks for more than the crew has. Move a PM or two out of it.', { d: fmt(over[0].from, { month: 'short', day: 'numeric' }) }) : (over.length === 12 ? T('Every week asks for more than the crew has.') : T('{n} of the 12 weeks ask for more than the crew has.', { n: over.length })) : T('Every week fits the hours the crew has.')) : T('The fullest week starts {d}: {t}.', { d: fmt(top.from, { month: 'short', day: 'numeric' }), t: mins(top.min) });
    return `<section class="pmx-wk" data-weekload><h2>${esc(T('Hours of PMs, next 12 weeks'))}</h2><p>${esc(say)} ${esc(T('Every PM is counted each time it comes back.'))}</p><ol style="--n:12">${L.map((x, i) => { const o = f.have && x.min > f.have; return `<li class="${o ? 'over' : ''}" aria-label="${esc(T('Week of {d}: {n} PMs, {t}', { d: fmt(x.from, { month: 'short', day: 'numeric' }), n: x.n, t: mins(x.min) }))}"><em>${esc(String(Math.round(x.min / 6) / 10))}</em><i style="height:${(130 * x.min / max).toFixed(1)}px"></i><small>${esc(i % 2 ? '' : fmt(x.from, { month: 'short', day: 'numeric' }))}</small></li>`; }).join('')}${f.have ? `<li class="line" aria-hidden="true" style="bottom:${(24 + 130 * f.have / max).toFixed(1)}px"><span>${esc(T('Crew: {t}', { t: mins(f.have) }))}</span></li>` : ''}</ol></section>`;
  }
  const sum = items => items.reduce((a, x) => a + pmMin(x.pm), 0);
  // The one that can be moved is the next one; later ones only show where it comes back.
  const isNext = (p, date) => p.next === date || (date === C.today() && p.next < date);
  const lateBy = p => Math.max(0, C.diffDays(C.today(), p.next));
  const monday = d => minus(d, (C.toDate(d).getDay() + 6) % 7);
  function donePms() { const by = {}; C.jobs().forEach(w => { if (w.kind === 'pm' && w.status === 'done') { const d = C.ymd(w.done); (by[d] = by[d] || []).push(w); } }); return by; }

  // ---------- moving, skipping ----------
  function setDay(id, date) {
    const p = C.pm(id); if (!p || !C.isYmd(date) || C.diffDays(date, C.today()) < 0) return null; if (p.next === date) return p;
    const was = p.next; if (was <= C.today()) S.log(p.machineId, { tool: 'work', text: `Moved: ${p.title} from ${was} to ${date}.`, data: { pm: p.id, moved: true, due: was, by: C.me() } }, { save: false });   // moving a due PM leaves a trace
    C.updatePm(id, { next: date }); const j = C.openJobForPm(id); if (j) C.updateJob(j.id, { due: date });
    UI.toast(T('Moved to {day}', { day: W.dayName(date) })); return p;
  }
  function move(id) {
    const p = C.pm(id); if (!p) return Promise.resolve(null);
    const t = C.today(), start = monday(t), cal = new Map(C.calendar(null, 42).map(d => [d.date, sum(d.items.filter(x => x.pm.id !== id))])), m = S.machine(p.machineId), cells = [];
    for (let i = 0; i < 28; i++) { const d = plus(start, i), n = cal.get(d) || 0; cells.push(`<button type="button" data-d="${d}"${d < t ? ' disabled' : ''} class="${d === p.next ? 'cur' : ''}" aria-label="${esc(W.day(d, true) + (n ? ', ' + T('{t} planned', { t: mins(n) }) : ', ' + T('free')))}">${C.toDate(d).getDate()}<small>${d < t ? '' : n ? n >= 60 ? (Math.round(n / 6) / 10) + ' h' : n + ' m' : '&nbsp;'}</small></button>`); }
    return W.ask(T('Move to which day?'), `<p class="wk-sub"><b>${esc(T(p.title))}</b>${m ? '<br>' + esc(m.name) : ''}</p><div class="pmx-days">${[0, 1, 2, 3, 4, 5, 6].map(i => `<span aria-hidden="true">${esc(fmt(plus(start, i), { weekday: 'short' }))}</span>`).join('')}${cells.join('')}</div>
      <p class="hint">${esc(T('The small numbers show PM work already on that day.'))}</p><div class="field" style="margin-top:12px"><label for="pmMv">${esc(T('Or a later day'))}</label><input type="date" id="pmMv" min="${t}" value=""></div>`, (sh, fin) => {
      const go = d => { const r = setDay(id, d); if (!r) return; fin(r); App.refresh(); };
      sh.querySelectorAll('[data-d]').forEach(b => { b.onclick = () => go(b.dataset.d); }); sh.querySelector('#pmMv').onchange = e => go(e.target.value);
    });
  }
  const SKIP = ['The machine is not running', 'No time this week', 'Waiting for parts', 'Nobody here to do it'];
  const untouched = j => !(j.steps || []).some(C.stepAnswered) && !(j.notes || []).length && !(j.photos || []).length;
  function skip(id) {
    const p = C.pm(id); if (!p) return Promise.resolve(null); const j = C.openJobForPm(id);
    if (j && !untouched(j)) { UI.toast(T('This one is already started. Finish it first.')); App.go('job', j.id); return Promise.resolve(null); }
    const from = C.diffDays(p.next, C.today()) < 0 ? C.today() : p.next;
    return W.ask(T('Why skip it this time?'), `<p class="wk-sub">${esc(T('It comes back {day}. The reason goes in the machine\'s history.', { day: W.day(nextOn(from, p)) }))} ${esc(T('A skipped round counts as not done in PM on time, unless the machine was not running. If somebody did do it, finish it as a check.'))}</p><form><div class="wk-pick">${SKIP.map(r => `<button type="button" class="wk-opt row1" data-r="${esc(r)}">${esc(T(r))}</button>`).join('')}</div><div class="field" style="margin-top:14px"><label for="pmWhy">${esc(T('Something else'))}</label><input id="pmWhy" maxlength="200" autocomplete="off"></div><button class="btn btn-block" type="submit">${esc(T('Skip with this reason'))}</button></form>`, (sh, fin) => {
      const end = r => { if (j) C.removeJob(j.id); C.skipPm(id, r + (/[.!?]$/.test(r) ? '' : '.')); fin(p); UI.toast(T('Skipped. Next one {day}.', { day: W.day(p.next) })); App.refresh(); };
      sh.querySelectorAll('[data-r]').forEach(b => { b.onclick = () => end(b.dataset.r); });
      sh.querySelector('form').onsubmit = e => { e.preventDefault(); const i = sh.querySelector('#pmWhy'); if (!i.value.trim()) return i.focus(); end(i.value.trim()); };
    });
  }

  // ---------- #pms ----------
  let sel = null, page = 0, mq = '';
  const info = (p, more) => [often(p), mins(pmMin(p)), p.who].concat(more || []).filter(Boolean).join(' · ');
  const planHref = p => (C.diffDays(p.next, C.today()) <= 0 && !p.paused ? App.link('pmplan', p.id) : App.link('pm', p.id));
  const MANY = 25;
  function dayRows(d, items, done) {
    const rows = items.slice().sort((a, b) => lateBy(b.pm) - lateBy(a.pm) || a.machine.name.localeCompare(b.machine.name)).map(({ pm: p, machine: m }, i) => { const nx = isNext(p, d), late = nx && lateBy(p); return `<li data-pm="${esc(p.id)}"${i >= MANY ? ' hidden' : ''}><a class="go" href="${App.link('pm', p.id)}">${art(m)}<span class="grow"><b>${esc(T(p.title))}</b><small>${esc(m.name)}</small><small>${esc(info(p))}</small>${late ? `<span class="tag tag-late">${esc(App.lateText(late))}</span>` : ''}</span></a>${nx ? `<button class="btn btn-sm" data-move="${esc(p.id)}" aria-label="${esc(T('Move {pm}', { pm: T(p.title) }))}">${esc(T('Move'))}</button>` : ic('repeat', 'chev')}</li>`; });
    const old = (done || []).map(w => `<li><a class="go" href="${App.link('job', w.id)}">${art(S.machine(w.machineId))}<span class="grow"><b>${esc(T(w.title))}</b><small>${esc(w.machineName)}</small><small class="ok-ink">${esc(w.doneBy ? T('Done by {who}', { who: w.doneBy }) : T('Done'))}</small></span></a></li>`);
    return rows.length + old.length ? `<ul class="pmx-list">${rows.concat(old).join('')}</ul>${rows.length > MANY ? `<button class="btn btn-block" type="button" data-daymore>${esc(T('Show {n} more', { n: rows.length - MANY }))}</button>` : ''}` : '';
  }
  const range = s => fmt(s, { month: 'short', day: 'numeric' }) + ' ' + T('to') + ' ' + fmt(plus(s, 6), { month: 'short', day: 'numeric' });
  const loadHead = f => `<div class="pmx-load"><b>${esc(mins(f.load))}</b><strong>${esc(T('of PMs a week'))}</strong><p>${esc(fitLine(f))}</p></div>`;

  function calPhone(el, days, done, f) {
    const t = C.today(), start = monday(t), by = new Map(days.map(d => [d.date, d.items])), max = Math.max(45, ...days.slice(0, 35).map(d => sum(d.items))), weeks = [0, 1, 2, 3, 4].map(i => plus(start, 7 * i));
    if (!sel || sel < start || sel > plus(start, 34)) sel = t; let at = Math.floor(C.diffDays(sel, start) / 7);
    el.innerHTML = `<section class="steel pmx-hero">${loadHead(f)}<div class="pmx-wn"><button data-w="-1" aria-label="${esc(T('Earlier week'))}">${ic('back')}</button><div aria-live="polite"><b></b><small></small></div><button data-w="1" aria-label="${esc(T('Later week'))}">${ic('chev', 'ic')}</button></div>
      <div class="pmx-strip" tabindex="-1">${weeks.map(w => `<div class="pmx-week">${[0, 1, 2, 3, 4, 5, 6].map(i => { const d = plus(w, i), it = by.get(d) || [], m = sum(it), dn = (done[d] || []).length, past = d < t, late = d === t && it.some(x => lateBy(x.pm)); return `<button class="pmx-d${d === t ? ' today' : ''}${past ? ' past' : ''}${late ? ' late' : ''}" data-d="${d}" aria-pressed="false" aria-label="${esc(W.day(d, true) + ', ' + (past ? T('{n} done', { n: dn }) : it.length ? T('{n} PMs, {t}', { n: it.length, t: mins(m) }) : T('free')))}"><small>${esc(fmt(d, { weekday: 'short' }))}</small><u>${C.toDate(d).getDate()}</u><span class="bar${m && !past ? '' : ' zero'}"><i style="height:${Math.round(100 * m / max)}%"></i></span><span class="n">${past ? dn ? ic('check') + dn : '' : it.length || ''}</span></button>`; }).join('')}</div>`).join('')}</div></section>${tip(f, days)}<div data-day></div>${weekChart(f)}`;
    const strip = el.querySelector('.pmx-strip'), dayEl = el.querySelector('[data-day]'), nb = el.querySelectorAll('[data-w]');
    const wn = () => { const w = weeks[at], tot = days.filter(d => d.date >= w && d.date <= plus(w, 6)).reduce((a, d) => a + sum(d.items), 0); el.querySelector('.pmx-wn b').textContent = at === 0 ? T('This week') : at === 1 ? T('Next week') : range(w); el.querySelector('.pmx-wn small').textContent = tot ? at === 0 ? T('{t} still to do', { t: mins(tot) }) : T('{t} planned', { t: mins(tot) }) : T('Nothing planned'); nb[0].disabled = at === 0; nb[1].disabled = at === weeks.length - 1; };
    const paint = () => { el.querySelectorAll('.pmx-d').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.d === sel))); const it = by.get(sel) || [], dn = done[sel] || [], m = sum(it);
      dayEl.innerHTML = `<div class="wk-day"><h2>${esc(W.dayName(sel) === W.day(sel) ? W.day(sel, true) : W.dayName(sel))}</h2><small>${esc(m ? mins(m) : '')}</small></div>${dayRows(sel, it, dn) || W.none('check', T('Nothing planned'), sel < t ? T('No PMs were done that day.') : T('A free day. Good for catching up or for moving a PM here.'))}`; wireMoves(dayEl); };
    el.querySelectorAll('.pmx-d').forEach(b => { b.onclick = () => { sel = b.dataset.d; paint(); }; });
    const to = (i, smooth) => { const x = i * (strip.clientWidth || 0); if (strip.scrollTo) strip.scrollTo({ left: x, behavior: smooth ? 'smooth' : 'auto' }); at = i; wn(); };
    nb.forEach(b => { b.onclick = () => to(Math.max(0, Math.min(weeks.length - 1, at + Number(b.dataset.w))), !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)); });
    let tm; strip.onscroll = () => { clearTimeout(tm); tm = setTimeout(() => { const i = strip.clientWidth ? Math.round(strip.scrollLeft / strip.clientWidth) : at; if (i !== at) { at = i; wn(); } }, 90); };
    to(at); paint();
  }
  const wireMoves = root => { root.querySelectorAll('[data-move]').forEach(b => { b.onclick = () => move(b.dataset.move); }); const m = root.querySelector('[data-daymore]'); if (m) m.onclick = () => { root.querySelectorAll('.pmx-list > li[hidden]').forEach(x => { x.hidden = false; }); m.remove(); }; };

  function calWide(el, done, f) {
    const t = C.today(), start = plus(monday(t), 28 * page), n = Math.max(28, C.diffDays(plus(start, 35), t)), days = C.calendar(null, n), by = new Map(days.map(d => [d.date, d.items])), daily1 = p => C.everyDays(p.every) === 1;
    const every = C.pms().filter(p => !p.paused && daily1(p) && S.machine(p.machineId));
    const chip = (x, d) => { const p = x.pm, nx = isNext(p, d), late = nx && lateBy(p); return `<a class="pmx-p${nx ? '' : ' rep'}${late ? ' late' : ''}" href="${planHref(p)}" ${nx ? `draggable="true" data-drag="${esc(p.id)}"` : 'draggable="false"'} title="${esc(x.machine.name + ': ' + T(p.title) + ', ' + mins(pmMin(p)))}">${art(x.machine, 32)}<span class="tx"><b>${esc(x.machine.name)}</b><small>${esc(late ? App.lateText(late) : T(p.title))}</small></span></a>`; };
    const cells = []; for (let i = 0; i < 35; i++) { const d = plus(start, i), past = d < t, it = (by.get(d) || []).filter(x => !daily1(x.pm)).sort((a, b) => lateBy(b.pm) - lateBy(a.pm) || isNext(b.pm, d) - isNext(a.pm, d)), dn = done[d] || [], every1 = by.get(d) || [], m = sum(every1), dt = C.toDate(d), label = dt.getDate() === 1 || i === 0 ? fmt(d, { month: 'short', day: 'numeric' }) : dt.getDate(), top = d === t ? 5 : 3, cap = it.length > top ? top - 1 : top;
      cells.push(`<div class="pmx-c${past ? ' past' : ''}${d === t ? ' today' : ''}${i % 7 > 4 ? ' we' : ''}" data-day="${d}">${past ? `<div class="dh"><span>${esc(label)}</span></div>${dn.length ? `<div class="dn">${ic('check')}${esc(T('{n} done', { n: dn.length }))}</div>` : ''}` : `<button class="dh" data-open="${d}" aria-label="${esc(W.day(d, true) + ', ' + (every1.length ? T('{n} PMs, {t}', { n: every1.length, t: mins(m) }) : T('free')))}"><span>${esc(label)}</span><small>${m ? esc(mins(m)) : ''}</small></button>${it.slice(0, cap).map(x => chip(x, d)).join('')}${it.length > cap ? `<button class="mo" data-open="${d}">${esc(T('{n} more', { n: it.length - cap }))}</button>` : ''}`}</div>`); }
    el.innerHTML = `<section class="steel pmx-hero pmx-bar">${loadHead(f)}<div class="pmx-wn"><button data-pg="-1" aria-label="${esc(T('Earlier'))}"${page <= 0 ? ' disabled' : ''}>${ic('back')}</button><div><b>${esc(fmt(start, { month: 'short', day: 'numeric' }) + ' ' + T('to') + ' ' + fmt(plus(start, 34), { month: 'short', day: 'numeric' }))}</b><small>${esc(page ? T('{n} weeks ahead', { n: page * 4 }) : T('The next 5 weeks'))}</small></div><button data-pg="1" aria-label="${esc(T('Later'))}"${page >= 11 ? ' disabled' : ''}>${ic('chev', 'ic')}</button></div></section>${page && f.level < 3 ? '' : tip(f, days)}
      ${every.length ? `<div class="pmx-ev">${esc(T('Daily checks'))} ${every.map((p, i) => { const m = S.machine(p.machineId); return `<a href="${planHref(p)}"${every.length > 6 && i > 4 ? ' hidden' : ''}>${art(m, 34)}<span>${esc(m.name)}<small>${esc(T(p.title))}, ${esc(mins(pmMin(p)))}</small></span></a>`; }).join('')}${every.length > 6 ? `<button class="btn" type="button" data-evmore>${esc(T('Show {n} more', { n: every.length - 5 }))}</button>` : ''}</div>` : ''}
      <div class="pmx-grid">${[0, 1, 2, 3, 4, 5, 6].map(i => `<div class="hd">${esc(fmt(plus(start, i), { weekday: 'long' }))}</div>`).join('')}${cells.join('')}</div>
      <p class="pmx-key">${esc(T('Drag a PM to another day, or click a day to see it all. Dashed ones are where a PM comes back; they move with it.'))} ${esc(T('The hours on each day count the daily checks too.'))}</p>${weekChart(f)}`;
    const em = el.querySelector('[data-evmore]'); if (em) em.onclick = () => { el.querySelectorAll('.pmx-ev a[hidden]').forEach(a => { a.hidden = false; }); em.remove(); };
    el.querySelectorAll('[data-pg]').forEach(b => { b.onclick = () => { page += Number(b.dataset.pg); App.refresh(); }; });
    el.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => { const d = b.dataset.open, sh = UI.sheet(W.day(d, true), dayRows(d, by.get(d) || [], done[d]) || `<p class="wk-sub">${esc(T('Nothing planned. Drag a PM here to use the day.'))}</p>`); wireMoves(sh); sh.querySelectorAll('a').forEach(a => a.addEventListener('click', () => UI.close())); }; });
    let cur = null;
    el.querySelectorAll('[data-drag]').forEach(a => { a.addEventListener('dragstart', e => { cur = a.dataset.drag; a.classList.add('drag'); if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', cur); } }); a.addEventListener('dragend', () => { cur = null; a.classList.remove('drag'); el.querySelectorAll('.over').forEach(o => o.classList.remove('over')); }); });
    el.querySelectorAll('.pmx-c').forEach(c => { if (c.dataset.day < t) return;
      c.addEventListener('dragover', e => { if (cur) { e.preventDefault(); c.classList.add('over'); } }); c.addEventListener('dragleave', e => { if (!c.contains(e.relatedTarget)) c.classList.remove('over'); });
      c.addEventListener('drop', e => { e.preventDefault(); if (cur) { const id = cur; cur = null; setDay(id, c.dataset.day); App.refresh(); } }); });
  }

  function byMachine(el) {
    const site = S.currentSite();
    el.innerHTML = `<div class="wk-find">${ic('search')}<input type="search" value="${esc(mq)}" placeholder="${esc(T('Find a machine or a PM'))}" aria-label="${esc(T('Find a machine or a PM'))}" autocomplete="off"></div><div data-list></div>`;
    const box = el.querySelector('[data-list]'), n = s => String(s || '').toLowerCase();
    const paint = () => {
      const has = [], bare = []; site.machines.forEach(m => { const ps = C.pmsFor(m.id); const words = n([m.name, m.tag, C.areaOf(m)].concat(ps.map(p => p.title + ' ' + T(p.title) + ' ' + p.who)).join(' ')); if (!n(mq).split(/\s+/).every(x => words.includes(x))) return; (ps.length ? has : bare).push({ m, ps }); });
      const first = x => x.ps.filter(p => !p.paused).map(p => p.next).sort()[0] || '9'; has.sort((a, b) => first(a) < first(b) ? -1 : 1); const cr = { A: 0, B: 1, C: 2 }; bare.sort((a, b) => (cr[C.critOf(a.m)] || 0) - (cr[C.critOf(b.m)] || 0) || a.m.name.localeCompare(b.m.name));
      const row = p => { const l = p.paused ? 0 : lateBy(p); return `<a class="r${p.paused ? ' off' : ''}" href="${planHref(p)}"><span class="grow"><b>${esc(T(p.title))}</b><small>${esc(info(p))}</small></span>${p.paused ? `<span class="tag">${esc(T('Paused'))}</span>` : l ? `<span class="tag tag-late">${esc(App.lateText(l))}</span>` : `<span class="tag">${esc(T(C.dueLabel(p.next)))}</span>`}${ic('chev', 'chev')}</a>`; };
      box.innerHTML = (has.length ? `<div class="pmx-ms">${has.map(({ m, ps }) => `<section class="pmx-m"><header>${art(m)}<a class="nm" href="${App.link('machine', m.id)}"><b>${esc(m.name)}</b><small>${esc([C.areaOf(m), T('{t} a week', { t: mins(ps.filter(p => !p.paused).reduce((a, p) => a + wk(p), 0)) })].filter(Boolean).join(' · '))}</small></a><button class="btn btn-sm" data-new="${esc(m.id)}" aria-label="${esc(T('Add a PM to {machine}', { machine: m.name }))}">${ic('plus')}</button></header>${ps.slice().sort((a, b) => a.next < b.next ? -1 : 1).map(row).join('')}</section>`).join('')}</div>` : '')
        + (bare.length ? `<div class="sec"><h2>${esc(T('No PMs yet'))}</h2><small>${esc(bare.length === 1 ? T('1 machine') : T('{n} machines', { n: bare.length }))}</small></div><div class="pmx-bare">${bare.map(({ m }) => `<a class="todo" href="${App.link('templates', m.id)}">${art(m)}<span class="grow"><b>${esc(m.name)}</b><small>${esc(T('Pick from ready-made PMs'))}</small></span>${ic('chev', 'chev')}</a>`).join('')}</div>` : '')
        || (mq ? W.none('search', T('Nothing matches "{q}"', { q: mq }), T('Try a machine name or a word from the PM.')) : '');
      box.querySelectorAll('[data-new]').forEach(b => { b.onclick = () => edit(null, { machineId: b.dataset.new }); });
    };
    el.querySelector('input').oninput = e => { mq = e.target.value.trim(); paint(); }; paint();
  }
  App.view('pms', { tab: 'work', title: 'PMs', wide: true, render(el, arg) {
    const site = S.currentSite(), big = W.wide(), tab = arg === 'machines' ? 'machines' : 'cal', any = C.pms().length, seg = `<nav class="wk-seg pmx-seg" aria-label="${esc(T('How to show it'))}"><a href="#pms"${tab === 'cal' ? ' aria-current="page"' : ''}>${esc(T('Calendar'))}</a><a href="#pms-machines"${tab === 'cal' ? '' : ' aria-current="page"'}>${esc(T('By machine'))}</a></nav>`;
    el.innerHTML = `${App.head(T('PMs'), '', `${big ? seg + `<a class="btn" href="#templates">${ic('list')}${esc(T('PM library'))}</a>` : ''}<button class="btn${big ? ' btn-primary' : ''}" data-add>${ic('plus')}${esc(T('Add a PM'))}</button>`)}
      ${site.machines.length ? W.unchecked() : ''}${big || !site.machines.length ? '' : seg}<div data-b></div>${big ? '' : `<a class="wk-plan" href="#templates">${ic('list')}<span class="grow"><b>${esc(T('PM library'))}</b><small>${esc(T('Ready-made PMs for common machines'))}</small></span>${ic('chev', 'chev')}</a>`}`;
    const b = el.querySelector('[data-b]'); el.querySelector('[data-add]').onclick = () => edit(null, {});
    if (!site.machines.length) b.innerHTML = W.none('list', T('Add a machine first'), T('A PM belongs to a machine. Add one, then pick its PMs from the library.'), `<a class="btn btn-primary" href="#setup">${esc(T('Add machines'))}</a>`);
    else if (tab === 'machines') byMachine(b);
    else if (!any) b.innerHTML = W.none('repeat', T('No PMs yet'), T('Start with your most important machine. The library has a first set ready for it.'), `<a class="btn btn-primary" href="#templates">${esc(T('Open the PM library'))}</a>`);
    else { const f = fit(), done = donePms(); if (big) calWide(b, done, f); else calPhone(b, C.calendar(null, 42), done, f); }
  } });

  // ---------- one PM ----------
  let nowId = null;
  const isDue = p => !p.paused && C.isYmd(p.next) && C.diffDays(p.next, C.today()) <= 0;
  function doNow(id) { nowId = id; App.go('pm', id); }
  function gone(el) { el.innerHTML = `${App.backBtn('PMs', '#pms')}${W.none('search', T('This PM is not here'), T('It may have been deleted, or it belongs to another site.'), `<a class="btn" href="#pms">${esc(T('See all PMs'))}</a>`)}`; }
  function limits(s) { const u = s.unit ? ' ' + T(s.unit) : '', lo = s.dir === 'low', o = []; if (s.warn != null) o.push(T(lo ? 'Watch at {v} or less' : 'Watch at {v} or more', { v: s.warn + u })); if (s.alert != null) o.push(T(lo ? 'trouble at {v} or less' : 'trouble at {v} or more', { v: s.alert + u })); return o.join(', '); }
  const stepRow = (s, i) => `<li><span class="num">${i + 1}</span><span><b>${esc(T(s.text))}</b>${s.kind === 'reading' ? `<small>${esc([T('Write down the number') + (s.unit ? ' (' + T(s.unit) + ')' : ''), limits(s)].filter(Boolean).join('. '))}</small>` : s.kind === 'photo' ? `<small>${esc(T('Take a photo'))}</small>` : ''}</span></li>`;
  // Where a PM comes from: plain text (one source a line, "Name (says): https://..."), one { name, url, says } or a list. Only web links become links.
  function sources(src) {
    const link = (n, u) => /^https?:\/\//i.test(u || '') ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(n || u)}</a>` : esc(n || ''), says = x => x === 'interval' ? T('gives this timing') : x === 'task only' ? T('covers the work, the timing is ours') : x || '';
    const one = (n, u, x) => `<p>${link(n, u)}${x && /^https?:\/\//i.test(u || '') ? `<small>${esc(says(x))}</small>` : ''}</p>`, site = u => u.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
    return (Array.isArray(src) ? src : [src]).map(x => {
      if (!x) return ''; if (typeof x === 'object') return one(x.name, x.url, x.says);
      return String(x).split('\n').filter(l => l.trim()).map(l => { const k = l.match(/^(.*?)(?: \((interval|task only)\))?: (https?:\/\/\S+)$/); return k ? one(k[1], k[3], k[2]) : `<p>${l.replace(/\s*\((interval|task only)\)/g, '').split(/(https?:\/\/[^\s)]+)/).map((t, i) => i % 2 ? link(site(t), t) : esc(T(t))).join('')}</p>`; }).join('');
    }).join('');
  }
  const RULE = () => T("This is a starting point. The maker's manual and your site's rules win.");
  function trend(id) {
    const p = C.pm(id); if (!p) return []; const done = C.jobsFor(p.machineId).filter(w => w.pmId === id && w.status === 'done').sort((a, b) => a.done - b.done), num = v => parseFloat(String(v == null ? '' : v).replace(/,/g, ''));
    return p.steps.filter(s => s.kind === 'reading').map(s => ({ text: s.text, unit: s.unit || '', warn: s.warn, alert: s.alert, dir: s.dir, points: done.map(w => { const x = (w.steps || []).find(y => y.id === s.id) || (w.steps || []).find(y => y.kind === 'reading' && y.text === s.text); return { t: w.done, v: x ? num(x.value) : NaN }; }).filter(q => isFinite(q.v)).slice(-24) }));
  }
  const nf = v => String(Math.round(v * 100) / 100);
  function chart(r) {
    const P = r.points, last = P[P.length - 1]; if (!last) return '';
    const u = r.unit ? ' ' + T(r.unit) : '', lim = [['warn', T('Watch'), '--watch'], ['alert', T('Trouble'), '--alert']].filter(k => r[k[0]] != null);
    if (P.length < 2) return `<figure class="pmx-tr"><div class="h"><span>${esc(T(r.text))}</span><b>${esc(nf(last.v))}<small>${esc(u)}</small></b></div><figcaption>${esc(T('One reading so far. The line starts with the next one.'))}</figcaption></figure>`;
    const w = 340, h = 104, L = 8, R = 84, vals = P.map(p => p.v).concat(lim.map(k => r[k[0]])); let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo || Math.abs(hi) || 1) * .12; lo -= pad; hi += pad;
    const x = i => L + (w - L - R) * i / (P.length - 1), y = v => 8 + (h - 16) * (1 - (v - lo) / (hi - lo)), ly = lim.map(k => y(r[k[0]])); if (ly.length === 2 && Math.abs(ly[0] - ly[1]) < 14) { const up = ly[0] < ly[1] ? 0 : 1, mid = (ly[0] + ly[1]) / 2; ly[up] = mid - 7; ly[1 - up] = mid + 7; }
    return `<figure class="pmx-tr" data-tr='${esc(JSON.stringify({ L, w: w - L - R, P, u }))}'><div class="h"><span>${esc(T(r.text))}</span><b>${esc(nf(last.v))}<small>${esc(u)}</small></b></div>
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(T('{n} readings of {what}, from {a} to {b}', { n: P.length, what: T(r.text), a: nf(P[0].v) + u, b: nf(last.v) + u }))}">${lim.map((k, i) => `<line x1="${L}" x2="${w - R + 4}" y1="${y(r[k[0]])}" y2="${y(r[k[0]])}" stroke="var(${k[2]})" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${w - R + 9}" y="${ly[i] + 4}" font-size="12" font-weight="600" fill="var(--ink-2)">${esc(k[1] + ' ' + nf(r[k[0]]))}</text>`).join('')}
      <polyline points="${P.map((p, i) => x(i).toFixed(1) + ',' + y(p.v).toFixed(1)).join(' ')}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle class="pt" data-ys="${P.map(p => y(p.v).toFixed(1)).join(' ')}" cx="${x(P.length - 1)}" cy="${y(last.v)}" r="5" fill="var(--ink)" stroke="var(--surface)" stroke-width="2"/></svg>
      <figcaption>${esc(T('Last {n} readings, {a} to {b}', { n: P.length, a: W.day(C.ymd(P[0].t)), b: W.day(C.ymd(last.t)) }))}</figcaption></figure>`;
  }
  function wireCharts(root) {
    root.querySelectorAll('[data-tr]').forEach(f => { const d = JSON.parse(f.dataset.tr), svg = f.querySelector('svg'), c = f.querySelector('figcaption'), pt = f.querySelector('.pt'), base = c.textContent, ys = pt.dataset.ys.split(' '), n = d.P.length;
      const at = i => { pt.setAttribute('cx', d.L + d.w * i / (n - 1)); pt.setAttribute('cy', ys[i]); }, show = e => { const b = svg.getBoundingClientRect(); if (!b.width) return; const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left) * 340 / b.width - d.L) / d.w * (n - 1)))); at(i); c.textContent = W.day(C.ymd(d.P[i].t)) + ': ' + nf(d.P[i].v) + d.u; };
      svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show); svg.addEventListener('pointerleave', () => { at(n - 1); c.textContent = base; }); });
  }
  function past(p) {
    const done = C.jobsFor(p.machineId).filter(w => w.pmId === p.id && w.status === 'done').map(w => ({ t: w.done, w })), m = S.machine(p.machineId);
    ((m && m.log) || []).forEach(e => { if (e.data && e.data.pm === p.id && (e.data.skipped || e.data.moved)) done.push({ t: e.t, e }); });
    return done.sort((a, b) => b.t - a.t);
  }
  function pastRow({ t, w, e }, p) {
    if (e) { const why = e.data.skipped ? (e.text.split(').')[1] || '').trim() : ''; return `<li><a href="${App.link('machine', p.machineId)}"><span class="mk no">${ic(e.data.skipped ? 'x' : 'repeat')}</span><span><b>${esc(T(e.data.skipped ? 'Skipped' : 'Moved to another day'))}</b><small>${esc(W.dayName(C.ymd(t)))}</small>${why ? `<p>${esc(T(why.replace(/\.$/, '')))}</p>` : ''}</span><small class="rt">${esc(e.data.by || '')}</small></a></li>`; }
    const bad = C.badSteps(w), late = w.due ? C.diffDays(C.ymd(w.done), w.due) : 0;
    return `<li><a href="${App.link('job', w.id)}"><span class="mk${bad.length ? ' found' : ''}">${ic(bad.length ? 'search' : 'check')}</span><span><b>${esc(W.dayName(C.ymd(t)))}</b><small>${esc(bad.length ? T('Found: {what}', { what: bad.map(s => T(s.text)).join(', ') }) : T('Nothing found'))}${late > C.graceDays(p.every) ? ' · ' + esc(App.lateText(late)) : ''}</small></span><small class="rt">${esc(w.doneBy || '')}${w.minutes ? '<br>' + esc(mins(w.minutes)) : ''}</small></a></li>`;
  }
  // One calm line for each thing that applies. A locked, certified PM shows both.
  const safety = p => [[p.lockout, 'lock', 'Lock it out and try it before you start.'], [p.qualified, 'bolt', 'Electrical work is for a qualified electrician.'], [p.certified, 'user', 'Book a specialist for the parts marked for them.']].filter(x => x[0]).map(x => `<p class="pmx-safe">${ic(x[1])}<span>${esc(T(x[2]))}</span></p>`).join('')
    + (p.care ? `<div class="pmx-care"><h2>${esc(T('Before you start'))}</h2><p>${esc(T(p.care))}</p></div>` : '');
  const aceFor = p => ((p.qualified || p.certified) && window.AceAsk && window.AceAsk.row ? window.AceAsk.row({ pm: p }, { tone: 'quiet' }) || '' : '');

  let allPast = null;
  function planPage(el, p) {
    const m = S.machine(p.machineId), rows = past(p), tr = trend(p.id).map(chart).join(''), late = p.paused ? 0 : lateBy(p), show = allPast === p.id ? rows : rows.slice(0, 6), src = sources(p.src);
    const start = `<button class="btn btn-primary big btn-block" data-a="now">${esc(isDue(p) ? T('Start this PM') : T('Do it now'))}</button>`;
    el.innerHTML = `${App.backBtn('PMs', '#pms')}<div class="pmx-pg"><section class="steel full"><div class="pmx-herow"><div class="pmx-top">${art(m, 128)}<div class="grow"><h1>${esc(T(p.title))}</h1>${m ? `<a href="${App.link('machine', m.id)}">${esc(m.name)}</a>` : ''}</div></div>
        <dl class="pmx-facts"><div><dt>${esc(T('Next'))}</dt><dd>${esc(p.paused ? T('Paused') : late ? App.lateText(late) : T(C.dueLabel(p.next)))}</dd></div><div><dt>${esc(T('How often'))}</dt><dd>${esc(often(p))}</dd></div><div><dt>${esc(T('About how long'))}</dt><dd>${esc(mins(pmMin(p)))}</dd></div></dl>${W.wide() ? `<div>${p.paused ? '' : start}</div>` : ''}</div></section>
      <div class="pmx-acts full">${p.paused ? '' : `<button data-a="move">${ic('today')}${esc(T('Move'))}</button><button data-a="skip">${ic('<path d="m5 6 7 6-7 6zM17 6v12"/>')}${esc(T('Skip this time'))}</button><button data-a="pause">${ic('<path d="M9 6v12M15 6v12"/>')}${esc(T('Pause'))}</button>`}<button data-a="edit">${ic('edit')}${esc(T('Edit'))}</button></div>
      ${p.paused ? `<div class="pmx-tip calm full">${ic('wait')}<div class="grow"><b>${esc(T('This PM is paused'))}</b><p>${esc(T('It will not come due until you start it again.'))}</p></div><button class="btn btn-dark" data-a="resume">${esc(T('Start it again'))}</button></div>` : ''}
      <div>${p.tpl ? W.unchecked() : ''}${safety(p)}<div class="sec" style="margin-top:6px"><h2>${esc(T('Steps'))}</h2><small>${esc(p.who ? T('{who} does this one', { who: p.who }) : T('No name on it yet'))}</small></div>${p.steps.length ? `<ol class="pmx-steps">${p.steps.map(stepRow).join('')}</ol>` : `<p class="muted">${esc(T('No steps yet. Tap Edit to add some.'))}</p>`}${aceFor(p)}
        <div class="sec"><h2>${esc(T('Where the timing comes from'))}</h2></div><div class="pmx-src">${p.changed && src ? `<p><b>${esc(T('Changed by your plant. It started from:'))}</b></p>` : ''}${src || `<p>${esc(T('Set by your team.'))}</p>`}<p>${esc(RULE())}</p></div></div>
      <div>${tr ? `<div class="sec" style="margin-top:6px"><h2>${esc(T('Readings'))}</h2></div>${tr}` : ''}<div class="sec"${tr ? '' : ' style="margin-top:6px"'}><h2>${esc(T('Past times'))}</h2><small>${esc(rows.length ? T('{n} on record', { n: rows.length }) : '')}</small></div>${rows.length ? `<ul class="wk-done">${show.map(r => pastRow(r, p)).join('')}</ul>${rows.length > show.length ? `<button class="btn btn-block" style="margin-top:10px" data-a="all">${esc(T('Show all'))}</button>` : ''}` : `<p class="muted">${esc(T('Not done yet. Each time shows here with the readings.'))}</p>`}
        <button class="btn btn-ghost btn-block" style="margin-top:18px" data-a="del">${ic('trash')}${esc(T('Delete this PM'))}</button></div></div>${p.paused || W.wide() ? '' : `<div class="sticky-act">${start}</div>`}`;
    wireCharts(el);
    const act = { now: () => { const j = C.openJobForPm(p.id); if (j) App.go('job', j.id); else doNow(p.id); }, move: () => move(p.id), edit: () => edit(p.id), skip: () => skip(p.id), all: () => { allPast = p.id; App.refresh(); },
      pause: () => { const j = C.openJobForPm(p.id); if (j && !untouched(j)) { UI.toast(T('This one is already started. Finish it first.')); return App.go('job', j.id); } if (j) C.removeJob(j.id); C.updatePm(p.id, { paused: true }); UI.toast(T('Paused')); App.go('pmplan', p.id, true); },
      resume: () => { C.updatePm(p.id, { paused: false, next: p.next < C.today() ? C.today() : p.next }); UI.toast(T('Back on the calendar')); App.go('pmplan', p.id, true); },
      del: async () => { if (!await UI.confirm(T('Delete this PM?'), T('It stops coming back. What was already done stays in the machine\'s history. If you only want a break, pause it.'), T('Delete'))) return; const j = C.openJobForPm(p.id); if (j && untouched(j)) C.removeJob(j.id); C.removePm(p.id); UI.toast(T('PM deleted')); App.go('pms', null, true); } };
    el.querySelectorAll('[data-a]').forEach(b => { b.onclick = act[b.dataset.a]; });
  }
  function jobPage(el, p) {
    const job = window.AceJob && window.AceJob.renderPmJob;
    if (job) { el.classList.remove('wide'); el.classList.add('view-job'); const mn = document.querySelector('.ace-main'); if (mn) mn.classList.remove('wide'); const box = document.createElement('div'); el.append(box); job(box, p.id); }
    else { const m = S.machine(p.machineId); el.innerHTML = `${App.head(T(p.title), m ? m.name : '')}${safety(p)}<ol class="pmx-steps">${p.steps.map(stepRow).join('')}</ol><div class="sticky-act"><button class="btn btn-primary big btn-block" data-start>${esc(T('Start'))}</button></div>`; el.querySelector('[data-start]').onclick = () => { const j = C.startPm(p.id); if (j) App.go('job', j.id, true); }; }
    const a = document.createElement('a'); a.className = 'pmx-link'; a.href = App.link('pmplan', p.id); a.textContent = T('Schedule, past times and changes'); el.append(a);
  }
  App.view('pm', { tab: 'work', title: id => { const p = C.pm(id); return p && (isDue(p) || nowId === id) ? 'PM check' : 'PM'; }, wide: true, leave() { nowId = null; }, render(el, id) { const p = C.pm(id); if (!p) return gone(el); if (isDue(p) || nowId === id) jobPage(el, p); else planPage(el, p); } });
  App.view('pmplan', { tab: 'work', title: 'PM', wide: true, render(el, id) { const p = C.pm(id); if (!p) return gone(el); planPage(el, p); } });

  // ---------- the editor ----------
  const PRESET = [[1, 'day'], [1, 'weekday'], [1, 'week'], [2, 'week'], [1, 'month'], [3, 'month'], [6, 'month'], [1, 'year']], UNIT = { day: 'days', week: 'weeks', month: 'months', year: 'years' }, KIND = [['check', 'Check it off'], ['reading', 'Write a number'], ['photo', 'Take a photo']];
  const COMMON = [{ text: 'Listen for new noise' }, { text: 'Look for leaks and loose guards' }, { text: 'Bearing temperature', kind: 'reading', unit: '°F', dir: 'high' }, { text: 'Oil level' }];
  function edit(id, o) {
    o = o || {}; const p = id ? C.pm(id) : null; if (id && !p) return Promise.resolve(null);
    if (!p && !S.currentSite().machines.length) { UI.toast(T('Add a machine first')); App.go('setup'); return Promise.resolve(null); }
    const e0 = p ? p.every : { n: 1, unit: 'month' }, u0 = p && wkdays(p) && e0.n === 1 ? 'weekday' : e0.unit, isPre = PRESET.some(x => x[0] === e0.n && x[1] === u0); let steps = (p ? p.steps : [{ text: '', kind: 'check' }]).map(s => Object.assign({}, s)); const mid = p ? p.machineId : o.machineId;
    const lib = !p && window.AceTemplates && window.AceTemplates.forType;
    return W.ask(p ? T('Edit PM') : T('New PM'), `<form class="pmx-ed" novalidate>${lib ? `<a class="btn btn-block" data-lib href="${App.link('templates', mid || null)}" style="margin-bottom:16px">${ic('list')}${esc(T('Pick a ready-made one'))}</a>` : ''}
      <div class="field"><label for="peT">${esc(T('What is it called?'))}</label><input id="peT" maxlength="120" autocomplete="off" value="${esc(p ? p.title : o.title || '')}" placeholder="${esc(T('Weekly look and listen'))}"><p class="wk-err" role="alert" hidden></p></div>
      ${p ? '' : `<div class="field"><label for="peM">${esc(T('Machine'))}</label><select id="peM">${mid ? '' : `<option value="">${esc(T('Pick a machine'))}</option>`}${W.machineOptions(mid)}</select><p class="wk-err" role="alert" hidden></p></div>`}
      <div class="field"><span class="label" id="peE">${esc(T('It comes back every'))}</span><div class="chips" role="group" aria-labelledby="peE">${PRESET.map(x => `<button type="button" class="chip" data-g="ev" data-v="${x[0]} ${x[1]}" aria-pressed="${isPre && x[0] === e0.n && x[1] === u0}">${esc(T(x[1] === 'year' ? 'Year' : x[0] === 1 ? { day: 'Day', weekday: 'Weekday', week: 'Week', month: 'Month' }[x[1]] : `${x[0]} ${x[1]}s`))}</button>`).join('')}<button type="button" class="chip" data-g="ev" data-v="+" aria-pressed="${!isPre}">${esc(T('Other'))}</button></div>
        <div class="pmx-cust"${isPre ? ' hidden style="display:none"' : ''}><input id="peN" type="number" inputmode="numeric" min="1" max="999" value="${e0.n}" aria-label="${esc(T('Every how many'))}"><select id="peU" aria-label="${esc(T('Days, weeks, months or years'))}">${Object.keys(UNIT).map(u => `<option value="${u}"${u === e0.unit ? ' selected' : ''}>${esc(T(UNIT[u]))}</option>`).join('')}</select></div></div>
      <div class="grid2"><div class="field"><label for="peD">${esc(T('Next one'))}</label><input id="peD" type="date" value="${esc(p ? p.next : C.today())}"></div><div class="field"><label for="peMin">${esc(T('Minutes it takes'))}</label><input id="peMin" type="number" inputmode="numeric" min="1" max="2000" value="${esc(p ? p.minutes || '' : 15)}"></div></div><p class="hint" data-after style="margin:-8px 0 14px"></p>
      <h3>${esc(T('Steps'))}</h3><ul class="pmx-es"></ul><div class="chips" style="margin-bottom:18px"><button type="button" class="chip" data-addstep>${esc(T('Add a step'))}</button>${COMMON.map((c, i) => `<button type="button" class="chip" data-common="${i}">+ ${esc(T(c.text))}</button>`).join('')}</div>
      ${W.who(p ? p.who : '')}
      <div class="field"><label class="pmx-sw"><input type="checkbox" id="peL"${p && p.lockout ? ' checked' : ''}>${ic('lock')}<span>${esc(T('Lock it out first'))}</span></label><label class="pmx-sw"><input type="checkbox" id="peQ"${p && p.qualified ? ' checked' : ''}>${ic('bolt')}<span>${esc(T('Qualified electrician only'))}</span></label><label class="pmx-sw"><input type="checkbox" id="peC"${p && p.certified ? ' checked' : ''}>${ic('user')}<span>${esc(T('Needs a certified specialist'))}</span></label></div>
      <div class="field"><label for="peCare">${esc(T('Before you start, tell them'))}</label><textarea id="peCare" rows="3" maxlength="1200" placeholder="${esc(T('Anything they need to know first'))}">${esc(p && p.care || '')}</textarea></div>
      <button class="btn btn-primary btn-block big" type="submit">${esc(p ? T('Save changes') : T('Add this PM'))}</button></form>`, (sh, fin) => {
      const $ = s => sh.querySelector(s), ul = $('.pmx-es'), every = () => { const v = W.chosen(sh, 'ev'); if (v === '+') return { every: { n: Math.max(1, Math.round(Number($('#peN').value)) || 1), unit: $('#peU').value }, weekdays: !!(p && p.weekdays && $('#peU').value === 'day') }; const [n, unit] = v.split(' '); return { every: { n: Number(n), unit: unit === 'weekday' ? 'day' : unit }, weekdays: unit === 'weekday' }; };
      const after = () => { const d = $('#peD').value; $('[data-after]').textContent = C.isYmd(d) ? T('If it is done that day, it comes back {day}.', { day: W.day(nextOn(d, every())) }) : ''; };
      W.bindWho(sh); W.group(sh, 'ev', v => { const c = $('.pmx-cust'); c.hidden = v !== '+'; c.style.display = v === '+' ? '' : 'none'; if (v === '+') $('#peN').focus(); after(); }); ['#peD', '#peN', '#peU'].forEach(s => { $(s).oninput = after; }); after();
      const L = $('[data-lib]'); if (L) L.onclick = () => fin(null);
      function paint(focus) {
        ul.innerHTML = steps.map((s, i) => `<li data-i="${i}"><div class="l1"><b aria-hidden="true">${i + 1}</b><input data-f="text" maxlength="300" autocomplete="off" value="${esc(s.text)}" aria-label="${esc(T('Step {n}', { n: i + 1 }))}" placeholder="${esc(T('What to check or do'))}"></div>
          <div class="l2"><select data-f="kind" aria-label="${esc(T('How to answer step {n}', { n: i + 1 }))}">${KIND.map(k => `<option value="${k[0]}"${k[0] === s.kind ? ' selected' : ''}>${esc(T(k[1]))}</option>`).join('')}</select><button type="button" class="btn" data-mv="-1"${i ? '' : ' disabled'} aria-label="${esc(T('Move step {n} up', { n: i + 1 }))}">${ic('<path d="M12 19V5M6 11l6-6 6 6"/>')}</button><button type="button" class="btn" data-mv="1"${i < steps.length - 1 ? '' : ' disabled'} aria-label="${esc(T('Move step {n} down', { n: i + 1 }))}">${ic('<path d="M12 5v14M6 13l6 6 6-6"/>')}</button><button type="button" class="btn" data-rm aria-label="${esc(T('Remove step {n}', { n: i + 1 }))}">${ic('trash')}</button></div>
          ${s.kind === 'reading' ? `<div class="lim"><div><label>${esc(T('Unit'))}<input data-f="unit" maxlength="20" autocomplete="off" value="${esc(s.unit || '')}" placeholder="°F, psi, A"></label></div><div><label>${esc(T('Bad when it is'))}<select data-f="dir"><option value="high">${esc(T('Too high'))}</option><option value="low"${s.dir === 'low' ? ' selected' : ''}>${esc(T('Too low'))}</option></select></label></div><div><label>${esc(T('Watch it at'))}<input data-f="warn" inputmode="decimal" autocomplete="off" value="${esc(s.warn == null ? '' : s.warn)}"></label></div><div><label>${esc(T('Trouble at'))}<input data-f="alert" inputmode="decimal" autocomplete="off" value="${esc(s.alert == null ? '' : s.alert)}"></label></div></div>` : ''}</li>`).join('');
        if (focus != null) { const f = ul.querySelector(`[data-i="${focus}"] input`); if (f) f.focus(); }
      }
      const at = t => Number(t.closest('li').dataset.i);
      ul.oninput = e => { const f = e.target.dataset.f; if (f) steps[at(e.target)][f] = e.target.value; };
      ul.onchange = e => { if (e.target.dataset.f === 'kind') { steps[at(e.target)].kind = e.target.value; paint(); } };
      ul.onclick = e => { const b = e.target.closest('button'); if (!b) return; const i = at(b); if ('rm' in b.dataset) { steps.splice(i, 1); paint(); } else { const j = i + Number(b.dataset.mv); [steps[i], steps[j]] = [steps[j], steps[i]]; paint(j); } };
      $('[data-addstep]').onclick = () => { steps.push({ text: '', kind: 'check' }); paint(steps.length - 1); };
      sh.querySelectorAll('[data-common]').forEach(b => { b.onclick = () => { const c = Object.assign({}, COMMON[b.dataset.common]); c.text = T(c.text); const i = steps.findIndex(s => !s.text.trim()); if (i >= 0) steps[i] = c; else steps.push(c); b.hidden = true; paint(); }; });
      paint();
      sh.querySelector('form').onsubmit = ev => { ev.preventDefault(); const ti = $('#peT'), ms = $('#peM'), bad = (i, msg) => { const x = i.closest('.field').querySelector('.wk-err'); x.hidden = false; x.textContent = msg; i.focus(); };
        sh.querySelectorAll('.wk-err').forEach(x => { x.hidden = true; }); if (!ti.value.trim()) return bad(ti, T('Give it a name first.')); if (ms && !ms.value) return bad(ms, T('Pick the machine it is for.'));
        const dn = v => typeof v === 'string' ? v.trim().replace(',', '.') : v, f = { title: ti.value.trim(), every: every().every, weekdays: every().weekdays, next: C.isYmd($('#peD').value) ? $('#peD').value : C.today(), minutes: Number($('#peMin').value) > 0 ? Math.round(Number($('#peMin').value)) : null, who: W.whoValue(sh), lockout: $('#peL').checked, qualified: $('#peQ').checked, certified: $('#peC').checked, care: $('#peCare').value.trim(),
          steps: steps.filter(s => s.text.trim()).map(s => Object.assign({}, s, { text: s.text.trim(), warn: dn(s.warn), alert: dn(s.alert) })) };
        const same = (x, y) => x.every.n === y.every.n && x.every.unit === y.every.unit && x.steps.map(q => q.text).join('|') === y.steps.map(q => q.text).join('|'), moved = p && !same(p, f); if (moved && (p.src || p.tpl)) f.changed = true;   // the source no longer speaks for this version
        const r = p ? C.updatePm(p.id, f) : C.addPm(Object.assign({ machineId: ms.value }, f)); if (p) { const j = C.openJobForPm(p.id); if (j && untouched(j)) C.removeJob(j.id); }   // an untouched job is made fresh with the new steps
        fin(r); UI.toast(p ? T('Saved') : T('Added. First one {day}.', { day: W.dayName(r.next) })); App.refresh(); if (moved) copyTo(p); };
    });
  }

  // The same ready-made PM on other machines of this kind: offer the change once, instead of the same edit eight times.
  async function copyTo(p) {
    const m = S.machine(p.machineId), kin = !p.tpl || !m ? [] : C.pms().filter(x => x.id !== p.id && x.tpl === p.tpl && !C.openJobForPm(x.id) && (S.machine(x.machineId) || {}).type === m.type); if (!kin.length) return;
    if (!await UI.confirm(T('Change the others too?'), kin.length === 1 ? T('{name} has the same PM. Give it the same timing, minutes and steps? Its next date stays.', { name: S.machine(kin[0].machineId).name }) : T('{n} other machines have the same PM. Give them the same timing, minutes and steps? Their next dates stay.', { n: kin.length }), T('Change them too'))) return;
    kin.forEach(x => C.updatePm(x.id, { title: p.title, every: Object.assign({}, p.every), weekdays: p.weekdays, minutes: p.minutes, lockout: p.lockout, qualified: p.qualified, certified: p.certified, care: p.care, changed: true, steps: p.steps.map(s => { const o = Object.assign({}, s), was = x.steps.find(q => q.text === s.text); o.id = was ? was.id : S.uid(); return o; }) }));
    UI.toast(kin.length === 1 ? T('Changed on 1 more machine') : T('Changed on {n} more machines', { n: kin.length })); App.refresh();
  }

  // ---------- the library ----------
  const TT = () => (window.AceTypes && Array.isArray(window.AceTypes.list) ? window.AceTypes : null), dash = k => String(k).replace(/_/g, '-');
  const forType = k => { try { return (window.AceTemplates && window.AceTemplates.forType && window.AceTemplates.forType(k)) || []; } catch (e) { console.error(e); return []; } };
  const typeName = k => { const t = TT(); return T((t && t.name && t.name(k)) || String(k || '').replace(/_/g, ' ')); };
  const tArt = k => { let a = ''; try { a = window.AceArt ? window.AceArt.thumb(k, { size: 78 }) : ''; } catch (e) { /* no drawing for this one yet */ } return `<span class="wk-art${a ? '' : ' none'}" aria-hidden="true">${a || UI.svg('machines')}</span>`; };
  App.view('templates', { tab: 'work', title: 'PM library', wide: true, render(el, arg) {
    const tt = TT(), m = arg && S.machine(arg), type = m ? m.type : arg && tt ? (tt.list.find(t => dash(t.key) === dash(arg)) || {}).key : null;
    if (!tt || !window.AceTemplates) { el.innerHTML = `${App.backBtn('PMs', '#pms')}${App.head(T('PM library'))}${W.none('list', T('The library did not load'), T('Close the app and open it again. You can still write your own PM.'), `<button class="btn btn-primary" data-own>${esc(T('Write my own'))}</button>`)}`; el.querySelector('[data-own]').onclick = () => edit(null, { machineId: m ? m.id : null }); return; }
    if (!type) {
      const site = S.currentSite(), have = new Map(); site.machines.forEach(x => have.set(x.type, (have.get(x.type) || 0) + 1)); const groups = new Map(), all = tt.list.map(t => Object.assign({ n: forType(t.key).length }, t)).filter(t => t.n), tile = t => `<a href="${App.link('templates', dash(t.key))}">${tArt(t.key)}<span>${esc(T(t.name))}<small>${esc(t.n === 1 ? T('1 PM') : T('{n} PMs', { n: t.n }))}</small></span></a>`;
      const mine = all.filter(t => have.has(t.key)); all.forEach(t => { if (have.has(t.key)) return; const g = t.group || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); });
      el.innerHTML = `${App.backBtn('PMs', '#pms')}${App.head(T('PM library'), T('Ready-made PMs. Pick a kind of machine, take what fits, change anything.'))}${W.unchecked()}${mine.length ? `<div class="sec"><h2>${esc(T('Machines you have'))}</h2></div><div class="pmx-types">${mine.map(tile).join('')}</div>` : ''}${[...groups].map(([g, ts]) => `<div class="sec"><h2>${esc(T(g || 'Other'))}</h2></div><div class="pmx-types">${ts.map(tile).join('')}</div>`).join('')}`; return;
    }
    const list = forType(type), has = m ? new Set(C.pmsFor(m.id).map(p => p.tpl).filter(Boolean)) : new Set(), pick = new Set(list.filter(t => t.core && !has.has(t.id)).map(t => t.id));
    el.innerHTML = `${App.backBtn('PM library', '#templates')}<section class="steel"><div class="pmx-top">${m ? art(m, 128) : tArt(type)}<div class="grow"><h1>${esc(m ? m.name : typeName(type))}</h1><p class="muted" style="margin:0">${esc(m ? typeName(type) + '. ' + T('The usual ones are ticked.') : T('The usual ones are ticked.'))}</p></div></div></section>
      ${W.unchecked()}${list.length ? `<ul class="pmx-lib">${list.map(t => { const on = has.has(t.id), who = [t.certified ? T('Needs a certified specialist') : t.qualified ? T('Qualified electrician only') : '', t.lockout ? T('Lock out first') : '', t.extra ? T('Only some sites need it') : ''].filter(Boolean); return `<li><label><input type="checkbox" value="${esc(t.id)}"${on ? ' disabled' : ''}${pick.has(t.id) ? ' checked' : ''}><span class="grow"><b>${esc(T(t.title))}</b><small>${esc([often({ every: t.every, weekdays: t.every.unit === 'day' && !t.allWeek }), mins(pmMin(t))].concat(who).join(' · '))}</small>${on ? `<small class="ok-ink">${esc(T('Already on this machine'))}</small>` : ''}</span></label>
        <details><summary>${esc((t.steps || []).length === 1 ? T('See the step and the source') : T('See the {n} steps and the source', { n: (t.steps || []).length }))}</summary><ol>${(t.steps || []).map(s => { s = typeof s === 'string' ? { text: s } : s; return `<li>${esc(T(s.text))}${s.kind === 'reading' && limits(s) ? `<small>${esc(limits(s))}</small>` : ''}</li>`; }).join('')}</ol><div class="pmx-src">${t.care ? `<p><b>${esc(T('Before you start'))}.</b> ${esc(T(t.care))}</p>` : ''}${t.note && t.note !== t.care ? `<p>${esc(T(t.note))}</p>` : ''}${sources(t.src)}<p>${esc(RULE())}</p></div></details></li>`; }).join('')}</ul><div class="sticky-act pmx-foot"><span data-sum></span><button class="btn btn-primary big" data-apply></button></div>` : W.none('list', T('Nothing ready-made for this one'), T('Write your own. Two or three steps are plenty to start.'), `<button class="btn btn-primary" data-own>${esc(T('Write my own'))}</button>`)}`;
    const own = el.querySelector('[data-own]'); if (own) { own.onclick = () => edit(null, { machineId: m ? m.id : null }); return; }
    const btn = el.querySelector('[data-apply]'), sumEl = el.querySelector('[data-sum]'), paint = () => { const n = pick.size, wkSum = list.filter(t => pick.has(t.id)).reduce((a, t) => a + wk(t), 0); sumEl.textContent = n ? T('{n} ticked, about {t} a week', { n, t: mins(Math.max(1, wkSum)) }) : ''; btn.disabled = !n; btn.textContent = !n ? T('Tick the ones you want') : m ? n === 1 ? T('Add 1 PM') : T('Add {n} PMs', { n }) : n === 1 ? T('Add 1 PM to a machine') : T('Add {n} PMs to a machine', { n }); };
    el.querySelectorAll('.pmx-lib input').forEach(i => { i.onchange = () => { if (i.checked) pick.add(i.value); else pick.delete(i.value); paint(); }; }); paint();
    btn.onclick = () => addTo(m, type, list.filter(t => pick.has(t.id)));
  } });
  function addTo(m, type, ts) {
    const site = S.currentSite(), t = C.today(), mon = plus(monday(t), 7), week = ts.reduce((a, x) => a + wk(x), 0);
    if (!site.machines.length) { UI.toast(T('Add a machine first')); App.go('setup'); return Promise.resolve(null); }
    const same = site.machines.filter(x => x.type === type), rest = site.machines.filter(x => x.type !== type), opt = x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`;
    return W.ask(m ? T('When does it start?') : T('Which machine?'), `<form>${m ? '' : `<div class="field"><label for="ptM">${esc(T('Machine'))}</label><select id="ptM">${same.length ? `<optgroup label="${esc(typeName(type))}">${same.map(opt).join('')}</optgroup><optgroup label="${esc(T('Other machines'))}">${rest.map(opt).join('')}</optgroup>` : `<option value="">${esc(T('Pick a machine'))}</option>` + rest.map(opt).join('')}</select></div>`}
      <div class="field"><span class="label" id="ptS">${esc(T('Start from'))}</span><div class="chips" role="group" aria-labelledby="ptS">${[[t, T('Today')], [mon, W.day(mon)], ['+', T('Pick a day')]].map((x, i) => `<button type="button" class="chip" data-g="st" data-v="${x[0]}" aria-pressed="${!i}">${esc(x[1])}</button>`).join('')}</div><input class="wk-whonew" type="date" id="ptD" min="${t}" hidden aria-label="${esc(T('Start from'))}"></div>
      <p class="wk-sub">${esc((ts.length > 1 ? T('Adds about {t} of work a week. First dates are spread over your lighter days.', { t: mins(Math.max(1, week)) }) : T('Adds about {t} of work a week.', { t: mins(Math.max(1, week)) })))}</p><button class="btn btn-primary btn-block big" type="submit">${esc(ts.length === 1 ? T('Add 1 PM') : T('Add {n} PMs', { n: ts.length }))}</button></form>`, (sh, fin) => {
      const d = sh.querySelector('#ptD'); W.group(sh, 'st', v => { d.hidden = v !== '+'; if (v === '+') d.focus(); });
      sh.querySelector('form').onsubmit = e => { e.preventDefault(); const s = sh.querySelector('#ptM'), id = m ? m.id : s.value; if (!id) return s.focus(); const v = W.chosen(sh, 'st'), start = v === '+' ? (C.isYmd(d.value) ? d.value : t) : v, has = new Set(C.pmsFor(id).map(p => p.tpl).filter(Boolean)), add = ts.filter(x => !has.has(x.id));
        const made = add.length ? window.AceTemplates.apply(id, add, { start }) || [] : []; fin(made); const mm = S.machine(id); UI.toast(made.length ? T('{n} added to {machine}', { n: made.length, machine: mm.name }) : T('{machine} already has these', { machine: mm.name })); App.go('machine', id); };
    });
  }

  window.AcePm = { edit, move, skip, setDay, doNow, trend, fit, weekLoad, crewHours, often, guarded };
})();
