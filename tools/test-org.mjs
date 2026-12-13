// Local test of migration 040 with PGlite: Beach, Please! 2027 organised in the festival team's departments (Sebastian's list of
// key roles and teams). Each department has its head (a demo PIN), its people, its plan, its page, its money and its tools;
// the old teams moved under their departments (security, medical, volunteers, cleaning, accreditation under operations; the bars
// and the vendors under F&B; marketing became social media and ads; production became production and site). The seed runs
// after the others, again without doubling anything, and again after a demo reset (reset-demo.sql, then demo-start's order).
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
const SEEDS = ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed', '_uan_budget_seed', '_uan_papers_seed', '_uan_crew_seed', '_uan_lineup_seed',
  '_uan_partners_seed', '_uan_org_seed', '_dept_log_backfill', '_uan_changes_seed', '_uan_show_seed'];
const seed = async () => { for (const f of SEEDS) await db.query(`select public.${f}()`); };
await seed();

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const BP = 'beach-please-2027';
const DEPTS = ['Management general', 'Organizare eveniment', 'Producție și site', 'Line-up', 'F&B', 'Vânzări', 'PR și comunicare', 'Parteneriate', 'Social media și reclame', 'Operațiuni'];
const HEADS = { 'Management general': ['Andreea Marin', '202601'], 'Organizare eveniment': ['Ștefan Dragomir', '202608'], 'Producție și site': ['Victor Enache', '202606'],
  'Line-up': ['Bianca Stan', '202605'], 'F&B': ['Cătălina Dumitru', '202607'], 'Vânzări': ['Sorina Mateescu', '202609'], 'PR și comunicare': ['Diana Pârvu', '202610'],
  'Parteneriate': ['Raluca Neagoe', '202611'], 'Social media și reclame': ['Alexandru Bucur', '202612'], 'Operațiuni': ['Radu Ionescu', '202604'] };
const shape = async () => (await db.query(`select (select count(*) from teams t join events e on e.id = t.event_id where e.slug = $1) teams,
    (select count(*) from teams t join events e on e.id = t.event_id where e.slug = $1 and t.parent_id is null) depts,
    (select count(*) from (select t.name from teams t join events e on e.id = t.event_id where e.slug = $1 group by t.name having count(*) > 1) d) doubled,
    (select count(*) from staff) people, (select count(*) from team_members) members,
    (select count(*) from event_steps where id in (select md5('uan-org-' || g)::uuid from generate_series(1, 99) g)) steps,
    (select count(*) from doc_pages p join events e on e.id = p.event_id where e.slug = $1 and p.archived_at is null) pages,
    (select total from budget_plans p join events e on e.id = p.event_id where e.slug = $1) total`, [BP])).rows[0];

// ---------------------------------------------------------------- the departments, their heads and their demo accounts
const tops = (await db.query(`select t.name from teams t join events e on e.id = t.event_id where e.slug = $1 and t.parent_id is null order by t.sort`, [BP])).rows.map((x) => x.name);
assert(JSON.stringify(tops) === JSON.stringify(DEPTS), `the departments, in order: ${tops.join(', ')}`);
const under = async (n) => (await one(`select p.name from teams t join teams p on p.id = t.parent_id join events e on e.id = t.event_id where e.slug = $1 and t.name = $2`, [BP, n])).name;
assert(await under('Securitate și acces') === 'Operațiuni' && await under('Medical') === 'Operațiuni' && await under('Voluntari') === 'Operațiuni' && await under('Curățenie') === 'Operațiuni'
  && await under('Acreditare') === 'Operațiuni' && await under('Transport și autorități') === 'Operațiuni', 'operations holds security, medical, volunteers, cleaning, accreditation, transport and the authorities');
assert(await under('Baruri') === 'F&B' && await under('Comercianți') === 'F&B' && await under('Porțile Nord') === 'Securitate și acces', 'F&B holds the bars and the vendors; the gates stay with security');
const sessions = {};
for (const d of DEPTS) {
  const [name, pin] = HEADS[d];
  const r = await call('staff_login', pin);
  sessions[d] = r.session;
  const T = await call('console_my_teams', r.session);
  const head = await one(`select bool_or(m.lead) lead from team_members m join teams t on t.id = m.team_id join events e on e.id = t.event_id join staff s on s.id = m.staff_id
    where e.slug = $1 and t.name = $2 and s.name like $3`, [BP, d, `${name}%`]);
  assert(r.ok && r.name.startsWith(name) && head.lead && T.teams.some((t) => t.name === d), `${d}: ${name} signs in with ${pin}, leads it and finds it on Home`);
}
const people = await one(`select count(*) n from team_members m join teams t on t.id = m.team_id join events e on e.id = t.event_id where e.slug = $1 and t.name = any ($2) and not m.lead`, [BP, DEPTS]);
assert(Number(people.n) >= 14, `each department has a team (${people.n} people besides the heads)`);
const andreea = await one(`select string_agg(t.name, ', ') teams from team_members m join teams t on t.id = m.team_id join staff s on s.id = m.staff_id where s.pin = '202601' and t.parent_id is null`);
assert(andreea.teams === 'Management general', 'the general manager leads her own department (no longer marketing or the sponsors)');

