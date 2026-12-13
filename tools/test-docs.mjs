// Local test of migration 023 with PGlite: UAN docs. Who sees and edits a page (its place, private pages and shares, the
// information classes that sharing can't override), creating sub-pages, saving with versions (one person's saves within
// 10 minutes are one version, someone else's save is never overwritten), comparing and restoring, comments, read
// receipts, archiving a subtree, exports on the record, festivals-only, and what the browser key may call.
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
const login = async (pin) => (await rpc('staff_login', pin)).session;
const owner = await login('999999'), man = await login('202601'), fin = await login('202602'), gate = await login('202603'), ops = await login('202604'), stranger = await login('313131');
const sees = async (s, id) => (await rpc('docs_tree', s)).pages.some((p) => p.id === id);
const blocks = (t) => JSON.stringify([{ id: 'b1', t: 'h1', x: t }, { id: 'b2', t: 'p', x: 'Porțile se deschid la 16:00.' }]);

// ---------------------------------------------------------------- the demo's pages (024)
let seed = (await one(`select public._uan_docs_seed() r`)).r;
const titles = async (ss) => (await rpc('docs_tree', ss)).pages.map((p) => p.title);
assert(seed.ok && seed.seeded && (await one(`select public._uan_docs_seed() r`)).r.seeded === false, 'the demo pages are added once');
assert((await titles(man)).includes('Plan de siguranță') && (await titles(man)).includes('Ședința din 7 decembrie'), 'the edition\'s manager sees the safety plan and the meeting notes');
assert(!(await titles(gate)).includes('Plan de siguranță') && (await titles(gate)).includes('Manualul voluntarului'), 'a scanner sees the volunteer handbook, not the safety plan');
assert((await titles(fin)).includes('Contract scenă: negociere') && !(await titles(ops)).includes('Contract scenă: negociere'), 'the private contract page reaches finance, not the coordinator');
const sp = (await rpc('docs_tree', man)).pages.find((p) => p.title === 'Plan de siguranță');
const spg = await rpc('docs_page', man, sp.id);
assert(spg.versions.length === 4 && spg.comments.length === 1 && (await rpc('docs_version', man, sp.id, 1)).content.length < spg.page.content.length, 'the safety plan has four versions to compare and a comment');
const meet = (await rpc('docs_tree', man)).pages.find((p) => p.title === 'Ședința din 7 decembrie');
assert(JSON.stringify((await rpc('docs_page', man, meet.id)).page.content).includes('class=\\"mention\\"'), 'the meeting notes mention a person');
seed = (await one(`select public._uan_docs_seed_more() r`)).r;
const tm = await rpc('docs_tree', man);
const cdb = tm.pages.find((p) => p.title === 'Contracte furnizori'), adb = tm.pages.find((p) => p.title === 'Advancing artiști');
assert(seed.ok && seed.seeded && cdb && cdb.kind === 'database' && adb, 'the demo adds two databases');
assert((await rpc('docs_page', man, cdb.id)).rows.length === 8 && (await rpc('docs_page', man, cdb.id)).rows[0].props.val > 0, 'supplier contracts carry their values for the manager');
assert(!(await titles(gate)).includes('Contracte furnizori') && (await rpc('docs_page', ops, cdb.id)).error === 'not_found' && (await rpc('docs_page', fin, cdb.id)).rows.length === 8, 'the contracts database (marked contracts) reaches finance and the manager, not the coordinator or the scanners');
const sp2 = await rpc('docs_page', man, (await rpc('docs_tree', man)).pages.find((p) => p.title === 'Plan de siguranță').id);
assert(sp2.signoff.approved.version === 3 && sp2.page.version === 4 && tm.inbox.length === 1, 'the safety plan is approved at v3, and the handbook waits in the manager\'s inbox');
const deal = (await rpc('docs_tree', fin)).pages.find((p) => p.title === 'Contract scenă: negociere');
const dealPg = await rpc('docs_page', fin, deal.id);
assert(dealPg.files.length === 1 && dealPg.files[0].version === 2 && Buffer.from((await rpc('docs_file_get', fin, dealPg.files[0].id, 1)).data, 'base64').toString().startsWith('%PDF'), 'the stage offer is a PDF with two versions');
assert((await one(`select public._uan_docs_seed_more() r`)).r.seeded === false, 'and the second part is added once');

