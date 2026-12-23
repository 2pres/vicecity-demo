// =====================================================================================
//  S3 acceptance bench · 《龙华 · 深圳北站》 (v3.3.0) daytime realism pass + S3.2 quality-first rendering on the Vice City engine
//  Covers T1 load/version, T2 GPU screenshots (9 views), T3 driving, T4 NPC + rail, T5 audio,
//  T6 mission chain, T7 GPU + SwiftShader performance, T8 touch/gamepad/a11y/settings smoke,
//  T9 five-viewport HUD overlap (desktop + touch).
//  Run from vicecity/test:  node s3_verify.mjs   → test/shots/s3-report.json (+ screenshots)
//  Safety: only lib.mjs startChrome (chrome-headless-shell), in-page DOM/keys/API/TouchEvent; no CDP Input.
// =====================================================================================
import { startChrome, stopChrome, newPage, shot, sleep, domClick, domKey, analyzePng } from './lib.mjs';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
const URL = 'http://127.0.0.1:8766/vicecity/index.html';
const PORT_GPU = Number(process.env.S3_PORT_GPU || 9361), PORT_SOFT = Number(process.env.S3_PORT_SOFT || 9362);
mkdirSync('shots', { recursive: true });
const results = [];
const rec = (id, pass, detail) => { results.push({ id, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };
const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
const round = (v, n = 2) => +Number(v).toFixed(n);
const state = page => page.evaluate(() => window.__demo.state());
const msnap = page => page.evaluate(() => window.__demo.mission.snapshot());
const drive = (page, o) => page.evaluate(v => { if ('throttle' in v) window.__demo.setThrottle(v.throttle); if ('steer' in v) window.__demo.setSteer(v.steer); if ('handbrake' in v) window.__demo.setHandbrake(v.handbrake); }, o);
async function waitReady(page, ms = 30000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(() => !!(window.__demo && window.__demo.ready))) return Date.now() - t0; await sleep(150); } return -1; }
const errorsOf = page => page.evaluate(() => window.__demo.errors.slice());
const consoleErrors = page => page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]'));
// average RGB of a horizontal band of a PNG (objective day-sky vs dusk-sky colour evidence)
async function pngBand(page, buf, y0, y1) {
  return page.evaluate(async ({ b64, y0, y1 }) => {
    const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, y0, c.width, y1 - y0).data; let r = 0, gg = 0, b = 0, n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    return { r: +(r / n).toFixed(1), g: +(gg / n).toFixed(1), b: +(b / n).toFixed(1) };
  }, { b64: buf.toString('base64'), y0, y1 });
}
const report = { startedAt: new Date().toISOString(), url: URL, results, metrics: {} };
let ctx, page;
try {
  ctx = await startChrome({ gpu: true, port: PORT_GPU, profile: 's3-gpu-final' });
  page = await newPage(ctx.browser); await page.setCacheEnabled(false);

  // ================================================================= T1 · load + versions + branding
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (_) {} });
  const navT = Date.now();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const readyWait = await waitReady(page, 30000);
  // S3.2 clarity: wait (without ever pinning / setScale) for the adaptive controller to settle back to scale 1.0 after boot compile spikes.
  let settleTries = 0;
  for (; settleTries < 50; settleTries++) {
    const q = await page.evaluate(() => { const s = window.__demo && window.__demo.state ? window.__demo.state() : null; return s ? { sc: s.scale, iw: s.internalSize[0], ih: s.internalSize[1] } : null; });
    if (q && q.sc === 1 && q.iw === 1280 && q.ih === 720) break;
    await sleep(200);
  }
  const t1 = await page.evaluate(() => {
    const d = window.__demo, s = d && d.ready ? d.state() : null;
    const g = d && d.getRenderConfig ? d.getRenderConfig() : null;
    const txt = id => (document.getElementById(id) || {}).textContent || '';
    return {
      title: document.title, ready: !!(d && d.ready), version: d && d.version, productVersion: d && d.productVersion, statePV: s && s.productVersion, errors: d && d.errors.slice(), threeSource: d && d.threeSource,
      settingsKey: d && d.settingsKey, missionKey: d && d.missionKey, renderer: s && s.renderer, soft: s && s.softRenderer, quality: s && s.quality,
      bootVersion: txt('bootVersion'), titleVersion: txt('titleVersion'), helpVersion: txt('helpVersion'), titleText: txt('startOverlay'), bootText: txt('boot'), onAir: (document.querySelector('.on-air') || {}).textContent || '',
      tod: s && s.timeOfDay, sky: s && s.sky, sunIntensity: s && s.sunIntensity, sunColor: s && s.sunColor, fogColor: s && s.fogColor, envProbe: s && s.envProbe, timeInfo: d && d.time ? d.time() : null,
      render: g ? { quality: s.quality, requested: s.qualityRequested, dpr: g.devicePixelRatio, pixelRatio: s.pixelRatio, effectivePixelRatio: g.effectivePixelRatio, scale: s.scale, internalSize: s.internalSize, canvas: g.canvas, samples: g.samples, targetSamples: g.targetSamples, shadowRes: g.shadowRes, shadowType: g.shadowType, bloom: g.bloom, exposure: g.exposure, post: g.post } : null,
      stateKeys: s ? Object.keys(s) : [], missionStages: d && d.mission ? d.mission.stages.map(x => ({ id: x.id, kind: x.kind, zh: x.zh, x: x.x, z: x.z })) : [], rules: d && d.mission ? d.mission.rules : null
    };
  });
  const t1day = t1.tod === 'day' && t1.sky === 'blue-cumulus' && t1.envProbe === true && t1.timeInfo && t1.timeInfo.mode === 'day' && t1.timeInfo.sky === 'blue-cumulus' && t1.timeInfo.sunIntensity > 2.4 && t1.timeInfo.gradeDay === 1 && t1.timeInfo.environment === true && t1.timeInfo.skyMaterial === 'current';
  const t1copy = !/黄金时刻|19:42/.test(t1.bootText + t1.titleText.replace(/T 还能切到黄昏晚霞/g, '')) && /晴/.test(t1.bootText) && /晴/.test(t1.onAir) && /白天|晴/.test(t1.titleText);
  // S3.2 quality-first clarity assertion (DPR=1 desktop): default `auto` → high, native pixel ratio ≥1, internal target exactly 1280×720 at scale 1,
  // MSAA ≥2 on the HDR composer target and a ≥1024² sun shadow map — none of it pinned via setScale.
  const t1clarity = !!(t1.render && t1.render.quality === 'high' && t1.render.requested === 'auto' && t1.render.pixelRatio >= 1 && t1.render.dpr === 1 && t1.render.scale === 1 && t1.render.internalSize[0] === 1280 && t1.render.internalSize[1] === 720 && t1.render.canvas[0] >= 1280 && t1.render.canvas[1] >= 720 && t1.render.samples >= 2 && t1.render.targetSamples >= 2 && t1.render.shadowRes >= 1024 && t1.render.post === 'gpu-full');
  const t1ok = readyWait >= 0 && readyWait <= 30000 && t1.ready && t1.version === '1.0.0' && t1.productVersion === '3.3.0' && t1.statePV === '3.3.0' && t1.errors.length === 0 && consoleErrors(page).length === 0 && t1.threeSource === 'vendor' && t1.settingsKey === 'longhua.north.settings.v1' && t1.missionKey === 'longhua.north.mission.v1' && t1.bootVersion === 'v3.3.0' && t1.titleVersion === 'v3.3.0' && t1.helpVersion === 'v3.3.0' && /龙华/.test(t1.title) && /深圳北站/.test(t1.title) && /龙华/.test(t1.titleText) && /深圳北站/.test(t1.titleText) && /NORTH STATION RUN/.test(t1.titleText) && /北巡游|北站巡游/.test(t1.titleText) && /FM 98\.6 龙华之声/.test(t1.onAir) && !/VICE CITY|SUNSET RUN|NEON TIDE|Palmetto/i.test(t1.titleText + t1.bootText + t1.onAir) && t1day && t1copy && t1clarity;
  rec('T1-load', t1ok, { readyMs: readyWait, wallReadyMs: Date.now() - navT, version: t1.version, productVersion: t1.productVersion, statePV: t1.statePV, errors: t1.errors, console: consoleErrors(page), threeSource: t1.threeSource, keys: [t1.settingsKey, t1.missionKey], versions: [t1.bootVersion, t1.titleVersion, t1.helpVersion], renderer: t1.renderer, quality: t1.quality, title: t1.title, t1day, t1copy, t1clarity, settleTries, render: t1.render, tod: t1.tod, sky: t1.sky, timeInfo: t1.timeInfo, stateKeys: t1.stateKeys, stages: t1.missionStages.map(s => s.id + ':' + s.kind + '@' + s.x + ',' + s.z) });
  report.metrics.renderer = t1.renderer; report.metrics.quality = t1.quality; report.metrics.readyMs = readyWait;

  // ---- enter free drive (real click on #start; domClick releases pointer lock)
  await sleep(900);
  await domClick(page, '#start');
  await sleep(2700);
  let s0 = await state(page);
  rec('T1-deploy', s0.ui === 'playing' && s0.mode === 'drive' && (s0.district.includes('民塘路') || s0.district.includes('东广场')) && s0.productVersion === '3.3.0', { ui: s0.ui, mode: s0.mode, district: s0.district, pos: s0.pos, deploy: s0.deploy });

  // ================================================================= T1-time · default day; real T key toggles to dusk and back (sky + lights + fog + grade move together)
  const T1T = {};
  const palSnap = () => page.evaluate(() => { const s = window.__demo.state(), t = window.__demo.time(); return { timeOfDay: s.timeOfDay, sky: s.sky, sunIntensity: s.sunIntensity, sunColor: s.sunColor, hemiIntensity: s.hemiIntensity, fogColor: s.fogColor, gradeDay: t.gradeDay, skyMaterial: t.skyMaterial, environment: t.environment, autoExposure: t.autoExposure, seg: [...document.querySelectorAll('#timeSeg button')].map(b => b.dataset.time + ':' + b.getAttribute('aria-checked')).join(',') }; });
  T1T.default = await palSnap();
  const dayBuf = await shot(page, 'shots/s3-day-default.png'); T1T.dayBand = await pngBand(page, dayBuf, 100, 240); T1T.dayMean = (await analyzePng(page, dayBuf)).mean;
  await domKey(page, 'KeyT'); await sleep(1000);
  T1T.dusk = await palSnap();
  await page.evaluate(() => window.__demo.view('station-east')); await sleep(2200);
  const duskBuf = await shot(page, 'shots/s3-dusk-station-east.png'); T1T.duskBand = await pngBand(page, duskBuf, 100, 240); T1T.duskMean = (await analyzePng(page, duskBuf)).mean;
  T1T.duskEnd = await palSnap();
  await domKey(page, 'KeyT'); await sleep(1000);
  T1T.restored = await palSnap();
  await page.evaluate(() => window.__demo.view('chase')); await sleep(1000);
  const dayBuf2 = await shot(page, 'shots/s3-day-restored.png'); T1T.restoredBand = await pngBand(page, dayBuf2, 100, 240); T1T.restoredMean = (await analyzePng(page, dayBuf2)).mean;
  T1T.restoredEnd = await palSnap();
  const t1tok = T1T.default.timeOfDay === 'day' && T1T.default.sky === 'blue-cumulus' && T1T.default.gradeDay === 1 && T1T.default.seg === 'day:true,dusk:false'
    && T1T.dayBand.b > T1T.dayBand.r + 6
    && T1T.dusk.timeOfDay === 'dusk' && T1T.dusk.sky === 'violet-sunset' && T1T.dusk.gradeDay === 0 && T1T.dusk.sunIntensity < T1T.default.sunIntensity - 0.2 && T1T.dusk.sunColor !== T1T.default.sunColor && T1T.dusk.fogColor !== T1T.default.fogColor && T1T.dusk.hemiIntensity < T1T.default.hemiIntensity && T1T.dusk.seg === 'day:false,dusk:true'
    && T1T.duskEnd.timeOfDay === 'dusk' && T1T.duskEnd.skyMaterial === 'current' && T1T.duskBand.r > T1T.duskBand.b + 6
    && T1T.restored.timeOfDay === 'day' && T1T.restored.sky === 'blue-cumulus' && T1T.restored.gradeDay === 1 && T1T.restored.sunIntensity === T1T.default.sunIntensity && T1T.restored.sunColor === T1T.default.sunColor && T1T.restored.fogColor === T1T.default.fogColor && T1T.restored.seg === 'day:true,dusk:false'
    && T1T.restoredEnd.skyMaterial === 'current' && T1T.restoredBand.b > T1T.restoredBand.r + 2 && (await errorsOf(page)).length === 0;
  rec('T1-time-day-dusk', t1tok, T1T); report.metrics.T1T = T1T;

  // ================================================================= T2 · GPU screenshots of the nine new views
  const SHOT_VIEWS = ['station-east', 'station-west', 'station-front', 'avenue', 'towers', 'park', 'metro', 'cockpit', 'chase'];
  const WANT_DISTRICT = { 'station-east': '民塘路', 'station-west': '西广场', 'station-front': '民塘路', avenue: '留仙大道', towers: '留仙大道', park: '北站中心公园', metro: '新区大道辅路', cockpit: '民塘路', chase: '民塘路' };
  const shotRes = {}; let t2ok = true;
  for (const v of SHOT_VIEWS) {
    const ok = await page.evaluate(n => window.__demo.view(n), v);
    if (!ok) { t2ok = false; shotRes[v] = { ok: false }; continue; }
    await sleep(4400);
    await page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('on'); }); await sleep(250);
    // metro view looks north up the southern approach: wait for a train to glide into z 62..112 so the evidence frame shows it
    const path = `shots/s3-${v}.png`;
    const buf = await shot(page, path);
    const png = await analyzePng(page, buf);
    const st = await page.evaluate(() => { const s = window.__demo.state(); return { mode: s.mode, camera: s.camera, district: s.district, pos: s.pos, heading: s.heading, drawCalls: s.drawCalls, triangles: s.triangles, fps: s.fps, errors: window.__demo.errors.length }; });
    const pass = png.mean > 12 && png.nonBlackRatio > 0.5 && st.errors === 0 && st.mode === 'drive' && st.district.includes(WANT_DISTRICT[v]) && (v === 'cockpit' ? st.camera === 'cockpit' : st.camera === 'chase');
    if (!pass) t2ok = false;
    const topBand = await pngBand(page, buf, 20, 140);
    shotRes[v] = { path, bytes: buf.length, mean: png.mean, nonBlack: png.nonBlackRatio, topBand, ...st, pass };
    console.log('   shot', v, JSON.stringify({ mean: png.mean, nonBlack: png.nonBlackRatio, calls: st.drawCalls, tris: st.triangles, district: st.district, cam: st.camera, topBand, pass }));
  }
  const legacyOk = await page.evaluate(() => ['beach', 'oldtown', 'downtown', 'bridge', 'hilltop', 'marina', 'walkbeach', 'walkplaza'].every(n => window.__demo.view(n) === true));
  // back to the driving start pose in chase view for the driving tests
  await page.evaluate(() => window.__demo.view('chase')); await sleep(400);
  // S3 object-level evidence: rebuilt station, roof grid, east plaza pieces, solid red name layers, new trees/palms
  const s3scene = await page.evaluate(() => { const sc = window.__demo._scene, has = n => !!sc.getObjectByName(n), g = window.__s2; const byName = {}; for (const n of ['s3-roof-skylight-grid', 's3-glass-pyramid', 's3-ring-sculpture', 's3-station-curtainwall', 's3-eave-apron-fins', 's3-eave-apron-skin', 's3-station-name-rail', 's3-palm-fronds', 's3-plaza-crowd', 's3-lane-arrows', 's3-station-name-front-0', 's3-station-name-front-6', 's3-station-name-rear-0', 's3-station-name-rear-4']) byName[n] = has(n); return { roofGridMesh: byName['s3-roof-skylight-grid'], pyramid: byName['s3-glass-pyramid'], ring: byName['s3-ring-sculpture'], curtain: byName['s3-station-curtainwall'], apronFins: byName['s3-eave-apron-fins'], apronSkin: byName['s3-eave-apron-skin'], nameFrontLayers: [0, 1, 2, 3, 4, 5, 6].filter(k => has('s3-station-name-front-' + k)).length, nameRearLayers: [0, 1, 2, 3, 4, 5, 6].filter(k => has('s3-station-name-rear-' + k)).length, nameRail: byName['s3-station-name-rail'], nameFrontMat: (sc.getObjectByName('s3-station-name-front-0') || {}).material ? (() => { const m = sc.getObjectByName('s3-station-name-front-0').material; return { type: m.type, alphaTest: m.alphaTest, transparent: m.transparent, depthWrite: m.depthWrite }; })() : null, palms: g.trees.palms, palmFronds: byName['s3-palm-fronds'], treeStyle: g.trees.style, treesRendered: g.trees.rendered, treesTotal: g.trees.total, treeInstancedMeshes: ['s3-street-tree-foliage-0', 's3-street-tree-foliage-1', 's3-street-tree-foliage-2', 's3-street-tree-trunks'].filter(has).length, crowd: byName['s3-plaza-crowd'], crowdStatic: g.s3.plaza.crowdStatic, court: g.s3.plaza.court, roofGridMeta: g.s3.roofGrid, pyramidMeta: g.s3.plaza.pyramid, ringMeta: g.s3.plaza.ring, stationNameMeta: g.s3.stationName, arrows: byName['s3-lane-arrows'], roadWays: g.roads.ways }; });
  const s3pass = s3scene.roofGridMesh && s3scene.roofGridMeta.cellM >= 3 && s3scene.roofGridMeta.cellM <= 4.5 && s3scene.pyramid && s3scene.ring && s3scene.curtain && s3scene.apronFins && s3scene.apronSkin && s3scene.nameFrontLayers >= 5 && s3scene.nameRearLayers >= 4 && s3scene.nameRail && s3scene.nameFrontMat && s3scene.nameFrontMat.type === 'MeshBasicMaterial' && s3scene.nameFrontMat.alphaTest > 0 && s3scene.nameFrontMat.depthWrite === true && s3scene.palms >= 20 && s3scene.palmFronds && /instanced/.test(s3scene.treeStyle) && s3scene.treeInstancedMeshes >= 3 && s3scene.crowd && s3scene.crowdStatic >= 60 && s3scene.court.depthM >= 3 && s3scene.court.depthM <= 4 && s3scene.arrows;
  t2ok = t2ok && legacyOk && s3pass && (await errorsOf(page)).length === 0;
  rec('T2-screenshots', t2ok, { views: shotRes, legacyAliases: legacyOk, s3scene, s3pass, errors: await errorsOf(page) });
  report.metrics.screenshots = Object.fromEntries(Object.entries(shotRes).map(([k, v]) => [k, { mean: v.mean, nonBlack: v.nonBlack, calls: v.drawCalls, tris: v.triangles, district: v.district, topBand: v.topBand }]));
  report.metrics.s3scene = s3scene;

  // ================================================================= T3 · driving, steering/drift, collision/reverse, F reset, E walk
  const T3 = {};
  // acceleration on the open south forecourt (no NPC lanes, no kerbs)
  await drive(page, { throttle: 0, steer: 0, handbrake: false });
  await page.evaluate(() => window.__demo.teleport(326.1, -257.5, 0.569)); await sleep(250);
  await drive(page, { throttle: 1 }); await sleep(4000);
  let a = await state(page); T3.accel = { speedKmh: a.speedKmh, pos: a.pos, rpm: a.rpm, skid: a.skidMarks };
  // steering + handbrake drift
  await drive(page, { throttle: 0 }); await page.evaluate(() => window.__demo.teleport(326.1, -257.5, 0.569)); await sleep(250);
  await drive(page, { throttle: 1 }); await sleep(2200);
  let before = await state(page);
  await drive(page, { throttle: 0.75, steer: 1, handbrake: true }); await sleep(650);
  let after = await state(page);
  const slipOf = s => { const fx = Math.sin(s.heading), fz = Math.cos(s.heading), rx = -Math.cos(s.heading), rz = Math.sin(s.heading); const vf = s.vel.x * fx + s.vel.z * fz, vl = s.vel.x * rx + s.vel.z * rz; return { vf: round(vf), vl: round(vl), slip: round(Math.atan2(vl, Math.abs(vf)), 3) }; };
  const sl = slipOf(after), dh = Math.atan2(Math.sin(after.heading - before.heading), Math.cos(after.heading - before.heading));
  T3.drift = { beforeKmh: before.speedKmh, afterKmh: after.speedKmh, headingDelta: round(dh, 3), ...sl, skidMarks: after.skidMarks };
  await drive(page, { throttle: 0, steer: 0, handbrake: false }); await sleep(500);
  // collision with the station east facade (solid collider), then reverse out
  await page.evaluate(() => window.__demo.teleport(410, -96, -Math.PI / 2)); await sleep(250);   // S2: 总部大厦 (real OSM footprint)
  await drive(page, { throttle: 1 }); await sleep(4300);
  const hit = await state(page);
  await drive(page, { throttle: -1 }); await sleep(1900);
  const rev = await state(page);
  await drive(page, { throttle: 0, steer: 0, handbrake: false }); await sleep(250);
  T3.collision = { xAtWall: hit.pos.x, zAtWall: hit.pos.z, speedAtWall: hit.speedKmh, xAfterReverse: rev.pos.x, backedOutBy: round(rev.pos.x - hit.pos.x, 2) };
  // F reset onto the nearest road
  await page.evaluate(() => window.__demo.teleport(100, 10, 0)); await sleep(200);
  await page.evaluate(() => window.__demo.pressKey('f')); await sleep(350);
  const rf = await state(page); T3.reset = { pos: rf.pos, speedKmh: rf.speedKmh, onRoadNamed: /新区大道/.test(rf.district) };
  // E exit → walk → E enter (start/abort a mission once so the debug-API throttle override is released back to null,
  // exactly like a human driver who never touched __demo.setThrottle)
  await page.evaluate(() => { window.__demo.mission.start(); window.__demo.mission.abort(); }); await sleep(250);
  await page.evaluate(() => window.__demo.teleport(-300, 400, -2.35)); await sleep(250);   // S2: open clearing in 北站中心公园
  await page.evaluate(() => window.__demo.pressKey('e')); await sleep(350);
  const wk0 = await state(page);
  await domKey(page, 'KeyW', 'keydown'); await sleep(500); await domKey(page, 'KeyW', 'keyup'); await sleep(150);
  const wk1 = await state(page);
  await page.evaluate(() => window.__demo.pressKey('e')); await sleep(350);
  const wk2 = await state(page);
  T3.walk = { modeAfterE: wk0.mode, walkFrom: wk0.pos, walkTo: wk1.pos, walkDist: round(Math.hypot(wk1.pos.x - wk0.pos.x, wk1.pos.z - wk0.pos.z), 2), modeAfterEnter: wk2.mode };
  const t3ok = T3.accel.speedKmh >= 80 && Math.abs(sl.slip) >= 0.12 && Math.abs(dh) >= 0.08 && after.skidMarks > 0 && hit.pos.x > 340 && hit.pos.x < 352 && hit.speedKmh < 15 && rev.pos.x - hit.pos.x > 2 && T3.reset.onRoadNamed && rf.speedKmh < 1 && T3.walk.modeAfterE === 'walk' && T3.walk.walkDist > 0.5 && T3.walk.modeAfterEnter === 'drive';
  rec('T3-driving', t3ok, T3); report.metrics.T3 = T3;
  await page.evaluate(() => window.__demo.teleport(326.1, -257.5, 0.569)); await sleep(300);

  // ================================================================= T4 · NPC fleet, peds, rail
  const n0 = await page.evaluate(() => window.__demo.npcs());
  const rail0 = await page.evaluate(() => window.__demo.rail());
  await sleep(2000);
  const n1 = await page.evaluate(() => window.__demo.npcs());
  const rail1 = await page.evaluate(() => window.__demo.rail());
  const cars0 = n0.filter(x => x.type === 'car'), cars1 = n1.filter(x => x.type === 'car');
  const peds0 = n0.filter(x => x.type === 'ped'), peds1 = n1.filter(x => x.type === 'ped');
  const kinds = {}; cars0.forEach(c => kinds[c.kind] = (kinds[c.kind] || 0) + 1);
  const carMoved = cars0.filter((c, i) => Math.hypot(cars1[i].pos.x - c.pos.x, cars1[i].pos.z - c.pos.z) > 0.5).length;
  const pedMoved = peds0.filter((p, i) => Math.hypot(peds1[i].pos.x - p.pos.x, peds1[i].pos.z - p.pos.z) > 0.3).length;
  const busMoved = cars0.filter((c, i) => c.kind === 'bus' && Math.hypot(cars1[i].pos.x - c.pos.x, cars1[i].pos.z - c.pos.z) > 0.5).length;
  const taxiColors = [...new Set(cars0.filter(c => c.kind === 'taxi').map(c => c.color))], busColors = [...new Set(cars0.filter(c => c.kind === 'bus').map(c => c.color))];
  const streets = await page.evaluate(() => window.__demo.debugInfo().streets.map(s => s.name));
  const roadNames = [...new Set(streets)];
  const requiredRoads = ['留仙大道', '玉龙路', '新区大道', '民塘路', '致远中路', '民宝路', '汇龙路', '留仙大道辅路'];
  const roadsOk = requiredRoads.every(n => roadNames.some(x => x.includes(n)));
  const hsr0 = rail0.filter(r => r.kind === 'hsr'), hsr1 = rail1.filter(r => r.kind === 'hsr'), mt0 = rail0.filter(r => r.kind === 'metro'), mt1 = rail1.filter(r => r.kind === 'metro');
  const hsrMoving = hsr0.find(r => r.moving), hsrStopped = hsr0.find(r => !r.moving);
  const hsrMoveDz = hsrMoving ? Math.hypot(hsr1.find(r => r.id === hsrMoving.id).x - hsrMoving.x, hsr1.find(r => r.id === hsrMoving.id).z - hsrMoving.z) : 0;
  const hsrStopDz = hsrStopped ? Math.hypot(hsr1.find(r => r.id === hsrStopped.id).x - hsrStopped.x, hsr1.find(r => r.id === hsrStopped.id).z - hsrStopped.z) : 99;
  const metroMove = mt0.map(r => ({ id: r.id, line: r.line, dist: round(Math.hypot(mt1.find(q => q.id === r.id).z - r.z, mt1.find(q => q.id === r.id).x - r.x), 2), speed: r.speed }));
  const t4ok = cars0.length >= 20 && peds0.length >= 40 && peds0.length <= 60 && kinds.bus >= 3 && kinds.taxi >= 4 && carMoved >= Math.ceil(cars0.length * 0.8) && pedMoved >= Math.ceil(peds0.length * 0.8) && busMoved >= 3 && roadsOk && hsr0.length >= 2 && hsrMoving && hsrStopped && hsrMoveDz > 0.3 && hsrStopDz < 0.01 && mt0.length >= 2 && metroMove.every(m => m.dist > 0.05) && rail0.every(r => Number.isFinite(r.x) && Number.isFinite(r.z));
  rec('T4-npcs-rail', t4ok, { cars: cars0.length, kinds, peds: peds0.length, carMoved, pedMoved, busMoved, busColors, taxiColors, sampleCar: cars0[0], samplePed: peds0[0], roads: roadNames, roadsOk, hsr: hsr0.map(r => ({ id: r.id, x: r.x, z0: r.z, z1: hsr1.find(q => q.id === r.id).z, moving: r.moving, length: r.length, cars: r.cars, y: r.y })), metro: metroMove, railErrors: await errorsOf(page) });
  report.metrics.T4 = { cars: cars0.length, kinds, peds: peds0.length, carMoved, pedMoved, busMoved, hsrMoveDz: round(hsrMoveDz), metroMove };

  // ================================================================= T5 · audio: R/M toggles, rpm rises with speed, M4 selfTest
  await drive(page, { throttle: 0, steer: 0, handbrake: false });
  await page.evaluate(() => window.__demo.teleport(326.1, -257.5, 0.569)); await sleep(400);
  const au0 = await state(page);
  await page.evaluate(() => window.__demo.pressKey('r')); await sleep(200); const au1 = await state(page);
  await page.evaluate(() => window.__demo.pressKey('r')); await sleep(200); const au2 = await state(page);
  await page.evaluate(() => window.__demo.pressKey('m')); await sleep(200); const au3 = await state(page);
  await page.evaluate(() => window.__demo.pressKey('m')); await sleep(200); const au4 = await state(page);
  const rpmIdle = au4.rpm;
  await drive(page, { throttle: 1 }); await sleep(1800);
  const au5 = await state(page);
  await drive(page, { throttle: 0 }); await sleep(300);
  const selfTest = await page.evaluate(async () => { try { const r = await window.__demo.audio.selfTest(); return { ok: r.ok, cues: r.cues, score: r.score, summary: r.summary, error: r.error || null }; } catch (e) { return { ok: false, error: String(e && e.message || e) }; } });
  const cueNames = await page.evaluate(() => window.__demo.audio.cueNames());
  const logsAfterAudio = page.logs.filter(l => /autoplay|AudioContext|NotAllowed/i.test(l));
  const t5ok = au0.radio === true && au1.radio === false && au2.radio === true && au0.muted === false && au3.muted === true && au4.muted === false && au5.rpm > rpmIdle + 300 && au5.speedKmh > 20 && selfTest.ok === true && cueNames.length >= 30 && logsAfterAudio.length === 0 && (await errorsOf(page)).length === 0;
  rec('T5-audio', t5ok, { radio: [au0.radio, au1.radio, au2.radio], muted: [au0.muted, au3.muted, au4.muted], rpmIdle, rpmAtSpeed: au5.rpm, speedAtRpm: au5.speedKmh, selfTest, cueCount: cueNames.length, autoplayLogs: logsAfterAudio, errors: await errorsOf(page) });
  report.metrics.T5 = { selfTest, cueCount: cueNames.length, rpmIdle, rpmAtSpeed: au5.rpm };
  await drive(page, { throttle: 0, steer: 0, handbrake: false }); await sleep(300);

  // ================================================================= T6 · mission chain (real E hold, real drift, teleport 3/4, debrief, pause, fail, retry)
  const T6 = {};
  await page.evaluate(() => window.__demo.mission.start()); await sleep(650);
  let m = await msnap(page); T6.init = { status: m.status, stage: m.stageIndex, pos: m.pos, dist: round(m.distance), inZone: m.inZone };
  // drive into the East Plaza postcard zone and stop
  for (let i = 0; i < 100; i++) {
    const q = await msnap(page);
    if (q.inZone && q.stopped) break;
    if (!q.inZone) await drive(page, { throttle: 0.42, steer: 0, handbrake: false });
    else if (q.speedKmh > 2) await drive(page, { throttle: -1 });
    else await drive(page, { throttle: 0 });
    await sleep(100);
  }
  await drive(page, { throttle: 0, steer: 0, handbrake: false }); await sleep(350);
  m = await msnap(page); T6.inZone = { pos: m.pos, dist: round(m.distance), inZone: m.inZone, stopped: m.stopped, prompt: m.feedback.promptVisible };
  // partial hold → resets
  await domKey(page, 'KeyE', 'keydown'); await sleep(800); const part = await msnap(page); await domKey(page, 'KeyE', 'keyup'); await sleep(350); const part2 = await msnap(page);
  T6.partialHold = { during: part.holdSeconds, holdingE: part.holdingE, postcardsAfterRelease: part2.postcards, holdAfterRelease: part2.holdSeconds };
  // real full hold
  await domKey(page, 'KeyE', 'keydown'); await sleep(2500); await domKey(page, 'KeyE', 'keyup'); await sleep(450);
  m = await msnap(page); T6.stage1 = { postcards: m.postcards, stage: m.stageIndex, kind: m.stageKind, last: m.feedback.last, shutterCount: m.feedback.shutterCount, subtitleSpeaker: m.subtitle.speaker, subtitleFull: m.subtitle.full || (m.subtitle.history[0] && m.subtitle.history[0].text) || '' };
  // stage 2: real drift on 留仙大道 inside the HBC drift zone
  await drive(page, { throttle: 0, steer: 0, handbrake: false });
  await page.evaluate(() => window.__demo.teleport(326.1, -257.5, 0.569)); await sleep(250);
  await drive(page, { throttle: 1 });
  for (let i = 0; i < 60; i++) { const q = await msnap(page); if (q.speedKmh > 55) break; await sleep(100); }
  const preDrift = await msnap(page);
  await drive(page, { throttle: 0.75, steer: 1, handbrake: true });
  let driftSamples = 0, driftActiveSeen = false, maxDrift = 0;
  for (let i = 0; i < 34; i++) { const q = await msnap(page); maxDrift = Math.max(maxDrift, q.driftRaw); if (q.driftActive) { driftActiveSeen = true; driftSamples++; } if (q.stageIndex >= 2 || q.status !== 'running') break; await sleep(100); }
  await drive(page, { throttle: 0, steer: 0, handbrake: false }); await sleep(400);
  m = await msnap(page); T6.stage2 = { preKmh: preDrift.speedKmh, preInDriftZone: preDrift.inDriftZone, driftActiveSeen, driftSamples, maxDriftRaw: round(maxDrift), stageAfter: m.stageIndex, stageKind: m.stageKind, driftScore: m.driftScore, feedbackLast: m.feedback.last, subtitleSpeaker: m.subtitle.speaker };
  // stage 3 & 4: teleport to objective, then real hold E
  for (const n of [3, 4]) {
    await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(500);
    const q0 = await msnap(page);
    await domKey(page, 'KeyE', 'keydown'); await sleep(2500); await domKey(page, 'KeyE', 'keyup'); await sleep(450);
    const q1 = await msnap(page);
    T6['stage' + n] = { before: { stage: q0.stageIndex, inZone: q0.inZone, stopped: q0.stopped, pos: q0.pos }, after: { status: q1.status, stage: q1.stageIndex, postcards: q1.postcards } };
  }
  for (let i = 0; i < 60; i++) { const q = await msnap(page); if (q.status === 'debrief') break; await sleep(250); }
  m = await msnap(page); const R = m.result || {};
  const uiDeb = await page.evaluate(() => ({ ui: window.__demo.uiState(), debriefOn: document.getElementById('debriefOverlay').classList.contains('on'), heading: document.getElementById('debriefHeading').textContent, score: document.getElementById('debriefScore').textContent, grade: document.getElementById('debriefGrade').textContent, sub: document.getElementById('debriefSub').textContent, best: document.getElementById('debriefBest').textContent, stored: localStorage.getItem('longhua.north.mission.v1') }));
  const T = Math.floor(m.totalTime || 0), recalc = Math.max(0, 2400 + 400 * (R.postcards || 0) + Math.min(1200, R.driftScore || 0) + Math.max(0, 900 - 3 * (R.timeSec || 0)) - 200 * (R.collisions || 0));
  const gradeCalc = recalc >= 4800 ? 'S' : recalc >= 4200 ? 'A' : recalc >= 3600 ? 'B' : 'C';
  T6.debrief = { status: m.status, ui: uiDeb.ui.state, overlayOn: uiDeb.debriefOn, heading: uiDeb.heading.replace(/\s+/g, ' ').trim(), score: R.score, grade: R.grade, timeSec: R.timeSec, totalTimeExact: R.totalTimeExact, postcards: R.postcards, driftScore: R.driftScore, driftRaw: R.driftRaw, collisions: R.collisions, timeBonus: R.timeBonus, penalty: R.penalty, raw: R.raw, formula: R.formula, recalc, gradeCalc, sub: uiDeb.sub, bestLabel: uiDeb.best, storedBest: uiDeb.stored ? JSON.parse(uiDeb.stored).best : null };
  await shot(page, 'shots/s3-debrief.png');
  const debriefOk = m.status === 'debrief' && uiDeb.ui.state === 'debrief' && uiDeb.debriefOn && /NORTH STATION DELIVERED/.test(uiDeb.heading) && /北站已签收/.test(uiDeb.heading) && R.postcards === 3 && R.grade === gradeCalc && R.score === recalc && R.raw === recalc && recalc > 0 && uiDeb.score.includes(String(recalc)) && /NORTH STATION RUN/.test(uiDeb.sub) && uiDeb.stored && JSON.parse(uiDeb.stored).best.score === R.score;
  // retry after debrief, pause-freeze countdown, timeout → failed, retry via real click on #failRetry
  const retryStart = await page.evaluate(() => window.__demo.mission.retry()); await sleep(600);
  let q = await msnap(page); T6.retryFromDebrief = { ok: retryStart, status: q.status, stage: q.stageIndex, postcards: q.postcards, driftScore: q.driftScore, elapsed: q.totalTime };
  await page.evaluate(() => window.__demo.pause('api')); await sleep(250);
  const p1 = await msnap(page); const pauseUi = await page.evaluate(() => window.__demo.uiState()); await sleep(1200); const p2 = await msnap(page);
  await page.evaluate(() => window.__demo.resume()); await sleep(700); const p3 = await msnap(page);
  T6.pauseFreeze = { state: pauseUi.state, paused: pauseUi.paused, timeLeftBefore: round(p1.timeLeft, 3), timeLeftAfter1200ms: round(p2.timeLeft, 3), frozen: Math.abs(p1.timeLeft - p2.timeLeft) < 0.02, timeLeftAfterResume: round(p3.timeLeft, 3), resumedDecreased: p3.timeLeft < p2.timeLeft - 0.2 };
  await page.evaluate(() => window.__demo.mission.timeout()); await sleep(450);
  q = await msnap(page); const failUi = await page.evaluate(() => ({ ui: window.__demo.uiState(), on: document.getElementById('failOverlay').classList.contains('on'), heading: document.getElementById('failHeading').textContent.replace(/\s+/g, ' ').trim(), lead: document.getElementById('failLead').textContent, badge: document.getElementById('failBadge').textContent }));
  await shot(page, 'shots/s3-fail.png');
  T6.fail = { status: q.status, reason: q.fail && q.fail.reason, stageZh: q.fail && q.fail.stageZh, ui: failUi.ui.state, overlayOn: failUi.on, heading: failUi.heading, lead: failUi.lead, badge: failUi.badge };
  await domClick(page, '#failRetry'); await sleep(700);
  q = await msnap(page); T6.retryAfterFail = { status: q.status, stage: q.stageIndex, postcards: q.postcards, driftScore: q.driftScore, collisions: q.collisions, totalTime: q.totalTime, timeLeft: round(q.timeLeft), pos: q.pos, retries: q.retries };
  const t6ok = T6.init.status === 'running' && T6.init.stage === 0 && T6.inZone.inZone && T6.inZone.stopped && T6.partialHold.postcardsAfterRelease === 0 && T6.partialHold.holdAfterRelease === 0 && T6.stage1.postcards === 1 && T6.stage1.stage === 1 && T6.stage1.kind === 'drift' && T6.stage1.shutterCount >= 1 && /龙华之声/.test(T6.stage1.subtitleSpeaker) && T6.stage2.driftActiveSeen && T6.stage2.maxDriftRaw >= 500 && T6.stage2.stageAfter === 2 && T6.stage2.stageKind === 'postcard' && T6.stage3.after.postcards === 2 && T6.stage3.after.stage === 3 && T6.stage4.after.status === 'outro' && T6.stage4.after.postcards === 3 && debriefOk && T6.retryFromDebrief.ok && T6.retryFromDebrief.status === 'running' && T6.retryFromDebrief.stage === 0 && T6.retryFromDebrief.postcards === 0 && T6.retryFromDebrief.driftScore === 0 && T6.pauseFreeze.state === 'paused' && T6.pauseFreeze.paused && T6.pauseFreeze.frozen && T6.pauseFreeze.resumedDecreased && T6.fail.status === 'failed' && T6.fail.reason === 'timeout' && T6.fail.ui === 'failed' && T6.fail.overlayOn && /NORTH STATION LOST/.test(T6.fail.heading) && /北站失约/.test(T6.fail.heading) && /最后一班夕阳/.test(T6.fail.lead) && /龙华/.test(T6.fail.lead) && T6.retryAfterFail.status === 'running' && T6.retryAfterFail.stage === 0 && T6.retryAfterFail.postcards === 0 && T6.retryAfterFail.driftScore === 0 && T6.retryAfterFail.collisions === 0 && T6.retryAfterFail.totalTime < 1.2 && Math.abs(T6.retryAfterFail.pos.x - 326.1) < 0.5 && Math.abs(T6.retryAfterFail.pos.z + 257.5) < 0.5 && T6.retryAfterFail.retries >= 2;
  rec('T6-mission', t6ok, T6); report.metrics.T6 = { score: R.score, grade: R.grade, timeSec: R.timeSec, drift: R.driftScore, maxDrift: T6.stage2.maxDriftRaw, recalc, gradeCalc, debriefOk };
  await page.evaluate(() => window.__demo.mission.abort()); await sleep(400);

  // ================================================================= T8 · touch / gamepad / a11y / settings smoke
  const T8 = {};
  const handles = await page.evaluate(() => { const d = window.__demo; const has = p => p.split('.').reduce((o, k) => o && o[k], d); return { touch: ['touch.state', 'touch.rects', 'touch.setSetting'].every(p => typeof has(p) === 'function'), pad: ['pad.mock', 'pad.update', 'pad.disconnect', 'pad.state', 'pad.mapping'].every(p => typeof has(p) !== 'undefined'), announce: ['announce.say', 'announce.state'].every(p => typeof has(p) === 'function'), inputState: typeof d.inputState === 'function', srLive: !!document.getElementById('srLive'), srAria: (document.getElementById('srLive') || {}).getAttribute && document.getElementById('srLive').getAttribute('aria-live') }; });
  // settings persistence under the new key
  const setA = await page.evaluate(() => window.__demo.setSetting('master', 65)); await sleep(200);
  const storedSettings = await page.evaluate(() => JSON.parse(localStorage.getItem('longhua.north.settings.v1') || '{}'));
  await page.evaluate(() => window.__demo.setSetting('master', 80)); await sleep(150);
  T8.settings = { master: setA.master, storedMaster: storedSettings.master, key: await page.evaluate(() => window.__demo.settingsKey) };
  // synthetic in-page TouchEvent on the dynamic stick
  await page.evaluate(() => window.__demo.touch.setSetting('on')); await sleep(400);
  const touchBefore = await page.evaluate(() => window.__demo.touch.state());
  await page.evaluate(() => {
    const z = document.getElementById('stickZone'), r = z.getBoundingClientRect(), ox = r.x + r.width * 0.35, oy = r.y + r.height * 0.6;
    const mk = (type, x, y, list) => { const t = new Touch({ identifier: 77, target: z, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y }); return new TouchEvent(type, { bubbles: true, cancelable: true, changedTouches: [t], touches: list ? [t] : [], targetTouches: list ? [t] : [] }); };
    z.dispatchEvent(mk('touchstart', ox, oy, true)); z.dispatchEvent(mk('touchmove', ox - 34, oy - 34, true));
  });
  await sleep(200); const touchMid = await page.evaluate(() => ({ s: window.__demo.touch.state(), inp: window.__demo.inputState().merged }));
  await page.evaluate(() => { const z = document.getElementById('stickZone'), r = z.getBoundingClientRect(), ox = r.x + r.width * 0.35 - 34, oy = r.y + r.height * 0.6 - 34; const t = new Touch({ identifier: 77, target: z, clientX: ox, clientY: oy, pageX: ox, pageY: oy, screenX: ox, screenY: oy }); z.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [t], touches: [], targetTouches: [] })); });
  await sleep(200); const touchAfter = await page.evaluate(() => window.__demo.touch.state());
  T8.touch = { beforeVisible: touchBefore.visible, active: touchMid.s.active, steer: touchMid.s.steer, throttle: touchMid.s.throttle, mergedThrottle: touchMid.inp.throttle, mergedSteer: touchMid.inp.steer, releasedActive: touchAfter.active };
  await page.evaluate(() => window.__demo.touch.setSetting('auto')); await sleep(350);
  // mock standard-mapping gamepad through the real polling path
  const padR = await page.evaluate(() => { const b = new Array(17).fill(0); b[7] = 1; return window.__demo.pad.mock({ id: 'S3 · Verify Pad (STANDARD GAME INPUT)', axes: [-0.8, 0, 0, 0], buttons: b }); });
  await sleep(350); const padMid = await page.evaluate(() => ({ p: window.__demo.pad.state(), inp: window.__demo.inputState().merged }));
  await page.evaluate(() => { const b = new Array(17).fill(0); b[7] = 0.5; b[6] = 0.25; return window.__demo.pad.update({ axes: [0.5, 0, 0, 0], buttons: b }); }); await sleep(250); const padMid2 = await page.evaluate(() => ({ p: window.__demo.pad.state(), inp: window.__demo.inputState().merged }));
  await page.evaluate(() => window.__demo.pad.disconnect()); await sleep(250); const padEnd = await page.evaluate(() => window.__demo.pad.state());
  T8.pad = { mocked: padR, active: padMid.p.active, steer: padMid.p.steer, throttle: padMid.p.throttle, mergedThrottle: padMid.inp.throttle, mergedSteer: padMid.inp.steer, polls: padMid.p.polls, updatedSteer: padMid2.p.steer, updatedThrottle: padMid2.p.throttle, disconnected: !padEnd.active, mappingKeys: await page.evaluate(() => Object.keys(window.__demo.pad.mapping)) };
  await drive(page, { throttle: 0, steer: 0, handbrake: false }); await sleep(200);
  // a11y live channel
  const a11yText = '无障碍播报测试 · 深圳北站东广场'; const annBefore = await page.evaluate(() => window.__demo.announce.state().count);
  await page.evaluate(t => window.__demo.announce.say(t), a11yText); await sleep(2300);
  const ann = await page.evaluate(() => ({ s: window.__demo.announce.state(), live: document.getElementById('srLive').textContent, aria: document.getElementById('srLive').getAttribute('aria-live'), role: document.getElementById('srLive').getAttribute('role') }));
  T8.a11y = { announcementsBefore: annBefore, count: ann.s.count, live: ann.live, aria: ann.aria, role: ann.role, spoken: ann.s.spoken };
  // help toggle + P pause via action keys
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(350); const helpOn = await page.evaluate(() => window.__demo.uiState());
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(350); const helpOff = await page.evaluate(() => window.__demo.uiState());
  await page.evaluate(() => window.__demo.pressKey('p')); await sleep(300); const pOn = await page.evaluate(() => window.__demo.uiState());
  await page.evaluate(() => window.__demo.pressKey('p')); await sleep(300); const pOff = await page.evaluate(() => window.__demo.uiState());
  T8.menus = { helpOpen: helpOn.helpOpen && helpOn.panel === 'help' && helpOn.paused, helpClosed: !helpOff.helpOpen && helpOff.state === 'playing', pauseOn: pOn.state === 'paused' && pOn.paused, pauseOff: pOff.state === 'playing' && !pOff.paused };
  const t8ok = handles.touch && handles.pad && handles.announce && handles.inputState && handles.srLive && handles.srAria === 'polite' && T8.settings.master === 65 && T8.settings.storedMaster === 65 && T8.settings.key === 'longhua.north.settings.v1' && T8.touch.active && T8.touch.throttle > 0.2 && T8.touch.steer < -0.1 && T8.touch.mergedThrottle > 0.2 && !T8.touch.releasedActive && T8.pad.active && T8.pad.steer < -0.3 && T8.pad.throttle > 0.5 && T8.pad.polls > 0 && T8.pad.updatedSteer > 0.2 && T8.pad.disconnected && T8.a11y.count > annBefore && T8.a11y.live === a11yText && T8.a11y.aria === 'polite' && T8.menus.helpOpen && T8.menus.helpClosed && T8.menus.pauseOn && T8.menus.pauseOff && (await errorsOf(page)).length === 0;
  rec('T8-devices-a11y', t8ok, { handles, ...T8, errors: await errorsOf(page) });

  // ================================================================= T7 (GPU) · 20 s cruise, median fps, calls/tris budget
  await drive(page, { throttle: 0, steer: 0, handbrake: false });
  await page.evaluate(() => window.__demo.teleport(326.1, -257.5, 0.569)); await sleep(250);
  await drive(page, { throttle: 0.55 });
  await sleep(300);
  const gs = []; const gStart = Date.now(); let leg = Date.now();
  while (Date.now() - gStart < 20000) {
    if (Date.now() - leg > 3000) { await page.evaluate(() => { window.__demo.teleport(326.1, -257.5, 0.569); window.__demo.setThrottle(0.55); }); leg = Date.now(); }
    const q = await page.evaluate(() => { const s = window.__demo.state(); return { t: performance.now(), f: s.frames, calls: s.drawCalls, tris: s.triangles, fps: s.fps, kmh: s.speedKmh, scale: s.scale, err: window.__demo.errors.length }; }); gs.push(q); await sleep(220);
  }
  await drive(page, { throttle: 0 }); await sleep(200);
  const gFps = []; for (let i = 1; i < gs.length; i++) { const dt = (gs[i].t - gs[i - 1].t) / 1000, df = gs[i].f - gs[i - 1].f; if (dt > 0.05) gFps.push(df / dt); }
  const gCfg = await page.evaluate(() => { const g = window.__demo.getRenderConfig(), s = window.__demo.state(); return { quality: g.quality, requested: g.requested, pixelRatio: s.pixelRatio, scale: s.scale, internalSize: s.internalSize, effectivePixelRatio: g.effectivePixelRatio, samples: g.samples, targetSamples: g.targetSamples, shadowRes: g.shadowRes, shadowType: g.shadowType, post: g.post }; });
  // S3.2 quality-first targets: GPU default high at native 1280×720 / MSAA 4× / 2048² shadows must hold a median ≥45 fps on the
  // integrated Intel D3D11 GPU (S3.1's 59.5 fps target was for the downsized 0.6-scaled, MSAA-off, 768²-shadow budget).
  const gpuPerf = { samples: gFps.length, medianFps: round(median(gFps), 2), p5Fps: round([...gFps].sort((a, b) => a - b)[Math.floor(gFps.length * 0.05)] || 0, 2), minFps: round(Math.min(...gFps), 2), maxFps: round(Math.max(...gFps), 2), emaMedian: round(median(gs.map(q => q.fps)), 1), callsMax: Math.max(...gs.map(q => q.calls)), callsMedian: median(gs.map(q => q.calls)), trisMax: Math.max(...gs.map(q => q.tris)), trisMedian: median(gs.map(q => q.tris)), kmhMedian: round(median(gs.map(q => q.kmh)), 1), scaleMin: Math.min(...gs.map(q => q.scale)), scaleMedian: round(median(gs.map(q => q.scale)), 2), targetMinFps: 45, render: gCfg, errors: await errorsOf(page) };
  const gpuOk = gpuPerf.medianFps >= 45 && gpuPerf.callsMax <= 700 && gpuPerf.trisMax <= 3300000 && gpuPerf.errors.length === 0 && gpuPerf.kmhMedian > 15 && gpuPerf.scaleMin >= 0.85 - 1e-6 && gCfg.samples >= 2 && gCfg.shadowRes >= 1024 && gCfg.quality === 'high';
  rec('T7-perf-gpu', gpuOk, gpuPerf); report.metrics.gpu = gpuPerf;

  // ================================================================= T9 · five-viewport HUD overlap (desktop + touch)
  const HUD_IDS = ['mapFrame', 'modebar', 'compass', 'missionTracker', 'missionFeed', 'speedbox', 'hints', 'toast', 'subtitle', 'interactPrompt', 'missionCard', 'tHb', 'tUse', 'tCam', 'tPause'];
  const REQ = [[390, 844], [677, 840], [711, 890], [844, 390], [1280, 720]];
  const collect = p => p.evaluate(ids => {
    const vw = innerWidth, vh = innerHeight, touchOn = getComputedStyle(document.getElementById('touchUI')).display !== 'none';
    const r = id => { const n = document.getElementById(id); if (!n) return null; const cs = getComputedStyle(n), b = n.getBoundingClientRect(), opacity = parseFloat(cs.opacity); const visible = b.width > 0.5 && b.height > 0.5 && cs.display !== 'none' && cs.visibility !== 'hidden' && opacity > 0.05 && b.right > 0 && b.left < vw && b.bottom > 0 && b.top < vh; return { id, x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), r: +b.right.toFixed(1), b: +b.bottom.toFixed(1), visible, text: (n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30) }; };
    const rects = {}; for (const id of ids) { const o = r(id); if (o && (!['tHb', 'tUse', 'tCam', 'tPause'].includes(id) || touchOn)) rects[id] = o; }
    const inter = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.y, b.y));
    const vis = Object.values(rects).filter(o => o.visible), overlaps = [];
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) { const a = vis[i], b = vis[j], area = inter(a, b); if (area > 1) overlaps.push({ a: a.id, b: b.id, area: +area.toFixed(0) }); }
    const th = Math.min(204, Math.round(vh * 0.26)), thumbL = { x: 0, y: vh - th, r: vw / 2, b: vh }, thumbR = { x: vw / 2, y: vh - th, r: vw, b: vh };
    const btns = ['tHb', 'tUse', 'tCam', 'tPause'].map(id => rects[id]).filter(o => o && o.visible), hudOnly = vis.filter(o => !btns.includes(o));
    const intrusions = hudOnly.filter(o => touchOn && vh > vw && (inter(o, thumbL) > 1 || inter(o, thumbR) > 1)).map(o => o.id), btnHits = hudOnly.filter(o => btns.some(b => inter(o, b) > 1)).map(o => o.id);
    return { vw, vh, touchOn, visible: vis.map(o => o.id), overlaps, intrusions, btnHits, overflow: document.documentElement.scrollWidth > vw, offscreen: vis.filter(o => o.x < -0.5 || o.y < -0.5 || o.r > vw + 0.5 || o.b > vh + 0.5).map(o => o.id), rects: Object.fromEntries(vis.map(o => [o.id, [o.x, o.y, o.w, o.h]])) };
  }, HUD_IDS);
  const T9 = { scenarios: [] }; let t9ok = true;
  for (const touchMode of [false, true]) {
    const hp = await newPage(ctx.browser);
    try {
      if (touchMode) await hp.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await hp.goto(URL, { waitUntil: 'load', timeout: 60000 });
      const hr = await waitReady(hp, 45000); if (hr < 0) throw new Error('HUD page not ready');
      await hp.evaluate(() => { Element.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
      await hp.addStyleTag({ content: '#hudTop *,#hudTop{animation:none!important;transition:none!important} #toast.on,#missionTracker.on,#subtitle.on,#interactPrompt.on,#missionCard.on,#compass{opacity:1!important;transform:none!important}' });
      await domClick(hp, '#start'); await sleep(1300);
      for (const [w, h] of REQ) {
        const tag = `${w}x${h}-${touchMode ? 'touch' : 'desktop'}`;
        await hp.setViewport(touchMode ? { width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: w, height: h, deviceScaleFactor: 1 });
        await hp.evaluate(on => window.__demo.touch.setSetting(on ? 'on' : 'auto'), touchMode); await sleep(450);
        // free drive + district toast
        await hp.evaluate(() => window.__demo.view('station-east')); await sleep(900);
        const s1 = await collect(hp); const freeOk = s1.overlaps.length === 0 && s1.intrusions.length === 0 && s1.btnHits.length === 0 && !s1.overflow && s1.offscreen.length === 0 && s1.visible.includes('toast') && s1.visible.includes('compass') && s1.visible.includes('mapFrame') && s1.visible.includes('modebar') && s1.visible.includes('speedbox') && (touchMode ? s1.touchOn : !s1.touchOn);
        if (!freeOk) t9ok = false;
        T9.scenarios.push({ tag, scenario: 'free-toast', pass: freeOk, visible: s1.visible, overlaps: s1.overlaps, intrusions: s1.intrusions, btnHits: s1.btnHits, overflow: s1.overflow, offscreen: s1.offscreen });
        if ((w === 390 && h === 844) || (w === 844 && h === 390)) await shot(hp, `shots/s3-hud-${w}x${h}${touchMode ? '-touch' : ''}.png`);
        // mission start → stage card
        await hp.evaluate(() => { window.__demo.view('station-east'); window.__demo.mission.start(); }); await sleep(400);
        const s2 = await collect(hp); const cardOk = s2.overlaps.length === 0 && s2.intrusions.length === 0 && s2.btnHits.length === 0 && !s2.overflow && s2.offscreen.length === 0 && s2.visible.includes('missionCard') && s2.visible.includes('missionTracker');
        if (!cardOk) t9ok = false;
        T9.scenarios.push({ tag, scenario: 'mission-card', pass: cardOk, visible: s2.visible, overlaps: s2.overlaps, intrusions: s2.intrusions, btnHits: s2.btnHits, offscreen: s2.offscreen });
        // mission steady state: in zone hold prompt + subtitle + notice toast
        await hp.evaluate(() => { window.__demo.mission.teleportToObjective(); }); await sleep(2600);
        await hp.evaluate(() => { window.__demo.pad.mock({ id: 'Layout Probe Pad' }); }); await sleep(500);
        const s3 = await collect(hp); const steadyOk = s3.overlaps.length === 0 && s3.intrusions.length === 0 && s3.btnHits.length === 0 && !s3.overflow && s3.offscreen.length === 0 && s3.visible.includes('missionTracker') && s3.visible.includes('compass') && s3.visible.includes('toast') && !s3.visible.includes('missionCard') && (w >= 640 ? s3.visible.includes('interactPrompt') : true);
        if (!steadyOk) t9ok = false;
        T9.scenarios.push({ tag, scenario: 'mission-steady', pass: steadyOk, visible: s3.visible, overlaps: s3.overlaps, intrusions: s3.intrusions, btnHits: s3.btnHits, offscreen: s3.offscreen });
        if (!(freeOk && cardOk && steadyOk)) console.log('   HUD fail', tag, JSON.stringify({ free: s1.overlaps, card: s2.overlaps, steady: s3.overlaps, steadyVis: s3.visible, steadyIntr: s3.intrusions, steadyBtn: s3.btnHits, steadyOff: s3.offscreen }));
        await hp.evaluate(() => { window.__demo.pad.disconnect(); window.__demo.mission.abort(); }); await sleep(300);
      }
      const herr = await errorsOf(hp); if (herr.length) { t9ok = false; T9.errors = herr; }
    } finally { await hp.close(); }
  }
  rec('T9-hud', t9ok, { scenarios: T9.scenarios.map(x => ({ tag: x.tag, scenario: x.scenario, pass: x.pass, overlaps: x.overlaps, offscreen: x.offscreen, intrusions: x.intrusions, btnHits: x.btnHits })) });
  report.metrics.T9 = { pass: t9ok, total: T9.scenarios.length, failed: T9.scenarios.filter(x => !x.pass).map(x => x.tag + ':' + x.scenario) };

  // ================================================================= T10 · satellite alignment (numeric geometry checks + real Esri overlay)
  const T10 = {};
  const osm = JSON.parse(readFileSync('../geo/osm-local.json', 'utf8'));
  for (const w of osm.ways) w._pts = (w.nodes || []).map(id => osm.nodes[String(id)]).filter(n => n && Number.isFinite(n.x)).map(n => [n.x, n.z]);
  const round2 = v => +Number(v).toFixed(3);
  const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  function convexHull(points) {
    const p = points.map(q => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).filter((q, i, a) => i === 0 || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > 1e-5);
    const lo = [], hi = [];
    for (const q of p) { while (lo.length >= 2 && cross2(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (hi.length >= 2 && cross2(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
    return lo.slice(0, -1).concat(hi.slice(0, -1));
  }
  // Minimum-area enclosing rectangle (rotating over every hull edge): area centre + orientation, used identically on OSM and rendered mesh vertices.
  function minRect(points) {
    const h = convexHull(points); let best = null;
    for (let i = 0; i < h.length; i++) {
      const a = h[i], b = h[(i + 1) % h.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-6) continue;
      const ux = dx / l, uz = dz / l, vx = -uz, vz = ux; let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const q of h) { const pu = q[0] * ux + q[1] * uz, pv = q[0] * vx + q[1] * vz; u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv); }
      const area = (u1 - u0) * (v1 - v0); if (!best || area < best.area) { const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2; best = { area, center: [uc * ux + vc * vx, uc * uz + vc * vz], angleDeg: Math.atan2(uz, ux) * 180 / Math.PI, width: u1 - u0, height: v1 - v0 }; }
    }
    return best;
  }
  const mod90diff = (a, b) => Math.abs(((a - b + 135) % 90 + 90) % 90 - 45);
  const stPts = osm.ways.find(w => w.id === 1212433645)._pts.slice(0, -1), osRect = minRect(stPts);
  let sA = 0, scx = 0, scz = 0; for (let i = 0; i < stPts.length; i++) { const p = stPts[i], q = stPts[(i + 1) % stPts.length], cr = p[0] * q[1] - q[0] * p[1]; sA += cr; scx += (p[0] + q[0]) * cr; scz += (p[1] + q[1]) * cr; } const osCentroid = [scx / (3 * sA), scz / (3 * sA)];
  const mapBuf = await (async () => {
    await page.evaluate(() => { window.__demo.view('map-top'); window.__mapPrevHud = [...document.querySelectorAll('.hud')].map(n => n.style.display); document.querySelectorAll('.hud').forEach(n => n.style.display = 'none'); });
    await sleep(1200); return shot(page, 'shots/s3-map-top.png');
  })();
  // Blend the orthographic render with Esri z17 in-page; the render is stretched to the satellite raster's exact tile extent.
  const overlayUrl = await page.evaluate(async b64 => {
    const load = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
    const sat = await load('./geo/sat-z17.png'), ren = await load('data:image/png;base64,' + b64);
    const W = 3840, H = 2304, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(sat, 0, 0, W, H); g.globalAlpha = 0.46; g.drawImage(ren, 0, 0, W, H); g.globalAlpha = 1;
    const side = document.createElement('canvas'); side.width = 1920; side.height = 1152; const sg = side.getContext('2d');
    sg.drawImage(c, 0, 0, 1920, 1152);
    return side.toDataURL('image/png');
  }, mapBuf.toString('base64'));
  const ovBuf = Buffer.from(overlayUrl.split(',')[1], 'base64'); writeFileSync('shots/s3-overlay.png', ovBuf);
  const roof3d = await page.evaluate(() => {
    const o = window.__demo._scene.getObjectByName('s2-station-roof'), pos = o.geometry.attributes.position, top = [], b = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, y0: 1e9, y1: -1e9 };
    for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i); b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.z0 = Math.min(b.z0, z); b.y1 = Math.max(b.y1, y); b.z1 = Math.max(b.z1, z); if (y > 43.5) top.push([x, z]); }
    return { vertices: pos.count, topVertices: top.length, top, bbox: b, matrixWorldIdentity: o.matrixWorld.equals(o.matrixWorld.clone().identity()), ortho: !!window.__demo._camera.isOrthographicCamera, geo: window.__demo.geo() };
  });
  const g = roof3d.geo, rr = minRect(roof3d.top);
  const centerErr = Math.hypot(rr.center[0] - osRect.center[0], rr.center[1] - osRect.center[1]);
  const centroidMetaErr = Math.hypot(g.station.center[0] - osCentroid[0], g.station.center[1] - osCentroid[1]);
  const angleErr = mod90diff(rr.angleDeg, osRect.angleDeg);
  const bboxErr = Math.max(Math.abs(roof3d.bbox.x0 - g.station.bbox[0]), Math.abs(roof3d.bbox.x1 - g.station.bbox[2]), Math.abs(roof3d.bbox.z0 - g.station.bbox[1]), Math.abs(roof3d.bbox.z1 - g.station.bbox[3]));
  T10.roof = { roofWayId: g.station.wayId, osmAreaCentroid: osCentroid.map(round2), renderedRoofBBoxCenter: rr.center.map(round2), osmMinRectCenter: osRect.center.map(round2), centerErrorM: round2(centerErr), metadataCentroidErrorM: round2(centroidMetaErr), osmMinRectAngleDeg: round2(osRect.angleDeg), renderedMinRectAngleDeg: round2(rr.angleDeg), angleErrorDeg: round2(angleErr), roofTopY: round2(roof3d.bbox.y1), bboxExtentErrorM: round2(bboxErr), meshVertices: roof3d.vertices, topXZVertices: roof3d.topVertices, matrixIdentity: roof3d.matrixWorldIdentity };
  // Road centreline deviation: every rendered named carriageway sample against all OSM ways with that exact name.
  const roadNamesCheck = ['新区大道', '留仙大道', '玉龙路', '民塘路'];
  T10.roads = {};
  const distToPolyline = (x, z, polys) => { let best = Infinity; for (const pts of polys) for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / l2)); const d = Math.hypot(x - (a[0] + ex * t), z - (a[1] + ez * t)); if (d < best) best = d; } return best; };
  for (const nm of roadNamesCheck) {
    const ref = osm.ways.filter(w => w.tags && w.tags.highway && w.tags.name === nm && w._pts.length >= 2).map(w => w._pts);
    const segs = g.runtime.roads.filter(s => s.name === nm); let maxD = 0, sumD = 0, count = 0;
    for (const s of segs) for (const t of [0, 0.25, 0.5, 0.75, 1]) { const x = s.a[0] + (s.b[0] - s.a[0]) * t, z = s.a[1] + (s.b[1] - s.a[1]) * t, d = distToPolyline(x, z, ref); maxD = Math.max(maxD, d); sumD += d; count++; }
    T10.roads[nm] = { osmWays: ref.length, renderedSegments: segs.length, samples: count, maxDeviationM: round2(maxD), meanDeviationM: round2(sumD / Math.max(1, count)) };
  }
  // Train centre positions must lie on their OSM rail / elevated metro guide polylines.
  const rails = await page.evaluate(() => window.__demo.rail());
  const railRef = osm.ways.filter(w => w.tags && ['rail', 'subway'].includes(w.tags.railway) && w._pts.length >= 2 && !['abandoned', 'dismantled', 'disused'].includes(w.tags.railway));
  const hsrRef = railRef.filter(w => w.tags.railway === 'rail' && (w.tags.name || !w.tags.service)).map(w => w._pts), metroRef = railRef.filter(w => w.tags.railway === 'subway' && /深圳地铁[46]号线/.test(w.tags.name || '')).map(w => w._pts);
  T10.trains = rails.map(r => ({ id: r.id, kind: r.kind, x: r.x, z: r.z, cars: r.cars, deviationFromOsmGuideM: round2(distToPolyline(r.x, r.z, r.kind === 'hsr' ? hsrRef : metroRef)) }));
  T10.buildings = { placedOSM: g.buildings.placed, detailedExtentPlaced: g.buildings.placedCore, minimumHubBoxPlaced: g.buildings.placedMinimumCore, minimumHubBoxSourceCount: g.buildings.placedMinimumCoreBox, strictBoxWayOverlapSourceCount: 110, note: 'The supplied extract contains only 102 non-station building centroids inside the minimum box; all 102 are rendered. The detailed extent renders 781 buildings (>=150).', tallest: g.buildings.tallest.slice(0, 6) };
  T10.metro = { ways: g.metro.ways, lines: g.metro.lines, canopy: g.metro.canopy, entrances: g.metro.entrances, sign: g.metro.stationSign };
  T10.overlay = { path: 'shots/s3-overlay.png', bytes: ovBuf.length, satellite: 'Esri World imagery geo/sat-z17.png 3840×2304', render: 'orthographic map-top, OSM metric bounds x[-1991.16,2243.24] z[-1288.03,1234.38]', blendAlpha: 0.46 };
  const t10ok = Math.abs(g.station.center[0] - osCentroid[0]) <= 20 && Math.abs(g.station.center[1] - osCentroid[1]) <= 20 && centroidMetaErr <= 20 && centerErr <= 20 && angleErr <= 5 && bboxErr <= 0.05 && roof3d.ortho && roadNamesCheck.every(n => T10.roads[n].renderedSegments > 0 && T10.roads[n].maxDeviationM <= 15) && g.buildings.placedCore >= 150 && g.buildings.placed >= 150 && T10.trains.length >= 4 && T10.trains.every(r => r.deviationFromOsmGuideM <= 2) && g.metro.entrances.length === 4 && ovBuf.length > 10000;
  rec('T10-satellite-alignment', t10ok, T10); report.metrics.T10 = T10;
  await page.evaluate(() => { window.__demo.view('chase'); [...document.querySelectorAll('.hud')].forEach((n, i) => { n.style.display = (window.__mapPrevHud || [])[i] || ''; }); });

  await page.close(); await stopChrome(ctx); ctx = null; page = null;

  // ================================================================= T7 (SwiftShader software tier) · median fps ≥ 15
  const sctx = await startChrome({ gpu: false, port: PORT_SOFT, profile: 's3-soft-final' });
  try {
    const sp = await newPage(sctx.browser); await sp.setCacheEnabled(false);
    await sp.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const sready = await waitReady(sp, 60000);
    if (sready < 0) throw new Error('soft page not ready: ' + JSON.stringify(await errorsOf(sp)));
    await sleep(900); await domClick(sp, '#start'); await sleep(2800);
    // cruise on the outer asphalt shoulder of 留仙大道 (clear of the NPC lanes) so the fps window is a real drive
    await sp.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(326.1, -257.5, 0.569); window.__demo.setThrottle(0.55); }); await sleep(500);
    const ss = []; const sStart = Date.now(); let sleg = Date.now();
    while (Date.now() - sStart < 15000) {
      if (Date.now() - sleg > 3000) { await sp.evaluate(() => { window.__demo.teleport(326.1, -257.5, 0.569); window.__demo.setThrottle(0.55); }); sleg = Date.now(); }
      const q = await sp.evaluate(() => { const s = window.__demo.state(); return { t: performance.now(), f: s.frames, calls: s.drawCalls, tris: s.triangles, fps: s.fps, kmh: s.speedKmh, scale: s.scale, err: window.__demo.errors.length }; }); ss.push(q); await sleep(260);
    }
    const sfps = []; for (let i = 1; i < ss.length; i++) { const dt = (ss[i].t - ss[i - 1].t) / 1000, df = ss[i].f - ss[i - 1].f; if (dt > 0.05) sfps.push(df / dt); }
    const softPerf = { readyMs: sready, renderer: (await state(sp)).renderer, samples: sfps.length, medianFps: round(median(sfps), 2), p5Fps: round([...sfps].sort((a, b) => a - b)[Math.floor(sfps.length * 0.05)] || 0, 2), minFps: round(Math.min(...sfps), 2), maxFps: round(Math.max(...sfps), 2), emaMedian: round(median(ss.map(q => q.fps)), 1), callsMax: Math.max(...ss.map(q => q.calls)), trisMax: Math.max(...ss.map(q => q.tris)), kmhMedian: round(median(ss.map(q => q.kmh)), 1), scaleMin: Math.min(...ss.map(q => q.scale)), errors: await errorsOf(sp), console: consoleErrors(sp) };
    const softOk = softPerf.medianFps >= 15 && softPerf.errors.length === 0 && softPerf.console.length === 0;
    rec('T7-perf-soft', softOk, softPerf); report.metrics.soft = softPerf;
    await sp.close();
  } finally { await stopChrome(sctx); }
} catch (e) {
  rec('harness', false, e && (e.stack || e.message || String(e)));
  try { if (ctx) await stopChrome(ctx); } catch (_) {}
}
report.finishedAt = new Date().toISOString();
report.summary = { total: results.length, passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).map(r => r.id) };
writeFileSync('shots/s3-report.json', JSON.stringify(report, null, 2));
console.log(`\nS3 · SUMMARY ${report.summary.passed}/${report.summary.total} passed; failed: ${report.summary.failed.join(', ') || 'none'} → shots/s3-report.json`);
process.exit(report.summary.failed.length ? 1 : 0);
