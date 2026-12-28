/* Build 4 (Dec 28), coder CHECK: a recording the app saved reads the same however it is opened again, and opening one never
 * makes it the machine's new reading unless the person chooses to. Known signals (true 0.100 in/s rms) through the real pages.
 *   NODE_PATH=path/to/node_modules node tests/b4-check.test.js
 * The signal maker and page driver are tests/lib/known-signal.js (a copy of validation-prep/tests/lib.js). Sample data only.
 */
'use strict';
const { test, run, assert } = require('./lib/harness');
const L = require('./lib/known-signal');

const TRUE = 0.1, near = v => v != null && Math.abs(v - TRUE) < 0.003, o = { rpm: 1770 };
const g = L.signal({ parts: [{ f: 29.5, v: TRUE }], noiseG: 0.003 });
let live, rt;

test('taken live: the Vibration page and the route both read the true 0.100 and keep the recording', async () => {
  live = await L.runVibration(L.ROOT, L.channels(g, { input: 'AB' }), Object.assign({ send: true }, o));
  rt = await L.runRoute(L.ROOT, L.channels(g, { input: 'AB' }), o);
  assert.ok(near(live.overall), 'Vibration page ' + live.overall); assert.ok(near(rt.overall), 'route ' + rt.overall);
  assert.ok(live.wav && live.sent && rt.wav, 'recordings kept and sent');
  assert.equal(live.meta.fsG, 58.1); assert.equal(rt.meta.fsG, 58.1);
}, { timeout: 120000 });

test('accuracy fix 1 holds: Settings "Open a reading" reads the sent file and both kept recordings at 0.100, not 2 times high', async () => {
  for (const [name, wav] of [['sent file', live.sent], ['kept by the Vibration page', live.wav], ['kept by the route', rt.wav]]) {
    const r = await L.openSent(L.ROOT, wav, o); assert.ok(near(r.overall), `${name}: ${r.overall} ${r.word}`);
  }
}, { timeout: 120000 });

// "Check a saved recording" on a machine's check screen: the result, the store before and after, and the Save choice.
async function pickOnCheck(wav) {
  const p = await L.open(L.ROOT, 'vibration', o); p.st.chs = [new Float64Array(4)];
  await L.until(() => p.$('check') && !p.$('check').hidden, 5000, 'check screen');
  const before = JSON.stringify(p.store());
  await p.$('pick').onchange({ target: { files: [{ name: 'a.wav', arrayBuffer: async () => new Uint8Array(wav).buffer }], value: '' } });
  await L.until(() => !p.$('res').hidden, 20000, 'file result');
  const t = p.$('rNum').textContent;
  return { p, before, overall: /in\/s/.test(t) ? parseFloat(t) : null, word: p.$('rWord').textContent };
}

test('item 1: "Check a saved recording" on the check screen reads the same 0.100 and saves nothing', async () => {
  for (const [name, wav] of [['kept by the Vibration page', live.wav], ['kept by the route', rt.wav], ['sent file', live.sent]]) {
    const r = await pickOnCheck(wav);
    assert.ok(near(r.overall), `${name}: ${r.overall} ${r.word}`);
    assert.equal(JSON.stringify(r.p.store()), r.before, name + ': opening it changed nothing saved');
    assert.match(r.p.$('rFrom').textContent, /Nothing was saved/);
    assert.ok(r.p.$('rKeep').hidden, 'never says "Saved on this phone"');
    assert.deepEqual(r.p.errors, []);
  }
}, { timeout: 120000 });

test('item 1: it becomes the spot\'s reading only when the person taps "Save as this spot\'s reading", with the same number', async () => {
  const r = await pickOnCheck(live.wav), p = r.p;
  const alt = p.$('rTop').querySelector('.rs-alt'); assert.equal(alt && alt.textContent, "Save as this spot's reading");
  await L.sleep(300); assert.equal(JSON.stringify(p.store()), r.before, 'still nothing saved while the person looks');
  alt.click();
  await L.until(() => (p.store().sites[0].machines[0].spots[0].hist || []).length === 1, 20000, 'saved');
  const sp = p.store().sites[0].machines[0].spots[0];
  assert.ok(near(sp.hist[0].val), 'saved at ' + sp.hist[0].val); assert.equal(sp.last.mode, 'sensor'); assert.ok(near(sp.last.val));
  // a second tap does nothing more
  const again = p.$('rTop').querySelector('.rs-alt'); if (again) again.click(); await L.sleep(300);
  assert.equal(p.store().sites[0].machines[0].spots[0].hist.length, 1, 'saved once');
  assert.deepEqual(p.errors, []);
}, { timeout: 60000 });

test('a reading sent from a 100 HP machine is still graded on its own size when opened (fix 1)', async () => {
  const big = await L.runVibration(L.ROOT, L.channels(L.signal({ parts: [{ f: 29.5, v: 0.12 }], noiseG: 0.003 }), { input: 'AB' }), { rpm: 1770, hp: 100, send: true });
  const back = await L.openSent(L.ROOT, big.sent, o);
  assert.equal(back.word, big.word); assert.ok(Math.abs(back.overall - big.overall) < 0.002, back.overall + ' vs ' + big.overall);
}, { timeout: 120000 });

test('S5: two copies of one channel, or one channel from an input named like a microphone, stop on the Vibration page with nothing saved', async () => {
  const copies = await L.runVibration(L.ROOT, L.channels(g, { input: 'copy' }), o);
  assert.equal(copies.word, 'stopped: sensor-mismatch'); assert.equal(copies.overall, null, 'no number, nothing saved');
  const mic = await L.runVibration(L.ROOT, L.channels(g, { input: 'A' }), Object.assign({ label: 'Internal Microphone' }, o));
  assert.equal(mic.word, 'stopped: sensor-phone-mic'); assert.equal(mic.overall, null);
  // the sensor on a tablet that passes one channel is still graded, scale not confirmed (not in scope to change: 4a/4b)
  const one = await L.runVibration(L.ROOT, L.channels(g, { input: 'A' }), o);
  assert.ok(near(one.overall), 'one channel A ' + one.overall); assert.equal(one.scale, 'none');
}, { timeout: 120000 });

run({ title: 'b4-check.test.js' });
