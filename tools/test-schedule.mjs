// Local test of migration 020 with PGlite: when each ticket type goes on sale. A type planned for later is not shown to
// fans and cannot be held before its time; the organizer plans the time when adding or changing a type (who may, which
// dates, a type that already sold cannot be moved later); the console gets each type's time and the sale's stages; the
// home page's "de la" price counts the passes on sale now; and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const files = readdirSync(DIR).filter((f) => /^\d{3}_/.test(f)).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of files.filter((x) => x >= '013')) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));   // safe to run twice, in order

const rpc = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const SLUG = 'berarie-live';
const own = (await rpc('staff_login', '999999')).session;
const fin = (await rpc('staff_login', '202602')).session;
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const pub = () => rpc('public_event', SLUG);
const types0 = (await pub()).types;

// ---------------------------------------------------------------- nothing planned: every type is on sale with the event
assert(Number((await one(`select count(*) n from ticket_types where sale_starts_at is not null`)).n) === 0 && types0.length > 0 && (await pub()).next_sale_at === null,
  'no type has a planned time yet: the event page shows every type, nothing is coming');
let ce = await rpc('console_event', own, SLUG);
assert(ce.ok && ce.types.every((t) => t.live === true && t.sale_starts_at === null) && ce.stages && Array.isArray(ce.stages.waves) && 'resale_until' in ce.event && 'announced_at' in ce.event,
  'the console gets each type\'s on-sale time, the sale\'s stages and the resale end');

// ---------------------------------------------------------------- a new type planned for later
const later = inHours(30);
let r = await rpc('console_type_add', own, SLUG, { name: 'Masă VIP', description: 'Masă pentru 4, lângă scenă', price: 5, capacity: 20, sale_starts_at: later });
assert(r.ok && r.id, 'the organizer adds a ticket type that goes on sale later');
const vip = r.id;
let p = await pub();
assert(!p.types.some((t) => t.id === vip) && p.types.length === types0.length && Date.parse(p.next_sale_at) === Date.parse(later),
  'fans don\'t see it before its time; the page knows when the next type goes on sale');
ce = await rpc('console_event', own, SLUG);
const cv = ce.types.find((t) => t.id === vip);
assert(cv && cv.live === false && Date.parse(cv.sale_starts_at) === Date.parse(later), 'the console shows it, marked as not on sale yet, with its time');
assert((await rpc('public_home')).find((x) => x.slug === SLUG).min_price !== 5, 'the home page\'s "de la" price counts only the passes on sale now');
const aud = await one(`select detail from audit_log where action = 'Tip de bilet adăugat' order by id desc limit 1`);
assert(aud && /în vânzare de pe \d\d\.\d\d\.\d{4} \d\d:\d\d/.test(aud.detail), 'the audit line says when it goes on sale');

// ---------------------------------------------------------------- a fan cannot hold it before its time
const ev = await one(`select id from events where slug = $1`, [SLUG]);
await db.query(`insert into queue_entries(event_id, token, position, pre_golive) values ($1, 'fan-a', 1, false)`, [ev.id]);
r = await rpc('reserve', SLUG, 'fan-a', vip, 1);
assert(r.error === 'not_on_sale_yet' && Date.parse(r.at) === Date.parse(later), 'an admitted fan who asks for it directly is refused: not on sale yet');
assert(Number((await one(`select held from ticket_types where id = $1`, [vip])).held) === 0, 'nothing was taken out of its stock');
r = await rpc('reserve', SLUG, 'fan-a', types0[0].id, 1);
assert(r.ok, 'the types on sale still sell as before');
await rpc('release_hold', 'fan-a', r.hold_id);

// ---------------------------------------------------------------- changing the time
r = await rpc('console_type_update', own, vip, { sale_starts_at: '' });
p = await pub();
assert(r.ok && p.types.some((t) => t.id === vip) && p.next_sale_at === null, 'clearing the time puts it on sale at once, on the event page');
r = await rpc('reserve', SLUG, 'fan-a', vip, 1);
assert(r.ok, 'and fans can buy it');
await rpc('release_hold', 'fan-a', r.hold_id);
r = await rpc('console_type_update', own, vip, { sale_starts_at: inHours(-2) });
assert(r.ok && (await pub()).types.some((t) => t.id === vip), 'a time in the past means on sale now');
await rpc('console_type_update', own, vip, { sale_starts_at: inHours(5) });
assert(!(await pub()).types.some((t) => t.id === vip), 'it can be moved to later while nothing of it has sold');
const aud2 = await one(`select detail from audit_log where action = 'Tip de bilet modificat' order by id desc limit 1`);
assert(aud2 && /în vânzare: .* → \d\d\.\d\d\.\d{4}/.test(aud2.detail), 'the audit line shows the time before and after');
r = await rpc('console_type_update', own, vip, { name: 'Masă VIP la scenă' });
assert(r.ok && (await rpc('console_event', own, SLUG)).types.find((t) => t.id === vip).sale_starts_at !== null, 'a change without the field keeps the planned time');

