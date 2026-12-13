-- New Horizon · 011: an assistant for every role, proposals applied in one tap, approvals up the hierarchy.
-- The planner proposes concrete changes ("actions"). A person applies one with their own login, through the same console
-- function the manual screen uses, so the database still decides what each role may do. A change beyond the person's role
-- becomes an approval request for the nearest person above them who may make it on that event (the owner last).
-- Gate staff get no AI: an offline guide in the scanner and a button that alerts their coordinator, which lands here too.
-- Safe to re-run. No table holding data is dropped or truncated.

-- ================================================================ requests: approvals and alerts from the gate
create table if not exists public.staff_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('approval', 'alert')),
  event_id uuid references public.events(id) on delete cascade,
  requested_by uuid not null references public.staff(id) on delete cascade,
  approver uuid references public.staff(id) on delete set null,
  action jsonb,                 -- the proposal, as the assistant wrote it (approvals only)
  title text not null,
  note text,
  status text not null default 'open' check (status in ('open', 'approved', 'declined', 'done', 'failed')),
  result jsonb,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists staff_requests_approver_idx on public.staff_requests(approver, status);
create index if not exists staff_requests_by_idx on public.staff_requests(requested_by, created_at desc);
alter table public.staff_requests enable row level security;

-- ================================================================ actions: what the assistant may propose
-- set_price · resale_rules · sale_mode · invite_budget · draw_now · step_done · step_assign · invite_member · assign_member
-- set_post · download_report (the last one runs in the browser: a CSV of what you already see). Not the event's size (chosen
-- once, at creation) and not bot protection (built into the platform): see 012.
create or replace function public._action_valid(a jsonb)
returns boolean language sql immutable as $$
  select coalesce(case a->>'type'
    when 'set_price' then (a->>'type_id') ~* '^[0-9a-f-]{36}$' and jsonb_typeof(a->'price') = 'number'
    when 'resale_rules' then jsonb_typeof(a->'enabled') = 'boolean' and jsonb_typeof(a->'cap_pct') = 'number'
    when 'sale_mode' then a->>'mode' in ('direct', 'account', 'registration')
    when 'invite_budget' then jsonb_typeof(a->'budget') = 'number'
    when 'draw_now' then true
    when 'step_done' then a->>'key' is not null
    when 'step_assign' then a->>'key' is not null and (a->>'assignee_id') ~* '^[0-9a-f-]{36}$'
    when 'invite_member' then length(trim(coalesce(a->>'name', ''))) >= 2 and a->>'role' in ('manager', 'finance', 'ops', 'gate')
    when 'assign_member' then (a->>'staff_id') ~* '^[0-9a-f-]{36}$' and jsonb_typeof(a->'on') = 'boolean'
    when 'set_post' then (a->>'staff_id') ~* '^[0-9a-f-]{36}$' and a->>'post' is not null
    when 'download_report' then true
    else false end, false)
$$;

-- the event an action is about: a price names a ticket type, every other action names the event
create or replace function public._action_event(a jsonb)
returns public.events language plpgsql stable security definer set search_path = public as $$
declare e public.events;
begin
  if a->>'type' = 'set_price' then
    begin
      select ev.* into e from public.events ev join public.ticket_types t on t.event_id = ev.id where t.id = (a->>'type_id')::uuid;
    exception when others then e := null;
    end;
    if e.id is not null and a->>'slug' is not null and e.slug <> a->>'slug' then e := null; end if;
  else
    select * into e from public.events where slug = a->>'slug';
  end if;
  return e;
end $$;

-- the team member an action is about (assignee, or the member to move or give a post to)
create or replace function public._action_member(a jsonb)
returns public.staff language plpgsql stable security definer set search_path = public as $$
declare m public.staff;
begin
  begin
    select * into m from public.staff where id = coalesce(a->>'staff_id', a->>'assignee_id')::uuid;
  exception when others then m := null;
  end;
  return m;
end $$;

