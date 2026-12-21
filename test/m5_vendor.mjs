// =====================================================================================
//  v2-M5 acceptance bench · Z1 Three.js localisation (D08) + CDN fallback + cold-start comparison.
//  Run from vicecity/test:   node m5_vendor.mjs [--port 9397] [--runs 3]
//  Sections: V1 static vendor graph (manifest sha256 + every import specifier resolves inside vendor/three)
//            V2 runtime importmap → local vendor, zero CDN requests, playable, zero errors
//            V3 offline: every cdn.jsdelivr.net request intercepted/aborted → still ready + driving + zero errors
//                V3b hard offline: every non-local request aborted (fonts included) → app errors still zero
//            V4 CDN fallback: vendor/ requests aborted → one reload → CDN importmap boots (needs network);
//                V4b vendor + CDN both blocked → exactly one fallback attempt, no reload loop
//            V5 cold-start timing: fresh profile + cache disabled, vendor vs CDN (median of N runs each)
//  Evidence: m5-evidence/m5-vendor-report.json. Only startChrome()/stopChrome() from lib.mjs are used for the browser.
// =====================================================================================
import { startChrome, stopChrome, newPage, sleep, domClick } from './lib.mjs';
import { readFileSync, existsSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9397);
const RUNS = Number(args.runs || 3);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(ROOT, 'vendor', 'three');
const URL = args.url || 'http://127.0.0.1:8765/vicecity/index.html';
const LOCAL_PREFIX = 'http://127.0.0.1:8765/vicecity/';
mkdirSync('m5-evidence', { recursive: true });
const results = [], ev = { url: URL, runs: RUNS, blocked: {}, timing: {} };
const check = (id, title, pass, detail) => { results.push({ id, title, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${title} — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };
const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const rel = p => path.relative(VENDOR, p).replace(/\\/g, '/');
const walk = d => statSync(d).isDirectory() ? readdirSync(d).flatMap(f => walk(path.join(d, f))) : [d];

// ------------------------------------------------------------------ V1 static graph (no browser)
const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const moduleSrc = html.slice(html.indexOf('<script type="module"'));
const staticImports = [...moduleSrc.matchAll(/^import\s+[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
const importmapDecl = html.slice(html.indexOf('var VENDOR ='), html.indexOf('var CDN ='));
const mapSpec = spec => spec === 'three' ? 'build/three.module.js' : spec.startsWith('three/addons/') ? 'examples/jsm/' + spec.slice('three/addons/'.length) : null;
function parseSpecifiers(src) { const out = []; let m; const re = /(?:^|[;\s])(?:import|export)\s*(?:[^'";]*?\s*from\s*)?\s*(['"])([^'"]+)\1/g; while ((m = re.exec(src))) out.push(m[2]); const dre = /\bimport\(\s*(['"])([^'"]+)\1\s*\)/g; while ((m = dre.exec(src))) out.push(m[2]); return out; }
let manifest = null; try { manifest = JSON.parse(readFileSync(path.join(VENDOR, 'MANIFEST.json'), 'utf8')); } catch (_) {}
const manifestOk = !!manifest && manifest.threeVersion === '0.160.0';
const hashBad = [];
if (manifest) for (const [p, meta] of Object.entries(manifest.files)) { const f = path.join(VENDOR, p); if (!existsSync(f)) hashBad.push(p + ' missing'); else if (sha256(readFileSync(f)) !== meta.sha256) hashBad.push(p + ' hash'); }
const diskFiles = walk(VENDOR).map(rel).filter(f => f !== 'MANIFEST.json').sort();
const extraFiles = diskFiles.filter(f => !manifest || !manifest.files[f]);
check('V1a', 'vendor/three manifest + every file hashes to the recorded jsDelivr sha256 (three@0.160.0)', manifestOk && hashBad.length === 0 && extraFiles.length === 0 && diskFiles.length === Object.keys(manifest.files).length, { files: diskFiles.length, bad: hashBad, extra: extraFiles, license: diskFiles.includes('LICENSE') });
// resolve the whole import graph locally
const seen = new Set(), queue = staticImports.map(mapSpec).filter(Boolean), unresolved = [];
while (queue.length) {
  const p = queue.shift(); if (!p || seen.has(p)) continue; seen.add(p);
  const f = path.join(VENDOR, p);
  if (!existsSync(f)) { unresolved.push(p); continue; }
  for (const spec of parseSpecifiers(readFileSync(f, 'utf8'))) {
    const r = mapSpec(spec);
    if (r) { if (!seen.has(r)) queue.push(r); continue; }
    if (spec.startsWith('./') || spec.startsWith('../')) { let q = path.posix.normalize(path.posix.join(path.posix.dirname(p), spec)); if (!q.endsWith('.js')) q += '.js'; if (!seen.has(q)) queue.push(q); continue; }
    unresolved.push(spec + ' (bare, from ' + p + ')');
  }
}
check('V1b', 'every static import in index.html (three + 6 addons) resolves through the importmap into vendor/three, recursively, with no unresolved specifier', staticImports.length === 7 && unresolved.length === 0 && seen.size === 12, { staticImports, graphFiles: [...seen].sort(), unresolved });
check('V1c', 'importmap source points three + three/addons/ at ./vendor/three/ (CDN kept only as the fallback map)', /\bthree:\s*'\.\/vendor\/three\/build\/three\.module\.js'/.test(importmapDecl) && /'three\/addons\/':\s*'\.\/vendor\/three\/examples\/jsm\/'/.test(importmapDecl) && /cdn\.jsdelivr\.net\/npm\/three@0\.160\.0/.test(html), { vendorDecl: importmapDecl.trim().slice(0, 160) });

// ------------------------------------------------------------------ browser helpers
// Robust across the fallback reload (an evaluate can hit a destroyed execution context mid-navigation; just poll).
const ready = async (page, timeout = 45000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { try { if (await page.evaluate(() => !!(window.__demo && window.__demo.ready))) return true; } catch (_) {} await sleep(250); } return false; };
const driveCheck = async page => { await page.evaluate(() => { window.__demo.view('chase'); window.__demo.teleport(-300, 505.5, Math.PI / 2); }); await sleep(250); await page.evaluate(() => window.__demo.setThrottle(1)); await sleep(1500); const s = await page.evaluate(() => window.__demo.state()); await page.evaluate(() => window.__demo.setThrottle(0)); return { speedKmh: s.speedKmh, ui: s.ui, mode: s.mode }; };
const runtimeInfo = page => page.evaluate(() => { const d = window.__demo.debugInfo(); const im = document.getElementById('vcImportMap'); const three = performance.getEntriesByType('resource').find(e => /three\.module\.js$/.test(e.name)); return { threeSource: window.__demo.threeSource, vcSource: window.__VC.threeSource, importmap: im ? im.textContent : null, threeModuleUrl: three ? three.name : null, threeModuleMs: three ? +three.duration.toFixed(1) : null, threeModuleBytes: three ? three.encodedBodySize : null, cdnRequests: d.cdn, external: d.externalRequests, readyMs: window.__demo.readyMs, firstFrameMs: window.__demo.firstFrameMs, errors: window.__demo.errors.slice(), version: window.__demo.version, productVersion: window.__demo.productVersion }; });

// ------------------------------------------------------------------ V2/V3 one browser, fresh profile
{
  const ctx = await startChrome({ headless: true, port: PORT, profile: 'm5-vendor' });
  try {
    const page = await newPage(ctx.browser);
    await page.setCacheEnabled(false);
    await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
    const ok = await ready(page);
    const info = await runtimeInfo(page);
    await domClick(page, '#start'); await sleep(600);
    const drive = await driveCheck(page);
    ev.runtime = { info, drive, logs: page.logs.filter(l => /\[pageerror\]|\[console\.error\]/.test(l)) };
    const allLocalThree = info.cdnRequests.length === 12 && info.cdnRequests.every(n => n.startsWith(LOCAL_PREFIX + 'vendor/three/'));
    check('V2a', 'page boots with the local importmap: 12 three modules served from /vicecity/vendor/three/, three.module.js itself local', ok && info.threeSource === 'vendor' && /\/vicecity\/vendor\/three\/build\/three\.module\.js$/.test(info.threeModuleUrl || '') && allLocalThree && /"three":"\.\/vendor\/three\/build\/three\.module\.js"/.test(info.importmap || ''), { ready: ok, threeSource: info.threeSource, importmap: info.importmap, threeModuleUrl: info.threeModuleUrl, threeModuleMs: info.threeModuleMs, vendorRequests: info.cdnRequests.length });
    check('V2b', 'zero CDN requests in a normal boot (only Google Fonts is external) and the page drives', !info.cdnRequests.some(n => /cdn\.jsdelivr|unpkg|jsdelivr/.test(n)) && !info.external.some(n => /cdn\.jsdelivr/.test(n)) && drive.speedKmh > 20 && drive.ui === 'playing', { external: info.external, speedKmh: drive.speedKmh });
    check('V2c', 'zero __demo.errors / pageerror / console.error on the vendor boot', info.errors.length === 0 && ev.runtime.logs.length === 0, { errors: info.errors, logs: ev.runtime.logs });

    // ---- V3 offline: abort every cdn.jsdelivr.net request, reload cold
    let blockedCdn = 0;
    await page.setRequestInterception(true);
    page.on('request', r => { const u = r.url(); if (/cdn\.jsdelivr\.net/.test(u)) { blockedCdn++; ev.blocked.cdn = (ev.blocked.cdn || 0) + 1; r.abort('blockedbyclient').catch(() => {}); } else r.continue().catch(() => {}); });
    await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
    const okOff = await ready(page);
    const infoOff = await runtimeInfo(page);
    await domClick(page, '#start'); await sleep(600);
    const driveOff = await driveCheck(page);
    ev.offline = { blockedCdn, info: infoOff, drive: driveOff, logs: page.logs.filter(l => /\[pageerror\]|\[console\.error\]|\[requestfailed\]/.test(l)) };
    check('V3', 'OFFLINE (cdn.jsdelivr.net intercepted + aborted): page ready, driving, zero errors — no CDN request is even attempted', okOff && blockedCdn === 0 && infoOff.threeSource === 'vendor' && driveOff.speedKmh > 20 && infoOff.errors.length === 0 && ev.offline.logs.length === 0, { ready: okOff, blockedCdn, speedKmh: driveOff.speedKmh, errors: infoOff.errors, logs: ev.offline.logs });
    // ---- V3b hard offline: every non-local request aborted (fonts too) — the app must still boot and drive
    let blockedExt = 0;
    page.removeAllListeners('request');
    page.on('request', r => { const u = r.url(); if (!u.startsWith('http://127.0.0.1:8765/') && !u.startsWith('data:') && !u.startsWith('about:')) { blockedExt++; r.abort('blockedbyclient').catch(() => {}); } else r.continue().catch(() => {}); });
    await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
    const okHard = await ready(page);
    const infoHard = await runtimeInfo(page);
    await domClick(page, '#start'); await sleep(600);
    const driveHard = await driveCheck(page);
    const logsHard = page.logs.filter(l => /\[pageerror\]|\[console\.error\]|\[requestfailed\]/.test(l));
    // the browser logs every request this bench aborts (fonts + the generic "Failed to load resource" line) — expected here
    const unexpected = logsHard.filter(l => !/fonts\.g(oogleapis|static)\.com/.test(l) && !/ERR_BLOCKED_BY_CLIENT/.test(l));
    ev.hardOffline = { blockedExt, externalBefore: info.external, info: infoHard, drive: driveHard, logs: logsHard };
    check('V3b', 'HARD OFFLINE (every non-127.0.0.1 request aborted incl. Google Fonts): still ready + driving, app errors zero; only the blocked font requests show in the network log', okHard && blockedExt >= 1 && infoHard.errors.length === 0 && driveHard.speedKmh > 20 && unexpected.length === 0, { ready: okHard, blockedExt, speedKmh: driveHard.speedKmh, errors: infoHard.errors, logs: logsHard, expectedBlockedLogs: logsHard.length - unexpected.length });
    page.removeAllListeners('request');
    await page.setRequestInterception(false);
  } catch (e) { check('V2x', 'vendor runtime section completed without harness exceptions', false, e.stack || e.message); }
  finally { await stopChrome(ctx); }
}

// ------------------------------------------------------------------ V4 CDN fallback (needs network)
{
  const ctx = await startChrome({ headless: true, port: PORT, profile: 'm5-fallback' });
  try {
    const page = await newPage(ctx.browser);
    let navCount = 0; page.on('framenavigated', f => { if (f === page.mainFrame()) navCount++; });
    let blockedVendor = 0;
    await page.setRequestInterception(true);
    page.on('request', r => { const u = r.url(); if (/\/vicecity\/vendor\/three\//.test(u)) { blockedVendor++; r.abort('blockedbyclient').catch(() => {}); } else r.continue().catch(() => {}); });
    const t0 = Date.now();
    await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
    const ok = await ready(page, 60000);
    const fbMs = Date.now() - t0;
    const info = await runtimeInfo(page);
    const flags = await page.evaluate(() => ({ src: sessionStorage.getItem('vc.three.src'), tried: sessionStorage.getItem('vc.three.fallbackTried') }));
    await domClick(page, '#start'); await sleep(600);
    const drive = await driveCheck(page);
    // the browser logs every vendor request this bench aborted before the reload — those lines are the test's own aborts
    const logs = page.logs.filter(l => /\[pageerror\]|\[console\.error\]/.test(l) && !/ERR_BLOCKED_BY_CLIENT/.test(l));
    const abortedLogs = page.logs.filter(l => /ERR_BLOCKED_BY_CLIENT/.test(l)).length;
    ev.fallback = { navCount, blockedVendor, fbMs, info, flags, drive, logs, abortedLogs };
    const cdnBooted = info.cdnRequests.length >= 12 && info.cdnRequests.every(n => /^https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.160\.0\//.test(n));
    // (each aborted request logs two lines: [requestfailed] + the browser's "Failed to load resource" console error)
    check('V4', 'CDN FALLBACK: vendor/three/ requests aborted → module watchdog reloads ONCE → CDN importmap boots from cdn.jsdelivr.net, playable, zero errors', ok && navCount === 2 && blockedVendor >= 1 && flags.src === 'cdn' && flags.tried === '1' && info.threeSource === 'cdn' && cdnBooted && drive.speedKmh > 20 && info.errors.length === 0 && logs.length === 0 && abortedLogs >= blockedVendor, { ready: ok, navigations: navCount, blockedVendor, fallbackMs: fbMs, flags, threeSource: info.threeSource, cdnModules: info.cdnRequests.length, threeModuleMs: info.threeModuleMs, speedKmh: drive.speedKmh, errors: info.errors, unexpectedLogs: logs, abortedByBench: abortedLogs });
    // ---- V4b no reload loop: vendor AND CDN both blocked → exactly one fallback attempt, then the 20 s fail-safe reports
    await page.close();
    const page2 = await newPage(ctx.browser);
    let nav2 = 0; page2.on('framenavigated', f => { if (f === page2.mainFrame()) nav2++; });
    await page2.setRequestInterception(true);
    page2.on('request', r => { const u = r.url(); if (/\/vicecity\/vendor\/three\//.test(u) || /cdn\.jsdelivr\.net/.test(u)) r.abort('blockedbyclient').catch(() => {}); else r.continue().catch(() => {}); });
    await page2.goto(URL, { waitUntil: 'load', timeout: 60000 });
    await sleep(23000);   // vendor abort → immediate error event → reload → CDN abort → 'CDN three failed too' → 20 s ready fail-safe on the reloaded page
    const st2 = await page2.evaluate(() => ({ nav: performance.getEntriesByType('navigation')[0].type, flags: { src: sessionStorage.getItem('vc.three.src'), tried: sessionStorage.getItem('vc.three.fallbackTried') }, started: window.__VC.moduleStarted, failed: window.__VC.failed, reason: window.__VC.failReason, ready: window.__demo.ready, errors: window.__demo.errors.slice(), err: document.getElementById('err').textContent }));
    ev.noLoop = { nav2, ...st2 };
    check('V4b', 'vendor + CDN both blocked: exactly ONE fallback reload (no loop), then a readable fail-safe instead of a blank page', nav2 === 2 && st2.flags.tried === '1' && st2.started === false && st2.failed === true && st2.ready === false && /CDN three failed too/.test(st2.errors.join(' ')) && /vendor\/three/.test(st2.err), { ...st2, nav2 });
  } catch (e) { check('V4x', 'CDN fallback section completed without harness exceptions', false, e.stack || e.message); }
  finally { await stopChrome(ctx); }
}

// ------------------------------------------------------------------ V5 cold-start timing: vendor vs CDN
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const samples = { vendor: [], cdn: [] };
for (let i = 0; i < RUNS; i++) {
  for (const mode of ['vendor', 'cdn']) {
    const profile = `m5-cold-${mode}-${i}-${Date.now() % 100000}`;
    const ctx = await startChrome({ headless: true, port: PORT, profile });
    try {
      const page = await newPage(ctx.browser);
      await page.setCacheEnabled(false);
      if (mode === 'cdn') await page.evaluateOnNewDocument(() => { try { sessionStorage.setItem('vc.three.src', 'cdn'); } catch (_) {} });
      const t0 = Date.now();
      await page.goto(URL, { waitUntil: 'load', timeout: 90000 });
      const ok = await ready(page, 90000);
      const wall = Date.now() - t0;
      const info = await runtimeInfo(page);
      const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { responseStart: +n.responseStart.toFixed(0), domContentLoaded: +n.domContentLoadedEventEnd.toFixed(0), loadEvent: +n.loadEventEnd.toFixed(0) } : null; });
      samples[mode].push({ run: i, ok, wall, readyMs: info.readyMs, firstFrameMs: info.firstFrameMs, threeModuleMs: info.threeModuleMs, threeModuleUrl: info.threeModuleUrl, threeSource: info.threeSource, nav, errors: info.errors.length });
      console.log(`  cold ${mode} #${i + 1}: ready ${info.readyMs} ms (first frame ${info.firstFrameMs} ms, three.module.js ${info.threeModuleMs} ms from ${mode})`);
    } catch (e) { samples[mode].push({ run: i, ok: false, error: String(e.message || e) }); }
    finally { await stopChrome(ctx); }
    try { rmSync(path.join(ROOT, 'test', `.chrome-${profile}`), { recursive: true, force: true }); } catch (_) {}
  }
}
ev.timing = samples;
const vOk = samples.vendor.filter(s => s.ok), cOk = samples.cdn.filter(s => s.ok);
const summary = { vendor: { runs: vOk.length, readyMedian: median(vOk.map(s => s.readyMs)), readyMin: Math.min(...vOk.map(s => s.readyMs)), readyMax: Math.max(...vOk.map(s => s.readyMs)), firstFrameMedian: median(vOk.map(s => s.firstFrameMs)), dclMedian: median(vOk.map(s => s.nav && s.nav.domContentLoaded)), loadMedian: median(vOk.map(s => s.nav && s.nav.loadEvent)), threeModuleMedian: median(vOk.map(s => s.threeModuleMs)) }, cdn: { runs: cOk.length, readyMedian: median(cOk.map(s => s.readyMs)), readyMin: Math.min(...cOk.map(s => s.readyMs)), readyMax: Math.max(...cOk.map(s => s.readyMs)), firstFrameMedian: median(cOk.map(s => s.firstFrameMs)), dclMedian: median(cOk.map(s => s.nav && s.nav.domContentLoaded)), loadMedian: median(cOk.map(s => s.nav && s.nav.loadEvent)), threeModuleMedian: median(cOk.map(s => s.threeModuleMs)) } };
ev.timingSummary = summary;
check('V5', 'COLD START recorded (fresh profile, cache disabled): local vendor vs CDN — three.module.js fetch, DOMContentLoaded, load, ready', vOk.length === RUNS && vOk.every(s => s.threeSource === 'vendor' && s.errors === 0), { summary, perRun: samples });
if (cOk.length) check('V5b', 'local vendor cold start is clearly faster than the CDN cold start (three.module.js fetch, DOMContentLoaded and ready medians)', summary.vendor.readyMedian < summary.cdn.readyMedian && summary.vendor.threeModuleMedian < summary.cdn.threeModuleMedian / 4 && summary.vendor.dclMedian < summary.cdn.dclMedian / 2, { vendor: summary.vendor, cdn: summary.cdn, saved: { readyMs: summary.cdn.readyMedian - summary.vendor.readyMedian, dclMs: summary.cdn.dclMedian - summary.vendor.dclMedian, threeFetchMs: +(summary.cdn.threeModuleMedian - summary.vendor.threeModuleMedian).toFixed(1), threeFetchRatio: Math.round(summary.cdn.threeModuleMedian / Math.max(0.1, summary.vendor.threeModuleMedian)) + '×' } });
else check('V5b', 'CDN cold-start comparison available (network)', false, { cdn: samples.cdn });

const passed = results.filter(r => r.pass).length, failed = results.filter(r => !r.pass);
writeFileSync('m5-evidence/m5-vendor-report.json', JSON.stringify({ generatedAt: new Date().toISOString(), summary: { total: results.length, passed, failed: failed.length, allPass: failed.length === 0 }, results, ev }, null, 2));
console.log(`\n${passed}/${results.length} passed → m5-evidence/m5-vendor-report.json`);
process.exit(failed.length ? 1 : 0);
