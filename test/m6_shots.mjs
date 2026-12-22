// =====================================================================================
//  v3-M6 GPU-tier evidence shots: cockpit (straight / steered), a walking 3/4 look at the player car, and the three
//  exterior districts. Prints draw calls / triangles / fps per view. Software tier also works (slower, rougher).
//  Usage: node --import ./m6_preload.mjs m6_shots.mjs [port] [comma,separated,views] [--soft]
// =====================================================================================
import { startChrome, stopChrome, newPage, shot, analyzePng, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const PORT = Number(args[0] || 9342);
const SOFT = process.argv.includes('--soft');
const VIEWS = (args[1] || 'cockpit,cockpit-steer,car34,beach,downtown,oldtown').split(',');
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
mkdirSync('m6-evidence', { recursive: true });
const out = {};
const ctx = await startChrome({ headless: true, gpu: !SOFT, profile: SOFT ? 'm6-soft' : 'm6-gpu', port: PORT });
try {
  const page = await newPage(ctx.browser);
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 120000 });
  await page.evaluate(() => { Element.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await domClick(page, '#start'); await sleep(1500);
  for (const v of VIEWS) {
    if (v === 'cockpit-steer') { await page.evaluate(() => { window.__demo.view('cockpit'); window.__demo.setSteer(1); }); await sleep(700); }
    else if (v === 'beachkit') { await page.evaluate(() => { window.__demo.view('walkbeach'); window.__demo.teleport(-330, 537, Math.PI / 2 - 0.38); }); }
    else if (v === 'rear34') { await page.evaluate(() => { window.__demo.view('beach'); window.__demo.view('walkbeach'); window.__demo.teleport(-126, 500.5, 0.87); }); }
    else if (v === 'brake') { await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-300, 505.5, Math.PI / 2); window.__demo.setThrottle(1); }); await sleep(4500); await page.evaluate(() => { window.__demo.setThrottle(-1); window.__demo.setHandbrake(true); }); await sleep(700); }
    else if (v === 'traffic') { await page.evaluate(() => { window.__demo.view('walkbeach'); window.__demo.teleport(-300, 489.5, 0.5); }); }
    else if (v === 'car34') { await page.evaluate(() => { window.__demo.view('beach'); window.__demo.view('walkbeach'); window.__demo.teleport(-111.5, 512.5, 0.92 - Math.PI); }); }
    else await page.evaluate(name => window.__demo.view(name), v);
    if (v === 'brake') { /* shot right after the brake input */ } else await sleep(v === 'car34' || v === 'traffic' ? 4800 : 3200);
    const st = await page.evaluate(() => { const s = window.__demo.state(); return { fps: s.fps, drawCalls: s.drawCalls, triangles: s.triangles, renderer: s.renderer, exposure: s.exposure, quality: s.quality, pos: s.pos, camera: s.camera, errors: window.__demo.errors.slice() }; });
    const p = `m6-evidence/m6-${SOFT ? 'soft-' : ''}${v}.png`;
    const buf = await shot(page, p); const a = await analyzePng(page, buf);
    out[v] = { path: p, ...st, mean: a.mean, meanRGB: a.meanRGB };
    console.log(`${v.padEnd(14)} fps ${st.fps} calls ${st.drawCalls} tris ${st.triangles} ev ${st.exposure} mean ${a.mean} rgb ${a.meanRGB.join('/')} errors ${st.errors.length}`);
    if (v === 'cockpit-steer') await page.evaluate(() => window.__demo.setSteer(0));
    if (v === 'brake') await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setHandbrake(false); });
  }
  out.errors = await page.evaluate(() => window.__demo.errors.slice());
  out.console = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
  console.log('errors', JSON.stringify(out.errors), 'console', JSON.stringify(out.console));
} finally { await stopChrome(ctx); }
writeFileSync(`m6-evidence/m6-shots-${SOFT ? 'soft' : 'gpu'}.json`, JSON.stringify({ generatedAt: new Date().toISOString(), views: out }, null, 2));






