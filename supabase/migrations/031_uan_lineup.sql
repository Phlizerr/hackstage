-- 031 · UAN lineup (13 Dec 2026, local only).
-- An edition's stages, its artists from idea to signed contract, the running order by stage and day, and each artist's
-- advancing (nine items: contract, riders, stage plot, hotel, guests, flights, ground transport, accreditations) with travel
-- and hotel, kept by the lineup team (a team marked `module = 'lineup'`: its lead books, its members are the artist liaisons).
-- Fees are money: the owner, finance, who runs the edition and the lineup lead see them; the liaisons do not. An offer above
-- the organization's fee ceiling (settings.artist_fee_ceiling, 150.000 € by default) goes to the owner, through the same
-- requests as every approval. Signing commits the fee: an approved order on the budget line the booker picks, so the artist's
-- invoices follow the usual way. The lineup team's group on Telegram hears of each signing (without the fee).

alter table public.teams add column if not exists module text check (module is null or module in ('lineup', 'production'));
create table if not exists public.stages (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  area_key text,
  sort int not null default 0,
  unique (event_id, name)
);
create table if not exists public.artists (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  agency text,
  agent_name text,
  agent_email text,
  agent_phone text,
  status text not null default 'idea' check (status in ('idea', 'offer', 'negotiating', 'agreed', 'signed', 'declined', 'cancelled')),
  fee numeric(12,2) check (fee is null or fee >= 0),
  fee_note text,
  offer_request uuid references public.staff_requests(id) on delete set null,
  po_id uuid references public.purchase_orders(id) on delete set null,
  liaison uuid references public.staff(id) on delete set null,
  party_size int check (party_size is null or party_size between 1 and 200),
  hotel text,
  rooms int check (rooms is null or rooms between 0 and 200),
  arrive_at timestamptz,
  depart_at timestamptz,
  ground text,
  note text,
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, name)
);
create table if not exists public.performances (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  artist_id uuid not null references public.artists(id) on delete cascade,
  stage_id uuid not null references public.stages(id) on delete cascade,
  day_no int not null,
  starts time not null,
  ends time not null,
  unique (stage_id, day_no, starts)
);
create table if not exists public.advance_items (
  artist_id uuid not null references public.artists(id) on delete cascade,
  key text not null,
  label text not null,
  done boolean not null default false,
  note text,
  sort int not null default 0,
  updated_name text,
  updated_at timestamptz,
  primary key (artist_id, key)
);
alter table public.stages enable row level security;
alter table public.artists enable row level security;
alter table public.performances enable row level security;
alter table public.advance_items enable row level security;

