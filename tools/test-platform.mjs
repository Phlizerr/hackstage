// Local test of the platform concept (migrations 014–017, build spec of 29 Nov 2026) with PGlite: brands and their rules,
// sign-in lockout and expiring sessions, people (profiles, membership dates, deactivation, import), scoped grants and the
// "who can / what can" questions, the append-only audit log, the event lifecycle and copying an edition, the site map and
// ticket grants, teams, notifications (acknowledgement, escalation, broadcasts), the price approval policy, rule breaks,
// plan states and comments, credentials (quota, approval, holder page, revocation), shifts and overlaps, alerts routed by
// gate coverage, incidents, the dashboard, the settlement, the calendar, the assistant's share per person, the browser key.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const files = readdirSync(DIR).filter((f) => /^\d{3}_/.test(f)).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of files.filter((x) => x >= '013')) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));   // safe to re-run, in order

const rpc = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await rpc('staff_login', pin)).session;
const own = await login('999999'), man = await login('202601'), fin = await login('202602'), ioana = await login('202603'), radu = await login('202604'), bia = await login('202605');
const id = async (like) => (await one(`select id from public.staff where name like $1 order by created_at limit 1`, [like])).id;
const BP = 'beach-please-2027', SUN = 'sunset-session';

// ---------------------------------------------------------------- ORG
let o = await rpc('console_org', man);
const bpB = o.brands.find((b) => b.slug === 'beach-please'), niB = o.brands.find((b) => b.slug === 'nibiru');
assert(o.ok && o.group.name === 'NIBIRU Group' && bpB && niB, 'a group with two brands: NIBIRU and Beach, Please!');
assert(bpB.events.some((e) => e.slug === BP) && niB.events.some((e) => e.slug === SUN), 'every event belongs to one brand');
assert(bpB.rules.resale_cap_max === 120 && niB.rules.resale_cap_max === 150 && bpB.approver.startsWith('Bianca'), 'Beach, Please! has a stricter rule (120%) and its own admin');
assert((await rpc('console_brand_add', man, 'Neversea')).error === 'permission_denied' && (await rpc('console_brand_add', own, 'Neversea')).ok, 'only the owner adds a brand, from a form');
assert((await rpc('console_brand_save', bia, 'beach-please', { resale_cap_max: 160 })).error === 'org_rule', 'a brand rule cannot be looser than the group');
assert((await rpc('console_brand_save', bia, 'nibiru', { resale_cap_max: 130 })).error === 'permission_denied', "a brand admin can't change another brand");
assert((await rpc('console_resale_settings', man, BP, true, 130)).error === 'org_rule', 'the database refuses a resale cap above the brand rule');
assert((await rpc('console_resale_settings', man, SUN, true, 140)).ok, 'the other brand still allows 140%');

// ---------------------------------------------------------------- IAM
for (let i = 0; i < 10; i++) await rpc('staff_login', '000000');
assert((await rpc('staff_login', '202601')).error === 'too_many_attempts', '10 wrong PINs from one network lock sign-in');
assert(Number((await one(`select count(*) n from public.audit_log where action = 'Autentificare eșuată'`)).n) === 10, 'every failed sign-in is in the audit log');
await db.exec(`truncate public.staff_login_failures`);
const tmp = await login('202601');
assert((await rpc('staff_logout', tmp)).ok && (await rpc('console_home', tmp)).error === 'not_logged_in', 'signing out ends the session on the server');
const exp = await one(`select extract(epoch from expires_at - now()) / 3600 as h from public.staff_sessions where token = $1`, [fin]);
assert(Number(exp.h) > 7.9 && Number(exp.h) <= 8, 'finance sessions expire after 8 hours');
await db.query(`update public.staff_sessions set expires_at = now() - interval '1 minute' where token = $1`, [ioana]);
assert((await rpc('console_home', ioana)).error === 'not_logged_in', 'an expired session no longer works');

