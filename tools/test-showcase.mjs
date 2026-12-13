// Local test of migration 018 with PGlite: editing an event after it was created, publishing with real sale and end
// dates (and as a draft), the event overview, the live board reading real entries per gate, the showcase data set
// (people, the past Halloween night from sale to settlement, plans, credentials, an open approval, the audit history),
// that it can be run again without doubling anything, that it comes back after reset-demo.sql, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const files = readdirSync(DIR).filter((f) => /^\d{3}_/.test(f)).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of files.filter((x) => x >= '013')) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));   // safe to re-run, in order

const rpc = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await rpc('staff_login', pin)).session;
let man = await login('202601'), fin = await login('202602'), gate = await login('202603');

// ---------------------------------------------------------------- editing an event; publishing with dates
let r = await rpc('console_event_update', man, 'sunset-session', { venue: 'NIBIRU Arena, terasa', max_per_person: 9, starts_at: '2027-07-18T16:00:00Z' });
let e = await one(`select venue, max_per_person, starts_at, (select day::text from event_days d where d.event_id = e.id and day_no = 1) d1 from events e where slug = 'sunset-session'`);
assert(r.ok && r.changed && e.venue === 'NIBIRU Arena, terasa' && e.d1 === '2027-07-18', 'the manager edits an event after it was created; its show day moves with the date');
assert(e.max_per_person <= 10, 'the per-person limit stays under the rule');
assert((await one(`select detail from audit_log where action = 'Detalii eveniment modificate' order by id desc limit 1`)).detail.includes('locație:'), 'every edit is in the audit log as before → after');
assert((await rpc('console_event_update', gate, 'sunset-session', { name: 'X' })).error === 'permission_denied', "a scanner can't edit an event");
assert((await rpc('console_event_update', man, 'sunset-session', { ends_at: '2027-07-17T10:00:00Z' })).error === 'bad_dates', 'an end before the start is refused');
r = await rpc('console_publish_event', man, { name: 'Concert de toamnă', venue: 'Sala Mare', starts_at: '2027-09-10T18:00:00Z', ends_at: '2027-09-10T22:00:00Z',
  golive_at: '2027-05-01T09:00:00Z', scale: 'small', ticket_types: [{ name: 'Bilet', price: 30, capacity: 200 }], as_draft: true });
e = await one(`select draft, listed, golive_at, ends_at from events where slug = $1`, [r.slug]);
assert(r.ok && e.draft && !e.listed && new Date(e.golive_at).toISOString() === '2027-05-01T09:00:00.000Z', 'publishing takes a sale start and an end date, and can save a private draft');
assert(!(await rpc('public_home')).some((x) => x.slug === r.slug), 'a draft is not on the public site');
assert((await rpc('console_publish_event', man, { name: 'Alt concert', starts_at: '2027-09-10T18:00:00Z', golive_at: '2027-09-11T18:00:00Z', ticket_types: [{ name: 'B', price: 1, capacity: 1 }] })).error === 'bad_dates',
  'a sale that would start after the event is refused');

