// Local test of migration 027 with PGlite: UAN's screens connected. A to-do in a page given to someone becomes a plan step
// (on their Home, in the plan, on the team's page) and ticking it anywhere ticks it everywhere; its title follows the line.
// Who may give a task (who runs the edition, a team's lead within the team, anyone to themselves), to whom (someone on the
// edition who may see the page). Team leads manage their team's steps. Decisions as records, withdrawn with their block.
// The team's planning page, the person's teams, the links between pages and screens, mentions and comments notifying
// people, the demo's seed (and after a reset), and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const files = readdirSync(DIR).filter((f) => /^\d{3}_/.test(f)).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');
  insert into public.staff(name, role, pin) values ('Nou · Poartă', 'gate', '313131');`);

const rpc = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const seeds = async () => {
  for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed']) await one(`select public.${f}() r`);
};

// ---------------------------------------------------------------- the demo's seed
await seeds();
await db.exec(`update staff set pin = '717171' where name like 'Maria Ionescu%'; update staff set pin = '727272' where name like 'Tudor Văduva%';
  update staff set pin = '737373' where name like 'Victor Enache%';`);
const login = async (pin) => (await rpc('staff_login', pin)).session;
const man = await login('202601'), fin = await login('202602'), ops = await login('202604'), maria = await login('717171'), tudor = await login('727272'),
  victor = await login('737373'), stranger = await login('313131');
const id = async (pin) => (await one(`select id from staff where pin = $1`, [pin])).id;
const [manId, finId, opsId, mariaId, tudorId] = [await id('202601'), await id('202602'), await id('202604'), await id('717171'), await id('727272')];
const cosId = (await one(`select id from staff where name like 'Cosmin Lazăr%'`)).id;
const team = async (name) => (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = 'beach-please-2027' and t.name = $1`, [name])).id;
const [nord, sud, sec, prod] = [await team('Porțile Nord'), await team('Porțile Sud'), await team('Securitate și acces'), await team('Producție')];
const page = async (title) => (await one(`select id from doc_pages where title = $1 and archived_at is null`, [title])).id;
const meet = await page('Ședința din 7 decembrie'), gates = await page('Instrucțiuni Porțile Nord'), mont = await page('Montajul scenelor'), cdb = await page('Contracte furnizori');
const seeded = (await one(`select public._uan_links_seed() r`)).r;
assert(seeded.ok && seeded.tasks === 8 && seeded.decisions >= 4, 'the demo gives the meeting\'s, the gates\' and the production page\'s to-dos to people, with four decisions on record');
let L = await rpc('docs_links', man, meet);
assert(L.tasks.n7 && L.tasks.n7.assignee === opsId && L.tasks.n7.team_name === 'Porțile Nord' && L.tasks.n6.done && L.decisions.n3 && L.decisions.n4.team === nord,
  'the meeting notes: Radu\'s to-do is a task of the North gates, one is done, two decisions recorded (one for the North gates)');
assert(L.edition && L.edition.people.length > 5 && L.edition.teams.length >= 6 && L.edition.steps.length > 10, 'an edition\'s page knows who can be given a task, the teams and the plan\'s steps');
const step = (await rpc('console_home', ops)).events.find((e) => e.slug === 'beach-please-2027').plan.find((t) => t.key === L.tasks.n7.key);
assert(step && step.doc === meet && step.block === 'n7' && step.team_name === 'Porțile Nord' && step.assignee === opsId && !step.title.includes('@'),
  'it is on Radu\'s Home as his step, with its page, its line and its team, the mention read as a name');