// ---------------------------------------------------------------- PPL
const paul = await id('Paul%'), elena = await id('Elena%');
let p = await rpc('console_people', radu);
assert(p.ok && p.people.find((x) => x.id === elena).can_edit && p.people.find((x) => x.id === elena).phone, "the coordinator manages the scanners who report to him, contacts included");
assert(!(await rpc('console_people', fin)).people.find((x) => x.id === elena).phone, "finance doesn't see a scanner's contact details");
assert((await rpc('console_person_save', bia, paul, { title: 'Sud 2', phone: '0700 000 222', role: 'ops' })).ok, 'a brand admin edits a profile and the role');
assert((await one(`select detail from public.audit_log where action = 'Profil modificat' order by id desc limit 1`)).detail.includes('rol: Personal poartă → Coordonator acces'), 'the change is kept as before → after');
await rpc('console_person_save', bia, paul, { role: 'gate' });
assert((await rpc('console_person_save', fin, paul, { title: 'X' })).error === 'permission_denied', "finance can't edit people");
await db.query(`update public.event_staff set ends_on = current_date - 1 where staff_id = (select id from public.staff where pin = '202604') and event_id = (select id from public.events where slug = $1)`, [SUN]);
assert((await rpc('console_event', radu, SUN)).error === 'event_not_found', 'a membership that ended takes the event away by itself');
await db.query(`update public.event_staff set ends_on = null where staff_id = (select id from public.staff where pin = '202604')`);
let d = await rpc('console_person_active', radu, paul, false);
assert(d.ok && d.memberships >= 1 && (await one(`select active from public.staff where id = $1`, [paul])).active === false, 'deactivation ends memberships and sessions at once');
assert((await rpc('staff_login', (await one(`select pin from public.staff where id = $1`, [paul])).pin)).error === 'invalid_pin', 'a deactivated person cannot sign in');
assert((await rpc('console_person_active', radu, paul, true)).ok, 'and can be reactivated');
const imp = await rpc('console_people_import', radu, [{ name: 'Maria Test', role: 'gate', slug: BP }, { name: 'X', role: 'gate', slug: BP }, { name: 'Ion Test', role: 'manager', slug: BP }], false);
assert(imp.valid === 1 && imp.rows[1].error && imp.rows[2].error, 'import previews every row, with the errors');
const made = await rpc('console_people_import', radu, [{ name: 'Maria Test', role: 'gate', slug: BP }], true);
assert(made.created.length === 1 && /^\d{6}$/.test(made.created[0].pin), 'import adds the valid rows and gives the PINs to the importer once');

// ---------------------------------------------------------------- PRM
let w = await rpc('console_perm_who', man, 'tickets.price', BP);
assert(w.people.some((x) => x.name.startsWith('Andreea')) && w.people.some((x) => x.name.startsWith('Bianca')) && !w.people.some((x) => x.name.startsWith('Mihai')), 'who can change a price at Beach, Please!');
w = await rpc('console_perm_who', man, 'gate.scan', BP);
assert(w.people.some((x) => x.name.startsWith('Elena') && x.part), 'a scanner scoped to the North gates covers only part of the event');
const what = await rpc('console_perm_what', man, await id('Radu%'));
assert(what.grants.some((g) => g.scope_type === 'gate_group'), "what Radu can do: coordinator on the North gates");
assert((await rpc('console_perm_grant', man, elena, 'viewer', 'event', BP, true)).error === 'permission_denied' && (await rpc('console_perm_grant', bia, elena, 'viewer', 'event', BP, true)).ok,
  'only admins grant roles, inside their brand');
assert((await rpc('console_perm_grant', bia, elena, 'admin', 'group', 'grup', true)).error === 'permission_denied', 'a brand admin cannot grant on the whole group');

// ---------------------------------------------------------------- AUD
let threw = false; try { await db.exec(`delete from public.audit_log where id = (select max(id) from public.audit_log)`); } catch { threw = true; }
assert(threw, 'nobody can delete an audit row');
const au = await rpc('console_audit_search', man, { slug: BP, outcome: 'allowed' });
assert(au.ok && au.rows.every((r) => r.outcome === 'allowed'), 'the audit log filters by event and outcome');
await rpc('console_audit_search', man, { export: true });
assert((await one(`select count(*) n from public.audit_log where action = 'Export jurnal (CSV)'`)).n > 0, 'an export is itself logged');

