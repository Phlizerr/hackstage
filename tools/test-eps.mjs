// Local test of migration 022 with PGlite: ticket data from the festival's own provider (EPS). How an edition sells and
// who may switch it, the import (new, updated, refunded, refused rows, created types, parts of one file), the statement
// with refunds, the scanner admitting EPS barcodes and refusing refunded ones, the demo's Beach, Please! 2026 seed (sizes,
// the same in every database, run twice), reset-demo, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const files = readdirSync(DIR).filter((f) => /^\d{3}_/.test(f)).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);

const rpc = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await rpc('staff_login', pin)).session;
const owner = await login('999999'), man = await login('202601'), fin = await login('202602'), gate = await login('202603');

// ---------------------------------------------------------------- how an edition sells
let r = await rpc('console_publish_event', man, { name: 'Festival de toamnă', venue: 'Plaja Nord', starts_at: '2027-09-10T15:00:00Z', ends_at: '2027-09-12T21:00:00Z',
  golive_at: '2027-05-01T09:00:00Z', scale: 'medium', ticket_types: [{ name: 'Abonament', price: 120, capacity: 5000 }], as_draft: true });
const slug = r.slug;
assert((await rpc('console_ticketing', man, slug)).ticketing === 'own', 'a new edition sells on New Horizon until told otherwise');
assert((await rpc('console_ticketing_set', fin, slug, 'eps')).error === 'permission_denied', "finance can't change how an edition sells");
r = await rpc('console_ticketing_set', man, slug, 'eps');
const ev = await one(`select ticketing, listed from events where slug = $1`, [slug]);
assert(r.ok && ev.ticketing === 'eps' && ev.listed === false, 'its manager switches it to EPS, which takes it off the public site');
await db.exec(`insert into orders(event_id, token, buyer_name, total) select id, 'x', 'X', 10 from events where slug = 'berarie-live'`);
assert((await rpc('console_ticketing_set', man, 'berarie-live', 'eps')).error === 'has_sales', 'an edition that already sold tickets cannot switch');
await db.exec(`delete from orders where token = 'x'`);

// ---------------------------------------------------------------- the import
const row = (i, o = {}) => ({ line: i + 2, order_ref: `T-${Math.ceil(i / 2)}`, barcode: `9900${String(i).padStart(6, '0')}`, type: 'Abonament', price: '120',
  sold_at: '2027-05-02T10:00:00Z', holder: `Persoana ${i}`, dob: '1999-04-0' + (1 + (i % 9)), buyer: `Cumpărător ${Math.ceil(i / 2)}`, status: 'Plătit', ...o });
const rows = Array.from({ length: 40 }, (_, k) => row(k + 1));
rows.push(row(41, { type: 'Parcare', price: '25' }), row(42, { barcode: '' }), row(43, { price: 'gratis' }));
r = await rpc('console_ticket_import', fin, slug, JSON.stringify(rows), 'export.csv', null);
assert(r.error === 'permission_denied', "finance can't import (it reads the result)");
r = await rpc('console_ticket_import', man, slug, JSON.stringify(rows), 'export.csv', null);
assert(r.ok && r.added === 41 && r.errors.length === 2, 'an import adds the new tickets and lists the rows it refused, with their line');
assert(r.errors.map((x) => x.error).sort().join() === 'bad_price,missing' && r.errors.some((x) => x.row === 44), 'a missing barcode and a price that is not a number are refused');
let tt = await one(`select t.sold, t.capacity from ticket_types t join events e on e.id = t.event_id where e.slug = $1 and t.name = 'Parcare'`, [slug]);
assert(tt && tt.sold === 1 && tt.capacity >= 1, 'a ticket type the edition did not have is created from the file');
let o = await one(`select count(*)::int n, sum(total)::int s from orders o join events e on e.id = o.event_id where e.slug = $1`, [slug]);
assert(o.n === 21 && o.s === 40 * 120 + 25, 'orders are grouped by the provider\'s order number, each the sum of its tickets');
assert((await one(`select sold from ticket_types t join events e on e.id = t.event_id where e.slug = $1 and t.name = 'Abonament'`, [slug])).sold === 40, 'the type counts its imported tickets');

// the same file again, with a name change and two refunds: updated, not doubled
const again = rows.slice(0, 41).map((x, k) => (k === 0 ? { ...x, holder: 'Persoana Unu' } : k < 3 ? { ...x, status: 'Rambursat' } : x));
r = await rpc('console_ticket_import', man, slug, JSON.stringify(again), 'export-2.csv', null);
assert(r.ok && r.added === 0 && r.updated === 3 && r.unchanged === 38, 'importing again updates what changed (a holder, two refunds) and adds nothing');
assert((await one(`select sold from ticket_types t join events e on e.id = t.event_id where e.slug = $1 and t.name = 'Abonament'`, [slug])).sold === 38, 'refunded tickets no longer count as sold');
// one file in two parts is one import
const imp = await rpc('console_ticket_import', man, slug, JSON.stringify([row(50), row(51)]), 'mare.csv', null);
const imp2 = await rpc('console_ticket_import', man, slug, JSON.stringify([row(52)]), 'mare.csv', imp.import);
const info = await rpc('console_ticketing', man, slug);
assert(imp2.import === imp.import && info.imports[0].rows === 3 && info.imports[0].added === 3, 'a file sent in parts is counted as one import');
assert(info.tickets === 42 && info.void === 2 && info.imports.length === 3, 'the edition shows its imported tickets, refunds and import history');
assert((await one(`select count(*)::int n from audit_log where action = 'Import bilete EPS'`)).n === 4, 'every import is in the audit log');
assert((await rpc('console_ticket_import', man, 'berarie-live', JSON.stringify(rows), 'x.csv', null)).error === 'not_external', 'an edition that sells on New Horizon refuses imports');

