// Writes deliver/eps-bp2026-modificari-2026-07-20.csv: the file a festival would export from EPS a week after Beach, Please! 2026,
// with the changes since the export of 13 July (refunds EPS processed for people who didn't come). It is built from the
// demo seed (_uan_bp2026_seed, migration 022), which is the same in every database, so importing it into UAN on any
// database seeded by deliver/demo-start.sql (or `dev-server.mjs --demo`) updates exactly these tickets.
// node make-eps-sample.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.query('select public._uan_bp2026_seed(1)');

// 85 passes of people who didn't come, refunded by EPS between 14 and 19 July, as EPS writes them: Romanian header,
// semicolons, dates as dd.mm.yyyy, prices with a decimal comma
const rows = (await db.query(`
  select o.ext_ref, o.created_at, k.ext_code, t.name, k.face_value, k.holder_name, k.holder_dob, o.buyer_name
  from tickets k join orders o on o.id = k.order_id join ticket_types t on t.id = k.ticket_type_id
  where k.event_id = (select id from events where slug = 'beach-please-2026') and k.status = 'valid'
  order by public._uan_h(k.ext_code || 'refund-2026-07-20') limit 85`)).rows;
const ro = (d, time = true) => new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', day: '2-digit', month: '2-digit', year: 'numeric',
  ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}) }).format(new Date(d)).replace(',', '');
const cell = (v) => (/[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const lines = ['Nr. comandă;Data comenzii;Cod bilet;Tip bilet;Preț (EUR);Titular;Data nașterii;Cumpărător;Status',
  ...rows.sort((a, b) => a.ext_ref.localeCompare(b.ext_ref)).map((r) => [r.ext_ref, ro(r.created_at), r.ext_code, r.name, `${r.face_value},00`, r.holder_name,
    r.holder_dob ? ro(r.holder_dob, false) : '', r.buyer_name, 'Rambursat'].map(cell).join(';'))];
const out = new URL('../deliver/eps-bp2026-modificari-2026-07-20.csv', import.meta.url);
writeFileSync(out, '﻿' + lines.join('\r\n') + '\r\n');
console.log(`wrote ${rows.length} rows to deliver/eps-bp2026-modificari-2026-07-20.csv`);