// ---------------------------------------------------------------- EVT, SITE
let ev = await rpc('console_event', man, BP);
assert(ev.event.lifecycle === 'on_sale' && ev.event.brand.name === 'Beach, Please!' && ev.rules.resale_cap_max === 120, "the event carries its lifecycle, brand and the brand's rules");
const site = await rpc('console_site', man, BP);
assert(site.days.length === 5 && site.areas.length === 7 && site.gates.length === 12, 'Beach, Please! has 5 days, 7 areas and 12 gates');
assert(site.types.find((t) => t.name === 'VIP').areas.join() === 'festival,vip' && site.types.find((t) => t.name === 'Camping Pass').areas.join() === 'camping', 'each ticket type grants its areas');
assert((await rpc('console_site', man, SUN)).gates.length === 1, 'a small night gets one default day, area and gate');
const ga = ev.types.find((t) => t.name === 'General Access');
assert((await rpc('console_type_grants', man, ga.id, [2], ['festival'])).ok && (await rpc('console_site', man, BP)).types.find((t) => t.id === ga.id).days.join() === '2', 'a type can be limited to one day');
await rpc('console_type_grants', man, ga.id, [], ['festival']);
const cp = await rpc('console_event_copy', bia, BP, null);
assert(cp.ok && cp.slug === 'beach-please-2028' && cp.people > 3, 'copying the edition makes a 2028 draft and invites the people back');
const c2 = await rpc('console_event', bia, cp.slug);
assert(c2.event.lifecycle === 'draft' && c2.types.length === ev.types.length && c2.types.every((t) => t.sold === 0) && (await rpc('console_site', bia, cp.slug)).gates.length === 12, 'the copy has the ticket setup (no sales) and the site');
assert((await rpc('public_event', cp.slug)).error === 'event_not_found' && !(await rpc('public_home')).some((e) => e.slug === cp.slug), 'a draft is private');
assert((await rpc('console_event_state', bia, cp.slug, 'announce')).ok && (await rpc('public_event', cp.slug)).ok, 'announcing makes the page public');

// ---------------------------------------------------------------- APR, NTF
const vip = ev.types.find((t) => t.name === 'VIP');
let pr = await rpc('console_update_price', man, vip.id, vip.price + 50);
assert(pr.error === 'needs_approval' && pr.approver === 'Bianca', 'a price change over 10% at Beach, Please! goes to the brand admin');
assert(Number((await one(`select price from public.ticket_types where id = $1`, [vip.id])).price) === vip.price, 'and is not applied yet');
assert((await rpc('console_update_price', man, vip.id, vip.price + 10)).ok, 'a change under the threshold applies at once');
let nb = await rpc('console_notifications', bia);
assert(nb.items.some((n) => n.kind === 'approval' && n.channels.includes('push')), 'the approver gets a notification, in the app and by push');
const req = (await rpc('console_requests', bia)).inbox.find((x) => x.kind === 'approval');
assert((await rpc('console_request_decide', bia, req.id, true, 'ok')).status === 'approved' && Number((await one(`select price from public.ticket_types where id = $1`, [vip.id])).price) === vip.price + 50,
  'the brand admin approves and the change applies exactly as asked');
assert((await rpc('console_notifications', man)).items.some((n) => n.kind === 'decided'), 'the requester hears the decision');
assert((await rpc('console_update_price', own, vip.id, vip.price + 100)).ok, 'the owner is not held by the policy');
const sunType = (await rpc('console_event', man, SUN)).types[0];
assert((await rpc('console_update_price', man, sunType.id, sunType.price * 2)).ok, "NIBIRU has no price policy: the manager's change applies");
pr = await rpc('console_update_price', man, vip.id, vip.price + 300);
await db.query(`update public.staff_requests set deadline = now() - interval '1 hour' where id = $1`, [pr.request_id]);
await rpc('console_notifications', man);
const esc1 = await one(`select approver, escalated from public.staff_requests where id = $1`, [pr.request_id]);
assert(esc1.escalated && esc1.approver === await id('Sebastian%'), 'a missed deadline escalates the request: to the deputy, or to the owner when the deputy asked for it');
const al = await rpc('gate_alert', await login('202603'), BP, 'queue', 'coadă');
nb = await rpc('console_notifications', man);
const crit = nb.items.find((n) => n.critical);
assert(al.ok && crit && crit.channels.includes('sms'), 'a gate alert is critical: app, push and SMS');
await db.exec(`update public.notifications set created_at = now() - interval '5 minutes' where critical and ack_at is null`);
assert((await rpc('console_notifications', own)).items.some((n) => n.kind === 'escalation'), 'unacknowledged for 2 minutes, it climbs to the next lead');
const nm2 = (await rpc('console_notifications', man)).items.find((n) => n.critical);
assert((await rpc('console_notif_ack', man, nm2.id)).ok, 'acknowledging an alert');
const tm = await rpc('console_teams', radu, BP);
const nord = tm.teams.find((t) => t.name === 'Porțile Nord');
assert(tm.ok && nord.can_manage && nord.members.some((m) => m.lead && m.name.startsWith('Radu')), 'teams nest, with leads (Radu leads the North gates)');
assert((await rpc('console_broadcast', radu, nord.id, 'Fiți la post la 15:30.')).sent >= 1, 'a lead messages the team');
assert((await rpc('console_notif_prefs', man, { approval: 'app', x: 'all' })).prefs.approval === 'app', 'notification preferences per type');
const pol = await rpc('console_policies', man);
assert(pol.brands.find((b) => b.slug === 'beach-please').policies.some((x) => x.action === 'set_price' && Number(x.threshold) === 10 && x.enforced), 'the policies page lists the Beach, Please! price policy');
assert((await rpc('console_policy_save', man, { brand: 'beach-please', action: 'set_price', threshold: 50 })).error === 'permission_denied', 'only brand admins change policies');

