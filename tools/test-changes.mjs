// Local test of migration 035 with PGlite: see every department, change your own, propose elsewhere, one history per department.
// A team's pages open for everyone on the edition; they are edited by the department (its leads, and its people when members
// may edit), whoever runs the edition and the owner; anyone else proposes a change, which the team's nearest lead accepts (a new
// version naming both) or declines, from the page, Home or Telegram. A team's plan steps change only through its leads (and who
// runs the edition); others propose a new date, person or removal, or a new task, approved with the approver's own rights. Every
// change to a department lands in its history (dept_log), read with the reader's rights. Also the demo and the browser key.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed', '_uan_budget_seed', '_uan_papers_seed', '_uan_crew_seed', '_uan_lineup_seed']) await db.query(`select public.${f}()`);

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const BP = 'beach-please-2027';

// ---------------------------------------------------------------- the history rebuilt from what is on record, then the demo's proposals
let r = await call('_dept_log_backfill', null);
assert(r.ok && r.lines > 50, 'the history is rebuilt from what is on record');
r = await call('_uan_changes_seed');
assert(r.ok && r.page.ok && r.page.approver === 'Radu Ionescu' && r.plan.ok && r.plan.approver === 'Victor Enache' && (await call('_uan_changes_seed')).seeded === false,
  'the demo: the bars\' head proposes a line to Radu, security\'s head a date to Victor, once');
const pin = async (name, p) => { await db.query(`update staff set pin = $2 where name like $1`, [`${name}%`, p]); return (await call('staff_login', p)).session; };
const man = (await call('staff_login', '202601')).session, fin = (await call('staff_login', '202602')).session, ops = (await call('staff_login', '202604')).session;
const victor = await pin('Victor Enache', '737373'), maria = await pin('Maria Ionescu', '717171'), liaison = await pin('Irina Matei', '727272'), catalina = await pin('Cătălina Dumitru', '757575');
const team = async (n) => (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = $1 and t.name = $2`, [BP, n])).id;
const prod = await team('Producție'), sec = await team('Securitate și acces'), nord = await team('Porțile Nord');
const hist = async (sess, t, kind = null) => call('dept_history', sess, t, kind, 500);

let H = await hist(victor, prod);
const kinds = new Set(H.items.map((x) => x.kind));
assert(H.ok && ['page', 'plan', 'budget', 'contract', 'invoice'].every((k) => kinds.has(k)), 'production\'s history holds its pages, plan, money, contracts and invoices');
assert(H.items.some((x) => x.kind === 'budget' && x.title === 'Bani mutați: 30.000 €' && x.by === 'Victor Enache'), 'with the move Victor made inside his department');

// ---------------------------------------------------------------- read wide, change your own
const page = await one(`select * from doc_pages where title = 'Instrucțiuni Porțile Nord'`);
let P = await call('docs_page', catalina, page.id);
assert(P.ok && !P.can.edit, 'the bars\' head opens the North gates\' instructions, read only');
assert((await call('docs_save', catalina, page.id, P.page.version, P.page.title, null, JSON.stringify(P.page.content))).error === 'permission_denied', 'and can\'t save them');
const M = await call('docs_page', maria, page.id);
r = await call('docs_save', maria, page.id, M.page.version, M.page.title, null, JSON.stringify([...M.page.content, { id: 'm1', t: 'p', x: 'Lanterne la N2.' }]));
assert(r.ok && r.version === M.page.version + 1, 'a scanner of the North gates edits her team\'s page (members may edit)');
let X = await call('docs_proposals', catalina, page.id);
assert(X.can_propose && X.approver === 'Radu Ionescu' && X.list.length === 1 && X.list[0].mine && !X.list[0].request, 'she proposes instead; Radu decides; she sees her proposal waiting');
assert((await call('docs_proposals', maria, page.id)).can_propose === false, 'who may edit doesn\'t propose');

// her proposal was made on the version before Maria's save: accepting it now finds the page changed
X = await call('docs_proposals', ops, page.id);
const sug = X.list.find((x) => x.status === 'pending');
assert(sug && sug.request && sug.by === 'Cătălina Dumitru', 'Radu sees it with its request');
const S1 = await call('docs_suggestion', ops, sug.id);
assert(S1.ok && S1.content.some((b) => b.id === 'bar-n1') && S1.page_version > S1.base, 'and the proposed page, to compare with the current one');
r = await call('console_request_decide', ops, sug.request, true, null);
assert(r.error === 'changed_meanwhile' && (await one(`select status from doc_suggestions where id = $1`, [sug.id])).status === 'stale', 'the page changed since: the proposal is out of date, nothing is overwritten');
const catId = (await one(`select id from staff where pin = '757575'`)).id;
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'decided'`, [catId])).n) > 0, 'she hears it could not be applied');
// proposed again on the current version: accepted, a version naming both
P = await call('docs_page', catalina, page.id);
r = await call('docs_suggest', catalina, page.id, P.page.version, P.page.title, JSON.stringify([...P.page.content, { id: 'bar-n2', t: 'p', x: 'Marfa barurilor intră pe la N1, 08:00–10:00.' }]), 'Pe versiunea nouă');
assert(r.ok && r.approver === 'Radu Ionescu', 'she proposes again on the current version');
assert((await call('docs_suggest', catalina, page.id, P.page.version - 1, P.page.title, JSON.stringify(P.page.content), '')).error === 'changed_meanwhile', 'a proposal is made on the latest version');
const req2 = (await one(`select request_id from doc_suggestions where id = $1`, [r.id])).request_id;
const note = await one(`select link from notifications where request_id = $1`, [req2]);
assert(note && note.link === `#/docs/${page.id}?sug=${r.id}`, 'Radu\'s notification opens the page on the proposal');
const reqJ = (await call('console_requests', ops)).inbox.find((x) => x.id === req2);
assert(reqJ && reqJ.change.after === 'propunerea lui Cătălina Dumitru' && reqJ.link === `#/docs/${page.id}?sug=${r.id}`, 'it is in his "Te așteaptă", with where to see it');
assert((await call('console_request_decide', catalina, req2, true, null)).error === 'permission_denied', 'she can\'t accept her own');
r = await call('console_request_decide', ops, req2, true, null);
const v = await one(`select * from doc_versions where page_id = $1 order by version desc limit 1`, [page.id]);
assert(r.ok && v.note === 'propusă de Cătălina Dumitru, aprobată de Radu Ionescu' && v.content.some((b) => b.id === 'bar-n2') && v.by_name.startsWith('Cătălina'), 'Radu accepts: a new version, written by her, approved by him');
H = await hist(ops, sec);
const pl = H.items.find((x) => x.kind === 'page' && x.detail.includes('aprobată de Radu'));
assert(pl && pl.by === 'Cătălina Dumitru' && pl.approved === 'Radu Ionescu' && pl.team === 'Porțile Nord', 'security\'s history: the page change, both names, the sub-team');
// withdrawing
P = await call('docs_page', catalina, page.id);
r = await call('docs_suggest', catalina, page.id, P.page.version, 'Instrucțiuni Porțile Nord (propunere)', JSON.stringify(P.page.content), null);
assert((await call('docs_suggest_withdraw', ops, r.id)).error === 'not_found' && (await call('docs_suggest_withdraw', catalina, r.id)).ok, 'only she withdraws her proposal');
assert((await one(`select r.status from doc_suggestions g join staff_requests r on r.id = g.request_id where g.id = $1`, [r.id])).status === 'declined', 'and the request closes');