-- may this member make the change themselves? Mirrors the console functions, which check again when it is applied.
create or replace function public._action_allowed(s public.staff, a jsonb)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare e public.events; m public.staff; d record; r text; t text := a->>'type';
begin
  if s.id is null or not public._action_valid(a) then return false; end if;
  e := public._action_event(a);
  if e.id is null or not public._sees_event(s, e.id) then return false; end if;
  if t in ('set_price', 'resale_rules', 'sale_mode', 'invite_budget', 'draw_now', 'step_assign') then
    return public._runs_event(s, e.id);
  elsif t = 'step_done' then
    select * into d from public._plan_def() x where x.key = a->>'key' and public._scale(e) = any (x.scales);
    if not found then return false; end if;
    r := case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end;
    return public._runs_event(s, e.id) or s.role = r;
  elsif t = 'invite_member' then
    return (s.role = 'owner' and a->>'role' in ('manager', 'finance', 'ops', 'gate'))
        or (s.role = 'manager' and a->>'role' in ('ops', 'gate') and public._runs_event(s, e.id))
        or (s.role = 'ops' and a->>'role' = 'gate');
  elsif t = 'assign_member' then
    m := public._action_member(a);
    if m.id is null or m.role not in ('manager', 'ops', 'gate') then return false; end if;
    return s.role = 'owner'
        or (s.role = 'manager' and m.role in ('ops', 'gate') and public._runs_event(s, e.id))
        or (s.role = 'ops' and m.role = 'gate' and m.reports_to = s.id);
  elsif t = 'set_post' then
    m := public._action_member(a);
    if m.id is null or m.role = 'owner' then return false; end if;
    return s.role = 'owner'
        or (s.role = 'manager' and m.role in ('ops', 'gate') and exists (select 1 from public.event_staff x
              join public.event_staff y on x.event_id = y.event_id where x.staff_id = s.id and y.staff_id = m.id))
        or (s.role = 'ops' and m.role = 'gate' and m.reports_to = s.id);
  elsif t = 'download_report' then
    return s.role in ('owner', 'finance') or public._runs_event(s, e.id);
  end if;
  return false;
end $$;

-- who decides a change the requester may not make: the nearest person above them (going up "reports to") who may make it
-- on that event, else a manager who runs the event, and the owner last
create or replace function public._approver_for(req public.staff, a jsonb)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare cur uuid := req.reports_to; st public.staff; hops int := 0; e public.events; x uuid;
begin
  while cur is not null and hops < 8 loop
    select * into st from public.staff where id = cur;
    exit when not found;
    if st.role <> 'owner' and public._action_allowed(st, a) then return st.id; end if;
    cur := st.reports_to; hops := hops + 1;
  end loop;
  e := public._action_event(a);
  if e.id is not null then
    select m.id into x from public.staff m join public.event_staff es on es.staff_id = m.id
      where es.event_id = e.id and m.role = 'manager' and m.id <> req.id and public._action_allowed(m, a)
      order by es.created_at limit 1;
    if x is not null then return x; end if;
  end if;
  select id into x from public.staff where role = 'owner' order by created_at limit 1;
  return x;
end $$;

create or replace function public._mode_ro(acct boolean, reg boolean)
returns text language sql immutable as $$
  select case when reg then 'cont + înscriere + tragere la sorți' when acct then 'cont obligatoriu' else 'fără cont' end
$$;

