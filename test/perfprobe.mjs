// Perf probe (dev tool): connects to an existing DevTools endpoint, parks the car at a fixed spot on Beach Blvd (the
// same place test12_perf.mjs samples fps) and measures the fps cost of each render subsystem by toggling it.
// Read-only for the demo; nothing is written except stdout.
// Usage: node perfprobe.mjs [--port 9333] [--ms 3000] [--census] [--drive]
import puppeteer from 'puppeteer-core';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9333), MS = Number(args.ms || 3000);
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a.map(x => typeof x === 'string' ? x : JSON.stringify(x)));

const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const browser = await puppeteer.connect({ browserWSEndpoint: ver.webSocketDebuggerUrl, defaultViewport: null, protocolTimeout: 180000 });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
const errors = [];
page.on('pageerror', e => errors.push(String(e.message)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
try {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__demo && window.__demo.ready === true, { timeout: 60000, polling: 250 });
  await page.evaluate(() => document.querySelector('#start').click());
  await page.evaluate(() => {
    window.__probe = (ms) => new Promise(res => { let n = 0; const t0 = performance.now(); const tick = () => { n++; const t = performance.now(); if (t - t0 < ms) requestAnimationFrame(tick); else res(+(n / ((t - t0) / 1000)).toFixed(1)); }; requestAnimationFrame(tick); });
    window.__park = () => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); window.__demo.teleport(-640, 505.5, 1.571); };
  });
  await page.evaluate(() => window.__park());
  await sleep(3000);
  const st0 = await page.evaluate(() => window.__demo.state());
  log('state', { renderer: st0.renderer, soft: st0.softRenderer, drawCalls: st0.drawCalls, triangles: st0.triangles, fps: st0.fps });

  if (args.census) {
    const census = await page.evaluate(() => {
      const rows = [];
      window.__demo._scene.traverse(o => {
        if (!o.isMesh) return;
        const g = o.geometry; const tris = ((g.index ? g.index.count : g.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1);
        const m = o.material; let label = (o.isInstancedMesh ? 'IM ' : '') + (m.type || '?') + (m.map ? '+map' : '') + (m.color ? '#' + m.color.getHexString() : '') + (m.vertexColors ? '+vc' : '') + (m.isShaderMaterial ? '(shader)' : '');
        const r = rows.find(x => x.label === label); if (r) { r.meshes++; r.tris += tris; } else rows.push({ label, meshes: 1, tris });
      });
      rows.sort((a, b) => b.tris - a.tris);
      return { total: rows.reduce((s, r) => s + r.tris, 0), rows };
    });
    log('TRIANGLE CENSUS total=' + Math.round(census.total));
    for (const r of census.rows) log('  ' + String(Math.round(r.tris)).padStart(7) + ' tris  ' + String(r.meshes).padStart(3) + ' meshes  ' + r.label);
  }

  const measure = async (label, apply, restore, arg) => {
    await page.evaluate(() => window.__park());
    if (apply) await page.evaluate(apply, arg);
    if (args.drive) await page.evaluate(() => window.__demo.setThrottle(1));
    await sleep(3500);
    const fps = await page.evaluate(ms => window.__probe(ms), MS);
    const st = await page.evaluate(() => window.__demo.state());
    log(label.padEnd(34), 'fps=' + String(fps).padStart(5), ' ms=' + (1000 / fps).toFixed(1).padStart(5), ' draw=' + String(st.drawCalls).padStart(3), ' tris=' + String(st.triangles).padStart(6), ' gameFps=' + st.fps);
    if (restore) await page.evaluate(restore, arg);
  };
  const hideBy = (predSrc) => `(() => { const s = window.__demo._scene; s.traverse(o => { if (${predSrc}) { o.userData.__hid = true; o.visible = false; } }); })()`;
  const unhide = `(() => { window.__demo._scene.traverse(o => { if (o.userData.__hid) { delete o.userData.__hid; o.visible = true; } }); })()`;
  await measure('baseline');
  await measure('baseline (repeat)');
  await measure('direct render (no composer)', () => { const c = window.__demo._composer(); c.composer.__r = c.composer.render; c.composer.render = () => c.renderer.render(window.__demo._scene, window.__demo._camera); }, () => { const c = window.__demo._composer(); c.composer.render = c.composer.__r; });
  await measure('glow pass disabled', () => { const c = window.__demo._composer(); c.bloomPass.enabled = false; }, () => { const c = window.__demo._composer(); c.bloomPass.enabled = true; });
  await measure('shadowMap autoUpdate=false', () => { const c = window.__demo._composer(); c.renderer.shadowMap.autoUpdate = false; }, () => { const c = window.__demo._composer(); c.renderer.shadowMap.autoUpdate = true; });
  await measure('shadowMap off', () => { const c = window.__demo._composer(); c.renderer.shadowMap.enabled = false; window.__demo._scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); }, () => { const c = window.__demo._composer(); c.renderer.shadowMap.enabled = true; window.__demo._scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); });
  await measure('hide palms (trunk+frond)', hideBy('o.isMesh && o.material && o.material.color && (o.material.color.getHex() === 0x8a6a48 || o.material.color.getHex() === 0x3b8a3c)'), unhide);
  await measure('hide metal+lampHead', hideBy('o.isMesh && o.material && o.material.color && (o.material.color.getHex() === 0x4a4c55 || (o.material.isMeshBasicMaterial && o.material.color.r > 2))'), unhide);
  await measure('hide facades (vc+map)', hideBy('o.isMesh && o.material && o.material.vertexColors && o.material.map'), unhide);
  await measure('hide terrain (PlaneGeometry)', hideBy('o.isMesh && o.geometry && o.geometry.type === "PlaneGeometry" && !o.material.map'), unhide);
  await measure('hide NPC InstancedMesh', hideBy('o.isInstancedMesh'), unhide);
  await measure('hide sky (BackSide shader)', hideBy('o.isMesh && o.material && o.material.isShaderMaterial && o.material.side === 1'), unhide);
  await measure('hide water (shader w/ time)', hideBy('o.isMesh && o.material && o.material.uniforms && o.material.uniforms.time'), unhide);
  await measure('hide player car', () => { window.__demo._car.visible = false; }, () => { window.__demo._car.visible = true; });
  for (const pr of [0.42, 0.38, 0.3]) await measure('pixelRatio ' + pr, (p) => { const c = window.__demo._composer(); c.renderer.setPixelRatio(p); c.composer.setSize(1280 * p, 720 * p); }, () => { const c = window.__demo._composer(); c.renderer.setPixelRatio(0.35); c.composer.setSize(1280 * 0.35, 720 * 0.35); }, pr);
  await measure('hide HUD minimap', () => { document.getElementById('minimap').style.display = 'none'; }, () => { document.getElementById('minimap').style.display = ''; });
  await measure('baseline (end)');
  log('errors:', JSON.stringify(errors));
} catch (e) { log('EXC', String(e && e.stack || e)); }
finally { try { await page.close(); } catch {} browser.disconnect(); }
