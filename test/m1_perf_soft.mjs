// v2-M1 software-tier performance run: spawns the SwiftShader headless-shell through lib.mjs (port 9333) and runs the
// read-only acceptance script %TEMP%\vc-verify\test12_perf.mjs against it: one `presets` pass + three independent `attempts`
// (each attempt: connect, load, start, teleport to Beach Blvd, 10 s full-throttle warm-up, then 10 x 1 s fps samples).
// Writes m1-evidence/m1-soft-test12.json with every raw line. Usage: node m1_perf_soft.mjs [--rounds 3]
import { startChrome, stopChrome } from './lib.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true] : null).filter(Boolean));
const ROUNDS = Number(args.rounds || 3), PORT = Number(args.port || 9333);
const script = path.join(process.env.TEMP || '', 'vc-verify', 'test12_perf.mjs');
mkdirSync('m1-evidence', { recursive: true });
const out = { startedAt: new Date().toISOString(), script, port: PORT, rounds: ROUNDS, runs: [] };
const ctx = await startChrome({ headless: true, port: PORT, profile: 'headless' });
try {
  const modes = ['presets', ...Array(ROUNDS).fill('attempts')];
  for (const mode of modes) {
    const t0 = Date.now();
    // async spawn: the parent's CDP socket must keep answering while the child drives the same headless-shell
    const r = await new Promise(res => {
      const cp = spawn(process.execPath, [script, mode], { env: { ...process.env, PORT_NO: String(PORT) }, windowsHide: true });
      let o = ''; cp.stdout.on('data', d => { o += d; }); cp.stderr.on('data', d => { o += d; });
      const timer = setTimeout(() => { try { cp.kill(); } catch (_) {} }, 240000);
      cp.on('exit', code => { clearTimeout(timer); res({ status: code, out: o }); });
      cp.on('error', e => { clearTimeout(timer); res({ status: -1, out: 'EXC ' + e.message }); });
    });
    const text = String(r.out || '').replace(/\r/g, '');
    const rec = { mode, exit: r.status, ms: Date.now() - t0, lines: text.split('\n').filter(l => /preset |attempt:|demo\.errors:|EXC /.test(l)) };
    for (const l of rec.lines) {
      if (mode === 'attempts') { const m = /median=(\d+(?:\.\d+)?) min=(\d+(?:\.\d+)?) max=(\d+(?:\.\d+)?).*all=([\d.,]+)/.exec(l); if (m) rec.parsed = { median: +m[1], min: +m[2], max: +m[3], all: m[4].split(',').map(Number) }; }
    }
    out.runs.push(rec); console.log(mode, JSON.stringify(rec.parsed || rec.lines));
  }
} finally { await stopChrome(ctx); }
const attempts = out.runs.filter(r => r.mode === 'attempts');
out.attemptsMedian = attempts.map(a => a.parsed ? a.parsed.median : null);
out.attemptsPass15 = out.attemptsMedian.filter(v => v !== null && v >= 15).length;
out.pass = attempts.length === ROUNDS && out.attemptsPass15 >= 2 && attempts.every(a => a.lines.some(l => /"errors"|demo\.errors: \[\]/.test(l))); 
out.finishedAt = new Date().toISOString();
writeFileSync('m1-evidence/m1-soft-test12.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify({ attemptsMedian: out.attemptsMedian, attemptsPass15: out.attemptsPass15, pass: out.pass }));
process.exit(out.pass ? 0 : 1);