// ---------------------------------------------------------------- a team's plan: proposals, the approver's rights
const step3 = (await one(`select id from event_steps where title = 'Perimetrul închis, porțile montate'`)).id;
const preq = (await one(`select id from staff_requests where action->>'type' = 'step_change' and status = 'open'`)).id;
r = await call('console_request_decide', victor, preq, true, null);
const st3 = await one(`select due_on from event_steps where id = $1`, [step3]);
assert(r.ok && st3.due_on.toISOString().startsWith('2027-06-30'), 'Victor accepts Radu\'s date: the perimeter closes on 30 June');
H = await hist(victor, prod, 'plan');
const ph = H.items.find((x) => x.title === 'Sarcina „Perimetrul închis, porțile montate”' && x.detail.startsWith('termen'));
assert(ph && ph.by === 'Radu Ionescu' && ph.approved === 'Victor Enache' && ph.detail === 'termen: 02.07.2027 → 30.06.2027', 'production\'s history: the new date, proposed by Radu, approved by Victor');
assert((await call('step_propose', victor, BP, `c-${step3}`, JSON.stringify({ due_on: '2027-07-01' }))).error === 'can_apply', 'who may change it changes it, without proposing');
assert((await call('step_propose', catalina, BP, `c-${step3}`, JSON.stringify({}))).error === 'bad_request', 'a proposal changes something');
r = await call('task_propose', catalina, prod, JSON.stringify({ title: 'Prize de 32 A pentru barurile de lângă Main Stage', due_on: '2027-06-29', note: 'Frigiderele noi trag mult.' }));
assert(r.ok && r.approver === 'Victor Enache', 'the bars\' head proposes a task to production');
const treq = r.id;
assert((await call('console_request_decide', victor, treq, true, null)).ok && (await one(`select count(*) n from event_steps where title = 'Prize de 32 A pentru barurile de lângă Main Stage' and team_id = $1`, [prod])).n === 1, 'Victor accepts: it is production\'s task');
r = await call('task_propose', catalina, prod, JSON.stringify({ title: 'Un al doilea generator doar pentru baruri' }));
await call('console_request_decide', victor, r.id, false, 'Avem rezervă');
assert((await hist(victor, prod, 'proposal')).items.some((x) => x.title.includes('Un al doilea generator') && x.detail === 'refuzată' && x.approved === 'Victor Enache'), 'a declined proposal stays in the history too');
r = await call('step_propose', catalina, BP, `c-${step3}`, JSON.stringify({ remove: true, note: 'test' }));
assert(r.ok, 'a removal can be proposed');
// someone of the step's role from another department no longer ticks it
const opsStep = (await one(`insert into event_steps(event_id, title, role, phase, team_id, created_by) select id, 'Cabluri pentru N3', 'ops', 'pregatire', $1, 'Victor' from events where slug = $2 returning id`, [prod, BP])).id;
assert((await call('console_task', catalina, BP, `c-${opsStep}`, true, null)).error === 'permission_denied', 'a coordinator of the bars can\'t tick production\'s step, though it is a coordinator\'s step');
assert((await call('console_step_state', catalina, BP, `c-${opsStep}`, 'doing')).error === 'permission_denied', 'nor mark it in progress');

