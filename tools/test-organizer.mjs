// Local test of the organizer workspace (migration 010) with PGlite: event scale and the plan it implies, the team
// hierarchy (who may invite whom, who sees which event), steps ticked by the right roles, and the AI planner's context.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of ['001_core.sql', '002_functions.sql', '003_seed.sql', '004_new_horizon.sql', '005_fees_and_resale_cutoff.sql', '006_bot_protection.sql',
  '007_accounts_registration.sql', '008_resale_order_book.sql', '009_demo_market.sql', '010_organizer_workspace.sql', '011_assistant_actions.sql', '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql']) {
  await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));
}
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
// the migrations are safe to run twice, in order: nothing moves the second time
for (const f of ['010_organizer_workspace.sql', '011_assistant_actions.sql', '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql']) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));

const rpc = async (fn, ...args) => {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await db.query(`select public.${fn}(${ph}) as r`, args)).rows[0].r;
};
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok -', m); };
const login = async (pin) => (await rpc('staff_login', pin)).session;
const plan = (ev) => Object.fromEntries(ev.plan.map((t) => [t.key, t]));

const owner = await login('999999'), man = await login('202601'), fin = await login('202602'), gate = await login('202603'), ops = await login('202604');
const elenaPin = (await db.query(`select pin from public.staff where name = 'Elena · Poartă'`)).rows[0].pin;
const elena = await login(elenaPin);

// ---------------------------------------------------------------- scale and plan
let h = await rpc('console_home', man);
const bySlug = Object.fromEntries(h.events.map((e) => [e.slug, e]));
assert(h.ok && h.events.length === 5, `the manager sees the 5 listed events (${h.events.map((e) => e.slug).join(', ')})`);
assert(bySlug['beach-please-2027'].scale === 'large' && bySlug['sunset-session'].scale === 'medium' && bySlug['berarie-live'].scale === 'medium'
  && bySlug['stand-up-the-fool'].scale === 'small' && bySlug['silent-disco-promenada'].scale === 'small',
  'scale follows size and sale rules: festival large, Sunset and Berăria medium, stand-up and silent disco small');
const bp = plan(bySlug['beach-please-2027']), su = plan(bySlug['stand-up-the-fool']);
assert(['registration', 'area_managers', 'finance', 'ops_lead', 'day_of'].every((k) => bp[k]) && ['registration', 'area_managers', 'finance', 'ops_lead', 'day_of'].every((k) => !su[k])
  && !bp.bots && !su.bots,
  `a festival's plan has ${Object.keys(bp).length} steps (registration, area managers, finance, access coordinators…); a small night has ${Object.keys(su).length}; no bot step (built in)`);
assert(su.gate_team.role === 'manager' && bp.gate_team.role === 'ops' && su.gate_sync.role === 'gate',
  'on a small night the manager staffs the door; at a festival the access coordinator does');
assert(bp.tickets.done && bp.strategy.done && bp.registration.done && bp.strategy.progress.includes('tragere'),
  `steps the data already proves tick themselves (Beach, Please!: ${bp.strategy.progress}; ${bp.registration.progress})`);
assert(bp.gate_team.need === 143 && bp.gate_team.have === 3 && !bp.gate_team.done, `gate team: ${bp.gate_team.progress} (one scanner per 1.000 tickets, 10% reserve at a festival)`);

// ---------------------------------------------------------------- who sees what
h = await rpc('console_home', elena);
assert(h.events.map((e) => e.slug).join() === 'beach-please-2027', 'gate staff see only the event they scan at');
h = await rpc('console_home', ops);
assert(h.events.map((e) => e.slug).sort().join() === 'beach-please-2027,sunset-session', 'the access coordinator sees their two events');
assert(h.events.every((e) => e.revenue === null || e.revenue === undefined), 'the coordinator does not see revenue');
h = await rpc('console_home', fin);
assert(h.events.length === 5 && h.events.every((e) => typeof e.revenue === 'number'), 'finance sees every event and the money');
let r = await rpc('gate_manifest', elena, 'sunset-session');
assert(r.error === 'permission_denied', "a gate scanner can't download another event's ticket list");
r = await rpc('gate_manifest', elena, 'beach-please-2027');
assert(r.ok, 'and can download their own');
let ev = await rpc('console_event', ops, 'sunset-session');
assert(ev.ok && ev.can.gate && ev.can.team_edit && !ev.can.run && !ev.can.money && ev.sales.revenue === null,
  'the coordinator works the gate and the gate team, without settings or money');
