// Local test of the database layer with PGlite (Postgres in WASM).
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of ['001_core.sql', '002_functions.sql', '003_seed.sql', '004_new_horizon.sql', '005_fees_and_resale_cutoff.sql', '006_bot_protection.sql', '007_accounts_registration.sql', '008_resale_order_book.sql', '009_demo_market.sql', '010_organizer_workspace.sql', '011_assistant_actions.sql', '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql']) {
  await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));
}
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Owner', 'owner', '999999');
               insert into public.settings(key, value) values ('loadtest_key', 'testkey');`);

const rpc = async (fn, ...args) => {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ');
  const r = await db.query(`select public.${fn}(${ph}) as r`, args);
  return r.rows[0].r;
};
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok -', m); };
const pow = (token, d) => { for (let n = 0; ; n++) { const h = createHash('sha256').update(`${token}:${n}`).digest('hex'); if (h.startsWith('0'.repeat(d))) return String(n); } };
const tok = () => createHash('sha256').update(Math.random() + '').digest('hex').slice(0, 32);

// --- queue + bot check
const ev = await rpc('public_event', 'sunset-session');
assert(ev.ok && ev.types.length === 3, 'public_event returns 3 ticket types');
const A = tok();
let r = await rpc('queue_join', 'sunset-session', A, 'wrong');
assert(r.error === 'bot_check_failed', 'bad proof of work is blocked');
r = await rpc('queue_join', 'sunset-session', A, pow(A, 4));
assert(r.state === 'admitted', 'valid fan gets admitted (burst)');
const ga = ev.types.find(t => t.name === 'Acces General').id;
r = await rpc('reserve', 'sunset-session', tok(), ga, 1);
assert(r.error === 'not_admitted', 'reserve without queue is refused');
r = await rpc('reserve', 'sunset-session', A, ga, 5);
assert(r.error === 'qty_limit', 'max 4 per person');
r = await rpc('reserve', 'sunset-session', A, ga, 2);
assert(r.ok, 'hold 2 tickets');
let c = await rpc('checkout', A, r.hold_id, 'Ana Pop', 'ana@test.ro', '4000 0000 0000 0002');
assert(c.error === 'card_declined', 'declined test card');
c = await rpc('checkout', A, r.hold_id, 'Ana Pop', 'ana@test.ro', '4242 4242 4242 4242', '31.02.2001');
assert(c.error === 'dob_invalid', 'invalid date of birth refused');
c = await rpc('checkout', A, r.hold_id, 'Ana Pop', 'ana@test.ro', '4242 4242 4242 4242', '2001-05-14');
assert(c.ok && c.qty === 2, 'checkout issues 2 tickets');
r = await rpc('reserve', 'sunset-session', A, ga, 3);
assert(r.error === 'limit_reached', 'cannot exceed 4 per person across orders');
let w = await rpc('my_tickets', A);
assert(w.tickets.length === 2, 'wallet shows 2 tickets');
assert(w.tickets.filter((t) => t.dob === '2001-05-14').length === 1 && w.tickets.every((t) => t.serial.startsWith('NH-')), 'nominal ticket carries the date of birth (buyer only)');

// --- resale order book (008)
const bookType = async (slug, name, token = null, session = null) => (await rpc('resale_book', slug, token, session)).types.find((x) => x.name === name);
const t1 = w.tickets[0], t2 = w.tickets[1];
let gb = await bookType('sunset-session', 'Acces General');
assert(gb.official === 29 && gb.cap === 43, 'resale cap is 1.5× the official price of the category (29 € → 43 €)');
r = await rpc('resale_offer', A, t1.id, 44);
assert(r.error === 'price_out_of_range' && r.cap === 43, 'a listing above the cap is refused');
r = await rpc('resale_offer', A, t1.id, 40);
assert(r.ok && !r.sold, 'listing at 40 € accepted; no buyer yet, so it waits');
const lid = r.listing_id;
assert((await rpc('my_tickets', A)).tickets.find((x) => x.id === t1.id).status === 'listed', 'a listed ticket is blocked in the wallet');
const B = tok();
r = await rpc('fd_resale_order', 'sunset-session', ga, 44, 1, 'Bogdan', null, '4242424242424242', false, B, null, '81.10.0.1', 'ok');
assert(r.error === 'price_out_of_range', 'a buy order above the cap is refused');
r = await rpc('fd_resale_order', 'sunset-session', ga, 35, 1, 'Bogdan', null, '4000000000000002', false, B, null, '81.10.0.1', 'ok');
assert(r.error === 'card_declined', 'a buy order with a declined card is refused');
const C = tok();
r = await rpc('fd_resale_order', 'sunset-session', ga, 35, 1, 'Cristi', '1995-06-07', '4242424242424242', false, C, null, '81.10.0.2', 'ok');
assert(r.ok && r.filled === 0 && r.status === 'open', 'a buy order under the cheapest listing waits in the book');
gb = await bookType('sunset-session', 'Acces General');
assert(gb.cheapest === 40 && gb.best_bid === 35 && gb.waiting === 1 && gb.ladder[0].price === 40, 'the market shows the cheapest listing (40 €) and a buyer waiting at 35 €');
r = await rpc('resale_reprice', A, lid, 30);
assert(r.ok && r.sold && r.price === 35, 'repriced to 30 €, the listing meets the waiting order and sells at the waiting price (35 €)');
const wc = await rpc('my_tickets', C);
assert(wc.tickets.length === 1 && wc.tickets[0].version === 2 && wc.tickets[0].holder === 'Cristi' && wc.tickets[0].dob === '1995-06-07',
  "the ticket is reissued to the buyer: version 2, the buyer's name and date of birth");
assert(wc.orders.length === 1 && wc.orders[0].status === 'filled', "the buyer's order shows as filled");
const wa = await rpc('my_tickets', A);
assert(wa.tickets.length === 1 && wa.sold.length === 1 && wa.sold[0].final_price === 35 && wa.sold[0].fee_org === 1.75
  && wa.sold[0].fee_platform === 1.05 && wa.sold[0].seller_payout === 32.2, 'seller receives 32,20 € (35 − 1,75 organizer 5% − 1,05 platform 3%)');
gb = await bookType('sunset-session', 'Acces General');
assert(gb.last[0] === 35 && gb.listed === 0 && gb.waiting === 0, 'the sale appears in the latest prices and leaves the book');
r = await rpc('resale_offer', A, t2.id, 25);
r = await rpc('resale_withdraw', A, r.listing_id);
assert(r.ok && (await rpc('my_tickets', A)).tickets[0].status === 'valid', 'a withdrawn listing gives the ticket back, QR unblocked');

// --- console roles
const fin = await rpc('staff_login', '202602');
r = await rpc('console_update_price', fin.session, ga, 99);
assert(r.error === 'permission_denied', 'Finance cannot change price');
const man = await rpc('staff_login', '202601');
r = await rpc('console_update_price', man.session, ga, 159);
assert(r.ok, 'Manager can change price');
const au = await rpc('console_audit', man.session);
assert(au.rows.some(x => x.outcome === 'denied'), 'audit log records the denial');
r = await rpc('console_invite', man.session, 'Radu', 'gate');
assert(r.ok && r.pin.length === 6, 'Manager invites gate staff');
r = await rpc('console_publish_event', man.session, { name: 'Test Agent Party', venue: 'Costinești', starts_at: '2027-08-01T20:00:00+03:00', golive_in_seconds: 0, ticket_types: [{ name: 'GA', price: 79, capacity: 50 }] });
assert(r.ok && r.slug.startsWith('test-agent-party-'), 'publish event from draft');
const ov = await rpc('console_overview', man.session);
assert(ov.events.length === 6 && !ov.events.some((e) => e.is_loadtest), 'the manager\'s overview lists the 6 events they work on (not the internal load-test event)');
const ovOwner = await rpc('console_overview', (await rpc('staff_login', '999999')).session);
assert(ovOwner.events.length === 7, 'the owner\'s overview lists all 7 events');

// --- gate
const gate = await rpc('staff_login', '202603');
const mf = await rpc('gate_manifest', gate.session, 'sunset-session');
assert(mf.tickets.length === 2, 'manifest has 2 tickets');
const ct = mf.tickets.find(t => t.holder === 'Cristi');
r = await rpc('gate_sync', gate.session, [{ id: ct.id, v: 1 }, { id: ct.id, v: 2 }, { id: ct.id, v: 2 }]);
assert(r.results.map(x => x.result).join() === 'stale_version,ok,already_in', 'gate: old version refused, first scan ok, second = already inside');
r = await rpc('gate_manifest', fin.session, 'sunset-session');
assert(r.error === 'permission_denied', 'Finance cannot open gate scanner');

// --- concurrency / oversell guard: fill small event
const pub = await rpc('console_publish_event', man.session, { name: 'Tiny', ticket_types: [{ name: 'GA', price: 10, capacity: 5 }] });
const tiny = await rpc('public_event', pub.slug);
const tinyType = tiny.types[0].id;
let okHolds = 0;
for (let i = 0; i < 12; i++) {
  const t = tok();
  await rpc('queue_join', pub.slug, t, pow(t, 4));
  const rr = await rpc('reserve', pub.slug, t, tinyType, 1);
  if (rr.ok) okHolds++;
}
const aud = await rpc('inventory_audit', pub.slug);
assert(okHolds === 5 && aud.types[0].oversold === 0, `only 5 of 12 got holds (got ${okHolds}); oversold = 0`);
let threw = false;
try { await db.exec(`update public.ticket_types set held = held + 1 where id = '${tinyType}'`); } catch { threw = true; }
assert(threw, 'database constraint rejects any write that would oversell');

// --- New Horizon seed (004): euro prices, Beach, Please! pass structure, resale fee split on a 179 € pass
const home = await rpc('public_home');
const seeded = ['beach-please-2027', 'sunset-session', 'berarie-live', 'stand-up-the-fool', 'silent-disco-promenada'];
assert(seeded.every((sl) => home.some((e) => e.slug === sl && e.accent && e.kind)) && !home.some((e) => e.slug === 'test-incarcare'), 'home lists the 5 seeded events with cover data, not the load-test event');
assert(home.find((e) => e.slug === 'beach-please-2027').min_price === 179, 'headline price ignores add-ons (camping)');
const bp = await rpc('public_event', 'beach-please-2027');
assert(bp.ok && bp.types.length === 7 && bp.types[0].price === 179 && bp.types[6].addon && bp.event.ends_at, 'Beach, Please! has 6 passes from 179 € plus camping as an add-on');
const F = tok(); await rpc('queue_join', 'beach-please-2027', F, pow(F, 4));
const hf = await rpc('reserve', 'beach-please-2027', F, bp.types[0].id, 1);
const cf = await rpc('checkout', F, hf.hold_id, 'Dana Radu', null, '4242424242424242');
assert(cf.ok && cf.total === 179, 'checkout without date of birth still works (load test path)');
const ft = (await rpc('my_tickets', F)).tickets[0];
const bpGA = await bookType('beach-please-2027', 'General Access');
assert(bpGA.official === 179 && bpGA.cap === 268, 'Beach, Please! General Access: official 179 €, resale cap 268 €');
const fl = await rpc('resale_offer', F, ft.id, 220);
assert(fl.ok && !fl.sold, 'a 179 € pass listed at 220 € (above face value, under the cap)');
const G2 = tok();
let fb = await rpc('fd_resale_order', 'beach-please-2027', bp.types[0].id, 220, 1, 'Gelu', null, '4242424242424242', true, G2, null, '81.20.0.1', 'ok');
assert(fb.error === 'account_required', 'buying resale at a big event needs a verified account (no invitation needed)');
const gSt = await rpc('fd_email_start', 'gelu.buyer@example.ro', G2, '81.20.0.1', 'ok');
const gV = await rpc('fd_email_verify', 'gelu.buyer@example.ro', gSt.code, G2, '81.20.0.1');
fb = await rpc('fd_resale_order', 'beach-please-2027', bp.types[0].id, 220, 1, 'Gelu', null, '4242424242424242', true, G2, gV.session, '81.20.0.1', 'ok');
const fs = (await rpc('my_tickets', F)).sold[0];
assert(fb.ok && fb.filled === 1 && fs.final_price === 220 && fs.fee_org === 11 && fs.fee_platform === 6.6 && fs.seller_payout === 202.4,
  'buy-now at 220 €: seller 202,40 €, organizer 11,00 € (5%), platform 6,60 € (3%)');
const LATE = tok();
const hSt = await rpc('fd_email_start', 'hana.late@example.ro', LATE, '81.20.0.2', 'ok');
const hV = await rpc('fd_email_verify', 'hana.late@example.ro', hSt.code, LATE, '81.20.0.2');
const lateBuy = await rpc('fd_resale_order', 'beach-please-2027', bp.types[0].id, 220, 1, 'Hana', null, '4242424242424242', true, LATE, hV.session, '81.20.0.2', 'ok');
assert(lateBuy.ok && lateBuy.filled === 0 && lateBuy.status === 'cancelled', 'buy-now when the ticket was just taken: nothing charged, the order does not linger');
// no trading with yourself, and waiting orders count towards the per-person limit
const SELF = tok(); await rpc('queue_join', 'stand-up-the-fool', SELF, pow(SELF, 4));
const fool = await rpc('public_event', 'stand-up-the-fool');
const selfHold = await rpc('reserve', 'stand-up-the-fool', SELF, fool.types[0].id, 1);
await rpc('checkout', SELF, selfHold.hold_id, 'Sami Self', null, '4242424242424242');
const selfTicket = (await rpc('my_tickets', SELF)).tickets[0];
await rpc('resale_offer', SELF, selfTicket.id, 12);
r = await rpc('fd_resale_order', 'stand-up-the-fool', fool.types[0].id, 15, 1, 'Sami Self', null, '4242424242424242', false, SELF, null, '81.21.0.1', 'ok');
assert(r.ok && r.filled === 0, 'a buy order never matches its own listing');
const LIM = tok();
r = await rpc('fd_resale_order', 'stand-up-the-fool', fool.types[0].id, 11, 4, 'Lia Limit', null, '4242424242424242', false, LIM, null, '81.21.0.2', 'ok');
assert(r.ok && r.status === 'open', 'a buy order for 4 tickets waits');
r = await rpc('fd_resale_order', 'stand-up-the-fool', fool.types[0].id, 11, 1, 'Lia Limit', null, '4242424242424242', false, LIM, null, '81.21.0.2', 'ok');
assert(r.error === 'limit_reached', 'a 5th ticket in waiting orders is refused (limit 4 per person)');
r = await rpc('resale_order_cancel', LIM, (await rpc('my_tickets', LIM)).orders[0].id, null);
assert(r.ok && (await rpc('my_tickets', LIM)).orders.length === 0, 'a buyer can withdraw a waiting order');
// resale closes 2 hours before the event starts
const soon = await rpc('console_publish_event', man.session, { name: 'Soon Night', starts_at: new Date(Date.now() + 3600e3).toISOString(), golive_in_seconds: 0, ticket_types: [{ name: 'GA', price: 20, capacity: 10 }] });
const S1 = tok(); await rpc('queue_join', soon.slug, S1, pow(S1, 4));
const se = await rpc('public_event', soon.slug);
const sh = await rpc('reserve', soon.slug, S1, se.types[0].id, 1); await rpc('checkout', S1, sh.hold_id, 'Sorin Pop', null, '4242424242424242');
const stk = (await rpc('my_tickets', S1)).tickets[0];
r = await rpc('resale_offer', S1, stk.id, 10);
assert(r.error === 'resale_closed', 'resale is closed within 2 hours of the start');
const later = await rpc('console_publish_event', man.session, { name: 'Later Night', starts_at: new Date(Date.now() + 2 * 3600e3 + 120e3).toISOString(), golive_in_seconds: 0, ticket_types: [{ name: 'GA', price: 20, capacity: 10 }] });
const L1 = tok(); await rpc('queue_join', later.slug, L1, pow(L1, 4));
const le = await rpc('public_event', later.slug);
const lh = await rpc('reserve', later.slug, L1, le.types[0].id, 1); await rpc('checkout', L1, lh.hold_id, 'Lia Pop', null, '4242424242424242');
r = await rpc('resale_offer', L1, (await rpc('my_tickets', L1)).tickets[0].id, 10);
assert(r.ok && Date.parse(r.ends_at) <= Date.parse(new Date(Date.now() + 120e3 + 5e3)), 'a listing ends at the resale cutoff');

// --- Phase A bot protection (006): front door, puzzles, signals, limits, shadow queue, kill switches
const sleepMs = (ms) => new Promise((res) => setTimeout(res, ms));
const solve = (salt, t, d) => { for (let n = 0; ; n++) { if (createHash('sha256').update(`${salt}:${t}:${n}`).digest('hex').startsWith('0'.repeat(d))) return String(n); } };
const HUMAN = { wd: false, hl: false, age: 9000, ptr: 42, keys: 6, touch: 0, scroll: 4, langs: 2 };
const BOT = { wd: true, hl: true, age: 200, ptr: 0, keys: 0, touch: 0, scroll: 0, langs: 0 };
const fdJoin = async (slug, t, ip, sig, ts, { lt = null, wait = 1200, reuse = null } = {}) => {
  const c = reuse || await rpc('fd_challenge', slug, t, ip, sig, lt);
  if (!c.ok) return c;
  const nonce = solve(c.salt, t, c.difficulty);
  await sleepMs(wait); // a phone needs about a second; an instant solve is itself a bot signal
  return rpc('fd_join', slug, t, c.challenge_id, nonce, ip, sig, ts, lt);
};

const fdJoinAcct = async (slug, t, ip, sig, ts, session) => {
  const c = await rpc('fd_acct_challenge', slug, t, ip, sig, null, session);
  if (!c.ok) return c;
  const nonce = solve(c.salt, t, c.difficulty);
  await sleepMs(1200);
  return rpc('fd_acct_join', slug, t, c.challenge_id, nonce, ip, sig, ts, null, session);
};

// who may call what: purchase steps only via the front door (service role)
const priv = await db.query(`select p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as svc from pg_proc p where p.pronamespace = 'public'::regnamespace`);
const can = Object.fromEntries(priv.rows.map((x) => [x.proname, x]));
assert(['queue_join', 'reserve', 'checkout', 'resale_bid', 'fd_join', 'fd_challenge', 'fd_reserve', 'fd_checkout', 'fd_bid', '_settle', '_rate', 'agent_check', 'fd_email_start', 'fd_email_verify', 'fd_passkey_login', 'fd_passkey_save', 'fd_register', 'fd_acct_join', '_session_account', '_registration_draw', 'fd_resale_order', '_resale_trade', '_resale_match_order', 'resale_list', 'resale_market', 'resale_accept', 'resale_cancel'].every((f) => !can[f].anon),
  'browser (anon) can no longer call queue_join / reserve / checkout / resale_bid or any internal function');
assert(['public_home', 'public_event', 'queue_status', 'my_tickets', 'resale_book', 'resale_offer', 'resale_reprice', 'resale_withdraw', 'resale_order_cancel', 'console_resale', 'release_hold', 'gate_sync', 'gate_manifest', 'staff_login', 'loadtest_reset', 'botlab_results', 'registration_status', 'account_me', 'account_logout', 'console_registrations'].every((f) => can[f].anon)
  && ['fd_join', 'fd_challenge', 'fd_reserve', 'fd_checkout', 'fd_resale_order', 'agent_check'].every((f) => can[f].svc),
  'browser keeps the public functions; the front door (service role) gets fd_*');

// a human through the front door
const H1 = tok();
r = await fdJoin('beach-please-2027', H1, '81.196.10.20', HUMAN, 'ok');
assert(r.ok && r.state === 'admitted', 'human with a fresh solved puzzle and Turnstile gets in');
let qe = (await db.query(`select demoted, risk from public.queue_entries q join public.events e on e.id = q.event_id where e.slug = 'beach-please-2027' and token = $1`, [H1])).rows[0];
assert(qe && !qe.demoted && qe.risk < 30, `human is not demoted (risk ${qe && qe.risk})`);

// puzzles are single-use, bound to the device and the event
const H2 = tok();
const c2 = await rpc('fd_challenge', 'beach-please-2027', H2, '81.196.10.21', HUMAN, null);
const n2 = solve(c2.salt, H2, c2.difficulty);
await sleepMs(1000);
r = await rpc('fd_join', 'beach-please-2027', H2, c2.challenge_id, n2, '81.196.10.21', HUMAN, 'ok', null);
assert(r.ok, 'puzzle accepted once');
const H3 = tok();
r = await rpc('fd_join', 'beach-please-2027', H3, c2.challenge_id, n2, '81.196.10.21', HUMAN, 'ok', null);
assert(r.error === 'bot_check_failed', 'the same puzzle can not be reused by another device');
r = await rpc('fd_join', 'beach-please-2027', H3, '00000000-0000-0000-0000-000000000000', '1', '81.196.10.21', HUMAN, 'ok', null);
assert(r.error === 'bot_check_failed', 'a made-up puzzle id is refused');
const c3 = await rpc('fd_challenge', 'beach-please-2027', H3, '81.196.10.22', HUMAN, null);
r = await rpc('fd_join', 'beach-please-2027', H3, c3.challenge_id, '12345', '81.196.10.22', HUMAN, 'ok', null);
assert(r.error === 'bot_check_failed', 'a wrong answer to the puzzle is refused');

// browser bots and scripts
r = await fdJoin('beach-please-2027', tok(), '5.10.20.30', BOT, 'missing');
assert(r.error === 'bot_check_failed', 'automated browser (webdriver, headless, no interaction) is blocked');
r = await fdJoin('beach-please-2027', tok(), '5.10.20.31', HUMAN, 'fail');
assert(r.error === 'bot_check_failed', 'a failed Turnstile token is blocked even with perfect signals');
const SCR = tok();
r = await fdJoin('beach-please-2027', SCR, '5.10.21.40', HUMAN, 'missing', { wait: 1500 });
qe = (await db.query(`select demoted, position from public.queue_entries where token = $1`, [SCR])).rows[0];
assert(r.ok && qe.demoted && Number(qe.position) > 2000, `a request that skipped Turnstile is silently sent to the back, even with human signals (position ${qe && qe.position})`);
assert(r.state === 'waiting', 'the demoted script just sees a long queue, no error to learn from');
const NAT = tok();
r = await fdJoin('beach-please-2027', NAT, '5.10.22.50', HUMAN, 'missing', { wait: 0 });
qe = (await db.query(`select demoted, risk from public.queue_entries where token = $1`, [NAT])).rows[0];
assert(!qe || qe.demoted, `instant native solve + no Turnstile never reaches the front, even with forged human signals (risk ${qe ? qe.risk : 'blocked'})`);
r = await fdJoin('beach-please-2027', tok(), '5.10.24.60', {}, 'missing', { wait: 1500 });
assert(r.error === 'bot_check_failed', 'a script with no browser signals and no Turnstile is blocked');

// rate limits per address
let limited = 0;
for (let i = 0; i < 25; i++) { const x = await rpc('fd_challenge', 'beach-please-2027', tok(), '9.9.9.9', HUMAN, null); if (x.error === 'rate_limited') limited++; }
assert(limited === 5, `more than 20 puzzles a minute from one address are refused (${limited} of 25 refused)`);

// identity farm: many new devices from one network
let farmed = 0;
for (let i = 0; i < 70; i++) { const x = await rpc('fd_challenge', 'beach-please-2027', tok(), `44.55.66.${i}`, HUMAN, null); if (x.error === 'rate_limited') farmed++; }
assert(farmed === 10, `a network can register at most 60 new devices an hour (${farmed} of 70 refused)`);
const hiRisk = await rpc('fd_challenge', 'beach-please-2027', tok(), '44.55.67.1', HUMAN, null);
const farmCh = (await db.query(`select risk_server, difficulty from public.bot_challenges where net_hash = (select net_hash from public.devices order by created_at desc limit 1 offset 1) order by created_at desc limit 1`)).rows[0];
assert(hiRisk.ok, 'a different network is unaffected');

// hold farming and one hold at a time
const HF = tok();
await fdJoin('beach-please-2027', HF, '81.196.12.1', HUMAN, 'ok');
const bpT = bp.types[1].id;
let h1 = await rpc('fd_reserve', 'beach-please-2027', HF, bpT, 1, '81.196.12.1', null);
let h2 = await rpc('fd_reserve', 'beach-please-2027', HF, bpT, 1, '81.196.12.1', null);
const act = (await db.query(`select count(*)::int as n from public.holds where token = $1 and status = 'active'`, [HF])).rows[0].n;
assert(h1.ok && h2.ok && act === 1, 'a new choice replaces the previous hold (one hold per fan)');
let lim = null;
for (let i = 0; i < 6; i++) { const x = await rpc('fd_reserve', 'beach-please-2027', HF, bpT, 1, '81.196.12.1', null); if (!x.ok) { lim = x.error; break; } await rpc('release_hold', HF, x.hold_id); }
assert(lim === 'hold_limit', 'taking tickets out of stock over and over without paying is stopped (hold farming)');

// checkout through the front door
const HC = tok();
await fdJoin('sunset-session', HC, '81.196.13.1', HUMAN, 'ok');
const hc = await rpc('fd_reserve', 'sunset-session', HC, ev.types[1].id, 1, '81.196.13.1', null);
r = await rpc('fd_checkout', HC, hc.hold_id, 'Ioana Pop', null, '4242424242424242', '1999-02-03', '81.196.13.1', 'fail', null);
assert(r.error === 'bot_check_failed', 'checkout with a failed Turnstile token is refused');
r = await rpc('fd_checkout', HC, hc.hold_id, 'Ioana Pop', null, '4242424242424242', '1999-02-03', '81.196.13.1', 'ok', null);
assert(r.ok && r.qty === 1, 'checkout through the front door works');

// bot protection is built into the platform: the browser key reaches neither its settings nor its stats (since 012);
// the kill switches below stay for platform operators, from the database
assert(!can.console_bot_settings.anon && !can.console_bot_stats.anon && can.console_bot_settings.svc, 'organizers have no bot settings: only the platform (service role) has them');
r = await rpc('console_bot_settings', fin.session, { paused: true });
assert(r.error === 'permission_denied', 'Finance can not change bot protection');
r = await rpc('console_bot_settings', man.session, { paused: true });
assert(r.ok && r.cfg.paused, 'Manager pauses new queue entries');
r = await rpc('fd_challenge', 'beach-please-2027', tok(), '81.196.14.1', HUMAN, null);
assert(r.error === 'sale_paused', 'while paused, no new puzzles are issued');
r = await rpc('console_bot_settings', man.session, { paused: false, strict: true });
const sc = await rpc('fd_challenge', 'beach-please-2027', tok(), '81.196.14.2', HUMAN, null);
assert(sc.ok && sc.difficulty === bp.event.pow_difficulty + 1, 'strict mode makes the puzzle harder');
await rpc('console_bot_settings', man.session, { strict: false });
const st = await rpc('console_bot_stats', man.session);
assert(st.ok && st.totals.blocked > 0 && st.totals.demoted >= 1 && st.reasons.some((x) => x.reason === 'risk_block'), 'console shows blocked and demoted counts by reason');
const au2 = await rpc('console_audit', man.session);
assert(au2.rows.some((x) => x.action === 'Setări protecție boți') && au2.rows.some((x) => x.action === 'Încercare modificare protecție boți' && x.outcome === 'denied'), 'bot settings changes and denied attempts are in the audit log');

// the random draw puts demoted entries behind everyone
const pre = await rpc('console_publish_event', man.session, { name: 'Draw Night', golive_in_seconds: 9, ticket_types: [{ name: 'GA', price: 15, capacity: 100 }] });
const P1 = tok(), P2 = tok();
await fdJoin(pre.slug, P1, '81.196.15.1', HUMAN, 'ok', { wait: 600 });
await fdJoin(pre.slug, P2, '5.10.23.1', HUMAN, 'missing', { wait: 1500 });
await sleepMs(8000);
const s1 = await rpc('queue_status', pre.slug, P1), s2 = await rpc('queue_status', pre.slug, P2);
assert(s1.position === 1 && s2.position > 2000, `after the draw, the demoted entry is behind everyone (${s1.position} vs ${s2.position})`);

// the load test passes only with its key, only on the hidden test event
const LTT = tok();
r = await fdJoin('test-incarcare', LTT, '10.0.0.1', {}, 'missing', { lt: 'testkey', wait: 0 });
qe = (await db.query(`select demoted from public.queue_entries where token = $1`, [LTT])).rows[0];
assert(r.ok && qe && !qe.demoted, 'load test with its key goes through the front door without the human checks');
const FAKE = tok();
r = await fdJoin('test-incarcare', FAKE, '10.0.0.2', {}, 'missing', { lt: 'wrong', wait: 1500 });
assert(r.error === 'bot_check_failed', 'a wrong load-test key gets no bypass');

// --- Phase B (007): verified accounts, passkeys, Verified Fan registration
const signIn = async (email, ip, device = tok()) => {
  const st = await rpc('fd_email_start', email, device, ip, 'ok');
  if (!st.ok) return st;
  const v = await rpc('fd_email_verify', email, st.code, device, ip);
  return { ...v, device };
};
let e1 = await rpc('fd_email_start', 'not-an-email', tok(), '82.1.1.1', 'ok');
assert(e1.error === 'email_invalid', 'invalid email refused');
e1 = await rpc('fd_email_start', 'Maria.Pop+bilete@GMAIL.com', tok(), '82.1.1.2', 'ok');
assert(e1.ok && /^[0-9]{6}$/.test(e1.code), 'sign-in code issued (only the Edge Function sees it)');
const stored = (await db.query(`select code_hash from public.account_codes order by created_at desc limit 1`)).rows[0].code_hash;
assert(stored !== e1.code && stored.length === 64, 'the code is stored only as a hash');
let v1 = await rpc('fd_email_verify', 'Maria.Pop+bilete@GMAIL.com', '000000', tok(), '82.1.1.2');
assert(v1.error === 'code_wrong' || e1.code === '000000', 'a wrong code is refused');
v1 = await rpc('fd_email_verify', 'mariapop@gmail.com', e1.code, tok(), '82.1.1.2');
assert(v1.ok && v1.session.length === 64 && v1.new, 'the right code signs in and creates the account');
const sameInbox = await signIn('maria.pop+altcont@googlemail.com', '82.1.1.3');
assert(sameInbox.ok && !sameInbox.new, 'Gmail dots, +aliases and googlemail.com map to the same account (no alias farms)');
const guess = await rpc('fd_email_start', 'ion@example.ro', tok(), '82.1.1.4', 'ok');
for (let i = 0; i < 5; i++) await rpc('fd_email_verify', 'ion@example.ro', String(100000 + i), tok(), '82.1.1.4');
r = await rpc('fd_email_verify', 'ion@example.ro', guess.code, tok(), '82.1.1.4');
assert(r.error === 'code_expired', 'after 5 wrong tries the code is dead (no brute force)');
let emLimited = 0;
for (let i = 0; i < 5; i++) { const x = await rpc('fd_email_start', 'spam.target@example.ro', tok(), `82.1.2.${i}`, 'ok'); if (x.error === 'rate_limited') emLimited++; }
assert(emLimited === 2, `at most 3 codes per inbox every 15 minutes (${emLimited} of 5 refused)`);
r = await rpc('fd_email_start', 'x@example.ro', tok(), '82.1.3.1', 'fail');
assert(r.error === 'bot_check_failed', 'sign-in with a failed Turnstile is refused');
const me = await rpc('account_me', v1.session);
assert(me.ok && me.email.startsWith('maria.pop') && me.passkeys === 0, 'account page reads the signed-in account');
const out = await signIn('logout@example.ro', '82.1.4.1');
await rpc('account_logout', out.session);
assert((await rpc('account_me', out.session)).error === 'account_required', 'signing out revokes the session');

// passkey challenges are single-use and short-lived (signatures themselves are verified in the Edge Function)
const wb = await rpc('fd_webauthn_begin', v1.session, 'register', 'challenge-abcdefghijklmnop');
assert(wb.ok && wb.account_id, 'passkey registration needs a signed-in account');
assert((await rpc('fd_webauthn_begin', null, 'register', 'challenge-abcdefghijklmnop')).error === 'account_required', 'no passkey registration without signing in');
assert((await rpc('fd_webauthn_take', wb.id)).challenge === 'challenge-abcdefghijklmnop', 'challenge can be taken once');
assert((await rpc('fd_webauthn_take', wb.id)).error === 'challenge_invalid', 'a passkey challenge can not be replayed');
await rpc('fd_passkey_save', wb.account_id, 'cred-test-1', 'pk-test', 0, ['internal']);
const pl = await rpc('fd_passkey_login', 'cred-test-1', 1, tok());
assert(pl.ok && pl.session.length === 64 && (await rpc('account_me', pl.session)).passkeys === 1, 'a verified passkey opens a session for its account');

// Beach, Please! is for verified, invited fans only; small nights stay open
const bpe = (await db.query(`select requires_account, registration_required from public.events where slug = 'beach-please-2027'`)).rows[0];
assert(bpe.requires_account && bpe.registration_required, 'Beach, Please! requires an account and an invitation');
r = await rpc('fd_acct_challenge', 'beach-please-2027', tok(), '82.2.1.1', HUMAN, null, null);
assert(r.error === 'account_required', 'no queue for Beach, Please! without signing in');
r = await rpc('fd_acct_challenge', 'beach-please-2027', tok(), '82.2.1.1', HUMAN, null, v1.session);
assert(r.error === 'not_invited', 'signed in but not invited: no queue');
r = await rpc('fd_acct_challenge', 'sunset-session', tok(), '82.2.1.2', HUMAN, null, null);
assert(r.ok, 'small events keep guest checkout');

// registration + draw
const FAN = await signIn('ana.fan@example.ro', '82.3.1.1');
let rs = await rpc('fd_register', FAN.session, 'beach-please-2027', FAN.device, '82.3.1.1', HUMAN, 'ok');
assert(rs.ok && rs.status === 'registered', 'a verified fan registers');
const RISKY = await signIn('farm01@mailinator.com', '82.3.2.1');
rs = await rpc('fd_register', RISKY.session, 'beach-please-2027', RISKY.device, '82.3.2.1', HUMAN, 'ok');
assert(rs.ok && rs.status === 'registered', 'a throwaway inbox also sees "registered" (it is never told it was flagged)');
const NOTS = await signIn('no.turnstile@example.ro', '82.3.3.1');
await rpc('fd_register', NOTS.session, 'beach-please-2027', NOTS.device, '82.3.3.1', HUMAN, 'missing');
const dr = await rpc('console_registration_draw', fin.session, 'beach-please-2027');
assert(dr.error === 'permission_denied', 'Finance can not run the draw');
const draw = await rpc('console_registration_draw', man.session, 'beach-please-2027');
assert(draw.ok && draw.invited >= 1, `the Manager runs the draw (${draw.invited} invited)`);
assert((await rpc('registration_status', FAN.session, 'beach-please-2027')).status === 'invited', 'the verified fan is invited');
assert((await rpc('registration_status', RISKY.session, 'beach-please-2027')).status === 'registered', 'the throwaway inbox is silently left out of the draw');
assert((await rpc('registration_status', NOTS.session, 'beach-please-2027')).status === 'registered', 'a registration that skipped Turnstile is left out of the draw');
const creg = await rpc('console_registrations', man.session);
const bpReg = creg.events.find((x) => x.slug === 'beach-please-2027');
assert(bpReg && bpReg.flagged >= 2 && bpReg.flags.some((f) => f.flag === 'disposable_email'), 'console shows flagged registrations and why');

// the invited fan buys, once per person whatever the number of phones
const FD1 = FAN.device;
r = await fdJoinAcct('beach-please-2027', FD1, '82.3.1.1', HUMAN, 'ok', FAN.session);
assert(r.ok && r.state === 'admitted', 'invited fan gets into the queue');
const FD2 = tok();
r = await rpc('fd_acct_challenge', 'beach-please-2027', FD2, '82.3.1.9', HUMAN, null, FAN.session);
assert(r.error === 'account_in_queue', 'the same person can not take a second place in the queue from another phone');
const bpTypes = (await rpc('public_event', 'beach-please-2027')).types;
let hb = await rpc('fd_acct_reserve', 'beach-please-2027', FD1, bpTypes[0].id, 4, '82.3.1.1', null, FAN.session);
assert(hb.ok, 'invited fan holds 4 passes');
r = await rpc('fd_acct_checkout', FD1, hb.hold_id, 'Ana Fan', null, '4242424242424242', '2000-01-01', '82.3.1.1', 'ok', null, FAN.session);
const acctTickets = (await db.query(`select count(*)::int as n from public.tickets t join public.accounts a on a.id = t.account_id where a.email = 'ana.fan@example.ro'`)).rows[0].n;
assert(r.ok && acctTickets === 4, 'the tickets are recorded on the person, not only on the phone');

// --- resale settings and expiry (008)
r = await rpc('console_resale_settings', fin.session, 'sunset-session', true, 100);
assert(r.error === 'permission_denied', 'Finance can not change the resale rules');
const EXP = tok(); await rpc('queue_join', 'sunset-session', EXP, pow(EXP, 4));
const expHold = await rpc('reserve', 'sunset-session', EXP, ev.types[1].id, 1);
await rpc('checkout', EXP, expHold.hold_id, 'Eva Exp', null, '4242424242424242');
const expTicket = (await rpc('my_tickets', EXP)).tickets[0];
await rpc('resale_offer', EXP, expTicket.id, 70);
r = await rpc('console_resale_settings', man.session, 'sunset-session', true, 100);
assert(r.ok && r.withdrawn_listings === 1 && (await bookType('sunset-session', 'Fan Pit')).cap === 49, 'the Manager lowers the cap to face value; listings above it are withdrawn');
assert((await rpc('my_tickets', EXP)).tickets[0].status === 'valid', "the withdrawn seller's ticket is valid again");
await rpc('console_resale_settings', man.session, 'sunset-session', true, 150);
const cres = await rpc('console_resale', man.session);
const sunRes = cres.events.find((x) => x.slug === 'sunset-session');
assert(cres.ok && sunRes.trades >= 1 && sunRes.fees_org > 0 && sunRes.cap_pct === 150, 'console shows trades, volume and fees per event');
assert((await rpc('console_audit', man.session)).rows.some((x) => x.action === 'Setări revânzare'), 'resale settings changes are in the audit log');
await rpc('resale_offer', EXP, expTicket.id, 60);
await db.exec(`update public.resale_listings set ends_at = now() - interval '1 second' where status = 'open' and seller_token = '${EXP}'`);
await rpc('resale_book', 'sunset-session', null, null);
assert((await rpc('my_tickets', EXP)).tickets[0].status === 'valid', 'at the cutoff, open listings expire and tickets go back to their owners');

// --- load test key
r = await rpc('loadtest_reset', 'nope'); assert(r.error === 'bad_key', 'load test reset needs key');
r = await rpc('loadtest_reset', 'testkey'); assert(r.ok, 'load test reset works');
console.log(process.exitCode ? 'SOME TESTS FAILED' : 'ALL TESTS PASSED');