-- ---------------------------------------------------------------- rights
create or replace function public._lineup_member(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and exists (select 1 from public.teams t join public.team_members m on m.team_id in (select public._team_tree(t.id))
    where t.event_id = p_event and t.module = 'lineup' and m.staff_id = s.id)
$$;
create or replace function public._lineup_lead(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and exists (select 1 from public.teams t where t.event_id = p_event and t.module = 'lineup' and public._leads_team(s, t.id))
$$;
-- sees and keeps the lineup (advancing, travel, the running order): who runs the edition and the lineup team
create or replace function public._lineup_edits(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._sees_event(s, p_event) and (public._runs_event(s, p_event) or public._lineup_member(s, p_event))
$$;
-- books (offers, fees, signing): who runs the edition and the lineup lead
create or replace function public._lineup_books(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._sees_event(s, p_event) and (s.role = 'owner' or public._runs_event(s, p_event) or public._lineup_lead(s, p_event))
$$;
-- sees fees: the above and finance
create or replace function public._lineup_fees(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._lineup_books(s, p_event) or (s.role = 'finance' and public._sees_event(s, p_event))
$$;

-- the advancing every artist goes through
create or replace function public._advance_defaults(p_artist uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.advance_items(artist_id, key, label, sort)
  select p_artist, x.k, x.l, x.s from (values ('contract', 'Contract semnat', 0), ('tech_rider', 'Rider tehnic primit', 1), ('hosp_rider', 'Rider de catering primit', 2),
    ('stage_plot', 'Stage plot aprobat de producție', 3), ('hotel', 'Hotel rezervat', 4), ('guests', 'Lista de invitați', 5), ('flights', 'Zboruri', 6),
    ('ground', 'Transport local', 7), ('credentials', 'Acreditări cerute', 8)) as x(k, l, s)
  on conflict do nothing
$$;

-- ---------------------------------------------------------------- stages
create or replace function public.lineup_stage_set(p_session text, p_slug text, p_stage jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nm text := left(btrim(coalesce(p_stage->>'name', '')), 60); sid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then return public._err('permission_denied'); end if;
  if length(nm) < 2 then return public._err('bad_input'); end if;
  if coalesce(p_stage->>'id', '') <> '' then
    update public.stages set name = nm, area_key = nullif(p_stage->>'area', '') where id::text = p_stage->>'id' and event_id = e.id returning id into sid;
  else
    insert into public.stages(event_id, name, area_key, sort) values (e.id, nm, nullif(p_stage->>'area', ''), (select coalesce(max(sort), 0) + 1 from public.stages where event_id = e.id))
    returning id into sid;
  end if;
  return jsonb_build_object('ok', sid is not null, 'id', sid);
end $$;

-- ---------------------------------------------------------------- artists
-- who they are, their agent, their liaison, travel and hotel (not the fee: that is the booking)
create or replace function public.artist_set(p_session text, p_slug text, p_artist jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; a public.artists; nm text := left(btrim(coalesce(p_artist->>'name', '')), 80); aid uuid; li uuid;
  t_in timestamptz; t_out timestamptz; ps int; rm int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._lineup_edits(s, e.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare line-up', e.name || ': ' || nm, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  begin
    t_in := nullif(p_artist->>'arrive_at', '')::timestamptz; t_out := nullif(p_artist->>'depart_at', '')::timestamptz;
    ps := nullif(p_artist->>'party_size', '')::int; rm := nullif(p_artist->>'rooms', '')::int;
  exception when others then return public._err('bad_input'); end;
  if coalesce(p_artist->>'liaison', '') <> '' then
    select st.id into li from public.staff st where st.id::text = p_artist->>'liaison' and (public._lineup_member(st, e.id) or public._runs_event(st, e.id));
    if li is null then return public._err('bad_input'); end if;
  end if;
  if coalesce(p_artist->>'id', '') <> '' then
    select * into a from public.artists where id::text = p_artist->>'id' and event_id = e.id for update;
    if a.id is null then return public._err('not_found'); end if;
    update public.artists set name = coalesce(nullif(nm, ''), name),
      agency = case when p_artist ? 'agency' then nullif(left(btrim(p_artist->>'agency'), 80), '') else agency end,
      agent_name = case when p_artist ? 'agent_name' then nullif(left(btrim(p_artist->>'agent_name'), 80), '') else agent_name end,
      agent_email = case when p_artist ? 'agent_email' then nullif(left(btrim(p_artist->>'agent_email'), 120), '') else agent_email end,
      agent_phone = case when p_artist ? 'agent_phone' then nullif(left(btrim(p_artist->>'agent_phone'), 30), '') else agent_phone end,
      liaison = case when p_artist ? 'liaison' then li else liaison end,
      party_size = case when p_artist ? 'party_size' then ps else party_size end, rooms = case when p_artist ? 'rooms' then rm else rooms end,
      hotel = case when p_artist ? 'hotel' then nullif(left(btrim(p_artist->>'hotel'), 120), '') else hotel end,
      arrive_at = case when p_artist ? 'arrive_at' then t_in else arrive_at end, depart_at = case when p_artist ? 'depart_at' then t_out else depart_at end,
      ground = case when p_artist ? 'ground' then nullif(left(btrim(p_artist->>'ground'), 300), '') else ground end,
      note = case when p_artist ? 'note' then nullif(left(btrim(p_artist->>'note'), 500), '') else note end,
      updated_at = now() where id = a.id returning id into aid;
  else
    if length(nm) < 2 then return public._err('bad_input'); end if;
    if exists (select 1 from public.artists where event_id = e.id and lower(name) = lower(nm)) then return public._err('duplicate'); end if;
    insert into public.artists(event_id, name, agency, agent_name, agent_email, agent_phone, liaison, note, created_by)
    values (e.id, nm, nullif(left(btrim(coalesce(p_artist->>'agency', '')), 80), ''), nullif(left(btrim(coalesce(p_artist->>'agent_name', '')), 80), ''),
      nullif(left(btrim(coalesce(p_artist->>'agent_email', '')), 120), ''), nullif(left(btrim(coalesce(p_artist->>'agent_phone', '')), 30), ''), li,
      nullif(left(btrim(coalesce(p_artist->>'note', '')), 500), ''), s.id) returning id into aid;
    perform public._advance_defaults(aid);
    perform public._audit_ev(s.name, s.role, 'Artist adăugat', e.name || ': ' || nm, 'allowed', e.id);
  end if;
  return jsonb_build_object('ok', true, 'id', aid);
end $$;

-- an offer: within the ceiling it goes out; above it, the owner approves first
create or replace function public.artist_offer(p_session text, p_artist uuid, p_fee numeric, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; a public.artists; e public.events; ceil_ numeric; apr uuid; rid uuid; v_fee numeric := round(coalesce(p_fee, -1), 2);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into a from public.artists where id = p_artist for update;
  if a.id is null then return public._err('not_found'); end if;
  select * into e from public.events where id = a.event_id;
  if not public._lineup_books(s, e.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare ofertă artist', e.name || ': ' || a.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if v_fee < 0 or v_fee > 1e8 then return public._err('bad_input'); end if;
  if a.status in ('signed', 'cancelled') then return public._err('bad_input'); end if;
  if exists (select 1 from public.staff_requests where id = a.offer_request and status = 'open') then return public._err('offer_pending'); end if;
  ceil_ := coalesce((select value from public.settings where key = 'artist_fee_ceiling')::numeric, 150000);
  if v_fee > ceil_ and s.role <> 'owner' then
    apr := (select id from public.staff where role = 'owner' and active order by created_at limit 1);
    insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline)
    values ('approval', e.id, s.id, apr, jsonb_build_object('type', 'artist_offer', 'artist', a.id, 'fee', v_fee, 'note', left(coalesce(p_note, ''), 200), 'event', e.slug),
      'Ofertă: ' || a.name || ' · ' || public._bud_eur(v_fee), 'Peste plafonul de ' || public._bud_eur(ceil_) || ' pentru un artist', now() + interval '24 hours') returning id into rid;
    update public.artists set offer_request = rid, updated_at = now() where id = a.id;
    perform public._audit_ev(s.name, s.role, 'Ofertă artist trimisă spre aprobare', e.name || ': ' || a.name, 'allowed', e.id);
    return jsonb_build_object('ok', true, 'status', 'pending', 'approver', split_part((select name from public.staff where id = apr), ' ·', 1));
  end if;
  update public.artists set status = 'offer', fee = v_fee, fee_note = nullif(left(btrim(coalesce(p_note, '')), 200), ''), updated_at = now() where id = a.id;
  perform public._audit_ev(s.name, s.role, 'Ofertă artist trimisă', e.name || ': ' || a.name, 'allowed', e.id);
  return jsonb_build_object('ok', true, 'status', 'offer');
end $$;

create or replace function public._artist_offer_decide(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.artists; e public.events;
begin
  select * into a from public.artists where id::text = r.action->>'artist' for update;
  if a.id is null or a.offer_request is distinct from r.id then return public._err('request_closed'); end if;
  select * into e from public.events where id = a.event_id;
  if p_approve then
    update public.artists set status = 'offer', fee = (r.action->>'fee')::numeric, fee_note = nullif(r.action->>'note', ''), updated_at = now() where id = a.id;
  end if;
  perform public._audit_ev(s.name, s.role, case when p_approve then 'Ofertă artist aprobată' else 'Ofertă artist refuzată' end, e.name || ': ' || a.name, 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- where the booking stands; signing needs the budget line that carries the fee
create or replace function public.artist_status(p_session text, p_artist uuid, p_status text, p_line uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; a public.artists; e public.events; l public.budget_lines; n int; pid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into a from public.artists where id = p_artist for update;
  if a.id is null then return public._err('not_found'); end if;
  select * into e from public.events where id = a.event_id;
  if not public._lineup_books(s, e.id) then return public._err('permission_denied'); end if;
  if p_status not in ('idea', 'negotiating', 'agreed', 'signed', 'declined', 'cancelled') or a.status = 'cancelled' then return public._err('bad_input'); end if;
  if p_status = 'signed' then
    if a.status = 'signed' then return public._err('bad_input'); end if;
    if a.fee is null then return public._err('no_fee'); end if;
    select * into l from public.budget_lines where id = p_line and event_id = e.id;
    if l.id is null then return public._err('no_line'); end if;
    -- the fee, committed on its line: an approved order the artist's invoices will match
    select coalesce(max(number), 0) + 1 into n from public.purchase_orders where event_id = e.id;
    insert into public.purchase_orders(event_id, line_id, number, supplier, description, amount, status, requested_by, requested_name, decided_by, decided_at, note)
    values (e.id, l.id, n, coalesce(a.agency, a.name), 'Onorariu: ' || a.name, a.fee, 'approved', s.id, s.name, s.name, now(), a.fee_note) returning id into pid;
    update public.artists set status = 'signed', po_id = pid, updated_at = now() where id = a.id;
    update public.advance_items set done = true, updated_name = s.name, updated_at = now() where artist_id = a.id and key = 'contract';
    perform public._audit_ev(s.name, s.role, 'Artist semnat', e.name || ': ' || a.name || ' · ' || public._po_label((select o from public.purchase_orders o where o.id = pid)), 'allowed', e.id);
    return jsonb_build_object('ok', true, 'po', public._po_label((select o from public.purchase_orders o where o.id = pid)));
  end if;
  -- cancelling a signed booking frees its order, unless it has been invoiced
  if p_status = 'cancelled' and a.po_id is not null then
    if exists (select 1 from public.invoices where po_id = a.po_id and status <> 'rejected') then return public._err('has_invoices'); end if;
    update public.purchase_orders set status = 'cancelled', decided_by = s.name, decided_at = now() where id = a.po_id;
  end if;
  if a.status = 'signed' and p_status <> 'cancelled' then return public._err('bad_input'); end if;
  update public.artists set status = p_status, updated_at = now() where id = a.id;
  if p_status in ('declined', 'cancelled') then delete from public.performances where artist_id = a.id; end if;
  perform public._audit_ev(s.name, s.role, 'Stare artist', e.name || ': ' || a.name || ' → ' || p_status, 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the running order
create or replace function public.performance_set(p_session text, p_slug text, p_perf jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; a public.artists; st public.stages; d int; t1 time; t2 time; pid uuid; o record;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._lineup_edits(s, e.id) then return public._err('permission_denied'); end if;
  select * into a from public.artists where id::text = coalesce(p_perf->>'artist', '') and event_id = e.id;
  select * into st from public.stages where id::text = coalesce(p_perf->>'stage', '') and event_id = e.id;
  begin d := (p_perf->>'day')::int; t1 := (p_perf->>'starts')::time; t2 := (p_perf->>'ends')::time; exception when others then return public._err('bad_input'); end;
  if a.id is null or st.id is null or t1 is null or t2 is null or t1 = t2 or not exists (select 1 from public.event_days where event_id = e.id and day_no = d) then return public._err('bad_input'); end if;
  if a.status in ('declined', 'cancelled') then return public._err('bad_input'); end if;
  -- one act at a time on a stage
  select x.starts, x.ends, ar.name into o from public.performances x join public.artists ar on ar.id = x.artist_id
    where x.stage_id = st.id and x.day_no = d and x.id::text <> coalesce(p_perf->>'id', '') and public._shift_overlap(x.starts, x.ends, t1, t2) limit 1;
  if found then return jsonb_build_object('ok', false, 'error', 'overlap', 'with', o.name || ' ' || to_char(o.starts, 'HH24:MI') || '–' || to_char(o.ends, 'HH24:MI')); end if;
  if coalesce(p_perf->>'id', '') <> '' then
    update public.performances set artist_id = a.id, stage_id = st.id, day_no = d, starts = t1, ends = t2 where id::text = p_perf->>'id' and event_id = e.id returning id into pid;
  else
    insert into public.performances(event_id, artist_id, stage_id, day_no, starts, ends) values (e.id, a.id, st.id, d, t1, t2) returning id into pid;
  end if;
  perform public._audit_ev(s.name, s.role, 'Program: concert', e.name || ': ' || a.name || ' · ' || st.name || ' · ziua ' || d || ' · ' || to_char(t1, 'HH24:MI'), 'allowed', e.id);
  return jsonb_build_object('ok', pid is not null, 'id', pid);
end $$;

create or replace function public.performance_remove(p_session text, p_perf uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.performances;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.performances where id = p_perf;
  if p.id is null or not public._lineup_edits(s, p.event_id) then return public._err('permission_denied'); end if;
  delete from public.performances where id = p.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- advancing
create or replace function public.advance_set(p_session text, p_artist uuid, p_key text, p_done boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; a public.artists;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into a from public.artists where id = p_artist;
  if a.id is null or not public._lineup_edits(s, a.event_id) then return public._err('permission_denied'); end if;
  if p_key = 'contract' and p_done is not null then return public._err('bad_input'); end if;   -- the contract ticks itself when signed
  update public.advance_items set done = coalesce(p_done, done), note = case when p_note is null then note else nullif(left(btrim(p_note), 300), '') end,
    updated_name = s.name, updated_at = now() where artist_id = a.id and key = p_key;
  if not found then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- the artist's party accredited through the accreditation office (type "artist", the artist as company)
create or replace function public.artist_credentials(p_session text, p_artist uuid, p_names jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; a public.artists; e public.events; r jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into a from public.artists where id = p_artist;
  if a.id is null or not public._lineup_edits(s, a.event_id) then return public._err('permission_denied'); end if;
  select * into e from public.events where id = a.event_id;
  if a.status <> 'signed' then return public._err('not_signed'); end if;
  r := public.console_cred_request(p_session, e.slug, 'artist', a.name, p_names, 'advancing');
  if coalesce((r->>'ok')::boolean, false) then
    update public.advance_items set done = true, note = coalesce(note, '') || case when note is null then '' else ' · ' end || (r->>'requested') || ' cerute',
      updated_name = s.name, updated_at = now() where artist_id = a.id and key = 'credentials';
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------- the edition's lineup, as the person may see it
create or replace function public.console_lineup(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; fees boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (public._lineup_edits(s, e.id) or public._lineup_fees(s, e.id)) then return public._err('permission_denied'); end if;
  fees := public._lineup_fees(s, e.id);
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('edit', public._lineup_edits(s, e.id), 'book', public._lineup_books(s, e.id), 'fees', fees, 'stages', public._runs_event(s, e.id),
      'owner', s.role = 'owner'),
    'ceiling', coalesce((select value from public.settings where key = 'artist_fee_ceiling')::numeric, 150000),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('no', d.day_no, 'day', d.day) order by d.day_no), '[]'::jsonb) from public.event_days d where d.event_id = e.id),
    'stages', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'area', x.area_key) order by x.sort), '[]'::jsonb) from public.stages x where x.event_id = e.id),
    'liaisons', (select coalesce(jsonb_agg(distinct jsonb_build_object('id', st.id, 'name', st.name)), '[]'::jsonb) from public.teams t
      join public.team_members m on m.team_id in (select public._team_tree(t.id)) join public.staff st on st.id = m.staff_id where t.event_id = e.id and t.module = 'lineup' and st.active),
    'lines', case when fees then (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'department', l.department, 'name', l.name, 'left', public._bud_left(l.id)) order by l.sort), '[]'::jsonb)
      from public.budget_lines l where l.event_id = e.id) end,
    'artists', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'agency', a.agency, 'status', a.status,
        'agent_name', a.agent_name, 'agent_email', a.agent_email, 'agent_phone', a.agent_phone,
        'fee', case when fees then a.fee end, 'fee_note', case when fees then a.fee_note end, 'has_fee', a.fee is not null,
        'pending', exists (select 1 from public.staff_requests r where r.id = a.offer_request and r.status = 'open'),
        'pending_to', (select split_part(st.name, ' ·', 1) from public.staff_requests r join public.staff st on st.id = r.approver where r.id = a.offer_request and r.status = 'open'),
        'po', case when fees then (select jsonb_build_object('id', o.id, 'number', public._po_label(o), 'invoiced', coalesce((select sum(i.amount) from public.invoices i where i.po_id = o.id and i.status <> 'rejected'), 0),
            'paid', coalesce((select sum(i.amount) from public.invoices i where i.po_id = o.id and i.status = 'paid'), 0)) from public.purchase_orders o where o.id = a.po_id) end,
        'liaison', a.liaison, 'liaison_name', (select name from public.staff where id = a.liaison),
        'party_size', a.party_size, 'hotel', a.hotel, 'rooms', a.rooms, 'arrive_at', a.arrive_at, 'depart_at', a.depart_at, 'ground', a.ground, 'note', a.note,
        'advance', (select coalesce(jsonb_agg(jsonb_build_object('key', i.key, 'label', i.label, 'done', i.done, 'note', i.note, 'by', i.updated_name, 'at', i.updated_at) order by i.sort), '[]'::jsonb)
          from public.advance_items i where i.artist_id = a.id),
        'credentials', (select count(*) from public.credentials k join public.credential_types ct on ct.id = k.type_id where k.event_id = e.id and ct.key = 'artist' and k.company = a.name and k.status in ('requested', 'issued')),
        'updated_at', a.updated_at) order by a.name), '[]'::jsonb) from public.artists a where a.event_id = e.id),
    'performances', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'artist', p.artist_id, 'stage', p.stage_id, 'day', p.day_no, 'starts', to_char(p.starts, 'HH24:MI'), 'ends', to_char(p.ends, 'HH24:MI'))
        order by p.day_no, p.starts), '[]'::jsonb) from public.performances p where p.event_id = e.id));
