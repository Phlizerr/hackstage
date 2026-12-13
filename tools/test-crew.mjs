// Local test of migration 030 with PGlite: UAN's workforce. Crew as records in teams (import with re-imports by the form's
// id, statuses, papers, "ready"), who manages them (who runs the edition, the team's leads; phone numbers only to them), the
// rota (shifts per team and day, placing confirmed people, never twice at once), check-in and out and the hours, accreditation
// requests only for the ready, the coverage with the gate posts, the demo's seed, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
await db.query(`select public._showcase_seed()`);

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await call('staff_login', pin)).session;
const BP = 'beach-please-2027';

// ---------------------------------------------------------------- the demo's workforce
let r = await call('_uan_crew_seed');
assert(r.ok && r.crew === 462 && r.placed > 300 && (await call('_uan_crew_seed')).seeded === false, 'the demo adds the bars, cleaning and volunteers, 462 people, once');
await db.exec(`update staff set pin = '747474' where name like 'Cătălina Dumitru%'; update staff set pin = '717171' where name like 'Maria Ionescu%';`);
const man = await login('202601'), fin = await login('202602'), ops = await login('202604'), bia = await login('202605'), cat = await login('747474'), maria = await login('717171');
const team = async (n) => (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = $1 and t.name = $2`, [BP, n])).id;
const [bar, vol, nord] = [await team('Baruri'), await team('Voluntari'), await team('Porțile Nord')];
let C = await call('console_crew', man, BP);
const vols = C.crew.filter((c) => c.team === vol);
assert(C.ok && C.days.length === 5 && vols.length === 420 && vols.filter((c) => c.ready).length === 85, 'the edition\'s manager sees 420 volunteer applications, 85 ready');
const barNeed = C.shifts.filter((x) => x.team === bar && x.day === 1).reduce((a, x) => a + x.need, 0);
const barPlaced = C.shifts.filter((x) => x.team === bar && x.day === 1).reduce((a, x) => a + x.people.length, 0);
assert(barNeed === 140 && barPlaced === 12 && C.gates.length > 0, 'the bars need 140 a day and have 12 so far; the gate posts are beside');
assert(C.crew.every((c) => c.hours >= 0) && C.crew.every((c) => c.worked === 0), 'nobody has worked yet');
const cB = await call('console_crew', cat, BP);
assert(cB.ok && cB.crew.every((c) => c.team === bar) && cB.crew.length === 12 && cB.crew[0].phone, 'the bars\' lead sees her team, with phone numbers');
assert((await call('console_crew', maria, BP)).error === 'permission_denied' && (await call('console_crew', fin, BP)).error === 'permission_denied', 'a scanner and finance do not manage crew');
assert((await call('console_modules', cat, BP)).crew && !(await call('console_modules', maria, BP)).crew, 'the workforce tabs follow who may see them');

// ---------------------------------------------------------------- adding and importing
r = await call('crew_add', cat, BP, bar, JSON.stringify([{ name: 'Petra Ionescu', phone: '0700 999 001', kind: 'contractor', company: 'BarPro Events' }, { name: 'X', kind: 'contractor' }]));
assert(r.ok && r.added === 1 && r.refused.length === 1 && r.refused[0].line === 2, 'the bars\' lead adds a bartender; a line without a name is returned');
assert((await call('crew_add', cat, BP, vol, JSON.stringify([{ name: 'Altcineva Nou' }]))).error === 'permission_denied', 'but not to the volunteers');
r = await call('crew_add', bia, BP, vol, JSON.stringify([{ name: 'Mara Pop', phone: '0700 999 002', ext_ref: 'form-9001' }, { name: 'Ilie Mara', ext_ref: 'form-0001' }]));
assert(r.added === 1 && r.updated === 1, 'importing the form again: new applications added, known ones updated');
const mara = (await one(`select * from crew where ext_ref = 'form-9001'`));
assert(mara.status === 'applied' && mara.kind === 'volunteer', 'a volunteer starts as applied');

// ---------------------------------------------------------------- statuses and papers
assert((await call('crew_set', cat, [mara.id], JSON.stringify({ status: 'confirmed' }))).error === 'permission_denied', 'only the volunteers\' lead moves a volunteer');
assert((await call('crew_set', bia, [mara.id], JSON.stringify({ status: 'confirmed', contract_ok: true, training_ok: true }))).ok, 'Bianca confirms Mara, with her contract and training');
C = await call('console_crew', bia, BP);
let m = C.crew.find((c) => c.id === mara.id);
assert(m.status === 'confirmed' && !m.ready, 'without the photo she is not ready');
r = await call('crew_credential', bia, [mara.id], 'staff');
assert(r.error === 'not_ready', 'no papers, no accreditation request');
await call('crew_set', bia, [mara.id], JSON.stringify({ photo_ok: true }));
const credType = C.cred_types[0].key;
r = await call('crew_credential', bia, [mara.id], credType);
assert(r.ok && r.requested === 1 && (await one(`select k.holder_name from crew c join credentials k on k.id = c.credential_id where c.id = $1`, [mara.id])).holder_name === 'Mara Pop', 'ready, her accreditation is requested from the office, under her name');
assert((await call('crew_credential', bia, [mara.id], credType)).error === 'not_ready', 'and not twice');
const many = vols.filter((c) => c.status === 'screened').slice(0, 5).map((c) => c.id);
assert((await call('crew_set', bia, many, JSON.stringify({ status: 'offered' }))).changed === 5, 'five screened volunteers get an offer at once');

// ---------------------------------------------------------------- the rota
r = await call('crew_shift_set', cat, BP, JSON.stringify({ team: bar, day: 1, starts: '18:00', ends: '02:00', place: 'Bar VIP', need: 6 }));
const vip = r.id;
assert(r.ok, 'the bars\' lead adds a VIP bar shift, 18:00–02:00');
assert((await call('crew_shift_set', cat, BP, JSON.stringify({ team: vol, day: 1, starts: '10:00', ends: '12:00', need: 2 }))).error === 'permission_denied', 'not one for the volunteers');
assert((await call('crew_shift_set', cat, BP, JSON.stringify({ team: bar, day: 9, starts: '10:00', ends: '12:00', need: 2 }))).error === 'bad_input', 'only on the edition\'s days');
const petra = (await one(`select id from crew where name = 'Petra Ionescu'`)).id;
assert((await call('crew_assign', cat, vip, petra, true)).ok, 'Petra goes on the VIP bar');
const lead = (await call('console_crew', cat, BP)).crew.find((c) => c.name !== 'Petra Ionescu' && c.shifts > 0).id;
r = await call('crew_assign', cat, vip, lead, true);
assert(r.error === 'overlap' && r.with.startsWith('Baruri 14:00'), 'a bar lead already on 14:00–22:00 cannot also do 18:00–02:00');
const applied = vols.find((c) => c.status === 'applied').id;
assert((await call('crew_assign', bia, (await one(`select id from crew_shifts where team_id = $1 and day_no = 1 order by starts limit 1`, [vol])).id, applied, true)).error === 'not_confirmed', 'only confirmed people go on the rota');
assert((await call('crew_check', cat, vip, petra, 'in')).ok && (await call('crew_check', cat, vip, petra, 'out')).ok, 'checked in and out at the post');
await db.query(`update crew_assignments set checked_in_at = now() - interval '8 hours', checked_out_at = now() where shift_id = $1 and crew_id = $2`, [vip, petra]);
m = (await call('console_crew', cat, BP)).crew.find((c) => c.id === petra);
assert(Number(m.worked) === 8 && Number(m.hours) === 8, 'her hours come from the check-in and check-out');
assert((await call('crew_check', maria, vip, petra, 'in')).error === 'permission_denied', 'a scanner does not check the bars\' crew in');
await call('crew_set', cat, [petra], JSON.stringify({ status: 'withdrawn' }));
assert(!(await one(`select 1 from crew_assignments where crew_id = $1`, [petra])), 'someone who withdraws leaves the rota');
assert((await call('crew_shift_remove', cat, vip)).ok, 'a shift can be taken out');

// ---------------------------------------------------------------- the browser key
for (const f of ['_crew_manages(staff, uuid)', '_uan_crew_seed()', '_shift_overlap(time, time, time, time)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['console_crew(text, text)', 'crew_assign(text, uuid, uuid, boolean)', 'crew_credential(text, uuid[], text)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}
console.log(fails ? `\n${fails} FAILED` : '\nALL WORKFORCE CHECKS PASSED');
process.exit(fails ? 1 : 0);
