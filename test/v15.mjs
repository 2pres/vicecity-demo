// v1.5 regression bench for the three P0 issues of the player report.
//
//   node v15.mjs               Node part + FULL browser part on the GPU tier. The bench spawns its own
//   node v15.mjs --soft        chrome-headless-shell through lib.mjs startChrome({ headless: true, gpu }) — no window,
//                              cursor-safe; gpu:true swaps --use-angle=swiftshader for d3d11 (real Intel GPU).
//   node v15.mjs --short       Node part + a short browser smoke (~40 s drives) on the software tier.
//   node v15.mjs --node        Node part only (pure logic layer, no browser): lane graph has no dead end, 30-minute
//                              traffic/ped simulation with zero faults, fault injection, capsule collider, continuous
//                              terrain flattening under the hill road, the real ribbon builder.
//   (--gpu / --soft / --port N override the tier / port; the spawned browser is tree-killed by stopChrome on exit.)
// Full browser part: ribbon-above-terrain check over the whole hill road, ≥ 3 min of real-key hill driving, 5 min
// mixed-district stress, live fault injection, screenshots (hill road at y≈14/53/79 m, hilltop chase/cockpit → shots/v15-*.png).
// Input goes through lib.mjs domClick/domKey (in-page DOM events, no CDP Input); pointer lock is released after start.
// Exit code 0 only when every check passes.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const SHORT = argv.includes('--short'), NODE_ONLY = argv.includes('--node');
const GPU = argv.includes('--gpu') ? true : argv.includes('--soft') ? false : !SHORT;
const PORT = +arg('--port', GPU ? 9334 : 9333);
const results = [];
const check = (name, pass, detail) => { results.push({ name, pass: !!pass, detail }); console.log((pass ? 'PASS ' : 'FAIL ') + name + ' — ' + detail); };

// ---------------------------------------------------------------------------------------------- Node part
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const pure = html.match(/\/\/\[\[PURE-START\]\]([\s\S]*?)\/\/\[\[PURE-END\]\]/);
if (!pure) throw new Error('PURE layer not found in index.html');
const L = new Function(pure[1] + '\nreturn { STREETS, LANES, CONNECTORS, JUNCTIONS, HILL_ROAD_PTS, OVERLOOK, HILL, makeTraffic, stepTraffic, makePeds, stepPeds, surfaceH, terrainH, hillRoadNearest, collideAt, nearestLaneState, SIM_ERRORS, setSink: f => { simErrorSink = f; } };')();
console.log(`[node] streets=${L.STREETS.length} lanes=${L.LANES.length} connectors=${L.CONNECTORS.length} junctions=${L.JUNCTIONS.size}`);

