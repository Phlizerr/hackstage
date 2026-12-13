import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const r = await db.exec(readFileSync('../deliver/nibiru-setup.sql', 'utf8'));
console.log(r[r.length-1].rows);
// the demo reset must also run cleanly on the full schema (it names every table holding demo data)
const z = await db.exec(readFileSync('../deliver/reset-demo.sql', 'utf8'));
console.log('reset-demo.sql ok:', z[z.length-1].rows.map((x) => `${x.name}: ${x.vandute} sold, ${x.disponibile} left`).join(' · '));
