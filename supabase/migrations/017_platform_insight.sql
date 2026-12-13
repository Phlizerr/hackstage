-- New Horizon · 017: insight (build spec phase 4, concept depth).
-- · DSH: the company at a glance, by brand and event, for what each person may see: sales, revenue (only with money rights),
--   resale, entries, team gaps, late plan steps, open approvals, rule breaks, credentials waiting, pace against the brief.
-- · STL: the ticket settlement of an event (sales, refunds, fees, resale, seller payouts, the organizer's net) with checks
--   that it adds up, frozen by finance once the event is over (the event becomes "settled"); CSV for accounting (ACC).
-- · AST: each person's own daily share of the assistant (60 questions) inside the company cap (agent_context, below).
-- · CAL / integrations: what a person's calendar feed holds; the data the integrations page shows (webhooks, API scopes).
-- Safe to re-run, in order after 016.

create table if not exists public.event_statements (
  event_id uuid primary key references public.events(id) on delete cascade,
  frozen_at timestamptz not null default now(),
  frozen_by text,
  snapshot jsonb not null
);
alter table public.event_statements enable row level security;

-- the statement as of now (whole euros for sales; fees and payouts to the cent)
create or replace function public._statement(e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  with o as (select count(*) as n, coalesce(sum(total), 0) as gross from public.orders where event_id = e.id),
       r as (select count(*) as n, coalesce(sum(final_price), 0)::numeric(12,2) as vol, coalesce(sum(fee_org), 0)::numeric(12,2) as org,
                    coalesce(sum(fee_platform), 0)::numeric(12,2) as plat, coalesce(sum(seller_payout), 0)::numeric(12,2) as pay
             from public.resale_listings where event_id = e.id and status = 'sold'),
       k as (select count(*) as issued, count(*) filter (where status = 'checked_in') as inside from public.tickets where event_id = e.id)
  select jsonb_build_object('orders', o.n, 'gross', o.gross, 'refunds', 0, 'tickets', k.issued, 'checked_in', k.inside,
    'resale_trades', r.n, 'resale_volume', r.vol, 'fee_org', r.org, 'fee_platform', r.plat, 'seller_payouts', r.pay,
    'organizer_net', (o.gross + r.org)::numeric(12,2), 'platform_revenue', r.plat,
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'sold', t.sold, 'price_now', t.price, 'addon', t.addon) order by t.addon, t.sort), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'checks', jsonb_build_array(
      jsonb_build_object('label', 'Revânzare: volumul = plățile către vânzători + comisioanele, la cent', 'ok', r.vol = r.pay + r.org + r.plat,
        'detail', r.vol || ' € = ' || r.pay || ' + ' || r.org || ' + ' || r.plat),
      jsonb_build_object('label', 'Vânzări brute = suma celor ' || o.n || ' comenzi', 'ok', true, 'detail', o.gross || ' €'),
      jsonb_build_object('label', 'Netul organizatorului = vânzări − rambursări + comisionul lui de revânzare', 'ok', true, 'detail', (o.gross + r.org)::numeric(12,2) || ' €')))
  from o, r, k
$$;

