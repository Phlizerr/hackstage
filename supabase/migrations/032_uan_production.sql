-- 032 · UAN production (13 Dec 2026, local only), and the demo's lineup and production.
-- The production team (a team marked `module = 'production'`) books the docks for suppliers' deliveries (a slot per dock never
-- overlaps another; a delivery can point at its purchase order), checks them in at the dock, and keeps the equipment that
-- comes on site (how many, where, from which supplier). The build calendar reads the production team's tasks and the
-- deliveries day by day. The leads of the gate teams see the deliveries too: the trucks come through their gates.

create table if not exists public.docks (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  note text,
  sort int not null default 0,
  unique (event_id, name)
);
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  dock_id uuid not null references public.docks(id) on delete cascade,
  supplier text not null,
  what text,
  po_id uuid references public.purchase_orders(id) on delete set null,
  day date not null,
  starts time not null,
  ends time not null,
  trucks int not null default 1 check (trucks between 1 and 50),
  plates text,
  driver_phone text,
  status text not null default 'booked' check (status in ('booked', 'arrived', 'done', 'cancelled')),
  arrived_at timestamptz,
  done_at timestamptz,
  note text,
  created_by uuid references public.staff(id) on delete set null,
  created_name text,
  created_at timestamptz not null default now()
);
create index if not exists deliveries_day_idx on public.deliveries(event_id, day);
create table if not exists public.equipment (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  category text,
  quantity int not null default 1 check (quantity between 1 and 100000),
  supplier text,
  po_id uuid references public.purchase_orders(id) on delete set null,
  location text,
  status text not null default 'ordered' check (status in ('ordered', 'on_site', 'in_use', 'returned', 'missing')),
  note text,
  updated_name text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.docks enable row level security;
alter table public.deliveries enable row level security;
alter table public.equipment enable row level security;

-- ---------------------------------------------------------------- rights
create or replace function public._prod_edits(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and public._sees_event(s, p_event) and (public._runs_event(s, p_event)
    or exists (select 1 from public.teams t join public.team_members m on m.team_id in (select public._team_tree(t.id))
               where t.event_id = p_event and t.module = 'production' and m.staff_id = s.id))
$$;
create or replace function public._prod_sees(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._prod_edits(s, p_event) or (public._sees_event(s, p_event)
    and exists (select 1 from public.teams t where t.event_id = p_event and coalesce(array_length(t.gates, 1), 0) > 0 and public._leads_team(s, t.id)))
$$;

-- ---------------------------------------------------------------- docks and deliveries
create or replace function public.dock_set(p_session text, p_slug text, p_dock jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nm text := left(btrim(coalesce(p_dock->>'name', '')), 40); did uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._prod_edits(s, e.id) then return public._err('permission_denied'); end if;
  if length(nm) < 2 then return public._err('bad_input'); end if;
  insert into public.docks(event_id, name, note, sort) values (e.id, nm, nullif(left(btrim(coalesce(p_dock->>'note', '')), 120), ''), (select coalesce(max(sort), 0) + 1 from public.docks where event_id = e.id))
  on conflict (event_id, name) do update set note = excluded.note returning id into did;
  return jsonb_build_object('ok', true, 'id', did);
end $$;

-- a slot at a dock: never over another one at the same dock
create or replace function public.delivery_set(p_session text, p_slug text, p_dl jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; dk public.docks; d date; t1 time; t2 time; n int; po uuid; o record; did uuid;
  sup text := left(btrim(coalesce(p_dl->>'supplier', '')), 120);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._prod_edits(s, e.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare programare livrare', e.name || ': ' || sup, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  select * into dk from public.docks where id::text = coalesce(p_dl->>'dock', '') and event_id = e.id;
  begin d := (p_dl->>'day')::date; t1 := (p_dl->>'starts')::time; t2 := (p_dl->>'ends')::time; n := coalesce(nullif(p_dl->>'trucks', '')::int, 1);
  exception when others then return public._err('bad_input'); end;
  if dk.id is null or d is null or t1 is null or t2 is null or t2 <= t1 or n < 1 or n > 50 then return public._err('bad_input'); end if;
  if coalesce(p_dl->>'po', '') <> '' then
    select id, supplier into po, sup from public.purchase_orders where id::text = p_dl->>'po' and event_id = e.id and status = 'approved';
    if po is null then return public._err('bad_input'); end if;
  end if;
  if length(coalesce(sup, '')) < 2 then return public._err('bad_input'); end if;
  select x.starts, x.ends, x.supplier into o from public.deliveries x where x.dock_id = dk.id and x.day = d and x.status <> 'cancelled'
    and x.id::text <> coalesce(p_dl->>'id', '') and tsrange(d + x.starts, d + x.ends) && tsrange(d + t1, d + t2) limit 1;
  if found then return jsonb_build_object('ok', false, 'error', 'overlap', 'with', o.supplier || ' ' || to_char(o.starts, 'HH24:MI') || '–' || to_char(o.ends, 'HH24:MI')); end if;
  if coalesce(p_dl->>'id', '') <> '' then
    update public.deliveries set dock_id = dk.id, supplier = sup, what = nullif(left(btrim(coalesce(p_dl->>'what', '')), 200), ''), po_id = po, day = d, starts = t1, ends = t2, trucks = n,
      plates = nullif(left(btrim(coalesce(p_dl->>'plates', '')), 120), ''), driver_phone = nullif(left(btrim(coalesce(p_dl->>'driver_phone', '')), 30), ''),
      note = nullif(left(btrim(coalesce(p_dl->>'note', '')), 300), '') where id::text = p_dl->>'id' and event_id = e.id returning id into did;
  else
    insert into public.deliveries(event_id, dock_id, supplier, what, po_id, day, starts, ends, trucks, plates, driver_phone, note, created_by, created_name)
    values (e.id, dk.id, sup, nullif(left(btrim(coalesce(p_dl->>'what', '')), 200), ''), po, d, t1, t2, n, nullif(left(btrim(coalesce(p_dl->>'plates', '')), 120), ''),
      nullif(left(btrim(coalesce(p_dl->>'driver_phone', '')), 30), ''), nullif(left(btrim(coalesce(p_dl->>'note', '')), 300), ''), s.id, s.name) returning id into did;
  end if;
  perform public._audit_ev(s.name, s.role, 'Livrare programată', e.name || ': ' || sup || ' · ' || dk.name || ' · ' || to_char(d, 'DD.MM') || ' ' || to_char(t1, 'HH24:MI'), 'allowed', e.id);
  return jsonb_build_object('ok', did is not null, 'id', did);
end $$;

-- at the dock: arrived, unloaded, or called off
create or replace function public.delivery_status(p_session text, p_delivery uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; x public.deliveries; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into x from public.deliveries where id = p_delivery for update;
  if x.id is null or not public._prod_edits(s, x.event_id) then return public._err('permission_denied'); end if;
  if p_status not in ('booked', 'arrived', 'done', 'cancelled') then return public._err('bad_input'); end if;
  select * into e from public.events where id = x.event_id;
  update public.deliveries set status = p_status, arrived_at = case when p_status = 'arrived' then now() when p_status = 'booked' then null else arrived_at end,
    done_at = case when p_status = 'done' then now() when p_status in ('booked', 'arrived') then null else done_at end where id = x.id;
  perform public._audit_ev(s.name, s.role, 'Livrare: ' || p_status, e.name || ': ' || x.supplier || ' · ' || to_char(x.day, 'DD.MM') || ' ' || to_char(x.starts, 'HH24:MI'), 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- equipment
create or replace function public.equipment_set(p_session text, p_slug text, p_eq jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nm text := left(btrim(coalesce(p_eq->>'name', '')), 120); q int; po uuid; sup text := nullif(left(btrim(coalesce(p_eq->>'supplier', '')), 120), ''); eid uuid;
  st text := coalesce(nullif(p_eq->>'status', ''), 'ordered');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._prod_edits(s, e.id) then return public._err('permission_denied'); end if;
  begin q := coalesce(nullif(p_eq->>'quantity', '')::int, 1); exception when others then return public._err('bad_input'); end;
  if q < 1 or q > 100000 or st not in ('ordered', 'on_site', 'in_use', 'returned', 'missing') then return public._err('bad_input'); end if;
  if coalesce(p_eq->>'po', '') <> '' then
    select id, coalesce(sup, supplier) into po, sup from public.purchase_orders where id::text = p_eq->>'po' and event_id = e.id;
  end if;
  if coalesce(p_eq->>'id', '') <> '' then
    update public.equipment set name = coalesce(nullif(nm, ''), name), category = case when p_eq ? 'category' then nullif(left(btrim(p_eq->>'category'), 60), '') else category end,
      quantity = q, supplier = coalesce(sup, supplier), po_id = coalesce(po, po_id), location = case when p_eq ? 'location' then nullif(left(btrim(p_eq->>'location'), 120), '') else location end,
      status = st, note = case when p_eq ? 'note' then nullif(left(btrim(p_eq->>'note'), 300), '') else note end, updated_name = s.name, updated_at = now()
    where id::text = p_eq->>'id' and event_id = e.id returning id into eid;
  else
    if length(nm) < 2 then return public._err('bad_input'); end if;
    insert into public.equipment(event_id, name, category, quantity, supplier, po_id, location, status, note, updated_name)
    values (e.id, nm, nullif(left(btrim(coalesce(p_eq->>'category', '')), 60), ''), q, sup, po, nullif(left(btrim(coalesce(p_eq->>'location', '')), 120), ''), st,
      nullif(left(btrim(coalesce(p_eq->>'note', '')), 300), ''), s.name) returning id into eid;
  end if;
  perform public._audit_ev(s.name, s.role, 'Echipament', e.name || ': ' || coalesce(nullif(nm, ''), '') || ' × ' || q || ' · ' || st, 'allowed', e.id);
  return jsonb_build_object('ok', eid is not null, 'id', eid);
end $$;

-- ---------------------------------------------------------------- the edition's production, as the person may see it
create or replace function public.console_production(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; now_ro timestamp := (now() at time zone 'Europe/Bucharest');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._prod_sees(s, e.id) then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('edit', public._prod_edits(s, e.id)),
    'event', jsonb_build_object('starts', (e.starts_at at time zone 'Europe/Bucharest')::date, 'ends', (coalesce(e.ends_at, e.starts_at) at time zone 'Europe/Bucharest')::date),
    'docks', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'note', k.note) order by k.sort), '[]'::jsonb) from public.docks k where k.event_id = e.id),
    'deliveries', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'dock', x.dock_id, 'supplier', x.supplier, 'what', x.what, 'day', x.day, 'starts', to_char(x.starts, 'HH24:MI'),
        'ends', to_char(x.ends, 'HH24:MI'), 'trucks', x.trucks, 'plates', x.plates, 'driver_phone', x.driver_phone, 'status', x.status, 'arrived_at', x.arrived_at, 'note', x.note,
        'po', (select public._po_label(o) from public.purchase_orders o where o.id = x.po_id), 'po_id', x.po_id, 'by', x.created_name,
        'late', x.status = 'booked' and x.day + x.starts < now_ro) order by x.day, x.starts), '[]'::jsonb) from public.deliveries x where x.event_id = e.id),
    'equipment', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'category', q.category, 'quantity', q.quantity, 'supplier', q.supplier, 'location', q.location,
        'status', q.status, 'note', q.note, 'po', (select public._po_label(o) from public.purchase_orders o where o.id = q.po_id), 'by', q.updated_name, 'at', q.updated_at)
        order by q.category nulls last, q.name), '[]'::jsonb) from public.equipment q where q.event_id = e.id),
    -- the production teams' tasks with a date: the build's milestones
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('key', 'c-' || c.id, 'title', c.title, 'due_on', c.due_on, 'done', c.done, 'assignee_name', (select name from public.staff where id = c.assignee),
        'team_name', (select name from public.teams where id = c.team_id)) order by c.due_on), '[]'::jsonb)
      from public.event_steps c where c.event_id = e.id and c.due_on is not null
        and c.team_id in (select public._team_tree(t.id) from public.teams t where t.event_id = e.id and t.module = 'production')),
    -- orders a delivery or equipment can point at (number and supplier, never the amount)
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'number', public._po_label(o), 'supplier', o.supplier, 'description', o.description) order by o.number), '[]'::jsonb)
      from public.purchase_orders o where o.event_id = e.id and o.status = 'approved'));
