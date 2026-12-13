// runs a .sql file against the local dev server, one statement per request (statements end with ';' at a line end)
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:8787';
const src = process.argv[2].endsWith('.sql') ? readFileSync(process.argv[2], 'utf8') : process.argv[2];
const stmts = src.split(/;\s*\n/).map((s) => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
for (const q of stmts) { const r = await fetch(BASE + '/__sql', { method: 'POST', body: q }); const t = await r.text(); console.log(process.env.FULL ? t : t.slice(0, 1500)); }
