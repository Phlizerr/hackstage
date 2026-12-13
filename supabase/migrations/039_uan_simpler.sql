-- UAN, simpler (13 Dec 2026): the edition is organised around its departments, as the festival team asked. A department's page
-- opens the tools its work needs (the line-up's booking, production's build and deliveries, the bars' traders and crew, the
-- partners, security's access and gates), so console_modules (redefined from 038) also says which tools each department holds:
-- lineup, production, vendors, partners (the module teams in its tree), crew (crew records in its tree), access (the gates held
-- in its tree, more than one). What a person may open inside a tool is still decided by the tool's own functions.

create or replace function public.console_modules(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true,
    'budget', public._bud_reads(s, e.id),
    'budget_orders', public._bud_all(s, e.id) or exists (select 1 from public.budget_lines l where l.event_id = e.id and public._bud_line_sees(s, l)),
    'crew', public._runs_event(s, e.id) or exists (select 1 from public.teams t where t.event_id = e.id and public._leads_team(s, t.id)),
    'lineup', public._lineup_edits(s, e.id) or public._lineup_fees(s, e.id),
    'production', public._prod_sees(s, e.id),
    'partners', s.role <> 'gate' and exists (select 1 from public.pitches p where p.event_id = e.id union all select 1 from public.sponsors sp where sp.event_id = e.id
      union all select 1 from public.teams t where t.event_id = e.id and t.module in ('vendors', 'partners')),
    'bank', s.role in ('owner', 'finance'),
    -- each department and the tools its work holds
    'depts', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'tools', (
        select coalesce(jsonb_agg(x.tool order by x.ord), '[]'::jsonb) from (
          select 'lineup' tool, 1 ord where exists (select 1 from public.teams t where t.id in (select public._team_tree(d.id)) and t.module = 'lineup')
          union all select 'production', 2 where exists (select 1 from public.teams t where t.id in (select public._team_tree(d.id)) and t.module = 'production')
          union all select 'vendors', 3 where exists (select 1 from public.teams t where t.id in (select public._team_tree(d.id)) and t.module = 'vendors')
          union all select 'partners', 4 where exists (select 1 from public.teams t where t.id in (select public._team_tree(d.id)) and t.module = 'partners')
          union all select 'crew', 5 where exists (select 1 from public.crew c where c.team_id in (select public._team_tree(d.id)))
          -- access: the department that holds the gates (more than a single service gate of its own)
          union all select 'access', 6 where (select count(distinct g) from public.teams t, unnest(t.gates) g where t.id in (select public._team_tree(d.id))) > 1) x)) order by d.sort, d.name), '[]'::jsonb)
      from public.teams d where d.event_id = e.id and d.parent_id is null));
end $$;
grant execute on function public.console_modules(text, text) to anon, authenticated;

-- a person's notifications (redefined from 015): only about what they can open; an event UAN doesn't show (festivals only, or
-- one they no longer work on) is not news to them
create or replace function public.console_notifications(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  perform public._escalate_due();
  return jsonb_build_object('ok', true, 'prefs', s.notif_prefs,
    'unread', (select count(*) from public.notifications n where n.staff_id = s.id and n.read_at is null and (n.event_id is null or public._sees_event(s, n.event_id))),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'link', n.link, 'critical', n.critical,
        'channels', n.channels, 'deliveries', n.deliveries, 'at', n.created_at, 'read', n.read_at is not null, 'ack_at', n.ack_at, 'escalated_at', n.escalated_at,
        'event', (select name from public.events where id = n.event_id)) order by n.created_at desc), '[]'::jsonb)
      from (select * from public.notifications n0 where n0.staff_id = s.id and (n0.event_id is null or public._sees_event(s, n0.event_id)) order by n0.created_at desc limit 60) n));
end $$;
grant execute on function public.console_notifications(text) to anon, authenticated;
