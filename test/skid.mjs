// Skid-mark self test: handbrake drift at ≥60 km/h on Beach Blvd, then counts + screenshots right after the drift,
// after ~13 s (fading) and after ~21 s (gone); also proves the bands actually reach the screen (frozen-frame ON/OFF
// pixel diff of the skid mesh, guards against "skidMarks > 0 but nothing is drawn"). Usage: node skid.mjs [--port 9333] [--gpu]
import { startChrome, stopChrome, newPage, analyzePng, sleep } from './lib.mjs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9333), TAG = args.gpu ? 'gpu' : PORT;
const S = page => page.evaluate(() => window.__demo.state());
// Park the demo's next animation frame, render the skid mesh ON and OFF from the identical camera and count the
// pixels that change (same technique on both quality tiers; the canvas is read back inside the page right after the
// render, so preserveDrawingBuffer = false does not matter).
async function skidPixels(page) {
  await page.evaluate(() => { window.__paused = true; }); await sleep(150);
  const n = await page.evaluate(async () => {
    const m = window.__demo._scene.children.find(o => o.isMesh && o.material && o.material.uniforms && o.material.uniforms.uHold);
    const c = window.__demo._composer(), canvas = c.renderer.domElement, out = {};
    for (const vis of ['on', 'off']) { m.visible = vis === 'on'; c.composer.render(); out[vis] = canvas.toDataURL('image/png'); }
    m.visible = true;
    const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = src; });
    const [A, B] = await Promise.all([load(out.on), load(out.off)]);
    const cv = document.createElement('canvas'); cv.width = A.width; cv.height = A.height; const g = cv.getContext('2d');
    g.drawImage(A, 0, 0); const a = g.getImageData(0, 0, cv.width, cv.height).data; g.clearRect(0, 0, cv.width, cv.height); g.drawImage(B, 0, 0); const b = g.getImageData(0, 0, cv.width, cv.height).data;
    let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) n++;
    return n;
  });
  await page.evaluate(() => window.__resume());
  return n;
}
const ctx = await startChrome({ headless: true, port: PORT });
let ok = true;
try {
  const page = await newPage(ctx.browser);
  // rAF gate used by skidPixels(): while paused, the demo's next frame request is parked instead of scheduled
  await page.evaluateOnNewDocument(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__rafQueue = []; window.__paused = false;
    window.requestAnimationFrame = (cb) => { if (window.__paused) { window.__rafQueue.push(cb); return 0; } return raf(cb); };
    window.__resume = () => { window.__paused = false; const q = window.__rafQueue; window.__rafQueue = []; for (const cb of q) cb(performance.now()); };
  });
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
  const visiblePx = await skidPixels(page);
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
  const pass = v >= 60 && early.skidMarks > 0 && visiblePx > 100 && mid.skidMarks < early.skidMarks && late.skidMarks === 0 && errs.length === 0 && consoleErrs.length === 0;
  ok = pass;
  console.log(JSON.stringify({ pass, camera: cam0, driftStartKmh: v, skidMarks: { before: before.skidMarks, after2s: early.skidMarks, after13s: mid.skidMarks, after21s: late.skidMarks }, visibleSkidPixels: visiblePx, drawCalls: { before: before.drawCalls, after: early.drawCalls }, pos: early.pos, walkMode: walk.mode, shots: [s1, s2, s3], errors: errs, consoleErrs }, null, 1));
} catch (e) { ok = false; console.log('EXC', e.stack || e.message); }
finally { await stopChrome(ctx); }
process.exit(ok ? 0 : 1);