-- what an action changes, in words (now → after), for the card in the chat and for the request
create or replace function public._action_describe(a jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e public.events; m public.staff; tt public.ticket_types; t text := a->>'type'; bf text; af text; pl jsonb; nm text;
begin
  if not public._action_valid(a) then return jsonb_build_object('before', null, 'after', null); end if;
  e := public._action_event(a);
  m := public._action_member(a);
  nm := split_part(m.name, ' ·', 1);
  case t
  when 'set_price' then
    select * into tt from public.ticket_types where id = (a->>'type_id')::uuid;
    bf := tt.name || ': ' || public._fmt(tt.price) || ' €';
    af := tt.name || ': ' || public._fmt(round((a->>'price')::numeric)) || ' €';
  when 'resale_rules' then
    bf := case when e.resale_enabled then 'pornită, plafon ' || e.resale_cap_pct::int || '%' else 'oprită' end;
    af := case when (a->>'enabled')::boolean then 'pornită, plafon ' || round((a->>'cap_pct')::numeric) || '%' else 'oprită' end;
  when 'sale_mode' then
    bf := public._mode_ro(e.requires_account, e.registration_required);
    af := public._mode_ro(a->>'mode' in ('account', 'registration'), a->>'mode' = 'registration');
  when 'invite_budget' then
    bf := coalesce(public._fmt(e.invite_budget) || ' invitații', 'fără număr stabilit');
    af := public._fmt(round((a->>'budget')::numeric)) || ' invitații';
  when 'draw_now' then
    bf := case when e.last_draw_at is null then 'nicio tragere încă'
               else 'ultima tragere acum ' || greatest(1, (extract(epoch from now() - e.last_draw_at) / 60)::int) || ' min' end;
    af := 'invitații noi acum (în total ' || coalesce(public._fmt(e.invite_budget), '—') || ')';
  when 'step_done' then
    select x into pl from jsonb_array_elements(public._plan(e)) x where x->>'key' = a->>'key';
    bf := coalesce(pl->>'title', a->>'key') || ': ' || case when (pl->>'done')::boolean then 'bifat' else 'nebifat' end;
    af := coalesce(pl->>'title', a->>'key') || ': bifat';
  when 'step_assign' then
    select x into pl from jsonb_array_elements(public._plan(e)) x where x->>'key' = a->>'key';
    bf := coalesce(pl->>'title', a->>'key') || ': ' || coalesce('încredințat lui ' || split_part(pl->>'assignee_name', ' ·', 1), 'neîncredințat');
    af := coalesce(pl->>'title', a->>'key') || ': încredințat lui ' || coalesce(nm, '?');
  when 'invite_member' then
    bf := null;
    af := trim(a->>'name') || ' · ' || public._role_ro(a->>'role')
      || case when nullif(trim(a->>'post'), '') is null or position(lower(trim(a->>'post')) in lower(a->>'name')) > 0 then ''
              else ' · ' || trim(a->>'post') end;
  when 'assign_member' then
    bf := nm || case when exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = m.id)
                     then ' lucrează la eveniment' else ' nu e la eveniment' end;
    af := nm || case when (a->>'on')::boolean then ' lucrează la eveniment' else ' retras de la eveniment' end;
  when 'set_post' then
    bf := nm || ': ' || coalesce(m.title, 'fără post');
    af := nm || ': ' || coalesce(nullif(trim(a->>'post'), ''), 'fără post');
  else
    bf := null; af := 'raport CSV: bilete, încasări, revânzări';
  end case;
  return jsonb_build_object('event', e.name, 'slug', e.slug, 'before', bf, 'after', af);
end $$;

