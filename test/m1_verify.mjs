// v2-M1 self-verification: quality tiers (V3), adaptive internal resolution (V3), GPU cruise + drift/FX burst (V4),
// post-processing fallback (V6) and drift smoke screenshot (V2). Uses lib.mjs startChrome only (headless-shell).
// Usage: node m1_verify.mjs --gpu [--port 9334] [--tag m1]      (defaults to GPU tier when --gpu is passed)
import { startChrome, stopChrome, newPage, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const GPU = !args.soft;
const PORT = Number(args.port || (GPU ? 9334 : 9333));
const TAG = args.tag || 'm1';
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
mkdirSync('shots', { recursive: true }); mkdirSync('m1-evidence', { recursive: true });
const out = { tag: TAG, startedAt: new Date().toISOString(), gpu: GPU, checks: {}, tiers: {}, adaptive: {}, cruise: {}, drift: {}, fallback: {} };
const S = page => page.evaluate(() => window.__demo.state());
const elapsed = async (page, ms, every = 1000) => { const t0 = Date.now(); const rows = []; while (Date.now() - t0 < ms) { await sleep(every); const s = await S(page); rows.push({ t: +((Date.now() - t0) / 1000).toFixed(2), frames: s.frames, fps: s.fps, scale: s.scale, calls: s.drawCalls, tris: s.triangles, parts: s.particles }); } return rows; };
const median = a => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const ctx = await startChrome({ headless: true, gpu: GPU, profile: GPU ? 'headless-gpu' : 'headless', port: PORT });
try {
  let page = await newPage(ctx.browser);
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 60000 });
  await domClick(page, '#start').catch(() => {});
  await sleep(1500);
  // ---------- V3a: four quality tiers + auto, each must change real render config
  for (const q of ['low', 'medium', 'high', 'ultra', 'auto']) {
    await page.evaluate(name => window.__demo.setQuality(name), q);
    await sleep(900);
    out.tiers[q] = { cfg: await page.evaluate(() => window.__demo.getRenderConfig()), fx: await page.evaluate(() => window.__demo._fx()), state: await S(page) };
  }
  const tierCfg = Object.fromEntries(['low', 'medium', 'high', 'ultra'].map(k => [k, out.tiers[k].cfg]));
  const distinctShadow = new Set(Object.values(tierCfg).map(c => c.shadowRes)).size;
  const distinctPR = new Set(Object.values(tierCfg).map(c => c.pixelRatio)).size;
  const distinctPart = new Set(Object.values(tierCfg).map(c => c.particles)).size;
  out.checks.tiers = { distinctShadowRes: distinctShadow, distinctPixelRatioCap: distinctPR, distinctParticleBudget: distinctPart, lowBloom: tierCfg.low.bloom, highBloom: tierCfg.high.bloom, highExposure: tierCfg.high.exposure, highAO: tierCfg.high.ao, lowAO: tierCfg.low.ao, autoResolved: out.tiers.auto.cfg.quality };
  const tierCommon = distinctShadow >= 4 && distinctPR >= 3 && distinctPart >= 3 && tierCfg.low.bloom === false && tierCfg.high.bloom === true && out.tiers.auto.cfg.requested === 'auto' && out.tiers.auto.cfg.quality === (GPU ? 'high' : 'medium');
  out.checks.tiers.pass = GPU ? (tierCommon && tierCfg.high.exposure === true && tierCfg.low.exposure === false && tierCfg.high.ao === true && tierCfg.low.ao === false) : tierCommon;
  // keyboard Q cycles tiers
  await page.evaluate(() => window.__demo.pressKey('q')); await sleep(250);
  out.tiers.afterKeyQ = await page.evaluate(() => window.__demo.getRenderConfig());
  await page.evaluate(() => window.__demo.setQuality('high')); await sleep(400);
  // ---------- V6: post fallback via simulated init failure + explicit off + restore
  for (const m of ['fail', 'off', 'auto']) {
    const t0 = Date.now();
    const r = await page.evaluate(mode => window.__demo.setPost(mode), m);
    // switching the output path recompiles materials on first use; allow up to 6 s for warm-up, then count frames for 1 s
    let warm = 0; for (let i = 0; i < 60; i++) { const a = (await S(page)).frames; await sleep(100); const b = (await S(page)).frames; if (b > a) { warm++; if (warm >= 3) break; } }
    const f0 = (await S(page)).frames; const t1 = Date.now();
    await sleep(1000);
    const st = await S(page); const dt = (Date.now() - t1) / 1000;
    const rec = { req: r, mode: st.post, warmupSec: +((t1 - t0) / 1000).toFixed(2), framesAdvanced: st.frames - f0, wallSec: +dt.toFixed(2), fps: st.fps, errors: await page.evaluate(() => window.__demo.errors.slice()), postLog: await page.evaluate(() => window.__demo.postLog.slice()) };
    out.fallback[m] = rec;
    if (m === 'fail') { const buf = await shot(page, `shots/${TAG}-post-fallback.png`); rec.shot = `shots/${TAG}-post-fallback.png`; rec.shotBytes = buf.length; }
    if (m === 'off') { await page.evaluate(() => window.__demo.setPost('fail')); await sleep(300); await page.evaluate(() => window.__demo.setPost('auto')); await sleep(300); }
  }
  out.checks.postFallback = { failMode: out.fallback.fail.mode, failFramesAdvanced: out.fallback.fail.framesAdvanced, failErrors: out.fallback.fail.errors.length, offMode: out.fallback.off.mode, offFramesAdvanced: out.fallback.off.framesAdvanced, restored: out.fallback.auto.mode, restoredFramesAdvanced: out.fallback.auto.framesAdvanced };
  const fullMode = GPU ? 'gpu-full' : 'soft-glow';
  out.checks.postFallback.pass = out.fallback.fail.mode === 'fallback' && out.fallback.fail.framesAdvanced > 5 && out.fallback.off.mode === 'fallback' && out.fallback.off.framesAdvanced > 5 && out.fallback.auto.mode === fullMode && out.fallback.auto.framesAdvanced > 5 && out.fallback.auto.errors.length === 0;
  // URL ?post=0 on a separate page: must boot and render through the fallback
  {
    const p2 = await newPage(ctx.browser);
    await p2.goto(URL + '?post=0', { waitUntil: 'load', timeout: 60000 });
    await p2.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 60000 });
    await sleep(900);
    const f0 = (await S(p2)).frames; await sleep(900); const st = await S(p2);
    out.fallback.urlPost0 = { mode: st.post, framesAdvanced: st.frames - f0, fps: st.fps, errors: await p2.evaluate(() => window.__demo.errors.slice()), rendered: st.drawCalls > 0 && st.triangles > 0 };
    out.checks.urlFallback = { pass: st.post === 'fallback' && st.frames - f0 > 5 && out.fallback.urlPost0.errors.length === 0 && out.fallback.urlPost0.rendered, ...out.fallback.urlPost0 };
    await p2.close().catch(() => {});
  }
  // ---------- V3b: adaptive resolution under injected load, then recovery
  await page.evaluate(() => { window.__demo.setQuality('high'); window.__demo.setScale(1, false); });
  await sleep(1500);
  const a0 = await S(page);
  await page.evaluate(() => window.__demo._stress(15));
  const down = await elapsed(page, 9000, 750);
  await page.evaluate(() => window.__demo._stress(0));
  const up = await elapsed(page, 14000, 1000);
  out.adaptive = { start: { scale: a0.scale, fps: a0.fps }, underLoad: down, afterLoad: up };
  const minScale = Math.min(...down.map(r => r.scale), ...up.map(r => r.scale)), endScale = up[up.length - 1].scale;
  out.checks.adaptive = { startScale: a0.scale, minScale, endScale, dropped: minScale < a0.scale, recovered: endScale > minScale, floorHeld: minScale >= 0.6, pass: minScale >= 0.6 && minScale <= 0.84 && endScale > minScale + 0.02 };
  // ---------- V4a: 20 s continuous cruise on Beach Blvd, fps sampled each second (state.fps EMA + wall fps from frames)
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); window.__demo.view('chase'); window.__demo.teleport(-1040, 505.5, 1.571); });
  await sleep(1500);
  await page.evaluate(() => window.__demo.setThrottle(1));
  const cruiseRows = await elapsed(page, 20000, 1000);
  const cruiseState = await S(page);
  await page.evaluate(() => window.__demo.setThrottle(0));
  const wall = []; for (let i = 1; i < cruiseRows.length; i++) { const dt = cruiseRows[i].t - cruiseRows[i - 1].t, df = cruiseRows[i].frames - cruiseRows[i - 1].frames; if (dt > 0.2) wall.push(+(df / dt).toFixed(1)); }
  out.cruise = { samples: cruiseRows, stateFps: cruiseRows.map(r => r.fps), wallFpsPerSec: wall, medianStateFps: median(cruiseRows.slice(3).map(r => r.fps)), medianWallFps: median(wall.slice(3)), minWallFps: Math.min(...wall.slice(3)), maxCalls: Math.max(...cruiseRows.map(r => r.calls)), maxTris: Math.max(...cruiseRows.map(r => r.tris)), maxScale: Math.max(...cruiseRows.map(r => r.scale)), minScale: Math.min(...cruiseRows.map(r => r.scale)), endState: cruiseState };
  out.checks.cruise = { medianFps: out.cruise.medianWallFps, maxCalls: out.cruise.maxCalls, maxTris: out.cruise.maxTris, budget: [out.cruise.maxCalls, out.cruise.maxTris], pass: out.cruise.medianWallFps >= (GPU ? 59 : 15) && out.cruise.maxCalls <= (GPU ? 700 : 450) && out.cruise.maxTris <= (GPU ? 3300000 : 1600000) };
  // ---------- V2/V4b: drift + FX burst (3 s handbrake drift), fps window + smoke screenshot
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); window.__demo.view('chase'); window.__demo.teleport(-420, 505.5, Math.PI / 2); });
  await sleep(600);
  await page.evaluate(() => window.__demo.setThrottle(1));
  let v = 0; const tw = Date.now(); while (Date.now() - tw < 8000) { v = (await S(page)).speedKmh; if (v > 92) break; await sleep(100); }
  const d0 = await S(page);
  await page.evaluate(() => { window.__demo.setHandbrake(true); window.__demo.setSteer(0.9); window.__demo.setThrottle(0.85); });
  const driftRows = []; const td = Date.now(); let smokeShot = null;
  while (Date.now() - td < 3000) { await sleep(220); const s = await S(page); driftRows.push({ t: +((Date.now() - td) / 1000).toFixed(2), frames: s.frames, fps: s.fps, parts: s.particles, calls: s.drawCalls, tris: s.triangles, kmh: s.speedKmh, scale: s.scale }); if (!smokeShot && Date.now() - td > 1400) { await shot(page, `shots/${TAG}-drift-smoke.png`); smokeShot = await page.evaluate(() => ({ fx: window.__demo._fx(), state: window.__demo.state() })); } }
  const driftEnd = await S(page); const fxAfter = await page.evaluate(() => window.__demo._fx());
  await page.evaluate(() => { window.__demo.setHandbrake(false); window.__demo.setSteer(0); window.__demo.setThrottle(0); });
  await sleep(500); await shot(page, `shots/${TAG}-drift-after.png`);
  const dwall = []; for (let i = 1; i < driftRows.length; i++) { const dt = driftRows[i].t - driftRows[i - 1].t, df = driftRows[i].frames - driftRows[i - 1].frames; if (dt > 0.08) dwall.push(+(df / dt).toFixed(1)); }
  out.drift = { startKmh: d0.speedKmh, rows: driftRows, wallFps: dwall, medianWallFps: median(dwall), medianStateFps: median(driftRows.slice(2).map(r => r.fps)), endState: driftEnd, fx: fxAfter, smokeShotAt: smokeShot && { parts: smokeShot.state.particles, fx: smokeShot.fx, calls: smokeShot.state.drawCalls, tris: smokeShot.state.triangles }, shots: [`shots/${TAG}-drift-smoke.png`, `shots/${TAG}-drift-after.png`] };
  out.checks.drift = { medianFps: out.drift.medianWallFps, medianStateFps: out.drift.medianStateFps, smokeAlivePeak: Math.max(...driftRows.map(r => r.parts), smokeShot ? smokeShot.state.particles : 0), fxEmitted: fxAfter.emitted, maxCalls: Math.max(...driftRows.map(r => r.calls)), maxTris: Math.max(...driftRows.map(r => r.tris)), pass: out.drift.medianStateFps >= (GPU ? 50 : 15) && Math.max(...driftRows.map(r => r.parts), smokeShot ? smokeShot.state.particles : 0) > 8 && Math.max(...driftRows.map(r => r.calls)) <= (GPU ? 700 : 450) && Math.max(...driftRows.map(r => r.tris)) <= (GPU ? 3300000 : 1600000) && fxAfter.emitted.smoke > 30 };
  // ---------- errors
  out.errors = await page.evaluate(() => window.__demo.errors.slice());
  out.consoleErrors = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]') || l.startsWith('[requestfailed]'));
  out.checks.noErrors = { pass: out.errors.length === 0 && out.consoleErrors.length === 0, errors: out.errors, consoleErrors: out.consoleErrors };
  out.allPass = Object.values(out.checks).every(c => c.pass);
} catch (e) { out.exception = String(e && e.stack || e); out.allPass = false; }
finally { await stopChrome(ctx); }
out.finishedAt = new Date().toISOString();
writeFileSync(`m1-evidence/${TAG}-verify.json`, JSON.stringify(out, null, 1));
const brief = { allPass: out.allPass, checks: Object.fromEntries(Object.entries(out.checks).map(([k, v]) => [k, v.pass])), tiers: out.checks.tiers, adaptive: { start: out.adaptive.start, min: out.checks.adaptive && out.checks.adaptive.minScale, end: out.checks.adaptive && out.checks.adaptive.endScale }, cruise: { medianWall: out.cruise.medianWallFps, minWall: out.cruise.minWallFps, stateFps: out.cruise.stateFps, calls: out.cruise.maxCalls, tris: out.cruise.maxTris, scales: [...new Set((out.cruise.samples || []).map(r => r.scale))] }, drift: out.checks.drift, fallback: out.checks.postFallback, urlFallback: out.checks.urlFallback, exception: out.exception || null };
console.log(JSON.stringify(brief, null, 1));
process.exit(out.allPass ? 0 : 1);
