// Skid-mark self test: handbrake drift at ≥60 km/h on Beach Blvd, then counts + screenshots right after the drift,
// after ~13 s (fading) and after ~21 s (gone). Usage: node skid.mjs [--port 9333] [--gpu]
import { startChrome, stopChrome, newPage, analyzePng, sleep } from './lib.mjs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9333), TAG = args.gpu ? 'gpu' : PORT;
const S = page => page.evaluate(() => window.__demo.state());
const ctx = await startChrome({ headless: true, port: PORT });
let ok = true;
try {
  const page = await newPage(ctx.browser);
  await page.goto('http://127.0.0.1:8765/vicecity/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 60000 });
  await page.click('#start').catch(() => {});
  await sleep(800);
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); window.__demo.teleport(-1040, 505.5, 1.571); window.__demo.pressKey('c'); });
  await sleep(600);
  const cam0 = (await S(page)).camera;
  await page.evaluate(() => window.__demo.setThrottle(1));
  const t0 = Date.now(); let v = 0;
  while (Date.now() - t0 < 10000) { const st = await S(page); v = st.speedKmh; if (v >= 68) break; await sleep(100); }
  const before = await S(page);
  await page.evaluate(() => { window.__demo.setHandbrake(true); window.__demo.setSteer(1); });
  await sleep(2000);
  await page.evaluate(() => { window.__demo.setHandbrake(false); window.__demo.setSteer(0); window.__demo.setThrottle(0); });
  await sleep(600);
  const early = await S(page);
  const shot = async (name) => { const p = `shots/skid-${name}-${TAG}.png`; const buf = await page.screenshot({ path: p, type: 'png' }); const a = await analyzePng(page, buf); return { path: p, mean: a.mean, nonBlack: a.nonBlackRatio }; };
  const s1 = await shot('chase');
  // get out and look back along the drift arc (walk mode starts beside the car facing backwards)
  await page.evaluate(() => window.__demo.pressKey('e'));
  await sleep(700);
  const walk = await S(page);
  const s2 = await shot('lookback');
  await sleep(12500);
  const mid = await S(page);
  const s3 = await shot('faded');
  await sleep(8000);
  const late = await S(page);
  const errs = await page.evaluate(() => window.__demo.errors.slice());
  const consoleErrs = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  const pass = v >= 60 && early.skidMarks > 0 && mid.skidMarks < early.skidMarks && late.skidMarks === 0 && errs.length === 0 && consoleErrs.length === 0;
  ok = pass;
  console.log(JSON.stringify({ pass, camera: cam0, driftStartKmh: v, skidMarks: { before: before.skidMarks, after2s: early.skidMarks, after13s: mid.skidMarks, after21s: late.skidMarks }, drawCalls: { before: before.drawCalls, after: early.drawCalls }, pos: early.pos, walkMode: walk.mode, shots: [s1, s2, s3], errors: errs, consoleErrs }, null, 1));
} catch (e) { ok = false; console.log('EXC', e.stack || e.message); }
finally { await stopChrome(ctx); }
process.exit(ok ? 0 : 1);
