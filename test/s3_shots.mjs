// =====================================================================================
//  S3 · 《龙华 · 深圳北站》 daytime screenshot + reference comparison capture (GPU tier, chrome-headless-shell + d3d11).
//  Output (test/shots): s3-title.png, s3-<view>.png for station-east / station-west / station-front /
//  avenue / towers / park / metro / cockpit / chase, s3-map-top.png, s3-dusk-station-east.png, s3-overlay.png,
//  s3-compare-ref01.png (aerial station-front ⟷ Wikimedia ref-01, CC BY-SA 4.0), s3-compare-ref03.png / s3-compare-ref04.png
//  (plaza-level station-east ⟷ ref-03 / ref-04), s3-shots.json.
//  Run from vicecity/test:  node s3_shots.mjs
//  Safety: only lib.mjs startChrome / shot / domClick; never CDP Input or a visible browser.
// =====================================================================================
import { startChrome, stopChrome, newPage, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
const URL = 'http://127.0.0.1:8766/vicecity/index.html';
const PORT = Number(process.argv[2] || 9381);
const VIEWS = ['station-east', 'station-west', 'station-front', 'avenue', 'towers', 'park', 'metro', 'cockpit', 'chase', 'plaza-shops'];
mkdirSync('shots', { recursive: true });
const report = { url: URL, startedAt: new Date().toISOString(), views: {} };
const ctx = await startChrome({ gpu: true, port: PORT, profile: 's3-shots' });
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
// Side-by-side human review sheet: real reference photo (left, CC BY-SA, local comparison only) vs the S3 GPU render (right).
async function compare(renderPath, refPath, outPath, refLabel, oursLabel) {
  const b64 = readFileSync(renderPath).toString('base64');
  const dataUrl = await page.evaluate(async ({ b64, ref, refLabel, oursLabel }) => {
    const load = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    const ren = await load('data:image/png;base64,' + b64), rf = await load(ref), W = 1280, H = 720, c = document.createElement('canvas'); c.width = W * 2; c.height = H; const g = c.getContext('2d');
    g.fillStyle = '#0b1220'; g.fillRect(0, 0, W * 2, H);
    const cover = (im, x, y, w, h) => { const s = Math.max(w / im.width, h / im.height), dw = im.width * s, dh = im.height * s; g.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); };
    cover(rf, 0, 0, W, H); g.drawImage(ren, W, 0, W, H);
    g.fillStyle = 'rgba(6,14,26,0.78)'; g.fillRect(0, H - 46, W, 46); g.fillRect(W, H - 46, W, 46); g.fillStyle = '#ffffff'; g.textBaseline = 'middle'; g.font = '700 24px Bahnschrift, "Microsoft YaHei", Arial';
    g.fillText(refLabel, 22, H - 23, W - 44); g.fillText(oursLabel, W + 22, H - 23, W - 44);
    return c.toDataURL('image/png');
  }, { b64, ref: refPath, refLabel, oursLabel });
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64'); writeFileSync(outPath, buf); return buf.length;
}
try {
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (_) {} });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  let ready = false; const t0 = Date.now();
  for (let i = 0; i < 200; i++) { ready = await page.evaluate(() => !!(window.__demo && window.__demo.ready)); if (ready) break; await sleep(200); }
  if (!ready) throw new Error('page not ready: ' + JSON.stringify(await page.evaluate(() => window.__demo.errors.slice(0, 5))));
  report.readyMs = Date.now() - t0; await sleep(1000);
  await shot(page, 'shots/s3-title.png');
