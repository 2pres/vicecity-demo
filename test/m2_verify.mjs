// v2-M2 acceptance bench: branded boot, live 3D title (desktop + 390x844), Deploy card, HUD card, pause freeze /
// pointer-lock auto-pause, every setting hitting its real system, WebAudio gains, Fullscreen API, reload persistence,
// keyboard focus/trap and prefers-reduced-motion. Test bench only: headless-shell through lib.mjs, in-page DOM input.
// Usage: node m2_verify.mjs [--gpu|--soft] [--port 9360] [--profile m2-verify-gpu]
import { startChrome, stopChrome, newPage, shot, sleep, domClick, domKey, analyzePng } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const GPU = !args.soft;
const PORT = Number(args.port || (GPU ? 9360 : 9361));
const PROFILE = args.profile || (GPU ? 'm2-verify-gpu' : 'm2-verify-soft');
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
const DIR = 'm2-evidence';
const KEY = 'vicecity.sunset.settings.v2';
mkdirSync(DIR, { recursive: true });

const S = p => p.evaluate(() => window.__demo.state());
const checks = {};
const ev = { startedAt: new Date().toISOString(), gpu: GPU, port: PORT, profile: PROFILE, shots: [] };
function check(name, pass, detail) { checks[name] = { pass: !!pass, detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${name} — ${JSON.stringify(detail)}`); }
async function snap(p, name) {
  const path = `${DIR}/${name}.png`; const buf = await shot(p, path); const a = await analyzePng(p, buf);
  ev.shots.push({ path, mean: a.mean, nonBlackRatio: a.nonBlackRatio }); return { path, ...a };
}
const clearFirstDocument = () => { try { if (!sessionStorage.getItem('__m2_bench')) { sessionStorage.setItem('__m2_bench', '1'); localStorage.removeItem('vicecity.sunset.settings.v2'); } } catch (_) {} };
const severe = p => (p.logs || []).filter(l => /^\[(console\.error|pageerror|requestfailed)\]/.test(l));
let ctx, page;
try {
  ctx = await startChrome({ headless: true, gpu: GPU, profile: PROFILE, port: PORT });
  page = await newPage(ctx.browser);
  await page.evaluateOnNewDocument(clearFirstDocument);
  // ---- W1: boot painted from static HTML; real stages advance; fade; cold first load + warm reload timings ----
  const t0 = Date.now();
  let navErr = null;
  page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(e => { navErr = String(e.message || e); });
  const seen = []; let bootShot = null;
  for (let i = 0; i < 420; i++) {
    const s = await page.evaluate(() => window.__demo ? {
      ready: window.__demo.ready, boot: window.__demo.boot && window.__demo.boot.stage, pct: window.__demo.boot && window.__demo.boot.pct,
      zh: document.getElementById('bootStageZh') && document.getElementById('bootStageZh').textContent,
      en: document.getElementById('bootStageEn') && document.getElementById('bootStageEn').textContent,
      fill: document.getElementById('bootFill') && document.getElementById('bootFill').style.width,
      done: document.getElementById('boot').classList.contains('done')
    } : null).catch(() => null);
    if (s && s.boot && !seen.some(x => x.id === s.boot)) seen.push({ id: s.boot, zh: s.zh, en: s.en, pct: s.pct, fill: s.fill, ms: Date.now() - t0 });
    if (s && s.boot && s.boot !== 'ignition' && s.boot !== 'ready' && !s.done && !bootShot) {
      bootShot = { stage: s.boot, pct: s.pct }; await snap(page, 'm2-boot'); bootShot.ms = Date.now() - t0;
    }
    if (s && s.ready) break;
    await sleep(25);
  }
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 30000 });
  const readyColdMs = Date.now() - t0;
  const boot1 = await page.evaluate(() => ({
    boot: window.__demo.bootState(), bootDone: !!window.__demo.bootDone, cls: document.getElementById('boot').className,
    fcp: (performance.getEntriesByType('paint').find(p => p.name === 'first-contentful-paint') || {}).startTime || null,
    firstFrameMs: window.__demo.firstFrameMs, navDcl: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd)
  }));
  await sleep(720);
  const bootEnd = await page.evaluate(() => ({ opacity: +getComputedStyle(document.getElementById('boot')).opacity, visibility: getComputedStyle(document.getElementById('boot')).visibility, ui: window.__demo.state().ui }));
  const w0 = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 30000 });
  const readyWarmMs = Date.now() - w0;
  await page.evaluate(() => Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2500))]));
  await sleep(720);
  const fontInfo = await page.evaluate(() => ({ status: document.fonts.status, loaded: [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, '')))], checks: { display: document.fonts.check('20px "Bebas Neue"'), label: document.fonts.check('16px "Josefin Sans"'), mono: document.fonts.check('14px "Space Mono"') } }));
  ev.boot = { seen, recorded: boot1.boot.stages, bootDone: boot1.bootDone, firstFrameMs: boot1.firstFrameMs, fcpMs: boot1.fcp && +boot1.fcp.toFixed(1), navDclMs: boot1.navDcl, readyColdMs, readyWarmMs, bootShot, fadeEnd: bootEnd, fonts: fontInfo };
  check('W1 boot stages', boot1.boot.stages.length >= 5 && new Set(boot1.boot.stages.map(s => s.id)).size === boot1.boot.stages.length && boot1.boot.pct === 100, { recorded: boot1.boot.stages.map(s => `${s.pct}% ${s.en}`), domSeen: seen.map(s => `${s.pct}% ${s.en}@${s.ms}ms`) });
  check('W1 boot fade + readiness', boot1.bootDone && boot1.cls === 'done' && bootEnd.visibility === 'hidden' && bootEnd.opacity === 0 && readyWarmMs <= 6000, { readyColdMs, readyWarmMs, firstFrameMs: boot1.firstFrameMs, fcpMs: ev.boot.fcpMs, fadeEnd: bootEnd });
  check('W6 font roles loaded', ['Bebas Neue', 'Josefin Sans', 'Space Mono'].every(f => fontInfo.loaded.includes(f)), fontInfo);

  // ---- W2: live 3D title, camera path + frames, menu visibility; desktop screenshot ----
  const tm0 = await S(page);
  await sleep(2000);
  const tm1 = await S(page);
  const camDelta = +Math.hypot(tm1.title.camera.x - tm0.title.camera.x, tm1.title.camera.y - tm0.title.camera.y, tm1.title.camera.z - tm0.title.camera.z).toFixed(2);
  const titleShot = await snap(page, 'm2-title');
  const titleDom = await page.evaluate(() => {
    const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), visible: r.width > 0 && r.height > 0 && getComputedStyle(document.getElementById(id)).display !== 'none' }; };
    const cs = getComputedStyle(document.documentElement);
    return { ui: window.__demo.uiState(), logo: box('startOverlay'), start: box('start'), settings: box('btnTitleSettings'), controls: box('btnTitleControls'), active: document.activeElement && document.activeElement.id,
      tokens: ['--vc-void', '--vc-gold', '--vc-flamingo', '--font-display', '--font-label', '--font-mono'].map(k => cs.getPropertyValue(k).trim()), titleText: document.querySelector('.title-premise').textContent.length };
  });
  ev.title = { before: tm0, after: tm1, framesDelta: tm1.frames - tm0.frames, camDelta, dom: titleDom, shot: titleShot };
  check('W2 live 3D title', tm1.frames - tm0.frames > 20 && camDelta > 0.1 && tm0.ui === 'title', { framesDelta: tm1.frames - tm0.frames, camDelta, camBefore: tm0.title.camera, camAfter: tm1.title.camera });
  check('W2 desktop title hierarchy', titleDom.ui.state === 'title' && titleDom.start.visible && titleDom.settings.visible && titleDom.controls.visible && titleDom.start.h >= 44 && titleShot.mean > 30, { start: titleDom.start, settings: titleDom.settings, controls: titleDom.controls, mean: titleShot.mean });

  // ---- W2 mobile 390x844: no horizontal overflow, full-width primary, responsive menu/settings ----
  const mobile = await newPage(ctx.browser);
  await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await mobile.evaluateOnNewDocument(() => { try { localStorage.removeItem('vicecity.sunset.settings.v2'); } catch (_) {} });
  await mobile.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await mobile.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 30000 }); await sleep(900);
  const mobTitle = await mobile.evaluate(() => { const r = id => { const b = document.getElementById(id).getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; }; return { scrollWidth: document.documentElement.scrollWidth, innerWidth, start: r('start'), settings: r('btnTitleSettings'), controls: r('btnTitleControls'), logo: r('startOverlay') }; });
  const mobTitleShot = await snap(mobile, 'm2-title-mobile');
  await mobile.evaluate(() => document.getElementById('btnTitleSettings').click()); await sleep(350);
  const mobSettings = await mobile.evaluate(() => { const sh = document.querySelector('.settings-sheet'), b = sh.getBoundingClientRect(), q = document.getElementById('qualityLabel').getBoundingClientRect(), seg = document.getElementById('qualitySeg').getBoundingClientRect(); return { scrollWidth: document.documentElement.scrollWidth, innerWidth, sheet: { x: +b.x.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }, panelScroll: [sh.scrollHeight, sh.clientHeight], qualityLabel: { x: +q.x.toFixed(1), y: +q.y.toFixed(1), w: +q.width.toFixed(1), h: +q.height.toFixed(1) }, qualitySeg: { x: +seg.x.toFixed(1), y: +seg.y.toFixed(1), w: +seg.width.toFixed(1) } }; });
  const mobSetShot = await snap(mobile, 'm2-settings-mobile');
  ev.mobile = { title: mobTitle, titleShot: mobTitleShot, settings: mobSettings, settingsShot: mobSetShot };
  check('W2 390x844 no horizontal overflow', mobTitle.scrollWidth === 390 && mobSettings.scrollWidth === 390 && mobTitle.start.w >= 340 && mobTitle.start.h >= 44 && mobTitle.settings.h >= 44 && mobTitle.controls.h >= 44, { title: mobTitle, settingsScroll: mobSettings.scrollWidth });
  check('W5 mobile settings wrap', mobSettings.qualityLabel.w > 200 && mobSettings.qualityLabel.h < 60 && mobSettings.qualitySeg.y > mobSettings.qualityLabel.y, { label: mobSettings.qualityLabel, seg: mobSettings.qualitySeg });
  const mobileLogs = [...mobile.logs]; await mobile.close();

  // ---- W3: Deploy click -> drive is live immediately, location card + location toast appear ----
  const td = Date.now(); let dep = null;
  await domClick(page, '#start');
  for (let i = 0; i < 160; i++) {
    dep = await page.evaluate(() => ({ s: window.__demo.state(), deploy: window.__demo.deployState(), toast: document.getElementById('toast').textContent, toastOn: document.getElementById('toast').classList.contains('on'), zh: document.getElementById('deployZh').textContent, en: document.getElementById('deployEn').textContent }));
    if (dep.s.mode === 'drive' && dep.s.ui === 'playing' && dep.deploy.visible && dep.toastOn) break;
    await sleep(15);
  }
  const deployMs = Date.now() - td;
  await sleep(260); const deployShot = await snap(page, 'm2-deploy');
  ev.deploy = { msToDriveAndCard: deployMs, state: dep, titleHidden: await page.evaluate(() => document.getElementById('startOverlay').classList.contains('hidden')), shot: deployShot };
  check('W3 Deploy <=3s + card + toast', deployMs <= 3000 && dep.s.mode === 'drive' && dep.s.ui === 'playing' && dep.deploy.visible && dep.zh === '\u6d77\u6ee8\u5927\u9053' && dep.en === 'BEACH BOULEVARD' && dep.toastOn && dep.toast === dep.s.district && /Beach|\u6d77\u6ee8/.test(dep.toast), { deployMs, pos: dep.s.pos, heading: dep.s.heading, zh: dep.zh, en: dep.en, toast: dep.toast });
  await sleep(2300);

  // ---- W6: HUD in motion — speed/gear/minimap/location toast/DRIFT badge ----
  await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-1040, 505.5, Math.PI / 2); window.__demo.setThrottle(1); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  let preDrift = null; const tAcc = Date.now();
  while (Date.now() - tAcc < 9000) { preDrift = await S(page); if (preDrift.speedKmh >= 70) break; await sleep(80); }
  await page.evaluate(() => { window.__demo.setThrottle(0.4); window.__demo.setHandbrake(true); window.__demo.setSteer(0.9); });
  let driftOpacity = '0'; const tDrift = Date.now();
  while (Date.now() - tDrift < 1500) { driftOpacity = await page.evaluate(() => getComputedStyle(document.getElementById('drift')).opacity); if (driftOpacity === '1') break; await sleep(60); }
  await sleep(40);
  const hud = await page.evaluate(() => ({ s: window.__demo.state(), speedText: parseInt(document.getElementById('speed').textContent, 10), gear: document.getElementById('gear').textContent, driftStyle: getComputedStyle(document.getElementById('drift')).opacity, toast: document.getElementById('toast').textContent, toastOn: document.getElementById('toast').classList.contains('on'), map: (() => { const c = document.getElementById('minimap'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, set = new Set(); for (let i = 0; i < d.length; i += 4) set.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4)); return { colors: set.size }; })() }));
  const hudShot = await snap(page, 'm2-hud-drift');
  await page.evaluate(() => { window.__demo.setHandbrake(false); window.__demo.setSteer(0); });
  ev.hud = { state: hud, shot: hudShot };
  check('W6 HUD keeps all readouts', Math.abs(hud.speedText - hud.s.speedKmh) <= 5 && hud.gear.length > 0 && hud.driftStyle === '1' && hud.map.colors > 12 && hud.toastOn && hud.toast === hud.s.district, { speed: hud.speedText, stateSpeed: hud.s.speedKmh, gear: hud.gear, driftOpacity: hud.driftStyle, mapColors: hud.map.colors, toast: hud.toast, toastOn: hud.toastOn });

  // ---- W4: pause via pressKey('p') freezes sim + audio, resumes; Escape pauses; lock-loss auto-pauses ----
  await page.evaluate(() => { window.__demo.setThrottle(1); }); await sleep(550);
  const beforePause = { s: await S(page), npcs: await page.evaluate(() => window.__demo.npcs()) };
  await page.evaluate(() => window.__demo.pressKey('p')); await sleep(170);
  const p0 = { s: await S(page), npcs: await page.evaluate(() => window.__demo.npcs()) };
  await sleep(1100);
  const p1 = { s: await S(page), npcs: await page.evaluate(() => window.__demo.npcs()) };
  const pauseShot = await snap(page, 'm2-pause');
  const npcDelta = (a, b) => Math.max(...a.map((x, i) => Math.hypot(x.pos.x - b[i].pos.x, x.pos.z - b[i].pos.z)));
  await page.evaluate(() => window.__demo.pressKey('p')); await sleep(600);
  const resumed = await S(page);
  await domKey(page, 'Escape'); await sleep(160);
  const escPaused = await S(page);
  await page.evaluate(() => window.__demo.resume()); await sleep(220);
  await page.evaluate(() => window.__demo.setThrottle(0));
  // pointer lock: lose a held lock (not the <1ms domClick hand-back) -> auto pause
  await page.evaluate(() => document.querySelector('#app canvas').click()); await sleep(420);
  const lockHeld = await page.evaluate(() => ({ locked: !!document.pointerLockElement, ui: window.__demo.uiState() }));
  await page.evaluate(() => document.exitPointerLock()); await sleep(240);
  const lockLost = await page.evaluate(() => ({ s: window.__demo.state(), ui: window.__demo.uiState() }));
  ev.pause = { beforePause: beforePause.s, p0: p0.s, p1: p1.s, npcMaxDelta: +npcDelta(p0.npcs, p1.npcs).toFixed(4), resumed, escPaused, lockHeld, lockLost, shot: pauseShot };
  check('W4 pause freezes car + NPC + physics + audio', p0.s.ui === 'paused' && p0.s.paused && p0.s.pos.x === p1.s.pos.x && p0.s.pos.z === p1.s.pos.z && p0.s.speedKmh === p1.s.speedKmh && +npcDelta(p0.npcs, p1.npcs).toFixed(4) === 0 && p1.s.frames > p0.s.frames + 10 && p0.s.audioMix.context === 'suspended', { pos: p0.s.pos, speed: p0.s.speedKmh, npcMaxDelta: +npcDelta(p0.npcs, p1.npcs).toFixed(4), framesDelta: p1.s.frames - p0.s.frames, audio: p0.s.audioMix.context });
  check('W4 resume continues + Esc pauses', resumed.ui === 'playing' && !resumed.paused && resumed.speedKmh > p1.s.speedKmh + 1 && escPaused.paused && escPaused.ui === 'paused', { pausedAt: p1.s.speedKmh, resumedAt: resumed.speedKmh, escPaused: escPaused.paused });
  check('W4 pointer-lock loss auto pauses', lockHeld.locked && lockHeld.ui.state === 'playing' && lockLost.s.paused && lockLost.ui.state === 'paused' && lockLost.ui.panel === 'pause' && lockLost.ui.pauseReason === 'pointerlock' && lockLost.s.audioMix.context === 'suspended', { lockHeld, lockLost: lockLost.ui });

  // ---- W5: settings from paused menu, real effects on every system, keyboard focus/trap, fullscreen, persistence ----
  await page.evaluate(() => document.getElementById('pauseSettings').click()); await sleep(280);
  const settingsOpen = await page.evaluate(() => ({ ui: window.__demo.uiState(), settingsDisplay: getComputedStyle(document.getElementById('settingsOverlay')).display, pauseDisplay: getComputedStyle(document.getElementById('pauseOverlay')).display, active: document.activeElement && document.activeElement.id }));
  const controlsShot = await (async () => { await page.evaluate(() => document.getElementById('settingsClose').click()); await sleep(150); await page.evaluate(() => document.getElementById('pauseControls').click()); await sleep(280); const c = await page.evaluate(() => ({ ui: window.__demo.uiState(), rows: document.querySelectorAll('#helpControls .manual-row').length, groups: document.querySelectorAll('#helpControls .manual-group').length, text: document.getElementById('helpControls').textContent, titleRows: document.querySelectorAll('#titleLegend .legend-item').length, active: document.activeElement && document.activeElement.id })); const s = await snap(page, 'm2-controls'); await page.evaluate(() => document.getElementById('helpClose').click()); await sleep(150); await page.evaluate(() => document.getElementById('pauseSettings').click()); await sleep(280); return { ...c, shot: s }; })();
  await snap(page, 'm2-settings');
  const focus = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('#settingsOverlay button:not([disabled]),#settingsOverlay input:not([disabled])')].filter(n => n.getClientRects().length);
    const last = nodes[nodes.length - 1], first = nodes[0]; last.focus();
    const e = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }); document.body.dispatchEvent(e);
    const active = document.activeElement, cs = getComputedStyle(active);
    return { count: nodes.length, allTabbable: nodes.every(n => n.tabIndex >= 0), wrapped: e.defaultPrevented && active === first, active: active.id, focusVisible: active.matches(':focus-visible'), outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth };
  });
  const setRange = (id, val) => page.evaluate(([id, val]) => { const n = document.getElementById(id); n.value = String(val); n.dispatchEvent(new Event('input', { bubbles: true })); }, [id, val]);
  const click = sel => page.evaluate(sel => document.querySelector(sel).click(), sel);
  await setRange('setSensitivity', 2.3); await click('#setInvertY'); await setRange('setFov', 88); await setRange('setMaster', 35); await setRange('setMusic', 40); await setRange('setEngine', 25);
  const params = await page.evaluate(() => ({ s: window.__demo.state(), stored: JSON.parse(localStorage.getItem(window.__demo.settingsKey)), outputs: { sens: document.getElementById('sensOut').textContent, fov: document.getElementById('fovOut').textContent, master: document.getElementById('masterOut').textContent, music: document.getElementById('musicOut').textContent, engine: document.getElementById('engineOut').textContent, invert: document.getElementById('setInvertY').getAttribute('aria-checked') } }));
  const tiers = {};
  for (const q of ['low', 'medium', 'high', 'ultra', 'medium']) {
    await click(`[data-quality="${q}"]`); await sleep(320);
    tiers[q] = await page.evaluate(() => ({ cfg: window.__demo.getRenderConfig(), s: window.__demo.state(), aria: [...document.querySelectorAll('#qualitySeg button')].filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.dataset.quality), detail: document.getElementById('qualityDetail').textContent }));
  }
  await click('#setFullscreen'); await sleep(420);
  const fsOn = await page.evaluate(() => ({ actual: !!document.fullscreenElement, state: window.__demo.state().fullscreen, aria: document.getElementById('setFullscreen').getAttribute('aria-checked') }));
  await click('#setFullscreen'); await sleep(420);
  const fsOff = await page.evaluate(() => ({ actual: !!document.fullscreenElement, state: window.__demo.state().fullscreen, aria: document.getElementById('setFullscreen').getAttribute('aria-checked') }));
  await click('#settingsDone'); await sleep(180);
  const backToPause = await page.evaluate(() => window.__demo.uiState());
  await page.evaluate(() => window.__demo.resume()); await sleep(800);
  const resumedSettings = await page.evaluate(() => ({ s: window.__demo.state(), audio: window.__demo.audioState(), stored: JSON.parse(localStorage.getItem(window.__demo.settingsKey)) }));
  // actual mouse-look path under pointer lock, using the persisted sensitivity 2.3 + invertY true
  await page.evaluate(() => document.querySelector('#app canvas').click()); await sleep(180);
  const lockNow = await page.evaluate(() => !!document.pointerLockElement);
  const l0 = await page.evaluate(() => { const s = window.__demo.state(); return { yaw: s.lookYaw, pitch: s.lookPitch }; });
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 100, movementY: 50 }))); await sleep(110);
  const l1 = await page.evaluate(() => { const s = window.__demo.state(); return { yaw: s.lookYaw, pitch: s.lookPitch }; });
  const dyaw = +(l1.yaw - l0.yaw).toFixed(3), dpitch = +(l1.pitch - l0.pitch).toFixed(3);
  await page.evaluate(() => document.exitPointerLock()); await sleep(160);
  ev.settings = { settingsOpen, controls: controlsShot, focus, params, tiers, fsOn, fsOff, backToPause, resumedSettings, look: { lockNow, before: l0, after: l1, dyaw, dpitch } };
  check('W5 settings panel opens only one layer + keyboard accessible', settingsOpen.ui.panel === 'settings' && settingsOpen.settingsDisplay === 'flex' && settingsOpen.pauseDisplay === 'none' && focus.count >= 14 && focus.allTabbable && focus.wrapped && focus.focusVisible && focus.outlineStyle === 'solid', { settingsOpen, focus });
  check('W5/W6 controls manual shared with title legend', controlsShot.ui.panel === 'controls' && controlsShot.rows >= 17 && controlsShot.groups === 3 && controlsShot.titleRows === 8 && controlsShot.active === 'helpClose' && /Q/.test(controlsShot.text) && controlsShot.text.length > 300, { panel: controlsShot.ui.panel, rows: controlsShot.rows, groups: controlsShot.groups, titleRows: controlsShot.titleRows, active: controlsShot.active });
  check('W5 sensitivity / Y-invert / FOV instant', params.s.look.sensitivity === 2.3 && Math.abs(params.s.look.coefficient - 0.00506) < 0.00001 && params.s.invertY && params.s.look.invertY && params.s.fov === 88 && params.s.settings.fov === 88 && params.outputs.sens === '2.30\u00d7' && params.outputs.fov === '88\u00b0' && params.outputs.invert === 'true' && dyaw < -0.45 && dyaw > -0.56 && dpitch > 0.2 && dpitch < 0.3, { sens: params.s.look, fov: params.s.fov, outputs: params.outputs, mouse: { dyaw, dpitch } });
  const tc = Object.fromEntries(['low', 'medium', 'high', 'ultra'].map(q => [q, tiers[q].cfg]));
  const distinctShadows = new Set(Object.values(tc).map(c => c.shadowRes)).size, distinctPR = new Set(Object.values(tc).map(c => c.pixelRatio)).size, distinctParts = new Set(Object.values(tc).map(c => c.particles)).size;
  check('W5 quality connects to M1 renderer config', distinctShadows === 4 && distinctPR === 3 && distinctParts === 4 && tc.low.bloom === false && tc.high.bloom === true && tc.low.ao === false && tc.high.ao === true && tiers.medium.s.quality === 'medium' && tiers.medium.aria[0] === 'medium', { distinctShadows, distinctPR, distinctParts, low: { shadow: tc.low.shadowRes, pr: tc.low.pixelRatio, bloom: tc.low.bloom, ao: tc.low.ao, particles: tc.low.particles }, medium: { shadow: tc.medium.shadowRes, pr: tc.medium.pixelRatio, canvas: tc.medium.canvas }, high: { shadow: tc.high.shadowRes, pr: tc.high.pixelRatio, ao: tc.high.ao }, ultra: { shadow: tc.ultra.shadowRes, pr: tc.ultra.pixelRatio, particles: tc.ultra.particles }, final: tiers.medium.s.quality });
  const a = resumedSettings.audio;
  check('W5 audio gains (master/music/engine)', a.context === 'running' && Math.abs(a.actual.master - 0.35) < 0.02 && a.actual.music > 0.045 && a.actual.music < 0.115 && a.actual.engine > 0.008 && a.actual.engine < 0.09 && a.target.master === 0.35 && a.target.music === 0.4 && a.target.engine === 0.25, a);
  check('W5 fullscreen API real on/off', fsOn.actual && fsOn.state && fsOn.aria === 'true' && !fsOff.actual && !fsOff.state && fsOff.aria === 'false', { on: fsOn, off: fsOff });

  // ---- W5 persistence across a real reload; settings are applied to FOV, UI, renderer, audio nodes ----
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 30000 }); await sleep(420);
  const reloaded = await page.evaluate(() => ({ s: window.__demo.state(), stored: JSON.parse(localStorage.getItem(window.__demo.settingsKey)), ui: { sens: document.getElementById('sensOut').textContent, fov: document.getElementById('fovOut').textContent, master: document.getElementById('masterOut').textContent, invert: document.getElementById('setInvertY').getAttribute('aria-checked'), quality: [...document.querySelectorAll('#qualitySeg button')].filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.dataset.quality), active: document.activeElement && document.activeElement.id } }));
  await domClick(page, '#start'); await sleep(750);
  const audioAfterReload = await page.evaluate(() => window.__demo.audioState());
  await page.evaluate(async () => { for (const [k, v] of Object.entries({ sensitivity: 1, invertY: false, fov: 70, master: 80, music: 70, engine: 80, quality: 'auto', fullscreen: false })) await window.__demo.setSetting(k, v); });
  ev.persistence = { reloaded, audioAfterReload };
  check('W5 localStorage survives reload + applies', reloaded.s.fov === 88 && reloaded.s.settings.sensitivity === 2.3 && reloaded.s.settings.invertY === true && reloaded.s.settings.master === 35 && reloaded.s.settings.music === 40 && reloaded.s.settings.engine === 25 && reloaded.s.quality === 'medium' && reloaded.s.settings.quality === 'medium' && reloaded.stored.quality === 'medium' && reloaded.stored.fov === 88 && reloaded.ui.sens === '2.30\u00d7' && reloaded.ui.fov === '88\u00b0' && reloaded.ui.master === '35%' && reloaded.ui.invert === 'true' && reloaded.ui.quality[0] === 'medium' && reloaded.s.ui === 'title' && audioAfterReload.context === 'running' && Math.abs(audioAfterReload.actual.master - 0.35) < 0.02, { stored: reloaded.stored, fov: reloaded.s.fov, quality: reloaded.s.quality, ui: reloaded.ui, audio: audioAfterReload });
  check('W6 design tokens + copy', titleDom.tokens.every(Boolean) && titleDom.titleText > 20, { tokens: titleDom.tokens, premiseChars: titleDom.titleText });

  // ---- W6/W8: prefers-reduced-motion pins the title cruise and removes CSS motion ----
  const reduced = await newPage(ctx.browser);
  await reduced.evaluateOnNewDocument(clearFirstDocument);
  await reduced.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await reduced.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await reduced.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 30000 }); await sleep(500);
  const r0 = await S(reduced); await sleep(1200); const r1 = await S(reduced);
  const rAnim = await reduced.evaluate(() => ({ dur: getComputedStyle(document.querySelector('.title-vice')).animationDuration, eq: getComputedStyle(document.querySelector('.equalizer i')).animationName, display: getComputedStyle(document.getElementById('startOverlay')).display }));
  await reduced.close();
  ev.reducedMotion = { r0: { title: r0.title, frames: r0.frames }, r1: { title: r1.title, frames: r1.frames }, css: rAnim };
  check('W6 prefers-reduced-motion', r0.reducedMotion && r1.reducedMotion && r0.title.time === 0 && r1.title.time === 0 && r0.title.camera.x === r1.title.camera.x && r0.title.camera.y === r1.title.camera.y && r0.title.camera.z === r1.title.camera.z && r1.frames > r0.frames + 10 && parseFloat(rAnim.dur) < 0.001, { ui0: r0.reducedMotion, title0: r0.title, title1: r1.title, framesDelta: r1.frames - r0.frames, css: rAnim });

  // ---- errors / logs / final result ----
  const demoErrors = await page.evaluate(() => window.__demo.errors.slice());
  const logs = [...severe(page), ...mobileLogs.filter(l => /^\[(console\.error|pageerror|requestfailed)\]/.test(l))];
  ev.errors = { demoErrors, severeLogs: logs, allLogs: page.logs.slice(0, 20) };
  check('errors zero', demoErrors.length === 0 && logs.length === 0, { demoErrors, severeLogs: logs });
  ev.finishedAt = new Date().toISOString();
  ev.checks = checks;
  ev.allPass = Object.values(checks).every(c => c.pass);
  ev.renderer = reloaded.s.renderer;
} catch (e) {
  ev.exception = String(e && e.stack || e);
  console.error('EXC', ev.exception);
  if (page) ev.logsOnFailure = page.logs.slice(0, 20);
  ev.allPass = false;
} finally {
  await stopChrome(ctx);
}
writeFileSync(`${DIR}/m2-verify.json`, JSON.stringify(ev, null, 1));
const summary = { allPass: ev.allPass, pass: Object.values(checks).filter(c => c.pass).length, total: Object.keys(checks).length, failed: Object.keys(checks).filter(k => !checks[k].pass), readyColdMs: ev.boot && ev.boot.readyColdMs, readyWarmMs: ev.boot && ev.boot.readyWarmMs, fonts: ev.boot && ev.boot.fonts, exception: ev.exception || null };
console.log('\n' + JSON.stringify(summary, null, 1));
process.exit(ev.allPass ? 0 : 1);
