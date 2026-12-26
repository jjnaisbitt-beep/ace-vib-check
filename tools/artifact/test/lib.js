const R = require('module').createRequire('/tmp/pw/shot.js');
const { chromium } = R('playwright-core'); const sp0 = R('@sparticuz/chromium'); const sp = sp0.default || sp0;
// The host pages (an iframe sandboxed like the artifact viewer's) are written here, not kept in the repo.
// Ports and folders can be moved with env: ART_PD (direct, 8660), ART_PF (framed, 8661), ART_PH (host pages, 8662), ART_HOST (host page folder).
const fs = require('fs'), HOST = process.env.ART_HOST || '/tmp/wt/pack-test/host';
const PD = process.env.ART_PD || '8660', PF = process.env.ART_PF || '8661', PH = process.env.ART_PH || '8662';
fs.mkdirSync(HOST, { recursive: true });
const page = sb => '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%;display:block}</style></head><body><iframe id="f" sandbox="' + sb + '" allow="microphone" src="http://localhost:' + PF + '/index.html"></iframe></body></html>';
fs.writeFileSync(HOST + '/index.html', page('allow-scripts allow-popups allow-forms allow-modals'));
fs.writeFileSync(HOST + '/nomodals.html', page('allow-scripts allow-popups allow-forms'));
const WAV = process.env.ART_WAV || '/tmp/wt/design/live/wav/mic-mono-48k.wav';
async function launch(mic) { // mic: 'fake' | 'deny'
  const args = sp.args.slice();
  if (mic === 'fake') args.push('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV);
  else args.push('--use-fake-device-for-media-stream');
  args.push('--autoplay-policy=no-user-gesture-required');
  return chromium.launch({ executablePath: await sp.executablePath(), args, headless: true });
}
async function open(browser, { framed, w = 390, h = 844, scheme = 'dark' }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: scheme, acceptDownloads: true });
  if (process.env.FAKECLAUDE) await ctx.addInitScript(([PD, PF]) => { if (!location.port || location.port !== PF && location.port !== PD) return; setTimeout(() => { window.claude = { use: async n => n === 'downloads' ? { save: async ({ filename, data }) => { window.__saved = (window.__saved || []).concat([{ filename, size: data.size || data.byteLength || data.length }]); return { status: 'saved' }; } } : null }; }, 400); }, [PD, PF]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type().toUpperCase() + ' ' + m.text().slice(0, 300)); });
  page.on('framenavigated', f => { if (f !== page.mainFrame()) errors.push('NAV ' + f.url()); });
  await page.goto(framed ? 'http://localhost:' + PH + '/' + (process.env.HOSTPAGE || 'index.html') : 'http://localhost:' + PD + '/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const app = () => framed ? page.frames().find(f => f.url().includes(':' + PF)) : page.mainFrame();
  return { ctx, page, app, errors };
}
module.exports = { launch, open };
