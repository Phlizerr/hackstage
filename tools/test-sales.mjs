// Local test of migration 019 with PGlite: the recurring timed sale (Closing Party) and the year-long sale stages.
// The waiting room fills before the start, the start draws everyone (simulated and real) into random places, the
// admission pace lets the crowd through in the drain time, the crowd's purchases take the stock down (real fans'
// sales and holds count too), a new drop clears the queue and restores the stock, nothing runs while the demo is off,
// the console never sees a drop event, the price waves and public_sale_plan, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const files = readdirSync(DIR).filter((f) => /^\d{3}_/.test(f)).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of files.filter((x) => x >= '013')) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));

const rpc = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const SLUG = 'closing-party-2027';
const tick = async () => (await one(`select public.demo_drop_tick() as r`)).r;
const ev = () => one(`select id, golive_at, shuffled, next_pos, admit_per_sec from events where slug = $1`, [SLUG]);
const stock = async () => (await db.query(`select t.name, t.capacity - t.sold - t.held as left from ticket_types t join events e on e.id = t.event_id where e.slug = $1 order by t.sort`, [SLUG])).rows;

// ---------------------------------------------------------------- setup, and nothing moves while the demo is off
await one(`select public._showcase_seed()`);
let r = (await one(`select public._demo_drop_setup() as r`)).r;
await one(`select public._demo_drop_setup()`);
assert(r.ok && Number((await one(`select count(*) n from events where slug = $1`, [SLUG])).n) === 1 && Number((await one(`select count(*) n from demo_drops`)).n) === 1, 'the timed-sale event is set up once, even when set up twice');
assert((await rpc('public_home')).some((x) => x.slug === SLUG), 'fans see it on the home page');
const own = (await rpc('staff_login', '999999')).session;
assert(!(await rpc('console_home', own)).events.some((x) => x.slug === SLUG) && (await rpc('console_event', own, SLUG)).error === 'event_not_found', 'the console never sees it, not even the owner (its stock is the simulation\'s)');
assert((await tick()).on === false && (await ev()).shuffled === false && Number((await one(`select count(*) n from queue_entries q join events e on e.id = q.event_id where e.slug = $1`, [SLUG])).n) === 0,
  'while the demo is off, the tick does nothing');
await db.exec(`insert into settings(key, value) values ('demo', 'on') on conflict (key) do update set value = 'on'`);

// ---------------------------------------------------------------- the countdown: the waiting room fills, nothing is drawn
await db.exec(`update demo_drops set period_s = 3600, countdown_s = 3590, crowd = 600, drain_s = 2, cycle_start = null`);
await tick();
let e = await ev();
const inq = async () => Number((await one(`select count(*) n from queue_entries where event_id = $1`, [e.id])).n);
assert(Date.parse(e.golive_at) > Date.now() && !e.shuffled && Number(e.admit_per_sec) === 300, 'a new drop sets the start after the countdown and the pace that lets the crowd through in the drain time');
const n1 = await inq();
assert(n1 > 0 && n1 < 600, `the waiting room starts filling (${n1} of 600)`);
let plan = await rpc('public_sale_plan', SLUG);
assert(plan.ok && plan.drop && plan.in_queue === n1 && plan.waiting === n1 && plan.drop.crowd === 600 && Object.values(plan.drop.stock).every((s) => s.left === s.of), 'public_sale_plan: people waiting and full stock before the start');
await db.query(`insert into queue_entries(event_id, token, pre_golive) values ($1, 'real-fan-token-0001', true)`, [e.id]);
assert((await rpc('queue_status', SLUG, 'real-fan-token-0001')).state === 'pre_golive', 'a real fan waits in the same waiting room');