// ---------------------------------------------------------------- creating, and who sees it in its place
let r = await rpc('docs_create', man, JSON.stringify({ event: 'beach-please-2027' }), 'Plan de siguranță', blocks('Plan de siguranță'));
const plan = r.id;
assert(r.ok && plan, 'a manager creates a page in the edition');
assert(await sees(gate, plan) && await sees(fin, plan) && await sees(ops, plan), "everyone on the edition's team sees it, finance too");
assert(!(await sees(stranger, plan)), 'someone not on the edition does not');
assert((await rpc('docs_page', stranger, plan)).error === 'not_found', 'and cannot open it by its id');
r = await rpc('docs_create', stranger, JSON.stringify({ event: 'beach-please-2027' }), 'X', '[]');
assert(r.error === 'permission_denied', "nobody creates a page in an edition they're not on");
assert((await rpc('docs_create', gate, JSON.stringify({}), 'Org', '[]')).error === 'permission_denied', "a scanner can't create an organization page");
const org = (await rpc('docs_create', fin, JSON.stringify({}), 'Proceduri financiare', '[]')).id;
assert(org && await sees(stranger, org), "an organization page is seen by the organization's staff");

// ---------------------------------------------------------------- saving, versions, someone else's work
let pg = await rpc('docs_page', gate, plan);
assert(pg.ok && pg.can.edit && !pg.can.manage && pg.page.version === 1, 'the team edits a page in its place; only its author and who runs the edition manage it');
r = await rpc('docs_save', man, plan, 1, 'Plan de siguranță', '', blocks('Plan de siguranță · v2'));
assert(r.ok && r.version === 2, 'a save is a new version');
r = await rpc('docs_save', gate, plan, 1, 'Plan de siguranță', '', blocks('scris peste'));
assert(r.error === 'changed_meanwhile' && r.version === 2 && r.by, "a save from an old copy is refused: it would overwrite someone else's work");
r = await rpc('docs_save', gate, plan, 2, 'Plan de siguranță', '', blocks('Plan de siguranță · completat de poartă'));
assert(r.ok && r.version === 3, 'saving from the latest version works');
r = await rpc('docs_save', gate, plan, 3, 'Plan de siguranță', '', blocks('Plan de siguranță · încă o frază'));
assert(r.ok && r.version === 3, "a person's saves within 10 minutes stay one version");
assert((await rpc('docs_save', gate, plan, 3, 'Plan de siguranță', '', blocks('Plan de siguranță · încă o frază'))).unchanged, 'saving nothing new changes nothing');
const v2 = await rpc('docs_version', ops, plan, 2);
assert(v2.ok && v2.content[0].x === 'Plan de siguranță · v2', 'anyone who sees the page reads an old version');
r = await rpc('docs_restore', ops, plan, 2);
pg = await rpc('docs_page', ops, plan);
assert(r.ok && pg.page.version === 4 && pg.page.content[0].x === 'Plan de siguranță · v2' && pg.versions[0].note === 'restaurat din v2', 'restoring an old version makes it the newest, with a note');

// ---------------------------------------------------------------- private pages and shares
const priv = (await rpc('docs_create', man, JSON.stringify({ event: 'beach-please-2027' }), 'Negociere scenă', '[]')).id;
r = await rpc('docs_share', gate, priv, 'private', true, '', '[]');
assert(r.error === 'permission_denied', "only the author or who runs the edition changes a page's access");
r = await rpc('docs_share', man, priv, 'private', true, '', JSON.stringify([{ role: 'finance' }, { staff: (await one(`select id from staff where pin = '202604'`)).id, edit: true }]));
assert(r.ok && !(await sees(gate, priv)) && await sees(fin, priv) && await sees(ops, priv), 'a private page reaches only the people, roles and teams it is shared with');
assert(!(await rpc('docs_page', fin, priv)).can.edit && (await rpc('docs_page', ops, priv)).can.edit, 'a share can read or edit');
const sub = (await rpc('docs_create', ops, JSON.stringify({ parent: priv }), 'Anexă', '[]')).id;
assert(sub && await sees(fin, sub) && !(await sees(gate, sub)), 'a sub-page starts with its parent\'s access');

