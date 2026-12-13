// Local test of migration 013 with PGlite: the event brief, the organization's rules (and that the database enforces them),
// the team's own plan steps with due dates, new ticket types and extras, price waves (by sales, by date, the one-minute tick),
// the fan page's wave line, the assistant's new proposals, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const MIG = ['001_core.sql', '002_functions.sql', '003_seed.sql', '004_new_horizon.sql', '005_fees_and_resale_cutoff.sql', '006_bot_protection.sql',
  '007_accounts_registration.sql', '008_resale_order_book.sql', '009_demo_market.sql', '010_organizer_workspace.sql', '011_assistant_actions.sql',
  '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql'];
const sql = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8');
for (const f of MIG) await db.exec(sql(f));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql']) await db.exec(sql(f));   // safe to run twice, in order

const rpc = async (fn, ...args) => {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await db.query(`select public.${fn}(${ph}) as r`, args)).rows[0].r;
};
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await rpc('staff_login', pin)).session;
const sessionFor = async (name) => {
  const tok = 'test-' + name.split(' ')[0].toLowerCase();
  await db.query(`insert into public.staff_sessions(token, staff_id) select $1, id from public.staff where name = $2 on conflict do nothing`, [tok, name]);
  return tok;
};
const J = (x) => JSON.stringify(x);
const owner = await login('999999'), man = await login('202601'), fin = await login('202602'), ioana = await login('202603'), radu = await login('202604');
const elena = await sessionFor('Elena · Poartă');
const raduId = (await one(`select id from public.staff where pin = '202604'`)).id;
const BP = 'beach-please-2027', SUN = 'sunset-session';
const ev = (s, slug) => rpc('console_event', s, slug);
const step = async (s, slug, key) => (await ev(s, slug)).plan.find((t) => t.key === key);

// ---------------------------------------------------------------- the brief
const brief = { audience: 'Tineri 18–30 din toată țara, mulți în grupuri de prieteni', goals: 'Sold out până la 31 mai, fără boți și fără speculă',
  priority: 'fairness', revenue_target: 25000000, sellout_by: '2027-05-31', staff_budget: 250, notes: 'Camping separat de festival' };
let r = await rpc('console_brief_set', man, BP, J(brief));
let w = await ev(man, BP);
assert(r.ok && w.brief.audience === brief.audience && w.brief.priority === 'fairness' && w.brief.staff_budget === 250 && w.brief.sellout_by === '2027-05-31',
  "the manager writes the festival's brief; the workspace shows it");
assert((await step(man, BP, 'concept')).progress === 'brief completat', 'the first step of the plan says the brief is there');
assert((await rpc('console_brief_set', fin, BP, J(brief))).error === 'permission_denied' && (await rpc('console_brief_set', radu, BP, J(brief))).error === 'permission_denied',
  'finance and the coordinator read the brief, only whoever runs the event writes it');
assert((await rpc('console_brief_set', man, BP, J({ ...brief, priority: 'glory' }))).error === 'bad_request'
  && (await rpc('console_brief_set', man, BP, J({ ...brief, staff_budget: 20000 }))).error === 'bad_request', 'an unknown priority or an impossible budget is refused');
let pub = await rpc('console_publish_event', man, J({ name: 'Seară de test', scale: 'small', ticket_types: [{ name: 'Intrare', price: 10, capacity: 100 }] }));
assert(!(await step(man, pub.slug, 'concept')).done, 'a new event without a brief has its first step open');
await rpc('console_brief_set', man, pub.slug, J({ audience: 'Studenți', goals: '100 de oameni' }));
assert((await step(man, pub.slug, 'concept')).done, '…and the brief ticks it');
pub = await rpc('console_publish_event', man, J({ name: 'Seară din asistent', scale: 'small', audience: 'Cupluri 25–35', goals: 'Sală plină', priority: 'experience',
  ticket_types: [{ name: 'Intrare', price: 10, capacity: 100 }] }));
assert((await ev(man, pub.slug)).brief.audience === 'Cupluri 25–35', "the planner's audience and goals start the brief of the event it drafted");

