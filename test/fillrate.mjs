// Fill-rate calibration for SwiftShader: full-screen quads with different shader costs at 1280x720.
import { startChrome, stopChrome, newPage, sleep } from './lib.mjs';
const ctx = await startChrome({ headless: true });
try {
  const page = await newPage(ctx.browser);
  await page.goto('http://127.0.0.1:8765/vicecity/test/webgl-test.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__test && window.__test.ok', { timeout: 60000 });
  const r = await page.evaluate(async () => {
    const out = {};
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720; document.body.appendChild(c);
    const gl = c.getContext('webgl2');
    const vs = `attribute vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;
    const fsTrivial = `precision mediump float; void main(){ gl_FragColor = vec4(0.5,0.3,0.6,1.); }`;
    const fsHeavy = `precision mediump float; uniform float t; void main(){ vec2 uv = gl_FragCoord.xy/1280.0; float s = 0.; for (int i=0;i<16;i++){ s += sin(uv.x*float(i)*3.1 + t)*cos(uv.y*float(i)*1.7); } gl_FragColor = vec4(vec3(s*0.0625+0.5),1.); }`;
    const mk = (fs) => { const prog = gl.createProgram(); const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }; gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog); return prog; };
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const run = (prog, n) => new Promise(res => { const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0); gl.useProgram(prog); let i = 0; const t0 = performance.now(); const tick = () => { gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.finish(); i++; if (i < n) requestAnimationFrame(tick); else res(+(n / (performance.now() - t0) * 1000).toFixed(1)); }; tick(); });
    out.trivial = await run(mk(fsTrivial), 20);
    out.heavy16 = await run(mk(fsHeavy), 10);
    // draw 60 full-screen quads per frame (overdraw 60)
    const prog = mk(fsTrivial); const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0); gl.useProgram(prog);
    out.overdraw60 = await new Promise(res => { let i = 0; const t0 = performance.now(); const tick = () => { for (let k = 0; k < 60; k++) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.finish(); i++; if (i < 10) requestAnimationFrame(tick); else res(+(10 / (performance.now() - t0) * 1000).toFixed(1)); }; tick(); });
    return out;
  });
  console.log(JSON.stringify(r));
} finally { await stopChrome(ctx); }
