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
  addMerged(landGeos, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x0c1c13, emissiveIntensity: 0.22 }), { receive: true, noBatch: SOFT });
  // plaza paving from closed highway=pedestrian footprints
  const slabCol = 0xbeb9ad;
  for (const w of pedestrianPolys) {
    if (w.id === 631158110) continue;   // S3: the raw OSM east-plaza slab is replaced by the designed plaza paving (the sunken court needs a real hole)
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
  const GLASS_COLS = [0xc4d7e4, 0xb9cfdf, 0xd0e0ea, 0xafc9db, 0xd9e5ec, 0xbed5e3, 0xc9dce8, 0xa9c5d8];
  const PASTEL_COLS = [0xe0d8c8, 0xd2d6d8, 0xe8e0d0, 0xc9c9c5, 0xdacfc0, 0xece8de, 0xd0dcde, 0xe2d2c2, 0xc6d0d8];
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
    // roof parapet ring (thin, reads as a proper flat roof edge from above). S3.2: restored on every building (S3.1 had trimmed the
    // far low-rise blocks for vertex budget; quality-first again).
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
  // S3 daytime facades: PBR glass curtain walls & painted-concrete blocks lit by a high sun, reflecting the PMREM sky.
  // Emissive is only the few warm interiors baked into the emissive atlas: nearly off by day (0.05–0.07), restored to
  // the old dusk glow (0.62 / 0.5) when the time-of-day palette switches to dusk.
  const wallMats = (tex, glass) => {
    if (!Q.buildingEmissive) return new THREE.MeshLambertMaterial({ map: tex.map, vertexColors: true, side: THREE.DoubleSide });
    const m = new THREE.MeshStandardMaterial({ map: tex.map, emissiveMap: tex.emissive || null, emissive: new THREE.Color(0xffc58c), emissiveIntensity: glass ? 0.06 : 0.05, vertexColors: true, metalness: glass ? 0.42 : 0.03, roughness: glass ? 0.2 : 0.74, envMapIntensity: glass ? 1.15 : 0.3, side: THREE.DoubleSide });
    m.userData.s3Emissive = { day: glass ? 0.06 : 0.05, dusk: glass ? 0.62 : 0.5 }; return m;
  };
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
  addMerged(waterTowers, VCM({ metalness: 0.15, roughness: 0.68, env: 0.32 }), { cast: true });   // S3.2: rooftop trim casts again onto the 2048² shadow map

  // ---- real landmark lettering (glowing Chinese + English) on the biggest named facades
  const signCache = new Map();
  const glowTexture = (zh, en, col = '#ffffff', enCol = '#e3f1ff') => {
    const key = zh + '|' + en; if (signCache.has(key)) return signCache.get(key);
    const tex = signTexture(1024, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.textBaseline = 'middle';
      // daytime roof lettering: solid, crisp, opaque strokes on a dark steel-blue backing plate — not neon outlines
      g.fillStyle = 'rgba(16,34,54,0.78)'; g.beginPath(); g.roundRect(38, 16, w - 76, h - 32, 22); g.fill();
      g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 6; g.shadowOffsetY = 3;
      g.fillStyle = col; g.font = '900 128px ' + ZH_FONT; g.fillText(zh, w / 2, 96, w * 0.9);
      g.fillStyle = enCol; g.font = '700 44px ' + EN_FONT; g.fillText(String(en || '').toUpperCase(), w / 2, 208, w * 0.9);
    }); tex.userData = { s2sign: zh }; signCache.set(key, tex); return tex;
  };
  buildingSigns.sort((a, b) => Number(b.key) - Number(a.key) || b.h - a.h);
  const shownSigns = new Set();
  for (const s of buildingSigns) {
    if (shownSigns.has(s.name)) continue; if (shownSigns.size >= 22 && !s.key) continue; shownSigns.add(s.name);
    const big = s.h > 85 || s.key, sw = Math.min(Math.max(s.w * 0.8, 17), s.h > 170 ? 48 : 31), sh = sw * 0.25;
    const sy = s.h > 170 ? s.h * 0.84 : Math.min(s.h * 0.92, s.h - 4);
    // south-facing (readable from the station / south) + a second copy on the north face for towers
    signPlane(glowTexture(s.name, s.en, s.h > 170 ? '#ffffff' : '#eef7ff', '#cfe8ff'), sw, sh, s.x, sy, s.z + s.d / 2 + 0.8, 0, { gain: 1.02, order: 3 });
    if (s.h > 85) signPlane(glowTexture(s.name, s.en, '#f3f9ff', '#c9e2ff'), sw, sh, s.x, sy, s.z - s.d / 2 - 0.8, Math.PI, { gain: 1.0, order: 3 });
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
  // ---- S3 curtain wall: full-height blue-grey reflective glass, dense silver vertical mullions every ~2.4 m + transoms
  const hallPoly = scaledPoly(stPts, 0.84), hallTop = 38.4, hallBottom = 0.55;
  // Roof-grid / facade frame: a runs along the real plaza-facing roof edge (E→N side, 47.16° from +x), b points out of the
  // facade toward the East Plaza. The plaza axis is a≈5, roof front edge b≈215.3, OSM east plaza pedestrian area b≈362..475.
  const ROOF_ANG = Math.atan2(stPts[12][1] - stPts[13][1], stPts[12][0] - stPts[13][0]);
  const gd = [Math.cos(ROOF_ANG), Math.sin(ROOF_ANG)], gn = [gd[1], -gd[0]];
  const stAB = (x, z) => [(x - stC[0]) * gd[0] + (z - stC[1]) * gd[1], (x - stC[0]) * gn[0] + (z - stC[1]) * gn[1]];
  const P2 = (a, b) => [stC[0] + gd[0] * a + gn[0] * b, stC[1] + gd[1] * a + gn[1] * b];
  const abBox = (w, h, d, a, b, y, color) => { const p = P2(a, b); return bx(w, h, d, p[0], y, p[1], color, -ROOF_ANG); };
  // Shared layout of the S3 East Plaza (all in the roof-grid a/b frame): symmetric about a=5 in front of the real facade.
  const S3_PLAZA = { a0: 5, pitA0: -44, pitA1: 54, pitB0: 314, pitB1: 390, openA0: -38, openA1: 48, openB0: 320, openB1: 384, floorY: -3.55, roadB: a => 469.4 - 0.181 * (a - 17.5), cylA: 5, cylB: 402, pyrA: 5, pyrB: 350 };
  const abRot = ry => ry;   // (helper for readability)
  const stationGlassMat = SOFT ? new THREE.MeshLambertMaterial({ color: 0x76a4c8, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ color: 0x6a9ac2, metalness: 0.58, roughness: 0.16, envMapIntensity: 1.3, side: THREE.DoubleSide });
  stationGlassMat.userData.s3Color = { day: 0x6a9ac2, dusk: 0x5f8fbd };
  const hallMesh = extrudePoly(hallPoly, hallTop - hallBottom, hallTop, 0, stationGlassMat);
  hallMesh.name = 's3-station-curtainwall'; hallMesh.userData.noBatch = true; hallMesh.castShadow = false; hallMesh.receiveShadow = false;
  const stationStruct = [], stationGlow = [], stationRoofMarks = [], roofRibs = [], roofLights = [];
  // dark polished granite podium under the glass wall
  stationStruct.push(extrudePoly(scaledPoly(stPts, 0.862), 0.85, 0.98, 0x7e858a));
  // hero tree columns under the cantilever, following the real inset outline (trunks reach the ground now)
  const colRing = scaledPoly(stPts, 0.91);
  for (let i = 0; i < colRing.length; i++) {
    const a = colRing[i], b = colRing[(i + 1) % colRing.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 13) continue;
    const n = Math.max(1, Math.floor(len / 29));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.35) / n, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, top = 42.1;
      stationStruct.push(cy(0.62, 0.98, top - 0.4, 10, x, (top + 0.4) / 2, z, 0xe8edf1));
      stationStruct.push(cy(1.08, 1.28, 0.7, 10, x, 0.48, z, 0xd4dade));
      for (let j = 0; j < 5; j++) { const ang = j / 5 * Math.PI * 2 + i; stationStruct.push(beam([x + Math.cos(ang) * 0.4, top - 6.2, z + Math.sin(ang) * 0.4], [x + Math.cos(ang) * 4.2, top, z + Math.sin(ang) * 4.2], 0.24, 0xe1e7ed, 5)); }
    }
  }
  // concourse columns in the central hall
  for (const p of [[-164, 65], [-196, 5], [105, 68], [70, 108], [144, 15], [24, 6], [-55, 205]]) {
    if (insidePoly(p[0], p[1], hallPoly)) stationStruct.push(cy(0.8, 1.0, hallTop - hallBottom, 10, p[0], (hallTop + hallBottom) / 2, p[1], 0xd9dee5));
  }
  // curtain-wall grid: vertical silver mullions (2.4 m rhythm, every 4th is a deeper master fin) + 11 transoms per edge
  {
    const hp = hallPoly, mullH = hallTop - hallBottom + 0.15, yMid = (hallTop + hallBottom) / 2;
    for (let i = 0; i < hp.length; i++) {
      const a = hp[i], b = hp[(i + 1) % hp.length], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 1) continue;
      const n = Math.max(1, Math.round(len / 2.4)), ry = Math.atan2(-dz, dx);
      for (let k = 0; k < n; k++) {
        const t = k / n, x = a[0] + dx * t, z = a[1] + dz * t, master = k % 4 === 0;
        stationStruct.push(bx(master ? 0.22 : 0.105, mullH, master ? 0.34 : 0.22, x, yMid, z, master ? 0xeef2f5 : 0xd6dee6, ry));
      }
      for (const y of [3.4, 6.6, 9.8, 13.0, 16.2, 19.4, 22.6, 25.8, 29.0, 32.2, 35.4, 37.9]) stationStruct.push(beam([a[0], y, a[1]], [b[0], y, b[1]], 0.085, 0xdfe6ec, 4));
      // dark shadow reveal just under the roof line
      stationStruct.push(beam([a[0], hallTop - 0.25, a[1]], [b[0], hallTop - 0.25, b[1]], 0.2, 0x5e6b76, 4));
    }
  }
  // round glass entrance drums along the plaza facade (three on the central hall, matching the real east entrance rhythm)
  {
    const drums = [];
    for (const aC of [-58, 0, 58]) {
      const c = P2(aC, 189.5);
      const body = new THREE.CylinderGeometry(7.1, 7.3, 12.4, 28, 1, true); body.translate(c[0], 0.45 + 6.2, c[1]); drums.push(body);
      stationStruct.push(cy(7.45, 7.65, 0.42, 28, c[0], 12.85, c[1], 0xe4e9ed));
      for (let k = 0; k < 18; k++) { const ang = k / 18 * Math.PI * 2; stationStruct.push(cy(0.1, 0.1, 12.3, 4, c[0] + Math.cos(ang) * 7.25, 6.6, c[1] + Math.sin(ang) * 7.25, 0xd9e1e8)); }
      for (const yy of [0.8, 4.9, 9.0, 12.35]) { const ring = new THREE.TorusGeometry(7.25, 0.11, 5, 28); ring.rotateX(Math.PI / 2); ring.translate(c[0], yy, c[1]); stationStruct.push(paint(ring, 0xe3e9ee)); }
      // dark entrance portal on the plaza side (+gn)
      stationStruct.push(abBox(4.6, 4.6, 0.26, aC, 196.55, 2.75, 0x1d2a34));
      stationStruct.push(abBox(6.4, 0.3, 2.2, aC, 197.6, 5.25, 0xd6dde3));
      stationStruct.push(abBox(0.18, 4.6, 0.32, aC, 196.68, 2.75, 0xf0f3f5));
    }
    const dm = new THREE.Mesh(mergeGeometries(drums), stationGlassMat); dm.name = 's3-entrance-drums'; dm.userData.noBatch = true; dm.castShadow = false; dm.receiveShadow = false; scene.add(dm);
  }
  // ---- the white roof slab: exact OSM outline extruded 1.15 m thick with its top at 43.6 m (top-face geometry untouched for T10)
  const roofMat = SOFT ? new THREE.MeshLambertMaterial({ color: 0xe3e8ea, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ color: 0xe6ebee, metalness: 0.24, roughness: 0.36, envMapIntensity: 0.6, side: THREE.DoubleSide });
  const roofObj = extrudePoly(stPts, 1.15, 43.6, 0, roofMat); roofObj.name = 's2-station-roof'; roofObj.castShadow = true; roofObj.receiveShadow = true; roofObj.userData.s2Roof = stationInfo;
  // ---- S3 gridded skylight roof skin: 8×8 cells of 4 m (32 m tile) aligned to the real roof edge direction, UV in (a,b).
  const ROOF_TILE = 32;
  const roofGridTex = (() => {
    const S = 512, N = 8, cs = S / N, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    let sd = 987654321; const rnd = () => { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; return sd / 4294967296; };
    g.fillStyle = '#dde4e8'; g.fillRect(0, 0, S, S);
    for (let r = 0; r < N; r++) for (let col = 0; col < N; col++) {
      const x = col * cs, y = r * cs, t = rnd(), glassCell = rnd() < 0.2;
      const grd = g.createLinearGradient(x, y, x + cs, y + cs);
      if (glassCell) { grd.addColorStop(0, '#c4d9e7'); grd.addColorStop(0.5, '#9bbcd2'); grd.addColorStop(1, '#b4ccdc'); }
      else { const v0 = 224 + Math.round(t * 14), v1 = 186 + Math.round(t * 16); grd.addColorStop(0, 'rgb(' + v0 + ',' + (v0 + 2) + ',' + (v0 + 4) + ')'); grd.addColorStop(1, 'rgb(' + v1 + ',' + (v1 + 5) + ',' + (v1 + 9) + ')'); }
      g.fillStyle = grd; g.fillRect(x + 1, y + 1, cs - 2, cs - 2);
      // internal skylight sub-grid (4×4 tiny glazing bars per cell) → the dense dotted lattice of the real roof from afar
      g.strokeStyle = glassCell ? 'rgba(58,92,118,0.55)' : 'rgba(86,110,130,0.5)'; g.lineWidth = 1.25;
      for (let k = 1; k < 4; k++) { g.beginPath(); g.moveTo(x + k * cs / 4, y + 2); g.lineTo(x + k * cs / 4, y + cs - 2); g.stroke(); g.beginPath(); g.moveTo(x + 2, y + k * cs / 4); g.lineTo(x + cs - 2, y + k * cs / 4); g.stroke(); }
      if (glassCell) { g.fillStyle = 'rgba(255,255,255,0.20)'; g.beginPath(); g.moveTo(x + 2, y + cs * 0.72); g.lineTo(x + cs * 0.66, y + 2); g.lineTo(x + cs - 3, y + 2); g.lineTo(x + 2, y + cs - 3); g.closePath(); g.fill(); }
      // raised skylight grid line: dark seam + light top bevel
      g.strokeStyle = 'rgba(64,90,110,0.98)'; g.lineWidth = 4.6; g.strokeRect(x + 1.8, y + 1.8, cs - 3.6, cs - 3.6);
      g.strokeStyle = 'rgba(252,254,255,0.8)'; g.lineWidth = 1.2; g.strokeRect(x + 4.7, y + 4.7, cs - 9.4, cs - 9.4);
    }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy()); return t;
  })();
  {
    const tris = THREE.ShapeUtils.triangulateShape(stPts.map(p => new THREE.Vector2(p[0], p[1])), []), pos = [], uv = [];
    for (const tr of tris) for (const idx of tr) { const p = stPts[idx], q = stAB(p[0], p[1]); pos.push(p[0], 43.622, p[1]); uv.push(q[0] / ROOF_TILE, q[1] / ROOF_TILE); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    const mat = SOFT ? new THREE.MeshLambertMaterial({ map: roofGridTex, color: 0xffffff, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ map: roofGridTex, color: 0xffffff, roughness: 0.44, metalness: 0.12, envMapIntensity: 0.4, side: THREE.DoubleSide });
    const grid = new THREE.Mesh(g, mat); grid.name = 's3-roof-skylight-grid'; grid.receiveShadow = true; grid.castShadow = false; grid.userData.noBatch = true; scene.add(grid);
  }
  // ---- curved ribbed eave apron ("上平下曲"): round white/silver fins hanging from the roof edge, sweeping inward & down
  {
    const fins = [], skin = [], finStep = SOFT ? 2.6 : 1.22, prof = [[0, 43.52], [1.3, 42.25], [3.4, 40.1], [6.2, 37.7], [9.6, 35.8], [13.2, 34.6]];
    const skinPos = [], skinCol = [];
    for (let i = 0; i < stPts.length; i++) {
      const a = stPts[i], b = stPts[(i + 1) % stPts.length], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz); if (len < 1.2) continue;
      const tx = dx / len, tz = dz / len; let nx = -tz, nz = tx, mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      if (!insidePoly(mx + nx * 2.5, mz + nz * 2.5, stPts)) { nx = -nx; nz = -nz; }
      if (nz * gn[1] + nx * gn[0] > -0.12) continue;          // only the edges that face the East Plaza / camera side
      const n = Math.max(2, Math.round(len / finStep));
      for (let k = 0; k <= n; k++) {
        const t = k / n, px = a[0] + dx * t, pz = a[1] + dz * t;
        const tone = k % 3 === 0 ? 0xf6f8f9 : (k % 3 === 1 ? 0xe2e8ec : 0xedf1f4);
        for (let m = 1; m < prof.length; m++) fins.push(beam([px + nx * prof[m - 1][0], prof[m - 1][1], pz + nz * prof[m - 1][0]], [px + nx * prof[m][0], prof[m][1], pz + nz * prof[m][0]], SOFT ? 0.27 : 0.22, tone, 4));
      }
      // backing skin behind the fins (ribs read as real depth, dark shadow between them)
      for (let m = 1; m < prof.length; m++) {
        const s0 = prof[m - 1], s1 = prof[m];
        const A = [a[0] + nx * s0[0], s0[1], a[1] + nz * s0[0]], B = [b[0] + nx * s0[0], s0[1], b[1] + nz * s0[0]], C = [b[0] + nx * s1[0], s1[1], b[1] + nz * s1[0]], D = [a[0] + nx * s1[0], s1[1], a[1] + nz * s1[0]];
        for (const p of [A, B, C, A, C, D]) { skinPos.push(p[0], p[1], p[2]); const c = m > 3 ? 0.36 : 0.48; skinCol.push(c * 0.94, c * 0.98, c * 1.04); }
      }
      // bottom lip along the innermost curve
      const li = prof[prof.length - 1];
      fins.push(beam([a[0] + nx * li[0], li[1], a[1] + nz * li[0]], [b[0] + nx * li[0], li[1], b[1] + nz * li[0]], 0.24, 0xe9eef2, 5));
    }
    if (!SOFT) {   // software tier: the roof slab + curtain wall carry the silhouette; skip the dense rib mesh there (vertex-bound SwiftShader)
      const sk = rawGeom(skinPos, null, skinCol); const skm = new THREE.Mesh(sk, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.25, envMapIntensity: 0.5 })); skm.name = 's3-eave-apron-skin'; skm.userData.noBatch = true; scene.add(skm);
      const fm = addMerged(fins, VCM({ metalness: 0.42, roughness: 0.4, env: 0.7 }), { cast: true }); if (fm) fm.name = 's3-eave-apron-fins';
    }
  }
  // ---- 站名: thick solid red "深圳北站" letters standing on the roof edge + smaller English line to the right (as in ref-01/02/03).
  // No glow, no outline: opaque cut-out faces with 7 extruded red return layers stepping back into the roof (reads as solid 3D letters).
  {
    const zhTex = signTexture(2048, 384, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 306px ' + ZH_FONT; g.lineJoin = 'round';
      const grd = g.createLinearGradient(0, 24, 0, 360); grd.addColorStop(0, '#f23a30'); grd.addColorStop(0.45, '#dc2a25'); grd.addColorStop(0.8, '#b81b1f'); grd.addColorStop(1, '#8e1016');
      for (const [ch, x] of [['深', 262], ['圳', 770], ['北', 1278], ['站', 1786]]) {
        g.fillStyle = 'rgba(84,8,10,1)'; g.fillText(ch, x + 7, 204);
        g.fillStyle = grd; g.fillText(ch, x, 192);
        g.fillStyle = 'rgba(255,170,140,0.28)'; g.fillText(ch, x, 190.5);
      }
    });
    const enTex = signTexture(2048, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 148px ' + EN_FONT;
      g.fillStyle = 'rgba(70,10,12,0.95)'; g.fillText('SHENZHEN NORTH RAILWAY STATION', w / 2 + 4, 138, w * 0.95);
      g.fillStyle = '#b7222b'; g.fillText('SHENZHEN NORTH RAILWAY STATION', w / 2, 132, w * 0.95);
    });
    const layerMat = (tex, k, n) => { const m = new THREE.MeshBasicMaterial({ map: tex, transparent: false, alphaTest: 0.42, side: THREE.FrontSide, depthWrite: true }); const v = k === 0 ? 1.0 : 0.82 - 0.075 * k; m.color.setRGB(v, v * 0.95, v * 0.95); m.userData.noBatch = true; return m; };
    const addName = (edgeB, sign) => {
      const ry = sign > 0 ? Math.PI - ROOF_ANG : -ROOF_ANG;
      const place = (tex, w, h, aC, yC, layers) => {
        for (let k = 0; k < layers; k++) {
          const b = edgeB + sign * (0.98 - k * 0.17), p = P2(aC, b);
          const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), layerMat(tex, k, layers)); m.position.set(p[0], yC, p[1]); m.rotation.y = ry; m.userData.noBatch = true; m.name = 's3-station-name-' + (sign > 0 ? 'front' : 'rear') + '-' + k; scene.add(m);
        }
      };
      place(zhTex, 54, 54 * 384 / 2048, 2, 43.62 + 54 * 384 / 2048 * 0.56, 7);
      place(enTex, 36, 36 * 256 / 2048, -49, 44.15 + 36 * 256 / 2048 * 0.5, 5);
      // steel mounting rail + brackets on the roof edge behind the letters (so they stand on the building, not float)
      const railB = edgeB + sign * 0.42;
      scene.add((() => { const m = new THREE.Mesh(mergeGeometries([abBox(66, 0.42, 0.36, -10, railB, 44.05, 0x4f5b66), abBox(40, 0.3, 0.3, -49, railB, 44.55, 0x4f5b66)]), VCM({ metalness: 0.45, roughness: 0.45, env: 0.5 })); m.userData.noBatch = true; m.castShadow = true; m.name = 's3-station-name-rail'; return m; })());
    };
    addName(215.3, 1);
    addName(-185.6, -1);
  }
  addMerged(stationStruct, VCM({ metalness: 0.32, roughness: 0.46, env: 0.62 }), { cast: true });
  // (S3) the two auxiliary OSM train-station footprints (370233869 / 414560161) are interior concourse roofs that lie wholly
  // under the main skylight roof; the old translucent extrude boxes poked through it, so they are no longer extruded.
  // (S3) the old floating neon station-name panels were replaced by the solid roof-edge letters built above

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

  // ---- S3 TREES. The S2 lollipops (giant single icosahedron balls) are gone. Now: slender multi-lobe broadleaf street trees
  // (6–9 m tall, 3.8–5.4 m crowns, three shape variants, per-tree colour variation) instanced with InstancedMesh on the GPU
  // tier and merged into one mesh on the software tier, plus drooping feather-palm rows on the East Plaza.
  const streetTrees = [], parkTrees = [], occBuildings = BUILDINGS;
  const blocked = (x, z, pad = 1.2) => occBuildings.some(b => Math.abs(x - b.x) < b.w / 2 + pad && Math.abs(z - b.z) < b.d / 2 + pad);
  const jList = [...JUNCTIONS.values()];
  const nearJunction = (x, z, pad) => jList.some(j => Math.hypot(j.x - x, j.z - z) < j.hw + pad);
  const inPlazaDesign = (x, z) => { const q = stAB(x, z); return q[0] > -86 && q[0] < 98 && q[1] > 228 && q[1] < S3_PLAZA.roadB(q[0]) - 7.4; };
  const inPit = (x, z, pad = 0) => { const q = stAB(x, z); return q[0] > S3_PLAZA.pitA0 - pad && q[0] < S3_PLAZA.pitA1 + pad && q[1] > S3_PLAZA.pitB0 - pad && q[1] < S3_PLAZA.pitB1 + pad; };
  const okTreeSpot = (x, z, pad = 1.4) => inBox(x, z, core) && !blocked(x, z, pad) && !insidePoly(x, z, stPts) && !inPlazaDesign(x, z) && !nearJunction(x, z, 2.6) && !STREETS.some(st => Math.hypot((st.a[0] + st.b[0]) / 2 - x, (st.a[1] + st.b[1]) / 2 - z) < 0.4);
  for (const w of coreRoads) {
    if (!['primary', 'secondary', 'tertiary', 'trunk'].includes(w.tags.highway) || roadY(w.tags) > 1 || w.tags.tunnel) continue;
    const hw = classHw(w.tags), pts = w.pts, off = hw + 2.55;
    for (const side of [-1, 1]) {
      let nxt = 9 + (hash(w.id + side * 11) % 5);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) { continue; }
        while (nxt < l) {
          const x = a[0] + dx * nxt / l - dz / l * side * off, z = a[1] + dz * nxt / l + dx / l * side * off, hv = hash(w.id * 131 + side * 17 + i * 7 + Math.round(nxt * 13));
          if (okTreeSpot(x, z, 1.45) && !streetTrees.some(t => Math.hypot(t[0] - x, t[1] - z) < 7.2)) streetTrees.push([x, z, hv]);
          nxt += 11.1 + (hv % 5) * 0.3;
        }
        nxt -= l;
      }
    }
  }
  const greenForTrees = [...parkPolys, ...landPolys.filter(w => ['forest', 'wood', 'grass'].includes(w.tags.landuse) || ['wood', 'scrub'].includes(w.tags.natural))].slice().sort((a, b) => Math.abs(polyArea(b.pts)) - Math.abs(polyArea(a.pts)));
  let parkCount = 0;
  for (const w of greenForTrees) {
    const t = w.tags; if (t.leisure !== 'park' && t.natural !== 'wood' && t.landuse !== 'forest' && t.landuse !== 'grass') continue;
    const b = bbox(w.pts), area = Math.abs(polyArea(w.pts)), want = Math.min(t.name === '深圳北站中心公园' ? 150 : 18, Math.round(area / 1200));
    for (let k = 0; k < want * 4 && parkCount < 370; k++) {
      const x = rr(b[0], b[2]), z = rr(b[1], b[3]);
      if (!insidePoly(x, z, w.pts)) continue;
      if (insidePoly(x, z, stPts) || blocked(x, z, 3) || inPlazaDesign(x, z) || Math.hypot(x + 300, z - 400) < 15) continue;
      if (parkTrees.some(p => Math.hypot(p[0] - x, p[1] - z) < 5.4)) continue;
      parkTrees.push([x, z, hash(w.id + k * 997 + parkCount)]); parkCount++; if (parkCount >= 370) break;
    }
  }
  // ---- broadleaf geometry: 3 variants, each a cluster of 4–5 irregular low-poly leaf masses on a slim forked trunk
  const treeRnd = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let q = Math.imul(a ^ (a >>> 15), 1 | a); q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q; return ((q ^ (q >>> 14)) >>> 0) / 4294967296; }; };
  const leafGeom = (cx, cy, cz, rx, ry, rz, shade, seed, detail) => {
    // S3.2: real GPUs draw the detailed 7×4 lobes (42 tris each → 4 lobes = 168 tris/tree, back in the S3 150–190 range); the software
    // tier keeps the 6×4 single-lobe LOD (36 tris/tree).
    const g = new THREE.SphereGeometry(1, detail ? 7 : 6, 4), pos = g.attributes.position, rd = treeRnd(seed);
    const ph = rd() * 6.28, ph2 = rd() * 6.28;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ang = Math.atan2(z, x);
      const bump = 1 + 0.16 * Math.sin(ang * 3 + ph) + 0.11 * Math.sin(y * 4.2 + ph2) + 0.06 * Math.sin(ang * 7 + y * 5);
      pos.setXYZ(i, x * rx * bump + cx, y * ry * (1 + 0.08 * Math.sin(ang * 4 + y * 3)) + cy, z * rz * bump + cz);
    }
    g.computeVertexNormals();
    // shade gradient: darker underneath, sunlit yellow-green on top; instance colour supplies the actual hue
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { const t = clamp((pos.getY(i) - (cy - ry)) / (2 * ry), 0, 1), v = shade * (0.62 + 0.46 * t); col[i * 3] = v * 0.93; col[i * 3 + 1] = v; col[i * 3 + 2] = v * 0.80; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
  };
  const buildTree = (v, detail) => {
    const rd = treeRnd(1000 + v * 77), trunk = [], foliage = [];
    const th = 3.9 + v * 0.16;
    // one tapered trunk (capped) — branches are hidden inside the crown and only cost triangles
    // S3.2: detailed GPU trunks restore the tapered capped trunk + root collar (56 tris/tree); the software tier keeps open-ended 5-seg trunks.
    if (detail) {
      trunk.push(paint(new THREE.CylinderGeometry(0.10, 0.205, th, 7).translate(0, th / 2, 0), 0x6b5744));
      trunk.push(paint(new THREE.CylinderGeometry(0.245, 0.3, 0.24, 7).translate(0, 0.12, 0), 0x5c4b3b));
    } else trunk.push(paint(new THREE.CylinderGeometry(0.10, 0.205, th, 5, 1, true).translate(0, th / 2, 0), 0x6b5744));
    // S3.2: the full irregular crown is back for real GPUs — 4 overlapping lobes chosen from these 5–6 lobe layouts (S3.1's 3-lobe/90-tri
    // LOD drew visibly blobby crowns, the user asked for the detailed look again). Software tier: one lightweight lobe per tree.
    const lobes = v === 0 ? [[0, 5.55, 0, 1.78, 1.45, 1.72, 1.0], [1.12, 4.92, 0.32, 1.28, 1.1, 1.25, 0.9], [-1.05, 4.86, -0.28, 1.24, 1.06, 1.2, 0.84], [0.14, 6.5, 0.12, 1.18, 1.02, 1.22, 1.08], [-0.3, 4.95, 0.98, 0.98, 0.86, 0.98, 0.94]]
      : v === 1 ? [[0.1, 5.7, 0, 1.55, 1.55, 1.5, 1.0], [0.95, 5.05, -0.72, 1.25, 1.16, 1.22, 0.88], [-0.92, 5.1, 0.52, 1.28, 1.14, 1.3, 0.9], [-0.25, 6.75, -0.1, 1.28, 1.2, 1.22, 1.09], [0.78, 5.4, 0.82, 0.98, 0.92, 1.0, 0.97], [-0.72, 4.45, -0.62, 0.88, 0.8, 0.9, 0.8]]
      : [[0, 5.35, 0, 1.82, 1.32, 1.68, 1.0], [-1.08, 4.95, 0.55, 1.25, 1.02, 1.2, 0.88], [1.06, 5.2, -0.42, 1.32, 1.06, 1.26, 0.95], [0.2, 6.25, 0.3, 1.32, 0.98, 1.26, 1.07], [-0.35, 5.05, -0.88, 1.06, 0.9, 1.02, 0.86]];
    const use = detail ? lobes.slice(0, 4) : lobes.slice(0, 1);   // GPU: four lobes (168 tris); software: one lightweight crown
    use.forEach((L, k) => foliage.push(leafGeom(L[0], L[1], L[2], L[3], L[4], L[5], L[6], 31 + v * 17 + k * 7, detail)));
    return { trunk: mergeGeometries(trunk.map(g => g.index ? g.toNonIndexed() : g)), foliage: mergeGeometries(foliage) };
  };
  const treeItemsAll = streetTrees.concat(parkTrees);
  const treeItems = SOFT ? treeItemsAll.filter((_, k) => k % 8 === 0) : treeItemsAll;   // software tier plants every 8th tree (sparse, 2-lobe; SwiftShader is vertex-bound)
  const variants = SOFT ? [buildTree(0, false)] : [buildTree(0, true), buildTree(1, true), buildTree(2, true)];
  const treeColor = (hv, street) => { const h = 0.248 + (hv % 29) / 29 * 0.082 + (street ? 0 : 0.008), sat = 0.46 + (hv % 11) / 11 * 0.2, lig = (street ? 0.30 : 0.27) + (hv % 13) / 13 * 0.10; return new THREE.Color().setHSL(h, sat, lig); };
  // mottled leaf-cluster texture (grey-scale so the per-tree instance colour still sets the hue) — breaks the smooth
  // low-poly balloon shading into speckled sunlit / shaded foliage.
  const leafTex = (() => { const S = 128, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'); let sd = 24680; const rnd = () => { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; return sd / 4294967296; };
    g.fillStyle = '#dadada'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 520; i++) { const x = rnd() * S, y = rnd() * S, r = 1.6 + rnd() * 5.2, v = Math.round(128 + rnd() * 127); g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.32 + rnd() * 0.4).toFixed(2) + ')'; g.beginPath(); g.ellipse(x, y, r, r * (0.4 + rnd() * 0.42), rnd() * 3.14, 0, 6.2832); g.fill(); }
    for (let i = 0; i < 90; i++) { const x = rnd() * S, y = rnd() * S, r = 1.2 + rnd() * 3.4; g.fillStyle = 'rgba(44,52,44,' + (0.28 + rnd() * 0.28).toFixed(2) + ')'; g.beginPath(); g.ellipse(x, y, r, r * 0.55, rnd() * 3, 0, 6.2832); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const folMat = SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, color: 0xffffff, map: leafTex }) : new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, map: leafTex, roughness: 0.84, metalness: 0, envMapIntensity: 0.2 });
  {
    const _o = new THREE.Object3D();
    if (SOFT) {
      // software tier: InstancedMesh is processed per-instance by SwiftShader → bake every tree into two merged meshes
      const tr = [], fo = [], c = new THREE.Color();
      for (let k = 0; k < treeItems.length; k++) {
        const [x, z, hv] = treeItems[k], sc = 0.82 + (hv % 100) / 100 * 0.34, ry = (hv % 360) * Math.PI / 180;
        _o.position.set(x, 0.13, z); _o.rotation.set(0, ry, 0); _o.scale.set(sc, sc * (0.95 + (hv % 7) * 0.012), sc); _o.updateMatrix();
        const tg = variants[0].trunk.clone(); tg.applyMatrix4(_o.matrix); tr.push(tg);
        const fg = variants[0].foliage.clone(); fg.applyMatrix4(_o.matrix); const ca = fg.attributes.color; c.copy(treeColor(hv, k < streetTrees.length));
        for (let i = 0; i < ca.count; i++) ca.setXYZ(i, ca.getX(i) * c.r, ca.getY(i) * c.g, ca.getZ(i) * c.b);
        fo.push(fg);
      }
      const tm = new THREE.Mesh(mergeGeometries(tr), VCM({ metalness: 0, roughness: 0.92, env: 0.1 })); tm.castShadow = false; tm.name = 's3-street-tree-trunks'; scene.add(tm);
      const fm = new THREE.Mesh(mergeGeometries(fo), folMat); fm.castShadow = false; fm.name = 's3-street-tree-foliage'; scene.add(fm);
    } else {
      // S3 perf: ~3k instanced trees would double the shadow-pass triangle count on the integrated GPU. Foliage/trunks stay out of the
      // sun shadow map (they still receive sun light, hemisphere fill and PMREM shading); buildings, station, props and cars still cast.
      const trunkAll = new THREE.InstancedMesh(variants[0].trunk, VCM({ metalness: 0, roughness: 0.92, env: 0.1 }), treeItems.length); trunkAll.castShadow = false; trunkAll.receiveShadow = false; trunkAll.frustumCulled = false; trunkAll.name = 's3-street-tree-trunks';
      const folIMs = variants.map((v, vi) => { const list = treeItems.filter((_, k) => k % variants.length === vi); const im = new THREE.InstancedMesh(v.foliage, folMat, Math.max(1, list.length)); im.count = list.length; im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; im.name = 's3-street-tree-foliage-' + vi; return im; });
      const col = new THREE.Color(), slots = variants.map(() => 0);
      for (let k = 0; k < treeItems.length; k++) { const [x, z, hv] = treeItems[k]; const sc = 0.82 + (hv % 100) / 100 * 0.34, ry = (hv % 360) * Math.PI / 180, vi = k % variants.length;
        _o.position.set(x, 0.13, z); _o.rotation.set(0, ry, 0); _o.scale.set(sc, sc * (0.95 + (hv % 7) * 0.012), sc); _o.updateMatrix();
        trunkAll.setMatrixAt(k, _o.matrix); const v = 0.84 + (hv % 5) * 0.035; col.setRGB(v, v * 0.98, v * 0.94); trunkAll.setColorAt(k, col);
        folIMs[vi].setMatrixAt(slots[vi]++, _o.matrix); folIMs[vi].setColorAt(slots[vi] - 1, treeColor(hv, k < streetTrees.length));
      }
      trunkAll.instanceMatrix.needsUpdate = true; if (trunkAll.instanceColor) trunkAll.instanceColor.needsUpdate = true; scene.add(trunkAll);
      folIMs.forEach(im => { if (!im.count) return; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; scene.add(im); });
    }
  }
  let treeColliders = 0;
  for (const [x, z, hv] of treeItems) { const sc = 0.82 + (hv % 100) / 100 * 0.34; if (inBox(x, z, core) && sc > 0.88 && !inPlazaDesign(x, z)) { colliders.push({ x, z, r: 0.3 }); treeColliders++; } }

  // ---- palms: curved ringed trunks + drooping feather fronds (three-dimensional V-folded ribbons), one merged frond mesh + one trunk mesh
  const palmTrunks = [], palmFrondPos = [], palmFrondCol = [];
  const palmList = [];
  const addPalm = (a, b, h, seed) => { const p = P2(a, b); palmList.push([p[0], p[1], h, seed]); };
  for (let k = 0; k < 13; k++) addPalm(-57, 246 + k * 17.2 + (k % 3) * 0.8, 8.8 + ((k * 7) % 5) * 0.62, 300 + k);
  for (const b of [246, 262, 278, 294, 316, 334, 352, 370]) addPalm(57 + ((b / 2) % 3) * 0.6, b, 8.6 + ((b * 3) % 7) * 0.46, 400 + b);
  for (let k = 0; k < 12; k++) addPalm(-76, 248 + k * 17.6 + (k % 2) * 1.1, 9.2 + ((k * 11) % 6) * 0.52, 500 + k);
  for (const b of [246, 263, 280, 297, 314, 331, 348, 365]) addPalm(87 + ((b / 3) % 3) * 0.5, b, 9.0 + ((b * 5) % 7) * 0.5, 600 + b);
  const palmGreen = [0x3f8f45, 0x4ea552, 0x34823c, 0x5aa957, 0x2f7b3a];
  for (let pi = 0; pi < palmList.length; pi++) {
    const [x, z, H, seed] = palmList[pi], rd = treeRnd(seed * 131 + 7), y0 = 0.13;
    const bendAz = rd() * 6.283, bend = 0.9 + rd() * 1.25, leanX = Math.cos(bendAz) * bend, leanZ = Math.sin(bendAz) * bend, segs = SOFT ? 4 : 8;
    const P = t => [x + leanX * Math.pow(t, 1.8), y0 + (H - 0.5) * t, z + leanZ * Math.pow(t, 1.8)];
    let prev = P(0);
    for (let q = 1; q <= segs; q++) {
      const t = q / segs, cur = P(t), r0 = lerp(0.32, 0.16, (q - 1) / segs), r1 = lerp(0.32, 0.16, t);
      palmTrunks.push(beam(prev, cur, (r0 + r1) / 2 * 1.12, q % 2 ? 0x8f7d66 : 0x7c6b58, SOFT ? 4 : 6));
      prev = cur;
    }
    const T = P(1), nF = SOFT ? 5 : 12, L0 = (H * 0.36) * (0.9 + rd() * 0.2);
    for (let k = 0; k < nF; k++) {
      const az = k / nF * 6.283 + rd() * 0.5, L = L0 * (k % 3 === 0 ? 0.78 : k % 3 === 1 ? 1.0 : 0.88) * (0.9 + rd() * 0.22), rise = L * (0.20 + rd() * 0.16), droop = L * (0.55 + rd() * 0.3), wMax = 0.48 * (L / 4.2) * (0.9 + rd() * 0.25);
      const dx = Math.cos(az), dz = Math.sin(az), px = -dz, pz = dx, baseCol = new THREE.Color(palmGreen[(k + pi) % palmGreen.length]), m = SOFT ? 4 : 7;
      const cross = [];
      for (let q2 = 0; q2 <= m; q2++) {
        const t = q2 / m, rad = L * t, hgt = Math.sin(t * Math.PI * 0.68) * rise - droop * Math.pow(t, 2.15);
        const cx = T[0] + dx * rad, cy = T[1] + hgt, cz = T[2] + dz * rad, w = wMax * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.94 + 0.06)), 0.6) * (1 - 0.3 * t);
        const fold = w * 0.42;
        cross.push({ l: [cx - px * w, cy - w * 0.12, cz - pz * w], s: [cx, cy + fold, cz], r: [cx + px * w, cy - w * 0.12, cz + pz * w], t });
      }
      const put = (p, shade) => { palmFrondPos.push(p[0], p[1], p[2]); palmFrondCol.push(baseCol.r * shade, baseCol.g * shade, baseCol.b * shade); };
      for (let q2 = 0; q2 < m; q2++) {
        const A = cross[q2], B = cross[q2 + 1], sA = 0.72 + 0.34 * A.t, sB = 0.72 + 0.34 * B.t;
        put(A.l, sA); put(A.s, sA * 1.12); put(B.s, sB * 1.12); put(A.l, sA); put(B.s, sB * 1.12); put(B.l, sB);
        put(A.s, sA * 1.12); put(A.r, sA); put(B.r, sB); put(A.s, sA * 1.12); put(B.r, sB); put(B.s, sB * 1.12);
      }
    }
    colliders.push({ x, z, r: 0.42 });
  }
  addMerged(palmTrunks, VCM({ metalness: 0, roughness: 0.9, env: 0.1 }), { cast: false });
  { const g = rawGeom(palmFrondPos, null, palmFrondCol); const m = new THREE.Mesh(g, SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.76, metalness: 0, envMapIntensity: 0.18 })); m.name = 's3-palm-fronds'; m.castShadow = false; m.receiveShadow = false; scene.add(m); }
  addMerged(propWood.length ? propWood : [], VCM({ metalness: 0, roughness: 0.94, env: 0.1 }), { cast: Q.castSmall });
  addMerged(propLeaf.length ? propLeaf : [], SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0, envMapIntensity: 0.2 }), { cast: Q.castSmall });

  // =================================================================================
  //  12 · GROUND, PARKED FLEET at the real bus/taxi/parking interchanges
  // =================================================================================
  // =================================================================================
  //  S3 · EAST PLAZA — symmetric real-scale forecourt on the OSM east-plaza pedestrian ground in front of the real facade.
  //  a = along-facade axis (ROOF_ANG), b = outward from the facade; axis a0=5. Everything is placed with P2(a,b).
  // =================================================================================
  const PLZ = S3_PLAZA, PY = 0.14, ABRY = -ROOF_ANG;
  const abFlat = (pos, uv, col, a0, a1, b0, b1, y, color) => {
    const c = color.isColor ? color : new THREE.Color(color);
    for (const [a, b] of [[a0, b0], [a1, b0], [a1, b1], [a0, b0], [a1, b1], [a0, b1]]) { const p = P2(a, b); pos.push(p[0], y, p[1]); if (uv) uv.push(a / 16, b / 16); if (col) col.push(c.r, c.g, c.b); }
  };
  const abColliders = (a0, b0, a1, b1, step = 5) => { const n = Math.max(1, Math.ceil(Math.hypot(a1 - a0, b1 - b0) / step)); let prev = P2(a0, b0); for (let k = 1; k <= n; k++) { const cur = P2(lerp(a0, a1, k / n), lerp(b0, b1, k / n)); colliders.push({ ax: prev[0], az: prev[1], bx: cur[0], bz: cur[1], r: 0.24 }); prev = cur; } };
  // ---- paving texture: light-grey granite slabs (2 m units in a 16 m tile)
  const pavingTex = (() => { const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'); let sd = 1234567; const rnd = () => { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; return sd / 4294967296; };
    g.fillStyle = '#c6cac6'; g.fillRect(0, 0, S, S);
    for (let r = 0; r < 8; r++) for (let col = 0; col < 8; col++) { const t = rnd(), v = 196 + Math.round(t * 22), warm = Math.round((rnd() - 0.5) * 6); g.fillStyle = 'rgb(' + (v + warm) + ',' + (v + warm) + ',' + (v - warm + 1) + ')'; g.fillRect(col * 64 + 1, r * 64 + 1, 62, 62); for (let k = 0; k < 46; k++) { const a = 140 + Math.round(rnd() * 110); g.fillStyle = 'rgba(' + a + ',' + a + ',' + (a - 4) + ',0.22)'; g.fillRect(col * 64 + 2 + rnd() * 60, r * 64 + 2 + rnd() * 60, 1.4, 1.4); } g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(col * 64 + 2, r * 64 + 2, 60, 1.2); }
    g.strokeStyle = 'rgba(112,120,118,0.85)'; g.lineWidth = 2.4; for (let k = 0; k <= 8; k++) { g.beginPath(); g.moveTo(k * 64, 0); g.lineTo(k * 64, S); g.stroke(); g.beginPath(); g.moveTo(0, k * 64); g.lineTo(S, k * 64); g.stroke(); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy()); return t; })();
  // ---- paving slab with a real hole for the sunken court
  {
    const outerAB = [[-84, 230], [96, 230], [96, 446.2], [60, 452.8], [5, 462.8], [-40, 470.8], [-84, 479.0]];
    const holeAB = [[PLZ.openA0, PLZ.openB0], [PLZ.openA0, PLZ.openB1], [PLZ.openA1, PLZ.openB1], [PLZ.openA1, PLZ.openB0]];
    const tris = THREE.ShapeUtils.triangulateShape(outerAB.map(q => new THREE.Vector2(q[0], q[1])), [holeAB.map(q => new THREE.Vector2(q[0], q[1]))]);
    const verts = outerAB.concat(holeAB), pos = [], uv = [];
    for (const tr of tris) for (const idx of tr) { const q = verts[idx], p = P2(q[0], q[1]); pos.push(p[0], PY, p[1]); uv.push(q[0] / 16, q[1] / 16); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    const mat = SOFT ? new THREE.MeshLambertMaterial({ map: pavingTex, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ map: pavingTex, color: 0xf4f6f4, roughness: 0.72, metalness: 0.03, envMapIntensity: 0.36, side: THREE.DoubleSide });
    const m = new THREE.Mesh(g, mat); m.name = 's3-east-plaza-paving'; m.receiveShadow = true; m.userData.noBatch = true; scene.add(m);
  }
  // ---- dark granite guide bands inlaid in the paving (axis lines, court surround, cross bands)
  {
    const pos = [], col = [];
    abFlat(pos, null, col, PLZ.a0 - 3.9, PLZ.a0 - 3.35, 232, 462, PY + 0.006, 0x777f82);
    abFlat(pos, null, col, PLZ.a0 + 3.35, PLZ.a0 + 3.9, 232, 462, PY + 0.006, 0x777f82);
    abFlat(pos, null, col, -82, 94, 393.5, 394.2, PY + 0.006, 0x7d8588);
    abFlat(pos, null, col, -82, 94, 396.6, 397.3, PY + 0.006, 0x89908f);
    abFlat(pos, null, col, -82, 94, 297.2, 298.0, PY + 0.006, 0x7d8588);
    for (let a = -78; a <= 90; a += 12) { abFlat(pos, null, col, a - 0.25, a + 0.25, 236, 388, PY + 0.005, 0xaab1ae); abFlat(pos, null, col, a - 0.25, a + 0.25, 400, 448, PY + 0.005, 0xaab1ae); }
    const g = rawGeom(pos, null, col); const m = new THREE.Mesh(g, SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.08, envMapIntensity: 0.5, side: THREE.DoubleSide })); m.name = 's3-plaza-inlay-bands'; m.receiveShadow = true; m.userData.noBatch = true; scene.add(m);
  }
  // ---- central sunken court: dark polished stone curb ring (open rectangle cut through the paving + ground below) ----
  {
    const { pitA0, pitA1, pitB0, pitB1, openA0, openA1, openB0, openB1, floorY } = PLZ, fy = floorY;
    // inner walls (dark granite, slightly lighter at the top lip, AO-dark at the floor)
    const wp = [], wc = [];
    const wallQ = (pa, pb) => { const A = P2(pa[0], pa[1]), B = P2(pb[0], pb[1]); const top = [0.62, 0.65, 0.68], bot = [0.25, 0.28, 0.31]; for (const [q, y, k] of [[A, fy, 0], [B, fy, 0], [B, 0.148, 1], [A, fy, 0], [B, 0.148, 1], [A, 0.148, 1]]) { wp.push(q[0], y, q[1]); wc.push(lerp(bot[0], top[0], k), lerp(bot[1], top[1], k), lerp(bot[2], top[2], k)); } };
    wallQ([openA0, openB0], [openA1, openB0]); wallQ([openA0, openB1], [openA1, openB1]); wallQ([openA0, openB0], [openA0, openB1]); wallQ([openA1, openB0], [openA1, openB1]);
    const walls = new THREE.Mesh(rawGeom(wp, null, wc), SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.2, envMapIntensity: 0.55, side: THREE.DoubleSide })); walls.name = 's3-sunken-court-walls'; walls.userData.noBatch = true; walls.receiveShadow = true; scene.add(walls);
    // court floor: dark slate with lighter central apron under the glass pyramid and inlaid joint lines
    const fp = [], fc = [];
    abFlat(fp, null, fc, openA0, openA1, openB0, openB1, fy, 0x3f4a52);
    abFlat(fp, null, fc, PLZ.pyrA - 19, PLZ.pyrA + 19, PLZ.pyrB - 18, PLZ.pyrB + 18, fy + 0.015, 0x4f606c);
    for (let a = openA0 + 6; a < openA1; a += 8) abFlat(fp, null, fc, a - 0.09, a + 0.09, openB0, openB1, fy + 0.03, 0x66737c);
    for (let b = openB0 + 6; b < openB1; b += 8) abFlat(fp, null, fc, openA0, openA1, b - 0.09, b + 0.09, fy + 0.031, 0x66737c);
    const fl = new THREE.Mesh(rawGeom(fp, null, fc), SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.25, envMapIntensity: 0.7, side: THREE.DoubleSide })); fl.name = 's3-sunken-court-floor'; fl.userData.noBatch = true; fl.receiveShadow = true; scene.add(fl);
    // granite frame (4 dark polished borders standing 0.44 m proud of the paving) + stainless handrail
    const frame = [], rail = [], steps = [];
    frame.push(abBox(6, 0.46, pitB1 - pitB0, (pitA0 + openA0) / 2, (pitB0 + pitB1) / 2, PY + 0.23, 0x272c31));
    frame.push(abBox(6, 0.46, pitB1 - pitB0, (openA1 + pitA1) / 2, (pitB0 + pitB1) / 2, PY + 0.23, 0x272c31));
    frame.push(abBox(pitA1 - pitA0, 0.46, 6, PLZ.a0, (pitB0 + openB0) / 2, PY + 0.23, 0x272c31));
    frame.push(abBox(pitA1 - pitA0, 0.46, 6, PLZ.a0, (openB1 + pitB1) / 2, PY + 0.23, 0x272c31));
    const topY = PY + 0.46, railY = topY + 0.62, ra = openA0 - 0.5, rb = openA1 + 0.5, rc = openB0 - 0.5, rd = openB1 + 0.5;
    const rline = (a0, b0, a1, b1) => { const p0 = P2(a0, b0), p1 = P2(a1, b1); rail.push(beam([p0[0], railY, p0[1]], [p1[0], railY, p1[1]], 0.055, 0xd2dade, 6)); rail.push(beam([p0[0], railY - 0.28, p0[1]], [p1[0], railY - 0.28, p1[1]], 0.032, 0xc2ccd2, 5)); const n = Math.ceil(Math.hypot(a1 - a0, b1 - b0) / 5.5); for (let k = 0; k <= n; k++) { const q = P2(lerp(a0, a1, k / n), lerp(b0, b1, k / n)); rail.push(cy(0.05, 0.065, railY - topY, 6, q[0], (railY + topY) / 2, q[1], 0xc9d2d8)); } };
    rline(ra, rc, rb, rc); rline(ra, rd, rb, rd); rline(ra, rc, ra, rd); rline(rb, rc, rb, rd);
    // wide stair flight on the plaza side, descending from the frame into the court (visual sinking + real depth)
    for (let k = 0; k < 13; k++) { const yTop = PY - k * ((PY - fy) / 13), bC = openB1 - 0.55 - k * 0.95; steps.push(abBox(13.5, Math.max(0.05, yTop - fy), 0.98, PLZ.a0, bC, (yTop + fy) / 2, k % 2 ? 0x8f999f : 0x818c93)); }
    addMerged(frame, VCM({ metalness: 0.28, roughness: 0.22, env: 0.85 }), { cast: true });
    addMerged(steps, VCM({ metalness: 0.08, roughness: 0.55, env: 0.45 }), { cast: false });
    const rm = addMerged(rail, VCM({ metalness: 0.88, roughness: 0.22, env: 0.95 }), { cast: Q.castSmall }); if (rm) rm.name = 's3-sunken-court-handrail';
    abColliders(pitA0, pitB0, pitA1, pitB0, 5); abColliders(pitA0, pitB1, pitA1, pitB1, 5); abColliders(pitA0, pitB0, pitA0, pitB1, 5); abColliders(pitA1, pitB0, pitA1, pitB1, 5);
  }
  // ---- glass pyramid skylight rising out of the sunken court (blue reflective glass + silver space-frame ribs) ----
  {
    const { floorY, pyrA, pyrB } = PLZ, half = 15, y0 = floorY + 0.06, apexY = 9.7, ax = P2(pyrA, pyrB);
    const cs = [[pyrA - half, pyrB - half], [pyrA + half, pyrB - half], [pyrA + half, pyrB + half], [pyrA - half, pyrB + half]].map(q => P2(q[0], q[1]));
    const gp = [], ip = [], ribs = [];
    const apex = [ax[0], apexY, ax[1]];
    for (let k = 0; k < 4; k++) { const A = cs[k], B = cs[(k + 1) % 4]; for (const p of [A, B, apex]) gp.push(p[0], k % 2 ? y0 : y0 + 0.04, p[1]); const ia = [(ax[0] + (A[0] - ax[0]) * 0.28), apexY - (apexY - y0) * 0.42, (ax[1] + (A[1] - ax[1]) * 0.28)], ib = [(ax[0] + (B[0] - ax[0]) * 0.28), apexY - (apexY - y0) * 0.42, (ax[1] + (B[1] - ax[1]) * 0.28)]; for (const p of [[A[0] - (A[0] - ax[0]) * 0.26, y0 + 0.12, A[1] - (A[1] - ax[1]) * 0.26], [B[0] - (B[0] - ax[0]) * 0.26, y0 + 0.12, B[1] - (B[1] - ax[1]) * 0.26], [ax[0], apexY - 0.25, ax[1]]]) ip.push(p[0], p[1], p[2]); ribs.push(beam([A[0], y0 + 0.25, A[1]], apex, 0.19, 0xdfe6ea, 6), beam([A[0], y0 + 0.25, A[1]], [B[0], y0 + 0.25, B[1]], 0.21, 0xcfd8de, 6)); for (let m = 1; m <= 4; m++) { const q = [lerp(A[0], B[0], m / 5), lerp(A[1], B[1], m / 5)]; ribs.push(beam([q[0], y0 + 0.15, q[1]], apex, 0.06, 0xe4eaee, 4)); } }
    const addTris = (arr, color) => { const c = new THREE.Color(color), col = []; for (let k = 0; k < arr.length / 3; k++) col.push(c.r, c.g, c.b); return rawGeom(arr, null, col); };
    const gm = new THREE.Mesh(addTris(gp, 0x86b9d8), SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.72, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.07, metalness: 0.55, envMapIntensity: 1.55, transparent: true, opacity: 0.82, depthWrite: true, side: THREE.DoubleSide })); gm.name = 's3-glass-pyramid'; gm.userData.noBatch = true; gm.userData.s3Color = { day: 0xffffff, dusk: 0xd9c8e8 }; scene.add(gm);
    const imesh = new THREE.Mesh(addTris(ip, 0x3a5c74), SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.35, envMapIntensity: 0.7, side: THREE.DoubleSide })); imesh.name = 's3-glass-pyramid-core'; imesh.userData.noBatch = true; scene.add(imesh);
    const rm = addMerged(ribs, VCM({ metalness: 0.7, roughness: 0.28, env: 0.85 }), { cast: Q.castSmall }); if (rm) rm.name = 's3-glass-pyramid-frame';
  }
  // ---- ring sculpture: polished stainless armillary rings on a dark granite plinth, on the plaza axis in front of the court ----
  {
    const p = P2(PLZ.cylA, PLZ.cylB), cx = p[0], cz = p[1], plinthTop = PY + 0.64, ringY = plinthTop + 5.42, ryN = Math.atan2(gn[0], gn[1]);
    const parts = [], base = [];
    base.push(cy(5.55, 5.9, 0.42, 30, cx, PY + 0.21, cz, 0x252a2f), cy(4.85, 5.05, 0.24, 30, cx, PY + 0.53, cz, 0x30373d));
    const addRing = (R, tube, tilt, spin, col) => { const g = new THREE.TorusGeometry(R, tube, 10, 56); if (tilt) g.rotateX(tilt); if (spin) g.rotateZ(spin); g.rotateY(ryN); g.translate(cx, ringY, cz); parts.push(paint(g, col)); };
    addRing(5.05, 0.33, 0, 0, 0xd7dee3); addRing(3.72, 0.24, 1.02, 0.42, 0xc6d0d8); addRing(2.38, 0.19, -0.86, 1.15, 0xbac6cf); addRing(1.32, 0.15, 0.5, -0.7, 0xd2d9df);
    // central polished orb + satellite spheres riding the rings
    const orb = (x, y, z, r, col) => { const g = new THREE.SphereGeometry(r, 16, 12); g.translate(x, y, z); parts.push(paint(g, col)); };
    orb(cx, ringY, cz, 0.85, 0xdce3e8); orb(cx - gn[0] * 0.9, ringY + 4.2, cz - gn[1] * 0.9, 0.52, 0xcfd7dd); orb(cx + gn[0] * 1.2, ringY - 3.3, cz + gn[1] * 1.2, 0.45, 0xc4ced6);
    for (const g of parts) g.rotateY(0);
    addMerged(base, VCM({ metalness: 0.25, roughness: 0.26, env: 0.85 }), { cast: true });
    const rm = addMerged(parts, VCM({ metalness: 0.96, roughness: 0.17, env: 1.0 }), { cast: true }); if (rm) rm.name = 's3-ring-sculpture';
    colliders.push({ x: cx, z: cz, r: 5.35 });
  }
  // ---- symmetric green belts: striped lawns with hedges + stone kerbs (left of axis / beside the court / station flanks)
  {
    const lawns = [[-78, -49, 316, 382], [-78, -49, 398, 450], [58, 89, 316, 379], [-78, -52, 240, 298], [58, 84, 240, 298]];
    const lp = [], lc = [], hedges = [], kerbs = [];
    for (const [a0, a1, b0, b1] of lawns) {
      const rows = Math.ceil((b1 - b0) / 3.2);
      for (let r = 0; r < rows; r++) { const bb0 = b0 + (b1 - b0) * r / rows, bb1 = b0 + (b1 - b0) * (r + 1) / rows, col = r % 2 ? 0x5b914f : 0x52884a; abFlat(lp, null, lc, a0, a1, bb0, bb1, 0.152 + 0.001, col); }
      // raised stone kerb around the lawn
      const w = a1 - a0, d = b1 - b0, ac = (a0 + a1) / 2, bc = (b0 + b1) / 2;
      kerbs.push(abBox(w + 0.5, 0.16, 0.25, ac, b0, 0.205, 0xc9ccc7), abBox(w + 0.5, 0.16, 0.25, ac, b1, 0.205, 0xc9ccc7), abBox(0.25, 0.16, d, a0, bc, 0.205, 0xc9ccc7), abBox(0.25, 0.16, d, a1, bc, 0.205, 0xc9ccc7));
      // clipped hedges: both long sides in 4.4 m modules with small gaps for entrances
      for (const aa of [a0 + 0.55, a1 - 0.55]) { const n = Math.max(1, Math.round(d / 4.6)); for (let k = 0; k < n; k++) { const bl = d / n, bc2 = b0 + bl * (k + 0.5); if (Math.abs(aa - a0) < 1) hedges.push(abBox(0.95, 0.82, bl - 0.5, aa, bc2, 0.152 + 0.41, 0x3c6e3c)); else hedges.push(abBox(0.95, 0.82, bl - 0.5, aa, bc2, 0.152 + 0.41, 0x437a41)); } }
      for (const bb of [b0 + 0.5, b1 - 0.5]) { const n = Math.max(1, Math.round(w / 4.6)); for (let k = 0; k < n; k++) { if (k === Math.floor(n / 2)) continue; const al = w / n, ac2 = a0 + al * (k + 0.5); hedges.push(abBox(al - 0.5, 0.82, 0.95, ac2, bb, 0.152 + 0.41, 0x3f7440)); } }
      abColliders(a0, b0, a1, b0, 4); abColliders(a0, b1, a1, b1, 4); abColliders(a0, b0, a0, b1, 4); abColliders(a1, b0, a1, b1, 4);
    }
    const lm = new THREE.Mesh(rawGeom(lp, null, lc), SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 0.12, side: THREE.DoubleSide })); lm.name = 's3-plaza-lawns'; lm.receiveShadow = true; lm.userData.noBatch = true; scene.add(lm);
    addMerged(kerbs, VCM({ metalness: 0.02, roughness: 0.7, env: 0.25 }), { cast: false });
    addMerged(hedges, SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, envMapIntensity: 0.16 }), { cast: Q.castSmall });
  }
  // ---- street furniture: plaza lamp columns, benches, stainless bollard row along the frontage, flower planters
  {
    const metal = [], lens = [], seats = [], frames = [], planters = [], flowers = [];
    const lampSpots = [[-47.5, 308], [-47.5, 345], [-47.5, 436], [58.6, 306], [58.6, 345], [-72, 246], [74, 246]];
    for (const [a, b] of lampSpots) {
      const p = P2(a, b), x = p[0], z = p[1];
      metal.push(cy(0.11, 0.2, 11.2, 8, x, 0.13 + 5.6, z, 0x7e8a94), cy(0.24, 0.3, 0.55, 8, x, 0.13 + 0.275, z, 0x6d7983));
      for (const dir of [-1, 1]) { const ex = x + gd[0] * dir * 2.3, ez = z + gd[1] * dir * 2.3; metal.push(beam([x, 11.2, z], [ex, 11.55, ez], 0.075, 0x7e8a94, 5)); metal.push(bx(1.1, 0.16, 0.42, ex, 11.5, ez, 0x5c6771, -ROOF_ANG)); lens.push(bx(0.9, 0.06, 0.32, ex, 11.405, ez, 0xf2f5f4, -ROOF_ANG)); }
      metal.push(beam([x, 8.6, z], [x - gn[0] * 0.05, 8.6, z - gn[1] * 0.05], 0.24, 0x6a7680, 8));   // decorative collar
      colliders.push({ x, z, r: 0.32 });
    }
    // benches beside the lawns (wood slats on a steel frame), facing the plaza axis
    const benchSpots = [[-47.6, 326, 0], [-47.6, 356, 0], [-47.6, 412, 0], [-47.6, 440, 0], [58.8, 326, 1], [58.8, 356, 1]];
    for (const [a, b, flip] of benchSpots) {
      const p = P2(a, b), ry = ABRY + (flip ? Math.PI : 0);
      for (let k = 0; k < 4; k++) seats.push(bx(1.9, 0.07, 0.115, 0.04, 0.13 + 0.47, -0.02 * k, 0x9a6f47, 0).rotateY(ry).translate(p[0] - gn[0] * 0.0, 0, p[1] - gn[1] * 0.0));
      for (let k = 0; k < 3; k++) seats.push(bx(1.9, 0.105, 0.06, 0.04, 0.13 + 0.72 + k * 0.15, -0.3 - k * 0.02, 0x9a6f47, 0).rotateY(ry - 0.16).translate(p[0], 0, p[1]));
      for (const sx of [-0.78, 0.78]) { frames.push(bx(0.09, 0.48, 0.52, sx, 0.13 + 0.24, -0.05, 0x454f58, 0)); frames.push(bx(0.09, 0.56, 0.07, sx, 0.13 + 0.8, -0.3, 0x454f58, 0)); }
      for (let k = frames.length - 4; k < frames.length; k++) frames[k].rotateY(ry).translate(p[0], 0, p[1]);
      colliders.push({ x: p[0], z: p[1], r: 0.95 });
    }
    // stainless bollards along the road-side frontage (outside the drive corridor, so the free-drive launch stays clear)
    for (let a = -82; a <= 94; a += 4.1) { const b = PLZ.roadB(a) - 7.3, p = P2(a, b); metal.push(cy(0.13, 0.155, 0.98, 8, p[0], 0.14 + 0.49, p[1], 0xc7d0d6)); metal.push(cy(0.158, 0.158, 0.1, 8, p[0], 0.14 + 0.8, p[1], 0x58636c)); }
    // stone flower planters with green shrubs and bright seasonal flowers
    const planterSpots = [[-47.5, 303], [58.5, 302], [-40, 235], [50, 235], [-40, 438], [55, 440]];
    for (const [a, b] of planterSpots) { const p = P2(a, b); planters.push(abBox(3.2, 0.62, 1.3, a, b, 0.14 + 0.31, 0xd9d5c9)); planters.push(bx(2.9, 0.5, 1.0, p[0], 0.14 + 0.82, p[1], 0x467b45, ABRY)); for (let k = 0; k < 9; k++) { const da = (k - 4) * 0.31, db = (k % 2 ? 0.22 : -0.18), q = P2(a + da, b + db); flowers.push(cy(0.09, 0.12, 0.16, 5, q[0], 1.13 + (k % 3) * 0.03, q[1], [0xe2484c, 0xf2a531, 0xe86ea4, 0xf6d84a][k % 4])); } colliders.push({ x: p[0], z: p[1], r: 1.6 }); }
    addMerged(metal, VCM({ metalness: 0.62, roughness: 0.36, env: 0.75 }), { cast: Q.castSmall });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xdfe6ea }); lensMat.userData.s3Color = { day: 0xdfe6ea, dusk: 0xffd9a0 }; const lm = addMerged(lens, lensMat, { receive: false }); if (lm) lm.name = 's3-plaza-lamp-lenses';
    addMerged(seats.concat(planters), VCM({ metalness: 0.05, roughness: 0.7, env: 0.3 }), { cast: Q.castSmall });
    addMerged(frames, VCM({ metalness: 0.5, roughness: 0.42, env: 0.6 }), { cast: Q.castSmall });
    addMerged(flowers, SOFT ? new THREE.MeshLambertMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, envMapIntensity: 0.2 }), { cast: false });
  }
  // ---- static crowd: low-poly pedestrians bringing the plaza, commercial frontage and bus stops to life (the 52 simulated
  // pedestrians keep walking; these are additive set-dressing and do not touch NPC counts or physics).
  {
    const skin = [0xf1c9a5, 0xe6b68c, 0xd39b72, 0xf5d3b3, 0xb97f58], hair = [0x1b1817, 0x2a211b, 0x3a2b20, 0x141414, 0x514237];
    const shirt = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0xecf0f1, 0x34495e, 0xe67e22, 0x9b59b6, 0x1abc9c, 0xff7f9a, 0x2c3e50, 0x5dade2, 0xf5f5f5, 0xc0392b, 0x27ae60, 0x7f8c8d, 0x8e44ad, 0xd35400];
    const pants = [0x2c3e50, 0x34495e, 0x1f2a36, 0x6b5b4b, 0x9aa0a6, 0x1a1a22, 0x3b5998, 0x555555];
    const geos = []; let sd = 424242, crowdN = 0; const rd = () => { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; return sd / 4294967296; };
    const pickc = arr => arr[Math.floor(rd() * arr.length)];
    const person = (a, b, ry, sc) => {
      if (SOFT) return;   // software tier skips the static set-dressing crowd (the 52 simulated pedestrians still walk there)
      crowdN++;
      const p = P2(a, b), x = p[0], z = p[1], cS = pickc(shirt), cP = pickc(pants), cK = pickc(skin), cH = pickc(hair), stride = (rd() - 0.5) * 0.55, by = 0.14;
      const local = [];
      local.push(bx(0.36, 0.56, 0.22, 0, 1.16, 0, cS), bx(0.33, 0.26, 0.2, 0, 0.86, 0, cP), bx(0.14, 0.82, 0.15, -0.095, 0.45, stride * 0.35, cP), bx(0.14, 0.82, 0.15, 0.095, 0.45, -stride * 0.35, cP), bx(0.115, 0.58, 0.12, -0.245, 1.14, stride * 0.12, cS), bx(0.115, 0.58, 0.12, 0.245, 1.14, -stride * 0.12, cS));
      local.push(cy(0.083, 0.06, 0.12, 6, 0, 1.5, 0, cK), cy(0.135, 0.115, 0.19, 8, 0, 1.68, 0, cK));
      const hg = new THREE.SphereGeometry(0.143, 8, 6); hg.scale(1, 0.92, 1.03); hg.translate(0, 1.735, -0.018); local.push(paint(hg, cH));
      // accessories: backpack or shoulder bag on every 3rd person, cap on every 5th
      if (rd() < 0.32) local.push(bx(0.3, 0.4, 0.14, 0, 1.17, -0.18, pickc([0x212121, 0x8e6e53, 0x2c3e50, 0xb03a2e, 0x3d6b5c])));
      if (rd() < 0.2) local.push(cy(0.16, 0.16, 0.06, 8, 0, 1.8, 0.01, pickc([0xe74c3c, 0x2980b9, 0xecf0f1, 0x27ae60, 0x222222])));
      const m = new THREE.Matrix4().makeRotationY(ry); m.setPosition(x, by, z);
      for (const g of local) { g.applyMatrix4(m); geos.push(g.index ? g.toNonIndexed() : g); }
    };
    const spots = (n, fn) => { for (let k = 0; k < n; k++) fn(rd(), rd(), k); };
    spots(26, (u, v) => { const a = -72 + u * 144, b = 201 + v * 13; if (Math.hypot(a - PLZ.a0, b - PLZ.cylB) < 6.5) return; person(a, b, rd() * 6.28, 0.9 + rd() * 0.1); });
    spots(34, (u, v) => { const a = -42 + u * 94, b = 236 + v * 72; if (Math.abs(a - PLZ.a0) < 4.5) return; person(a, b, rd() * 6.28, 0.9 + rd() * 0.1); });
    spots(26, (u, v) => { const a = -46 + u * 48, b = 392 + v * 56; if (Math.hypot(a - PLZ.a0, b - PLZ.cylB) < 7.6) return; if (Math.abs(a - (PLZ.a0 - 3.6)) < 0.9 || Math.abs(a - (PLZ.a0 + 3.6)) < 0.9) return; person(a, b, rd() * 6.28, 0.88 + rd() * 0.13); });
    spots(14, (u, v) => { const a = 8 + u * 44, b = 240 + v * 58; if (Math.hypot(a - PLZ.a0, b - PLZ.cylB) < 7.6) return; person(a, b, rd() * 6.28, 0.88 + rd() * 0.12); });
    const cm = addMerged(geos, VCM({ metalness: 0.03, roughness: 0.82, env: 0.2 }), { cast: false }); if (cm) { cm.name = 's3-plaza-crowd'; cm.userData.count = geos.length; }
    window.__s3crowd = crowdN;
  }
  // =================================================================================
  //  S3 · STREET DETAILS for the GTA-like lived-in street feel: lane arrows, manhole covers, roadside guardrails and
  //  bus shelters with route boards (Chinese routes) along the real named roads. Pure set dressing, merged into a few draws.
  // =================================================================================
  {
    // ---- painted lane arrows (straight-ahead) on primary / secondary / tertiary carriageways in the core
    const arrowPos = [], arrowCol = [], aw = new THREE.Color(0xf2f1e8);
    const addArrow = (x, z, dx, dz, y, scale) => { const nx = -dz, nz = dx, pts = [[-0.15, 0], [0.15, 0], [0.15, 2.1], [0.52, 2.1], [0, 3.75], [-0.52, 2.1], [-0.15, 2.1]], tris = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p[0], p[1])), []); for (const tr of tris) for (const idx of tr) { const l = pts[idx][0] * scale, a = pts[idx][1] * scale; arrowPos.push(x + nx * l + dx * a, y, z + nz * l + dz * a); arrowCol.push(aw.r, aw.g, aw.b); } };
    for (const w of drivable) {
      const t = w.tags, cls = t.highway; if (!['primary', 'secondary', 'tertiary'].includes(cls) || t.bridge || t.tunnel || roadY(t) > 1) continue;
      const hw = classHw(t), pts = w.pts, lanesN = Math.max(1, Number(t.lanes) || ({ primary: 3, secondary: 3, tertiary: 2 }[cls] || 1)); if (hw < 4) continue;
      const laneW = (hw * 2 - 1.6) / lanesN; let s = 18 + (hash(w.id) % 21); const dirs = t.oneway === '-1' ? [-1] : [1];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 1e-4) continue;
        while (s < l) {
          const px = a[0] + dx * s / l, pz = a[1] + dz * s / l;
          if (inBox(px, pz, core) && Math.abs(px) < 900 && pz > -1000 && pz < 850) { const tx = dx / l, tz = dz / l; for (const dir of dirs) for (let k = 0; k < lanesN; k++) { const lat = (-(hw - 0.8) + laneW * (k + 0.5)) * dir; addArrow(px - tz * lat, pz + tx * lat, tx * dir, tz * dir, roadY(t) + 0.058, 1); } }
          s += 38;
        }
        s -= l;
      }
    }
    if (arrowPos.length && !SOFT) { const g = rawGeom(arrowPos, null, arrowCol); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })); m.name = 's3-lane-arrows'; m.userData.noBatch = true; m.receiveShadow = false; scene.add(m); }
    // ---- manhole covers: cast-iron discs with a lighter inner ring scattered over the named asphalt
    const covers = [];
    const coverWays = drivable.filter(w => w.tags.name && !w.tags.tunnel && roadY(w.tags) < 1 && boxOverlap(bbox(w.pts), { x0: -420, x1: 480, z0: -520, z1: 520 }));
    for (let k = 0; k < 54 && coverWays.length; k++) {
      const w = coverWays[Math.floor(rnd() * coverWays.length)], pts = w.pts; if (!pts) continue; const i = 1 + Math.floor(rnd() * (pts.length - 1)), a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 3) continue; const t = 0.15 + rnd() * 0.7, hw = classHw(w.tags), lat = (rnd() - 0.5) * hw * 1.2, x = a[0] + dx * t - dz / l * lat, z = a[1] + dz * t + dx / l * lat;
      if (!inBox(x, z, core)) continue; const y = roadY(w.tags);
      const d1 = new THREE.CylinderGeometry(0.42, 0.42, 0.024, 12); d1.translate(x, y + 0.035, z); covers.push(paint(d1, 0x34383d));
      const d2 = new THREE.CylinderGeometry(0.3, 0.3, 0.012, 12); d2.translate(x, y + 0.052, z); covers.push(paint(d2, 0x4c5258));
    }
    addMerged(covers, VCM({ metalness: 0.55, roughness: 0.5, env: 0.5 }), { cast: false });
    // ---- galvanised roadside guardrails on the main boulevards around the hub (posts every 3.4 m + twin rail over the wider metro box;
    //      S3.2 restored the dense posts and full coverage after the S3.1 LOD trim)
    const grPost = [], grRail = [];
    for (const w of drivable) {
      const t = w.tags, cls = t.highway; if (!['primary', 'secondary'].includes(cls) || t.tunnel || t.bridge || roadY(t) > 1 || !t.name) continue;
      if (!['留仙大道', '玉龙路', '民塘路', '致远中路', '新区大道'].some(n => t.name.includes(n))) continue;
      const hw = classHw(t), pts = w.pts;
      for (const side of [-1, 1]) {
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); if (l < 2) continue;
          const tx = dx / l, tz = dz / l, nx = -tz * side, nz = tx * side, off = hw + 0.5, heading = Math.atan2(dx, dz);
          let s = 2.2; while (s < l) { const px = a[0] + tx * s + nx * off, pz = a[1] + tz * s + nz * off; if (inBox(px, pz, { x0: -420, x1: 900, z0: -900, z1: 520 })) grPost.push(bx(0.09, 0.72, 0.09, px, 0.03 + 0.36, pz, 0xcbd4da, heading)); s += 3.4; }
          const mx = (a[0] + b[0]) / 2 + nx * off, mz = (a[1] + b[1]) / 2 + nz * off;
          if (inBox(mx, mz, { x0: -420, x1: 900, z0: -900, z1: 520 })) { grRail.push(bx(0.075, 0.17, l - 0.18, mx, 0.03 + 0.56, mz, 0xd5dde2, heading)); grRail.push(bx(0.06, 0.11, l - 0.18, mx, 0.03 + 0.33, mz, 0xc0cbd2, heading)); }
        }
      }
    }
    if (!SOFT) addMerged(grPost.concat(grRail), VCM({ metalness: 0.62, roughness: 0.34, env: 0.8 }), { cast: false });
    // ---- bus shelters: steel canopy + bench + route board in Shenzhen Bus blue, with real-looking route numbers
    const shelterParts = [], boards = [];
    const stops = [['民塘路', 0.30, 1, '深圳北站东广场', ['M300', 'M341', 'M352', 'E11']], ['民塘路', 0.62, -1, '民塘路', ['M223', 'M393', '高峰专线 120']], ['留仙大道', 0.27, 1, '留仙大道', ['M300', 'M347', 'M400', 'B666']], ['留仙大道', 0.60, -1, '留仙大道东', ['M347', 'M459', 'E28']], ['玉龙路', 0.42, 1, '玉龙路', ['M385', 'M212', 'N6 夜班']], ['致远中路', 0.48, -1, '致远中路', ['M222', 'M462', '高峰专线 73']]];
    for (const [name, frac, side, stopZh, routes] of stops) {
      const ways = chooseRoadWay(name, 60); if (!ways.length) continue; const w = ways[Math.min(ways.length - 1, Math.floor(ways.length / 2))], f = followPath(w.pts), q = followAt(f, f.L * frac), hw = classHw(w.tags), tx = q.dx, tz = q.dz, nx = -tz * side, nz = tx * side, x = q.x + nx * (hw + 3.0), z = q.z + nz * (hw + 3.0); if (!inBox(x, z, core)) continue;
      const ry = Math.atan2(-tz, tx), lp = (dx, dz) => [x + tx * dx + nx * dz, z + tz * dx + nz * dz], base = 0.133;
      shelterParts.push(bx(5.0, 0.14, 1.9, x, base + 2.78, z, 0xe4ebf0, ry), bx(4.7, 0.05, 1.6, x, base + 2.69, z, 0x6fa3c8, ry), bx(4.9, 0.16, 0.08, x, base + 2.86, z, 0x9fb6c7, ry));
      for (const dx of [-2.15, 2.15]) for (const dz of [-0.6, 0.62]) { const p = lp(dx, dz); shelterParts.push(cy(0.055, 0.07, 2.66, 7, p[0], base + 1.33, p[1], 0xc3ccd4)); }
      // glass back wall (slightly blue tint) and timber bench
      { const p = lp(0, -0.68); shelterParts.push(bx(4.1, 1.75, 0.05, p[0], base + 1.45, p[1], 0x9bc4de, ry)); }
      { const p = lp(0, -0.28); shelterParts.push(bx(3.2, 0.09, 0.42, p[0], base + 0.48, p[1], 0x9b744d, ry)); for (const dx of [-1.3, 1.3]) { const l = lp(dx, -0.28); shelterParts.push(bx(0.1, 0.46, 0.4, l[0], base + 0.24, l[1], 0x515b63, ry)); } }
      // blue route totem beside the shelter + route board under the canopy roof
      { const p = lp(2.75, 0.45); shelterParts.push(bx(0.16, 3.0, 0.16, p[0], base + 1.5, p[1], 0x8b98a3, ry)); }
      const tex = signTexture(1024, 384, (g, w2, h2) => {
        const grd = g.createLinearGradient(0, 0, w2, h2); grd.addColorStop(0, '#155fbe'); grd.addColorStop(1, '#0a347d'); g.fillStyle = grd; g.beginPath(); g.roundRect(6, 6, w2 - 12, h2 - 12, 28); g.fill();
        g.strokeStyle = 'rgba(180,220,255,0.9)'; g.lineWidth = 6; g.beginPath(); g.roundRect(16, 16, w2 - 32, h2 - 32, 22); g.stroke();
        g.fillStyle = '#ffffff'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = '900 104px ' + ZH_FONT; g.fillText(stopZh, 46, 94, w2 - 92);
        g.font = '700 36px ' + EN_FONT; g.fillStyle = '#cfe6ff'; g.fillText('SHENZHEN BUS · 深圳公交 · 站点 ' + stopZh, 48, 172, w2 - 96);
        let bx0 = 46; for (const r of routes) { g.font = '700 54px ' + EN_FONT; const tw = g.measureText(r).width + 46; if (bx0 + tw > w2 - 40) break; g.fillStyle = 'rgba(255,255,255,0.96)'; g.beginPath(); g.roundRect(bx0, 224, tw, 82, 16); g.fill(); g.fillStyle = '#0c4596'; g.textAlign = 'center'; g.fillText(r, bx0 + tw / 2, 268); bx0 += tw + 18; }
        g.fillStyle = '#d7ecff'; g.textAlign = 'left'; g.font = '600 32px ' + ZH_FONT; g.fillText('运营时间 06:30 – 23:00 · 票价 2 元 · 深圳通 / 乘车码', 48, 343, w2 - 96);
      });
      { const p = lp(0.4, 0.72); const m = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.35), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: false })); m.position.set(p[0], base + 2.12, p[1]); m.rotation.y = Math.atan2(nx, nz); m.userData.noBatch = true; m.name = 's3-bus-route-board'; scene.add(m); boards.push(stopZh); }
      { const p = lp(-2.3, 0.4); const m = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 1.5), new THREE.MeshBasicMaterial({ map: signTexture(256, 512, (g, w2, h2) => { g.fillStyle = '#0f55ad'; g.fillRect(0, 0, w2, h2); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '900 66px ' + EN_FONT; g.fillText('公交', w2 / 2, 92); g.font = '700 40px ' + ZH_FONT; g.fillText(stopZh, w2 / 2, 170, w2 - 30); g.fillStyle = '#ffd84a'; g.beginPath(); g.roundRect(28, 220, w2 - 56, 130, 18); g.fill(); g.fillStyle = '#123c77'; g.font = '900 78px ' + EN_FONT; g.fillText('BUS', w2 / 2, 300); g.fillStyle = '#d7ecff'; g.font = '600 34px ' + ZH_FONT; g.fillText('深圳公交', w2 / 2, 410); g.fillText('06:30–23:00', w2 / 2, 462); }), side: THREE.DoubleSide, transparent: false })); m.position.set(p[0], base + 2.05, p[1]); m.rotation.y = Math.atan2(nx, nz) + Math.PI / 2; m.userData.noBatch = true; m.name = 's3-bus-stop-totem'; scene.add(m); }
      for (const dx of [-1.5, 1.5]) { const p = lp(dx, 0); colliders.push({ x: p[0], z: p[1], r: 0.7 }); }
    }
    if (!SOFT) addMerged(shelterParts, VCM({ metalness: 0.42, roughness: 0.4, env: 0.65 }), { cast: false });
    window.__s3street = { busStops: boards.length, manholes: covers.length / 2, guardrailPosts: grPost.length, arrows: arrowPos.length / 9 };
  }
  // ---- S3 commercial podium on the plaza's road-side flank (mirrors the 真功夫 / 缤果空间 / convenience / coffee shopfronts
  // of ref-04): cream stone block, blue glass shopfronts under a steel canopy, four colourful Chinese signboards above.
  {
    const a0 = 58, a1 = 90, b0 = 434.2, b1 = 447.6, ac = (a0 + a1) / 2, bc = (b0 + b1) / 2, w = a1 - a0, d = b1 - b0, by = 0.14;
    const struct = [];
    struct.push(abBox(w, 6.7, d, ac, bc, by + 3.35, 0xd9d3c7));
    struct.push(abBox(w + 0.7, 0.38, d + 0.9, ac, bc, by + 6.9, 0xeeeae0));
    struct.push(abBox(w + 0.2, 0.5, d + 0.2, ac, bc, by + 0.25, 0x7c848a));
    struct.push(abBox(w - 0.6, 3.7, 0.26, ac, b0 - 0.12, by + 2.15, 0x527fa4));             // glass shopfront band facing the plaza
    for (let a = a0 + 0.5; a <= a1 - 0.4; a += 2.63) struct.push(abBox(0.14, 3.8, 0.34, a, b0 - 0.2, by + 2.16, 0xdde4e9));
    struct.push(abBox(w + 0.6, 0.26, 2.3, ac, b0 - 0.95, by + 4.48, 0x5b6a76));            // canopy over the shopfront
    struct.push(abBox(w + 0.3, 0.14, 2.1, ac, b0 - 0.9, by + 4.32, 0xd5dde2));
    struct.push(abBox(0.5, 4.9, 0.5, a0 + 0.1, b1 - 0.1, by + 2.45, 0xc3c9cb));             // side fins
    for (const a of [a0 + 3, a1 - 3]) struct.push(abBox(2.7, 2.25, 0.1, a, b1 + 0.03, by + 1.55, 0x3f6584));  // rear service windows
    for (let k = 0; k < 5; k++) struct.push(abBox(w - 8, 0.09, 0.14, ac, b1 + 0.12, by + 2.2 + k * 0.32, 0xb6c0c6));
    addMerged(struct, VCM({ metalness: 0.16, roughness: 0.52, env: 0.55 }), { cast: Q.castSmall });
    // air-conditioning condensers on the roof + a slim roof-top sky sign frame
    addMerged([abBox(3.2, 1.3, 2.2, a0 + 7, bc - 1.5, by + 7.75, 0xb4bcc0), abBox(3.2, 1.3, 2.2, a1 - 8, bc + 1.2, by + 7.75, 0xb4bcc0), abBox(1.6, 1.0, 1.4, ac + 1, bc - 2.4, by + 7.6, 0xaab2b6)], VCM({ metalness: 0.35, roughness: 0.45, env: 0.6 }), { cast: Q.castSmall });
    // shop boards: (a-centre, Chinese, English, background top/bottom, text colour, accent colour)
    const shops = [
      [63.8, '真功夫', 'KUNG FU FAST FOOD', '#c8201f', '#8f1113', '#ffe27a', '#ffe27a'],
      [71.1, '缤果空间', 'BINGO SPACE', '#d6308f', '#7a1a8e', '#ffffff', '#ffe1f2'],
      [78.4, '7-ELEVEN 便利店', 'OPEN 24 HOURS', '#f4f4ee', '#d9e8de', '#e05a1a', '#0b7a45'],
      [85.7, '瑞幸咖啡', 'LUCKIN COFFEE', '#1b4fa8', '#0f2f73', '#ffffff', '#b8dcff']
    ];
    for (const [aC, zh, en, c0, c1, tc, ac2] of shops) {
      const tex = signTexture(1024, 256, (g, ww, hh) => {
        const grd = g.createLinearGradient(0, 0, 0, hh); grd.addColorStop(0, c0); grd.addColorStop(1, c1); g.fillStyle = grd; g.beginPath(); g.roundRect(5, 5, ww - 10, hh - 10, 20); g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 5; g.beginPath(); g.roundRect(13, 13, ww - 26, hh - 26, 15); g.stroke();
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = tc; g.font = '900 ' + (zh.length > 6 ? 112 : 140) + 'px ' + ZH_FONT; g.fillText(zh, ww / 2, 104, ww * 0.9);
        g.fillStyle = ac2; g.font = '700 44px ' + EN_FONT; g.fillText(en, ww / 2, 204, ww * 0.9);
        g.fillStyle = tc; g.globalAlpha = 0.75; g.beginPath(); g.arc(64, 60, 22, 0, 6.283); g.fill(); g.globalAlpha = 1;
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(6.9, 1.72), new THREE.MeshBasicMaterial({ map: tex, transparent: false, side: THREE.DoubleSide })); const p = P2(aC, b0 - 0.34); m.position.set(p[0], by + 5.58, p[1]); m.rotation.y = -ROOF_ANG; m.userData.noBatch = true; m.name = 's3-shop-sign-' + zh; scene.add(m);
    }
    abColliders(a0, b0, a1, b0, 4); abColliders(a0, b1, a1, b1, 4); abColliders(a0, b0, a0, b1, 4); abColliders(a1, b0, a1, b1, 4);
  }
  // ---- distant green ridges framing the Longhua basin (softened by the daylight haze/fog, like the hills in ref-01)
  {
    const hills = [], peaks = [[-1650, 1100, 800, 205], [-950, 1650, 840, 170], [-2050, 400, 780, 180], [-2000, -400, 800, 215], [-1400, -1250, 840, 200], [-400, -1800, 800, 155], [700, -1700, 800, 150], [1600, -1300, 780, 175], [2200, -450, 820, 185], [2050, 500, 740, 175], [1800, 1350, 780, 190], [1000, 1800, 840, 170], [100, 2050, 860, 150]];
    for (let pi = 0; pi < peaks.length; pi++) { const [px, pz, rad, h] = peaks[pi], g = new THREE.SphereGeometry(1, 14, 8), pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ang = Math.atan2(z, x), bumps = 1 + 0.2 * Math.sin(ang * 2 + pi * 1.7) + 0.12 * Math.sin(ang * 5 + pi * 0.6) + 0.07 * Math.sin(ang * 9 + pi); pos.setXYZ(i, x * rad * bumps, Math.max(y, 0) * h * (0.86 + 0.14 * Math.sin(ang * 3 + pi * 1.3)), z * rad * 0.76 * bumps); }
      g.computeVertexNormals(); const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { const t = clamp(pos.getY(i) / h, 0, 1); col[i * 3] = lerp(0.12, 0.24, t); col[i * 3 + 1] = lerp(0.24, 0.40, t); col[i * 3 + 2] = lerp(0.13, 0.33, t); }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.translate(px, -22, pz); hills.push(g);
    }
    const hm = addMerged(hills, new THREE.MeshLambertMaterial({ vertexColors: true }), { cast: false, receive: false }); if (hm) hm.name = 's3-far-green-ridges';
  }
  // ---- world ground: the global plane now has a real rectangular cut-out under the sunken court (floor/walls built above)
  const groundShape = new THREE.Shape([new THREE.Vector2(-2520, -2460), new THREE.Vector2(2680, -2460), new THREE.Vector2(2680, 2340), new THREE.Vector2(-2520, 2340)]);
  groundShape.holes.push(new THREE.Path([P2(PLZ.openA0, PLZ.openB0), P2(PLZ.openA1, PLZ.openB0), P2(PLZ.openA1, PLZ.openB1), P2(PLZ.openA0, PLZ.openB1)].map(q => new THREE.Vector2(q[0], q[1]))));
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(groundShape).rotateX(Math.PI / 2).translate(0, -0.035, 0), new THREE.MeshLambertMaterial({ color: 0x8f978d, side: THREE.DoubleSide }));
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
    trees: { total: treeItemsAll.length, rendered: treeItems.length, street: streetTrees.length, park: parkTrees.length, palms: palmList.length, style: 'S3 layered broadleaf (instanced) + feather palms' }, props: { roadSigns: signStats.length, trafficSignals: sigCount },
    s3: { roofGrid: { tileM: ROOF_TILE, cellM: ROOF_TILE / 8, angleDeg: +(ROOF_ANG * 180 / Math.PI).toFixed(3), mesh: 's3-roof-skylight-grid' }, plaza: { axisA: PLZ.a0, court: { outer: [PLZ.pitA0, PLZ.pitB0, PLZ.pitA1, PLZ.pitB1], open: [PLZ.openA0, PLZ.openB0, PLZ.openA1, PLZ.openB1], depthM: +(PY - PLZ.floorY).toFixed(2) }, pyramid: { a: PLZ.pyrA, b: PLZ.pyrB, apexY: 9.7 }, ring: { a: PLZ.cylA, b: PLZ.cylB, radius: 5.4 }, palms: palmList.length, crowdStatic: window.__s3crowd || 0 }, stationName: { zh: '深圳北站', en: 'SHENZHEN NORTH RAILWAY STATION', style: 'solid layered red letters on roof edge (no neon)', frontEdgeB: 215.3 } },
    parkedFleet: { buses: 5, taxis: 10, cars: 17 },
    meta: { module: 'geo/s2-scene.js', source: 'OpenStreetMap © OpenStreetMap contributors (ODbL 1.0)', imageryReference: 'Esri World Imagery (local comparison only)' }
  };
  window.__s2 = info;
  window.__demo.treeCount = treeItemsAll.length;
  window.__demo.parkedFleet = { buses: 5, taxis: 10, cars: 17 };
  return { info, railAnim, stationInfo, followAt, followPath, crhPath, fxPath, m4p, m6p, buildExtrude: extrudePoly };
}