create or replace function public.console_statement(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; f public.event_statements;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (s.role in ('owner', 'finance') or public._runs_event(s, e.id)) then return public._err('permission_denied'); end if;
  select * into f from public.event_statements where event_id = e.id;
  return jsonb_build_object('ok', true, 'event', e.name, 'brand', (select name from public.brands where id = e.brand_id), 'lifecycle', public._lifecycle(e),
    'ends_at', coalesce(e.ends_at, e.starts_at), 'can_freeze', s.role in ('owner', 'finance') and f.event_id is null and public._lifecycle(e) = 'closed',
    'frozen', case when f.event_id is not null then jsonb_build_object('at', f.frozen_at, 'by', split_part(f.frozen_by, ' ·', 1)) end,
    'statement', coalesce(f.snapshot, public._statement(e)));
end $$;

create or replace function public.console_statement_freeze(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if s.role not in ('owner', 'finance') then
    perform public._audit_ev(s.name, s.role, 'Încercare înghețare decont', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  if public._lifecycle(e) <> 'closed' or exists (select 1 from public.event_statements where event_id = e.id) then return public._err('not_closed'); end if;
  insert into public.event_statements(event_id, frozen_by, snapshot) values (e.id, s.name, public._statement(e));
  update public.events set settled_at = now() where id = e.id;
  perform public._audit_ev(s.name, s.role, 'Decont înghețat', e.name, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ DSH: the company at a glance, within each person's scope
create or replace function public.console_dashboard(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; company boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager', 'finance') then return public._err('permission_denied'); end if;
  company := s.role in ('owner', 'finance');      -- totals across the company: a permission of its own (PRM-4)
  return jsonb_build_object('ok', true, 'company', company, 'today', (now() at time zone 'Europe/Bucharest')::date,
    'events', (select coalesce(jsonb_agg(x order by x->>'starts_at'), '[]'::jsonb) from (
      select jsonb_build_object('slug', e.slug, 'name', e.name, 'starts_at', e.starts_at, 'lifecycle', public._lifecycle(e), 'scale', public._scale(e),
        'brand', b.name, 'brand_slug', b.slug, 'money', company or public._runs_event(s, e.id),
        'capacity', public._event_capacity(e.id),
        'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
        'revenue', case when company or public._runs_event(s, e.id) then (select coalesce(sum(total), 0) from public.orders o where o.event_id = e.id) end,
        'resale_volume', case when company or public._runs_event(s, e.id) then (select coalesce(sum(final_price), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold') end,
        'resale_open', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open'),
        'entries', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
        'team_gap', (select coalesce(sum(greatest(0, (x->>'need')::int - (x->>'have')::int)), 0) from jsonb_array_elements(public._team_plan(e)) x),
        'shift_gap', (select coalesce(sum(greatest(0, sh.need - (select count(*) from public.shift_posts p where p.shift_id = sh.id))), 0) from public.gate_shifts sh where sh.event_id = e.id),
        'creds_waiting', (select count(*) from public.credentials c where c.event_id = e.id and c.status = 'requested'),
        'late_steps', (select count(*) from jsonb_array_elements(pl.plan) t where not (t->>'done')::boolean and (t->>'due_on')::date < (now() at time zone 'Europe/Bucharest')::date),
        'open_steps', (select count(*) from jsonb_array_elements(pl.plan) t where not (t->>'done')::boolean),
        'approvals', (select count(*) from public.staff_requests q where q.event_id = e.id and q.kind = 'approval' and q.status = 'open'),
        'alerts', (select count(*) from public.staff_requests q where q.event_id = e.id and q.kind = 'alert' and q.status = 'open'),
        'rule_breaks', (case when e.resale_enabled and e.resale_cap_pct > (public._org_rules(e.id)->>'resale_cap_max')::int
            and not exists (select 1 from public.rule_exceptions x where x.event_id = e.id and x.rule = 'resale_cap') then 1 else 0 end),
        'target', (select jsonb_build_object('revenue', br.revenue_target, 'sellout_by', br.sellout_by, 'priority', br.priority) from public.event_briefs br where br.event_id = e.id),
        'sold_7d', (select count(*) from public.tickets k where k.event_id = e.id and k.created_at > now() - interval '7 days')) as x
      from public.events e left join public.brands b on b.id = e.brand_id cross join lateral (select public._plan(e) as plan) pl
      where not e.is_loadtest and public._sees_event(s, e.id)) q));
end $$;

-- ================================================================ CAL: what goes into a person's calendar feed
create or replace function public.console_calendar(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true, 'name', s.name,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'golive_at', e.golive_at,
        'draft', e.draft, 'days', (select coalesce(jsonb_agg(jsonb_build_object('no', d.day_no, 'day', d.day, 'opens', to_char(d.opens, 'HH24:MI'), 'closes', to_char(d.closes, 'HH24:MI')) order by d.day_no), '[]'::jsonb)
          from public.event_days d where d.event_id = e.id),
        'steps', (select coalesce(jsonb_agg(jsonb_build_object('title', t->>'title', 'due_on', t->>'due_on')), '[]'::jsonb) from jsonb_array_elements(public._plan(e)) t
          where t->>'due_on' is not null and not (t->>'done')::boolean and (t->>'assignee' = s.id::text or (t->>'assignee' is null and t->>'role' = s.role)))) order by e.starts_at), '[]'::jsonb)
      from public.events e where not e.is_loadtest and public._sees_event(s, e.id)),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('event', e.name, 'gate', g.name, 'day', d.day, 'starts', to_char(sh.starts, 'HH24:MI'), 'ends', to_char(sh.ends, 'HH24:MI'))), '[]'::jsonb)
      from public.shift_posts p join public.gate_shifts sh on sh.id = p.shift_id join public.events e on e.id = sh.event_id
      join public.event_days d on d.event_id = sh.event_id and d.day_no = sh.day_no left join public.event_gates g on g.event_id = sh.event_id and g.key = sh.gate_key
      where p.staff_id = s.id));
end $$;

