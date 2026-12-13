-- 030 · UAN workforce (13 Dec 2026, local only).
-- The crew of every department is kept as records (no accounts: only the people who organize have them): volunteers who
-- applied, contractors' staff, the festival's own. Each is in a team, with a status (applied → screened → offered → confirmed,
-- or declined / withdrawn) and their papers (contract, training, photo); "ready" is confirmed with every paper, and only the
-- ready get an accreditation request. Teams plan their shifts (day, hours, place, how many needed) and put confirmed people on
-- them, never twice at the same time; leads check people in and out, and the hours come from that (or from the shift).
-- Coverage is needed vs placed, per team and day, with the gate posts beside. A team's lead (and who runs the edition) manages
-- the team's crew and rota; phone numbers reach only them.

create table if not exists public.crew (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,
  name text not null,
  phone text,
  email text,
  company text,
  kind text not null default 'volunteer' check (kind in ('staff', 'contractor', 'volunteer')),
  status text not null default 'applied' check (status in ('applied', 'screened', 'offered', 'confirmed', 'declined', 'withdrawn')),
  contract_ok boolean not null default false,
  training_ok boolean not null default false,
  photo_ok boolean not null default false,
  staff_id uuid references public.staff(id) on delete set null,
  credential_id uuid references public.credentials(id) on delete set null,
  ext_ref text,
  note text,
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, ext_ref)
);
create index if not exists crew_event_idx on public.crew(event_id, team_id);
create table if not exists public.crew_shifts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  day_no int not null,
  starts time not null,
  ends time not null,
  place text not null default '',
  need int not null default 1 check (need between 1 and 500),
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (team_id, day_no, starts, place)
);
create table if not exists public.crew_assignments (
  shift_id uuid not null references public.crew_shifts(id) on delete cascade,
  crew_id uuid not null references public.crew(id) on delete cascade,
  placed_by text,
  placed_at timestamptz not null default now(),
  checked_in_at timestamptz,
  checked_out_at timestamptz,
  primary key (shift_id, crew_id)
);
create index if not exists crew_assignments_crew_idx on public.crew_assignments(crew_id);
alter table public.crew enable row level security;
alter table public.crew_shifts enable row level security;
alter table public.crew_assignments enable row level security;

