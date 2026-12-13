// Local test of migration 011 with PGlite: the assistant for every role, proposals applied in one tap with the person's
// own rights, approval requests that go up the hierarchy, alerts from the gate, posts, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const MIG = ['001_core.sql', '002_functions.sql', '003_seed.sql', '004_new_horizon.sql', '005_fees_and_resale_cutoff.sql', '006_bot_protection.sql',
  '007_accounts_registration.sql', '008_resale_order_book.sql', '009_demo_market.sql', '010_organizer_workspace.sql', '011_assistant_actions.sql', '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql'];
for (const f of MIG) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
// safe to run twice, in order
for (const f of ['011_assistant_actions.sql', '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql']) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));

const rpc = async (fn, ...args) => {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await db.query(`select public.${fn}(${ph}) as r`, args)).rows[0].r;
};
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await rpc('staff_login', pin)).session;
// gate staff created by 010 have random PINs: give them a session directly
const sessionFor = async (name) => {
  const tok = 'test-' + name.split(' ')[0].toLowerCase();
  await db.query(`insert into public.staff_sessions(token, staff_id) select $1, id from public.staff where name = $2 on conflict do nothing`, [tok, name]);
  return tok;
};
const id = async (name) => (await one(`select id from public.staff where name = $1`, [name])).id;
const ev = async (slug) => one(`select * from public.events where slug = $1`, [slug]);
const check = async (s, actions) => (await rpc('console_action_check', s, JSON.stringify(actions))).actions;

const owner = await login('999999'), man = await login('202601'), fin = await login('202602'), ioana = await login('202603'), radu = await login('202604');
const elena = await sessionFor('Elena · Poartă'), vlad = await sessionFor('Vlad · Poartă');
const ids = { elena: await id('Elena · Poartă'), ioana: await id('Ioana · Poartă'), radu: await id('Radu · Coordonator acces'), andreea: await id('Andreea · Manager eveniment') };
const BP = 'beach-please-2027', SUN = 'sunset-session', SMALL = 'stand-up-the-fool';
const cap = { type: 'resale_rules', slug: BP, title: 'Coboară plafonul la 120%', why: 'test', enabled: true, cap_pct: 120 };

// ---------------------------------------------------------------- the assistant: every role but the gate
assert((await rpc('agent_context', fin, BP)).ok, 'finance gets the assistant on an event');
assert((await rpc('agent_context', radu, BP)).ok, 'the access coordinator gets the assistant on their event');
assert((await rpc('agent_context', radu, SMALL)).error === 'event_not_found', "the coordinator's assistant won't open an event they don't work on");
assert((await rpc('agent_context', ioana, BP)).error === 'permission_denied', 'gate staff have no AI assistant');
let ctx = await rpc('agent_context', man, null);
assert(ctx.ok && ctx.home && ctx.home.events.length >= 5 && ctx.requests && ctx.events.every((e) => 'runs' in e),
  'at home the assistant gets every event of the member, with plans, and their requests');
assert((await rpc('console_event', fin, BP)).can.assistant === true && (await rpc('console_event', ioana, BP)).can.assistant === false,
  'the event workspace shows the assistant to finance, not to the gate');
assert((await rpc('console_home', radu)).can.assistant === true && (await rpc('console_home', ioana)).can.assistant === false, 'home shows the assistant to the coordinator, not to the gate');

