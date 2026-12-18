// =====================================================================================
//  Vice City demo — acceptance self-test bench.
//  Connects to an already-running Chrome DevTools endpoint (default http://127.0.0.1:9333) or spawns
//  Chrome itself when run outside the Windows DSH sandbox. Writes report.json + shots/*.png.
//  Usage: node capture.mjs [--port 9333] [--url http://127.0.0.1:8765/vicecity/index.html]
// =====================================================================================
import { startChrome, stopChrome, newPage, analyzePng, sleep } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9333);
const URL = args.url || 'http://127.0.0.1:8765/vicecity/index.html';
mkdirSync('shots', { recursive: true });
const results = [], consoleErrors = [], consoleWarnings = [], shots = [];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrapAngle = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
function record(id, title, pass, detail) { results.push({ id, title, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${title} — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); }
const S = page => page.evaluate(() => window.__demo.state());
const N = page => page.evaluate(() => window.__demo.npcs());
const shoot = async (page, name) => { const p = `shots/${name}.png`; const buf = await page.screenshot({ path: p, type: 'png' }); const st = await analyzePng(page, buf); shots.push({ name, path: p, meanBrightness: st.mean, nonBlackRatio: st.nonBlackRatio }); return st; };
// region statistics of a PNG (fractions of dark / bright pixels) — used for HUD/cockpit framing checks
const regionStats = (page, buf, x0, y0, x1, y1) => page.evaluate(async ([b64, x0, y0, x1, y1]) => {
  const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const sx = c.width / 1280, sy = c.height / 720;
  const d = g.getImageData(Math.round(x0 * sx), Math.round(y0 * sy), Math.round((x1 - x0) * sx), Math.round((y1 - y0) * sy)).data;
  let dark = 0, bright = 0, red = 0, n = d.length / 4, sum = 0;
  for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; sum += v; if (v < 180) dark++; if (v > 330) bright++; if (d[i] > 90 && d[i] > 1.6 * (d[i + 1] + d[i + 2])) red++; }
  return { darkRatio: +(dark / n).toFixed(3), brightRatio: +(bright / n).toFixed(3), redRatio: +(red / n).toFixed(3), mean: +(sum / n / 3).toFixed(1) };
}, [buf.toString('base64'), x0, y0, x1, y1]);