-- ---------------------------------------------------------------- helpers
-- manages a team's crew and rota: who runs the edition, or a lead of the team or of a team above it
create or replace function public._crew_manages(s public.staff, p_team uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and p_team is not null and (public._runs_event(s, (select event_id from public.teams where id = p_team)) or public._leads_team(s, p_team))
$$;
create or replace function public._crew_ready(c public.crew)
returns boolean language sql immutable as $$ select c.status = 'confirmed' and c.contract_ok and c.training_ok and c.photo_ok $$;
-- a shift's length in hours (a shift past midnight ends the next day)
create or replace function public._shift_hours(a time, b time)
returns numeric language sql immutable as $$ select round((extract(epoch from (b - a)) / 3600 + case when b <= a then 24 else 0 end)::numeric, 2) $$;
-- two shifts of the same day overlap
create or replace function public._shift_overlap(a1 time, b1 time, a2 time, b2 time)
returns boolean language sql immutable as $$
  select tsrange('2000-01-01'::date + a1, '2000-01-01'::date + b1 + case when b1 <= a1 then interval '1 day' else interval '0' end)
      && tsrange('2000-01-01'::date + a2, '2000-01-01'::date + b2 + case when b2 <= a2 then interval '1 day' else interval '0' end)
$$;

-- ---------------------------------------------------------------- the crew
create or replace function public.crew_add(p_session text, p_slug text, p_team uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; tm public.teams; r jsonb; nm text; k text; st text; n_add int := 0; n_upd int := 0; bad jsonb := '[]'::jsonb; i int := 0;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into tm from public.teams where id = p_team and event_id = e.id;
  if tm.id is null then return public._err('bad_input'); end if;
  if not public._crew_manages(s, tm.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare adăugare personal', e.name || ': ' || tm.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 2000 then return public._err('bad_input'); end if;
  for r in select x from jsonb_array_elements(p_rows) x loop
    i := i + 1;
    nm := left(btrim(coalesce(r->>'name', '')), 80);
    k := left(nullif(btrim(coalesce(r->>'ext_ref', '')), ''), 80);
    st := coalesce(nullif(r->>'status', ''), case when coalesce(r->>'kind', 'volunteer') = 'volunteer' then 'applied' else 'confirmed' end);
    if length(nm) < 3 or coalesce(r->>'kind', 'volunteer') not in ('staff', 'contractor', 'volunteer') or st not in ('applied', 'screened', 'offered', 'confirmed', 'declined', 'withdrawn') then
      bad := bad || jsonb_build_object('line', i, 'name', nm); continue;
    end if;
    if k is not null and exists (select 1 from public.crew where event_id = e.id and ext_ref = k) then
      update public.crew set name = nm, phone = coalesce(nullif(left(btrim(r->>'phone'), 30), ''), phone), email = coalesce(nullif(left(btrim(r->>'email'), 120), ''), email),
        company = coalesce(nullif(left(btrim(r->>'company'), 80), ''), company), updated_at = now() where event_id = e.id and ext_ref = k;
      n_upd := n_upd + 1;
    else
      insert into public.crew(event_id, team_id, name, phone, email, company, kind, status, ext_ref, note, created_by)
      values (e.id, tm.id, nm, nullif(left(btrim(coalesce(r->>'phone', '')), 30), ''), nullif(left(btrim(coalesce(r->>'email', '')), 120), ''),
        nullif(left(btrim(coalesce(r->>'company', '')), 80), ''), coalesce(r->>'kind', 'volunteer'), st, k, nullif(left(btrim(coalesce(r->>'note', '')), 300), ''), s.id);
      n_add := n_add + 1;
    end if;
  end loop;
  perform public._audit_ev(s.name, s.role, 'Personal adăugat', e.name || ': ' || tm.name || ' · ' || n_add || ' noi, ' || n_upd || ' actualizați', 'allowed', e.id);
  return jsonb_build_object('ok', true, 'added', n_add, 'updated', n_upd, 'refused', bad);
end $$;

-- status, papers, team, contact and note, for one person or several (the same change)
create or replace function public.crew_set(p_session text, p_ids uuid[], p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; c public.crew; e public.events; n int := 0; tm uuid; st text := nullif(p_patch->>'status', '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if st is not null and st not in ('applied', 'screened', 'offered', 'confirmed', 'declined', 'withdrawn') then return public._err('bad_input'); end if;
  for c in select * from public.crew where id = any (coalesce(p_ids, '{}')) for update loop
    if not public._crew_manages(s, c.team_id) then return public._err('permission_denied'); end if;
    if p_patch ? 'team' then
      select id into tm from public.teams where id::text = p_patch->>'team' and event_id = c.event_id;
      if tm is null or not public._crew_manages(s, tm) then return public._err('bad_input'); end if;
    end if;
    update public.crew set status = coalesce(st, status),
      contract_ok = coalesce((p_patch->>'contract_ok')::boolean, contract_ok), training_ok = coalesce((p_patch->>'training_ok')::boolean, training_ok),
      photo_ok = coalesce((p_patch->>'photo_ok')::boolean, photo_ok), team_id = coalesce(tm, team_id),
      phone = case when p_patch ? 'phone' then nullif(left(btrim(p_patch->>'phone'), 30), '') else phone end,
      email = case when p_patch ? 'email' then nullif(left(btrim(p_patch->>'email'), 120), '') else email end,
      company = case when p_patch ? 'company' then nullif(left(btrim(p_patch->>'company'), 80), '') else company end,
      note = case when p_patch ? 'note' then nullif(left(btrim(p_patch->>'note'), 300), '') else note end,
      updated_at = now() where id = c.id;
    -- no longer confirmed: off the rota
    if st in ('declined', 'withdrawn', 'applied', 'screened', 'offered') then delete from public.crew_assignments where crew_id = c.id; end if;
    n := n + 1; e.id := c.event_id;
  end loop;
  if n = 0 then return public._err('not_found'); end if;
  select * into e from public.events where id = e.id;
  perform public._audit_ev(s.name, s.role, 'Personal schimbat', e.name || ': ' || n || ' · ' || (select string_agg(k || '=' || v, ', ') from jsonb_each_text(p_patch) x(k, v) where k not in ('phone', 'email')), 'allowed', e.id);
  return jsonb_build_object('ok', true, 'changed', n);
end $$;

-- the accreditation, only for the ready (no papers, no badge); through the accreditation office's own request
create or replace function public.crew_credential(p_session text, p_ids uuid[], p_type text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; c public.crew; names jsonb := '[]'::jsonb; co text; r jsonb; ids uuid[] := '{}'; not_ready int := 0;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  for c in select * from public.crew where id = any (coalesce(p_ids, '{}')) loop
    if not public._crew_manages(s, c.team_id) then return public._err('permission_denied'); end if;
    if not public._crew_ready(c) or c.credential_id is not null then not_ready := not_ready + 1; continue; end if;
    if e.id is null then select * into e from public.events where id = c.event_id; end if;
    -- one request per company, as the office counts quotas per company
    if co is not null and co is distinct from coalesce(c.company, '') then continue; end if;
    co := coalesce(c.company, '');
    names := names || to_jsonb(c.name); ids := ids || c.id;
  end loop;
  if jsonb_array_length(names) = 0 then return jsonb_build_object('ok', false, 'error', 'not_ready', 'not_ready', not_ready); end if;
  r := public.console_cred_request(p_session, e.slug, p_type, nullif(co, ''), names, 'personal ' || coalesce((select string_agg(distinct t.name, ', ') from public.crew cc join public.teams t on t.id = cc.team_id where cc.id = any (ids)), ''));
  if not coalesce((r->>'ok')::boolean, false) then return r; end if;
  -- link each person to the request just made for them
  update public.crew cc set credential_id = (select k.id from public.credentials k where k.event_id = cc.event_id and k.holder_name = cc.name and k.requested_by = s.id order by k.created_at desc limit 1)
  where cc.id = any (ids);
  return r || jsonb_build_object('not_ready', not_ready);
end $$;

-- ---------------------------------------------------------------- the rota
create or replace function public.crew_shift_set(p_session text, p_slug text, p_shift jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; tm public.teams; sid uuid; a time; b time; d int; nd int; pl text := left(btrim(coalesce(p_shift->>'place', '')), 60);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into tm from public.teams where id::text = coalesce(p_shift->>'team', '') and event_id = e.id;
  if tm.id is null then return public._err('bad_input'); end if;
  if not public._crew_manages(s, tm.id) then return public._err('permission_denied'); end if;
  begin a := (p_shift->>'starts')::time; b := (p_shift->>'ends')::time; d := (p_shift->>'day')::int; nd := (p_shift->>'need')::int;
  exception when others then return public._err('bad_input'); end;
  if a is null or b is null or a = b or nd is null or nd < 1 or nd > 500 or not exists (select 1 from public.event_days where event_id = e.id and day_no = d) then return public._err('bad_input'); end if;
  if coalesce(p_shift->>'id', '') <> '' then
    update public.crew_shifts set day_no = d, starts = a, ends = b, place = pl, need = nd where id::text = p_shift->>'id' and team_id = tm.id returning id into sid;
    if sid is null then return public._err('not_found'); end if;
  else
    insert into public.crew_shifts(event_id, team_id, day_no, starts, ends, place, need, created_by) values (e.id, tm.id, d, a, b, pl, nd, s.id)
    on conflict (team_id, day_no, starts, place) do update set ends = excluded.ends, need = excluded.need returning id into sid;
  end if;
  perform public._audit_ev(s.name, s.role, 'Tură planificată', e.name || ': ' || tm.name || ' · ziua ' || d || ' · ' || to_char(a, 'HH24:MI') || '–' || to_char(b, 'HH24:MI')
    || coalesce(' · ' || nullif(pl, ''), '') || ' · ' || nd || ' oameni', 'allowed', e.id);
  return jsonb_build_object('ok', true, 'id', sid);
end $$;

create or replace function public.crew_shift_remove(p_session text, p_shift uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; sh public.crew_shifts; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into sh from public.crew_shifts where id = p_shift;
  if sh.id is null or not public._crew_manages(s, sh.team_id) then return public._err('permission_denied'); end if;
  select * into e from public.events where id = sh.event_id;
  delete from public.crew_shifts where id = sh.id;
  perform public._audit_ev(s.name, s.role, 'Tură scoasă', e.name || ': ziua ' || sh.day_no || ' · ' || to_char(sh.starts, 'HH24:MI'), 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- a confirmed person on a shift; never on two shifts at once
create or replace function public.crew_assign(p_session text, p_shift uuid, p_crew uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; sh public.crew_shifts; c public.crew; o record;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into sh from public.crew_shifts where id = p_shift;
  select * into c from public.crew where id = p_crew;
  if sh.id is null or c.id is null or c.event_id <> sh.event_id then return public._err('not_found'); end if;
  if not public._crew_manages(s, sh.team_id) then return public._err('permission_denied'); end if;
  if not coalesce(p_on, true) then
    delete from public.crew_assignments where shift_id = sh.id and crew_id = c.id;
    return jsonb_build_object('ok', true);
  end if;
  if c.status <> 'confirmed' then return public._err('not_confirmed'); end if;
  select x.starts, x.ends, t.name into o from public.crew_assignments ca join public.crew_shifts x on x.id = ca.shift_id join public.teams t on t.id = x.team_id
    where ca.crew_id = c.id and x.day_no = sh.day_no and x.id <> sh.id and public._shift_overlap(x.starts, x.ends, sh.starts, sh.ends) limit 1;
  if found then return jsonb_build_object('ok', false, 'error', 'overlap', 'with', o.name || ' ' || to_char(o.starts, 'HH24:MI') || '–' || to_char(o.ends, 'HH24:MI')); end if;
  insert into public.crew_assignments(shift_id, crew_id, placed_by) values (sh.id, c.id, s.name) on conflict do nothing;
  return jsonb_build_object('ok', true, 'full', (select count(*) from public.crew_assignments where shift_id = sh.id) >= sh.need);
end $$;

-- at the post: in, and out
create or replace function public.crew_check(p_session text, p_shift uuid, p_crew uuid, p_what text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; sh public.crew_shifts;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into sh from public.crew_shifts where id = p_shift;
  if sh.id is null or not public._crew_manages(s, sh.team_id) then return public._err('permission_denied'); end if;
  if p_what = 'in' then update public.crew_assignments set checked_in_at = now(), checked_out_at = null where shift_id = sh.id and crew_id = p_crew;
  elsif p_what = 'out' then update public.crew_assignments set checked_out_at = now() where shift_id = sh.id and crew_id = p_crew and checked_in_at is not null;
  elsif p_what = 'undo' then update public.crew_assignments set checked_in_at = null, checked_out_at = null where shift_id = sh.id and crew_id = p_crew;
  else return public._err('bad_input'); end if;
  if not found then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the edition's workforce, as the person may see it
create or replace function public.console_crew(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; run boolean; mine uuid[];
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  run := public._runs_event(s, e.id);
  mine := array(select t.id from public.teams t where t.event_id = e.id and public._crew_manages(s, t.id));
  if not run and coalesce(array_length(mine, 1), 0) = 0 then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('run', run, 'teams', to_jsonb(mine), 'credentials', run or s.role = 'ops' or public._is_brand_admin(s, e.brand_id)),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('no', d.day_no, 'day', d.day) order by d.day_no), '[]'::jsonb) from public.event_days d where d.event_id = e.id),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'parent', t.parent_id, 'manage', t.id = any (mine)) order by t.sort, t.created_at), '[]'::jsonb)
      from public.teams t where t.event_id = e.id),
    'cred_types', (select coalesce(jsonb_agg(jsonb_build_object('key', ct.key, 'name', ct.name) order by ct.sort), '[]'::jsonb) from public.credential_types ct where ct.event_id = e.id and not ct.protected),
    'crew', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'team', c.team_id, 'name', c.name, 'kind', c.kind, 'company', c.company, 'status', c.status,
        'contract_ok', c.contract_ok, 'training_ok', c.training_ok, 'photo_ok', c.photo_ok, 'ready', public._crew_ready(c), 'note', c.note,
        'phone', case when c.team_id = any (mine) then c.phone end, 'email', case when c.team_id = any (mine) then c.email end,
        'credential', (select k.status from public.credentials k where k.id = c.credential_id),
        'shifts', (select count(*) from public.crew_assignments a where a.crew_id = c.id),
        'hours', (select coalesce(sum(case when a.checked_in_at is not null and a.checked_out_at is not null then round((extract(epoch from a.checked_out_at - a.checked_in_at) / 3600)::numeric, 2)
                    else public._shift_hours(x.starts, x.ends) end), 0) from public.crew_assignments a join public.crew_shifts x on x.id = a.shift_id where a.crew_id = c.id),
        'worked', (select coalesce(sum(round((extract(epoch from a.checked_out_at - a.checked_in_at) / 3600)::numeric, 2)), 0) from public.crew_assignments a
                   where a.crew_id = c.id and a.checked_in_at is not null and a.checked_out_at is not null)) order by c.name), '[]'::jsonb)
      from public.crew c where c.event_id = e.id and (run or c.team_id = any (mine))),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'team', x.team_id, 'day', x.day_no, 'starts', to_char(x.starts, 'HH24:MI'), 'ends', to_char(x.ends, 'HH24:MI'),
        'place', x.place, 'need', x.need, 'hours', public._shift_hours(x.starts, x.ends),
        'people', (select coalesce(jsonb_agg(jsonb_build_object('id', a.crew_id, 'in', a.checked_in_at, 'out', a.checked_out_at) order by a.placed_at), '[]'::jsonb) from public.crew_assignments a where a.shift_id = x.id))
        order by x.day_no, x.starts, x.place), '[]'::jsonb)
      from public.crew_shifts x where x.event_id = e.id and (run or x.team_id = any (mine))),
    -- the gate posts beside, as coverage only
    'gates', case when run then (select coalesce(jsonb_agg(jsonb_build_object('day', g.day_no, 'need', g.need, 'placed', (select count(*) from public.shift_posts p where p.shift_id = g.id))), '[]'::jsonb)
      from public.gate_shifts g where g.event_id = e.id) end);