// ---------------------------------------------------------------- what each role may apply, and who approves the rest
let c = (await check(man, [cap]))[0];
assert(c.ok && c.allowed && c.before === 'pornită, plafon 150%' && c.after === 'pornită, plafon 120%', `the manager may apply the resale cap: ${c.before} → ${c.after}`);
c = (await check(fin, [cap]))[0];
assert(c.ok && !c.allowed && c.approver === 'Andreea' && c.approver_role === 'manager', `finance asks the event's manager (${c.approver}), not the owner`);
c = (await check(radu, [cap]))[0];
assert(!c.allowed && c.approver === 'Andreea', 'the coordinator asks the manager they report to');
const inviteManager = { type: 'invite_member', slug: BP, title: 'Adu un al doilea manager', why: 'test', name: 'Dan Manager', role: 'manager', post: 'Camping' };
c = (await check(radu, [inviteManager]))[0];
assert(!c.allowed && c.approver === 'Sebastian', 'a change only the owner can make goes to the owner');
c = (await check(radu, [{ type: 'set_post', slug: BP, title: 'Elena la Poarta Est', why: 't', staff_id: ids.elena, post: 'Poarta Est' }]))[0];
assert(c.allowed && c.before === 'Elena: Poarta Nord' && c.after === 'Elena: Poarta Est', 'the coordinator may move their own scanner to another post');
c = (await check(radu, [{ type: 'set_post', slug: BP, title: 'Ioana la VIP', why: 't', staff_id: ids.ioana, post: 'Intrarea VIP' }]))[0];
assert(!c.allowed && c.approver === 'Andreea', "someone else's scanner needs their manager");
const bad = await check(man, [{ type: 'drop_tables', slug: BP }, { type: 'set_price', slug: BP, type_id: 'nope', price: 10 }, { ...cap, slug: 'no-such-event' }]);
assert(bad.length === 3 && bad.every((x) => x.ok === false), 'unknown, malformed and out-of-reach actions are rejected');
c = (await check(radu, [{ ...cap, slug: SMALL }]))[0];
assert(c.ok === false, "an action on an event the member doesn't see is rejected");

// ---------------------------------------------------------------- one tap: applied with the person's own rights
let r = await rpc('console_apply', man, JSON.stringify(cap));
assert(r.ok && Number((await ev(BP)).resale_cap_pct) === 120, 'the manager applies the proposal: resale cap 150% → 120%');
assert((await one(`select count(*)::int as n from public.audit_log where action = 'Propunere a asistentului aplicată' and detail like '%Coboară plafonul%'`)).n === 1,
  'the audit log says the change came from the assistant, next to the change itself');
r = await rpc('console_apply', fin, JSON.stringify({ ...cap, cap_pct: 110 }));
assert(r.error === 'permission_denied' && Number((await ev(BP)).resale_cap_pct) === 120, 'finance cannot apply it: the database refuses, nothing changes');
assert((await rpc('console_apply', man, JSON.stringify({ type: 'download_report', slug: BP }))).error === 'bad_request', 'a report is made in the browser, never applied');
assert((await rpc('console_apply', man, JSON.stringify({ type: 'set_price', slug: BP, type_id: '00000000-0000-0000-0000-00000000000z', price: 5 }))).error === 'bad_request',
  'a malformed id is refused');
const sunType = (await one(`select t.id from public.ticket_types t join public.events e on e.id = t.event_id where e.slug = $1 order by t.sort limit 1`, [SUN])).id;
assert((await rpc('console_apply', man, JSON.stringify({ type: 'set_price', slug: BP, type_id: sunType, price: 30 }))).error === 'event_not_found',
  "a ticket type is only changed under its own event's name");
r = await rpc('console_apply', man, JSON.stringify({ type: 'set_price', slug: SUN, type_id: sunType, title: 'Preț nou', why: 't', price: 31 }));
assert(r.ok && (await one(`select price from public.ticket_types where id = $1`, [sunType])).price === 31, 'price change applied');
r = await rpc('console_apply', man, JSON.stringify({ type: 'sale_mode', slug: SMALL, title: 'Cont', why: 't', mode: 'account' }));
const sm = await ev(SMALL);
assert(r.ok && sm.requires_account && !sm.registration_required, 'sale mode applied: account required');
r = await rpc('console_apply', man, JSON.stringify({ type: 'event_scale', slug: SUN, title: 'Mare', why: 't', scale: 'large' }));
assert(r.error === 'bad_request' && (await ev(SUN)).scale === 'medium', "the size can't be changed from the assistant: it was set when the event was created");
r = await rpc('console_apply', man, JSON.stringify({ type: 'invite_budget', slug: BP, title: 'Buget', why: 't', budget: 60000 }));
assert(r.ok && (await ev(BP)).invite_budget === 60000, 'invitation budget applied');
r = await rpc('console_apply', man, JSON.stringify({ type: 'draw_now', slug: BP, title: 'Tragere', why: 't' }));
assert(r.ok && typeof r.invited === 'number', 'a draw runs from the assistant');
r = await rpc('console_apply', man, JSON.stringify({ type: 'bot_mode', slug: BP, title: 'Strict', why: 't', strict: true }));
assert(r.error === 'bad_request' && (await rpc('_bot_cfg')).strict === false, 'bot protection is not something the assistant (or anyone in the console) switches');
assert((await check(man, [{ type: 'bot_mode', slug: BP, title: 'Strict', why: 't', strict: true }]))[0].ok === false, '…and it is never offered as a proposal');
r = await rpc('console_apply', radu, JSON.stringify({ type: 'step_done', slug: BP, title: 'Bifează', why: 't', key: 'gate_sync' }));
assert(r.ok, "the coordinator ticks a step of their role from the assistant");
assert((await rpc('console_apply', fin, JSON.stringify({ type: 'step_done', slug: BP, title: 'Bifează', why: 't', key: 'resale' }))).error === 'permission_denied',
  "finance can't tick the manager's step");
