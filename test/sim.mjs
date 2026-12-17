// Node simulation harness: extracts the PURE section of index.html and validates physics/layout without a browser.
import { readFileSync, writeFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const m = html.match(/\/\/\[\[PURE-START\]\]([\s\S]*?)\/\/\[\[PURE-END\]\]/);
if (!m) throw new Error('PURE section not found');
const src = m[1] + '\nexport { WORLD, BRIDGE, HILL, OVERLOOK, HILL_ROAD_PTS, STREETS, LANES, CONNECTORS, PED_PATHS, BUILDINGS, JUNCTIONS, terrainH, surfaceH, citySurfaceH, bridgeDeckY, hillRoadNearest, districtAt, nearestRoad, Car, makeTraffic, stepTraffic, makePeds, stepPeds, buildingColliders, collideAt, polyAt, CAR_SPEC };';
const P = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));

const results = [];
const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
function distToPolyline(pts, x, z) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1].x ?? pts[i - 1][0], az = pts[i - 1].z ?? pts[i - 1][1], bx = pts[i].x ?? pts[i][0], bz = pts[i].z ?? pts[i][1];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1, t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}
function onRoad(x, z, tol) {
  return P.STREETS.some(st => st.pts ? distToPolyline(st.pts, x, z) <= st.hw + tol : (() => {
    const dx = (st.b[0] - st.a[0]) / st.len, dz = (st.b[1] - st.a[1]) / st.len, px = x - st.a[0], pz = z - st.a[1];
    const along = px * dx + pz * dz, lat = Math.abs(px * dz - pz * dx);
    return along >= -1 && along <= st.len + 1 && lat <= st.hw + tol;
  })()) || [...P.JUNCTIONS.values()].some(J => Math.abs(x - J.x) <= J.hw + tol && Math.abs(z - J.z) <= J.hw + tol);
}
const check = (name, pass, detail) => { results.push({ name, pass: !!pass, detail }); console.log((pass ? 'PASS ' : 'FAIL ') + name + ' â€?' + detail); };

// ---- layout stats
console.log(`buildings=${P.BUILDINGS.length} streets=${P.STREETS.length} lanes=${P.LANES.length} connectors=${P.CONNECTORS.length} pedPaths=${P.PED_PATHS.length} hillPts=${P.HILL_ROAD_PTS.length}`);
check('building count 300-900', P.BUILDINGS.length >= 300 && P.BUILDINGS.length <= 900, String(P.BUILDINGS.length));
const towers = P.BUILDINGS.filter(b => b.style === 'tower'), olds = P.BUILDINGS.filter(b => b.style === 'old');
check('towers 15-40 floors', towers.length > 80 && towers.every(b => b.h >= 15 * 3.3 - 0.1 && b.h <= 40 * 3.3 + 0.1), `towers=${towers.length}`);
check('oldtown 3-8 floors & signs', olds.length > 40 && olds.every(b => b.h >= 3 * 3.4 - 0.1 && b.h <= 8 * 3.4 + 7.5), `old=${olds.length} signs=${olds.filter(b => b.sign >= 0).length}`);