// ---------------------------------------------------------------- the history, as each may read it
H = await hist(liaison, prod);
assert(H.ok && H.items.length > 0 && H.items.every((x) => !['budget', 'contract', 'invoice'].includes(x.kind)) && !H.money, 'the liaison reads production\'s plan and pages, not its money');
H = await hist(ops, prod);
assert(H.items.every((x) => !['budget', 'contract', 'invoice'].includes(x.kind)), 'security\'s head neither');
H = await hist(fin, prod);
assert(H.items.some((x) => x.kind === 'invoice') && H.items.some((x) => x.kind === 'contract'), 'finance reads its money');
// a private page of a team stays private in its history
const priv = (await one(`insert into doc_pages(event_id, team_id, title, content, visibility, created_by, created_name) select id, $1, 'Note interne producție', '[]', 'private', (select id from staff where pin = '737373'), 'Victor' from events where slug = $2 returning id`, [prod, BP])).id;
P = await call('docs_page', victor, priv);
await call('docs_save', victor, priv, P.page.version, P.page.title, null, JSON.stringify([{ id: 'a', t: 'p', x: 'doar pentru mine' }]));
assert((await hist(victor, prod, 'page')).items.some((x) => x.title === 'Pagina „Note interne producție”') && !(await hist(man, prod, 'page')).items.some((x) => x.title === 'Pagina „Note interne producție”'), 'a private page\'s changes show only to who may open it');
// every change: a move across departments lands in both
await call('budget_move', fin, BP, JSON.stringify({ from_dept: prod, to_dept: sec, amount: 5000, reason: 'Lanterne pentru porți' }));
assert((await hist(fin, prod, 'budget')).items[0].detail.includes('Lanterne pentru porți') && (await hist(fin, sec, 'budget')).items[0].detail.includes('Lanterne pentru porți'), 'a move across departments is in both histories');
// written once
let err = '';
try { await db.query(`update dept_log set title = 'x' where id = (select min(id) from dept_log)`); } catch (e) { err = e.message; }
assert(err.includes('append-only'), 'the history is never rewritten');
assert((await call('dept_history', maria, prod, null, 50)).ok, 'a scanner reads it too: reading is wide');

// ---------------------------------------------------------------- the browser key
for (const f of ['_dept_log_backfill(uuid)', '_doc_suggest_decide(staff, staff_requests, boolean)', '_plan_proposal_decide(staff, staff_requests, boolean)', '_dlog(uuid, uuid, text, text, text, text, text, text, text, timestamptz)', '_uan_changes_seed()', '_staff(text)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['docs_suggest(text, uuid, integer, text, jsonb, text)', 'docs_proposals(text, uuid)', 'step_propose(text, text, text, jsonb)', 'task_propose(text, uuid, jsonb)', 'dept_history(text, uuid, text, integer)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL CHANGE CHECKS PASSED');
process.exit(fails ? 1 : 0);
