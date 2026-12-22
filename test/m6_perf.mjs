// =====================================================================================
//  v3-M6 · R4 performance acceptance on the real-GPU headless tier (startChrome gpu:true = headless-shell + d3d11):
//    · every preset view within calls ≤ 700 / tris ≤ 3.3M (values recorded),
//    · 20 s full-throttle cruise: median fps ≥ 59,
//    · 3 s handbrake drift at speed: median fps ≥ 50,
//    · zero __demo.errors / console errors.
//  Usage: node --import ./m6_preload.mjs m6_perf.mjs [port]      Evidence: m6-evidence/m6-perf.json (+ m6-evidence/m6-perf-*.png)
// =====================================================================================
import { startChrome, stopChrome, newPage, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const PORT = Number(process.argv[2] || 9343);
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
mkdirSync('m6-evidence', { recursive: true });
const results = [];
const record = (id, pass, detail) => { results.push({ id, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${JSON.stringify(detail)}`); };
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };
const ctx = await startChrome({ headless: true, gpu: true, profile: 'm6-perf', port: PORT });
const out = { generatedAt: new Date().toISOString(), port: PORT };
try {
  const page = await newPage(ctx.browser);
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 120000 });
  await page.evaluate(() => { Element.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await domClick(page, '#start'); await sleep(1500);
  const S = () => page.evaluate(() => { const s = window.__demo.state(); return { fps: s.fps, calls: s.drawCalls, tris: s.triangles, speed: s.speedKmh, pos: s.pos, renderer: s.renderer, scale: s.scale }; });
  out.renderer = (await S()).renderer;
  // ---- presets: budget per view
  let worstCalls = 0, worstTris = 0; const views = {};
  for (const v of ['beach', 'oldtown', 'downtown', 'bridge', 'hilltop', 'marina', 'cockpit', 'chase', 'walkbeach']) {
    await page.evaluate(name => window.__demo.view(name), v); await sleep(3000);
    const s = await S(); views[v] = s; worstCalls = Math.max(worstCalls, s.calls); worstTris = Math.max(worstTris, s.tris);
    if (v === 'cockpit' || v === 'beach') await shot(page, `m6-evidence/m6-perf-${v}.png`);
  }
  record('R4-budget', worstCalls <= 700 && worstTris <= 3300000, { worstCalls, worstTris, perView: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, [v.calls, v.tris, v.fps]])) });
  // ---- 20 s cruise
  await page.evaluate(() => { window.__demo.view('beach'); window.__demo.teleport(-1100, 505.5, Math.PI / 2); }); await sleep(500);
  await page.evaluate(() => window.__demo.setThrottle(1));
  const cruise = []; const cruiseCalls = [], cruiseTris = [];
  for (let i = 0; i < 20; i++) { await sleep(1000); const s = await S(); cruise.push(s.fps); cruiseCalls.push(s.calls); cruiseTris.push(s.tris); if (s.speed < 5 && i > 3) { await page.evaluate(() => window.__demo.teleport(-1100, 505.5, Math.PI / 2)); } }
  await page.evaluate(() => { window.__demo.setThrottle(0); });
  const cruiseMed = median(cruise);
  out.cruise = { samples: cruise, median: cruiseMed, maxCalls: Math.max(...cruiseCalls), maxTris: Math.max(...cruiseTris), endState: await S() };
  record('R4-cruise', cruiseMed >= 59, { median: cruiseMed, min: Math.min(...cruise), samples: cruise, maxCalls: out.cruise.maxCalls, maxTris: out.cruise.maxTris, speedAtEnd: out.cruise.endState.speed });
  worstCalls = Math.max(worstCalls, out.cruise.maxCalls); worstTris = Math.max(worstTris, out.cruise.maxTris);
  // ---- 3 s drift at speed (handbrake + steer)
  await page.evaluate(() => { window.__demo.view('beach'); window.__demo.teleport(-1100, 505.5, Math.PI / 2); }); await sleep(400);
  await page.evaluate(() => window.__demo.setThrottle(1)); await sleep(3000);   // ≈ 95 km/h: a controllable slide, not a wall-bound spin
  const pre = await S();
  await page.evaluate(() => { window.__demo.setThrottle(0.4); window.__demo.setSteer(0.5); window.__demo.setHandbrake(true); });
  const drift = [], driftCalls = [], driftTris = []; let slip = 0;
  for (let i = 0; i < 6; i++) { await sleep(500); const s = await S(); drift.push(s.fps); driftCalls.push(s.calls); driftTris.push(s.tris); }
  const mid = await page.evaluate(() => window.__demo.state());
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  slip = Math.abs(Math.atan2(mid.vel.x, mid.vel.z) - mid.heading);
  await shot(page, 'm6-evidence/m6-perf-drift.png');
  const driftMed = median(drift);
  out.drift = { samples: drift, median: driftMed, speedBefore: pre.speed, speedMid: mid.speedKmh, slip, skidMarks: mid.skidMarks, maxCalls: Math.max(...driftCalls), maxTris: Math.max(...driftTris) };
  record('R4-drift', driftMed >= 50 && mid.speedKmh > 25 && (mid.skidMarks > 0 || slip > 0.15), { median: driftMed, samples: drift, speedBefore: pre.speed, speedMid: mid.speedKmh, slip: +slip.toFixed(3), skidMarks: mid.skidMarks, maxCalls: out.drift.maxCalls, maxTris: out.drift.maxTris });
  worstCalls = Math.max(worstCalls, out.drift.maxCalls); worstTris = Math.max(worstTris, out.drift.maxTris);
  record('R4-budget-all', worstCalls <= 700 && worstTris <= 3300000, { worstCalls, worstTris });
  const errs = await page.evaluate(() => window.__demo.errors.slice());
  const cerr = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  record('R4-errors', errs.length === 0 && cerr.length === 0, { errors: errs, console: cerr });
} catch (e) { record('harness', false, e.stack || e.message); }
finally { await stopChrome(ctx); }
out.results = results; out.pass = results.every(r => r.pass);
writeFileSync('m6-evidence/m6-perf.json', JSON.stringify(out, null, 2));
console.log(`\n${results.filter(r => r.pass).length}/${results.length} passed → m6-evidence/m6-perf.json`);
process.exit(out.pass ? 0 : 1);
