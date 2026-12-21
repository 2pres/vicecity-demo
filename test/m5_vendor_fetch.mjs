// v2-M5 · Three.js localisation (D08): download the exact import graph the page uses from jsDelivr into vendor/three/.
// Usage (from vicecity/test):  node m5_vendor_fetch.mjs            → writes ../vendor/three/** + MANIFEST.json
//                              node m5_vendor_fetch.mjs --check    → verify the existing vendor copy against the manifest (no writes)
// The import graph is discovered by parsing every ES module import/export specifier, so a new addon dependency can never be
// missed silently: whatever the files import is what gets vendored. Bare 'three' specifiers map to build/three.module.js
// exactly like the page importmap does.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const THREE_VERSION = '0.160.0';
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/`;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'three');
// Entry points = the six static imports in index.html (<script type="module">).
const ENTRY = [
  'build/three.module.js',
  'examples/jsm/postprocessing/EffectComposer.js',
  'examples/jsm/postprocessing/RenderPass.js',
  'examples/jsm/postprocessing/UnrealBloomPass.js',
  'examples/jsm/postprocessing/OutputPass.js',
  'examples/jsm/postprocessing/Pass.js',
  'examples/jsm/utils/BufferGeometryUtils.js',
];
const EXTRA = ['LICENSE'];
const check = process.argv.includes('--check');
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function resolveSpecifier(fromPath, spec) {
  if (spec === 'three') return 'build/three.module.js';
  if (spec.startsWith('three/')) return spec.slice('three/'.length);
  if (spec.startsWith('./') || spec.startsWith('../')) {
    const dir = path.posix.dirname(fromPath);
    let p = path.posix.normalize(path.posix.join(dir, spec));
    if (!p.endsWith('.js')) {
      // Node-style extensionless or directory imports: try .js, then /index.js
      return { tryList: [p + '.js', path.posix.join(p, 'index.js')] };
    }
    return p;
  }
  throw new Error(`unsupported bare specifier '${spec}' imported by ${fromPath}`);
}

function parseSpecifiers(src) {
  const out = [];
  const re = /(?:^|[;\s])(?:import|export)\s*(?:[^'";]*?\s*from\s*)?\s*(['"])([^'"]+)\1/g;
  let m; while ((m = re.exec(src))) out.push(m[2]);
  // dynamic imports too (none expected in r160 addons, but be honest about the graph)
  const dre = /\bimport\(\s*(['"])([^'"]+)\1\s*\)/g;
  while ((m = dre.exec(src))) out.push(m[2]);
  return out;
}

async function fetchFile(p) {
  const url = CDN + p;
  const res = await fetch(url, { headers: { 'user-agent': 'vicecity-vendor-fetch' } });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  const ab = await res.arrayBuffer();
  return { buf: Buffer.from(ab), url, etag: res.headers.get('etag'), length: ab.byteLength };
}

const queue = [...ENTRY, ...EXTRA];
const seen = new Set(), manifest = { threeVersion: THREE_VERSION, source: CDN, generatedAt: new Date().toISOString(), entry: ENTRY, files: {} };
while (queue.length) {
  const p = queue.shift();
  if (seen.has(p)) continue; seen.add(p);
  const file = await fetchFile(p);
  const text = file.buf.toString('utf8');
  if (!check) { const dest = path.join(ROOT, p); mkdirSync(path.dirname(dest), { recursive: true }); writeFileSync(dest, file.buf); }
  manifest.files[p] = { url: file.url, bytes: file.length, sha256: sha256(file.buf) };
  if (p.endsWith('.js')) {
    for (const spec of parseSpecifiers(text)) {
      const r2 = resolveSpecifier(p, spec);
      const list = typeof r2 === 'string' ? [r2] : r2.tryList;
      for (const cand of list) if (!seen.has(cand)) queue.push(cand);
    }
  }
  console.log(`${check ? 'ok  ' : 'got '} ${String(file.length).padStart(8)}  ${p}`);
}

if (check) {
  // Verify every vendored file exists and hashes to the recorded sha256; report any extra files not in the manifest.
  let bad = 0;
  for (const [p, meta] of Object.entries(manifest.files)) {
    const dest = path.join(ROOT, p);
    if (!existsSync(dest)) { console.log(`MISSING ${p}`); bad++; continue; }
    const h = sha256(readFileSync(dest));
    if (h !== meta.sha256) { console.log(`HASH MISMATCH ${p} (disk ${h.slice(0, 12)} vs manifest ${meta.sha256.slice(0, 12)})`); bad++; }
  }
  const walk = d => statSync(d).isDirectory() ? readdirSync(d).flatMap(f => walk(path.join(d, f))) : [d];
  const diskFiles = walk(ROOT).map(f => path.relative(ROOT, f).replace(/\\/g, '/')).filter(f => f !== 'MANIFEST.json');
  const extra = diskFiles.filter(f => !manifest.files[f]);
  for (const f of extra) console.log(`EXTRA ${f}`);
  console.log(`\n${Object.keys(manifest.files).length} files verified, ${bad} bad, ${extra.length} extra`);
  process.exit(bad || extra.length ? 1 : 0);
}
mkdirSync(ROOT, { recursive: true });
writeFileSync(path.join(ROOT, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
const total = Object.values(manifest.files).reduce((a, f) => a + f.bytes, 0);
console.log(`\n${Object.keys(manifest.files).length} files → ${ROOT} (${(total / 1024).toFixed(0)} KB) · MANIFEST.json written`);
