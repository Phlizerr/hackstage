// Local test of migration 029 with PGlite: UAN's budget and purchasing. Who sees the budget (owner, finance, who runs the
// edition; a team's lead only their team's lines), budget lines, orders approved at once (finance, or small and within the
// line) or sent to finance (over the line, or over the limit) through the same requests as every approval, decided on the
// screen or from Telegram, invoices matched to orders (finance records, the department confirms delivery, finance pays),
// cancelling, the income from tickets with its forecast, the demo's seed, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed']) await db.query(`select public.${f}()`);
await db.exec(`update staff set pin = '737373' where name like 'Victor Enache%'; update staff set pin = '717171' where name like 'Maria Ionescu%';`);

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await call('staff_login', pin)).session;
const owner = await login('999999'), man = await login('202601'), fin = await login('202602'), gate = await login('202603'), ops = await login('202604'), victor = await login('737373'), maria = await login('717171');
const BP = 'beach-please-2027';
const finId = (await one(`select id from staff where pin = '202602'`)).id;
const team = async (n) => (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = $1 and t.name = $2`, [BP, n])).id;
const prod = await team('Producție'), sec = await team('Securitate și acces');

// ---------------------------------------------------------------- the demo's budget
let r = await call('_uan_budget_seed');
assert(r.ok && r.lines === 17 && r.orders === 9 && (await call('_uan_budget_seed')).seeded === false, 'the demo adds Beach, Please! 2027\'s budget once: 17 lines, 9 orders');
let B = await call('console_budget', man, BP);
const total = B.lines.reduce((a, l) => a + Number(l.amount), 0);
assert(B.ok && B.can.all && Math.round(total) === 15090000 && B.income && B.income.capacity > 0 && 'gross' in B.income, 'the edition\'s manager sees every line (15,09 M€) and the ticket income');
const led = B.orders.find((o) => o.supplier === 'LED Vision SRL');
assert(led.status === 'pending' && led.approver.startsWith('Mihai') && B.lines.find((l) => l.name === 'Sunet, lumini și LED').committed === 942000, 'the LED wall waits for Mihai: the line has 38.000 € left for a 42.000 € order');
const reqs = (await call('console_requests', fin)).inbox;
const ledReq = reqs.find((x) => x.action && x.action.type === 'po_approve');
assert(ledReq && ledReq.change.before.startsWith('Rămân 38.000 €') && ledReq.change.after === '42.000 €', 'it is in Mihai\'s "Te așteaptă", with what the line has left');
assert(B.orders.find((o) => o.supplier === 'Electro Event SRL').doc.title === 'Generatoare și distribuție', 'an order opens its contract in the supplier contracts');
const rB = await call('console_budget', ops, BP);
assert(rB.ok && !rB.can.all && rB.lines.every((l) => l.department === 'Securitate și acces') && rB.lines.length === 3 && !rB.income, 'security\'s lead (a coordinator) sees only security\'s lines, no income');
assert((await call('console_budget', victor, BP)).can.all, 'production\'s lead also runs the edition: he sees it all');
assert((await call('console_budget', maria, BP)).error === 'permission_denied' && (await call('console_budget', gate, BP)).error === 'permission_denied', 'a scanner sees no budget');
assert((await call('console_modules', ops, BP)).budget && !(await call('console_modules', maria, BP)).budget, 'the budget tabs follow who may see them');

// ---------------------------------------------------------------- lines
assert((await call('budget_line_set', ops, BP, JSON.stringify({ team: prod, name: 'Rezervă', amount: 10000 }))).error === 'permission_denied', 'security\'s head does not set production\'s lines');
r = await call('budget_line_set', fin, BP, JSON.stringify({ team: prod, name: 'Rezervă producție', amount: 25000 }));
const res = r.id;
assert(r.ok && (await call('console_budget', victor, BP)).lines.some((l) => l.id === res), 'finance adds a line to production from its reserve; its lead sees it');
r = await call('budget_move', fin, BP, JSON.stringify({ from_dept: prod, to_line: res, amount: 5000, reason: 'Scule de montaj' }));
assert(r.ok && Number((await one(`select amount from budget_lines where id = $1`, [res])).amount) === 30000, 'and moves 5.000 € more into it, on the record');

// ---------------------------------------------------------------- orders
r = await call('po_create', victor, BP, JSON.stringify({ line: res, supplier: 'Bricolaj Mangalia', description: 'Scule și consumabile pentru montaj', amount: 1450 }));
assert(r.ok && r.status === 'approved', 'a small order within its line is approved at once');
r = await call('po_create', victor, BP, JSON.stringify({ line: res, supplier: 'Truss Rent', description: 'Truss suplimentar', amount: 8200, needed_by: '2027-06-20' }));
const truss = r.id;
assert(r.ok && r.status === 'pending' && r.approver.startsWith('Mihai') && r.over === 0, 'one over the limit of 2.000 € goes to finance, though the line has room');
r = await call('po_create', fin, BP, JSON.stringify({ line: res, supplier: 'Cabluri SRL', description: 'Cabluri de forță', amount: 40000 }));
assert(r.ok && r.status === 'approved', 'finance\'s own order is approved at once, even over the line');
const secLine = B.lines.find((l) => l.name === 'Comunicații radio').id;
assert((await call('po_create', ops, BP, JSON.stringify({ line: res, supplier: 'X', description: 'Ceva', amount: 100 }))).error === 'permission_denied', 'security\'s lead cannot order on production\'s lines');
assert((await call('po_create', ops, BP, JSON.stringify({ line: secLine, supplier: 'RadioLink', description: 'Căști pentru stații', amount: 900 }))).status === 'approved', 'security\'s lead orders on his own line');
assert((await call('po_create', victor, BP, JSON.stringify({ line: res, supplier: 'X', description: 'Nimic', amount: 0 }))).error === 'bad_input', 'an order needs an amount');

// deciding: on the screen, or from Telegram with the same function
const truReq = (await one(`select request_id from purchase_orders where id = $1`, [truss])).request_id;
assert((await call('console_request_decide', victor, truReq, true, null)).error === 'permission_denied', 'the one who asked cannot approve');
r = await call('console_request_decide', fin, truReq, true, null);
assert(r.ok && r.status === 'approved' && (await one(`select status from purchase_orders where id = $1`, [truss])).status === 'approved', 'Mihai approves: the order commits the line');
const victorId = (await one(`select id from staff where pin = '737373'`)).id;
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'decided'`, [victorId])).n) > 0, 'Victor hears it was approved');
r = await call('console_request_decide', fin, ledReq.id, false, 'Rămânem la ecranele din contract.');
assert(r.status === 'declined' && (await one(`select status from purchase_orders where supplier = 'LED Vision SRL'`)).status === 'declined', 'the LED wall is declined');
await db.exec(`insert into telegram_links(staff_id, tg_user, chat_id) select id, 2002, 2002 from staff where pin = '202602'`);
r = await call('po_create', victor, BP, JSON.stringify({ line: res, supplier: 'Truss Rent', description: 'Motoare pentru truss', amount: 6100 }));
const tgMsg = await one(`select * from telegram_outbox where chat_id = 2002 order by id desc limit 1`);
assert(tgMsg && tgMsg.buttons[0][0].data.startsWith('r:') && tgMsg.text.includes('Comandă PO-'), 'the request reaches Mihai\'s Telegram with "Aprobă" / "Refuză"');
await call('tg_handle', JSON.stringify({ update_id: 1, callback_query: { id: 'c', from: { id: 2002 }, data: tgMsg.buttons[0][0].data, message: { message_id: 1, chat: { id: 2002 }, text: 'x' } } }));
assert((await one(`select status from purchase_orders where id = $1`, [r.id])).status === 'approved', 'and approving it there approves the order');