end $$;

-- ---------------------------------------------------------------- requests (redefined from 029): orders and artist offers, decided as themselves
create or replace function public._request_custom(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return case r.action->>'type'
    when 'po_approve' then public._po_decide(s, r, p_approve)
    when 'artist_offer' then public._artist_offer_decide(s, r, p_approve)
    else null end;
end $$;

create or replace function public._request_json(r public.staff_requests)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'kind', r.kind, 'title', r.title, 'note', r.note, 'status', r.status,
    'created_at', r.created_at, 'decided_at', r.decided_at, 'decided_by', split_part(r.decided_by, ' ·', 1),
    'action', r.action, 'result', r.result,
    'event', (select jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent) from public.events e where e.id = r.event_id),
    'from', (select jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title) from public.staff st where st.id = r.requested_by),
    'to', (select jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role) from public.staff st where st.id = r.approver),
    'change', case when r.kind = 'approval' and r.action->>'type' = 'po_approve' then
        (select jsonb_build_object('before', 'Rămân ' || public._bud_eur(public._bud_left(o.line_id)) || ' pe „' || l.name || '”', 'after', public._bud_eur(o.amount))
         from public.purchase_orders o join public.budget_lines l on l.id = o.line_id where o.id::text = r.action->>'po')
      when r.kind = 'approval' and r.action->>'type' = 'artist_offer' then
        jsonb_build_object('before', 'Plafonul: ' || public._bud_eur(coalesce((select value from public.settings where key = 'artist_fee_ceiling')::numeric, 150000)),
          'after', public._bud_eur((r.action->>'fee')::numeric))
      when r.kind = 'approval' and r.action is not null then public._action_describe(r.action) end)
