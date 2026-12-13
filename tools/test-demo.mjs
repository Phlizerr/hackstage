// Local test of the demo market (migration 009) with PGlite: seed, hundreds of market moves, real fans answered,
// every market rule still holding, then a clean removal that leaves real fans' data alone.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of ['001_core.sql', '002_functions.sql', '003_seed.sql', '004_new_horizon.sql', '005_fees_and_resale_cutoff.sql', '006_bot_protection.sql',
  '007_accounts_registration.sql', '008_resale_order_book.sql', '009_demo_market.sql', '010_organizer_workspace.sql', '011_assistant_actions.sql', '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql']) {
  await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));
}
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Owner', 'owner', '999999'), ('Finanțe', 'finance', '888888');`);

const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const val = async (sql, args = []) => Object.values(await one(sql, args))[0];
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok -', m); };

// a real fan with two Sunset Session tickets, bought before the demo starts
const REAL = 'real-fan-token-000000000001';
await db.exec(`
  with t as (select tt.* from public.ticket_types tt join public.events e on e.id = tt.event_id where e.slug = 'sunset-session' and tt.sort = 0),
  o as (insert into public.orders(event_id, token, buyer_name, total, card_last4) select event_id, '${REAL}', 'Real Fan', price * 2, '4242' from t returning id, event_id)
  insert into public.tickets(serial, event_id, order_id, ticket_type_id, face_value, holder_name, owner_token, seed)
  select 'NH-REAL000' || g, o.event_id, o.id, t.id, t.price, 'Real Fan', '${REAL}', 'seed' || g from o, t, generate_series(1, 2) g;
  update public.ticket_types tt set sold = sold + 2 from public.events e where e.id = tt.event_id and e.slug = 'sunset-session' and tt.sort = 0;`);

// ---------------------------------------------------------------- every rule the market must keep
async function invariants(label) {
  const bad = [];
  const n = async (what, sql) => { const x = Number(await val(sql)); if (x) bad.push(`${what}: ${x}`); };
  await n('sold counter ≠ tickets', `select count(*) from public.ticket_types t where t.sold <> (select count(*) from public.tickets k where k.ticket_type_id = t.id)`);
  await n('oversold', `select count(*) from public.ticket_types where sold + held > capacity`);
  await n('duplicate serials', `select count(*) - count(distinct serial) from public.tickets`);
  await n('listing above cap / below 1', `select count(*) from public.resale_listings l where l.status = 'open' and (l.price > public._resale_cap(l.ticket_type_id) or l.price < 1)`);
  await n('order above cap', `select count(*) from public.resale_orders o where o.status = 'open' and o.max_price > public._resale_cap(o.ticket_type_id)`);
  await n('open listing on a ticket not marked listed', `select count(*) from public.resale_listings l join public.tickets k on k.id = l.ticket_id where l.status = 'open' and k.status <> 'listed'`);
  await n('listed ticket without one open listing', `select count(*) from public.tickets k where k.status = 'listed' and (select count(*) from public.resale_listings l where l.ticket_id = k.id and l.status = 'open') <> 1`);
  await n('crossed book (a waiting order ≥ the cheapest listing)', `select count(*) from public.ticket_types t
     where (select max(max_price) from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open')
        >= (select min(price) from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open')`);
  await n('fan over the per-person limit', `select count(*) from (
     select e.id, x.tok, e.max_per_person,
       (select count(*) from public.tickets k where k.event_id = e.id and k.owner_token = x.tok)
       + (select coalesce(sum(qty - filled), 0) from public.resale_orders o where o.event_id = e.id and o.status = 'open' and o.buyer_token = x.tok) as held
     from public.events e cross join lateral (select distinct owner_token as tok from public.tickets k where k.event_id = e.id
                                              union select distinct buyer_token from public.resale_orders o where o.event_id = e.id) x) y
     where held > max_per_person`);
  await n('fees wrong on a sale', `select count(*) from public.resale_listings l join public.events e on e.id = l.event_id where l.status = 'sold'
     and (l.fee_org <> round(l.final_price * e.fee_org_pct / 100.0, 2) or l.fee_platform <> round(l.final_price * e.fee_platform_pct / 100.0, 2)
          or l.seller_payout <> l.final_price - l.fee_org - l.fee_platform)`);
  await n('Beach, Please! demo ticket without account', `select count(*) from public.tickets k join public.events e on e.id = k.event_id
     where e.slug = 'beach-please-2027' and k.owner_token like 'demo-fan-%' and k.account_id is null`);
  assert(!bad.length, `${label}: every market rule holds${bad.length ? ' · ' + bad.join(' · ') : ''}`);
}