// ---------------------------------------------------------------- the statement counts refunds
const st = (await rpc('console_statement', man, slug)).statement;
assert(Number(st.refunds) === 240 && st.refunded_tickets === 2 && Number(st.organizer_net) === Number(st.gross) - 240, 'the statement subtracts the refunded tickets');
assert(st.checks.some((c) => c.label.startsWith('Rambursări')), 'and says how many were refunded');

// ---------------------------------------------------------------- the scanner admits EPS barcodes
await db.exec(`insert into event_staff(event_id, staff_id, added_by) select e.id, s.id, 'test' from events e, staff s where e.slug = '${slug}' and s.pin = '202603' on conflict do nothing`);
const mf = await rpc('gate_manifest', gate, slug);
const valid = mf.tickets.find((x) => x.code === '9900000004'), voided = mf.tickets.find((x) => x.code === '9900000002');
assert(mf.ok && valid && !valid.void && voided && voided.void, "the scanner's list carries each barcode and whether it was refunded");
r = await rpc('gate_sync', gate, JSON.stringify([{ id: valid.id, v: valid.v }, { id: voided.id, v: voided.v }]));
assert(r.results[0].result === 'ok' && r.results[1].result === 'void', 'a valid EPS ticket enters; a refunded one is refused');
assert((await rpc('gate_sync', gate, JSON.stringify([{ id: valid.id, v: valid.v }]))).results[0].result === 'already_in', 'and enters once');

// ---------------------------------------------------------------- the demo's past edition
let t0 = Date.now();
r = (await one(`select public._uan_bp2026_seed(0.02) r`)).r;
const secs = ((Date.now() - t0) / 1000).toFixed(1);
assert(r.ok && r.tickets > 2600 && r.orders > 1100, `Beach, Please! 2026 is seeded as EPS left it (at 2% here): ${r.tickets} tickets, ${r.orders} orders (${secs} s)`);
const bp = await one(`select e.ticketing, e.listed, e.kind,
  (select count(*)::int from tickets k where k.event_id = e.id and k.status = 'void') v,
  (select count(*)::int from tickets k where k.event_id = e.id and k.status = 'checked_in') i,
  (select count(*)::int from tickets k where k.event_id = e.id and k.status <> 'void') live,
  (select count(*)::int from event_gates g where g.event_id = e.id) gates,
  (select count(*)::int from tickets k where k.event_id = e.id and k.status = 'checked_in' and k.entry_gate is null) nogate
  from events e where e.slug = 'beach-please-2026'`);
assert(bp.ticketing === 'eps' && !bp.listed && bp.kind === 'Festival' && bp.gates === 12, 'it sells through EPS, is not on the public site, and has 2027\'s site a year earlier');
assert(bp.v >= 3 && bp.v < 40 && bp.i / bp.live > 0.93 && bp.nogate === 0, `refunds (${bp.v}) and entries (${bp.i}, each at a gate) look like a real festival`);
assert((await one(`select count(*)::int n from ticket_types t join events e on e.id = t.event_id where e.slug = 'beach-please-2026' and t.sold > t.capacity`)).n === 0, 'no pass type is oversold');
const fp = await one(`select string_agg(ext_code || holder_name || face_value || status, ',' order by ext_code) s from (select * from tickets k where k.event_id = (select id from events where slug = 'beach-please-2026') order by ext_code limit 50) x`);
r = (await one(`select public._uan_bp2026_seed(0.02) r`)).r;
assert(r.tickets === bp.live + bp.v, 'running the seed again adds nothing');
// the same data in any database: the first tickets' fingerprint is fixed
const crypto = await import('node:crypto');
console.log('  fingerprint of the first 50 tickets:', crypto.createHash('md5').update(fp.s).digest('hex'));
assert((await rpc('console_statement', man, 'beach-please-2026')).ok, "the edition's manager reads its statement");

// ---------------------------------------------------------------- reset-demo, the browser key
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
assert((await one(`select count(*)::int n from ticket_imports`)).n === 0 && (await one(`select count(*)::int n from tickets where ext_code is not null`)).n === 0, 'reset-demo.sql empties imported tickets and the import history');
r = (await one(`select public._uan_bp2026_seed(0.02) r`)).r;
assert(r.tickets > 2600, 'and the seed puts Beach, Please! 2026 back');
for (const f of ['_uan_h(text)', '_uan_bp2026_seed(numeric)']) assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f}`);
assert((await one(`select has_function_privilege('anon', 'public.console_ticket_import(text, text, jsonb, text, uuid)', 'execute') a`)).a, 'the import is called with a staff session through the browser key');

console.log(fails ? `\n${fails} FAILED` : '\nALL EPS CHECKS PASSED');
process.exit(fails ? 1 : 0);