// ---------------------------------------------------------------- information classes beat sharing
r = await rpc('docs_share', man, priv, 'private', true, 'money', JSON.stringify([{ staff: (await one(`select id from staff where pin = '202603'`)).id }]));
pg = await rpc('docs_page', man, priv);
assert(r.ok && !(await sees(gate, priv)) && pg.shares[0].blocked === true, 'a page marked money stays hidden from a scanner even when shared with them, and its author sees why');
assert(await sees(fin, plan) && (await rpc('docs_share', ops, priv, 'private', true, 'money', '[]')).error, "an access coordinator can't change it");
await rpc('docs_share', man, plan, 'scope', true, 'safety', '[]');
assert(await sees(ops, plan) && !(await sees(gate, plan)) && !(await sees(fin, plan)), 'a safety page: who runs the edition and the coordinators, not the scanners, not finance');
assert((await rpc('docs_share', gate, org, 'scope', true, 'money', '[]')).error, "nobody marks a page with a class they can't see");

// ---------------------------------------------------------------- comments, reads, archive, exports
r = await rpc('docs_comment', ops, plan, 'b2', 'Poarta Nord se deschide la 15:30 vinerea.');
pg = await rpc('docs_page', man, plan);
assert(r.ok && pg.comments.length === 1 && pg.comments[0].block === 'b2', 'a comment sits on its block');
assert((await rpc('docs_comment_resolve', man, r.id)).ok && (await rpc('docs_page', man, plan)).comments[0].resolved, 'and is resolved by who can edit the page');
assert(pg.reads.people.some((x) => x.name.startsWith('Radu')) && pg.reads.latest >= 1, 'opening a page records who read which version');
r = await rpc('docs_export_log', man, plan, 'pdf');
assert(r.ok && (await one(`select count(*)::int n from audit_log where action = 'Document exportat'`)).n === 1, 'an export is in the audit log');
assert((await rpc('docs_archive', ops, priv)).ok !== true, 'a coordinator who could edit the page cannot archive it (and, once it is marked money, cannot even see it)');
await rpc('docs_create', man, JSON.stringify({ parent: plan }), 'Rute de evacuare', '[]');
r = await rpc('docs_archive', gate, plan);
assert(r.error, "a scanner can't archive the edition's page");
r = await rpc('docs_archive', man, plan);
assert(r.ok && !(await rpc('docs_tree', man)).pages.some((p) => p.id === plan || p.title === 'Rute de evacuare'), 'archiving takes the page and its sub-pages out of the tree');

// ---------------------------------------------------------------- databases (025): properties, rows, money values
const dbId = (await rpc('docs_create', man, JSON.stringify({ event: 'beach-please-2027' }), 'Contracte furnizori', '[]')).id;
const schema = [{ id: 'st', name: 'Stare', type: 'select', options: [{ id: 'a', name: 'Ciornă' }, { id: 'b', name: 'Semnat' }] }, { id: 'val', name: 'Valoare', type: 'money' },
  { id: 'due', name: 'Termen', type: 'date' }, { id: 'own', name: 'Responsabil', type: 'person' }];
const views = [{ id: 'v1', name: 'Toate', type: 'table' }, { id: 'v2', name: 'Pe stări', type: 'board', group: 'st' }];
assert((await rpc('docs_db_set', ops, dbId, JSON.stringify(schema), JSON.stringify(views))).error === 'class_not_allowed', 'someone without money rights cannot add a money property');
r = await rpc('docs_db_set', man, dbId, JSON.stringify(schema), JSON.stringify(views));
assert(r.ok && (await rpc('docs_page', man, dbId)).page.kind === 'database', 'a page becomes a database with properties and views');
assert((await rpc('docs_db_set', man, dbId, JSON.stringify([{ id: 'x', type: 'formula' }]), '[]')).error === 'bad_input', 'an unknown property type is refused');
const row = (await rpc('docs_row_create', man, dbId, 'Scenă', JSON.stringify({ st: 'a', val: 438000, due: '2027-01-15' }))).id;
await rpc('docs_row_create', ops, dbId, 'Gard', JSON.stringify({ st: 'b', val: 999 }));
let dbm = await rpc('docs_page', man, dbId), dbo = await rpc('docs_page', ops, dbId);
assert(dbm.rows.length === 2 && dbm.rows.find((x) => x.title === 'Scenă').props.val === 438000, 'rows carry their properties');
assert(dbo.rows.every((x) => !('val' in x.props)) && dbo.rows.find((x) => x.title === 'Scenă').props.st === 'a', 'a coordinator sees the rows without their money values');
assert(!('val' in dbm.rows.find((x) => x.title === 'Gard').props), "a money value from someone who can't see money is not kept");
await rpc('docs_props_set', ops, row, JSON.stringify({ st: 'b', val: 1 }));
assert((await rpc('docs_page', man, row)).page.props.val === 438000 && (await rpc('docs_page', man, row)).page.props.st === 'b', "the coordinator's edit changes the state, not the value");
assert(!(await rpc('docs_tree', man)).pages.some((p) => p.id === row), 'rows stay out of the page tree');

