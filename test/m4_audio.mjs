// v2-M4 acceptance bench: procedural foley bank + adaptive layered score + mix bus / duck / pool governance.
// Covers A1 (bank, audible pooled voices, jitter), A2 (repeatable OfflineAudioContext self-test), A3 (state-driven layer
// vectors + R/M/music-volume semantics), A4 (compressor, reverb send, HRTF panners, duck envelope, pause/resume),
// A5 (30 s drive node-creation budget, warm-up steady state, pool recovery after stopAll).
// Bench rules: headless-shell only (lib.mjs startChrome, gpu:true = d3d11), in-page DOM input / __demo API only, no CDP input.
// Usage (from vicecity/test): node m4_audio.mjs [--gpu] [--port 9395] [--profile m4-audio]
import { startChrome, stopChrome, newPage, domClick, domKey, sleep } from './lib.mjs';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const GPU = !!args.gpu;
const PORT = Number(args.port || 9395);
const PROFILE = args.profile || 'm4-audio';
const URL = 'http://127.0.0.1:8765/vicecity/index.html';
const DIR = 'm4-evidence'; mkdirSync(DIR, { recursive: true });
const checks = {};
function check(name, pass, detail) { checks[name] = { pass: !!pass, detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${name} :: ${JSON.stringify(detail)}`); }
async function until(fn, timeout = 5000, interval = 70) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(interval); } }
// Expected layer gain targets (mirror of M4_PROFILES in index.html, asserted against __demo.audio.layers().target).
const EXPECT = {
  title:   { pad: 1.0,  bass: 0,    drums: 0,   arp: 0.22, lead: 0,    pulse: 0 },
  cruise:  { pad: 1.0,  bass: 1.0,  drums: 0.9, arp: 0.9,  lead: 0,    pulse: 0 },
  drift:   { pad: 0.95, bass: 1.0,  drums: 1.0, arp: 1.0,  lead: 1.0,  pulse: 0 },
  tension: { pad: 0.9,  bass: 1.0,  drums: 1.0, arp: 0.85, lead: 0.6,  pulse: 1.0 },
  debrief: { pad: 1.0,  bass: 0.55, drums: 0,   arp: 0.8,  lead: 0.55, pulse: 0 },
  failed:  { pad: 0.8,  bass: 0.25, drums: 0,   arp: 0.12, lead: 0,    pulse: 0 }
};
const ev = { startedAt: new Date().toISOString(), gpu: GPU, port: PORT, profile: PROFILE, note: 'headless shell: no sound card, all audio evidence is objective WebAudio graph state / OfflineAudioContext waveforms / AnalyserNode RMS' };
let ctx, page;
try {
  ctx = await startChrome({ headless: true, gpu: GPU, port: PORT, profile: PROFILE });
  page = await newPage(ctx.browser);
  page.logs.length = 0;
  await page.evaluateOnNewDocument(() => {
    try { if (!sessionStorage.getItem('__m4_bench_boot')) { sessionStorage.setItem('__m4_bench_boot', '1'); localStorage.clear(); } } catch (_) {}
    window.__m4Create = {};
    const BC = window.BaseAudioContext && window.BaseAudioContext.prototype;
    const methods = [['createGain', 'GainNode'], ['createOscillator', 'OscillatorNode'], ['createBiquadFilter', 'BiquadFilterNode'], ['createBufferSource', 'BufferSourceNode'], ['createDelay', 'DelayNode'], ['createConvolver', 'ConvolverNode'], ['createDynamicsCompressor', 'DynamicsCompressorNode'], ['createAnalyser', 'AnalyserNode'], ['createPanner', 'PannerNode'], ['createChannelSplitter', 'ChannelSplitterNode'], ['createChannelMerger', 'ChannelMergerNode'], ['createConstantSource', 'ConstantSourceNode'], ['createIIRFilter', 'IIRFilterNode'], ['createStereoPanner', 'StereoPannerNode'], ['createWaveShaper', 'WaveShaperNode']];
    if (BC) for (const [m, t] of methods) { const orig = BC[m]; if (typeof orig !== 'function') continue; BC[m] = function (...a) { window.__m4Create[t] = (window.__m4Create[t] || 0) + 1; return orig.apply(this, a); }; }
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 45000 });
  await sleep(600);
  const pre = await page.evaluate(() => { const s = __demo.state(); return { version: __demo.version, api: Object.keys(__demo).sort(), audioKeys: Object.keys(__demo.audio).sort(), cues: __demo.audio.cues(), layers: __demo.audio.layers(), nodes: __demo.audio.nodeStats(), errors: __demo.errors.slice(), globalCreate: { ...window.__m4Create }, sfx: __demo.sfxState(), st: { radio: s.radio, muted: s.muted, rpm: s.rpm, ui: s.ui } }; });
  ev.pre = { version: pre.version, api: pre.api, audioKeys: pre.audioKeys, layers: pre.layers, nodes: pre.nodes, errors: pre.errors };

  // ================= A1: bank manifest + pooled playback + jitter =================
  const cues = pre.cues, names = cues.map(c => c.name), byName = Object.fromEntries(cues.map(c => [c.name, c]));
  const REQUIRED = ['door_open', 'door_close', 'gear_shift', 'handbrake_up', 'handbrake_release', 'tire_squeal', 'collision_light', 'collision_medium', 'collision_heavy', 'shutter', 'postcard', 'stage', 'complete', 'fail', 'ignition', 'ui_click', 'ui_hover', 'ui_toggle_on', 'ui_toggle_off', 'tick', 'countdown_warn', 'countdown_tick', 'gull_cry', 'wave_crash', 'wind_gust'];
  check('A1a cue bank >=20 named cues, unique, driving theme complete', cues.length >= 20 && new Set(names).size === names.length && REQUIRED.every(n => names.includes(n)), { count: cues.length, unique: new Set(names).size, missing: REQUIRED.filter(n => !names.includes(n)), groups: [...new Set(cues.map(c => c.group))] });
  check('A1b collision light/medium/heavy each have >=2 baked variants; tire_squeal is a loop', ['collision_light', 'collision_medium', 'collision_heavy'].every(n => byName[n].variants >= 2) && byName.tire_squeal.loop === true, { collision_light: byName.collision_light.variants, collision_medium: byName.collision_medium.variants, collision_heavy: byName.collision_heavy.variants, tire_squeal: { loop: byName.tire_squeal.loop, duration: byName.tire_squeal.durations } });
  check('A1c every cue declares pitch/gain jitter; high-frequency cues live in ui/tire pools', cues.every(c => c.jitter.pitchSemitones[1] > 0 && c.jitter.gainDb[1] > 0) && ['ui_click', 'ui_hover', 'ui_toggle_on', 'ui_toggle_off', 'tick', 'ui_open', 'ui_close', 'tire_squeal', 'tire_chirp'].every(n => byName[n].pool === 'ui' || byName[n].pool === 'tire'), { jitterSample: { collision_heavy: byName.collision_heavy.jitter, ui_click: byName.ui_click.jitter, tire_squeal: byName.tire_squeal.jitter }, pools: Object.fromEntries(cues.map(c => [c.name, c.pool])) });
  check('A1d lazy bank: before first gesture no AudioContext exists, no buffers baked yet', pre.nodes.total === 0 && cues.every(c => c.generated === false), { nodes: pre.nodes.total, buffersPre: pre.nodes.buffersGenerated });

  await domClick(page, '#start');
  await sleep(1400);
  const postStart = await page.evaluate(() => ({ state: __demo.audioState(), stats: __demo.audio.mixStats(), layers: __demo.audio.layers(), cues: __demo.audio.cues(), globalCreate: { ...window.__m4Create }, errors: __demo.errors.slice() }));
  ev.postStart = { state: postStart.state, nodes: postStart.stats.nodes, voices: postStart.stats.voices, layers: postStart.layers, buffersGenerated: postStart.stats.buffers };
  check('A1e gesture starts AudioContext; UI/tire persistent voices (9+2) + fixed world/spatial slot pools (10+4) pre-allocated', postStart.state.context === 'running' && postStart.stats.nodes.initTotal === 131 && postStart.stats.buffers.generated === 11 && postStart.stats.voices.allocated === 25 && postStart.stats.voices.capacity === 25 && postStart.stats.voices.pools.ui.allocated === 9 && postStart.stats.voices.pools.tire.allocated === 2 && postStart.stats.voices.pools.world.allocated === 10 && postStart.stats.voices.pools.spatial.allocated === 4, { context: postStart.state.context, initNodes: postStart.stats.nodes.initTotal, prewarmedBuffers: postStart.stats.buffers.generated, voices: postStart.stats.voices.pools });
  check('A1f existing debug contract intact (version 1.0.0, state().radio/muted/rpm, sfxState, additive audio handles)', postStart.errors.length === 0 && pre.version === '1.0.0' && pre.st.radio === true && pre.st.muted === false && pre.st.rpm >= 900 && pre.st.ui === 'title' && ['ready', 'version', 'errors', 'state', 'npcs', 'setThrottle', 'setSteer', 'setHandbrake', 'pressKey', 'teleport', 'view', 'setSetting', 'getSettings', 'pause', 'resume', 'mission', 'sfxState'].every(k => pre.api.includes(k)) && ['cues', 'selfTest', 'layers', 'mixStats', 'play'].every(k => pre.audioKeys.includes(k)) && pre.sfx.last === null, { errors: postStart.errors, st: pre.st, version: pre.version, audioKeys: pre.audioKeys });

  const sample = await page.evaluate(async () => {
    const names = ['ui_click', 'door_close', 'gear_shift', 'handbrake_up', 'shutter', 'collision_heavy', 'complete', 'tire_squeal'];
    const out = [];
    const nap = ms => new Promise(r => setTimeout(r, ms));
    for (const name of names) {
      const before = __demo.audio.nodeStats();
      const rec = __demo.audio.play(name);
      let peakSfx = 0, peakMaster = 0, activeMax = 0, seenVoice = false; const t0 = performance.now();
      const win = Math.max(70, Math.min(420, (rec.duration || 0.1) * 1000 * 0.55));
      while (performance.now() - t0 < win) { const m = __demo.audio.meter(); if (m.sfx.peak > peakSfx) peakSfx = m.sfx.peak; if (m.master.peak > peakMaster) peakMaster = m.master.peak; const a = __demo.audio.active(); if (a.length > activeMax) activeMax = a.length; if (a.some(v => v.voice === rec.voice)) seenVoice = true; await nap(8); }
      const active = __demo.audio.active().map(a => a.voice);
      out.push({ name, rec, peakSfx, peakMaster, activeMax, activeNow: active.length, seenVoice, nodesDelta: __demo.audio.nodeStats().total - before.total, buffersCached: __demo.audio.cues().find(c => c.name === name).buffersCached });
      if (rec.loop) { const stopped = __demo.audio.stop(name); await nap(380); out[out.length - 1].stopped = stopped; }
      await nap(160);
    }
    return out;
  });
  ev.samplePlays = sample;
  check('A1g >=5 sampled cues schedule and produce audible signal on sfx + master analysers', sample.length >= 5 && sample.every(s => s.rec.ok && s.seenVoice && s.activeMax >= 1 && s.peakSfx > 0.002 && s.peakMaster > 0.01), sample.map(s => ({ cue: s.name, ok: s.rec.ok, voice: s.rec.voice, pool: s.rec.pool, gain: s.rec.gain, pitch: s.rec.pitchSemitones, peakSfx: s.peakSfx, peakMaster: s.peakMaster, activeMax: s.activeMax })));
  const sampleBy = Object.fromEntries(sample.map(s => [s.name, s]));
  check('A1h pooled voices: UI/tire triggers create 0 nodes; world/spatial slot triggers create exactly 1 one-shot BufferSource (Gain/panner reused)', sampleBy.ui_click.nodesDelta === 0 && sampleBy.tire_squeal.nodesDelta === 0 && [sampleBy.collision_heavy, sampleBy.complete, sampleBy.door_close, sampleBy.gear_shift, sampleBy.shutter].every(s => s.nodesDelta === 1 && s.rec.sourceMode === 'pooled-slot+one-shot-buffersource') && sampleBy.ui_click.rec.sourceMode === 'persistent-pooled-voice', sample.map(s => ({ cue: s.name, nodesDelta: s.nodesDelta, pool: s.rec.pool, mode: s.rec.sourceMode })));

  const jitter = await page.evaluate(async () => {
    const out = {};
    for (const name of ['collision_heavy', 'ui_click', 'gear_shift', 'gull_cry']) {
      const a = __demo.audio.play(name), b = __demo.audio.play(name);
      out[name] = { a: { variant: a.variant, pitch: a.pitchSemitones, gainDb: a.gainDb, gain: a.gain }, b: { variant: b.variant, pitch: b.pitchSemitones, gainDb: b.gainDb, gain: b.gain } };
      await new Promise(r => setTimeout(r, 60));
    }
    return out;
  });
  ev.jitter = jitter;
  check('A1i same cue played twice rolls different pitch/gain (within declared jitter)', Object.entries(jitter).every(([n, r]) => r.a.pitch !== r.b.pitch && r.a.gain !== r.b.gain && r.a.gainDb !== r.b.gainDb && Math.abs(r.a.pitch) <= byName[n].jitter.pitchSemitones[1] + 1e-9 && Math.abs(r.b.pitch) <= byName[n].jitter.pitchSemitones[1] + 1e-9 && Math.abs(r.a.gainDb) <= byName[n].jitter.gainDb[1] + 1e-9), jitter);

  const poolReuse = await page.evaluate(async () => {
    const allocBefore = __demo.audio.mixStats().voices.allocated;
    __demo.audio.mark(); const b = __demo.audio.nodeStats();
    for (let i = 0; i < 40; i++) __demo.audio.play('ui_click');
    for (let i = 0; i < 20; i++) __demo.audio.play('tick');
    for (let i = 0; i < 3; i++) { __demo.audio.play('tire_squeal'); await new Promise(r => setTimeout(r, 60)); __demo.audio.stop('tire_squeal'); await new Promise(r => setTimeout(r, 260)); }
    const a = __demo.audio.nodeStats();
    const allocAfter = __demo.audio.mixStats().voices.allocated;
    return { before: b, after: a, sinceMark: a.sinceMark, totalDelta: a.total - b.total, allocBefore, allocAfter };
  });
  ev.poolReuse = poolReuse;
  check('A1j 60 pooled UI/tick plays + 3 tire loop restarts create ZERO new AudioNodes and allocate no new voices', poolReuse.sinceMark === 0 && poolReuse.totalDelta === 0 && poolReuse.allocAfter === poolReuse.allocBefore && poolReuse.allocBefore === 25, { before: poolReuse.before.total, after: poolReuse.after.total, allocBefore: poolReuse.allocBefore, allocAfter: poolReuse.allocAfter });

  // ================= A2: repeatable offline self-test =================
  const st = await page.evaluate(async () => {
    const a = await __demo.audio.selfTest(); const b = await __demo.audio.selfTest();
    return { a, b, errors: __demo.errors.slice() };
  });
  const pick = r => ({ ok: r.ok, summary: r.summary, cues: r.cues.map(c => ({ name: c.name, peak: c.peak, rms: c.rms, over: c.over, nan: c.nan, duration: c.duration, variants: c.variants.map(v => ({ index: v.index, peak: v.peak, rms: v.rms, over: v.over, nan: v.nan, duration: v.duration })) })), profiles: r.score.profiles.map(p => ({ state: p.state, peak: p.peak, rms: p.rms, over: p.over, nan: p.nan, duration: p.duration, active: p.active, layerTarget: p.layerTarget })), layers: r.score.layers.map(p => ({ layer: p.layer, peak: p.peak, rms: p.rms, over: p.over, nan: p.nan, duration: p.duration })) });
  const A = pick(st.a), B = pick(st.b);
  let maxDiff = 0, maxAt = '';
  const cmpNum = (x, y, path) => { const d = Math.abs(x - y); if (d > maxDiff) { maxDiff = d; maxAt = path; } };
  A.cues.forEach((c, i) => { const d = B.cues[i]; ['peak', 'rms', 'duration'].forEach(k => cmpNum(c[k], d[k], `cue ${c.name}.${k}`)); c.variants.forEach((v, j) => { const w = d.variants[j]; ['peak', 'rms', 'duration'].forEach(k => cmpNum(v[k], w[k], `cue ${c.name}#${v.index}.${k}`)); }); });
  A.profiles.forEach((p, i) => { const q = B.profiles[i]; ['peak', 'rms', 'duration'].forEach(k => cmpNum(p[k], q[k], `profile ${p.state}.${k}`)); });
  A.layers.forEach((p, i) => { const q = B.layers[i]; ['peak', 'rms', 'duration'].forEach(k => cmpNum(p[k], q[k], `solo ${p.layer}.${k}`)); });
  ev.selfTest = { summary: A.summary, secondSummary: B.summary, repeatMaxDiff: maxDiff, repeatMaxAt: maxAt, renderMs: [st.a.renderMs, st.b.renderMs], cues: A.cues, profiles: A.profiles, layers: A.layers, errors: st.errors };
  check('A2a selfTest() ok: every cue variant peak<=1, over=0, nan=0, non-silent', A.ok === true && A.summary.cues === 32 && A.summary.buffers === 43 && A.summary.cuePeakMax <= 1 && A.summary.cueOver === 0 && A.summary.cueNan === 0 && A.cues.every(c => c.peak <= 1 && c.over === 0 && c.nan === 0 && c.rms > 0.0005 && c.duration > 0 && c.variants.every(v => v.peak <= 1 && v.over === 0 && v.nan === 0 && v.rms > 0.0005)), { summary: A.summary });
  check('A2b score offline render ok: 6 state profiles + 6 solo stems all peak<=1, over=0, nan=0, non-silent', A.profiles.length === 6 && A.layers.length === 6 && [...A.profiles, ...A.layers].every(p => p.peak > 0.001 && p.peak <= 1 && p.over === 0 && p.nan === 0 && p.rms > 0.0005) && A.summary.profilePeakMax <= 1 && A.summary.scoreOver === 0 && A.summary.scoreNan === 0, { profiles: A.profiles.map(p => ({ state: p.state, peak: p.peak, rms: p.rms, active: p.active.length })), solos: A.layers.map(p => ({ layer: p.layer, peak: p.peak, rms: p.rms })) });
  check('A2c two consecutive selfTest runs are identical within tolerance (<=1e-4)', maxDiff <= 1e-4 && JSON.stringify(A.summary) === JSON.stringify(B.summary), { maxDiff, maxAt, runs: st.a.runs, renderMs: [st.a.renderMs, st.b.renderMs] });

  // ================= A3: adaptive layer vectors + R/M/music semantics =================
  await sleep(500);
  const layerSnap = async () => page.evaluate(() => ({ layers: __demo.audio.layers(), stats: (() => { const m = __demo.audio.mixStats(); return { state: m.state, forced: m.forced, actual: m.actual, duck: m.duck, loops: m.loops, drive: m.drive, buffers: m.buffers, ambient: m.ambient }; })() }));
  const snapTitle = await layerSnap();   // still parked in cruise? capture state below
  ev.layers = {};
  const cruise0 = await layerSnap();
  ev.layers.cruise = cruise0.layers;
  const closeTo = (actual, target, tol) => Object.keys(target).every(k => Math.abs(actual[k] - target[k]) <= tol);
  check('A3a cruise state: pad+bass+drums+arp audible, lead+pulse muted (targets & live node gains)', cruise0.layers.state === 'cruise' && JSON.stringify(cruise0.layers.active) === JSON.stringify(['pad', 'bass', 'drums', 'arp']) && Object.keys(EXPECT.cruise).every(k => Math.abs(cruise0.layers.target[k] - EXPECT.cruise[k]) < 1e-6) && closeTo(cruise0.layers.actual, cruise0.layers.target, 0.03), { target: cruise0.layers.target, actual: cruise0.layers.actual, active: cruise0.layers.active });

  // real drift: accelerate along Ocean Drive, then handbrake + lock while keeping throttle
  let driftOk = null;
  for (let attempt = 0; attempt < 3 && !driftOk; attempt++) {
    await page.evaluate(() => { __demo.setThrottle(1); __demo.setSteer(0); __demo.setHandbrake(false); __demo.teleport(-1040, 505.5, 1.571); });
    const fast = await until(async () => (await page.evaluate(() => __demo.state().speedKmh)) >= 66, 9000, 80);
    if (!fast) continue;
    await page.evaluate(() => { __demo.setHandbrake(true); __demo.setSteer(0.85); __demo.setThrottle(1); });
    const seen = await until(async () => (await page.evaluate(() => __demo.audio.layers().state)) === 'drift', 1500, 30);
    if (!seen) { await page.evaluate(() => { __demo.setThrottle(0); __demo.setSteer(0); __demo.setHandbrake(false); }); await sleep(1600); continue; }
    await sleep(330);
    const s = await layerSnap();
    if (s.layers.state === 'drift') driftOk = s;
  }
  await page.evaluate(() => { __demo.setThrottle(0); __demo.setSteer(0); __demo.setHandbrake(false); });
  ev.layers.drift = driftOk && driftOk.layers; ev.layers.driftStats = driftOk && driftOk.stats;
  check('A3b real handbrake drift: state=drift, lead layer fades in (target 1) and lead/arp filters open (5200/4200 Hz)', !!driftOk && driftOk.layers.state === 'drift' && driftOk.layers.target.lead === 1 && driftOk.layers.target.pulse === 0 && driftOk.layers.target.arp === EXPECT.drift.arp && driftOk.layers.cutoffTarget.lead > cruise0.layers.cutoffTarget.lead && driftOk.layers.cutoffTarget.arp > cruise0.layers.cutoffTarget.arp && driftOk.layers.actual.lead > 0.72 && driftOk.layers.actual.pulse < 0.03 && driftOk.layers.cutoffActual.lead > 4000 && driftOk.layers.active.includes('lead'), driftOk ? { state: driftOk.layers.state, target: driftOk.layers.target, actual: driftOk.layers.actual, cutoffTarget: driftOk.layers.cutoffTarget, cutoffActual: driftOk.layers.cutoffActual, drive: driftOk.stats.drive, loops: driftOk.stats.loops } : null);

  const recov = await until(async () => { const l = await page.evaluate(() => __demo.audio.layers()); return l.state === 'cruise' && Math.abs(l.actual.lead) < 0.05 ? l : null; }, 3500, 90);
  ev.layers.driftRelease = recov;
  check('A3c releasing the drift crossfades back to cruise: lead returns to 0, pad/bass/drums/arp remain', !!recov && recov.state === 'cruise' && recov.actual.lead < 0.05 && recov.actual.pulse < 0.03 && Math.abs(recov.actual.arp - 0.9) < 0.04 && Math.abs(recov.actual.drums - 0.9) < 0.04, recov ? { state: recov.state, actual: recov.actual, cutoffActual: recov.cutoffActual } : null);

  // R / M / music volume semantics (M2 contract)
  const sem = {};
  sem.before = await page.evaluate(() => ({ st: __demo.state().radio, mu: __demo.state().muted, bus: __demo.audio.layers().musicBus, context: __demo.audioState().context }));
  await page.evaluate(() => __demo.pressKey('r')); await sleep(700);
  sem.rOff = await page.evaluate(() => ({ radio: __demo.state().radio, radioOn: __demo.audioState().radioOn, bus: __demo.audio.layers().musicBus }));
  await page.evaluate(() => __demo.pressKey('r')); await sleep(700);
  sem.rOn = await page.evaluate(() => ({ radio: __demo.state().radio, radioOn: __demo.audioState().radioOn, bus: __demo.audio.layers().musicBus }));
  await page.evaluate(() => __demo.setSetting('music', 30)); await sleep(700);
  sem.music30 = await page.evaluate(() => ({ target: __demo.audioState().target.music, bus: __demo.audio.layers().musicBus }));
  await page.evaluate(() => __demo.setSetting('music', 70)); await sleep(700);
  sem.music70 = await page.evaluate(() => ({ target: __demo.audioState().target.music, bus: __demo.audio.layers().musicBus }));
  await page.evaluate(() => __demo.pressKey('m')); await sleep(600);
  sem.muted = await page.evaluate(() => ({ muted: __demo.state().muted, master: __demo.audioState().actual.master, context: __demo.audioState().context }));
  await page.evaluate(() => __demo.pressKey('m')); await sleep(600);
  sem.unmuted = await page.evaluate(() => ({ muted: __demo.state().muted, master: __demo.audioState().actual.master, bus: __demo.audio.layers().musicBus }));
  ev.semantics = sem;
  check('A3d R still toggles radio and silences/restores the music bus (0.2*musicVol = 0.14 at 70%)', sem.rOff.radio === false && sem.rOff.radioOn === false && sem.rOff.bus < 0.005 && sem.rOn.radio === true && sem.rOn.bus > 0.125 && sem.before.bus > 0.125, sem);
  check('A3e music volume still scales the real music bus (30% -> 0.06, 70% -> 0.14)', Math.abs(sem.music30.bus - 0.06) < 0.006 && Math.abs(sem.music70.bus - 0.14) < 0.006, { music30: sem.music30, music70: sem.music70 });
  check('A3f M still mutes/unmutes the master gain (muted = 0, unmuted = 0.8)', sem.muted.muted === true && sem.muted.master < 0.005 && sem.unmuted.muted === false && Math.abs(sem.unmuted.master - 0.8) < 0.02 && sem.unmuted.bus > 0.125, { muted: sem.muted, unmuted: sem.unmuted });

  // real mission: cruise-while-running -> tension when clock <= 15 s -> real captures / drift / captures -> debrief (结算) -> failed
  const startedMission = await page.evaluate(() => __demo.mission.start());
  await sleep(700);
  const mis0 = await page.evaluate(() => ({ m: __demo.mission.status(), l: __demo.audio.layers() }));
  await page.evaluate(() => __demo.mission.setTimeLeft(12)); await sleep(950);
  const tens = await layerSnap();
  ev.layers.tension = tens.layers;
  check('A3g mission tense: running with <=15 s adds the pulse layer (+ lead), all six stems target/actual agree', startedMission === true && mis0.m.status === 'running' && mis0.l.state === 'cruise' && tens.layers.state === 'tension' && tens.layers.forced === null && tens.layers.active.length === 6 && tens.layers.target.pulse === 1 && Math.abs(tens.layers.actual.pulse - 1) < 0.05 && tens.layers.target.lead === 0.6 && Math.abs(tens.layers.actual.lead - 0.6) < 0.06 && closeTo(tens.layers.actual, tens.layers.target, 0.06) && tens.layers.cutoffTarget.arp === 3800, { state: tens.layers.state, target: tens.layers.target, actual: tens.layers.actual, cutoffTarget: tens.layers.cutoffTarget, cutoffActual: tens.layers.cutoffActual });

  await page.evaluate(() => __demo.mission.setTimeLeft(60)); await sleep(700);
  // stage 1: real 2.2 s hold at the objective
  await page.evaluate(() => __demo.mission.teleportToObjective()); await sleep(400);
  await domKey(page, 'KeyE', 'keydown');
  const done1 = await until(async () => { const q = await page.evaluate(() => __demo.mission.status()); return q.stageIndex >= 1 ? q : null; }, 5000, 60);
  const sfx1 = await page.evaluate(() => ({ sfx: __demo.sfxState(), lastPlays: __demo.audio.lastPlays().slice(-14) }));
  await domKey(page, 'KeyE', 'keyup'); await sleep(260);
  ev.missionSfx = { afterPostcard1: { last: done1 && done1.feedback.lastSfx, lastPlays: sfx1.lastPlays.map(p => p.cue) } };
  check('A3h M3 sfx contract through the cue pipeline: full hold logs shutter (lastSfx=shutter), ticks+postcard chime use the same bank', !!done1 && done1.feedback.lastSfx.name === 'shutter' && done1.feedback.shutterCount === 1 && sfx1.sfx.last.name === 'shutter' && sfx1.lastPlays.some(p => p.cue === 'shutter') && sfx1.lastPlays.filter(p => p.cue === 'tick').length >= 8 && sfx1.lastPlays.some(p => p.cue === 'postcard'), { lastSfx: done1 && done1.feedback.lastSfx, recent: [...new Set(sfx1.lastPlays.map(p => p.cue))], ticks: sfx1.lastPlays.filter(p => p.cue === 'tick').length });

  // stage 2: real drift scoring (Old Town zone) -> stage clear
  await page.evaluate(() => __demo.mission.teleportToObjective()); await sleep(400);
  await page.evaluate(() => { __demo.setThrottle(1); __demo.setSteer(0); __demo.setHandbrake(false); });
  await until(async () => { const q = await page.evaluate(() => __demo.mission.status()); return q.speedKmh > 55; }, 4000, 80);
  await page.evaluate(() => { __demo.setSteer(1); __demo.setHandbrake(true); __demo.setThrottle(1); });
  let driftMissionLayer = null; let done2 = null;
  for (let i = 0; i < 70; i++) {
    await sleep(36);
    const q = await page.evaluate(() => ({ m: __demo.mission.status(), l: __demo.audio.layers(), loops: __demo.audio.mixStats().loops }));
    if (!driftMissionLayer && q.l.state === 'drift') driftMissionLayer = { layers: q.l, loops: q.loops, kmh: q.m.speedKmh, driftScore: q.m.driftScore };
    if (q.m.stageIndex >= 2) { done2 = q.m; break; }
  }
  await page.evaluate(() => { __demo.setThrottle(0); __demo.setSteer(0); __demo.setHandbrake(false); }); await sleep(200);
  ev.missionSfx.afterDriftStage = done2 ? { last: done2.feedback.lastSfx, last: done2.feedback.lastSfx, driftScore: done2.driftScore } : null;
  ev.layers.duringMissionDrift = driftMissionLayer;
  check('A3i real Old Town drift in mission: audio switches to drift during the slide and stage clear logs sfx=stage', !!driftMissionLayer && driftMissionLayer.layers.state === 'drift' && driftMissionLayer.layers.target.lead === 1 && !!done2 && done2.stageIndex >= 2 && done2.feedback.lastSfx.name === 'stage' && done2.driftScore >= 500, { audioDuringDrift: driftMissionLayer && { state: driftMissionLayer.layers.state, target: driftMissionLayer.layers.target, loops: driftMissionLayer.loops, kmh: driftMissionLayer.kmh, driftScore: driftMissionLayer.driftScore }, stageClear: done2 && { stageIndex: done2.stageIndex, driftScore: done2.driftScore, lastSfx: done2.feedback.lastSfx } });

  // stage 3 + 4: real holds -> outro -> debrief
  await page.evaluate(() => __demo.mission.teleportToObjective()); await sleep(430);
  await domKey(page, 'KeyE', 'keydown');
  const done3 = await until(async () => { const q = await page.evaluate(() => __demo.mission.status()); return q.stageIndex >= 3 ? q : null; }, 5000, 60);
  await domKey(page, 'KeyE', 'keyup'); await sleep(280);
  await page.evaluate(() => __demo.mission.teleportToObjective()); await sleep(460);
  await domKey(page, 'KeyE', 'keydown');
  const outro = await until(async () => { const q = await page.evaluate(() => __demo.mission.status()); return q.status !== 'running' ? q : null; }, 5000, 60);
  const outroLayers = await layerSnap();
  await domKey(page, 'KeyE', 'keyup');
  const debrief = await until(async () => { const q = await page.evaluate(() => __demo.mission.status()); return q.status === 'debrief' ? q : null; }, 4500, 70);
  await sleep(950);
  const deb = await layerSnap();
  ev.layers.outro = { state: outroLayers.layers.state, layers: outroLayers.layers, mission: outro && outro.status };
  ev.layers.debrief = deb.layers;
  ev.debrief = { reached: !!debrief, result: debrief && debrief.result && { grade: debrief.result.grade, score: debrief.result.score }, lastSfx: debrief && debrief.feedback.lastSfx, ui: await page.evaluate(() => __demo.state().ui) };
  check('A3j real mission completion -> outro/debrief (结算) drops drums+pulse: pad 1.0, bass 0.55, arp 0.8, lead 0.55', !!done3 && !!outro && outroLayers.layers.state === 'debrief' && outroLayers.layers.forced === null && !!debrief && deb.layers.state === 'debrief' && deb.layers.target.drums === 0 && deb.layers.target.pulse === 0 && JSON.stringify(deb.layers.active) === JSON.stringify(['pad', 'bass', 'arp', 'lead']) && Math.abs(deb.layers.actual.drums) < 0.02 && Math.abs(deb.layers.actual.pulse) < 0.02 && closeTo(deb.layers.actual, deb.layers.target, 0.05) && deb.layers.actual.lead > 0.5, { outro: ev.layers.outro.state, target: deb.layers.target, actual: deb.layers.actual, active: deb.layers.active, activeCutoffs: deb.layers.cutoffActual, result: ev.debrief.result, lastSfx: ev.debrief.lastSfx });

  // real failed state via timeout, then title
  await page.evaluate(() => __demo.mission.retry()); await sleep(350);
  await page.evaluate(() => __demo.mission.setTimeLeft(0));
  const failedM = await until(async () => { const q = await page.evaluate(() => __demo.mission.status()); return q.status === 'failed' ? q : null; }, 2500, 50);
  await sleep(950);
  const failL = await layerSnap();
  const failSfx = failedM && failedM.feedback.lastSfx;
  ev.layers.failed = failL.layers;
  check('A3k timeout failure drops to pad+bass(+soft arp): drums/lead/pulse off, lastSfx=fail', !!failedM && failL.layers.state === 'failed' && failL.layers.forced === null && failL.layers.target.drums === 0 && failL.layers.target.lead === 0 && failL.layers.target.pulse === 0 && Math.abs(failL.layers.actual.drums) < 0.02 && Math.abs(failL.layers.actual.lead) < 0.02 && Math.abs(failL.layers.actual.pulse) < 0.02 && failL.layers.actual.pad > 0.72 && failL.layers.actual.bass > 0.18 && failL.layers.actual.bass < 0.34 && !!failSfx && failSfx.name === 'fail', { state: failL.layers.state, target: failL.layers.target, actual: failL.layers.actual, lastSfx: failSfx });
  await page.evaluate(() => __demo.mission.toTitle()); await sleep(1000);
  const titleL = await layerSnap();
  ev.layers.title = titleL.layers;
  check('A3l title profile: pad 1.0 + soft arp 0.22, no bass/drums/lead/pulse', titleL.layers.state === 'title' && titleL.layers.target.pad === 1 && titleL.layers.target.arp === 0.22 && titleL.layers.target.bass === 0 && titleL.layers.target.drums === 0 && titleL.layers.target.lead === 0 && titleL.layers.target.pulse === 0 && Math.abs(titleL.layers.actual.pad - 1) < 0.04 && Math.abs(titleL.layers.actual.arp - 0.22) < 0.04 && titleL.layers.actual.drums < 0.02 && titleL.layers.actual.bass < 0.02, { state: titleL.layers.state, target: titleL.layers.target, actual: titleL.layers.actual });
  const vecs = ['title', 'cruise', 'drift', 'tension', 'debrief', 'failed'].map(k => ({ k, v: ev.layers[k] && ev.layers[k].target }));
  const distinct = new Set(vecs.map(x => JSON.stringify(x.v))).size;
  check('A3m six distinct state vectors (>=4 stems on cruise/drift/tension)', distinct === 6 && vecs.every(x => x.v) && ['cruise', 'drift', 'tension'].every(k => Object.values(ev.layers[k].target).filter(x => x > 0.001).length >= 4) && ev.layers.drift.actual.lead > ev.layers.cruise.actual.lead + 0.7 && ev.layers.tension.actual.pulse > ev.layers.cruise.actual.pulse + 0.9, { distinct, vectors: Object.fromEntries(vecs.map(x => [x.k, x.v])) });

  // ================= A4: mix chain (compressor / reverb / HRTF / duck / pause-resume) =================
  // back to a live driving session for the mix tests
  await domClick(page, '#start'); await sleep(900);
  const mix0 = await page.evaluate(() => __demo.audio.mixStats());
  ev.mix = { chain: { compressor: mix0.compressor, reverb: mix0.reverb, panners: mix0.panners, voices: mix0.voices } };
  check('A4a master DynamicsCompressor is in the graph with production settings', !!mix0.compressor && mix0.compressor.kind === 'DynamicsCompressorNode' && mix0.compressor.threshold === -16 && Math.abs(mix0.compressor.ratio - 3.2) < 1e-4 && mix0.compressor.knee === 20 && Math.abs(mix0.compressor.attack - 0.008) < 1e-5 && Math.abs(mix0.compressor.release - 0.24) < 1e-4 && Number.isFinite(mix0.compressor.reduction), mix0.compressor);
  check('A4b ConvolverNode reverb send exists (procedural 1.5 s stereo impulse; music/sfx/ambient sends > 0)', !!mix0.reverb && mix0.reverb.kind === 'ConvolverNode' && mix0.reverb.impulseSec === 1.5 && mix0.reverb.channels === 2 && mix0.reverb.send.music > 0 && mix0.reverb.send.sfx > 0 && mix0.reverb.send.ambient > 0 && mix0.reverb.return > 0, mix0.reverb);
  check('A4c HRTF PannerNode bank present for world cues (collisions / gulls)', !!mix0.panners && mix0.panners.kind === 'PannerNode' && mix0.panners.panningModel === 'HRTF' && mix0.panners.count === 2 && mix0.panners.used > 0, mix0.panners);

  const meterSample = (ms) => page.evaluate(async (ms) => { let mp = 0, mr = 0, sp = 0, mm = 0; const t0 = performance.now(); while (performance.now() - t0 < ms) { const m = __demo.audio.meter(); mp = Math.max(mp, m.master.peak); mr = Math.max(mr, m.music.peak); sp = Math.max(sp, m.sfx.peak); mm = Math.max(mm, m.music.rms); await new Promise(r => setTimeout(r, 10)); } return { masterPeak: mp, musicPeak: mr, musicRmsMax: mm, sfxPeak: sp }; }, ms);
  const idleMeter = await meterSample(600);
  const duckRun = await page.evaluate(async () => {
    const before = __demo.audio.mixStats();
    // world position near the listener (camera + right 3 m + forward 8 m) so the HRTF distance model is at ~refDistance
    const cam = __demo._camera, p = cam.position, m = cam.matrixWorld.elements, fx = -m[8], fz = -m[10];
    const recBullet = __demo.audio.play('collision_heavy', { variant: 0, x: p.x + 3 + fx * 8, y: p.y - 1, z: p.z + 3 + fz * 8 });
    const samples = []; const t0 = performance.now();
    while (performance.now() - t0 < 480) { const m = __demo.audio.mixStats(); const mt = __demo.audio.meter(); samples.push({ t: Math.round(performance.now() - t0), duck: m.duck.actual, sfxPeak: mt.sfx.peak, musicPeak: mt.music.peak, musicRms: mt.music.rms }); await new Promise(r => setTimeout(r, 12)); }
    return { recBullet, beforeDuck: before.duck, samples };
  });
  await sleep(1200);
  const duckAfter = await page.evaluate(() => __demo.audio.mixStats().duck);
  const minDuck = Math.min(...duckRun.samples.map(s => s.duck)), maxSfxDuringDuck = Math.max(...duckRun.samples.map(s => s.sfxPeak));
  ev.mix.duck = { idleMeter, before: duckRun.beforeDuck, rec: duckRun.recBullet, minDuck, maxSfxDuringDuck, after: duckAfter, samples: duckRun.samples.filter((_, i) => i % 3 === 0) };
  check('A4d SFX duck: collision_heavy envelope pulls music duck gain from 1.0 down to <=0.50 then recovers >=0.95', Math.abs(duckRun.beforeDuck.actual - 1) < 0.03 && minDuck <= 0.5 && duckAfter.actual >= 0.95 && duckAfter.count > duckRun.beforeDuck.count && duckRun.recBullet.ok === true && maxSfxDuringDuck > 0.005 && idleMeter.musicPeak > 0.005, { before: duckRun.beforeDuck, minDuck, maxSfxDuringDuck, after: duckAfter, idleMeter });
  const duckApi = await page.evaluate(async () => { const b = __demo.audio.mixStats().duck.actual; const info = __demo.audio.duck(0.5, 240, 160); await new Promise(r => setTimeout(r, 70)); const mid = __demo.audio.mixStats().duck; await new Promise(r => setTimeout(r, 1100)); const end = __demo.audio.mixStats().duck; return { b, info, mid, end }; });
  ev.mix.duckApi = duckApi;
  check('A4e manual duck(0.5, 240ms) is measurable on the same music-duck node and releases', duckApi.mid.amount === 0.5 && duckApi.mid.actual <= 0.52 && duckApi.mid.actual >= 0.44 && duckApi.end.actual >= 0.95, duckApi);

  const pauseRes = {};
  pauseRes.cmd = await page.evaluate(() => __demo.pause()); await sleep(500);
  pauseRes.paused = await page.evaluate(() => ({ audio: __demo.audioState(), ctx: __demo.audio.mixStats().context, layers: __demo.audio.layers(), metres: __demo.audio.meter() }));
  pauseRes.resumeCmd = await page.evaluate(() => __demo.resume()); await sleep(800);
  pauseRes.resumed = await page.evaluate(() => ({ audio: __demo.audioState(), ctx: __demo.audio.mixStats().context, layers: __demo.audio.layers() }));
  ev.pauseResume = pauseRes;
  check('A4f pause suspends the AudioContext (M2), resume re-enters running with the same layer state and live music', pauseRes.cmd === true && pauseRes.paused.audio.context === 'suspended' && pauseRes.paused.ctx === 'suspended' && pauseRes.paused.layers.state === 'cruise' && pauseRes.resumeCmd === true && pauseRes.resumed.audio.context === 'running' && pauseRes.resumed.layers.actual.pad > 0.95, { paused: { context: pauseRes.paused.audio.context, pausedByUI: pauseRes.paused.audio.pausedByUI, state: pauseRes.paused.layers.state }, resumed: { context: pauseRes.resumed.audio.context, state: pauseRes.resumed.layers.state, actual: pauseRes.resumed.layers.actual } });

  // ================= A5: 30 s driving node budget, steady state after warm-up, pool recovery =================
  await page.evaluate(() => { __demo.audio.stopAll(); });
  await sleep(350);
  const drive = await page.evaluate(async () => {
    __demo.setThrottle(0); __demo.setSteer(0); __demo.setHandbrake(false);
    __demo.teleport(-1040, 505.5, 1.571);
    await new Promise(r => setTimeout(r, 120));
    const base = __demo.audio.mark(); const gBase = { ...window.__m4Create }; const playsBase = __demo.audio.mixStats().plays;
    __demo.setThrottle(1);
    const samples = []; const t0 = performance.now(); let i = 0;
    while (performance.now() - t0 < 30000) {
      await new Promise(r => setTimeout(r, 250));
      let mp = 0, mm = 0, sp = 0;
      for (let k = 0; k < 8; k++) { const m = __demo.audio.meter(); mp = Math.max(mp, m.master.peak); mm = Math.max(mm, m.music.peak); sp = Math.max(sp, m.sfx.peak); await new Promise(r => setTimeout(r, 14)); }
      const st = __demo.state(); const l = __demo.audio.layers(); const ns = __demo.audio.nodeStats(); const ms = __demo.audio.mixStats();
      samples.push({ t: +((performance.now() - t0) / 1000).toFixed(2), kmh: st.speedKmh, state: l.state, gear: ms.drive.gear, plays: ms.plays - playsBase, runtimeCreated: ns.runtimeCreated, sinceMark: ns.sinceMark, active: ms.voices.active, masterPeak: mp, musicPeak: mm, sfxPeak: sp, duck: ms.duck.actual, driftHeat: ms.drive.driftHeat });
      i++;
    }
    __demo.setThrottle(0); __demo.setSteer(0); __demo.setHandbrake(false);
    await new Promise(r => setTimeout(r, 300));
    const end = __demo.audio.nodeStats(); const gEnd = { ...window.__m4Create }; const gDelta = {};
    for (const k of Object.keys(gEnd)) gDelta[k] = gEnd[k] - (gBase[k] || 0);
    const gTotal = Object.values(gDelta).reduce((a, b) => a + b, 0);
    const plays = __demo.audio.lastPlays(); const inWin = plays.filter(p => p.ok && p.atMs >= base.markAtMs);
    return { base, end, gBase, gEnd, gDelta, gTotal, samples, playsBase, playsEnd: __demo.audio.mixStats().plays, cuesPlayed: [...new Set(inWin.map(p => p.cue))], endStats: __demo.audio.mixStats() };
  });
  const maxKmh = Math.max(...drive.samples.map(s => s.kmh)), maxGear = Math.max(...drive.samples.map(s => s.gear)), statesSeen = [...new Set(drive.samples.map(s => s.state))];
  ev.nodes = { window30s: { base: drive.base, end: drive.end, globalDelta: drive.gDelta, globalDeltaTotal: drive.gTotal, maxKmh, maxGear, statesSeen, cuesPlayed: drive.cuesPlayed, plays: drive.playsEnd - drive.playsBase, maxMusicPeak: Math.max(...drive.samples.map(s => s.musicPeak)), maxMasterPeak: Math.max(...drive.samples.map(s => s.masterPeak)), maxSfxPeak: Math.max(...drive.samples.map(s => s.sfxPeak)), samples: drive.samples } };
  const oldBaseline = existsSync(`${DIR}/legacy-nodes.json`) ? JSON.parse(readFileSync(`${DIR}/legacy-nodes.json`, 'utf8')) : null;
  const oldTotal = (oldBaseline && oldBaseline.total) || 1592;
  ev.nodes.legacyComparison = { measuredOld: oldBaseline && oldBaseline.counts, measuredOldTotal: oldTotal, playerReportOld: { gain: 604, biquad: 519, osc: 469, total: 1592 }, newTotal: drive.gTotal, deltaByType: drive.gDelta, ratioVsMeasuredOld: +(oldTotal / Math.max(1, drive.gTotal)).toFixed(2) };
  const onlyBufferSources = Object.entries(drive.gDelta).every(([k, v]) => k === 'BufferSourceNode' || v === 0);
  check('A5a 30 s of real driving + score: music creates 0 nodes per beat; only one-shot BufferSources for world/spatial foley (<=64 total, >=25x below old engine)', maxKmh >= 60 && maxGear >= 3 && drive.playsEnd - drive.playsBase >= 5 && drive.cuesPlayed.includes('gear_shift') && drive.gTotal === drive.end.sinceMark && onlyBufferSources && drive.gTotal <= 64 && drive.gTotal > 0 && drive.end.musicNodesPerBeat === 0 && drive.end.pooledVoiceNodesPerTrigger === 0 && drive.end.worldSlotSourceNodesPerTrigger === 1 && statesSeen.includes('cruise') && Math.max(...drive.samples.map(s => s.musicPeak)) > 0.005 && Math.max(...drive.samples.map(s => s.masterPeak)) > 0.02, { maxKmh, maxGear, statesSeen, cuesPlayed: drive.cuesPlayed, plays: drive.playsEnd - drive.playsBase, globalDelta: drive.gDelta, globalDeltaTotal: drive.gTotal, internalSinceMark: drive.end.sinceMark, initNodes: drive.end.initTotal, musicNodesPerBeat: drive.end.musicNodesPerBeat, measuredOldTotal: oldTotal, ratioVsMeasuredOld: +(oldTotal / Math.max(1, drive.gTotal)).toFixed(1), maxMusicPeak: Math.max(...drive.samples.map(s => s.musicPeak)) });

  const warm = await page.evaluate(async () => {
    const names = __demo.audio.cueNames(), cues = __demo.audio.cues(); const nap = ms => new Promise(r => setTimeout(r, ms));
    for (const c of cues) for (let v = 0; v < c.variants; v++) { __demo.audio.play(c.name, { variant: v }); await nap(14); }
    await nap(1600); __demo.audio.stopAll(); await nap(400);
    const afterWarm = __demo.audio.nodeStats(); const alloc = __demo.audio.mixStats().voices;
    const mark1 = __demo.audio.mark();
    for (const c of cues) for (let v = 0; v < c.variants; v++) { __demo.audio.play(c.name, { variant: v }); await nap(8); }
    await nap(150); __demo.audio.stop('tire_squeal'); await nap(350);
    const afterRepeat = __demo.audio.nodeStats();
    const in1 = __demo.audio.lastPlays().filter(p => p.ok && p.atMs >= mark1.markAtMs);
    const repeatSlotPlays = in1.filter(p => p.pool === 'world' || p.pool === 'spatial').length;
    const repeatPersistentPlays = in1.filter(p => p.pool === 'ui' || p.pool === 'tire').length;
    // 3 s of driving after warm-up: only one-shot BufferSources for world/spatial triggers, never new Gain/Osc/Biquad
    __demo.teleport(-1040, 505.5, 1.571); __demo.setThrottle(1); await nap(3000); __demo.setThrottle(0); await nap(250);
    const afterDrive = __demo.audio.nodeStats();
    const in2 = __demo.audio.lastPlays().filter(p => p.ok && p.atMs >= mark1.markAtMs);
    const totalSlotPlays = in2.filter(p => p.pool === 'world' || p.pool === 'spatial').length;
    const totalPersistentPlays = in2.filter(p => p.pool === 'ui' || p.pool === 'tire').length;
    return { afterWarm, alloc, afterRepeat, afterDrive, repeatSlotPlays, repeatPersistentPlays, totalSlotPlays, totalPersistentPlays, ring: __demo.audio.lastPlays().length, buffers: __demo.audio.nodeStats().buffersGenerated };
  });
  ev.nodes.warm = warm;
  const bd = (a, b, t) => (b.byType[t] || 0) - (a.byType[t] || 0);
  const warmOk = warm.afterWarm.buffersGenerated === 43 && warm.alloc.allocated === 25 && warm.alloc.capacity === 25 && warm.repeatPersistentPlays === 11 && warm.repeatSlotPlays >= 32
    && warm.afterRepeat.sinceMark === warm.repeatSlotPlays && bd(warm.afterWarm, warm.afterRepeat, 'BufferSourceNode') === warm.repeatSlotPlays && bd(warm.afterWarm, warm.afterRepeat, 'GainNode') === 0 && bd(warm.afterWarm, warm.afterRepeat, 'OscillatorNode') === 0 && bd(warm.afterWarm, warm.afterRepeat, 'BiquadFilterNode') === 0 && warm.afterRepeat.total - warm.afterWarm.total === warm.repeatSlotPlays
    && warm.afterDrive.sinceMark === warm.totalSlotPlays && bd(warm.afterWarm, warm.afterDrive, 'BufferSourceNode') === warm.totalSlotPlays && bd(warm.afterWarm, warm.afterDrive, 'GainNode') === 0 && bd(warm.afterWarm, warm.afterDrive, 'OscillatorNode') === 0 && bd(warm.afterWarm, warm.afterDrive, 'BiquadFilterNode') === 0 && warm.totalPersistentPlays === warm.repeatPersistentPlays;
  check('A5b after warming every cue: UI/tire repeats create 0 nodes; each world/spatial trigger creates exactly 1 BufferSource (no Gain/Osc/Biquad), including 3 s driving; 43/43 variants cached', warmOk, { afterWarm: { total: warm.afterWarm.total, runtimeCreated: warm.afterWarm.runtimeCreated, buffers: warm.afterWarm.buffersGenerated }, repeat: { persistentPlays: warm.repeatPersistentPlays, slotPlays: warm.repeatSlotPlays, sinceMark: warm.afterRepeat.sinceMark, bufferDelta: bd(warm.afterWarm, warm.afterRepeat, 'BufferSourceNode'), gainDelta: bd(warm.afterWarm, warm.afterRepeat, 'GainNode') }, drive3s: { totalSlotPlays: warm.totalSlotPlays, persistentPlays: warm.totalPersistentPlays, sinceMark: warm.afterDrive.sinceMark, bufferDelta: bd(warm.afterWarm, warm.afterDrive, 'BufferSourceNode'), gainDelta: bd(warm.afterWarm, warm.afterDrive, 'GainNode') }, pools: warm.alloc.pools, ring: warm.ring });

  const leak = await page.evaluate(async () => {
    const nap = ms => new Promise(r => setTimeout(r, ms));
    __demo.setThrottle(0); __demo.setSteer(0); __demo.setHandbrake(false);
    const before = __demo.audio.nodeStats();
    __demo.audio.play('tire_squeal'); for (const n of ['complete', 'fail', 'wave_crash', 'wind_gust', 'collision_heavy', 'gull_cry']) __demo.audio.play(n);
    await nap(120); const mid = { active: __demo.audio.active().length, looping: __demo.audio.mixStats().voices.looping, voices: __demo.audio.mixStats().voices };
    const stopped = __demo.audio.stopAll(); await nap(450);
    const after = { active: __demo.audio.active(), voices: __demo.audio.mixStats().voices, nodes: __demo.audio.nodeStats() };
    return { before, mid, stopped, after };
  });
  ev.nodes.leak = leak;
  check('A5c stopAll() releases every pooled voice: active=0, looping=0, pools stay at fixed 25/25 capacity (no growth/leak); the 6 world/spatial cues added only 6 BufferSources', leak.mid.active >= 7 && leak.mid.looping >= 1 && leak.stopped >= 7 && leak.after.active.length === 0 && leak.after.voices.active === 0 && leak.after.voices.looping === 0 && leak.after.voices.allocated === 25 && leak.after.voices.capacity === 25 && Object.values(leak.after.voices.pools).every(p => p.active === 0 && p.looping === 0 && p.allocated === p.capacity) && leak.after.nodes.byType.BufferSourceNode - leak.before.byType.BufferSourceNode === 6 && leak.after.nodes.byType.GainNode === leak.before.byType.GainNode && leak.after.nodes.byType.OscillatorNode === leak.before.byType.OscillatorNode && leak.after.nodes.byType.BiquadFilterNode === leak.before.byType.BiquadFilterNode, { mid: { active: leak.mid.active, looping: leak.mid.looping }, stopped: leak.stopped, after: { active: leak.after.voices.active, loops: leak.after.voices.looping, allocated: leak.after.voices.allocated, capacity: leak.after.voices.capacity, pools: leak.after.voices.pools, bufferSourceDelta: leak.after.nodes.byType.BufferSourceNode - leak.before.byType.BufferSourceNode, gainDelta: leak.after.nodes.byType.GainNode - leak.before.byType.GainNode } });

  // final hygiene
  const end = await page.evaluate(async () => { for (const [k, v] of Object.entries({ sensitivity: 1, invertY: false, fov: 70, master: 80, music: 70, engine: 80, quality: 'auto', fullscreen: false })) await __demo.setSetting(k, v); return { errors: __demo.errors.slice(), sfx: __demo.sfxState(), version: __demo.version, uid: __demo.uiState(), state: { radio: __demo.state().radio, muted: __demo.state().muted, rpm: __demo.state().rpm } }; });
  ev.end = end; ev.pageLogs = page.logs.slice(-20);
  check('A6-pre zero new runtime errors / console errors across the M4 bench', end.errors.length === 0 && page.logs.filter(l => /\[pageerror\]|\[console\.error\]/.test(l)).length === 0 && end.version === '1.0.0' && end.state.radio === true && end.state.muted === false, { errors: end.errors, logs: ev.pageLogs });
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(c => c.pass).length;
  ev.checks = checks; ev.summary = { passed, total, allPass: passed === total };
} catch (e) {
  ev.fatal = String((e && e.stack) || e); console.error('FATAL', ev.fatal);
  if (page) { try { ev.errorsAtFatal = await page.evaluate(() => window.__demo && window.__demo.errors); ev.logsAtFatal = page.logs.slice(-15); } catch (_) {} }
} finally {
  try { writeFileSync(`${DIR}/m4-audio-report.json`, JSON.stringify(ev, null, 1)); } catch (e) { console.error('report write failed', e); }
  await stopChrome(ctx);
}
const list = Object.entries(checks); const passed = list.filter(([, c]) => c.pass).length;
console.log(`\nM4 AUDIO: ${passed}/${list.length} checks passed -> ${DIR}/m4-audio-report.json`);
for (const [k, c] of list) if (!c.pass) console.log('  FAILED:', k, JSON.stringify(c.detail));
process.exit(ev.fatal || passed !== list.length ? 1 : 0);
