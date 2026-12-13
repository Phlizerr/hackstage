// Local test of migrations 031 and 032 with PGlite: UAN's lineup and production. Who keeps the lineup (who runs the edition,
// the lineup team; the liaisons see no fee), artists, offers within the fee ceiling and above it (to the owner, decided on the
// screen or from Telegram), signing (the fee becomes an approved order on a budget line), cancelling, the running order (one
// act at a time on a stage), advancing and the artist's accreditations; production's docks (one truck at a time per dock),
// deliveries linked to orders, at the dock, equipment, the build calendar's tasks; the demo seed, and the browser key.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed', '_uan_budget_seed', '_uan_crew_seed']) await db.query(`select public.${f}()`);

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const BP = 'beach-please-2027';

// ---------------------------------------------------------------- the demo's lineup and production
let r = await call('_uan_lineup_seed');
assert(r.ok && r.artists === 19 && r.deliveries === 8 && (await call('_uan_lineup_seed')).seeded === false, 'the demo adds 19 artists and the build week\'s 8 deliveries, once');
await db.exec(`update staff set pin = '757575' where name like 'Irina Matei%'; update staff set pin = '737373' where name like 'Victor Enache%'; update staff set pin = '767676' where name like 'George Neagu%';`);
const login = async (pin) => (await call('staff_login', pin)).session;
const owner = await login('999999'), man = await login('202601'), fin = await login('202602'), gate = await login('202603'), ops = await login('202604'), bia = await login('202605'),
  irina = await login('757575'), victor = await login('737373'), george = await login('767676');
let L = await call('console_lineup', bia, BP);
const signed = L.artists.filter((a) => a.status === 'signed');
assert(L.ok && L.can.book && L.can.fees && L.stages.length === 3 && signed.length === 11 && signed.every((a) => a.po && a.fee > 0), 'Bianca books the lineup: 11 signed, each fee an order');
const orion = L.artists.find((a) => a.name === 'Orion Bloc');
assert(orion.pending && orion.pending_to === 'Sebastian', 'the headliner over the ceiling waits for the owner');
const vn = L.artists.find((a) => a.name === 'Valuri Negre');
assert(vn.advance.filter((i) => i.done).length === 6 && vn.po.paid === 390000 && vn.advance.find((i) => i.key === 'guests').note === '12 din 20', 'Valuri Negre: advanced 6 of 9, half the fee paid');
const I = await call('console_lineup', irina, BP);
assert(I.ok && I.can.edit && !I.can.book && !I.can.fees && I.artists.every((a) => a.fee === null && !a.po), 'the artist liaison keeps the advancing but sees no fee');
assert((await call('console_lineup', gate, BP)).error === 'permission_denied' && (await call('console_lineup', ops, BP)).error === 'permission_denied', 'a scanner and the access coordinator do not see the lineup');
assert((await call('console_lineup', fin, BP)).can.fees && !(await call('console_lineup', fin, BP)).can.edit, 'finance sees the fees, keeps nothing');
const M = await call('console_modules', irina, BP);
assert(M.lineup && M.budget && !M.budget_orders && !M.production && (await call('console_modules', victor, BP)).production, 'the tabs follow: the liaison gets the lineup and the budget\'s totals (no orders), production\'s lead production');
assert((await call('console_budget', man, BP)).lines.find((l) => l.name === 'Onorarii artiști').committed > 2500000, 'the signed fees commit the artists\' budget line');