// ---------------------------------------------------------------- 1. seed
let t0 = Date.now();
const seed = (await one(`select public.demo_seed() as r`)).r;
const seedMs = Date.now() - t0;
assert(seed.ok && seed.seeded && seed.tickets > 5000 && seed.trades > 50, `seed: ${seed.orders} orders, ${seed.tickets} tickets, ${seed.trades} resale sales, ${seed.open_listings} listings and ${seed.open_orders} buy orders open (${(seedMs / 1000).toFixed(1)} s)`);
const again = (await one(`select public.demo_seed() as r`)).r;
assert(again.ok && again.seeded === false, 'running the seed twice adds nothing');
await invariants('after seed');
const so = await one(`select t.sold, t.capacity from public.ticket_types t join public.events e on e.id = t.event_id where e.slug = 'stand-up-the-fool'`);
assert(so.sold === so.capacity, `stand-up sold out (${so.sold}/${so.capacity}): resale is the only way in`);
const bp = await one(`select count(*) filter (where status = 'invited') as inv, count(*) filter (where status = 'registered' and risk >= 60) as flagged,
  count(*) filter (where status = 'registered' and risk < 60) as waiting, (select invite_budget from public.events where slug = 'beach-please-2027') as budget
  from public.event_registrations r join public.events e on e.id = r.event_id where e.slug = 'beach-please-2027'`);
assert(Number(bp.inv) > 1000 && Number(bp.inv) < Number(bp.budget) / 5, `Beach, Please! draw: ${bp.inv} demo fans invited (budget ${bp.budget}, so real people are still invited), ${bp.flagged} flagged, ${bp.waiting} waiting`);
const types = await db.query(`select e.slug, t.name, count(l.*) filter (where l.status = 'open') as open_l,
    (select count(*) from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open') as open_o,
    (select min(price) from public.resale_listings l2 where l2.ticket_type_id = t.id and l2.status = 'open') as ask,
    (select max(max_price) from public.resale_orders o2 where o2.ticket_type_id = t.id and o2.status = 'open') as bid,
    public._resale_ref(t.id) as ref, public._resale_cap(t.id) as cap
  from public.ticket_types t join public.events e on e.id = t.event_id left join public.resale_listings l on l.ticket_type_id = t.id
  where not e.is_loadtest group by e.slug, t.id, t.name, t.sort order by e.slug, t.sort`);
console.log(types.rows.map((r) => `   ${r.slug.padEnd(24)} ${r.name.padEnd(26)} listings ${String(r.open_l).padStart(2)} · orders ${String(r.open_o).padStart(2)} · bid ${String(r.bid ?? '–').padStart(3)} / ask ${String(r.ask ?? '–').padStart(3)} · official ${r.ref} · cap ${r.cap}`).join('\n'));
assert(types.rows.every((r) => Number(r.open_l) >= 2 || r.slug === 'test-incarcare'), 'every category has at least 2 tickets for sale');

// ---------------------------------------------------------------- 2. the site can see the demo; browsers cannot drive it
await db.exec('set role anon');
const info = (await one(`select public.demo_info() as r`)).r;
let denied = false;
try { await db.query(`select public.demo_tick(true)`); } catch { denied = true; }
let denied2 = false;
try { await db.query(`select public.demo_clear()`); } catch { denied2 = true; }
await db.exec('reset role');
assert(info.on === true, 'demo_info tells the site the demo is on');
assert(denied && denied2, 'the browser key cannot run demo_tick or demo_clear');