// 1. lane graph: the v1.4 bug was a lane with next=[] (Hill Rd forward, end junction null) → CONNECTORS[undefined]
{
  const emptyNext = L.LANES.filter(l => l.next.length === 0);
  check('graph: no lane with an empty next list', emptyNext.length === 0, `${emptyNext.length} dead-end lanes (v1.4 had 1: Hill Rd fwd)`);
  const badRev = L.LANES.filter(l => !(L.LANES[l.rev] && L.LANES[l.rev].rev === l.id && L.LANES[l.rev].street === l.street && L.LANES[l.rev] !== l));
  check('graph: every lane has a valid reverse lane', badRev.length === 0, `${badRev.length} bad rev links`);
  const dangling = L.CONNECTORS.filter(c => !L.LANES[c.to] || !L.LANES[c.to].pts || !L.LANES[c.from]);
  check('graph: no dangling connector', dangling.length === 0, `${dangling.length} dangling of ${L.CONNECTORS.length}`);
  const hill = L.STREETS.find(s => s.kind === 'hill');
  const summit = hill.jb;
  const uturn = L.CONNECTORS.filter(c => L.LANES[c.from].street === hill && L.LANES[c.to].street === hill && L.LANES[c.from].id < L.LANES[c.to].id && L.LANES[c.from].end === summit && L.LANES[c.to].start === summit);
  check('graph: hill road dead end is a junction with a U-turn connector onto the return lane', !!summit && summit.noPad === true && uturn.length === 1, `jb=${summit ? `(${summit.x},${summit.z}) hw=${summit.hw} noPad=${summit.noPad}` : 'null'} u-turn connectors=${uturn.length}${uturn[0] ? ` (${uturn[0].from}→${uturn[0].to}, ${uturn[0].info.L.toFixed(1)} m)` : ''}`);
  const noExit = L.LANES.filter(l => !l.next.some(id => L.CONNECTORS[id] && L.LANES[L.CONNECTORS[id].to]));
  check('graph: every lane has a connector exit (fallback U-turn not needed in normal traffic)', noExit.length === 0, `${noExit.length} lanes without connector exit`);
}
// 2. 30-minute traffic + pedestrians: no fault, every agent on a valid segment, the new return lane really gets used
{
  const sink = []; L.setSink(r => sink.push(r));
  const cars = L.makeTraffic(28), peds = L.makePeds(52);
  const hillFwd = L.LANES.findIndex(l => l.street.kind === 'hill' && l.end && l.end.noPad), hillBack = hillFwd + 1;
  let bad = 0, backUsed = 0, uturnFrames = 0; const backCars = new Set();
  for (let f = 0; f < 60 * 1800; f++) {
    L.stepTraffic(cars, 1 / 60, null); L.stepPeds(peds, 1 / 60);
    for (const c of cars) {
      if (!c.seg || !c.seg.pts || !c.seg.info || !Number.isFinite(c.x) || !Number.isFinite(c.y)) bad++;
      if (c.seg && c.seg.id === hillBack) { backUsed++; backCars.add(c); }
      if (c.seg && !c.isLane && c.seg.from === hillFwd) uturnFrames++;
    }
  }
  check('sim 30 min: zero simulation faults', L.SIM_ERRORS.length === 0 && sink.length === 0, `SIM_ERRORS=${L.SIM_ERRORS.length} sink=${sink.length}`);
  check('sim 30 min: every NPC car kept a valid segment/position', bad === 0, `${bad} bad samples over ${28 * 60 * 1800} car-frames`);
  check('sim 30 min: cars use the summit U-turn and come back down the hill', uturnFrames > 0 && backCars.size > 0, `${backCars.size} cars on the return lane, ${uturnFrames} frames on the U-turn connector (v1.4: impossible, crash instead)`);
  const okPeds = peds.every(p => p.path && p.path.pts && Number.isFinite(p.x));
  check('sim 30 min: pedestrians valid', okPeds, `${peds.length} peds`);
}
// 3. fault injection on the pure layer (what the acceptance test does live in the browser)
{
  const cars = L.makeTraffic(28); for (let f = 0; f < 600; f++) L.stepTraffic(cars, 1 / 60, null);
  L.SIM_ERRORS.length = 0;
  const v = cars[7], px = v.x, pz = v.z, laneBefore = v.seg.id; v.seg = undefined;
  for (let f = 0; f < 60; f++) L.stepTraffic(cars, 1 / 60, null);
  const rec = L.SIM_ERRORS[0];
  check('inject seg=undefined: fault recorded, car degraded onto a lane, loop continues', L.SIM_ERRORS.length === 1 && /TypeError/.test(rec && rec.type) && v.seg && v.seg.pts && v.isLane && Math.hypot(v.x - px, v.z - pz) < 6,
    `errors=${L.SIM_ERRORS.length} ${rec ? `${rec.type}: ${rec.msg} ctx=${JSON.stringify(rec.ctx)}` : ''} → seg=${v.seg && v.seg.id} (was lane ${laneBefore}) moved=${Math.hypot(v.x - px, v.z - pz).toFixed(1)}m`);
  L.SIM_ERRORS.length = 0; const v2 = cars[9]; v2.seg.next.push(99999); v2.s = v2.seg.info.L - 0.01; v2.v = 10;
  for (let f = 0; f < 30; f++) L.stepTraffic(cars, 1 / 60, null);
  check('inject bogus connector id: filtered without error', L.SIM_ERRORS.length === 0 && v2.seg && v2.seg.pts, `errors=${L.SIM_ERRORS.length} seg=${v2.seg && v2.seg.id}`);
  // a sweep of corrupt states: every one must be either caught+logged+repaired, or (by design) handled without a fault
  const corruptions = [
    ['seg=null', 1, c => { c.seg = null; }], ['seg={}', 1, c => { c.seg = {}; }], ['info=null', 1, c => { c.seg = { id: 1, pts: [[0, 0]], info: null, next: [] }; }],
    ['pts=undefined (fake lane with no exit → logged as a graph defect, car reset)', 1, c => { c.seg = { id: 1, pts: undefined, info: { cum: [0, 1], L: 1 }, next: [] }; }],
    ['pos=NaN (self-heals on the next polyAt)', 0, c => { c.x = NaN; c.z = NaN; }], ['next=undefined at lane end (graceful U-turn)', 0, c => { c.seg = Object.assign({}, c.seg, { next: undefined }); c.s = c.seg.info.L; }]];
  const sweep = [];
  for (const [name, expect, corrupt] of corruptions) {
    L.SIM_ERRORS.length = 0; const c = cars[3 + sweep.length]; corrupt(c);
    for (let f = 0; f < 90; f++) L.stepTraffic(cars, 1 / 60, null);
    const valid = !!(c.seg && c.seg.pts && c.seg.info && Number.isFinite(c.x) && Number.isFinite(c.z) && Number.isFinite(c.s));
    sweep.push(`${name}:${L.SIM_ERRORS.length === expect && valid ? 'ok' : `FAIL(errors=${L.SIM_ERRORS.length},expect ${expect},valid=${valid})`}`);
  }
  check('inject sweep: each corrupt state → logged+repaired, or handled by design; car always valid afterwards', sweep.every(s => s.endsWith(':ok')), sweep.join(' '));
}
// 4. capsule collider (guardrails)
{
  const rail = [{ ax: 0, az: 0, bx: 10, bz: 0, r: 0.3 }];
  const hit = L.collideAt(5, 0.5, 0.4, rail), miss = L.collideAt(5, 1.2, 0.4, rail), cap = L.collideAt(10.5, 0, 0.4, rail), before = L.collideAt(-1, 0, 0.4, rail);
  check('capsule collider: hits along the bar and at the end cap, misses beyond reach', hit && hit.nz === 1 && Math.abs(hit.depth - 0.2) < 1e-9 && miss === null && cap && cap.nx === 1 && before === null, `hit=${JSON.stringify(hit)} miss=${miss} cap=${JSON.stringify(cap)}`);
}
// 5. continuous terrain flattening under the hill road (P0-2 root cause: nearest-vertex height → stepped cut)
{
  const P = L.HILL_ROAD_PTS; let maxMidGap = 0, maxLatAbove = 0, maxLatBelow = 0, maxOldGap = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], L2 = Math.hypot(b.x - a.x, b.z - a.z); if (L2 < 1) continue;
    for (const t of [0.25, 0.5, 0.75]) {
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, y = a.y + (b.y - a.y) * t;
      const r = L.hillRoadNearest(x, z);
      maxMidGap = Math.max(maxMidGap, Math.abs(r.y - y), r.d);                           // on the centreline: distance ~0, height = interpolated
      maxOldGap = Math.max(maxOldGap, Math.abs((t < 0.5 ? a.y : b.y) - y));               // what the v1.4 nearest-vertex rule returned
      const dx = (b.x - a.x) / L2, dz = (b.z - a.z) / L2;
      for (const side of [4, -4]) { const g = L.terrainH(x - dz * side, z + dx * side) - y; if (g > 0) maxLatAbove = Math.max(maxLatAbove, g); else maxLatBelow = Math.max(maxLatBelow, -g); }
    }
  }
  check('terrain: nearest-point height is continuous along the road (d≈0, y = interpolated)', maxMidGap < 0.02, `max |Δ| = ${maxMidGap.toFixed(4)} (v1.4 nearest-vertex error up to ${maxOldGap.toFixed(3)} m)`);
  check('terrain: under the whole carriageway (±4 m) the terrain never rises above the road height', maxLatAbove < 0.02, `max above = ${maxLatAbove.toFixed(4)} m (one sharp bend dips ${maxLatBelow.toFixed(3)} m below — harmless)`);
  // the car drives on surfaceH; along the centreline (past the city junction at the foot) it must equal the road height
  let maxSurf = 0; for (let i = 12; i < P.length; i += 3) maxSurf = Math.max(maxSurf, Math.abs(L.surfaceH(P[i].x, P[i].z) - P[i].y));
  check('terrain: surfaceH on the hill centreline = road height', maxSurf < 0.01, `max |Δ| = ${maxSurf.toFixed(4)} m`);
}
// 6. the real ribbon builder (render layer, THREE-free part) executed with the analytic terrainH standing in for the mesh
{
  const block = /\/\/ Hill road ribbon \(v1\.5, P0-2\)[\s\S]*?\n(\s+const arr = buckets\.hill[\s\S]*?)\n\s+continue;/.exec(html);
  if (!block) { check('ribbon builder: code block found in index.html', false, 'regex did not match'); }
  else {
    const fn = new Function('s', 'buckets', 'hillMeshY', 'lerp', block[1] + '\n return { arr, E };');
    const hill = L.STREETS.find(s => s.kind === 'hill'), buckets = { hill: [] };
    const lerp = (a, b, t) => a + (b - a) * t;
    const { arr, E } = fn(hill, buckets, (x, z) => L.terrainH(x, z), lerp);
    const tris = arr.length / 15;                                                     // 2 triangles × 3 vertices × 5 floats per strip segment
    const finite = arr.every(Number.isFinite);
    let maxMiter = 0, maxStep = 0, uvMono = true, minLift = Infinity, nanLift = 0;
    for (let i = 0; i < E.length; i++) {
      const e = E[i]; const m = Math.hypot(e.lx - (e.rx), e.lz - (e.rz)) / 2; maxMiter = Math.max(maxMiter, m);
      if (i) { const cx = (e.lx + e.rx) / 2, cz = (e.lz + e.rz) / 2, pc = E[i - 1], px = (pc.lx + pc.rx) / 2, pz = (pc.lz + pc.rz) / 2; maxStep = Math.max(maxStep, Math.hypot(cx - px, cz - pz)); uvMono = uvMono && e.v >= E[i - 1].v; }
      for (const [x, z, y] of [[e.lx, e.lz, e.ly], [e.rx, e.rz, e.ry]]) { const lift = y - L.terrainH(x, z); if (!Number.isFinite(lift)) nanLift++; else minLift = Math.min(minLift, lift); }
    }
    // centreline ±4 m must be inside the strip and above the analytic terrain by ≥ 0.1 (barycentric on the real triangles)
    const ribbonY = (x, z) => { for (let t = 0; t < tris; t++) { const o = t * 15; const ax = arr[o], ay = arr[o + 1], az = arr[o + 2], bx = arr[o + 5], by = arr[o + 6], bz = arr[o + 7], cx = arr[o + 10], cy = arr[o + 11], cz = arr[o + 12];
        const v0x = bx - ax, v0z = bz - az, v1x = cx - ax, v1z = cz - az, den = v0x * v1z - v1x * v0z; if (Math.abs(den) < 1e-12) continue;
        const v2x = x - ax, v2z = z - az, u = (v2x * v1z - v1x * v2z) / den, v = (v0x * v2z - v2x * v0z) / den;
        if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) return ay + u * (by - ay) + v * (cy - ay); } return null; };
    const P = L.HILL_ROAD_PTS; let samples = 0, off = 0, minGap = Infinity;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i], L2 = Math.hypot(b.x - a.x, b.z - a.z); if (L2 < 0.5) continue;
      const dx = (b.x - a.x) / L2, dz = (b.z - a.z) / L2, nx = -dz, nz = dx;
      for (let k = 0; k < L2; k += 1.5) for (const lat of [0, 4, -4]) { const x = a.x + dx * k + nx * lat, z = a.z + dz * k + nz * lat, ry = ribbonY(x, z); samples++; if (ry === null) { off++; continue; } minGap = Math.min(minGap, ry - L.terrainH(x, z)); }
    }
    check('ribbon builder: finite geometry, one continuous strip (shared mitered edge vertices, ≤3 m sections), no miter spikes', finite && tris === (E.length - 1) * 2 && maxMiter <= hill.hw / 0.5 + 1e-6 && uvMono && maxStep <= 3.6, `${E.length} cross-sections → ${tris} triangles, max half-width ${maxMiter.toFixed(2)} m (hw ${hill.hw}), max section ${maxStep.toFixed(2)} m, v monotonic=${uvMono}`);
    check('ribbon builder: every edge vertex sits ≥ 0.1 m above the analytic terrain', nanLift === 0 && minLift >= 0.1 - 1e-9, `min lift ${minLift.toFixed(3)} m`);
    check('ribbon builder: centreline ±4 m covered by the strip and ≥ 0.05 m above the terrain (analytic stand-in; the real-mesh check runs in the browser part)', off === 0 && minGap >= 0.05, `${samples} samples, ${off} off-strip, min gap ${minGap.toFixed(3)} m`);
  }
}
const nodeFails = results.filter(r => !r.pass).length;
console.log(`[node] ${results.length - nodeFails}/${results.length} passed`);
if (NODE_ONLY) { process.exit(nodeFails ? 1 : 0); }
// ---------------------------------------------------------------------------------------------- browser part
const { startChrome, stopChrome, newPage, shot, sleep, analyzePng, PAGE_URL, domClick, domKey } = await import('./lib.mjs');
const kd = (page, code) => domKey(page, code, 'keydown'), ku = (page, code) => domKey(page, code, 'keyup'), kp = (page, code) => domKey(page, code, 'press');
mkdirSync(SHOTS, { recursive: true });
const PI = Math.PI, wrap = a => { while (a > PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const dom = async page => page.evaluate(() => { const d = window.__demo, s = d.state(); return { s, errors: d.errors.slice(), pageFrames: s.frames }; });
// Hill road centreline rebuilt exactly like HILL_ROAD_PTS (keyboard steering targets only)
const line = (ax, az, bx, bz, step = 6) => { const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step)), out = []; for (let i = 0; i <= n; i++) out.push([ax + (bx - ax) * i / n, az + (bz - az) * i / n]); return out; };
const arc = (cx, cz, r, a0, a1, step = 4) => { const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * r / step)), out = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); } return out; };
const join = parts => { const out = []; for (const p of parts) for (const q of p) { const l = out[out.length - 1]; if (l && Math.hypot(l[0] - q[0], l[1] - q[1]) < 0.05) continue; out.push(q); } return out; };
const spiral = []; for (let i = 0; i <= 240; i++) { const u = i / 240, phi = 75 * PI / 180 - 4 * PI * u, d = 330 - 284 * u; spiral.push([-850 + d * Math.cos(phi), -800 + d * Math.sin(phi)]); }
const raw = join([line(-1050, -448, -800, -450), arc(-800, -467, 17, PI / 2, -PI / 2), line(-800, -484, -1040, -486), arc(-1040, -503, 17, PI / 2, 3 * PI / 2), line(-1040, -520, -820, -512), line(-820, -512, spiral[0][0], spiral[0][1]), spiral, line(spiral[240][0], spiral[240][1], -848, -766)]);
const PATH = raw.map((p, i) => { const a = raw[Math.max(0, i - 1)], b = raw[Math.min(raw.length - 1, i + 1)]; return { x: p[0], z: p[1], h: Math.atan2(b[0] - a[0], b[1] - a[1]), s: 0 }; });
for (let i = 1; i < PATH.length; i++) PATH[i].s = PATH[i - 1].s + Math.hypot(PATH[i].x - PATH[i - 1].x, PATH[i].z - PATH[i - 1].z);
const TOTAL = PATH[PATH.length - 1].s;
const pointAtS = s => { s = Math.max(0, Math.min(TOTAL, s)); let lo = 0, hi = PATH.length - 1; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (PATH[m].s < s) lo = m; else hi = m; } const a = PATH[lo], b = PATH[hi], t = (s - a.s) / Math.max(1e-6, b.s - a.s); return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, h: Math.atan2(b.x - a.x, b.z - a.z) }; };

