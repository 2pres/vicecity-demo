// Quick smoke: load, start, report per-view drawCalls/triangles/fps + errors. Usage: node quickcheck.mjs [--port 9333] [--shots]
import { startChrome, stopChrome, newPage, analyzePng, sleep } from './lib.mjs';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const PORT = Number(args.port || 9333), TAG = PORT;
const ctx = await startChrome({ headless: true, port: PORT });
const out = { port: PORT, views: {}, errors: [], consoleErrs: [] };
try {
  const page = await newPage(ctx.browser);
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:8765/vicecity/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__demo && window.__demo.ready === true', { timeout: 60000 });
  out.readyMs = Date.now() - t0;
  await page.click('#start').catch(() => {});
  await sleep(800);
  for (const v of ['beach', 'cockpit', 'chase', 'downtown', 'hilltop', 'marina']) {
    await page.evaluate(n => window.__demo.view(n), v); await sleep(2500);
    const st = await page.evaluate(() => window.__demo.state());
    let shot = null;
    if (args.shots) { const p = `shots/qc-${v}-${TAG}.png`; const buf = await page.screenshot({ path: p, type: 'png' }); const a = await analyzePng(page, buf); shot = { path: p, mean: a.mean, nonBlack: a.nonBlackRatio }; }
    out.views[v] = { drawCalls: st.drawCalls, triangles: st.triangles, fps: st.fps, renderer: st.renderer.slice(0, 40), shot };
  }
  out.errors = await page.evaluate(() => window.__demo.errors.slice());
  out.consoleErrs = page.logs.filter(l => l.startsWith('[console.error]') || l.startsWith('[pageerror]') || l.startsWith('[console.warning]'));
} catch (e) { out.errors.push(String(e.stack || e.message)); }
finally { await stopChrome(ctx); }
console.log(JSON.stringify(out, null, 1));
process.exit(out.errors.length || out.consoleErrs.length ? 1 : 0);
