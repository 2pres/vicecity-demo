// Shared test-bench helpers: spawn Chrome ourselves (stdio ignored, sandbox-safe) and connect puppeteer via CDP.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

export const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
export const PAGE_URL = 'http://127.0.0.1:8765/vicecity/index.html';
export const PORT = 9333; // 9222 is occupied by another service on this machine (returns 404)
export const VIEWPORT = { width: 1280, height: 720 };
const TEST_DIR = 'E:\\Work\\2pres\\vicecity\\test';

const BASE_ARGS = [
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox', '--disable-dev-shm-usage',
  '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--hide-scrollbars',
  '--window-size=1280,720', `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check',
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function startChrome({ headless = true, profile = 'headless', port = PORT } = {}) {
  const dir = `${TEST_DIR}\\.chrome-${profile}`;
  mkdirSync(dir, { recursive: true });
  // If a Chrome with a DevTools endpoint is already running outside the sandbox (recommended on Windows DSH sandbox),
  // just connect to it instead of spawning (spawning is blocked by the sandbox's named-pipe restriction).
  const existing = await fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.ok ? r.json() : null).catch(() => null);
  if (existing && existing.webSocketDebuggerUrl) {
    const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: VIEWPORT, protocolTimeout: 180000 });
    return { browser, proc: null, port, external: true };
  }
  const args = [...(headless ? ['--headless=new'] : []), ...BASE_ARGS.filter(a => !a.startsWith('--remote-debugging-port')), `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank'];
  const proc = spawn(CHROME, args, { stdio: 'ignore', windowsHide: true });
  let exited = null;
  proc.on('error', e => { exited = 'spawn error: ' + e.message; });
  proc.on('exit', (code, sig) => { exited = `exit code=${code} sig=${sig}`; });
  // wait for DevTools endpoint
  for (let i = 0; i < 150; i++) {
    if (exited) throw new Error('Chrome exited early: ' + exited);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) break;
    } catch {}
    await sleep(200);
    if (i === 149) throw new Error('Chrome DevTools endpoint did not come up');
  }
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: VIEWPORT, protocolTimeout: 180000 });
  return { browser, proc, port, external: false };
}

export async function stopChrome(ctx) {
  // Close the pages this bench created before letting go of an external browser: a forgotten page keeps running the
  // demo's animation loop in the background and skews every later fps measurement on that Chrome.
  const pages = ctx.browser.__benchPages || [];
  for (const p of pages) { try { await p.close(); } catch {} }
  ctx.browser.__benchPages = [];
  try { await ctx.browser.disconnect(); } catch {}
  try { if (ctx.proc) ctx.proc.kill(); } catch {}
  await sleep(300);
}

export async function newPage(browser) {
  const page = await browser.newPage();
  (browser.__benchPages = browser.__benchPages || []).push(page);
  const logs = [];
  page.on('console', m => { const t = m.type(); if (t === 'error' || t === 'warning') logs.push(`[console.${t}] ${m.text()}`); });
  page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
  page.on('requestfailed', r => logs.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));
  page.logs = logs;
  return page;
}

// Decode a PNG buffer inside the page and compute pixel stats (non-blank check).
export async function analyzePng(page, buf) {
  const b64 = buf.toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, nonBlack = 0, sumR = 0, sumG = 0, sumB = 0, maxL = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      sum += r + gg + b; sumR += r; sumG += gg; sumB += b;
      if (r + gg + b > 24) nonBlack++;
      const l = Math.max(r, gg, b); if (l > maxL) maxL = l;
    }
    return { w: c.width, h: c.height, mean: +(sum / n / 3).toFixed(2), meanRGB: [+(sumR / n).toFixed(1), +(sumG / n).toFixed(1), +(sumB / n).toFixed(1)], nonBlackRatio: +(nonBlack / n).toFixed(3), maxChannel: maxL };
  }, b64);
}

export async function shot(page, path) {
  const buf = await page.screenshot({ type: 'png' });
  writeFileSync(path, buf);
  return buf;
}

export { sleep };