// ---------------------------------------------------------------- the showcase
r = (await one(`select public._showcase_seed() as r`)).r;
const r2 = (await one(`select public._showcase_seed() as r`)).r;
assert(r.ok && r.halloween_tickets > 1400 && r.halloween_inside > 1200 && JSON.stringify(r) === JSON.stringify(r2), `the showcase seeds once and adds nothing the second time (${r.people} people, ${r.halloween_tickets} Halloween tickets)`);
assert(Number((await one(`select count(*) n from staff where name like '% %' and name not like '%·%' and active`)).n) >= 20, 'people have full names');
assert((await one(`select name from staff where pin = '202601'`)).name === 'Andreea Marin' && (await login('202601')), 'the demo personas keep their PINs');
man = await login('202601'); fin = await login('202602');
const bia = await login('202605');
const hw = await one(`select id, listed, settled_at, (select count(*) from orders o where o.event_id = e.id) n from events e where slug = 'halloween-nibiru-2026'`);
assert(hw && !hw.listed && hw.settled_at && Number(hw.n) > 600, 'Halloween la NIBIRU: a past event, off the public site, sold and settled');
let st = await rpc('console_statement', fin, 'halloween-nibiru-2026');
assert(st.ok && st.frozen && st.statement.checks.every((c) => c.ok) && st.statement.resale_trades === 41, "its settlement is frozen by finance and every check holds (41 resales at 5% + 3%)");
let ov = await rpc('console_event_overview', man, 'halloween-nibiru-2026');
assert(ov.ok && ov.sales.length >= 40 && ov.sales.reduce((a, x) => a + x.tickets, 0) === ov.totals.sold && ov.recent.length === 8, 'the overview: sales per day add up to the tickets sold; the latest orders');
assert(ov.entries && ov.entries.total === ov.totals.checked_in && ov.entries.by_gate.length === 2, 'the overview shows the night\'s entries per 30 minutes and per gate');
assert((await rpc('console_event_overview', gate, 'sunset-session')).error === 'permission_denied', 'scanners have no overview');
const fo = await rpc('console_event_overview', fin, 'sunset-session');
assert(fo.ok && fo.money && fo.totals.revenue != null, 'finance sees the money on the overview');
let lv = await rpc('console_live', man, 'halloween-nibiru-2026');
assert(lv.ok && lv.mode === 'past' && lv.inside > 1200 && lv.gates.reduce((a, g) => a + g.entries, 0) === lv.inside, 'after the event, the live board reads the real entries per gate');
assert(lv.gates.every((g) => g.series.length === lv.buckets.length), 'every gate has its series over the same intervals');
lv = await rpc('console_live', man, 'beach-please-2027');
assert(lv.ok && lv.mode === 'before' && lv.inside === 0 && lv.gates.length === 12, 'before the festival, the board shows the gates and no entries');
const inbox = await rpc('console_requests', bia);
assert(inbox.inbox.some((x) => x.kind === 'approval' && x.title.includes('VIP')), "an approval waits for Bianca: Andreea's VIP price over the brand's threshold");
const creds = await rpc('console_credentials', bia, 'beach-please-2027');
assert(creds.items.filter((c) => c.status === 'requested').length >= 5 && creds.items.filter((c) => c.status === 'issued').length >= 25, 'accreditations: issued ones and requests waiting');
const draft = await one(`select e.slug, e.draft, (select count(*) from event_steps s where s.event_id = e.id) steps from events e where copied_from = (select id from events where slug = 'beach-please-2027')`);
assert(draft && draft.draft && Number(draft.steps) === 0, "next year's edition is a private draft, without this year's own steps");
const home = await rpc('console_home', man);
assert(home.ok && home.events.some((x) => x.lifecycle === 'settled') && home.events.some((x) => x.draft), "the manager's home has active, draft and past events");
assert(Number((await one(`select count(*) n from audit_log where at < now() - interval '1 day'`)).n) >= 25, 'the audit log has a history');
const sold = await one(`select bool_and(t.sold = (select count(*) from tickets k where k.ticket_type_id = t.id)) ok from ticket_types t`);
assert(sold.ok, 'every ticket type\'s sold count matches its tickets');

// ---------------------------------------------------------------- reset, then the showcase again
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
assert(Number((await one(`select count(*) n from orders`)).n) === 0, 'reset-demo.sql still empties every purchase');
r = (await one(`select public._showcase_seed() as r`)).r;
assert(r.ok && r.halloween_tickets > 1400 && Number((await one(`select count(*) n from audit_log`)).n) >= 25, 'after a reset, the showcase puts the past event and the history back');
st = await rpc('console_statement', await login('202602'), 'halloween-nibiru-2026');
assert(st.ok && st.frozen && st.statement.checks.every((c) => c.ok), 'and the frozen settlement');

// ---------------------------------------------------------------- what the browser key may call
const anonCan = async (fn) => (await one(`select has_function_privilege('anon', p.oid, 'execute') x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1 limit 1`, [fn])).x;
assert(!(await anonCan('_showcase_seed')) && !(await anonCan('_showcase_backdate')) && !(await anonCan('_showcase_person')) && !(await anonCan('_showcase_join')) && !(await anonCan('_day_window')),
  'the showcase and its helpers are closed to the browser key');
assert(await anonCan('console_event_update') && await anonCan('console_event_overview'), 'the two new console functions are open (and check the session)');
assert((await rpc('console_event_overview', 'nope', 'sunset-session')).error === 'not_logged_in' && (await rpc('console_event_update', 'nope', 'sunset-session', {})).error === 'not_logged_in', 'and refuse without a session');

console.log(fails ? `\n${fails} FAILED` : '\nALL SHOWCASE CHECKS PASSED');
process.exit(fails ? 1 : 0);