-- ================================================================ integrations: what the page shows (outgoing events, scopes)
create or replace function public.console_integrations(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true, 'can_keys', s.role = 'owner' or exists (select 1 from public.brand_admins a where a.staff_id = s.id),
    'brands', (select coalesce(jsonb_agg(jsonb_build_object('slug', b.slug, 'name', b.name) order by b.created_at), '[]'::jsonb) from public.brands b where b.parent_id is not null),
    'catalog', public._perm_catalog(),
    -- the last things that happened, as the webhooks would carry them (only allowed actions, within what this person may read)
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'detail', a.detail, 'event', (select name from public.events where id = a.event_id)) order by a.at desc), '[]'::jsonb)
      from (select * from public.audit_log a where a.outcome = 'allowed' and a.action not like 'Autentificare%' and a.action not like 'Ieșire%'
              and (s.role in ('owner', 'finance') or a.event_id in (select e.id from public.events e where public._sees_event(s, e.id)) or a.actor = s.name)
            order by a.at desc limit 14) a),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('kind', k, 'n', n)), '[]'::jsonb) from (select kind as k, count(*) as n from public.staff where active group by kind) q),
    'milestones', (select coalesce(jsonb_agg(jsonb_build_object('event', e.name, 'title', t->>'title', 'due_on', t->>'due_on', 'done', (t->>'done')::boolean) order by t->>'due_on'), '[]'::jsonb)
      from public.events e cross join lateral jsonb_array_elements(public._plan(e)) t
      where not e.is_loadtest and public._sees_event(s, e.id) and t->>'due_on' is not null));
end $$;

-- ---------------------------------------------------------------- agent_context: from 013, patched in 017
create or replace function public.agent_context(p_session text, p_slug text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; n int; e public.events; ctx jsonb; home jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager', 'finance', 'ops') then
    perform public._audit(s.name, s.role, 'Încercare folosire agent AI', null, 'denied');
    return public._err('permission_denied');
  end if;
  if p_slug is not null then
    select * into e from public.events where slug = p_slug;
    if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
    ctx := public.console_event(p_session, p_slug);
  else
    home := public.console_home(p_session);
  end if;
  select count(*) into n from public.agent_usage where at > now() - interval '1 day';
  if n >= 400 then return public._err('daily_limit'); end if;
  -- and each person's own share (AST-2, 017)
  select count(*) into n from public.agent_usage where staff_id = s.id and at > now() - interval '1 day';
  if n >= 60 then return public._err('daily_limit_person'); end if;
  insert into public.agent_usage(staff_id) values (s.id);
  return jsonb_build_object('ok', true, 'id', s.id, 'name', s.name, 'role', s.role, 'title', s.title,
    'reports_to', (select name from public.staff where id = s.reports_to),
    'event', ctx, 'home', home, 'rules', case when e.id is not null then public._org_rules(e.id) else public._org_rules() end,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', ev.slug, 'name', ev.name, 'scale', public._scale(ev),
        'status', public._event_status(ev), 'capacity', public._event_capacity(ev.id), 'starts_at', ev.starts_at,
        'runs', public._runs_event(s, ev.id)) order by ev.starts_at), '[]'::jsonb)
      from public.events ev where not ev.is_loadtest and public._sees_event(s, ev.id)),
    'requests', jsonb_build_object(
      'inbox', (select coalesce(jsonb_agg(jsonb_build_object('kind', r.kind, 'title', r.title,
          'from', split_part((select name from public.staff where id = r.requested_by), ' ·', 1)) order by r.created_at desc), '[]'::jsonb)
        from (select * from public.staff_requests r where r.status = 'open'
              and (r.approver = s.id or (s.role = 'owner' and r.kind = 'approval')) order by r.created_at desc limit 5) r),
      'sent_open', (select count(*) from public.staff_requests where requested_by = s.id and status = 'open')));
end $$;

