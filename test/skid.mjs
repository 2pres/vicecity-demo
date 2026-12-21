// Skid-mark self test (both quality tiers): handbrake drift at ≥60 km/h on Beach Blvd, then BRAKE TO A STOP so the car and
// the chase camera stay beside the arc. Proves the bands reach the screen AND STAY there:
//   • chase screenshot ~0.6 s after the drift (for the eye) and a frozen-frame ON/OFF pixel diff of the skid mesh when
//     the newest segment is ≈2 s, ≥4 s and ≈6 s old, with the camera parked over the arc (the car keeps moving
//     while braking and a full-steer handbrake turn spins it ~250°, so the chase camera alone is not a stable witness;
//     the pose is restored after each probe);
//   • fade: 13 s after the last segment (LIFE = 12) the ring is empty and the parked-camera diff is exactly 0;
//   • teleport breaks the track: no live quad longer than 2 m, all of them next to the landing spot.
// Why the later points exist: the v1.3 test only looked 0.6 s after the drift with the throttle released but no brake —
// the car kept rolling at 60–95 km/h, the chase camera left the marks behind within a second and every later screenshot
// looked empty although the GPU buffer was intact (gl.getBufferSubData read it back identical to the CPU array).
// Usage: node skid.mjs [--port 9333] [--gpu]
import { startChrome, stopChrome, newPage, analyzePng, sleep } from './lib.mjs';
import { writeFileSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9333), TAG = args.gpu ? 'gpu' : PORT;
const S = page => page.evaluate(() => window.__demo.state());
// Age of the newest live segment (sim seconds since the last push) and the number of live segments, straight from the ring.
const skidAge = page => page.evaluate(() => {
  const m = window.__skidMesh || (window.__skidMesh = window.__findSkid()), b = m.geometry.attributes.birth.array, now = m.material.uniforms.uNow.value, life = m.material.uniforms.uLife.value;
  let max = -1e9, live = 0; for (let q = 0; q < 1024; q++) { const t = b[q * 4]; if (t > -1e3 && now - t <= life) { live++; if (t > max) max = t; } }
  return { ageNewest: max > -1e8 ? +(now - max).toFixed(2) : null, live };
});
// Park the demo's next animation frame, render the skid mesh ON and OFF from the identical camera and count the pixels that
// change (canvas read back inside the page right after each render, so preserveDrawingBuffer = false does not matter).
// `aim` = park the camera over the live arc first (centroid computed from the CPU-side ring, or over `aim` itself when
// nothing is live any more) so the result does not depend on where the drift left the car; also returns the arc's
// longest segment edge and extent.
async function skidPixels(page, aim, saveAs) {
  await page.evaluate(() => { window.__paused = true; }); await sleep(150);
  const r = await page.evaluate(async (aim) => {
    const m = window.__skidMesh || (window.__skidMesh = window.__findSkid());
    const cam = window.__demo._camera, c = window.__demo._composer(), canvas = c.renderer.domElement;
    const birth = m.geometry.attributes.birth.array, pos = m.geometry.attributes.position.array, uNow = m.material.uniforms.uNow.value, life = m.material.uniforms.uLife.value;
    let cx = 0, cy = 0, cz = 0, n = 0, minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxEdge = 0;
    for (let q = 0; q < 1024; q++) {
      const t = birth[q * 4]; if (t < -1e3 || uNow - t > life) continue;
      n++; const o = q * 12, e = Math.hypot(pos[o + 3] - pos[o], pos[o + 5] - pos[o + 2]); if (e > maxEdge) maxEdge = e;
      for (let k = 0; k < 4; k++) { const x = pos[o + k * 3], y = pos[o + k * 3 + 1], z = pos[o + k * 3 + 2]; cx += x; cy += y; cz += z; if (x < minx) minx = x; if (x > maxx) maxx = x; if (z < minz) minz = z; if (z > maxz) maxz = z; }
    }
    const extent = Math.hypot(maxx - minx, maxz - minz);
    const out = { live: n, maxEdge: +maxEdge.toFixed(2), uNow: +uNow.toFixed(2), extent: +extent.toFixed(1) };
    if (n) { out.centroid = [cx / (n * 4), cy / (n * 4), cz / (n * 4)].map(v => +v.toFixed(2)); out.bbox = [minx, maxx, minz, maxz].map(v => +v.toFixed(1)); }
    const p0 = cam.position.clone(), q0 = cam.quaternion.clone();
    if (aim) {
      const t = out.centroid || (Array.isArray(aim) ? aim : null), d = Math.min(40, Math.max(10, extent * 0.9));
      if (t) { cam.position.set(t[0], t[1] + d * 0.8, t[2] + d * 0.7); cam.lookAt(t[0], t[1], t[2]); cam.updateMatrixWorld(true); }
    }
    const render = () => { c.composer.render(); return canvas.toDataURL('image/png'); };
    m.visible = true; const on = render(); m.visible = false; const off = render(); m.visible = true;
    cam.position.copy(p0); cam.quaternion.copy(q0); cam.updateMatrixWorld(true);
    const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = src; });
    const [A, B] = await Promise.all([load(on), load(off)]);
    const cv = document.createElement('canvas'); cv.width = A.width; cv.height = A.height; const g = cv.getContext('2d');
    g.drawImage(A, 0, 0); const a = g.getImageData(0, 0, cv.width, cv.height).data; g.clearRect(0, 0, cv.width, cv.height); g.drawImage(B, 0, 0); const b = g.getImageData(0, 0, cv.width, cv.height).data;
    let px = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) px++;
    out.px = px; out.onData = on;
    return out;
  }, aim);
  await page.evaluate(() => window.__resume());
  if (saveAs && r.onData) writeFileSync(saveAs, Buffer.from(r.onData.replace(/^data:image\/png;base64,/, ''), 'base64'));
  delete r.onData;
  return r;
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
    window.__findSkid = () => { let f = null; window.__demo._scene.traverse(o => { if (f || !o.isMesh) return; const m = o.material; if (m && m.uniforms && m.uniforms.uHold) f = o; }); return f; };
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
  // release and BRAKE to a stop: with the throttle merely released the car rolls on at 60–95 km/h for ~10 s and the
  // chase camera leaves the arc behind within a second — that is what made every "later" screenshot look empty.
  await page.evaluate(() => { window.__demo.setHandbrake(false); window.__demo.setSteer(0); window.__demo.setThrottle(-1); });
  const tEnd = Date.now();
  await sleep(600);
  const early = await S(page);
  const shot = async (name) => { const p = `shots/skid-${name}-${TAG}.png`; const buf = await page.screenshot({ path: p, type: 'png' }); const a = await analyzePng(page, buf); return { path: p, mean: a.mean, nonBlack: a.nonBlackRatio }; };
  const s1 = await shot('chase');
  const pEarly = await skidPixels(page, true, null);   // newest segment ≈1–2 s old: full strength
  pEarly.wall = +((Date.now() - tEnd) / 1000).toFixed(1); pEarly.ageAtProbe = (await skidAge(page)).ageNewest;
  while (Date.now() - tEnd < 5000) { const st = await S(page); if (st.speedKmh < 2) break; await sleep(50); }
  await page.evaluate(() => window.__demo.setThrottle(0));
  const stopped = await S(page);
  const stoppedWall = +((Date.now() - tEnd) / 1000).toFixed(1);
  // ≥4 s and ≈6 s after the last segment, camera parked over the arc (see skidPixels)
  let a4; for (let i = 0; i < 120 && ((a4 = await skidAge(page)).ageNewest ?? 99) < 4; i++) await sleep(100);
  const p4 = await skidPixels(page, true, `shots/skid-arc4s-${TAG}.png`); p4.ageAtProbe = a4.ageNewest; p4.wall = +((Date.now() - tEnd) / 1000).toFixed(1);
  let a6; for (let i = 0; i < 120 && ((a6 = await skidAge(page)).ageNewest ?? 99) < 6; i++) await sleep(100);
  const p6 = await skidPixels(page, true, `shots/skid-arc6s-${TAG}.png`); p6.ageAtProbe = a6.ageNewest; p6.wall = +((Date.now() - tEnd) / 1000).toFixed(1);
  // get out and look back along the drift arc (walk mode starts beside the car facing backwards)
  await page.evaluate(() => window.__demo.pressKey('e'));
  await sleep(700);
  const walk = await S(page);
  const s2 = await shot('lookback');
  const midState = await skidAge(page);
  // fade, measured on the simulation clock: 13 s after the last segment (LIFE = 12) the ring must be empty and the
  // parked-camera diff exactly 0
  let aMid; for (let i = 0; i < 250 && ((aMid = await skidAge(page)).ageNewest ?? 99) < 13; i++) await sleep(100);
  const mid = await S(page);
  const pMid = await skidPixels(page, p6.centroid, null); pMid.ageAtProbe = aMid.ageNewest;
  const s3 = await shot('faded');
  let late; for (let i = 0; i < 150 && ((late = await S(page)).skidMarks) > 0; i++) await sleep(100);
  const goneAfterSec = +((Date.now() - tEnd) / 1000).toFixed(1);
  const pLate = await skidPixels(page, p6.centroid, null);
  // teleport in the middle of a slide must not draw a band across the map
  await page.evaluate(() => window.__demo.pressKey('e'));
  await sleep(500);
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); window.__demo.teleport(-1040, 505.5, 1.571); });
  await sleep(400);
  await page.evaluate(() => window.__demo.setThrottle(1));
  const t2 = Date.now(); let v2 = 0;
  while (Date.now() - t2 < 10000) { v2 = (await S(page)).speedKmh; if (v2 >= 60) break; await sleep(100); }
  await page.evaluate(() => { window.__demo.setHandbrake(true); window.__demo.setSteer(0.6); });
  await sleep(1200);
  const slidingBefore = await S(page);
  await page.evaluate(() => { window.__demo.teleport(-1040, 505.5, 1.571); window.__demo.setSteer(-0.6); });   // still on the handbrake + throttle
  let after; for (let i = 0; i < 100 && ((after = await S(page)).skidMarks) < slidingBefore.skidMarks + 6; i++) await sleep(100);
  await page.evaluate(() => { window.__demo.setHandbrake(false); window.__demo.setSteer(0); window.__demo.setThrottle(0); });
  const pTp = await skidPixels(page, true, `shots/skid-teleport-${TAG}.png`);
  const tpSpan = pTp.bbox ? Math.max(pTp.bbox[1] - pTp.bbox[0], pTp.bbox[3] - pTp.bbox[2]) : null;
  const tpNear = pTp.bbox ? pTp.bbox.every((v, i) => Math.abs(v - (i < 2 ? -1040 : 505.5)) < 80) : false;
  const errs = await page.evaluate(() => window.__demo.errors.slice());
  const consoleErrs = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  const pass = v >= 60 && early.skidMarks > 0 && pEarly.px > 100 && p4.px > 100 && p6.px > 100 && mid.skidMarks === 0 && pMid.px === 0 && late.skidMarks === 0 && pLate.px === 0 && pTp.maxEdge < 2 && tpNear && pTp.live >= 6 && errs.length === 0 && consoleErrs.length === 0;
  ok = pass;
  console.log(JSON.stringify({ pass, camera: cam0, driftStartKmh: v, skidMarks: { before: before.skidMarks, after2s: early.skidMarks, stopped: stopped.skidMarks, arc4s: p4.live, arc6s: p6.live, walkLookback: midState.live, after13s: mid.skidMarks, gone: late.skidMarks, goneAfterSec }, visibleSkidPixels: { arc2s: pEarly.px, arc4s: p4.px, arc6s: p6.px, arc13s: pMid.px, arcGone: pLate.px, teleportArc: pTp.px }, ageAtProbe: { arc2s: pEarly.ageAtProbe, arc4s: p4.ageAtProbe, arc6s: p6.ageAtProbe, arc13s: pMid.ageAtProbe }, wallAtProbe: { arc2s: pEarly.wall, stopped: stoppedWall, arc4s: p4.wall, arc6s: p6.wall }, arc: { centroid: p6.centroid, bbox: p6.bbox, maxEdge: p6.maxEdge }, teleport: { slidingBefore: slidingBefore.skidMarks, after: after.skidMarks, maxEdge: pTp.maxEdge, span: tpSpan, nearLanding: tpNear }, drawCalls: { before: before.drawCalls, after: early.drawCalls }, pos: early.pos, stoppedPos: stopped.pos, walkMode: walk.mode, shots: [s1, s2, s3], errors: errs, consoleErrs }, null, 1));
} catch (e) { ok = false; console.log('EXC', e.stack || e.message); }
finally { await stopChrome(ctx); }
process.exit(ok ? 0 : 1);
