/* Home's All tools list (Build 3.6): every tool one tap after opening it, each link goes to a page that is there, and the list names the site. */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const s = new Session();
test('All tools lists every tool once, each to a real page', async () => {
  const p = await s.open('app/'), d = p.window.document, box = d.getElementById('allTools');
  assert.ok(box, 'the list is on Home'); assert.equal(box.open, false, 'closed until tapped, so Home stays short');
  const names = [...box.querySelectorAll('li > a')].map(a => a.firstChild.nextSibling.firstChild.textContent.trim());
  assert.deepEqual(names, ['PM route', 'Vibration check', 'Site map (3D)', 'Site status', 'Maintenance', 'Running cost', 'Reports', 'Ask Ace', 'Sample plant', 'Plans']);
  [...box.querySelectorAll('a[href]')].forEach(a => { const rel = a.getAttribute('href').split(/[?#]/)[0], f = path.join(__dirname, '..', 'app', rel, rel.endsWith('/') || !rel ? 'index.html' : '');
    assert.ok(fs.existsSync(f), a.getAttribute('href') + ' is there'); });
  assert.ok(box.querySelectorAll('a[data-ic] > i svg').length >= 10, 'each has its icon');
  assert.match(d.getElementById('allToolsSub').textContent, /open on /);
  p.assertClean('home');
});
run();