r = await rpc('console_apply', man, JSON.stringify({ type: 'step_assign', slug: BP, title: 'Încredințează', why: 't', key: 'day_of', assignee_id: ids.radu }));
const dayOf = (await rpc('console_event', man, BP)).plan.find((t) => t.key === 'day_of');
assert(r.ok && dayOf.assignee_name.startsWith('Radu'), 'a step is handed to the coordinator from the assistant');
r = await rpc('console_apply', radu, JSON.stringify({ type: 'invite_member', slug: BP, title: 'Adu un scaner', why: 't', name: 'Mara · Poartă', role: 'gate', post: 'Poarta Est' }));
const mara = await one(`select s.title, s.reports_to, (select count(*)::int from public.event_staff es join public.events e on e.id = es.event_id where es.staff_id = s.id and e.slug = $1) as on_bp from public.staff s where s.name = 'Mara · Poartă'`, [BP]);
assert(r.ok && /^\d{6}$/.test(r.pin) && mara.title === 'Poarta Est' && mara.reports_to === ids.radu && mara.on_bp === 1,
  'the coordinator invites a scanner with a post: PIN, reports to him, on the event');
r = await rpc('console_apply', radu, JSON.stringify({ type: 'assign_member', slug: SUN, title: 'Elena și la Sunset', why: 't', staff_id: ids.elena, on: true }));
assert(r.ok && (await rpc('console_home', elena)).events.length === 2, 'the coordinator puts his scanner on a second event');
assert((await rpc('console_apply', radu, JSON.stringify({ type: 'assign_member', slug: SUN, title: 'Ioana', why: 't', staff_id: ids.ioana, on: false }))).error === 'permission_denied',
  "the coordinator can't move someone else's scanner");

// ---------------------------------------------------------------- posts
assert((await rpc('console_member_title', radu, ids.elena, 'Poarta Est')).ok && (await one(`select title from public.staff where id = $1`, [ids.elena])).title === 'Poarta Est',
  "the coordinator changes his scanner's post");
assert((await rpc('console_member_title', radu, ids.ioana, 'VIP')).error === 'permission_denied', "…not someone else's");
assert((await rpc('console_member_title', man, ids.radu, 'Toate intrările')).ok, "the manager changes the coordinator's post");
assert((await rpc('console_member_title', fin, ids.elena, 'X')).error === 'permission_denied', 'finance changes no posts');

// ---------------------------------------------------------------- approvals go up the hierarchy
const cap130 = { ...cap, title: 'Plafon 110%', cap_pct: 110 };   // within the Beach, Please! rule (014: at most 120%)
assert((await rpc('console_request', man, JSON.stringify(cap130), null)).error === 'can_apply', 'no request for what you can do yourself');
r = await rpc('console_request', fin, JSON.stringify(cap130), 'Plafon mai strict, la 110%');
assert(r.ok && r.approver === 'Andreea', `finance's request goes to ${r.approver}`);
const reqId = r.id;
let inbox = (await rpc('console_requests', man)).inbox;
const it = inbox.find((x) => x.id === reqId);
assert(it && it.kind === 'approval' && it.from.name.startsWith('Mihai') && it.change.before === 'pornită, plafon 120%' && it.change.after === 'pornită, plafon 110%' && it.note,
  "the manager's inbox shows who asks, the change (now → after) and the note");