const ctx = await startChrome({ headless: true, gpu: GPU, profile: GPU ? 'headless-gpu' : 'headless', port: PORT });
log('spawned', ctx.bin, 'gpu=' + GPU, 'port=' + PORT, 'external=' + ctx.external, 'shell=' + ctx.shell);
try {
  const page = await newPage(ctx.browser);
  await page.setViewport({ width: 1280, height: 720 });
  log('open', PAGE_URL, 'on', PORT);
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await page.waitForFunction('window.__demo && window.__demo.ready', { timeout: 90000 });
  // domClick = in-page click (no CDP Input event), pointer lock handed back at once. The drive below holds W/A/S/D as
  // in-page KeyboardEvents (domKey → window keydown/keyup with e.code), so the game's real input path runs without CDP Input.
  await domClick(page, '#start'); await sleep(600);
  // make sure the overlay is gone and we are in chase view
  if ((await dom(page)).s.camera !== 'chase') { await kp(page, 'KeyC'); await sleep(300); }
  const D0 = await dom(page);
  log('ready', JSON.stringify({ renderer: D0.s.renderer, soft: D0.s.softRenderer, fps: D0.s.fps, frames: D0.s.frames }));

  // ---- A. ribbon above the terrain mesh over the whole hill road (geometry, no pixels)
  {
    const r = await page.evaluate(() => {
      const { road, terrain } = window.__demo._hillRoad();
      const rp = road.geometry.attributes.position.array;              // non-indexed, 2 triangles per strip segment
      const tp = terrain.geometry.attributes.position.array, n = terrain.geometry.attributes.position.count;
      const gx1 = Math.round(Math.sqrt(n));                             // hill patch grid is square-ish (193×195 / 64×65): derive from positions instead
      // derive grid from the first row: count vertices sharing z of vertex 0
      const z0 = tp[2], x0 = tp[0]; let GX = 1; while (GX * 3 < tp.length && Math.abs(tp[GX * 3 + 2] - z0) < 1e-6) GX++;
      const rows = n / GX; const sw = (tp[(GX - 1) * 3] - x0) / (GX - 1), sh = (tp[(n - GX) * 3 + 2] - z0) / (rows - 1);
      const tx0 = x0, tz0 = z0;
      const meshY = (x, z) => {
        const ix = Math.max(0, Math.min(GX - 2, Math.floor((x - tx0) / sw))), iz = Math.max(0, Math.min(rows - 2, Math.floor((z - tz0) / sh)));
        const a = ix + GX * iz, b = a + GX, d = a + 1, c = d + GX;
        const tri = (i1, i2, i3) => { const X = [tp[i1 * 3], tp[i2 * 3], tp[i3 * 3]], Y = [tp[i1 * 3 + 1], tp[i2 * 3 + 1], tp[i3 * 3 + 1]], Z = [tp[i1 * 3 + 2], tp[i2 * 3 + 2], tp[i3 * 3 + 2]];
          const v0x = X[1] - X[0], v0z = Z[1] - Z[0], v1x = X[2] - X[0], v1z = Z[2] - Z[0], den = v0x * v1z - v1x * v0z; if (Math.abs(den) < 1e-9) return null;
          const v2x = x - X[0], v2z = z - Z[0], u = (v2x * v1z - v1x * v2z) / den, v = (v0x * v2z - v2x * v0z) / den;
          return (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) ? Y[0] + u * (Y[1] - Y[0]) + v * (Y[2] - Y[0]) : null; };
        return tri(a, b, d) ?? tri(b, c, d) ?? tp[a * 3 + 1];
      };
      const tris = rp.length / 9;
      const ribbonY = (x, z) => { for (let t = 0; t < tris; t++) { const o = t * 9; const ax = rp[o], ay = rp[o + 1], az = rp[o + 2], bx = rp[o + 3], by = rp[o + 4], bz = rp[o + 5], cx = rp[o + 6], cy = rp[o + 7], cz = rp[o + 8];
          const v0x = bx - ax, v0z = bz - az, v1x = cx - ax, v1z = cz - az, den = v0x * v1z - v1x * v0z; if (Math.abs(den) < 1e-12) continue;
          const v2x = x - ax, v2z = z - az, u = (v2x * v1z - v1x * v2z) / den, v = (v0x * v2z - v2x * v0z) / den;
          if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) return ay + u * (by - ay) + v * (cy - ay); } return null; };
      const pts = window.__demo.debugInfo().streets.find(s => s.kind === 'hill').pts;
      let samples = 0, missing = 0, minGap = Infinity, maxLift = 0, worst = null, offSample = null, sumLift = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.5) continue;
        const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, nx = -dz, nz = dx;
        for (let k = (i === 1 ? 1 : 0); k < L - 0.5; k += 2) for (const lat of [0, 4, -4]) {     // 1 m in from both ends: the end sections are strip boundaries
          const x = a[0] + dx * k + nx * lat, z = a[1] + dz * k + nz * lat;
          const ry = ribbonY(x, z); if (ry === null) { missing++; offSample = offSample || { x: +x.toFixed(1), z: +z.toFixed(1), lat, i, k }; continue; }
          const my = meshY(x, z); samples++; const gap = ry - my; sumLift += gap;
          if (gap < minGap) { minGap = gap; worst = { x: +x.toFixed(1), z: +z.toFixed(1), lat, ry: +ry.toFixed(3), my: +my.toFixed(3) }; }
          maxLift = Math.max(maxLift, gap);
        }
      }
      return { tris, grid: [GX, rows], samples, missing, offSample, minGap, maxLift, meanLift: sumLift / Math.max(1, samples), worst };
    });
    check('ribbon: hill road strip covers the whole centreline ±4 m (no sample falls off the strip)', r.missing === 0 && r.samples > 1000, `${r.samples} samples on ${r.tris} triangles, ${r.missing} off-strip ${JSON.stringify(r.offSample)}, terrain grid ${r.grid.join('×')}`);
    check('ribbon: asphalt sits above the drawn terrain everywhere (no cut-through)', r.missing === 0 && r.minGap >= 0.05, `min gap ${r.minGap.toFixed(3)} m at ${JSON.stringify(r.worst)}, mean ${(r.meanLift).toFixed(3)} m, max ${r.maxLift.toFixed(3)} m`);
  }

  // ---- B. real-key hill drive ≥ 3 min (player steps: start → C → teleport → hold W, steer with A/D, brake with S).
  // Must run BEFORE any __demo.view() call: view() parks the debug throttle/steer overrides at 0, and effectiveInput()
  // only falls back to the keyboard while those are null.
  // Autopilot = lane keeping: it drives the right-hand lane (2.25 m right of the centreline, where NPC traffic drives),
  // slows for the hairpins, keeps a gap behind slower NPCs ahead in that lane and never overtakes (the hill road now
  // has two-way traffic: the summit U-turn). Recovery when stuck behind a stopped NPC: F (nearest road), then a
  // forward teleport along the path — the run keeps exercising real driving either way.
  {
    const LANE_OFF = 2.25;                            // buildLanes: offsetPolyline(base, s.hw * 0.5), off > 0 = right of travel
    // right of travel for a path point with heading h (fx = sin h, fz = cos h) is (−fz, fx)·off, exactly like the page's NPC lanes
    const rightLane = s => { const p = pointAtS(s), fx = Math.sin(p.h), fz = Math.cos(p.h); return { x: p.x - fz * LANE_OFF, z: p.z + fx * LANE_OFF, h: p.h }; };
    const locate = s => { let gi = 0, gd = Infinity; for (let i = 0; i < PATH.length; i++) { const dd = (PATH[i].x - s.pos.x) ** 2 + (PATH[i].z - s.pos.z) ** 2; if (dd < gd) { gd = dd; gi = i; } } return { i: gi, d: Math.sqrt(gd), s: PATH[gi].s }; };
    await page.evaluate((x, z, h) => window.__demo.teleport(x, z, h), rightLane(PATH[6].s).x, rightLane(PATH[6].s).z, PATH[6].h);
    await sleep(700);
    const held = new Set();
    const hold = async (code, on) => { if (on && !held.has(code)) { await kd(page, code); held.add(code); } else if (!on && held.has(code)) { await ku(page, code); held.delete(code); } };
    const releaseAll = async () => { for (const c of held) await ku(page, c); held.clear(); };
    let lastFrames = (await dom(page)).s.frames, lastErrors = 0, framesMonotonic = true, errorFree = true, stuckSince = 0, fResets = 0, fwdJumps = 0, maxSpeed = 0, reachedTop = 0, maxY = 0, minFps = 1e9, samples = 0, lastLog = 0, driven = 0, lastS = null, stall = 0, maxStall = 0;
    const DUR = SHORT ? 40e3 : 190e3, t0 = Date.now();
    while (Date.now() - t0 < DUR) {
      const d = await dom(page), s = d.s;
      if (s.frames <= lastFrames) { stall++; maxStall = Math.max(maxStall, stall); if (stall >= 10) framesMonotonic = false; } else stall = 0; lastFrames = s.frames;
      if (d.errors.length > lastErrors) { errorFree = false; log('ERRORS', JSON.stringify(d.errors.slice(lastErrors))); } lastErrors = d.errors.length;
      minFps = Math.min(minFps, s.fps); maxSpeed = Math.max(maxSpeed, s.speedKmh); maxY = Math.max(maxY, s.pos.y); samples++;
      const loc = locate(s); if (lastS !== null && loc.s > lastS && loc.s - lastS < 30) driven += loc.s - lastS; lastS = loc.s;
      const atTop = Math.hypot(s.pos.x + 850, s.pos.z + 770) < 28 || (loc.s > TOTAL - 18 && loc.d < 20);
      if (atTop) { reachedTop++; await releaseAll(); const r = rightLane(PATH[6].s); await page.evaluate((x, z, h) => window.__demo.teleport(x, z, h), r.x, r.z, PATH[6].h); await sleep(600); continue; }
      if (loc.d > 12) { await releaseAll(); await kp(page, 'KeyF'); fResets++; await sleep(900); log('OFF_PATH → F', JSON.stringify({ pos: s.pos, d: +loc.d.toFixed(1) })); continue; }
      const v = s.speedKmh / 3.6, a1 = pointAtS(loc.s + 8), a2 = pointAtS(loc.s + 20), turn = Math.abs(wrap(a2.h - a1.h));
      let target = turn > 0.5 ? 8 : turn > 0.25 ? 12 : 17;
      const look = Math.max(4, Math.min(9, 4 + v * 0.45)), tgt = rightLane(loc.s + look);     // short look-ahead: a long one cuts across the r = 17 m hairpins
      // gap control behind NPCs in my lane (never overtake); oncoming NPCs in the other lane stop for the player by themselves
      const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      let gapAhead = Infinity, npcV = 0, blockedByNpc = false;
      for (const n of (await page.evaluate(() => window.__demo.npcs())).filter(n => n.type === 'car')) {
        const ax = n.pos.x - s.pos.x, az = n.pos.z - s.pos.z, along = ax * fx + az * fz, lat = Math.abs(-ax * fz + az * fx);
        if (along > 0 && along < 18 && lat < 3.2 && along < gapAhead) { gapAhead = along; npcV = n.speed; }
        if (along > 0 && along < 7 && lat < 5) blockedByNpc = true;
      }
      if (gapAhead < 14) target = Math.min(target, Math.max(0, Math.min(npcV * 0.95, (gapAhead - 5) * 0.9)));
      const err = wrap(Math.atan2(tgt.x - s.pos.x, tgt.z - s.pos.z) - s.heading);
      await hold('KeyD', err < -0.035); await hold('KeyA', err > 0.035);
      await hold('KeyW', v < target - 0.6); await hold('KeyS', v > target + 2.2);
      if (v < 0.8 && target > 1) {
        if (!stuckSince) stuckSince = Date.now();
        else if (Date.now() - stuckSince > 2500) {
          await releaseAll(); stuckSince = 0;
          if (blockedByNpc) { await kd(page, 'KeyS'); await sleep(1200); await ku(page, 'KeyS'); log('STUCK behind NPC → back off', JSON.stringify({ gap: +gapAhead.toFixed(1) })); }
          else { await kp(page, 'KeyF'); fResets++; await sleep(800); const s2 = await dom(page); if (s2.s.speedKmh < 1) { const j = rightLane(locate(s2.s).s + 40); await page.evaluate((x, z, h) => window.__demo.teleport(x, z, h), j.x, j.z, j.h); fwdJumps++; await sleep(600); } log('STUCK → recovery', JSON.stringify({ fResets, fwdJumps, gap: gapAhead === Infinity ? null : +gapAhead.toFixed(1) })); }
        }
      } else if (v >= 0.8) stuckSince = 0;
      if (Date.now() - lastLog > 15000) { lastLog = Date.now(); log('drive', JSON.stringify({ t: ((Date.now() - t0) / 1000) | 0, s: loc.s | 0, kmh: s.speedKmh, y: s.pos.y, target: +target.toFixed(1), gap: gapAhead === Infinity ? null : +gapAhead.toFixed(1), frames: s.frames, errors: d.errors.length })); }
      await sleep(70);
    }
    await releaseAll();
    const dEnd = await dom(page);
    check(`hill drive ${((Date.now() - t0) / 1000).toFixed(0)} s (real W/A/S/D, right-lane autopilot): frame counter never stalls`, framesMonotonic && dEnd.s.frames > D0.s.frames + 500, `${samples} probes, frames ${D0.s.frames}→${dEnd.s.frames}, min fps ${minFps}, max ${maxSpeed.toFixed(0)} km/h, distance driven ${driven | 0} m, maxY ${maxY.toFixed(1)} m, top ${reachedTop}×, F-resets ${fResets}, forward jumps ${fwdJumps}, max stall ${maxStall} probes`);
    check('hill drive: __demo.errors stays empty (no TypeError, nothing caught either)', errorFree && dEnd.errors.length === 0, `errors=${JSON.stringify(dEnd.errors)}`);
    check(SHORT ? 'hill drive (short): the car really drives the hairpins' : 'hill drive: the car really drove the hill (≥ 1.2 km along the road and climbed past y = 30 m)', SHORT ? driven > 400 : driven > 1200 && maxY > 30, `driven ${driven | 0} m, maxY ${maxY.toFixed(1)} m`);
  }

  // ---- C. screenshots of the three heights (same framing as the player's 40/41/42) + hilltop chase/cockpit (45/46)
  const whiteRatio = async (file) => { const buf = await shot(page, SHOTS + file); const st = await analyzePng(page, buf); return { file, mean: st.mean, maxChannel: st.maxChannel }; };
  const teleportShot = async (x, z, h, file) => { await page.evaluate((x, z, h) => window.__demo.teleport(x, z, h), x, z, h); await sleep(900); return whiteRatio(file); };
  if ((await dom(page)).s.camera !== 'chase') { await kp(page, 'KeyC'); await sleep(200); }
  const s14 = await teleportShot(-815.53, -1065.37, 4.632, 'v15-hill-y14-chase.png');
  const s53 = await teleportShot(-814.99, -614.02, 8.066, 'v15-hill-y53-chase.png');
  const s79 = await teleportShot(-743.7, -893.35, 10.324, 'v15-hill-y79-chase.png');
  check('shots: hill road at the three heights taken', true, `${s14.file}, ${s53.file}, ${s79.file}`);
  await page.evaluate(() => window.__demo.view('hilltop')); await sleep(1200);
  const hChase = await whiteRatio('v15-hilltop-chase.png');
  await kp(page, 'KeyC'); await sleep(1200);
  const hCock = await whiteRatio('v15-hilltop-cockpit.png');
  check('shots: hilltop chase + cockpit taken', (await dom(page)).s.camera === 'cockpit', `${hChase.file}, ${hCock.file}`);
  await kp(page, 'KeyC'); await sleep(300);

  // ---- D. 5-minute mixed stress: every district, teleport + drive + idle, cockpit toggles, exit/enter car.
  // view() leaves the throttle/steer overrides at 0, so driving here goes through setThrottle/setSteer (same physics).
  {
    const views = ['beach', 'oldtown', 'downtown', 'bridge', 'marina', 'hilltop'];
    let lastFrames = (await dom(page)).s.frames, mono = true, errFree = true, probes = 0, minFps = 1e9, maxKmh = 0, lastErrors = (await dom(page)).errors.length;
    let stall = 0, maxStall = 0; const probe = d => { probes++; if (d.s.frames <= lastFrames) { stall++; maxStall = Math.max(maxStall, stall); if (stall >= 10) mono = false; } else stall = 0; lastFrames = d.s.frames; if (d.errors.length > lastErrors) { errFree = false; log('ERRORS', JSON.stringify(d.errors.slice(lastErrors))); } lastErrors = d.errors.length; minFps = Math.min(minFps, d.s.fps); maxKmh = Math.max(maxKmh, d.s.speedKmh); };
    const DUR = SHORT ? 30e3 : 305e3; const t0 = Date.now(); let round = 0;
    while (Date.now() - t0 < DUR) {
      const v = views[round % views.length]; round++;
      await page.evaluate(n => window.__demo.view(n), v); await sleep(500);
      const driveMs = SHORT ? 2500 : 14000, t1 = Date.now(); let wob = 0;
      while (Date.now() - t1 < driveMs) {
        wob += 0.07;
        await page.evaluate((th, st) => { window.__demo.setThrottle(th); window.__demo.setSteer(st); }, Math.min(1, 0.5 + wob * 0.05), Math.sin(wob) * 0.35);
        await sleep(90); probe(await dom(page));
      }
      await page.evaluate(() => { window.__demo.setThrottle(0); window.__demo.setSteer(0); });
      if (!SHORT) {
        await kp(page, 'KeyC'); await sleep(400); await kp(page, 'KeyC'); await sleep(200);      // cockpit and back
        if (round % 3 === 0) { await kp(page, 'KeyE'); await sleep(300); await kd(page, 'KeyW'); await sleep(600); await ku(page, 'KeyW'); await sleep(200); await kp(page, 'KeyE'); await sleep(300); }   // exit, walk 3 m, re-enter
        const idle = Date.now(); while (Date.now() - idle < 6000) { await sleep(200); probe(await dom(page)); }
      }
    }
    const dEnd = await dom(page);
    check(`mixed stress ${((Date.now() - t0) / 1000).toFixed(0)} s (${round} district rounds): frame counter never stalls`, mono, `${probes} probes, min fps ${minFps}, max ${maxKmh.toFixed(0)} km/h, mode=${dEnd.s.mode}, max stall ${maxStall} probes`);
    check('mixed stress: __demo.errors gains no entry', errFree && dEnd.errors.length === lastErrors, `errors=${JSON.stringify(dEnd.errors)}`);
    check('mixed stress: the car actually drove in the districts', maxKmh > 30, `max ${maxKmh.toFixed(0)} km/h`);
  }

  // ---- E. live fault injection through the debug handle (acceptance criterion 2)
  {
    const before = await dom(page);
    const inj = await page.evaluate(() => {
      const t = window.__demo._traffic(); let k = -1, bd = -1; const s = window.__demo.state();
      for (let i = 0; i < t.length; i++) { const d = Math.hypot(t[i].x - s.pos.x, t[i].z - s.pos.z); if (d > bd) { bd = d; k = i; } }
      const c = t[k]; const snap = { k, seg: c.seg.id, isLane: c.isLane, x: c.x, z: c.z }; c.seg = undefined; return snap;
    });
    await sleep(2500);
    const after = await page.evaluate(k => { const d = window.__demo, c = d._traffic()[k]; return { frames: d.state().frames, errors: d.errors.slice(), simErrors: d._simErrors.map(r => ({ kind: r.kind, type: r.type, msg: r.msg, where: r.where, ctx: r.ctx })), car: { seg: c.seg && c.seg.id, isLane: c.isLane, hasPts: !!(c.seg && c.seg.pts), x: c.x, z: c.z } }; }, inj.k);
    const rec = after.simErrors.find(r => r.ctx && r.ctx.car === inj.k);
    check('inject: rendering loop keeps running after the fault', after.frames > before.s.frames + 10, `frames ${before.s.frames} → ${after.frames} in 2.5 s`);
    check('inject: fault is recorded in __demo.errors (not swallowed)', after.errors.length === before.errors.length + 1 && /\[traffic\] TypeError/.test(after.errors[after.errors.length - 1]), JSON.stringify(after.errors[after.errors.length - 1]));
    check('inject: that car was degraded onto a valid lane and keeps driving', after.car.hasPts && after.car.isLane && after.car.seg !== undefined && !!rec, `car #${inj.k} was on seg ${inj.seg}(lane=${inj.isLane}) → now lane ${after.car.seg}, simErrors ctx=${JSON.stringify(rec && rec.ctx)}`);
    const moved = await page.evaluate(k => { const c = window.__demo._traffic()[k]; return new Promise(res => { const x0 = c.x, z0 = c.z, v0 = c.v; setTimeout(() => res({ dist: Math.hypot(c.x - x0, c.z - z0), v0, v1: c.v }), 1500); }); }, inj.k);
    check('inject: recovered car moves again', moved.dist > 1, `moved ${moved.dist.toFixed(1)} m in 1.5 s, v ${moved.v0.toFixed(1)}→${moved.v1.toFixed(1)} m/s`);
  }
  const logs = page.logs.filter(l => !l.startsWith('[console.warning]'));
  check('browser: no pageerror / console.error / failed request in the whole run', logs.length === 0, JSON.stringify(logs.slice(0, 5)));
  writeFileSync(new URL('./v15-report.json', import.meta.url), JSON.stringify({ date: new Date().toISOString(), port: PORT, tier: GPU ? 'gpu (headless-shell --use-angle=d3d11)' : 'soft (headless-shell --use-angle=swiftshader)', bin: ctx.bin, external: ctx.external, short: SHORT, renderer: D0.s.renderer, softRenderer: D0.s.softRenderer, results }, null, 2));
} finally {
  await stopChrome(ctx);
}
const fails = results.filter(r => !r.pass).length;
console.log(`\n${results.length - fails}/${results.length} passed`);
process.exit(fails ? 1 : 0);