assert((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'assignment' and link = $2`, [opsId, `#/docs/${meet}?b=n7`])).n > 0, 'Radu was told, with a link to the line');

// ---------------------------------------------------------------- ticking anywhere ticks it everywhere; the title follows the line
let r = await rpc('console_task', ops, 'beach-please-2027', L.tasks.n7.key, true, null);
assert(r.ok && (await rpc('docs_links', man, meet)).tasks.n7.done, 'ticked in the plan, the page shows it done');
r = await rpc('console_task', ops, 'beach-please-2027', L.tasks.n7.key, false, null);
let pg = await rpc('docs_page', man, meet);
const content = pg.page.content.map((b) => (b.id === 'n8' ? { ...b, x: 'Bugetul de producție revizuit, cu montajul inclus' } : b));
r = await rpc('docs_save', man, meet, pg.page.version, pg.page.title, 'people', JSON.stringify(content));
assert(r.ok && (await one(`select title from event_steps where doc_page = $1 and doc_block = 'n8'`, [meet])).title === 'Bugetul de producție revizuit, cu montajul inclus', 'editing the line renames the task');

// ---------------------------------------------------------------- giving a task: who may, to whom
pg = await rpc('docs_page', man, meet);
const c2 = [...pg.page.content, { id: 'n12', t: 'todo', x: 'Lista de rezerve pentru Nord, vineri' }, { id: 'n13', t: 'todo', x: 'Verifică stațiile radio' }];
await rpc('docs_save', man, meet, pg.page.version, pg.page.title, 'people', JSON.stringify(c2));
const before = Number((await one(`select count(*) n from notifications where staff_id = $1`, [mariaId])).n);
r = await rpc('docs_task_set', man, meet, 'n12', 'Lista de rezerve pentru Nord, vineri', mariaId, '2027-07-09', nord);
const t12 = await one(`select * from event_steps where doc_page = $1 and doc_block = 'n12'`, [meet]);
assert(r.ok && t12.assignee === mariaId && t12.team_id === nord && t12.role === 'gate' && t12.phase === 'ziua', 'the edition\'s manager gives a to-do to a scanner: a step of the festival days, for the North gates');
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'assignment'`, [mariaId])).n) > 0
  && Number((await one(`select count(*) n from notifications where staff_id = $1`, [mariaId])).n) === before + 1, 'and she is told once');
assert((await rpc('docs_task_set', maria, meet, 'n13', 'Verifică stațiile radio', opsId, null, null)).error === 'permission_denied', 'a scanner cannot give a task to someone else');
const mBefore = Number((await one(`select count(*) n from notifications where staff_id = $1`, [mariaId])).n);
r = await rpc('docs_task_set', maria, meet, 'n13', 'Verifică stațiile radio', mariaId, null, null);
assert(r.ok && Number((await one(`select count(*) n from notifications where staff_id = $1`, [mariaId])).n) === mBefore, 'but takes one herself, and is not told about it');
assert((await rpc('docs_task_set', ops, gates, 'g2', 'Deschide scannerul', tudorId, '2027-07-07', nord)).ok, 'the North gates\' lead gives a task to someone in his team');
const ioanaId = await id('202603');
assert((await rpc('docs_task_set', ops, meet, 'n14', 'Fă check-in la post', ioanaId, null, nord)).error === 'permission_denied', 'but not to someone outside it');
assert((await rpc('docs_task_set', ops, gates, 'g3', 'Fă check-in la post', finId, null, nord)).error === 'permission_denied', 'nor to finance: it reads the team\'s page (035: reading is wide), but isn\'t in the team');
const deal = await page('Contract scenă: negociere');
assert((await rpc('docs_task_set', man, deal, 'c4', 'Răspunsul furnizorului', opsId, null, null)).error === 'cannot_see_page', 'a task goes only to someone who may open its page');
assert((await rpc('docs_task_set', man, await page('Cum facem plățile către furnizori'), 'f2', 'Comanda aprobată', finId, null, null)).error === 'no_edition', 'an organization page has no plan to put a task in');
assert((await rpc('docs_task_set', stranger, meet, 'n12', 'x y z', mariaId, null, null)).error === 'not_found', 'someone not on the edition cannot see the page');

// ---------------------------------------------------------------- a team's lead manages the team's steps
const g2 = (await rpc('docs_links', ops, gates)).tasks.g2.key;
assert((await rpc('console_step_due', ops, 'beach-please-2027', g2, '2027-07-08')).ok, 'the team\'s lead moves a team step\'s date');
assert((await rpc('console_step_due', fin, 'beach-please-2027', g2, '2027-07-08')).error === 'permission_denied', 'finance does not');
assert((await rpc('console_task', ops, 'beach-please-2027', g2, null, mariaId)).ok, 'the lead hands it to another member');
assert((await rpc('console_task', ops, 'beach-please-2027', g2, null, finId)).error === 'permission_denied', 'not to someone outside the team');
r = await rpc('console_team_task_add', ops, sud, 'Barierele de la Sud verificate', cosId, '2027-07-06');
assert(r.ok && (await one(`select team_id from event_steps where id = $1`, [r.key.slice(2)])).team_id === sud, 'the security lead adds a task to the South gates, a team under his');
assert((await rpc('console_team_task_add', maria, nord, 'Ceva', mariaId, null)).error === 'permission_denied', 'a member does not');
assert((await rpc('console_team_task_add', ops, nord, 'Ceva de făcut', finId, null)).error === 'not_in_team', 'and the lead gives it within the team');
assert((await rpc('console_step_remove', ops, 'beach-please-2027', r.key)).ok, 'the lead takes a team step out');

// ---------------------------------------------------------------- the team's page, the person's teams
let T = await rpc('console_team', ops, nord);
assert(T.ok && T.can.manage && T.path.map((x) => x.name).join() === 'Securitate și acces' && T.subteams.length === 2, 'the North gates\' page: under Security and access, with its two shifts');
assert(T.tasks.some((t) => t.key === L.tasks.n7.key && t.doc && t.doc.id === meet) && T.tasks.some((t) => t.title.startsWith('Numără brățările')), 'its tasks, from the meeting and from its own page, each with its line');
assert(T.decisions.some((d) => d.block === 'n4') && T.decisions.some((d) => d.block === 'g8') && T.docs.some((d) => d.id === gates), 'its decisions and its pages');
assert(T.members.some((m) => m.id === mariaId && m.open >= 1) && T.members.some((m) => m.id === opsId && m.lead), 'its people, with their open tasks and the lead');
assert((await rpc('console_team', ops, sec)).tasks.some((t) => t.team === nord), 'the security team\'s page holds its sub-teams\' tasks');
assert(!(await rpc('console_team', maria, nord)).can.manage && (await rpc('console_team', maria, nord)).can.member, 'a member reads it, the lead manages it');
assert((await rpc('console_team', stranger, nord)).error === 'not_found', 'someone not on the edition cannot open it');
const mine = (await rpc('console_my_teams', ops)).teams;
assert(mine.some((t) => t.id === nord && t.lead && t.open >= 2) && mine.some((t) => t.id === sec), 'Radu\'s teams, with their open tasks');
assert((await rpc('console_team', victor, prod)).can.manage && (await rpc('console_team', victor, prod)).tasks.length === 4, 'the production area manager leads production, with its four tasks');

// ---------------------------------------------------------------- decisions: records that follow their block
let U = await rpc('uan_links', man, 'beach-please-2027');
assert(U.decisions.some((d) => d.block === 'n3' && d.by.startsWith('Andreea')) && U.teams.find((t) => t.id === nord).decisions >= 2, 'the edition lists its decisions, and each team counts its own');
pg = await rpc('docs_page', man, meet);
const noN4 = pg.page.content.filter((b) => b.id !== 'n4');
await rpc('docs_save', man, meet, pg.page.version, pg.page.title, 'people', JSON.stringify(noN4));
assert(!(await rpc('uan_links', man, 'beach-please-2027')).decisions.some((d) => d.block === 'n4'), 'a decision taken out of its page is withdrawn');
pg = await rpc('docs_page', man, meet);
await rpc('docs_save', man, meet, pg.page.version, pg.page.title, 'people', JSON.stringify([...pg.page.content, { id: 'n4', t: 'decision', x: 'Porțile Nord se deschid la 15:00 vinerea.', team: nord }]));
U = await rpc('uan_links', man, 'beach-please-2027');
assert(U.decisions.some((d) => d.block === 'n4' && d.body.includes('15:00') && d.team === nord), 'put back, changed, it is on record again');
r = await rpc('docs_create', man, JSON.stringify({ event: 'beach-please-2027' }), 'Negociere privată', JSON.stringify([{ id: 'p1', t: 'decision', x: 'Oferta finală: 600.000 €' }]));
await rpc('docs_share', man, r.id, 'private', false, '', '[]');
assert((await rpc('uan_links', man, 'beach-please-2027')).decisions.some((d) => d.page === r.id) && !(await rpc('uan_links', ops, 'beach-please-2027')).decisions.some((d) => d.page === r.id),
  'a decision in a private page stays with those who may open it');

// ---------------------------------------------------------------- links between pages and screens
U = await rpc('uan_links', ops, 'beach-please-2027');
assert(U.refs.some((x) => x.target === 'harta' && x.id === gates) && U.refs.some((x) => x.target === 'ture'), 'the map and the shifts know the gates\' page links to them');
r = await rpc('docs_create', ops, JSON.stringify({ event: 'beach-please-2027' }), 'Briefing Nord', JSON.stringify([{ id: 'x1', t: 'p', x: `Echipa: <a href="#/e/beach-please-2027/echipe/${nord}" class="xref">Porțile Nord</a>, pasul <a href="#/e/beach-please-2027/plan?step=${L.tasks.n7.key}" class="xref">SecurPro</a>` }]));
U = await rpc('uan_links', ops, 'beach-please-2027');
assert((await rpc('console_team', ops, nord)).linked.some((x) => x.id === r.id) && U.refs.some((x) => x.target === `plan?step=${L.tasks.n7.key}`), 'a team and a plan step list the pages that link to them');
assert((await rpc('docs_links', man, cdb)).backlinks.some((x) => x.id === mont), 'the contracts database knows the production page links to it');
assert((await rpc('docs_page', man, cdb)).rows.find((x) => x.title === 'Generatoare și distribuție').props.dl.startsWith('c-'), 'a contract carries its delivery step');

// ---------------------------------------------------------------- mentions and comments
const mention = (sid, n) => `<span class="mention" data-p="${sid}" contenteditable="false">@${n}</span> verifică`;
const finN = async (kind) => Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = $2`, [finId, kind])).n);
pg = await rpc('docs_page', man, meet);
let m0 = await finN('mention');
await rpc('docs_save', man, meet, pg.page.version, pg.page.title, 'people', JSON.stringify([...pg.page.content, { id: 'z1', t: 'p', x: mention(finId, 'Mihai') }]));
assert(await finN('mention') === m0 + 1, 'mentioning Mihai in a page tells him');
pg = await rpc('docs_page', man, meet);
await rpc('docs_save', man, meet, pg.page.version, pg.page.title, 'people', JSON.stringify([...pg.page.content, { id: 'z2', t: 'p', x: 'încă un rând' }]));
assert(await finN('mention') === m0 + 1, 'saving again does not tell him twice');
const priv = await page('Negociere privată');
pg = await rpc('docs_page', man, priv);
const opsM = Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'mention'`, [opsId])).n);
await rpc('docs_save', man, priv, pg.page.version, pg.page.title, '', JSON.stringify([...pg.page.content, { id: 'p2', t: 'p', x: mention(opsId, 'Radu') }]));
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'mention'`, [opsId])).n) === opsM, 'someone who may not open the page is not told about it');
const manN = async (kind) => Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = $2`, [manId, kind])).n);
m0 = await manN('mention');
await rpc('docs_comment', ops, gates, 'g5', 'Andreea, avem buget pentru încă un post?', JSON.stringify([manId, finId]));
assert(await manN('mention') === m0 + 1, 'a comment mentions someone');
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'mention' and title like '%comentariu%'`, [finId])).n) === 1, 'and finance, who may open a team\'s page since 035 (reading is wide)');
const opsC = Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'comment'`, [opsId])).n);
await rpc('docs_comment', man, gates, 'g5', 'Da, unul.', '[]');
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and kind = 'comment'`, [opsId])).n) === opsC + 1, 'a reply reaches the page\'s author and the discussion');

