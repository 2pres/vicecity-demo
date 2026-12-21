// v2-M1 evidence capture: loads the demo in an isolated headless-shell page (self-spawned through lib.mjs — never a
// visible browser / full Chrome), clicks #start through an in-page DOM click, then captures a list of preset views.
// Usage: node m1_shots.mjs --gpu|--soft [--port 9334] [--tag m1] [--views beach,cockpit,hilltop] [--quality high]
//                          [--settle 3000] [--pre "js"] [--scale 1]
// Writes shots/<tag>-<view>.png and prints one JSON line per view (state + brightness).
import { startChrome, stopChrome, newPage, analyzePng, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const GPU = !!args.gpu && !args.soft;
const PORT = Number(args.port || (GPU ? 9334 : 9333));
const TAG = args.tag || 'm1';
const VIEWS = String(args.views || 'beach,cockpit,hilltop').split(',').filter(Boolean);
const SETTLE = Number(args.settle || 3000);
mkdirSync('shots', { recursive: true });
const ctx = await startChrome({ headless: true, gpu: GPU, profile: GPU ? 'headless-gpu' : 'headless', port: PORT });
let code = 0;
try {
  const page = await newPage(ctx.browser);
  await page.goto('http://127.0.0.1:8765/vicecity/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 60000 });
  await domClick(page, '#start').catch(() => {});
  await sleep(800);
  if (args.quality) await page.evaluate(q => window.__demo.setQuality(q), args.quality);
  if (args.scale) await page.evaluate(s => window.__demo.setScale(s, true), Number(args.scale));
  if (args.pre) await page.evaluate(args.pre);
  for (const v of VIEWS) {
    const ok = await page.evaluate(name => window.__demo.view(name), v);
    if (ok === false) { console.log(JSON.stringify({ view: v, error: 'unknown view' })); continue; }
    await sleep(SETTLE);
    const p = `shots/${TAG}-${v}.png`;
    const buf = await shot(page, p);
    const a = await analyzePng(page, buf);
    const st = await page.evaluate(() => window.__demo.state());
    console.log(JSON.stringify({ view: v, path: p, mean: a.mean, nonBlack: a.nonBlackRatio, state: st }));
  }
  const errs = await page.evaluate(() => ({ errors: window.__demo.errors.slice(), fatal: window.__demo.fatal || null, postLog: window.__demo.postLog || null }));
  const logs = page.logs.filter(l => !l.startsWith('[console.warning]'));
  console.log(JSON.stringify({ errors: errs, console: logs.slice(0, 8) }));
  if (errs.errors.length || logs.length) code = 2;
} catch (e) { console.log('EXC ' + (e.stack || e.message)); code = 1; }
finally { await stopChrome(ctx); }
process.exit(code);