// ---------------------------------------------------------------- the organization's rules
assert((await rpc('console_org_rules_set', man, J({ resale_cap_max: 120 }))).error === 'permission_denied', 'only the owner sets the rules');
r = await rpc('console_org_rules_set', owner, J({ resale_cap_max: 120, max_per_person_max: 4, principles: ['Corectitudine pentru fani înainte de venit', '  ', 'Fără prețuri dinamice'] }));
assert(r.ok && r.rules.resale_cap_max === 120 && r.rules.principles.length === 2, 'the owner sets: resale at most 120%, at most 4 tickets a person, two principles');
assert((await rpc('console_org_rules', ioana)).rules.resale_cap_max === 120, 'everyone in the team can read them');
assert((await rpc('console_org_rules_set', owner, J({ resale_cap_max: 160 }))).error === 'bad_request', 'a ceiling above 150% is refused');
r = await rpc('console_resale_settings', man, SUN, true, 130);
assert(r.error === 'org_rule' && r.max === 120, 'a manager setting a 130% cap is refused: the organization allows 120%');
assert((await rpc('console_resale_settings', man, SUN, true, 120)).ok, '120% is fine');
let chk = (await rpc('console_action_check', man, J([{ type: 'resale_rules', slug: BP, title: 't', why: 't', enabled: true, cap_pct: 140 }]))).actions[0];
assert(chk.ok && !chk.allowed && chk.blocked && chk.blocked.includes('120') && !chk.approver, 'a proposal above the rule is blocked: nobody can apply or approve it');
assert((await step(man, BP, 'resale')).progress.includes('regula organizației'), "the festival's 150% cap shows up in its plan as above the rule");
pub = await rpc('console_publish_event', man, J({ name: 'Eveniment peste reguli', scale: 'small', resale_cap_pct: 150, max_per_person: 8, ticket_types: [{ name: 'Intrare', price: 10, capacity: 100 }] }));
let ne = await one(`select resale_cap_pct, max_per_person from public.events where slug = $1`, [pub.slug]);
assert(Number(ne.resale_cap_pct) === 120 && ne.max_per_person === 4, 'a draft asking for 150% and 8 a person comes in at the rules: 120% and 4');

// ---------------------------------------------------------------- the team's own steps, due dates
r = await rpc('console_step_add', man, BP, J({ title: 'Contract cu firma de pază', role: 'manager', phase: 'pregatire', due: '2027-05-01', why: 'Paza la porți și la camping' }));
const guardKey = r.key;
let st = await step(man, BP, guardKey);
assert(r.ok && st.custom && st.due_on === '2027-05-01' && st.role === 'manager' && st.phase === 'pregatire', 'the manager adds a step of their own, with a due date');
r = await rpc('console_step_add', radu, BP, J({ title: 'Instruirea scanerelor', role: 'gate', phase: 'ziua', due: '', why: '' }));
const trainKey = r.key;
assert(r.ok, 'the coordinator adds a step for the gate staff');
assert((await rpc('console_step_add', radu, BP, J({ title: 'Schimbă prețurile', role: 'manager', phase: 'vanzare' }))).error === 'permission_denied', '…but not one for the manager');
assert((await rpc('console_step_add', fin, BP, J({ title: 'Factura de la Turnstile', role: 'finance', phase: 'dupa' }))).ok
  && (await rpc('console_step_add', fin, BP, J({ title: 'X manager', role: 'manager', phase: 'dupa' }))).error === 'permission_denied', 'finance adds finance steps only');
assert((await rpc('console_step_add', ioana, BP, J({ title: 'Pasul meu', role: 'gate', phase: 'ziua' }))).error === 'permission_denied', 'gate staff add no steps');
assert((await rpc('console_step_add', man, BP, J({ title: 'x', role: 'manager', phase: 'pregatire' }))).error === 'bad_request', 'a step needs a real title');
assert((await rpc('console_step_due', man, BP, 'resale', '2027-03-01')).ok && (await step(man, BP, 'resale')).due_on === '2027-03-01', 'a due date on a built-in step');
assert((await rpc('console_step_due', radu, BP, trainKey, '2027-07-06')).error === 'permission_denied', 'the calendar is set by whoever runs the event');
assert((await rpc('console_step_due', man, BP, trainKey, '2027-07-06')).ok, 'the manager dates the training');
assert((await rpc('console_task', elena, BP, trainKey, true, null)).ok, 'a scanner ticks the gate step');
assert((await rpc('console_task', radu, BP, trainKey, false, null)).ok, 'the coordinator who added it can untick it');
assert((await rpc('console_task', man, BP, guardKey, null, raduId)).ok && (await step(man, BP, guardKey)).assignee_name.startsWith('Radu'), 'a step of their own is handed to someone');
assert((await rpc('console_task', radu, BP, guardKey, true, null)).ok, 'the person it was given to ticks it');
const home = await rpc('console_home', radu);
assert(home.events.find((e) => e.slug === BP).plan.some((t) => t.key === trainKey), "the team's own steps are part of the plan everyone sees");
const plan = (await ev(man, BP)).plan;
assert(plan.findIndex((t) => t.key === guardKey) < plan.findIndex((t) => t.key === 'strategy') + 2 && plan.findIndex((t) => t.key === trainKey) > plan.findIndex((t) => t.key === 'gate_sync'),
  'own steps sit in their phase (pregătire, ziua evenimentului)');