// ---- terrain sanity
check('terrain: summit plateau â‰?0', Math.abs(P.terrainH(P.OVERLOOK.x, P.OVERLOOK.z) - P.HILL.H) < 0.1, P.terrainH(P.OVERLOOK.x, P.OVERLOOK.z).toFixed(3));
check('terrain: city 0', P.terrainH(0, 100) === 0, String(P.terrainH(0, 100)));
check('terrain: sea < -3', P.terrainH(0, 800) < -3, P.terrainH(0, 800).toFixed(2));
check('terrain: bay water', P.terrainH(760, 150) < -3, P.terrainH(760, 150).toFixed(2));
check('terrain: bayfront land', P.terrainH(540, 150) >= -0.01, P.terrainH(540, 150).toFixed(3));
check('terrain: island 1.0', Math.abs(P.terrainH(1025, 500) - 1) < 0.01, P.terrainH(1025, 500).toFixed(3));
check('terrain: beach waterline between 560 and 600', P.terrainH(0, 560) > -0.35 && P.terrainH(0, 600) < -0.35, `${P.terrainH(0, 560).toFixed(2)} / ${P.terrainH(0, 600).toFixed(2)}`);
check('bridge deck: mid 11, ends 0.03/1.0', Math.abs(P.bridgeDeckY(730) - 11) < 0.01 && Math.abs(P.bridgeDeckY(560) - 0.03) < 0.01 && Math.abs(P.bridgeDeckY(920) - 1) < 0.01, `${P.bridgeDeckY(730)} ${P.bridgeDeckY(560)} ${P.bridgeDeckY(920)}`);
check('surfaceH on bridge = deck', Math.abs(P.surfaceH(730, 500) - 11) < 0.01, P.surfaceH(730, 500).toFixed(2));
// hill road: drivable grade along the path
let maxGrade = 0, maxCross = 0;
for (let i = 1; i < P.HILL_ROAD_PTS.length; i++) {
  const a = P.HILL_ROAD_PTS[i - 1], b = P.HILL_ROAD_PTS[i], L = Math.hypot(b.x - a.x, b.z - a.z);
  if (L > 0.5) maxGrade = Math.max(maxGrade, Math.abs(b.y - a.y) / L);
  // cross-slope of terrain across the road at 4 m either side
  const dx = (b.x - a.x) / L, dz = (b.z - a.z) / L, nx = -dz, nz = dx;
  const hL = P.terrainH(b.x + nx * 4, b.z + nz * 4), hR = P.terrainH(b.x - nx * 4, b.z - nz * 4);
  maxCross = Math.max(maxCross, Math.abs(hL - b.y), Math.abs(hR - b.y));
}
check('hill road max grade < 9%', maxGrade < 0.09, (maxGrade * 100).toFixed(1) + '%');
check('hill road cross-flat < 0.5m', maxCross < 0.5, maxCross.toFixed(3));
check('hill road end height = plateau', Math.abs(P.HILL_ROAD_PTS.at(-1).y - P.HILL.H) < 0.5, P.HILL_ROAD_PTS.at(-1).y.toFixed(2));

// ---- lanes on road corridors
let laneBad = 0, laneSamples = 0;
for (const l of P.LANES) for (let s = 0; s < l.info.L; s += 10) {
  const q = P.polyAt(l.pts, l.info, s); laneSamples++;
  const ok = onRoad(q.x, q.z, 0.3);
  if (!ok) laneBad++;
}
check('lane samples inside road corridor', laneBad === 0, `${laneSamples} samples, ${laneBad} outside`);
// connector samples inside junction squares
let connBad = 0, connSamples = 0;
for (const c of P.CONNECTORS) for (let s = 0; s < c.info.L; s += 4) {
  const q = P.polyAt(c.pts, c.info, s); connSamples++;
  const ok = [...P.JUNCTIONS.values()].some(J => Math.abs(q.x - J.x) <= J.hw + 0.6 && Math.abs(q.z - J.z) <= J.hw + 0.6);
  if (!ok) connBad++;
}
check('connector samples inside junction squares', connBad === 0, `${connSamples} samples, ${connBad} outside`);

// ---- districts
const districts = {
  beach: [-200, 505, 0.03], oldtown: [-700, 364, 0.03], downtown: [0, 204, 0.03], bridge: [650, 504, 8], hilltop: [P.OVERLOOK.x, P.OVERLOOK.z, 80], marina: [-650, 520, 0.3]
};
for (const [k, [x, z, y]] of Object.entries(districts)) {
  const d = P.districtAt(x, z, y);
  check('district ' + k, d.toLowerCase().includes(k === 'hilltop' ? 'hilltop' : k.replace('oldtown', 'old town')), d);
}