end $$;

-- the newer modules the person reaches on an edition (redefined from 030)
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
    'crew', public._runs_event(s, e.id) or exists (select 1 from public.teams t where t.event_id = e.id and public._leads_team(s, t.id)),
    'lineup', public._lineup_edits(s, e.id) or public._lineup_fees(s, e.id),
    'production', public._prod_sees(s, e.id));
end $$;

revoke execute on function public._prod_edits(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._prod_sees(public.staff, uuid) from public, anon, authenticated;
grant execute on function public.dock_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.delivery_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.delivery_status(text, uuid, text) to anon, authenticated;
grant execute on function public.equipment_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.console_production(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only; after the budget seed): Beach, Please! 2027's lineup and production
-- in December. The lineup team (Bianca books; Irina Matei, new, is an artist liaison), three stages, invented artists from
-- ideas to signed contracts (the signed fees are orders on "Onorarii artiști", some deposits paid), the running order so far,
-- the advancing; the production team's docks, the build week's deliveries booked from the orders, the equipment ordered.
create or replace function public._uan_lineup_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); e public.events;
  man public.staff; fin public.staff; bia public.staff; own uuid; vic uuid; geo uuid; ira uuid; lt uuid; prod uuid; line uuid; r record; a uuid; po uuid; n int; st uuid; k int := 0;
  d1 uuid; d2 uuid; rid uuid;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  if exists (select 1 from public.artists where event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into e from public.events where id = bp;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602'; select * into bia from public.staff where pin = '202605';
  select id into own from public.staff where role = 'owner' order by created_at limit 1;
  select id into vic from public.staff where name like 'Victor Enache%' order by created_at limit 1;
  select id into geo from public.staff where name like 'George Neagu%' order by created_at limit 1;
  ira := public._showcase_person('Irina Matei', 'ops', 'Artist liaison', 'staff', 'Beach, Please!', bia.id, '0700 000 181', '{ro,en}');
  perform public._showcase_join(bp, ira, 'Bianca Stan');
  -- the lineup team; production is the production team
  select id into lt from public.teams where event_id = bp and name = 'Line-up';
  if lt is null then insert into public.teams(event_id, name, sort, module) values (bp, 'Line-up', 6, 'lineup') returning id into lt; end if;
  insert into public.team_members(team_id, staff_id, lead) values (lt, bia.id, true), (lt, ira, false) on conflict do nothing;
  update public.teams set module = 'production' where event_id = bp and name in ('Producție', 'Producție și site') returning id into prod;
  if vic is not null then perform public._showcase_join(bp, vic, 'Andreea Marin'); end if;
  insert into public.stages(event_id, name, area_key, sort) values (bp, 'Main Stage', 'festival', 0), (bp, 'Stage B', 'festival', 1), (bp, 'Beach Stage', 'festival', 2) on conflict do nothing;
  select id into line from public.budget_lines where event_id = bp and name = 'Onorarii artiști';
  -- the artists (invented): status, fee, stage, day, start, end, advancing done (by key), liaison
  for r in select * from (values
      ('Valuri Negre', 'Sound Union Agency', 'signed', 780000, 'Main Stage', 1, '23:00', '00:30', array['contract', 'tech_rider', 'hosp_rider', 'stage_plot', 'hotel', 'ground'], 'Hotel Port Mangalia', 3, 14),
      ('Nova Kid', 'Nordic Live', 'signed', 210000, 'Main Stage', 1, '21:00', '22:15', array['contract', 'tech_rider', 'hosp_rider', 'stage_plot', 'hotel', 'guests', 'flights', 'ground'], 'Hotel Port Mangalia', 2, 9),
      ('Lila Vertigo', 'Boutique Artists', 'signed', 95000, 'Stage B', 2, '20:00', '21:15', array['contract', 'tech_rider', 'stage_plot'], null, null, 6),
      ('MC Tranzit', 'Tranzit Records', 'signed', 140000, 'Main Stage', 2, '22:30', '23:45', array['contract', 'tech_rider', 'hosp_rider', 'hotel'], 'Hotel Port Mangalia', 2, 10),
      ('Cartel 404', 'Underground Bookings', 'agreed', 60000, 'Stage B', 2, '23:00', '00:15', array[]::text[], null, null, 8),
      ('DJ Marmură', null, 'signed', 12000, 'Beach Stage', 3, '17:00', '19:00', array['contract', 'tech_rider', 'hosp_rider', 'stage_plot', 'hotel', 'guests', 'flights', 'ground', 'credentials'], null, null, 2),
      ('Kora Lux', 'Sound Union Agency', 'signed', 650000, 'Main Stage', 3, '23:15', '00:45', array['contract', 'tech_rider', 'hosp_rider'], 'Hotel Port Mangalia', 4, 18),
      ('Sora Mare', 'Boutique Artists', 'signed', 88000, 'Stage B', 4, '21:00', '22:15', array['contract', 'tech_rider', 'hosp_rider', 'stage_plot', 'hotel', 'guests', 'flights'], 'Hotel Faleza Sud', 2, 7),
      ('Ritm Vechi', null, 'signed', 35000, 'Beach Stage', 4, '19:30', '21:00', array['contract', 'tech_rider'], null, null, 5),
      ('Echo Dunes', 'Nordic Live', 'signed', 420000, 'Main Stage', 4, '23:00', '00:30', array['contract', 'tech_rider', 'hosp_rider', 'stage_plot', 'hotel'], 'Hotel Port Mangalia', 3, 12),
      ('Atlas Uno', 'Tranzit Records', 'offer', 120000, 'Stage B', 5, '22:00', '23:15', array[]::text[], null, null, null),
      ('Duo Faleză', null, 'signed', 18000, 'Beach Stage', 5, '18:00', '19:30', array['contract', 'tech_rider', 'hosp_rider', 'stage_plot', 'hotel', 'guests', 'flights', 'ground'], null, null, 4),
      ('Tamara Vox', 'Boutique Artists', 'signed', 165000, 'Main Stage', 5, '21:00', '22:15', array['contract', 'tech_rider', 'hosp_rider', 'stage_plot'], 'Hotel Faleza Sud', 2, 8),
      ('Mira Kane', 'Global Stage Agency', 'negotiating', 260000, null, null, null, null, array[]::text[], null, null, null),
      ('Sud Est Sound', null, 'offer', 22000, 'Beach Stage', 2, '18:00', '19:30', array[]::text[], null, null, null),
      ('Laguna Club', null, 'idea', null, null, null, null, null, array[]::text[], null, null, null),
      ('Zenit 7', 'Underground Bookings', 'idea', null, null, null, null, null, array[]::text[], null, null, null),
      ('Doi Străini', null, 'declined', 45000, null, null, null, null, array[]::text[], null, null, null)) as x(nm, agency, st, fee, stage, dayno, t1, t2, done, hotel, rooms, party) loop
    k := k + 1;
    insert into public.artists(event_id, name, agency, agent_name, status, fee, liaison, party_size, hotel, rooms, note, created_by, created_at)
    values (bp, r.nm, r.agency, case when r.agency is not null then (array['Ana Pătrașcu', 'Mark Holloway', 'Sofia Lindqvist', 'Dan Ilie'])[1 + k % 4] end, r.st, r.fee,
      case when k % 2 = 0 then ira else bia.id end, r.party, r.hotel, r.rooms, null, bia.id, now() - (60 - k) * interval '1 day') returning id into a;
    perform public._advance_defaults(a);
    update public.advance_items set done = true, updated_name = 'Irina Matei', updated_at = now() - interval '3 days' where artist_id = a and key = any (r.done);
    if r.st = 'signed' and line is not null then
      select coalesce(max(number), 0) + 1 into n from public.purchase_orders where event_id = bp;
      insert into public.purchase_orders(event_id, line_id, number, supplier, description, amount, status, requested_by, requested_name, decided_by, decided_at, created_at)
      values (bp, line, n, coalesce(r.agency, r.nm), 'Onorariu: ' || r.nm, r.fee, 'approved', bia.id, bia.name, bia.name, now() - (50 - k) * interval '1 day', now() - (50 - k) * interval '1 day')
      returning id into po;
      update public.artists set po_id = po where id = a;
      -- half of each big fee as a deposit, paid
      if r.fee >= 200000 then
        insert into public.invoices(event_id, po_id, number, amount, issued_on, due_on, status, received_by, received_name, confirmed_name, confirmed_at, paid_name, paid_on)
        values (bp, po, 'AV-' || upper(left(replace(r.nm, ' ', ''), 4)) || '-01', r.fee / 2, current_date - 30, current_date, 'paid', fin.id, fin.name, bia.name, now() - interval '25 days', fin.name, current_date - 20);
        update public.advance_items set note = 'avans 50% plătit' where artist_id = a and key = 'contract';
      end if;
    end if;
    if r.stage is not null then
      insert into public.performances(event_id, artist_id, stage_id, day_no, starts, ends)
      values (bp, a, (select id from public.stages where event_id = bp and name = r.stage), r.dayno, r.t1::time, r.t2::time);
    end if;
    if r.hotel is not null then
      update public.artists set arrive_at = (select (d.day + time '14:00') at time zone 'Europe/Bucharest' from public.event_days d where d.event_id = bp and d.day_no = greatest(1, r.dayno)),
        depart_at = (select (d.day + interval '1 day' + time '12:00') at time zone 'Europe/Bucharest' from public.event_days d where d.event_id = bp and d.day_no = r.dayno),
        ground = 'Transfer de la aeroportul Otopeni, mașina festivalului' where id = a;
    end if;
  end loop;
  update public.advance_items set note = 'aștept agentul' where key = 'flights' and not done and artist_id in (select id from public.artists where event_id = bp and status = 'signed');
  update public.advance_items set note = '12 din 20' where key = 'guests' and artist_id = (select id from public.artists where event_id = bp and name = 'Valuri Negre');
  -- a headliner over the fee ceiling, waiting for the owner
  insert into public.artists(event_id, name, agency, agent_name, status, liaison, created_by, created_at)
  values (bp, 'Orion Bloc', 'Global Stage Agency', 'Mark Holloway', 'negotiating', bia.id, bia.id, now() - interval '9 days') returning id into a;
  perform public._advance_defaults(a);
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline, created_at)
  values ('approval', bp, bia.id, own, jsonb_build_object('type', 'artist_offer', 'artist', a, 'fee', 420000, 'note', '50% la semnare', 'event', 'beach-please-2027'),
    'Ofertă: Orion Bloc · 420.000 €', 'Peste plafonul de 150.000 € pentru un artist', now() + interval '20 hours', now() - interval '4 hours') returning id into rid;
  update public.artists set offer_request = rid where id = a;

  -- production: the docks, the build week's deliveries, the equipment ordered
  insert into public.docks(event_id, name, note, sort) values (bp, 'Dock 1', 'Intrarea de producție, Nord', 0), (bp, 'Dock 2', 'Lângă Stage B, Sud', 1) on conflict do nothing;
  select id into d1 from public.docks where event_id = bp and name = 'Dock 1'; select id into d2 from public.docks where event_id = bp and name = 'Dock 2';
  insert into public.deliveries(event_id, dock_id, supplier, what, po_id, day, starts, ends, trucks, created_by, created_name)
  select bp, case when x.dk = 1 then d1 else d2 end, o.supplier, x.what, o.id, x.day::date, x.t1::time, x.t2::time, x.tr, vic, 'Victor Enache'
  from (values ('Scena Pro SRL', 'Structura Main Stage', '2027-06-28', '07:00', '11:00', 6, 1), ('Scena Pro SRL', 'Structura Stage B', '2027-07-01', '07:00', '10:00', 4, 2),
               ('Gard Mobil SRL', 'Garduri și porți', '2027-06-29', '08:00', '12:00', 5, 1), ('Electro Event SRL', 'Generatoare și cabluri', '2027-06-30', '08:00', '11:00', 4, 1),
               ('Sound & Light Pro SRL', 'Sunet și lumini, Main Stage', '2027-07-02', '07:00', '11:00', 5, 1), ('Sound & Light Pro SRL', 'Sunet și lumini, Stage B și Beach', '2027-07-03', '08:00', '11:00', 3, 2),
               ('RadioLink', 'Stații radio', '2027-07-03', '12:00', '13:00', 1, 1), ('EcoSan Grup', 'Toalete ecologice', '2027-07-04', '07:00', '12:00', 6, 2)) as x(sup, what, day, t1, t2, tr, dk)
  join public.purchase_orders o on o.event_id = bp and o.supplier = x.sup and o.status = 'approved' and o.description not like 'Onorariu%';
  insert into public.equipment(event_id, name, category, quantity, supplier, po_id, location, status, updated_name)
  select bp, x.nm, x.cat, x.q, o.supplier, o.id, x.loc, 'ordered', 'Victor Enache'
  from (values ('Generator 800 kVA', 'Energie', 6, 'Electro Event SRL', 'Lângă Main Stage și Stage B'), ('Stație radio', 'Comunicații', 400, 'RadioLink', 'Cortul de producție'),
               ('Toaletă ecologică', 'Sanitare', 220, 'EcoSan Grup', 'Zona festivalului și camping'), ('Panou de gard mobil, 3,5 m', 'Garduri', 2400, 'Gard Mobil SRL', 'Perimetru'),
               ('Truss 3 m', 'Structuri', 80, 'Scena Pro SRL', 'Main Stage')) as x(nm, cat, q, sup, loc)
  join public.purchase_orders o on o.event_id = bp and o.supplier = x.sup and o.status = 'approved' and o.description not like 'Onorariu%'
  where o.number = (select min(o2.number) from public.purchase_orders o2 where o2.event_id = bp and o2.supplier = x.sup and o2.status = 'approved');
  -- the build's milestones, as the production team's tasks
  if prod is not null and vic is not null then
    insert into public.event_steps(id, event_id, title, role, phase, section, due_on, assignee, team_id, created_by, created_by_id)
    select md5('uan-build-' || x.k)::uuid, bp, x.t, (select role from public.staff where id = coalesce(case when x.w = 'geo' then geo end, vic)), 'pregatire', 'plan', x.d::date,
      coalesce(case when x.w = 'geo' then geo end, vic), prod, 'Victor Enache', vic
    from (values ('1', 'Începe montajul Main Stage', '2027-06-28', 'vic'), ('2', 'Începe montajul Stage B', '2027-07-01', 'vic'),
                 ('3', 'Perimetrul închis, porțile montate', '2027-07-02', 'geo'), ('4', 'Proba de sunet pe toate scenele', '2027-07-06', 'vic')) as x(k, t, d, w)
    on conflict (id) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'artists', (select count(*) from public.artists where event_id = bp), 'deliveries', (select count(*) from public.deliveries where event_id = bp));
end $$;
revoke execute on function public._uan_lineup_seed() from public, anon, authenticated;