// a type that has sold cannot be hidden again
await db.query(`update ticket_types set sold = sold + 1 where id = $1`, [types0[0].id]);
r = await rpc('console_type_update', own, types0[0].id, { sale_starts_at: inHours(10) });
assert(r.error === 'already_selling', 'a type that has already sold cannot be moved to later');
assert((await rpc('console_type_update', own, types0[0].id, { sale_starts_at: inHours(-1) })).ok, 'but its time can be set in the past (no change for fans)');
await db.query(`update ticket_types set sold = sold - 1, sale_starts_at = null where id = $1`, [types0[0].id]);

// dates and rights
assert((await rpc('console_type_update', own, vip, { sale_starts_at: '2027-08-01T10:00:00+03:00' })).error === 'bad_dates', 'not after the event');
assert((await rpc('console_type_add', own, SLUG, { name: 'Târziu', price: 10, capacity: 5, sale_starts_at: '2028-01-01T10:00:00+02:00' })).error === 'bad_dates', 'a new type cannot go on sale after the event either');
assert((await rpc('console_type_update', own, vip, { sale_starts_at: 'mâine' })).error === 'bad_request', 'a time that is not a time is refused');
assert((await rpc('console_type_update', fin, vip, { sale_starts_at: '' })).error === 'permission_denied', 'finance cannot change it (only whoever runs the event)');
assert((await rpc('console_type_update', 'nope', vip, { sale_starts_at: '' })).error === 'not_logged_in', 'nobody without a session');

// ---------------------------------------------------------------- every pass planned for later: the page has a date, not "sold out"
for (const t of types0) await rpc('console_type_update', own, t.id, { sale_starts_at: inHours(48) });
p = await pub();
assert(p.types.filter((t) => !t.addon).length === 0 && Date.parse(p.next_sale_at) === +(await one(`select min(sale_starts_at) at from ticket_types where event_id = $1`, [ev.id])).at,
  'with every pass planned for later, the page gets the first time instead of an empty list');
assert((await rpc('public_home')).find((x) => x.slug === SLUG).available > 0, 'and the home page does not show it as sold out');
for (const t of types0) await rpc('console_type_update', own, t.id, { sale_starts_at: '' });

// ---------------------------------------------------------------- the sale's stages: the console sees every pass, fans only those on sale
await db.exec(`insert into settings(key, value) values ('demo', 'on') on conflict (key) do update set value = 'on'`);
await one(`select public._demo_drop_setup()`);   // Sunset gets its waves
const sunTypes = (await rpc('console_event', own, 'sunset-session')).types.filter((t) => !t.addon && t.waves.length);
const before = (await rpc('public_sale_plan', 'sunset-session')).waves[0].types.length;
await db.query(`update ticket_types set sale_starts_at = now() + interval '1 day' where id = $1`, [sunTypes[sunTypes.length - 1].id]);
const after = (await rpc('public_sale_plan', 'sunset-session')).waves[0].types.length;
const cons = (await rpc('console_event', own, 'sunset-session')).stages.waves[0].types.length;
assert(after === before - 1 && cons === before, `the public plan leaves out a pass planned for later, the console keeps it (${before} → ${after}, console ${cons})`);
await db.query(`update ticket_types set sale_starts_at = null where id = $1`, [sunTypes[sunTypes.length - 1].id]);

// ---------------------------------------------------------------- what the browser key may call
const anon = async (sig) => (await one(`select has_function_privilege('anon', $1, 'execute') x`, [sig])).x;
assert(!(await anon('public._on_sale(timestamptz)')) && !(await anon('public._sale_waves(uuid,boolean)')), 'the new helpers are closed to the browser key');
assert(await anon('public.public_event(text)') && await anon('public.console_type_update(text,uuid,jsonb)') && await anon('public.console_type_add(text,text,jsonb)') && await anon('public.console_event(text,text)'),
  'the page and the console functions stay callable (with a session)');
assert(!(await anon('public.reserve(text,text,uuid,integer)')), 'holds still only go through the front door');

// reset-demo keeps the planned times (they belong to the ticket types)
await rpc('console_type_update', own, vip, { sale_starts_at: inHours(7) });
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
assert((await one(`select sale_starts_at from ticket_types where id = $1`, [vip])).sale_starts_at !== null, 'reset-demo.sql keeps the planned times');

console.log(fails ? `\n${fails} FAILED` : '\nALL SCHEDULE CHECKS PASSED');
process.exit(fails ? 1 : 0);
