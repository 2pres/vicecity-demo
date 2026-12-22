// =====================================================================================
//  v3-M6 路 narrow-viewport HUD acceptance (R3): at every tested viewport width 鈥?portrait AND landscape,
//  desktop (pointer: fine 鈫?touch layer hidden) AND touch (touch layer ON) 鈥?the bounding boxes of every
//  visible HUD element must not intersect. Scenarios: free drive with the district toast, SUNSET RUN with the
//  transient stage card, and SUNSET RUN steady state (tracker / feed / subtitle / hold prompt) plus a notice toast.
//  Also re-asserts the M5 rule that the HUD stays out of the thumb zones and off the touch buttons.
//  Usage: node --import ./m6_preload.mjs m6_hud.mjs   (headless-shell, software tier 鈥?layout is GPU-independent)
//  Evidence: m6-evidence/hud-*.png + m6-evidence/m6-hud-report.json
// =====================================================================================
import { startChrome, stopChrome, newPage, shot, sleep, domClick } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const PORT = Number(process.argv[2] || 9341);
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
mkdirSync('m6-evidence', { recursive: true });
const results = [], evidence = [];
const record = (id, pass, detail) => { results.push({ id, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };

// Required by R3 (390/677/711/844/1280 + portrait/landscape representatives) plus a sweep around the breakpoints.
const VIEWPORTS = [
  { w: 390, h: 844 }, { w: 677, h: 840 }, { w: 711, h: 890 }, { w: 844, h: 390 }, { w: 1280, h: 720 },
  { w: 390, h: 700 }, { w: 390, h: 500 }, { w: 640, h: 360 }, { w: 768, h: 1024 }, { w: 844, h: 600 }, { w: 900, h: 600 }, { w: 960, h: 540 }, { w: 1024, h: 768 }, { w: 1366, h: 768 }
];
const HUD_IDS = ['mapFrame', 'modebar', 'compass', 'missionTracker', 'missionFeed', 'speedbox', 'hints', 'toast', 'subtitle', 'interactPrompt', 'missionCard', 'tHb', 'tUse', 'tCam', 'tPause'];
// iteration helper: M6_ONLY=touch:1280x720,844x390  /  M6_ONLY=desktop:390x844
const ONLY = process.env.M6_ONLY ? new Set(process.env.M6_ONLY.split(';').map(s => s.trim())) : null;
// R3 names these five (portrait + landscape representatives); the rest of the sweep is reported as advisory (R3x-).
const REQUIRED = [[390, 844], [677, 840], [711, 890], [844, 390], [1280, 720]];
const id = (kind, v, touchMode) => `${kind}${REQUIRED.some(r => r[0] === v.w && r[1] === v.h) ? '' : 'x'}-${v.w}x${v.h}-${touchMode ? 'touch' : 'desktop'}`;

const collect = page => page.evaluate(ids => {
  const vw = innerWidth, vh = innerHeight;
  const touchOn = getComputedStyle(document.getElementById('touchUI')).display !== 'none';
  const r = id => {
    const n = document.getElementById(id); if (!n) return null;
    const cs = getComputedStyle(n), b = n.getBoundingClientRect();
    const opacity = parseFloat(cs.opacity);
    const visible = b.width > 0.5 && b.height > 0.5 && cs.display !== 'none' && cs.visibility !== 'hidden' && opacity > 0.05 && b.right > 0 && b.left < vw && b.bottom > 0 && b.top < vh;
    return { id, x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), r: +b.right.toFixed(1), b: +b.bottom.toFixed(1), visible, opacity, text: (n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) };
  };
  const rects = {}; for (const id of ids) { const o = r(id); if (o && (!['tHb', 'tUse', 'tCam', 'tPause'].includes(id) || touchOn)) rects[id] = o; }
  const inter = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.y, b.y));
  const vis = Object.values(rects).filter(o => o.visible);
  const overlaps = [];
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) { const a = vis[i], b = vis[j], area = inter(a, b); if (area > 1) overlaps.push({ a: a.id, b: b.id, area: +area.toFixed(0), ra: [a.x, a.y, a.w, a.h], rb: [b.x, b.y, b.w, b.h] }); }
  // thumb zones (M5): bottom 204 px (or 26 % of the height when that is smaller), left / right halves; touch buttons as hard exclusions
  const th = Math.min(204, Math.round(vh * 0.26)), thumbL = { x: 0, y: vh - th, r: vw / 2, b: vh }, thumbR = { x: vw / 2, y: vh - th, r: vw, b: vh };
  const btns = ['tHb', 'tUse', 'tCam', 'tPause'].map(id => rects[id]).filter(o => o && o.visible);
  const hudOnly = vis.filter(o => !btns.includes(o));
  // M5's thumb-band rule is the portrait phone layout (Z3c); landscape keeps the bottom centre for the subtitle between the
  // stick zone and the button cluster, so only the button hits are asserted there (M5 Z3k).
  const intrusions = hudOnly.filter(o => touchOn && vh > vw && (inter(o, thumbL) > 1 || inter(o, thumbR) > 1)).map(o => o.id);
  const btnHits = hudOnly.filter(o => btns.some(b => inter(o, b) > 1)).map(o => o.id);
  const overflow = { x: document.documentElement.scrollWidth > vw, scrollWidth: document.documentElement.scrollWidth };
  const offscreen = vis.filter(o => o.x < -0.5 || o.y < -0.5 || o.r > vw + 0.5 || o.b > vh + 0.5).map(o => o.id);
  return { vw, vh, touchOn, visible: vis.map(o => o.id), overlaps, intrusions, btnHits, overflow, offscreen, rects };
}, HUD_IDS);