end $$;

-- the modules the person reaches on an edition (redefined from 029): the workforce too
create or replace function public.console_modules(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true,
    'budget', public._bud_all(s, e.id) or exists (select 1 from public.budget_lines l where l.event_id = e.id and l.team_id is not null and public._leads_team(s, l.team_id)),
    'crew', public._runs_event(s, e.id) or exists (select 1 from public.teams t where t.event_id = e.id and public._leads_team(s, t.id)));
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._crew_manages(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._crew_ready(public.crew) from public, anon, authenticated;
revoke execute on function public._shift_hours(time, time) from public, anon, authenticated;
revoke execute on function public._shift_overlap(time, time, time, time) from public, anon, authenticated;
grant execute on function public.crew_add(text, text, uuid, jsonb) to anon, authenticated;
grant execute on function public.crew_set(text, uuid[], jsonb) to anon, authenticated;
grant execute on function public.crew_credential(text, uuid[], text) to anon, authenticated;
grant execute on function public.crew_shift_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.crew_shift_remove(text, uuid) to anon, authenticated;
grant execute on function public.crew_assign(text, uuid, uuid, boolean) to anon, authenticated;
grant execute on function public.crew_check(text, uuid, uuid, text) to anon, authenticated;
grant execute on function public.console_crew(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only): Beach, Please! 2027 in December. The bars, cleaning and
-- volunteers teams with their leads, the rota they need for the five days, the volunteer applications coming in (invented
-- names), cleaning's contractor list, the bar leads, and the first volunteers placed. Nobody has worked yet: no hours.
create or replace function public._uan_crew_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); man public.staff; bia public.staff; oana uuid; cat uuid;
  bar uuid; clean uuid; vol uuid; i int; fn text[]; ln text[]; st text; d int; c record; k int := 0; sh uuid;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  if exists (select 1 from public.crew where event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into man from public.staff where pin = '202601'; select * into bia from public.staff where pin = '202605';
  select id into oana from public.staff where name like 'Oana Florea%' order by created_at limit 1;
  cat := public._showcase_person('Cătălina Dumitru', 'ops', 'Manager baruri', 'staff', 'Beach, Please!', man.id, '0700 000 171', '{ro,en}');
  perform public._showcase_join(bp, cat, 'Andreea Marin');
  -- the departments that work with crew
  select id into bar from public.teams where event_id = bp and name = 'Baruri';
  select id into clean from public.teams where event_id = bp and name = 'Curățenie';
  select id into vol from public.teams where event_id = bp and name = 'Voluntari';
  if bar is null then insert into public.teams(event_id, name, sort) values (bp, 'Baruri', 3) returning id into bar; end if;
  if clean is null then insert into public.teams(event_id, name, sort) values (bp, 'Curățenie', 4) returning id into clean; end if;
  if vol is null then insert into public.teams(event_id, name, sort) values (bp, 'Voluntari', 5) returning id into vol; end if;
  insert into public.team_members(team_id, staff_id, lead) values (bar, cat, true), (vol, bia.id, true) on conflict do nothing;
  if oana is not null then insert into public.team_members(team_id, staff_id, lead) values (clean, oana, true) on conflict do nothing; end if;
  -- the rota they need, every day
  for d in select day_no from public.event_days where event_id = bp order by day_no loop
    insert into public.crew_shifts(event_id, team_id, day_no, starts, ends, place, need, created_by) values
      (bp, bar, d, '14:00', '22:00', 'Toate barurile', 70, cat), (bp, bar, d, '22:00', '06:00', 'Toate barurile', 70, cat),
      (bp, clean, d, '06:00', '14:00', 'Site', 30, oana), (bp, clean, d, '14:00', '22:00', 'Site', 30, oana), (bp, clean, d, '22:00', '06:00', 'Site și camping', 35, oana),
      (bp, vol, d, '12:00', '18:00', 'Info și acreditare', 30, bia.id), (bp, vol, d, '18:00', '00:00', 'Info și acreditare', 30, bia.id)
    on conflict (team_id, day_no, starts, place) do nothing;
  end loop;
  fn := array['Ana', 'Ioana', 'Maria', 'Elena', 'Andreea', 'Alexandra', 'Bianca', 'Diana', 'Irina', 'Raluca', 'Teodora', 'Sara', 'Larisa', 'Daria', 'Ilinca', 'Miruna', 'Antonia', 'Delia', 'Carla', 'Iulia',
    'Andrei', 'Mihai', 'Alexandru', 'Ștefan', 'Vlad', 'Radu', 'Matei', 'David', 'Tudor', 'Luca', 'Bogdan', 'Cristian', 'Darius', 'Sebastian', 'Robert', 'Eric', 'Răzvan', 'Ionuț', 'Paul', 'Sorin'];
  ln := array['Popescu', 'Ionescu', 'Popa', 'Stan', 'Dumitru', 'Stoica', 'Gheorghe', 'Matei', 'Ciobanu', 'Rusu', 'Constantin', 'Munteanu', 'Mocanu', 'Lungu', 'Toma', 'Barbu', 'Ene', 'Moldovan',
    'Iordache', 'Cristea', 'Tudor', 'Florea', 'Nistor', 'Dinu', 'Neagu', 'Marin', 'Pavel', 'Sandu', 'Oprea', 'Dobre', 'Voicu', 'Surdu', 'Tănase', 'Preda', 'Badea', 'Lazăr', 'Cojocaru', 'Vasile', 'Ilie', 'Manole'];
  -- volunteers who applied through the festival's form; 140 confirmed, 85 of them with every paper
  for i in 1..420 loop
    st := case when i <= 140 then 'confirmed' when i <= 210 then 'offered' when i <= 300 then 'screened' when i <= 405 then 'applied' else 'declined' end;
    insert into public.crew(event_id, team_id, name, phone, kind, status, contract_ok, training_ok, photo_ok, ext_ref, created_by, created_at)
    values (bp, vol, fn[1 + (i * 7) % 40] || ' ' || ln[1 + (i * 13 + (i / 40) * 11) % 40], '0700 1' || lpad((i * 37 % 100000)::text, 5, '0'), 'volunteer', st,
      i <= 120, i <= 100 or (i > 120 and i <= 130), i <= 85 or (i > 100 and i <= 110), 'form-' || lpad(i::text, 4, '0'), bia.id, now() - ((420 - i) / 12) * interval '1 day');
  end loop;
  -- cleaning's contractor sent its first list; the bars' own leads are hired
  for i in 1..30 loop
    insert into public.crew(event_id, team_id, name, phone, company, kind, status, contract_ok, training_ok, photo_ok, created_by, created_at)
    values (bp, clean, fn[1 + (i * 11 + 3) % 40] || ' ' || ln[1 + (i * 17 + 5) % 40], '0700 2' || lpad((i * 53)::text, 5, '0'), 'CleanFest SRL', 'contractor', 'confirmed',
      true, i <= 18, i <= 24, oana, now() - interval '10 days');
  end loop;
  for i in 1..12 loop
    insert into public.crew(event_id, team_id, name, phone, company, kind, status, contract_ok, training_ok, photo_ok, created_by, created_at)
    values (bp, bar, fn[1 + (i * 5 + 9) % 40] || ' ' || ln[1 + (i * 19 + 2) % 40], '0700 3' || lpad((i * 61)::text, 5, '0'), 'Beach, Please!', 'staff', 'confirmed',
      true, true, i <= 10, cat, now() - interval '20 days');
  end loop;
  -- the first placings: the ready volunteers on two days each, cleaning's crew on one shift a day, the bar leads every evening
  for c in select id, row_number() over (order by created_at, id) as n from public.crew where event_id = bp and team_id = vol and status = 'confirmed' and contract_ok and training_ok and photo_ok loop
    for d in select day_no from public.event_days where event_id = bp and (day_no + c.n) % 5 in (0, 2) loop
      select id into sh from public.crew_shifts where team_id = vol and day_no = d order by case when (c.n % 2) = 0 then starts end, starts desc limit 1;
      insert into public.crew_assignments(shift_id, crew_id, placed_by) values (sh, c.id, bia.name) on conflict do nothing; k := k + 1;
    end loop;
  end loop;
  for c in select id, row_number() over (order by name, id) as n from public.crew where event_id = bp and team_id = clean loop
    for d in select day_no from public.event_days where event_id = bp loop
      select id into sh from public.crew_shifts where team_id = clean and day_no = d order by starts offset (c.n % 3) limit 1;
      insert into public.crew_assignments(shift_id, crew_id, placed_by) values (sh, c.id, 'Oana Florea') on conflict do nothing; k := k + 1;
    end loop;
  end loop;
  for c in select id from public.crew where event_id = bp and team_id = bar loop
    for d in select day_no from public.event_days where event_id = bp loop
      select id into sh from public.crew_shifts where team_id = bar and day_no = d and starts = '14:00';
      insert into public.crew_assignments(shift_id, crew_id, placed_by) values (sh, c.id, 'Cătălina Dumitru') on conflict do nothing; k := k + 1;
    end loop;
  end loop;
  return jsonb_build_object('ok', true, 'crew', (select count(*) from public.crew where event_id = bp), 'placed', k);
end $$;
revoke execute on function public._uan_crew_seed() from public, anon, authenticated;