// ---------------------------------------------------------------- artists, offers, signing
r = await call('artist_set', irina, BP, JSON.stringify({ name: 'Neon Pescar', agency: 'Local Heroes', agent_email: 'booking@example.org' }));
const np = r.id;
assert(r.ok && (await one(`select count(*) n from advance_items where artist_id = $1`, [np])).n === 9, 'a liaison adds an artist; the nine advancing items come with it');
assert((await call('artist_set', irina, BP, JSON.stringify({ name: 'neon pescar' }))).error === 'duplicate', 'the same artist once');
assert((await call('artist_offer', irina, np, 15000, null)).error === 'permission_denied', 'a liaison does not make offers');
r = await call('artist_offer', bia, np, 15000, 'tot inclus');
assert(r.ok && r.status === 'offer', 'Bianca\'s offer within the ceiling goes out');
r = await call('artist_offer', bia, (await one(`select id from artists where name = 'Mira Kane'`)).id, 260000, '50% la semnare');
assert(r.status === 'pending' && r.approver === 'Sebastian', 'an offer above 150.000 € goes to the owner');
const mira = await one(`select * from artists where name = 'Mira Kane'`);
assert(mira.status === 'negotiating' && (await call('artist_offer', bia, mira.id, 250000, null)).error === 'offer_pending', 'it stays in negotiation while it waits, and cannot be sent twice');
const req = (await call('console_requests', owner)).inbox.find((x) => x.action && x.action.type === 'artist_offer' && x.action.artist === mira.id);
assert(req && req.change.after === '260.000 €' && req.change.before === 'Plafonul: 150.000 €', 'the owner sees it against the ceiling');
assert((await call('console_request_decide', bia, req.id, true, null)).error === 'permission_denied', 'the booker cannot approve her own offer');
r = await call('console_request_decide', owner, req.id, true, null);
assert(r.status === 'approved' && (await one(`select status, fee from artists where id = $1`, [mira.id])).status === 'offer', 'the owner approves: the offer goes out at 260.000 €');
await db.exec(`insert into telegram_links(staff_id, tg_user, chat_id) select id, 3001, 3001 from staff where role = 'owner'`);
r = await call('artist_offer', bia, orion.id, 430000, null);
assert(r.error === 'offer_pending', 'Orion Bloc\'s offer already waits');
const oreq = (await one(`select offer_request from artists where id = $1`, [orion.id])).offer_request;
await call('tg_handle', JSON.stringify({ update_id: 9, callback_query: { id: 'c', from: { id: 3001 }, data: `r:${oreq}:y`, message: { message_id: 1, chat: { id: 3001 }, text: 'x' } } }));
assert((await one(`select status, fee from artists where id = $1`, [orion.id])).status === 'offer', 'from Telegram, the owner approves the headliner\'s offer');
const lines = L.lines, artistsLine = lines.find((l) => l.name === 'Onorarii artiști').id;
r = await call('artist_status', bia, mira.id, 'signed', null);
assert(r.error === 'no_line', 'signing needs the budget line that carries the fee');
r = await call('artist_status', bia, mira.id, 'signed', artistsLine);
const miraPo = await one(`select o.* from artists a join purchase_orders o on o.id = a.po_id where a.id = $1`, [mira.id]);
assert(r.ok && r.po.startsWith('PO-') && miraPo.status === 'approved' && Number(miraPo.amount) === 260000 && miraPo.description === 'Onorariu: Mira Kane', 'signed: an approved order of 260.000 € on the artists\' line');
assert((await one(`select done from advance_items where artist_id = $1 and key = 'contract'`, [mira.id])).done, 'the contract item ticks itself');
assert((await call('artist_status', irina, mira.id, 'cancelled', null)).error === 'permission_denied', 'a liaison cannot cancel a booking');
r = await call('artist_status', bia, mira.id, 'cancelled', null);
assert(r.ok && (await one(`select status from purchase_orders where id = $1`, [miraPo.id])).status === 'cancelled', 'cancelled before any invoice: the order is cancelled too');
const vnPo = (await one(`select po_id from artists where name = 'Valuri Negre'`)).po_id;
assert((await call('artist_status', bia, vn.id, 'cancelled', null)).error === 'has_invoices', 'not once the deposit is invoiced');

// ---------------------------------------------------------------- the running order
const main = L.stages.find((x) => x.name === 'Main Stage').id;
r = await call('performance_set', irina, BP, JSON.stringify({ artist: np, stage: main, day: 1, starts: '22:00', ends: '23:30' }));
assert(r.error === 'overlap' && /^(Valuri Negre|Nova Kid) /.test(r.with), 'one act at a time on a stage');
r = await call('performance_set', irina, BP, JSON.stringify({ artist: np, stage: main, day: 1, starts: '19:00', ends: '20:15' }));
assert(r.ok, 'the liaison places Neon Pescar at 19:00');
assert((await call('performance_set', irina, BP, JSON.stringify({ artist: np, stage: main, day: 9, starts: '19:00', ends: '20:15' }))).error === 'bad_input', 'only on the edition\'s days');
assert((await call('performance_remove', irina, r.id)).ok, 'and can take it out');

