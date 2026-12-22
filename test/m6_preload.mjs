// =====================================================================================
//  v3-M6 bench shim (NOT part of the product, NOT loaded by the page).
//  Why: the static server (E:\Work\2pres\server.mjs 8765) listens on the wildcard socket, but since 09:50 another
//  unrelated process (Freefall brain, python) owns the specific 127.0.0.1:8765 binding and answers HTTP with 426.
//  Every acceptance bench hardcodes http://127.0.0.1:8765/vicecity/index.html, and lib.mjs belongs to a parallel
//  session (must not be edited). server.mjs still answers on 127.0.0.2:8765 (loopback alias, same wildcard socket)
//  and already parses absolute (proxy-style) request URIs. So every Chrome that lib.mjs spawns is pointed at an HTTP
//  proxy = that server, with the implicit loopback bypass removed and the page's few external hosts (fonts / CDN
//  fallback) going DIRECT. Usage:   node --import ./m6_preload.mjs capture.mjs
//  Only child_process.spawn of the current node process is patched; nothing on disk or in the benches changes.
// =====================================================================================
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const PROXY_HOST = process.env.VC_PROXY_HOST || '127.0.0.2';
const EXTRA = ['--proxy-server=http://' + PROXY_HOST + ':8765', '--proxy-bypass-list=<-loopback>;*.googleapis.com;*.gstatic.com;*.jsdelivr.net;*.google.com;*.microsoft.com;*.windows.com'];
const orig = cp.spawn;
cp.spawn = function (cmd, args, opts) {
  if (Array.isArray(args) && String(cmd).toLowerCase().includes('chrome')) { if (process.env.VC_SHIM_DEBUG) console.log('[m6_preload] spawn args:', [...EXTRA, ...args].join(' ')); return orig.call(this, cmd, [...EXTRA, ...args], opts); }
  return orig.call(this, cmd, args, opts);
};
syncBuiltinESMExports();
console.log(`[m6_preload] chrome: 127.0.0.1:8765 → HTTP proxy ${PROXY_HOST}:8765 (server.mjs wildcard socket); external hosts DIRECT`);