// ---------------------------------------------------------------- invoices
const radioPo = (await call('console_budget', ops, BP)).orders.find((o) => o.supplier === 'RadioLink' && o.description.startsWith('Căști'));
r = await call('invoice_add', fin, radioPo.id, JSON.stringify({ number: 'RL 3399', amount: 900, issued_on: '2026-12-10' }));
const inv = r.id;
assert(r.ok && r.over === 0, 'finance records the invoice against its order');
const opsId = (await one(`select id from staff where pin = '202604'`)).id;
assert((await one(`select title from notifications where staff_id = $1 and kind = 'assignment' order by created_at desc limit 1`, [opsId])).title === 'Confirmă livrarea: RadioLink', 'the department\'s lead is asked to confirm the delivery');
assert((await call('invoice_add', fin, radioPo.id, JSON.stringify({ number: 'RL 3399', amount: 900 }))).error === 'duplicate', 'the same invoice number once per order');
assert((await call('invoice_pay', fin, inv, null)).error === 'not_confirmed', 'it is not paid before the delivery is confirmed');
assert((await call('invoice_confirm', maria, inv)).error === 'not_found', 'a scanner does not confirm deliveries');
assert((await call('invoice_confirm', ops, inv)).ok, 'Radu confirms it');
assert((await one(`select count(*) n from notifications where staff_id = $1 and title like 'De plătit: RadioLink%'`, [finId])).n > 0, 'finance is told it can pay');
assert((await call('invoice_pay', ops, inv, null)).error === 'permission_denied', 'only finance records a payment');
assert((await call('invoice_pay', fin, inv, '2026-12-12')).ok && (await one(`select status from invoices where id = $1`, [inv])).status === 'paid', 'finance marks it paid');
r = await call('invoice_add', fin, radioPo.id, JSON.stringify({ number: 'RL 3400', amount: 300 }));
assert(r.over === 300, 'an invoice above what the order allows is flagged');
assert((await call('invoice_reject', ops, r.id, 'Facturată de două ori')).ok, 'and the department rejects it');
const line = (await call('console_budget', ops, BP)).lines.find((l) => l.id === secLine);
assert(line.invoiced === 18600 + 900 && line.paid === 18600 + 900 && line.committed === 18600 + 900, 'the line adds up: committed, invoiced, paid');
assert((await call('po_cancel', ops, radioPo.id)).error === 'has_invoices', 'an order with invoices cannot be cancelled');
const small = (await call('console_budget', victor, BP)).orders.find((o) => o.supplier === 'Bricolaj Mangalia');
assert((await call('po_cancel', victor, small.id)).ok, 'one without can');

// ---------------------------------------------------------------- income, rights, the browser key
B = await call('console_budget', fin, BP);
assert(B.income.forecast >= B.income.net && B.income.capacity > 0 && B.income.ticketing === 'own', 'income: what the tickets brought, and the forecast at today\'s pace');
assert((await call('console_budget', owner, BP)).can.pay && !B.can.pay === false, 'the owner and finance record payments');
for (const f of ['_bud_all(staff, uuid)', '_po_decide(staff, staff_requests, boolean)', '_uan_budget_seed()', '_bud_left(uuid)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['console_budget(text, text)', 'po_create(text, text, jsonb)', 'invoice_pay(text, uuid, date)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL BUDGET CHECKS PASSED');
process.exit(fails ? 1 : 0);
