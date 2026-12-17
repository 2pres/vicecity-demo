import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const m = html.match(/\/\/\[\[PURE-START\]\]([\s\S]*?)\/\/\[\[PURE-END\]\]/);
const P = await import('data:text/javascript;base64,' + Buffer.from(m[1] + '\nexport { HILL_ROAD_PTS };').toString('base64'));
const pts = P.HILL_ROAD_PTS, grades = [];
for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z); if (L > 0.5) grades.push({ i, g: (b.y - a.y) / L, x: b.x, z: b.z, y: b.y }); }
grades.sort((p, q) => Math.abs(q.g) - Math.abs(p.g));
for (const g of grades.slice(0, 6)) console.log('idx', g.i, 'grade', (g.g * 100).toFixed(1) + '%', 'at', g.x.toFixed(0), g.z.toFixed(0), 'y', g.y.toFixed(1));
const sp = grades.filter(g => g.i > 160); console.log('spiral avg grade', (sp.reduce((s, g) => s + g.g, 0) / sp.length * 100).toFixed(1) + '%');
