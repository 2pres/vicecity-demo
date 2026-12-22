// =====================================================================================
//  v2-M5 acceptance bench · Z2 version hygiene · Z3 touch (390×844, synthetic TouchEvent) · Z4 gamepad (in-page mock)
//  · Z5 accessibility (focus traps, polite live channel, ≥44px targets, reduced-motion) · Z6 zero errors.
//  Run from vicecity/test:   node --import ./m6_preload.mjs m5_verify.mjs [--port 9396]
//  (m6_preload.mjs is the M6 bench shim: it points every Chrome spawned by lib.mjs at the HTTP proxy 127.0.0.2:8765,
//   because 127.0.0.1:8765 is held by an unrelated tool. Without the shim: add --url http://127.0.0.1:8766/vicecity/index.html)
//  Browser: only lib.mjs startChrome()/stopChrome() (chrome-headless-shell, SwiftShader). Input: in-page element.click(),
//  synthetic KeyboardEvent (domKey) / TouchEvent / Gamepad-like mock objects + the public __demo API. No CDP Input.
//  Evidence: m5-evidence/m5-verify-report.json + m5-0*.png.
// =====================================================================================
import { startChrome, stopChrome, newPage, sleep, domClick, domKey, shot } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9396);
const URL = args.url || 'http://127.0.0.1:8765/vicecity/index.html';
// Product label shown on boot / title / help and reported by __demo.productVersion + state().productVersion.
// Pinned here so a product version bump is a deliberate test update; __demo.version stays the debug-API contract '1.0.0'.
const EXPECTED_PRODUCT_VERSION = '2.1.0';
mkdirSync('m5-evidence', { recursive: true });
const results = [], ev = { url: URL, shots: [] };
// check('<id> <title>', pass, detail) — the first token of the title is the check id (Z2a, Z4f, harness, …).
const check = (title, pass, detail) => { const id = /^\S+/.exec(title)[0]; results.push({ id, title, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${title} — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };
const S = page => page.evaluate(() => window.__demo.state());
const ready = async (page, timeout = 45000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { try { if (await page.evaluate(() => !!(window.__demo && window.__demo.ready))) return true; } catch (_) {} await sleep(200); } return false; };
const until = async (fn, timeout = 4000, step = 60) => { const t0 = Date.now(); let last = null; while (Date.now() - t0 < timeout) { last = await fn(); if (last) return last; await sleep(step); } return null; };
const snap = async (page, name) => { const p = `m5-evidence/${name}.png`; await shot(page, p); ev.shots.push(p); return p; };
// Pad controls are consumed once per rendered frame (SwiftShader ≈10 fps): hold the mock state until the poll has seen the
// edge (prev[name] flips), then release and wait for the release edge. Returns whether both edges were observed.
const padPrev = (page, name) => page.evaluate(n => window.__demo.pad.state().prev[n], name);
const padDown = async (page, pressedMock, name) => { await page.evaluate(x => window.__demo.pad.update(x), pressedMock); return !!(await until(async () => (await padPrev(page, name)) ? true : null, 2500, 50)); };
const padUp = async (page, name) => { await page.evaluate(x => window.__demo.pad.update(x), mk()); return !!(await until(async () => (await padPrev(page, name)) ? null : true, 2500, 50)); };
const padPress = async (page, pressedMock, name) => (await padDown(page, pressedMock, name)) && (await padUp(page, name));
// Synthetic TouchEvent on an element (identifier lets the stick and the look drag coexist like two fingers).
const touch = (page, type, id, x, y, identifier = 1) => page.evaluate(([type, id, x, y, identifier]) => {
  const target = document.getElementById(id);
  const t = new Touch({ identifier, target, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y });
  const touches = (type === 'touchend' || type === 'touchcancel') ? [] : [t];
  const e = new TouchEvent(type, { cancelable: true, bubbles: true, composed: true, touches, targetTouches: touches, changedTouches: [t] });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}, [type, id, x, y, identifier]);
const rects = page => page.evaluate(() => { const r = id => { const n = document.getElementById(id); if (!n) return null; const b = n.getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), display: getComputedStyle(n).display, vis: getComputedStyle(n).visibility }; }; return { mapFrame: r('mapFrame'), modebar: r('modebar'), speedbox: r('speedbox'), hints: r('hints'), toast: r('toast'), compass: r('compass'), missionTracker: r('missionTracker'), missionFeed: r('missionFeed'), subtitle: r('subtitle'), interactPrompt: r('interactPrompt'), tHb: r('tHb'), tUse: r('tUse'), tCam: r('tCam'), tPause: r('tPause'), touchUI: r('touchUI'), scrollWidth: document.documentElement.scrollWidth, innerWidth, scrollHeight: document.documentElement.scrollHeight, innerHeight }; });
const inter = (a, b) => a && b && a.display !== 'none' && b.display !== 'none' && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const mk = (axes, btns) => ({ axes: axes || [0, 0, 0, 0], buttons: btns || [] });

