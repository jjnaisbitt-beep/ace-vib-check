/* Loaded before each browser check: where a check asks for @sparticuz/chromium, it gets the Chrome that is already on this computer (CHROME, or the usual places). */
'use strict';
const Module = require('module'), fs = require('fs'), load = Module._load;
const at = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(f => fs.existsSync(f));
const chrome = { executablePath: async () => { if (!at) throw new Error('No Chrome found. Set CHROME to its path.'); return at; }, args: ['--no-sandbox', '--disable-dev-shm-usage'] };
Module._load = function (name, ...rest) {
  if (name === '@sparticuz/chromium') return chrome;
  if (name === 'playwright-core') return require(require.resolve('playwright-core', { paths: (process.env.NODE_PATH || '').split(':').concat(__dirname) }));
  return load.call(this, name, ...rest);
};