$$;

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
  -- orders, artist offers: decided as themselves
  res := public._request_custom(s, r, coalesce(p_approve, false));
  if res is not null then
    if not coalesce((res->>'ok')::boolean, false) then
      update public.staff_requests set status = 'failed', decided_by = s.name, decided_at = now(), result = res where id = r.id;
      return res || jsonb_build_object('status', 'failed');
    end if;
    update public.staff_requests set status = case when p_approve then 'approved' else 'declined' end, decided_by = s.name, decided_at = now(),
      result = jsonb_build_object('note', nt) where id = r.id;
    return jsonb_build_object('ok', true, 'status', case when p_approve then 'approved' else 'declined' end);
  end if;
  if not coalesce(p_approve, false) then
    update public.staff_requests set status = 'declined', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Cerere refuzată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return jsonb_build_object('ok', true, 'status', 'declined');
  end if;
  res := public._apply_action(p_session, r.action);
  if coalesce((res->>'ok')::boolean, false) then
    update public.staff_requests set status = 'approved', decided_by = s.name, decided_at = now(),
      result = (res - 'pin') || jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Cerere aprobată și aplicată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return res || jsonb_build_object('status', 'approved');
  end if;
  update public.staff_requests set status = 'failed', decided_by = s.name, decided_at = now(), result = res where id = r.id;
  return res || jsonb_build_object('status', 'failed');
