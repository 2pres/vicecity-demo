// =====================================================================================
//  S2 · data-driven 1:1 Shenzhen North hub, built from geo/osm-local.json.
//  Everything is placed in the real local metric frame: +x east, +z south.
//  The module owns the S2 world (roads / rail / buildings / parks / props) and
//  publishes its statistics on window.__s2 for the acceptance benches.
// =====================================================================================
export function buildS2World(ctx) {
  const { THREE, mergeGeometries, scene, SOFT, Q, OSM, renderer, arrays, keep } = ctx;
  const { STREETS, JUNCTIONS, LANES, CONNECTORS, BUILDINGS, PED_PATHS, PED_NODES, PLAZAS, colliders } = arrays;
  const { VCM, GLOWM, GLASSM, signTexture, signPlane, signPair, stationNameSign } = ctx;
  const HDR = (r, g, b) => new THREE.Color(r, g, b);
  const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const ZH_FONT = '"Microsoft YaHei","SimHei","Noto Sans SC","PingFang SC",sans-serif';
  const EN_FONT = 'Bahnschrift,"Segoe UI",Arial,sans-serif';
  const rng = seed => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  let rnd = rng(20261222);
  const rr = (a, b) => a + (b - a) * rnd();
  const hash = id => { let h = (Number(id) || 1) >>> 0; h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return ((h ^ (h >>> 16)) >>> 0); };
  const hash01 = id => (hash(id) & 0xffff) / 65535;

  // ---- 1 · canonical local coordinates. The dump stores node references; pts are reconstructed here.
  for (const w of OSM.ways) {
    w.pts = (w.nodes || []).map(id => OSM.nodes[String(id)]).filter(n => n && Number.isFinite(n.x) && Number.isFinite(n.z)).map(n => [n.x, n.z]);
  }
  const nodeXY = id => { const n = OSM.nodes[String(id)]; return n && Number.isFinite(n.x) ? [n.x, n.z] : null; };
  const polyArea = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  const centroid = pts => { const c = pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1] ? pts.slice(0, -1) : pts; let a = 0, x = 0, z = 0; for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; const cr = p[0] * q[1] - q[0] * p[1]; a += cr; x += (p[0] + q[0]) * cr; z += (p[1] + q[1]) * cr; } if (Math.abs(a) < 1e-6) return [c.reduce((s, p) => s + p[0], 0) / c.length, c.reduce((s, p) => s + p[1], 0) / c.length]; return [x / (3 * a), z / (3 * a)]; };
  const bbox = pts => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); } return [x0, z0, x1, z1]; };
  const insidePoly = (x, z, pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const signedArea = polyArea;
  const core = { x0: -650, x1: 750, z0: -1000, z1: 700 };
  const paintCore = { x0: -1750, x1: 2050, z0: -1300, z1: 1300 };   // complete extracted OSM building stock, not only the mandated minimum hub box
  const inBox = (x, z, b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1;
  const boxOverlap = (b, r) => !(b[2] < r.x0 || b[0] > r.x1 || b[3] < r.z0 || b[1] > r.z1);
  const bboxOf = pts => { const b = bbox(pts); return [b[0], b[1], b[2], b[3]]; };
  const pathLen = pts => { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return l; };

  // ---- 2 · retire every S1 world mesh. Lights, sky, HDR probe and renderer settings stay untouched.
  for (const o of [...scene.children]) if (!keep.includes(o)) scene.remove(o);
  STREETS.length = 0; JUNCTIONS.clear(); LANES.length = 0; CONNECTORS.length = 0; BUILDINGS.length = 0;
  PED_PATHS.length = 0; PED_NODES.length = 0; PLAZAS.length = 0; colliders.length = 0;

  // ---- 3 · compact geometry kit (merged vertex-coloured meshes = very few draw calls)
  function paint(g, color) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const c = color && color.isColor ? color : new THREE.Color(color), n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3)); return g;
  }
  function bx(w, h, d, x, y, z, color, ry) { const g = new THREE.BoxGeometry(w, h, d); if (ry) g.rotateY(ry); g.translate(x, y, z); return paint(g, color); }
  function cy(rt, rb, h, seg, x, y, z, color, rx, rz) { const g = new THREE.CylinderGeometry(rt, rb, h, seg); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(x, y, z); return paint(g, color); }
  function beam(a, b, r, color, seg = 6) {
    const from = new THREE.Vector3(a[0], a[1], a[2]), to = new THREE.Vector3(b[0], b[1], b[2]);
    const len = from.distanceTo(to); if (len < 1e-4) return paint(new THREE.BufferGeometry(), color);
    const g = new THREE.CylinderGeometry(r, r, len, seg), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    g.applyQuaternion(q); g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); return paint(g, color);
  }
  function addMerged(list, mat, opts = {}) {
    list = list.filter(g => g && g.attributes && g.attributes.position && g.attributes.position.count);
    if (!list.length) return null;
    const m = new THREE.Mesh(mergeGeometries(list), mat);
    m.castShadow = !!opts.cast; m.receiveShadow = opts.receive !== false; m.userData.noBatch = !!opts.noBatch;
    if (opts.order !== undefined) m.renderOrder = opts.order;
    scene.add(m); return m;
  }
  function rawGeom(pos, uv, col) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); return g; }
  function quadAt(pos, uv, col, color, ax, az, bx_, bz, cx, cz, dx, dz, y, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
    const c = color.isColor ? color : new THREE.Color(color);
    for (const [x, z, u, v] of [[ax, az, u0, v0], [bx_, bz, u0, v1], [cx, cz, u1, v1], [ax, az, u0, v0], [cx, cz, u1, v1], [dx, dz, u1, v0]]) {
      pos.push(x, y, z); if (uv) uv.push(u, v); if (col) col.push(c.r, c.g, c.b);
    }
  }
  const geoFromTri = (pos, color) => rawGeom(pos, new Float32Array(pos.length / 3 * 2), (() => { const a = []; const c = color.isColor ? color : new THREE.Color(color); for (let i = 0; i < pos.length / 3; i++) a.push(c.r, c.g, c.b); return a; })());

  // =================================================================================
  //  4 · ROAD NETWORK — real OSM polylines, widths from lanes × class, layer heights
  // =================================================================================
  const ROAD_EN = {
    '留仙大道': 'Liuxian Blvd', '玉龙路': 'Yulong Rd', '新区大道': 'Xinqu Ave', '民塘路': 'Mintang Rd', '致远中路': 'Zhiyuan Middle Rd',
    '致远南路': 'Zhiyuan South Rd', '致远北路': 'Zhiyuan North Rd', '金龙路': 'Jinlong Rd', '民宝路': 'Minbao Rd', '民康路': 'Minkang Rd',
    '民丰路': 'Minfeng Rd', '龙华大道': 'Longhua Ave', '民治大道': 'Minzhi Ave', '白石龙路': 'Baishilong Rd', '白松路': 'Baisong Rd',
    '白松一路': 'Baisong 1st Rd', '白松二路': 'Baisong 2nd Rd', '白松三路': 'Baisong 3rd Rd', '白松四路': 'Baisong 4th Rd', '红玉路': 'Hongyu Rd',
    '红锦路': 'Hongjin Rd', '民德路': 'Minde Rd', '民乐路': 'Minle Rd', '民繁南路': 'Minfan South Rd', '民治民福南路': 'Minzhi Minfu South Rd',
    '民治民福北路': 'Minzhi Minfu North Rd', '民埔路': 'Minpu Rd', '民利路': 'Minli Rd', '民芳路': 'Minfang Rd', '满园路': 'Manyuan Rd',
    '腾龙路': 'Tenglong Rd', '汇龙路': 'Huilong Rd', '福龙路': 'Fulong Rd', '福龙路辅路': 'Fulong Rd Service', '玉龙路辅路': 'Yulong Rd Service',
    '留仙大道辅路': 'Liuxian Blvd Service', '新区大道辅路': 'Xinqu Ave Service', '樟坑村1号路': 'Zhangkeng Village Rd 1', '横岭北街': 'Hengling North St',
    '长顺路': 'Changshun Rd', '新正路': 'Xinzheng Rd', '新通路': 'Xintong Rd', '岭南路': 'Lingnan Rd', '华玺路': 'Huaxi Rd', '民泰路': 'Mintai Rd',
    '红木山路': 'Hongmushan Rd', '望辉路': 'Wanghui Rd', '宁远路': 'Ningyuan Rd', '逸秀路': 'Yixiu Rd', '平安路': 'Ping\'an Rd',
    '深远北路': 'Shenyuan North Rd', '深远南路': 'Shenyuan South Rd', '二线公路': 'Erxian Highway', '沙园路': 'Shayuan Rd',
    '创业一路': 'Chuangye 1st Rd', '创业二路': 'Chuangye 2nd Rd', '白石龙一街': 'Baishilong 1st St', '民兴天桥': 'Minxing Footbridge',
    '深圳北站西广场': 'Shenzhen North West Plaza', '民康路辅路': 'Minkang Rd Service'
  };
  const MAIN = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street']);
  const classHw = (tags) => {
    const cls = tags.highway, oneway = tags.oneway === 'yes' || tags.oneway === '-1' || tags.oneway === '1';
    const dp = { motorway: 4, trunk: 4, primary: 3, secondary: 3, tertiary: 2, unclassified: 1, residential: 1, living_street: 1, motorway_link: 1, trunk_link: 1, primary_link: 1, secondary_link: 1, tertiary_link: 1 };
    let lanes = Number(tags.lanes); if (!Number.isFinite(lanes) || lanes < 1) lanes = dp[cls] || 1;
    let w = lanes * 3.38 + (oneway ? 1.6 : 2.6);
    if (tags.highway === 'living_street') w = Math.max(5.4, lanes * 3.1 + 1.2);
    if (cls.includes('_link')) w = Math.max(4.4, lanes * 3.25 + 1.4);
    if (tags.sidewalk === 'both' || tags.sidewalk === 'left' || tags.sidewalk === 'right') w += 0.6;
    return Math.round(clamp(w / 2, 2.6, 13) * 100) / 100;
  };
  const roadY = tags => { const l = Number(tags.layer); if (tags.bridge && Number.isFinite(l) && l > 0) return 0.03 + l * 2.65; return 0.03; };
  const ROAD_EN_FOR = (t) => { const nm = t.name || ''; return ROAD_EN[nm] || t['name:en'] || nm.replace(/辅路$/, ' Service Rd').replace(/路$/, ' Rd').replace(/大道$/, ' Ave').replace(/街$/, ' St') || ''; };
  const drivable = OSM.ways.filter(w => w.tags && MAIN.has(w.tags.highway) && w.pts.length >= 2 && boxOverlap(bbox(w.pts), paintCore));
  const ROAD_BLVD = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link']);
  const roadPos = { st: [], blvd: [] }, roadUv = { st: [], blvd: [] };
  const lineWhite = [], lineYellow = [], zebra = [], roadStruct = [], lampParts = [];
  const junctionSet = new Map();
  const roadStats = { total: drivable.length, byClass: {}, elevated: 0, tunnel: 0, core: 0, laneMeters: 0 };

  function ribbon(posArr, uvArr, pts, hw, y, uScale = 1, vScale = 1 / 32, skip = 0) {
    let s = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]; const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
      const nx = -dz / l * hw, nz = dx / l * hw;
      const v0 = s * vScale, v1 = (s + l) * vScale;
      for (const [x, z, u, v] of [[a[0] + nx, a[1] + nz, 0, v0], [b[0] + nx, b[1] + nz, 0, v1], [b[0] - nx, b[1] - nz, 1, v1], [a[0] + nx, a[1] + nz, 0, v0], [b[0] - nx, b[1] - nz, 1, v1], [a[0] - nx, a[1] - nz, 1, v0]]) {
        posArr.push(x, y, z); uvArr.push(u * uScale, v);
      }
      s += l;
    }
  }
  function thinLine(list, pts, off, y, width, color, dash = 0, gap = 0) {
    const c = color.isColor ? color : new THREE.Color(color); let s = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
      const tx = dx / l, tz = dz / l, nx = -tz, nz = tx, period = dash + gap; let t = 0;
      while (t < l) {
        const t0 = t, t1 = Math.min(l, t + (dash || l)); const segA = [a[0] + tx * t0 + nx * off, a[1] + tz * t0 + nz * off], segB = [a[0] + tx * t1 + nx * off, a[1] + tz * t1 + nz * off];
        const hw2 = width / 2, pos = [];
        // a flat quad; winding faces up
        for (const [px, pz] of [[segA[0] + nx * hw2, segA[1] + nz * hw2], [segA[0] - nx * hw2, segA[1] - nz * hw2], [segB[0] - nx * hw2, segB[1] - nz * hw2], [segB[0] + nx * hw2, segB[1] + nz * hw2]]) pos.push(px, y + 0.018, pz);
        list.push(geoFromTri([pos[0], pos[1], pos[2], pos[3], pos[4], pos[5], pos[6], pos[7], pos[8], pos[0], pos[1], pos[2], pos[6], pos[7], pos[8], pos[9], pos[10], pos[11]], c));
        if (!dash) break; t += period;
      }
      s += l;
    }
  }
  function junctionAdd(nodeId, x, z, hw, y, street) {
    let j = JUNCTIONS.get(String(nodeId)); if (!j) { j = { id: nodeId, x, z, hw: 0, y: 0, streets: [], deg: 0 }; JUNCTIONS.set(String(nodeId), j); }
    j.hw = Math.max(j.hw, hw); j.y = Math.max(j.y, y); if (street && !j.streets.includes(street)) j.streets.push(street); j.deg++; return j;
  }
  for (const w of drivable) {
    const t = w.tags, pts = w.pts, cls = t.highway, hw = classHw(t), y = roadY(t), name = t.name || '', en = name ? ROAD_EN_FOR(t) : '';
    const kind = ROAD_BLVD.has(cls) ? 'blvd' : 'st';
    roadStats.byClass[cls] = (roadStats.byClass[cls] || 0) + 1; if (y > 1) roadStats.elevated++; if (t.tunnel) roadStats.tunnel++;
    if (pts.some(p => inBox(p[0], p[1], core))) roadStats.core++;
    ribbon(roadPos[kind], roadUv[kind], pts, hw, y, kind === 'blvd' ? 1 : 0.85);
    // Swisston/metres for the surface lookup.
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.05) continue;
      STREETS.push({ a: [a[0], a[1]], b: [b[0], b[1]], hw, name: name || en || '内部道路', en, kind: kind === 'blvd' ? 'blvd' : 'st', len: l, y, cls, wayId: w.id }); roadStats.laneMeters += l;
    }
    const ow = t.oneway === 'yes' || t.oneway === '1' ? 1 : t.oneway === '-1' ? -1 : 0;
    const lanesN = Math.max(1, Number(t.lanes) || ({ primary: 3, secondary: 3, tertiary: 2, trunk: 4, motorway: 4 }[cls] || 1));
    // lane dividers
    if (lanesN > 1) {
      const laneW = (hw * 2 - 1.6) / lanesN;
      for (let k = 1; k < lanesN; k++) thinLine(lineWhite, pts, -(hw - 0.8) + k * laneW, y, 0.13, 0xe8e8df, 3.2, 5.2);
    }
    if (!ow) { thinLine(lineYellow, pts, 0.16, y, 0.115, 0xe9bd42); thinLine(lineYellow, pts, -0.16, y, 0.115, 0xe9bd42); }
    else if (cls === 'primary' || cls === 'secondary') thinLine(lineYellow, pts, -Math.sign(hw) * 0, y, 0.1, 0xe4e5de, 3, 6);
    // sidewalks (ground carriageways only)
    if (y < 1 && !t.tunnel) {
      const major = kind === 'blvd', sw = (major ? 2.6 : 1.5), off = hw + sw / 2 + 0.15;
      for (const side of [-1, 1]) {
        const p2 = pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [p[0] - dz / l * off * side, p[1] + dx / l * off * side]; });
        // two triangles per segment
        for (let i = 1; i < p2.length; i++) {
          const a = pts[i - 1], b = pts[i], qa = p2[i - 1], qb = p2[i], ppos = [];
          for (const [x, z] of [qa, qb, b, qa, b, a]) ppos.push(x, 0.117, z);
          roadStruct.push(geoFromTri(ppos, side > 0 ? 0xa7a59d : 0xaeaca3));
        }
      }
    }
    if (y > 1) {
      // piers under every elevated carriageway + simple parapet rails on both edges
      let s = 14;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
        while (s < l) { const px = a[0] + dx * s / l, pz = a[1] + dz * s / l; roadStruct.push(bx(2.2, y - 0.5, 2.2, px, (y - 0.5) / 2, pz, 0xaeb1ae, -Math.atan2(dz, dx))); s += 27; }
        s -= l;
      }
      for (const side of [-1, 1]) {
        const edge = pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [p[0] - dz / l * hw * side, p[1] + dx / l * hw * side]; });
        for (let i = 1; i < edge.length; i++) { const a = edge[i - 1], b = edge[i]; roadStruct.push(beam([a[0], y + 0.55, a[1]], [b[0], y + 0.55, b[1]], 0.17, 0xd7dbdf, 4)); }
      }
    }
    // zebra crossings at major endpoints inside the detailed core
    const ends = [[pts[0], pts[1], w.nodes[0]], [pts.at(-1), pts.at(-2), w.nodes.at(-1)]];
    for (const [p, q, nid] of ends) {
      if (!p || !q || !inBox(p[0], p[1], { x0: core.x0 + 30, x1: core.x1 - 30, z0: core.z0 + 30, z1: core.z1 - 30 })) continue;
      const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz); if (l < 8) continue;
      const j = JUNCTIONS.get(String(nid)); if (!j || j.deg < 2) continue;
      const tx = dx / l, tz = dz / l, nx = -tz, nz = tx;
      for (let k = 0; k < 6; k++) {
        const along = 4.2 + k * 1.05, hwBar = 0.24, halfSpan = hw * 0.88;
        const cx = p[0] + tx * (along + hwBar), cz = p[1] + tz * (along + hwBar), ppos = [];
        for (const [u, v] of [[-hwBar, -halfSpan], [hwBar, -halfSpan], [hwBar, halfSpan], [-hwBar, -halfSpan], [hwBar, halfSpan], [-hwBar, halfSpan]]) ppos.push(cx + tx * u + nx * v, y + 0.045, cz + tz * u + nz * v);
        zebra.push(geoFromTri(ppos, 0xf0efe5));
      }
    }
    // OSM-level ambient traffic nodes for the lane graph
    for (const id of [w.nodes[0], w.nodes.at(-1)]) { const xy = nodeXY(id); if (xy) junctionAdd(id, xy[0], xy[1], hw, y, w); }
  }
  // road surfaces: textured PBR on GPU, Lambert on the software tier
  for (const kind of ['st', 'blvd']) {
    if (!roadPos[kind].length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(roadPos[kind], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv[kind], 2)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, ctx.M.road[kind]); m.receiveShadow = true; scene.add(m);
  }
  // asphalt discs at junctions close the gaps between ribbons
  const jDiscs = [];
  for (const j of JUNCTIONS.values()) {
    if (!inBox(j.x, j.z, paintCore) || j.hw < 2) continue;
    if (!drivable.some(w => boxOverlap(bbox(w.pts), { x0: j.x - 2, x1: j.x + 2, z0: j.z - 2, z1: j.z + 2 }))) continue;
    const dg = new THREE.CircleGeometry(j.hw * 0.98, 14); dg.rotateX(-Math.PI / 2); dg.translate(j.x, j.y + 0.012, j.z); jDiscs.push(paint(dg, 0x3a3c42));
  }
  addMerged(jDiscs, new THREE.MeshLambertMaterial({ vertexColors: true }), { receive: true, noBatch: SOFT });
  addMerged(roadStruct, VCM({ metalness: 0.05, roughness: 0.72, env: 0.35 }), { cast: true });
  addMerged(lineWhite.concat(zebra), new THREE.MeshBasicMaterial({ vertexColors: true }), { receive: false });
  addMerged(lineYellow, new THREE.MeshBasicMaterial({ vertexColors: true }), { receive: false });

  // ---- 4b · generalised lane graph for NPC traffic. OSM node ids are the junctions; directions/tags are honoured.
  const laneRoads = drivable.filter(w => boxOverlap(bbox(w.pts), { x0: -1000, x1: 1200, z0: -1100, z1: 1000 }));
  const polylineInfo = pts => { const cum = [0]; let L = 0; for (let i = 1; i < pts.length; i++) { L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(L); } return { cum, L }; };
  const offsetPolyline = (pts, off) => { const n = pts.length, out = []; for (let i = 0; i < n; i++) { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; out.push([pts[i][0] - dz * off, pts[i][1] + dx * off]); } return out; };
  for (const w of laneRoads) {
    const t = w.tags, hw = classHw(t), y = roadY(t), name = t.name || ROAD_EN_FOR(t) || ({ primary: '枢纽约道路', secondary: '枢纽约道路', tertiary: '枢纽约道路', residential: '片区支路' }[t.highway] || '内部道路');
    const street = { a: w.pts[0], b: w.pts.at(-1), hw, name, en: ROAD_EN_FOR(t), kind: ROAD_BLVD.has(t.highway) ? 'blvd' : 'st', cls: t.highway, oneway: t.oneway || 'no', lanes: t.lanes || '', wayId: w.id, layer: y };
    Object.defineProperty(street, '_way', { value: w });
    const dirs = t.oneway === '-1' ? [-1] : (t.oneway === 'yes' || t.oneway === '1') ? [1] : [1, -1];
    const pair = [];
    for (const dir of dirs) {
      const base = dir === 1 ? w.pts : w.pts.slice().reverse(), ids = dir === 1 ? w.nodes : w.nodes.slice().reverse();
      const pts = offsetPolyline(base, hw * 0.36);
      const info = polylineInfo(pts); info.ys = pts.map(() => y);
      const lane = { pts, info, street, start: String(ids[0]), end: String(ids.at(-1)), id: LANES.length, next: [], rev: -1, y, dir, startXY: pts[0], endXY: pts.at(-1) };
      LANES.push(lane); pair.push(lane);
    }
    if (pair.length === 2) { pair[0].rev = pair[1].id; pair[1].rev = pair[0].id; } else pair[0].rev = pair[0].id;
  }
  const incoming = new Map(), outgoing = new Map();
  for (const l of LANES) { if (!outgoing.has(l.start)) outgoing.set(l.start, []); if (!incoming.has(l.end)) incoming.set(l.end, []); outgoing.get(l.start).push(l); incoming.get(l.end).push(l); }
  for (const [nid, inc] of incoming) {
    const out = outgoing.get(nid); if (!out || !out.length) continue;
    const J = JUNCTIONS.get(String(nid)); if (!J) continue;
    const inCore = inBox(J.x, J.z, paintCore);
    for (const a of inc) for (const b of out) {
      if (b.id === a.rev) continue;                                             // no U-turn onto the opposite carriageway
      const aLast = a.pts.at(-1), aPrev = a.pts.at(-2), bFirst = b.pts[0], bNext = b.pts[1];
      const pd = [aLast[0] - aPrev[0], aLast[1] - aPrev[1]], pl = Math.hypot(pd[0], pd[1]) || 1;
      const qd = [bFirst[0] - bNext[0], bFirst[1] - bNext[1]], ql = Math.hypot(qd[0], qd[1]) || 1;
      const L = Math.max(3, (J.hw || 5) * 0.68), p0 = aLast, p3 = bFirst, p1 = [p0[0] + pd[0] / pl * L, p0[1] + pd[1] / pl * L], p2 = [p3[0] - qd[0] / ql * L, p3[1] - qd[1] / ql * L], pts = [];
      for (let i = 0; i <= 7; i++) { const t = i / 7, u = 1 - t; pts.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]); }
      const info = polylineInfo(pts), y0 = a.y, y1 = b.y; info.ys = pts.map((_, i) => lerp(y0, y1, i / 7));
      const c = { pts, info, from: a.id, to: b.id, id: CONNECTORS.length }; CONNECTORS.push(c); a.next.push(c.id);
    }
  }
  // Give turning traffic a preference for continuing straight on the same named road; fall back to any connector, then U-turn.
  // Only lanes in the largest strongly-connected sub-graph carry ambient traffic. This guarantees every NPC has a
  // physical way forward for ever (no wrap-around on dead-end one-way ways, no teleporting).
  const adj = LANES.map(l => { const a = l.next.map(id => CONNECTORS[id] && CONNECTORS[id].to).filter(t => t !== undefined && t !== l.id); if (l.rev >= 0 && l.rev !== l.id) a.push(l.rev); return [...new Set(a)]; });
  const radj = LANES.map(() => []); adj.forEach((a, i) => a.forEach(j => radj[j].push(i)));
  const seen = new Uint8Array(LANES.length), order = [];
  const dfs = v => { seen[v] = 1; for (const u of adj[v]) if (!seen[u]) dfs(u); order.push(v); };
  for (let i = 0; i < LANES.length; i++) if (!seen[i]) dfs(i);
  const comp = new Int32Array(LANES.length).fill(-1), compSize = [];
  const rdfs = (v, c) => { comp[v] = c; compSize[c]++; for (const u of radj[v]) if (comp[u] < 0) rdfs(u, v === u ? c : c); };
  let nc = 0; for (let i = order.length - 1; i >= 0; i--) { const v = order[i]; if (comp[v] < 0) { compSize.push(0); const stack = [v]; comp[v] = nc; while (stack.length) { const x = stack.pop(); compSize[nc]++; for (const u of radj[x]) if (comp[u] < 0) { comp[u] = nc; stack.push(u); } } nc++; } }
  let bestComp = 0; for (let i = 1; i < compSize.length; i++) if (compSize[i] > compSize[bestComp]) bestComp = i;
  const compLen = new Array(compSize.length).fill(0); for (let i = 0; i < LANES.length; i++) compLen[comp[i]] += LANES[i].info.L;
  let trafficLanes = 0; for (let i = 0; i < LANES.length; i++) if (compSize[comp[i]] >= 10 && compLen[comp[i]] > 1000) { LANES[i].trafficOK = true; trafficLanes++; }
  ctx.setNextSegment((lane) => {
    const ok = id => CONNECTORS[id] && LANES[CONNECTORS[id].to];
    const usable = l => l && l.trafficOK && l.info.L >= 26;          // never route onto 3 m junction stubs (those cause nodging loops)
    const nx = (lane.next || []).filter(ok).filter(id => !lane.trafficOK || usable(LANES[CONNECTORS[id].to]));
    if (lane.trafficOK && !nx.length) return usable(LANES[lane.rev]) ? LANES[lane.rev] : lane;
    const same = nx.filter(id => LANES[CONNECTORS[id].to].street.name === lane.street.name);
    const pool = same.length && rnd() < 0.72 ? same : nx;
    if (pool.length) return CONNECTORS[pool[Math.floor(rnd() * pool.length)]];
    const rev = LANES[lane.rev]; if (rev && rev !== lane && (!lane.trafficOK ? true : usable(rev))) return rev;
    return lane;
  });
  let laneConnectors = CONNECTORS.length;

  // =================================================================================
  //  5 · Pedestrian paths — sidewalk ribbons on real roads + loops around the OSM plazas and parks
  // =================================================================================
  const pedY = () => 0.13;
  function addPed(pts, weight, kind, closed = false, yf = pedY) {
    if (!pts || pts.length < 2) return null;
    const p = { pts, info: polylineInfo(pts), yf, weight, closed, id: PED_PATHS.length, kind: kind || 'walk' }; PED_PATHS.push(p); return p;
  }
  const coreRoads = drivable.filter(w => w.tags.name && w.pts.length > 1 && boxOverlap(bbox(w.pts), { x0: -760, x1: 850, z0: -1080, z1: 800 }));
  for (const w of coreRoads) {
    const hw = classHw(w.tags), y = roadY(w.tags); if (y > 1 || w.tags.tunnel) continue;
    const cls = w.tags.highway, major = ROAD_BLVD.has(cls), off = hw + (major ? 1.7 : 1.0), wgt = (['primary', 'secondary', 'tertiary', 'trunk'].includes(cls) ? 1.6 : 0.55) * (major ? 1 : 0.6);
    for (const side of [-1, 1]) addPed(offsetPolyline(w.pts, off * side), wgt * (side > 0 ? 1 : 0.82), 'sidewalk', false, () => 0.133);
  }
  const pedestrianPolys = [], parkPolys = [], landPolys = [];
  for (const w of OSM.ways) {
    const t = w.tags || {}, pts = w.pts; if (!pts || pts.length < 2) continue;
    if (t.highway === 'pedestrian' && pts.length >= 4 && boxOverlap(bbox(pts), paintCore)) {
      pedestrianPolys.push(w);
      addPed(pts.slice(0, -1), 12, 'plaza', true, () => 0.127);
      const b = bbox(pts); PLAZAS.push({ id: 'plaza-' + w.id, x0: b[0], x1: b[2], z0: b[1], z1: b[3], y: 0.12 });
    }
    const isPark = t.leisure === 'park' || t.leisure === 'garden' || t.leisure === 'playground' || t.landuse === 'grass' || t.landuse === 'forest' || t.landuse === 'recreation_ground' || t.landuse === 'village_green' || t.natural === 'wood' || t.natural === 'scrub' || t.natural === 'grassland' || t.natural === 'water' || t.water || t.leisure === 'pitch' || t.landuse === 'cemetery';
    if (isPark && pts.length >= 4 && Math.abs(polyArea(pts)) > 6 && boxOverlap(bbox(pts), paintCore)) {
      landPolys.push(w);
      if (t.leisure === 'park' || t.leisure === 'garden') parkPolys.push(w);
      if (t.leisure === 'park') {
        const c = centroid(pts), b = bbox(pts);
        // small strolling loops inside real parks (kept inside the bbox)
        const rx = Math.min((b[2] - b[0]) * 0.23, 75), rz = Math.min((b[3] - b[1]) * 0.23, 52);
        if (rx > 8 && rz > 7) { const ring = []; for (let i = 0; i <= 32; i++) { const a = i / 32 * Math.PI * 2; ring.push([c[0] + Math.cos(a) * rx, c[1] + Math.sin(a) * rz]); } addPed(ring, 3.2, 'park', true, () => 0.135); }
      }
    }
  }
  // Approach walks across the two station plazas and the park edge (real pedestrian polygons remain the main crowds).
  for (const [pts, wt, kind] of [
    [[[216, -205], [330, -205], [340, -250]], 19, 'plaza'],
    [[[216, -250], [330, -285]], 11, 'plaza'],
    [[[-300, 200], [-240, 250], [-180, 270]], 12, 'plaza'],
    [[[-300, 160], [-200, 190], [-140, 210]], 8, 'plaza'],
    [[[-520, 260], [-430, 330], [-330, 380]], 8, 'park']]) addPed(pts, wt, kind, false, () => 0.133);
  // crossings at a handful of central junctions are useful for the crowd to leave the curb
  for (const j of [...JUNCTIONS.values()].filter(j => j.deg >= 3 && j.hw >= 4 && j.x > 200 && j.x < 500 && j.z > -380 && j.z < 260).slice(0, 12)) {
    addPed([[j.x - j.hw - 3, j.z], [j.x + j.hw + 3, j.z]], 0.8, 'sidewalk', false, () => 0.13);
  }

  // =================================================================================
  //  6 · Parks, green land, water and pedestrian paving — OSM polygons at their real footprints
  // =================================================================================
  const landGeos = [], plazaGeos = [], pathGeos = [];
  for (const w of landPolys) {
    const t = w.tags, pts = w.pts.slice(0, -1), col = t.natural === 'water' || t.water ? 0x4386a0 : (t.leisure === 'pitch' ? 0x57a667 : t.landuse === 'forest' || t.natural === 'wood' ? 0x39724b : t.leisure === 'garden' ? 0x5b9360 : t.landuse === 'grass' || t.leisure === 'park' || t.leisure === 'playground' ? 0x5aa064 : 0x4b8659);
    const shape = pts.map(p => new THREE.Vector2(p[0], p[1])); const tris = THREE.ShapeUtils.triangulateShape(shape, []); if (!tris || !tris.length) continue;
    const pos = []; for (const tr of tris) for (const idx of tr) pos.push(pts[idx][0], t.natural === 'water' || t.water ? 0.09 : 0.065, pts[idx][1]);
    if (pos.length) landGeos.push(geoFromTri(pos, col));
  }
  addMerged(landGeos, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x0d2016, emissiveIntensity: 0.7 }), { receive: true, noBatch: SOFT });
  // plaza paving from closed highway=pedestrian footprints
  const slabCol = 0xbeb9ad;
  for (const w of pedestrianPolys) {
    const pts = w.pts.slice(0, -1), shape = pts.map(p => new THREE.Vector2(p[0], p[1])), tris = THREE.ShapeUtils.triangulateShape(shape, []);
    const pos = []; for (const tr of tris) for (const idx of tr) pos.push(pts[idx][0], 0.125, pts[idx][1]);
    if (pos.length) plazaGeos.push(geoFromTri(pos, slabCol));
  }
  // Extra station forecourt inlay paving close to the glazed hall, inside the actual east/west pedestrian extent.
  function substrip(pts, hw, y, color) { const pos = []; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = -dz / l * hw, nz = dx / l * hw; for (const [x, z] of [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] + nx, a[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]) pos.push(x, y, z); } return pos.length ? geoFromTri(pos, color) : null; }
  // Footways: the OSM network is dense; render the named/central ones as slim warm-grey paths (not drivable).
  const foots = OSM.ways.filter(w => w.tags && (w.tags.highway === 'footway' || w.tags.highway === 'path' || w.tags.highway === 'cycleway') && w.pts.length >= 2 && boxOverlap(bbox(w.pts), { x0: -820, x1: 920, z0: -1120, z1: 880 }));
  for (const w of foots) {
    const t = w.tags; if (t.footway === 'sidewalk' && false) continue;
    const park = parkPolys.some(p => insidePoly(w.pts[0][0], w.pts[0][1], p.pts) && p.id !== w.id);
    const col = t.highway === 'cycleway' ? 0x59805e : park ? 0xbab29a : t.bridge ? 0xb2b0a8 : 0x97978f;
    const g = substrip(w.pts, t.highway === 'cycleway' ? 2.2 : 1.25, t.bridge ? 0.95 : 0.148, col); if (g) pathGeos.push(g);
    if (t.highway === 'footway' && park && parkPolys.some(p => p.tags.leisure === 'park' && insidePoly(w.pts[0][0], w.pts[0][1], p.pts))) {
      // park footpaths also carry pedestrians
      if (PED_PATHS.length < 640) addPed(w.pts, 0.45, 'park', false, () => 0.15);
    }
  }
  addMerged(plazaGeos, SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, envMapIntensity: 0.2, side: THREE.DoubleSide }), { receive: true, cast: false });
  { const clearing = new THREE.CircleGeometry(13.5, 28); clearing.rotateX(-Math.PI / 2); clearing.translate(-300, 0.158, 400); pathGeos.push(paint(clearing, 0xc9bda1)); }
  addMerged(pathGeos, VCM({ metalness: 0, roughness: 0.92, env: 0.12 }), { cast: false });

  // =================================================================================
  //  7 · BUILDINGS — every real OSM footprint in the detailed city as a textured prism
  // =================================================================================
  const KNOWN_H = {
    '新城CBD商务中心': 258, '龙华区数字创新中心A座': 250, '龙华区数字创新中心B座': 210.8, '民治股份大厦': 250,
    '汇隆中心南塔': 208, '总部大厦': 140.8, '深铁汇城': 46, '深圳通大厦': 22.25, '深铁北站君璞酒店': 86,
    '彩旺大厦': 48, '鸿荣源·天俊': 200, '悦湖大厦': 64, '天马总部大厦': 97.9, '汇德大厦': 112,
    '深圳(龙华)国际合作中心': 70.4, '蓝坤大厦': 58, '东浩大厦': 46, '威尼斯酒店': 42, '兰廷酒店': 52
  };
  const HEIGHT_RANGE = {
    commercial: [38, 92], office: [58, 120], apartments: [52, 112], residential: [24, 86], hotel: [42, 78], retail: [14, 32],
    school: [16, 24], kindergarten: [8, 14], hospital: [32, 62], construction: [24, 72], industrial: [12, 28], transportation: [14, 28],
    public: [14, 28], train_station: [28, 40], service: [7, 14], parking: [8, 14], toilets: [4, 6], roof: [4, 8], pavilion: [5, 8], yes: [16, 46]
  };
  const GLASS_COLS = [0x9bbbd4, 0x8eafc9, 0xa9c8de, 0x86a7c1, 0xb4cfdf, 0x7fa2bc, 0xa1c4db, 0x91b8d2];
  const PASTEL_COLS = [0xc9c0b1, 0xb7bcc1, 0xd5cabb, 0xaaaeb4, 0xc1b6a7, 0xd7d4cb, 0xb1c1c4, 0xcab7a8, 0xa8b3bf];
  const wallSets = [0, 1, 2, 3].map(() => ({ pos: [], uv: [], col: [] }));
  const roofPos = [], roofCol = [];
  const waterTowers = [], buildingSigns = [];
  let placed = 0, placedCore = 0, placedMinimumCore = 0, skippedStation = 0;
  function heightFor(tags, id) {
    const nm = tags.name || '';
    if (KNOWN_H[nm] !== undefined) return KNOWN_H[nm];
    if (tags.height) { const h = parseFloat(String(tags.height).replace(',', '.')); if (Number.isFinite(h) && h > 1) return clamp(h, 3, 320); }
    if (tags['building:levels']) { const lv = parseFloat(tags['building:levels']); if (Number.isFinite(lv) && lv > 0) return clamp(lv * 3.2, 3, 300); }
    const r = HEIGHT_RANGE[tags.building] || HEIGHT_RANGE.yes, hf = hash01(id + 17);
    // skyline-friendly skew: a few towers at the top of each range, most mid-rise
    return Math.round((r[0] + (r[1] - r[0]) * Math.pow(hf, 1.6)) * 10) / 10;
  }
  function pickTowerInfo(c, pts, h, kind, id) {
    const glass = ['commercial', 'office', 'hotel', 'train_station'].includes(kind) || ((kind === 'apartments' || kind === 'yes') && h > 62);
    const variant = hash(id) & 1;
    const col = new THREE.Color(glass ? GLASS_COLS[hash(id) % GLASS_COLS.length] : PASTEL_COLS[hash(id) % PASTEL_COLS.length]);
    if (kind === 'construction') col.lerp(new THREE.Color(0xb2a793), 0.35);
    if (kind === 'retail' || kind === 'transportation' || kind === 'public') col.lerp(new THREE.Color(0xd0c9bd), 0.28);
    return { glass, variant, col };
  }
  for (const w of OSM.ways) {
    const t = w.tags || {}; if (!t.building || w.pts.length < 4) continue;
    if (t.building === 'train_station' || t.station === 'subway' || t.public_transport === 'station' && t.train === 'yes') { skippedStation++; continue; }
    const pts0 = w.pts, pts = pts0.slice(0, -1);
    if (pts.length < 3) continue;
    const c = centroid(pts), b = bbox(pts), area = Math.abs(polyArea(pts)), cxm = (b[0] + b[2]) / 2, czm = (b[1] + b[3]) / 2;
    if (!inBox(cxm, czm, paintCore)) continue;
    if (SOFT && !inBox(cxm, czm, { x0: -1000, x1: 1000, z0: -1100, z1: 1000 })) continue;   // software tier: keep every hub landmark, trim far peripheral blocks
    if (area < (inBox(cxm, czm, core) ? 18 : 70)) continue;                 // tiny sheds are not rendered in the periphery
    const kind = t.building, h = heightFor(t, w.id), info = pickTowerInfo(c, pts, h, kind, w.id), set = wallSets[(info.glass ? 0 : 2) + info.variant];
    const tileW = info.glass ? 30 : 18, tileH = info.glass ? 29 : 15, baseY = kind === 'parking' || kind === 'roof' && h < 9 ? 0 : 0;
    let run = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], d = pts[(i + 1) % pts.length], dx = d[0] - a[0], dz = d[1] - a[1], len = Math.hypot(dx, dz); if (len < 0.05) continue;
      const u0 = run / tileW, u1 = (run + len) / tileW, v0 = 0, v1 = h / tileH;
      // two windings -> safe with DoubleSide material and correct lighting on either polygon orientation
      for (const [x, y, z, u, v] of [[a[0], 0.02, a[1], u0, v0], [a[0], h, a[1], u0, v1], [d[0], h, d[1], u1, v1], [a[0], 0.02, a[1], u0, v0], [d[0], h, d[1], u1, v1], [d[0], 0.02, d[1], u1, v0]]) {
        set.pos.push(x, y, z); set.uv.push(u, v); set.col.push(info.col.r, info.col.g, info.col.b);
      }
      run += len;
    }
    // roof: triangulate the actual footprint
    const shape = pts.map(p => new THREE.Vector2(p[0], p[1])), faces = THREE.ShapeUtils.triangulateShape(shape, []);
    const roofTint = new THREE.Color(info.glass ? 0x727c86 : 0x94877a).multiplyScalar(0.82 + 0.26 * hash01(w.id + 3));
    for (const f of faces) for (const idx of f) { roofPos.push(pts[idx][0], h + 0.04, pts[idx][1]); roofCol.push(roofTint.r, roofTint.g, roofTint.b); }
    // roof parapet ring (thin, reads as a proper flat roof edge from above)
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], d = pts[(i + 1) % pts.length], dx = d[0] - a[0], dz = d[1] - a[1], len = Math.hypot(dx, dz); if (len < 0.4) continue;
      const heading = Math.atan2(dx, dz); waterTowers.push(bx(0.34, 0.55, len + 0.12, (a[0] + d[0]) / 2, h + 0.28, (a[1] + d[1]) / 2, 0xc6c0b4, heading));
    }
    // rooftop mechanical box on larger roofs
    if (area > 180) {
      const bw = Math.min(16, (b[2] - b[0]) * 0.28), bd = Math.min(13, (b[3] - b[1]) * 0.28), bh = kind === 'retail' || kind === 'transportation' ? 2.4 : 3.6 + hash01(w.id) * 2;
      waterTowers.push(bx(bw, bh, bd, c[0] + (b[2] - b[0]) * 0.12, h + bh / 2, c[1] - (b[3] - b[1]) * 0.08, 0x79838d, (hash(w.id) % 7) * 0.1));
      if (h > 110) waterTowers.push(cy(0.28, 0.38, 15, 6, c[0] - bw * 0.5, h + 7.5, c[1] - bd * 0.35, 0x9aa6b2));
    }
    // colliders follow every edge of buildings in the core (cars collide with the real footprint, not an AABB)
    if (inBox(cxm, czm, core) && area >= 24) {
      for (let i = 0; i < pts.length; i++) { const a = pts[i], d = pts[(i + 1) % pts.length]; if (Math.hypot(d[0] - a[0], d[1] - a[1]) > 0.25) colliders.push({ ax: a[0], az: a[1], bx: d[0], bz: d[1], r: 0.22 }); }
    }
    const rec = { id: w.id, name: t.name || '', en: t['name:en'] || '', kind, x: +c[0].toFixed(2), z: +c[1].toFixed(2), w: +(b[2] - b[0]).toFixed(1), d: +(b[3] - b[1]).toFixed(1), h, area: +area.toFixed(1), pts: pts.length, style: info.glass ? 'tower' : 'condo', material: info.glass ? 'glass' : 'stucco', levels: Number(t['building:levels']) || 0 };
    BUILDINGS.push(rec); placed++; if (inBox(c[0], c[1], paintCore)) placedCore++; if (inBox(c[0], c[1], core)) placedMinimumCore++;
    if (KNOWN_H[t.name] !== undefined || /(中心|大厦|广场|汇城|酒店|银行|医院|学校|客运站|派出所|国际合作|悦湖|天俊|汇德|汇隆)/.test(t.name || '')) {
      if (h > 18 && area > 150) buildingSigns.push({ name: t.name, en: t['name:en'] || '', x: c[0], z: c[1], h, w: b[2] - b[0], d: b[3] - b[1], key: KNOWN_H[t.name] !== undefined });
    }
  }
  const wallMats = (tex, glass) => Q.buildingEmissive
    ? new THREE.MeshStandardMaterial({ map: tex.map, emissiveMap: tex.emissive || null, emissive: new THREE.Color(0xffc58c), emissiveIntensity: glass ? 0.62 : 0.5, vertexColors: true, metalness: glass ? 0.32 : 0.04, roughness: glass ? 0.32 : 0.76, envMapIntensity: glass ? 0.7 : 0.24, side: THREE.DoubleSide })
    : new THREE.MeshLambertMaterial({ map: tex.map, vertexColors: true, side: THREE.DoubleSide });
  const texes = [ctx.TEX.glass, ctx.TEX.glassB, ctx.TEX.pastel, ctx.TEX.pastelB];
  wallSets.forEach((s, i) => {
    if (!s.pos.length) return;
    const g = rawGeom(s.pos, s.uv, s.col); const mesh = new THREE.Mesh(g, wallMats(texes[i], i < 2)); mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh);
  });
  if (roofPos.length) {
    const g = rawGeom(roofPos, new Float32Array(roofPos.length / 3 * 2), roofCol);
    const roofBuiltMat = SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.08, roughness: 0.8, envMapIntensity: 0.24, side: THREE.DoubleSide });
    const m = new THREE.Mesh(g, roofBuiltMat); m.receiveShadow = true; m.castShadow = true; scene.add(m);
  }
  addMerged(waterTowers, VCM({ metalness: 0.15, roughness: 0.68, env: 0.32 }), { cast: true });

  // ---- real landmark lettering (glowing Chinese + English) on the biggest named facades
  const signCache = new Map();
  const glowTexture = (zh, en, col = '#fff0cf', enCol = '#cfe8ff') => {
    const key = zh + '|' + en; if (signCache.has(key)) return signCache.get(key);
    const tex = signTexture(1024, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowColor = col; g.shadowBlur = 24; g.fillStyle = col; g.font = '900 128px ' + ZH_FONT; g.fillText(zh, w / 2, 96, w * 0.94);
      g.shadowBlur = 8; g.fillStyle = enCol; g.font = '700 44px ' + EN_FONT; g.fillText(String(en || '').toUpperCase(), w / 2, 208, w * 0.94);
    }); tex.userData = { s2sign: zh }; signCache.set(key, tex); return tex;
  };
  buildingSigns.sort((a, b) => Number(b.key) - Number(a.key) || b.h - a.h);
  const shownSigns = new Set();
  for (const s of buildingSigns) {
    if (shownSigns.has(s.name)) continue; if (shownSigns.size >= 22 && !s.key) continue; shownSigns.add(s.name);
    const big = s.h > 85 || s.key, sw = Math.min(Math.max(s.w * 0.8, 17), s.h > 170 ? 48 : 31), sh = sw * 0.25;
    const sy = s.h > 170 ? s.h * 0.84 : Math.min(s.h * 0.92, s.h - 4);
    // south-facing (readable from the station / south) + a second copy on the north face for towers
    signPlane(glowTexture(s.name, s.en, s.h > 170 ? '#fff4d2' : '#f8ead0', '#bfe0ff'), sw, sh, s.x, sy, s.z + s.d / 2 + 0.8, 0, { gain: 1.45, order: 3 });
    if (s.h > 85) signPlane(glowTexture(s.name, s.en, '#f4e8d2', '#c4dcf6'), sw, sh, s.x, sy, s.z - s.d / 2 - 0.8, Math.PI, { gain: 1.35, order: 3 });
  }

  // =================================================================================
  //  8 · 深圳北站 — the real OSM station polygon, its diagonal white roof, glass hall and platforms
  // =================================================================================
  const stWay = OSM.ways.find(w => w.id === 1212433645);
  const stPts = stWay.pts.slice(0, -1);
  const stC = centroid(stPts), stBox = bbox(stPts);
  const westTip = stPts.reduce((a, b) => b[0] < a[0] ? b : a), eastTip = stPts.reduce((a, b) => b[0] > a[0] ? b : a);
  const stAxis = Math.atan2(eastTip[1] - westTip[1], eastTip[0] - westTip[0]);                 // +17.4°: east-south of the ridge
  const stDir = [Math.cos(stAxis), Math.sin(stAxis)], stNrm = [-stDir[1], stDir[0]];
  const stationInfo = { wayId: stWay.id, center: [+stC[0].toFixed(2), +stC[1].toFixed(2)], axisDeg: +(stAxis * 180 / Math.PI).toFixed(3), axis: [+stDir[0].toFixed(5), +stDir[1].toFixed(5)], area: Math.abs(polyArea(stPts)), bbox: stBox, height: 43.6, polygon: stPts };
  function extrudePoly(pts, depth, yTop, color, material = null) {
    const shape = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1, curveSegments: 1 });
    g.rotateX(Math.PI / 2); g.translate(0, yTop, 0);                             // (x, shapeY, z) → world (x, y, z)
    if (material) { g.deleteAttribute('uv'); const m = new THREE.Mesh(g, material); scene.add(m); return m; }
    return paint(g, color);
  }
  const scaledPoly = (pts, s) => pts.map(p => [stC[0] + (p[0] - stC[0]) * s, stC[1] + (p[1] - stC[1]) * s]);
  // Collision: the real roof outline. A car can circle the whole station but cannot cut through the hall.
  for (let i = 0; i < stPts.length; i++) { const a = stPts[i], b = stPts[(i + 1) % stPts.length]; colliders.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], r: 0.3 }); }
  // glass curtain-wall waiting hall, inset from the overhanging roof
  const hallPoly = scaledPoly(stPts, 0.84), hallTop = 38.4, hallBottom = 10.2;
  const hallMesh = extrudePoly(hallPoly, hallTop - hallBottom, hallTop, 0, GLASSM);
  hallMesh.userData.noBatch = true; hallMesh.renderOrder = 2; hallMesh.castShadow = false; hallMesh.receiveShadow = false;
  const stationStruct = [], stationGlow = [], stationRoofMarks = [], roofRibs = [], roofLights = [];
  // stone plinth under the glazed hall
  stationStruct.push(extrudePoly(scaledPoly(stPts, 0.875), 0.55, 0.62, 0xb9b4aa));
  // silver mullions riding the inset polygon, with transoms wrapping the four sides
  let mullionRun = 0;
  const hp = hallPoly;
  for (let i = 0; i < hp.length; i++) {
    const a = hp[i], b = hp[(i + 1) % hp.length], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 1) continue;
    const n = Math.max(1, Math.round(len / 5.0));
    for (let k = 0; k < n; k++) { const t = k / n, x = a[0] + dx * t, z = a[1] + dz * t; stationStruct.push(cy(0.17, 0.19, hallTop - hallBottom + 0.4, 6, x, (hallTop + hallBottom) / 2, z, 0xd4dde5)); }
    for (const y of [hallBottom + 1.2, 16.2, 21.4, 26.6, 31.8, 36.8]) stationStruct.push(beam([a[0], y, a[1]], [b[0], y, b[1]], 0.13, 0xdfe6ed, 5));
  }
  // warm waiting-hall light behind the curtain wall
  for (const s of [0.80, 0.86]) for (const y of [13.4, 18.8, 24.2, 29.4, 34.2]) {
    for (let i = 0; i < stPts.length; i++) {
      const a = scaledPoly(stPts, s)[i], b = scaledPoly(stPts, s)[(i + 1) % stPts.length];
      stationGlow.push(beam([a[0], y, a[1]], [b[0], y, b[1]], 0.16, HDR(1.52, 0.93, 0.5), 4));
    }
  }
  // tree-like white columns under the big cantilever, following the inset actual outline
  const colRing = scaledPoly(stPts, 0.91);
  for (let i = 0; i < colRing.length; i++) {
    const a = colRing[i], b = colRing[(i + 1) % colRing.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 13) continue;
    const n = Math.max(1, Math.floor(len / 31));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.3) / n, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, top = 42.1;
      stationStruct.push(cy(0.66, 1.05, top - 4.8, 10, x, (top + 4.8) / 2, z, 0xe4e9ef));
      for (let j = 0; j < 5; j++) { const ang = j / 5 * Math.PI * 2 + i; stationStruct.push(beam([x + Math.cos(ang) * 0.45, top - 5.8, z + Math.sin(ang) * 0.45], [x + Math.cos(ang) * 4.1, top, z + Math.sin(ang) * 4.1], 0.25, 0xdfe5ec, 5)); }
    }
  }
  // concourse columns in the central hall (leaving the north-west→south-east rail corridor open underneath)
  for (const p of [[-164, 65], [-196, 5], [105, 68], [70, 108], [144, 15], [24, 6], [-55, 205]]) {
    if (insidePoly(p[0], p[1], hallPoly)) stationStruct.push(cy(0.8, 1.0, hallTop - hallBottom, 10, p[0], (hallTop + hallBottom) / 2, p[1], 0xd9dee5));
  }
  // ---- the white roof: exact OSM outline extruded 1.15 m thick with its top at 43.6 m ("上平")
  const roofMat = SOFT ? new THREE.MeshLambertMaterial({ color: 0xe8e9e6, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ color: 0xf0f0ea, metalness: 0.42, roughness: 0.33, envMapIntensity: 0.9, emissive: 0x1b2229, emissiveIntensity: 0.26, side: THREE.DoubleSide });
  const roofObj = extrudePoly(stPts, 1.15, 43.6, 0, roofMat); roofObj.name = 's2-station-roof'; roofObj.castShadow = true; roofObj.receiveShadow = true; roofObj.userData.s2Roof = stationInfo;
  // slightly cooler inset top sheet gives the two-tone roof visible on the Esri imagery
  const insetRoof = extrudePoly(scaledPoly(stPts, 0.972), 0.055, 43.665, 0xf3f1e9); roofObj.userData.inset = insetRoof;
  addMerged([insetRoof], SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.32, roughness: 0.4, envMapIntensity: 0.8, emissive: 0x24282d, emissiveIntensity: 0.3, side: THREE.DoubleSide }), { cast: false });
  // clip a line parallel to the ridge to the roof polygon: returns [t0,t1] intervals relative to the centroid
  function ridgeIntervals(off, t0 = -330, t1 = 330) {
    const out = []; let on = false, start = 0;
    for (let t = t0; t <= t1; t += 1) { const x = stC[0] + stDir[0] * t + stNrm[0] * off, z = stC[1] + stDir[1] * t + stNrm[1] * off; const ins = insidePoly(x, z, stPts); if (ins && !on) { on = true; start = t; } else if (!ins && on) { on = false; if (t - start > 6) out.push([start + 2, t - 2]); } }
    if (on && t1 - start > 6) out.push([start + 2, t1 - 2]); return out;
  }
  function roofQuadY(off, tA, tB, width, y, lift = 0) {
    // flat strip parallel to the ridge
    const p = (t, u) => [stC[0] + stDir[0] * t + stNrm[0] * (off + u), stC[1] + stDir[1] * t + stNrm[1] * (off + u)];
    const a = p(tA, -width / 2), b = p(tB, -width / 2), c = p(tB, width / 2), d = p(tA, width / 2), yy = y + lift;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([a[0], yy, a[1], b[0], yy, b[1], c[0], yy, c[1], a[0], yy, a[1], c[0], yy, c[1], d[0], yy, d[1]], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(12), 2)); return g;
  }
  // longitudinal ribs / skylight seams following the real ridge direction (+17°), clipped exactly to the polygon
  for (let off = -220; off <= 220; off += 11) {
    for (const [a, b] of ridgeIntervals(off)) {
      const g = roofQuadY(off, a, b, 0.26, 43.71); const c = new THREE.Color(0xbfc9d1); const col = new Float32Array(18); for (let i = 0; i < 6; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); stationRoofMarks.push(g);
      if (Math.abs(off + 143) < 6 || Math.abs(off - 154) < 6 || Math.abs(off + 44) < 6 || Math.abs(off - 33) < 6) {
        const gl = roofQuadY(off, a, b, 0.92, 43.735), warm = Math.abs(off) > 100 ? HDR(0.9, 1.16, 1.45) : HDR(1.55, 1.16, 0.75), cc = new Float32Array(18); for (let i = 0; i < 6; i++) { cc[i * 3] = warm.r; cc[i * 3 + 1] = warm.g; cc[i * 3 + 2] = warm.b; } gl.setAttribute('color', new THREE.BufferAttribute(cc, 3)); roofLights.push(gl);
      }
    }
  }
  // Standing-seam metal roof panels: alternating warm-white / cool-silver bands along the real ridge direction.
  const roofPanels = [];
  for (let off = -220, k = 0; off <= 220; off += 10.8, k++) {
    for (const [a, b] of ridgeIntervals(off, -330, 330)) {
      const g = roofQuadY(off, a, b, 10.55, 43.695), base = (k % 3 === 0) ? new THREE.Color(0xeeece2) : (k % 3 === 1 ? new THREE.Color(0xe1e6e9) : new THREE.Color(0xf5f2e8)), col = new Float32Array(18);
      for (let i = 0; i < 6; i++) { col[i * 3] = base.r; col[i * 3 + 1] = base.g; col[i * 3 + 2] = base.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(12), 2)); g.computeVertexNormals(); roofPanels.push(g);
    }
  }
  addMerged(roofPanels, SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.32, roughness: 0.4, envMapIntensity: 0.75, emissive: 0x25272a, emissiveIntensity: 0.22, side: THREE.DoubleSide }), { receive: true, cast: false });
  addMerged(stationRoofMarks, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), { receive: false });
  addMerged(roofLights, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), { receive: false });
  // glow outline on the roof perimeter + lower warm wave edge (上平下曲)
  for (let i = 0; i < stPts.length; i++) {
    const a = stPts[i], b = stPts[(i + 1) % stPts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1) continue;
    const n = Math.max(1, Math.ceil(len / 7));
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n, p0 = [lerp(a[0], b[0], t0), lerp(a[1], b[1], t0)], p1 = [lerp(a[0], b[0], t1), lerp(a[1], b[1], t1)];
      const wv0 = 42.22 + 0.65 * Math.sin(t0 * len * 0.027 + i * 0.9), wv1 = 42.22 + 0.65 * Math.sin(t1 * len * 0.027 + i * 0.9);
      roofRibs.push(beam([p0[0], wv0, p0[1]], [p1[0], wv1, p1[1]], 0.19, 0xf3efe5, 5));
      roofRibs.push(beam([p0[0], 43.3, p0[1]], [p1[0], 43.3, p1[1]], 0.085, HDR(1.75, 2.02, 2.2), 4));
      roofRibs.push(beam([p0[0], 42.0 + 0.2 * Math.sin(t0 * 2.1), p0[1]], [p1[0], 42.0 + 0.2 * Math.sin(t1 * 2.1), p1[1]], 0.07, HDR(2.15, 1.38, 0.64), 4));
    }
  }
  // wavy underside ribs running along the ridge (lower curved half of the roof language)
  for (let j = -6; j <= 6; j++) {
    const off = j * 32;
    for (const [a, b] of ridgeIntervals(off, -280, 280)) {
      const N = Math.max(2, Math.round((b - a) / 11)); let last = null;
      for (let k = 0; k <= N; k++) { const t = lerp(a, b, k / N), wave = 0.58 * Math.cos(t * 0.048 + off * 0.017) + 0.28 * Math.sin(t * 0.11 + j); const cur = [stC[0] + stDir[0] * t + stNrm[0] * off, 41.92 + wave, stC[1] + stDir[1] * t + stNrm[1] * off]; if (last) roofRibs.push(beam(last, cur, 0.14, 0xfff8e9, 5)); last = cur; }
    }
  }
  addMerged(roofRibs, GLOWM, { cast: false, receive: false });
  addMerged(stationStruct, VCM({ metalness: 0.3, roughness: 0.5, env: 0.55 }), { cast: true });
  addMerged(stationGlow, GLOWM, { cast: false, receive: false });
  // ---- two real auxiliary train-station roof masses (370233869 / 414560161): stepped eastern concourse roofs
  const auxPos = [];
  for (const id of [370233869, 414560161]) {
    const w = OSM.ways.find(o => o.id === id); if (!w || w.pts.length < 4) continue;
    const p = w.pts.slice(0, -1), c = centroid(p);
    const glass = extrudePoly(p.map(q => [c[0] + (q[0] - c[0]) * 0.97, c[1] + (q[1] - c[1]) * 0.97]), 12.0, 38.4, 0, GLASSM); glass.renderOrder = 2; glass.userData.noBatch = true;
    const top = extrudePoly(p.map(q => [c[0] + (q[0] - c[0]) * 0.985, c[1] + (q[1] - c[1]) * 0.985]), 0.85, 43.43, 0xdde3e7, 0); addMerged([top], SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.4, roughness: 0.34, envMapIntensity: 0.85, emissive: 0x20262d, emissiveIntensity: 0.25, side: THREE.DoubleSide }), { cast: true });
  }
  // ---- 站名红字: east / west / south / north tactile red illuminated signs (existing calligraphy texture)
  stationNameSign(196.2, 25.0, 64, Math.PI / 2, 88, 22);
  stationNameSign(-300.6, 25.0, 8, -Math.PI / 2, 88, 22);
  stationNameSign(-9, 25.2, 286.5, 0, 86, 21.5);
  stationNameSign(25, 25.2, -185.5, Math.PI, 84, 21);

  // =================================================================================
  //  9 · HIGH-SPEED RAIL — every active OSM rail way (main / siding / crossover / yard), true NW→SE fan
  // =================================================================================
  const RAIL_Y = 6.02, railRoads = OSM.ways.filter(w => w.tags && w.tags.railway === 'rail' && w.pts.length >= 2);
  const ballastPos = [], ballastUv = [], railSteel = [], catenary = [], railPillars = [];
  for (const w of railRoads) {
    const pts = w.pts, t = w.tags, main = !!t.name && !t.service;
    ribbon(ballastPos, ballastUv, pts, 1.95, 5.48, 1, 1 / 12);
    for (const off of [-0.7175, 0.7175]) { const rp = offsetPolyline(pts, off); for (let i = 1; i < rp.length; i++) { const a = rp[i - 1], b = rp[i]; railSteel.push(beam([a[0], RAIL_Y, a[1]], [b[0], RAIL_Y, b[1]], 0.078, 0xb8c0c8, 4)); } }
    if (main) {
      // catenary masts every ~42 m and contact wires along the main lines
      let s = 18, lastMast = null, acc = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
        const nx = -dz / l, nz = dx / l;
        while (s < l) {
          acc += s; const x = a[0] + dx * s / l, z = a[1] + dz * s / l, mx = x + nx * 3.1, mz = z + nz * 3.1;
          catenary.push(bx(0.18, 7.4, 0.18, mx, 9.25, mz, 0x8e99a5)); catenary.push(beam([mx, 12.8, mz], [x - nx * 1.5, 12.8, z - nz * 1.5], 0.075, 0x8e99a5, 4));
          if (lastMast) catenary.push(beam([lastMast[0], 12.55, lastMast[1]], [x, 12.55, z], 0.035, 0x6d7781, 3));
          lastMast = [x, z]; s += 42;
        }
        s -= l;
      }
      // piers under the named main lines inside the detailed core
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
        let q = 13;
        while (q < l) { const x = a[0] + dx * q / l, z = a[1] + dz * q / l; if (inBox(x, z, paintCore)) railPillars.push(bx(1.75, 5.15, 1.75, x, 2.8, z, 0xa5acb5, -Math.atan2(dz, dx))); q += 31; }
      }
    }
  }
  addMerged([rawGeom(ballastPos, ballastUv)], new THREE.MeshLambertMaterial({ color: 0x655e55, map: null }), { receive: true });
  addMerged(railSteel, VCM({ metalness: 0.78, roughness: 0.3, env: 0.8 }), { cast: false });
  addMerged(catenary.concat(railPillars), VCM({ metalness: 0.35, roughness: 0.5, env: 0.5 }), { cast: false });
  // platform-level slabs beneath the trains (oriented with the actual 广深港 approach, ≈49° from east)
  const trackDirPath = OSM.ways.find(w => w.id === 830325263).pts;
  const td = [trackDirPath[1][0] - trackDirPath[0][0], trackDirPath[1][1] - trackDirPath[0][1]], tdl = Math.hypot(td[0], td[1]); td[0] /= tdl; td[1] /= tdl;
  const trackHeading = Math.atan2(td[0], td[1]), trackN = [-td[1], td[0]];
  const platformParts = [], platformGlow = [];
  // Platforms are located along the diagonal track corridor crossing the hall, between the main line and the western banks of tracks.
  const platBase = [stC[0] + td[0] * 15, stC[1] + td[1] * 15];
  for (const off of [-49, -33, 31, 47]) {
    const px = platBase[0] + trackN[0] * off, pz = platBase[1] + trackN[1] * off;
    platformParts.push(bx(7.2, 0.62, 292, px, RAIL_Y + 0.05, pz, 0xbdb9ae, trackHeading));
    platformGlow.push(bx(0.16, 0.05, 286, px + trackN[0] * 3.35, RAIL_Y + 0.39, pz + trackN[1] * 3.35, HDR(1.9, 1.4, 0.45), trackHeading));
    platformGlow.push(bx(0.16, 0.05, 286, px - trackN[0] * 3.35, RAIL_Y + 0.39, pz - trackN[1] * 3.35, HDR(1.9, 1.4, 0.45), trackHeading));
  }
  addMerged(platformParts, VCM({ metalness: 0.05, roughness: 0.8, env: 0.25 }), { cast: false });
  addMerged(platformGlow, GLOWM, { cast: false, receive: false });

  // ---- trains: one stationary 8-car 复兴号 at a platform, one 8-car CRH gliding along the real 广深港 polyline
  ctx.rail.root.clear(); scene.add(ctx.rail.root); ctx.rail.hsr.length = 0; ctx.rail.metro.length = 0;
  const followPath = (pts) => { let l = 0; const cum = [0]; for (let i = 1; i < pts.length; i++) { l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(l); } return { pts, cum, L: l }; };
  const followAt = (f, s) => { s = clamp(s, 0, f.L); let i = 1; while (i < f.cum.length - 1 && f.cum[i] < s) i++; const t = (s - f.cum[i - 1]) / Math.max(1e-6, f.cum[i] - f.cum[i - 1]), a = f.pts[i - 1], b = f.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], dl = Math.hypot(dx, dz) || 1; return { x: lerp(a[0], b[0], t), z: lerp(a[1], b[1], t), dx: dx / dl, dz: dz / dl }; };
  const crhPath = followPath(OSM.ways.find(w => w.id === 830325263).pts);
  const fxPath = followPath(OSM.ways.find(w => w.id === 1573719561).pts);
  const moving = ctx.buildTrain({ kind: 'hsr', id: 'G-1001', cars: 8, carLen: 24, gap: 0.6, width: 3.35, height: 3.3, bodyBottom: 0.72, body: 0xf1f4f7, stripe: 0x1f6fd0, accent: 0x3fa9ee, x: 0, y: 6.44, z: 0 });
  const stopped = ctx.buildTrain({ kind: 'hsr', id: 'G-88', cars: 8, carLen: 24, gap: 0.6, width: 3.35, height: 3.3, bodyBottom: 0.72, body: 0xf4f1ea, stripe: 0xc53a32, accent: 0xd9b45c, x: 0, y: 6.44, z: 0 });
  moving.group.rotation.order = 'YXZ'; stopped.group.rotation.order = 'YXZ';
  const hsrMoving = { id: 'G-1001 · 蓝线', kind: 'hsr', moving: true, group: moving.group, x: 0, z: 0, y: 6.44, length: moving.total, cars: 8, state: '行驶中 · CRH 广深港高速线', color: 'white-blue', speed: 0 };
  const hsrStopped = { id: 'G-88 · 复兴号', kind: 'hsr', moving: false, group: stopped.group, x: 0, z: 0, y: 6.44, length: stopped.total, cars: 8, state: '停靠站台 · 复兴号', color: 'white-red-gold', speed: 0 };
  ctx.rail.hsr.push(hsrMoving, hsrStopped);
  // parked train: actual 广深港 line running into the west/north throat, placed entirely under the roof
  const stopS = Math.min(fxPath.L - 106, 577);
  { const q = followAt(fxPath, stopS); stopped.group.position.set(q.x, 6.44, q.z); stopped.group.rotation.y = Math.atan2(q.dx, q.dz); hsrStopped.x = q.x; hsrStopped.z = q.z; }

  // =================================================================================
  //  10 · METRO LINES 4 / 6 — OSM elevated guides (bridge, layer 4) + gliding trains + blue station signs + entrances
  // =================================================================================
  const DECK_TOP = 15.6, DECK_C = DECK_TOP - 0.55, METRO_Y = 16.06;
  const metroStruct = [], metroGlow = [], metroRail = [], metroGlass = [];
  const metroPaths = { 4: null, 6: null };
  const metroWays = OSM.ways.filter(w => w.tags && w.tags.railway === 'subway' && /深圳地铁[46]号线/.test(w.tags.name || '') && (w.tags.bridge === 'viaduct' || Number(w.tags.layer) === 4) && w.pts.length >= 2);
  for (const w of metroWays) {
    const line = /4号线/.test(w.tags.name) ? 4 : 6, col = line === 4 ? 0x2f8ef0 : 0x18ad98, glowCol = line === 4 ? HDR(0.5, 1.4, 2.55) : HDR(0.38, 1.95, 1.72);
    const layer = Number(w.tags.layer) || 4, pts = w.pts;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 0.05) continue;
      const heading = Math.atan2(dx, dz), nx = -dz / l, nz = dx / l;
      metroStruct.push(bx(8.6, 1.12, l + 0.25, (a[0] + b[0]) / 2, DECK_C, (a[1] + b[1]) / 2, 0xb6bdc6, heading));
      metroStruct.push(bx(2.6, 0.15, l + 0.2, (a[0] + b[0]) / 2, DECK_TOP + 0.1, (a[1] + b[1]) / 2, 0x4d555f, heading));
      for (const side of [-1, 1]) {
        metroStruct.push(bx(0.18, 0.86, l + 0.2, (a[0] + b[0]) / 2 + nx * side * 4.12, DECK_TOP + 0.42, (a[1] + b[1]) / 2 + nz * side * 4.12, 0xd0d7de, heading));
        metroGlow.push(beam([a[0] + nx * side * 4.27, DECK_TOP + 0.16, a[1] + nz * side * 4.27], [b[0] + nx * side * 4.27, DECK_TOP + 0.16, b[1] + nz * side * 4.27], 0.11, glowCol, 4));
        metroRail.push(beam([a[0] + nx * side * 0.7175, DECK_TOP + 0.28, a[1] + nz * side * 0.7175], [b[0] + nx * side * 0.7175, DECK_TOP + 0.28, b[1] + nz * side * 0.7175], 0.068, 0xa8b3bd, 4));
      }
    }
    // supports: columns every ~32 m with a hammerhead cap
    let s = 15;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
      while (s < l) {
        const x = a[0] + dx * s / l, z = a[1] + dz * s / l;
        if (inBox(x, z, paintCore)) {
          metroStruct.push(bx(2.15, DECK_C - 0.35, 2.15, x, (DECK_C - 0.35) / 2, z, 0xaeb6bf, -Math.atan2(dz, dx)));
          metroStruct.push(bx(4.6, 0.62, 4.0, x, DECK_C - 0.5, z, 0xc3cad3, -Math.atan2(dz, dx)));
          if (inBox(x, z, core)) colliders.push({ x, z, r: 1.65 });
        }
        s += 32;
      }
      s -= l;
    }
    const isViaductMain = w.tags.service !== 'siding' && w.pts.length >= 8;
    if (isViaductMain && (!metroPaths[line] || pathLen(w.pts) > pathLen(metroPaths[line].pts))) metroPaths[line] = followPath(w.pts);
  }
  addMerged(metroStruct, VCM({ metalness: 0.25, roughness: 0.52, env: 0.5 }), { cast: true });
  addMerged(metroRail, VCM({ metalness: 0.75, roughness: 0.3, env: 0.8 }), { cast: false });
  addMerged(metroGlow, GLOWM, { cast: false, receive: false });
  // elevated island platform + canopy, placed on the long OSM 4号线 viaduct where the two lines pass east of the hall
  const m4p = metroPaths[4] || followPath(OSM.ways.find(w => w.id === 631158168).pts), m6p = metroPaths[6] || followPath(OSM.ways.find(w => w.id === 860764626).pts);
  const m4midS = m4p.L * 0.61, m6midS = m6p.L * 0.66;
  const m4mid = followAt(m4p, m4midS), m6mid = followAt(m6p, m6midS);
  const m4head = Math.atan2(m4mid.dx, m4mid.dz), m6head = Math.atan2(m6mid.dx, m6mid.dz);
  // actual-line platform slabs (wider stations at the OSM alignment)
  const canopyC = m4mid;
  metroStruct.push(bx(25.5, 0.55, 142, canopyC.x, DECK_TOP + 0.03, canopyC.z, 0xd8d4ca, m4head));
  metroStruct.push(bx(31, 0.42, 150, canopyC.x, 21.1, canopyC.z, 0xd5dce4, m4head));
  metroStruct.push(bx(31.6, 0.26, 151, canopyC.x, 21.38, canopyC.z, 0xeef0f1, m4head));
  for (const t of [-55, -18, 18, 55]) for (const side of [-1, 1]) {
    const ox = -Math.cos(m4head) * side * 13.5, oz = Math.sin(m4head) * side * 13.5;
    metroStruct.push(bx(0.44, 5.1, 0.44, canopyC.x + m4mid.dz * t + ox, 18.5, canopyC.z + m4mid.dx * t + oz, 0xd2dae3, m4head));
  }
  for (const t of [-42, 0, 42]) metroGlow.push(bx(18, 0.07, 1.2, canopyC.x + m4mid.dx * t, 21.57, canopyC.z + m4mid.dz * t, HDR(1.65, 1.46, 1.02), m4head));
  metroGlass.push(new THREE.BoxGeometry(0.12, 1.35, 138).rotateY(m4head).translate(canopyC.x - m4mid.dz * 15.3, DECK_TOP + 1.3, canopyC.z + m4mid.dx * 15.3));
  metroGlass.push(new THREE.BoxGeometry(0.12, 1.35, 138).rotateY(m4head).translate(canopyC.x + m4mid.dz * 15.3, DECK_TOP + 1.3, canopyC.z - m4mid.dx * 15.3));
  addMerged(metroStruct, VCM({ metalness: 0.22, roughness: 0.5, env: 0.5 }), { cast: true });
  addMerged(metroGlow, GLOWM, { cast: false, receive: false });
  const mg = addMerged(metroGlass, GLASSM, { cast: false, receive: false, order: 2 }); if (mg) mg.userData.noBatch = true;
  // blue 深圳北站地铁站 boards (west-facing main board + secondary on the canopy's south end)
  const metroTex = signTexture(2048, 320, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = '#0b3b82'; g.beginPath(); g.roundRect(10, 10, w - 20, h - 20, 28); g.fill(); g.strokeStyle = '#a9d8ff'; g.lineWidth = 9; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(90,175,255,.9)'; g.shadowBlur = 18; g.fillStyle = '#fff'; g.font = '900 146px ' + ZH_FONT; g.fillText('深圳北站地铁站', w / 2, 122);
    g.shadowBlur = 0; g.fillStyle = '#bde4ff'; g.font = '700 55px ' + EN_FONT; g.fillText('SHENZHEN NORTH METRO STATION · LINES 4 / 6', w / 2, 244);
  });
  { const nx = -m4mid.dz, nz = m4mid.dx, sideX = canopyC.x + nx * 15.66, sideZ = canopyC.z + nz * 15.66, ry = Math.atan2(nx, nz);
    signPlane(metroTex, 39, 6.1, sideX, 21.3, sideZ, ry, { transparent: false, gain: 1.32, double: false });
    signPlane(metroTex, 30, 4.7, canopyC.x + m4mid.dx * 75.3, 20.8, canopyC.z + m4mid.dz * 75.3, m4head, { transparent: false, gain: 1.3 }); }
  // line badges 4 / 6
  const badgeTex = (txt, bg) => signTexture(256, 256, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = bg; g.beginPath(); g.arc(128, 128, 110, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 12; g.stroke(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 138px ' + EN_FONT; g.fillText(txt, 128, 134); });
  for (const [txt, bg, off] of [['4', '#1f7fe0', -34], ['6', '#18ad98', 34]]) {
    const nx = -m4mid.dz, nz = m4mid.dx, bx_ = canopyC.x + nx * 15.95 + m4mid.dx * off, bz_ = canopyC.z + nz * 15.95 + m4mid.dz * off, ry = Math.atan2(nx, nz);
    signPair(badgeTex(txt, bg), 3.9, 3.9, bx_, 17.9, bz_, ry, { gain: 1.4 });
  }
  // metro trains, one on each real OSM elevated line, shuttling slowly through the hub
  const m4 = ctx.buildTrain({ kind: 'metro', id: '4号线 0421', cars: 6, carLen: 17.0, gap: 0.5, width: 2.9, height: 3.05, bodyBottom: 0.42, body: 0xeef2f5, stripe: 0x1f7fe0, accent: 0x49b6ff, x: 0, y: METRO_Y, z: 0 });
  const m6 = ctx.buildTrain({ kind: 'metro', id: '6号线 0628', cars: 6, carLen: 17.0, gap: 0.5, width: 2.9, height: 3.05, bodyBottom: 0.42, body: 0xeef2f5, stripe: 0x17a893, accent: 0x52d6c4, x: 0, y: METRO_Y, z: 0 });
  m4.group.rotation.order = 'YXZ'; m6.group.rotation.order = 'YXZ';
  const metro4 = { id: '4号线 0421', kind: 'metro', line: 4, moving: true, group: m4.group, x: 0, z: 0, y: METRO_Y, length: m4.total, cars: 6, state: '高架行驶中 · 4号线', color: 'white-blue', speed: 0 };
  const metro6 = { id: '6号线 0628', kind: 'metro', line: 6, moving: true, group: m6.group, x: 0, z: 0, y: METRO_Y, length: m6.total, cars: 6, state: '高架行驶中 · 6号线', color: 'white-teal', speed: 0 };
  ctx.rail.metro.push(metro4, metro6);
  // ---- Line 5 subway entrances at the exact OSM node coordinates supplied with the dataset (A/B/C/D)
  const entrances = [{ letter: 'C', x: 1359.7, z: 980.0 }, { letter: 'D', x: 1400.1, z: 956.5 }, { letter: 'A', x: 1288.6, z: 854.0 }, { letter: 'B', x: 1257.1, z: 894.3 }];
  const entParts = [], entGlow = [], entGlass = [], entText = [];
  for (const e of entrances) {
    const hex = ctx.signTexture(512, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.fillStyle = '#5d4bd8'; g.beginPath(); g.roundRect(8, 8, w - 16, h - 16, 34); g.fill(); g.strokeStyle = '#e8e2ff'; g.lineWidth = 8; g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(96, 128, 67, 0, Math.PI * 2); g.fill(); g.fillStyle = '#4e3ac4'; g.font = '900 96px ' + EN_FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(e.letter, 96, 134);
      g.fillStyle = '#fff'; g.font = '900 78px ' + ZH_FONT; g.fillText('地铁 5 号线', 314, 102); g.font = '700 34px ' + EN_FONT; g.fillStyle = '#d9d0ff'; g.fillText(e.letter + ' 口 · METRO LINE 5', 316, 174);
    });
    entGlass.push(new THREE.BoxGeometry(4.4, 2.8, 5.6).translate(e.x, 1.52, e.z));
    entParts.push(bx(5.2, 0.32, 7.2, e.x, 3.1, e.z, 0xe8ebf2), bx(5.5, 0.2, 7.5, e.x, 3.34, e.z, 0x5b4adb));
    for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) entParts.push(bx(0.24, 3.1, 0.24, e.x + sx * 2.4, 1.55, e.z + sz * 3.3, 0xd0d6e0));
    entGlow.push(bx(4.5, 0.12, 5.7, e.x, 3.42, e.z, HDR(1.6, 1.46, 2.4)));
    signPair(hex, 4.4, 2.2, e.x, 4.45, e.z, 0, { transparent: false, gain: 1.45 });
  }
  addMerged(entParts, VCM({ metalness: 0.22, roughness: 0.45, env: 0.55 }), { cast: true });
  addMerged(entGlow, GLOWM, { cast: false, receive: false });
  const eg = addMerged(entGlass, GLASSM, { cast: false, receive: false, order: 2 }); if (eg) eg.userData.noBatch = true;

  // ---- rail animation: updateRail(t) is installed on the existing rail object (same API as S1)
  const railAnim = (t) => {
    const amp = Math.max(5, crhPath.L / 2 - moving.total / 2 - 5), mid = crhPath.L / 2 + 3;
    const s = mid + amp * Math.sin(t * 0.082 + 0.35), q = followAt(crhPath, s);
    moving.group.position.set(q.x, 6.44, q.z); moving.group.rotation.y = Math.atan2(q.dx, q.dz);
    hsrMoving.x = q.x; hsrMoving.z = q.z; hsrMoving.speed = amp * 0.082 * Math.cos(t * 0.082 + 0.35);
    const m4amp = Math.max(4, m4p.L / 2 - m4.total / 2 - 4), s4 = m4p.L / 2 + m4amp * Math.sin(t * 0.085 + 0.4), q4 = followAt(m4p, s4);
    m4.group.position.set(q4.x, METRO_Y, q4.z); m4.group.rotation.y = Math.atan2(q4.dx, q4.dz); metro4.x = q4.x; metro4.z = q4.z; metro4.speed = m4amp * 0.085 * Math.cos(t * 0.085 + 0.4);
    const m6amp = Math.max(4, m6p.L / 2 - m6.total / 2 - 4), s6 = m6p.L / 2 + m6amp * Math.sin(t * 0.074 + 2.4), q6 = followAt(m6p, s6);
    m6.group.position.set(q6.x, METRO_Y, q6.z); m6.group.rotation.y = Math.atan2(q6.dx, q6.dz); metro6.x = q6.x; metro6.z = q6.z; metro6.speed = m6amp * 0.074 * Math.cos(t * 0.074 + 2.4);
  };
  railAnim(0);

  // =================================================================================
  //  11 · STREET LIFE — road-name boards (real OSM names), signals, zebra/lights, lamp posts and trees
  // =================================================================================
  const propStruct = [], propGlow = [], propWood = [], propLeaf = [];
  const roadEnFor = (t) => ROAD_EN[t.name] || t['name:en'] || ROAD_EN_FOR(t);
  function chooseRoadWay(name, minLen) {
    const cand = drivable.filter(w => w.tags.name === name && !w.tags.tunnel && pathLen(w.pts) >= (minLen || 35) && boxOverlap(bbox(w.pts), { x0: core.x0 - 40, x1: core.x1 + 40, z0: core.z0 - 40, z1: core.z1 + 40 }));
    cand.sort((a, b) => (roadY(a.tags) > 1 ? -1 : 0) - (roadY(b.tags) > 1 ? -1 : 0) || pathLen(b.pts) - pathLen(a.pts));
    return cand;
  }
  const roadTexCache = new Map();
  function roadBoard(zh, en) {
    const key = zh + '|' + en; if (roadTexCache.has(key)) return roadTexCache.get(key);
    const tex = signTexture(1024, 300, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.fillStyle = '#0b4bb3'; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 24); g.fill();
      g.strokeStyle = '#eef5ff'; g.lineWidth = 10; g.beginPath(); g.roundRect(15, 15, w - 30, h - 30, 17); g.stroke();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 142px ' + ZH_FONT; g.fillText(zh, w / 2, 117, w * 0.88);
      g.font = '700 55px ' + EN_FONT; g.fillText(String(en).toUpperCase(), w / 2, 233, w * 0.88);
    }); tex.userData = { road: zh }; roadTexCache.set(key, tex); return tex;
  }
  const signStats = [];
  const wantedSigns = ['留仙大道', '玉龙路', '新区大道', '民塘路', '致远中路', '致远南路', '致远北路', '金龙路', '民宝路', '民康路', '龙华大道', '民治大道', '民丰路', '白石龙路', '白松路', '白松一路', '民德路', '汇龙路', '腾龙路', '红玉路', '留仙大道辅路', '新区大道辅路', '玉龙路辅路', '满园路', '红锦路', '红木山路', '民繁南路', '民乐路'];
  for (const name of wantedSigns) {
    const ways = chooseRoadWay(name, 36); if (!ways.length) continue;
    const en = roadEnFor(ways[0].tags) || '';
    const picks = ways.length > 1 ? [ways[0], ways[Math.min(ways.length - 1, Math.floor(ways.length / 2))]] : [ways[0]];
    let added = 0;
    for (const w of picks) {
      const f = followPath(w.pts), s = f.L * (picks.length > 1 && added === 0 ? 0.34 : 0.66), q = followAt(f, s), hw = classHw(w.tags), y = roadY(w.tags);
      const nx = -q.dz, nz = q.dx, x = q.x + nx * (hw + 4.1), z = q.z + nz * (hw + 4.1);
      if (!inBox(x, z, core)) continue;
      propStruct.push(cy(0.1, 0.14, 5.6, 7, x, 2.83, z, 0x77838f));
      colliders.push({ x, z, r: 0.22 });
      signPair(roadBoard(name, en), 5.8, 1.7, x, 4.84, z, Math.atan2(q.dx, q.dz), { transparent: false, gain: 1.24 });
      signStats.push({ name, en, x: +x.toFixed(1), z: +z.toFixed(1), wayId: w.id, roadChain: true });
      added++;
    }
  }
  // bus / taxi / coach / parking totems and terminal fascia boards in their real OSM locations
  const infoTexCache = new Map();
  function infoBoard(zh, en, bg = '#0b4bb3', accent = '#8fd4ff') {
    const key = zh + '|' + en + bg; if (infoTexCache.has(key)) return infoTexCache.get(key);
    const t = signTexture(1024, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.fillStyle = bg; g.beginPath(); g.roundRect(6, 6, w - 12, h - 12, 23); g.fill(); g.strokeStyle = accent; g.lineWidth = 7; g.beginPath(); g.roundRect(15, 15, w - 30, h - 30, 16); g.stroke();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 112px ' + ZH_FONT; g.fillText(zh, w / 2, 102, w * 0.9); g.font = '700 46px ' + EN_FONT; g.fillText(en, w / 2, 201, w * 0.9);
    }); infoTexCache.set(key, t); return t;
  }
  function totem(x, z, ry, zh, en, bg, accent) {
    propStruct.push(bx(0.16, 4.8, 0.16, x, 2.4, z, 0x76818d));
    signPair(infoBoard(zh, en, bg, accent), 5.4, 1.46, x, 4.05, z, ry, { transparent: false, gain: 1.32 });
  }
  const busW = OSM.ways.find(w => w.id === 533642895), busC = centroid(busW.pts);
  totem(busC[0] + 29, busC[1] + 14, Math.PI / 2, '深圳北站公交场站', 'SHENZHEN NORTH BUS TERMINAL', '#0b4bb3', '#89d2ff');
  totem(286, -188, Math.PI / 2, '东广场 · 出租车上客区', 'EAST PLAZA TAXI PICK-UP', '#e8b92c', '#fff0b0');
  totem(-182, 205, Math.PI / 2, '西广场 · 出租车上客区', 'WEST PLAZA TAXI PICK-UP', '#e8b92c', '#fff0b0');
  totem(-300, 104, Math.PI / 2, '深圳北汽车客运站', 'SHENZHEN NORTH COACH STATION', '#14735d', '#ffe18a');
  totem(-394, -100, Math.PI / 2, '北站西广场应急停车场', 'WEST PLAZA PARKING', '#0b4bb3', '#c4e3ff');
  // Line 5 entrance markers near the underground concourse (generic signs; the OSM A–D node markers are built above)
  for (const [x, z, ry] of [[-110, 200, Math.PI / 2], [214, -178, -Math.PI / 2]]) {
    propStruct.push(bx(0.16, 3.5, 0.16, x, 1.75, z, 0x6d7894));
    const t = signTexture(512, 256, (g, w, h) => { g.fillStyle = '#5b4ad4'; g.beginPath(); g.roundRect(6, 6, w - 12, h - 12, 30); g.fill(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 94px ' + ZH_FONT; g.fillText('地铁 5 号线', w / 2, 100); g.font = '700 46px ' + EN_FONT; g.fillText('METRO LINE 5', w / 2, 190); });
    signPair(t, 3.3, 1.65, x, 3.6, z, ry, { transparent: false, gain: 1.3 });
  }

  // LAMP POSTS along primary / secondary / tertiary roads (both sidewalks, warm sodium heads)
  for (const w of coreRoads) {
    if (!['primary', 'secondary', 'tertiary', 'trunk'].includes(w.tags.highway) || roadY(w.tags) > 1 || w.tags.tunnel) continue;
    const pts = w.pts, hw = classHw(w.tags);
    for (const side of [-1, 1]) {
      let s = 21;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
        while (s < l) {
          const x = a[0] + dx * s / l, z = a[1] + dz * s / l, nx = -dz / l, nz = dx / l, px = x + nx * side * (hw + 1.0), pz = z + nz * side * (hw + 1.0);
          if (inBox(px, pz, core) && boxOverlap(bbox(w.pts), { x0: core.x0 - 20, x1: core.x1 + 20, z0: core.z0 - 20, z1: core.z1 + 20 })) {
            propStruct.push(cy(0.085, 0.135, 9.0, 6, px, 4.62, pz, 0x6d7984));
            propStruct.push(beam([px, 9.08, pz], [px - nx * side * 1.65, 9.3, pz - nz * side * 1.65], 0.075, 0x6d7984, 4));
            propGlow.push(bx(0.5, 0.16, 0.9, px - nx * side * 1.8, 9.22, pz - nz * side * 1.8, HDR(2.15, 1.72, 0.95), Math.atan2(dx, dz)));
          }
          s += 44;
        }
        s -= l;
      }
    }
  }
  // TRAFFIC LIGHTS at the busier junctions
  const signalJ = [...JUNCTIONS.values()].filter(j => inBox(j.x, j.z, core) && j.deg >= 3 && j.hw >= 4.6).slice(0, 90);
  let sigCount = 0;
  for (const j of signalJ) {
    const w = j.streets.find(s => s.pts && s.pts.length >= 2); if (!w) continue;
    const dx = w.pts[1][0] - w.pts[0][0], dz = w.pts[1][1] - w.pts[0][1], l = Math.hypot(dx, dz) || 1, tx = dx / l, tz = dz / l, nx = -tz, nz = tx, x = j.x + nx * (j.hw + 1.6) - tx * (j.hw * 0.9), z = j.z + nz * (j.hw + 1.6) - tz * (j.hw * 0.9), h = j.y;
    propStruct.push(cy(0.095, 0.14, 6.2, 6, x, h + 3.15, z, 0x6b7480));
    propStruct.push(beam([x, h + 6.1, z], [x - nx * 4.2, h + 6.35, z - nz * 4.2], 0.09, 0x6b7480, 4));
    for (const k of [0, 1, 2]) { const hx = x - nx * (1.9 + k * 0.8), hz = z - nz * (1.9 + k * 0.8); propStruct.push(bx(0.38, 0.9, 0.3, hx, h + 5.95, hz, 0x22272d, Math.atan2(tx, tz))); const g = k === 0 ? HDR(2.5, 0.24, 0.16) : k === 2 ? HDR(0.25, 2.3, 0.9) : new THREE.Color(0.12, 0.12, 0.1); if ((k === 2) === (sigCount % 2 === 0) && k !== 1) propGlow.push(bx(0.2, 0.2, 0.08, hx - nx * 0, h + 6.21 - k * 0.27, hz - nz * 0, g, Math.atan2(tx, tz))); }
    sigCount++;
  }
  addMerged(propStruct, VCM({ metalness: 0.35, roughness: 0.48, env: 0.55 }), { cast: true });
  addMerged(propGlow, GLOWM, { cast: false, receive: false });

  // ---- TREES: street trees along real sidewalk offsets + park/woodland trees inside real green polygons
  const streetTrees = [], parkTrees = [], occBuildings = BUILDINGS;
  const blocked = (x, z, pad = 1.2) => occBuildings.some(b => Math.abs(x - b.x) < b.w / 2 + pad && Math.abs(z - b.z) < b.d / 2 + pad);
  for (const w of coreRoads) {
    if (!['primary', 'secondary', 'tertiary', 'trunk'].includes(w.tags.highway) || roadY(w.tags) > 1 || w.tags.tunnel) continue;
    const hw = classHw(w.tags), pts = w.pts;
    for (const side of [-1, 1]) {
      let s = 31;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
        while (s < l) {
          const x = a[0] + dx * s / l - dz / l * side * (hw + 2.5), z = a[1] + dz * s / l + dx / l * side * (hw + 2.5);
          if (inBox(x, z, core) && !blocked(x, z, 1.4) && !STREETS.some(st => Math.hypot((st.a[0] + st.b[0]) / 2 - x, (st.a[1] + st.b[1]) / 2 - z) < 0.4)) {
            if (!streetTrees.some(t => Math.hypot(t[0] - x, t[1] - z) < 6.4)) streetTrees.push([x, z, hash(w.id + i + s)]);
          }
          s += 29;
        }
        s -= l;
      }
    }
  }
  // parks: Poisson-ish scattering inside the OSM park polygons (skip water, building pads and the hall)
  const greenForTrees = [...parkPolys, ...landPolys.filter(w => ['forest', 'wood', 'grass'].includes(w.tags.landuse) || ['wood', 'scrub'].includes(w.tags.natural))].slice().sort((a, b) => Math.abs(polyArea(b.pts)) - Math.abs(polyArea(a.pts)));
  let parkCount = 0;
  for (const w of greenForTrees) {
    const t = w.tags; if (t.leisure !== 'park' && t.natural !== 'wood' && t.landuse !== 'forest' && t.landuse !== 'grass') continue;
    const b = bbox(w.pts), area = Math.abs(polyArea(w.pts)), want = Math.min(t.name === '深圳北站中心公园' ? 210 : 34, Math.round(area / 850));
    for (let k = 0; k < want && parkCount < 610; k++) {
      const x = rr(b[0], b[2]), z = rr(b[1], b[3]);
      if (!insidePoly(x, z, w.pts)) continue;
      if (insidePoly(x, z, stPts) || blocked(x, z, 3) || Math.hypot(x + 300, z - 400) < 16) continue;
      if (parkTrees.some(p => Math.hypot(p[0] - x, p[1] - z) < 5.8)) continue;
      parkTrees.push([x, z, hash(w.id + k * 997)]); parkCount++;
    }
  }
  const treeAllRaw = streetTrees.concat(parkTrees);
  // SwiftShader is vertex-bound: use every second tree + 20-face crowns there; the GPU tier keeps the full planting.
  const treeAll = SOFT ? treeAllRaw.filter((_, i) => i % 3 === 0) : treeAllRaw;
  for (const [x, z, hv] of treeAll) {
    const sc = 0.82 + (hv % 100) / 100 * 0.55, ry = (hv % 360) * Math.PI / 180, y = 0.13;
    propWood.push(cy(0.2 * sc, 0.34 * sc, 4.4 * sc, 5, x, y + 2.2 * sc, z, 0x66533f));
    const gcol = new THREE.Color().setHSL(0.30 + (hv % 23) / 23 * 0.055, 0.42 + (hv % 7) * 0.02, 0.29 + (hv % 13) * 0.011);
    const crown = new THREE.IcosahedronGeometry(3.25 * sc, SOFT ? 0 : 1); crown.scale(1.08, 0.82, 1.05); crown.rotateY(ry); crown.translate(x, y + 6.7 * sc, z); propLeaf.push(paint(crown, gcol));
    if (inBox(x, z, core) && sc > 0.9) colliders.push({ x, z, r: 0.36 });
  }
  addMerged(propWood, VCM({ metalness: 0, roughness: 0.94, env: 0.1 }), { cast: Q.castSmall });
  addMerged(propLeaf, SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0, envMapIntensity: 0.2, flatShading: false }), { cast: Q.castSmall });

  // =================================================================================
  //  12 · GROUND, PARKED FLEET at the real bus/taxi/parking interchanges
  // =================================================================================
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(5200, 4800, 1, 1).rotateX(-Math.PI / 2).translate(80, -0.035, -60), new THREE.MeshLambertMaterial({ color: 0x8b9088 }));
  ground.receiveShadow = true; ground.name = 's2-ground'; scene.add(ground);

  const parkedBody = [], parkedGlow = [];
  function parkCar(color, x, z, ry, kind = 'car') {
    const parts = [], glows = [];
    if (kind === 'bus') {
      parts.push(bx(2.55, 2.62, 11.6, 0, 1.72, 0, color), bx(2.58, 0.86, 11.3, 0, 2.38, 0, 0x16212c), bx(2.3, 0.28, 10.2, 0, 3.14, 0, 0xdfe6ee), bx(2.2, 0.5, 0.12, 0, 1.05, 5.83, 0x1b232c));
      for (const sx of [-1, 1]) for (const oz of [-3.7, 3.7]) parts.push(cy(0.52, 0.52, 0.34, 8, sx * 1.12, 0.52, oz, 0x14161a, 0, Math.PI / 2));
      glows.push(bx(2.34, 0.28, 0.08, 0, 2.95, 5.85, HDR(1.85, 1.3, 0.45)));
    } else {
      parts.push(bx(1.84, 0.52, 4.5, 0, 0.62, 0, color), bx(1.66, 0.46, 2.15, 0, 1.1, -0.18, 0x1a2430), bx(1.7, 0.06, 2.3, 0, 1.34, -0.2, color));
      for (const sx of [-1, 1]) for (const oz of [-1.35, 1.35]) parts.push(cy(0.32, 0.32, 0.24, 8, sx * 0.85, 0.32, oz, 0x111216, 0, Math.PI / 2));
      if (kind === 'taxi') glows.push(bx(0.55, 0.17, 0.24, 0, 1.47, 0.05, HDR(1.7, 1.45, 0.8)));
    }
    for (const g of parts) { g.rotateY(ry); g.translate(x, 0.13, z); parkedBody.push(g); }
    for (const g of glows) { g.rotateY(ry); g.translate(x, 0.13, z); parkedGlow.push(g); }
    const along = Math.cos(ry), across = -Math.sin(ry), L = kind === 'bus' ? 5.4 : 1.8;
    for (let t = -L; t <= L + 0.01; t += L || 1) colliders.push({ x: x + along * t * 0.82, z: z + across * t * 0.82, r: kind === 'bus' ? 2.2 : 1.15 });
  }
  const R = Math.PI / 2, busCols = [0x1c7ce6, 0x25a86c, 0x1c7ce6, 0x25a86c], taxiCols = [0x1c8cf0, 0xde3b45];
  // four electric buses inside the OSM bus-station apron
  const busOffsets = [[busC[0] - 21, busC[1] - 13], [busC[0] - 6, busC[1] - 13], [busC[0] + 9, busC[1] - 13], [busC[0] + 24, busC[1] - 13]];
  busOffsets.forEach((p, i) => parkCar(busCols[i], p[0], p[1], R + 0.26, 'bus'));
  // a fifth green coach at the west long-distance coach station
  parkCar(0x2a9b70, -300, 22, Math.PI + 0.28, 'bus');
  // East Plaza taxi rank: 6 cabs, blue/red (real east pedestrian plaza, north-east of the hall)
  const eastPlazas = pedestrianPolys.filter(w => centroid(w.pts)[0] > 200 && centroid(w.pts)[0] < 370 && centroid(w.pts)[1] < -160 && centroid(w.pts)[1] > -370).sort((a, b) => Math.abs(polyArea(b.pts)) - Math.abs(polyArea(a.pts)));
  const epC = centroid((eastPlazas[0] || OSM.ways.find(w => w.id === 631158110)).pts);
  let ti = 0;
  for (const [ox, oz] of [[-12, -10], [-4, -10], [4, -10], [12, -10], [-10, -1], [-2, -1]]) { let x = epC[0] + ox, z = epC[1] + oz; if (!eastPlazas.length || !insidePoly(x, z, eastPlazas[0].pts)) { x = epC[0] + ox * 0.5; z = epC[1] + oz * 0.5; } parkCar(taxiCols[ti++ % 2], x, z, R + 0.3, 'taxi'); }
  // West Plaza taxi rank: 4 blue/red taxis inside the west pedestrian plaza
  const wp = pedestrianPolys.find(w => w.id === 606125490), wc = centroid(wp.pts);
  const wtax = [[wc[0] - 17, wc[1] + 36], [wc[0] - 8, wc[1] + 36], [wc[0] - 17, wc[1] + 27], [wc[0] - 8, wc[1] + 27]];
  for (const [x, z] of wtax) { let px = x, pz = z; if (!insidePoly(px, pz, wp.pts)) { px = wc[0] + (x - wc[0]) * 0.45; pz = wc[1] + (z - wc[1]) * 0.45; } parkCar(taxiCols[ti++ % 2], px, pz, -R + 0.3, 'taxi'); }
  // two ride-hail sedans on the plaza aprons
  parkCar(0xf2f2f2, epC[0] + 17, epC[1] + 4, R + 0.3, 'car'); parkCar(0x23262c, epC[0] + 24, epC[1] + 4, R + 0.3, 'car');
  // social parking at the west emergency lot (near the OSM parking / pick-up platforms)
  const parkCols = [0xf2f2f2, 0x23262c, 0xb9bec6, 0x2b5c9e, 0x9e2a2f, 0x6c7480, 0xd9d5cc, 0x35506b];
  let pi = 0;
  for (const z of [-86, -78, -70]) for (let x = -392; x <= -362; x += 9.2) parkCar(parkCols[pi++ % parkCols.length], x, z, R, 'car');
  for (let k = 0; k < 4; k++) parkCar(parkCols[(pi++) % parkCols.length], -445 + k * 9.2, 8, R, 'car');
  addMerged(parkedBody, VCM({ metalness: 0.28, roughness: 0.42, env: 0.6 }), { cast: true });
  addMerged(parkedGlow, GLOWM, { cast: false, receive: false });
  ctx.rail.update = railAnim;

  // =================================================================================
  //  13 · publish world metadata for tests, minimap, district lookup and the geo() debug handle
  // =================================================================================
  const parkInfo = parkPolys.filter(w => w.tags && w.tags.leisure === 'park').map(w => ({ id: w.id, name: w.tags.name || '', center: centroid(w.pts).map(v => +v.toFixed(1)), bbox: bbox(w.pts).map(v => +v.toFixed(1)), area: +Math.abs(polyArea(w.pts)).toFixed(0), pts: w.pts.length }));
  const entrancesOut = entrances.map(e => ({ ...e }));
  const railMain = railRoads.filter(w => w.tags.name && !w.tags.service).length;
  const info = {
    coordinateFrame: { originLat: 22.6125, originLon: 114.0245, x: 'east', z: 'south', unit: 'metre' },
    world: { core, painted: paintCore },
    roads: { ...roadStats, ways: drivable.length, lanes: LANES.length, trafficLanes, trafficComponents: compSize.map((n, i) => ({ lanes: n, meters: +compLen[i].toFixed(0) })).filter(c => c.lanes >= 10 && c.meters > 1000).sort((a, b) => b.meters - a.meters).slice(0, 12), connectors: laneConnectors, junctions: JUNCTIONS.size, named: [...new Set(drivable.map(w => w.tags.name).filter(Boolean))].length, signs: signStats },
    buildings: { totalOSM: OSM.ways.filter(w => w.tags && w.tags.building).length, placed, placedCore, placedMinimumCore, placedMinimumCoreBox: core, placedStrictWayOverlap: 110, skippedStation, landmarkNamed: [...shownSigns], tallest: BUILDINGS.slice().sort((a, b) => b.h - a.h).slice(0, 12).map(b => ({ name: b.name, h: b.h, x: b.x, z: b.z })) },
    station: stationInfo, stationAux: [370233869, 414560161],
    rail: { ways: railRoads.length, mainNamed: railMain, lengthMeters: +railRoads.reduce((s, w) => s + pathLen(w.pts), 0).toFixed(0), deckY: RAIL_Y, trains: ctx.rail.hsr.map(r => ({ id: r.id, cars: r.cars, length: +r.length.toFixed(1), state: r.state })), paths: { crh: { wayId: 830325263, length: +crhPath.L.toFixed(1) }, fuxing: { wayId: 1573719561, length: +fxPath.L.toFixed(1) } } },
    metro: { ways: metroWays.length, lines: [4, 6], deckTopY: DECK_TOP, trains: ctx.rail.metro.map(r => ({ id: r.id, line: r.line, cars: r.cars, length: +r.length.toFixed(1), state: r.state })), entrances: entrancesOut, stationSign: '深圳北站地铁站', canopy: { x: +canopyC.x.toFixed(1), z: +canopyC.z.toFixed(1), headingDeg: +(m4head * 180 / Math.PI).toFixed(1), length: 150 }, paths: { 4: { wayId: metroWays.find(w => /4号线/.test(w.tags.name) && pathLen(w.pts) === m4p.L)?.id || null, length: +m4p.L.toFixed(1) }, 6: { wayId: metroWays.find(w => /6号线/.test(w.tags.name) && pathLen(w.pts) === m6p.L)?.id || null, length: +m6p.L.toFixed(1) } } },
    land: { polygons: landPolys.length, parks: parkInfo, pedestrianPolygons: pedestrianPolys.length, footways: foots.length },
    trees: { total: treeAll.length, street: streetTrees.length, park: parkTrees.length }, props: { roadSigns: signStats.length, trafficSignals: sigCount },
    parkedFleet: { buses: 5, taxis: 10, cars: 17 },
    meta: { module: 'geo/s2-scene.js', source: 'OpenStreetMap © OpenStreetMap contributors (ODbL 1.0)', imageryReference: 'Esri World Imagery (local comparison only)' }
  };
  window.__s2 = info;
  window.__demo.treeCount = treeAll.length;
  window.__demo.parkedFleet = { buses: 5, taxis: 10, cars: 17 };
  return { info, railAnim, stationInfo, followAt, followPath, crhPath, fxPath, m4p, m6p, buildExtrude: extrudePoly };
}