assert((await rpc('console_step_remove', radu, BP, guardKey)).error === 'permission_denied' && (await rpc('console_step_remove', radu, BP, trainKey)).ok,
  'the coordinator removes his own step, not the manager\'s');
assert((await rpc('console_step_remove', man, BP, guardKey)).ok && !(await step(man, BP, guardKey)), 'the manager removes any');

// ---------------------------------------------------------------- new ticket types and extras
r = await rpc('console_type_add', man, SUN, J({ name: 'Parcare', description: 'Un loc pe toată seara', price: 20, capacity: 300, addon: true }));
w = await ev(man, SUN);
const parking = w.types.find((t) => t.name === 'Parcare');
assert(r.ok && parking && parking.addon && parking.capacity === 300, 'the manager adds an extra (parking) after publishing');
assert((await rpc('public_event', SUN)).types.some((t) => t.name === 'Parcare' && t.addon), 'fans see it under "Extra"');
assert((await rpc('console_type_add', fin, SUN, J({ name: 'X', price: 1, capacity: 1 }))).error === 'permission_denied', 'finance adds no ticket types');
assert((await rpc('console_type_add', man, SUN, J({ name: 'Y', price: -5, capacity: 10 }))).error === 'bad_request', 'a negative price is refused');
await db.exec(`update public.ticket_types set sold = 40 where name = 'Parcare'`);
r = await rpc('console_type_update', man, parking.id, J({ capacity: 30 }));
assert(r.error === 'capacity_below_sold' && r.min === 40, "capacity can't go below what's sold");
assert((await rpc('console_type_update', man, parking.id, J({ name: 'Parcare păzită', capacity: 400 }))).ok, 'name and capacity change');

// ---------------------------------------------------------------- price waves
const ga = (await ev(man, SUN)).types.find((t) => !t.addon);
const gaSold = (await one(`select sold from public.ticket_types where id = $1`, [ga.id])).sold;
const waves = [{ label: 'Early bird', price: 30, until_sold: gaSold + 2, until_date: '' }, { label: 'Val 1', price: 35, until_sold: 0, until_date: '2099-01-01' }, { label: 'Final', price: 40, until_sold: 0, until_date: '' }];
r = await rpc('console_type_waves', man, ga.id, J(waves));
assert(r.ok && r.price === 30, 'early bird → wave 1 → final: the price is the early bird now');
let wv = (await rpc('public_event', SUN)).types.find((t) => t.id === ga.id).wave;
assert(wv && wv.label === 'Early bird' && wv.left === 2 && wv.next_price === 35, `fans see the wave: ${wv && wv.label}, ${wv && wv.left} left, then ${wv && wv.next_price} €`);
assert((await rpc('console_update_price', man, ga.id, 99)).error === 'has_waves', 'a manual price change is refused while waves set the price');
await db.query(`update public.ticket_types set sold = sold + 2 where id = $1`, [ga.id]);
assert((await one(`select price from public.ticket_types where id = $1`, [ga.id])).price === 35, 'the sale that ends the early bird moves the price to wave 1 for the next buyer');
await db.query(`update public.price_waves set until_at = now() - interval '1 minute' where ticket_type_id = $1 and ord = 1`, [ga.id]);
assert((await rpc('_price_waves_tick')) === 1 && (await one(`select price from public.ticket_types where id = $1`, [ga.id])).price === 40, 'when wave 1 ends on its date, the one-minute tick moves the price to the final one');
assert((await rpc('_price_waves_tick')) === 0, 'the tick changes nothing when nothing is due');
assert((await rpc('console_type_waves', man, ga.id, J([{ label: 'A', price: 10, until_sold: 0, until_date: '' }, { label: 'B', price: 20, until_sold: 0, until_date: '' }]))).error === 'bad_request',
  'only the last wave may have no limit');
assert((await rpc('console_type_waves', man, ga.id, J([{ label: 'A', price: 10, until_sold: 9, until_date: '' }, { label: 'B', price: 20, until_sold: 5, until_date: '' }, { label: 'C', price: 30, until_sold: 0, until_date: '' }]))).error === 'bad_request',
  'sales limits must grow wave after wave');