// ---- car physics
const colliders = P.buildingColliders();
const sim = (car, secs, input, coll) => { const dt = 1 / 60; for (let i = 0; i < secs * 60; i++) car.step(dt, input, coll); return car; };
let car = new P.Car(-200, 505, Math.PI / 2);
sim(car, 4, { throttle: 1, steer: 0 }, null);
const v4 = car.speed() * 3.6;
check('0-4s throttle â†?â‰?0 km/h', v4 >= 80, v4.toFixed(1) + ' km/h');
sim(car, 16, { throttle: 1, steer: 0 }, null);
const v20 = car.speed() * 3.6;
check('20s throttle â†?â‰?50 km/h', v20 >= 150, v20.toFixed(1) + ' km/h');
check('top speed â‰?~210', v20 <= 215, v20.toFixed(1));
// 0-100 time
car = new P.Car(-200, 505, Math.PI / 2); let t100 = -1;
for (let i = 0; i < 60 * 10; i++) { car.step(1 / 60, { throttle: 1 }, null); if (t100 < 0 && car.speed() * 3.6 >= 100) t100 = i / 60; }
check('0-100 km/h â‰?3s (2.3-3.8)', t100 >= 2.3 && t100 <= 3.8, t100.toFixed(2) + ' s');
// steering
car = new P.Car(-200, 505, Math.PI / 2); sim(car, 3, { throttle: 1 }, null);
const h0 = car.h; sim(car, 2, { throttle: 0.6, steer: 1 }, null);
let dh = Math.abs(car.h - h0); dh = Math.min(dh, Math.abs(2 * Math.PI - dh));
check('steer 1 for 2s â†?Î”heading â‰?0.3 rad', dh >= 0.3, dh.toFixed(2) + ' rad, speed ' + (car.speed() * 3.6).toFixed(0));
// drift
car = new P.Car(-200, 505, Math.PI / 2); sim(car, 5, { throttle: 1 }, null);
sim(car, 1.0, { throttle: 0.5, steer: 1, handbrake: true }, null);
const velAng = Math.atan2(car.vx, car.vz); let sa = Math.abs(velAng - car.h); sa = Math.min(sa, Math.abs(2 * Math.PI - sa));
check('handbrake+steer slip angle â‰?0.15', sa >= 0.15, sa.toFixed(3) + ' rad, speed ' + (car.speed() * 3.6).toFixed(0) + ' km/h');
check('car.slip matches', Math.abs(car.slip) > 0.1, car.slip.toFixed(3));
// collision: pick a building near Beach Blvd north side facing S, place car 10 m in front facing it
const b = P.BUILDINGS.find(b => b.facing === 'S' && b.z < 500 && b.z > 460 && Math.abs(b.x + 200) < 150) || P.BUILDINGS.find(b => b.facing === 'S');
const frontZ = b.z + b.d / 2;
car = new P.Car(b.x, frontZ + 10, Math.PI); // heading -z (north) toward building
sim(car, 3, { throttle: 1 }, colliders);
const inside = car.x > b.x - b.w / 2 + 0.3 && car.x < b.x + b.w / 2 - 0.3 && car.z > b.z - b.d / 2 + 0.3 && car.z < b.z + b.d / 2 - 0.3;
check('collision: not inside building', !inside, `car z=${car.z.toFixed(2)} facade z=${frontZ.toFixed(2)} speed=${(car.speed() * 3.6).toFixed(0)}`);
check('collision: speed reduced', car.speed() < 3, (car.speed() * 3.6).toFixed(1) + ' km/h');
sim(car, 2, { throttle: -1 }, colliders);
check('reverse away after collision', car.z > frontZ + 3, `z=${car.z.toFixed(2)} (facade ${frontZ.toFixed(2)})`);
// F reset
const nr = P.nearestRoad(car.x, car.z, car.h);
check('nearestRoad returns a road point', P.surfaceH(nr.x, nr.z) > -0.3, `${nr.x.toFixed(1)},${nr.z.toFixed(1)} h=${nr.h.toFixed(2)}`);
// water wall: drive south from the promenade into the sea
car = new P.Car(0, 540, 0); sim(car, 6, { throttle: 1 }, null);
check('sea = invisible wall (car stays on land)', P.surfaceH(car.x, car.z) > -0.3 && car.z < 580, `z=${car.z.toFixed(1)} h=${P.surfaceH(car.x, car.z).toFixed(2)}`);
// bridge drive: from 540 to 930 along z=504
car = new P.Car(540, 504, Math.PI / 2); let maxY = 0, minH = 99;
for (let i = 0; i < 60 * 40 && car.x < 930; i++) { car.step(1 / 60, { throttle: 0.7, steer: clampSteer(car) }, null); maxY = Math.max(maxY, car.y); }
function clampSteer(c) { // steer to hold zâ‰?04
  const dz = 504 - c.z, f = c.fwd(); return clamp(-(dz) * 0.15 * Math.sign(f[0] || 1), -1, 1);
}
check('bridge drivable end to end', car.x >= 930 && maxY > 10, `x=${car.x.toFixed(0)} maxY=${maxY.toFixed(1)} y=${car.y.toFixed(2)}`);
// hill road drivable: follow the lane polyline with a simple controller
car = new P.Car(P.HILL_ROAD_PTS[0].x, P.HILL_ROAD_PTS[0].z, Math.atan2(P.HILL_ROAD_PTS[5].x - P.HILL_ROAD_PTS[0].x, P.HILL_ROAD_PTS[5].z - P.HILL_ROAD_PTS[0].z));
let near = 0, reached = false, maxY2 = 0, maxOff = 0;
for (let i = 0; i < 60 * 420 && !reached; i++) {
  // advance nearest index monotonically
  let bi = near, bd = Infinity;
  for (let k = near; k < Math.min(near + 30, P.HILL_ROAD_PTS.length); k++) { const q = P.HILL_ROAD_PTS[k], d = (q.x - car.x) ** 2 + (q.z - car.z) ** 2; if (d < bd) { bd = d; bi = k; } }
  near = bi; maxOff = Math.max(maxOff, Math.sqrt(bd));
  const look = Math.round(clamp(2 + car.speed() * 0.12, 2, 6));
  const tp = P.HILL_ROAD_PTS[Math.min(near + look, P.HILL_ROAD_PTS.length - 1)];
  if (near >= P.HILL_ROAD_PTS.length - 8) reached = true;
  const dx = tp.x - car.x, dz = tp.z - car.z;
  const want = Math.atan2(dx, dz); let dh = want - car.h; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
  const sp = car.speed(), targetSpeed = 4 + 9 * (1 - clamp(Math.abs(dh) * 1.5, 0, 1));
  car.step(1 / 60, { throttle: sp < targetSpeed ? 0.6 : (sp > targetSpeed + 1.5 ? -0.5 : 0), steer: clamp(-dh * 3.5, -1, 1) }, null);
  maxY2 = Math.max(maxY2, car.y);
}
check('hill road drivable to the top', reached && maxY2 > P.HILL.H - 1, `idx=${near}/${P.HILL_ROAD_PTS.length} maxY=${maxY2.toFixed(1)} maxOffRoad=${maxOff.toFixed(1)}m`);

