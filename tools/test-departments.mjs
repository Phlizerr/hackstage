// Local test of migration 033 with PGlite: departments and budgets. A department is the top level of an edition's teams; finance
// gives it an envelope, its head splits it into lines, finance approves the budget once (the baseline), and from then on every
// amount changes through a move: inside a department at once by its head, a team lead under the head asks the head, across
// departments finance decides (the same requests as every approval, so Home and Telegram work) unless finance moves it. Everyone
// but the scanners reads every department's totals; a department's people read its lines; orders and invoices stay with the
// lines' leads, finance and who runs the edition. Also a team page's budget, the demo's seed, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed']) await db.query(`select public.${f}()`);

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const BP = 'beach-please-2027';

// ---------------------------------------------------------------- the demo: departments, envelopes, the approved baseline, the moves since
let r = await call('_uan_budget_seed');
assert(r.ok && r.departments === 7 && r.lines === 17 && r.moves === 3 && (await call('_uan_budget_seed')).seeded === false, 'the demo gives Beach, Please! 2027 seven departments, 17 lines and three moves, once');
for (const f of ['_uan_crew_seed', '_uan_lineup_seed']) await db.query(`select public.${f}()`);
const pin = async (name, p) => { await db.query(`update staff set pin = $2 where name like $1`, [`${name}%`, p]); return (await call('staff_login', p)).session; };
const owner = (await call('staff_login', '999999')).session, man = (await call('staff_login', '202601')).session, fin = (await call('staff_login', '202602')).session;
const ops = (await call('staff_login', '202604')).session, bia = (await call('staff_login', '202605')).session;
const victor = await pin('Victor Enache', '737373'), maria = await pin('Maria Ionescu', '717171'), liaison = await pin('Irina Matei', '727272');
const irinaC = await pin('Irina Constantin', '747474'), catalina = await pin('Cătălina Dumitru', '757575');
const team = async (n) => (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = $1 and t.name = $2`, [BP, n])).id;
const prod = await team('Producție'), sec = await team('Securitate și acces'), mk = await team('Marketing'), vol = await team('Voluntari'), lu = await team('Line-up');
const lineId = async (n) => (await one(`select id from budget_lines where name = $1`, [n])).id;
const sid = async (p) => (await one(`select id from staff where pin = $1`, [p])).id;

let B = await call('console_budget', fin, BP);
const dep = (X, n) => X.departments.find((d) => d.name === n);
const envTotal = (X) => X.departments.reduce((a, d) => a + Number(d.envelope), 0);
assert(B.ok && B.plan && B.plan.by === 'Mihai Dobre' && Math.round(B.plan.total) === 15210000 && Math.round(envTotal(B)) === 15210000, 'finance approved 15,21 M€ 45 days ago; the envelopes still add up to it');
assert(dep(B, 'Producție').envelope - dep(B, 'Producție').allocated === 70000 && dep(B, 'Producție').heads[0] === 'Victor Enache', 'production has 70.000 € in reserve, Victor is its head');
assert(dep(B, 'Marketing').baseline === 1200000 && dep(B, 'Marketing').envelope === 1160000 && dep(B, 'Line-up').envelope === 8340000, 'marketing gave 40.000 € to the line-up since the baseline');
assert(B.lines.find((l) => l.name === 'Energie și generatoare').amount === 450000 && B.lines.find((l) => l.name === 'Energie și generatoare').baseline === 420000, 'production moved 30.000 € into power, its baseline stays visible');
const amb = B.moves.find((m) => m.status === 'pending');
assert(amb && amb.amount === 25000 && amb.from_dept === 'Producție' && !amb.from_name && amb.to_name === 'Medical și ambulanță' && amb.request && amb.approver === 'Mihai Dobre', 'security\'s ambulance waits for Mihai, from production\'s reserve');
assert(!B.departments.some((d) => d.name === 'Acreditare') && B.unbudgeted.some((d) => d.name === 'Acreditare'), 'a department without money is offered to finance, not listed');

// ---------------------------------------------------------------- reading wide
const L = await call('console_budget', liaison, BP);
assert(L.ok && L.departments.length === 7 && dep(L, 'Producție').level === 'totals' && dep(L, 'Line-up').level === 'lines', 'the artist liaison reads every department\'s totals and the line-up\'s lines');
assert(L.lines.every((l) => l.department === 'Line-up') && L.lines.length === 2 && L.orders.length === 0 && !L.income && !L.can.orders, 'but no orders: no artist\'s fee reaches her');
const R = await call('console_budget', ops, BP);
assert(dep(R, 'Securitate și acces').level === 'full' && dep(R, 'Producție').level === 'totals' && R.orders.every((o) => R.lines.find((l) => l.id === o.line)), 'security\'s head gets his department in full, the others in totals');
assert((await call('console_budget', maria, BP)).error === 'permission_denied' && !(await call('console_modules', maria, BP)).budget, 'a scanner gets no budget');
const lm = await call('console_modules', liaison, BP);
assert(lm.budget && !lm.budget_orders && (await call('console_modules', ops, BP)).budget_orders, 'the budget tab for everyone else; orders and invoices for who keeps lines');

// ---------------------------------------------------------------- a head inside the approved budget
r = await call('budget_line_set', ops, BP, JSON.stringify({ team: sec, name: 'Pază suplimentară noaptea', amount: 20000, reason: 'Două echipe în plus vineri și sâmbătă' }));
const night = r.id;
assert(r.ok && Number((await one(`select amount from budget_lines where id = $1`, [night])).amount) === 20000, 'Radu adds a line, taking 20.000 € from his reserve');
B = await call('console_budget', ops, BP);
assert(dep(B, 'Securitate și acces').envelope === 800000 && dep(B, 'Securitate și acces').allocated === 770000 && B.moves.some((m) => m.to_line === night && m.reason.startsWith('Două echipe')), 'the envelope stays, the reserve drops, the move is on the record');
assert((await call('budget_line_set', ops, BP, JSON.stringify({ id: night, team: sec, name: 'Pază suplimentară noaptea', amount: 25000 }))).error === 'use_move', 'after the approval an amount changes only through a move');
assert((await call('budget_line_set', ops, BP, JSON.stringify({ team: sec, name: 'Altceva', amount: 60000 }))).left === 30000, 'a new line can\'t take more than the reserve');
assert((await call('budget_line_set', ops, BP, JSON.stringify({ team: prod, name: 'Rezervă', amount: 0 }))).error === 'permission_denied', 'nor touch another department');
r = await call('budget_move', ops, BP, JSON.stringify({ from_line: await lineId('Comunicații radio'), to_line: night, amount: 25000, reason: 'Mai puține stații de rezervă' }));
assert(r.error === 'not_enough' && r.left === 21400, 'a line never drops below what its approved orders commit');
r = await call('budget_move', ops, BP, JSON.stringify({ from_line: await lineId('Comunicații radio'), to_line: night, amount: 10000, reason: 'Mai puține stații de rezervă' }));
assert(r.ok && r.status === 'done', 'Radu moves 10.000 € between his own lines at once');
assert((await call('budget_move', ops, BP, JSON.stringify({ from_line: night, to_line: night, amount: 1, reason: 'nimic' }))).error === 'bad_input'
  && (await call('budget_move', ops, BP, JSON.stringify({ from_line: night, to_dept: sec, amount: 1, reason: '' }))).error === 'bad_input', 'a move needs two different sides and a reason');

// a team lead under the head asks the head
r = await call('budget_move', irinaC, BP, JSON.stringify({ from_dept: sec, to_line: night, amount: 5000, reason: 'Turele de noapte la Porțile Sud' }));
assert(r.ok && r.status === 'pending' && r.approver === 'Radu Ionescu', 'the South gates\' lead asks Radu for 5.000 € from the reserve');
const askId = (await one(`select request_id from budget_moves where id = $1`, [r.id])).request_id;
assert((await call('console_request_decide', irinaC, askId, true, null)).error === 'permission_denied', 'she can\'t approve it herself');
r = await call('console_request_decide', ops, askId, true, null);
assert(r.ok && r.status === 'approved' && Number((await one(`select amount from budget_lines where id = $1`, [night])).amount) === 35000, 'Radu approves: the line has it');

// ---------------------------------------------------------------- across departments: finance decides
const reqs = (await call('console_requests', fin)).inbox;
const ambReq = reqs.find((x) => x.action && x.action.type === 'budget_move');
assert(ambReq && ambReq.change.before === 'Neîmpărțit · Producție: rămân 70.000 €' && ambReq.change.after.startsWith('25.000 € → „Medical și ambulanță”'), 'Mihai sees what production\'s reserve has and where the money goes');
assert((await call('console_request_decide', ops, ambReq.id, true, null)).error === 'permission_denied', 'the one who asked can\'t approve');
r = await call('console_request_decide', fin, ambReq.id, true, null);
B = await call('console_budget', fin, BP);
assert(r.ok && dep(B, 'Producție').envelope === 3525000 && dep(B, 'Securitate și acces').envelope === 825000 && B.lines.find((l) => l.name === 'Medical și ambulanță').amount === 175000, 'Mihai approves: production\'s envelope gives 25.000 €, security\'s line gets them');
const victorId = await sid('737373'), opsId = await sid('202604');
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'budget' and title = 'Buget mutat: 25.000 €'`, [victorId])).n) === 1
  && Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'decided'`, [opsId])).n) > 0, 'Victor hears money left production; Radu that his request was approved');
r = await call('budget_move', ops, BP, JSON.stringify({ from_dept: mk, to_line: night, amount: 1000, reason: 'Afișe pentru porți' }));
assert(r.error === 'not_enough' && r.left === 0, 'asking a department with nothing in reserve is refused at once');
r = await call('budget_move', ops, BP, JSON.stringify({ from_line: await lineId('Producție video'), to_dept: sec, amount: 10000, reason: 'Ecusoane' }));
assert(r.ok && r.status === 'pending' && r.approver === 'Mihai Dobre', 'from another department\'s line it goes to finance');
const pendingVid = r.id;
assert((await call('budget_move', liaison, BP, JSON.stringify({ from_line: await lineId('Transport și cazare artiști'), to_dept: prod, amount: 1000, reason: 'Ceva' }))).error === 'permission_denied', 'someone who leads no team can\'t move money');
r = await call('budget_move', fin, BP, JSON.stringify({ from_line: await lineId('Producție video'), to_dept: vol, amount: 15000, reason: 'Tricouri pentru 140 de voluntari în plus' }));
assert(r.ok && r.status === 'done' && (await call('console_budget', fin, BP)).departments.find((d) => d.name === 'Voluntari').envelope === 275000, 'finance moves across departments at once');
const manId = await sid('202601'), biaId = await sid('202605');
assert(Number((await one(`select count(*) n from notifications where staff_id = any($1) and kind = 'budget' and title = 'Buget mutat: 15.000 €'`, [[manId, biaId]])).n) === 2, 'both heads hear it');
r = await call('console_request_decide', fin, (await one(`select request_id from budget_moves where id = $1`, [pendingVid])).request_id, false, 'Nu acum');
assert(r.ok && (await one(`select status from budget_moves where id = $1`, [pendingVid])).status === 'declined', 'or declines a request');
r = await call('budget_move', fin, BP, JSON.stringify({ to_dept: lu, amount: 50000, reason: 'Sponsorul principal acoperă un artist în plus' }));
assert(r.ok && (await call('console_budget', fin, BP)).departments.find((d) => d.name === 'Line-up').envelope === 8390000, 'finance adds new money to a department');
assert((await call('budget_move', ops, BP, JSON.stringify({ to_dept: sec, amount: 50000, reason: 'Mai mulți bani' }))).error === 'permission_denied', 'a head can\'t');
assert((await call('budget_move', fin, BP, JSON.stringify({ from_line: await lineId('Sunet, lumini și LED'), to_dept: prod, amount: 50000, reason: 'Test' }))).left === 38000, 'nobody takes money an order already committed');

// ---------------------------------------------------------------- a team's page
r = await call('console_team_budget', ops, sec);
assert(r.ok && r.here && r.dept.level === 'full' && r.lines.length === 4 && r.due.some((i) => i.supplier === 'SecurPro SRL') && r.moves.length > 0, 'security\'s page: the department\'s money, its lines, the SecurPro invoice to pay, the latest moves');
r = await call('console_team_budget', liaison, prod);
assert(r.ok && r.dept.level === 'totals' && r.lines.length === 0 && r.due.length === 0 && r.moves === null, 'production\'s page shows the liaison its totals only');
r = await call('console_team_budget', catalina, await team('Porțile Nord'));
assert(r.ok && !r.here && r.dept.name === 'Securitate și acces', 'a team\'s page shows its department\'s money');
assert((await call('console_team_budget', maria, sec)).error === 'permission_denied', 'not to a scanner');
assert((await call('console_team_budget', ops, await team('Acreditare'))).dept === null, 'a department without a budget shows none');

// ---------------------------------------------------------------- a budget from scratch: envelopes, the head's split, the approval
const SS = 'sunset-session';
const ssTeam = (await one(`insert into teams(event_id, name, sort) select id, 'Producție Sunset', 1 from events where slug = $1 returning id`, [SS])).id;
await db.query(`insert into team_members(team_id, staff_id, lead) values ($1, $2, true)`, [ssTeam, opsId]);
const ss2 = (await one(`insert into teams(event_id, name, sort) select id, 'Marketing Sunset', 2 from events where slug = $1 returning id`, [SS])).id;
await db.query(`insert into team_members(team_id, staff_id, lead) values ($1, $2, true)`, [ss2, opsId]);
assert((await call('budget_dept_set', ops, SS, ssTeam, 50000)).error === 'permission_denied', 'a head doesn\'t set his own envelope');
assert((await call('budget_dept_set', fin, SS, ssTeam, 50000)).ok, 'finance gives production 50.000 €');
assert((await call('budget_line_set', ops, SS, JSON.stringify({ team: ssTeam, name: 'Scena', amount: 30000 }))).ok, 'the head splits it');
r = await call('budget_line_set', ops, SS, JSON.stringify({ team: ssTeam, name: 'Sunet', amount: 25000 }));
assert(r.error === 'over_envelope' && r.left === 20000, 'but stays inside the envelope');
assert((await call('budget_line_set', ops, SS, JSON.stringify({ team: ss2, name: 'Afișe', amount: 1000 }))).error === 'no_envelope', 'nor splits a department that has no envelope yet');
assert((await call('budget_dept_set', fin, SS, ssTeam, 20000)).error === 'below_lines', 'an envelope never below its lines');
assert((await call('budget_line_set', man, SS, JSON.stringify({ team: ssTeam, name: 'Sunet', amount: 25000 }))).ok
  && Number((await one(`select budget from teams where id = $1`, [ssTeam])).budget) === 55000, 'who runs the edition may go over: the envelope grows to fit');
assert((await call('budget_approve', man, SS)).error === 'permission_denied', 'only finance or the owner approve the budget');
r = await call('budget_approve', fin, SS);
assert(r.ok && r.total === 55000 && (await call('budget_approve', fin, SS)).error === 'budget_approved', 'Mihai approves it once: 55.000 €');
assert(Number((await one(`select budget_baseline from teams where id = $1`, [ssTeam])).budget_baseline) === 55000 && (await one(`select count(*) n from budget_lines l join events e on e.id = l.event_id where e.slug = $1 and l.baseline is null`, [SS])).n === 0, 'the baseline is kept, for the department and each line');
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and title = 'Bugetul ediției e aprobat'`, [opsId])).n) > 0, 'the head hears it');
assert((await call('budget_dept_set', fin, SS, ssTeam, 60000)).error === 'budget_approved', 'afterwards the envelope moves only through moves');

// ---------------------------------------------------------------- the browser key
for (const f of ['_dept_of(uuid)', '_dept_edits(staff, uuid)', '_budget_move_apply(uuid, text)', '_budget_move_decide(staff, staff_requests, boolean)', '_dept_json(staff, teams)', '_uan_budget_seed()']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['budget_move(text, text, jsonb)', 'budget_approve(text, text)', 'budget_dept_set(text, text, uuid, numeric)', 'console_team_budget(text, uuid)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL DEPARTMENT CHECKS PASSED');
process.exit(fails ? 1 : 0);
