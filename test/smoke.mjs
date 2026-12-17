// Quick smoke: load page, wait for __demo.ready, report errors + state, screenshot one view.
import { startChrome, stopChrome, newPage, shot, analyzePng, sleep, PAGE_URL } from './lib.mjs';
import { mkdirSync } from 'node:fs';
mkdirSync('shots', { recursive: true });
const view = process.argv[2] || 'beach';
const ctx = await startChrome({ headless: true });
try {
  const page = await newPage(ctx.browser);
  page.logs.length = 0;
  const t0 = Date.now();
  await page.goto(PAGE_URL, { waitUntil: 'load', timeout: 60000 });
  try { await page.waitForFunction('window.__demo && window.__demo.ready', { timeout: 90000 }); } catch (e) {
    console.log('READY TIMEOUT');
    const errors = await page.evaluate(() => window.__demo && window.__demo.errors);
    console.log(JSON.stringify({ errors, logs: page.logs }, null, 2));
    await shot(page, `shots/smoke-fail-${view}.png`);
    await stopChrome(ctx); process.exit(2);
  }
  const readyMs = Date.now() - t0;
  await page.click('#start').catch(e => console.log('start click failed', e.message));
  await page.evaluate(v => window.__demo.view(v), view);
  await sleep(2500);
  const state = await page.evaluate(() => window.__demo.state());
  const first = await page.evaluate(() => window.__demo.firstFrameMs);
  const errors = await page.evaluate(() => window.__demo.errors);
  const buf = await shot(page, `shots/smoke-${view}.png`);
  const stats = await analyzePng(page, buf);
  console.log(JSON.stringify({ readyMs, firstFrameMs: first, state, errors, logs: page.logs, stats }, null, 2));
} finally {
  await stopChrome(ctx);
}