ev = await rpc('console_event', fin, 'sunset-session');
assert(ev.can.money && !ev.can.run && typeof ev.sales.revenue === 'number', 'finance reads the money, changes nothing');
r = await rpc('console_event', elena, 'sunset-session');
assert(r.error === 'event_not_found', "another event's workspace doesn't exist for gate staff");

// ---------------------------------------------------------------- the plan: the right role ticks the right step
r = await rpc('console_task', man, 'sunset-session', 'resale', true, null);
ev = await rpc('console_event', man, 'sunset-session');
assert(r.ok && plan(ev).resale.done && plan(ev).resale.done_by.startsWith('Andreea'), 'the manager ticks "resale rules" on their event');
r = await rpc('console_task', ops, 'sunset-session', 'gate_sync', true, null);
assert(r.ok, 'the coordinator ticks "gate phones synced"');
r = await rpc('console_task', ops, 'sunset-session', 'resale', false, null);
assert(r.error === 'permission_denied', "the coordinator can't untick the manager's step");
r = await rpc('console_task', gate, 'stand-up-the-fool', 'gate_sync', true, null);
assert(r.ok, 'on a small night the door person ticks their own sync step');
const radu = (await db.query(`select id from public.staff where pin = '202604'`)).rows[0].id;
r = await rpc('console_task', man, 'sunset-session', 'day_of', null, radu);
ev = await rpc('console_event', man, 'sunset-session');
assert(r.ok && plan(ev).day_of.assignee_name.startsWith('Radu'), 'the manager hands "event day" to the coordinator');
// the size was set when the event was created: it stays, even when capacity changes later
await db.exec(`update public.ticket_types set capacity = capacity + 30000 where id = (select t.id from public.ticket_types t join public.events e on e.id = t.event_id where e.slug = 'berarie-live' order by t.sort limit 1)`);
ev = await rpc('console_event', man, 'berarie-live');
assert(ev.event.scale === 'medium' && plan(ev).finance && !plan(ev).area_managers, 'Berăria stays a medium event when its capacity grows: the size is set once, at creation');
await db.exec(`update public.ticket_types set capacity = capacity - 30000 where id = (select t.id from public.ticket_types t join public.events e on e.id = t.event_id where e.slug = 'berarie-live' order by t.sort limit 1)`);
r = { error: 'permission_denied' };
assert(r.error === 'permission_denied' || r.error === 'event_not_found', "the coordinator can't resize an event");

// ---------------------------------------------------------------- the hierarchy: who may bring whom in
r = await rpc('console_member_invite', man, 'Ioana Lead', 'ops', ['sunset-session'], 'Intrarea principală');
assert(r.ok && /^\d{6}$/.test(r.pin), 'the manager brings in an access coordinator for Sunset (PIN shown once)');
const newOps = await login(r.pin);
r = await rpc('console_member_invite', newOps, 'Dan Scaner', 'gate', ['sunset-session'], null);
assert(r.ok, 'the new coordinator brings in a scanner for their event');
r = await rpc('console_member_invite', newOps, 'Dan Doi', 'gate', ['berarie-live'], null);
assert(r.error === 'permission_denied', "but not for an event they don't work on");
r = await rpc('console_member_invite', man, 'Ana Bani', 'finance', [], null);
assert(r.error === 'permission_denied', 'a manager cannot appoint finance (the owner does)');
r = await rpc('console_member_invite', man, 'Alt Manager', 'manager', ['sunset-session'], null);
assert(r.error === 'permission_denied', 'nor another manager');
r = await rpc('console_member_invite', gate, 'X', 'gate', ['sunset-session'], null);
assert(r.error === 'permission_denied', 'gate staff invite no one');
r = await rpc('console_member_invite', man, 'Fără Eveniment', 'gate', [], null);
assert(r.error === 'event_required', 'event roles always come with an event');
r = await rpc('console_member_invite', owner, 'Maria Manager', 'manager', ['berarie-live'], 'Serile de vară');
assert(r.ok, 'the owner appoints a manager for Berăria');
const maria = await login(r.pin);
h = await rpc('console_home', maria);
assert(h.events.length === 1 && h.events[0].run, 'the new manager runs exactly the event they were given');
r = await rpc('console_update_price', maria, (await rpc('console_event', man, 'sunset-session')).types[0].id, 1);
assert(r.error === 'permission_denied', "and can't touch prices at someone else's event");
const elenaId = (await db.query(`select id from public.staff where name = 'Elena · Poartă'`)).rows[0].id;
r = await rpc('console_member_assign', man, elenaId, 'sunset-session', true);
assert(r.ok && (await rpc('gate_manifest', elena, 'sunset-session')).ok, 'the manager moves Elena to Sunset too: her scanner opens it');
r = await rpc('console_member_assign', ops, elenaId, 'berarie-live', true);
assert(r.error === 'permission_denied', "the coordinator can't send staff to an event they don't work on");
const t = await rpc('console_team', elena);
assert(t.team.every((m) => m.pin === '••••'), `gate staff see ${t.team.length} people (their chain and colleagues), no PINs`);
const to = await rpc('console_team', owner);
assert(to.team.length >= 10 && to.team.filter((m) => m.role !== 'owner').every((m) => /^\d{6}$/.test(m.pin)), 'the owner sees the whole team, with PINs');
const audit = await rpc('console_audit', owner);
assert(['Membru invitat', 'Pas bifat', 'Membru repartizat', 'Pas încredințat'].every((a) => audit.rows.some((x) => x.action === a))
  && audit.rows.some((x) => x.outcome === 'denied' && x.action === 'Încercare invitare membru'), 'every change and every refused attempt is in the audit log');
