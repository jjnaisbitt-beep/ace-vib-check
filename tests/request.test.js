/* The customer request form inside the app (app/request/, Build 3.6). No price list and no plan builder come with it, a request
 * goes out as an email the person sends themselves, and a site picked in the app fills Company and Where (never the sample plant). */
'use strict';
const fs = require('fs'), path = require('path');
const { test, run, assert } = require('./lib/harness');
const { Session } = require('./lib/page');
const s = new Session();
const DIR = path.join(__dirname, '..', 'app', 'request');
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');

test('no prices and no plan builder in the form', () => {
  assert.deepEqual(fs.readdirSync(DIR).sort(), ['forms.js', 'index.html']);
  const all = read('index.html') + read('forms.js');
  assert.doesNotMatch(all, /\$ ?\d/, 'no dollar amounts');
  assert.doesNotMatch(all, /ACE_PRICES|AcePrice|startPlanBuilder|planMarkup|price\.js/, 'no plan builder or price list');
  assert.match(read('forms.js'), /deliver: ''/, 'nothing posts anywhere: the person sends the email');
});

test('the form opens clean, fills in the app site, and builds an email the person sends', async () => {
  const home = await s.open('app/'); const S = home.window.AceStore;
  const site = S.currentSite(); S.updateSite(site.id, { name: 'Valley Foods plant 2', customer: 'Valley Foods' });
  const p = await s.open('app/request/'); const d = p.window.document;
  assert.equal(d.getElementById('appBack').getAttribute('href'), '../');
  const tile = d.querySelector('[data-svc="field-service"]'); assert.ok(tile, 'service tiles show'); tile.click();
  assert.equal(d.querySelector('[data-plan]'), null, 'no plan builder tile');
  const open = [...d.querySelectorAll('input')].map(i => i.value); assert.ok(open.includes('Valley Foods'), 'company from the app site: ' + open);
  assert.ok(open.includes('Valley Foods plant 2'), 'where from the app site');
  const type = (id, v) => { const i = d.getElementById(id); i.value = v; i.dispatchEvent(new p.window.Event('input', { bubbles: true })); };
  type('f_name', 'Sam Sample'); type('f_reach', '209-555-0100'); await new Promise(r => setTimeout(r, 1600)); d.getElementById('sendQuote').click(); await new Promise(r => setTimeout(r, 300));
  const mail = d.getElementById('mailBtn'); assert.ok(mail, 'an email to send: ' + d.getElementById('card').textContent.slice(0, 400)); assert.match(mail.getAttribute('href'), /^mailto:[^?]+@aceelectricmotor\.com\?subject=/);
  p.assertClean('request form');
});

run();
