// Headful smoke test: connects to a Chrome DevTools endpoint (default 9334, started outside the sandbox with a visible
// window), loads the demo, verifies it renders non-blank without errors, exercises the GPU quality tier briefly
// and saves shots/headful.png + shots/headful-cockpit.png.
import { startChrome, stopChrome, newPage, analyzePng, sleep, PAGE_URL } from './lib.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('shots', { recursive: true });
const port = Number(process.argv[2] || 9334);
const ctx = await startChrome({ headless: false, profile: 'headful', port });
const out = { generatedAt: new Date().toISOString(), externalChrome: !!ctx.external, url: PAGE_URL, errors: [], consoleErrors: [], views: {} };
try {
  const page = await newPage(ctx.browser);
  const t0 = Date.now();
  await page.goto(PAGE_URL, { waitUntil: 'load', timeout: 60000 });
  let ready = false;
  try { await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 60000 }); ready = true; } catch {}
  out.readyMs = Date.now() - t0; out.ready = ready;
  await page.click('#start').catch(e => out.consoleErrors.push('start click: ' + e.message));
  for (const v of ['beach', 'cockpit']) {
    await page.evaluate(name => window.__demo.view(name), v);
    await sleep(3000);
    const st = await page.evaluate(() => window.__demo.state());
    const p = v === 'beach' ? 'shots/headful.png' : 'shots/headful-cockpit.png';
    const buf = await page.screenshot({ path: p, type: 'png' });
    const stats = await analyzePng(page, buf);
    out.views[v] = { path: p, state: st, meanBrightness: stats.mean, nonBlackRatio: stats.nonBlackRatio };
  }
  out.errors = await page.evaluate(() => window.__demo.errors);
  out.consoleErrors.push(...page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]')));
  out.pass = ready && Object.values(out.views).every(v => v.nonBlackRatio > 0.6 && v.meanBrightness > 12) && out.errors.length === 0 && out.consoleErrors.length === 0;
} catch (e) {
  out.pass = false; out.errors.push(String(e.stack || e.message));
} finally {
  await stopChrome(ctx);
}
writeFileSync('headful-report.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify({ pass: out.pass, ready: out.ready, readyMs: out.readyMs, renderer: out.views.beach && out.views.beach.state.renderer, soft: out.views.beach && out.views.beach.state.softRenderer, fps: out.views.beach && out.views.beach.state.fps, drawCalls: out.views.beach && out.views.beach.state.drawCalls, triangles: out.views.beach && out.views.beach.state.triangles, errors: out.errors, consoleErrors: out.consoleErrors }, null, 2));
process.exit(out.pass ? 0 : 1);