const baseOk = s => s.overlaps.length === 0 && s.intrusions.length === 0 && s.btnHits.length === 0 && !s.overflow.x && s.offscreen.length === 0;
const short = s => ({ visible: s.visible, overlaps: s.overlaps, intrusions: s.intrusions, btnHits: s.btnHits, overflow: s.overflow, offscreen: s.offscreen,
  rects: [...new Set([...s.intrusions, ...s.btnHits, ...s.offscreen, ...s.overlaps.flatMap(o => [o.a, o.b]), ...(s.vh < 760 ? ['subtitle', 'interactPrompt', 'speedbox', 'missionTracker'] : [])])].map(id => s.rects[id] && [id, s.rects[id].x, s.rects[id].y, s.rects[id].r, s.rects[id].b]) });

const ctx = await startChrome({ headless: true, port: PORT, profile: 'm6-hud' });
const T0 = Date.now();
let pageErrors = [], consoleErrors = [];
try {
  for (const touchMode of [false, true]) {
    if (ONLY && ![...ONLY].some(s => s.startsWith(touchMode ? 'touch:' : 'desktop:'))) continue;
    const page = await newPage(ctx.browser);
    if (touchMode) await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 90000 });
    // Layout-only bench: never take the pointer lock (a released lock auto-pauses the game) and skip the CSS entrance
    // animations (SwiftShader frames are long, so a 0.28 s fade may still read as opacity 0 at snapshot time).
    await page.evaluate(() => { Element.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.addStyleTag({ content: '#hudTop *,#hudTop{animation:none!important;transition:none!important} #toast.on,#missionTracker.on,#subtitle.on,#interactPrompt.on,#missionCard.on,#compass{opacity:1!important;transform:none!important}' });
    await domClick(page, '#start'); await sleep(1200);
    for (const v of VIEWPORTS) {
      if (ONLY && !ONLY.has(`${touchMode ? 'touch' : 'desktop'}:${v.w}x${v.h}`)) continue;
      const tag = `${v.w}x${v.h}-${touchMode ? 'touch' : 'desktop'}`;
      await page.setViewport(touchMode ? { width: v.w, height: v.h, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: v.w, height: v.h, deviceScaleFactor: 1 });
      await page.evaluate(on => window.__demo.touch.setSetting(on ? 'on' : 'auto'), touchMode);
      await sleep(450);
      // ---- scenario 1: free drive + district toast
      await page.evaluate(() => { window.__demo.view('beach'); }); await sleep(900);
      const s1 = await collect(page);
      const p1 = `m6-evidence/hud-${tag}-free.png`; await shot(page, p1); evidence.push(p1);
      const s1ok = baseOk(s1) && s1.visible.includes('toast') && s1.visible.includes('compass') && s1.visible.includes('mapFrame') && s1.visible.includes('modebar') && s1.visible.includes('speedbox') && (touchMode ? s1.touchOn && !s1.visible.includes('hints') : !s1.touchOn && (v.h <= 560 || s1.visible.includes('hints')));
      record(id('R3-free-', v, touchMode), s1ok, short(s1));
      // ---- scenario 2: SUNSET RUN 鈥?the transient stage card
      await page.evaluate(() => { window.__demo.view('beach'); window.__demo.mission.start(); }); await sleep(350);
      const s2a = await collect(page);
      const p2 = `m6-evidence/hud-${tag}-mission-card.png`; await shot(page, p2); evidence.push(p2);
      const s2aok = baseOk(s2a) && s2a.visible.includes('missionCard') && s2a.visible.includes('missionTracker');
      record(id('R3-missionCard-', v, touchMode), s2aok, short(s2a));
      // ---- scenario 3: SUNSET RUN steady state 鈥?in the postcard zone (hold prompt), card gone, subtitle up, a notice toast from a pad connect
      await page.evaluate(() => { window.__demo.mission.teleportToObjective(); }); await sleep(2600);
      await page.evaluate(() => { window.__demo.pad.mock({ id: 'Layout Probe Pad' }); }); await sleep(500);
      const s2 = await collect(page);
      const p3 = `m6-evidence/hud-${tag}-mission.png`; await shot(page, p3); evidence.push(p3);
      await page.evaluate(() => window.__demo.pad.disconnect());
      const feedN = await page.evaluate(() => document.querySelectorAll('#missionFeed .feed-item').length);
      const s2ok = baseOk(s2) && s2.visible.includes('missionTracker') && s2.visible.includes('compass') && s2.visible.includes('toast') && !s2.visible.includes('missionCard') && (v.w >= 640 ? s2.visible.includes('interactPrompt') : true);
      record(id('R3-mission-', v, touchMode), s2ok, { ...short(s2), feedItems: feedN });
      await page.evaluate(() => window.__demo.mission.abort()); await sleep(300);
    }
    pageErrors.push(...await page.evaluate(() => window.__demo.errors.slice()));
    consoleErrors.push(...page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]')));
    await page.close();
  }
  record('R3-errors', pageErrors.length === 0 && consoleErrors.length === 0, { errors: pageErrors, console: consoleErrors });
} catch (e) {
  record('harness', false, e.stack || e.message);
} finally {
  await stopChrome(ctx);
}
const hard = results.filter(r => !r.id.includes('-x-')), advisory = results.filter(r => r.id.includes('-x-'));
const passed = hard.filter(r => r.pass).length, failed = hard.filter(r => !r.pass);
const advisoryFailed = advisory.filter(r => !r.pass);
writeFileSync('m6-evidence/m6-hud-report.json', JSON.stringify({ generatedAt: new Date().toISOString(), durationMs: Date.now() - T0, summary: { required: hard.length, passed, failed: failed.length, allPass: failed.length === 0, advisory: advisory.length, advisoryFailed: advisoryFailed.map(r => r.id) }, results, evidence }, null, 2));
console.log(`\n${passed}/${hard.length} required passed (${advisoryFailed.length}/${advisory.length} advisory failed) 鈫?m6-evidence/m6-hud-report.json`);
process.exit(failed.length ? 1 : 0);