-- run an action with the given login, through the console function that does the same thing on screen
create or replace function public._apply_action(p_session text, a jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; md text := a->>'mode';
begin
  if not public._action_valid(a) or a->>'type' = 'download_report' then return public._err('bad_request'); end if;
  e := public._action_event(a);
  if e.id is null then return public._err('event_not_found'); end if;
  return case a->>'type'
    when 'set_price' then public.console_update_price(p_session, (a->>'type_id')::uuid, round((a->>'price')::numeric)::int)
    when 'resale_rules' then public.console_resale_settings(p_session, e.slug, (a->>'enabled')::boolean, round((a->>'cap_pct')::numeric)::int)
    when 'sale_mode' then public.console_sale_settings(p_session, e.slug, md in ('account', 'registration'), md = 'registration')
    when 'invite_budget' then public.console_registration_settings(p_session, e.slug, round((a->>'budget')::numeric)::int)
    when 'draw_now' then public.console_registration_draw(p_session, e.slug)
    when 'step_done' then public.console_task(p_session, e.slug, a->>'key', true, null)
    when 'step_assign' then public.console_task(p_session, e.slug, a->>'key', null, (a->>'assignee_id')::uuid)
    when 'invite_member' then public.console_member_invite(p_session, a->>'name', a->>'role', array[e.slug], nullif(trim(coalesce(a->>'post', '')), ''))
    when 'assign_member' then public.console_member_assign(p_session, (a->>'staff_id')::uuid, e.slug, (a->>'on')::boolean)
    when 'set_post' then public.console_member_title(p_session, (a->>'staff_id')::uuid, a->>'post')
    else public._err('bad_request') end;
exception when others then
  return public._err('bad_request');
end $$;

-- ================================================================ the team: a member's post (e.g. "Poarta Nord")
-- owner: anyone · manager: coordinators and gate staff on events they run · coordinator: gate staff who report to them
create or replace function public.console_member_title(p_session text, p_staff uuid, p_title text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; m public.staff; allowed boolean; t text := nullif(left(trim(coalesce(p_title, '')), 60), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into m from public.staff where id = p_staff;
  if m.id is null or m.role = 'owner' then return public._err('bad_request'); end if;
  allowed := s.role = 'owner'
    or (s.role = 'manager' and m.role in ('ops', 'gate') and exists (select 1 from public.event_staff x
          join public.event_staff y on x.event_id = y.event_id where x.staff_id = s.id and y.staff_id = m.id))
    or (s.role = 'ops' and m.role = 'gate' and m.reports_to = s.id);
  if not allowed then
    perform public._audit(s.name, s.role, 'Încercare schimbare post', m.name || ' → ' || coalesce(t, '—'), 'denied');
    return public._err('permission_denied');
  end if;
  update public.staff set title = t where id = m.id;
  perform public._audit(s.name, s.role, 'Post schimbat', m.name || ': ' || coalesce(m.title, '—') || ' → ' || coalesce(t, '—'), 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ the browser: check, apply, ask for approval
-- for each proposed action: may I apply it myself, who would approve it otherwise, and what it changes (now → after)
create or replace function public.console_action_check(p_session text, p_actions jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; a jsonb; res jsonb := '[]'::jsonb; e public.events; ap uuid; ok boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if jsonb_typeof(p_actions) is distinct from 'array' then return public._err('bad_request'); end if;
  for a in select * from jsonb_array_elements(p_actions) limit 6 loop
    e := public._action_event(a);
    if not public._action_valid(a) or e.id is null or not public._sees_event(s, e.id) then
      res := res || jsonb_build_array(jsonb_build_object('ok', false));
      continue;
    end if;
    ok := public._action_allowed(s, a);
    ap := case when ok or a->>'type' = 'download_report' then null else public._approver_for(s, a) end;
    res := res || jsonb_build_array(public._action_describe(a) || jsonb_build_object('ok', true, 'allowed', ok,
      'approver', (select split_part(name, ' ·', 1) from public.staff where id = ap),
      'approver_role', (select role from public.staff where id = ap)));
  end loop;
  return jsonb_build_object('ok', true, 'actions', res);
end $$;

-- apply a proposal with my own rights; the console function writes its own audit line, this adds where it came from
create or replace function public.console_apply(p_session text, p_action jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; r jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if not public._action_valid(p_action) or p_action->>'type' = 'download_report' then return public._err('bad_request'); end if;
  e := public._action_event(p_action);
  if e.id is null or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  r := public._apply_action(p_session, p_action);
  if coalesce((r->>'ok')::boolean, false) then
    perform public._audit(s.name, s.role, 'Propunere a asistentului aplicată',
      coalesce(e.name || ': ', '') || left(coalesce(nullif(trim(p_action->>'title'), ''), p_action->>'type'), 140), 'allowed');
  end if;
  return r;
end $$;

-- a change beyond my role goes up the hierarchy, as a request
create or replace function public.console_request(p_session text, p_action jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; ap uuid; apn text; rid uuid; n int; d jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' or not public._action_valid(p_action) or p_action->>'type' = 'download_report' then return public._err('bad_request'); end if;
  e := public._action_event(p_action);
  if e.id is null or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if public._action_allowed(s, p_action) then return public._err('can_apply'); end if;
  select count(*) into n from public.staff_requests where requested_by = s.id and status = 'open';
  if n >= 20 then return public._err('too_many_requests'); end if;
  ap := public._approver_for(s, p_action);
  if ap is null then return public._err('no_approver'); end if;
  d := public._action_describe(p_action);
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note)
    values ('approval', e.id, s.id, ap, p_action, left(coalesce(nullif(trim(p_action->>'title'), ''), d->>'after', 'Schimbare'), 140),
            nullif(left(trim(coalesce(p_note, '')), 300), ''))
    returning id into rid;
  select name into apn from public.staff where id = ap;
  perform public._audit(s.name, s.role, 'Cerere de aprobare trimisă',
    e.name || ': ' || left(coalesce(nullif(trim(p_action->>'title'), ''), d->>'after', ''), 120) || ' → ' || split_part(apn, ' ·', 1), 'allowed');
  return jsonb_build_object('ok', true, 'id', rid, 'approver', split_part(apn, ' ·', 1));
end $$;

create or replace function public._request_json(r public.staff_requests)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'kind', r.kind, 'title', r.title, 'note', r.note, 'status', r.status,
    'created_at', r.created_at, 'decided_at', r.decided_at, 'decided_by', split_part(r.decided_by, ' ·', 1),
    'action', r.action, 'result', r.result,
    'event', (select jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent) from public.events e where e.id = r.event_id),
    'from', (select jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title) from public.staff st where st.id = r.requested_by),
    'to', (select jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role) from public.staff st where st.id = r.approver),
    'change', case when r.kind = 'approval' and r.action is not null then public._action_describe(r.action) end)
$$;

-- what waits for me (approvals I decide, alerts from my gates) and what I asked for
create or replace function public.console_requests(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true,
    'inbox', (select coalesce(jsonb_agg(public._request_json(r) order by r.kind = 'approval', r.created_at desc), '[]'::jsonb)
      from public.staff_requests r
      where r.status = 'open' and (r.approver = s.id or (s.role = 'owner' and r.kind = 'approval'))),
    'sent', (select coalesce(jsonb_agg(public._request_json(r) order by r.created_at desc), '[]'::jsonb)
      from public.staff_requests r
      where r.id in (select q.id from public.staff_requests q where q.requested_by = s.id order by q.created_at desc limit 8)));
end $$;

-- approve (the change is applied with the approver's rights), decline, or take over an alert from the gate
create or replace function public.console_request_decide(p_session text, p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; r public.staff_requests; res jsonb; ev text; nt text := nullif(left(trim(coalesce(p_note, '')), 300), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into r from public.staff_requests where id = p_id for update;
  if not found then return public._err('request_not_found'); end if;
  if r.status <> 'open' then return public._err('request_closed'); end if;
  if not (r.approver = s.id or (s.role = 'owner' and r.kind = 'approval')) then
    perform public._audit(s.name, s.role, 'Încercare de a decide o cerere', r.title, 'denied');
    return public._err('permission_denied');
  end if;
  select name into ev from public.events where id = r.event_id;
  if r.kind = 'alert' then
    update public.staff_requests set status = 'done', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Alertă de la poartă preluată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return jsonb_build_object('ok', true, 'status', 'done');
  end if;
  if not coalesce(p_approve, false) then
    update public.staff_requests set status = 'declined', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Cerere refuzată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return jsonb_build_object('ok', true, 'status', 'declined');
  end if;
  res := public._apply_action(p_session, r.action);
  if coalesce((res->>'ok')::boolean, false) then
    -- a new member's PIN goes to the approver only, never into the request the requester can read
    update public.staff_requests set status = 'approved', decided_by = s.name, decided_at = now(),
      result = (res - 'pin') || jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Cerere aprobată și aplicată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return res || jsonb_build_object('status', 'approved');
  end if;
  update public.staff_requests set status = 'failed', decided_by = s.name, decided_at = now(), result = res where id = r.id;
  return res || jsonb_build_object('status', 'failed');
end $$;

-- ================================================================ the gate: "Cheamă coordonatorul"
-- goes to the person the scanner reports to (if they work on this event), else the event's coordinator, its manager, the owner
create or replace function public.gate_alert(p_session text, p_slug text, p_kind text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; to_id uuid; tn text; rid uuid; ttl text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('gate', 'ops') then return public._err('permission_denied'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if exists (select 1 from public.staff_requests where requested_by = s.id and kind = 'alert' and status = 'open'
             and created_at > now() - interval '1 minute') then
    return public._err('too_soon');
  end if;
  ttl := case p_kind when 'queue' then 'Coadă mare' when 'incident' then 'Incident' else 'Am nevoie de ajutor' end
         || ' · ' || coalesce(s.title, split_part(s.name, ' ·', 1));
  select st.id into to_id from public.staff st
    where st.id = s.reports_to and st.role in ('ops', 'manager', 'owner') and public._sees_event(st, e.id);
  if to_id is null then
    select st.id into to_id from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'ops' and st.id <> s.id order by es.created_at limit 1;
  end if;
  if to_id is null then
    select st.id into to_id from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'manager' order by es.created_at limit 1;
  end if;
  if to_id is null then select id into to_id from public.staff where role = 'owner' order by created_at limit 1; end if;
  insert into public.staff_requests(kind, event_id, requested_by, approver, title, note)
    values ('alert', e.id, s.id, to_id, ttl, nullif(left(trim(coalesce(p_note, '')), 300), '')) returning id into rid;
  select name into tn from public.staff where id = to_id;
  perform public._audit(s.name, s.role, 'Alertă de la poartă', e.name || ': ' || ttl || ' → ' || split_part(tn, ' ·', 1), 'allowed');
  return jsonb_build_object('ok', true, 'id', rid, 'to', split_part(tn, ' ·', 1));
end $$;

-- ================================================================ every role but the gate has the assistant
create or replace function public._event_can(s public.staff, e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'run', public._runs_event(s, e.id),
    'assistant', s.role in ('owner', 'manager', 'finance', 'ops') and public._sees_event(s, e.id),
    'tickets', public._runs_event(s, e.id) or s.role = 'finance',
    'sale', public._runs_event(s, e.id),
    'resale', public._runs_event(s, e.id) or s.role = 'finance',
    'team', s.role in ('owner', 'manager', 'finance', 'ops'),
    'team_edit', public._runs_event(s, e.id) or (s.role = 'ops' and public._sees_event(s, e.id)),
    'gate', s.role in ('owner', 'manager', 'ops', 'gate'),
    'money', s.role in ('owner', 'finance') or public._runs_event(s, e.id))
$$;

create or replace function public.console_home(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  perform public._settle_due();
  return jsonb_build_object('ok', true, 'server_now', now(),
    'me', jsonb_build_object('id', s.id, 'name', s.name, 'role', s.role, 'title', s.title,
      'reports_to', (select name from public.staff where id = s.reports_to)),
    'can', jsonb_build_object('create', s.role in ('owner', 'manager'),
      'audit', s.role in ('owner', 'manager', 'finance'), 'team', s.role <> 'gate', 'assistant', s.role <> 'gate'),
    'inbox', (select count(*) from public.staff_requests r
      where r.status = 'open' and (r.approver = s.id or (s.role = 'owner' and r.kind = 'approval'))),
    'events', (select coalesce(jsonb_agg(x order by x->>'status' = 'past', x->>'starts_at'), '[]'::jsonb) from (
      select jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
        'accent', e.accent, 'kind', e.kind, 'scale', public._scale(e), 'status', public._event_status(e),
        'capacity', public._event_capacity(e.id),
        'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
        'revenue', case when s.role in ('owner', 'finance') or public._runs_event(s, e.id)
                        then (select coalesce(sum(total), 0) from public.orders o where o.event_id = e.id) end,
        'checked_in', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
        'run', public._runs_event(s, e.id),
        'plan', pl.plan,
        'team', (select jsonb_build_object(
            'manager', count(*) filter (where st.role = 'manager'), 'ops', count(*) filter (where st.role = 'ops'),
            'gate', count(*) filter (where st.role = 'gate'))
          from public.event_staff es join public.staff st on st.id = es.staff_id where es.event_id = e.id)) as x
      from public.events e
      cross join lateral (select public._plan(e) as plan) pl
      where not e.is_loadtest and public._sees_event(s, e.id)) ev));
end $$;

-- ================================================================ the planner's context (edge function only, service role)
-- owner, manager, finance and coordinator: on an event they see, or across their events (home)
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
  insert into public.agent_usage(staff_id) values (s.id);
  return jsonb_build_object('ok', true, 'id', s.id, 'name', s.name, 'role', s.role, 'title', s.title,
    'reports_to', (select name from public.staff where id = s.reports_to),
    'event', ctx, 'home', home,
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

-- ================================================================ permissions (the 010 lists, plus the new functions)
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
  public.gate_alert(text, text, text, text)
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
  public.fd_resale_order(text, uuid, int, int, text, text, text, boolean, text, text, text, text)
to service_role;

notify pgrst, 'reload schema';
