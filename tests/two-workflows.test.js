/* The same 20 recordings through the two real workflows, the Vibration page and the PM route: both must say the same thing (the same
 * grade and number, or the same reason for no grade), and both must go by the one set of rules, app/shared/sensor-input.js.
 *   NODE_PATH=path/to/node_modules node tests/two-workflows.test.js
 * Made-up signals with a known true level. Sample data only. */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const L = require('./lib/known-signal');

const sig = (v, f, more) => L.signal(Object.assign({ parts: v ? [{ f: f || 29.5, v }] : [], noiseG: 0.003 }, more)), g = sig(0.1);
const two = (a, b) => [a, b].map(x => x.map(v => Math.max(-1, Math.min(1, v))));
const H = (k, v) => g.map(x => x * k / (v || 1));
// [what it is, channels, options, what both must say]. want: a word, or the reason it isn't graded.
const CASES = [
  ['the sensor, 0.05 in/s', L.channels(sig(0.05)), {}, 'graded'],
  ['the sensor, 0.10', L.channels(g), {}, 'graded'],
  ['the sensor, 0.18', L.channels(sig(0.18)), {}, 'graded'],
  ['the sensor, 0.30', L.channels(sig(0.3)), {}, 'graded'],
  ['the sensor, 0.60', L.channels(sig(0.6)), {}, 'graded'],
  ['the two channels the other way round', L.channels(g, { input: 'BA' }), {}, 'graded'],
  ['the sensor named "Default"', L.channels(g), { label: 'Default' }, 'graded'],
  ['one channel, tap passed before', L.channels(g, { input: 'A' }), {}, 'graded'],
  ['one channel, tap never passed', L.channels(sig(0.1, 29.5, { sec: 13 }), { input: 'A' }), { noTap: true }, 'tap'],
  ['one channel from the phone microphone', L.channels(g, { input: 'A' }), { label: 'Internal Microphone' }, 'mic'],
  ['two copies from the phone microphone', L.channels(g, { input: 'copy' }), { label: 'Internal Microphone' }, 'mic'],
  ['two copies of one channel', L.channels(g, { input: 'copy' }), {}, 'mismatch'],
  ['two channels in the wrong ratio', two(H(1 / 115.6), H(1.4 / 115.6)), {}, 'mismatch'],
  ['500 RPM machine', L.channels(g), { rpm: 500 }, 'range'],
  ['a stopped machine: both ask', L.channels(sig(0)), {}, 'asks'],
  ['almost silent, and the person says it runs', two(new Float64Array(480000).map((_, i) => 1e-5 * Math.sin(i)), new Float64Array(480000).map((_, i) => 1e-5 * Math.sin(i * 1.3))), { running: true }, 'quiet'],
  ['channels that don\'t match on a machine that looks stopped, and the person says it runs', two(H(0.05 / 115.6), H(0.07 / 115.6)), { running: true }, 'quiet'],
  ['both channels cut off at the top, shaking hard', L.channels(sig(0, 0, { parts: [{ f: 400, v: 25 }] })), {}, 'graded'],
  ['one channel cut off at the top, low level', L.channels(sig(0, 0, { parts: [{ f: 1500, v: 9 }, { f: 29.5, v: 0.05 }] }), { input: 'A' }), {}, 'clip'],
  ['strong slow movement under 10 Hz', L.channels(sig(0, 0, { parts: [{ f: 4, v: 0.4 }, { f: 29.5, v: 0.05 }] })), {}, 'slow'],
];
const WHY = { 'sensor-phone-mic': 'mic', 'sensor-mismatch': 'mismatch', 'signal-weak': 'quiet', 'signal-strong': 'clip', phone: 'mic', other: 'mic' };
const say = r => r.asked || /^asks/.test(r.word) ? { said: 'asks' } : r.stopped ? { said: WHY[r.stopped] || r.stopped } : r.ungraded ? { said: r.ungraded } : { said: r.word, v: r.overall };

test('both pages stop a cut-off or silent recording by the same live view', () => {
  for (const f of ['app/vibration/index.html', 'app/route/route.js']) assert.ok(/onBad:\s*anyway/.test(fs.readFileSync(path.join(L.ROOT, f), 'utf8')), f);
});
// CASES=1-5 runs only those, so a slow set can be split.
const part = process.env.CASES ? process.env.CASES.split('-').map(Number) : [1, CASES.length];
for (const [name, chs, o, want] of CASES.slice(part[0] - 1, part[1])) test(name, async () => {
  const opt = Object.assign({ rpm: 1770, noLiveStop: true }, o), [v, r] = await Promise.all([L.runVibration(L.ROOT, chs, opt), L.runRoute(L.ROOT, chs, opt)]), a = say(v), b = say(r);
  console.log(`      vibration ${a.said} ${a.v == null ? '' : a.v} | route ${b.said} ${b.v == null ? '' : b.v}`);
  assert.equal(a.said, b.said, `vibration "${a.said}", route "${b.said}"`);
  if (want === 'graded') { assert.ok(a.v > 0 && L.WORD.indexOf(a.said) > 0, a.said); } else assert.equal(a.said, want);
  if (a.v != null) assert.ok(Math.abs(a.v - b.v) <= 0.001, a.v + ' and ' + b.v);
}, { timeout: 120000 });

test('both pages load the one set of rules, and neither keeps a copy of its own', () => {
  for (const f of ['app/vibration/index.html', 'app/route/index.html']) assert.ok(fs.readFileSync(path.join(L.ROOT, f), 'utf8').includes('../shared/sensor-input.js'), f);
  for (const f of ['app/vibration/index.html', 'app/route/route.js']) { const s = fs.readFileSync(path.join(L.ROOT, f), 'utf8');
    assert.ok(/AceInput/.test(s), f + ' uses it'); assert.ok(!/digiducer\|usb\|333\|sensor\|accel/i.test(s), f + ' has no name rule of its own'); }
});
run({ title: 'two-workflows.test.js' });