// ---------------------------------------------------------------- plans, pages, tools
const S = await shape();
assert(Number(S.steps) === 54 && Number(S.pages) >= 10, `each department's plan (${S.steps} steps) and its page`);
for (const d of DEPTS.filter((x) => x !== 'Line-up')) {
  const n = await one(`select count(*) n from event_steps s join teams t on t.id = s.team_id join events e on e.id = s.event_id where e.slug = $1 and (t.name = $2 or t.parent_id in (select id from teams where name = $2 and event_id = e.id))`, [BP, d]);
  const p = await one(`select count(*) n from doc_pages p join teams t on t.id = p.team_id join events e on e.id = p.event_id where e.slug = $1 and t.name = $2`, [BP, d]);
  assert(Number(n.n) >= 4 && Number(p.n) >= 1, `${d}: ${n.n} steps in its plan, its page`);
}
const M = await call('console_modules', sessions['Management general'], BP);
const tools = Object.fromEntries(M.depts.map((x) => [x.name, x.tools]));
assert(tools['Management general'].includes('management') && tools['Organizare eveniment'].includes('organizer') && tools['Vânzări'].includes('sales') && tools['PR și comunicare'].includes('press')
  && tools['Parteneriate'].includes('partners') && tools['F&B'].includes('vendors') && tools['F&B'].includes('crew') && tools['Operațiuni'].includes('access') && tools['Producție și site'].includes('production'),
  'each department opens its tools: the budget and the control room, contracts, tickets, accreditation, sponsors, vendors and crew, gates, the build');
const page = await one(`select p.id from doc_pages p join teams t on t.id = p.team_id where t.name = 'Organizare eveniment'`);
const P = await call('docs_page', sessions['PR și comunicare'], page.id);
assert(P.ok && !P.can.edit, 'PR reads the organizer\'s page, and doesn\'t edit it (it proposes)');
assert((await call('docs_page', sessions['Organizare eveniment'], page.id)).can.edit, 'the organizer edits it');
const dia = sessions['PR și comunicare'];
const pr = await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = $1 and t.name = 'PR și comunicare'`, [BP]);
const mat = await one(`select id from staff where name = 'Matei Grigore'`);
assert((await call('console_team_task_add', dia, pr.id, 'Lista jurnaliștilor acreditați trimisă porților', mat.id, '2027-07-01')).ok, 'PR\'s head gives her team a task');
assert((await call('console_event', sessions['Vânzări'], BP)).can.tickets, 'the head of sales manages the tickets');
assert((await call('console_partners', sessions['Parteneriate'], BP)).can.partners, 'partnerships keeps the sponsors');
assert((await call('console_partners', sessions['F&B'], BP)).can.vendors, 'F&B keeps the vendors');

// ---------------------------------------------------------------- the money
const fin = (await call('staff_login', '202602')).session;
let B = await call('console_budget', fin, BP);
const dep = (n) => B.departments.find((x) => x.name === n);
assert(B.departments.length === 10 && dep('Operațiuni').envelope === 1500000 && dep('F&B').envelope === 750000 && dep('Vânzări').envelope === 380000,
  'every department has its envelope: operations 1,5 M€, F&B 750.000 €, sales 380.000 €');
assert(B.lines.find((l) => l.name === 'Medical și ambulanță').department === 'Operațiuni' && B.lines.find((l) => l.name === 'Relații cu presa').department === 'PR și comunicare',
  'the medical line belongs to operations; the press line, split from marketing\'s posters, to PR');
assert(Number(S.total) === B.departments.reduce((a, x) => a + Number(x.baseline), 0), `the approved total adds up the departments (${S.total})`);
const amb = B.moves.find((m) => m.status === 'pending');
assert(amb && amb.from_dept === 'Producție și site' && amb.to_dept === 'Operațiuni', 'the second ambulance: production\'s reserve to operations, waiting for finance');
const req = await one(`select id, title from staff_requests where action->>'type' = 'budget_move' and status = 'open'`);
assert(req.title.endsWith('· Operațiuni'), 'its request names operations');
const r = await call('console_request_decide', fin, req.id, true, null);
B = await call('console_budget', fin, BP);
assert(r.ok && B.lines.find((l) => l.name === 'Medical și ambulanță').amount === 175000 && dep('Operațiuni').envelope === 1525000, 'finance approves it: the medical line grows to 175.000 €');

// ---------------------------------------------------------------- again, and after a demo reset
const before = await shape();
await db.query('select public._uan_org_seed()');
const again = await shape();
assert(JSON.stringify(again) === JSON.stringify(before), 'running it again changes nothing');
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
await seed();
const after = await shape();
assert(Number(after.depts) === 10 && Number(after.doubled) === 0 && after.teams === before.teams && Number(after.steps) === 54 && after.people === before.people,
  `after a reset and the demo again: the same departments and people, nothing doubled (${after.teams} teams, ${after.people} people)`);
assert(Number(after.total) === Number(S.total), 'and the same approved budget');
const fin2 = (await call('staff_login', '202602')).session;
const amb2 = (await call('console_budget', fin2, BP)).moves.find((m) => m.status === 'pending');
assert(amb2 && amb2.to_dept === 'Operațiuni', 'the ambulance request waits again, for operations');

// ---------------------------------------------------------------- the browser key
for (const f of ['_uan_org_seed()', '_org_team(uuid, text, uuid, integer, text, text[])', '_org_person(uuid, text, text, text, text, uuid)', '_org_step(uuid, integer, uuid, text, uuid, date, boolean, uuid)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL ORGANIZATION CHECKS PASSED');
process.exit(fails ? 1 : 0);