end $$;

-- the lineup team's group hears of each signing (the fee stays out)
create or replace function public._tg_on_artist()
returns trigger language plpgsql security definer set search_path = public as $$
declare chat bigint; slot text;
begin
  if new.status = 'signed' and old.status is distinct from 'signed' then
    select public._tg_team_chat(t.id) into chat from public.teams t where t.event_id = new.event_id and t.module = 'lineup' order by t.sort limit 1;
    if chat is null then return new; end if;
    select string_agg(st.name || ', ziua ' || p.day_no || ' la ' || to_char(p.starts, 'HH24:MI'), '; ') into slot
      from public.performances p join public.stages st on st.id = p.stage_id where p.artist_id = new.id;
    perform public._tg_send(chat, '<b>Semnat</b>: ' || public._tg_esc(new.name) || coalesce(E'\n' || public._tg_esc(slot), ''), null, 'artist:signed', new.id::text);
  end if;
  return new;
end $$;
drop trigger if exists artists_tg on public.artists;
create trigger artists_tg after update of status on public.artists for each row execute function public._tg_on_artist();

-- ---------------------------------------------------------------- rights
revoke execute on function public._lineup_member(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._lineup_lead(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._lineup_edits(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._lineup_books(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._lineup_fees(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._advance_defaults(uuid) from public, anon, authenticated;
revoke execute on function public._artist_offer_decide(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._request_custom(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._tg_on_artist() from public, anon, authenticated;
grant execute on function public.lineup_stage_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.artist_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.artist_offer(text, uuid, numeric, text) to anon, authenticated;
grant execute on function public.artist_status(text, uuid, text, uuid) to anon, authenticated;
grant execute on function public.performance_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.performance_remove(text, uuid) to anon, authenticated;
grant execute on function public.advance_set(text, uuid, text, boolean, text) to anon, authenticated;
grant execute on function public.artist_credentials(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.console_lineup(text, text) to anon, authenticated;