// ---------------------------------------------------------------- dropping a task; icons; the browser key
assert((await rpc('docs_task_drop', maria, meet, 'n12')).error === 'permission_denied', 'the person given a task cannot drop it');
r = await rpc('docs_task_drop', man, meet, 'n12');
assert(r.ok && r.removed && !(await one(`select count(*) n from event_steps where doc_page = $1 and doc_block = 'n12'`, [meet])).n, 'the manager turns it back into a plain to-do');
pg = await rpc('docs_page', man, meet);
await rpc('docs_save', man, meet, pg.page.version, pg.page.title, 'megaphone', JSON.stringify(pg.page.content));
assert((await rpc('docs_page', man, meet)).page.icon === 'megaphone', 'a page keeps an icon with a long name');
for (const f of ['_doc_plain(text)', '_team_tree(uuid)', '_works_on(staff, uuid)', '_uan_links_seed()', '_plan(events)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['docs_task_set(text, uuid, text, text, uuid, date, uuid)', 'console_team(text, uuid)', 'uan_links(text, text)', 'docs_links(text, uuid)', 'console_my_teams(text)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}

// ---------------------------------------------------------------- after a demo reset, the demo's tasks come back
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
assert(!Number((await one(`select count(*) n from event_steps`)).n), 'reset-demo.sql clears the plan\'s own steps');
await seeds();
const man2 = await login('202601');
L = await rpc('docs_links', man2, meet);
assert(L.tasks.n7 && L.tasks.n11 && (await rpc('docs_links', man2, gates)).tasks.g9, 'and the demo seed gives the same lines their tasks again');

console.log(fails ? `\n${fails} FAILED` : '\nALL LINK CHECKS PASSED');
process.exit(fails ? 1 : 0);