// ---------------------------------------------------------------- advancing
const kl = (await one(`select id from artists where name = 'Kora Lux'`)).id;
assert((await call('advance_set', irina, kl, 'hotel', true, '4 camere, 9–11 iulie')).ok, 'the liaison ticks the hotel, with its note');
assert((await call('advance_set', irina, kl, 'contract', true, null)).error === 'bad_input', 'the contract item is the signing\'s');
assert((await call('advance_set', gate, kl, 'hotel', true, null)).error === 'permission_denied', 'a scanner does not');
r = await call('artist_credentials', irina, kl, JSON.stringify(['Kora Lux', 'Tour Manager Kora', 'Sunetist Kora']));
assert(r.ok && r.requested === 3 && (await one(`select done from advance_items where artist_id = $1 and key = 'credentials'`, [kl])).done, 'the artist\'s party is sent to the accreditation office; the item ticks');
assert((await call('artist_credentials', irina, np, JSON.stringify(['Neon Pescar']))).error === 'not_signed', 'only for a signed artist');

// ---------------------------------------------------------------- production
let P = await call('console_production', victor, BP);
assert(P.ok && P.can.edit && P.docks.length === 2 && P.deliveries.length === 8 && P.equipment.length === 5 && P.tasks.length >= 4, 'production\'s lead sees the docks, the deliveries, the equipment and the build\'s tasks');
assert(P.orders.every((o) => !('amount' in o)), 'the orders to link come without their amounts');
const ops_P = await call('console_production', ops, BP);
assert(ops_P.ok && !ops_P.can.edit, 'the North gates\' lead sees the deliveries, without changing them');
assert((await call('console_production', irina, BP)).error === 'permission_denied', 'the liaison does not');
const d1 = P.docks.find((x) => x.name === 'Dock 1').id;
const fence = P.orders.find((o) => o.supplier === 'Gard Mobil SRL').id;
r = await call('delivery_set', george, BP, JSON.stringify({ dock: d1, day: '2027-06-29', starts: '10:00', ends: '13:00', po: fence, trucks: 2 }));
assert(r.error === 'overlap' && r.with.startsWith('Gard Mobil SRL 08:00'), 'one slot at a time at a dock');
r = await call('delivery_set', george, BP, JSON.stringify({ dock: d1, day: '2027-06-29', starts: '12:00', ends: '14:00', po: fence, trucks: 2, what: 'Porți suplimentare' }));
assert(r.ok && (await one(`select supplier from deliveries where id = $1`, [r.id])).supplier === 'Gard Mobil SRL', 'the dock marshal books another slot; the supplier comes from the order');
const dl = r.id;
assert((await call('delivery_set', ops, BP, JSON.stringify({ dock: d1, day: '2027-06-29', starts: '15:00', ends: '16:00', supplier: 'X' }))).error === 'permission_denied', 'the access coordinator does not book docks');
assert((await call('delivery_status', george, dl, 'arrived')).ok && (await call('delivery_status', george, dl, 'done')).ok, 'arrived, unloaded');
await db.query(`update deliveries set day = current_date - 1 where id = (select id from deliveries where supplier = 'EcoSan Grup' limit 1)`);
assert((await call('console_production', victor, BP)).deliveries.find((x) => x.supplier === 'EcoSan Grup').late, 'a truck past its slot shows late');
r = await call('equipment_set', george, BP, JSON.stringify({ name: 'Frigider bar', category: 'Baruri', quantity: 24, supplier: 'Cold Rent', location: 'Bar 1–4' }));
assert(r.ok, 'equipment added');
assert((await call('equipment_set', george, BP, JSON.stringify({ id: r.id, quantity: 24, status: 'on_site' }))).ok && (await one(`select status from equipment where id = $1`, [r.id])).status === 'on_site', 'and marked on site');

// ---------------------------------------------------------------- the browser key
for (const f of ['_lineup_fees(staff, uuid)', '_uan_lineup_seed()', '_prod_edits(staff, uuid)', '_request_custom(staff, staff_requests, boolean)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['console_lineup(text, text)', 'artist_offer(text, uuid, numeric, text)', 'console_production(text, text)', 'delivery_set(text, text, jsonb)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}
console.log(fails ? `\n${fails} FAILED` : '\nALL LINEUP AND PRODUCTION CHECKS PASSED');
process.exit(fails ? 1 : 0);