assert((await rpc('console_requests', owner)).inbox.some((x) => x.id === reqId), 'the owner sees every open approval');
assert(!(await rpc('console_requests', radu)).inbox.some((x) => x.id === reqId), "the coordinator doesn't see the manager's requests");
assert((await rpc('console_requests', fin)).sent.find((x) => x.id === reqId).status === 'open', 'the requester follows it under "sent"');
assert((await rpc('console_request_decide', radu, reqId, true, null)).error === 'permission_denied', 'only the approver (or the owner) decides');
r = await rpc('console_request_decide', man, reqId, true, 'De acord');
assert(r.ok && r.status === 'approved' && Number((await ev(BP)).resale_cap_pct) === 110, 'approved: the change is applied with the approver\'s rights');
assert((await rpc('console_request_decide', man, reqId, true, null)).error === 'request_closed', 'a request is decided once');
assert((await rpc('console_requests', fin)).sent.find((x) => x.id === reqId).status === 'approved', 'the requester sees it approved');
r = await rpc('console_request', fin, JSON.stringify({ type: 'sale_mode', slug: SUN, title: 'Cont obligatoriu', why: 't', mode: 'account' }), null);
assert((await rpc('console_request_decide', man, r.id, false, 'Nu acum')).status === 'declined' && !(await ev(SUN)).requires_account,
  'declined: nothing changes');
r = await rpc('console_request', radu, JSON.stringify(inviteManager), null);
assert(r.ok && r.approver === 'Sebastian', 'the coordinator asks the owner for a second manager');
const dec = await rpc('console_request_decide', owner, r.id, true, null);
const stored = await one(`select result from public.staff_requests where id = $1`, [r.id]);
const sent = (await rpc('console_requests', radu)).sent.find((x) => x.id === r.id);
assert(dec.ok && /^\d{6}$/.test(dec.pin) && !('pin' in stored.result) && !('pin' in (sent.result || {})),
  "the new manager's PIN goes to the owner who approved, never to the coordinator who asked");
assert((await one(`select count(*)::int as n from public.audit_log where action in ('Cerere de aprobare trimisă', 'Cerere aprobată și aplicată', 'Cerere refuzată')`)).n >= 5,
  'requests, approvals and refusals are in the audit log');

// ---------------------------------------------------------------- the gate: "Cheamă coordonatorul"
r = await rpc('gate_alert', elena, BP, 'queue', 'Coadă până la parcare');
assert(r.ok && r.to === 'Radu', 'a scanner alerts the coordinator they report to');
assert((await rpc('gate_alert', elena, BP, 'help', null)).error === 'too_soon', 'one alert a minute per scanner');
inbox = (await rpc('console_requests', radu)).inbox;
const al = inbox.find((x) => x.kind === 'alert');
assert(al && al.title === 'Coadă mare · Poarta Est' && al.note === 'Coadă până la parcare' && al.event.slug === BP, "the alert reaches the coordinator's inbox with the post and the note");
assert((await rpc('console_request_decide', radu, al.id, true, null)).status === 'done', 'the coordinator takes it over');
assert((await rpc('gate_alert', ioana, BP, 'incident', null)).to === 'Andreea', 'a scanner who reports to the manager alerts the manager');
assert((await rpc('gate_alert', vlad, BP, 'help', null)).error === 'event_not_found', "an alert only from the scanner's own event");
assert((await rpc('gate_alert', fin, BP, 'help', null)).error === 'permission_denied', 'finance sends no gate alerts');
assert((await rpc('console_home', radu)).inbox === 0 && (await rpc('console_home', man)).inbox >= 1, 'home counts what waits for each person');

// ---------------------------------------------------------------- 012: the size is set once, and each size brings its setup, plan and team
const sizes = Object.fromEntries((await db.query(`select slug, scale from public.events`)).rows.map((x) => [x.slug, x.scale]));
assert(sizes[BP] === 'large' && sizes[SUN] === 'medium' && sizes['berarie-live'] === 'medium' && sizes[SMALL] === 'small' && sizes['silent-disco-promenada'] === 'small',
  'every event has its size stored (it no longer follows capacity)');
let w = await rpc('console_event', man, BP);
const tp = Object.fromEntries(w.team_plan.map((x) => [x.role, x]));
assert(w.size.label === 'Mare' && w.size.onsale === 'registration' && tp.manager.need === 3 && tp.finance.need === 1 && tp.ops.need === 6 && tp.gate.need === 143,
  `a festival needs a lead manager and two area managers, finance, ${tp.ops.need} access coordinators (one per 25.000 tickets) and ${tp.gate.need} scanners (10% reserve)`);
const plBP = Object.fromEntries(w.plan.map((t) => [t.key, t]));
assert(!plBP.bots && plBP.area_managers && plBP.area_managers.role === 'owner' && plBP.ops_lead.progress.includes('din 6') && w.plan.length === 13,
  `the festival plan has no bot step (protection is built in) and has "Managerii de zonă" for the owner (${w.plan.length} steps)`);
