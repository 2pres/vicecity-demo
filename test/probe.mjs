// Probe: headless WebGL works, CDN reachable, screenshot non-blank.
import { startChrome, stopChrome, newPage, analyzePng, shot, sleep } from './lib.mjs';
import { mkdirSync } from 'node:fs';

mkdirSync('shots', { recursive: true });
const ctx = await startChrome({ headless: true });
try {
  const page = await newPage(ctx.browser);
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:8765/vicecity/test/webgl-test.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__test && window.__test.ok', { timeout: 60000 });
  const info = await page.evaluate(() => window.__test);
  await sleep(500);
  const buf = await shot(page, 'shots/probe.png');
  const stats = await analyzePng(page, buf);
  console.log(JSON.stringify({ ms: Date.now() - t0, info, stats, logs: page.logs }, null, 2));
} finally {
  await stopChrome(ctx);
}