assert((await rpc('console_type_waves', fin, ga.id, J(waves))).error === 'permission_denied', 'finance sets no waves');
assert((await rpc('console_type_waves', man, ga.id, J([]))).ok && (await rpc('console_update_price', man, ga.id, 45)).ok, 'removing the waves gives the price back to the manager');
const audit = await rpc('console_audit', owner);
assert(['Brief actualizat', 'Regulile organizației', 'Pas adăugat în plan', 'Termen stabilit', 'Tip de bilet adăugat', 'Valuri de preț'].every((a) => audit.rows.some((x) => x.action === a)),
  'brief, rules, steps, dates, ticket types and waves are all in the audit log');

// ---------------------------------------------------------------- the assistant's new proposals
const props = [
  { type: 'set_brief', slug: SUN, title: 'Brief', why: 't', audience: 'Cupluri și grupuri 25–40', goals: 'Sală plină cu o săptămână înainte', priority: 'experience', revenue_target: 0, sellout_by: '', staff_budget: 20, notes: '' },
  { type: 'add_step', slug: SUN, title: 'Program cu DJ-ul confirmat', why: 't', role: 'manager', phase: 'pregatire', due: '2027-06-15' },
  { type: 'set_due', slug: SUN, title: 'Termen', why: 't', key: 'gate_team', due: '2027-07-01' },
  { type: 'add_ticket_type', slug: SUN, title: 'Masă VIP', why: 't', name: 'Masă VIP (4 persoane)', description: 'Masă rezervată', price: 400, capacity: 20, addon: false },
  { type: 'set_waves', slug: SUN, title: 'Valuri', why: 't', type_id: ga.id, waves: [{ label: 'Early bird', price: 30, until_sold: 3000, until_date: '' }, { label: 'Final', price: 45, until_sold: 0, until_date: '' }] },
];
chk = (await rpc('console_action_check', man, J(props))).actions;
assert(chk.every((c) => c.ok && c.allowed) && chk[1].after.includes('până pe 15.06.2027') && chk[4].after.includes('30 € (Early bird, până la 3000 vândute) → 45 €'),
  `each new proposal checks out and describes itself: ${chk.map((c) => c.after).join(' | ')}`);
const results = [];
for (const a of props) results.push(await rpc('console_apply', man, J(a)));
w = await ev(man, SUN);
assert(results.every((x) => x.ok) && w.brief.audience.startsWith('Cupluri') && w.plan.some((t) => t.custom && t.title.startsWith('Program cu DJ'))
  && w.plan.find((t) => t.key === 'gate_team').due_on === '2027-07-01' && w.types.some((t) => t.name.startsWith('Masă VIP')) && w.types.find((t) => t.id === ga.id).waves.length === 2,
  'all five apply in one tap: brief, own step, due date, new ticket type, price waves');
chk = (await rpc('console_action_check', fin, J([props[0], { ...props[1], role: 'finance', title: 'Raportul pentru bancă' }, props[4]]))).actions;
assert(!chk[0].allowed && chk[0].approver === 'Andreea' && chk[1].allowed && !chk[2].allowed, "finance adds its own steps; the brief and the waves go to Andreea as requests");
chk = (await rpc('console_action_check', radu, J([{ ...props[1], role: 'gate', title: 'Repetiție la porți' }]))).actions;
assert(chk[0].allowed, 'the coordinator can propose and add steps for his gate team');

// ---------------------------------------------------------------- what the browser key may call
const can = Object.fromEntries((await db.query(`select p.proname as f, has_function_privilege('anon', p.oid, 'execute') as anon
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`)).rows.map((x) => [x.f, x.anon]));
assert(['console_org_rules', 'console_org_rules_set', 'console_brief_set', 'console_step_add', 'console_step_due', 'console_step_remove', 'console_type_add', 'console_type_update', 'console_type_waves'].every((f) => can[f]),
  'the browser calls the new console functions');
assert(!['_wave_price', '_wave_now', '_price_waves_tick', '_plan', '_step_owner', '_org_rules', '_brief_json', '_waves_text', '_ticket_type_wave', '_settle_due'].some((f) => can[f]),
  'the price engine and the helpers stay closed to the browser key');

// ---------------------------------------------------------------- the demo reset
const before = await one(`select (select count(*) from public.event_steps)::int as steps, (select count(*) from public.event_briefs)::int as briefs, (select count(*) from public.price_waves)::int as waves`);
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
const after = await one(`select (select count(*) from public.event_steps)::int as steps, (select count(*) from public.event_briefs)::int as briefs, (select count(*) from public.price_waves)::int as waves`);
assert(before.steps > 0 && after.steps === 0 && after.briefs === before.briefs && after.waves === before.waves,
  `reset-demo.sql clears the team's own steps (${before.steps} → 0) and keeps briefs (${after.briefs}) and price waves (${after.waves})`);

console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL PLANNING CHECKS PASSED');
process.exit(fails ? 1 : 0);