await domClick(page, '#start'); await sleep(2600);
// S3.2: stills are captured in the default automatic mode (pixel ratio 1.0 at DPR1, adaptive scale starts at 1.0 and only floors at 0.85).
// No setScale pin: these screenshots show exactly what the player gets.
for (const v of VIEWS) {
    const ok = await page.evaluate(n => window.__demo.view(n), v); if (!ok) throw new Error('view not found: ' + v);
    await sleep(4200);
    await page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('on'); }); await sleep(250);
    const buf = await shot(page, `shots/s3-${v}.png`);
    const st = await page.evaluate(() => { const s = window.__demo.state(), g = window.__demo.getRenderConfig(); return { mode: s.mode, camera: s.camera, pos: s.pos, district: s.district, drawCalls: s.drawCalls, triangles: s.triangles, fps: Math.round(s.fps), quality: s.quality, pixelRatio: s.pixelRatio, scale: s.scale, internalSize: s.internalSize, dpr: g.devicePixelRatio, samples: g.samples, targetSamples: g.targetSamples, shadowRes: g.shadowRes, errors: window.__demo.errors.length }; });
    report.views[v] = { path: `shots/s3-${v}.png`, bytes: buf.length, ...st };
    console.log(v, JSON.stringify({ calls: st.drawCalls, tris: st.triangles, quality: st.quality, pixelRatio: st.pixelRatio, scale: st.scale, internalSize: st.internalSize, samples: st.targetSamples, shadowRes: st.shadowRes, errors: st.errors, bytes: buf.length }));
  }
  // Orthographic map-top (hud hidden), then blend it 46/54 over Esri z17 in-page.
  // Optional dusk evidence frame (does not change the default: the page is switched back to day right after).
  await page.evaluate(() => { window.__demo.setTimeMode('dusk'); window.__demo.view('station-east'); }); await sleep(3800);
  await page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('on'); }); await sleep(250);
  const duskBuf = await shot(page, 'shots/s3-dusk-station-east.png');
  report.dusk = { path: 'shots/s3-dusk-station-east.png', bytes: duskBuf.length, ...(await page.evaluate(() => { const t = window.__demo.time(), s = window.__demo.state(); return { mode: t.mode, sky: t.sky, sunColor: t.sunColor, sunIntensity: t.sunIntensity, fog: t.fog, drawCalls: s.drawCalls, triangles: s.triangles, errors: window.__demo.errors.length }; })) };
  await page.evaluate(() => window.__demo.setTimeMode('day')); await sleep(700);
  await page.evaluate(() => { window.__demo.view('map-top'); document.querySelectorAll('.hud').forEach(n => n.style.display = 'none'); });
  await sleep(1200);
  const mapBuf = await shot(page, 'shots/s3-map-top.png');
  const ovBuf = await overlay(mapBuf, 'shots/s3-overlay.png');
  report.views['map-top'] = { path: 'shots/s3-map-top.png', bytes: mapBuf.length, ...(await page.evaluate(() => { const s = window.__demo.state(); return { camera: 'orthographic', drawCalls: s.drawCalls, triangles: s.triangles, bounds: window.__s2.station && window.__demo._camera.isOrthographicCamera }; })) };
  report.overlay = { path: 'shots/s3-overlay.png', bytes: ovBuf.length, method: 'Esri World Imagery z17 + orthographic map-top, 46% render alpha, 1920×1152' };
  // Side-by-side reference sheets for human review (the reference photos are NOT shipped as game assets; local comparison only).
  report.compare = {};
  report.compare.ref01 = { path: 'shots/s3-compare-ref01.png', bytes: await compare('shots/s3-station-front.png', './geo/refs/ref-01.jpg', 'shots/s3-compare-ref01.png', '实景参考 ref-01 · 深圳北站航拍（Wikimedia Commons, CC BY-SA 4.0）', 'S3 渲染 1280×720 · station-front · 白天网格天窗屋顶 / 红字站名 / 东广场中轴') };
  report.compare.ref03 = { path: 'shots/s3-compare-ref03.png', bytes: await compare('shots/s3-station-east.png', './geo/refs/ref-03.jpg', 'shots/s3-compare-ref03.png', '实景参考 ref-03 · 东广场仰视（Wikimedia Commons, CC BY-SA 2.5）', 'S3 渲染 1280×720 · station-east · 站前广场 / 环形雕塑 / 玻璃金字塔 / 棕榈') };
  report.compare.ref04 = { path: 'shots/s3-compare-ref04.png', bytes: await compare('shots/s3-station-east.png', './geo/refs/ref-04.jpg', 'shots/s3-compare-ref04.png', '实景参考 ref-04 · 站前仰视（Wikimedia Commons, CC BY-SA 4.0）', 'S3 渲染 1280×720 · station-east · 屋檐红字站名 / 蓝天白云 / 广场人流') };
  report.geo = await page.evaluate(() => { const g = window.__demo.geo(); return { roads: g.roads.ways, lanes: g.roads.lanes, trafficLanes: g.roads.trafficLanes, connectors: g.roads.connectors, buildings: g.buildings.placed, placedCore: g.buildings.placedCore, placedMinimumCore: g.buildings.placedMinimumCore, railWays: g.rail.ways, metroWays: g.metro.ways, trees: g.trees.total, parks: g.land.polygons }; });
  report.errors = await page.evaluate(() => window.__demo.errors.slice());
  report.console = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  report.finishedAt = new Date().toISOString();
  writeFileSync('shots/s3-shots.json', JSON.stringify(report, null, 2));
  console.log('errors', report.errors.length, 'console', report.console.length, 'overlay bytes', ovBuf.length);
} finally { await stopChrome(ctx); }
