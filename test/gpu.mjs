// GPU-tier self test on a real-GPU headless Chrome (default port 9334): renderer string, atmosphere/cockpit/skid
// screenshots (shots/gpu-*.png) and 20 s of continuous driving with per-second fps samples (must stay ≥ 30, no errors).
import { startChrome, stopChrome, newPage, analyzePng, sleep } from './lib.mjs';
const PORT = Number(process.argv[2] || 9334);
const S = page => page.evaluate(() => window.__demo.state());
const ctx = await startChrome({ headless: true, port: PORT });
const out = { port: PORT, errors: [], consoleErrs: [] };
let ok = false;
try {
  const page = await newPage(ctx.browser);
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:8765/vicecity/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 60000 });
  out.readyMs = Date.now() - t0;
  await page.click('#start').catch(() => {});
  await sleep(1000);
  const shot = async (name) => { const p = `shots/${name}.png`; const buf = await page.screenshot({ path: p, type: 'png' }); const a = await analyzePng(page, buf); return { path: p, mean: a.mean, nonBlack: a.nonBlackRatio }; };
  // 1) atmosphere: beach preset (sunset sky, low warm sun, long shadows, neon glow)
  await page.evaluate(() => window.__demo.view('beach')); await sleep(3500);
  out.beach = { ...(await S(page)), shot: await shot('gpu-beach') };
  // 2) cockpit: dashboard + wheel + hood + bright scene through the windshield
  await page.evaluate(() => window.__demo.view('cockpit')); await sleep(3000);
  out.cockpit = { ...(await S(page)), shot: await shot('gpu-cockpit') };
  // 3) skid marks on the GPU tier
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); window.__demo.teleport(-1040, 505.5, 1.571); window.__demo.pressKey('c'); });
  await sleep(600);
  await page.evaluate(() => window.__demo.setThrottle(1));
  const t1 = Date.now(); let v = 0;
  while (Date.now() - t1 < 10000) { const st = await S(page); v = st.speedKmh; if (v >= 68) break; await sleep(100); }
  await page.evaluate(() => { window.__demo.setHandbrake(true); window.__demo.setSteer(1); });
  await sleep(2000);
  await page.evaluate(() => { window.__demo.setHandbrake(false); window.__demo.setSteer(0); window.__demo.setThrottle(0); });
  await sleep(600);
  const sk = await S(page);
  out.skid = { driftStartKmh: v, skidMarks: sk.skidMarks, slip: sk.heading, shot: await shot('gpu-skid') };
  await page.evaluate(() => window.__demo.pressKey('e')); await sleep(700);
  out.skid.lookback = await shot('gpu-skid-lookback');
  await page.evaluate(() => window.__demo.pressKey('e')); await sleep(300);
  // 4) 20 s of continuous driving, fps sampled every second
  await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-1040, 505.5, 1.571); });
  await sleep(500);
  await page.evaluate(() => window.__demo.setThrottle(1));
  const fps = []; const t2 = Date.now();
  while (Date.now() - t2 < 20000) { await sleep(1000); fps.push((await S(page)).fps); }
  await page.evaluate(() => window.__demo.setThrottle(0));
  const sorted = [...fps].sort((a, b) => a - b);
  out.drive = { seconds: 20, samples: fps, min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1], state: await S(page) };
  out.errors = await page.evaluate(() => window.__demo.errors.slice());
  out.consoleErrs = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  const r = out.beach;
  ok = r.softRenderer === false && out.drive.min >= 30 && out.skid.skidMarks > 0 && out.errors.length === 0 && out.consoleErrs.length === 0;
} catch (e) { out.errors.push(String(e.stack || e.message)); }
finally { await stopChrome(ctx); }
out.pass = ok;
const brief = { pass: ok, readyMs: out.readyMs, renderer: out.beach && out.beach.renderer, softRenderer: out.beach && out.beach.softRenderer, drawCalls: out.beach && out.beach.drawCalls, triangles: out.beach && out.beach.triangles, skidMarks: out.skid && out.skid.skidMarks, drive: out.drive && { min: out.drive.min, median: out.drive.median, max: out.drive.max, samples: out.drive.samples }, shots: [out.beach && out.beach.shot, out.cockpit && out.cockpit.shot, out.skid && out.skid.shot, out.skid && out.skid.lookback], errors: out.errors, consoleErrs: out.consoleErrs };
console.log(JSON.stringify(brief, null, 1));
process.exit(ok ? 0 : 1);