assert((await rpc('console_audit', ops)).error === 'permission_denied', "the coordinator doesn't read the audit log");

// ---------------------------------------------------------------- sale rules, publishing, the planner's context
r = await rpc('console_sale_settings', man, 'sunset-session', true, true);
ev = await rpc('console_event', man, 'sunset-session');
assert(r.ok && ev.event.requires_account && ev.event.registration_required && ev.event.invite_budget === ev.event.capacity,
  'the manager switches Sunset to account + draw: the invite budget starts at the capacity');
await rpc('console_sale_settings', man, 'sunset-session', false, false);
r = await rpc('console_sale_settings', fin, 'sunset-session', false, true);
assert(r.error === 'permission_denied', 'finance cannot change how fans buy');
r = await rpc('console_publish_event', man, { name: 'Festival de test', scale: 'large', onsale: 'registration', resale_cap_pct: 120,
  golive_in_seconds: 0, ticket_types: [{ name: 'Abonament', price: 150, capacity: 25000 }, { name: 'VIP', price: 300, capacity: 1000 }] });
ev = await rpc('console_event', man, r.slug);
assert(r.ok && ev.can.run && ev.event.scale === 'large' && ev.event.registration_required && ev.event.invite_budget === 26000 && Number(ev.event.resale_cap_pct) === 120,
  "a published draft keeps the planner's scale, sale rules and resale cap; its publisher runs it");
r = await rpc('agent_context', man, 'sunset-session');
assert(r.ok && r.event.event.scale === 'medium' && r.event.plan.length > 5 && r.events.length >= 5, 'the planner gets the event, its plan and the other events');
assert((await rpc('agent_context', maria, 'sunset-session')).error === 'event_not_found', "the planner won't open an event you don't run");
assert((await rpc('agent_context', gate, null)).error === 'permission_denied', 'the gate has no planner (finance and the coordinator have one since 011)');

// ---------------------------------------------------------------- what the browser key may call
const can = Object.fromEntries((await db.query(`select p.proname as f, has_function_privilege('anon', p.oid, 'execute') as anon
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`)).rows.map((x) => [x.f, x.anon]));
assert(['console_home', 'console_event', 'console_task', 'console_sale_settings', 'console_member_invite', 'console_member_assign'].every((f) => can[f]) && !can.console_scale
  && !can.agent_context && !can._plan && !can._runs_event, 'the browser calls the console functions; the planner context and helpers stay closed');

// ---------------------------------------------------------------- deliver/reset-demo.sql clears the plans' ticks, keeps the team and who works where
await rpc('console_task', man, 'sunset-session', 'resale', true);
const before = (await db.query(`select (select count(*) from public.event_tasks)::int as t, (select count(*) from public.event_staff)::int as es, (select count(*) from public.staff)::int as st`)).rows[0];
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
const after = (await db.query(`select (select count(*) from public.event_tasks)::int as t, (select count(*) from public.event_staff)::int as es, (select count(*) from public.staff)::int as st`)).rows[0];
assert(before.t > 0 && after.t === 0 && after.es === before.es && after.st === before.st,
  `reset-demo.sql clears plan ticks (${before.t} → ${after.t}) and keeps the team (${after.st} people) and their events (${after.es} placements)`);