// ---------------------------------------------------------------- files with versions
const b64 = Buffer.from('%PDF-1.4 demo').toString('base64');
r = await rpc('docs_file_put', ops, dbId, null, 'oferta-scena.pdf', 'application/pdf', b64, null);
const r2 = await rpc('docs_file_put', man, dbId, r.id, 'oferta-scena-v2.pdf', 'application/pdf', Buffer.from('%PDF-1.4 v2').toString('base64'), 'oferta revizuită');
const fi = await rpc('docs_file', gate, r.id);
assert(r.ok && r2.version === 2 && fi.versions.length === 2 && fi.file.name === 'oferta-scena-v2.pdf', 'a new upload stacks on the old one; both versions stay');
assert(Buffer.from((await rpc('docs_file_get', gate, r.id, 1)).data, 'base64').toString() === '%PDF-1.4 demo', 'any version can be downloaded');
assert((await rpc('docs_file_get', stranger, r.id, null)).error === 'not_found', "a file follows its page's access");

// ---------------------------------------------------------------- sign-off, templates, search
const manId = (await one(`select id from staff where pin = '202601'`)).id, opsId = (await one(`select id from staff where pin = '202604'`)).id;
assert((await rpc('docs_signoff_request', gate, dbId, opsId, '')).error === 'bad_approver', 'only someone who manages the page can approve it');
r = await rpc('docs_signoff_request', gate, dbId, manId, 'Pentru ședința de luni');
let pgs = await rpc('docs_page', man, dbId);
assert(r.ok && pgs.signoff.open.mine && (await rpc('docs_tree', man)).inbox.some((x) => x.page === dbId), 'the approver sees the request in their inbox');
assert((await one(`select count(*)::int n from notifications where title like 'De aprobat:%'`)).n === 1, 'and gets a notification');
assert((await rpc('docs_signoff_decide', gate, r.id, true, '')).error === 'permission_denied', 'only the approver decides');
await rpc('docs_signoff_decide', man, r.id, true, 'OK');
pgs = await rpc('docs_page', gate, dbId);
assert(pgs.signoff.approved && pgs.signoff.approved.version === pgs.page.version && !pgs.signoff.open, 'the approved version is recorded');
assert((await rpc('docs_style', gate, dbId, 'shield', 'sun', true)).error === 'permission_denied' && (await rpc('docs_style', man, dbId, 'shield', 'sun', true)).ok, 'only who manages a page makes it a template');
assert((await rpc('docs_tree', gate)).pages.find((p) => p.id === dbId).template === true, 'templates are marked in the tree');
const hits = (await rpc('docs_search', gate, 'evacuare')).hits;
assert((await rpc('docs_search', man, 'Pentru ședința')).ok && hits.every((h) => h.title !== 'Plan de siguranță'), 'search reaches only pages the person may see');
assert((await rpc('docs_search', man, 'porțile nord')).hits.length >= 1, 'search finds words inside pages');

// ---------------------------------------------------------------- festivals only; the browser key
const sun = (await rpc('docs_create', man, JSON.stringify({ event: 'sunset-session' }), 'Sunset', '[]')).id;
await db.exec(`insert into settings(key, value) values ('uan_festivals_only', 'on') on conflict (key) do update set value = 'on'`);
assert(!(await sees(owner, sun)), "with festivals only, a small event's pages are hidden too");
await db.exec(`update settings set value = 'off' where key = 'uan_festivals_only'`);
for (const f of ['_doc_sees(staff, doc_pages)', '_doc_class_ok(staff, text, uuid)', '_doc_edits(staff, doc_pages)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL DOCS CHECKS PASSED');
process.exit(fails ? 1 : 0);