let ctx = null, page = null, mobile = null;
try {
  ctx = await startChrome({ headless: true, port: PORT, profile: 'm5-verify' });
  page = await newPage(ctx.browser);
  await page.setCacheEnabled(false);
  // ---- Z2 · version labels: boot text is static HTML, readable before any module work
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const bootVer = await page.evaluate(() => { const n = document.getElementById('bootVersion'); const b = n.getBoundingClientRect(); const cs = getComputedStyle(document.getElementById('boot')); return { text: n.textContent, w: b.width, h: b.height, bootVisible: cs.visibility !== 'hidden' && cs.opacity !== '0' }; });
  const okReady = await ready(page);
  const titleVer = await page.evaluate(() => { const n = document.getElementById('titleVersion'); const b = n.getBoundingClientRect(); return { text: n.textContent, w: +b.width.toFixed(1), h: +b.height.toFixed(1), x: +b.x.toFixed(1), y: +b.y.toFixed(1), inViewport: b.bottom <= innerHeight && b.right <= innerWidth && b.width > 0, cs: getComputedStyle(n).visibility }; });
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(350);
  const helpVer = await page.evaluate(() => { const n = document.getElementById('helpVersion'); const b = n.getBoundingClientRect(); const sheet = document.querySelector('#help .sheet').getBoundingClientRect(); return { text: n.textContent, w: +b.width.toFixed(1), insideSheet: b.top >= sheet.top && b.bottom <= sheet.bottom, panel: window.__demo.uiState().panel }; });
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(200);
  const contract = await page.evaluate(() => ({ api: window.__demo.version, product: window.__demo.productVersion, state: window.__demo.state().productVersion, threeSource: window.__demo.threeSource }));
  const productLabel = 'v' + EXPECTED_PRODUCT_VERSION;
  const apiProductOk = contract.product === EXPECTED_PRODUCT_VERSION && contract.state === EXPECTED_PRODUCT_VERSION;
  check('Z2a boot screen shows v2.1.0 before the module starts (static boot foot)', bootVer.text === productLabel && apiProductOk && bootVer.w > 0 && bootVer.bootVisible, { ...bootVer, product: contract.product });
  check('Z2b title screen shows v2.1.0 in the visible title meta row', okReady && titleVer.text === productLabel && apiProductOk && titleVer.inViewport && titleVer.cs !== 'hidden', titleVer);
  check('Z2c controls/help panel shows v2.1.0 in its header kicker', helpVer.text === productLabel && apiProductOk && helpVer.insideSheet && helpVer.panel === 'controls', helpVer);
  check('Z2d debug-API contract: __demo.version stays 1.0.0 (option a), __demo.productVersion + state().productVersion = 2.1.0', contract.api === '1.0.0' && apiProductOk && contract.threeSource === 'vendor', contract);
  await snap(page, 'm5-00-title-version');

  // ---- Z3-D · desktop 1280×720: touch layer hidden; settings toggle forces it on/off
  await domClick(page, '#start'); await sleep(700);
  const d0 = await rects(page);
  const d0s = await page.evaluate(() => ({ t: window.__demo.touch.state(), s: window.__demo.state().touch }));
  await page.evaluate(() => window.__demo.setSetting('touchUI', 'on')); await sleep(150);
  const dOn = await page.evaluate(() => window.__demo.touch.state());
  const dOnR = await rects(page);
  await snap(page, 'm5-01-desktop-touch-forced');
  await page.evaluate(() => window.__demo.setSetting('touchUI', 'off')); await sleep(150);
  const dOff = await page.evaluate(() => window.__demo.touch.state());
  await page.evaluate(() => window.__demo.setSetting('touchUI', 'auto')); await sleep(150);
  const dAuto = await page.evaluate(() => window.__demo.touch.state());
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem(window.__demo.settingsKey)).touchUI);
  check('Z3h DESKTOP (pointer: fine, no touch points): AUTO hides the touch layer while driving (display none, no html.is-touch)', d0s.t.capable === false && d0s.s.mode === 'off' && d0.touchUI.display === 'none' && d0s.t.isTouchClass === false, { capable: d0s.t.capable, mode: d0s.s.mode, display: d0.touchUI.display });
  check('Z3g settings 触控显示 AUTO/ON/OFF takes effect live and persists (ON forces the layer on a desktop, OFF hides it, AUTO follows hardware)', dOn.visible && dOn.isTouchClass && dOnR.touchUI.display === 'block' && dOn.mode === 'on' && dOff.visible === false && dOff.mode === 'off' && dAuto.mode === 'off' && stored === 'auto', { on: dOn, off: dOff, auto: dAuto, stored });

  // ---- Z4 · gamepad via in-page mock (no physical pad in headless): real connect path, polling, mapping, disconnect
  await page.evaluate(() => { window.__gp = { calls: 0 }; const orig = navigator.getGamepads && navigator.getGamepads.bind(navigator); if (orig) navigator.getGamepads = function () { window.__gp.calls++; return orig(); }; });
  // teleport only (never __demo.view() here: it pins the debug-API override above the pad)
  await page.evaluate(() => window.__demo.teleport(-300, 505.5, Math.PI / 2)); await sleep(300);
  // the boot scan already ran before this counter existed: from here on, a pad-less page must never touch getGamepads() again
  const g0 = await page.evaluate(() => ({ pad: window.__demo.pad.state(), calls: window.__gp.calls }));
  await sleep(1500);
  const g0b = await page.evaluate(() => ({ polls: window.__demo.pad.state().polls, calls: window.__gp.calls }));
  const connectOk = await page.evaluate(m => window.__demo.pad.mock(m), mk());
  await sleep(250);
  const g1 = await page.evaluate(() => ({ pad: window.__demo.pad.state(), toast: document.getElementById('toast').textContent, toastOn: document.getElementById('toast').classList.contains('on'), ann: window.__demo.announce.state().lastSpoken }));
  await sleep(600);
  const g1b = await page.evaluate(() => window.__demo.pad.state().polls);
  check('Z4f ZERO COST without a pad: pad.active false, 0 polls and 0 navigator.getGamepads() calls over 1.5 s of driving (the only call is the one-time boot scan); connect → toast + polling starts', g0.pad.active === false && g0.pad.polls === 0 && g0.calls === 0 && g0b.polls === 0 && g0b.calls === 0 && connectOk && g1.pad.active && g1b > g1.pad.polls && /手柄已连接/.test(g1.toast) && g1.toastOn && /手柄已连接/.test(g1.ann || ''), { before: { active: g0.pad.active, polls: g0.pad.polls, calls: g0.calls }, after1s: g0b, connected: { active: g1.pad.active, id: g1.pad.id, toast: g1.toast, toastOn: g1.toastOn, ann: g1.ann, pollsAtConnect: g1.pad.polls }, pollsAfter: g1b });
  // LS → steer, RT → throttle
  await page.evaluate(m => window.__demo.pad.update(m), mk([0.8, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 1]));
  const gSteer = await until(async () => { const s = await S(page); return Math.abs(s.pad.steer - 0.77) < 0.06 ? s : null; }, 1500);
  const gSteerRaw = await page.evaluate(() => { const p = window.__demo.pad.state(); return { steerRaw: p.steerRaw, throttleRaw: p.throttleRaw, brakeRaw: p.brakeRaw, deadzone: window.__demo.pad.mapping.deadzone }; });
  const h0 = gSteer.heading, p0 = gSteer.pos;
  await sleep(1500);
  const gDrive = await S(page);
  const gDriveIn = await page.evaluate(() => window.__demo.inputState());
  check('Z4a mock pad: LS X=0.8 → pad.steer≈0.77 (deadzone 0.12) and heading changes on the road; RT=1 → throttle 1, car accelerates', !!gSteer && Math.abs(gSteerRaw.steerRaw - 0.8) < 1e-6 && Math.abs(gDrive.pad.throttle - 1) < 1e-6 && gDrive.speedKmh > 30 && Math.abs(gDrive.heading - h0) > 0.15 && Math.hypot(gDrive.pos.x - p0.x, gDrive.pos.z - p0.z) > 5 && Math.abs(gDriveIn.merged.steer - gDrive.pad.steer) < 1e-3 && gDriveIn.merged.throttle === 1, { steer: gSteer && gSteer.pad.steer, raw: gSteerRaw, throttle: gDrive.pad.throttle, speedKmh: gDrive.speedKmh, headingDelta: +(gDrive.heading - h0).toFixed(3), moved: +Math.hypot(gDrive.pos.x - p0.x, gDrive.pos.z - p0.z).toFixed(1), merged: gDriveIn.merged });
  // LT → brake, RB → handbrake: speed must drop and the car must slide (slip / skid marks)
  await page.evaluate(m => window.__demo.pad.update(m), mk([0.3, 0, 0, 0], [0, 0, 0, 0, 0, 1, 1, 0]));
  const gBrake = await until(async () => { const s = await S(page); return s.speedKmh < gDrive.speedKmh - 10 ? s : null; }, 3000);
  const gBrakeIn = await page.evaluate(() => window.__demo.inputState());
  const gBrakeRaw = await page.evaluate(() => { const p = window.__demo.pad.state(); return { throttleRaw: p.throttleRaw, brakeRaw: p.brakeRaw, hb: p.hb }; });
  await snap(page, 'm5-02-gamepad-drift');
  await page.evaluate(m => window.__demo.pad.update(m), mk());
  await sleep(300);
  check('Z4b LT=1 → throttle −1 (brake/reverse) and RB → handbrake true: speed falls, drift slip / skid marks appear; releasing zeros everything', !!gBrake && Math.abs(gBrake.pad.throttle + 1) < 1e-6 && gBrakeRaw.brakeRaw === 1 && gBrakeRaw.throttleRaw === 0 && gBrake.pad.hb === true && gBrakeIn.merged.handbrake === true && (gBrake.skidMarks > 0 || Math.abs(Math.atan2(gBrake.vel.x, gBrake.vel.z) - gBrake.heading) > 0.15), { speedBefore: gDrive.speedKmh, speedAfter: gBrake && gBrake.speedKmh, throttle: gBrake && gBrake.pad.throttle, raw: gBrakeRaw, hb: gBrake && gBrake.pad.hb, skidMarks: gBrake && gBrake.skidMarks });
  // A → E semantics (tap outside a zone = exit car), Y → camera, LB → radio, Start → pause, B → resume, D-pad + A menu nav
  const modeBefore = (await S(page)).mode, camBefore = (await S(page)).camera, radioBefore = (await S(page)).radio;
  const aDown = await padDown(page, mk([0, 0, 0, 0], [1]), 'a');   // A held
  const gA = aDown ? await until(async () => { const s = await S(page); return s.keys.use && s.pad.use && s.mode !== modeBefore ? s : null; }, 1500) : null;
  const aUp = await padUp(page, 'a');
  const gAup = aUp ? await until(async () => { const s = await S(page); return !s.keys.use && !s.pad.use ? s : null; }, 1500) : null;
  const yOk = await padPress(page, mk([0, 0, 0, 0], [0, 0, 0, 1]), 'y'); // Y
  const camAfter = (await S(page)).camera;
  const lbOk = await padPress(page, mk([0, 0, 0, 0], [0, 0, 0, 0, 1]), 'lb'); // LB
  const radioAfter = (await S(page)).radio;
  check('Z4c A = E semantics (keys.use + pad.use on press, exits the car outside a zone, clears on release); Y toggles camera; LB toggles radio', aDown && aUp && yOk && lbOk && !!gA && gA.mode === 'walk' && !!gAup && camAfter !== camBefore && radioAfter !== radioBefore, { edges: { aDown, aUp, yOk, lbOk }, modeBefore, modeAfterA: gA && gA.mode, cam: [camBefore, camAfter], radio: [radioBefore, radioAfter] });
  // back into the car (walk → enter via API-free path: teleport next to the car then E key), then pause menu with pad
  await page.evaluate(() => { const s = window.__demo.state(); window.__demo.pressKey('e'); }); await sleep(300);
  const modeBack = (await S(page)).mode;
  const startOk = await padPress(page, mk([0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), 'start'); // Start
  await sleep(150);
  const gPaused = await page.evaluate(() => ({ ui: window.__demo.uiState(), active: document.activeElement.id }));
  const dpadOk = await padPress(page, mk([0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), 'navDown'); // D-pad down
  const gNav = await page.evaluate(() => ({ active: document.activeElement.id }));
  const aOk = await padPress(page, mk([0, 0, 0, 0], [1]), 'a'); // A on the focused button (pauseSettings → opens settings)
  await sleep(200);
  const gConfirm = await page.evaluate(() => ({ ui: window.__demo.uiState(), active: document.activeElement.id }));
  const bOk = await padPress(page, mk([0, 0, 0, 0], [0, 1]), 'b'); // B inside settings → back to pause
  await sleep(200);
  const gBack = await page.evaluate(() => window.__demo.uiState());
  const bOk2 = await padPress(page, mk([0, 0, 0, 0], [0, 1]), 'b'); // B on the pause card → resume
  await sleep(200);
  const gResume = await page.evaluate(() => window.__demo.uiState());
  check('Z4d Start pauses (focus lands on Resume); D-pad down moves focus; A confirms (opens Settings); B backs out to pause, then resumes play', modeBack === 'drive' && startOk && dpadOk && aOk && bOk && bOk2 && gPaused.ui.state === 'paused' && gPaused.active === 'pauseResume' && gNav.active === 'pauseSettings' && gConfirm.ui.panel === 'settings' && gBack.state === 'paused' && gBack.panel === 'pause' && gResume.state === 'playing' && gResume.panel === null, { edges: { startOk, dpadOk, aOk, bOk, bOk2 }, modeBack, paused: gPaused, nav: gNav, confirm: gConfirm, back: gBack.state + '/' + gBack.panel, resume: gResume.state + '/' + gResume.panel });
  // A held inside a SUNSET RUN postcard zone = hold-to-capture
  await page.evaluate(() => window.__demo.mission.start()); await sleep(400);
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(400);
  const holdDown = await padDown(page, mk([0, 0, 0, 0], [1]), 'a');
  const gHoldMid = await until(async () => { const q = await page.evaluate(() => window.__demo.mission.status()); return q.holdingE && q.holdProgress > 0.3 ? q : null; }, 2500);
  const gHoldDone = await until(async () => { const q = await page.evaluate(() => window.__demo.mission.status()); return q.postcards === 1 && q.stageIndex === 1 ? q : null; }, 4000);
  const holdUp = await padUp(page, 'a');
  check('Z4e A held in a postcard zone drives the real hold-to-capture ring (holdingE, progress grows) → postcard 1/3 taken, stage advances', holdDown && holdUp && !!gHoldMid && gHoldMid.holdProgress > 0.3 && !!gHoldDone && gHoldDone.stageKind === 'drift', { edges: { holdDown, holdUp }, mid: gHoldMid && { hold: gHoldMid.holdProgress, holdingE: gHoldMid.holdingE }, done: gHoldDone && { postcards: gHoldDone.postcards, stage: gHoldDone.stageId } });
  // disconnect: polling stops (polls flat), state cleared, toast
  await page.evaluate(() => window.__demo.mission.abort()); await sleep(200);
  const disc = await page.evaluate(() => window.__demo.pad.disconnect());
  const gD1 = await page.evaluate(() => ({ ...window.__demo.pad.state(), toast: document.getElementById('toast').textContent }));
  await sleep(800);
  const gD2 = await page.evaluate(() => window.__demo.pad.state());
  await sleep(800);
  const gD3 = await page.evaluate(() => window.__demo.pad.state());
  check('Z4g disconnect → pad.active false, input cleared, toast 手柄已断开, polling STOPS (polls flat over 1.6 s while the game keeps rendering)', disc === true && gD1.active === false && gD1.steer === 0 && gD1.hb === false && gD1.isMock === false && /手柄已断开/.test(gD1.toast) && gD2.polls === gD1.polls && gD3.polls === gD1.polls && gD3.polls > 0, { atDisconnect: gD1.polls, after08: gD2.polls, after16: gD3.polls, toast: gD1.toast });
  // help panel has the gamepad column
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(350);
  const helpPad = await page.evaluate(() => { const dev = document.getElementById('helpDevices'); const txt = dev.textContent; const col = [...dev.querySelectorAll('.manual-group')].find(g => /GAMEPAD/.test(g.textContent)); const r = col && col.getBoundingClientRect(); return { hasPad: !!col && /手柄/.test(col.querySelector('h3').textContent), keys: ['LS', 'RT', 'LT', 'RB', 'A', 'Y', 'X', 'LB', 'B', 'Start', 'D-pad'].filter(k => [...col.querySelectorAll('kbd')].some(n => n.textContent === k)), rows: col.querySelectorAll('.manual-row').length, visible: !!r && r.width > 0 && r.height > 0, kbGroups: document.querySelectorAll('#helpControls .manual-group').length, kbRows: document.querySelectorAll('#helpControls .manual-row').length, touchCol: !!([...dev.querySelectorAll('.manual-group')].find(g => /TOUCH/.test(g.textContent))) }; });
  await page.evaluate(() => document.getElementById('helpDevices').scrollIntoView({ block: 'center' }));
  await snap(page, 'm5-03-help-gamepad-column');
  await page.evaluate(() => window.__demo.pressKey('h')); await sleep(200);
  check('Z4h 操作说明 has a GAMEPAD column (LS/RT/LT/RB/A/Y/X/LB/B/Start/D-pad) next to the TOUCH column, keyboard groups unchanged (3 groups / 17 rows)', helpPad.hasPad && helpPad.keys.length === 11 && helpPad.rows === 10 && helpPad.visible && helpPad.kbGroups === 3 && helpPad.kbRows === 17 && helpPad.touchCol, helpPad);

  // ---- Z5 · accessibility: polite live channel + no per-frame live churn
  await page.evaluate(() => window.__demo.setSetting('touchUI', 'auto'));
  await page.evaluate(() => window.__demo.mission.start()); await sleep(300);
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(400);
  const live0 = await page.evaluate(() => { const n = document.getElementById('srLive'); const probe = {}; for (const id of ['toast', 'missionTracker', 'missionFeed', 'subtitle', 'compass']) { const e = document.getElementById(id); probe[id] = { live: e.getAttribute('aria-live'), role: e.getAttribute('role'), hidden: e.getAttribute('aria-hidden') }; } window.__mut = { live: 0, tracker: 0 }; window.__mo = new MutationObserver(list => { for (const m of list) { if (m.target === n || n.contains(m.target)) window.__mut.live++; } }); window.__mo.observe(n, { childList: true, characterData: true, subtree: true }); window.__mo2 = new MutationObserver(list => { window.__mut.tracker += list.length; }); window.__mo2.observe(document.getElementById('missionTracker'), { childList: true, characterData: true, subtree: true, attributes: true }); return { sr: { role: n.getAttribute('role'), live: n.getAttribute('aria-live'), atomic: n.getAttribute('aria-atomic'), cls: n.className }, probe, ann: window.__demo.announce.state() }; });
  await page.evaluate(() => { window.__demo.setThrottle(0.4); window.__demo.setSteer(0); });
  await sleep(3000);
  await page.evaluate(() => { window.__demo.setThrottle(0); });
  const live1 = await page.evaluate(() => { window.__mo.disconnect(); window.__mo2.disconnect(); return { mut: window.__mut, ann: window.__demo.announce.state() }; });
  check('Z5c ONE polite live region (#srLive role=status aria-live=polite aria-atomic); visual banners (toast/tracker/feed/subtitle) are aria-hidden (no aria-live) — the per-frame tracker churn never reaches a reader', live0.sr.role === 'status' && live0.sr.live === 'polite' && live0.sr.atomic === 'true' && live0.probe.toast.live === null && live0.probe.missionTracker.live === null && live0.probe.missionFeed.live === null && live0.probe.subtitle.live === null && live1.mut.tracker >= 20 && live1.mut.live <= 2 && live1.ann.count - live0.ann.count <= 2, { sr: live0.sr, probe: live0.probe, mutations: live1.mut, announcementsDuring3s: live1.ann.count - live0.ann.count, lastSpoken: live1.ann.lastSpoken });

  // ---- Z5 · fail screen focus trap + labels
  await page.evaluate(() => window.__demo.mission.timeout()); await sleep(700);
  const fail0 = await page.evaluate(() => { const o = document.getElementById('failOverlay'); return { ui: window.__demo.uiState(), role: o.getAttribute('role'), modal: o.getAttribute('aria-modal'), label: o.getAttribute('aria-label'), labelledby: o.getAttribute('aria-labelledby'), heading: document.getElementById('failHeading').textContent.replace(/\s+/g, ' ').trim(), active: document.activeElement.id, inert: [...document.querySelectorAll('body > *')].filter(n => n.inert).map(n => n.id), live: window.__demo.announce.state().lastSpoken, liveLog: window.__demo.announce.state().log }; });
  await page.evaluate(() => document.getElementById('failTitle').focus());
  await domKey(page, 'Tab'); await sleep(80);
  const failTab1 = await page.evaluate(() => document.activeElement.id);
  await domKey(page, 'Tab', 'keydown'); await page.evaluate(() => { const e = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); }); await sleep(80);
  const failTab2 = await page.evaluate(() => document.activeElement.id);
  await page.evaluate(() => document.getElementById('start').focus()); await sleep(80);
  const failGuard = await page.evaluate(() => ({ active: document.activeElement.id, inside: document.getElementById('failOverlay').contains(document.activeElement) }));
  await snap(page, 'm5-04-fail-focus');
  check('Z5a SUNSET LOST card: role=dialog aria-modal, aria-label + aria-labelledby, focus lands on RETRY, Tab wraps last→first, Shift+Tab first→last, focus escaping to #start is pulled back, all other layers inert, failure spoken on the live channel', fail0.ui.state === 'failed' && fail0.role === 'dialog' && fail0.modal === 'true' && /失败/.test(fail0.label || '') && fail0.labelledby === 'failHeading' && fail0.active === 'failRetry' && failTab1 === 'failRetry' && failTab2 === 'failTitle' && failGuard.inside && fail0.inert.includes('startOverlay') && fail0.inert.includes('pauseOverlay') && fail0.liveLog.some(l => /日落失约|太阳/.test(l.text)), { card: fail0, tabFromLast: failTab1, shiftTabFromFirst: failTab2, guard: failGuard });

  // ---- Z5 · full chain → debrief focus trap (real hold-E ×3 + real drift, same technique as the M3 bench)
  await page.evaluate(() => window.__demo.mission.retry()); await sleep(400);
  const holdE = async (label) => { await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(420); await domKey(page, 'KeyE', 'keydown'); const mid = await until(async () => { const q = await page.evaluate(() => window.__demo.mission.status()); return q.holdingE && q.holdProgress > 0.4 ? q : null; }, 2500); const done = await until(async () => { const q = await page.evaluate(() => window.__demo.mission.status()); return q.postcards > (mid ? mid.postcards : 0) ? q : null; }, 3500); await domKey(page, 'KeyE', 'keyup'); return { mid: !!mid, done }; };   // held through the full 2.2 s ring (release would reset it)
  const pc1 = await holdE('pc1');
  await sleep(300);
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(350);
  await page.evaluate(() => { window.__demo.setThrottle(1); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  await until(async () => { const q = await page.evaluate(() => window.__demo.mission.status()); return q.speedKmh > 55 ? q : null; }, 4000, 150);
  await page.evaluate(() => { window.__demo.setSteer(1); window.__demo.setHandbrake(true); window.__demo.setThrottle(1); });
  const driftDone = await until(async () => { const q = await page.evaluate(() => window.__demo.mission.status()); return q.stageIndex >= 2 ? q : null; }, 6000, 40);
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  await sleep(400);
  const pc3 = await holdE('pc3');
  const pc4 = await holdE('pc4');
  const debrief = await until(async () => { const q = await page.evaluate(() => window.__demo.mission.status()); return q.status === 'debrief' ? q : null; }, 6000, 120);
  const deb0 = await page.evaluate(() => { const o = document.getElementById('debriefOverlay'); return { role: o.getAttribute('role'), modal: o.getAttribute('aria-modal'), label: o.getAttribute('aria-label'), labelledby: o.getAttribute('aria-labelledby'), active: document.activeElement.id, inert: [...document.querySelectorAll('body > *')].filter(n => n.inert).map(n => n.id), live: window.__demo.announce.state().lastSpoken, liveLog: window.__demo.announce.state().log }; });
  await page.evaluate(() => document.getElementById('debriefTitle').focus());
  await domKey(page, 'Tab'); await sleep(80);
  const debTab1 = await page.evaluate(() => document.activeElement.id);
  await page.evaluate(() => document.getElementById('start').focus()); await sleep(80);
  const debGuard = await page.evaluate(() => ({ active: document.activeElement.id, inside: document.getElementById('debriefOverlay').contains(document.activeElement) }));
  await snap(page, 'm5-05-debrief-focus');
  check('Z5b SUNSET DELIVERED debrief (real 4-stage chain): role=dialog aria-modal, aria-label + aria-labelledby, focus on REDEPLOY, Tab wraps last→first, escaped focus pulled back, other layers inert', pc1.done && !!driftDone && pc3.done && pc4.done && !!debrief && debrief.postcards === 3 && deb0.role === 'dialog' && deb0.modal === 'true' && /结算/.test(deb0.label || '') && deb0.labelledby === 'debriefHeading' && deb0.active === 'debriefRedeploy' && debTab1 === 'debriefRedeploy' && debGuard.inside && deb0.inert.includes('startOverlay'), { postcards: [pc1.done, pc3.done, pc4.done], drift: driftDone && driftDone.driftScore, card: deb0, tabFromLast: debTab1, guard: debGuard });

  // ---- Z5 · reduced motion covers the new touch animations (desktop, touch layer forced on)
  await page.evaluate(() => window.__demo.mission.toTitle()); await sleep(300);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); await sleep(300);
  const rm = await page.evaluate(() => { const s = window.__demo.state(); return { reducedMotion: s.reducedMotion, matches: matchMedia('(prefers-reduced-motion: reduce)').matches }; });
  await page.evaluate(() => window.__demo.setSetting('touchUI', 'on')); await domClick(page, '#start'); await sleep(500);
  await page.evaluate(() => { const z = document.getElementById('stickZone'); const t = new Touch({ identifier: 1, target: z, clientX: 200, clientY: 600 }); z.dispatchEvent(new TouchEvent('touchstart', { cancelable: true, bubbles: true, touches: [t], targetTouches: [t], changedTouches: [t] })); });
  await sleep(200);
  const rmStyles = await page.evaluate(() => { const cs = n => getComputedStyle(document.getElementById(n)); return { stickAnim: cs('stick').animationName, stickDur: cs('stick').animationDuration, hbTrans: cs('tHb').transitionDuration, camTrans: cs('tCam').transitionDuration, missionCard: cs('missionCard').animationName, stickOpacity: cs('stick').opacity }; });
  await page.evaluate(() => { const z = document.getElementById('stickZone'); const t = new Touch({ identifier: 1, target: z, clientX: 200, clientY: 600 }); z.dispatchEvent(new TouchEvent('touchend', { cancelable: true, bubbles: true, touches: [], targetTouches: [], changedTouches: [t] })); });
  await page.emulateMediaFeatures([]); await sleep(200);
  await page.evaluate(() => window.__demo.setSetting('touchUI', 'auto'));
  check('Z5d prefers-reduced-motion: runtime flag on; new stick/joystick/button animations & transitions collapse (animation none / 0s) while the stick still appears', rm.reducedMotion && rm.matches && rmStyles.stickAnim === 'none' && rmStyles.hbTrans === '0s' && rmStyles.camTrans === '0s' && rmStyles.missionCard === 'none' && rmStyles.stickOpacity === '1', { ...rm, ...rmStyles });

  // ---- Z3 · touch on a 390×844 emulated phone (hasTouch → pointer: coarse)
  mobile = await newPage(ctx.browser);
  await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await mobile.goto(URL, { waitUntil: 'load', timeout: 60000 });
  const mReady = await ready(mobile);
  const mTitle = await rects(mobile);
  const mTitleS = await mobile.evaluate(() => ({ t: window.__demo.touch.state(), start: document.getElementById('start').getBoundingClientRect().toJSON() }));
  await sleep(1300);   // let the boot veil finish and the title rise-in animations settle before the evidence shot
  await snap(mobile, 'm5-06-touch-title');
  await domClick(mobile, '#start'); await sleep(700);
  const mPlay = await rects(mobile);
  const mPlayS = await mobile.evaluate(() => ({ t: window.__demo.touch.state(), ui: window.__demo.uiState(), pointerLock: !!document.pointerLockElement }));
  check('Z3a 390×844 touch device: AUTO shows the touch layer while driving (hidden on the title), html.is-touch, no pointer lock requested, NO horizontal overflow on title or play', mReady && mTitleS.t.capable && mTitleS.t.mode === 'on' && mTitleS.t.visible === false && mPlayS.t.visible && mPlayS.ui.state === 'playing' && mPlayS.pointerLock === false && mPlay.touchUI.display === 'block' && mTitle.scrollWidth === 390 && mPlay.scrollWidth === 390 && mTitle.innerWidth === 390, { capable: mTitleS.t.capable, titleVisible: mTitleS.t.visible, playVisible: mPlayS.t.visible, scrollWidth: [mTitle.scrollWidth, mPlay.scrollWidth], display: mPlay.touchUI.display });
  const btns = ['tHb', 'tUse', 'tCam', 'tPause'];
  const small = btns.filter(b => mPlay[b].w < 44 || mPlay[b].h < 44);
  const labels = await mobile.evaluate(() => [...document.querySelectorAll('#touchUI .tbtn')].map(b => ({ id: b.id, label: b.getAttribute('aria-label'), minW: getComputedStyle(b).minWidth })));
  check('Z3b/Z5e touch buttons ≥44×44 CSS px hit areas with accessible names (HB 92 · E 74 · CAM 62 · Pause 48)', small.length === 0 && labels.every(l => l.label && l.label.length > 1), { rects: btns.map(b => ({ id: b, w: mPlay[b].w, h: mPlay[b].h })), labels });
  // HUD yields the thumb zones
  const thumbL = { x: 0, y: 640, w: 195, h: 204, display: 'block' }, thumbR = { x: 195, y: 640, w: 195, h: 204, display: 'block' };
  const hudIds = ['speedbox', 'hints', 'mapFrame', 'modebar', 'compass', 'subtitle', 'missionTracker', 'missionFeed'];
  const hit = hudIds.filter(id => inter(mPlay[id], thumbL) || inter(mPlay[id], thumbR) || btns.some(b => inter(mPlay[id], mPlay[b])));
  check('Z3c HUD 让位 on 390×844: speedometer / map / mode chips / compass / subtitle / tracker / feed stay out of both thumb zones and off every button; keyboard hints hidden', hit.length === 0 && mPlay.hints.display === 'none' && mPlay.speedbox.y < 640, { collisions: hit, speedbox: mPlay.speedbox, hintsDisplay: mPlay.hints.display, subtitleBottom: mPlay.subtitle && +(mPlay.subtitle.y + mPlay.subtitle.h).toFixed(0) });
  // stick → forward + steer
  await mobile.evaluate(() => { window.__demo.teleport(-300, 505.5, Math.PI / 2); }); await sleep(300);
  const t0 = await S(mobile);
  await touch(mobile, 'touchstart', 'stickZone', 90, 720); await sleep(60);
  await touch(mobile, 'touchmove', 'stickZone', 90, 676); await sleep(60);
  const tStick = await S(mobile);
  await sleep(1500);
  const t1 = await S(mobile);
  const stickMid = await mobile.evaluate(() => ({ stickOn: document.getElementById('stick').classList.contains('on'), left: document.getElementById('stick').style.left, top: document.getElementById('stick').style.top, knob: document.getElementById('stickKnob').style.transform }));
  await touch(mobile, 'touchmove', 'stickZone', 134, 676); await sleep(60);
  const tSteer = await S(mobile);
  await sleep(1100);
  const t2 = await S(mobile);
  await snap(mobile, 'm5-07-touch-drive-stick');
  const moved = Math.hypot(t1.pos.x - t0.pos.x, t1.pos.z - t0.pos.z);
  const dh = Math.abs(((t2.heading - t1.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  // 44 px of the 46 px stick radius = raw 0.956 → deadzone response (0.956−0.14)/0.86 ≈ 0.949; diagonal 44px is clamped to the
  // radius (32.5 px per axis → raw 0.707 → ≈0.659)
  check('Z3d dynamic stick (synthetic TouchEvent on the left half): spawns at the touch point, push up → throttle≈0.95 and the car moves forward ≥3 m; push up-right → steer≈0.66 and heading changes ≥0.1 rad', tStick.touch.active && Math.abs(tStick.touch.throttle - 0.949) < 0.03 && Math.abs(tStick.touch.steer) < 0.02 && t1.speedKmh > 15 && moved > 3 && Math.abs(tSteer.touch.steer - 0.659) < 0.04 && dh >= 0.1 && stickMid.stickOn && stickMid.left === '90px' && stickMid.top === '720px', { throttle: tStick.touch.throttle, speedKmh: t1.speedKmh, moved: +moved.toFixed(1), steer: tSteer.touch.steer, headingDelta: +dh.toFixed(3), stick: stickMid });
  // right-half drag → look yaw / pitch
  const y0 = t2.lookYaw, lp0 = t2.lookPitch;
  await touch(mobile, 'touchstart', 'lookZone', 300, 420, 2); await touch(mobile, 'touchmove', 'lookZone', 345, 405, 2); await sleep(120);
  const tLook = await S(mobile);
  await touch(mobile, 'touchend', 'lookZone', 345, 405, 2);
  check('Z3e right-half drag (second finger id) → look yaw changes by −dx·k (≈−0.19) and pitch by +dy·k', Math.abs((tLook.lookYaw - y0) - (-45 * 0.0042)) < 0.03 && Math.abs((tLook.lookPitch - lp0) - (15 * 0.0042)) < 0.03 && tLook.touch.active, { yaw: [y0, tLook.lookYaw], pitch: [lp0, tLook.lookPitch] });
  // HB → drift
  await touch(mobile, 'touchend', 'stickZone', 134, 676); await sleep(100);
  await mobile.evaluate(() => window.__demo.teleport(-300, 505.5, Math.PI / 2)); await sleep(250);
  await touch(mobile, 'touchstart', 'stickZone', 90, 720); await touch(mobile, 'touchmove', 'stickZone', 90, 676); await sleep(2000);
  const hBefore = (await S(mobile)).heading;
  await touch(mobile, 'touchmove', 'stickZone', 134, 676); await sleep(60);
  await touch(mobile, 'touchstart', 'tHb', 326, 776); await sleep(60);
  const hb0 = await mobile.evaluate(() => ({ hb: window.__demo.state().touch.hb, merged: window.__demo.inputState().merged.handbrake, on: document.getElementById('tHb').classList.contains('on') }));
  await sleep(900);
  const hb1 = await S(mobile);
  const slip = Math.abs(Math.atan2(hb1.vel.x, hb1.vel.z) - hb1.heading);
  await snap(mobile, 'm5-08-touch-handbrake');
  await touch(mobile, 'touchend', 'tHb', 326, 776); await sleep(120);
  const hb2 = await mobile.evaluate(() => window.__demo.inputState().merged.handbrake);
  await touch(mobile, 'touchend', 'stickZone', 134, 676); await sleep(200);
  check('Z3f HB button held (touchstart) → handbrake true (merged input) and the car drifts (slip ≥0.15 rad / skid marks); touchend releases it', hb0.hb && hb0.merged && hb0.on && (slip >= 0.15 || hb1.skidMarks > 0) && hb1.speedKmh > 30 && hb2 === false, { hb0, speedKmh: hb1.speedKmh, slip: +slip.toFixed(3), skidMarks: hb1.skidMarks, afterRelease: hb2 });
  // E long press → real postcard
  await mobile.evaluate(() => window.__demo.mission.start()); await sleep(400);
  await mobile.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(400);
  const useLabel = await mobile.evaluate(() => document.getElementById('tUseLabel').textContent);
  await touch(mobile, 'touchstart', 'tUse', 231, 763); await sleep(60);
  const holdMid = await until(async () => { const q = await mobile.evaluate(() => window.__demo.mission.status()); return q.holdingE && q.holdProgress > 0.35 ? q : null; }, 2500);
  await snap(mobile, 'm5-09-touch-postcard-hold');
  const holdDone = await until(async () => { const q = await mobile.evaluate(() => window.__demo.mission.status()); return q.postcards === 1 && q.stageIndex === 1 ? q : null; }, 4000);
  await touch(mobile, 'touchend', 'tUse', 231, 763); await sleep(150);
  const useAfter = await mobile.evaluate(() => ({ use: window.__demo.state().touch.use, keysUse: window.__demo.state().keys.use }));
  check('Z3g E button long press in a SUNSET RUN zone = real hold-to-capture: holdingE true, ring progress grows, postcard 1/3 taken, stage advances; release clears keys.use', useLabel === '拍照' && !!holdMid && holdMid.holdProgress > 0.35 && !!holdDone && holdDone.stageKind === 'drift' && useAfter.use === false && useAfter.keysUse === false, { label: useLabel, mid: holdMid && +holdMid.holdProgress.toFixed(2), done: holdDone && { postcards: holdDone.postcards, stage: holdDone.stageId }, afterRelease: useAfter });
  // CAM + Pause buttons, keyboard coexistence
  const cam0 = (await S(mobile)).camera;
  await touch(mobile, 'touchstart', 'tCam', 323, 683); await touch(mobile, 'touchend', 'tCam', 323, 683); await sleep(200);
  const cam1 = (await S(mobile)).camera;
  await touch(mobile, 'touchstart', 'tPause', 356, 100); await touch(mobile, 'touchend', 'tPause', 356, 100); await sleep(250);
  const mPaused = await mobile.evaluate(() => ({ ui: window.__demo.uiState(), active: document.activeElement.id, touchDisplay: getComputedStyle(document.getElementById('touchUI')).display, rect: document.getElementById('pauseResume').getBoundingClientRect().toJSON() }));
  await snap(mobile, 'm5-10-touch-pause');
  await mobile.evaluate(() => document.getElementById('pauseResume').click()); await sleep(400);
  const mResumed = await mobile.evaluate(() => window.__demo.uiState());
  await mobile.evaluate(() => window.__demo.mission.abort()); await sleep(200);
  await mobile.evaluate(() => window.__demo.teleport(-300, 505.5, Math.PI / 2)); await sleep(300);
  const k0 = await S(mobile);
  await domKey(mobile, 'KeyW', 'keydown'); await sleep(120);
  const kIn = await mobile.evaluate(() => window.__demo.inputState());
  await sleep(1200);
  await domKey(mobile, 'KeyW', 'keyup');
  const k1 = await S(mobile);
  check('Z3i CAM button toggles the camera; Ⅱ button pauses (focus on Resume, touch layer hidden while paused) and Resume returns to play', cam1 !== cam0 && mPaused.ui.state === 'paused' && mPaused.ui.panel === 'pause' && mPaused.active === 'pauseResume' && mPaused.touchDisplay === 'none' && mPaused.rect.height >= 44 && mResumed.state === 'playing', { camera: [cam0, cam1], paused: mPaused, resumed: mResumed });
  check('Z3j keyboard still drives alongside the touch layer (KeyW → merged throttle 1, car moves)', kIn.keys.fwd === true && kIn.merged.throttle === 1 && k1.speedKmh > k0.speedKmh + 5, { keys: kIn.keys, merged: kIn.merged, speed: [k0.speedKmh, k1.speedKmh] });
  // landscape sanity + overflow
  await mobile.setViewport({ width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(500);
  const mL = await rects(mobile);
  await touch(mobile, 'touchstart', 'stickZone', 160, 300); await touch(mobile, 'touchmove', 'stickZone', 160, 260); await sleep(400);
  await snap(mobile, 'm5-11-touch-landscape');
  await touch(mobile, 'touchend', 'stickZone', 160, 260);
  check('Z3k 844×390 landscape: no overflow, buttons ≥44px and inside the viewport', mL.scrollWidth === 844 && mL.innerHeight === 390 && btns.every(b => mL[b].w >= 44 && mL[b].h >= 44 && mL[b].x >= 0 && mL[b].x + mL[b].w <= 844 && mL[b].y >= 0 && mL[b].y + mL[b].h <= 390), { scrollWidth: mL.scrollWidth, btns: btns.map(b => mL[b]) });
  // settings on the phone: OFF hides the layer even on touch hardware, AUTO restores it
  await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(400);
  await mobile.evaluate(() => window.__demo.setSetting('touchUI', 'off')); await sleep(200);
  const mOff = await mobile.evaluate(() => ({ ...window.__demo.touch.state(), stored: JSON.parse(localStorage.getItem(window.__demo.settingsKey)).touchUI }));
  await mobile.evaluate(() => window.__demo.setSetting('touchUI', 'auto')); await sleep(200);
  const mAuto = await mobile.evaluate(() => window.__demo.touch.state());
  check('Z3l settings 触控显示 on the phone: OFF hides the layer on real touch hardware (persisted), AUTO shows it again', mOff.visible === false && mOff.mode === 'off' && mOff.stored === 'off' && mAuto.visible && mAuto.mode === 'on', { off: mOff, auto: mAuto });
  const mErrors = await mobile.evaluate(() => window.__demo.errors.slice());
  const mLogs = mobile.logs.filter(l => /\[pageerror\]|\[console\.error\]/.test(l));
  check('Z6-m touch page: zero __demo.errors / pageerror / console.error across the whole phone session', mErrors.length === 0 && mLogs.length === 0, { errors: mErrors, logs: mLogs });
  await mobile.close(); mobile = null;
  const dErrors = await page.evaluate(() => window.__demo.errors.slice());
  const dLogs = page.logs.filter(l => /\[pageerror\]|\[console\.error\]/.test(l));
  check('Z6-d desktop page: zero __demo.errors / pageerror / console.error across version / gamepad / a11y / reduced-motion sessions', dErrors.length === 0 && dLogs.length === 0, { errors: dErrors, logs: dLogs });
} catch (e) {
  check('harness', 'harness completed without exceptions', false, e.stack || e.message);
} finally {
  if (mobile) { try { await mobile.close(); } catch (_) {} }
  if (ctx) await stopChrome(ctx);
}
const passed = results.filter(r => r.pass).length, failed = results.filter(r => !r.pass);
writeFileSync('m5-evidence/m5-verify-report.json', JSON.stringify({ generatedAt: new Date().toISOString(), summary: { total: results.length, passed, failed: failed.length, allPass: failed.length === 0 }, results, ev }, null, 2));
console.log(`\n${passed}/${results.length} passed → m5-evidence/m5-verify-report.json`);
process.exit(failed.length ? 1 : 0);