// ---- traffic
const cars = P.makeTraffic(28);
for (let i = 0; i < 60 * 30; i++) P.stepTraffic(cars, 1 / 60, null);
let offRoad = 0, moved = 0; const snap0 = cars.map(c => [c.x, c.z]);
for (let i = 0; i < 60 * 3; i++) P.stepTraffic(cars, 1 / 60, null);
cars.forEach((c, i) => {
  if (Math.hypot(c.x - snap0[i][0], c.z - snap0[i][1]) >= 2) moved++;
  const ok = onRoad(c.x, c.z, 0.6);
  if (!ok) offRoad++;
});
check('traffic: all cars on road after 33s', offRoad === 0, `${offRoad} off road of ${cars.length}`);
check('traffic: â‰?90% cars moved â‰? in 3s', moved >= cars.length * 0.9, `${moved}/${cars.length}`);
check('traffic: cars above ground (y â‰?-0.3)', cars.every(c => c.y > -0.3), Math.min(...cars.map(c => c.y)).toFixed(2));

// ---- pedestrians
const peds = P.makePeds(52);
let offWalk = 0;
for (let i = 0; i < 60 * 30; i++) P.stepPeds(peds, 1 / 60);
const snapP = peds.map(p => [p.x, p.z]); let pmoved = 0;
for (let i = 0; i < 60 * 3; i++) P.stepPeds(peds, 1 / 60);
peds.forEach((p, i) => {
  if (Math.hypot(p.x - snapP[i][0], p.z - snapP[i][1]) >= 2) pmoved++;
  let ok = true;
  if (p.path.kind === 'sidewalk') {
    // must be off the carriageway: lateral distance to its street â‰?hw - 0.3 and â‰?hw + 3.4 (or in a junction corner pad)
    let best = Infinity;
    for (const st of P.STREETS) { if (st.pts) continue; const dx = (st.b[0] - st.a[0]) / st.len, dz = (st.b[1] - st.a[1]) / st.len, px = p.x - st.a[0], pz = p.z - st.a[1], along = px * dx + pz * dz; if (along < 0 || along > st.len) continue; best = Math.min(best, Math.abs(px * dz - pz * dx) - st.hw); }
    ok = best > -0.3;
    if (!ok && process.env.DBG && offWalk < 5) console.log('DBG ped', p.x.toFixed(1), p.z.toFixed(1), 'best', best, p.path.pts.map(q => q.map(v => v.toFixed(0))).join('->'));
  } else ok = p.y > -0.2;
  if (!ok) offWalk++;
});
check('peds: none on the carriageway', offWalk === 0, `${offWalk} off of ${peds.length}`);
check('peds: â‰?90% moved â‰? in 3s', pmoved >= peds.length * 0.9, `${pmoved}/${peds.length}`);
check('peds: on ground (y â‰?-0.2)', peds.every(p => p.y > -0.2), Math.min(...peds.map(p => p.y)).toFixed(2));

const fails = results.filter(r => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} passed`);
if (process.argv.includes('--write')) writeFileSync(new URL('./sim-report.json', import.meta.url), JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
process.exit(fails.length ? 1 : 0);