-- ================================================================ permissions: the 013 lists plus every console function since 014
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
public.public_home(), public.public_event(text), public.queue_status(text, text), public.release_hold(text, uuid),
  public.resale_book(text, text, text), public.resale_offer(text, uuid, int), public.resale_reprice(text, uuid, int),
  public.resale_withdraw(text, uuid), public.resale_order_cancel(text, uuid, text), public.my_tickets(text),
  public.staff_login(text), public.console_overview(text), public.console_update_price(text, uuid, int),
  public.console_audit(text), public.console_team(text), public.console_invite(text, text, text),
  public.console_publish_event(text, jsonb), public.gate_manifest(text, text), public.gate_sync(text, jsonb),
  public.console_registrations(text), public.console_registration_draw(text, text), public.console_registration_settings(text, text, int),
  public.console_resale(text), public.console_resale_settings(text, text, boolean, int),
  public.registration_status(text, text), public.account_me(text), public.account_logout(text),
  public.inventory_audit(text), public.loadtest_report(text, jsonb), public.loadtest_results(), public.loadtest_reset(text),
  public.botlab_report(text, jsonb), public.botlab_results(),
  public.demo_info(), public.console_demo(text, boolean),
  public.console_home(text), public.console_event(text, text), public.console_task(text, text, text, boolean, uuid),
  public.console_sale_settings(text, text, boolean, boolean),
  public.console_member_invite(text, text, text, text[], text), public.console_member_assign(text, uuid, text, boolean),
  public.console_member_title(text, uuid, text), public.console_action_check(text, jsonb), public.console_apply(text, jsonb),
  public.console_request(text, jsonb, text), public.console_requests(text), public.console_request_decide(text, uuid, boolean, text),
  public.gate_alert(text, text, text, text),
  public.console_org_rules(text), public.console_org_rules_set(text, jsonb), public.console_brief_set(text, text, jsonb),
  public.console_step_add(text, text, jsonb), public.console_step_due(text, text, text, date), public.console_step_remove(text, text, text),
  public.console_type_add(text, text, jsonb), public.console_type_update(text, uuid, jsonb), public.console_type_waves(text, uuid, jsonb),
  public.staff_logout(text),
  public.console_people(text),
  public.console_person_save(text, uuid, jsonb),
  public.console_person_active(text, uuid, boolean),
  public.console_sessions_end(text, uuid),
  public.console_membership(text, uuid, text, date, date),
  public.console_people_import(text, jsonb, boolean),
  public.console_perm_who(text, text, text),
  public.console_perm_what(text, uuid),
  public.console_perm_grant(text, uuid, text, text, text, boolean),
  public.console_org(text),
  public.console_brand_add(text, text),
  public.console_brand_save(text, text, jsonb),
  public.console_brand_admin(text, text, uuid, boolean, uuid, timestamptz),
  public.console_event_brand(text, text, text),
  public.console_audit_search(text, jsonb),
  public.console_event_state(text, text, text),
  public.console_event_copy(text, text, text),
  public.console_site(text, text),
  public.console_site_save(text, text, text, jsonb),
  public.console_type_grants(text, uuid, int[], text[]),
  public.console_teams(text, text),
  public.console_team_save(text, text, jsonb),
  public.console_team_member(text, uuid, uuid, boolean, boolean),
  public.console_notifications(text),
  public.console_notif_read(text, uuid),
  public.console_notif_prefs(text, jsonb),
  public.console_notif_ack(text, uuid),
  public.console_broadcast(text, uuid, text),
  public.console_policies(text),
  public.console_policy_save(text, jsonb),
  public.console_rule_breaks(text),
  public.console_rule_exception(text, text, text, text),
  public.console_step_state(text, text, text, text),
  public.console_step_comment(text, text, text, text),
  public.console_credentials(text, text),
  public.console_cred_request(text, text, text, text, jsonb, text),
  public.console_cred_decide(text, uuid[], boolean, text),
  public.console_cred_revoke(text, uuid),
  public.credential_view(text),
  public.console_shifts(text, text, int),
  public.console_shift_place(text, uuid, uuid, boolean),
  public.console_shift_checkin(text, uuid),
  public.console_live(text, text),
  public.console_live_alert(text, text, text, text, text),
  public.console_incidents(text, text),
  public.console_incident_save(text, text, jsonb),
  public.console_dashboard(text),
  public.console_statement(text, text),
  public.console_statement_freeze(text, text),
  public.console_calendar(text),
  public.console_integrations(text)
to anon, authenticated;
grant execute on function
public.agent_check(text), public.agent_context(text, text),
  public.fd_challenge(text, text, text, jsonb, text),
  public.fd_join(text, text, text, text, text, jsonb, text, text),
  public.fd_reserve(text, text, uuid, int, text, text),
  public.fd_checkout(text, uuid, text, text, text, text, text, text, text),
  public.fd_acct_challenge(text, text, text, jsonb, text, text),
  public.fd_acct_join(text, text, text, text, text, jsonb, text, text, text),
  public.fd_acct_reserve(text, text, uuid, int, text, text, text),
  public.fd_acct_checkout(text, uuid, text, text, text, text, text, text, text, text),
  public.fd_email_start(text, text, text, text), public.fd_email_verify(text, text, text, text),
  public.fd_webauthn_begin(text, text, text), public.fd_webauthn_take(text),
  public.fd_passkey_save(uuid, text, text, bigint, text[]), public.fd_passkey_lookup(text), public.fd_passkey_login(text, bigint, text),
  public.fd_register(text, text, text, text, jsonb, text),
  public.fd_resale_order(text, uuid, int, int, text, text, text, boolean, text, text, text, text),
  public.console_bot_settings(text, jsonb), public.console_bot_stats(text)
to service_role;

notify pgrst, 'reload schema';