w = await rpc('console_event', man, SMALL);
const tps = Object.fromEntries(w.team_plan.map((x) => [x.role, x]));
assert(w.size.label === 'Mic' && !tps.finance && !tps.ops && tps.manager.need === 1 && tps.gate.need <= 2 && w.plan.length === 8 && !w.plan.some((t) => ['finance', 'ops_lead', 'area_managers'].includes(t.key)),
  'a small night needs only a manager who does everything and one or two people at the door: no finance, no coordinator, 8 steps');
w = await rpc('console_event', man, SUN);
assert(w.plan.length === 11 && w.team_plan.map((x) => x.role).join() === 'manager,finance,ops,gate', 'a medium event: manager, finance, one coordinator, scanners; 11 steps');
assert((await rpc('console_home', man)).events.every((e) => Array.isArray(e.team_plan) && e.team_plan.length >= 2), "home cards carry each event's team needs");
let pub = await rpc('console_publish_event', man, JSON.stringify({ name: 'Festival de test', ticket_types: [{ name: 'Abonament', price: 150, capacity: 30000 }] }));
let ne = await one(`select scale, requires_account, registration_required, resale_cap_pct, invite_budget from public.events where slug = $1`, [pub.slug]);
assert(pub.ok && pub.scale === 'large' && ne.scale === 'large' && ne.registration_required && ne.requires_account && Number(ne.resale_cap_pct) === 120 && ne.invite_budget === 30000,
  "a new festival gets its size's setup when it's created: account, registration and draw, resale cap 120%");
pub = await rpc('console_publish_event', man, JSON.stringify({ name: 'Seară mică', scale: 'small', ticket_types: [{ name: 'Intrare', price: 15, capacity: 200 }] }));
ne = await one(`select scale, requires_account, resale_cap_pct, max_per_person from public.events where slug = $1`, [pub.slug]);
assert(ne.scale === 'small' && !ne.requires_account && Number(ne.resale_cap_pct) === 100 && ne.max_per_person === 6, 'a small night: direct sale, resale at face value');
const smallPlan = (await rpc('console_event', man, pub.slug)).plan;
assert(smallPlan.find((t) => t.key === 'resale').done && smallPlan.find((t) => t.key === 'strategy').done, 'its setup ticks the sale and resale steps from day one');
await db.exec(`insert into public.settings(key, value) values ('bot', '{"paused": true}') on conflict (key) do update set value = excluded.value`);
for (const f of ['012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql']) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));
assert((await rpc('_bot_cfg')).paused === false && (await rpc('_bot_cfg')).strict === false, "012 puts bot protection back on the platform's defaults (a pause left on would block every sale)");

// ---------------------------------------------------------------- what the browser key may call
const can = Object.fromEntries((await db.query(`select p.proname as f, has_function_privilege('anon', p.oid, 'execute') as anon
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`)).rows.map((x) => [x.f, x.anon]));
assert(['console_action_check', 'console_apply', 'console_request', 'console_requests', 'console_request_decide', 'gate_alert', 'console_member_title', 'console_home', 'console_event']
  .every((f) => can[f]), 'the browser calls the new console functions');
assert(!['_apply_action', '_action_allowed', '_approver_for', '_action_describe', '_action_event', '_request_json', 'agent_context'].some((f) => can[f]),
  'the dispatcher, the permission checks and the planner context stay closed to the browser key');
assert(!['console_scale', 'console_bot_settings', 'console_bot_stats', '_team_plan', '_size_def', '_ops_needed', '_gate_needed'].some((f) => can[f]),
  "the browser can't resize an event or touch bot protection; the size helpers stay closed");

// ---------------------------------------------------------------- the demo reset clears requests and keeps the team
const before = await one(`select (select count(*) from public.staff_requests)::int as r, (select count(*) from public.staff)::int as s`);
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
const after = await one(`select (select count(*) from public.staff_requests)::int as r, (select count(*) from public.staff)::int as s`);
assert(before.r > 0 && after.r === 0 && after.s === before.s, `reset-demo.sql clears requests and alerts (${before.r} → 0), keeps the ${after.s} people`);

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL ASSISTANT CHECKS PASSED');
process.exit(fails ? 1 : 0);