// ---------------------------------------------------------------- the start: the draw puts everyone in a random place
await db.query(`update events set golive_at = now() - interval '30 seconds' where id = $1`, [e.id]);
await tick();
e = await ev();
const me = await rpc('queue_status', SLUG, 'real-fan-token-0001');
assert(e.shuffled && (await inq()) >= 600, `at the start everyone is drawn (${await inq()} in line)`);
assert(['waiting', 'admitted'].includes(me.state) && me.position >= 1 && me.position <= 601, `the real fan gets a random place among them (${me.position})`);
// the crowd buys as it comes through (a little after admission): after the drain, 80% of each type is gone
await tick();
const after = await stock();
assert(after[0].left === 1000 && after[1].left === 160 && after[2].left === 40, `the crowd took 80% of the stock (${after.map((x) => x.left).join(' / ')})`);
plan = await rpc('public_sale_plan', SLUG);
assert(plan.waiting === 0, 'after the drain nobody is left waiting: late fans get in at once');
// a real fan's hold and sale come out of what is left
const ga = await one(`select t.id from ticket_types t where t.event_id = $1 and t.name = 'Acces General'`, [e.id]);
await db.query(`update ticket_types set held = held + 4 where id = $1`, [ga.id]);
await tick();
assert((await stock())[0].left === 996, 'a real fan\'s hold comes out of the stock the crowd left');
const tt = await one(`select bool_and(held + sold <= capacity) ok from ticket_types where event_id = $1`, [e.id]);
assert(tt.ok, 'the database never oversells (held + sold ≤ capacity throughout)');

// ---------------------------------------------------------------- the next drop: queue cleared, stock whole again (the hold stays)
await db.exec(`update demo_drops set cycle_start = cycle_start - interval '1 hour', countdown_s = 3590`);
await tick();
e = await ev();
assert(!e.shuffled && (await rpc('queue_status', SLUG, 'real-fan-token-0001')).state === 'not_in_queue', 'a new drop clears the last queue');
const fresh = await stock();
assert(fresh[0].left === 4996 && fresh[1].left === 800 && fresh[2].left === 200, `the stock is whole again, less what real fans still hold (${fresh.map((x) => x.left).join(' / ')})`);

// ---------------------------------------------------------------- the year-long sales: waves and stages
const bp = await rpc('public_sale_plan', 'beach-please-2027');
assert(bp.ok && bp.registration && bp.waves.length === 3 && bp.waves[0].label === 'Early bird' && bp.waves[0].until_on === '2026-12-15' && bp.current_wave === 1 && bp.waves[0].types.length === 3,
  'Beach, Please!: three waves across three passes, early bird now, then wave 2 and final');
const sun = await rpc('public_sale_plan', 'sunset-session');
assert(sun.ok && !sun.registration && sun.waves.length === 3 && sun.waves[0].until_sold === 1000, 'Sunset Session: an early bird by tickets sold, then waves by date');
const gaPlus = await one(`select price from ticket_types t join events e on e.id = t.event_id where e.slug = 'beach-please-2027' and t.name = 'General Access Plus'`);
assert(gaPlus.price === 169, 'each pass is priced at the wave that is on now');
assert((await rpc('public_sale_plan', 'nope')).error === 'event_not_found', 'an unknown event has no plan');

// ---------------------------------------------------------------- what the browser key may call
const anon = async (sig) => (await one(`select has_function_privilege('anon', $1, 'execute') x`, [sig])).x;
assert(await anon('public.public_sale_plan(text)') && !(await anon('public.demo_drop_tick()')) && !(await anon('public._demo_drop_setup()')), 'the sale plan is public; the tick and the setup are not');
assert(!(await anon('public._sees_event(public.staff,uuid)')) && !(await anon('public._runs_event(public.staff,uuid)')), 'the access helpers stay closed');
// reset-demo switches the demo off: the drop stops moving
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
assert((await tick()).on === false, 'after reset-demo.sql the timed sale stands still until the demo starts again');
// demo-start.sql runs the setup again: the next tick starts a fresh drop with the whole stock
await db.exec(`insert into settings(key, value) values ('demo', 'on') on conflict (key) do update set value = 'on'`);
await one(`select public._demo_drop_setup()`);
await tick();
const restart = await stock();
assert(restart[0].left === 5000 && restart[1].left === 800 && restart[2].left === 200 && !(await ev()).shuffled,
  `after reset-demo and demo-start the next drop starts fresh with the whole stock (${restart.map((x) => x.left).join(' / ')})`);

console.log(fails ? `\n${fails} FAILED` : '\nALL SALES CHECKS PASSED');
process.exit(fails ? 1 : 0);
