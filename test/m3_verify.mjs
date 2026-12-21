// v2-M3 acceptance bench: SUNSET RUN mission chain (title entry -> 4 stages -> rated debrief), compass tape,
// objective tracker / world marker / edge indicator, hold-E postcard ring (cancel + complete), real drift scoring,
// timeout -> SUNSET LOST -> clean retry, pause freeze, typewriter narration, rating recomputation, best persistence.
// Bench rules: headless-shell only (lib.mjs startChrome, gpu:true = d3d11), in-page DOM input only, lib shot() only.
// Usage (from vicecity/test): node m3_verify.mjs [--soft]
import { startChrome, stopChrome, newPage, shot, sleep, domClick, domKey, analyzePng } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const GPU = !args.soft;
const PORT = Number(args.port || (GPU ? 9371 : 9372));
const PROFILE = args.profile || (GPU ? 'm3-verify-gpu' : 'm3-verify-soft');
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
const DIR = 'm3-evidence'; mkdirSync(DIR, { recursive: true });
const MKEY = 'vicecity.sunset.mission.v1';
const checks = {}; const ev = { startedAt: new Date().toISOString(), gpu: GPU, port: PORT, profile: PROFILE, shots: [], samples: {} };
const wrap = d => ((d + 540) % 360) - 180;
function check(name, pass, detail) { checks[name] = { pass: !!pass, detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${JSON.stringify(detail)}`); }
async function snap(p, name) { const path = `${DIR}/${name}.png`; const buf = await shot(p, path); let a = null; try { a = await analyzePng(p, buf); } catch (_) {} ev.shots.push({ path, mean: a && a.mean, nonBlackRatio: a && a.nonBlackRatio }); return { path, ...(a || {}) }; }
async function until(fn, timeout = 5000, interval = 70) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(interval); } }
const S = p => p.evaluate(() => window.__demo.state());
const M = p => p.evaluate(() => window.__demo.mission.status());
const C = p => p.evaluate(() => window.__demo.compass());
let ctx, page; let chainHistory = null, chainResult = null, chainSubtitle = null;
try {
  ctx = await startChrome({ headless: true, gpu: GPU, profile: PROFILE, port: PORT });
  page = await newPage(ctx.browser);
  await page.evaluateOnNewDocument(() => { try { if (!sessionStorage.getItem('__m3_verify_boot')) { sessionStorage.setItem('__m3_verify_boot', '1'); localStorage.removeItem('vicecity.sunset.mission.v1'); } } catch (_) {} });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 45000 });
  await sleep(700);

  // ================= X1a title entry + mission start =================
  const titleInfo = await page.evaluate(() => {
    const b = document.getElementById('btnTitleMission'), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    return { ui: window.__demo.uiState(), text: b.textContent.replace(/\s+/g, ' ').trim(), rect: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }, visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none', best: document.getElementById('missionBest').textContent, version: window.__demo.version, startText: document.getElementById('start').textContent.replace(/\s+/g, ' ').trim() };
  });
  await snap(page, 'm3-00-title');
  check('X1a title offers SUNSET RUN entry (Deploy untouched)', titleInfo.ui.state === 'title' && titleInfo.visible && titleInfo.rect.h >= 44 && /SUNSET RUN/.test(titleInfo.text) && titleInfo.version === '1.0.0' && titleInfo.best === 'BEST —', titleInfo);

  await domClick(page, '#btnTitleMission');
  await sleep(650);
  const m0 = await M(page); const s0 = await S(page);
  const dom0 = await page.evaluate(() => ({
    tracker: document.getElementById('missionTracker').className, title: document.getElementById('mtTitle').textContent, counter: document.getElementById('mtCounter').textContent, pips: document.getElementById('mtPips').textContent, stage: document.getElementById('mtStage').textContent, timer: document.getElementById('mtTimer').textContent, dist: document.getElementById('mtDist').textContent, mode: document.getElementById('mtMode').textContent,
    marker: document.getElementById('worldMarker').className, card: document.getElementById('missionCard').className, subSpeaker: document.getElementById('subSpeaker').textContent, subText: document.getElementById('subText').textContent, subClass: document.getElementById('subtitle').className,
    compassOff: document.getElementById('compass').classList.contains('off'), compassText: document.getElementById('compassBearing').textContent
  }));
  ev.start = { mission: m0, dom: dom0, stateUi: s0.ui };
  const shotStart = await snap(page, 'm3-01-mission-start');
  check('X1a click SUNSET RUN enters mission stage 1', m0.status === 'running' && m0.stageIndex === 0 && m0.stageId === 'postcard-beach' && m0.stageCount === 4 && m0.postcardsTotal === 3 && s0.ui === 'playing' && m0.timeLimit === 75 && m0.timeLeft > 70 && m0.timeLeft <= 75, { status: m0.status, stage: m0.stageIndex, id: m0.stageId, timeLeft: m0.timeLeft, ui: s0.ui });
  check('X1b stage 1 objective sentence + counter + distance + world marker visible', dom0.tracker.includes('on') && /明信片/.test(dom0.title) && dom0.counter === '明信片 0/3' && dom0.pips === '□□□' && dom0.stage === 'STAGE 01 / 04' && /\d+ M/.test(dom0.dist) && Math.abs(m0.distance - Math.hypot(m0.objective.x - m0.pos.x, m0.objective.z - m0.pos.z)) < 0.6 && Math.abs(m0.distance - 370) < 6 && /on/.test(dom0.marker) && shotStart.mean > 25, { title: dom0.title, counter: dom0.counter, pips: dom0.pips, dist: dom0.dist, distance: m0.distance, marker: dom0.marker, shotMean: shotStart.mean });

  // typewriter evidence: two samples while the start line is typing
  const subA = (await M(page)).subtitle; await sleep(240); const subB = (await M(page)).subtitle;
  check('X7a narration typewriter grows char-by-char', subA.active && subB.shown > subA.shown && subB.full.startsWith(subB.text) && subB.chars === subB.full.length && /薇拉|维斯/.test(subB.full), { a: { shown: subA.shown, text: subA.text }, b: { shown: subB.shown, text: subB.text, tag: subB.tag, speaker: subB.speaker } });

  // ================= X2 compass tape =================
  const c0 = await C(page);
  const tickDom0 = await page.evaluate(() => ({ n: document.querySelectorAll('#compassTicks .c-tick').length, majors: document.querySelectorAll('#compassTicks .c-tick.major').length, cards: [...document.querySelectorAll('#compassTicks .t-card')].map(n => n.textContent), t90: getComputedStyle(document.querySelector('#compassTicks .c-tick[data-deg="90"]')).transform }));
  // real steering: accelerate + steer right for ~0.9 s, heading must swing and the tape must scroll
  await page.evaluate(() => { window.__demo.setThrottle(1); window.__demo.setSteer(1); });
  const steerSamples = [];
  for (let i = 0; i < 9; i++) { await sleep(100); steerSamples.push(await C(page)); }
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); });
  const c1 = await C(page);
  const dBear = Math.abs(wrap(c1.bearing - c0.bearing));
  const t90a = c0.ticks.find(t => t.deg === 90), t90b = c1.ticks.find(t => t.deg === 90);
  const tickDom1 = await page.evaluate(() => ({ t90: getComputedStyle(document.querySelector('#compassTicks .c-tick[data-deg="90"]')).transform, text: document.getElementById('compassBearing').textContent, bar: document.getElementById('compassMarker').style.transform, markClass: document.getElementById('compassMarker').className, bearing: document.getElementById('compass').dataset.bearing }));
  const shotCompass = await snap(page, 'm3-02-compass-steered');
  ev.compass = { c0, c1, steerBearings: steerSamples.map(s => s.bearing), tickDom0, tickDom1, dBear };
  check('X2a compass tape built: 24 ticks / 8 cardinal+intercardinal / fixed needle / objective diamond', tickDom0.n === 24 && tickDom0.majors === 8 && ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].every(k => tickDom0.cards.includes(k)) && c0.visible && c0.marker.on && c0.marker.code === 'P1' && /090°|089°|091°/.test(c0.text), { ticks: tickDom0.n, majors: tickDom0.majors, cards: tickDom0.cards.join(','), text: c0.text, marker: c0.marker });
  check('X2b steering changes bearing and scrolls tick + marker positions', dBear > 8 && Math.abs(t90b.x - t90a.x) > 20 && tickDom1.t90 !== tickDom0.t90 && Math.abs(c1.marker.x - c0.marker.x) > 10 && Math.abs(c1.marker.rel - c0.marker.rel) > 5 && tickDom1.text !== dom0.compassText, { bearing0: c0.bearing, bearing1: c1.bearing, dBear: +dBear.toFixed(2), tick90x: [t90a.x, t90b.x], markerX: [c0.marker.x, c1.marker.x], markerRel: [c0.marker.rel, c1.marker.rel], domTransform0: tickDom0.t90, domTransform1: tickDom1.t90, text: tickDom1.text, compassShotMean: shotCompass.mean });

  // ================= X3 hold-E check-in (stage 1) =================
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(420);
  const inZone = await M(page); const promptDom = await page.evaluate(() => { const p = document.getElementById('interactPrompt'); return { cls: p.className, title: document.getElementById('ipTitle').textContent, sub: document.getElementById('ipSub').textContent, pct: p.dataset.percent, ringOffset: document.getElementById('ringFill').style.strokeDashoffset, ring: document.getElementById('ringFill').style.strokeDasharray, markerCls: document.getElementById('worldMarker').className }; });
  const shotZone = await snap(page, 'm3-03-prompt-zone');
  check('X3a in-zone stationary shows hold-E prompt ring (world marker fades out)', inZone.inZone && inZone.stopped && inZone.distance < 0.5 && inZone.feedback.promptVisible && promptDom.cls.includes('on') && !promptDom.cls.includes('slow') && /按住 E/.test(promptDom.title) && promptDom.pct === '0' && inZone.feedback.markerVisible === false && /hud/.test(promptDom.markerCls) && !/on/.test(promptDom.markerCls), { inZone: inZone.inZone, stopped: inZone.stopped, distance: inZone.distance, prompt: promptDom, markerVisible: inZone.feedback.markerVisible, shotMean: shotZone.mean });

  // short tap inside the zone: does NOT exit the car, ring does not complete
  await domKey(page, 'KeyE', 'press'); await sleep(260);
  const afterTap = await M(page);
  check('X3b short tap E inside zone stays in car, no capture (E reserved for check-in)', afterTap.driving && afterTap.status === 'running' && afterTap.postcards === 0 && afterTap.holdProgress === 0 && afterTap.feedback.promptVisible, { mode: afterTap.driving, postcards: afterTap.postcards, hold: afterTap.holdProgress });

  // hold ~half way: sample progress growth + ring shrink (no screenshots in this timed loop), then release -> reset
  await domKey(page, 'KeyE', 'keydown');
  const holdSamples = [];
  for (let i = 0; i < 6; i++) {
    await sleep(110); const q = await M(page);
    holdSamples.push({ hold: q.holdProgress, sec: q.holdSeconds, active: q.holdActive, ring: q.feedback.ringDashoffset, pp: q.feedback.promptProgress, title: await page.evaluate(() => document.getElementById('ipTitle').textContent), pctAttr: await page.evaluate(() => document.getElementById('interactPrompt').dataset.percent) });
  }
  await domKey(page, 'KeyE', 'keyup'); await sleep(200);
  const released = await M(page);
  // separate hold for the ring screenshot; released before 2.2 s so nothing is captured
  await domKey(page, 'KeyE', 'keydown'); await sleep(780);
  const shotHold = await snap(page, 'm3-04-hold-ring');
  const midShotState = await M(page);
  await domKey(page, 'KeyE', 'keyup'); await sleep(200);
  const releasedShot = await M(page);
  ev.hold = { samples: holdSamples, released: { hold: released.holdProgress, ring: released.feedback.ringDashoffset, postcards: released.postcards }, midShot: { hold: midShotState.holdProgress, postcards: midShotState.postcards, status: midShotState.status, promptProgress: midShotState.feedback.promptProgress, ring: midShotState.feedback.ringDashoffset }, releasedShot: { hold: releasedShot.holdProgress, postcards: releasedShot.postcards, stage: releasedShot.stageIndex }, shot: shotHold && shotHold.path, shotMean: shotHold && shotHold.mean };
  const hs = holdSamples.map(x => x.hold);
  const progressIncreasing = hs.filter((v, i) => i === 0 || v > hs[i - 1] + 0.01).length >= 5 && hs[0] > 0.02 && hs[hs.length - 1] > 0.3 && hs[hs.length - 1] < 0.95;
  const ringShrinks = holdSamples.every((x, i) => i === 0 || x.ring <= holdSamples[i - 1].ring + 0.01) && holdSamples[holdSamples.length - 1].ring < holdSamples[0].ring - 20;
  check('X3c holding E grows progress 0→partial with shrinking ring', progressIncreasing && ringShrinks && Number(holdSamples[0].pctAttr) >= Math.round(holdSamples[0].pp * 100) - 1 && Number(holdSamples[0].pctAttr) <= Math.round(holdSamples[0].pp * 100) + 5 && /正在拍明信片/.test(holdSamples[holdSamples.length - 1].title), { holds: hs.map(v => +v.toFixed(3)), rings: holdSamples.map(x => +x.ring.toFixed(1)), pctAttrs: holdSamples.map(x => x.pctAttr), pp: holdSamples.map(x => x.pp), lastTitle: holdSamples[holdSamples.length - 1].title });
  check('X3d releasing E mid-hold resets progress + ring to zero (no capture)', released.status === 'running' && released.postcards === 0 && released.stageIndex === 0 && released.holdProgress === 0 && !released.holdActive && Math.abs(released.feedback.ringDashoffset - 2 * Math.PI * 26) < 0.05 && released.feedback.promptVisible && midShotState.status === 'running' && midShotState.postcards === 0 && midShotState.holdProgress > 0.25 && midShotState.holdProgress < 0.95 && releasedShot.status === 'running' && releasedShot.postcards === 0 && releasedShot.holdProgress === 0 && shotHold && shotHold.mean > 25, { hold: released.holdProgress, ring: released.feedback.ringDashoffset, postcards: released.postcards, midShot: { hold: midShotState.holdProgress, postcards: midShotState.postcards, promptProgress: midShotState.feedback.promptProgress }, afterShotRelease: { hold: releasedShot.holdProgress, postcards: releasedShot.postcards, stage: releasedShot.stageIndex }, shot: shotHold && shotHold.path });

  // hold, then leave the zone -> progress cleared
  await domKey(page, 'KeyE', 'keydown'); await sleep(520);
  const midHold = await M(page);
  await page.evaluate(() => window.__demo.teleport(-100, 505.5, Math.PI / 2)); await sleep(180);
  const leftZone = await M(page);
  await domKey(page, 'KeyE', 'keyup');
  check('X3e leaving the target zone cancels progress', midHold.holdProgress > 0.05 && midHold.inZone && !leftZone.inZone && leftZone.holdProgress === 0 && !leftZone.holdActive && !leftZone.feedback.promptVisible && leftZone.postcards === 0, { mid: midHold.holdProgress, left: leftZone.holdProgress, inZone: leftZone.inZone, prompt: leftZone.feedback.promptVisible });

  // full real hold -> shutter + flash + printed postcard + counter +1 + stage advance
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(350);
  await domKey(page, 'KeyE', 'keydown');
  const done1 = await until(async () => { const q = await M(page); return q.stageIndex >= 1 ? q : null; }, 4500, 60);
  const feedback1 = done1 ? await page.evaluate(() => ({ cardCls: document.getElementById('missionCard').className, cardKicker: document.getElementById('mcKicker').textContent, cardBig: document.getElementById('mcBig').textContent, flashCls: document.getElementById('cameraFlash').className, pips: document.getElementById('mtPips').textContent, counter: document.getElementById('mtCounter').textContent, trackerCls: document.getElementById('missionTracker').className, feed: [...document.querySelectorAll('#missionFeed .feed-item')].map(n => n.textContent), sfx: window.__demo.sfxState(), audioCls: window.__demo.state().audioMix.context })) : null;
  const shotPhoto = done1 ? await snap(page, 'm3-05-postcard-taken') : null;
  await domKey(page, 'KeyE', 'keyup');
  ev.postcard1 = { done: done1 && { status: done1.status, stage: done1.stageIndex, kind: done1.stageKind, postcards: done1.postcards, lastSfx: done1.feedback.lastSfx, shutter: done1.feedback.shutterCount, flash: done1.feedback.flashCount, card: done1.feedback.card, cardVisible: done1.cardVisible, last: done1.feedback.last, timeLeft: done1.timeLeft }, dom: feedback1, shot: shotPhoto && shotPhoto.path };
  check('X3f full 2.2 s hold completes postcard: counter 0→1, stage advances, timer resets', !!done1 && done1.postcards === 1 && done1.stageIndex === 1 && done1.stageKind === 'drift' && done1.stageId === 'drift-oldtown' && done1.timeLeft > 85 && done1.timeLimit === 90 && done1.holdProgress === 0 && feedback1 && feedback1.counter === '明信片 1/3' && feedback1.pips === '■□□' && /flash/.test(feedback1.trackerCls), { stage: done1 && done1.stageIndex, stageId: done1 && done1.stageId, postcards: done1 && done1.postcards, timeLeft: done1 && done1.timeLeft, counter: feedback1 && feedback1.counter, pips: feedback1 && feedback1.pips });
  check('X3g capture feedback: shutter sfx logged+running, flash fired, printed postcard card, feed +1', !!done1 && !!feedback1 && done1.feedback.lastSfx.name === 'shutter' && done1.feedback.shutterCount === 1 && done1.feedback.flashCount === 1 && feedback1.sfx.last.name === 'shutter' && feedback1.audioCls === 'running' && feedback1.sfx.count >= 2 && /fire/.test(feedback1.flashCls) && /on/.test(feedback1.cardCls) && /mc-photo/.test(feedback1.cardCls) && /POSTCARD 01 \/ 03/.test(feedback1.cardKicker) && /OCEAN DRIVE/.test(feedback1.cardBig) && feedback1.feed.some(t => /明信片 \+1 · 1\/3/.test(t)) && shotPhoto && shotPhoto.mean > 30, feedback1 ? { sfx: feedback1.sfx, flashCls: feedback1.flashCls, card: feedback1.cardCls + ' | ' + feedback1.cardKicker + ' | ' + feedback1.cardBig, feed: feedback1.feed, shot: shotPhoto && shotPhoto.path } : { done1: !!done1 });

  // ================= X4 drift scoring with real driving =================
  await sleep(260);
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(350);
  const driftPre = await M(page);
  const driftDom0 = await page.evaluate(() => ({ title: document.getElementById('mtTitle').textContent, hint: document.getElementById('mtHint').textContent, barCls: document.getElementById('mtBar').className, barW: document.getElementById('mtFill').style.width, mode: document.getElementById('mtMode').textContent }));
  await page.evaluate(() => { window.__demo.setThrottle(1); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  const accel = [];
  for (let i = 0; i < 12; i++) { await sleep(150); const q = await M(page); accel.push({ t: +(i * 0.15 + 0.15).toFixed(2), kmh: q.speedKmh, drift: q.driftScore, active: q.driftActive, x: q.pos.x }); if (q.speedKmh > 55) break; }
  const shotDriftPre = await snap(page, 'm3-06-drift-approach');
  // handbrake + full lock while keeping throttle: a real drift arc along Ocean Drive
  await page.evaluate(() => { window.__demo.setSteer(1); window.__demo.setHandbrake(true); window.__demo.setThrottle(1); });
  const driftSamples = []; let shotDrift = null, driftDone = null; const tDrift0 = Date.now();
  let barSeen = null, hintSeen = '';
  for (let i = 0; i < 46; i++) {
    await sleep(32);
    // one evaluate per sample: status + live DOM bar/hint snapshot (no screenshots inside the timed loop)
    const sm = await page.evaluate(() => { const q = window.__demo.mission.status(); return { ms: performance.now(), drift: q.driftScore, raw: q.driftRaw, rate: q.driftRate, active: q.driftActive, kmh: q.speedKmh, stage: q.stageIndex, inDz: q.inDriftZone, coll: q.collisions, barW: document.getElementById('mtFill').style.width, barPct: document.getElementById('mtBar').dataset.percent || '', barCls: document.getElementById('mtBar').className, hint: document.getElementById('mtHint').textContent }; });
    const s = { ms: Date.now() - tDrift0, drift: sm.drift, raw: sm.raw, rate: sm.rate, active: sm.active, kmh: sm.kmh, stage: sm.stage, inDz: sm.inDz, coll: sm.coll, barW: sm.barW, barPct: sm.barPct };
    driftSamples.push(s);
    if (sm.active && !barSeen) { barSeen = { width: sm.barW, percent: sm.barPct, cls: sm.barCls }; hintSeen = sm.hint; }
    if (sm.stage >= 2) { driftDone = await M(page); break; }
    // capture the HUD mid-slide once at least 3 active samples are in (the screenshot's wall time may let the slide finish)
    if (!shotDrift && driftSamples.filter(x => x.active).length >= 3) {
      shotDrift = await snap(page, 'm3-07-drift-scoring');
      const after = await M(page);
      if (after.stageIndex >= 2) { driftDone = after; break; }
    }
  }
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  await sleep(160);
  // Deterministically turn the car so the freshly-unlocked Bay Island objective sits far off-axis: both the compass
  // diamond and the world marker must clamp to their screen edge with a direction arrow.
  await page.evaluate(() => { const s = window.__demo.mission.status(); window.__demo.teleport(s.pos.x, s.pos.z, -1.2); }); await sleep(280);
  const afterDrift = await M(page); const cAfterDrift = await C(page);
  const driftDomAfter = await page.evaluate(() => ({ cardCls: document.getElementById('missionCard').className, kicker: document.getElementById('mcKicker').textContent, big: document.getElementById('mcBig').textContent, feed: [...document.querySelectorAll('#missionFeed .feed-item')].map(n => n.textContent), title: document.getElementById('mtTitle').textContent, markerCls: document.getElementById('worldMarker').className, markerX: +(document.getElementById('worldMarker').dataset.x || 0), markerY: +(document.getElementById('worldMarker').dataset.y || 0) }));
  const shotEdge = await snap(page, 'm3-08-offscreen-edge');
  ev.drift = { pre: { stage: driftPre.stageId, distance: driftPre.distance, title: driftDom0.title, hint: driftDom0.hint, barCls: driftDom0.barCls, mode: driftDom0.mode }, accel, samples: driftSamples, barSeen, hintSeen, done: driftDone && { drift: driftDone.driftScore, raw: driftDone.driftRaw, stage: driftDone.stageIndex, stageKind: driftDone.stageKind, lastSfx: driftDone.feedback.lastSfx, card: driftDone.feedback.card, collisions: driftDone.collisions }, after: { stage: afterDrift.stageIndex, drift: afterDrift.driftScore, last: afterDrift.feedback.last, coll: afterDrift.collisions }, domAfter: driftDomAfter, compassAfter: { marker: cAfterDrift.marker, bearing: cAfterDrift.bearing }, shotScoring: shotDrift && shotDrift.path, shotEdge: shotEdge.path };
  const activeSamples = driftSamples.filter(x => x.active);
  const inc = driftSamples.filter((x, i) => i > 0 && x.stage === 1 && x.drift > driftSamples[i - 1].drift).length;
  const rising = driftSamples.filter((x, i) => i > 0 && x.drift > driftSamples[i - 1].drift);
  check('X4a drift stage starts with objective/target 500 + real drift only scores while sliding', driftPre.stageId === 'drift-oldtown' && driftPre.stageKind === 'drift' && driftPre.driftTarget === 500 && driftPre.driftScore === 0 && /500/.test(driftDom0.title) && /drift/.test(driftDom0.barCls) && driftDom0.mode.includes('DRIFT') && activeSamples.length >= 2 && activeSamples.every(x => x.rate > 0 && x.inDz) && accel.some(x => x.kmh > 40) && accel.filter(x => !x.active).every(x => x.drift === 0), { pre: driftPre.stageId, target: driftPre.driftTarget, title: driftDom0.title, accelSpeeds: accel.map(x => x.kmh), activeCount: activeSamples.length, activeRates: activeSamples.slice(0, 4).map(x => +x.rate.toFixed(1)), hint: hintSeen });
  check('X4b drift score grows monotonically with speed×slip×time, bar fills, reaching 500 advances to stage 3', inc >= 2 && rising.length >= 3 && driftDone && driftDone.driftScore >= 500 && driftDone.stageIndex === 2 && driftDone.stageKind === 'postcard' && driftDomAfter.cardCls.includes('on') && /STAGE 02 CLEAR/.test(driftDomAfter.kicker) && /DRIFT \d+/.test(driftDomAfter.big) && driftDomAfter.feed.some(t => /漂移达标 · \d+ \/ 500/.test(t)) && afterDrift.stageIndex === 2 && afterDrift.driftScore >= 500 && barSeen && parseFloat(barSeen.width) > 0 && parseFloat(barSeen.width) <= 100 && /drift/.test(barSeen.cls), { rising: rising.slice(0, 8).map(x => ({ ms: x.ms, drift: x.drift, rate: +x.rate.toFixed(1), kmh: x.kmh, stage: x.stage })), scoringIncrements: inc, activeCount: activeSamples.length, barSeen, final: driftDone && { drift: driftDone.driftScore, raw: driftDone.driftRaw, collisions: driftDone.collisions }, card: driftDomAfter.cardCls + ' | ' + driftDomAfter.kicker + ' | ' + driftDomAfter.big, collisionsAfter: afterDrift.collisions });
  check('X2c objective marker on compass + world marker clamp to edge when target is off-axis', cAfterDrift.marker.on && cAfterDrift.marker.code === 'P3' && cAfterDrift.marker.edge === true && Math.abs(cAfterDrift.marker.x) > 200 && Math.abs(cAfterDrift.marker.rel) > 100 && afterDrift.feedback.markerEdge === true && afterDrift.feedback.markerVisible === true && /edge/.test(driftDomAfter.markerCls), { compassMarker: cAfterDrift.marker, worldMarker: { edge: afterDrift.feedback.markerEdge, visible: afterDrift.feedback.markerVisible, x: afterDrift.feedback.markerX, y: afterDrift.feedback.markerY, cls: driftDomAfter.markerCls }, headingBearing: cAfterDrift.bearing, shot: shotEdge.path });

  // ================= X1b stages 3 & 4 -> outro -> debrief =================
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(420);
  const s3zone = await M(page); const shotS3 = await snap(page, 'm3-09-bay-island-zone');
  await domKey(page, 'KeyE', 'keydown');
  const done3 = await until(async () => { const q = await M(page); return q.stageIndex >= 3 ? q : null; }, 4500, 60);
  const shotP2 = await snap(page, 'm3-10-postcard-two');
  await domKey(page, 'KeyE', 'keyup');
  check('X1c stage 3 Bay Island prompt -> second real hold -> postcard 2/3 -> stage 4', s3zone.stageId === 'postcard-bay' && s3zone.inZone && s3zone.stopped && s3zone.postcards === 1 && s3zone.feedback.promptVisible && !!done3 && done3.postcards === 2 && done3.stageIndex === 3 && done3.stageKind === 'postcard' && done3.stageId === 'postcard-hill' && done3.feedback.shutterCount === 2 && done3.feedback.flashCount === 2 && done3.timeLimit === 120 && shotS3.mean > 25 && shotP2.mean > 25, { zone: { id: s3zone.stageId, pos: s3zone.pos, inZone: s3zone.inZone, post: s3zone.postcards, prompt: s3zone.feedback.promptVisible }, after: done3 && { post: done3.postcards, stage: done3.stageIndex, id: done3.stageId, shutter: done3.feedback.shutterCount, flash: done3.feedback.flashCount, timeLimit: done3.timeLimit }, shots: [shotS3.path, shotP2.path] });

  await sleep(260);
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(450);
  const s4zone = await M(page); const shotS4 = await snap(page, 'm3-11-hilltop-zone');
  check('X1d stage 4 Hilltop objective: title/countdown/prompt on the overlook', s4zone.stageId === 'postcard-hill' && s4zone.inZone && s4zone.stopped && s4zone.postcards === 2 && /山顶观景台/.test(s4zone.objectiveTitle) && s4zone.feedback.promptVisible && s4zone.timeLeft > 100 && shotS4.mean > 25, { id: s4zone.stageId, title: s4zone.objectiveTitle, pos: s4zone.pos, inZone: s4zone.inZone, timeLeft: s4zone.timeLeft, shot: shotS4.path });
  await domKey(page, 'KeyE', 'keydown');
  const outro = await until(async () => { const q = await M(page); return q.status !== 'running' ? q : null; }, 4500, 60);
  const outroDom = await page.evaluate(() => ({ ui: window.__demo.state().ui, paused: window.__demo.state().paused, tracker: document.getElementById('missionTracker').className, cardCls: document.getElementById('missionCard').className, gain: getComputedStyle(document.getElementById('app')).filter, sub: document.getElementById('subtitle').className + '|' + document.getElementById('subText').textContent }));
  await domKey(page, 'KeyE', 'keyup');
  const shotOutro = outro ? await snap(page, 'm3-12-outro') : null;
  check('X1e final real hold completes mission -> outro beat (frozen, desaturated, final card, completion narration)', !!outro && outro.status === 'outro' && outro.postcards === 3 && outro.stageIndex === 4 && outro.feedback.lastSfx.name === 'complete' && outro.feedback.shutterCount === 3 && outro.feedback.flashCount === 3 && outro.feedback.card.kind === 'photo' && !!outro.result && outroDom.ui === 'outro' && outroDom.paused === true && /saturate/.test(outroDom.gain) && /mc-photo/.test(outroDom.cardCls) && outro.subtitle.tag === 'clear:postcard-hill' && shotOutro && shotOutro.mean > 20, { status: outro && outro.status, post: outro && outro.postcards, stage: outro && outro.stageIndex, sfx: outro && outro.feedback.lastSfx, subtitleTag: outro && outro.subtitle.tag, result: outro && outro.result && { grade: outro.result.grade, score: outro.result.score }, dom: outroDom, shot: shotOutro && shotOutro.path });

  const debrief = await until(async () => { const q = await M(page); return q.status === 'debrief' ? q : null; }, 4000, 80);
  await sleep(450);
  const dDom = await page.evaluate(() => ({
    overlay: document.getElementById('debriefOverlay').className, inert: document.getElementById('debriefOverlay').inert, aria: document.getElementById('debriefOverlay').getAttribute('aria-hidden'),
    grade: document.getElementById('debriefGrade').textContent, gradeCls: document.getElementById('debriefGrade').className, score: document.getElementById('debriefScore').textContent, time: document.getElementById('debriefTime').textContent, post: document.getElementById('debriefPostcards').textContent, drift: document.getElementById('debriefDrift').textContent, coll: document.getElementById('debriefCollisions').textContent, tb: document.getElementById('debriefTimeBonus').textContent, pen: document.getElementById('debriefPenalty').textContent, formula: document.getElementById('debriefFormula').textContent, rules: document.getElementById('debriefRules').textContent, best: document.getElementById('debriefBest').textContent, bestCls: document.getElementById('debriefBestRow').className, title: document.querySelector('#debriefOverlay .rt-en').textContent, zh: document.querySelector('#debriefOverlay .rt-zh').textContent,
    focus: document.activeElement && document.activeElement.id, ui: window.__demo.state().ui, paused: window.__demo.state().paused, sub: document.getElementById('subtitle').className + '|' + document.getElementById('subText').textContent, ls: localStorage.getItem('vicecity.sunset.mission.v1'), hudTracker: getComputedStyle(document.getElementById('missionTracker')).visibility
  }));
  const shotDebrief = await snap(page, 'm3-13-debrief');
  chainResult = debrief && debrief.result; chainHistory = debrief && debrief.subtitle.history.map(h => h.tag); chainSubtitle = debrief && debrief.subtitle;
  ev.debrief = { status: debrief && debrief.status, result: chainResult, subtitle: { tag: debrief && debrief.subtitle.tag, full: debrief && debrief.subtitle.full, shown: debrief && debrief.subtitle.shown, chars: debrief && debrief.subtitle.chars, done: debrief && debrief.subtitle.done }, dom: dDom, shot: shotDebrief.path, outroShot: shotOutro && shotOutro.path };
  check('X1f branded SUNSET DELIVERED debrief appears after outro with data matching telemetry', !!debrief && debrief.status === 'debrief' && dDom.ui === 'debrief' && dDom.paused === true && /\bon\b/.test(dDom.overlay) && dDom.inert === false && dDom.aria === 'false' && dDom.title === 'SUNSET DELIVERED' && dDom.focus === 'debriefRedeploy' && chainResult && chainResult.postcards === 3 && chainResult.grade === dDom.grade && dDom.score.replace(/PTS$/, '') === String(chainResult.score) && dDom.post === '3 / 3' && /^00:\d\d \(\d+s\)$/.test(dDom.time) && dDom.time.includes('(' + chainResult.timeSec + 's)') && parseFloat(dDom.drift) === chainResult.driftScore && dDom.coll === String(chainResult.collisions) && dDom.tb === '+' + chainResult.timeBonus && dDom.pen === '−' + chainResult.penalty && shotDebrief.mean > 15, { status: debrief && debrief.status, grade: dDom.grade, score: dDom.score, time: dDom.time, post: dDom.post, drift: dDom.drift, collisions: dDom.coll, tBonus: dDom.tb, penalty: dDom.pen, formula: dDom.formula, overlay: dDom.overlay, focus: dDom.focus, shotMean: shotDebrief.mean });

  // ================= X6 rating recomputation from debrief numbers =================
  if (chainResult) {
    const R = chainResult, T = R.timeSec, manualTimeBonus = Math.max(0, 900 - 3 * T), manualRaw = 2400 + 400 * R.postcards + Math.min(1200, R.driftScore) + manualTimeBonus - 200 * R.collisions, manualScore = Math.max(0, manualRaw), manualGrade = manualScore >= 4800 ? 'S' : manualScore >= 4200 ? 'A' : manualScore >= 3600 ? 'B' : 'C';
    const formulaOk = dDom.formula === `SCORE = max(0, 2400 + 400×${R.postcards} + min(1200, ${R.driftScore}) + ${manualTimeBonus} − 200×${R.collisions}) = ${manualScore}` && /S ≥ 4800 · A ≥ 4200 · B ≥ 3600 · C < 3600/.test(dDom.rules);
    check('X6a rating + score recomputed by hand from public formula match debrief & telemetry', manualTimeBonus === R.timeBonus && manualScore === R.score && manualGrade === R.grade && formulaOk && T === Math.floor(debrief.totalTime) && Math.abs(R.driftScore - Math.floor(debrief.driftRaw)) <= 1 && Math.abs(R.driftRaw - debrief.driftRaw) < 0.01, { inputs: { T, postcards: R.postcards, driftScore: R.driftScore, collisions: R.collisions }, manual: { timeBonus: manualTimeBonus, raw: manualRaw, score: manualScore, grade: manualGrade }, reported: { timeBonus: R.timeBonus, raw: R.raw, score: R.score, grade: R.grade }, formula: dDom.formula, thresholds: dDom.rules.slice(0, 44), timeSecMatches: T === Math.floor(debrief.totalTime) });
    check('X6b best record written to localStorage with the same rating', R.isBest === true && /NEW BEST/.test(dDom.best) && dDom.best.includes(R.grade + ' · ' + R.score) && (() => { try { const o = JSON.parse(dDom.ls); return o.best.score === R.score && o.best.grade === R.grade && o.best.timeSec === R.timeSec && o.best.drift === R.driftScore && o.best.collisions === R.collisions && o.best.postcards === 3; } catch (_) { return false; } })(), { isBest: R.isBest, bestLabel: dDom.best, stored: dDom.ls });
  } else check('X6a rating recomputation', false, { reason: 'no result' });

  // ================= X7 narration coverage for the whole chain =================
  const needed = ['start', 'stage:postcard-beach', 'clear:postcard-beach', 'stage:drift-oldtown', 'clear:drift-oldtown', 'stage:postcard-bay', 'clear:postcard-bay', 'stage:postcard-hill', 'clear:postcard-hill'];
  const queuedTags = (chainSubtitle && chainSubtitle.queue || []).map(q => q.tag);
  const allTags = [...(chainHistory || []), ...queuedTags];
  const missing = needed.filter(t => !allTags.includes(t));
  const histTexts = (chainSubtitle && chainSubtitle.history || []).map(h => h.text);
  const allTexts = [...histTexts, ...((chainSubtitle && chainSubtitle.queue || []).map(q => q.text))];
  const spokenCats = { start: (chainHistory || []).includes('start'), stage: (chainHistory || []).filter(t => /^stage:/.test(t)).length, clear: (chainHistory || []).filter(t => /^clear:/.test(t)).length };
  ev.narration = { spoken: chainSubtitle && chainSubtitle.spoken, queuedCount: chainSubtitle && chainSubtitle.queued, spokenTags: chainHistory, queuedTags, spokenCats, histTexts, queuedTexts: (chainSubtitle && chainSubtitle.queue || []).map(q => q.text) };
  check('X7b full-chain narration covers start / every stage / every clear (≥4 spoken lines, DJ Vera voice, world-building copy)', !!chainSubtitle && missing.length === 0 && chainSubtitle.spoken >= 4 && spokenCats.start && spokenCats.stage >= 1 && spokenCats.clear >= 3 && new Set(allTexts).size === allTexts.length && allTexts.length === 9 && histTexts.some(t => /薇拉/.test(t)) && allTexts.some(t => /明信片/.test(t)) && allTexts.some(t => /老街/.test(t)) && allTexts.some(t => /日落/.test(t)) && allTexts.some(t => /海湾大桥/.test(t)), { spoken: chainSubtitle && chainSubtitle.spoken, queued: chainSubtitle && chainSubtitle.queued, spokenCats, spokenTags: chainHistory, queuedTags, missing, allCount: allTexts.length });

  // ================= X6c reload persistence =================
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 45000 }); await sleep(650);
  const afterReload = await page.evaluate(() => ({ mission: window.__demo.mission.status().status, best: window.__demo.mission.status().best, label: document.getElementById('missionBest').textContent, ls: localStorage.getItem('vicecity.sunset.mission.v1'), ui: window.__demo.state().ui }));
  await snap(page, 'm3-14-title-best');
  check('X6c best score survives a page reload (localStorage + title BEST label)', afterReload.mission === 'idle' && afterReload.ui === 'title' && chainResult && afterReload.best && afterReload.best.score === chainResult.score && afterReload.best.grade === chainResult.grade && afterReload.label === 'BEST ' + chainResult.grade + ' · ' + chainResult.score && /"score":\d+/.test(afterReload.ls), afterReload);

  // ================= X5 pause freeze / timeout / failure / clean retry =================
  await domClick(page, '#btnTitleMission'); await sleep(700);
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(380);
  await domKey(page, 'KeyP', 'press'); await sleep(260);
  const pA = await M(page); const pStateA = await S(page);
  const pauseDom = await page.evaluate(() => ({ overlay: document.getElementById('pauseOverlay').className, ui: document.documentElement.dataset.ui, trackerOpacity: getComputedStyle(document.getElementById('missionTracker')).opacity }));
  await sleep(1150);
  const pB = await M(page); const pStateB = await S(page);
  const shotPaused = await snap(page, 'm3-15-paused-freeze');
  await domClick(page, '#pauseResume'); await sleep(550);
  const pC = await M(page); const pStateC = await S(page);
  ev.pause = { paused: { ui: pA && pStateA.ui, panel: pStateA.panel, timeLeft: pA.timeLeft, total: pA.totalTime, stageElapsed: pA.stageElapsed, frames: pStateA.frames }, after1150: { ui: pStateB.ui, timeLeft: pB.timeLeft, total: pB.totalTime, stageElapsed: pB.stageElapsed, frames: pStateB.frames, pos: pB.pos }, resumed: { ui: pStateC.ui, timeLeft: pC.timeLeft, total: pC.totalTime, frames: pStateC.frames }, dom: pauseDom };
  check('X5a P pauses mission (ui paused, overlay) and freezes countdown + mission clock', pStateA.ui === 'paused' && pStateA.paused === true && pauseDom.overlay.includes('on') && pA.timeLeft === pB.timeLeft && pA.totalTime === pB.totalTime && pA.stageElapsed === pB.stageElapsed && pB.totalTime < 3, { ui: [pStateA.ui, pStateB.ui], timeLeft: [pA.timeLeft, pB.timeLeft], total: [pA.totalTime, pB.totalTime], stageElapsed: [pA.stageElapsed, pB.stageElapsed], frames: [pStateA.frames, pStateB.frames], dom: pauseDom });
  check('X5b Resume continues the countdown from where it froze', pStateC.ui === 'playing' && pStateC.paused === false && pC.status === 'running' && pC.timeLeft < pB.timeLeft - 0.1 && pC.totalTime > pB.totalTime + 0.1 && pC.timeLeft <= pA.timeLeft, { timeLeft: [pB.timeLeft, pC.timeLeft], total: [pB.totalTime, pC.totalTime], ui: pStateC.ui });

  // timeout in the running stage (clock moved near zero by the test hook, then left to run out naturally)
  await page.evaluate(() => window.__demo.mission.setTimeLeft(0.9)); await sleep(300);
  const preFail = await M(page);
  const failed = await until(async () => { const q = await M(page); return q.status === 'failed' ? q : null; }, 2500, 50);
  await sleep(240);
  const subFailA = (await M(page)).subtitle; await sleep(340); const subFailB = (await M(page)).subtitle;
  const fDom = await page.evaluate(() => ({
    overlay: document.getElementById('failOverlay').className, inert: document.getElementById('failOverlay').inert, badge: document.getElementById('failBadge').textContent, kicker: document.querySelector('#failOverlay .kicker').textContent, title: document.querySelector('#failOverlay .rt-en').textContent, zh: document.querySelector('#failOverlay .rt-zh').textContent, lead: document.getElementById('failLead').textContent, rows: [...document.querySelectorAll('#failRows .result-row')].map(n => n.textContent.replace(/\s+/g, ' ').trim()),
    focus: document.activeElement && document.activeElement.id, ui: window.__demo.state().ui, paused: window.__demo.state().paused, filter: getComputedStyle(document.getElementById('app')).filter, subCls: document.getElementById('subtitle').className, subText: document.getElementById('subText').textContent, subSpeaker: document.getElementById('subSpeaker').textContent, sfx: window.__demo.sfxState().last, trackerVis: getComputedStyle(document.getElementById('missionTracker')).visibility, overlayOn: document.getElementById('debriefOverlay').classList.contains('on')
  }));
  const shotFail = await snap(page, 'm3-16-sunset-lost');
  ev.fail = { preFail: { timeLeft: preFail.timeLeft, status: preFail.status }, failed: failed && { status: failed.status, stage: failed.stageIndex, timeLeft: failed.timeLeft, fail: failed.fail, lastSfx: failed.feedback.lastSfx, last: failed.feedback.last }, dom: fDom, subtitle: { a: { shown: subFailA.shown, tag: subFailA.tag, speaker: subFailA.speaker, full: subFailA.full }, b: { shown: subFailB.shown, done: subFailB.done } }, shot: shotFail.path };
  check('X5c timed stage runs out -> SUNSET LOST failure card with branded stats, frozen & desaturated', preFail.status === 'running' && preFail.timeLeft > 0 && !!failed && failed.status === 'failed' && failed.timeLeft === 0 && failed.fail.reason === 'timeout' && failed.fail.stageIndex === 0 && failed.feedback.lastSfx.name === 'fail' && fDom.ui === 'failed' && fDom.paused === true && /\bon\b/.test(fDom.overlay) && fDom.inert === false && fDom.title === 'SUNSET LOST' && /TIMEOUT/.test(fDom.badge) && /Signal lost/.test(fDom.kicker) && fDom.rows.length === 5 && fDom.rows.some(r => /止步阶段/.test(r) && /1 \/ 4/.test(r)) && fDom.rows.some(r => /明信片/.test(r) && /0 \/ 3/.test(r)) && fDom.focus === 'failRetry' && /saturate\(0\.1[56]/.test(fDom.filter) && /brightness\(0\.[67]/.test(fDom.filter) && fDom.trackerVis === 'hidden' && !fDom.overlayOn && shotFail.mean > 10, { failed: failed && { status: failed.status, timeLeft: failed.timeLeft, fail: failed.fail, sfx: failed.feedback.lastSfx }, dom: { title: fDom.title, badge: fDom.badge, kicker: fDom.kicker, rows: fDom.rows, focus: fDom.focus, ui: fDom.ui, filter: fDom.filter, overlay: fDom.overlay }, shotMean: shotFail.mean });
  check('X7c failure narration is a typewriter DJ-Vera line typing on the frozen failure screen', subFailA.active && subFailA.tag === 'fail:timeout' && /薇拉/.test(subFailA.speaker) && /信号|太阳|夜晚/.test(subFailA.full) && subFailB.shown > subFailA.shown && subFailA.full.startsWith(subFailA.text) && subFailB.tag === 'fail:timeout', { a: { shown: subFailA.shown, full: subFailA.full, speaker: subFailA.speaker }, b: { shown: subFailB.shown, done: subFailB.done } });

  // retry via real button: everything clean, best preserved
  await domClick(page, '#failRetry'); await sleep(520);
  const retry = await M(page); const retryState = await S(page);
  const retryDom = await page.evaluate(() => ({ failOn: document.getElementById('failOverlay').classList.contains('on'), debriefOn: document.getElementById('debriefOverlay').classList.contains('on'), tracker: document.getElementById('missionTracker').className, counter: document.getElementById('mtCounter').textContent, timer: document.getElementById('mtTimer').textContent, title: document.getElementById('mtTitle').textContent, card: document.getElementById('missionCard').className, cardKicker: document.getElementById('mcKicker').textContent, subTag: window.__demo.mission.status().subtitle.tag, subSpeaker: document.getElementById('subSpeaker').textContent, sfx: window.__demo.sfxState().last, feed: document.querySelectorAll('#missionFeed .feed-item').length }));
  const shotRetry = await snap(page, 'm3-17-retry-clean');
  ev.retry = { mission: { status: retry.status, stage: retry.stageIndex, post: retry.postcards, drift: retry.driftScore, coll: retry.collisions, total: retry.totalTime, timeLeft: retry.timeLeft, pos: retry.pos, fail: retry.fail, result: retry.result, shutter: retry.feedback.shutterCount, flash: retry.feedback.flashCount, best: retry.best }, state: { ui: retryState.ui, paused: retryState.paused, mode: retryState.mode }, dom: retryDom, shot: shotRetry.path };
  check('X5d RETRY resets a clean run: stage 1, counters 0, clock restarted, car at start pose, overlays off, best kept', retry.status === 'running' && retry.stageIndex === 0 && retry.stageId === 'postcard-beach' && retry.postcards === 0 && retry.driftScore === 0 && retry.collisions === 0 && retry.totalTime < 1.5 && retry.timeLeft > 73 && Math.abs(retry.pos.x - (-200)) < 0.05 && Math.abs(retry.pos.z - 505.5) < 0.05 && retry.fail === null && retry.result === null && retry.feedback.shutterCount === 0 && retry.feedback.flashCount === 0 && retryState.ui === 'playing' && retryState.paused === false && retryState.mode === 'drive' && !retryDom.failOn && !retryDom.debriefOn && /on/.test(retryDom.tracker) && retryDom.counter === '明信片 0/3' && retryDom.feed === 0 && retry.best && chainResult && retry.best.score === chainResult.score && shotRetry.mean > 20, { mission: ev.retry.mission, state: ev.retry.state, dom: retryDom, shot: shotRetry.path });

  // ================= free-drive / #start regression at the UI level =================
  await page.evaluate(() => window.__demo.mission.abort()); await sleep(320);
  const aborted = await page.evaluate(() => ({ m: window.__demo.mission.status().status, ui: window.__demo.state().ui, tracker: getComputedStyle(document.getElementById('missionTracker')).visibility, compassOff: document.getElementById('compass').classList.contains('off'), compassVis: getComputedStyle(document.getElementById('compass')).visibility, mode: window.__demo.state().mode, filter: getComputedStyle(document.getElementById('app')).filter }));
  await page.evaluate(() => window.__demo.pressKey('e')); await sleep(320);
  const eWalk = await page.evaluate(() => ({ mode: window.__demo.state().mode, status: window.__demo.mission.status().status }));
  await page.evaluate(() => window.__demo.pressKey('e')); await sleep(320);
  const eDrive = await page.evaluate(() => ({ mode: window.__demo.state().mode, status: window.__demo.mission.status().status }));
  await page.evaluate(() => window.__demo.mission.toTitle()); await sleep(520);
  const backTitle = await page.evaluate(() => ({ ui: window.__demo.state().ui, titleHidden: document.getElementById('startOverlay').classList.contains('hidden'), startVisible: document.getElementById('start').getBoundingClientRect().height > 40, best: document.getElementById('missionBest').textContent }));
  await domClick(page, '#start'); await sleep(680);
  const free = await S(page); const freeDom = await page.evaluate(() => { const r = document.getElementById('startOverlay'); return { titleHidden: r.classList.contains('hidden'), trackerVis: getComputedStyle(document.getElementById('missionTracker')).visibility, compassVis: getComputedStyle(document.getElementById('compass')).visibility, compassOff: document.getElementById('compass').classList.contains('off'), speed: document.getElementById('speed').textContent, gear: document.getElementById('gear').textContent, minimap: !!document.getElementById('minimap'), hints: !!document.getElementById('hints'), toast: !!document.getElementById('toast') }; });
  const shotFree = await snap(page, 'm3-18-free-drive-start');
  ev.freeDrive = { aborted, eWalk, eDrive, backTitle, free: { ui: free.ui, mission: free.mission.status, mode: free.mode, started: free.started, pos: free.pos, camera: free.camera }, dom: freeDom, shot: shotFree.path };
  check('X8a abort -> free drive: compass stays, mission HUD hides; free-drive E still exits/enters car', aborted.m === 'idle' && aborted.ui === 'playing' && aborted.tracker === 'hidden' && aborted.compassOff === false && aborted.compassVis === 'visible' && aborted.mode === 'drive' && aborted.filter === 'none' && eWalk.mode === 'walk' && eWalk.status === 'idle' && eDrive.mode === 'drive' && eDrive.status === 'idle', { aborted, eWalk, eDrive });
  check('X8b return to title + #start still one-step free drive (no mission, HUD elements intact, compass visible)', backTitle.ui === 'title' && !backTitle.titleHidden && backTitle.startVisible && free.ui === 'playing' && free.mission.status === 'idle' && free.started === true && free.mode === 'drive' && freeDom.titleHidden && freeDom.trackerVis === 'hidden' && freeDom.compassVis === 'visible' && /KM\/H/.test(freeDom.speed) && freeDom.minimap && freeDom.hints && freeDom.toast && shotFree.mean > 20, { backTitle, free: ev.freeDrive.free, dom: freeDom, shot: shotFree.path });

  // ================= extra evidence shot: drift-stage HUD mid-slide (partial score + bar) =================
  // A short controlled slide that is interrupted by counter-steer before 500, purely so the stage-2 tracker can be
  // photographed with a partially filled drift bar. The real completion is already proven by X4 above.
  await page.evaluate(() => window.__demo.mission.toTitle()); await sleep(480);
  await domClick(page, '#btnTitleMission'); await sleep(620);
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(360);
  await domKey(page, 'KeyE', 'keydown');
  await until(async () => (await M(page)).stageIndex >= 1, 5000, 80);
  await domKey(page, 'KeyE', 'keyup'); await sleep(2550);   // let the printed postcard card finish its 2.4 s run before photographing the drift HUD
  await page.evaluate(() => window.__demo.mission.teleportToObjective()); await sleep(360);
  await page.evaluate(() => { window.__demo.setThrottle(1); window.__demo.setSteer(0); window.__demo.setHandbrake(false); }); await sleep(760);
  await page.evaluate(() => { window.__demo.setSteer(1); window.__demo.setHandbrake(true); });
  const scoreAt = await until(async () => { const q = await M(page); return q.driftScore >= 45 && q.stageIndex === 1 ? q : null; }, 2000, 20);
  await page.evaluate(() => { window.__demo.setHandbrake(false); window.__demo.setSteer(-0.7); window.__demo.setThrottle(0); });
  const shotDriftHud = await snap(page, 'm3-07b-drift-hud-partial');
  const driftHudAfter = await M(page);
  await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); window.__demo.setHandbrake(false); });
  const driftHudDom = await page.evaluate(() => ({ title: document.getElementById('mtTitle').textContent, mode: document.getElementById('mtMode').textContent, counter: document.getElementById('mtCounter').textContent, timer: document.getElementById('mtTimer').textContent, hint: document.getElementById('mtHint').textContent, barCls: document.getElementById('mtBar').className, barW: document.getElementById('mtFill').style.width, scoreOnScreen: !!document.getElementById('missionTracker').classList.contains('on') }));
  ev.driftHudShot = { atThreshold: scoreAt && { drift: scoreAt.driftScore, rate: scoreAt.driftRate, stage: scoreAt.stageIndex, active: scoreAt.driftActive }, after: { drift: driftHudAfter.driftScore, stage: driftHudAfter.stageIndex, active: driftHudAfter.driftActive }, dom: driftHudDom, shot: shotDriftHud.path, mean: shotDriftHud.mean };
  check('X4c drift-stage HUD screenshot captured with partial score + filled bar (stage 2 still running)', !!scoreAt && driftHudAfter.stageIndex === 1 && driftHudAfter.driftScore > 0 && driftHudAfter.driftScore < 500 && shotDriftHud.mean > 20, { threshold: ev.driftHudShot.atThreshold, after: ev.driftHudShot.after, dom: driftHudDom, shot: shotDriftHud.path, shotMean: shotDriftHud.mean });
  await page.evaluate(() => { window.__demo.mission.abort(); window.__demo.mission.toTitle(); }); await sleep(320);

  // ================= zero new errors =================
  const severeLogs = (page.logs || []).filter(l => /^\[(console\.error|pageerror|requestfailed)\]/.test(l));
  const errs = await page.evaluate(() => window.__demo.errors.slice());
  check('X8c zero new runtime errors / page errors / failed requests across the whole mission bench', errs.length === 0 && severeLogs.length === 0, { demoErrors: errs, severeLogs: severeLogs.slice(0, 6), consoleLogCount: (page.logs || []).length });
} catch (e) {
  console.error('M3 VERIFY EXCEPTION', e && e.stack || e);
  checks['bench exception'] = { pass: false, detail: String(e && e.stack || e) };
} finally {
  const failed = Object.entries(checks).filter(([, v]) => !v.pass).map(([k]) => k);
  ev.checks = checks; ev.failed = failed; ev.passCount = Object.keys(checks).length - failed.length; ev.total = Object.keys(checks).length; ev.finishedAt = new Date().toISOString();
  try { writeFileSync(`${DIR}/m3-report.json`, JSON.stringify(ev, null, 1)); } catch (_) {}
  console.log(`\nM3 RESULT ${ev.passCount}/${ev.total} passed${failed.length ? ' — FAILED: ' + failed.join(' | ') : ''}`);
  if (ctx) await stopChrome(ctx);
  process.exitCode = failed.length ? 1 : 0;
}
