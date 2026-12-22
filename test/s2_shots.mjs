// =====================================================================================
//  S2 · 《龙华 · 深圳北站》 screenshot + satellite-overlay capture (GPU tier, chrome-headless-shell + d3d11).
//  Output (test/shots): s2-title.png, s2-<view>.png for station-east / station-west / station-front /
//  avenue / towers / park / metro / cockpit / chase, s2-map-top.png, s2-overlay.png, s2-shots.json.
//  Run from vicecity/test:  node s2_shots.mjs
//  Safety: only lib.mjs startChrome / shot / domClick; never CDP Input or a visible browser.
// =====================================================================================
import { startChrome, stopChrome, newPage, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const URL = 'http://127.0.0.1:8766/vicecity/index.html';
const PORT = Number(process.argv[2] || 9381);
const VIEWS = ['station-east', 'station-west', 'station-front', 'avenue', 'towers', 'park', 'metro', 'cockpit', 'chase'];
mkdirSync('shots', { recursive: true });
const report = { url: URL, startedAt: new Date().toISOString(), views: {} };
const ctx = await startChrome({ gpu: true, port: PORT, profile: 's2-shots' });
const page = await newPage(ctx.browser);
async function overlay(renderBuf, outPath) {
  const dataUrl = await page.evaluate(async b64 => {
    const load = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    const sat = await load('./geo/sat-z17.png'), ren = await load('data:image/png;base64,' + b64);
    const W = 3840, H = 2304, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    g.drawImage(sat, 0, 0, W, H); g.globalAlpha = 0.46; g.drawImage(ren, 0, 0, W, H); g.globalAlpha = 1;
    const out = document.createElement('canvas'); out.width = 1920; out.height = 1152; out.getContext('2d').drawImage(c, 0, 0, 1920, 1152);
    return out.toDataURL('image/png');
  }, renderBuf.toString('base64'));
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64'); writeFileSync(outPath, buf); return buf;
}
try {
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (_) {} });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  let ready = false; const t0 = Date.now();
  for (let i = 0; i < 200; i++) { ready = await page.evaluate(() => !!(window.__demo && window.__demo.ready)); if (ready) break; await sleep(200); }
  if (!ready) throw new Error('page not ready: ' + JSON.stringify(await page.evaluate(() => window.__demo.errors.slice(0, 5))));
  report.readyMs = Date.now() - t0; await sleep(1000);
  await shot(page, 'shots/s2-title.png');
  await domClick(page, '#start'); await sleep(2600);
  for (const v of VIEWS) {
    const ok = await page.evaluate(n => window.__demo.view(n), v); if (!ok) throw new Error('view not found: ' + v);
    await sleep(4200);
    const buf = await shot(page, `shots/s2-${v}.png`);
    const st = await page.evaluate(() => { const s = window.__demo.state(); return { mode: s.mode, camera: s.camera, pos: s.pos, district: s.district, drawCalls: s.drawCalls, triangles: s.triangles, fps: Math.round(s.fps), errors: window.__demo.errors.length }; });
    report.views[v] = { path: `shots/s2-${v}.png`, bytes: buf.length, ...st };
    console.log(v, JSON.stringify({ calls: st.drawCalls, tris: st.triangles, district: st.district, errors: st.errors, bytes: buf.length }));
  }
  // Orthographic map-top (hud hidden), then blend it 46/54 over Esri z17 in-page.
  await page.evaluate(() => { window.__demo.view('map-top'); document.querySelectorAll('.hud').forEach(n => n.style.display = 'none'); });
  await sleep(1200);
  const mapBuf = await shot(page, 'shots/s2-map-top.png');
  const ovBuf = await overlay(mapBuf, 'shots/s2-overlay.png');
  report.views['map-top'] = { path: 'shots/s2-map-top.png', bytes: mapBuf.length, ...(await page.evaluate(() => { const s = window.__demo.state(); return { camera: 'orthographic', drawCalls: s.drawCalls, triangles: s.triangles, bounds: window.__s2.station && window.__demo._camera.isOrthographicCamera }; })) };
  report.overlay = { path: 'shots/s2-overlay.png', bytes: ovBuf.length, method: 'Esri World Imagery z17 + orthographic map-top, 46% render alpha, 1920×1152' };
  report.geo = await page.evaluate(() => { const g = window.__demo.geo(); return { roads: g.roads.ways, lanes: g.roads.lanes, trafficLanes: g.roads.trafficLanes, connectors: g.roads.connectors, buildings: g.buildings.placed, placedCore: g.buildings.placedCore, placedMinimumCore: g.buildings.placedMinimumCore, railWays: g.rail.ways, metroWays: g.metro.ways, trees: g.trees.total, parks: g.land.polygons }; });
  report.errors = await page.evaluate(() => window.__demo.errors.slice());
  report.console = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  report.finishedAt = new Date().toISOString();
  writeFileSync('shots/s2-shots.json', JSON.stringify(report, null, 2));
  console.log('errors', report.errors.length, 'console', report.console.length, 'overlay bytes', ovBuf.length);
} finally { await stopChrome(ctx); }