// ---------------------------------------------------------------- RUL, PLAN
await db.exec(`update public.events set resale_cap_pct = 150 where slug = 'beach-please-2027'`);
let rb = await rpc('console_rule_breaks', bia);
assert(rb.items.some((x) => x.slug === BP && x.rule === 'resale_cap' && x.value === 150 && x.max === 120 && !x.exception), 'the event above its brand rule is listed');
assert((await rpc('console_rule_exception', man, BP, 'resale_cap', 'motiv bun')).error === 'permission_denied' && (await rpc('console_rule_exception', bia, BP, 'resale_cap', 'Contract semnat înainte')).ok,
  'an admin records an exception');
assert((await rpc('console_rule_breaks', bia)).items.find((x) => x.slug === BP).exception, 'the exception shows on the list');
assert((await rpc('console_step_state', man, BP, 'publish', 'blocked')).ok && (await rpc('console_step_comment', man, BP, 'publish', 'Așteptăm line-up-ul.')).ok, 'a step can be blocked and commented');
assert((await rpc('console_event', man, BP)).plan_extra.publish.state === 'blocked', 'the plan shows the state and the comments');

// ---------------------------------------------------------------- CRD
let cr = await rpc('console_credentials', man, BP);
assert(cr.ok && cr.types.length === 8 && cr.types.find((t) => t.key === 'crew').quota === 12, 'credential types with days, areas and quotas');
assert((await rpc('console_cred_request', man, BP, 'crew', 'Stage Vendor SRL', ['A B C', 'D E F'], null)).error === 'quota', 'a request over the company quota is refused');
const rq = await rpc('console_cred_request', radu, BP, 'security', 'SecurPro SRL', ['Mihai Paz'], null);
assert(rq.ok && rq.approver === 'Bianca', 'a lead asks; the accreditation office approves');
const mine = (await rpc('console_credentials', bia, BP)).items.filter((x) => x.status === 'requested');
assert((await rpc('console_cred_decide', radu, mine.map((x) => x.id), true, null)).error === 'permission_denied', "the requester can't approve");
assert((await rpc('console_cred_decide', bia, mine.map((x) => x.id), true, null)).decided === mine.length, 'the brand admin approves');
const iss = (await rpc('console_credentials', bia, BP)).items.find((x) => x.status === 'issued' && x.token);
const view = await rpc('credential_view', iss.token);
assert(view.ok && view.seed && view.days.length >= 1, "the holder's link shows the credential with its rotating code");
assert((await rpc('console_cred_revoke', bia, iss.id)).ok && !(await rpc('credential_view', iss.token)).seed, 'a revoked credential has no code any more');

// ---------------------------------------------------------------- SHF, LIVE, INC
const sh = await rpc('console_shifts', radu, BP, 1);
assert(sh.ok && sh.gates.length === 10 && sh.gates.find((g) => g.key === 'n1').shifts[0].posts.some((x) => x.overlaps.length), 'shifts per gate and day; an overlap is flagged');
const n2 = sh.gates.find((g) => g.key === 'n2').shifts[0];
assert((await rpc('console_shift_place', radu, n2.id, elena, true)).overlaps.length >= 1, 'placing someone already on another shift warns');
assert((await rpc('console_shift_place', await login('202603'), n2.id, elena, false)).error === 'permission_denied', "a scanner can't place people");
const io2 = await login('202603');
const n3 = (await rpc('console_shifts', io2, BP, 1)).gates.find((g) => g.key === 'n3').shifts.find((x) => x.posts.some((y) => y.name.startsWith('Ioana')));
assert((await rpc('console_shift_checkin', io2, n3.id)).ok, 'the scanner checks in at the post');
await db.exec(`update public.staff_requests set created_at = now() - interval '5 minutes' where kind = 'alert'`);
assert((await rpc('gate_alert', io2, BP, 'queue', 'coadă')).to === 'Radu', 'after check-in, the alert goes to whoever covers that gate (the North gates lead)');
const lv = await rpc('console_live', man, BP);
assert(lv.ok && lv.gates.find((g) => g.key === 'vip').cover === 'Radu' && lv.alerts.length >= 1, 'the live board: coverage per gate and the alerts with their state');
assert((await rpc('console_live_alert', fin, BP, 'n3', 'queue', null)).error === 'permission_denied', 'finance raises no gate alerts');
const inc = await rpc('console_incident_save', radu, BP, { kind: 'fake_ticket', severity: 'high', gate: 'n3', title: 'Bilet fals la Nord 3' });
await rpc('console_incident_save', radu, BP, { id: inc.id, assignee: elena });
await rpc('console_incident_save', radu, BP, { id: inc.id, state: 'escalated' });
await rpc('console_incident_save', man, BP, { id: inc.id, state: 'resolved', notes: 'gata' });
const li = (await rpc('console_incidents', man, BP)).items.find((x) => x.id === inc.id);
assert(li.state === 'resolved' && li.timeline.length === 4, 'an incident is opened, assigned, escalated and resolved, with its timeline');