const ctx = await startChrome({ headless: true, port: PORT });
const T0 = Date.now();
let page, info = { cdnReachable: false, vendorFallback: false, externalChrome: !!ctx.external, port: PORT, url: URL };
try {
  page = await newPage(ctx.browser);
  page.logs.length = 0;
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  let ready = true;
  try { await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 30000 }); } catch { ready = false; }
  const readyMs = Date.now() - t0;
  record('ready', '__demo.ready within 30s', ready, `${readyMs} ms (first frame ${await page.evaluate(() => window.__demo.firstFrameMs || -1)} ms)`);
  await page.click('#start').catch(e => consoleErrors.push('start click: ' + e.message));
  await sleep(1500);
  const dbg = await page.evaluate(() => window.__demo.debugInfo());
  info.cdnReachable = !!(dbg && dbg.cdn && dbg.cdn.length);
  info.cdnResources = dbg ? dbg.cdn : [];
  info.threeModuleSource = info.cdnReachable ? 'CDN (cdn.jsdelivr.net, three@0.160.0)' : 'unknown';

  // ---------- geometry helpers for NPC corridor checks (mirror of the sim) ----------
  const distToPolyline = (pts, x, z) => { let best = Infinity; for (let i = 1; i < pts.length; i++) { const ax = pts[i - 1][0], az = pts[i - 1][1], bx = pts[i][0], bz = pts[i][1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1, t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1); best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t))); } return best; };
  const onRoad = (x, z, tol) => dbg.streets.some(st => st.pts ? distToPolyline(st.pts, x, z) <= st.hw + tol : (() => { const len = Math.hypot(st.b[0] - st.a[0], st.b[1] - st.a[1]), dx = (st.b[0] - st.a[0]) / len, dz = (st.b[1] - st.a[1]) / len, px = x - st.a[0], pz = z - st.a[1], along = px * dx + pz * dz, lat = Math.abs(px * dz - pz * dx); return along >= -1 && along <= len + 1 && lat <= st.hw + tol; })()) || dbg.junctions.some(J => Math.abs(x - J.x) <= J.hw + tol && Math.abs(z - J.z) <= J.hw + tol);
  // lateral clearance to the nearest carriageway edge (negative = on the road). The bridge footway sits inside the deck
  // footprint by design, so the bridge street is excluded here (its pedestrians are still covered by nearPedPath).
  const lateralToStreet = (x, z) => { let best = Infinity; for (const st of dbg.streets) { if (st.pts || st.kind === 'bridge') continue; const len = Math.hypot(st.b[0] - st.a[0], st.b[1] - st.a[1]), dx = (st.b[0] - st.a[0]) / len, dz = (st.b[1] - st.a[1]) / len, px = x - st.a[0], pz = z - st.a[1], along = px * dx + pz * dz; if (along < 0 || along > len) continue; best = Math.min(best, Math.abs(px * dz - pz * dx) - st.hw); } return best; };
  const nearPedPath = (x, z) => dbg.pedPaths.some(p => distToPolyline(p.pts, x, z) <= 2.0);

  // ---------- 1) acceleration ----------
  const drive = async (secs, input) => { await page.evaluate(i => { window.__demo.setThrottle(i.throttle); window.__demo.setSteer(i.steer); window.__demo.setHandbrake(!!i.handbrake); }, input); await sleep(secs * 1000); };
  const resetInputs = () => page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  let accPass = false, v4 = 0, vTop = 0, tries = 0;
  while (tries < 3 && !accPass) {
    tries++;
    await resetInputs();
    await page.evaluate(x => { window.__demo.view('chase'); window.__demo.teleport(x, 505.5, Math.PI / 2); }, -300 - tries * 150);
    await sleep(300);
    await drive(4, { throttle: 1, steer: 0 });
    v4 = (await S(page)).speedKmh;
    await drive(16, { throttle: 1, steer: 0 });
    const st = await S(page); vTop = st.speedKmh;
    accPass = v4 >= 80 && vTop >= 150;
    if (!accPass) console.log(`  retry accel: v4=${v4} vTop=${vTop} pos=${JSON.stringify(st.pos)}`);
  }
  await resetInputs();
  record('accel', 'setThrottle(1) 4s → speedKmh ≥ 80 (and ≥150 sustained)', v4 >= 80, { speedAfter4s: v4 });
  record('topspeed', 'sustained full throttle reaches ≥150 km/h', vTop >= 150, { speedAfter20s: vTop });

  // ---------- 2) steering ----------
  await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-300, 505.5, Math.PI / 2); });
  await sleep(300);
  await drive(2.5, { throttle: 1, steer: 0 });
  const h0 = (await S(page)).heading;
  await drive(1.5, { throttle: 0.5, steer: 1 });
  const st2 = await S(page); const dh = Math.abs(wrapAngle(st2.heading - h0));
  await resetInputs();
  record('steer', 'moving + setSteer(1) → |Δheading| ≥ 0.3 rad', dh >= 0.3, { deltaHeadingRad: +dh.toFixed(3), speedKmh: st2.speedKmh });

  // ---------- 3) drift ----------
  await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-300, 505.5, Math.PI / 2); });
  await sleep(300);
  await drive(4.5, { throttle: 1, steer: 0 });
  await drive(0.9, { throttle: 0.4, steer: 1, handbrake: true });
  const st3 = await S(page);
  const velAng = Math.atan2(st3.vel.x, st3.vel.z), slip = Math.abs(wrapAngle(velAng - st3.heading));
  const driftShot = await shoot(page, 'drift');
  await resetInputs();
  record('drift', 'handbrake + steer → velocity/heading slip angle ≥ 0.15 rad', slip >= 0.15, { slipRad: +slip.toFixed(3), speedKmh: st3.speedKmh });
  record('skid', 'handbrake drift leaves visible skid marks (state.skidMarks > 0)', st3.skidMarks > 0, { skidMarks: st3.skidMarks, slipRad: +slip.toFixed(3) });

  // ---------- 4) collision ----------
  const b = dbg.buildings.find(b => b.facing === 'S' && b.z < 500 && b.z > 460 && Math.abs(b.x + 200) < 150) || dbg.buildings.find(b => b.facing === 'S');
  const frontZ = b.z + b.d / 2;
  await page.evaluate((x, z) => { window.__demo.view('chase'); window.__demo.teleport(x, z, Math.PI); }, b.x, frontZ + 10);
  await sleep(300);
  await drive(3, { throttle: 1, steer: 0 });
  const st4 = await S(page);
  const inside = st4.pos.x > b.x - b.w / 2 + 0.3 && st4.pos.x < b.x + b.w / 2 - 0.3 && st4.pos.z > b.z - b.d / 2 + 0.3 && st4.pos.z < b.z + b.d / 2 - 0.3;
  await shoot(page, 'collision');
  const speedAfterHit = st4.speedKmh, zAfterHit = st4.pos.z;
  await drive(2, { throttle: -1, steer: 0 });
  const st4b = await S(page);
  await resetInputs();
  record('collision', 'drive into building → no penetration, speed cut', !inside && speedAfterHit < 5, { building: { x: b.x, z: b.z, w: b.w, d: b.d }, carPos: st4.pos, facadeZ: frontZ, speedKmhAfter: speedAfterHit });
  record('collision-reverse', 'reverse away from wall after impact', st4b.pos.z > zAfterHit + 2 && st4b.pos.z >= frontZ - 0.5, { zAfterHit, zAfterReverse: st4b.pos.z });
  // F reset
  await page.evaluate(() => window.__demo.pressKey('f'));
  await sleep(200);
  const stF = await S(page);
  record('reset-f', 'F resets car onto nearest road surface', stF.pos.y > -0.3, { pos: stF.pos, speedKmh: stF.speedKmh });

  // ---------- 5) camera toggle ----------
  await page.evaluate(() => window.__demo.view('cockpit'));
  await sleep(1200);
  const cockpitState = await S(page);
  const cockpitShot = await shoot(page, 'cockpit');
  await page.evaluate(() => window.__demo.pressKey('c'));
  await sleep(400);
  const camAfterC = (await S(page)).camera;
  await shoot(page, 'chase');
  await page.evaluate(() => window.__demo.pressKey('c'));
  await sleep(400);
  const camBack = (await S(page)).camera;
  record('camera', 'C toggles cockpit ↔ chase', cockpitState.camera === 'cockpit' && camAfterC === 'chase' && camBack === 'cockpit', { start: cockpitState.camera, afterC: camAfterC, back: camBack });

  // ---------- 6) exit / enter car ----------
  await page.evaluate(() => window.__demo.teleport(-40, 505.5, Math.PI / 2));
  await sleep(200);
  await page.evaluate(() => window.__demo.pressKey('e'));
  await sleep(300);
  const w0 = await S(page);
  await drive(0.6, { throttle: 1, steer: 0 });
  const w1 = await S(page);
  await resetInputs();
  const walkShot = await shoot(page, 'walk');
  await page.evaluate(() => window.__demo.teleport(-40, 505.5, 0));
  await sleep(200);
  await page.evaluate(() => window.__demo.pressKey('e'));
  await sleep(300);
  const w2 = await S(page);
  record('walk', 'E exits car → walk mode; throttle moves the walker', w0.mode === 'walk' && Math.hypot(w1.pos.x - w0.pos.x, w1.pos.z - w0.pos.z) > 0.5, { modeAfterE: w0.mode, moved: +Math.hypot(w1.pos.x - w0.pos.x, w1.pos.z - w0.pos.z).toFixed(2) });
  record('walk-enter', 'E near the car → back to drive mode', w2.mode === 'drive', { mode: w2.mode });

  // ---------- 7) NPCs ----------
  const n1 = await N(page); await sleep(3000); const n2 = await N(page);
  const moved = (arr1, arr2) => arr1.filter(o => o.type === 'car').map((o, i) => [o, arr2.filter(c => c.type === 'car')[i]]).filter(([a, c]) => Math.hypot(a.pos.x - c.pos.x, a.pos.z - c.pos.z) >= 2).length;
  const cars1 = n1.filter(o => o.type === 'car'), cars2 = n2.filter(o => o.type === 'car'), peds1 = n1.filter(o => o.type === 'ped'), peds2 = n2.filter(o => o.type === 'ped');
  const carsMoved = cars1.filter((c, i) => Math.hypot(c.pos.x - cars2[i].pos.x, c.pos.z - cars2[i].pos.z) >= 2).length;
  const pedsMoved = peds1.filter((p, i) => Math.hypot(p.pos.x - peds2[i].pos.x, p.pos.z - peds2[i].pos.z) >= 2).length;
  const carsOffRoad = cars2.filter(c => !onRoad(c.pos.x, c.pos.z, 0.6)).length;
  const carsGround = cars2.every(c => c.pos.y > -0.3);
  const pedsOnRoad = peds2.filter(p => lateralToStreet(p.pos.x, p.pos.z) <= -0.3).length;
  const pedsNearPath = peds2.filter(p => nearPedPath(p.pos.x, p.pos.z)).length;
  record('npc-count', 'NPC counts: 20–30 cars, 40–60 peds', cars2.length >= 20 && cars2.length <= 30 && peds2.length >= 40 && peds2.length <= 60, { cars: cars2.length, peds: peds2.length });
  record('npc-move', 'cars & peds move ≥2 units in 3s (≥90%)', carsMoved >= cars2.length * 0.9 && pedsMoved >= peds2.length * 0.9, { carsMoved: `${carsMoved}/${cars2.length}`, pedsMoved: `${pedsMoved}/${peds2.length}` });
  record('npc-road', 'all traffic cars inside the road corridor', carsOffRoad === 0 && carsGround, { offRoad: carsOffRoad, minCarY: Math.min(...cars2.map(c => c.pos.y)) });
  record('npc-sidewalk', 'pedestrians on sidewalks/promenade/pier (none on the carriageway)', pedsOnRoad === 0 && pedsNearPath >= peds2.length * 0.9, { onCarriageway: pedsOnRoad, nearWalkPath: `${pedsNearPath}/${peds2.length}` });
  // skid marks fade: ~25 s after the drift test the ring must have expired the bands laid there
  const skidLater = (await S(page)).skidMarks;
  record('skid-fade', 'skid marks expire (skidMarks lower ~25s after the drift)', skidLater < st3.skidMarks, { rightAfterDrift: st3.skidMarks, later: skidLater });

  // ---------- 8) radio / rpm / autoplay ----------
  await page.evaluate(() => window.__demo.pressKey('r')); await sleep(200);
  const r1 = (await S(page)).radio;
  await page.evaluate(() => window.__demo.pressKey('r')); await sleep(200);
  const r2 = (await S(page)).radio;
  await page.evaluate(() => window.__demo.pressKey('m')); await sleep(200);
  const m1 = (await S(page)).muted;
  await page.evaluate(() => window.__demo.pressKey('m')); await sleep(200);
  const rpmIdle = (await S(page)).rpm;
  await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-300, 505.5, Math.PI / 2); }); await sleep(300);
  await drive(5, { throttle: 1, steer: 0 });
  const rpmFast = (await S(page)).rpm;
  await resetInputs();
  const autoplayErrs = [...page.logs, ...await page.evaluate(() => window.__demo.errors)].filter(l => /autoplay|AudioContext was not allowed/i.test(l));
  record('radio', 'R toggles radio, M toggles mute', r1 === false && r2 === true && m1 === true, { afterFirstR: r1, afterSecondR: r2, mutedAfterM: m1 });
  record('rpm', 'rpm rises with speed', rpmFast > rpmIdle + 1500, { rpmIdle, rpmAtSpeed: rpmFast });
  record('autoplay', 'no AudioContext autoplay errors/warnings', autoplayErrs.length === 0, autoplayErrs);

  // ---------- 9) HUD ----------
  await page.evaluate(() => window.__demo.view('chase')); await sleep(400);
  const toastNow = await page.evaluate(() => ({ toast: document.getElementById('toast').textContent, on: document.getElementById('toast').classList.contains('on'), district: window.__demo.state().district }));
  await drive(3, { throttle: 1, steer: 0 });
  const hud = await page.evaluate(() => ({ speedText: parseInt(document.getElementById('speed').textContent, 10), gear: document.getElementById('gear').textContent, toast: document.getElementById('toast').textContent, toastOn: document.getElementById('toast').classList.contains('on'), mode: document.getElementById('chipMode').textContent, cam: document.getElementById('chipCam').textContent }));
  const stHud = await S(page);
  await resetInputs();
  const mm = await page.evaluate(() => { const c = document.getElementById('minimap'); const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; const set = new Set(); let nonBg = 0; for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4); set.add(k); if (k !== '1,2,5' && k !== '1,2,4') nonBg++; } return { colors: set.size, nonBgRatio: +(nonBg / (d.length / 4)).toFixed(3) }; });
  record('hud-speed', 'HUD speedometer within ±5 of state.speedKmh', Math.abs(hud.speedText - stHud.speedKmh) <= 5, { hud: hud.speedText, state: stHud.speedKmh, gear: hud.gear });
  record('hud-minimap', 'minimap renders road network (varied colors, roads drawn)', mm.colors > 12 && mm.nonBgRatio > 0.3, mm);
  record('hud-toast', 'district toast shown on entering a district', toastNow.on && /Beach|海滨/i.test(toastNow.toast) && toastNow.toast === toastNow.district, { toast: toastNow.toast, on: toastNow.on, district: toastNow.district, mode: hud.mode, cam: hud.cam });
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(400);
  const helpOn = await page.evaluate(() => document.getElementById('help').classList.contains('on'));
  await shoot(page, 'help');
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(200);
  const helpOff = await page.evaluate(() => !document.getElementById('help').classList.contains('on'));
  record('hud-help', 'H toggles the help overlay', helpOn && helpOff, { on: helpOn, off: helpOff });

  // ---------- 10) preset views + performance ----------
  const VIEWS = ['beach', 'oldtown', 'downtown', 'bridge', 'hilltop', 'marina', 'cockpit', 'chase', 'walkbeach'];
  const perView = {};
  for (const v of VIEWS) {
    await page.evaluate(name => window.__demo.view(name), v);
    await sleep(2500);
    const st = await S(page);
    const shot = await shoot(page, v);
    perView[v] = { state: st, meanBrightness: shot.mean, nonBlackRatio: shot.nonBlackRatio };
    const expectWalk = v === 'walkbeach';
    record(`view-${v}`, `preset "${v}" renders (mode=${expectWalk ? 'walk' : 'drive'}, non-blank, budget)`, st.mode === (expectWalk ? 'walk' : 'drive') && shot.nonBlackRatio > 0.6 && shot.mean > 12 && st.drawCalls <= 450 && st.triangles <= 1600000, { mode: st.mode, camera: st.camera, district: st.district, drawCalls: st.drawCalls, triangles: st.triangles, fps: st.fps, mean: shot.mean });
    if (v === 'cockpit') {
      // cockpit framing sanity (from the screenshot): dark dashboard/wheel in the lower-centre band, bright scene through the windshield above it
      const buf = await page.screenshot({ type: 'png' });
      const dash = await regionStats(page, buf, 420, 350, 860, 470), hood = await regionStats(page, buf, 300, 600, 980, 700), top = await regionStats(page, buf, 100, 220, 1180, 330);
      record('cockpit-framing', 'cockpit view: dark dashboard/wheel band, red bonnet below it, bright scene through the windshield', dash.darkRatio > 0.5 && top.brightRatio > 0.3 && hood.redRatio > 0.5, { dash, hood, upper: top });
    }
  }
  // fps after warm-up (10s) on a representative driving view
  await page.evaluate(() => window.__demo.view('beach')); await sleep(10000);
  const fpsSamples = [];
  for (let i = 0; i < 5; i++) { await sleep(1000); fpsSamples.push((await S(page)).fps); }
  const fpsAvg = fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length;
  record('fps', 'fps ≥ 15 after 10s warm-up (1280×720, SwiftShader)', fpsAvg >= 15, { avg: +fpsAvg.toFixed(1), samples: fpsSamples, renderer: (await S(page)).renderer });
  const worstCalls = Math.max(...Object.values(perView).map(p => p.state.drawCalls)), worstTris = Math.max(...Object.values(perView).map(p => p.state.triangles));
  record('budget', 'all presets within drawCalls ≤ 450 and triangles ≤ 1.6M', worstCalls <= 450 && worstTris <= 1600000, { worstCalls, worstTris });

  // ---------- errors ----------
  const demoErrors = await page.evaluate(() => window.__demo.errors);
  consoleErrors.push(...page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]')));
  consoleWarnings.push(...page.logs.filter(l => l.startsWith('[console.warning]')));
  record('errors', '__demo.errors empty and no console errors', demoErrors.length === 0 && consoleErrors.length === 0, { demoErrors, consoleErrors });
} catch (e) {
  record('harness', 'harness completed without exceptions', false, e.stack || e.message);
} finally {
  await stopChrome(ctx);
}

const passed = results.filter(r => r.pass).length, failed = results.filter(r => !r.pass);
const report = {
  generatedAt: new Date().toISOString(), durationMs: Date.now() - T0, url: URL, environment: info,
  summary: { total: results.length, passed, failed: failed.length, allPass: failed.length === 0 },
  results, consoleErrors, consoleWarnings, shots
};
writeFileSync('report.json', JSON.stringify(report, null, 2));
console.log(`\n${passed}/${results.length} passed → report.json`);
process.exit(failed.length ? 1 : 0);
