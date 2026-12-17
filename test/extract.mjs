// Extracts the <script type="module"> from index.html and syntax-checks it (node --check).
import { readFileSync, writeFileSync } from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!m) throw new Error('module script not found');
writeFileSync(new URL('./.module-check.mjs', import.meta.url), m[1]);
console.log('module script lines:', m[1].split('\n').length, 'bytes:', m[1].length);