// ---------------------------------------------------------------- DSH, STL, CAL, AST
const dsh = await rpc('console_dashboard', fin);
assert(dsh.ok && dsh.company && dsh.events.some((e) => e.slug === BP && e.team_gap > 0 && e.shift_gap > 0), 'the dashboard shows each event with its gaps');
assert(!(await rpc('console_dashboard', man)).company && (await rpc('console_dashboard', radu)).error === 'permission_denied', 'company totals only for owner and finance; no dashboard for the coordinator');
const stl = await rpc('console_statement', fin, SUN);
assert(stl.ok && stl.statement.checks.every((c) => c.ok) && !stl.can_freeze, 'the settlement adds up and waits for the event to end');
assert((await rpc('console_statement_freeze', fin, SUN)).error === 'not_closed', 'it cannot be frozen before the last day');
await db.exec(`update public.events set starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' where slug = 'stand-up-the-fool'`);
assert((await rpc('console_statement_freeze', man, 'stand-up-the-fool')).error === 'permission_denied' && (await rpc('console_statement_freeze', fin, 'stand-up-the-fool')).ok, 'finance freezes a past event');
assert((await rpc('console_event', own, 'stand-up-the-fool')).event.lifecycle === 'settled', 'the event is settled');
const cal = await rpc('console_calendar', man);
assert(cal.ok && cal.events.length >= 4 && cal.events.find((e) => e.slug === BP).days.length === 5, 'the calendar feed holds the events and their days');
await db.exec(`insert into public.agent_usage(staff_id) select id from public.staff, generate_series(1, 60) where pin = '202601'`);
assert((await rpc('agent_context', man, BP)).error === 'daily_limit_person' && (await rpc('agent_context', bia, BP)).ok, "each person has their own daily share of the assistant");

// ---------------------------------------------------------------- the browser key
const anonCan = async (fn) => (await one(`select has_function_privilege('anon', p.oid, 'execute') x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1 limit 1`, [fn])).x;
const closed = ['_org_rules', '_brand_rules', '_brand_approver', '_is_brand_admin', '_notify', '_escalate_due', '_gate_cover', '_statement', '_perm_roles', '_shift_overlaps', '_lifecycle', '_site_default'];
const openF = ['console_people', 'console_org', 'console_policies', 'console_credentials', 'credential_view', 'console_shifts', 'console_live', 'console_dashboard', 'staff_logout'];
assert((await Promise.all(closed.map(anonCan))).every((x) => !x), `helpers closed to the browser key (${closed.length})`);
assert((await Promise.all(openF.map(anonCan))).every(Boolean), 'the new console functions are open to the browser key (and check the session)');

// ---------------------------------------------------------------- the demo reset
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
const after = await one(`select (select count(*) from public.notifications) n, (select count(*) from public.incidents) i, (select count(*) from public.staff where not active) off,
  (select count(*) from public.audit_log) a, (select resale_cap_pct from public.events where slug = 'beach-please-2027') cap, (select count(*) from public.brands) b`);
assert(Number(after.n) === 0 && Number(after.i) === 0 && Number(after.off) === 0 && Number(after.a) === 0 && Number(after.cap) === 120 && Number(after.b) >= 3,
  'reset-demo.sql empties notifications, incidents and the (append-only) audit log, brings people back, keeps the brands, caps BP at its rule');

console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL PLATFORM CHECKS PASSED');
process.exit(fails ? 1 : 0);
