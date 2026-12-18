// Focused probe: cost of the player car's PBR materials, the glow pass math, the glow tap count and the HUD at the
// test12 parking spot. Usage: node perfprobe2.mjs [--port 9333] [--ms 3000] [--drive]
import puppeteer from 'puppeteer-core';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9333), MS = Number(args.ms || 3000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a.map(x => typeof x === 'string' ? x : JSON.stringify(x)));
const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const browser = await puppeteer.connect({ browserWSEndpoint: ver.webSocketDebuggerUrl, defaultViewport: null, protocolTimeout: 180000 });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
const errors = [];
page.on('pageerror', e => errors.push(String(e.message)));
try {
  await page.goto('http://127.0.0.1:8765/vicecity/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__demo && window.__demo.ready === true, { timeout: 60000, polling: 250 });
  await page.evaluate(() => document.querySelector('#start').click());
  await page.evaluate(async () => { window.__THREE = await import('three'); });
  await page.evaluate(() => {
    window.__probe = (ms) => new Promise(res => { let n = 0; const t0 = performance.now(); const tick = () => { n++; const t = performance.now(); if (t - t0 < ms) requestAnimationFrame(tick); else res(+(n / ((t - t0) / 1000)).toFixed(1)); }; requestAnimationFrame(tick); });
    window.__park = () => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); window.__demo.teleport(-640, 505.5, 1.571); };
  });
  await page.evaluate(() => window.__park());
  await sleep(3000);
  const info = await page.evaluate(() => { const c = window.__demo._composer(); let carMeshes = 0, carMats = new Set(); window.__demo._car.traverse(o => { if (o.isMesh) { carMeshes++; carMats.add(o.material.type); } }); return { programs: c.renderer.info.programs.length, carMeshes, carMats: [...carMats] }; });
  log('programs=' + info.programs, 'carMeshes=' + info.carMeshes, 'carMats=' + info.carMats.join(','));
  const measure = async (label, apply, restore, settle = 3500) => {
    if (args.only && !label.includes(args.only)) return;
    await page.evaluate(() => window.__park());
    if (apply) await page.evaluate(apply);
    if (args.drive) await page.evaluate(() => window.__demo.setThrottle(1));
    await sleep(settle);
    const fps = await page.evaluate(ms => window.__probe(ms), MS);
    const st = await page.evaluate(() => window.__demo.state());
    log(label.padEnd(36), 'fps=' + String(fps).padStart(5), ' ms=' + (1000 / fps).toFixed(1).padStart(5), ' draw=' + String(st.drawCalls).padStart(3), ' tris=' + st.triangles);
    if (restore) await page.evaluate(restore);
  };
  const swapCar = (src) => `(() => { const car = window.__demo._car; car.__m = []; car.traverse(o => { if (o.isMesh) { car.__m.push([o, o.material]); } }); ${src} })()`;
  const unswap = `(() => { const car = window.__demo._car; for (const [o, m] of car.__m) o.material = m; })()`;
  await measure('baseline');
  await measure('car hidden', () => { window.__demo._car.visible = false; }, () => { window.__demo._car.visible = true; });
  await measure('car: single MeshBasic red', swapCar('const T = window.__THREE, b = new T.MeshBasicMaterial({ color: 0xff0000 }); for (const [o] of car.__m) o.material = b;'), unswap);
  await measure('car: MeshLambert (per part)', swapCar('const T = window.__THREE; for (const [o, m] of car.__m) { const l = new T.MeshLambertMaterial({ color: m.color ? m.color.clone() : 0xffffff, transparent: m.transparent, opacity: m.opacity, map: m.map || null }); o.material = l; }'), unswap);
  await measure('car: Phong (per part)', swapCar('const T = window.__THREE; for (const [o, m] of car.__m) { const l = new T.MeshPhongMaterial({ color: m.color ? m.color.clone() : 0xffffff, transparent: m.transparent, opacity: m.opacity, shininess: 60, specular: 0x444444 }); o.material = l; }'), unswap);
  await measure('car: PBR â†?Lambert only (Standardâ†’Lambert)', swapCar('const T = window.__THREE; for (const [o, m] of car.__m) { if (m.isMeshStandardMaterial) { const l = new T.MeshLambertMaterial({ color: m.color.clone(), transparent: m.transparent, opacity: m.opacity }); o.material = l; } }'), unswap);
  await measure('glow pass: trivial copy', () => { const c = window.__demo._composer(); const m = c.bloomPass.material; m.__fs = m.fragmentShader; m.fragmentShader = 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tDiffuse, vUv); }'; m.needsUpdate = true; }, () => { const c = window.__demo._composer(); const m = c.bloomPass.material; m.fragmentShader = m.__fs; m.needsUpdate = true; });
  await measure('glow pass: TAPS=3', () => { const c = window.__demo._composer(); const m = c.bloomPass.material; m.defines.TAPS = '3'; m.needsUpdate = true; }, () => { const c = window.__demo._composer(); const m = c.bloomPass.material; m.defines.TAPS = '6'; m.needsUpdate = true; });
  await measure('RT texture NearestFilter', () => { const c = window.__demo._composer(); const t = c.composer.renderTarget1.texture; t.magFilter = window.__THREE.NearestFilter; t.minFilter = window.__THREE.NearestFilter; t.needsUpdate = true; const t2 = c.composer.renderTarget2.texture; t2.magFilter = window.__THREE.NearestFilter; t2.minFilter = window.__THREE.NearestFilter; t2.needsUpdate = true; }, () => { const c = window.__demo._composer(); for (const t of [c.composer.renderTarget1.texture, c.composer.renderTarget2.texture]) { t.magFilter = window.__THREE.LinearFilter; t.minFilter = window.__THREE.LinearFilter; t.needsUpdate = true; } });
  await measure('direct render, pre-warmed 9s', () => { const c = window.__demo._composer(); c.composer.__r = c.composer.render; c.composer.render = () => c.renderer.render(window.__demo._scene, window.__demo._camera); }, () => { const c = window.__demo._composer(); c.composer.render = c.composer.__r; }, 30000);
  await measure('HUD hidden (all .hud)', () => { document.querySelectorAll('.hud').forEach(e => { e.style.display = 'none'; }); }, () => { document.querySelectorAll('.hud').forEach(e => { e.style.display = ''; }); });
  await measure('baseline (end)');
  log('errors:', JSON.stringify(errors));
} catch (e) { log('EXC', String(e && e.stack || e)); }
finally { try { await page.close(); } catch {} browser.disconnect(); }
