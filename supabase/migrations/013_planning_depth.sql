-- New Horizon · 013: deeper planning.
-- · An event brief (who it is for, what success means, the main priority, targets, staff budget, constraints): the team and
--   the assistant start from it, and it is the plan's first step.
-- · Organization rules, set by the owner: a resale cap ceiling and a per-person limit that the database enforces on every
--   event, plus written principles the assistant follows.
-- · The plan: everyone who plans adds their own steps (with an owner role), and any step gets a due date.
-- · Tickets: new ticket types and extras (camping, parking) after publishing, and price waves (early bird → wave 1 → final)
--   that move the price by tickets sold or by date. The price fans pay is always the type's current price, kept up to date
--   by a trigger (on sales) and a one-minute job (on dates); fans see the current wave on the event page.
-- · The assistant proposes all of these in one tap (set_brief, add_step, set_due, add_ticket_type, set_waves).
-- Safe to re-run, in order after 012. No table holding data is dropped or truncated.

-- ================================================================ tables
create table if not exists public.event_briefs (
  event_id uuid primary key references public.events(id) on delete cascade,
  audience text,
  goals text,
  priority text check (priority is null or priority in ('fairness', 'revenue', 'speed', 'experience')),
  revenue_target int,
  sellout_by date,
  staff_budget int,
  notes text,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.event_briefs enable row level security;

create table if not exists public.event_steps (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  title text not null,
  why text,
  role text not null check (role in ('owner', 'manager', 'finance', 'ops', 'gate')),
  phase text not null check (phase in ('pregatire', 'vanzare', 'echipa', 'ziua', 'dupa')),
  section text not null default 'plan',
  due_on date,
  done boolean not null default false,
  done_by text,
  done_at timestamptz,
  assignee uuid references public.staff(id) on delete set null,
  created_by text,
  created_by_id uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists event_steps_event_idx on public.event_steps(event_id);
alter table public.event_steps enable row level security;

alter table public.event_tasks add column if not exists due_on date;

create table if not exists public.price_waves (
  id uuid primary key default gen_random_uuid(),
  ticket_type_id uuid not null references public.ticket_types(id) on delete cascade,
  ord int not null,
  label text,
  price int not null check (price >= 0),
  until_sold int,           -- this price holds while fewer tickets than this are sold
  until_on date,            -- …and up to this day (inclusive), as entered
  until_at timestamptz,     -- the end of that day, Romanian summer time
  unique (ticket_type_id, ord)
);
alter table public.price_waves enable row level security;

-- ================================================================ organization rules (the owner sets them; the database enforces two)
create or replace function public._org_rules()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('resale_cap_max', 150, 'max_per_person_max', 10, 'principles', '[]'::jsonb)
    || coalesce((select value::jsonb from public.settings where key = 'org_rules'), '{}'::jsonb)
$$;

create or replace function public.console_org_rules(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true, 'rules', public._org_rules(), 'can_edit', s.role = 'owner');
end $$;

create or replace function public.console_org_rules_set(p_session text, p_rules jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; cap int; mx int; pr jsonb := '[]'::jsonb; x text; nxt jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role <> 'owner' then
    perform public._audit(s.name, s.role, 'Încercare modificare reguli organizație', null, 'denied');
    return public._err('permission_denied');
  end if;
  begin
    cap := coalesce(round((p_rules->>'resale_cap_max')::numeric)::int, 150);
    mx := coalesce(round((p_rules->>'max_per_person_max')::numeric)::int, 10);
  exception when others then return public._err('bad_request');
  end;
  if cap < 100 or cap > 150 or mx < 1 or mx > 10 then return public._err('bad_request'); end if;
  if jsonb_typeof(p_rules->'principles') = 'array' then
    for x in select trim(v) from jsonb_array_elements_text(p_rules->'principles') v limit 8 loop
      if length(x) > 0 then pr := pr || to_jsonb(left(x, 200)); end if;
    end loop;
  end if;
  nxt := jsonb_build_object('resale_cap_max', cap, 'max_per_person_max', mx, 'principles', pr,
    'updated_by', split_part(s.name, ' ·', 1), 'updated_at', now());
  insert into public.settings(key, value) values ('org_rules', nxt::text) on conflict (key) do update set value = excluded.value;
  perform public._audit(s.name, s.role, 'Regulile organizației',
    format('revânzare cel mult %s%% · cel mult %s bilete de persoană · %s principii', cap, mx, jsonb_array_length(pr)), 'allowed');
  return jsonb_build_object('ok', true, 'rules', public._org_rules());
end $$;

-- ================================================================ the event brief
create or replace function public._brief_json(p_event uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(b) - 'event_id' from public.event_briefs b where b.event_id = p_event
$$;

create or replace function public.console_brief_set(p_session text, p_slug text, p_brief jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; pri text := nullif(p_brief->>'priority', ''); rev int; sb date; bud int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare modificare brief', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if pri is not null and pri not in ('fairness', 'revenue', 'speed', 'experience') then return public._err('bad_request'); end if;
  begin
    rev := nullif(round(coalesce(nullif(p_brief->>'revenue_target', ''), '0')::numeric)::int, 0);
    bud := nullif(round(coalesce(nullif(p_brief->>'staff_budget', ''), '0')::numeric)::int, 0);
    sb := nullif(p_brief->>'sellout_by', '')::date;
  exception when others then return public._err('bad_request');
  end;
  if coalesce(rev, 0) < 0 or coalesce(bud, 0) < 0 or coalesce(bud, 0) > 10000 then return public._err('bad_request'); end if;
  insert into public.event_briefs as b (event_id, audience, goals, priority, revenue_target, sellout_by, staff_budget, notes, updated_by, updated_at)
  values (e.id, nullif(left(trim(coalesce(p_brief->>'audience', '')), 300), ''), nullif(left(trim(coalesce(p_brief->>'goals', '')), 300), ''),
          pri, rev, sb, bud, nullif(left(trim(coalesce(p_brief->>'notes', '')), 600), ''), s.name, now())
  on conflict (event_id) do update set audience = excluded.audience, goals = excluded.goals, priority = excluded.priority,
    revenue_target = excluded.revenue_target, sellout_by = excluded.sellout_by, staff_budget = excluded.staff_budget,
    notes = excluded.notes, updated_by = excluded.updated_by, updated_at = now();
  perform public._audit(s.name, s.role, 'Brief actualizat', e.name, 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ the plan: built-in steps, the team's own steps, due dates
create or replace function public._phase_sort(p text)
returns int language sql immutable as $$
  select case p when 'pregatire' then 35 when 'vanzare' then 75 when 'echipa' then 105 when 'ziua' then 125 else 135 end
$$;

create or replace function public._plan(e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x->>'sort')::int, x->>'due_on' nulls last, x->>'created_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'key', d.key, 'phase', d.phase, 'sort', d.sort, 'section', d.section, 'title', d.title,
      'role', case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end,
      'why', case public._scale(e) when 'small' then d.why_small when 'medium' then d.why_medium else d.why_large end,
      'auto', coalesce((a.j->>'done')::boolean, false),
      'done', coalesce((a.j->>'done')::boolean, false) or coalesce(t.done, false),
      'progress', a.j->>'progress', 'have', a.j->'have', 'need', a.j->'need',
      'done_by', t.done_by, 'done_at', t.done_at, 'due_on', t.due_on, 'custom', false,
      'assignee', t.assignee, 'assignee_name', (select name from public.staff where id = t.assignee)) as x
    from public._plan_def() d
    cross join lateral (select public._plan_auto(e, d.key) as j) a
    left join public.event_tasks t on t.event_id = e.id and t.key = d.key
    where public._scale(e) = any (d.scales)
    union all
    select jsonb_build_object(
      'key', 'c-' || c.id, 'phase', c.phase, 'sort', public._phase_sort(c.phase), 'section', c.section, 'title', c.title,
      'role', c.role, 'why', c.why, 'auto', false, 'done', c.done, 'progress', null, 'have', null, 'need', null,
      'done_by', c.done_by, 'done_at', c.done_at, 'due_on', c.due_on, 'custom', true,
      'created_by', split_part(c.created_by, ' ·', 1), 'created_by_id', c.created_by_id, 'created_at', c.created_at,
      'assignee', c.assignee, 'assignee_name', (select name from public.staff where id = c.assignee))
    from public.event_steps c where c.event_id = e.id) p
$$;

-- what the data already says about a step (012, plus: the brief makes the first step; resale within the organization's rule)
create or replace function public._plan_auto(e public.events, p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare n int; cap int; need int; nm text; tmpl int; rule int; b public.event_briefs;
begin
  case p_key
  when 'concept' then
    select * into b from public.event_briefs where event_id = e.id;
    return jsonb_build_object('done', (coalesce(b.audience, '') <> '' and coalesce(b.goals, '') <> '') or length(coalesce(e.description, '')) >= 40,
      'progress', case when coalesce(b.audience, '') <> '' and coalesce(b.goals, '') <> '' then 'brief completat' else 'fără brief' end);
  when 'tickets' then
    select count(*), coalesce(sum(capacity), 0) into n, cap from public.ticket_types where event_id = e.id;
    return jsonb_build_object('done', n > 0, 'progress', n || (case when n = 1 then ' tip' else ' tipuri' end) || ' · ' || public._fmt(public._event_capacity(e.id)) || ' locuri');
  when 'strategy' then
    return case public._scale(e)
      when 'large' then jsonb_build_object('done', e.requires_account and e.registration_required,
        'progress', case when e.requires_account and e.registration_required then 'cont + înscriere + tragere la sorți'
                         when e.requires_account then 'cont obligatoriu, fără înscriere' else 'vânzare fără cont' end)
      when 'medium' then jsonb_build_object('done', true, 'progress', 'coadă cu ordine trasă la sorți')
      else jsonb_build_object('done', true, 'progress', 'vânzare directă') end;
  when 'registration' then
    return jsonb_build_object('done', e.registration_required and coalesce(e.invite_budget, 0) > 0,
      'progress', case when e.registration_required then public._fmt(coalesce(e.invite_budget, 0)) || ' invitații · '
        || public._fmt((select count(*) from public.event_registrations r where r.event_id = e.id)) || ' înscrieri' else 'înscriere oprită' end);
  when 'publish' then
    return jsonb_build_object('done', e.golive_at <= now(), 'progress', case when e.golive_at <= now() then 'în vânzare' else 'start programat' end);
  when 'resale' then
    rule := (public._org_rules()->>'resale_cap_max')::int;
    tmpl := least((public._size_def(public._scale(e))->>'resale_cap_pct')::int, rule);
    return jsonb_build_object('done', e.resale_enabled and e.resale_cap_pct <= tmpl,
      'progress', case when not e.resale_enabled then 'oprită'
                       else 'activă, plafon ' || e.resale_cap_pct::int || '%'
                         || case when e.resale_cap_pct > rule then ' (regula organizației: cel mult ' || rule || '%)'
                                 when e.resale_cap_pct > tmpl then ' (pentru această mărime: ' || tmpl || '%)' else '' end end);
  when 'finance' then
    select name into nm from public.staff where role = 'finance' order by created_at limit 1;
    return jsonb_build_object('done', nm is not null, 'progress', coalesce(split_part(nm, ' ·', 1), 'nimeni încă'));
  when 'area_managers' then
    need := public._managers_needed(e);
    select count(*) into n from public.staff st join public.event_staff es on es.staff_id = st.id where es.event_id = e.id and st.role = 'manager';
    return jsonb_build_object('done', n >= need, 'progress', n || ' din ' || need || ' manageri', 'have', n, 'need', need);
  when 'ops_lead' then
    need := public._ops_needed(e);
    select count(*), min(split_part(st.name, ' ·', 1)) into n, nm from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'ops';
    return jsonb_build_object('done', n >= need, 'have', n, 'need', need,
      'progress', case when need = 1 then coalesce(nm, 'nimeni încă') else n || ' din ' || need || ' coordonatori' end);
  when 'gate_team' then
    need := public._gate_needed(e);
    select count(*) into n from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'gate';
    return jsonb_build_object('done', n >= need, 'progress', n || ' din ' || need || ' recomandați', 'have', n, 'need', need);
  else
    return jsonb_build_object('done', false);
  end case;
end $$;

-- tick a step, untick it, or give it to someone: built-in steps and the team's own (keys "c-<id>").
-- Who: whoever runs the event, the step's role, the person it was given to, or (own steps) the person who added it.
create or replace function public.console_task(p_session text, p_slug text, p_key text, p_done boolean, p_assignee uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; d record; r text; nm text; c public.event_steps; cid uuid; cur uuid; author uuid; ttl text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if p_key like 'c-%' then
    begin cid := substr(p_key, 3)::uuid; exception when others then return public._err('bad_request'); end;
    select * into c from public.event_steps where id = cid and event_id = e.id;
    if not found then return public._err('bad_request'); end if;
    r := c.role; cur := c.assignee; ttl := c.title; author := c.created_by_id;
  else
    select * into d from public._plan_def() x where x.key = p_key and public._scale(e) = any (x.scales);
    if not found then return public._err('bad_request'); end if;
    r := case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end;
    select assignee into cur from public.event_tasks where event_id = e.id and key = p_key;
    ttl := d.title;
  end if;
  if not (public._runs_event(s, e.id) or s.role = r or coalesce(cur = s.id, false) or coalesce(author = s.id, false)) then
    perform public._audit(s.name, s.role, 'Încercare bifare pas', e.name || ': ' || ttl, 'denied');
    return public._err('permission_denied');
  end if;
  if p_assignee is not null then
    if not public._runs_event(s, e.id) then return public._err('permission_denied'); end if;
    select name into nm from public.staff st where st.id = p_assignee
      and (st.role in ('owner', 'finance') or exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id));
    if nm is null then return public._err('bad_request'); end if;
  end if;
  if p_key like 'c-%' then
    update public.event_steps set done = coalesce(p_done, done),
      done_by = case when p_done is null then done_by when p_done then s.name end,
      done_at = case when p_done is null then done_at when p_done then now() end,
      assignee = coalesce(p_assignee, assignee)
    where id = c.id;
  else
    insert into public.event_tasks as et (event_id, key, done, done_by, done_at, assignee, updated_at)
    values (e.id, p_key, coalesce(p_done, false), case when p_done then s.name end, case when p_done then now() end, p_assignee, now())
    on conflict (event_id, key) do update set
      done = coalesce(p_done, et.done),
      done_by = case when p_done is null then et.done_by when p_done then s.name end,
      done_at = case when p_done is null then et.done_at when p_done then now() end,
      assignee = coalesce(p_assignee, et.assignee),
      updated_at = now();
  end if;
  perform public._audit(s.name, s.role, case when p_assignee is not null then 'Pas încredințat' when p_done then 'Pas bifat' else 'Pas debifat' end,
    e.name || ': ' || ttl || coalesce(' → ' || nm, ''), 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- a step of your own: whoever runs the event (any role), the coordinator (coordinator or gate steps), finance (finance steps)
create or replace function public.console_step_add(p_session text, p_slug text, p_step jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; r text := p_step->>'role'; ph text := coalesce(nullif(p_step->>'phase', ''), 'pregatire');
  sec text := coalesce(nullif(p_step->>'section', ''), 'plan'); due date; ttl text := left(trim(coalesce(p_step->>'title', '')), 120); sid uuid; n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if length(ttl) < 3 or r is null or r not in ('owner', 'manager', 'finance', 'ops', 'gate') or ph not in ('pregatire', 'vanzare', 'echipa', 'ziua', 'dupa')
     or sec not in ('plan', 'bilete', 'vanzare', 'revanzare', 'echipa', 'poarta', 'bani') then
    return public._err('bad_request');
  end if;
  begin due := nullif(p_step->>'due', '')::date; exception when others then return public._err('bad_request'); end;
  if not (public._runs_event(s, e.id) or (s.role = 'ops' and r in ('ops', 'gate')) or (s.role = 'finance' and r = 'finance')) then
    perform public._audit(s.name, s.role, 'Încercare adăugare pas', e.name || ': ' || ttl, 'denied');
    return public._err('permission_denied');
  end if;
  select count(*) into n from public.event_steps where event_id = e.id;
  if n >= 40 then return public._err('too_many_steps'); end if;
  insert into public.event_steps(event_id, title, why, role, phase, section, due_on, created_by, created_by_id)
    values (e.id, ttl, nullif(left(trim(coalesce(p_step->>'why', '')), 300), ''), r, ph, sec, due, s.name, s.id) returning id into sid;
  perform public._audit(s.name, s.role, 'Pas adăugat în plan',
    e.name || ': ' || ttl || ' · ' || public._role_ro(r) || coalesce(' · până pe ' || to_char(due, 'DD.MM.YYYY'), ''), 'allowed');
  return jsonb_build_object('ok', true, 'key', 'c-' || sid);
end $$;

-- a due date on any step (whoever runs the event plans the calendar); null clears it
create or replace function public.console_step_due(p_session text, p_slug text, p_key text, p_due date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; cid uuid; ttl text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare stabilire termen', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_key like 'c-%' then
    begin cid := substr(p_key, 3)::uuid; exception when others then return public._err('bad_request'); end;
    update public.event_steps set due_on = p_due where id = cid and event_id = e.id returning title into ttl;
    if ttl is null then return public._err('bad_request'); end if;
  else
    select x.title into ttl from public._plan_def() x where x.key = p_key and public._scale(e) = any (x.scales);
    if ttl is null then return public._err('bad_request'); end if;
    insert into public.event_tasks as et (event_id, key, due_on, updated_at) values (e.id, p_key, p_due, now())
    on conflict (event_id, key) do update set due_on = p_due, updated_at = now();
  end if;
  perform public._audit(s.name, s.role, 'Termen stabilit',
    e.name || ': ' || ttl || ' · ' || coalesce('până pe ' || to_char(p_due, 'DD.MM.YYYY'), 'fără termen'), 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- take out a step of your own (who runs the event, or who added it)
create or replace function public.console_step_remove(p_session text, p_slug text, p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; c public.event_steps; cid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if p_key not like 'c-%' then return public._err('bad_request'); end if;
  begin cid := substr(p_key, 3)::uuid; exception when others then return public._err('bad_request'); end;
  select * into c from public.event_steps where id = cid and event_id = e.id;
  if not found then return public._err('bad_request'); end if;
  if not (public._runs_event(s, e.id) or c.created_by_id = s.id) then
    perform public._audit(s.name, s.role, 'Încercare ștergere pas', e.name || ': ' || c.title, 'denied');
    return public._err('permission_denied');
  end if;
  delete from public.event_steps where id = c.id;
  perform public._audit(s.name, s.role, 'Pas scos din plan', e.name || ': ' || c.title, 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ tickets: price waves
-- the price for this many tickets sold, today: the first wave still open; after the last one closes, its price stays
create or replace function public._wave_price(p_type uuid, p_sold int)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(
    (select w.price from public.price_waves w where w.ticket_type_id = p_type
       and (w.until_sold is null or p_sold < w.until_sold) and (w.until_at is null or now() < w.until_at) order by w.ord limit 1),
    (select w.price from public.price_waves w where w.ticket_type_id = p_type order by w.ord desc limit 1))
$$;

-- the wave a fan is buying in, and what comes after it (only while a limit and a next price exist)
create or replace function public._wave_now(p_type uuid, p_sold int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('label', w.label, 'price', w.price,
      'left', case when w.until_sold is not null then greatest(0, w.until_sold - p_sold) end,
      'until_on', w.until_on, 'next_price', nx.price)
  from public.price_waves w
  cross join lateral (select w2.price from public.price_waves w2 where w2.ticket_type_id = p_type and w2.ord > w.ord order by w2.ord limit 1) nx
  where w.ticket_type_id = p_type and (w.until_sold is null or p_sold < w.until_sold) and (w.until_at is null or now() < w.until_at)
    and (w.until_sold is not null or w.until_at is not null)
  order by w.ord limit 1
$$;

create or replace function public._waves_json(p_type uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('label', w.label, 'price', w.price, 'until_sold', w.until_sold, 'until_date', w.until_on)
    order by w.ord), '[]'::jsonb) from public.price_waves w where w.ticket_type_id = p_type
$$;

-- waves in words: "20 € (Early bird, până la 500 vândute) → 25 € (până pe 01.07.2027) → 30 €"
create or replace function public._waves_text(p jsonb)
returns text language sql immutable as $$
  select string_agg((x->>'price') || ' €' ||
    case when nullif(x->>'label', '') is not null or coalesce(nullif(x->>'until_sold', '')::numeric, 0) > 0 or nullif(x->>'until_date', '') is not null
      then ' (' || concat_ws(', ', nullif(x->>'label', ''),
             case when coalesce(nullif(x->>'until_sold', '')::numeric, 0) > 0 then 'până la ' || round((x->>'until_sold')::numeric) || ' vândute' end,
             case when nullif(x->>'until_date', '') is not null then 'până pe ' || to_char((x->>'until_date')::date, 'DD.MM.YYYY') end) || ')'
      else '' end, ' → ' order by o)
  from jsonb_array_elements(p) with ordinality as q(x, o)
$$;

-- a sale that crosses a wave's limit moves the price for the next buyer (the one who crossed it paid the price they saw)
create or replace function public._ticket_type_wave()
returns trigger language plpgsql security definer set search_path = public as $$
declare p int;
begin
  if new.sold is distinct from old.sold and exists (select 1 from public.price_waves w where w.ticket_type_id = new.id) then
    p := public._wave_price(new.id, new.sold);
    if p is not null then new.price := p; end if;
  end if;
  return new;
end $$;
drop trigger if exists ticket_types_wave on public.ticket_types;
create trigger ticket_types_wave before update of sold on public.ticket_types for each row execute function public._ticket_type_wave();

-- a wave that ends on a date: the one-minute job (and every settle below) moves the price
create or replace function public._price_waves_tick()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.ticket_types t set price = x.p
  from (select t2.id, public._wave_price(t2.id, t2.sold) as p from public.ticket_types t2
        where exists (select 1 from public.price_waves w where w.ticket_type_id = t2.id)) x
  where t.id = x.id and x.p is not null and t.price <> x.p;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public._settle_due()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.tickets set status = 'valid' where status = 'listed'
    and id in (select ticket_id from public.resale_listings where status = 'open' and ends_at < now());
  update public.resale_listings set status = 'expired', closed_at = now() where status = 'open' and ends_at < now();
  update public.resale_orders set status = 'expired', closed_at = now(), close_reason = 'cutoff' where status = 'open' and ends_at < now();
  perform public._price_waves_tick();
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('new-horizon-price-waves', '* * * * *', 'select public._price_waves_tick()');
  end if;
end $$;

-- ================================================================ tickets: new types and extras after publishing, waves, prices
create or replace function public.console_type_add(p_session text, p_slug text, p_type jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nm text := left(trim(coalesce(p_type->>'name', '')), 60); pr int; cap int; ad boolean; n int; tid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare adăugare tip de bilet', e.name || ': ' || nm, 'denied');
    return public._err('permission_denied');
  end if;
  begin
    pr := round((p_type->>'price')::numeric)::int;
    cap := round((p_type->>'capacity')::numeric)::int;
    ad := coalesce((p_type->>'addon')::boolean, false);
  exception when others then return public._err('bad_request');
  end;
  if length(nm) < 2 or pr is null or pr < 0 or pr > 100000 or cap is null or cap < 1 or cap > 200000 then return public._err('bad_request'); end if;
  select count(*) into n from public.ticket_types where event_id = e.id;
  if n >= 12 then return public._err('too_many_types'); end if;
  insert into public.ticket_types(event_id, name, description, price, capacity, sort, addon)
    values (e.id, nm, nullif(left(trim(coalesce(p_type->>'description', '')), 200), ''), pr, cap,
            (select coalesce(max(sort), 0) + 1 from public.ticket_types where event_id = e.id), ad)
    returning id into tid;
  perform public._audit(s.name, s.role, 'Tip de bilet adăugat',
    e.name || ': ' || nm || ' · ' || pr || ' € · ' || public._fmt(cap) || ' locuri' || case when ad then ' · extra' else '' end, 'allowed');
  return jsonb_build_object('ok', true, 'id', tid);
end $$;

-- name, description, capacity (never below what is sold or held)
create or replace function public.console_type_update(p_session text, p_type uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types; nm text; cap int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.ticket_types where id = p_type;
  if not found then return public._err('type_not_found'); end if;
  if not public._runs_event(s, t.event_id) then
    perform public._audit(s.name, s.role, 'Încercare modificare tip de bilet', t.name, 'denied');
    return public._err('permission_denied');
  end if;
  nm := coalesce(nullif(left(trim(coalesce(p_patch->>'name', '')), 60), ''), t.name);
  begin cap := coalesce(round((p_patch->>'capacity')::numeric)::int, t.capacity); exception when others then return public._err('bad_request'); end;
  if length(nm) < 2 or cap > 200000 then return public._err('bad_request'); end if;
  if cap < t.sold + t.held then return public._err('capacity_below_sold', jsonb_build_object('min', t.sold + t.held)); end if;
  update public.ticket_types set name = nm, capacity = cap,
    description = case when p_patch ? 'description' then nullif(left(trim(coalesce(p_patch->>'description', '')), 200), '') else description end
  where id = t.id;
  perform public._audit(s.name, s.role, 'Tip de bilet modificat',
    t.name || case when nm <> t.name then ' → ' || nm else '' end || ' · ' || public._fmt(t.capacity) || ' → ' || public._fmt(cap) || ' locuri', 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- price waves for a ticket type: [{label, price, until_sold (0 = none), until_date ('' = none)}], at most 5; an empty list
-- removes them (the price stays where it is). Only the last wave may have no limit. The price moves at once if needed.
create or replace function public.console_type_waves(p_session text, p_type uuid, p_waves jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types; e public.events; w jsonb; i int := 0; n int; pr int; us int; uo date;
  prev_us int; prev_uo date; open_seen boolean := false; p int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.ticket_types where id = p_type;
  if not found then return public._err('type_not_found'); end if;
  select * into e from public.events where id = t.event_id;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare valuri de preț', e.name || ': ' || t.name, 'denied');
    return public._err('permission_denied');
  end if;
  if jsonb_typeof(p_waves) is distinct from 'array' then return public._err('bad_request'); end if;
  n := jsonb_array_length(p_waves);
  if n > 5 then return public._err('bad_request'); end if;
  for w in select * from jsonb_array_elements(p_waves) loop
    begin
      pr := round((w->>'price')::numeric)::int;
      us := nullif(round(coalesce(nullif(w->>'until_sold', ''), '0')::numeric)::int, 0);
      uo := nullif(w->>'until_date', '')::date;
    exception when others then return public._err('bad_request');
    end;
    if pr is null or pr < 0 or pr > 100000 or open_seen then return public._err('bad_request'); end if;
    if us is not null and (us < 1 or us > t.capacity or (prev_us is not null and us <= prev_us)) then return public._err('bad_request'); end if;
    if uo is not null and prev_uo is not null and uo <= prev_uo then return public._err('bad_request'); end if;
    if us is null and uo is null and i < n - 1 then return public._err('bad_request'); end if;   -- only the last wave is open-ended
    if us is null and uo is null then open_seen := true; end if;
    prev_us := coalesce(us, prev_us); prev_uo := coalesce(uo, prev_uo);
    i := i + 1;
  end loop;
  delete from public.price_waves where ticket_type_id = t.id;
  i := 0;
  for w in select * from jsonb_array_elements(p_waves) loop
    us := nullif(round(coalesce(nullif(w->>'until_sold', ''), '0')::numeric)::int, 0);
    uo := nullif(w->>'until_date', '')::date;
    insert into public.price_waves(ticket_type_id, ord, label, price, until_sold, until_on, until_at)
      values (t.id, i, nullif(left(trim(coalesce(w->>'label', '')), 40), ''), round((w->>'price')::numeric)::int, us, uo,
              case when uo is null then null else ((uo + 1)::text || ' 00:00:00+03')::timestamptz end);
    i := i + 1;
  end loop;
  p := t.price;
  if n > 0 then
    p := coalesce(public._wave_price(t.id, t.sold), t.price);
    update public.ticket_types set price = p where id = t.id;
  end if;
  perform public._audit(s.name, s.role, 'Valuri de preț',
    e.name || ': ' || t.name || ' · ' || coalesce(public._waves_text(p_waves), 'fără valuri, preț fix ' || t.price || ' €'), 'allowed');
  return jsonb_build_object('ok', true, 'price', p);
end $$;

-- a manual price change: not while waves set the price (change the waves instead)
create or replace function public.console_update_price(p_session text, p_type uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.ticket_types where id = p_type;
  if not found then return public._err('type_not_found'); end if;
  if not public._runs_event(s, t.event_id) then
    perform public._audit(s.name, s.role, 'Încercare modificare preț', t.name || ': ' || t.price || ' € → ' || p_price || ' €', 'denied');
    return public._err('permission_denied');
  end if;
  if p_price is null or p_price < 0 or p_price > 100000 then return public._err('invalid_price'); end if;
  if exists (select 1 from public.price_waves w where w.ticket_type_id = t.id) then return public._err('has_waves'); end if;
  update public.ticket_types set price = p_price where id = p_type;
  perform public._audit(s.name, s.role, 'Modificare preț', t.name || ': ' || t.price || ' € → ' || p_price || ' €', 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ the organization's rules, enforced
create or replace function public.console_resale_settings(p_session text, p_slug text, p_enabled boolean, p_cap_pct int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nl int := 0; no int := 0; rule int := (public._org_rules()->>'resale_cap_max')::int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare modificare revânzare', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_cap_pct is null or p_cap_pct < 100 or p_cap_pct > 150 then return public._err('bad_request'); end if;
  if coalesce(p_enabled, true) and p_cap_pct > rule then
    perform public._audit(s.name, s.role, 'Încercare plafon peste regula organizației', e.name || ': ' || p_cap_pct || '% (cel mult ' || rule || '%)', 'denied');
    return public._err('org_rule', jsonb_build_object('max', rule));
  end if;
  update public.events set resale_enabled = coalesce(p_enabled, true), resale_cap_pct = p_cap_pct where id = e.id;
  with gone as (
    update public.resale_listings l set status = 'cancelled', closed_at = now()
    where l.event_id = e.id and l.status = 'open' and (not coalesce(p_enabled, true) or l.price > public._resale_cap(l.ticket_type_id))
    returning l.ticket_id)
  update public.tickets set status = 'valid' where id in (select ticket_id from gone) and status = 'listed';
  get diagnostics nl = row_count;
  update public.resale_orders o set status = 'cancelled', closed_at = now(), close_reason = 'organizer'
  where o.event_id = e.id and o.status = 'open' and (not coalesce(p_enabled, true) or o.max_price > public._resale_cap(o.ticket_type_id));
  get diagnostics no = row_count;
  perform public._audit(s.name, s.role, 'Setări revânzare',
    format('%s: %s, plafon %s%% (era %s%%); retrase: %s anunțuri, %s cereri', e.name,
      case when coalesce(p_enabled, true) then 'activă' else 'oprită' end, p_cap_pct, e.resale_cap_pct::int, nl, no), 'allowed');
  return jsonb_build_object('ok', true, 'withdrawn_listings', nl, 'cancelled_orders', no);
end $$;

-- creating an event (012): the size's setup, within the organization's rules; the planner's audience and goals start the brief
create or replace function public.console_publish_event(p_session text, p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; eid uuid; slug text; t jsonb; i int := 0; n int; sc text; strat text; cap_pct int; total int := 0; sz jsonb;
  rules jsonb := public._org_rules(); pri text := nullif(p_draft->>'priority', '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager') then
    perform public._audit(s.name, s.role, 'Încercare publicare eveniment', p_draft->>'name', 'denied');
    return public._err('permission_denied');
  end if;
  if coalesce(length(p_draft->>'name'), 0) < 3 or jsonb_typeof(p_draft->'ticket_types') <> 'array'
     or jsonb_array_length(p_draft->'ticket_types') = 0 then
    return public._err('invalid_draft');
  end if;
  select count(*) into n from public.events where created_by is not null and created_at > now() - interval '1 day';
  if n >= 40 then return public._err('too_many_events_today'); end if;
  select coalesce(sum(greatest(1, least(coalesce((x->>'capacity')::int, 100), 100000))), 0) into total
    from (select x from jsonb_array_elements(p_draft->'ticket_types') x limit 6) q;
  sc := case when p_draft->>'scale' in ('small', 'medium', 'large') then p_draft->>'scale'
             when p_draft->>'onsale' = 'registration' or total >= 20000 then 'large' when total >= 1000 then 'medium' else 'small' end;
  sz := public._size_def(sc);
  strat := case when p_draft->>'onsale' in ('direct', 'queue', 'registration') then p_draft->>'onsale' else sz->>'onsale' end;
  cap_pct := least(greatest(100, least(coalesce((p_draft->>'resale_cap_pct')::int, (sz->>'resale_cap_pct')::int), 150)), (rules->>'resale_cap_max')::int);
  slug := trim(both '-' from regexp_replace(lower(p_draft->>'name'), '[^a-z0-9]+', '-', 'g'));
  slug := left(slug, 40) || '-' || substr(encode(extensions.gen_random_bytes(3), 'hex'), 1, 4);
  insert into public.events(slug, name, subtitle, venue, starts_at, description, golive_at, admit_per_sec, admit_burst,
                            max_per_person, created_by, scale, requires_account, registration_required, resale_cap_pct)
  values (slug, left(p_draft->>'name', 80), left(p_draft->>'subtitle', 120), left(p_draft->>'venue', 120),
          nullif(p_draft->>'starts_at', '')::timestamptz, left(p_draft->>'description', 1200),
          now() + make_interval(secs => greatest(0, least(coalesce((p_draft->>'golive_in_seconds')::int, 0), 86400))),
          3, 5, least(greatest(1, least(coalesce((p_draft->>'max_per_person')::int, (sz->>'max_per_person')::int), 10)), (rules->>'max_per_person_max')::int),
          s.name, sc, strat = 'registration', strat = 'registration', cap_pct)
  returning id into eid;
  total := 0;
  for t in select * from jsonb_array_elements(p_draft->'ticket_types') loop
    exit when i >= 6;
    insert into public.ticket_types(event_id, name, description, price, capacity, sort)
    values (eid, left(t->>'name', 60), left(t->>'description', 200),
            greatest(0, least(coalesce((t->>'price')::int, 0), 100000)),
            greatest(1, least(coalesce((t->>'capacity')::int, 100), 100000)), i);
    total := total + greatest(1, least(coalesce((t->>'capacity')::int, 100), 100000));
    i := i + 1;
  end loop;
  if strat = 'registration' then update public.events set invite_budget = total where id = eid; end if;
  insert into public.event_staff(event_id, staff_id, added_by) values (eid, s.id, s.name) on conflict do nothing;
  if nullif(trim(coalesce(p_draft->>'audience', '')), '') is not null or nullif(trim(coalesce(p_draft->>'goals', '')), '') is not null then
    insert into public.event_briefs(event_id, audience, goals, priority, updated_by)
      values (eid, nullif(left(trim(coalesce(p_draft->>'audience', '')), 300), ''), nullif(left(trim(coalesce(p_draft->>'goals', '')), 300), ''),
              case when pri in ('fairness', 'revenue', 'speed', 'experience') then pri end, s.name)
      on conflict (event_id) do nothing;
  end if;
  perform public._audit(s.name, s.role, 'Eveniment publicat', (p_draft->>'name') || ' · ' || lower(sz->>'label'), 'allowed');
  return jsonb_build_object('ok', true, 'slug', slug, 'scale', sc);
end $$;

-- ================================================================ what the screens read: the workspace, the planner, fans
create or replace function public.console_event(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; can jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  perform public._settle_due();
  can := public._event_can(s, e);
  return jsonb_build_object('ok', true, 'server_now', now(),
    'me', jsonb_build_object('id', s.id, 'name', s.name, 'role', s.role, 'title', s.title),
    'can', can,
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'subtitle', e.subtitle, 'venue', e.venue, 'kind', e.kind, 'accent', e.accent,
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'golive_at', e.golive_at, 'scale', public._scale(e),
      'status', public._event_status(e), 'max_per_person', e.max_per_person, 'description', e.description,
      'requires_account', e.requires_account, 'registration_required', e.registration_required, 'invite_budget', e.invite_budget,
      'draw_every_minutes', e.draw_every_minutes, 'last_draw_at', e.last_draw_at,
      'resale_enabled', e.resale_enabled, 'resale_cap_pct', e.resale_cap_pct, 'fee_org_pct', e.fee_org_pct, 'fee_platform_pct', e.fee_platform_pct,
      'created_by', e.created_by, 'capacity', public._event_capacity(e.id), 'gate_needed', public._gate_needed(e)),
    'size', public._size_def(public._scale(e)),
    'team_plan', public._team_plan(e),
    'brief', public._brief_json(e.id),
    'rules', public._org_rules(),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'description', t.description, 'price', t.price,
        'capacity', t.capacity, 'sold', t.sold, 'held', t.held, 'addon', t.addon,
        'waves', public._waves_json(t.id), 'wave', public._wave_now(t.id, t.sold)) order by t.addon, t.sort, t.price), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'sales', jsonb_build_object(
      'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
      'orders', (select count(*) from public.orders o where o.event_id = e.id),
      'revenue', case when (can->>'money')::boolean then (select coalesce(sum(total), 0) from public.orders o where o.event_id = e.id) end,
      'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
      'checked_in', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
      'tickets_issued', (select count(*) from public.tickets k where k.event_id = e.id),
      'resale_sold', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'sold' and l.price is not null),
      'resale_open', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open'),
      'resale_volume', case when (can->>'money')::boolean then (select coalesce(sum(final_price), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold' and l.price is not null) end,
      'resale_fees_org', case when (can->>'money')::boolean then (select coalesce(sum(fee_org), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold') end,
      'resale_fees_platform', case when (can->>'money')::boolean then (select coalesce(sum(fee_platform), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold') end,
      'seller_payouts', case when (can->>'money')::boolean then (select coalesce(sum(seller_payout), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold') end),
    'registrations', case when e.registration_required then jsonb_build_object(
      'registered', (select count(*) from public.event_registrations r where r.event_id = e.id),
      'waiting', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'registered' and r.risk < 60),
      'invited', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'invited'),
      'flagged', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'registered' and r.risk >= 60),
      'next_draw_at', coalesce(e.last_draw_at, now()) + make_interval(mins => e.draw_every_minutes)) end,
    'plan', public._plan(e),
    'team', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title,
        'reports_to', (select name from public.staff b where b.id = st.reports_to), 'assigned', es.staff_id is not null,
        'pin', case when s.role = 'owner' and st.role <> 'owner' then st.pin
                    when public._runs_event(s, e.id) and st.role in ('ops', 'gate') then st.pin
                    when s.role = 'ops' and st.role = 'gate' and st.reports_to = s.id then st.pin end)
        order by array_position(array['owner', 'manager', 'finance', 'ops', 'gate'], st.role), st.created_at), '[]'::jsonb)
      from public.staff st left join public.event_staff es on es.staff_id = st.id and es.event_id = e.id
      where st.role in ('owner', 'finance') or es.staff_id is not null),
    'bench', case when (can->>'team_edit')::boolean then (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title)
        order by st.role, st.name), '[]'::jsonb)
      from public.staff st where st.role in ('manager', 'ops', 'gate')
        and not exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id)
        and (s.role = 'owner' or (s.role = 'manager' and st.role in ('ops', 'gate')) or (s.role = 'ops' and st.role = 'gate' and st.reports_to = s.id))) end);
end $$;

-- the planner's context (011) also carries the organization's rules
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
    'event', ctx, 'home', home, 'rules', public._org_rules(),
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

-- the fan's event page (004): each ticket type also says which price wave it is in and what comes next
create or replace function public.public_event(p_slug text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  return jsonb_build_object(
    'ok', true, 'server_now', now(),
    'event', jsonb_build_object(
      'id', e.id, 'slug', e.slug, 'name', e.name, 'subtitle', e.subtitle, 'venue', e.venue,
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'kind', e.kind, 'accent', e.accent,
      'description', e.description, 'golive_at', e.golive_at,
      'max_per_person', e.max_per_person, 'pow_difficulty', e.pow_difficulty,
      'resale_cap_pct', e.resale_cap_pct, 'fee_platform_pct', e.fee_platform_pct, 'fee_org_pct', e.fee_org_pct,
      'admit_per_sec', e.admit_per_sec),
    'types', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'price', t.price, 'addon', t.addon,
        'capacity', t.capacity, 'available', t.capacity - t.sold - t.held, 'wave', public._wave_now(t.id, t.sold))
        order by t.addon, t.sort, t.price), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'queue', jsonb_build_object(
      'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
      'admitted_upto', public._admitted_upto(e)),
    'resale_open', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open')
  );
end $$;

-- ================================================================ the assistant's proposals (011), with the new ones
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
    when 'set_brief' then jsonb_typeof(a->'audience') = 'string' and jsonb_typeof(a->'goals') = 'string'
    when 'add_step' then length(trim(coalesce(a->>'title', ''))) >= 3 and a->>'role' in ('owner', 'manager', 'finance', 'ops', 'gate')
      and a->>'phase' in ('pregatire', 'vanzare', 'echipa', 'ziua', 'dupa')
    when 'set_due' then a->>'key' is not null and coalesce(a->>'due', '') ~ '^\d{4}-\d{2}-\d{2}$'
    when 'add_ticket_type' then length(trim(coalesce(a->>'name', ''))) >= 2 and jsonb_typeof(a->'price') = 'number' and jsonb_typeof(a->'capacity') = 'number'
    when 'set_waves' then (a->>'type_id') ~* '^[0-9a-f-]{36}$' and jsonb_typeof(a->'waves') = 'array' and jsonb_array_length(a->'waves') between 1 and 5
    else false end, false)
$$;

create or replace function public._action_event(a jsonb)
returns public.events language plpgsql stable security definer set search_path = public as $$
declare e public.events;
begin
  if a->>'type' in ('set_price', 'set_waves') then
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

-- the role a step belongs to and the person it was given to (built-in or the team's own)
create or replace function public._step_owner(e public.events, p_key text)
returns table(role text, assignee uuid, title text, author uuid) language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare d record; cid uuid;
begin
  if p_key like 'c-%' then
    begin cid := substr(p_key, 3)::uuid; exception when others then return; end;
    return query select c.role, c.assignee, c.title, c.created_by_id from public.event_steps c where c.id = cid and c.event_id = e.id;
  else
    select * into d from public._plan_def() x where x.key = p_key and public._scale(e) = any (x.scales);
    if not found then return; end if;
    return query select case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end,
      (select t.assignee from public.event_tasks t where t.event_id = e.id and t.key = p_key), d.title::text, null::uuid;
  end if;
end $$;

create or replace function public._action_allowed(s public.staff, a jsonb)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare e public.events; m public.staff; so record; t text := a->>'type';
begin
  if s.id is null or not public._action_valid(a) then return false; end if;
  e := public._action_event(a);
  if e.id is null or not public._sees_event(s, e.id) then return false; end if;
  if t in ('set_price', 'set_waves', 'resale_rules', 'sale_mode', 'invite_budget', 'draw_now', 'step_assign', 'set_brief', 'set_due', 'add_ticket_type') then
    return public._runs_event(s, e.id);
  elsif t = 'step_done' then
    select * into so from public._step_owner(e, a->>'key');
    if so.role is null then return false; end if;
    return public._runs_event(s, e.id) or s.role = so.role or coalesce(so.assignee = s.id, false) or coalesce(so.author = s.id, false);
  elsif t = 'add_step' then
    return public._runs_event(s, e.id) or (s.role = 'ops' and a->>'role' in ('ops', 'gate')) or (s.role = 'finance' and a->>'role' = 'finance');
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

create or replace function public._action_describe(a jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e public.events; m public.staff; tt public.ticket_types; t text := a->>'type'; bf text; af text; pl jsonb; nm text; br public.event_briefs;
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
  when 'set_brief' then
    select * into br from public.event_briefs where event_id = e.id;
    bf := case when br.event_id is null or coalesce(br.audience, '') = '' then 'fără brief' else 'pentru: ' || left(br.audience, 70) end;
    af := 'pentru: ' || left(trim(a->>'audience'), 70) || case when nullif(trim(a->>'goals'), '') is not null then ' · succes: ' || left(trim(a->>'goals'), 70) else '' end;
  when 'add_step' then
    bf := null;
    af := trim(a->>'title') || ' · ' || public._role_ro(a->>'role')
      || case when coalesce(a->>'due', '') ~ '^\d{4}-\d{2}-\d{2}$' then ' · până pe ' || to_char((a->>'due')::date, 'DD.MM.YYYY') else '' end;
  when 'set_due' then
    select x into pl from jsonb_array_elements(public._plan(e)) x where x->>'key' = a->>'key';
    bf := coalesce(pl->>'title', a->>'key') || ': ' || coalesce('până pe ' || to_char((pl->>'due_on')::date, 'DD.MM.YYYY'), 'fără termen');
    af := coalesce(pl->>'title', a->>'key') || ': până pe ' || to_char((a->>'due')::date, 'DD.MM.YYYY');
  when 'add_ticket_type' then
    bf := null;
    af := trim(a->>'name') || ': ' || public._fmt(round((a->>'price')::numeric)) || ' €, ' || public._fmt(round((a->>'capacity')::numeric)) || ' locuri'
      || case when coalesce((a->>'addon')::boolean, false) then ' (extra)' else '' end;
  when 'set_waves' then
    select * into tt from public.ticket_types where id = (a->>'type_id')::uuid;
    bf := tt.name || ': ' || coalesce(public._waves_text(public._waves_json(tt.id)), 'preț fix ' || public._fmt(tt.price) || ' €');
    af := tt.name || ': ' || public._waves_text(a->'waves');
  else
    bf := null; af := 'raport CSV: bilete, încasări, revânzări';
  end case;
  return jsonb_build_object('event', e.name, 'slug', e.slug, 'before', bf, 'after', af);
end $$;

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
    when 'set_brief' then public.console_brief_set(p_session, e.slug, a)
    when 'add_step' then public.console_step_add(p_session, e.slug, jsonb_build_object('title', a->>'title', 'role', a->>'role',
      'phase', a->>'phase', 'due', a->>'due', 'why', a->>'why'))
    when 'set_due' then public.console_step_due(p_session, e.slug, a->>'key', (a->>'due')::date)
    when 'add_ticket_type' then public.console_type_add(p_session, e.slug, a)
    when 'set_waves' then public.console_type_waves(p_session, (a->>'type_id')::uuid, a->'waves')
    else public._err('bad_request') end;
exception when others then
  return public._err('bad_request');
end $$;

-- the card for each proposal (011): also says when the organization's rules forbid it (then nobody can apply or approve it)
create or replace function public.console_action_check(p_session text, p_actions jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; a jsonb; res jsonb := '[]'::jsonb; e public.events; ap uuid; ok boolean; blocked text; rules jsonb := public._org_rules();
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
    blocked := case when a->>'type' = 'resale_rules' and (a->>'enabled')::boolean and round((a->>'cap_pct')::numeric) > (rules->>'resale_cap_max')::int
      then 'Regulile organizației permit cel mult ' || (rules->>'resale_cap_max') || '% la revânzare.' end;
    ok := blocked is null and public._action_allowed(s, a);
    ap := case when ok or blocked is not null or a->>'type' = 'download_report' then null else public._approver_for(s, a) end;
    res := res || jsonb_build_array(public._action_describe(a) || jsonb_build_object('ok', true, 'allowed', ok, 'blocked', blocked,
      'approver', (select split_part(name, ' ·', 1) from public.staff where id = ap),
      'approver_role', (select role from public.staff where id = ap)));
  end loop;
  return jsonb_build_object('ok', true, 'actions', res);
end $$;

-- ================================================================ permissions: the 012 lists, plus the new console functions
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
  public.console_type_add(text, text, jsonb), public.console_type_update(text, uuid, jsonb), public.console_type_waves(text, uuid, jsonb)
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
