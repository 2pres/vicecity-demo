// =====================================================================================
//  S1 · 《龙华 · 深圳北站》 screenshot capture (GPU tier, chrome-headless-shell + d3d11, 1280×720).
//  Output: test/shots/s1-title.png, s1-<view>.png for station-east / station-west / station-front / avenue /
//  towers / park / metro / cockpit / chase + test/shots/s1-shots.json.
//  Run from vicecity/test:  node s1_shots.mjs
// =====================================================================================
import { startChrome, stopChrome, newPage, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const URL = 'http://127.0.0.1:8766/vicecity/index.html';
const PORT = Number(process.argv[2] || 9341);
const VIEWS = ['station-east', 'station-west', 'station-front', 'avenue', 'towers', 'park', 'metro', 'cockpit', 'chase'];
mkdirSync('shots', { recursive: true });
const report = { url: URL, startedAt: new Date().toISOString(), views: {} };
const ctx = await startChrome({ gpu: true, port: PORT, profile: 's1-gpu' });
const page = await newPage(ctx.browser);
try {
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (_) {} });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  let ready = false; const t0 = Date.now();
  for (let i = 0; i < 150; i++) { ready = await page.evaluate(() => !!(window.__demo && window.__demo.ready)); if (ready) break; await sleep(200); }
  if (!ready) throw new Error('page not ready in 30 s: ' + JSON.stringify(await page.evaluate(() => window.__demo.errors.slice(0, 5))));
  report.readyMs = Date.now() - t0;
  await sleep(1600);
  await shot(page, 'shots/s1-title.png');
  await domClick(page, '#start');
  await sleep(2800);                                       // deploy card fades out over ~2.1 s
  for (const v of VIEWS) {
    const ok = await page.evaluate(n => window.__demo.view(n), v);
    if (!ok) throw new Error('view not found: ' + v);
    await sleep(4400);                                     // let the district toast + fade finish so the frame is clean
    if (v === 'metro') {
      // the camera looks north up the southern approach: wait for a metro train to glide into that approach, then shoot at once
      let seen = false;
      for (let i = 0; i < 360; i++) { const r = await page.evaluate(() => window.__demo.rail()); if (r.some(x => x.kind === 'metro' && x.z > 62 && x.z < 112)) { seen = true; break; } await sleep(150); }
      report.metroTrainInApproach = seen; await sleep(220);
    }
    const path = `shots/s1-${v}.png`;
    const buf = await shot(page, path);
    const st = await page.evaluate(() => { const s = window.__demo.state(); return { mode: s.mode, camera: s.camera, pos: s.pos, heading: s.heading, district: s.district, drawCalls: s.drawCalls, triangles: s.triangles, fps: s.fps, quality: s.quality, errors: window.__demo.errors.length, rail: s.rail.map(r => ({ id: r.id, kind: r.kind, x: r.x, z: r.z, moving: r.moving })) }; });
    report.views[v] = { path, bytes: buf.length, ...st };
    console.log(v, JSON.stringify({ calls: st.drawCalls, tris: st.triangles, district: st.district, errors: st.errors, bytes: buf.length }));
  }
  report.errors = await page.evaluate(() => window.__demo.errors.slice());
  report.console = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  report.finishedAt = new Date().toISOString();
  writeFileSync('shots/s1-shots.json', JSON.stringify(report, null, 2));
  console.log('errors', report.errors.length, 'console', report.console.length);
} finally { await stopChrome(ctx); }