// ---------------------------------------------------------------- 3. the market keeps moving
const before = Number(await val(`select count(*) from public.resale_listings where status = 'sold'`));
const acts = {}; let errors = 0;
t0 = Date.now();
for (let i = 0; i < 400; i++) {
  const r = (await one(`select public.demo_tick(true) as r`)).r;
  if (!r.ok) { errors++; if (errors < 4) console.log('   tick error:', r.error); }
  for (const d of r.did || []) if (d.act) acts[d.act] = (acts[d.act] || 0) + 1;
}
const after = Number(await val(`select count(*) from public.resale_listings where status = 'sold'`));
assert(errors === 0, `400 market moves without an error (${((Date.now() - t0) / 400).toFixed(0)} ms each): ${Object.entries(acts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
assert(after - before > 40, `the moves made ${after - before} more fan-to-fan sales`);
await invariants('after 400 moves');
const st = (await one(`select public.demo_tick() as r`)).r;
assert(st.ok, 'an ordinary tick (with the day/night rhythm) runs');

// ---------------------------------------------------------------- 4. real fans get answered
const tk = await one(`select id from public.tickets where owner_token = '${REAL}' order by serial limit 1`);
let r = (await one(`select public.resale_offer($1, $2, 33) as r`, [REAL, tk.id])).r;
assert(r.ok && r.sold === false, `a real fan lists a Sunset Session ticket at 33 € (official 29 €)`);
// the demo has been on for an hour: what real fans did in that hour gets answered
await db.query(`update public.settings set value = (now() - interval '1 hour')::text where key = 'demo_since'`);
const answer = () => one(`select public._demo_answer((select value::timestamptz from public.settings where key = 'demo_since')) as r`);
r = (await answer()).r;
let l = await one(`select status from public.resale_listings where ticket_id = $1 order by created_at desc limit 1`, [tk.id]);
assert(l.status === 'open', 'right after listing, it waits (nobody answers in the first minute)');
await db.query(`update public.resale_listings set listed_at = now() - interval '10 minutes' where ticket_id = $1 and status = 'open'`, [tk.id]);
r = (await answer()).r;
l = await one(`select status, final_price, seller_payout, winner_token from public.resale_listings where ticket_id = $1 order by created_at desc limit 1`, [tk.id]);
assert(l.status === 'sold' && l.winner_token.startsWith('demo-fan-') && Number(l.final_price) === 33, `minutes later a simulated fan buys it at 33 €; the real seller gets ${l.seller_payout} €`);
const owner = await one(`select owner_token, version from public.tickets where id = $1`, [tk.id]);
assert(owner.owner_token.startsWith('demo-fan-') && owner.version === 2, 'the ticket is reissued (v2) to the simulated buyer');

const sunGa = await one(`select t.id, public._resale_ref(t.id) as ref from public.ticket_types t join public.events e on e.id = t.event_id where e.slug = 'sunset-session' and t.sort = 0`);
const ev = await one(`select id from public.events where slug = 'sunset-session'`);
const ins = (max, ago) => db.query(`insert into public.resale_orders(event_id, ticket_type_id, buyer_token, buyer_name, max_price, qty, card_last4, ends_at, created_at)
  values ($1, $2, $3, 'Real Fan', $4, 1, '4242', now() + interval '30 days', now() - $5::interval) returning id`, [ev.id, sunGa.id, REAL, max, ago])
  .then(async (x) => { await db.query(`select public._resale_match_order($1)`, [x.rows[0].id]); return x; });   // like a real order: takes what it can at once
const lowOrder = (await ins(Math.floor(sunGa.ref * 0.5), '20 minutes')).rows[0].id;
const goodOrder = (await ins(sunGa.ref, '20 minutes')).rows[0].id;
r = (await answer()).r;
const g1 = await one(`select status, filled from public.resale_orders where id = $1`, [goodOrder]);
const g2 = await one(`select status from public.resale_orders where id = $1`, [lowOrder]);
assert(g1.status === 'filled', `a real buy order at the official price (${sunGa.ref} €) is filled by a simulated seller`);
assert(g2.status === 'open', `a real order at half price keeps waiting: nobody sells that cheap`);
const mine = await one(`select count(*) as n, max(version) as v, max(holder_name) as h from public.tickets where owner_token = '${REAL}'`);
assert(Number(mine.n) === 2 && mine.h === 'Real Fan', `the real fan now holds 2 tickets, the new one in their name (v${mine.v})`);
await invariants('after answering real fans');

// ---------------------------------------------------------------- 5. the console sees it and can pause it
const ses = (await one(`select public.staff_login('999999') as r`)).r.session;
const fin = (await one(`select public.staff_login('888888') as r`)).r.session;
let c = (await one(`select public.console_demo($1, null) as r`, [ses])).r;
assert(c.ok && c.seeded && c.on && c.fans > 1000 && c.with_real_fans >= 2, `console: ${c.fans} simulated fans, ${c.tickets} tickets, ${c.trades_24h} sales in 24 h, ${c.with_real_fans} with real fans`);
c = (await one(`select public.console_demo($1, false) as r`, [fin])).r;
assert(c.error === 'permission_denied', 'Finance cannot switch the demo');
c = (await one(`select public.console_demo($1, false) as r`, [ses])).r;
r = (await one(`select public.demo_tick(true) as r`)).r;
assert(c.on === false && r.on === false, 'the owner pauses it: ticks do nothing');
const audit = await one(`select count(*) as n from public.audit_log where action like '%demo%'`);
assert(Number(audit.n) === 2, 'pausing and the refused attempt are both in the audit log');
await one(`select public.console_demo($1, true) as r`, [ses]);

// ---------------------------------------------------------------- 6. removal
const realOrders = Number(await val(`select count(*) from public.resale_orders where buyer_token = '${REAL}'`));
const clear = (await one(`select public.demo_clear() as r`)).r;
const left = await one(`select
  (select count(*) from public.tickets where owner_token like 'demo-fan-%') as tickets,
  (select count(*) from public.orders where token like 'demo-fan-%') as orders,
  (select count(*) from public.resale_listings where seller_token like 'demo-fan-%') as listings,
  (select count(*) from public.resale_orders where buyer_token like 'demo-fan-%') as buy_orders,
  (select count(*) from public.accounts where email_canon like '%@demo.example') as accounts,
  (select count(*) from public.event_registrations) as registrations,
  (select count(*) from public.settings where key like 'demo%') as settings`);
assert(Object.values(left).every((x) => Number(x) === 0), `demo_clear removes it all (${clear.tickets} tickets, ${clear.orders} orders, ${clear.accounts} accounts)`);
const realLeft = await one(`select (select count(*) from public.tickets where owner_token = '${REAL}') as t,
  (select count(*) from public.resale_orders where buyer_token = '${REAL}') as o, (select count(*) from public.orders where token = '${REAL}') as p`);
assert(Number(realLeft.t) === 2 && Number(realLeft.o) === realOrders && Number(realLeft.p) === 1,
  "the real fan keeps the ticket they bought, their buy orders and their order (the sale to a simulated fan goes with it)");
await invariants('after removal');
assert((await one(`select public.demo_info() as r`)).r.on === false, 'the site sees the demo as off');
