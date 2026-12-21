// v2-M3 performance bench: GPU cruise with free-drive HUD (baseline) vs. SUNSET RUN mission HUD active
// (compass tape scrolling + tracker + timers + world marker). Same chase-camera Beach Blvd cruise as m1_verify:
// 16 wall-clock seconds sampled once per second, first 3 samples (launch/camera settle) skipped for the median.
// Usage (from vicecity/test): node m3_perf.mjs [--port 9388] [--profile m3-perf-gpu]
import { startChrome, stopChrome, newPage, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9388), PROFILE = args.profile || 'm3-perf-gpu';
const URL = 'http://127.0.0.1:8765/vicecity/index.html', DIR = 'm3-evidence'; mkdirSync(DIR, { recursive: true });
let ctx, page; const out = { startedAt: new Date().toISOString(), port: PORT, profile: PROFILE, route: 'view(chase) + teleport(-1040,505.5,pi/2) then throttle=1 along Beach Blvd', warmupSamplesSkipped: 3, sampleCount: 16 };
async function sampleRun(label, setup) {
  await setup(); await sleep(300);
  await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-1040, 505.5, Math.PI / 2); });
  await sleep(250);
  await page.evaluate(() => window.__demo.setThrottle(1));
  const rows = []; let prev = await page.evaluate(() => ({ t: performance.now(), frames: window.__demo.state().frames }));
  for (let i = 0; i < 16; i++) {
    await sleep(1000);
    const s = await page.evaluate(() => { const st = window.__demo.state(); return { t: performance.now(), frames: st.frames, fps: st.fps, drawCalls: st.drawCalls, triangles: st.triangles, scale: st.scale, pixelRatio: st.pixelRatio, internalSize: st.internalSize, quality: st.quality, qualityRequested: st.qualityRequested, speedKmh: st.speedKmh, renderer: st.renderer, softRenderer: st.softRenderer, mission: st.mission.status, compassBearing: window.__demo.compass().bearing, errors: window.__demo.errors.slice() }; });
    const dt = (s.t - prev.t) / 1000, df = s.frames - prev.frames; rows.push({ i, fpsFrameDelta: +(df / dt).toFixed(2), emaFps: s.fps, drawCalls: s.drawCalls, triangles: s.triangles, scale: s.scale, pixelRatio: s.pixelRatio, internalSize: s.internalSize, speedKmh: s.speedKmh, compassBearing: +s.compassBearing.toFixed(1), mission: s.mission, errors: s.errors.length }); prev = s;
  }
  await page.evaluate(() => window.__demo.setThrottle(0));
  const vals = rows.slice(3).map(r => r.fpsFrameDelta).sort((a, b) => a - b), calls = rows.map(r => r.drawCalls), tris = rows.map(r => r.triangles);
  const med = a => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const stat = { samples: rows, fpsMedian: +med(vals).toFixed(2), fpsMean: +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2), fpsMin: +vals[0].toFixed(2), fpsMax: +vals[vals.length - 1].toFixed(2), callsMedian: med(calls), callsMax: Math.max(...calls), trisMedian: med(tris), trisMax: Math.max(...tris), scaleMedian: med(rows.map(r => r.scale)), internalSizeLast: rows[rows.length - 1].internalSize, speedMedian: med(rows.map(r => r.speedKmh)), bearingTravel: +(rows[rows.length - 1].compassBearing - rows[0].compassBearing).toFixed(1) };
  out[label] = stat; console.log(label, JSON.stringify({ fpsMedian: stat.fpsMedian, fpsMean: stat.fpsMean, fpsMin: stat.fpsMin, fpsMax: stat.fpsMax, callsMedian: stat.callsMedian, callsMax: stat.callsMax, trisMedian: stat.trisMedian, trisMax: stat.trisMax, scaleMedian: stat.scaleMedian, internalSizeLast: stat.internalSizeLast, speedMedian: stat.speedMedian, fpsSeries: vals }));
  return stat;
}
try {
  ctx = await startChrome({ headless: true, gpu: true, profile: PROFILE, port: PORT });
  page = await newPage(ctx.browser);
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 45000 });
  await sleep(800);
  await domClick(page, '#start'); await sleep(900);
  await page.evaluate(() => window.__demo.teleport(-1040, 505.5, Math.PI / 2));
  const free = await sampleRun('freeDriveCruise', async () => {});
  await sleep(400);
  await page.evaluate(() => { window.__demo.mission.start(); }); await sleep(500);
  await page.evaluate(() => window.__demo.teleport(-1040, 505.5, Math.PI / 2));
  const mis = await sampleRun('missionCruise', async () => {});
  const shotPath = `${DIR}/m3-20-perf-mission-cruise.png`; const buf = await shot(page, shotPath); out.shot = { path: shotPath, bytes: buf.length };
  out.errors = await page.evaluate(() => window.__demo.errors.slice());
  out.result = { freeFpsMedian: free.fpsMedian, missionFpsMedian: mis.fpsMedian, missionCallsMax: mis.callsMax, missionTrisMax: mis.trisMax };
  out.pass = mis.fpsMedian >= 59 && mis.callsMax <= 700 && mis.trisMax <= 3300000 && out.errors.length === 0 && mis.callsMedian <= 700 && mis.trisMedian <= 3300000;
  console.log('M3 PERF', out.pass ? 'PASS' : 'FAIL', JSON.stringify(out.result), 'errors', out.errors.length);
} catch (e) { out.exception = String(e && e.stack || e); console.error('M3 PERF EXCEPTION', e && e.stack || e); }
finally { try { writeFileSync(`${DIR}/m3-perf-report.json`, JSON.stringify(out, null, 1)); } catch (_) {} if (ctx) await stopChrome(ctx); process.exitCode = out.pass ? 0 : 1; }
